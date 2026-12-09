# Signaling protocol (MVP)

The PC ("host") and phones ("listeners") meet in a **room** identified by a 4-character
code from the alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0/O/1/I). Audio never passes
through the server: it flows peer-to-peer over WebRTC. The server only relays signaling.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/rooms` | Create a room. Response `201 { "code": "K7QF", "hostToken": "<22 chars>" }`. The server picks a random unused code. |
| `GET` (WebSocket upgrade) | `/api/rooms/:code/ws?role=host&sid=<sid>&token=<hostToken>` | Host connection. Requires the room's host token. |
| `GET` (WebSocket upgrade) | `/api/rooms/:code/ws?role=listener&sid=<sid>` | Listener connection. Max 16 listeners. |

### Session id (`sid`)

Every client picks a random session id once per browser tab and role (stored in
`sessionStorage`, so it survives reloads and reconnects) and sends it as the `sid` query
parameter: 8–32 characters of `[A-Za-z0-9_-]` (the client uses 16 base64url characters).
Anything else is refused with HTTP `400 { "reason": "bad-sid" }`. The server uses the sid as
the peer id, so a client that reconnects keeps its id. Without a `sid` the server assigns a
random id (legacy clients; such a client gets a new id on every reconnect).

If a socket with the same id is already attached (a half-open socket the server has not noticed
yet, or the same tab duplicated), the new socket **replaces** it: the old one receives
`{ "type": "error", "reason": "replaced" }` and is closed with code `1000`, reason `replaced`,
without `peer-left` / `host-left`. A client whose socket is closed as `replaced` must not
reconnect (another tab owns the session now). An id already used by the other role is refused
with `forbidden` (4003).

### Host token

`POST /api/rooms` returns a `hostToken`: 128 random bits, base64url without padding. The room
stores only its SHA-256 hash. `role=host` requires `token=<hostToken>`; a missing or wrong token
is refused with `forbidden` (4003). With a valid token an existing host socket is replaced
(see above), so a PC that reconnects after sleep, or reloads the page, always gets its room
back. The PC keeps `{ code, hostToken }` in `sessionStorage`; after a reload it reconnects to
that room, and if the room is gone (4004 / 4003) it creates a new one.

### Grace period and reconnects

WebRTC connections do not depend on the signaling socket. When a socket closes, the server
does **not** announce the departure right away: the peer stays "present" for **15 s**. If the
same id reconnects within that time, nothing is sent to anyone except `peer-joined` (listener
back, to the host) or `host-joined` (host back, to the listeners). Only if it does not come
back does the server send `peer-left` (to the host) or `host-left` (to all listeners).
A listener in its grace period keeps its slot (counts toward the 16).

- **Listener socket drops:** the phone keeps its RTCPeerConnection and reconnects with the same
  sid. The host gets `peer-joined` again and keeps a connected RTCPeerConnection; it only
  creates a new one if it has none or it is `failed`/`closed` (if its offer is still
  unanswered, it re-sends it).
- **Host socket drops:** listeners stay connected and keep playing. The host reconnects with the
  same sid and token; its `welcome` lists the listeners the room still counts (`peers`), and it
  gets `peer-joined` for each attached one. It keeps its existing connections and drops those
  for ids not in `peers`.
- **After `host-left`:** listeners keep their socket open and keep playing whatever still arrives.
  New listeners are refused with `no-host` until a host is back. A phone gives up after
  waiting 10 minutes for a host in total.
- **`peer-left`:** the host closes that phone's connection.
- A connection that becomes `failed` is repaired by the host regardless of signaling: up to
  3 ICE restarts with backoff (an attempt that is not `connected` after 10 s counts as failed),
  then a new RTCPeerConnection. A `closed` connection is dropped.

### Rejections and close codes

Every rejection of an accepted WebSocket sends `{ "type": "error", "reason": ... }` before closing:

| Close code | Reason | Meaning | Client reaction |
|---|---|---|---|
| `4003` | `forbidden` | Host without / with a wrong token, or a sid used by the other role. | Host: room is not ours, create a new one. |
| `4004` | `unknown-room` | The room does not exist or has expired. | Stop; phone shows "room ended". |
| `4004` | `no-host` | The room exists, but no host is attached or in its grace period (listeners only). | Phone retries with backoff, gives up after 10 minutes. |
| `4029` | `room-full` | 16 listeners already. | Stop. |
| `1000` | `replaced` | A newer socket with the same id took over. | Stop. |

HTTP errors before the upgrade are JSON `{ "type": "error", "reason": ... }`: `400` (`bad-code`,
`bad-role`, `bad-sid`, `bad-token`), `403` (`forbidden-origin`), `405`, `426`, and **`429`
(`rate-limited`, `Retry-After: 60`)**.

### Rate limits

Per client IP (`CF-Connecting-IP`), using the Workers Rate Limiting binding (`ratelimits` in
`wrangler.jsonc`): 10 room creations and 60 listener joins per 60 s. Host connections are not
limited: without a valid token they are rejected with `forbidden` before the room is looked
up, so they reveal nothing about which codes exist. The limits are approximate (counted per Cloudflare
location, eventually consistent) and are the mitigation against guessing 4-character room
codes: with 32⁴ ≈ 1.05 M codes, one IP can probe at most ~86 k codes per day.

### Room lifetime

Each room is one Durable Object (`idFromName(code)`) using the WebSocket Hibernation API.
A single storage alarm serves both the grace-period deadlines and the expiry: a room with no
attached sockets for 10 minutes is forgotten (its code can be issued again).

## Messages (JSON over the WebSocket)

Server → client:

```jsonc
{ "type": "welcome", "id": "<peer id>", "role": "listener" }
{ "type": "welcome", "id": "<peer id>", "role": "host", "peers": ["<listener id>", ...] }
{ "type": "peer-joined", "id": "<listener id>" }        // to host: listener attached (new or back)
{ "type": "peer-left", "id": "<listener id>" }          // to host: listener gone for good (after grace)
{ "type": "host-joined" }                               // to listeners: a host attached (new or back)
{ "type": "host-left" }                                 // to listeners: host gone for good (after grace)
{ "type": "signal", "from": "<peer id>", "data": { ... } }
{ "type": "error", "reason": "<string>" }
```

Client → server:

```jsonc
{ "type": "signal", "to": "<peer id>", "data": { ... } }   // relayed verbatim as { type:"signal", from, data }
{ "type": "ping" }                                          // server answers { "type": "pong" } (auto-response, no wake-up)
```

Listeners may only address the host; the host may address any attached listener. A listener that
has not yet learnt the host's id may use `"to": "host"` as an alias. Messages over
64 KiB are dropped.

## `signal.data` payloads (opaque to the server)

```jsonc
{ "kind": "offer",  "sdp": "..." }      // host → listener
{ "kind": "answer", "sdp": "..." }      // listener → host
{ "kind": "ice",    "candidate": { ... } | null }
{ "kind": "hello",  "name": "iPhone", "channel": "both" | "left" | "right", "session": "<sdp session id>" | null }  // listener → host
```

The host creates one `RTCPeerConnection` per listener and always makes the offer.

Which connection an offer belongs to is identified by the SDP session id (the second field of
the `o=` line): it is random per RTCPeerConnection and unchanged for its later offers
(renegotiation, ICE restart). A phone applies an offer with its current session id to its
existing connection and replaces the connection when the session id differs.

The phone sends `hello` after every `welcome` and `host-joined` (and when the channel changes).
`session` is the session id of the connection it currently has (`null`: none). If the host has
already had its offer answered but the phone reports another session (e.g. it reloaded the page
with the same sid), the host replaces that phone's connection.

## WebRTC audio settings

- Capture: `getDisplayMedia({ video: true, audio: { echoCancellation:false, noiseSuppression:false, autoGainControl:false }, systemAudio:"include", windowAudio:"system", restrictOwnAudio:true })`. The video track is stopped right after capture; only the audio track is sent.
- Opus fmtp munged to `stereo=1;sprop-stereo=1;maxaveragebitrate=256000;useinbandfec=1` and `contentHint = "music"`.
- ICE servers: `stun:stun.cloudflare.com:3478`.
- Channel selection (left / right / both) is done on the phone with Web Audio
  (`ChannelSplitterNode` → `ChannelMergerNode`, the chosen channel fed to both outputs).
