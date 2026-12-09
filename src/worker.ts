import { generateCode, isValidSid, normalizeCode } from "./code";
import { isAllowedOrigin } from "./origin";
import { allow, clientKey } from "./ratelimit";
import { parseRole } from "./relay";
import { MAX_TOKEN_LENGTH, generateHostToken, hashHostToken } from "./token";

export { Room } from "./room";

const MAX_CREATE_ATTEMPTS = 8;
const WS_PATH = /^\/api\/rooms\/([^/]+)\/ws$/;

function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

function error(status: number, reason: string, headers: HeadersInit = {}): Response {
  return json({ type: "error", reason }, status, headers);
}

function rateLimited(): Response {
  return error(429, "rate-limited", { "Retry-After": "60" });
}

async function createRoom(request: Request, env: Env): Promise<Response> {
  if (!(await allow(env.CREATE_LIMITER, clientKey(request)))) return rateLimited();
  // Only the hash is stored; the token itself is returned once, to the creator.
  const hostToken = generateHostToken();
  const tokenHash = await hashHostToken(hostToken);
  for (let i = 0; i < MAX_CREATE_ATTEMPTS; i++) {
    const code = generateCode();
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
    if (await stub.claim(tokenHash)) return json({ code, hostToken }, 201);
  }
  return error(503, "no-free-code");
}

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  if (!isAllowedOrigin(request.headers.get("Origin"), url)) return error(403, "forbidden-origin");

  if (url.pathname === "/api/rooms") {
    if (request.method !== "POST") return error(405, "method-not-allowed", { Allow: "POST" });
    return createRoom(request, env);
  }

  const m = WS_PATH.exec(url.pathname);
  if (m) {
    if (request.method !== "GET") return error(405, "method-not-allowed", { Allow: "GET" });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return error(426, "expected-websocket", { Upgrade: "websocket" });
    }
    const code = normalizeCode(m[1]);
    if (!code) return error(400, "bad-code");
    const role = parseRole(url.searchParams.get("role"));
    if (!role) return error(400, "bad-role");
    const sid = url.searchParams.get("sid");
    if (sid !== null && !isValidSid(sid)) return error(400, "bad-sid");
    const token = url.searchParams.get("token");
    if (token !== null && token.length > MAX_TOKEN_LENGTH) return error(400, "bad-token");

    // Room-code guessing goes through listener joins; hosts need the room's token anyway.
    if (role === "listener" && !(await allow(env.JOIN_LIMITER, clientKey(request)))) return rateLimited();

    // Forward with the canonical code and the validated parameters only.
    const doUrl = new URL(`https://room/${code}/ws`);
    doUrl.searchParams.set("role", role);
    if (sid !== null) doUrl.searchParams.set("sid", sid);
    if (token !== null) doUrl.searchParams.set("token", token);
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
    return stub.fetch(new Request(doUrl, request));
  }

  return error(404, "not-found");
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        console.error("api error", err);
        return error(500, "internal-error");
      }
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
