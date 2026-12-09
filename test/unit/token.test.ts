import { describe, expect, it } from "vitest";
import { MAX_TOKEN_LENGTH, base64url, generateHostToken, hashHostToken, verifyHostToken } from "../../src/token";

describe("host tokens", () => {
  it("are 128-bit random, base64url without padding", () => {
    const t = generateHostToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(generateHostToken()).not.toBe(t);
    expect(generateHostToken((b) => b.fill(0xff))).toBe("_____________________w");
  });

  it("base64url maps + and / and drops padding", () => {
    expect(base64url(new Uint8Array([0xfb, 0xff]))).toBe("-_8");
    expect(base64url(new Uint8Array([]))).toBe("");
  });

  it("hash as lower-case hex SHA-256", async () => {
    expect(await hashHostToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("verify against the stored hash only", async () => {
    const t = generateHostToken();
    const h = await hashHostToken(t);
    expect(await verifyHostToken(t, h)).toBe(true);
    expect(await verifyHostToken(t + "x", h)).toBe(false);
    expect(await verifyHostToken(generateHostToken(), h)).toBe(false);
    expect(await verifyHostToken(null, h)).toBe(false);
    expect(await verifyHostToken("", h)).toBe(false);
    expect(await verifyHostToken("x".repeat(MAX_TOKEN_LENGTH + 1), h)).toBe(false);
    expect(await verifyHostToken(t, undefined)).toBe(false); // room without a token (pre-token rooms)
    expect(await verifyHostToken(t, "")).toBe(false);
  });
});
