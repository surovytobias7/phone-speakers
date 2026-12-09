# Signaling protocol (MVP)

The PC ("host") and phones ("listeners") meet in a **room** identified by a 4-character
code from the alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0/O/1/I). Audio never passes
through the server: it flows peer-to-peer over WebRTC. The server only relays signaling.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/rooms` | Create a room. Response `{ "code": "K7QF" }`. The server picks a random unused code. |
| `GET` (WebSocket upgrade) | `/api/rooms/:code/ws?role=host` | Host connection. Only one host per room; a second host is rejected with close code `4009`. |
| `GET` (WebSocket upgrade) | `/api/rooms/:code/ws?role=listener` | Listener connection. Max 16 listeners; beyond that close code `4029`. |

Every rejection sends `{ "type": "error", "reason": ... }` before closing:
`no-host` / `unknown-room` (4004), `host-exists` (4009), `room-full` (4029).
When the host leaves, listeners get `host-left` but stay connected; a host that reconnects
receives `peer-joined` for every waiting listener.

Each room is one Durable Object (`idFromName(code)`) using the WebSocket Hibernation API.
A room with no host and no listeners for 10 minutes is forgotten.

## Messages (JSON over the WebSocket)

Server → client:

```jsonc
{ "type": "welcome", "id": "<peer id>", "role": "host" | "listener" }
{ "type": "peer-joined", "id": "<listener id>" }        // sent to host only
{ "type": "peer-left", "id": "<listener id>" }          // sent to host only
{ "type": "host-left" }                                 // sent to all listeners
{ "type": "signal", "from": "<peer id>", "data": { ... } }
{ "type": "error", "reason": "<string>" }
```

Client → server:

```jsonc
{ "type": "signal", "to": "<peer id>", "data": { ... } }   // relayed verbatim as { type:"signal", from, data }
{ "type": "ping" }                                          // server answers { "type": "pong" } (auto-response, no wake-up)
```

Listeners may only address the host; the host may address any listener. A listener that
has not yet learnt the host's id may use `"to": "host"` as an alias. Messages over
64 KiB are dropped.

## `signal.data` payloads (opaque to the server)

```jsonc
{ "kind": "offer",  "sdp": "..." }      // host → listener
{ "kind": "answer", "sdp": "..." }      // listener → host
{ "kind": "ice",    "candidate": { ... } | null }
{ "kind": "hello",  "name": "iPhone", "channel": "both" | "left" | "right" }  // listener → host, informational
```

The host creates one `RTCPeerConnection` per listener and always makes the offer.

## WebRTC audio settings

- Capture: `getDisplayMedia({ video: true, audio: { echoCancellation:false, noiseSuppression:false, autoGainControl:false }, systemAudio:"include", windowAudio:"system", restrictOwnAudio:true })`. The video track is stopped right after capture; only the audio track is sent.
- Opus fmtp munged to `stereo=1;sprop-stereo=1;maxaveragebitrate=256000;useinbandfec=1` and `contentHint = "music"`.
- ICE servers: `stun:stun.cloudflare.com:3478`.
- Channel selection (left / right / both) is done on the phone with Web Audio
  (`ChannelSplitterNode` → `ChannelMergerNode`, the chosen channel fed to both outputs).
