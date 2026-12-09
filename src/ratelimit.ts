/** Thin wrapper around the Workers Rate Limiting binding (wrangler.jsonc `ratelimits`). */

/** The subset of the binding's interface we use (keeps the helper testable with a fake). */
export interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** Rate-limit key for a request: the client IP as seen by Cloudflare. */
export function clientKey(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

/**
 * Returns true if the request may proceed. A missing binding (e.g. a test environment
 * without it) or a failing binding never blocks traffic: rate limiting is a mitigation,
 * not a correctness requirement.
 */
export async function allow(limiter: Limiter | undefined, key: string): Promise<boolean> {
  if (!limiter) return true;
  try {
    const { success } = await limiter.limit({ key });
    return success;
  } catch (err) {
    console.error("rate limiter failed", err);
    return true;
  }
}
