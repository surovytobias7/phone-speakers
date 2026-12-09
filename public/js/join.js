// Phone side: join a room, receive the PC's audio over WebRTC and play it.
//
// Audio path (why it looks the way it does):
//
//   remote MediaStream ─┬─> <audio id="sink" muted>        (Chrome quirk, see below)
//                       └─> MediaStreamAudioSourceNode
//                             -> GainNode "upmix" (2 ch, speakers interpretation)
//                             -> ChannelSplitter(2) -> ChannelMerger(2)   (L/R/both routing)
//                             -> AnalyserNode (diagnostics) -> GainNode (volume)
//                             -> MediaStreamAudioDestinationNode
//                             -> <audio id="out" playsinline>          (what you hear)
//
// * Chrome (desktop + Android) only pulls audio from a *remote* WebRTC stream into Web
//   Audio while that stream is also attached to a media element (crbug 933677). The
//   element is muted so nothing plays twice.
// * iOS Safari routes AudioContext.destination through the "ambient" audio category, which
//   the ring/silent switch mutes. Media elements use the "playback" category and ignore
//   the switch, so the processed graph is played through an <audio playsinline> element
//   via MediaStreamAudioDestinationNode instead of context.destination. Where supported,
//   navigator.audioSession.type = 'playback' is set as well.
// * iOS only lets media start inside a user gesture. The #out element is started (with the
//   destination node's stream, which exists before any WebRTC track) inside the
//   "Connect and play" tap, so later tracks, reconnects and channel changes never need
//   a new gesture: they only change what feeds the graph.
// * If Web Audio stays silent although RTP audio is arriving (seen on some WebKit builds),
//   we fall back to playing the raw remote stream directly in #out. Channel selection is
//   then not possible, which the UI says.
// * iOS can put the AudioContext into 'interrupted' (calls, Siri, other apps) and pause
//   media elements; then a "Tap to resume sound" button provides the needed gesture.
//
// Signaling vs. audio: the RTCPeerConnection does not depend on the WebSocket. Our peer id
// is a per-tab session id (sid), so after a socket drop we reconnect with the same id and
// the PC keeps its connection to us; a host that drops its socket keeps its connections
// too. The peer connection is only replaced when the PC sends an offer for a new one.

import {
  createSignaling,
  roomSocketUrl,
  getSessionId,
  listenerCloseAction,
  closeWhy,
  CLOSE,
  HOST_WAIT_MAX_MS,
} from './signaling.js';
import { RTC_CONFIG, candidateToJSON, setLocalMunged, sdpSessionId } from './rtc.js';
import { isValidRoomCode, normalizeRoomCode } from './room-code.js';
import { guessDeviceName } from './device.js';
import { t, onLanguageChange } from './i18n.js';
import { initPageI18n, setI18n } from './i18n-dom.js';

/** @typedef {'both' | 'left' | 'right'} Channel */

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

const roomInput = /** @type {HTMLInputElement} */ ($('room'));
const nameInput = /** @type {HTMLInputElement} */ ($('name'));
const volumeInput = /** @type {HTMLInputElement} */ ($('volume'));
const outEl = /** @type {HTMLAudioElement} */ ($('out'));
const sinkEl = /** @type {HTMLAudioElement} */ ($('sink'));

const STORE_KEY = 'phone-speakers:join';

// ---------------------------------------------------------------- state

let active = false; // user wants to be connected
let everWelcomed = false; // connected to the room at least once in this session
let waitingForHost = false;
/** @type {number | null} since when the host has been absent (host-left / no-host) */
let hostGoneSince = null;
/** @type {string} */
let roomCode = '';
/** @type {Channel} */
let channel = 'both';
let volume = 1;

/** @type {import('./signaling.js').Signaling | null} */
let signaling = null;
/**
 * Peer id of the host, learnt from the `from` field of its first signal. Until then
 * (our "hello" is sent right after "welcome") we address it as "host"; the server only
 * lets listeners talk to the host anyway.
 * @type {string | null}
 */
let hostId = null;
/** @type {RTCPeerConnection | null} */
let pc = null;
/** @type {string | null} SDP session id of the PC's connection that `pc` belongs to */
let pcSession = null;
let pcQueue = Promise.resolve();
/** @type {MediaStream | null} */
let remoteStream = null;

/** @type {AudioContext | null} */
let ctx = null;
/** @type {'webaudio' | 'direct'} */
let mode = 'webaudio';
/**
 * @type {{
 *   source: MediaStreamAudioSourceNode | null,
 *   upmix: GainNode,
 *   splitter: ChannelSplitterNode,
 *   merger: ChannelMergerNode,
 *   analyser: AnalyserNode,
 *   gain: GainNode,
 *   dest: MediaStreamAudioDestinationNode | null,
 * } | null}
 */
let graph = null;
/** @type {Float32Array | null} */
let analyserBuf = null;

/** @type {WakeLockSentinel | null} */
let wakeLock = null;

// diagnostics
let lastPackets = 0;
let lastEnergy = 0;
let silentGraphSeconds = 0;
let receiving = false;

// ---------------------------------------------------------------- i18n

// Static markup and every text set through setI18n() re-render on a language switch by
// themselves; only the name placeholder (built from the device name) needs a hand.
initPageI18n();
onLanguageChange(renderNamePlaceholder);

function renderNamePlaceholder() {
  const device = guessDeviceName();
  nameInput.placeholder = device ? t('join.namePlaceholder', { name: device }) : t('join.namePlaceholderGeneric');
}

/** Name sent to the PC when the user left the field empty. */
function defaultDeviceName() {
  return guessDeviceName() || t('join.deviceFallback');
}

/** Fill the volume track up to the thumb (purely visual). */
function renderVolumeFill() {
  volumeInput.style.setProperty('--fill', `${Math.round(Number(volumeInput.value) * 100)}%`);
}

// ---------------------------------------------------------------- init form

(function initForm() {
  /** @type {{ name?: string, channel?: Channel, volume?: number }} */
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') ?? {};
  } catch {
    /* ignore */
  }
  const fromUrl = normalizeRoomCode(new URLSearchParams(location.search).get('room') ?? '');
  if (fromUrl) roomInput.value = fromUrl;
  nameInput.value = typeof saved.name === 'string' ? saved.name : '';
  renderNamePlaceholder();
  channel = saved.channel === 'left' || saved.channel === 'right' ? saved.channel : 'both';
  volume = typeof saved.volume === 'number' && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : 1;
  volumeInput.value = String(volume);
  renderVolumeFill();
  setRadio('channel', channel);
  if (/Android/i.test(navigator.userAgent)) {
    setI18n($('keep-awake-text'), 'join.keepAwake.browser');
  }
  if (fromUrl) $('connect').focus();
})();

roomInput.addEventListener('input', () => {
  const pos = roomInput.value;
  const norm = normalizeRoomCode(pos);
  // Keep the field tidy while typing (upper-case, no spaces) unless a URL was pasted.
  if (!/room=/i.test(pos) && pos !== norm) roomInput.value = norm;
});

$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  start();
});

for (const input of document.querySelectorAll('input[name="live-channel"]')) {
  input.addEventListener('change', () => {
    const v = /** @type {HTMLInputElement} */ (input).value;
    setChannel(v === 'left' || v === 'right' ? v : 'both');
  });
}

volumeInput.addEventListener('input', () => {
  volume = Number(volumeInput.value);
  renderVolumeFill();
  applyVolume();
  savePrefs();
});

$('resume').addEventListener('click', resumeAudio);
$('leave').addEventListener('click', leave);

// ---------------------------------------------------------------- start / stop

/** Runs inside the user gesture (form submit). Keep the audio unlock part synchronous. */
function start() {
  const code = normalizeRoomCode(roomInput.value);
  roomInput.value = code;
  if (!isValidRoomCode(code)) {
    showFormError('join.error.code');
    return;
  }
  $('form-error').hidden = true;
  roomCode = code;
  const checked = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="channel"]:checked'));
  channel = checked?.value === 'left' || checked?.value === 'right' ? checked.value : 'both';
  savePrefs();

  active = true;
  // --- synchronous part of the gesture: unlock audio output ---
  unlockAudio();
  void requestWakeLock();

  everWelcomed = false;
  waitingForHost = false;
  hostGoneSince = null;
  $('join-form').hidden = true;
  $('player').hidden = false;
  $('player-room').textContent = code;
  setRadio('live-channel', channel);
  setStatus('connecting', 'status.connecting');
  // Keep ?lang= (set by the PC's QR code) so a reload stays in the same language.
  const lang = new URLSearchParams(location.search).get('lang');
  history.replaceState(null, '', `/join.html?room=${code}${lang ? `&lang=${encodeURIComponent(lang)}` : ''}`);
  connect();
}

function leave() {
  active = false;
  signaling?.close();
  signaling = null;
  closePc();
  outEl.pause();
  sinkEl.pause();
  sinkEl.srcObject = null;
  void wakeLock?.release().catch(() => {});
  wakeLock = null;
  $('player').hidden = true;
  $('join-form').hidden = false;
  $('resume').hidden = true;
}

// ---------------------------------------------------------------- audio graph

/** Must be called synchronously inside a user gesture. */
function unlockAudio() {
  try {
    // iOS 17+: treat our output as media playback (ignores the silent switch).
    const session = /** @type {any} */ (navigator).audioSession;
    if (session && session.type !== 'playback') session.type = 'playback';
  } catch {
    /* not supported */
  }

  if (!ctx) {
    const AC = window.AudioContext ?? /** @type {any} */ (window).webkitAudioContext;
    ctx = /** @type {AudioContext} */ (new AC());
    ctx.addEventListener('statechange', updateResumeButton);
    buildGraph(ctx);
  }
  void ctx.resume().catch(() => {});

  if (mode === 'webaudio' && graph?.dest) {
    if (outEl.srcObject !== graph.dest.stream) outEl.srcObject = graph.dest.stream;
  } else if (mode === 'direct' && remoteStream) {
    outEl.srcObject = remoteStream;
  }
  playElement(outEl);
  if (sinkEl.srcObject) playElement(sinkEl, true);
}

/** @param {AudioContext} c */
function buildGraph(c) {
  // Up-mix mono to stereo with "speakers" rules (mono -> both L and R) so "Right" is not
  // silent if the stream ever arrives as mono. The splitter itself uses discrete rules.
  const upmix = c.createGain();
  upmix.channelCount = 2;
  upmix.channelCountMode = 'explicit';
  upmix.channelInterpretation = 'speakers';
  const splitter = c.createChannelSplitter(2);
  const merger = c.createChannelMerger(2);
  const analyser = c.createAnalyser();
  analyser.fftSize = 1024;
  analyserBuf = new Float32Array(analyser.fftSize);
  const gain = c.createGain();
  gain.gain.value = volume;

  upmix.connect(splitter);
  merger.connect(analyser);
  analyser.connect(gain);

  /** @type {MediaStreamAudioDestinationNode | null} */
  let dest = null;
  if (typeof c.createMediaStreamDestination === 'function') {
    try {
      dest = c.createMediaStreamDestination();
      dest.channelCount = 2;
      gain.connect(dest);
    } catch {
      dest = null;
    }
  }
  // Fallback: no MediaStreamAudioDestinationNode -> play straight to the speakers
  // (on iOS this is then subject to the silent switch, but better than nothing).
  if (!dest) gain.connect(c.destination);

  graph = { source: null, upmix, splitter, merger, analyser, gain, dest };
  routeChannel();
}

function routeChannel() {
  if (!graph) return;
  const { splitter, merger } = graph;
  splitter.disconnect();
  if (channel === 'left') {
    splitter.connect(merger, 0, 0);
    splitter.connect(merger, 0, 1);
  } else if (channel === 'right') {
    splitter.connect(merger, 1, 0);
    splitter.connect(merger, 1, 1);
  } else {
    splitter.connect(merger, 0, 0);
    splitter.connect(merger, 1, 1);
  }
}

/** @param {MediaStream} stream */
function attachRemoteStream(stream) {
  remoteStream = stream;
  // Chrome quirk: the remote stream must be attached to a (muted) media element, otherwise
  // MediaStreamAudioSourceNode receives only silence.
  sinkEl.srcObject = stream;
  sinkEl.muted = true;
  playElement(sinkEl, true);

  if (mode === 'direct' || !ctx || !graph) {
    outEl.srcObject = stream;
    outEl.volume = volume;
    playElement(outEl);
    return;
  }
  graph.source?.disconnect();
  graph.source = ctx.createMediaStreamSource(stream);
  graph.source.connect(graph.upmix);
  silentGraphSeconds = 0;
}

/** Web Audio produced silence while RTP audio arrived: play the raw stream instead. */
function switchToDirectPlayback() {
  if (mode === 'direct' || !remoteStream) return;
  console.warn('Web Audio path silent, falling back to direct <audio> playback');
  mode = 'direct';
  graph?.source?.disconnect();
  if (graph) graph.source = null;
  outEl.srcObject = remoteStream;
  outEl.volume = volume;
  playElement(outEl);
  $('channel-note').hidden = false;
  for (const el of document.querySelectorAll('input[name="live-channel"]')) {
    /** @type {HTMLInputElement} */ (el).disabled = true;
  }
}

/** @param {Channel} ch */
function setChannel(ch) {
  channel = ch;
  routeChannel();
  savePrefs();
  sendHello();
}

function applyVolume() {
  if (mode === 'webaudio' && graph && ctx) {
    graph.gain.gain.setTargetAtTime(volume, ctx.currentTime, 0.02);
  }
  // In direct mode the element volume is the only control (iOS ignores it, sadly);
  // in Web Audio mode the GainNode does the work and the element stays at full volume.
  outEl.volume = mode === 'direct' ? volume : 1;
}

/**
 * @param {HTMLMediaElement} el
 * @param {boolean} [quiet] don't show the resume button on failure
 */
function playElement(el, quiet = false) {
  const p = el.play();
  if (p && typeof p.catch === 'function') {
    p.catch((err) => {
      console.warn('play() failed', err);
      if (!quiet && active) $('resume').hidden = false;
    });
  }
}

function resumeAudio() {
  unlockAudio();
  void requestWakeLock();
  signaling?.reconnectNow();
  setTimeout(updateResumeButton, 300);
}

function updateResumeButton() {
  if (!active || !ctx) {
    $('resume').hidden = true;
    return;
  }
  const ctxBlocked = mode === 'webaudio' && ctx.state !== 'running'; // 'suspended' or iOS 'interrupted'
  const elPaused = outEl.paused && !!outEl.srcObject;
  $('resume').hidden = !(ctxBlocked || elPaused);
}

outEl.addEventListener('pause', updateResumeButton);
outEl.addEventListener('playing', updateResumeButton);

// ---------------------------------------------------------------- signaling

function connect() {
  signaling?.close();
  signaling = createSignaling({
    url: roomSocketUrl(roomCode, 'listener', { sid: getSessionId('listener') }),
    onMessage,
    shouldReconnect: (ev) => {
      if (!active) return false;
      if (ev.code === CLOSE.NOT_FOUND && closeWhy(ev) === 'no-host') hostGoneSince ??= Date.now();
      const action = effectiveCloseAction(ev);
      return action === 'retry' || action === 'wait-host';
    },
    onClose: (ev) => {
      if (!active) return;
      const action = effectiveCloseAction(ev);
      if (action === 'room-full') {
        endSession('status.roomFull', 'detail.roomFull');
      } else if (action === 'ended') {
        // Never got in: most likely a mistyped code. Was in: the room expired / was closed.
        if (everWelcomed) endSession('status.roomEnded', 'detail.roomEnded');
        else endSession('status.notFound', 'detail.notFound');
      } else if (action === 'gave-up') {
        endSession('status.roomEnded', 'detail.hostGaveUp');
      } else if (action === 'replaced') {
        endSession('status.otherTab', 'detail.otherTab');
      } else if (action === 'wait-host') {
        // The room exists but the PC is away: keep whatever still plays, retry with backoff.
        waitingForHost = true;
        if (!receiving) {
          if (everWelcomed) setStatus('host-left', 'status.hostLeft', 'detail.waitingHostBack');
          else setStatus('connecting', 'status.connecting', 'detail.waitingPc');
        }
      } else if (!pc || pc.connectionState !== 'connected') {
        setStatus('connecting', 'status.connecting', 'detail.serverLost');
      }
      // Otherwise audio is still flowing peer-to-peer: keep playing while we reconnect.
    },
  });
}

/**
 * Stop for good (room gone, full, opened elsewhere, or the PC never came back) and show why.
 * @param {string} textKey
 * @param {string} detailKey
 */
function endSession(textKey, detailKey) {
  active = false;
  signaling?.close();
  signaling = null;
  closePc();
  outEl.pause();
  sinkEl.pause();
  void wakeLock?.release().catch(() => {});
  wakeLock = null;
  $('resume').hidden = true;
  setStatus('error', textKey, detailKey);
}

/** @param {any} msg */
function onMessage(msg) {
  switch (msg.type) {
    case 'welcome':
      // Same id as before a reconnect (sid): the PC keeps our connection if it still works.
      everWelcomed = true;
      waitingForHost = false;
      hostGoneSince = null;
      hostId = null;
      sendHello();
      if (!pc || pc.connectionState !== 'connected') setStatus('connecting', 'status.connecting', 'detail.waitingPc');
      break;
    case 'host-left':
      // The PC's socket has been gone for the server's grace period. Keep our socket open
      // (the server tells us when a host is back) and keep playing whatever still arrives.
      waitingForHost = true;
      hostGoneSince ??= Date.now();
      hostId = null;
      if (!receiving) setStatus('host-left', 'status.hostLeft', 'detail.waitingHostBack');
      break;
    case 'host-joined':
      // A (possibly reloaded) PC is back: tell it who we are and which connection we have.
      waitingForHost = false;
      hostGoneSince = null;
      hostId = null;
      sendHello();
      if (!pc || pc.connectionState !== 'connected') setStatus('connecting', 'status.connecting', 'detail.waitingPc');
      break;
    case 'signal':
      if (msg.data && typeof msg.data === 'object') {
        if (typeof msg.from === 'string') hostId = msg.from;
        waitingForHost = false;
        hostGoneSince = null;
        handleSignal(msg.data);
      }
      break;
    case 'error':
      console.warn('Server error:', msg.reason);
      break;
  }
}

function sendHello() {
  const name = nameInput.value.trim().slice(0, 40) || defaultDeviceName();
  // `session` lets the PC notice that we lost its connection (e.g. after a page reload).
  sendToHost({ kind: 'hello', name, channel, session: pc ? pcSession : null });
}

/** @param {object} data */
function sendToHost(data) {
  signaling?.send({ type: 'signal', to: hostId ?? 'host', data });
}

/** @param {any} data */
function handleSignal(data) {
  pcQueue = pcQueue
    .then(async () => {
      if (data.kind === 'offer' && typeof data.sdp === 'string') {
        // Same session id: renegotiation / ICE restart of our current connection.
        // A different one: the PC made a new connection for us, so replace ours.
        const session = sdpSessionId(data.sdp);
        if (!pc || pc.signalingState === 'closed' || session === null || session !== pcSession) newPc();
        pcSession = session;
        let conn = /** @type {RTCPeerConnection} */ (pc);
        try {
          await conn.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        } catch (err) {
          // The existing connection could not take the offer: start over with a fresh one.
          console.warn('setRemoteDescription failed, recreating the connection', err);
          newPc();
          pcSession = session;
          conn = /** @type {RTCPeerConnection} */ (pc);
          await conn.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        }
        const answer = await conn.createAnswer();
        // Our answer's Opus fmtp tells the PC's encoder to send stereo at 256 kbps.
        await setLocalMunged(conn, answer);
        sendToHost({ kind: 'answer', sdp: conn.localDescription?.sdp });
      } else if (data.kind === 'ice' && data.candidate && pc && pc.remoteDescription) {
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (err) {
          console.warn('addIceCandidate failed', err);
        }
      }
    })
    .catch((err) => {
      console.error(err);
      setStatus('error', 'status.connError', 'detail.retrying');
    });
}

function newPc() {
  closePc();
  const conn = new RTCPeerConnection(RTC_CONFIG);
  pc = conn;
  conn.onicecandidate = (e) => sendToHost({ kind: 'ice', candidate: candidateToJSON(e.candidate) });
  conn.ontrack = (e) => {
    attachRemoteStream(e.streams[0] ?? new MediaStream([e.track]));
  };
  conn.onconnectionstatechange = () => {
    if (pc !== conn) return;
    const s = conn.connectionState;
    if (s === 'connected') {
      setStatus('connecting', 'status.connected', 'detail.waitingAudio');
    } else if (s === 'disconnected') {
      setStatus('connecting', 'status.connecting', 'detail.unstable');
    } else if (s === 'failed') {
      // Kept open on purpose: the PC retries with ICE restarts on this same connection and
      // otherwise sends an offer for a new one, which replaces it.
      setStatus('error', 'status.connError', 'detail.retrying');
    } else if (s === 'closed') {
      closePc();
    }
  };
  lastPackets = 0;
  lastEnergy = 0;
  receiving = false;
}

function closePc() {
  if (!pc) return;
  const old = pc;
  pc = null;
  pcSession = null;
  old.ontrack = null;
  old.onicecandidate = null;
  old.onconnectionstatechange = null;
  old.close();
  receiving = false;
}

/** True while the WebRTC connection to the PC is up, regardless of the signaling socket. */
function peerConnected() {
  return !!pc && pc.connectionState === 'connected';
}

/**
 * Like listenerCloseAction, but keeps waiting instead of giving up while audio is still
 * arriving over a connected peer connection.
 * @param {CloseEvent} ev
 */
function effectiveCloseAction(ev) {
  const action = listenerCloseAction(ev, { hostGoneSince, now: Date.now() });
  return action === 'gave-up' && peerConnected() ? 'wait-host' : action;
}

// ---------------------------------------------------------------- diagnostics (UI timer)

setInterval(async () => {
  // Never give up while audio still flows peer-to-peer: only signaling is gone.
  if (active && waitingForHost && !peerConnected() && hostGoneSince !== null && Date.now() - hostGoneSince >= HOST_WAIT_MAX_MS) {
    endSession('status.roomEnded', 'detail.hostGaveUp');
    return;
  }
  if (!active || !pc || pc.connectionState !== 'connected') return;
  const conn = pc;
  let packets = 0;
  /** @type {number | null} */
  let energy = null;
  try {
    const report = await conn.getStats();
    report.forEach((s) => {
      if (s.type === 'inbound-rtp' && (s.kind === 'audio' || s.mediaType === 'audio')) {
        packets = s.packetsReceived ?? 0;
        if (typeof s.totalAudioEnergy === 'number') energy = s.totalAudioEnergy;
      }
    });
  } catch {
    return;
  }
  if (conn !== pc) return;

  const nowReceiving = packets > lastPackets;
  const rtpHasSound = energy !== null && energy - lastEnergy > 1e-6;
  lastPackets = packets;
  if (energy !== null) lastEnergy = energy;

  if (nowReceiving !== receiving) {
    receiving = nowReceiving;
  }
  if (receiving) setStatus('playing', 'status.playing', describeChannel());
  else if (waitingForHost) setStatus('host-left', 'status.hostLeft', 'detail.waitingHostBack');
  else setStatus('connecting', 'status.connected', 'detail.waitingAudio');

  // Fallback detection: RTP carries sound, but our Web Audio graph outputs nothing.
  if (mode === 'webaudio' && ctx?.state === 'running' && graph?.source && analyserBuf && rtpHasSound) {
    graph.analyser.getFloatTimeDomainData(/** @type {Float32Array<ArrayBuffer>} */ (analyserBuf));
    let peak = 0;
    for (let i = 0; i < analyserBuf.length; i++) peak = Math.max(peak, Math.abs(analyserBuf[i]));
    silentGraphSeconds = peak < 1e-5 ? silentGraphSeconds + 1 : 0;
    if (silentGraphSeconds >= 5) switchToDirectPlayback();
  }
  updateResumeButton();
}, 1000);

/** @returns {string} i18n key */
function describeChannel() {
  if (mode === 'direct') return 'channel.both';
  return channel === 'left' ? 'channel.left' : channel === 'right' ? 'channel.right' : 'channel.both';
}

// ---------------------------------------------------------------- wake lock + visibility

async function requestWakeLock() {
  if (!active) return;
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  if (wakeLock && !wakeLock.released) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => {
      wakeLock = null;
    });
  } catch {
    wakeLock = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !active) return;
  void requestWakeLock();
  // Coming back from the background: reconnect immediately instead of waiting for backoff,
  // and try to resume audio (works on some browsers without a gesture; else the button shows).
  signaling?.reconnectNow();
  void ctx?.resume().catch(() => {});
  if (outEl.paused && outEl.srcObject) playElement(outEl);
  setTimeout(updateResumeButton, 500);
});

// ---------------------------------------------------------------- UI helpers

/**
 * Status texts are stored as i18n keys on the elements, so a language switch re-renders
 * them in place (setRichText leaves unchanged text alone, so aria-live stays quiet).
 * @param {'connecting' | 'playing' | 'host-left' | 'error'} kind
 * @param {string} textKey
 * @param {string} [detailKey]
 */
function setStatus(kind, textKey, detailKey = '') {
  const el = $('status');
  if (el.dataset.i18n !== textKey) setI18n(el, textKey);
  el.dataset.kind = kind;
  $('player').dataset.kind = kind;
  const d = $('status-detail');
  if (d.dataset.i18n !== detailKey) setI18n(d, detailKey);
}

/** @param {string} key i18n key */
function showFormError(key) {
  const el = $('form-error');
  setI18n(el, key);
  el.hidden = false;
}

/**
 * @param {string} name
 * @param {string} value
 */
function setRadio(name, value) {
  const el = /** @type {HTMLInputElement | null} */ (
    document.querySelector(`input[name="${name}"][value="${value}"]`)
  );
  if (el) el.checked = true;
}

function savePrefs() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ name: nameInput.value.trim(), channel, volume }));
  } catch {
    /* private mode */
  }
}
