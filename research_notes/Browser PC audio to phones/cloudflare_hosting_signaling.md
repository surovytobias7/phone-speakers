# Cloudflare hosting and WebRTC signaling for a PC-audio-to-phones web app (state as of 2026-12-09)

Reading guide: "Cited Findings" were read from live Cloudflare docs on 2026-12-09. "Inferences" are my reasoning or prior knowledge that I did NOT re-verify this session; they are labelled as such. Code and config snippets are my own composition from the documented APIs (not copied from a Cloudflare example unless stated) and have not been run.

Recommended architecture in one paragraph (inference, built on the findings below): one Cloudflare Worker with Static Assets (front end) plus one SQLite-backed Durable Object class `Room` (WebSocket Hibernation signaling), deployed with Workers Builds from the GitHub repo, attached to `speakers.example.com` as a Worker Custom Domain (zone must use Cloudflare nameservers). ICE config: `stun:stun.cloudflare.com:3478` only; no TURN at first. Clock sync over a WebRTC DataChannel, not over the signaling WebSocket. Everything fits the Workers Free plan.

## 1. Static hosting in 2026: Pages vs Workers with Static Assets

### Takeaway
Cloudflare's own Pages docs now say to start new projects on Workers; Pages is not announced as deprecated, but Workers has the broader feature set (full Durable Objects support, Vite plugin, rate-limiting binding). Static asset requests on Workers are free and unlimited; only requests that invoke Worker code count against the 100,000/day free quota.

### Cited Findings
- The Pages overview carries the note: "For new static sites and full-stack applications, start with Cloudflare Workers." It does not mention deprecation or sunset; it only points to a migration guide. — [Pages docs](https://developers.cloudflare.com/pages/)
- The migration guide says Workers "has a broader set of features available"; it makes no statement about Pages end-of-life. — [Migrate from Pages to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)
- Compatibility matrix, Workers-only: Cloudflare Vite plugin, gradual deployments, Workers Logs, Cron Triggers, Rate Limiting binding, Secrets Store, non-root routes. Durable Objects: full on Workers, partial on Pages. Pages-only: "custom domains outside Cloudflare zones". Both: preview URLs, rollbacks, `_headers`, `_redirects`. — [Migrate from Pages to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)
- "Requests to static assets are free and unlimited." Requests that invoke the Worker script are billed as Workers requests; no charge for asset storage. — [Static Assets billing and limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
- With `run_worker_first`, matching requests always invoke the Worker; Free-plan users over the request limit get 429 instead of falling back to assets. — [Static Assets billing and limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
- Limitation: `Range` requests return 200 with the full file (no 206). Asset requests can fail briefly after a deploy due to version skew. — [Static Assets billing and limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
- Workers Free: 100,000 requests/day, 10 ms CPU per invocation. Paid: $5/month minimum, 10M requests/month included then $0.30/M; 30M CPU-ms included then $0.02/M. — [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- Workers Builds: Free 3,000 build minutes/month, 1 concurrent build, 20-minute timeout; Paid 6,000 minutes, 6 concurrent, $0.005/extra minute. — [Workers Builds limits and pricing](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/)
- Pages Free limits: 500 builds/month, 1 concurrent build, 20-minute timeout, 100 custom domains/project, 20,000 files/site, 25 MiB/file, 100 projects/account, 100 `_headers` rules. — [Pages limits](https://developers.cloudflare.com/pages/platform/limits/)
- Static assets config fields: `assets.directory`, `assets.binding`, `assets.not_found_handling` (`single-page-application` or `404-page`), `assets.run_worker_first` (true or path array with `!` negations). — [Migrate from Pages to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)

### Inferences
- Use a Worker with Static Assets, not Pages: the signaling Durable Object lives in the same Worker and the same deploy, whereas Pages only supports DOs partially (historically: the DO class had to be defined in a separate Worker).
- Third-party posts describe Pages as being in "maintenance mode"; I found no official Cloudflare statement using that wording, so do not repeat it as fact.
- A page load costs zero billable requests; only the WebSocket upgrade (and any `/api/*` call) invokes the Worker.

### Gaps
- Static Assets file-count and per-file size limits on the Free plan were not on the pages I read (the billing page defers to "Platform Limits"). Prior knowledge says 20,000 files and 25 MiB per file; unverified.
- The Pages limits page does not state a bandwidth figure; "unlimited bandwidth" for Pages is widely repeated but was not confirmed on the pages read.
- Workers Logs moved to "Cloudflare Observability pricing" effective 2026-12-01 ([Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)); I did not read the new allowances. Check before enabling verbose logging.

## 2. Signaling with Durable Objects: free-plan availability, limits, Hibernation, design, config

### Takeaway
SQLite-backed Durable Objects are available on the Workers Free plan with 100,000 requests/day and 13,000 GB-s/day. With the WebSocket Hibernation API an idle room with open sockets costs no duration; a connection costs 1 request and incoming messages are counted 20:1.

### Cited Findings
Availability and limits
- "Durable Objects are available on both Workers Free and Workers Paid plans. Free plan accounts can only use the SQLite storage backend." — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Free: 100,000 requests/day; 13,000 GB-s duration/day; 5M SQLite rows read/day; 100,000 rows written/day; 5 GB stored total. Daily limits reset at 00:00 UTC; exceeding a limit makes further operations of that type fail (no overage billing). — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Paid: 1M requests/month then $0.15/M; 400,000 GB-s/month then $12.50/M GB-s; 25B rows read, 50M rows written, 5 GB-month included. — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Each `setAlarm()` counts as one row written. — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- SQLite storage billing had a target start date of 2026-01-07 (paid plans). — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Limits (Free): unlimited objects, 100 DO classes/account, 5 GB storage/account, WebSocket received message size 32 MiB, soft limit 1,000 requests/s per object, CPU 30 s default per request. — [DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/)

WebSocket billing
- Creating a WebSocket connection costs one request. Outgoing messages and incoming protocol pings are free. Incoming messages use a 20:1 ratio "for billing only" (100 incoming messages = 5 requests). — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Messages answered by `setWebSocketAutoResponse()` add no wall-clock time and are not charged. — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Idle objects eligible for hibernation are not billed for duration, even before the runtime actually hibernates them. Calling the standard `ws.accept()` instead bills duration for the whole connection lifetime. — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Cloudflare's own example: 100 objects x 100 hibernatable connections, 1 msg/min/client = $20.65/month on Paid, versus $142.95 for a similar non-hibernating pattern. — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

Hibernation API mechanics
- `ctx.acceptWebSocket(ws, tags?)` attaches the server socket and permits hibernation; events arrive in the class methods `webSocketMessage(ws, message)`, `webSocketClose(ws, code, reason, wasClean)` (and `webSocketError`), not via `addEventListener`. — [DO State API](https://developers.cloudflare.com/durable-objects/api/state/), [DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- Tags: at most 10 per socket, each up to 256 characters. Max 32,768 hibernatable WebSockets per object. `getWebSockets(tag?)` filters by tag; `getTags(ws)` reads them back. — [DO State API](https://developers.cloudflare.com/durable-objects/api/state/)
- `ws.serializeAttachment(value)` persists per-connection state across hibernation, max 16,384 bytes, structured-cloneable; lost when the connection closes. — [DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- On wake-up the constructor runs again and in-memory state is gone, so keep room state in attachments/tags or storage. `setTimeout`/`setInterval`, pending requests and outbound WebSockets prevent hibernation. Protocol-level ping/pong is automatic and does not wake the object. — [DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- `setWebSocketAutoResponse(new WebSocketRequestResponsePair(req, res))`: applies to all sockets of the object, both strings max 2,048 characters, answered without waking the object. `getWebSocketAutoResponseTimestamp(ws)` gives the last auto-response time per socket. — [DO State API](https://developers.cloudflare.com/durable-objects/api/state/)
- Compatibility flag `web_socket_auto_reply_to_close` is on by default for compatibility dates >= 2026-04-07 and completes the close handshake automatically. — [DO State API](https://developers.cloudflare.com/durable-objects/api/state/)
- Deploying new code keeps hibernating sockets connected unless the update is forced. — [DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- Both the Worker and the DO are billed per request, so validate the upgrade request in the Worker before forwarding. — [DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- The docs' Wrangler example for this uses a `new_sqlite_classes` migration. — [DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)

### Inferences
Suggested `wrangler.jsonc` (my composition; field names are the documented ones, the whole file is untested):

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "phone-speakers",
  "main": "src/worker.ts",
  "compatibility_date": "2026-12-01",
  "assets": {
    "directory": "./dist",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/ws/*", "/api/*"]
  },
  "durable_objects": {
    "bindings": [{ "name": "ROOMS", "class_name": "Room" }]
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["Room"] }],
  "ratelimits": [
    { "name": "JOIN_LIMITER", "namespace_id": "1001", "simple": { "limit": 20, "period": 60 } }
  ],
  "routes": [{ "pattern": "speakers.example.com", "custom_domain": true }],
  "preview_urls": true,
  "observability": { "enabled": true }
}
```

Minimal room-per-DO design (my composition, untested):

```ts
import { DurableObject } from "cloudflare:workers";

const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;          // 32-char alphabet, no 0/O/1/I
const ALLOWED_ORIGINS = new Set(["https://speakers.example.com"]);
const MAX_LISTENERS = 8;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/ws\/([^/]+)$/);
    if (!m) return env.ASSETS.fetch(req);
    if (req.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    if (!ALLOWED_ORIGINS.has(req.headers.get("Origin") ?? "")) return new Response("forbidden", { status: 403 });
    const code = m[1].toUpperCase();
    if (!CODE_RE.test(code)) return new Response("bad room", { status: 400 });
    const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
    const { success } = await env.JOIN_LIMITER.limit({ key: ip });
    if (!success) return new Response("slow down", { status: 429 });
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);   // room code -> DO id
  },
};

export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // answered at the edge without waking the DO, not billed
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(req: Request): Promise<Response> {
    const role = new URL(req.url).searchParams.get("role") === "host" ? "host" : "listener";
    if (role === "host" && this.ctx.getWebSockets("host").length > 0) return new Response("host exists", { status: 409 });
    if (role === "listener" && this.ctx.getWebSockets("host").length === 0) return new Response("no such room", { status: 404 });
    if (role === "listener" && this.ctx.getWebSockets("listener").length >= MAX_LISTENERS) return new Response("room full", { status: 429 });

    const [client, server] = Object.values(new WebSocketPair());
    const id = crypto.randomUUID();
    this.ctx.acceptWebSocket(server, [role, `id:${id}`]);          // tags survive hibernation
    server.serializeAttachment({ id, role });
    if (role === "listener") this.host()?.send(JSON.stringify({ type: "peer-joined", id }));
    return new Response(null, { status: 101, webSocket: client });
  }

  private host() { return this.ctx.getWebSockets("host")[0]; }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > 16_384) return ws.close(1009, "too big");
    const me = ws.deserializeAttachment() as { id: string; role: string };
    const msg = JSON.parse(raw);                                   // { type: offer|answer|ice, to?, ... }
    if (me.role === "listener") {
      this.host()?.send(JSON.stringify({ ...msg, from: me.id }));  // listener -> host only
    } else {
      const target = this.ctx.getWebSockets(`id:${msg.to}`)[0];    // host -> one listener
      target?.send(JSON.stringify({ ...msg, from: "host" }));
    }
  }

  async webSocketClose(ws: WebSocket) {
    const me = ws.deserializeAttachment() as { id: string; role: string };
    if (me.role === "host") for (const s of this.ctx.getWebSockets("listener")) s.close(1000, "host left");
    else this.host()?.send(JSON.stringify({ type: "peer-left", id: me.id }));
  }
}
```

- Design notes: no storage writes are needed at all (tags and attachments hold everything), so SQLite row quotas stay at zero. Requiring a connected host before listeners can join prevents strangers from instantiating arbitrary rooms and makes wrong codes fail fast.
- The auto-response pair is a fixed string, so it works as a keep-alive but cannot carry timestamps; it is not usable for clock sync.
- The client should close the signaling WebSocket once the PeerConnection and DataChannel are up, or keep it open idle (hibernated, free) for reconnect and renegotiation; the second is more robust for ICE restarts.
- Duration is billed against a fixed 128 MB per active object (prior knowledge; consistent with the arithmetic of the pricing-page examples, not re-read this session).

### Gaps
- Whether the 20:1 message ratio also applies when counting against the Free plan's 100,000/day cap is not stated explicitly ("for billing only"; metrics show raw counts). Plan for the worst case of 1:1.
- Whether messages on an established WebSocket count as Worker (not DO) requests: I believe only the upgrade counts on the Worker side, but did not find the sentence this session.
- Exact matching semantics of auto-response (exact string match) are implied, not spelled out, in the API page.

## 3. Estimated usage and cost; WebSocket vs DataChannel clock sync

### Takeaway
One 3-hour session with 1 host + 5 phones fits the free tier either way, but 1 msg/s clock sync over the WebSocket keeps the DO awake and scales badly across rooms; doing clock sync over a peer-to-peer DataChannel drops DO usage to a few dozen to about 150 requests per session (depending on how the free cap counts WebSocket messages) and gives better timing.

### Cited Findings
- Inputs for the arithmetic: connection = 1 request; incoming messages 20:1; free 100,000 requests/day and 13,000 GB-s/day; hibernation-eligible idle time not billed. — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Worker free quota 100,000 requests/day; static assets free. — [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Static Assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

### Inferences
Scenario A, signaling only, clock sync over DataChannel:
- 6 WebSocket upgrades = 6 Worker requests + 6 DO requests.
- Signaling messages: per phone roughly 1 offer + 1 answer + 10-20 ICE candidates in each direction, about 150 incoming messages in total = about 8 billed requests (150 raw).
- Duration: a few seconds of wall-clock while relaying, about 1 GB-s. Effectively zero. Thousands of sessions per day would fit.

Scenario B, clock sync over the WebSocket at 1 msg/s per phone for 3 h:
- Incoming messages: 5 x 10,800 = 54,000 raw = 2,700 billed requests at 20:1 (54,000 if the free cap counts raw; still under 100,000, but two such rooms in one UTC day would exceed it in the worst case).
- Duration: the object never hibernates, so 10,800 s x 0.128 GB = about 1,382 GB-s, roughly 11% of the 13,000 GB-s daily allowance. About 9 such room-sessions per day fit.
- On the Paid plan the same session would cost effectively nothing beyond the $5 minimum.

Recommendation: use the DataChannel.
- On the same Wi-Fi the DataChannel round trip is about 1-5 ms and symmetric; via the Cloudflare edge it is host -> edge -> DO -> edge -> phone with tens of ms and asymmetric jitter, which directly limits sync accuracy.
- What matters is each phone's offset to the host PC's clock, not to a server clock, so relaying through a DO adds two hops and no value.
- Use an unordered, `maxRetransmits: 0` DataChannel for NTP-style ping/pong so a lost packet does not delay later samples.

What would trigger costs: nothing automatically. On the Free plan, hitting a daily limit makes requests fail until 00:00 UTC rather than billing. Costs start only if the owner subscribes to Workers Paid ($5/month) or uses more than 1,000 GB/month of TURN/SFU egress.

### Gaps
- No measured numbers; all figures are arithmetic from the published rates.

## 4. Alternatives for signaling without Durable Objects

### Takeaway
None of the alternatives beats a hibernating Durable Object for this app; KV polling is the only DO-free option inside Cloudflare and its free write quota is tight.

### Cited Findings
- Workers KV free plan: 100,000 reads/day, 1,000 writes/day, 1,000 deletes/day, 1,000 list requests/day, 1 GB. — [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- Cloudflare acquired PartyKit in April 2024 and said there are no extra charges beyond standard Workers usage. — [Cloudflare blog](https://blog.cloudflare.com/cloudflare-acquires-partykit/)
- PartyServer is a library on top of Durable Objects ("inspired by PartyKit"); unlike PartyKit it does not infer bindings or migrations, they go in your own wrangler config. The `cloudflare/partykit` repo describes itself as libraries/examples for real-time apps on Workers. — [partyserver on npm](https://npmjs.com/package/partyserver), [cloudflare/partykit](https://github.com/cloudflare/partykit)
- Realtime SFU and TURN: $0.05/GB egress, first 1,000 GB/month free, shared between SFU and TURN. — [Realtime pricing](https://developers.cloudflare.com/realtime/sfu/pricing/)

### Inferences
- KV polling: every offer/answer/ICE candidate is a write; 1 host + 5 phones is about 100-150 writes per session, so the 1,000 writes/day cap allows only a handful of sessions. KV is also eventually consistent (prior knowledge: propagation up to about 60 s), which makes ICE exchange slow. Not recommended.
- PartyServer: thin convenience layer (rooms, `onConnect`/`onMessage`, hibernation option, `partysocket` reconnecting client) over the same DO primitives and the same billing. Reasonable if the reconnecting client is wanted; for about 60 lines of relay code the raw API avoids a dependency.
- Cloudflare Realtime SFU: would move audio fan-out to Cloudflare (PC publishes once, phones pull). It still needs your own signaling to tell phones which session/track to pull, sends LAN traffic through the internet, and adds latency and jitter that hurts multi-speaker sync. Not suitable as the primary path here.
- PeerJS public cloud server (`0.peerjs.com`): zero backend, but a third-party best-effort service with no SLA, peer IDs instead of your own room semantics, and an external dependency for a site that otherwise is fully on Cloudflare. Acceptable only for a prototype. (Prior knowledge; not verified this session.)
- A D1 table plus polling has the same shape as KV polling with stronger consistency, but still polls and burns Worker requests.

### Gaps
- No official 2026 statement on PartyKit's hosted platform (partykit.io deploy target) status was found; search results only show the repo is active (last push April 2026 per an aggregator) and that versions quoted by sources disagree. Check npm for the current `partyserver` version.
- RealtimeKit pricing and scope were not on the pricing page read; not researched further because it targets video-meeting UIs, not this use case.
- PeerJS cloud limits and current availability not verified.

## 5. Cloudflare Realtime: STUN, TURN, SFU; when TURN is needed

### Takeaway
Cloudflare's STUN is free and unlimited; TURN and SFU share 1,000 GB/month free, then $0.05/GB. For phones and a PC on the same Wi-Fi, TURN is normally unnecessary, so start without it.

### Cited Findings
- "Cloudflare's STUN service at `stun.cloudflare.com` is free and unlimited." Port 3478/UDP. — [TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/), [TURN docs](https://developers.cloudflare.com/realtime/turn/)
- TURN host `turn.cloudflare.com`: UDP 3478 (alt 443), TCP 3478 (alt 80), TLS 5349 (alt 443). — [TURN docs](https://developers.cloudflare.com/realtime/turn/)
- Pricing: "$0.05 per GB of egress", "The first 1,000 GB each month is free", "SFU and TURN share this allowance". TURN is billed on data sent from Cloudflare to the TURN client, including TURN overhead; ingress is free. — [Realtime pricing](https://developers.cloudflare.com/realtime/sfu/pricing/), [TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/)
- Create a TURN key in the dashboard (Realtime > TURN Server) or `POST /accounts/$ACCOUNT_ID/calls/turn_keys`; the secret is shown once. — [Generate credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
- Mint credentials: `POST https://rtc.live.cloudflare.com/v1/turn/keys/$TURN_KEY_ID/credentials/generate-ice-servers` with `Authorization: Bearer $TURN_KEY_API_TOKEN` and body `{"ttl": 86400}`; 201 response contains an `iceServers` array (STUN entry plus TURN entry with `username` and `credential`) to pass straight to `RTCPeerConnection`. The older `credentials/generate` endpoint is legacy. — [Generate credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
- Credential lifetime up to 48 hours. — [TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/)
- Revoke: `POST .../credentials/$USERNAME/revoke` returns 204. — [Generate credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
- The docs' Worker example serves `/turn-credentials`, reads `env.TURN_KEY_ID` and `env.TURN_KEY_API_TOKEN` (set with `wrangler secret put`), and warns to authenticate callers because otherwise anyone can use your key. — [Generate credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
- Product naming in current docs is "Cloudflare Realtime" (SFU, TURN); "calls" survives in API paths. — [TURN docs](https://developers.cloudflare.com/realtime/turn/)

### Inferences
Worker route to mint credentials (my composition from the documented endpoint, untested):

```ts
async function turnCredentials(env: Env): Promise<Response> {
  const r = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
    { method: "POST",
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: 4 * 3600 }) });
  if (!r.ok) return new Response("turn upstream error", { status: 502 });
  return new Response(await r.text(), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
```

- Same Wi-Fi: peers connect via host candidates directly; neither STUN nor TURN is involved in the media path. Keep `stun:stun.cloudflare.com:3478` in the config as a cheap fallback.
- Cases where TURN would be needed: Wi-Fi with client/AP isolation (guest, hotel, campus, some mesh "guest" SSIDs), PC on Ethernet/VLAN not routable from the Wi-Fi, a phone on mobile data, or a VPN on the PC. In those cases audio goes PC -> internet -> Cloudflare -> phone, and latency/jitter rises, which matters for sync.
- Volume if TURN were used: 128 kbps Opus x 5 phones x 3 h is about 0.86 GB, far below 1,000 GB.
- If TURN is added, gate the credential endpoint behind room membership (only hand out credentials to a socket already admitted to a room) and a short TTL, since the key is billable above the free allowance.

### Gaps
- The older documented advice to drop `:53` TURN URLs for browsers was not on the pages read; filter any port-53 URLs defensively if they appear in the response.
- No confirmation that a payment method is or is not required to create a TURN key on a free account.

## 6. Custom subdomain

### Takeaway
A Worker Custom Domain requires the domain to be an active zone on Cloudflare (full nameserver setup, which is free); Cloudflare then creates the DNS record and certificate automatically. If DNS must stay elsewhere, the free options are Pages (supports external-DNS custom domains) or the `workers.dev` hostname.

### Cited Findings
- Custom Domains: Cloudflare creates the DNS records and issues the certificate; all paths on the hostname go to the Worker. Requires "an active Cloudflare zone". — [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- "You cannot create a Custom Domain on a hostname with an existing CNAME DNS record or on a zone you do not own." No wildcard support; hostnames match exactly. — [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- An Advanced Certificate is generated for the hostname (also for multi-level subdomains). Deleting the Custom Domain does not delete the certificate. — [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- Dashboard: Workers & Pages > Worker > Settings > Domains & Routes > Add > Custom Domain. Wrangler: `[[routes]] pattern = "shop.example.com"`, `custom_domain = true`. — [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- Routes match URL patterns instead of a whole hostname; migrating from a Route means deleting the CNAME, adding the Custom Domain, removing the `/*` route. — [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- "A CNAME setup (partial) is only available to customers on a Business or Enterprise plan"; it points records at `{hostname}.cdn.cloudflare.net`. — [Partial (CNAME) setup](https://developers.cloudflare.com/dns/zone-setups/partial-setup/)
- Pages supports "custom domains outside Cloudflare zones"; Workers does not. — [Migrate from Pages to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)

### Inferences
- Use a Custom Domain, not a Route: the Worker is the origin, and a Route would additionally need a manually created proxied placeholder DNS record.
- If the owner's domain is registered elsewhere, only the nameservers need to change to Cloudflare (registration can stay at the current registrar); existing records are imported during onboarding and should be checked before switching.
- If DNS cannot move: (a) host the static site on Pages with a CNAME to `<project>.pages.dev` and run the signaling Worker on `*.workers.dev` (cross-origin WebSocket, origin check still works); (b) use only `<name>.<subdomain>.workers.dev`; (c) delegate a subdomain as its own zone, which to my knowledge is Enterprise-only (unverified).
- Certificate issuance is normally minutes; the hostname serves TLS errors until then.
- Delete any existing `speakers` A/CNAME record before adding the Custom Domain.

### Gaps
- Whether the automatically created record is shown as type "Worker" in the DNS table was not confirmed this session.
- Subdomain-zone setup plan availability not verified.

## 7. Deployment from a public GitHub repo

### Takeaway
Workers Builds (Cloudflare's Git integration) is the simplest path and keeps every credential out of GitHub; GitHub Actions with `cloudflare/wrangler-action@v4` is the alternative and needs an API token stored as a repository secret.

### Cited Findings
- Workers Builds connects a Worker to a GitHub repo; pushes to the production branch build and deploy, pushes to other branches create or update a Preview with a Preview URL. — [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)
- The Worker name in the dashboard must match `name` in the Wrangler config in the configured root directory or the build fails. — [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)
- Deploy command can be `npx wrangler versions upload` to upload without promoting. Build logs kept 90 days. — [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)
- Preview URLs need `"preview_urls": true` (and a `previews` block) in config; new Workers' preview builds use `wrangler preview` by default. Build env vars: `WORKERS_CI`, `WORKERS_CI_BRANCH`, `WORKERS_CI_COMMIT_SHA`. — [Migrate from Pages to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)
- Free: 3,000 build minutes/month, 1 concurrent build, 20-minute timeout. — [Workers Builds limits and pricing](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/)
- GitHub Actions: use `cloudflare/wrangler-action@v4` with `apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}` and `accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`; token created from the "Edit Cloudflare Workers" template, scoped as narrowly as possible. — [GitHub Actions for Workers](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
- "Don't store the value of `CLOUDFLARE_API_TOKEN` in your repository, as it gives access to deploy Workers on your account." — [GitHub Actions for Workers](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
- TURN key id/secret belong in Worker secrets (`wrangler secret put`). — [Generate credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)

### Inferences
Workflow sketch (structure as documented; my composition):

```yaml
name: Deploy
on:
  push:
    branches: [main]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci && npm run build && npm test
      - uses: cloudflare/wrangler-action@v4
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

- Never commit: API tokens, the TURN key secret, `.dev.vars` / `.env` files, Turnstile secret key, `.wrangler/` state.
- Safe to commit: `wrangler.jsonc` (names, bindings, migrations, routes, the custom hostname), Turnstile site key, rate-limit `namespace_id`. The account ID is an identifier, not a credential (it is useless without a token); Cloudflare's guide still stores it as a secret, and leaving `account_id` out of the public config costs nothing.
- For a public repo, Workers Builds has one more advantage: forked pull requests cannot reach deploy credentials because there are none in GitHub. With Actions, never run the deploy job on `pull_request_target` or on fork PRs.
- The "Edit Cloudflare Workers" template also grants some zone-level permissions (routes); attaching a Custom Domain from CI needs the zone included in the token's zone resources. Verify the template's exact permission list when creating the token.
- Durable Object migrations are applied on `wrangler deploy`; a preview/version upload cannot introduce a new DO migration (prior knowledge), so the first deploy that adds the `Room` class must be a full deploy.

### Gaps
- Exact permission list of the "Edit Cloudflare Workers" template was not enumerated on the page read.
- Whether Workers Builds posts preview URLs as GitHub PR comments is not explicit ("supported external providers").
- How preview URLs interact with Durable Objects (shared production DO namespace vs isolated) was not verified; assume previews talk to the same `Room` namespace.

## 8. Local development and testing on phones

### Takeaway
`wrangler dev` (or the Cloudflare Vite plugin) runs the Worker, Durable Objects and hibernating WebSockets locally; for phones, the quickest HTTPS route is `wrangler dev --tunnel` or `wrangler tunnel quick-start`, with branch Preview URLs as the no-tooling fallback.

### Cited Findings
- `npx wrangler dev` and `npx vite dev` (Cloudflare Vite plugin) both run the Worker in a local `workerd` via Miniflare; Durable Objects always run locally. — [Workers development and testing](https://developers.cloudflare.com/workers/development-testing/)
- Local WebSocket hibernation is supported since wrangler 3.13.2 (events delivered, object never actually evicted locally). — [DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- `wrangler dev` flags: `--ip` ("IP address to listen on, defaults to `localhost`"), `--port`, `--local-protocol` (`http`|`https`, default `http`), `--https-key-path`, `--https-cert-path`, `--tunnel` ("Expose your local dev server over a Cloudflare Tunnel"), `--persist-to`, `--remote`. — [Wrangler Workers commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/)
- `wrangler tunnel quick-start http://localhost:8787` gives a random `*.trycloudflare.com` HTTPS URL, needs no account, lives as long as the process; all `wrangler tunnel` commands are experimental. Wrangler downloads `cloudflared` on first use. — [Wrangler tunnel commands](https://developers.cloudflare.com/workers/wrangler/commands/tunnel/)
- The Vite plugin is Workers-only (not Pages) and does not support `--remote` mode. — [Migrate from Pages to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/), [Workers development and testing](https://developers.cloudflare.com/workers/development-testing/)
- Rate Limiting binding needs wrangler >= 4.36.0. — [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

### Inferences
- Secure-context facts (prior knowledge, not verified this session): `getDisplayMedia`, `getUserMedia`, `AudioWorklet`, Wake Lock and `crossOriginIsolated` need a secure context; `http://localhost` counts as secure, `http://192.168.x.x` does not. So the PC host works on plain `http://localhost:8787`, but phones opening the LAN IP over HTTP lose AudioWorklet and Wake Lock.
- Options for phones, in order of convenience:
  1. `npx wrangler dev --tunnel`: public HTTPS URL, valid certificate, works on iOS and Android. Signaling goes via the internet, but WebRTC media still flows directly over the LAN, so latency tests remain representative.
  2. `npx wrangler dev --ip 0.0.0.0 --local-protocol https`: self-signed certificate, browser warnings, and iOS Safari may refuse `wss://` to an untrusted certificate. Better with `mkcert` plus `--https-key-path/--https-cert-path` and the mkcert root CA installed on each phone.
  3. Push a branch and use the Workers Builds Preview URL: real environment, slowest loop.
  4. Android only: `chrome://inspect` port forwarding makes the phone see `localhost`.
- Windows Firewall must allow the dev port for option 2.
- The origin allow-list in the Worker must accept the dev/tunnel/preview origins in non-production (drive it from a `vars` entry or relax it when `WORKERS_CI_BRANCH` is not the production branch).
- Tests: `@cloudflare/vitest-pool-workers` can exercise the DO and WebSocket relay in-process (prior knowledge).

### Gaps
- Behaviour of `--tunnel` in detail (quick tunnel vs named tunnel, account requirement) was not described beyond the one-line flag text.
- Vite plugin specifics (config, HTTPS options via Vite's own `server.https`) not read this session.

## 9. Security and abuse basics for a public signaling endpoint

### Takeaway
Cheap, sufficient measures: validate Origin and room-code format in the Worker before touching the DO, rate-limit joins with the Workers Rate Limiting binding, cap listeners and message size in the DO, and require a live host for a room to exist. Turnstile is optional hardening for room creation.

### Cited Findings
- Rate Limiting binding config: `"ratelimits": [{ "name", "namespace_id", "simple": { "limit", "period" } }]`; `period` must be 10 or 60 seconds; usage `const { success } = await env.MY_RATE_LIMITER.limit({ key })`. — [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
- Counters are per Cloudflare location, approximate and eventually consistent; for a strict global limit Cloudflare recommends a Durable Object. The docs advise against IP as the key because many users share IPs. — [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
- WAF rate limiting rules on the Free plan: 1 rule, counting by IP only, 10-second counting period, 10-second mitigation timeout. — [WAF rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/)
- Both Worker and DO are billed per request, so reject bad upgrades in the Worker. — [DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- Up to 32,768 sockets per object and 32 MiB received message size are the platform ceilings, so application-level caps are needed. — [DO State API](https://developers.cloudflare.com/durable-objects/api/state/), [DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- Free-plan quotas fail closed (operations fail after the daily limit) rather than bill. — [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

### Inferences
- Threat model: there is no stored data and no billing exposure on the Free plan; the realistic risks are (a) quota exhaustion taking the site down until 00:00 UTC, (b) a stranger guessing a room code and listening to the host's audio or injecting SDP.
- Room-code entropy: 6 characters from a 32-symbol unambiguous alphabet (no 0/O/1/I) is 30 bits (about 1.07B codes). With few live rooms and joins limited to about 20/min per IP, guessing is impractical. A 4-digit numeric code (10,000) is not acceptable for a public endpoint. The QR code can carry a longer secret (for example 128-bit token in the URL fragment) while the typed code stays short; the host should also see and be able to kick listeners.
- Generate codes with `crypto.getRandomValues`, on the host client or via a small `/api/room` endpoint.
- Despite the docs' caveat, IP (`CF-Connecting-IP`) is the only available key for anonymous joins; set the limit loosely enough for several phones behind one home NAT (all phones share the PC's public IP in this app).
- Origin check: browsers always send `Origin` on WebSocket upgrades and pages cannot forge it, so an allow-list stops other websites from using the endpoint; non-browser clients can spoof it, which the rate limit covers.
- Caps in the DO: one host, N listeners (for example 8), message size about 16 KB, JSON schema check on `type`, close sockets that send garbage. Optionally an alarm to close rooms after for example 12 h (one `setAlarm` = one row written).
- Turnstile (prior knowledge: free, site key public, secret key verified server-side via `siteverify`): put it only on "create room" if abuse appears; it adds friction and a third-party script, so not needed at launch.
- The single free WAF rule can serve as a coarse backstop on `/ws/*`.
- SDP relayed through the server reveals LAN IPs or mDNS names only to room members; do not log message bodies.

### Gaps
- Pricing/free-plan availability of the Rate Limiting binding is not stated on its page; GA status label also absent. Prior knowledge says it is included on all plans; verify at deploy time (a failed deploy would make it obvious).
- Whether WAF rate-limit rules evaluate WebSocket upgrade requests to a Worker Custom Domain was not stated on the page read (expected yes, since they are ordinary HTTP requests through the zone).
- Turnstile limits and current terms not verified this session.

## 10. Response headers for the static app

### Takeaway
Workers Static Assets supports a `_headers` file (100 rules, 2,000 characters per line) placed in the asset directory, but it does not apply to responses generated by Worker code; defaults already revalidate on every load, so only hashed assets need an explicit long cache.

### Cited Findings
- Default asset headers: `Content-Type` by extension, `Cache-Control: public, max-age=0, must-revalidate`, `ETag`, `CF-Cache-Status`. — [Static Assets headers](https://developers.cloudflare.com/workers/static-assets/headers/)
- `_headers`: plain text file in the asset directory, parsed not served; URL pattern line followed by indented `Name: value` lines; `#` comments; max 100 rules, 2,000 characters per line; one `*` splat per URL, `:placeholder` segments. — [Static Assets headers](https://developers.cloudflare.com/workers/static-assets/headers/)
- Same header in several matching rules is joined with commas (dangerous for `Cache-Control`); prefix a header name with `! ` to detach one set by an earlier rule. — [Static Assets headers](https://developers.cloudflare.com/workers/static-assets/headers/)
- "`_headers` rules do not apply to responses generated by Worker code"; set those in the script. — [Static Assets headers](https://developers.cloudflare.com/workers/static-assets/headers/)
- `_headers` and `_redirects` are natively supported on Workers Static Assets, same as Pages. — [Migrate from Pages to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)

### Inferences
Suggested `public/_headers` (my composition; header semantics from prior knowledge, not verified this session):

```txt
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: display-capture=(self), microphone=(), camera=(), geolocation=()
  Content-Security-Policy: default-src 'self'; connect-src 'self' wss://speakers.example.com; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'
  # Only if SharedArrayBuffer is adopted (breaks third-party embeds such as Turnstile):
  # Cross-Origin-Opener-Policy: same-origin
  # Cross-Origin-Embedder-Policy: require-corp

/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
```

- COOP `same-origin` + COEP `require-corp` (or `credentialless`) make the page `crossOriginIsolated`, which enables `SharedArrayBuffer` (for example a lock-free ring buffer between main thread and AudioWorklet) and raises `performance.now()` resolution from about 100 microseconds to about 5 microseconds in Chromium. Neither is required for WebRTC playback or for millisecond-level clock sync; add them only if those features are used.
- Cost of COEP: every cross-origin subresource must send CORP/CORS headers, so self-host fonts and scripts. Turnstile's widget and other third-party iframes may break under `require-corp`. Safari support for `credentialless` is unreliable (prior knowledge), so `require-corp` with everything self-hosted is the portable choice.
- `Permissions-Policy: display-capture=(self)` only matters for iframes; top-level documents can call `getDisplayMedia` by default. Listing it documents intent and blocks embedded content.
- Keep `index.html` on the default revalidating cache so new deploys reach phones immediately; only fingerprinted build output under `/assets/` gets `immutable`. The `! Cache-Control` detach avoids the comma-joined duplicate described in the docs.
- If the app adds a service worker or web manifest for "install to home screen", leave them on the default cache policy.
- HSTS can be enabled at zone level in the dashboard rather than in `_headers`.

### Gaps
- Header semantics above (COOP/COEP effects, timer resolution figures, Permissions-Policy behaviour, Safari `credentialless` support) were not re-verified against MDN or browser docs this session.
- `_redirects` limits on Workers were not read (Pages: 2,000 static + 100 dynamic per [Pages limits](https://developers.cloudflare.com/pages/platform/limits/)).
