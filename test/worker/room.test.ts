import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Room } from "../../src/room";

const BASE = "https://speakers.surovytobias.com";
const ORIGIN = { Origin: BASE };

function call(path: string, init: RequestInit = {}): Promise<Response> {
  return exports.default.fetch(new Request(BASE + path, init));
}

async function createRoom(): Promise<string> {
  const res = await call("/api/rooms", { method: "POST", headers: ORIGIN });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { code: string };
  return body.code;
}

type Msg = Record<string, unknown>;

class Client {
  readonly messages: Msg[] = [];
  closed: { code: number; reason: string } | null = null;
  private waiters: (() => void)[] = [];

  constructor(readonly ws: WebSocket) {
    ws.addEventListener("message", (e) => {
      this.messages.push(JSON.parse(e.data as string) as Msg);
      this.wake();
    });
    ws.addEventListener("close", (e) => {
      this.closed = { code: e.code, reason: e.reason };
      this.wake();
    });
    ws.accept();
  }

  private wake() {
    for (const w of this.waiters.splice(0)) w();
  }

  /** Waits for (and removes) the first message matching `pred`. */
  async next(pred: (m: Msg) => boolean = () => true, timeoutMs = 2000): Promise<Msg> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const i = this.messages.findIndex(pred);
      if (i >= 0) return this.messages.splice(i, 1)[0];
      if (Date.now() > deadline) throw new Error(`timeout; have ${JSON.stringify(this.messages)}`);
      await new Promise<void>((r) => {
        this.waiters.push(r);
        setTimeout(r, 50);
      });
    }
  }

  async waitClosed(timeoutMs = 2000): Promise<{ code: number; reason: string }> {
    const deadline = Date.now() + timeoutMs;
    while (!this.closed) {
      if (Date.now() > deadline) throw new Error("socket not closed");
      await new Promise<void>((r) => {
        this.waiters.push(r);
        setTimeout(r, 50);
      });
    }
    return this.closed;
  }

  send(msg: unknown) {
    this.ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
  }

  close() {
    this.ws.close(1000, "bye");
  }
}

async function connect(code: string, role: string, headers: HeadersInit = ORIGIN): Promise<Client> {
  const res = await call(`/api/rooms/${code}/ws?role=${role}`, { headers: { Upgrade: "websocket", ...headers } });
  expect(res.status).toBe(101);
  return new Client(res.webSocket!);
}

async function welcome(c: Client): Promise<string> {
  const m = await c.next((m) => m.type === "welcome");
  return m.id as string;
}

describe("HTTP API", () => {
  it("creates rooms with valid, distinct codes", async () => {
    const a = await createRoom();
    const b = await createRoom();
    expect(a).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
    expect(a).not.toBe(b);
  });

  it("rejects wrong methods, origins and paths with JSON errors", async () => {
    let res = await call("/api/rooms", { headers: ORIGIN });
    expect(res.status).toBe(405);
    expect(await res.json()).toEqual({ type: "error", reason: "method-not-allowed" });

    res = await call("/api/rooms", { method: "POST", headers: { Origin: "https://evil.example" } });
    expect(res.status).toBe(403);

    res = await call("/api/rooms/K7QF/ws?role=host", {
      headers: { Upgrade: "websocket", Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);

    res = await call("/api/rooms/K7QF/ws?role=host", { headers: ORIGIN });
    expect(res.status).toBe(426);

    res = await call("/api/rooms/K0QF/ws?role=host", { headers: { Upgrade: "websocket" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ type: "error", reason: "bad-code" });

    res = await call("/api/rooms/K7QF/ws?role=admin", { headers: { Upgrade: "websocket" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ type: "error", reason: "bad-role" });

    res = await call("/api/nope");
    expect(res.status).toBe(404);
  });

  it("allows localhost dev origins", async () => {
    const res = await call("/api/rooms", { method: "POST", headers: { Origin: "http://localhost:8787" } });
    expect(res.status).toBe(201);
  });
});

describe("Room signaling", () => {
  it("relays signals between host and listener and reports joins/leaves", async () => {
    const code = await createRoom();
    const host = await connect(code, "host");
    const hostId = await welcome(host);

    const listener = await connect(code.toLowerCase(), "listener"); // codes are case-insensitive
    const listenerMsg = await listener.next((m) => m.type === "welcome");
    expect(listenerMsg.role).toBe("listener");
    const listenerId = listenerMsg.id as string;
    expect(await host.next((m) => m.type === "peer-joined")).toEqual({ type: "peer-joined", id: listenerId });

    const offer = { kind: "offer", sdp: "v=0..." };
    host.send({ type: "signal", to: listenerId, data: offer });
    expect(await listener.next((m) => m.type === "signal")).toEqual({ type: "signal", from: hostId, data: offer });

    const answer = { kind: "answer", sdp: "v=0 answer" };
    listener.send({ type: "signal", to: hostId, data: answer });
    expect(await host.next((m) => m.type === "signal")).toEqual({ type: "signal", from: listenerId, data: answer });

    listener.close();
    expect(await host.next((m) => m.type === "peer-left")).toEqual({ type: "peer-left", id: listenerId });
    host.close();
  });

  it("enforces relay rules and the 64 KiB limit", async () => {
    const code = await createRoom();
    const host = await connect(code, "host");
    const hostId = await welcome(host);
    const a = await connect(code, "listener");
    const aId = await welcome(a);
    const b = await connect(code, "listener");
    const bId = await welcome(b);

    // Listener -> other listener is refused.
    a.send({ type: "signal", to: bId, data: { kind: "ice", candidate: null } });
    expect(await a.next((m) => m.type === "error")).toEqual({ type: "error", reason: "unknown-peer" });

    // Host -> unknown id is refused.
    host.send({ type: "signal", to: "zzzzzzzz", data: {} });
    expect(await host.next((m) => m.type === "error")).toEqual({ type: "error", reason: "unknown-peer" });

    // Oversized message is dropped silently; the next one still arrives.
    a.send({ type: "signal", to: hostId, data: { kind: "ice", pad: "x".repeat(70 * 1024) } });
    a.send({ type: "signal", to: hostId, data: { kind: "ice", candidate: null } });
    const got = await host.next((m) => m.type === "signal");
    expect(got).toEqual({ type: "signal", from: aId, data: { kind: "ice", candidate: null } });

    // Non-exact ping text is answered by the object itself.
    a.send('{ "type": "ping" }');
    expect(await a.next((m) => m.type === "pong")).toEqual({ type: "pong" });

    // Garbage is ignored.
    a.send("not json");
    expect(b.messages.filter((m) => m.type !== "peer-joined")).toEqual([]);

    host.close();
    a.close();
    b.close();
  });

  it("rejects a second host with 4009", async () => {
    const code = await createRoom();
    const host = await connect(code, "host");
    await welcome(host);
    const second = await connect(code, "host");
    expect(await second.next()).toEqual({ type: "error", reason: "host-exists" });
    expect((await second.waitClosed()).code).toBe(4009);
    host.close();
  });

  it("rejects listeners without a host with no-host + 4004", async () => {
    const unknown = await connect("ZZZZ", "listener");
    expect(await unknown.next()).toEqual({ type: "error", reason: "no-host" });
    expect((await unknown.waitClosed()).code).toBe(4004);

    const code = await createRoom();
    const early = await connect(code, "listener");
    expect(await early.next()).toEqual({ type: "error", reason: "no-host" });
    expect((await early.waitClosed()).code).toBe(4004);
  });

  it("rejects a host for a room that was never created with 4004", async () => {
    const host = await connect("YYYY", "host");
    expect(await host.next()).toEqual({ type: "error", reason: "unknown-room" });
    expect((await host.waitClosed()).code).toBe(4004);
  });

  it("caps listeners at 16 with 4029", async () => {
    const code = await createRoom();
    const host = await connect(code, "host");
    await welcome(host);
    const listeners: Client[] = [];
    for (let i = 0; i < 16; i++) {
      const l = await connect(code, "listener");
      await welcome(l);
      listeners.push(l);
    }
    const extra = await connect(code, "listener");
    expect(await extra.next()).toEqual({ type: "error", reason: "room-full" });
    expect((await extra.waitClosed()).code).toBe(4029);

    // Freeing a slot lets the next listener in.
    listeners.pop()!.close();
    await host.next((m) => m.type === "peer-left");
    const late = await connect(code, "listener");
    await welcome(late);

    host.close();
    for (const l of [...listeners, late]) l.close();
  });

  it("sends host-left to listeners and lets a returning host see waiting listeners", async () => {
    const code = await createRoom();
    const host = await connect(code, "host");
    await welcome(host);
    const l = await connect(code, "listener");
    const lId = await welcome(l);

    host.close();
    expect(await l.next((m) => m.type === "host-left")).toEqual({ type: "host-left" });

    const host2 = await connect(code, "host");
    const host2Id = await welcome(host2);
    expect(await host2.next((m) => m.type === "peer-joined")).toEqual({ type: "peer-joined", id: lId });

    l.send({ type: "signal", to: host2Id, data: { kind: "answer", sdp: "x" } });
    expect((await host2.next((m) => m.type === "signal")).from).toBe(lId);
    host2.close();
    l.close();
  });

  it("forgets an empty room when the alarm fires, but not an occupied one", async () => {
    const code = await createRoom();
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));

    const host = await connect(code, "host");
    await welcome(host);
    expect(await runDurableObjectAlarm(stub)).toBe(true); // creation alarm fires while occupied
    expect(await runInDurableObject(stub, (_r: Room, state) => state.storage.get("createdAt"))).toBeDefined();

    host.close();
    // Wait until the close has been processed and the expiry alarm re-armed.
    for (let i = 0; i < 40; i++) {
      const alarm = await runInDurableObject(stub, (_r: Room, state) => state.storage.getAlarm());
      if (alarm !== null) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await runInDurableObject(stub, (_r: Room, state) => state.storage.get("createdAt"))).toBeUndefined();

    const again = await connect(code, "host");
    expect(await again.next()).toEqual({ type: "error", reason: "unknown-room" });
    expect((await again.waitClosed()).code).toBe(4004);

    // The forgotten code can be claimed again.
    expect(await stub.claim()).toBe(true);
  });
});
