// Shared WebSocket signaling client (see docs/protocol.md).
// No DOM access at import time. Uses `location` / `WebSocket` only when connect() is called.

/** Exact ping string: the server answers it with an auto-response without waking up. */
const PING = JSON.stringify({ type: 'ping' });
const PING_INTERVAL_MS = 20_000;
const BACKOFF_MIN_MS = 1_000;
const BACKOFF_MAX_MS = 15_000;

/** Close codes defined by the protocol. */
export const CLOSE = Object.freeze({
  /** Wrong or missing host token (or an id already used by the other role). */
  FORBIDDEN: 4003,
  /** Reason `unknown-room` (room does not exist / expired) or `no-host` (host absent for now). */
  NOT_FOUND: 4004,
  ROOM_FULL: 4029,
});

/** Close reason (with code 1000) when a newer socket with the same session id took over. */
export const REPLACED = 'replaced';

/** A phone waiting for an absent host gives up after this long. */
export const HOST_WAIT_MAX_MS = 10 * 60 * 1000;

const SID_RE = /^[A-Za-z0-9_-]{8,32}$/;

/**
 * @param {unknown} value
 * @returns {value is string}
 */
export function isValidSid(value) {
  return typeof value === 'string' && SID_RE.test(value);
}

/**
 * Random session id: 12 random bytes as base64url (16 chars).
 * @param {(bytes: Uint8Array<ArrayBuffer>) => unknown} [fill]
 * @returns {string}
 */
export function randomSid(fill = (b) => crypto.getRandomValues(b)) {
  const bytes = new Uint8Array(new ArrayBuffer(12));
  fill(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Stable per-tab session id for a role. It survives reloads and reconnects (sessionStorage),
 * so the server keeps our peer id and the other side keeps its WebRTC connection to us.
 * Host and phone pages keep separate ids in case one tab visits both.
 * @param {'host' | 'listener'} role
 * @param {Pick<Storage, 'getItem' | 'setItem'> | null} [storage]
 * @returns {string}
 */
export function getSessionId(role, storage = safeSessionStorage()) {
  const key = `phone-speakers:sid:${role}`;
  try {
    const saved = storage?.getItem(key);
    if (isValidSid(saved)) return /** @type {string} */ (saved);
  } catch {
    /* storage blocked */
  }
  const sid = randomSid();
  try {
    storage?.setItem(key, sid);
  } catch {
    /* storage blocked: the id then lasts for this page load only */
  }
  return sid;
}

/** @returns {Storage | null} */
function safeSessionStorage() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Build the WebSocket URL for a room.
 * @param {string} code normalised room code
 * @param {'host' | 'listener'} role
 * @param {{ sid?: string, token?: string }} [params]
 * @param {{ protocol: string, host: string }} [loc] defaults to window.location
 * @returns {string}
 */
export function roomSocketUrl(code, role, params = {}, loc = globalThis.location) {
  const scheme = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  const q = new URLSearchParams({ role });
  if (params.sid) q.set('sid', params.sid);
  if (params.token) q.set('token', params.token);
  return `${scheme}//${loc.host}/api/rooms/${encodeURIComponent(code)}/ws?${q}`;
}

/**
 * Why the server closed a socket: the close reason, else the last `{type:"error"}` reason.
 * @param {{ reason?: string, lastError?: string | null }} ev
 * @returns {string}
 */
export function closeWhy(ev) {
  return ev.reason || ev.lastError || '';
}

/**
 * What a phone does when its signaling socket closed.
 * - `room-full`: give up (4029).
 * - `ended`: the room does not exist any more (4004 unknown-room): give up.
 * - `replaced`: this session was opened again in another tab: give up.
 * - `wait-host`: room exists but the host is away (4004 no-host): retry, at most HOST_WAIT_MAX_MS.
 * - `gave-up`: the host has been away for HOST_WAIT_MAX_MS.
 * - `retry`: anything else (network, server restart, 429): retry with backoff.
 * @param {{ code: number, reason?: string, lastError?: string | null }} ev
 * @param {{ hostGoneSince: number | null, now: number }} state
 * @returns {'room-full' | 'ended' | 'replaced' | 'wait-host' | 'gave-up' | 'retry'}
 */
export function listenerCloseAction(ev, state) {
  const why = closeWhy(ev);
  if (ev.code === CLOSE.ROOM_FULL) return 'room-full';
  if (why === REPLACED) return 'replaced';
  if (ev.code === CLOSE.NOT_FOUND) {
    if (why === 'no-host') {
      const since = state.hostGoneSince ?? state.now;
      return state.now - since >= HOST_WAIT_MAX_MS ? 'gave-up' : 'wait-host';
    }
    return 'ended';
  }
  if (ev.code === CLOSE.FORBIDDEN) return 'ended';
  return 'retry';
}

/**
 * What the PC does when its signaling socket closed.
 * - `gone`: the room expired (4004) or our token is not valid for it (4003).
 * - `replaced`: the room was taken over by another tab holding the same token.
 * - `retry`: anything else.
 * @param {{ code: number, reason?: string, lastError?: string | null }} ev
 * @returns {'gone' | 'replaced' | 'retry'}
 */
export function hostCloseAction(ev) {
  if (closeWhy(ev) === REPLACED) return 'replaced';
  if (ev.code === CLOSE.NOT_FOUND || ev.code === CLOSE.FORBIDDEN) return 'gone';
  return 'retry';
}

/**
 * Backoff delay for the n-th consecutive failed attempt (0-based), with ±20 % jitter.
 * @param {number} attempt
 * @param {() => number} [rand]
 * @returns {number}
 */
export function backoffDelay(attempt, rand = Math.random) {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.8 + 0.4 * rand()));
}

/**
 * @typedef {{
 *   url: string,
 *   onMessage: (msg: any) => void,
 *   onOpen?: () => void,
 *   onClose?: (ev: { code: number, reason: string, willReconnect: boolean, lastError: string | null }) => void,
 *   shouldReconnect?: (ev: { code: number, reason: string, lastError: string | null }) => boolean,
 * }} SignalingOptions
 *
 * @typedef {{
 *   send: (msg: object) => boolean,
 *   close: () => void,
 *   reconnectNow: () => void,
 *   readonly connected: boolean,
 * }} Signaling
 */

/**
 * Connect to the signaling server and keep the connection alive:
 * ping every 20 s, reconnect with exponential backoff unless shouldReconnect() says no.
 *
 * @param {SignalingOptions} opts
 * @returns {Signaling}
 */
export function createSignaling(opts) {
  /** @type {WebSocket | null} */
  let ws = null;
  let closedByUser = false;
  let attempt = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let retryTimer = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let pingTimer = null;
  /** @type {string | null} last `{type:"error"}` reason seen on this socket */
  let lastError = null;

  function open() {
    retryTimer = null;
    if (closedByUser) return;
    lastError = null;
    let sock;
    try {
      sock = new WebSocket(opts.url);
    } catch (err) {
      console.error('WebSocket constructor failed', err);
      scheduleRetry({ code: 1006, reason: String(err) });
      return;
    }
    ws = sock;

    sock.onopen = () => {
      if (ws !== sock) return;
      attempt = 0;
      pingTimer = setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) sock.send(PING);
      }, PING_INTERVAL_MS);
      opts.onOpen?.();
    };

    sock.onmessage = (ev) => {
      if (ws !== sock || typeof ev.data !== 'string') return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || msg.type === 'pong') return;
      if (msg.type === 'error') lastError = String(msg.reason ?? 'error');
      opts.onMessage(msg);
    };

    sock.onclose = (ev) => {
      if (ws !== sock) return;
      ws = null;
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = null;
      scheduleRetry({ code: ev.code, reason: ev.reason });
    };
    // onerror is always followed by onclose; nothing to do here.
    sock.onerror = () => {};
  }

  /** @param {{ code: number, reason: string }} ev */
  function scheduleRetry(ev) {
    const info = { ...ev, lastError };
    const willReconnect = !closedByUser && (opts.shouldReconnect ? opts.shouldReconnect(info) : true);
    opts.onClose?.({ ...info, willReconnect });
    if (!willReconnect || closedByUser) return;
    const delay = backoffDelay(attempt++);
    retryTimer = setTimeout(open, delay);
  }

  open();

  return {
    send(msg) {
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify(msg));
      return true;
    },
    close() {
      closedByUser = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (pingTimer) clearInterval(pingTimer);
      retryTimer = pingTimer = null;
      const sock = ws;
      ws = null;
      if (sock && sock.readyState <= WebSocket.OPEN) sock.close(1000, 'bye');
    },
    /** Skip the remaining backoff (e.g. when a phone comes back to the foreground). */
    reconnectNow() {
      if (closedByUser || ws || !retryTimer) return;
      clearTimeout(retryTimer);
      attempt = 0;
      open();
    },
    get connected() {
      return !!ws && ws.readyState === WebSocket.OPEN;
    },
  };
}
