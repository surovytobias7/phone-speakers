# Browser-side capture of full Windows 11 system audio (state as of December 2026)

Reading guide: "Cited Findings" are things read in a source during this research session. "Inferences" are conclusions drawn from those, plus a few items explicitly labelled **[background, unverified]** that come from the researcher's prior knowledge and were NOT confirmed against a source in this session. Anything in "Gaps" must be confirmed by a real test on a Windows 11 PC before it is relied on.

## 1. How getDisplayMedia() captures system audio on Windows (Chrome/Edge), which surface to pick, and the state in Firefox/others

### Takeaway
On Windows, Chromium browsers (Chrome, Edge) are the only practical website-only route: the user must pick a screen (or, since Chrome 141, a window with `windowAudio: "system"`) and tick the audio checkbox in the picker; the page can only hint, never force. Firefox still has no shipped audio capture in getDisplayMedia (bug open, no target version).

### Cited Findings
- `audio` defaults to `false`; `true` means the stream "will contain an audio track, if audio is supported and available for the display surface chosen by the user" — so an audio track is never guaranteed. — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- `systemAudio` "hints whether the browser should include system audio among the possible audio sources offered to the user when a monitor is shared". Browsers may ignore it; "the returned stream might contain no audio track even when `audio` is `true` and `systemAudio` is `include`. In Chrome, `systemAudio: "include"` does not guarantee that system audio will be available, but `systemAudio: "exclude"` prevents system audio from being offered when sharing a screen". — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- Options cannot restrict the user's choice: "The specified options can't be used to limit the choices available to the user. Instead, they must be applied after the user chooses a source". Permission cannot be persisted: "The user must be prompted for permission every time." — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- A user comment in a Janus gateway PR states that Chrome/Edge on Windows can share audio in all modes (tab, window, screen) as long as the user ticks the box in the share prompt, whereas on other OSes Chrome/Edge share audio only for tabs. Unofficial, secondary source. — [Janus gateway PR 3173](https://www.github.com/meetecho/janus-gateway/pull/3173/files/4499f29f3bac4917b459f148d129bb2b3b1af167)
- The Chromium Intent to Ship for `restrictOwnAudio` says system audio capture exists on Windows and Mac only; "Linux and ChromeOS do not provide system audio capture" per the search summary of that thread. — [blink-dev: Intent to Ship restrictOwnAudio](https://groups.google.com/a/chromium.org/g/blink-dev/c/5SZfg29iwPc)
- A third-party blog (Addpipe, Feb 2026) reports from manual testing that Chrome 141 is the version where system-audio sharing via getDisplayMedia became available on macOS; it also states that on Windows system audio capture generally works without additional setup. Single-author source. — [Addpipe blog](https://blog.addpipe.com/getdisplaymedia-allows-capturing-the-screen-with-system-sounds-on-chrome-on-macos.md)
- Firefox: bug 1541425 ("audio-sharing", audio capture in getDisplayMedia) is still status NEW, P3, enhancement, no target milestone; tracking flags for Firefox 162-164 are unset. It carries a "behind-pref" flag; the bug to enable `media.getusermedia.audiocapture.enabled` by default (1685232) is also NEW. A new dependency, bug 2102404 "Provide audio capture with all tab sharing", was added in December 2026 and is NEW. — [Bugzilla 1541425](https://bugzilla.mozilla.org/show_bug.cgi?id=1541425)
- In that Firefox bug, Paul Adenot noted loopback/monitor capture exists in cubeb "for Pulse and WASAPI", i.e. the backend capability exists but is not wired to getDisplayMedia. — [Bugzilla 1541425](https://bugzilla.mozilla.org/show_bug.cgi?id=1541425)
- MDN classes getDisplayMedia as "not Baseline because it does not work in some of the most widely-used browsers" and warns "Browser support for audio tracks varies ... in terms of the audio sources supported." — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)

### Inferences
- Product requirement: the capture page must target Chrome or Edge on Windows. Firefox users must be told to switch browser (or use the getUserMedia + virtual-cable fallback in section 7).
- Recommended picker guidance for the user: choose "Entire screen", pick a screen, and tick the system-audio checkbox ("Also share system audio"). Picking a Chrome tab gives only that tab's audio ("Also share tab audio") — fine if the film plays in a Chrome/Edge tab, useless if it plays in VLC or another app.
- Because the checkbox can be left unticked, the page MUST check `stream.getAudioTracks().length` after the promise resolves and show a "you forgot to tick the audio box, try again" screen.
- **[background, unverified]** Edge follows Chromium here and uses its own picker wording ("Share system audio"); exact current checkbox labels in Chrome/Edge as of late 2026 were not confirmed in this session.

### Gaps
- Exact current wording and default state (ticked/unticked) of the audio checkbox in Chrome and Edge at end of 2026 was not verified; UI text has changed several times.
- Safari is irrelevant on Windows; no evidence was sought for other Windows browsers (Brave, Opera, Vivaldi) — being Chromium-based they are expected to behave like Chrome, but this is not verified.

## 2. Constraints and options: what they do and which Chrome/Edge versions support them

### Takeaway
The relevant top-level options are `systemAudio`, `windowAudio` (Chrome 141+), `monitorTypeSurfaces`, `selfBrowserSurface`, `surfaceSwitching`, `preferCurrentTab`, plus `displaySurface` as a video hint; the relevant audio track constraints are `suppressLocalAudioPlayback` (tab capture only) and `restrictOwnAudio` (Chrome 140+, Windows/Mac). No source read in this session documents the default audio-processing behaviour for display audio, so processing should be switched off explicitly.

### Cited Findings
- `displaySurface` (video constraint) pre-selects a picker pane: `"browser"`, `"window"` or `"monitor"`; "we don't offer the option to pre-select a specific window or screen." Chrome 107 (the page also shows Chrome 105 support icons, so the exact version is ambiguous). — [Chrome for Developers: screen sharing controls](https://developer.chrome.com/docs/web-platform/screen-sharing-controls)
- `monitorTypeSurfaces`: `"exclude"` removes screens from the picker, default `"include"`, Chrome 119. `monitorTypeSurfaces: "exclude"` together with `displaySurface: "monitor"` throws TypeError. — [Chrome for Developers: screen sharing controls](https://developer.chrome.com/docs/web-platform/screen-sharing-controls); [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- `systemAudio`: default `"include"` in Chrome, available from Chrome 105; with `"exclude"`, "Chrome will offer to capture audio alongside tabs and windows, but not alongside screens." — [Chrome for Developers: screen sharing controls](https://developer.chrome.com/docs/web-platform/screen-sharing-controls)
- `selfBrowserSurface`: `"exclude"` removes the current tab from the tab list; Chrome default is `"exclude"`; mutually exclusive with `preferCurrentTab: true`. Chrome 107. — [Chrome for Developers: screen sharing controls](https://developer.chrome.com/docs/web-platform/screen-sharing-controls)
- `surfaceSwitching`: `"include"` shows a button to switch the shared tab during capture; no default documented — apps should set it explicitly because Chrome "might change the default value over time." Chrome 107. — [Chrome for Developers: screen sharing controls](https://developer.chrome.com/docs/web-platform/screen-sharing-controls)
- `preferCurrentTab: true` offers the current tab as the most prominent source ("This Tab"). — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- `windowAudio` (new 2025): values `exclude` / `window` / `system`; `system` "Hints that when a window sharing option is chosen, all system audio should be shared"; `window` hints only audio from that window. — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- `windowAudio` Intent to Ship posted 13 Aug 2025, LGTMs 18-20 Aug 2025, shipping on desktop in Chrome 141, Finch feature `GetDisplayMediaWindowAudioCapture`. — [blink-dev: Intent to Ship windowAudio](https://groups.google.com/a/chromium.org/g/blink-dev/c/66dDyQoX3RI)
- A Chromium code review titled "[gDM] Window audio capture WASAPI implementation" exists, indicating per-window audio capture work on Windows. Title only; content not read. — [chromium-reviews thread](https://groups.google.com/a/chromium.org/g/chromium-reviews/c/Qtd8JuvEZ70)
- `suppressLocalAudioPlayback`: "controls whether the audio playing in a tab will continue to be played out of a user's local speakers when the tab is captured." Experimental / limited availability. — [MDN suppressLocalAudioPlayback](https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints/suppressLocalAudioPlayback)
- `suppressLocalAudioPlayback`: "When set to `true`, it indicates that the browser should stop relaying audio to the local speakers when capture starts." Default `false`. Introduced with Chrome 109. "doesn't work with `applyConstraints()`" (must be set in the getDisplayMedia call). — [Chrome blog: Screen sharing improvements in Chrome 109](https://developer.chrome.com/blog/screen-sharing-improvements-in-chrome-109)
- W3C spec: for `suppressLocalAudioPlayback`, "As a constraint, this value is only meaningful if the user selects capturing a browser display surface" — i.e. tab capture only, not screen/system audio. — [W3C Screen Capture](https://www.w3.org/TR/screen-capture/)
- `restrictOwnAudio`: when enabled, "the captured system audio will be filtered to exclude audio originating from the document that performed getDisplayMedia"; no effect unless the captured surface includes system audio. Intent to Ship 21 Jul 2025, approved 30 Jul 2025, shipping on desktop in Chrome 140, Windows and Mac only. — [blink-dev: Intent to Ship restrictOwnAudio](https://groups.google.com/a/chromium.org/g/blink-dev/c/5SZfg29iwPc); [chromestatus entry](https://chromestatus.com/feature/5128140732760064?gate=5969936572481536)
- Support for `restrictOwnAudio` can be feature-detected through `navigator.mediaDevices.getSupportedConstraints()`. — [MDN restrictOwnAudio](https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints/restrictOwnAudio)
- A Chromium commit of 21 May 2025 "Adds support for loopback audio without Chrome and 'all audio' on Windows": adds two new loopback modes, `kLoopbackWithoutChromeId` ("captures all audio but Chrome audio") and an all-devices mode ("captures all audio being played, i.e., audio being played on all devices"); "they all capture loopback audio connected to a process and not to a device." — [Chromium commit 3175cfc](https://chromium.googlesource.com/chromium/src/+/3175cfc2eb08b30f30cac087311d267cf2caf1b6)
- `min` and `exact` constraint values are not permitted in getDisplayMedia calls (TypeError). — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- For microphone capture (getUserMedia), passing `echoCancellation: false`, `noiseSuppression: false`, `autoGainControl: false` yields raw input in Chrome, Firefox and Opera (WebKit bug report, anecdotal). — [WebKit bug 179411](https://bugs.webkit.org/show_bug.cgi?id=179411)
- W3C Screen Capture text read in this session (first 100k characters) does not mention echoCancellation / noiseSuppression / autoGainControl for display audio. — [W3C Screen Capture](https://www.w3.org/TR/screen-capture/)

### Inferences
- Suggested call (all values non-`exact`, as required):
  ```js
  navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: "monitor", frameRate: 1 },
    audio: {
      echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      channelCount: 2, sampleRate: 48000,
      suppressLocalAudioPlayback: false,
      restrictOwnAudio: true          // Chrome 140+, harmless if unsupported
    },
    systemAudio: "include",
    windowAudio: "system",            // Chrome 141+
    monitorTypeSurfaces: "include",
    selfBrowserSurface: "exclude",
    surfaceSwitching: "exclude"
  });
  ```
- `restrictOwnAudio: true` is useful for this product: it keeps any sound the capture page itself makes (monitoring player, UI beeps) out of the captured mix, preventing feedback loops. It is only available in Chrome/Edge 140+.
- `suppressLocalAudioPlayback` does NOT help mute the PC for screen/system capture (spec: only meaningful for a browser tab surface). On a PC with no speakers local muting is not needed anyway. For tab capture it could silence the tab locally.
- Unknown constraints are ignored by older browsers, so including the 2025 options is safe.
- The May 2025 commit suggests Chrome on Windows is moving from classic device loopback (default render endpoint) to process-based loopback. **[background, unverified]** This would correspond to the Windows process-loopback API (ActivateAudioInterfaceAsync with process loopback params, Windows 10 2004+), which is how "exclude Chrome's own audio" can be implemented; the commit text read here does not name the API.
- **[background, unverified]** Chrome applies no voice processing to display-capture audio by default, but explicitly passing the three `false` values is cheap insurance and is standard practice; after capture, read `track.getSettings()` to log what was actually applied (`channelCount`, `sampleRate`, `echoCancellation`...).

### Gaps
- No authoritative source was found for the default values of echoCancellation / noiseSuppression / autoGainControl on getDisplayMedia audio tracks in Chrome, or whether `channelCount` / `sampleRate` constraints are honoured for system audio.
- Exact Edge version numbers were not checked; Edge normally matches the Chromium milestone (caniuse lists Edge 141-142 as partially supporting `windowAudio`). — [caniuse windowAudio](https://caniuse.com/mdn-api_mediadevices_getdisplaymedia_windowaudio_option)
- Whether `windowAudio: "window"` (per-application audio) actually works on Windows in stable Chrome, and from which version, was not confirmed.
- Whether any further getDisplayMedia audio options shipped in 2026 beyond `restrictOwnAudio` and `windowAudio` was not established. A search result titled "audio-preferred captures in getDisplayMedia" (a web-platform-tests sync in Mozilla's tracker, 2026) hints at newer spec work but was not read. — [Bugzilla 2055959](https://bugzilla.mozilla.org/show_bug.cgi?id=2055959)

## 3. Is a video track mandatory? Can it be stopped right after capture?

### Takeaway
A video track is mandatory at request time — audio-only requests are rejected by spec. Whether stopping the video track afterwards keeps system audio flowing was not confirmed by any source in this session and must be tested.

### Cited Findings
- "Since `getDisplayMedia()` requires a video track, if this option is set to `false` the promise will reject with a `TypeError`." — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- Spec: "If `constraints.video` is `false`, return a promise rejected with a newly created `TypeError`" and "The user agent MUST reject audio-only requests." — [W3C Screen Capture](https://www.w3.org/TR/screen-capture/)
- When a captured source becomes permanently inaccessible (e.g. source window closes) the user agent ends the track; temporary inaccessibility sets `muted` instead. — [W3C Screen Capture](https://www.w3.org/TR/screen-capture/)

### Inferences
- The video track never has to be sent: simply do not add it to the RTCPeerConnection / encoder. That alone removes all bandwidth cost and nearly all CPU cost; requesting a low `frameRate` and small resolution reduces the residual capture cost.
- **[background, unverified]** In Chrome, calling `videoTrack.stop()` leaves the audio track `live` and audio continues; the capture session and the "sharing" indicator persist until all tracks are stopped. This is widely relied on but was not found in a citable source here. Safer design: first try keeping the video track alive but unsent (optionally `enabled = false`), and treat `stop()` as an optimisation to enable only after testing.
- Listen for `ended` on the audio track (user clicks "Stop sharing") and for `mute`/`unmute` to drive UI.

### Gaps
- No documented statement on audio continuity after stopping the display video track in Chrome/Edge.
- The 2026 "audio-preferred captures" spec work (see section 2 gaps) may relax the video requirement in future; not verified.

## 4. CRITICAL: WASAPI loopback with no speakers/headphones, HDMI-only endpoint, mute and volume 0

### Takeaway
WASAPI loopback is always loopback OF a render endpoint, so Windows needs at least one active playback device; with none, loopback capture cannot even be opened (OBS logs show "element not found"). A monitor's HDMI/DisplayPort audio endpoint or a virtual device satisfies this. Whether mute silences the loopback is driver-dependent: on most drivers muted audio is still captured, on some (Intel SST reported) it is not — so "leave the endpoint unmuted, the monitor has no speakers anyway" is the safe advice.

### Cited Findings
- "In loopback mode, a client of WASAPI can capture the audio stream that is being played by a rendering endpoint device." The client must obtain an IMMDevice "for the rendering endpoint device" and initialise a capture stream in loopback mode on it. — [Microsoft Learn: Loopback Recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording)
- Implementation is hardware-dependent: "If the hardware supports a loopback pin on the render endpoint, WASAPI uses the audio provided on this pin for the loopback stream. When the hardware does not support a loopback pin, WASAPI copies the output stream from the audio engine into the loopback application's capture buffer". — [Microsoft Learn: Loopback Recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording)
- "WASAPI supports loopback recording regardless of whether the audio hardware contains a loopback device, or whether the user has enabled the device." Note: "the device" here refers to a hardware loopback capture device such as Stereo Mix, not to the render endpoint. — [Microsoft Learn: Loopback Recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording)
- Loopback works only in shared mode; exclusive-mode streams cannot be looped back. — [Microsoft Learn: Loopback Recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording)
- Loopback "by default contains the mix of all audio being played, regardless of the Terminal Services session". Remote Desktop audio redirection creates new audio devices that only appear for that session. — [Microsoft Learn: Loopback Recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording)
- Real-world no-device case: on a server with no audio output hardware, OBS failed with "MMDeviceAudioSource::Initialize(0): Could not create IMMDevice = 80070490" and "Cannot initialize desktop audio sound". The user fixed it by adding a cheap USB audio card (posts 3 Nov 2019 and 26 May 2020). — [OBS forum thread 112147](https://obsproject.com/forum/threads/can-i-stream-from-hardware-with-no-desktop-audio-device.112147/)
- Mute, case A (audio still captured): a GStreamer issue is titled "wasapi loopback captures audio from a muted device", and GStreamer later added an option to monitor the loopback device's mute state and inject silence. Titles/search summary only; the issue page blocked automated access. — [GStreamer issue 1306](https://gitlab.freedesktop.org/gstreamer/gstreamer/-/issues/1306); [wasapi2 commit](https://git.fasttube.de/FaSTTUBe/GST-Tensordecoder-ov_ep/commit/07cf7b2a297f55434f2d0bba43780b6e9848f8e3)
- Mute, case B (silence): a user capturing system audio with WASAPI on a Dell XPS (12th-gen Intel, Windows 11 23H2, Intel Smart Sound Technology driver) reports muted output yields no captured audio, while "On pc having other than SST audio device/driver, it can give you actual sound on system mute also." (6 Sep 2024). — [Intel community thread](https://community.intel.com/t5/Graphics/Intel-SST-audio-device-driver-behaviour-on-mute-unmute/m-p/1629268)
- A Stack Overflow question is titled "WasapiLoopbackCapture is receiving silence on some devices when speakers are muted" — corroborates driver-dependence; page could not be fetched (404 on mirror). — [Stack Overflow mirror](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/76716583/wasapiloopbackcapture-is-receiving-silence-on-some-devices-when-speakers-are-m)
- When nothing is playing, a WASAPI loopback stream delivers no data at all (not silence); Audacity users report recordings stalling, and GStreamer works around it by rendering silence to the endpoint to keep the capture running. — [Audacity forum](https://forum.audacityteam.org/t/option-to-record-a-dead-wasapi-stream-as-silence/60685/); [GStreamer MR 1588](https://gitlab.freedesktop.org/gstreamer/gst-plugins-bad/-/merge_requests/1588)
- A monitor without speakers can still be selected as an output; then "there will be no audio" audibly. Windows may drop HDMI audio endpoints when displays sleep and switch the default output. — [Microsoft Q&A: no sound, Samsung monitor](https://learn.microsoft.com/en-us/answers/questions/5785136/no-sound-desktop-windows-11-home-samsung-monitor-l); [Tech Community: Windows 11 stops recognizing monitors as audio output devices](https://techcommunity.microsoft.com/t5/windows-11/windows-11-stops-recognizing-monitors-as-audio-output-devices/m-p/3587354)
- VB-Audio Cable is the commonly recommended virtual loopback device for machines lacking a usable playback device. Forum-level source. — [OBS forum: No audio output, MacBook Bootcamp](https://obsproject.com/forum/threads/no-audio-output-macbook-2018-bootcamp.96072/latest)

### Inferences
- HRESULT 0x80070490 is "element not found": with zero active render endpoints there is no default device to loop back from. So a PC that truly shows "No audio output device is installed" cannot provide system audio to getDisplayMedia; expect either no audio checkbox, no audio track, or a silent/dead track. Chrome's exact behaviour in this state was not found and must be tested.
- Practical ladder for a "no speakers" PC, in order of preference:
  1. Any active playback endpoint already present is enough: monitor HDMI/DP audio (even if the monitor has no speakers, as long as its EDID advertises audio so Windows creates the endpoint), an onboard Realtek output that reports as connected, a USB dongle, or a Bluetooth device. Set it as default output. Nothing audible is needed.
  2. If Windows shows no output device at all (monitor without audio support, front-panel jack detection reporting "not plugged in"): fallback, not website-only — install a virtual audio device (VB-CABLE, Voicemeeter) and set it as default output; or plug in a cheap USB sound adapter or a dummy 3.5 mm plug.
- Mute/volume guidance: do NOT tell users to mute Windows. Because loopback is tapped either from the audio-engine mix or from a hardware loopback pin (Microsoft doc), the effect of endpoint mute/volume is driver-dependent (cases A and B above). **[background, unverified]** Per-application volume in the Volume Mixer is applied before the mix and therefore does reduce the captured level, and endpoint master volume usually does not affect loopback on software-mixed paths. Safe instruction: keep Windows volume at a normal level, unmuted; silence comes from the absence of speakers. If the HDMI monitor does have speakers, turn the volume down on the monitor itself (its own OSD), not in Windows.
- An unplugged analog jack endpoint is in "not plugged in" state, is not an active endpoint, and cannot be the loopback source. **[background, unverified]** Some Realtek drivers allow disabling front-panel jack detection so the endpoint is always active.
- Silence handling: because loopback delivers no packets when nothing is playing, the sender pipeline must tolerate gaps. **[background, unverified]** Chrome is believed to fill such gaps with silence for the MediaStreamTrack, and the capture page playing its own inaudible stream could keep the endpoint running, but neither was verified.
- Display sleep on an HDMI-audio-only PC can remove the endpoint mid-film; recommend using the Screen Wake Lock API and/or disabling display sleep.

### Gaps
- No authoritative Microsoft statement was found that says explicitly whether endpoint mute / volume 0 affects loopback data; evidence is user reports that conflict by driver.
- No Chromium source or bug was found describing Chrome's behaviour when no render endpoint exists (picker checkbox hidden? track silent? NotReadableError?).
- Not verified: whether Windows 11 creates an HDMI audio endpoint for monitors that do not advertise audio in EDID (expected: no).
- VB-Audio's own documentation was not read in this session; latency and format defaults for VB-CABLE are not sourced here.

## 5. Default render device only? What happens if the default device changes during capture?

### Takeaway
Chrome's classic system-audio capture follows a render endpoint, and a real bug report shows the track silently going quiet when a USB headset was plugged/unplugged; a May 2025 Chromium change introduced process-based loopback modes including one that captures "audio being played on all devices", which should reduce this dependency — but which mode stable Chrome uses for getDisplayMedia in late 2026 was not confirmed.

### Cited Findings
- 13 Apr 2023 report (Windows Chrome): "the shared system audio becomes mute when a USB Headset device is connected/disconnected"; tab audio was unaffected; `onmute`/`onended`/`readyState` showed nothing wrong — the track looked live but was silent. Also reproduced in Slack's web app. Filed as Chromium issue 1432877. — [discuss-webrtc thread](https://groups.google.com/g/discuss-webrtc/c/1c3lhtlyYQ8)
- Henrik Andreasson (Chromium audio) replied 17 Apr 2023 that the issue "has been discussed and resolved in" that bug; the fix details/version are not visible in the thread. — [discuss-webrtc thread](https://groups.google.com/g/discuss-webrtc/c/1c3lhtlyYQ8)
- Same thread, Jul 2023: a separate report that microphone capture stopped working while screen + system audio was shared. A Zoom developer-forum thread reports the same class of problem ("Windows Chrome: microphone stops when sharing the entire screen with system audio"). — [discuss-webrtc thread](https://groups.google.com/g/discuss-webrtc/c/1c3lhtlyYQ8); [Zoom devforum](https://devforum.zoom.us/t/windows-chrome-microphone-stops-when-sharing-the-entire-screen-with-system-audio/147163)
- May 2025 Chromium commit adds Windows loopback modes that are attached "to a process and not to a device", including an all-devices mode. — [Chromium commit 3175cfc](https://chromium.googlesource.com/chromium/src/+/3175cfc2eb08b30f30cac087311d267cf2caf1b6)
- Microsoft's canonical loopback recipe uses `GetDefaultAudioEndpoint` with `eRender`, i.e. the default render device. — [Microsoft Learn: Loopback Recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording)

### Inferences
- Design defensively: a system-audio track can go silent with no event when the default output changes (headset plugged in, HDMI endpoint vanishing on display sleep, Bluetooth reconnect). Implement a silence watchdog (AnalyserNode / AudioWorklet RMS) and prompt "audio lost — click to re-share" (re-share needs a new user gesture and picker).
- Audio routed by the user to a non-default device (per-app output in Windows settings) may be missed by classic device loopback; the process-based "all devices" mode would capture it. Which applies depends on Chrome version.
- The app does not need the microphone, so the mic-conflict bugs are not relevant unless a mic feature is added.

### Gaps
- Chromium issue 1432877 itself was not read; fix version unknown, and current (2026) behaviour on default-device change is unverified.
- Not confirmed which loopback mode Chrome 140+ uses for plain system audio vs `restrictOwnAudio: true`.

## 6. DRM-protected content (Netflix, Disney+, etc.)

### Takeaway
No source found in this session confirms or denies that DRM audio is captured by Chrome system-audio capture on Windows. Video of protected content is commonly blacked out in captures; Microsoft's documentation says a trusted audio driver can block loopback of protected streams, but that mechanism is not known to be used by browser streaming services.

### Cited Findings
- "a trusted audio driver does not permit a loopback device to capture digital streams that contain protected content. Windows Vista allows only trusted drivers to play protected content." — [Microsoft Learn: Loopback Recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording)
- A Mozilla bug notes Windows blocks DRM-protected content from capture and black regions appear where the content would be (video). — [Bugzilla 1866638](https://bugzilla.mozilla.org/show_bug.cgi?id=1866638)
- OBS users report black video with DRM content. — [OBS forum: Black video: DRM?](https://obsproject.com/forum/threads/black-video-drm.150404/)
- A discuss-webrtc thread notes that Chrome will not give JS a MediaStream of Netflix's EME video element, while system audio output can still be captured outside the browser. — [discuss-webrtc: Block MediaRecorder](https://groups.google.com/g/discuss-webrtc/c/TVY-q0NYyss)

### Inferences
- **[background, unverified]** In practice, audio from browser-based streaming services (Widevine/PlayReady) is rendered through the normal Windows shared-mode mix without protected-audio-path enforcement, and system loopback tools routinely capture it; only the video is blacked out. Expect audio to work with Netflix/Disney+ in a browser, but treat it as "works in practice, not guaranteed". Native apps or future policy changes could differ.
- A black captured video is irrelevant for this product since the video track is discarded.
- Legal/ToS note for the report writer: re-streaming audio inside one's own home to one's own phones is a different matter from recording, but service terms were not researched.

### Gaps
- No direct test report or Chromium statement on whether getDisplayMedia system audio includes audio from EME/DRM playback on Windows. Must be tested with each target service (browser tab and Windows Store app).

## 7. Alternative browser APIs as fallbacks

### Takeaway
There is no other website-only API that captures system audio. The only real fallback that keeps the web page unchanged in spirit is `getUserMedia` on a loopback-style input device (hardware "Stereo Mix" or the recording side of a virtual cable), with all voice processing disabled; this also works in Firefox but requires the user to install/enable something.

### Cited Findings
- Hardware loopback capture devices exist under vendor-specific names: "Stereo Mix", "Waveout Mix", "Mixed Output", "What You Hear". "Not all audio adapters have loopback devices", and "the user must identify the loopback device and enable it for use" (Sound control panel > Recording > Show Disabled Devices > Enable). It is an ordinary capture device, so any capture API can record from it. — [Microsoft Learn: Loopback Recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording)
- VB-Audio Cable acts as a loopback: Windows output is routed to its playback side and the matching recording device is selected as the capture source. — [OBS forum: No audio output, MacBook Bootcamp](https://obsproject.com/forum/threads/no-audio-output-macbook-2018-bootcamp.96072/latest)
- Reported pitfalls with virtual cables: Windows 11 updates can block third-party virtual drivers from audio-input access; the virtual device may not appear until the audio service restarts. Low-authority sources. — [EaseUS VoiceWave guide](https://voicechanger.easeus.com/resources/vb-audio-virtual-cable-not-working.html); [OBS forum: Windows Server 2022 thread](https://obsproject.com/forum/threads/windows-server-2022-and-obs.192282/)
- Disabling `echoCancellation`, `noiseSuppression`, `autoGainControl` in getUserMedia gives raw input in Chrome/Firefox/Opera (anecdotal bug-report evidence). — [WebKit bug 179411](https://bugs.webkit.org/show_bug.cgi?id=179411)
- With echo cancellation enabled Chrome also manipulates hardware noise suppression on the stream — a reason to turn processing off for music. — [Chrome blog: Disabling hardware noise suppression](https://developer.chrome.com/blog/disabling-hardware-noise-suppression/)

### Inferences
- Comparison:
  - getDisplayMedia + system audio (Chrome/Edge): website-only, no install, needs picker + checkbox each session, needs an active render endpoint. Primary path.
  - getDisplayMedia + tab audio: website-only, works even when no Windows render endpoint logic is involved **[background, unverified: tab audio is tapped inside Chrome before it reaches WASAPI, so it should work without any output device]**; only covers films played in a browser tab. Good secondary path for Netflix/YouTube-in-browser, and `suppressLocalAudioPlayback` applies here.
  - getUserMedia + Stereo Mix: no install if the audio chipset/driver exposes it, but must be enabled manually, mic permission prompt (persistable, unlike getDisplayMedia), needs the analog output active on many drivers; quality depends on the driver (may be an analog re-capture).
  - getUserMedia + virtual cable (VB-CABLE/Voicemeeter): requires driver install (not website-only), but then solves the "no output device" problem and the capture problem at once, works in Firefox too, permission is persistable, and no screen-share indicator. Must request `{echoCancellation:false, noiseSuppression:false, autoGainControl:false, channelCount:2}` and pick the device by `deviceId` after `enumerateDevices()`.
  - **[background, unverified]** `chrome.tabCapture` / `chrome.desktopCapture` extension APIs: require installing a browser extension; tabCapture captures tab audio only; desktopCapture ends in the same system-audio loopback as getDisplayMedia. No advantage for system audio, and violates "no install".
  - **[background, unverified]** Audio Output Devices API (`setSinkId`, `selectAudioOutput`): chooses where a page plays audio; it is not a capture API and cannot read other apps' audio. Only useful to route the page's own playback to a virtual cable.
- The combined solution for the worst case (no output device at all): install VB-CABLE, set "CABLE Input" as default output; then either path works — getDisplayMedia system audio (loopback of the cable endpoint) or getUserMedia on "CABLE Output".

### Gaps
- chrome.tabCapture, desktopCapture and Audio Output Devices API statements above were not verified against documentation in this session.
- Whether Chrome honours `channelCount: 2` and delivers true stereo from a virtual-cable input with processing disabled was not verified here.

## 8. Secure context, user gesture, and surviving background tab / minimised window

### Takeaway
getDisplayMedia needs HTTPS, a fresh user gesture and a focused document on every start, and permission can never be remembered. Background-tab timer throttling exists in Chrome, with an exemption only for tabs playing audible audio; nothing found says the capture itself stops, so the sender should avoid main-thread timers in the audio path.

### Cited Findings
- "This feature is available only in secure contexts (HTTPS)". "Transient user activation is required." — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- Spec: reject with InvalidStateError if the global object "does not have transient activation" or the document is not fully active or "does NOT have focus"; user activation is consumed by the call. — [W3C Screen Capture](https://www.w3.org/TR/screen-capture/)
- NotAllowedError is thrown on user denial or when blocked by Permissions Policy (matters for iframes: `display-capture`). — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- Chrome background tabs: "Pages playing audible audio are considered user-visible and exempted from background timer throttling. Exemption lasts for several seconds after audio stops playing". Audio counts only when Chrome shows the audio icon: "Silent audio streams do not grant exemptions." Tabs with real-time connections (WebSockets, WebRTC) are still subject to the once-per-second timer rule. — [Chrome blog: Background tabs in Chrome 57](https://developer.chrome.com/blog/background_tabs)
- A Chromium issue reports sound becoming choppy/robotic when the app window was fully occluded by other windows. User report. — [Chromium issue 40160849](https://issues.chromium.org/40160849)
- A Japanese engineering blog argues main-thread audio processing (ScriptProcessorNode) suffers in background tabs while AudioWorklet (separate audio thread) stays stable. Secondary, not authoritative. — [Zenn article](https://zenn.dev/portalkeyinc/articles/83e52c5cae8d59)

### Inferences
- The film will normally be watched full-screen in another app or tab, so the capture page WILL be backgrounded/occluded for hours. This is the normal case, not an edge case.
- Robust design: send audio via WebRTC (`RTCPeerConnection.addTrack` of the captured audio track) so capture, Opus encoding and RTP send all run on browser-internal threads, not on JS timers. If custom processing is needed, use AudioWorklet or WebCodecs in a Worker; never `setInterval`/ScriptProcessorNode on the main thread. Keep signalling keep-alives tolerant of 1 s (or, under intensive throttling, coarser) timer granularity.
- The capture page is not itself playing audible audio (and should not, to avoid feedback), so it does not get the audible-audio throttling exemption. **[background, unverified]** Chrome treats tabs that are actively capturing media / holding WebRTC connections as protected from tab discarding and freezing, and Chrome's Memory Saver should not discard a tab that is sharing; verify and tell users to leave the capture tab in its own window if problems appear.
- Opening the capture page in its own small window (not minimised, may be covered) is a cheap mitigation for occlusion-related issues; a Web Lock or Screen Wake Lock additionally prevents display/system sleep (wake lock requires a visible page, so its usefulness is limited when occluded).

### Gaps
- No authoritative Chromium statement was found on whether getDisplayMedia audio capture + WebRTC sending is affected by background throttling, intensive throttling, occlusion, or Energy/Memory Saver in 2026 builds. Needs a multi-hour soak test with the tab hidden and the window minimised.

## 9. Audio quality and latency of the capture step

### Takeaway
No source read in this session states the sample rate, channel count, bit depth or added latency of Chrome's system-audio capture. The capture is a digital copy of the Windows shared-mode mix, so quality is bounded by the endpoint's shared-mode format and by whatever codec the app then applies.

### Cited Findings
- Loopback delivers the audio-engine output mix ("WASAPI copies the output stream from the audio engine into the loopback application's capture buffer") or the hardware loopback pin signal — a digital tap of what the endpoint is fed, in shared mode only. — [Microsoft Learn: Loopback Recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording)
- Since Windows 10 1703, event-driven loopback capture is supported natively (earlier versions needed a render-stream workaround) — relevant to capture timing regularity; Windows 11 is unaffected by the old limitation. — [Microsoft Learn: Loopback Recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording)
- A Firefox dependency bug about getDisplayMedia-related audio quality on Linux (1844181) was fixed — shows quality issues in this path are browser-specific; no equivalent Windows/Chrome item was found. — [Bugzilla 1541425](https://bugzilla.mozilla.org/show_bug.cgi?id=1541425)

### Inferences
- **[background, unverified]** Expected numbers, to be confirmed by `track.getSettings()` and measurement: the loopback stream arrives in the endpoint's shared-mode mix format (commonly 48 kHz, sometimes 44.1 kHz, 32-bit float, stereo for a stereo endpoint; a 5.1/7.1 endpoint yields multichannel that Chrome downmixes); Chrome resamples to its internal rate and exposes a 48 kHz stereo track. WASAPI shared mode works in 10 ms periods, so the capture step itself should add on the order of 10-30 ms, small compared with network jitter buffers and phone playout latency.
- Any Windows audio enhancements/APOs enabled on the endpoint (spatial sound, loudness equalisation, "enhance audio") may be baked into the captured mix; recommend disabling them on the device used as default output.
- If the default endpoint is configured as 5.1/7.1 (possible with HDMI to an AVR-capable display), dialogue could be affected by downmixing; recommend configuring the endpoint as stereo.
- Quality is then determined by the transport: with WebRTC, Opus defaults to speech-oriented mono-ish settings unless SDP is munged for `stereo=1; sprop-stereo=1; maxaveragebitrate=...` and DTX is off (transport is another researcher's scope).
- Lip-sync: total end-to-end delay (capture + encode + network + phone buffer) will make sound lag the picture; the capture step is not the dominant term.

### Gaps
- No documented figures for Chrome system-audio capture sample rate, channel handling, or latency; no Chromium source file was read. Measure on the target machine (loopback click test) and log `getSettings()`.
- Whether Chrome ever applies AGC/NS/AEC to system audio by default was not established (see section 2).
