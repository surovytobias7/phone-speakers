/** Room-code and peer-id helpers. Pure functions, no Workers runtime needed. */

/** 32 symbols: A-Z without I and O, digits 2-9 (no 0/O/1/I confusion). */
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 4;

const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** Fills `bytes` in place with random values (like crypto.getRandomValues). */
export type RandomFill = (bytes: Uint8Array) => unknown;

const defaultFill: RandomFill = (bytes) => crypto.getRandomValues(bytes);

/**
 * Generates a random room code. The alphabet has exactly 32 symbols, so taking the low
 * 5 bits of each random byte is unbiased.
 */
export function generateCode(fill: RandomFill = defaultFill): string {
  const bytes = new Uint8Array(CODE_LENGTH);
  fill(bytes);
  let out = "";
  for (const b of bytes) out += CODE_ALPHABET[b & 31];
  return out;
}

/** Upper-cases and trims user input; returns null if it is not a well-formed code. */
export function normalizeCode(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;
  const code = input.trim().toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

export function isValidCode(code: string): boolean {
  return CODE_RE.test(code);
}

const PEER_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
export const PEER_ID_LENGTH = 8;

/** Short random peer id (8 chars of [a-z0-9], ~41 bits). Uses rejection sampling to avoid bias. */
export function generatePeerId(fill: RandomFill = defaultFill): string {
  const n = PEER_ID_ALPHABET.length; // 36
  const limit = 256 - (256 % n); // 252
  let out = "";
  while (out.length < PEER_ID_LENGTH) {
    const bytes = new Uint8Array(PEER_ID_LENGTH * 2);
    fill(bytes);
    for (const b of bytes) {
      if (b < limit) out += PEER_ID_ALPHABET[b % n];
      if (out.length === PEER_ID_LENGTH) break;
    }
  }
  return out;
}

/** Client-chosen session id: 8-32 chars of [A-Za-z0-9_-] (see docs/protocol.md). */
const SID_RE = /^[A-Za-z0-9_-]{8,32}$/;

export function isValidSid(value: string | null | undefined): value is string {
  return typeof value === "string" && SID_RE.test(value);
}
