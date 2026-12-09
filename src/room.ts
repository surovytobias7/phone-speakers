import { DurableObject } from "cloudflare:workers";
import { generatePeerId, isValidSid } from "./code";
import {
  PING_TEXT,
  PONG_TEXT,
  REPLACED_REASON,
  CLOSE_REPLACED,
  admit,
  canRelay,
  parseClientMessage,
  parseRole,
  resolveTarget,
  type Peer,
  type Role,
} from "./relay";
import { nextAlarm, splitDue, type PendingMap } from "./schedule";
import { verifyHostToken } from "./token";

/** A room with no sockets for this long is forgotten. */
export const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000;
/** A peer whose socket closed counts as present this long; `peer-left` / `host-left` only after it. */
export const LEAVE_GRACE_MS = 15 * 1000;

/** Storage keys. */
export const CREATED_KEY = "createdAt";
export const TOKEN_HASH_KEY = "hostTokenHash";
/** Time the last socket went away (absent while any socket is attached). */
export const EMPTY_AT_KEY = "emptyAt";
/** PendingMap: peers in their grace period. */
export const PENDING_KEY = "pendingLeaves";

interface Attachment extends Peer {
  /** Set once leave handling ran (or the socket was replaced), so close + error never double-notify. */
  left?: boolean;
}

type Live = { ws: WebSocket; peer: Attachment };

/**
 * One signaling room per Durable Object (`idFromName(code)`), using the WebSocket Hibernation API.
 *
 * Per-connection state lives in tags and attachments. Storage holds the "room exists" marker,
 * the host token hash, the peers in their grace period and the time the room became empty.
 * A single alarm serves both the grace deadlines and the empty-room expiry; nothing keeps the
 * object awake between events.
 */
export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING_TEXT, PONG_TEXT));
  }

  /**
   * RPC used by `POST /api/rooms`: claims this room if it is unused and stores the hash of
   * its host token. Returns false if the code is already taken.
   */
  async claim(tokenHash: string): Promise<boolean> {
    if ((await this.ctx.storage.get(CREATED_KEY)) !== undefined) return false;
    if (this.ctx.getWebSockets().length > 0) return false;
    const now = Date.now();
    await this.ctx.storage.put({ [CREATED_KEY]: now, [TOKEN_HASH_KEY]: tokenHash, [EMPTY_AT_KEY]: now });
    await this.ctx.storage.setAlarm(now + EMPTY_ROOM_TTL_MS);
    return true;
  }

  /** WebSocket upgrade, already validated by the Worker (code, Origin, Upgrade header, sid, rate limit). */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    const params = new URL(request.url).searchParams;
    const role = parseRole(params.get("role"));
    if (!role) return new Response("bad role", { status: 400 });
    const sid = params.get("sid");
    if (sid !== null && !isValidSid(sid)) return new Response("bad sid", { status: 400 });

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const stored = await this.ctx.storage.get([CREATED_KEY, TOKEN_HASH_KEY]);
    const roomExists = stored.get(CREATED_KEY) !== undefined;
    const pending = await this.pending();
    const id = sid ?? this.newPeerId();

    const host = this.host();
    const hostPresent = host !== null || Object.values(pending).some((p) => p.role === "host");
    const listenerIds = new Set(this.live("listener").map((l) => l.peer.id));
    for (const [pid, p] of Object.entries(pending)) if (p.role === "listener") listenerIds.add(pid);
    listenerIds.delete(id);
    const otherRole: Role = role === "host" ? "listener" : "host";
    const idClash =
      this.live(otherRole).some((l) => l.peer.id === id) || pending[id]?.role === otherRole;
    const tokenOk =
      role === "host" &&
      (await verifyHostToken(params.get("token"), stored.get(TOKEN_HASH_KEY) as string | undefined));

    const verdict = admit(role, { roomExists, tokenOk, hostPresent, listenerCount: listenerIds.size, idClash });
    if (!verdict.ok) {
      // Short-lived, non-hibernatable socket: tell the client why, then close with the protocol code.
      server.accept();
      server.send(JSON.stringify({ type: "error", reason: verdict.reason }));
      server.close(verdict.code, verdict.reason);
      return new Response(null, { status: 101, webSocket: client });
    }

    // A reconnect with the same id (or a host with the right token) takes over silently:
    // the old socket is marked as left first, so closing it emits no peer-left / host-left.
    const replaced = role === "host" ? this.live("host") : this.live("listener").filter((l) => l.peer.id === id);
    for (const old of replaced) {
      old.ws.serializeAttachment({ ...old.peer, left: true } satisfies Attachment);
      safeSend(old.ws, JSON.stringify({ type: "error", reason: REPLACED_REASON }));
      safeClose(old.ws, CLOSE_REPLACED, REPLACED_REASON);
    }

    // Back within the grace period (or a new host): nothing to announce any more.
    let pendingChanged = false;
    for (const [pid, p] of Object.entries(pending)) {
      if (pid === id || (role === "host" && p.role === "host")) {
        delete pending[pid];
        pendingChanged = true;
      }
    }
    if (pendingChanged) await this.ctx.storage.put(PENDING_KEY, pending);

    const attachment: Attachment = { id, role };
    this.ctx.acceptWebSocket(server, [role, `id:${id}`]);
    server.serializeAttachment(attachment);
    await this.ctx.storage.delete(EMPTY_AT_KEY);

    if (role === "listener") {
      server.send(JSON.stringify({ type: "welcome", id, role }));
      const h = this.host();
      if (h) safeSend(h.ws, JSON.stringify({ type: "peer-joined", id }));
    } else {
      // `peers`: every listener the room still counts (attached or within its grace period).
      // The host drops connections to anyone else; their peer-left may have been sent while it was away.
      const listeners = this.live("listener");
      const peers = [
        ...new Set([
          ...listeners.map((l) => l.peer.id),
          ...Object.entries(pending)
            .filter(([, p]) => p.role === "listener")
            .map(([pid]) => pid),
        ]),
      ];
      server.send(JSON.stringify({ type: "welcome", id, role, peers }));
      for (const l of listeners) server.send(JSON.stringify({ type: "peer-joined", id: l.peer.id }));
      const joined = JSON.stringify({ type: "host-joined" });
      for (const l of listeners) safeSend(l.ws, joined);
    }

    await this.reschedule(pending);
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
      safeSend(ws, PONG_TEXT);
      return;
    }

    const host = this.host();
    const listenerIds = new Set(this.live("listener").map((l) => l.peer.id));
    const to = resolveTarget(me, msg.to, host?.peer.id ?? null);
    const target = canRelay(me, to, host?.peer.id ?? null, listenerIds)
      ? this.live().find((l) => l.peer.id === to)
      : undefined;
    if (!target) {
      safeSend(ws, JSON.stringify({ type: "error", reason: "unknown-peer" }));
      return;
    }
    safeSend(target.ws, JSON.stringify({ type: "signal", from: me.id, data: msg.data }));
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    await this.leave(ws);
    // Harmless if the runtime already completed the close handshake (web_socket_auto_reply_to_close).
    safeClose(ws, code === 1005 || code === 1006 ? 1000 : code, reason);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.leave(ws);
    safeClose(ws, 1011, "error");
  }

  /** Sends due `peer-left` / `host-left` notifications and forgets the room once it expired. */
  async alarm(): Promise<void> {
    if ((await this.ctx.storage.get(CREATED_KEY)) === undefined) {
      await this.ctx.storage.deleteAll();
      return;
    }
    const now = Date.now();
    const { due, rest } = splitDue(await this.pending(), now);
    for (const [id, p] of due) {
      if (this.live().some((l) => l.peer.id === id)) continue; // came back (normally already cleared)
      if (p.role === "host") {
        if (this.host()) continue; // another host socket took over
        const msg = JSON.stringify({ type: "host-left" });
        for (const l of this.live("listener")) safeSend(l.ws, msg);
      } else {
        const host = this.host();
        if (host) safeSend(host.ws, JSON.stringify({ type: "peer-left", id }));
      }
    }
    if (due.length > 0) await this.ctx.storage.put(PENDING_KEY, rest);

    if (this.live().length === 0) {
      let emptyAt = (await this.ctx.storage.get<number>(EMPTY_AT_KEY)) ?? null;
      if (emptyAt === null) {
        emptyAt = now;
        await this.ctx.storage.put(EMPTY_AT_KEY, now);
      }
      if (now >= emptyAt + EMPTY_ROOM_TTL_MS) {
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
        return;
      }
    }
    await this.reschedule(rest);
  }

  // --- helpers -------------------------------------------------------------------------------

  /** Socket gone: start the grace period instead of announcing the departure right away. */
  private async leave(ws: WebSocket): Promise<void> {
    const me = this.attachment(ws);
    if (!me || me.left) return;
    ws.serializeAttachment({ ...me, left: true } satisfies Attachment);

    const pending = await this.pending();
    pending[me.id] = { role: me.role, at: Date.now() + LEAVE_GRACE_MS };
    await this.ctx.storage.put(PENDING_KEY, pending);
    if (this.live().length === 0) await this.ctx.storage.put(EMPTY_AT_KEY, Date.now());
    await this.reschedule(pending);
  }

  /** Points the alarm at the earliest pending deadline or the empty-room expiry. */
  private async reschedule(pending: PendingMap): Promise<void> {
    const emptyAt = (await this.ctx.storage.get<number>(EMPTY_AT_KEY)) ?? null;
    const next = nextAlarm(pending, emptyAt, EMPTY_ROOM_TTL_MS);
    if (next === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(next);
  }

  private async pending(): Promise<PendingMap> {
    return (await this.ctx.storage.get<PendingMap>(PENDING_KEY)) ?? {};
  }

  private attachment(ws: WebSocket): Attachment | null {
    const a = ws.deserializeAttachment() as Attachment | null;
    return a && typeof a.id === "string" ? a : null;
  }

  /** Connected peers that have not left, optionally filtered by role. */
  private live(role?: Role): Live[] {
    const out: Live[] = [];
    for (const ws of this.ctx.getWebSockets(role)) {
      const peer = this.attachment(ws);
      if (peer && !peer.left) out.push({ ws, peer });
    }
    return out;
  }

  private host(): Live | null {
    return this.live("host")[0] ?? null;
  }

  /** Fallback id for clients that send no `sid`. */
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

function safeClose(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    /* already closed */
  }
}
