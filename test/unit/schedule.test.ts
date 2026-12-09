import { describe, expect, it } from "vitest";
import { nextAlarm, splitDue, type PendingMap } from "../../src/schedule";

const TTL = 600_000;

describe("splitDue", () => {
  it("separates due grace deadlines from later ones", () => {
    const pending: PendingMap = { a: { role: "listener", at: 100 }, b: { role: "host", at: 200 }, c: { role: "listener", at: 150 } };
    const { due, rest } = splitDue(pending, 150);
    expect(due.map(([id]) => id).sort()).toEqual(["a", "c"]);
    expect(rest).toEqual({ b: { role: "host", at: 200 } });
    expect(splitDue({}, 0)).toEqual({ due: [], rest: {} });
  });
});

describe("nextAlarm", () => {
  it("is the earliest grace deadline or the empty-room expiry", () => {
    expect(nextAlarm({}, null, TTL)).toBeNull();
    expect(nextAlarm({}, 1000, TTL)).toBe(1000 + TTL);
    expect(nextAlarm({ a: { role: "listener", at: 5000 } }, null, TTL)).toBe(5000);
    expect(nextAlarm({ a: { role: "listener", at: 5000 }, b: { role: "host", at: 3000 } }, 1000, TTL)).toBe(3000);
    expect(nextAlarm({ a: { role: "listener", at: TTL + 5000 } }, 1000, TTL)).toBe(1000 + TTL);
  });
});
