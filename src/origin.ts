/** Origin allow-list for WebSocket upgrades and API calls. Pure, no runtime dependencies. */

export const PRODUCTION_ORIGIN = "https://speakers.surovytobias.com";

/**
 * Returns true if a request with this `Origin` header may use the API.
 * - No Origin header (non-browser clients): allowed; browsers always send it on WebSocket upgrades.
 * - The production origin exactly.
 * - Same-origin requests (Origin equals the request URL's origin). Needed for `wrangler dev`,
 *   which rewrites a same-origin Origin header to the route host (http://speakers.surovytobias.com),
 *   and harmless elsewhere: a cross-site page can never produce a matching Origin.
 * - Dev origins over http or https on any port: localhost (and *.localhost), 127.0.0.0/8, [::1],
 *   and private LAN IPv4 ranges (10/8, 172.16/12, 192.168/16).
 */
export function isAllowedOrigin(origin: string | null | undefined, requestUrl?: URL | string): boolean {
  if (origin === null || origin === undefined) return true;
  if (origin === PRODUCTION_ORIGIN) return true;
  if (requestUrl !== undefined && origin === new URL(requestUrl).origin) return true;

  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false; // includes the literal "null" origin
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  // An Origin is scheme://host[:port] only; reject anything carrying more.
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return false;

  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "[::1]") return true;
  return isLoopbackOrPrivateIPv4(host);
}

function isLoopbackOrPrivateIPv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n > 255)) return false;
  if (a === 127) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}
