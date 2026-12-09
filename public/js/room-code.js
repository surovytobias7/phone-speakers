// Room code helpers. Pure functions, no DOM access: importable from Node for tests.

/** Alphabet used by the server for room codes (no 0/O/1/I). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Length of a room code. */
export const ROOM_CODE_LENGTH = 4;

const VALID_RE = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

/**
 * Normalise whatever the user typed or pasted into a room code candidate.
 * - accepts a full join URL (`.../join.html?room=k7qf`) and extracts the code,
 * - upper-cases, removes spaces, dashes and any other non-alphanumeric chars,
 * - truncates to ROOM_CODE_LENGTH.
 * The result may still be invalid (e.g. contains O or 1); check with isValidRoomCode.
 *
 * @param {unknown} input
 * @returns {string}
 */
export function normalizeRoomCode(input) {
  if (typeof input !== 'string') return '';
  let s = input.trim();
  const fromUrl = /[?&#]room=([^&#\s]*)/i.exec(s);
  if (fromUrl) {
    try {
      s = decodeURIComponent(fromUrl[1]);
    } catch {
      s = fromUrl[1];
    }
  }
  return s
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

/**
 * @param {unknown} code
 * @returns {boolean} true if `code` is exactly a valid room code (already normalised).
 */
export function isValidRoomCode(code) {
  return typeof code === 'string' && VALID_RE.test(code);
}
