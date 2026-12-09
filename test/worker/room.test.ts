import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Room } from "../../src/room";
import { EMPTY_AT_KEY, PENDING_KEY, TOKEN_HASH_KEY } from "../../src/room";
import type { PendingMap } from "../../src/schedule";
import { hashHostToken } from "../../src/token";

const BASE = "https://speakers.surovytobias.com";
const ORIGIN = { Origin: BASE };

// Each request gets its own client IP unless a test pins one, so the per-IP rate limits
// only trigger where a test wants them to.
let ipCounter = 0;
function freshIp(): string {
  ipCounter++;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

function call(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("CF-Connecting-IP")) headers.set("CF-Connecting-IP", freshIp());
  return exports.default.fetch(new Request(BASE + path, { ...init, headers }));
}

interface Created {
  code: string;
  hostToken: string;
}

async function createRoom(): Promise<Created> {
  const res = await call("/api/rooms", { method: "POST", headers: ORIGIN });
  expect(res.status).toBe(201);
  return (await res.json()) as Created;
}

function stubFor(code: string) {
  return env.ROOMS.get(env.ROOMS.idFromName(code));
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

  /** True if a message of this type has arrived (without consuming it). */
  has(type: string): boolean {
    return this.messages.some((m) => m.type === type);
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

interface ConnectOpts {
  sid?: string;
  token?: string;
  headers?: HeadersInit;
}

async function connect(code: string, role: string, opts: ConnectOpts = {}): Promise<Client> {
  const q = new URLSearchParams({ role });
  if (opts.sid) q.set("sid", opts.sid);
  if (opts.token) q.set("token", opts.token);
  const res = await call(`/api/rooms/${code}/ws?${q}`, {
    headers: { Upgrade: "websocket", ...ORIGIN, ...(opts.headers ?? {}) },
  });
  expect(res.status).toBe(101);
  return new Client(res.webSocket!);
}

function connectHost(room: Created, sid?: string): Promise<Client> {
  return connect(room.code, "host", { token: room.hostToken, sid });
}

async function welcome(c: Client): Promise<string> {
  const m = await c.next((m) => m.type === "welcome");
  return m.id as string;
}

async function pendingOf(code: string): Promise<PendingMap> {
  return runInDurableObject(stubFor(code), async (_r: Room, state) => (await state.storage.get<PendingMap>(PENDING_KEY)) ?? {});
}

/** Waits until the room has processed a socket close for `id` (its grace period started). */
async function waitPending(code: string, id: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if ((await pendingOf(code))[id]) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`no pending leave for ${id}`);
}

/** Moves every grace deadline into the past and runs the alarm, as if 15 s had passed. */
async function expireGrace(code: string): Promise<void> {
  const stub = stubFor(code);
  await runInDurableObject(stub, async (_r: Room, state) => {
    const pending = (await state.storage.get<PendingMap>(PENDING_KEY)) ?? {};
    for (const p of Object.values(pending)) p.at = 0;
    await state.storage.put(PENDING_KEY, pending);
    await state.storage.setAlarm(Date.now() + 60_000); // make sure one is scheduled
  });
  await runDurableObjectAlarm(stub);
}

/** Lets in-flight messages arrive before asserting that something did NOT arrive. */
const settle = () => new Promise((r) => setTimeout(r, 150));

describe("HTTP API", () => {
  it("creates rooms with valid, distinct codes and a host token stored only as a hash", async () => {
    const a = await createRoom();
    const b = await createRoom();
    expect(a.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
    expect(a.code).not.toBe(b.code);
    expect(a.hostToken).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(a.hostToken).not.toBe(b.hostToken);

    const stored = await runInDurableObject(stubFor(a.code), async (_r: Room, state) => state.storage.list());
    expect(stored.get(TOKEN_HASH_KEY)).toBe(await hashHostToken(a.hostToken));
    expect(JSON.stringify([...stored.entries()])).not.toContain(a.hostToken);
  });

  it("rejects wrong methods, origins, paths and parameters with JSON errors", async () => {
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

    for (const sid of ["short", "x".repeat(33), "bad sid!", "a/b/c/d/e"]) {
      res = await call(`/api/rooms/K7QF/ws?role=listener&sid=${encodeURIComponent(sid)}`, { headers: { Upgrade: "websocket" } });
      expect(res.status, sid).toBe(400);
      expect(await res.json()).toEqual({ type: "error", reason: "bad-sid" });
    }

    res = await call(`/api/rooms/K7QF/ws?role=host&token=${"t".repeat(65)}`, { headers: { Upgrade: "websocket" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ type: "error", reason: "bad-token" });

    res = await call("/api/nope");
    expect(res.status).toBe(404);
  });

  it("allows localhost dev origins", async () => {
    const res = await call("/api/rooms", { method: "POST", headers: { Origin: "http://localhost:8787" } });
    expect(res.status).toBe(201);
  });

  it("rate-limits room creation per client IP with 429", async () => {
    const headers = { ...ORIGIN, "CF-Connecting-IP": "203.0.113.7" };
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await call("/api/rooms", { method: "POST", headers })).status);
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(201));
    expect(statuses.slice(10)).toEqual([429, 429]);
    const res = await call("/api/rooms", { method: "POST", headers });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(await res.json()).toEqual({ type: "error", reason: "rate-limited" });
    // Another IP is unaffected.
    expect((await call("/api/rooms", { method: "POST", headers: ORIGIN })).status).toBe(201);
  });

  it("rate-limits listener joins per client IP with 429, but not hosts", async () => {
    const room = await createRoom();
    const headers = { Upgrade: "websocket", ...ORIGIN, "CF-Connecting-IP": "203.0.113.8" };
    const statuses: number[] = [];
    // Unknown room: every attempt is a refused join, exactly what code guessing looks like.
    for (let i = 0; i < 62; i++) {
      const res = await call(`/api/rooms/ZZZ${i % 2 ? "Y" : "Z"}/ws?role=listener`, { headers });
      statuses.push(res.status);
      res.webSocket?.accept();
      res.webSocket?.close();
    }
    expect(statuses.slice(0, 60)).toEqual(Array(60).fill(101));
    expect(statuses.slice(60)).toEqual([429, 429]);
    const res = await call(`/api/rooms/${room.code}/ws?role=host&token=${room.hostToken}`, { headers });
    expect(res.status).toBe(101);
    res.webSocket?.accept();
    res.webSocket?.close();
  });
});

describe("Room signaling", () => {
  it("relays signals between host and listener and reports leaves after the grace period", async () => {
    const room = await createRoom();
    const host = await connectHost(room);
    const hostId = await welcome(host);

    const listener = await connect(room.code.toLowerCase(), "listener"); // codes are case-insensitive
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
    await waitPending(room.code, listenerId);
    await settle();
    expect(host.has("peer-left")).toBe(false); // not yet: grace period

    await expireGrace(room.code);
    expect(await host.next((m) => m.type === "peer-left")).toEqual({ type: "peer-left", id: listenerId });
    expect(await pendingOf(room.code)).toEqual({});
    host.close();
  });

  it("enforces relay rules and the 64 KiB limit", async () => {
    const room = await createRoom();
    const host = await connectHost(room);
    const hostId = await welcome(host);
    const a = await connect(room.code, "listener");
    const aId = await welcome(a);
    const b = await connect(room.code, "listener");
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

  it("uses the client's sid as peer id and keeps it across a reconnect within the grace period", async () => {
    const room = await createRoom();
    const host = await connectHost(room, "host-sid-0001");
    expect(await welcome(host)).toBe("host-sid-0001");

    const sid = "phone_A-123456";
    const l1 = await connect(room.code, "listener", { sid });
    expect(await welcome(l1)).toBe(sid);
    expect(await host.next((m) => m.type === "peer-joined")).toEqual({ type: "peer-joined", id: sid });

    // Socket drops, the phone comes back with the same sid.
    l1.close();
    await waitPending(room.code, sid);
    const l2 = await connect(room.code, "listener", { sid });
    expect(await welcome(l2)).toBe(sid);
    expect(await host.next((m) => m.type === "peer-joined")).toEqual({ type: "peer-joined", id: sid });
    expect(await pendingOf(room.code)).toEqual({});

    // Even once the original deadline has passed, nothing is announced.
    await expireGrace(room.code);
    await settle();
    expect(host.has("peer-left")).toBe(false);

    // Signals reach the new socket.
    host.send({ type: "signal", to: sid, data: { kind: "ice", candidate: null } });
    expect((await l2.next((m) => m.type === "signal")).from).toBe("host-sid-0001");
    host.close();
    l2.close();
  });

  it("replaces a still-attached socket with the same sid without peer-left", async () => {
    const room = await createRoom();
    const host = await connectHost(room);
    await welcome(host);
    const sid = "same-phone-sid";
    const old = await connect(room.code, "listener", { sid });
    await welcome(old);
    await host.next((m) => m.type === "peer-joined");

    const fresh = await connect(room.code, "listener", { sid });
    expect(await welcome(fresh)).toBe(sid);
    expect(await old.next((m) => m.type === "error")).toEqual({ type: "error", reason: "replaced" });
    expect(await old.waitClosed()).toEqual({ code: 1000, reason: "replaced" });
    expect(await host.next((m) => m.type === "peer-joined")).toEqual({ type: "peer-joined", id: sid });

    await settle();
    expect(await pendingOf(room.code)).toEqual({});
    await expireGrace(room.code);
    await settle();
    expect(host.has("peer-left")).toBe(false);
    host.close();
    fresh.close();
  });

  it("refuses a sid already used by the other role", async () => {
    const room = await createRoom();
    const host = await connectHost(room, "the-host-sid");
    await welcome(host);
    const imposter = await connect(room.code, "listener", { sid: "the-host-sid" });
    expect(await imposter.next()).toEqual({ type: "error", reason: "forbidden" });
    expect((await imposter.waitClosed()).code).toBe(4003);
    host.close();
  });

  it("requires the host token: missing or wrong token is forbidden (4003)", async () => {
    const room = await createRoom();
    const other = await createRoom();

    const none = await connect(room.code, "host");
    expect(await none.next()).toEqual({ type: "error", reason: "forbidden" });
    expect(await none.waitClosed()).toEqual({ code: 4003, reason: "forbidden" });

    const wrong = await connect(room.code, "host", { token: other.hostToken });
    expect(await wrong.next()).toEqual({ type: "error", reason: "forbidden" });
    expect((await wrong.waitClosed()).code).toBe(4003);

    const right = await connectHost(room);
    await welcome(right);
    right.close();
  });

  it("lets a host with the valid token replace an existing host socket without host-left", async () => {
    const room = await createRoom();
    const stale = await connectHost(room, "pc-before-sleep");
    await welcome(stale);
    const l = await connect(room.code, "listener", { sid: "listener-sid-1" });
    await welcome(l);

    const fresh = await connectHost(room, "pc-after-sleep");
    const m = await fresh.next((m) => m.type === "welcome");
    expect(m).toEqual({ type: "welcome", id: "pc-after-sleep", role: "host", peers: ["listener-sid-1"] });
    expect(await fresh.next((m) => m.type === "peer-joined")).toEqual({ type: "peer-joined", id: "listener-sid-1" });
    expect(await stale.waitClosed()).toEqual({ code: 1000, reason: "replaced" });
    expect(await l.next((m) => m.type === "host-joined")).toEqual({ type: "host-joined" });

    await settle();
    await expireGrace(room.code);
    await settle();
    expect(l.has("host-left")).toBe(false);

    // The listener's "host" alias now reaches the new host.
    l.send({ type: "signal", to: "host", data: { kind: "hello" } });
    expect((await fresh.next((m) => m.type === "signal")).from).toBe("listener-sid-1");
    fresh.close();
    l.close();
  });

  it("keeps listeners through a host reconnect within the grace period", async () => {
    const room = await createRoom();
    const hostSid = "host-sid-reconnect";
    const host = await connectHost(room, hostSid);
    await welcome(host);
    const l = await connect(room.code, "listener", { sid: "listener-sid-2" });
    await welcome(l);

    host.close();
    await waitPending(room.code, hostSid);
    // While the host is in its grace period, phones may still (re)join.
    const late = await connect(room.code, "listener", { sid: "listener-sid-3" });
    expect(await welcome(late)).toBe("listener-sid-3");

    const back = await connectHost(room, hostSid);
    const m = await back.next((m) => m.type === "welcome");
    expect(m.id).toBe(hostSid);
    expect([...(m.peers as string[])].sort()).toEqual(["listener-sid-2", "listener-sid-3"]);
    await l.next((m) => m.type === "host-joined");

    await expireGrace(room.code);
    await settle();
    expect(l.has("host-left")).toBe(false);
    back.close();
    l.close();
    late.close();
  });

  it("sends host-left after the grace period, keeps listeners attached, and lists them for a returning host", async () => {
    const room = await createRoom();
    const host = await connectHost(room);
    await welcome(host);
    const l = await connect(room.code, "listener");
    const lId = await welcome(l);

    host.close();
    await settle();
    expect(l.has("host-left")).toBe(false);
    await expireGrace(room.code);
    expect(await l.next((m) => m.type === "host-left")).toEqual({ type: "host-left" });
    expect(l.closed).toBeNull();

    // With the host gone for good, new phones are told no-host.
    const newcomer = await connect(room.code, "listener");
    expect(await newcomer.next()).toEqual({ type: "error", reason: "no-host" });
    expect(await newcomer.waitClosed()).toEqual({ code: 4004, reason: "no-host" });

    const host2 = await connectHost(room);
    const host2Id = await welcome(host2);
    expect(await host2.next((m) => m.type === "peer-joined")).toEqual({ type: "peer-joined", id: lId });
    await l.next((m) => m.type === "host-joined");

    l.send({ type: "signal", to: host2Id, data: { kind: "answer", sdp: "x" } });
    expect((await host2.next((m) => m.type === "signal")).from).toBe(lId);
    host2.close();
    l.close();
  });

  it("tells unknown-room apart from no-host", async () => {
    const unknown = await connect("ZZZZ", "listener");
    expect(await unknown.next()).toEqual({ type: "error", reason: "unknown-room" });
    expect(await unknown.waitClosed()).toEqual({ code: 4004, reason: "unknown-room" });

    const room = await createRoom();
    const early = await connect(room.code, "listener");
    expect(await early.next()).toEqual({ type: "error", reason: "no-host" });
    expect(await early.waitClosed()).toEqual({ code: 4004, reason: "no-host" });

    const host = await connect("YYYY", "host", { token: room.hostToken });
    // A host token cannot match a room that does not exist; hosts are told "forbidden" so
    // host connections reveal nothing about which codes exist. The PC page then makes a new room.
    expect(await host.next()).toEqual({ type: "error", reason: "forbidden" });
    expect((await host.waitClosed()).code).toBe(4003);
  });

  it("caps listeners at 16 with 4029, counting phones in their grace period", async () => {
    const room = await createRoom();
    const host = await connectHost(room);
    await welcome(host);
    const listeners: Client[] = [];
    for (let i = 0; i < 16; i++) {
      const l = await connect(room.code, "listener", { sid: `listener-${String(i).padStart(4, "0")}` });
      await welcome(l);
      listeners.push(l);
    }
    const extra = await connect(room.code, "listener");
    expect(await extra.next()).toEqual({ type: "error", reason: "room-full" });
    expect((await extra.waitClosed()).code).toBe(4029);

    // A phone that dropped keeps its slot during the grace period and can come back...
    const dropped = listeners.pop()!;
    dropped.close();
    await waitPending(room.code, "listener-0015");
    const stillFull = await connect(room.code, "listener");
    expect(await stillFull.next()).toEqual({ type: "error", reason: "room-full" });
    const back = await connect(room.code, "listener", { sid: "listener-0015" });
    expect(await welcome(back)).toBe("listener-0015");

    // ...and frees it once the grace period is over.
    back.close();
    await waitPending(room.code, "listener-0015");
    await expireGrace(room.code);
    await host.next((m) => m.type === "peer-left");
    const late = await connect(room.code, "listener");
    await welcome(late);

    host.close();
    for (const l of [...listeners, late]) l.close();
  });

  it("forgets a room 10 minutes after it became empty, not before, and not while occupied", async () => {
    const room = await createRoom();
    const stub = stubFor(room.code);
    const created = () => runInDurableObject(stub, (_r: Room, state) => state.storage.get("createdAt"));

    const alarmAt = () => runInDurableObject(stub, (_r: Room, state) => state.storage.getAlarm());
    expect(await alarmAt()).not.toBeNull(); // armed at creation for the empty-room expiry

    const host = await connectHost(room, "expiry-host-sid");
    await welcome(host);
    expect(await alarmAt()).toBeNull(); // nothing to do while occupied
    await runDurableObjectAlarm(stub); // a stray alarm must not forget an occupied room
    expect(await created()).toBeDefined();

    host.close();
    await waitPending(room.code, "expiry-host-sid");

    // Grace period over, but the room has only just become empty: it stays.
    await expireGrace(room.code);
    expect(await created()).toBeDefined();
    expect(await alarmAt()).not.toBeNull(); // re-armed for emptyAt + 10 min

    // Ten minutes later (emptyAt moved into the past) the alarm forgets it.
    await runInDurableObject(stub, async (_r: Room, state) => {
      await state.storage.put(EMPTY_AT_KEY, Date.now() - 10 * 60 * 1000 - 1);
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await created()).toBeUndefined();

    const again = await connectHost(room);
    // A host token cannot match a room that does not exist; hosts are told "forbidden" so
    // host connections reveal nothing about which codes exist. The PC page then makes a new room.
    expect(await again.next()).toEqual({ type: "error", reason: "forbidden" });
    expect((await again.waitClosed()).code).toBe(4003);

    // The forgotten code can be claimed again.
    expect(await stub.claim(await hashHostToken("x"))).toBe(true);
  });
});
