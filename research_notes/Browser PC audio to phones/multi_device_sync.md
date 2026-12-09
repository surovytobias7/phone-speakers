# Multi-device audio synchronisation in phone browsers (live stream, stereo L/R split, lip-sync) — state as of December 2026

Reading notes for the report writer:
- "Cited Findings" are facts taken from a source. Where I only saw a search-result snippet and did not open the page, the bullet says "(snippet, page not opened)".
- "Inferences" are my own engineering reasoning or arithmetic. They are not sourced and must not be presented as verified.
- Several primary sources could not be opened (the IRCAM paper PDF was blocked by bot protection; Snapweb's README says almost nothing). These are listed under Gaps.
- I found no independent, instrumented measurement of inter-phone offset for any browser-based sync project. Every accuracy figure for web projects below is an author's claim or a by-ear user report.

## 1. Psychoacoustic targets: inter-speaker offset and audio-vs-video offset

### Takeaway
For a left/right stereo pair, timing errors of well under 1 ms already move the stereo image, so the engineering target is sub-millisecond between the two phones; for the same mono signal on spread-out phones, roughly 5-10 ms is where a second sound starts to be heard as separate, though tonal colouration starts much earlier. For film, audio should be no more than about 45 ms early and no more than about 125 ms late to stay undetected (ITU), with broadcast operating targets much tighter (ATSC: +15/-45 ms).

### Cited Findings
- Summing localisation: with inter-source delays of about 0 to 1 ms, listeners hear a single fused image located between the two sources; its position depends on the delay. — [Wikipedia, Precedence effect](https://en.wikipedia.org/wiki/Precedence_effect) (snippet, page not opened)
- Localisation dominance: from roughly 1 ms up to about 5-10 ms the fused image is pulled to the leading source; one review reports fusion lasting 1-5 ms for clicks, with most listeners hearing two sounds on the majority of trials by 5 ms. Echo thresholds vary widely with the stimulus. — [Brown, Stecker, Tollin review, PMC4310855](https://pmc.ncbi.nlm.nih.gov/articles/PMC4310855) (snippet, page not opened)
- The precedence effect holds even if the delayed sound is up to 10 dB louder; for speech it disappears above about 50 ms delay, for music it can persist to delays approaching 100 ms. — [Wikipedia, Precedence effect](https://en.wikipedia.org/wiki/Precedence_effect) (snippet, page not opened)
- Practitioner figure from the Beatsync author: "Experimentally, I'd say you need under 2-3ms but even at 1ms you can start to hear some phase differences." — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- Sound travels roughly 1 foot (about 0.3 m) per millisecond, so speaker placement itself adds offsets of this order. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- ITU-R BT.1359-1 (1998): threshold of detectability about +45 ms (sound leads picture) to -125 ms (sound lags); threshold of acceptability about +90 ms to -185 ms. — [Rec. ITU-R BT.1359-1 PDF](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf) (figures seen in search snippet of the ITU text; a patent citing it gives -190 ms for the acceptability bound, so the two secondary readings conflict by 5 ms)
- EBU R37: end-to-end audio/video sync should be within +40 ms (audio leads) and -60 ms (audio lags); each individual stage within +5 ms and -15 ms. — [Wikipedia, Audio-to-video synchronization](https://en.wikipedia.org/wiki/Audio-to-video_synchronization)
- ATSC IS-191: audio should lead video by no more than 15 ms and lag by no more than 45 ms. — [Wikipedia, Audio-to-video synchronization](https://en.wikipedia.org/wiki/Audio-to-video_synchronization)
- Film: acceptable lip sync is quoted as no more than 22 ms in either direction. — [Wikipedia, Audio-to-video synchronization](https://en.wikipedia.org/wiki/Audio-to-video_synchronization)
- In all four, the positive sign means audio ahead of picture; tolerance is asymmetric, with late audio tolerated more than early audio. — [Wikipedia, Audio-to-video synchronization](https://en.wikipedia.org/wiki/Audio-to-video_synchronization)

### Inferences
- Comb filtering arithmetic (not sourced): two equal-level copies of one signal offset by dt cancel first at f = 1/(2*dt). 1 ms gives a first null at 500 Hz, 0.5 ms at 1 kHz, 0.1 ms at 5 kHz. At a single listening point this is indistinguishable from moving one speaker by 34 cm per millisecond, so for mono-on-many-phones a few milliseconds of error mostly sounds like a different room position, not like an echo.
- For the stereo L/R pair, the error acts like an added inter-channel time difference. Since the whole summing-localisation range is only about 1 ms, an offset of 1 ms should push centre-panned content (dialogue) fully to the earlier phone. A sensible target is 0.2-0.5 ms or better between the pair, and stability matters more than the absolute value: a slowly wandering offset makes the image drift.
- Suggested tiers (my proposal): under 0.5 ms "stereo pair grade"; under 2-3 ms "same signal, no audible flanging at most positions"; under 10 ms "no audible doubling on transients"; over 20-30 ms clearly audible slap/echo on percussive content.
- Our pipeline can only make audio late relative to the PC picture, so the relevant lip-sync limits are the "audio lags" ones: 45 ms (ATSC target), 60 ms (EBU), 125 ms (ITU detectability), 185 ms (ITU acceptability).

### Gaps
- I did not open the original EBU R37 or ATSC IS-191 documents; the figures are from Wikipedia.
- I found no sourced threshold specifically for image shift per 100 microseconds in loudspeaker stereo (the classic Blauert / Leakey curves), and no sourced comb-filter audibility threshold. The numbers above are derivations.
- The maximum natural interaural time difference (about 0.6-0.7 ms) is common textbook knowledge but I did not source it in this session.

## 2. Clock synchronisation between browsers

### Takeaway
NTP-style ping-pong over WebSocket with min-RTT selection and a long-term linear fit for drift is the established method; IRCAM's implementation is the reference and its paper reports 1-10 ms per-device accuracy (about 5 ms standard deviation) including audio output differences, while Beatsync's author claims sub-1 ms clock agreement on a good network. Timer resolution is not the limiting factor on Chrome (100 microseconds, or 5 with cross-origin isolation), but Safari has historically clamped to 1 ms.

### Cited Findings
- IRCAM paper (Lambert, Robaszkiewicz, Schnell, Web Audio Conference 2016): proposes an HTML5 sync method against a shared reference time and reports per-device accuracy of about 1 to 10 ms with about 5 ms standard deviation on the devices measured, which is finer than an audio block duration. — [HAL hal-01304889](https://hal.archives-ouvertes.fr/hal-01304889) (abstract only; full PDF was blocked)
- IRCAM `@ircam/sync` protocol: client sends a ping with an id and its send time; server answers with id, client send time, server receive time and server reply time. Pings go in series. — [ircam-ismm/sync](https://github.com/ircam-ismm/sync)
- `@ircam/sync` defaults: 10 ping-pongs per series, 0.25 s between pings in a series, 10-20 s (random) between series, about 120 s of "training" before the clock frequency ratio is used, about 900 s window for the long-term estimate, ping timeout 1-30 s. — [ircam-ismm/sync](https://github.com/ircam-ismm/sync)
- `@ircam/sync` moves from status `training` (offset adaptation only) to `sync` (offset and speed adaptation) and reports a `frequencyRatio`; the estimate is kept strictly monotonic by default; adaptation speed is capped by `estimationStability`, default 160e-6, maximum 500e-6 (80 ppm is described as a conventional clock). — [ircam-ismm/sync](https://github.com/ircam-ismm/sync)
- `@ircam/sync` API: `getSyncTime(localTime)` and `getLocalTime(syncTime)`, in seconds; the README advises converting to local time "at the last moment to trigger events, in order to minimize drift". The browser example uses `performance.now() / 1000` as the local clock; `audioContext.currentTime` is mentioned as an alternative clock that needs a user gesture to start. — [ircam-ismm/sync](https://github.com/ircam-ismm/sync)
- The soundworks framework's sync plugin is built on this library and cites the paper. — [soundworks tutorial, The sync Plugin](https://collective-soundworks.github.io/tutorials/plugin-sync.html) (snippet, page not opened)
- Beatsync: NTP-inspired clock sync over WebSockets against a central server; the author says sync is typically sub-1 ms but degrades on unstable networks, and that jitter is averaged out by the calculation. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- Beatsync at launch performed clock sync once, not periodically; the author acknowledged "There's a non-trivial amount of clock drift that can happen over long periods of time." — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- Beatsync later added a "coded probe pair" (Huygens-style) method in `ntp.ts`: two time requests are sent with a known gap, and pairs whose gap was distorted (network queuing, TCP head-of-line blocking, GC pauses) are discarded. — [Beatsync docs index](https://docsearch.algolia.com/mcp/docs/repo/freeman-jiang/beatsync) (snippet, page not opened)
- Nobody in the Beatsync thread got an answer to how the sub-millisecond figure was measured. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- Chrome (since 91): `performance.now()` and other DOMHighResTimeStamp sources are limited to 100 microseconds on all platforms; cross-origin isolated pages get 5 microseconds. — [Chrome for Developers, Aligning timers with cross origin isolation restrictions](https://developer.chrome.com/blog/cross-origin-isolated-hr-timers)
- At the time of that change (2021), Firefox and Safari coarsened to 1 ms; Mozilla planned 20 microseconds in isolated contexts. — [blink-dev Intent to Ship](https://groups.google.com/a/chromium.org/g/blink-dev/c/k6M3HJiqmkE) (snippet, page not opened)
- MDN states `performance.now()` is coarsened depending on cross-origin isolation, 5 microseconds when isolated. — [MDN, Performance.now()](https://developer.mozilla.org/docs/Web/API/Performance/now) (snippet, page not opened)
- Snapcast (native, for comparison): each client "does continuous time synchronization with the server" and typical deviation is "below 0.2ms" on a LAN. — [Snapcast README](https://github.com/badaix/snapcast)
- AirPlay 2 uses PTP (802.1AS-2011 profile) rather than the NTP used by AirPlay 1, which "can result in a few milliseconds of error". — [Jeff Geerling, 2026](https://www.jeffgeerling.com/blog/2026/homepod-mini-feels-like-magic--but-it-s-just-good-timing/) (snippet, page not opened)

### Inferences
- Concrete algorithm to implement (my synthesis of the above):
  1. Client records t0 = performance.now(), sends ping. Server stamps t1 (receive) and t2 (send). Client records t3 on receipt.
  2. RTT = (t3 - t0) - (t2 - t1). Offset = ((t1 - t0) + (t2 - t3)) / 2. Error bound is RTT/2 when the path is asymmetric.
  3. Send bursts of about 10 pings 100-250 ms apart; keep only the sample with the smallest RTT in each burst (min-RTT filter). On Wi-Fi the minimum RTT is typically a few ms, so the kept samples have a bound of roughly 1-2 ms and a typical error well below that.
  4. Feed (local time, offset) points from the last 2-15 minutes into a least-squares line; the slope is the relative clock rate (ppm), the intercept the offset. Re-run a burst every 5-20 s. Clamp the rate of change of the estimate (IRCAM uses 160 ppm) so playback never jumps.
  5. Discard any sample where the client's event loop was obviously blocked (t3 - t0 far above the running minimum).
- Since the PC is the audio source and all phones are on the same LAN, the PC page itself (over a WebRTC DataChannel, unordered and unreliable) is a better time master than a cloud WebSocket server: shorter, more symmetric path and no TCP head-of-line blocking. This is reasoning, not a measured result.
- Wi-Fi power-save on phones is the main source of asymmetric delay (downlink frames wait for the next beacon or wake). Min-RTT filtering over many pings is the standard defence. Keeping a steady packet flow (the audio stream itself) tends to keep the radio awake.
- Safari's 1 ms timer clamp (if still present in 2026) limits a single sample to +/-0.5 ms quantisation, but the error averages out across many samples in the regression; it is not a hard floor on accuracy.
- Clock-sync error is only one term. Total inter-phone error = clock-sync error + error in mapping wall clock to the audio clock + difference in unreported output latency. The last term is usually the largest (see section 3).

### Gaps
- No measured clock-sync accuracy on home Wi-Fi for phone browsers was found beyond the IRCAM abstract and Beatsync's claim. The IRCAM full text (per-device tables, method details such as its min-travel-time selection and regression) could not be fetched.
- Current (2026) `performance.now()` resolution on iOS Safari was not confirmed; the 1 ms figure dates from 2021. Whether cross-origin isolation raises Safari's resolution is unverified.
- The `timesync` npm library was named in the brief but not researched in this session.
- I could not confirm whether Beatsync now re-syncs periodically.

## 3. Mapping wall-clock time to the audio clock; real output latency

### Takeaway
By 2026 all three APIs exist on both targets (`getOutputTimestamp` on iOS Safari since 14.5, `outputLatency` since Safari 18.4, Chrome since about 98-102), but they are estimates with a history of bugs and of under-reporting, especially for Bluetooth. Real output latency differs between phone models by tens of milliseconds and Bluetooth adds on the order of 100-300 ms, so a per-device correction (manual or acoustic) is required for a stereo pair.

### Cited Findings
- `AudioContext.outputLatency` is "an estimate of audio hardware's output latency" (e.g. Bluetooth earbuds, USB interface); support: Chrome 102, Edge 102, Firefox 70, Safari 18.4. — [web.dev, Synchronize audio and video playback on the web](https://web.dev/articles/audio-output-latency)
- caniuse lists `outputLatency` as supported in Safari 18.4 through 26.x; MDN marks it Baseline 2025. — [caniuse outputLatency](https://caniuse.com/mdn-api_audiocontext_outputlatency) (snippet, page not opened)
- The Chromium Intent to Ship for `outputLatency` names milestone 98 (conflicts with web.dev's 102), describes the value as "a platform-provided output latency value of a selected audio device", and notes it does not work properly without an actual audio device. — [blink-dev, Intent to Ship: AudioContext.outputLatency](https://groups.google.com/a/chromium.org/g/blink-dev/c/dTQniJNVVMY) (snippet, page not opened)
- `getOutputTimestamp()` on iOS Safari: unsupported through 14.4, supported from 14.5. — [caniuse getOutputTimestamp](https://caniuse.com/mdn-api_audiocontext_getoutputtimestamp) (snippet, page not opened)
- On iOS 15.1 a developer reported `getOutputTimestamp().contextTime` values about 10,000 times smaller than `currentTime`, breaking sync. — [Apple Developer Forums thread 696356](https://developer.apple.com/forums/thread/696356) (snippet, page not opened; fix status unknown)
- WebKit bug 232728 (Safari 15 / iOS 15 regression, fixed Nov 2021 in r285550): `AudioContext.currentTime` advanced faster than real time (about 1.84 s per real second with a Bluetooth speaker, 1.09 on an iPhone SE without), audio cut out, while `getOutputTimestamp().performanceTime` advanced correctly. Root cause: Web Audio did not handle hardware sample-rate changes. — [WebKit Bugzilla 232728](https://bugs.webkit.org/show_bug.cgi?id=232728)
- Jeff Kaufman's 2021 measurements (MacBook, not phones): end-to-end browser audio latency about 67 ms in Chrome and 55 ms in Firefox with defaults, about 19 ms and 14 ms when tuned; `outputLatency` (Firefox only at the time) "returns implausibly low numbers, less than half of the end-to-end latency"; Bluetooth headsets often report much lower latency than they have. His conclusion: applications that need to compensate must measure it themselves. — [LessWrong, Browser Audio Latency](https://www.lesswrong.com/posts/ooXEzrX7Y9Go6D7st)
- Android native round-trip latency on Google devices is low (example: Pixel XL, Android 8.0, 48 kHz, 192-frame buffer, 18 ms round trip, measured by wired loopback). — [Android Open Source Project, Audio latency measurements](https://source.android.com/devices/audio/latency/measurements) (snippet, page not opened)
- WALT measurements of playback latency to the headphone jack: 27.6 ms on a Nexus 5, 8.9 ms on a Pixel. — [WALT, Audio Latency Measurement](https://android.googlesource.com/platform/external/walt/+/refs/heads/android10-dev/docs/AudioLatency.md) (snippet, page not opened)
- Android developer guide: output latency is roughly half of round-trip latency on paths without signal processing, and "there is currently no API to determine audio latency over any path on an Android device at runtime." — [Android Developers, Audio latency](https://developer.android.com/ndk/guides/audio/audio-latency) (snippet, page not opened)
- Bluetooth: a Firefox add-on built for this problem states that many Bluetooth devices add "typically 100-300 ms" and defaults to 150 ms. — [Audio Bluetooth Sync add-on](https://addons.mozilla.org/firefox/addon/audio-bluetooth-sync/) (store listing, not a measurement)
- Beatsync's author: it "pretty much only works for the device's native speaker at the moment"; output latency on built-in speakers is "remarkably well-behaved"; a user heard noticeable desync as soon as one device was plugged into external speakers on Windows; a Pixel 4 was reported to start staggered relative to other devices. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- A Firefox-for-Android bug reported that `outputLatency` was wrong on Android and the fix (a new audio backend) could only be enabled on some Android versions because of OEM issues. — [Mozilla Bugzilla 1801222](https://bugzilla.mozilla.org/show_bug.cgi?id=1801222) (snippet; bug number is my best match to the snippet, not verified)

### Inferences
- Recommended mapping (my synthesis): every 0.5-1 s call `ts = ctx.getOutputTimestamp()`; treat (ts.performanceTime, ts.contextTime) as one sample of the relation between the system clock and the audio clock; fit a line over recent samples to get audioTime = a + b * perfTime. b - 1 is the audio-clock-versus-system-clock drift. Then targetContextTime = f(serverTimeToLocalPerfTime(playAt)) - outputLatency - userOffset. Sanity-check `contextTime` against `currentTime` (they should differ by less than a few hundred ms) and fall back to (performance.now(), ctx.currentTime) pairs if the values are implausible, because of the iOS 15.1-style bug.
- `currentTime` advances in render-quantum steps (128 frames = 2.67 ms at 48 kHz, larger on devices that use bigger hardware buffers), so a single (performance.now(), currentTime) pair is noisy by up to one buffer. A regression over many pairs removes this; a single reading does not.
- Expect `outputLatency` to be approximately right for the phone's built-in speaker pipeline but not to include DSP in the speaker amplifier path, and to be wrong or under-reported for Bluetooth. Treat it as a first guess and give every device a stored manual trim.
- Phones of the same model on the same OS version should have near-identical output latency, so a stereo pair made of two identical iPhones is the easy case; iPhone plus arbitrary Android is the hard case and will need calibration.
- Bluetooth speakers on a phone should be labelled "not suitable for a stereo pair" unless calibrated, and their latency can change when the codec or the phone's Bluetooth buffer changes.
- Listen for `devicechange` / AudioContext `statechange` and re-derive the mapping, since route changes (headphones plugged in, Bluetooth connected, phone call) alter latency and can change the hardware sample rate.

### Gaps
- I found no 2025-2026 table of measured `outputLatency` versus real acoustic latency for iPhone Safari or Android Chrome. How wrong the values "typically" are on phones is therefore unquantified; the only quantified data point is the 2021 desktop Firefox "less than half" observation.
- No sourced figure for iPhone built-in speaker output latency in Safari was found.
- `baseLatency` support and typical values on iOS Safari were not researched beyond noting a caniuse page exists ([caniuse baseLatency](https://caniuse.com/mdn-api_audiocontext_baselatency)).
- I searched for but did not find a Chromium bug about `outputLatency` returning 0 on Android with Bluetooth; absence of a hit is not evidence either way.
- Whether the iOS 15.1 `getOutputTimestamp` scale bug is fixed in current iOS was not confirmed.

## 4. Scheduling and drift correction for a continuous live stream

### Takeaway
Native systems (Snapcast) timestamp each chunk with server time, keep a continuous clock sync, hard-resync when more than tens of ms off, and otherwise correct drift by tiny rate changes implemented as single-sample drop or duplication. The same design ports to the browser as an AudioWorklet ring buffer with a control loop; device clocks differ by tens to about 100 ppm, which is several ms per minute if uncorrected.

### Cited Findings
- Snapcast: the server tags each encoded PCM chunk with its local time; clients continuously sync time with the server, decode into a buffer and play each chunk at the right time; deviations are corrected "by playing faster/slower, which is done by removing/duplicating single samples (a sample at 48kHz has a duration of ~0.02ms)"; typical deviation below 0.2 ms. — [Snapcast README](https://github.com/badaix/snapcast)
- Snapcast client back-end buffers: ALSA `buffer_time` default 80 ms (minimum 10), PulseAudio default 100 ms. — [Snapcast README](https://github.com/badaix/snapcast)
- A Rust Snapcast client reimplementation documents the control loop: hard sync (skip forward or insert silence) when more than about 50 ms off or at start; soft sync for small errors by adjusting playback rate (example 0.05 %) through adding or removing single samples at regular intervals; error tracked with three median buffers of 20, 100 and 500 measurements for fast, short-term and long-term behaviour. An earlier version started soft sync when the short-term median exceeded 100 microseconds and capped rate correction at 0.0005 (500 ppm). — [docs.rs snapcast-client stream.rs](https://docs.rs/snapcast-client/0.12.0/src/snapcast_client/stream.rs.html) (snippet, page not opened; third-party crate mirroring the C++ client's logic, thresholds vary by version)
- Clock rate mismatch between consumer devices of 100 ppm "is not uncommon"; a Roon staff/community post estimates about 60 ms accumulated over a 10-minute song. — [Roon community, Grouped Playback exhibiting Clock Drift](https://community.roonlabs.com/t/grouped-playback-exhibiting-clock-drift/15407) (snippet, page not opened; anecdotal)
- An Apple developer forum thread describes an iPad drifting against an Apple TV enough to break sync within a 40-50 minute track. — [Apple Developer Forums thread 97131](https://developer.apple.com/forums/thread/97131) (snippet, page not opened)
- Continuous slight resampling is the standard, inaudible-when-done-well correction for drift. — [Fora Soft, drift correction article](https://www.forasoft.com/learn/audio-for-video/articles-audio/drift-correction-resampling-frame-drop) (snippet, page not opened)
- Beatsync schedules a start time plus sample position with Web Audio for pre-loaded tracks; the author notes browsers give no access to the hardware ring buffer; a commenter notes compressed-file seeking snaps to frame boundaries and decoding to PCM in memory avoids it. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- AirPlay 2 uses PTP for clocking and a noticeable buffer of the order of 1-2 s; an HN commenter notes AirPlay has good sync but latency of "a fraction of a second or more". — [Jeff Geerling, 2026](https://www.jeffgeerling.com/blog/2026/homepod-mini-feels-like-magic--but-it-s-just-good-timing/) and [Hacker News](https://news.ycombinator.com/item?id=43835584) (the 1-2 s figure came from a secondary video summary in search results; treat as approximate)
- Safari has shown audio-clock anomalies when the hardware sample rate changes (see bug 232728), so the audio clock cannot be assumed to be a clean constant-rate clock on iOS. — [WebKit Bugzilla 232728](https://bugs.webkit.org/show_bug.cgi?id=232728)

### Inferences
- Arithmetic: 1 sample at 48 kHz = 20.8 microseconds. 50 ppm of mismatch = 3 ms per minute = 180 ms per hour; 100 ppm = 6 ms per minute. A stereo pair therefore leaves the sub-millisecond window within 10-20 seconds without correction, so continuous drift correction is mandatory for a live stream of film length.
- Beatsync-style "schedule start time once" is not directly applicable to our case: it relies on a pre-loaded, fully decoded track and (at launch) a one-time clock sync. A live stream needs continuous timestamping and continuous correction.
- Recommended receiver design (my synthesis):
  1. Sender stamps each PCM/Opus frame with the capture position in sender-clock time (or a sample counter plus periodic (sampleIndex, senderTime) anchors).
  2. Receiver converts to its own performance clock, then to AudioContext time (section 3), adds the fixed playout delay D and subtracts outputLatency and the user trim.
  3. An AudioWorklet owns a ring buffer. Every render quantum it computes error = (position it is actually reading) - (position it should be reading now).
  4. |error| over about 20-50 ms: hard resync (jump read pointer, short crossfade or silence). Otherwise: correct with a rate ratio limited to about +/-500 ppm (Snapcast's cap), using either drop/duplicate of a single sample at intervals or, better, a fractional resampler (linear or small windowed-sinc interpolation) driven by a PI controller on the median-filtered error.
  5. Median-filter the error over a few hundred milliseconds before acting, as Snapcast does, because the measurement is noisy by a render quantum.
- AudioWorklet ring buffer versus `AudioBufferSourceNode.start(when)` per chunk: scheduled buffer sources give sample-accurate starts but each chunk boundary is fixed once scheduled; correcting drift means changing `playbackRate` on short-lived nodes or leaving gaps/overlaps at chunk edges. A worklet gives per-sample control and one continuous stream, at the cost of having to derive playback position yourself. For a stereo pair the worklet approach is the one that matches how Snapcast works.
- 500 ppm of rate change is a pitch shift of under 1 cent and is inaudible; single-sample drop/duplicate at up to a few per second is generally inaudible on music but can tick on pure tones, which is why interpolation is preferable where CPU allows.
- If SharedArrayBuffer is wanted for passing audio to the worklet, the page needs cross-origin isolation (COOP/COEP headers); `port.postMessage` with transferred buffers works without it.

### Gaps
- Sonos and Chromecast group mechanisms: no reliable primary source found in this session. Patents surfaced but were not read. A patent snippet (source not pinned down) quoted crystal deviation of 5-15 ppm and software sample-rate-converter error up to about 500 ppm; unverified.
- No measurement of actual ppm mismatch between specific phone models was found; the 100 ppm figure is anecdotal.
- No source confirmed how AirPlay 2 corrects sample-rate drift.
- iOS Safari AudioWorklet stability under screen lock/background was out of scope here but directly affects this design.

## 5. Can plain WebRTC media tracks give sync (same jitterBufferTarget everywhere)?

### Takeaway
No, not to stereo-pair accuracy. `jitterBufferTarget` is a soft minimum hint to an adaptive jitter buffer, not an exact playout delay; the actual delay can sit well above the target, jumps after underruns, and adapts independently on each receiver. People working on this in the W3C explicitly say that true cross-device sync needs capture timestamps, synchronised clocks and an agreed playout offset.

### Cited Findings
- `RTCRtpReceiver.jitterBufferTarget` lets an application trade playout delay against the risk of running out of frames; it is a rename of the earlier `playoutDelayHint`; for synchronised audio and video receivers the larger target applies to both. — [MDN, RTCRtpReceiver.jitterBufferTarget](https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpReceiver/jitterBufferTarget) (snippet, page not opened)
- In the W3C discussion on adding `jitterBufferMaximumDelay` (webrtc-extensions issue 199), Eldar Rello writes that using only `jitterBufferTarget` with current NetEq behaviour "have hit the limits"; that a receiver hit by a network glitch can see its delay jump (example: by 1 second); that with several free-running jitter buffers each must measure its playout delay, share it and wait for the others to converge, during which playout is out of sync; and that network latency and audio device latency differ per device and change over time, so delay must be adjusted continuously and independently per stream. — [W3C public-webrtc-logs, 19 Mar 2024](https://lists.w3.org/Archives/Public/public-webrtc-logs/2024Mar/0086.html), [w3c/webrtc-extensions issue 199](https://github.com/w3c/webrtc-extensions/issues/199#issuecomment-2007343547)
- In the same family of threads: the attribute is in practice implemented as a minimum target delay with no application-controllable upper bound; actual playout delay "can stay at much higher value than requested target"; another participant states cross-device sync needs "the capture timestamp + synchronized clocks between the PCs + an agreement between the PCs on the offset between the capture timestamp and the playout time"; a naive feedback scheme between receivers can oscillate. — [W3C public-webrtc-logs archive, Feb-Mar 2024](https://lists.w3.org/Archives/Public/public-webrtc-logs/2024Mar/0086.html) (these specific quotes came from search snippets of neighbouring messages in the thread, not opened individually)
- A developer who tested the older `playoutDelayHint` reported NetEq does not add the delay instantly but slows playout so the delay ramps up gradually. — [discuss-webrtc, WebRTC Audio playoutDelayHint](https://groups.google.com/g/discuss-webrtc/c/wtuhQu6c1KY) (snippet, page not opened)
- Rello states a synchronised-playback feature built on this is already in a public product, but gives no numbers. — [W3C public-webrtc-logs, 19 Mar 2024](https://lists.w3.org/Archives/Public/public-webrtc-logs/2024Mar/0086.html)

### Inferences
- NetEq deliberately time-stretches (accelerate / preemptive-expand) audio to manage its buffer, and it does so independently on each phone. Two phones given the same target will therefore differ by an amount that wanders, plausibly tens of milliseconds, and neither exposes a way to pin the exact delay. This is acceptable for "party mode" at different places in a house and unacceptable for an L/R pair. I found no published measurement of the residual offset.
- WebRTC also does not compensate for per-device output latency differences, so even identical jitter-buffer delay would leave the section 3 error.
- Hybrid option: use WebRTC only as transport (DataChannel, unordered, maxRetransmits 0) for timestamped Opus or PCM frames and do decoding (WebCodecs `AudioDecoder` or a WASM Opus decoder) and scheduling in the app. This keeps LAN peer-to-peer delivery without the opaque jitter buffer. A plain WebSocket relay also works on a LAN but adds TCP head-of-line blocking.
- A WebRTC media track remains attractive for the lowest-latency, loosest-sync mode (single phone as a wireless speaker for a film), because NetEq runs at tens of ms of delay and handles loss concealment for free.
- `RTCRtpReceiver` stats (`jitterBufferDelay`, `jitterBufferTargetDelay`, `estimatedPlayoutTimestamp`) could in principle drive a closed loop where each phone nudges its own target to hit a common playout time, but the W3C thread indicates this converges slowly and is disturbed by underruns.

### Gaps
- No public measurement of inter-receiver offset for WebRTC audio with equal `jitterBufferTarget` was found.
- Safari's support and behaviour for `jitterBufferTarget` on iOS in 2026 was not verified.
- WebCodecs `AudioDecoder` availability on iOS Safari was not verified in this session.

## 6. Per-device calibration: manual trim, tap test, automatic acoustic calibration

### Takeaway
Because browsers cannot report true acoustic latency, existing projects either restrict themselves to built-in speakers or add a manual delay control; microphone-based automatic calibration (beep or chirp plus detection/cross-correlation) is well established in patents and in Jeff Kaufman's Bucket Brigade work, but I found no mainstream open web project that ships it for multi-phone speaker sync.

### Cited Findings
- Beatsync uses no microphone ("Yup no microphone. It's all clock sync."); it had manual delay controls earlier and the author said he would add them back after reports of desync with external speakers. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- Suggestions from that thread: let devices with microphones play test chirps to measure latency; use one "nexus" device recording chirps at different frequencies from each device to derive per-device delay. Objections raised: microphone input has its own unknown delay, and Bluetooth headsets switch to a different (hands-free) profile when the mic is active, so the measured latency may not match music-mode latency. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- Jeff Kaufman's method (Bucket Brigade): play a beep through the speaker and detect it in the microphone samples inside an AudioWorklet to measure round-trip latency; he concludes browser-reported values are unreliable and apps must measure. — [LessWrong, Browser Audio Latency](https://www.lesswrong.com/posts/ooXEzrX7Y9Go6D7st)
- Patent family "Systems and methods for synchronizing multiple electronic devices": a master device's microphone records sync audio (chirps) played by itself and by slave devices, computes latency by cross-correlation and sends each device a playback modification instruction. — [US 10813066](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/10813066) (snippet, page not opened)
- Cross-correlating a transmitted chirp with the received one gives a sharp sin(x)/x peak suitable for precise delay measurement. — [US 9271160](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/9271160) (snippet, page not opened)

### Inferences
- The measurement that matters for us is relative, not absolute: one listening device (any phone, or the PC's microphone) records while each speaker phone in turn plays a chirp at a known scheduled sync time. The difference between arrival times of phone A's and phone B's chirps, minus their scheduled difference, is exactly the inter-phone error to trim out. The recorder's unknown input latency cancels because the same recorder hears both. This answers the "mic delay is unknown" objection from the HN thread.
- Acoustic path difference does not cancel: 34 cm of extra distance = 1 ms. Either hold the phones next to each other during calibration or, better, calibrate from the listening position, which then also compensates for speaker distance (desirable for a stereo pair).
- Chirp design (engineering judgement): a 50-200 ms linear or log sweep of roughly 1-8 kHz (phone speakers have no bass), matched-filter cross-correlation, parabolic interpolation of the peak; resolution of a few samples (under 0.1 ms) is realistic in a quiet room. Different phones can use time slots or up-chirp versus down-chirp so they can be told apart.
- On iOS, calling `getUserMedia` switches the audio session to play-and-record, which can change the output route, volume and latency. Calibrating with the speaker phone's own microphone open is therefore risky; using a different device as the listener avoids changing the audio session on the phones being measured.
- Tiered UX that follows from the evidence: (1) default to `outputLatency` plus clock sync; (2) per-device slider, about +/-150 ms in 0.1-1 ms steps, persisted in localStorage keyed by device and output route; (3) a "click test" where both phones play a repeating click and the user adjusts until a single click is heard (the ear easily detects a few ms on clicks); (4) optional automatic chirp calibration with a third device.
- A tap/clap test (user taps in time with what they hear) has human timing scatter of tens of ms and is only suitable for coarse lip-sync trimming, not for inter-phone alignment.

### Gaps
- I found no existing open-source web project that implements automatic chirp/MLS calibration for multi-phone playback, and no accuracy figures for such a scheme in browsers. AmpMe is widely reported to have used an acoustic "fingerprint" sync and later a manual/automatic mode, but I did not find a citable source in this session.
- Whether iOS Safari's echo cancellation / AGC can be fully disabled via `getUserMedia` constraints (needed for clean chirp capture) was not verified.

## 7. Existing browser-based synchronised playback projects and their accuracy

### Takeaway
Beatsync (2025) is the most visible browser-only project and claims millisecond-level sync for pre-loaded tracks on built-in speakers; IRCAM's soundworks/sync is the academic reference at about 1-10 ms; Snapcast is the native benchmark at under 0.2 ms. None of the web projects publishes instrumented measurements, and none targets a live system-audio stream with a split stereo pair.

### Cited Findings
- Beatsync README: "Millisecond-accurate synchronization" based on NTP-inspired primitives; project "in early development"; mobile "working, but experimental"; Chrome recommended; spatial audio feature moves volume between devices around a virtual listening point (level-based, not time-based). — [freeman-jiang/beatsync README](https://github.com/freeman-jiang/beatsync)
- Beatsync user reports: "basically perfect to my ear" with an Android phone (Firefox) and Chrome on macOS; "amazingly tight sync" even over Tor; desync with external speakers on Windows; staggered start on a Pixel 4; site initially stated "Optimized for Chrome on macOS. Unstable for other platforms"; a Safari problem was fixed the same day. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- Beatsync plays uploaded/pre-loaded tracks (server sends a start time and sample position); the author contrasts this with Snapcast, which streams audio. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- IRCAM soundworks / `@ircam/sync`: 1-10 ms per device, about 5 ms standard deviation (2016 paper abstract). — [HAL hal-01304889](https://hal.archives-ouvertes.fr/hal-01304889)
- Snapcast: under 0.2 ms typical deviation for native clients; Snapweb is the web app shipped with the server at port 1780 (1788 with SSL). — [Snapcast README](https://github.com/badaix/snapcast)
- Snapweb describes itself only as a "Web client for Snapcast"; its README gives no sync or latency figures; open issues include missing Opus and Vorbis support. — [badaix/snapweb](https://github.com/badaix/snapweb)
- An HN commenter describes Snapcast as having a web app and Android client usable as players. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- Related projects named in the thread: strobe.audio, panaudia.com, Airfoil (paid macOS app); professional systems (Dante, AES67) rely on hardware PTP for sub-millisecond sync. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)
- A commenter warned of patent litigation history between Sonos and Google over audio sync technology. — [Hacker News, Show HN: Beatsync](https://news.ycombinator.com/item?id=43835584)

### Inferences
- Snapweb is the closest architectural match to our live case (timestamped chunks over WebSocket from a live source, played through Web Audio with a server-time-based schedule). Reading its TypeScript source (its time provider and audio stream classes) would be the best implementation reference; I did not do that here.
- Reported "perfect to my ear" results for Beatsync are with the same full mix on each device, where a few ms is benign. They do not demonstrate stereo-pair-grade accuracy.
- The 5 ms standard deviation in the IRCAM result is too loose for an L/R pair but was measured in 2016 before `getOutputTimestamp`/`outputLatency` existed on mobile; results today should be better where those APIs are accurate.

### Gaps
- AmpMe, SoundSync/Soundsync (the Electron/web project by geekuillaume), and any 2025-2026 Web Audio Conference papers were not researched in this session; no claims about them are made.
- No independent measurement (oscilloscope or two-channel recording) of any browser sync project was found.
- Snapweb's actual browser sync accuracy and its iOS Safari behaviour are undocumented in the sources I reached.

## 8. Stereo splitting: routing only L or only R to a phone

### Takeaway
I found no source that addresses sender-side versus receiver-side splitting for this use case; what follows is engineering reasoning. Splitting on the receiver from a single stereo stream is the safer default because L and R stay sample-locked inside one timestamped stream and any phone can switch role instantly.

### Cited Findings
- Beatsync's "spatial audio" works by scaling per-device volume around a virtual listening point, i.e. level differences between whole-mix devices, not by splitting channels. — [freeman-jiang/beatsync README](https://github.com/freeman-jiang/beatsync), [Hacker News](https://news.ycombinator.com/item?id=43835584)
- The precedence effect means level differences can be overridden by timing: a delayed source is suppressed in localisation even when up to 10 dB louder. — [Wikipedia, Precedence effect](https://en.wikipedia.org/wiki/Precedence_effect) (snippet, page not opened)

### Inferences
- Receiver-side split with standard Web Audio nodes: source -> `ChannelSplitterNode(2)` -> take output 0 (L) or 1 (R) -> `GainNode` with `channelCount = 1`, `channelCountMode = 'explicit'` -> destination. A mono signal connected to a stereo destination is up-mixed to both of the phone's speakers by the standard speaker up-mix rule, which is what we want (the phone acts as one mono speaker). Alternatively feed both inputs of a `ChannelMergerNode(2)` from the chosen channel. In an AudioWorklet pipeline it is simpler still: the worklet copies the chosen input channel to all output channels.
- Receiver-side advantages: one encode on the PC; roles (L, R, mono mix, sub-ish low-pass) switchable per phone with no renegotiation; L and R share the same frame timestamps so no additional inter-channel skew can arise in transport or encoding.
- Sender-side split (two mono streams) halves per-phone bitrate, which is irrelevant on a LAN, and adds a risk: if the two mono streams are encoded and timestamped separately, any bookkeeping error becomes inter-channel delay. If done, both must be cut from the same capture buffers with identical timestamps.
- Codec note: Opus stereo at moderate bitrates uses joint/intensity stereo, which degrades channel separation when one channel is auditioned alone. For L/R split use a high stereo bitrate (roughly 128-192 kbit/s or more), or dual-mono encoding, or uncompressed PCM (48 kHz 16-bit stereo is 1.5 Mbit/s, trivial on Wi-Fi) to avoid this.
- A mono-mix mode ((L+R)/2 on every phone) should be the default for more than two phones or when phones are scattered; it is tolerant of several ms of error, whereas the L/R pair is the mode that demands sub-millisecond alignment and calibration.
- Because timing beats level in localisation (precedence effect, cited above), a stereo pair with correct levels but 1-2 ms of skew will still image incorrectly; channel splitting does not relax the sync requirement, it tightens it.

### Gaps
- No sources found on phone-speaker stereo pairing quality in browsers, or on how iOS routes a mono Web Audio signal across the earpiece and bottom speakers (they differ in level and frequency response, which may colour the result).
- No measurement of Opus channel-separation loss for this use.

## 9. Lip-sync for films: latency budget and options when latency is too high

### Takeaway
Tight inter-phone sync and low latency pull in opposite directions: every phone must play at capture time plus one common fixed delay D, and D must exceed the worst device's capture-to-speaker path. On a LAN D of roughly 100-250 ms is plausible for an app-controlled pipeline (my estimate, unmeasured), which sits beyond the ATSC/EBU targets and around the ITU detectability threshold of 125 ms, so the robust solution is to delay the picture by D rather than to chase minimum latency.

### Cited Findings
- Limits for late audio: 45 ms (ATSC IS-191), 60 ms (EBU R37), 125 ms detectability and about 185 ms acceptability (ITU-R BT.1359). — [Wikipedia, Audio-to-video synchronization](https://en.wikipedia.org/wiki/Audio-to-video_synchronization), [Rec. ITU-R BT.1359-1](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf)
- Browser audio output alone can be tens of ms: default-settings end-to-end (mic to speaker) latency about 55-67 ms on a 2016 MacBook, 14-19 ms when tuned; a later report on a 2022 MacBook Air showed 70-100 ms. — [LessWrong, Browser Audio Latency](https://www.lesswrong.com/posts/ooXEzrX7Y9Go6D7st)
- Native Snapcast uses 80-100 ms of device buffer by default in its audio back-ends, on top of its stream buffer. — [Snapcast README](https://github.com/badaix/snapcast)
- AirPlay-class systems accept latency of a fraction of a second to 1-2 s to get robust sync. — [Hacker News](https://news.ycombinator.com/item?id=43835584), [Jeff Geerling, 2026](https://www.jeffgeerling.com/blog/2026/homepod-mini-feels-like-magic--but-it-s-just-good-timing/) (snippet)
- web.dev demonstrates the complementary technique: use `outputLatency` to estimate when audio reaches the listener and present video frames to match (video follows audio). — [web.dev, Synchronize audio and video playback on the web](https://web.dev/articles/audio-output-latency)
- Video-delay browser extensions exist. "Audio Bluetooth Sync" (Firefox) hooks the MediaSource API and adjusts `timestampOffset` of video buffers by a user-set number of ms (default 150), and says it works on sites using MediaSource. "Frame Sync Fork" (Firefox) advertises syncing video to delayed wireless audio on all sites and is described as early-stage. "YouTube Audio/Video Sync" is YouTube-only and its Chrome listing has reviews saying it does not work. — [Audio Bluetooth Sync](https://addons.mozilla.org/firefox/addon/audio-bluetooth-sync/), [Frame Sync Fork](https://addons.mozilla.org/firefox/addon/frame-sync-fork/), [YouTube Audio/Video Sync](https://addons.mozilla.org/firefox/addon/youtube-av-sync/) (store listings, untested)
- A suggestion from the Beatsync thread for external-device latency: measure it and delay the master playback to compensate. — [Hacker News](https://news.ycombinator.com/item?id=43835584)
- WebRTC's jitter buffer can spike (example of a 1 s jump after a glitch), so a browser-managed pipeline does not guarantee a stable lip-sync offset either. — [W3C public-webrtc-logs](https://lists.w3.org/Archives/Public/public-webrtc-logs/2024Mar/0086.html)

### Inferences
- Indicative latency budget for the app-controlled pipeline (estimates, not measurements): capture via getDisplayMedia system audio plus worklet framing 10-30 ms; encode (Opus 10-20 ms frames, or none for PCM) 0-25 ms; LAN transit 2-10 ms with occasional Wi-Fi spikes of 50 ms or more; receive safety buffer 40-100 ms; phone output latency 10-60 ms on built-in speakers. Sum: roughly 80-200 ms typical, with the buffer sized for the worst phone.
- The key structural fact: sync requires a deterministic delay D chosen above the worst-case path of the slowest phone. D can be configured, e.g. "low latency" about 80-120 ms (occasional dropouts, borderline lip-sync without video delay), "balanced" about 200 ms, "robust" 500 ms or more. Inter-phone sync accuracy does not depend on D as long as no phone underruns; what a larger D buys is immunity to Wi-Fi jitter and time to do clean drift correction. What it costs is lip-sync, unless the video is delayed.
- Because D is known and constant in this design, lip-sync is exactly correctable: delay the picture by D (minus the PC display's own latency). This is the big advantage of the app-controlled pipeline over a WebRTC media track, whose delay floats.
- Options to delay the picture, in order of practicality:
  1. Local files in VLC, mpv, Kodi, MPC-HC: all have an audio offset setting (in VLC and mpv adjustable live with hotkeys); set the offset so the player presents audio D ms early relative to video (equivalently, video D ms late). These are well-known player features but I did not fetch their documentation in this session.
  2. Streaming sites in the PC browser: a video-delay extension of the MediaSource `timestampOffset` kind (cited above). DRM does not block this in principle because it shifts buffer timestamps rather than touching frames, but reliability per site is unverified.
  3. Play the video inside our own page: for user-supplied files or URLs, play the `<video>` muted-to-speakers, route its audio through `captureStream()` / `MediaElementAudioSourceNode` to the phones, and present the picture D late (e.g. draw frames to a canvas through a delay queue using `requestVideoFrameCallback`, or run a second muted `<video>` offset by D). This gives perfect lip-sync but only for content we can play ourselves, not for DRM services.
  4. Without any video delay: use the lowest D that is stable and accept about 80-120 ms late audio, which is beyond broadcast targets but within the ITU acceptability range for many viewers.
- Offer the user one "lip-sync" slider (global D / video delay value to enter in their player) separate from the per-phone trim sliders; the first is perceptually coarse (tens of ms), the second fine (sub-ms).
- A single-phone "film mode" could use a WebRTC media track with a small `jitterBufferTarget` for the lowest latency, since inter-phone sync is moot with one receiver.

### Gaps
- No measured end-to-end latency (PC system-audio capture in Chrome to phone speaker) for this kind of pipeline was found; all budget numbers are estimates.
- The latency added by Chrome's getDisplayMedia system-audio capture on Windows was not researched here (another researcher may cover capture).
- VLC/mpv/Kodi offset settings and their ranges were not verified from documentation in this session.
- Whether MediaSource-timestamp extensions work on Netflix/Disney+ and similar in Chrome/Edge in 2026 is unverified; the cited ones are Firefox add-ons, and I did not find a confirmed-working Chrome equivalent.
