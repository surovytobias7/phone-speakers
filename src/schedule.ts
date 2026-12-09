/**
 * Pure scheduling rules for a room's single Durable Object alarm: pending "left"
 * notifications (grace period after a socket closes) and the empty-room expiry.
 */
import type { Role } from "./relay";

/** A peer whose socket closed; `peer-left` / `host-left` is sent at `at` unless it came back. */
export interface PendingLeave {
  role: Role;
  at: number;
}

export type PendingMap = Record<string, PendingLeave>;

/** Splits pending entries into those due at `now` and the rest. */
export function splitDue(pending: PendingMap, now: number): { due: [string, PendingLeave][]; rest: PendingMap } {
  const due: [string, PendingLeave][] = [];
  const rest: PendingMap = {};
  for (const [id, p] of Object.entries(pending)) {
    if (p.at <= now) due.push([id, p]);
    else rest[id] = p;
  }
  return { due, rest };
}

/**
 * Next alarm time: the earliest pending deadline and, while the room has no sockets,
 * the empty-room expiry (`emptyAt + ttl`). Null if nothing is scheduled.
 */
export function nextAlarm(pending: PendingMap, emptyAt: number | null, ttl: number): number | null {
  let next: number | null = emptyAt === null ? null : emptyAt + ttl;
  for (const p of Object.values(pending)) {
    if (next === null || p.at < next) next = p.at;
  }
  return next;
}
