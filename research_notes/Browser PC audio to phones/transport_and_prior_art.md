# Transport architectures and prior art: desktop browser audio to phone browsers (state as of December 2026)

Reading note for the report writer: "Cited Findings" are facts taken from a fetched page or a search-result summary of the linked page. Several were seen only through search summaries rather than a full read of the primary page; those are marked "(search summary)". "Inferences" contain engineering reasoning and the researcher's background knowledge, which is NOT independently verified in this session and is labelled as such. No measurements were run; nothing here was tested on devices.

## 1. WebRTC audio (RTCPeerConnection + Opus): LAN latency, stereo/high-bitrate configuration, non-munging options, multichannel/L16/red

### Takeaway
WebRTC media tracks are the lowest-effort path and work on iOS Safari, but stereo music-quality Opus still relies on putting `stereo=1` (and optionally `maxaveragebitrate`) on the Opus fmtp line by SDP munging; no shipped non-munging stereo API was found. No clean measured LAN end-to-end figure for browser-to-phone was found; the available numbers are an open-source project's claim of 50-150 ms and a vendor estimate of 70-120 ms one-way on a good network.

### Cited Findings
- Opus `maxaveragebitrate` valid range is 6000-510000 bit/s; values outside SHOULD be ignored (search summary) — [IANA audio/opus registration](https://www.iana.org/assignments/media-types/audio/opus)
- RFC 7587 guidance for music: 64-128 kbit/s is the typical range for fullband stereo music, so 510000 is a ceiling, not a target (search summary) — [RFC 7587](https://datatracker.ietf.org/doc/html/rfc7587)
- `stereo=1` in the fmtp line signals that the endpoint prefers/can receive stereo; per RFC 7587 every Opus decoder must handle stereo; the flag exists because channel count is not otherwise negotiated in SDP (search summary) — [w3c/webrtc-extensions issue #63](https://github.com/w3c/webrtc-extensions/issues/63)
- Negotiating `stereo=1` only results in stereo being sent if the MediaStreamTrack itself is a stereo source (search summary) — [W3C public-webrtc-logs, Jan 2021](https://lists.w3.org/Archives/Public/public-webrtc-logs/2021Jan/0085.html)
- Community-reported working recipe: capture with `{channelCount: 2, echoCancellation: false}` and add stereo parameters to the Opus fmtp line in the SDP (search summary; forum post, old) — [discuss-webrtc: stereo output support on Chrome and Firefox](https://groups.google.com/g/discuss-webrtc/c/zOjLvdhOvQQ)
- A Stack Overflow answer munging the answer SDP with `stereo=1; maxaveragebitrate=510000` reported about 520 kb/s for stereo, with the caveat that actual bitrate varies with network (search summary; old) — [Stack Overflow mirror: how to set up SDP for high quality Opus audio](https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/33649283/how-to-set-up-sdp-for-high-quality-opus-audio)
- Firefox historically ignored `maxaveragebitrate` (about 50 kbps regardless); marked fixed in Firefox 78 (search summary) — [Mozilla bug 1418804](https://bugzilla.mozilla.org/show_bug.cgi?id=1418804)
- Non-munging stereo: the webrtc-extensions thread says an API for setting/clearing stereo that avoids munging "would be needed"; proposals include `setCodecPreferences(codecs, options)` or listing Opus twice (mono and stereo payload types); a 2021 comment says it could not yet be implemented in Chrome without refactoring; an October 2024 working-group message still says "We would like to support stereo without SDP munging". No confirmation that anything shipped was found (search summary) — [w3c/webrtc-extensions issue #63](https://github.com/w3c/webrtc-extensions/issues/63); [W3C public-webrtc, Oct 2024](https://lists.w3.org/Archives/Public/public-webrtc/2024Oct/0040.html)
- VDO.Ninja (a production WebRTC tool) implements music mode as: `&proaudio` / `&stereo` disables auto gain, echo cancellation and noise suppression, sets stereo, and sets the possible outbound audio bitrate to 256 kbps; `&audiobitrate=N` (kbps) overrides it; docs state Opus at 48 kHz gives high-fidelity music transfer at 80 kbps per channel or higher (search summary) — [VDO.Ninja docs: &proaudio](https://docs.vdo.ninja/advanced-settings/audio-parameters/and-proaudio); [VDO.Ninja docs: &audiobitrate](https://docs.vdo.ninja/advanced-settings/audio-parameters/audiobitrate)
- Opus default algorithmic delay is 26.5 ms with 20 ms frames; about 5 ms is reachable with 2.5 ms frames in restricted low-delay (CELT) mode (search summary of a secondary source) — [Wikipedia: Opus (audio format)](https://en.wikipedia.org/wiki/Opus_(audio_format))
- WebRTC default ptime is 20 ms; NetEq's `GetAudio` pulls 10 ms of audio 100 times per second; NetEq's target delay is adaptive, computed from a 2-second relative-delay history window, a histogram with 20 ms buckets at the 0.95 quantile, and a forget factor of 0.983 (an example shows about 3.5 s to decay from a 140 ms to a 20 ms target). The article gives no fixed minimum target — [webrtcHacks: How WebRTC's NetEQ jitter buffer provides smooth audio](https://webrtchacks.com/how-webrtcs-neteq-jitter-buffer-provides-smooth-audio/)
- Latency figures found (none is a controlled LAN measurement of browser to phone):
  - Sonno (open-source, getDisplayMedia to phones over RTCPeerConnection) claims "typically 50-150 ms on a good local network" — [silasamoah/Sonno](https://github.com/silasamoah/Sonno)
  - A vendor article estimates the full path (Opus, RTP, NetEQ, playout) at roughly 70-120 ms one way on a good network (search summary; not LAN-specific) — [Forasoft: WebRTC audio pipeline end to end](https://www.forasoft.com/learn/audio-for-video/articles-audio/webrtc-audio-pipeline-end-to-end)
  - A 2023 discuss-webrtc thread reported a steady 80 ms jitter buffer in Chrome in a silence test (search summary; anecdotal) — [discuss-webrtc: Latency too high - Jitter Buffer questions](https://groups.google.com/g/discuss-webrtc/c/jkn_aW_aK9Q)
  - A JackTrip-WebRTC paper mentions 40 ms between two MacBooks on a LAN, but that system sends audio over a DataChannel, not a media track, and the snippet was truncated (search summary) — [JackTrip WebRTC journal post-print](https://iris.polito.it/bitstream/11583/2974022/1/JackTrip_WebRTC_Journal.post-print.pdf)
- Chrome's WebRTC stats jitter-buffer metric excludes delay before packets reach WebRTC code and after audio leaves the jitter buffer, so stats understate true end-to-end latency (search summary) — [W3C webrtc-stats issue #549 discussion](https://lists.w3.org/Archives/Public/public-webrtc-logs/2020Feb/0082.html)
- Sender-side capture constraint relevant to this project: one project notes only Chrome on desktop supports tab audio capture; a Janus PR thread notes Chrome/Edge on Windows can share audio in tab, window and screen modes if the user ticks the audio box (search summary; dated) — [silasamoah/Sonno](https://github.com/silasamoah/Sonno); [Janus gateway PR 3173](https://www.github.com/meetecho/janus-gateway/pull/3173/files/4499f29f3bac4917b459f148d129bb2b3b1af167)

### Inferences
- (Background knowledge, unverified here) The commonly used configuration is: capture with `getDisplayMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2}, video: true})`; set `track.contentHint = "music"`; munge the receiver's answer (and for symmetry the offer) Opus fmtp to `stereo=1;sprop-stereo=1;maxaveragebitrate=256000;useinbandfec=1` with `usedtx=0`; then cap with `sender.setParameters({encodings:[{maxBitrate: 256000}]})`. In Chrome it is the remote description's `stereo=1` that makes the local encoder send stereo, so the munge must be applied to the SDP the sender applies as the remote description. This matches the VDO.Ninja behaviour cited above but the exact field list was not confirmed against a primary 2026 source.
- 128-256 kbps stereo Opus is the sensible target: RFC 7587 puts music at 64-128 kbps and VDO.Ninja chose 256 kbps as its "pro" preset; 510 kbps buys little.
- A realistic LAN expectation for a default WebRTC media track is on the order of 50-150 ms glass-to-speaker, dominated by the receiver jitter buffer (tens of ms, adaptive) and the phone's audio output path, not by the network or codec. This is an inference from the figures above, not a measurement.
- NetEq is adaptive and time-stretches audio (accelerate / preemptive expand) to track its target, which means its delay drifts independently on each phone. That is acceptable for one phone as a lip-synced speaker, but it works against multi-phone sample alignment (see section 6).

### Gaps
- No primary 2026 source was found confirming whether Chrome's SDP-munging restrictions (Chrome has been instrumenting and discussing limits on munging) affect the Opus `stereo=1` fmtp munge. Needs a check of chromestatus / discuss-webrtc.
- Opus multichannel ("multiopus"), raw PCM "L16" and "red" (RFC 2198 redundancy) support in Chrome and Safari: the search returned nothing. (Background knowledge, unverified: Chrome negotiates `red/48000/2` for Opus by default-capable codec lists and has a non-standard `multiopus` codec reachable only via munging; L16 is not offered by browsers. Safari support for either is unknown.) Treat all three as unconfirmed; for a stereo phone-speaker use case none is required.
- No controlled measurement of Chrome (Windows) to iOS Safari audio latency on Wi-Fi was found.
- Whether `contentHint = "music"` changes Opus encoder mode in current Chrome/Safari was not verified.

## 2. Receiver-side jitter buffer control: jitterBufferTarget / playoutDelayHint

### Takeaway
`RTCRtpReceiver.jitterBufferTarget` is available in Chrome/Edge 124+, Firefox 115+ and, new in 2026, Safari 27 / iOS 27.0; iOS 26 and earlier do not have it. It is a hint in the range 0-4000 ms that the browser may clamp and change at any time, so it can raise or lower the average delay but cannot hold an exact, equal delay across devices.

### Cited Findings
- First supporting versions: Chrome 124, Edge 124, Firefox 115, Safari (macOS) 27, Safari on iOS 27.0, Samsung Internet 27; earlier Safari versions are unsupported — [caniuse: RTCRtpReceiver.jitterBufferTarget](https://caniuse.com/mdn-api_rtcrtpreceiver_jitterbuffertarget)
- Safari Technology Preview 242 release notes list "Added support for RTCRtpReceiver.jitterBufferTarget" (search summary) — [Safari Technology Preview 242 release notes](https://developer.apple.com/documentation/safari-technology-preview-release-notes/stp-release-242.md)
- MDN now labels the property "Baseline 2026: Newly available" — [MDN: RTCRtpReceiver.jitterBufferTarget](https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpReceiver/jitterBufferTarget)
- Conflict: an MDN-data mirror still lists Safari desktop and iOS as "No" (stale snapshot predating Safari 27) — [w3cub mirror of MDN](https://docs.w3cub.com/dom/rtcrtpreceiver/jitterbuffertarget); contradicted by [caniuse](https://caniuse.com/mdn-api_rtcrtpreceiver_jitterbuffertarget)
- Semantics: value is a DOMHighResTimeStamp in milliseconds, must be positive and no greater than 4000; negative or larger throws RangeError. It is a target, not a guarantee: the "actual user agent jitter buffer target will vary between maximum and minimum allowed values that reflects a target range that the user agent can provide based on network conditions and memory constraints, and can change at any time". The getter returns what the app set, not the actual value. MDN recommends setting the same value on audio and video receivers to keep them in sync — [MDN: RTCRtpReceiver.jitterBufferTarget](https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpReceiver/jitterBufferTarget)
- The actual average target can be observed via `inbound-rtp` stats as `jitterBufferTargetDelay / jitterBufferEmittedCount` — [MDN: RTCRtpReceiver.jitterBufferTarget](https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpReceiver/jitterBufferTarget); [MDN: jitterBufferTargetDelay](https://developer.mozilla.org/en-US/docs/Web/API/RTCInboundRtpStreamStats/jitterBufferTargetDelay)
- Firefox implemented the property in Firefox 115 (search summary) — [Mozilla bug 1592988](https://bugzilla.mozilla.org/show_bug.cgi?id=1592988)
- Chrome shipped it via an Intent to Ship (search summary) — [blink-dev: Intent to Ship: jitterBufferTarget](https://groups.google.com/a/chromium.org/g/blink-dev/c/bReU8otUmdk)
- A WebKit bug reports a flaky WPT for audio `jitterBufferTarget` on macOS Tahoe (expected null, got undefined), indicating builds on the older OS line where the property is absent or inconsistently exposed (search summary) — [WebKit bug 313346](https://bugs.webkit.org/show_bug.cgi?id=313346)

### Inferences
- As of December 2026 the installed base matters: iPhones still on iOS 26.x (and anything older) have no jitter buffer control at all, so a design must work without it and treat it as an optimisation on iOS 27+. Feature-detect with `"jitterBufferTarget" in RTCRtpReceiver.prototype`.
- Because the value is a hint, clamped by the browser and overridden by network conditions, and because NetEq reaches its target by time-stretching, setting the same `jitterBufferTarget` on every phone gives approximately equal buffering (good enough to reduce echo between rooms, plausibly within tens of ms) but not sample-aligned or even reliably sub-10 ms alignment. Device output latency also differs per phone and is not covered by this knob.
- A practical use is the opposite direction: set a deliberately larger target (e.g. 100-200 ms) on all phones so that each stays at its requested target instead of floating at its own adaptive minimum, then trim residual per-device offset another way.

### Gaps
- The achievable minimum (what Chrome and Safari actually clamp a 0 ms request to) is not documented on MDN and no measured figure was found. (Background knowledge, unverified: Chrome's audio floor is commonly observed around 20-40 ms.)
- The older non-standard `playoutDelayHint`: no source retrieved on its current status in Chrome or whether Safari ever supported it. (Background knowledge, unverified: it was the Chrome-only predecessor, in seconds rather than milliseconds, and was not implemented by Safari.)
- No source describing how Safari 27 clamps the value on iOS, or whether it applies to audio as well as video receivers in WebKit.

## 3. Topology for one sender to N receivers: mesh from the sender vs SFU (Cloudflare Realtime)

### Takeaway
For 2-6 receivers on one LAN, N direct peer connections from the sender is the natural design; no source found quantifies N Opus encodes as a problem at this scale. Cloudflare's SFU is cheap (shared 1,000 GB/month free, then $0.05/GB egress) but routes audio out to the internet and back, which can only add latency relative to a direct LAN path.

### Cited Findings
- Cloudflare Realtime pricing: first 1,000 GB per month free, shared between SFU and TURN (not independent tiers); beyond that $0.05 per GB; traffic from Cloudflare to clients is billed as egress, traffic published into Cloudflare is free even with no subscribers (search summary) — [Cloudflare Realtime SFU pricing](https://developers.cloudflare.com/realtime/sfu/pricing); [Cloudflare Realtime pricing](https://developers.cloudflare.com/realtime/pricing/)
- Cloudflare TURN is free when used together with the Realtime SFU; otherwise $0.05 per real-time GB outbound from Cloudflare to the TURN client (search summary) — [Cloudflare Realtime TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/)
- Existing browser-only prior art uses the mesh model: Sonno signals over a WebSocket server, then audio flows peer-to-peer over RTCPeerConnection, and "you can connect as many phones as you want to the same room" — [silasamoah/Sonno](https://github.com/silasamoah/Sonno)
- Uncompressed 48 kHz mono 16-bit audio is 768 kbps (so stereo is 1,536 kbps), versus Opus at tens to a few hundred kbps — [webrtcHacks NetEQ article](https://webrtchacks.com/how-webrtcs-neteq-jitter-buffer-provides-smooth-audio/)

### Inferences
- Bandwidth arithmetic (derived): at 256 kbps stereo Opus, 6 receivers cost about 1.5 Mbps of sender uplink on the LAN; at 128 kbps about 0.77 Mbps. Through the SFU, 256 kbps to 6 phones is about 0.69 GB per hour of egress, so the free 1,000 GB covers roughly 1,400 hours per month of 6-phone listening; an always-TURN-relayed session costs the same order.
- (Background knowledge, unverified) Each RTCPeerConnection normally runs its own Opus encoder; Opus stereo music encoding costs on the order of a few percent of one desktop core per stream, so 6-8 encodes are negligible on a PC. No measured source was found for this.
- An SFU becomes worth it when (a) receivers are not on the sender's LAN (remote listeners, mobile data) so every path needs relaying anyway, (b) N grows well beyond about 8-10, or (c) the sender's uplink or CPU is constrained. None of these applies to the stated home-Wi-Fi case.
- SFU latency cost: every packet takes PC to nearest Cloudflare PoP to phone instead of one Wi-Fi hop. That adds at least two internet-access round-trip halves (typically tens of ms on home broadband) plus more network jitter, which in turn makes each receiver's jitter buffer grow. It also makes playback depend on internet availability. Direct LAN P2P should therefore be the default with SFU/TURN as fallback.
- One hybrid worth noting: with a DataChannel-based design (section 5b), the sender can encode Opus once (WebCodecs AudioEncoder or WASM) and send the same frames to all N data channels, removing the N-encodes question entirely.

### Gaps
- No measured comparison of Cloudflare Realtime SFU latency versus direct LAN P2P was found.
- No measured CPU cost of N simultaneous Opus encodes in Chrome was found.
- Whether Cloudflare's SFU preserves Opus `stereo=1` / high-bitrate fmtp parameters end to end was not checked.

## 4. ICE on a home LAN: mDNS host candidates, STUN/TURN needs, free options

### Takeaway
Browsers hide private IPs behind mDNS `.local` host candidates; same-LAN P2P works when both peers share an mDNS multicast domain, and fails on networks that block multicast or isolate clients unless STUN (with NAT hairpinning) or TURN is available. Cloudflare's STUN is free and unlimited and its TURN shares the 1,000 GB free allowance, which is enough for this project.

### Cited Findings
- With host-IP hiding, private IPs in ICE host candidates are replaced by an mDNS hostname; connections that previously worked host-to-host may fail when mDNS does not resolve and cannot fall back to STUN if the NAT lacks hairpin support (search summary) — [discuss-webrtc PSA: private IP addresses changing to mDNS hostnames](https://groups.google.com/g/discuss-webrtc/c/6stQXi72BEU/m/2FwZd24UAQAJ); [IETF draft mdns-ice-candidates](https://datatracker.ietf.org/doc/html/draft-ietf-mmusic-mdns-ice-candidates)
- Same-LAN P2P works when the hostname is resolvable; peers may not connect directly if they are not in the same mDNS broadcast domain (search summary) — [BlogGeek.me: mDNS and .local ICE candidates](https://bloggeek.me/psa-mdns-and-local-ice-candidates-are-coming/)
- Counter-example: a Firefox bug reports mDNS ICE candidates breaking P2P between two machines on the same private LAN; workaround was disabling `media.peerconnection.ice.obfuscate_host_addresses` (search summary) — [Mozilla bug 1698141](https://bugzilla.mozilla.org/show_bug.cgi?id=1698141)
- A developer building a LAN game reported it worked between Chrome and Firefox but "not at all on Safari (at least without getUserMedia ...)" because Safari is mDNS-only for host candidates. Single user report, not an official statement (search summary) — [Mozilla bug 1691189 discussion](https://bugzilla.mozilla.org/show_bug.cgi?id=1691189)
- Cloudflare STUN at `stun.cloudflare.com` is free and unlimited; TURN is $0.05/GB outbound, free with the SFU, with a 1,000 GB/month free allowance shared with the SFU (search summary) — [Cloudflare Realtime TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/); [Cloudflare TURN service docs](https://developers.cloudflare.com/realtime/turn/)

### Inferences
- Recommended ICE configuration for this project: `iceServers` with Cloudflare STUN plus short-lived Cloudflare TURN credentials minted by a Worker. Expected path selection: (1) mDNS host pair on normal home Wi-Fi; (2) server-reflexive pair via STUN when mDNS is blocked but the router hairpins; (3) TURN relay for AP/client isolation (guest Wi-Fi), a phone on mobile data, or symmetric NAT. Cases (2) and (3) leave the LAN and add internet latency; the UI should detect and show the selected candidate-pair type from `getStats()`.
- The Safari caveat matters for this design because receivers are receive-only and never call getUserMedia, so iOS Safari will only ever offer mDNS host candidates (never raw private IPs). The Windows Chrome sender must therefore be able to resolve the phone's `.local` name (Chrome on Windows resolves mDNS itself) and the phone must resolve the PC's. On routers that filter multicast between Wi-Fi bands or between wired and wireless, expect fallback to srflx/TURN.
- TURN cost is negligible: about 115 MB per hour per phone at 256 kbps.

### Gaps
- No authoritative Apple/WebKit documentation on iOS Safari's host-candidate behaviour for receive-only peers (and the getUserMedia link) was found; this is from one developer's report and should be tested on a real iPhone.
- Other free/cheap TURN options in 2026 (Metered Open Relay, Twilio NTS, self-hosted coturn, etc.) were not researched; only Cloudflare was verified.
- The frequency with which consumer routers block mDNS between clients or lack hairpin NAT was not quantified.

## 5. Alternative transports: WebSocket (via Durable Object), DataChannel, WebTransport, MSE/HLS/Icecast, WebCodecs on iOS

### Takeaway
2026 changed the iOS picture: Safari 26.0 added WebCodecs AudioEncoder/AudioDecoder and Safari 26.4 (March 2026) added WebTransport, so "encoded Opus frames + app-controlled playback" is now feasible on current iPhones without WASM. For this use case the WebRTC DataChannel (unreliable, unordered) is the only frame transport that stays on the LAN; WebSocket and WebTransport both need a server hop through Cloudflare, and HLS/MSE-style streaming has latency far too high for lip-sync.

### Cited Findings
**(e) WebCodecs audio on iOS Safari**
- Safari 26.0 release notes list support for WebCodecs AudioEncoder and AudioDecoder (covers iOS 26 / iPadOS 26) (search summary) — [Safari 26 release notes](https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes.md)
- caniuse: AudioDecoder on iOS Safari not supported in 3.2-18.7, supported 26.0-26.6+; Safari 16.4-18.7 had only partial (video-only) WebCodecs (search summary) — [caniuse: AudioDecoder](https://caniuse.com/mdn-api_audiodecoder); [caniuse: WebCodecs](https://caniuse.com/webcodecs)
- MDN: AAC encoding is universally supported on Safari versions that support AudioEncoder (26+); MDN recommends Opus for most WebCodecs audio encoding use cases (search summary) — [MDN: WebCodecs codec selection](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection)
- A streaming vendor reports its WebCodecs-based low-latency player works in Safari on iOS 26 and macOS (search summary) — [Softvelum: Nimio on Safari iOS/macOS 26](https://softvelum.com/2025/09/nimio-safari-ios-macos-26/)
- Caveat: a WebKit bug reports multichannel (more than stereo) Opus decoding refused by some Safari builds (search summary) — [WebKit bug 327697](https://bugs.webkit.org/show_bug.cgi?id=327697)

**(c) WebTransport**
- Safari 26.4, released 24 March 2026, adds WebTransport; caniuse shows Safari and iOS Safari 3.x-26.3 unsupported, 26.4+ supported (search summary) — [WebKit Features for Safari 26.4](https://webkit.org/?p=17862); [caniuse: WebTransport](https://caniuse.com/mdn-api_webtransport)
- WebTransport is described as now Baseline in an April 2026 article (search summary) — [WebRTC.ventures: WebTransport is now Baseline](https://webrtc.ventures/2026/04/webtransport-is-now-baseline-what-it-means-for-real-time-media/)
- One secondary source says the floor is the OS version (iOS/macOS 26.4), and that Chrome and Safari both still send the legacy `:protocol = "webtransport"` token rather than draft-15's `webtransport-h3` (search summary; single less-authoritative source) — [echo.semantic-ui.com compat notes](https://echo.semantic-ui.com/compat)

**(a) WebSocket relay through Cloudflare Durable Objects**
- Durable Objects are created close to where first requested; location hints can pin a region; stateful calls can add latency because requests are forwarded to the data centre holding the object. Cloudflare markets DO WebSockets as low latency but publishes no millisecond figures (search summary) — [Cloudflare DO data location](https://developers.cloudflare.com/durable-objects/reference/data-location/); [Cloudflare DO WebSocket best practices](https://developers.cloudflare.com/durable-objects/best-practices/websockets/index.md)
- DO maximum WebSocket message size was raised from 1 MiB to 32 MiB in October 2025 (search summary) — [Cloudflare DO release notes](https://developers.cloudflare.com/durable-objects/release-notes/)
- Prior art using WebSocket + AudioContext for playback: a third-party client plays a "low-latency Snapcast Websocket stream using Javascript AudioContext" (search summary) — [zopieux/lgsnapclient](https://github.com/zopieux/lgsnapclient)

**(b) WebRTC DataChannel carrying audio frames**
- The JackTrip-WebRTC work sends audio over WebRTC DataChannels for low latency and reports 40 ms between two MacBooks on a LAN (search summary; truncated snippet) — [JackTrip WebRTC journal post-print](https://iris.polito.it/bitstream/11583/2974022/1/JackTrip_WebRTC_Journal.post-print.pdf); related thesis [Politecnico di Torino](https://webthesis.biblio.polito.it/16659/1/tesi.pdf)

**(d) MSE / HLS / Icecast-style HTTP streaming**
- ManagedMediaSource arrived on iPhone in Safari/iOS 17.1 and is the only MSE route on iPhone; the browser, not the player, decides when to fetch and may evict buffered media (search summary) — [Radiant Media Player: Safari 17.1 brings Managed Media Source to iPhone](https://www.radiantmediaplayer.com/blog/at-last-safari-17.1-now-brings-the-new-managed-media-source-api-to-iphone.html); [Forasoft: Media Source Extensions](https://www.forasoft.com/learn/video-streaming/articles-streaming/media-source-extensions-mse)
- Native LL-HLS is supported from iOS 14; earlier versions fall back to standard HLS which cannot reach true low latency (search summary) — [Gcore: how low-latency streaming works](https://gcore.com/docs/streaming/live-streaming/how-low-latency-streaming-works)

**Playback side on iOS (applies to every non-media-track option)**
- `AudioContext.outputLatency` is supported on iOS Safari only from 18.4; `baseLatency` from 14.5 (search summary) — [caniuse: AudioContext.outputLatency](https://caniuse.com/mdn-api_audiocontext_outputlatency); [caniuse: AudioContext.baseLatency](https://caniuse.com/mdn-api_audiocontext_baselatency)
- One tester found `outputLatency` implausibly low, less than half of measured end-to-end latency (search summary) — [LessWrong: Browser audio latency](https://www.lesswrong.com/posts/ooXEzrX7Y9Go6D7st/browser-audio-latency)
- `getOutputTimestamp` was reported not working / returning wrong context times in Safari on iOS 15.1 (search summary; old) — [Apple developer forums thread 696356](https://developer.apple.com/forums/thread/696356)
- WebRTC audio in an `<audio>` element regressed to higher latency on iOS 15; routing through an AudioContext restored sync for the reporter; traced to AudioContext buffer size changes (search summary; old) — [WebKit bug 230903](https://bugs.webkit.org/show_bug.cgi?id=230903); [WebKit bug 236363](https://bugs.webkit.org/show_bug.cgi?id=236363)
- A 2026 Apple forum thread reports WebAudio/AudioContext live streams stalling on track transitions in an iOS 27 developer beta (search summary; beta-specific) — [Apple developer forums thread 836531](https://developer.apple.com/forums/thread/836531)

### Inferences
Comparison table (latency columns are engineering estimates unless a citation is given above; none were measured here):

| Transport | Stays on LAN? | Expected added latency vs direct LAN | Quality | iOS Safari status (Dec 2026) | Complexity |
|---|---|---|---|---|---|
| WebRTC media track (Opus) | Yes (P2P) | Baseline; roughly 50-150 ms total, browser-managed | Opus up to 510 kbps stereo via fmtp munge | Works on all supported iOS; jitterBufferTarget only iOS 27+ | Lowest |
| WebRTC DataChannel, unordered, maxRetransmits 0, Opus or PCM frames | Yes (P2P) | Network part same as media track; buffer fully app-defined (could be 20-60 ms) | Anything: Opus via WebCodecs (iOS 26+) or WASM, or raw PCM (1.5 Mbps stereo 16-bit 48 kHz) | DataChannel long supported; WebCodecs audio iOS 26+; WASM Opus fallback for older | High (own jitter buffer, PLC, drift correction) |
| WebSocket via Durable Object | No (PC to Cloudflare to phone) | Two internet legs plus TCP head-of-line blocking; tens of ms and bursty under loss | Anything | Works everywhere | Medium (no ICE), but needs server and own buffer |
| WebTransport (datagrams) | No (needs an HTTP/3 server; cannot be browser-to-browser) | Like WebSocket but no head-of-line blocking | Anything | iOS 26.4+ only | High; server side on Cloudflare unverified |
| LL-HLS / MSE / Icecast | No | Seconds (LL-HLS targets low single-digit seconds; classic HLS/Icecast several seconds or more) | High (AAC/Opus) | Native HLS all iOS; ManagedMediaSource 17.1+ | Medium; unusable for lip-sync |

- WebSocket and WebTransport are client-to-server only, so in a website-only product the audio must leave the home network and come back. Besides latency this makes sync quality depend on the ISP uplink. The DataChannel is the only way to get "raw frames + my own scheduling" directly between two browsers on a LAN, and it reuses the same ICE/signalling as the media-track design.
- Raw PCM over an unreliable DataChannel is plausible on a LAN (1.5 Mbps per phone; SCTP message sizes should be kept under roughly 1,200 bytes to avoid fragmentation, i.e. about 5-6 ms of stereo 16-bit PCM per packet), and removes codec delay and decode cost, but 6 phones is about 9 Mbps of Wi-Fi airtime with no loss concealment. Opus at 128-256 kbps with 10 or 20 ms frames is the more robust default.
- Since Safari 26 made WebCodecs audio available, the sender can encode Opus once with `AudioEncoder` and fan the same packets out to every phone; phones on iOS older than 26 would need a WASM Opus decoder (the approach Soundsync took, see section 7).
- HLS/Icecast/MSE approaches are ruled out for film watching by latency alone; they would only suit a "music only, delay does not matter" mode, and even there multi-phone sync would be uncontrolled.

### Gaps
- No measured latency for PC to Durable Object to phone WebSocket relay was found; Cloudflare publishes none.
- Whether Cloudflare Workers / Durable Objects can terminate WebTransport sessions as of December 2026 was not verified (no source retrieved). If not, option (c) requires a non-Cloudflare server.
- No concrete latency numbers for LL-HLS or Icecast on iPhone were retrieved in this session; "seconds" is background knowledge.
- iOS silent-switch (ring/silent) and screen-lock/background behaviour for Web Audio versus `<audio>`-element WebRTC playback was not found in sources. (Background knowledge, unverified: Web Audio output is muted by the hardware silent switch unless an HTMLMediaElement is also playing or the audio session type is set; `navigator.audioSession.type = "playback"` exists in Safari 16.4+. This needs device testing and is a significant practical risk for any AudioWorklet-based receiver.)
- DataChannel message-size and throughput limits on iOS Safari were not verified.

## 6. Which transport gives the most precise control over when a sample plays (multi-phone sync)?

### Takeaway
Application-framed audio (DataChannel or WebSocket frames tagged with a sender timestamp, played through Web Audio scheduling against an NTP-style synced clock) gives the app direct control of playout time and is what the browser-based sync projects (Beatsync, Snapcast web clients, Soundsync) use. A WebRTC media track hides timing inside the browser's adaptive jitter buffer; the only timing hooks are Chrome-centric (`captureTimestamp` via abs-capture-time) or coarse (`jitterBufferTarget`, stats), and none gives sample-accurate placement on iOS Safari.

### Cited Findings
- Beatsync's approach: NTP-inspired clock synchronisation over WebSockets (probe pairs to estimate clock offset), then "the Web Audio API's scheduling system to play audio in the future at a specific start time, on all devices", because browsers do not expose hardware buffers; README claims "millisecond-accurate synchronization" without measured figures (search summary + repo page) — [Show HN: Beatsync (HN item 43835584)](https://hnews-reader.vercel.app/top/43835584); [freeman-jiang/beatsync](https://github.com/freeman-jiang/beatsync)
- An HN commenter noted possible noticeable tens-of-milliseconds offsets on Windows where default audio drivers have high latency, i.e. per-device output latency is not corrected by clock sync alone (search summary) — [Show HN: Beatsync (HN item 43835584)](https://hnews-reader.vercel.app/top/43835584)
- Snapcast's model: each client continuously time-synchronises with the server so it always knows server time; audio chunks are timestamped and sent over TCP; per-client latency offset is configurable through the JSON-RPC API (search summary) — [badaix/snapcast](https://github.com/badaix/snapcast/); [Gentoo wiki: Snapcast](https://wiki.gentoo.org/wiki/Snapcast)
- Soundsync's roadmap states its current drift handling "seeks to the corrected audio position", causing an audible artifact, with per-output resampling planned to handle drifting clocks — [geekuillaume/soundsync README](https://raw.githubusercontent.com/geekuillaume/soundsync/master/README.md)
- Shairport Sync (AirPlay receiver) describes the canonical technique: monitor and control latency as the difference between when a frame's timestamp says it should play and when it actually plays (search summary) — [shairport-sync README](https://github.com/secbyd/shairport-sync/blob/master/README.md)
- Android guidance: do not assume the playback sample rate exactly matches the capture sample rate across devices, i.e. clock drift must be corrected (search summary) — [Android NDK: audio latency](https://developer.android.com/ndk/guides/audio/audio-latency)
- WebRTC media-track timing hooks:
  - `RTCRtpReceiver.getSynchronizationSources()` can expose `captureTimestamp` only when the abs-capture-time header extension is negotiated; Chrome passes the WPT for it; `senderCaptureTimeOffset` looked less settled (search summary) — [WPT: RTCRtpSynchronizationSource captureTimestamp](https://chromium.googlesource.com/external/w3c/web-platform-tests/+/refs/tags/merge_pr_34265/webrtc-extensions/RTCRtpSynchronizationSource-captureTimestamp.html); [libwebrtc abs-capture-time README](https://chromium.googlesource.com/external/webrtc.git/+/HEAD/docs/native-code/rtp-hdrext/abs-capture-time/README.md)
  - Firefox's implementation bug for `captureTimestamp` / `senderCaptureTimeOffset` is still open; WebKit's imported WPT results showed those tests failing or not run (2021 snapshot, possibly stale); the W3C explainer says there was no signal from other implementers (search summary) — [Mozilla bug 1733653](https://bugzilla.mozilla.org/show_bug.cgi?id=1733653); [WebKit bug 229517](https://www2.webkit.org/show_bug.cgi?id=229517); [webrtc-extensions explainer](https://w3c.github.io/webrtc-extensions/explainer)
  - abs-capture-time is an IETF Informational draft (draft-ietf-avtcore-abs-capture-time-00, February 2025) (search summary) — [IETF draft](https://www.ietf.org/archive/id/draft-ietf-avtcore-abs-capture-time-00.html)
  - `RTCRtpScriptTransform` (encoded transform, the standard successor to Insertable Streams for encoded frames) is supported on iOS Safari from 15.4 (search summary) — [caniuse: RTCRtpScriptTransform](https://caniuse.com/mdn-api_rtcrtpscripttransform)
  - `MediaStreamTrackProcessor`: enabled by default in Safari as of August 2024 betas; a July 2025 report says Safari supports it for video tracks only; a Mozilla post ties audio use to Safari 26+ having AudioData. Audio support on iOS is therefore unconfirmed/conflicting (search summary) — [WebKit bug 241124](https://bugs.webkit.org/show_bug.cgi?id=241124); [W3C public-webrtc-logs, Jul 2025](https://lists.w3.org/Archives/Public/public-webrtc-logs/2025Jul/0086.html); [Mozilla: Unbundling MediaStreamTrackProcessor and VideoTrackGenerator](https://blog.mozilla.org/webrtc/unbundling-mediastreamtrackprocessor-and-videotrackgenerator/)
- NetEq continuously re-optimises its delay and uses time-stretching to get there, and `jitterBufferTarget` is only a hint — [webrtcHacks NetEQ article](https://webrtchacks.com/how-webrtcs-neteq-jitter-buffer-provides-smooth-audio/); [MDN: jitterBufferTarget](https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpReceiver/jitterBufferTarget)

### Inferences
Side-by-side for the sync requirement:

| Aspect | WebRTC media track | DataChannel/WebSocket frames + Web Audio |
|---|---|---|
| Who owns the playout buffer | Browser (NetEq or WebKit equivalent), adaptive, time-stretches | Application (ring buffer in an AudioWorklet or scheduled AudioBufferSourceNodes) |
| Per-sample capture time visible to JS | No. At best per-packet `captureTimestamp` in Chrome only, polled, not tied to output samples | Yes, the app writes it into each frame header |
| Can app say "play sample S at time T" | No. Only a delay hint (`jitterBufferTarget`), iOS 27+ | Yes, on the AudioContext clock (`currentTime`, sample-frame resolution) |
| Drift correction | Hidden, per device, uncontrolled | App-controlled (resample by ppm, or drop/insert samples) |
| Loss concealment, FEC | Built in (Opus PLC/FEC, NACK-free) | Must build (Opus decoder PLC helps if using WebCodecs/WASM) |
| Residual unknown | Jitter buffer + device output latency | Device output latency only (`outputLatency`, unreliable on iOS; manual per-phone offset needed) |

- A hybrid is possible in principle: receive the media track, pipe it into Web Audio with `MediaStreamAudioSourceNode`, and add a controllable `DelayNode` per phone. This lets the app add delay but still cannot observe how much delay the jitter buffer already applied at a given instant (stats give running averages only), so alignment would rest on `jitterBufferDelay/jitterBufferEmittedCount` polling plus `estimatedPlayoutTimestamp`-style stats. Expect tens-of-ms accuracy at best; this is inference, not a tested result.
- Using an encoded transform (`RTCRtpScriptTransform`, available on iOS 15.4+) the receiver can read each encoded Opus frame's RTP timestamp before the jitter buffer, and the sender could even append its own timestamp bytes; but the audio still passes through the browser's jitter buffer afterwards, so this exposes arrival timing, not playout timing.
- Even with full app control, the hard residual is each phone's output latency (speaker path, and far worse with Bluetooth), which browsers report poorly on iOS. Every surveyed sync project ends up needing either a per-device manual offset (Snapcast's per-client latency setting) or acoustic calibration (AmpMe's ultrasonic approach, section 7).
- Conclusion for design choice: if tight multi-phone alignment (stereo pairs, same-room playback without comb-filtering/echo) is a core requirement, application-framed audio over an unreliable DataChannel with a synced clock is the architecture that makes it achievable; a media track is adequate when phones are in different rooms or only loose (tens of ms) alignment is needed, and is the simpler fallback.

### Gaps
- No source measured the achievable inter-device sync error of Web Audio scheduling on iOS Safari specifically (Beatsync's "millisecond-accurate" is an unquantified claim).
- Current (2026) Safari/Firefox status of `captureTimestamp` is unconfirmed; evidence is from 2021-2024 snapshots. Should be checked on wpt.fyi.
- Whether `MediaStreamTrackProcessor` handles audio tracks on iOS 26/27 is conflicting between sources and unresolved.
- Whether `inbound-rtp` stats such as `estimatedPlayoutTimestamp` are populated for audio on iOS Safari was not researched.

## 7. Prior art survey

### Takeaway
No surveyed project combines all three of: website-only, live PC system-audio capture, and synchronised multi-phone playback. Website-only live streamers (Sonno, mobile-speaker, VDO.Ninja) use plain WebRTC media tracks with no cross-device sync; synchronised players (Beatsync, Snapcast, Soundsync, AmpMe) sync pre-loaded files or need a native/local server component.

### Cited Findings
| Project | What it is | Audio transport | Sync method | Latency / quality reports | License, activity | Website-only? | Source |
|---|---|---|---|---|---|---|---|
| Beatsync (freeman-jiang/beatsync) | Browser multi-device synchronised player with "spatial audio" (per-device volume) | Not stated in README; clients load audio and schedule it (server-side RoomManager coordinates audio loading before playback), i.e. files rather than a live stream | NTP-inspired clock sync over WebSocket probe pairs + Web Audio scheduled start time | Claims "millisecond-accurate"; no measurements; HN commenter notes tens-of-ms offsets possible on Windows audio drivers; "Mobile support is working, but experimental"; Chrome recommended | MIT per repo sidebar (an early HN comment said no license at the time); about 3.2k stars, 326 forks, 681 commits; Bun server + Next.js client; self-hostable | Yes for listeners, but no live system-audio capture | [repo](https://github.com/freeman-jiang/beatsync); [Show HN](https://hnews-reader.vercel.app/top/43835584) |
| Sonno (silasamoah/Sonno) | Laptop browser shares system/tab audio to phone browser tabs | RTCPeerConnection media track, P2P; Node.js `ws` server for signalling; capture via getDisplayMedia (or mic) | None described; any number of phones per room | Claims "typically 50-150 ms on a good local network" | License not stated; 6 stars, 5 commits | Browser on both ends but requires running a Node server; HTTPS needed off localhost (suggests ngrok) | [repo](https://github.com/silasamoah/Sonno) |
| phone-as-speaker (sinecordproductions) | Windows laptop to phone browser via QR code, PIN protected | WebRTC with Opus; Python server (CustomTkinter GUI) does capture and signalling | Not described | Not found | Public domain | No: native Python app on the PC; phone side is browser-only | [repo](https://github.com/sinecordproductions/phone-as-speaker) (search summary) |
| LocalVox (jiahaowu-git) | Phone as wireless mic, speaker and volume remote over LAN | WebRTC; Tauri desktop shell captures system audio with WASAPI loopback because WebView2 does not implement getDisplayMedia | Not described | Not found | Not checked | No: Windows desktop app; phone side browser-only | [repo](https://github.com/jiahaowu-git/LocalVox) (search summary) |
| mobile-speaker (chiragjeevanani2) | Browser-based tab-audio streaming to phone | Browser-based (streams a single tab's audio) | Not described | Not found | MIT | Appears browser-based | [repo](https://github.com/chiragjeevanani2/mobile-speaker) (search summary) |
| VDO.Ninja | General WebRTC P2P video/audio tool; audio-quality URL flags | WebRTC P2P, Opus 48 kHz; `&proaudio`/`&stereo` = stereo, no AGC/AEC/NS, 256 kbps; `&audiobitrate` override; `&noap` disables Web Audio processing to avoid underrun artifacts | No multi-receiver sync | Docs: high-fidelity music at 80 kbps per channel or more | Not checked in this session | Yes (website) | [&proaudio docs](https://docs.vdo.ninja/advanced-settings/audio-parameters/and-proaudio); [robotic audio docs](https://docs.vdo.ninja/common-errors-and-known-issues/robotic-audio) (search summary) |
| Snapcast | Multi-room synchronous audio server/clients | Encoded chunks over TCP to native clients; JSON-RPC control over TCP/HTTP/WebSocket | Continuous client-server time sync; timestamped chunks; per-client latency setting | Not retrieved | Not checked (project is long-running and widely forked) | No: needs snapserver on a host | [repo](https://github.com/badaix/snapcast/) (search summary) |
| Snapweb | Web client for Snapcast, bundled with the server on port 1780 (1788 with SSL) | README does not describe audio playback; open high-priority issues "Missing opus support" (#8) and "Missing Vorbis support" (#14) | Not described | Not retrieved | GPL-3.0 | No: served by local snapserver | [repo](https://github.com/badaix/snapweb); [snapcast README](https://github.com/badaix/snapcast/) |
| lgsnapclient (zopieux) | Third-party Snapcast browser client (LG TV) | Snapcast WebSocket stream played with JavaScript AudioContext | Snapcast protocol | Described as low-latency; no numbers | Not checked | No (needs snapserver) | [repo](https://github.com/zopieux/lgsnapclient) (search summary) |
| Soundsync (geekuillaume/soundsync) | "Virtual cables" between any source and any speaker at home; outputs include web browsers (Chrome, Firefox) and Chromecast | Not stated in README; builds libopus to WebAssembly for JS encode/decode. DataChannel use NOT confirmed by sources | Keeps speakers synchronised; current method seeks to corrected position (audible artifact); per-output resampling planned | No figures | Business Source License (free for home/office non-production use; no resale); self-described early stage; Windows system-audio capture listed as not yet supported | No: desktop app; a web page cannot be an audio output when served over https, so users connect to a local peer over http (e.g. `http://192.168.1.12:6512`); Safari/iOS not mentioned | [README](https://raw.githubusercontent.com/geekuillaume/soundsync/master/README.md) |
| AudioRelay | Commercial PC-to-phone audio app | Protocol/codec not confirmed in sources | Not found | Official FAQ: healthy state is mean latency around 10 ms or less with flat latency graph and 0% packet loss; if Buffer is near or above 100 ms, set Maximum buffer to 30-50 ms; uses the device "fast path" for low latency, which reduces quality on some devices | Commercial, native apps | No | [AudioRelay FAQ](https://audiorelay.net/docs/faq) (search summary) |
| AmpMe | Commercial app syncing music across phones | Not found | Uses inaudible ultrasonic sounds to sync devices and detect latency | Company claims a record of 22,000 devices in sync (marketing) | Commercial, native iOS/Android apps | No | [VentureBeat](https://venturebeat.com/business/ampme-plans-to-kill-bluetooth-speakers-by-syncing-music-between-smartphones); [App Store](https://apps.apple.com/tc/app/id986905979?l=en-gb) (search summary) |

### Inferences
- The gap in the market matches the project brief: the website-only live streamers stop at "one media track per phone, no sync", and the synchronised systems avoid browsers for live capture or need a local server. The synchronised browser players all chose application-level framing plus a synced clock rather than WebRTC media tracks, which is consistent with section 6.
- Soundsync's http-only restriction illustrates a constraint that a Cloudflare-hosted https site avoids only by using WebRTC for the LAN leg: an https page cannot open plain `ws://192.168.x.x` to a LAN peer (mixed content), so WebRTC (media or DataChannel) is the only LAN-direct browser transport for a hosted site.
- AmpMe's acoustic calibration and Snapcast's per-client latency setting both point to the same residual problem: device output latency must be calibrated per phone, either by ear (slider), or by microphone. A website can do a microphone-based calibration but that requires getUserMedia permission on each phone.
- AudioRelay's FAQ numbers (network latency around 10 ms, buffer 30-50 ms) give a rough target for what a well-tuned native LAN pipeline achieves; a browser pipeline should expect somewhat more.

### Gaps
- SoundWire: no information retrieved (two searches returned nothing relevant). Transport, codec and latency are unknown from this session.
- Airfoil / Airfoil Satellite (Rogue Amoeba): no information retrieved. (Background knowledge, unverified: native apps, synchronised playback with a fixed multi-second-class buffer and no website mode.)
- AudioRelay's transport protocol and codec were not confirmed (background knowledge, unverified: Opus or uncompressed PCM over UDP on the LAN, native clients only).
- Snapweb's actual browser playback implementation (it does play audio via WebSocket + Web Audio in current versions per background knowledge, with FLAC/PCM decoding) could not be confirmed from the fetched README; its iOS Safari behaviour and latest release date were not found.
- Beatsync's exact audio delivery (file download vs chunked stream), last commit date and any iOS Safari issue reports were not retrieved.
- Licences/activity for VDO.Ninja, Snapcast, LocalVox and lgsnapclient were not checked. Commit dates for Sonno, phone-as-speaker, LocalVox and mobile-speaker were not shown, so "2025-2026 newness" is unverified.
- No Reddit/Hacker News threads with user-measured latency for AudioRelay, SoundWire or Airfoil were retrieved.
- No additional 2025-2026 projects beyond those listed were found in the searches run; a direct GitHub topic search (e.g. "wifi-speaker", "audio-share", "webrtc-audio") was not performed.
