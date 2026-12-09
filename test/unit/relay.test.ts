import { describe, expect, it } from "vitest";
import {
  CLOSE_FORBIDDEN,
  CLOSE_NOT_FOUND,
  CLOSE_ROOM_FULL,
  MAX_LISTENERS,
  MAX_MESSAGE_BYTES,
  PING_TEXT,
  PONG_TEXT,
  admit,
  canRelay,
  parseClientMessage,
  parseRole,
  resolveTarget,
} from "../../src/relay";

describe("parseRole", () => {
  it("accepts only host and listener", () => {
    expect(parseRole("host")).toBe("host");
    expect(parseRole("listener")).toBe("listener");
    expect(parseRole("HOST")).toBeNull();
    expect(parseRole("")).toBeNull();
    expect(parseRole(null)).toBeNull();
  });
});

describe("ping auto-response strings", () => {
  it("are the exact JSON from the protocol", () => {
    expect(PING_TEXT).toBe('{"type":"ping"}');
    expect(PONG_TEXT).toBe('{"type":"pong"}');
  });
});

describe("parseClientMessage", () => {
  it("parses signal and ping", () => {
    expect(parseClientMessage('{"type":"signal","to":"abc","data":{"kind":"ice","candidate":null}}')).toEqual({
      ok: true,
      msg: { type: "signal", to: "abc", data: { kind: "ice", candidate: null } },
    });
    expect(parseClientMessage('{ "type": "ping" }')).toEqual({ ok: true, msg: { type: "ping" } });
  });

  it("rejects binary, malformed and unknown messages", () => {
    expect(parseClientMessage(new ArrayBuffer(4))).toEqual({ ok: false, reason: "binary" });
    expect(parseClientMessage("not json")).toEqual({ ok: false, reason: "bad-json" });
    expect(parseClientMessage("[]")).toEqual({ ok: false, reason: "bad-message" });
    expect(parseClientMessage("null")).toEqual({ ok: false, reason: "bad-message" });
    expect(parseClientMessage('{"type":"welcome"}')).toEqual({ ok: false, reason: "bad-message" });
    expect(parseClientMessage('{"type":"signal","data":{}}')).toEqual({ ok: false, reason: "bad-message" });
    expect(parseClientMessage('{"type":"signal","to":"","data":{}}')).toEqual({ ok: false, reason: "bad-message" });
    expect(parseClientMessage('{"type":"signal","to":5,"data":{}}')).toEqual({ ok: false, reason: "bad-message" });
    expect(parseClientMessage('{"type":"signal","to":"a"}')).toEqual({ ok: false, reason: "bad-message" });
  });

  it("enforces the 64 KiB limit in UTF-8 bytes", () => {
    const wrap = (pad: string) => `{"type":"signal","to":"a","data":"${pad}"}`;
    const overhead = wrap("").length;
    const exact = wrap("x".repeat(MAX_MESSAGE_BYTES - overhead));
    expect(new TextEncoder().encode(exact).byteLength).toBe(MAX_MESSAGE_BYTES);
    expect(parseClientMessage(exact).ok).toBe(true);
    expect(parseClientMessage(wrap("x".repeat(MAX_MESSAGE_BYTES - overhead + 1)))).toEqual({
      ok: false,
      reason: "too-large",
    });
    // Multi-byte characters: fewer UTF-16 units than the limit but more UTF-8 bytes.
    const multi = wrap("é".repeat(MAX_MESSAGE_BYTES / 2));
    expect(multi.length).toBeLessThan(MAX_MESSAGE_BYTES);
    expect(parseClientMessage(multi)).toEqual({ ok: false, reason: "too-large" });
  });
});

describe("canRelay", () => {
  const host = { id: "h1", role: "host" as const };
  const l1 = { id: "l1", role: "listener" as const };
  const listeners = new Set(["l1", "l2"]);

  it("listeners may only address the host", () => {
    expect(canRelay(l1, "h1", "h1", listeners)).toBe(true);
    expect(canRelay(l1, "l2", "h1", listeners)).toBe(false);
    expect(canRelay(l1, "l1", "h1", listeners)).toBe(false);
    expect(canRelay(l1, "h1", null, listeners)).toBe(false);
    expect(canRelay(l1, "nobody", "h1", listeners)).toBe(false);
  });

  it("the host may address any connected listener", () => {
    expect(canRelay(host, "l1", "h1", listeners)).toBe(true);
    expect(canRelay(host, "l2", "h1", listeners)).toBe(true);
    expect(canRelay(host, "l3", "h1", listeners)).toBe(false);
    expect(canRelay(host, "h1", "h1", listeners)).toBe(false);
  });
});

describe("admit", () => {
  const base = { roomExists: true, tokenOk: false, hostPresent: false, listenerCount: 0, idClash: false };

  it("admits a host only with the room's token, replacing any existing host", () => {
    expect(admit("host", { ...base, tokenOk: true })).toEqual({ ok: true });
    expect(admit("host", { ...base, tokenOk: true, hostPresent: true })).toEqual({ ok: true });
    expect(admit("host", base)).toEqual({ ok: false, code: CLOSE_FORBIDDEN, reason: "forbidden" });
    // Without a token the answer is the same whether or not the room exists (no code enumeration).
    expect(admit("host", { ...base, roomExists: false })).toEqual({ ok: false, code: CLOSE_FORBIDDEN, reason: "forbidden" });
    expect(admit("host", { ...base, tokenOk: true, roomExists: false })).toEqual({
      ok: false,
      code: CLOSE_NOT_FOUND,
      reason: "unknown-room",
    });
  });

  it("tells unknown-room apart from no-host for listeners", () => {
    expect(admit("listener", { ...base, roomExists: false })).toEqual({ ok: false, code: CLOSE_NOT_FOUND, reason: "unknown-room" });
    expect(admit("listener", base)).toEqual({ ok: false, code: CLOSE_NOT_FOUND, reason: "no-host" });
    expect(admit("listener", { ...base, hostPresent: true })).toEqual({ ok: true });
  });

  it("refuses an id that the other role already uses", () => {
    expect(admit("listener", { ...base, hostPresent: true, idClash: true })).toEqual({
      ok: false,
      code: CLOSE_FORBIDDEN,
      reason: "forbidden",
    });
    expect(admit("host", { ...base, tokenOk: true, idClash: true }).ok).toBe(false);
  });

  it("caps listeners at 16", () => {
    expect(MAX_LISTENERS).toBe(16);
    expect(admit("listener", { ...base, hostPresent: true, listenerCount: 15 })).toEqual({ ok: true });
    expect(admit("listener", { ...base, hostPresent: true, listenerCount: 16 })).toEqual({
      ok: false,
      code: CLOSE_ROOM_FULL,
      reason: "room-full",
    });
  });
});

describe("resolveTarget", () => {
  const host = { id: "h1", role: "host" as const };
  const l1 = { id: "l1", role: "listener" as const };

  it("maps the host alias to the host id for listeners", () => {
    expect(resolveTarget(l1, "host", "h1")).toBe("h1");
    expect(resolveTarget(l1, "h1", "h1")).toBe("h1");
  });

  it("leaves the alias unresolved without a host or for the host itself", () => {
    expect(resolveTarget(l1, "host", null)).toBe("host");
    expect(resolveTarget(host, "host", "h1")).toBe("host");
  });
});
