import { describe, expect, it } from "vitest";
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  PEER_ID_LENGTH,
  generateCode,
  generatePeerId,
  isValidCode,
  normalizeCode,
} from "../../src/code";

describe("room codes", () => {
  it("alphabet has 32 unambiguous symbols", () => {
    expect(CODE_ALPHABET).toHaveLength(32);
    expect(new Set(CODE_ALPHABET).size).toBe(32);
    for (const c of "01IO") expect(CODE_ALPHABET).not.toContain(c);
  });

  it("generates valid 4-character codes", () => {
    for (let i = 0; i < 1000; i++) {
      const code = generateCode();
      expect(code).toHaveLength(CODE_LENGTH);
      expect(isValidCode(code)).toBe(true);
    }
  });

  it("maps every byte value onto the alphabet without bias", () => {
    const counts = new Map<string, number>();
    for (let b = 0; b < 256; b++) {
      const code = generateCode((bytes) => bytes.fill(b));
      counts.set(code[0], (counts.get(code[0]) ?? 0) + 1);
    }
    expect(counts.size).toBe(32);
    for (const n of counts.values()) expect(n).toBe(8);
  });

  it("uses the injected random source", () => {
    expect(generateCode((bytes) => bytes.set([0, 1, 30, 31]))).toBe("AB89");
  });

  it("validates format strictly", () => {
    expect(isValidCode("K7QF")).toBe(true);
    expect(isValidCode("k7qf")).toBe(false);
    expect(isValidCode("K7Q")).toBe(false);
    expect(isValidCode("K7QFF")).toBe(false);
    expect(isValidCode("K0QF")).toBe(false);
    expect(isValidCode("KOQF")).toBe(false);
    expect(isValidCode("K1QF")).toBe(false);
    expect(isValidCode("KIQF")).toBe(false);
    expect(isValidCode("K7Q-")).toBe(false);
  });

  it("normalizes user input", () => {
    expect(normalizeCode(" k7qf ")).toBe("K7QF");
    expect(normalizeCode("K7QF")).toBe("K7QF");
    expect(normalizeCode("k0qf")).toBeNull();
    expect(normalizeCode("")).toBeNull();
    expect(normalizeCode(null)).toBeNull();
    expect(normalizeCode(undefined)).toBeNull();
  });
});

describe("peer ids", () => {
  it("are short lowercase alphanumerics", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const id = generatePeerId();
      expect(id).toMatch(new RegExp(`^[a-z0-9]{${PEER_ID_LENGTH}}$`));
      seen.add(id);
    }
    expect(seen.size).toBe(1000);
  });

  it("rejects biased bytes (>= 252)", () => {
    let call = 0;
    const id = generatePeerId((bytes) => {
      // First batch is all rejectable, second batch is all zero.
      bytes.fill(call++ === 0 ? 255 : 0);
      return bytes;
    });
    expect(id).toBe("aaaaaaaa");
  });
});
