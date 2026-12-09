// Shared WebSocket signaling client (see docs/protocol.md).
// No DOM access at import time. Uses `location` / `WebSocket` only when connect() is called.

/** Exact ping string: the server answers it with an auto-response without waking up. */
const PING = JSON.stringify({ type: 'ping' });
const PING_INTERVAL_MS = 20_000;
const BACKOFF_MIN_MS = 1_000;
const BACKOFF_MAX_MS = 15_000;

/** Close codes defined by the protocol. */
export const CLOSE = Object.freeze({
  NO_HOST: 4004,
  HOST_TAKEN: 4009,
  ROOM_FULL: 4029,
});

/**
 * Build the WebSocket URL for a room.
 * @param {string} code normalised room code
 * @param {'host' | 'listener'} role
 * @param {{ protocol: string, host: string }} [loc] defaults to window.location
 * @returns {string}
 */
export function roomSocketUrl(code, role, loc = globalThis.location) {
  const scheme = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${loc.host}/api/rooms/${encodeURIComponent(code)}/ws?role=${role}`;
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
