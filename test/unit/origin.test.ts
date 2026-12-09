import { describe, expect, it } from "vitest";
import { PRODUCTION_ORIGIN, isAllowedOrigin } from "../../src/origin";

describe("isAllowedOrigin", () => {
  it("allows a missing Origin header", () => {
    expect(isAllowedOrigin(null)).toBe(true);
    expect(isAllowedOrigin(undefined)).toBe(true);
  });

  it("allows the production origin only over https", () => {
    expect(PRODUCTION_ORIGIN).toBe("https://speakers.surovytobias.com");
    expect(isAllowedOrigin("https://speakers.surovytobias.com")).toBe(true);
    expect(isAllowedOrigin("http://speakers.surovytobias.com")).toBe(false);
    expect(isAllowedOrigin("https://speakers.surovytobias.com:8443")).toBe(false);
  });

  it("rejects look-alike and foreign origins", () => {
    for (const o of [
      "https://evil.example",
      "https://surovytobias.com",
      "https://speakers.surovytobias.com.evil.example",
      "https://evilspeakers.surovytobias.com",
      "https://localhost.evil.example",
      "https://127.0.0.1.nip.io",
      "null",
      "",
      "file://",
      "chrome-extension://abc",
      "ws://localhost:8787",
    ]) {
      expect(isAllowedOrigin(o), o).toBe(false);
    }
  });

  it("allows localhost and loopback dev origins on any port", () => {
    for (const o of [
      "http://localhost",
      "http://localhost:8787",
      "https://localhost:8787",
      "http://app.localhost:5173",
      "http://127.0.0.1:8787",
      "http://127.1.2.3",
      "http://[::1]:8787",
    ]) {
      expect(isAllowedOrigin(o), o).toBe(true);
    }
  });

  it("allows same-origin requests (wrangler dev rewrites Origin to the route host)", () => {
    const url = new URL("http://speakers.surovytobias.com/api/rooms");
    expect(isAllowedOrigin("http://speakers.surovytobias.com", url)).toBe(true);
    expect(isAllowedOrigin("http://speakers.surovytobias.com")).toBe(false);
    expect(isAllowedOrigin("https://phone-speakers.example.workers.dev", "https://phone-speakers.example.workers.dev/api/rooms")).toBe(true);
    expect(isAllowedOrigin("https://evil.example", url)).toBe(false);
    expect(isAllowedOrigin("https://speakers.surovytobias.com:444", url)).toBe(false);
  });

  it("allows private LAN IPv4 ranges only", () => {
    for (const o of ["http://10.0.0.5:8787", "https://172.16.0.1", "http://172.31.255.255", "https://192.168.1.20:8787"]) {
      expect(isAllowedOrigin(o), o).toBe(true);
    }
    for (const o of ["http://172.15.0.1", "http://172.32.0.1", "http://192.169.1.1", "http://8.8.8.8", "http://11.0.0.1"]) {
      expect(isAllowedOrigin(o), o).toBe(false);
    }
  });
});
