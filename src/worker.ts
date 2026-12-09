import { generateCode, normalizeCode } from "./code";
import { isAllowedOrigin } from "./origin";
import { parseRole } from "./relay";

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

async function createRoom(env: Env): Promise<Response> {
  for (let i = 0; i < MAX_CREATE_ATTEMPTS; i++) {
    const code = generateCode();
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
    if (await stub.claim()) return json({ code }, 201);
  }
  return error(503, "no-free-code");
}

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  if (!isAllowedOrigin(request.headers.get("Origin"), url)) return error(403, "forbidden-origin");

  if (url.pathname === "/api/rooms") {
    if (request.method !== "POST") return error(405, "method-not-allowed", { Allow: "POST" });
    return createRoom(env);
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

    // Forward with the canonical code and role only.
    const doUrl = new URL(`https://room/${code}/ws`);
    doUrl.searchParams.set("role", role);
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
