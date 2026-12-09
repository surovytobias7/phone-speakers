import { describe, expect, it } from "vitest";
import { allow, clientKey, type Limiter } from "../../src/ratelimit";

/** Fake of the Workers Rate Limiting binding: `limit` successes per key. */
function fakeLimiter(limit: number): Limiter & { keys: string[] } {
  const counts = new Map<string, number>();
  const keys: string[] = [];
  return {
    keys,
    async limit({ key }) {
      keys.push(key);
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { success: n <= limit };
    },
  };
}

describe("rate limit helper", () => {
  it("keys by CF-Connecting-IP", () => {
    expect(clientKey(new Request("https://x/", { headers: { "CF-Connecting-IP": "198.51.100.1" } }))).toBe("198.51.100.1");
    expect(clientKey(new Request("https://x/"))).toBe("unknown");
  });

  it("allows until the binding says no, per key", async () => {
    const l = fakeLimiter(2);
    expect(await allow(l, "a")).toBe(true);
    expect(await allow(l, "a")).toBe(true);
    expect(await allow(l, "a")).toBe(false);
    expect(await allow(l, "b")).toBe(true);
    expect(l.keys).toEqual(["a", "a", "a", "b"]);
  });

  it("fails open without a binding or when the binding throws", async () => {
    expect(await allow(undefined, "a")).toBe(true);
    const broken: Limiter = {
      limit: async () => {
        throw new Error("down");
      },
    };
    const err = console.error;
    console.error = () => {};
    try {
      expect(await allow(broken, "a")).toBe(true);
    } finally {
      console.error = err;
    }
  });
});
