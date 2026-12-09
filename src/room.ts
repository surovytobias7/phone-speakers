import { DurableObject } from "cloudflare:workers";
import { generatePeerId } from "./code";
import {
  PING_TEXT,
  PONG_TEXT,
  admit,
  canRelay,
  parseClientMessage,
  parseRole,
  resolveTarget,
  type Peer,
  type Role,
} from "./relay";

/** A room with no host and no listeners for this long is forgotten. */
export const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000;

const CREATED_KEY = "createdAt";

interface Attachment extends Peer {
  /** Set once leave handling ran, so close + error never double-notify. */
  left?: boolean;
}

/**
 * One signaling room per Durable Object (`idFromName(code)`), using the WebSocket Hibernation API.
 * All per-connection state lives in tags and attachments; storage only holds the "room exists"
 * marker, and an alarm forgets the room after it has been empty for EMPTY_ROOM_TTL_MS.
 */
export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING_TEXT, PONG_TEXT));
  }

  /**
   * RPC used by `POST /api/rooms`: claims this room if it is unused.
   * Returns false if the code is already taken.
   */
  async claim(): Promise<boolean> {
    if ((await this.ctx.storage.get(CREATED_KEY)) !== undefined) return false;
    if (this.ctx.getWebSockets().length > 0) return false;
    await this.ctx.storage.put(CREATED_KEY, Date.now());
    await this.ctx.storage.setAlarm(Date.now() + EMPTY_ROOM_TTL_MS);
    return true;
  }

  /** WebSocket upgrade, already validated by the Worker (code, Origin, Upgrade header). */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    const role = parseRole(new URL(request.url).searchParams.get("role"));
    if (!role) return new Response("bad role", { status: 400 });

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const roomExists = (await this.ctx.storage.get(CREATED_KEY)) !== undefined;
    const host = this.host();
    const listeners = this.live("listener");
    const verdict = admit(role, { roomExists, hasHost: host !== null, listenerCount: listeners.length });

    if (!verdict.ok) {
      // Short-lived, non-hibernatable socket: tell the client why, then close with the protocol code.
      server.accept();
      server.send(JSON.stringify({ type: "error", reason: verdict.reason }));
      server.close(verdict.code, verdict.reason);
      return new Response(null, { status: 101, webSocket: client });
    }

    const id = this.newPeerId();
    const attachment: Attachment = { id, role };
    this.ctx.acceptWebSocket(server, [role, `id:${id}`]);
    server.serializeAttachment(attachment);
    server.send(JSON.stringify({ type: "welcome", id, role }));

    if (role === "listener") {
      host?.ws.send(JSON.stringify({ type: "peer-joined", id }));
    } else {
      // A (re)connecting host learns about listeners that are already waiting.
      for (const l of listeners) server.send(JSON.stringify({ type: "peer-joined", id: l.peer.id }));
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const me = this.attachment(ws);
    if (!me || me.left) return;

    const parsed = parseClientMessage(raw);
    if (!parsed.ok) return; // dropped (too large, binary, malformed)

    const msg = parsed.msg;
    if (msg.type === "ping") {
      // Only reached when the text differs from the exact auto-response string (e.g. extra spaces).
      ws.send(PONG_TEXT);
      return;
    }

    const host = this.host();
    const listenerIds = new Set(this.live("listener").map((l) => l.peer.id));
    const to = resolveTarget(me, msg.to, host?.peer.id ?? null);
    if (!canRelay(me, to, host?.peer.id ?? null, listenerIds)) {
      ws.send(JSON.stringify({ type: "error", reason: "unknown-peer" }));
      return;
    }
    const target = this.ctx.getWebSockets(`id:${to}`)[0];
    if (!target) {
      ws.send(JSON.stringify({ type: "error", reason: "unknown-peer" }));
      return;
    }
    target.send(JSON.stringify({ type: "signal", from: me.id, data: msg.data }));
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    await this.leave(ws);
    try {
      // Harmless if the runtime already completed the close handshake (web_socket_auto_reply_to_close).
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      /* already closed */
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.leave(ws);
    try {
      ws.close(1011, "error");
    } catch {
      /* already closed */
    }
  }

  async alarm(): Promise<void> {
    if (this.live().length > 0) return; // re-armed when the room next becomes empty
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // --- helpers -------------------------------------------------------------------------------

  private async leave(ws: WebSocket): Promise<void> {
    const me = this.attachment(ws);
    if (!me || me.left) return;
    ws.serializeAttachment({ ...me, left: true } satisfies Attachment);

    if (me.role === "host") {
      const msg = JSON.stringify({ type: "host-left" });
      for (const l of this.live("listener")) safeSend(l.ws, msg);
    } else {
      const host = this.host();
      if (host) safeSend(host.ws, JSON.stringify({ type: "peer-left", id: me.id }));
    }

    if (this.live().length === 0) {
      await this.ctx.storage.setAlarm(Date.now() + EMPTY_ROOM_TTL_MS);
    }
  }

  private attachment(ws: WebSocket): Attachment | null {
    const a = ws.deserializeAttachment() as Attachment | null;
    return a && typeof a.id === "string" ? a : null;
  }

  /** Connected peers that have not left, optionally filtered by role. */
  private live(role?: Role): { ws: WebSocket; peer: Attachment }[] {
    const out: { ws: WebSocket; peer: Attachment }[] = [];
    for (const ws of this.ctx.getWebSockets(role)) {
      const peer = this.attachment(ws);
      if (peer && !peer.left) out.push({ ws, peer });
    }
    return out;
  }

  private host(): { ws: WebSocket; peer: Attachment } | null {
    return this.live("host")[0] ?? null;
  }

  private newPeerId(): string {
    for (;;) {
      const id = generatePeerId();
      if (this.ctx.getWebSockets(`id:${id}`).length === 0) return id;
    }
  }
}

function safeSend(ws: WebSocket, text: string): void {
  try {
    ws.send(text);
  } catch {
    /* peer is going away; its own close event handles cleanup */
  }
}
