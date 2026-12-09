/** Message parsing and relay rules for the signaling protocol (docs/protocol.md). Pure functions. */

export type Role = "host" | "listener";

export interface Peer {
  id: string;
  role: Role;
}

/** Messages larger than this (UTF-8 bytes) are dropped. */
export const MAX_MESSAGE_BYTES = 64 * 1024;
export const MAX_LISTENERS = 16;

export const CLOSE_NOT_FOUND = 4004;
export const CLOSE_HOST_EXISTS = 4009;
export const CLOSE_ROOM_FULL = 4029;

/** Exact text answered by the Durable Object auto-response without waking it. */
export const PING_TEXT = JSON.stringify({ type: "ping" });
export const PONG_TEXT = JSON.stringify({ type: "pong" });

export type ClientMessage =
  | { type: "signal"; to: string; data: unknown }
  | { type: "ping" };

export type ParseResult =
  | { ok: true; msg: ClientMessage }
  | { ok: false; reason: "binary" | "too-large" | "bad-json" | "bad-message" };

export function parseRole(value: string | null): Role | null {
  return value === "host" || value === "listener" ? value : null;
}

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** Validates a raw WebSocket message from a client. */
export function parseClientMessage(raw: string | ArrayBuffer): ParseResult {
  if (typeof raw !== "string") return { ok: false, reason: "binary" };
  // Cheap pre-check before encoding: a UTF-16 string never has fewer UTF-8 bytes than chars.
  if (raw.length > MAX_MESSAGE_BYTES || utf8Length(raw) > MAX_MESSAGE_BYTES) {
    return { ok: false, reason: "too-large" };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "bad-json" };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, reason: "bad-message" };
  }
  const obj = value as Record<string, unknown>;
  if (obj.type === "ping") return { ok: true, msg: { type: "ping" } };
  if (obj.type === "signal") {
    if (typeof obj.to !== "string" || obj.to.length === 0) return { ok: false, reason: "bad-message" };
    if (!("data" in obj) || obj.data === undefined) return { ok: false, reason: "bad-message" };
    return { ok: true, msg: { type: "signal", to: obj.to, data: obj.data } };
  }
  return { ok: false, reason: "bad-message" };
}

/** Address a listener may use for the host before it has learnt the host's peer id. */
export const HOST_ALIAS = "host";

/** Maps the `"host"` alias used by listeners to the current host's id. */
export function resolveTarget(sender: Peer, to: string, hostId: string | null): string {
  if (sender.role === "listener" && to === HOST_ALIAS && hostId !== null) return hostId;
  return to;
}

/**
 * Decides whether `sender` may address `to`.
 * Listeners may only address the host; the host may address any connected listener.
 * `listenerIds` are the ids of currently connected listeners; `hostId` is null without a host.
 */
export function canRelay(
  sender: Peer,
  to: string,
  hostId: string | null,
  listenerIds: ReadonlySet<string>,
): boolean {
  if (to === sender.id) return false;
  if (sender.role === "listener") return hostId !== null && to === hostId;
  return listenerIds.has(to);
}

export type AdmitResult =
  | { ok: true }
  | { ok: false; code: number; reason: "unknown-room" | "no-host" | "host-exists" | "room-full" };

/** Admission rules for a new connection. */
export function admit(
  role: Role,
  state: { roomExists: boolean; hasHost: boolean; listenerCount: number },
): AdmitResult {
  if (role === "host") {
    if (!state.roomExists) return { ok: false, code: CLOSE_NOT_FOUND, reason: "unknown-room" };
    if (state.hasHost) return { ok: false, code: CLOSE_HOST_EXISTS, reason: "host-exists" };
    return { ok: true };
  }
  if (!state.roomExists || !state.hasHost) return { ok: false, code: CLOSE_NOT_FOUND, reason: "no-host" };
  if (state.listenerCount >= MAX_LISTENERS) return { ok: false, code: CLOSE_ROOM_FULL, reason: "room-full" };
  return { ok: true };
}
