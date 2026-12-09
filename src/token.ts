/** Host tokens: 128-bit random secrets, stored server-side only as a SHA-256 hash. */

export const HOST_TOKEN_BYTES = 16;
/** Upper bound for the `token` query parameter; a real token is 22 characters. */
export const MAX_TOKEN_LENGTH = 64;

const defaultFill = (bytes: Uint8Array) => crypto.getRandomValues(bytes);

export function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** New host token: 16 random bytes, base64url without padding (22 chars). */
export function generateHostToken(fill: (bytes: Uint8Array) => unknown = defaultFill): string {
  const bytes = new Uint8Array(HOST_TOKEN_BYTES);
  fill(bytes);
  return base64url(bytes);
}

/** Lower-case hex SHA-256 of the token's UTF-8 bytes. */
export async function hashHostToken(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** True if `token` hashes to `expectedHash`. Missing or oversized tokens never match. */
export async function verifyHostToken(token: string | null | undefined, expectedHash: string | null | undefined): Promise<boolean> {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) return false;
  if (typeof expectedHash !== "string" || expectedHash.length === 0) return false;
  const actual = await hashHostToken(token);
  // Comparing two hashes: timing reveals nothing useful about the token itself, but keep it constant-time anyway.
  if (actual.length !== expectedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  return diff === 0;
}
