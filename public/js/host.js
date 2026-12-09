// PC side: create a room, capture system audio and send it to every phone over WebRTC.
import { createSignaling, roomSocketUrl, CLOSE } from './signaling.js';
import { RTC_CONFIG, mungeOpusStereo, describeSelectedPair, candidateToJSON, setLocalMunged } from './rtc.js';
import { isValidRoomCode, normalizeRoomCode } from './room-code.js';
import { isDesktopChromeOrEdge, isWindows } from './device.js';
import { qrcode } from '../vendor/qrcode-generator.mjs';
import { t, getLanguage, onLanguageChange } from './i18n.js';
import { initPageI18n, setI18n } from './i18n-dom.js';

/**
 * @typedef {'both' | 'left' | 'right'} Channel
 * @typedef {{
 *   id: string,
 *   index: number,
 *   name: string,
 *   channel: Channel,
 *   pc: RTCPeerConnection,
 *   sender: RTCRtpSender,
 *   queue: Promise<void>,
 *   pair: import('./rtc.js').PairInfo | null,
 *   restarting: boolean,
 *   announced: boolean,
 * }} Listener
 */

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** i18n keys for the listener card. Literal keys so tests can check them. */
const CHANNEL_SHORT = { both: 'channel.short.both', left: 'channel.short.left', right: 'channel.short.right' };
const CHANNEL_LONG = { both: 'channel.both', left: 'channel.left', right: 'channel.right' };
/** @type {Record<string, string>} */
const STATE_LABEL = {
  new: 'phones.state.connecting',
  connecting: 'phones.state.connecting',
  connected: 'phones.state.connected',
  disconnected: 'phones.state.disconnected',
  failed: 'phones.state.failed',
  closed: 'phones.state.closed',
};
/** @type {Record<string, { label: string, title?: string, hint?: string, kind: string }>} */
const PATH_LABEL = {
  lan: { label: 'phones.path.lan', title: 'phones.path.lanTitle', kind: 'ok' },
  relay: { label: 'phones.path.relay', hint: 'phones.path.relayHint', kind: 'warn' },
  internet: { label: 'phones.path.internet', hint: 'phones.path.internetHint', kind: 'warn' },
  unknown: { label: 'phones.path.unknown', kind: '' },
};
const SILENCE_PEAK = 1e-4; // ~ -80 dBFS: real content is practically never this quiet
const SILENCE_AFTER_MS = 10_000;

// ---------------------------------------------------------------- state

/** @type {string | null} */
let roomCode = null;
/** @type {import('./signaling.js').Signaling | null} */
let signaling = null;
/** @type {Map<string, Listener>} */
const listeners = new Map();
let listenerCounter = 0;

/** @type {MediaStream | null} */
let captureStream = null;
/** @type {MediaStreamTrack | null} */
let audioTrack = null;

/** @type {AudioContext | null} */
let audioCtx = null;
/** @type {AnalyserNode | null} */
let analyser = null;
/** @type {MediaStreamAudioSourceNode | null} */
let meterSource = null;
/** @type {Float32Array | null} */
let meterBuf = null;
let lastSoundAt = 0;
let lastPeak = 0;
let meterLoopRunning = false;

/** @type {WakeLockSentinel | null} */
let wakeLock = null;

// ---------------------------------------------------------------- i18n

initPageI18n();
onLanguageChange(() => {
  if (roomCode) renderJoinLink(roomCode); // the QR link carries &lang=
  renderListeners();
});

// ---------------------------------------------------------------- browser check

if (!isDesktopChromeOrEdge() || !navigator.mediaDevices?.getDisplayMedia) {
  $('browser-warning').hidden = false;
} else if (!isWindows()) {
  $('os-warning').hidden = false;
}

// ---------------------------------------------------------------- room + signaling

$('create-room').addEventListener('click', createRoom);

async function createRoom() {
  const btn = /** @type {HTMLButtonElement} */ ($('create-room'));
  btn.disabled = true;
  setRoomStatus('room.status.creating');
  try {
    const res = await fetch('/api/rooms', { method: 'POST' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const code = normalizeRoomCode(body?.code);
    if (!isValidRoomCode(code)) throw new Error('Invalid room code from the server');
    openRoom(code);
  } catch (err) {
    console.error(err);
    setRoomStatus('room.status.createFailed', 'error');
    btn.disabled = false;
  }
}

/** @param {string} code */
function openRoom(code) {
  roomCode = code;
  $('room-code').textContent = code;
  renderJoinLink(code);
  $('room-empty').hidden = true;
  $('room-ready').hidden = false;
  renderListeners();
  connectSignaling(code);
}

/**
 * Join URL for phones. It carries the PC's language so the phone opens in the same one.
 * @param {string} code
 */
function joinUrl(code) {
  return `${location.origin}/join.html?room=${code}&lang=${getLanguage()}`;
}

/** @param {string} code */
function renderJoinLink(code) {
  const url = joinUrl(code);
  const link = /** @type {HTMLAnchorElement} */ ($('join-link'));
  link.href = url;
  link.textContent = `${location.host}/join.html?room=${code}`;
  renderQr($('qr'), url);
}

$('copy-link').addEventListener('click', async () => {
  if (!roomCode) return;
  try {
    await navigator.clipboard.writeText(joinUrl(roomCode));
    showToast('room.copied', undefined, 'ok');
  } catch {
    // Clipboard blocked: select the link text so Ctrl+C works.
    const range = document.createRange();
    range.selectNodeContents($('join-link'));
    const sel = getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }
});

/** @param {string} code */
function connectSignaling(code) {
  signaling?.close();
  setRoomStatus('room.status.connecting');
  signaling = createSignaling({
    url: roomSocketUrl(code, 'host'),
    onMessage,
    shouldReconnect: ({ code: closeCode }) =>
      closeCode !== CLOSE.HOST_TAKEN && closeCode !== CLOSE.NO_HOST && closeCode !== CLOSE.ROOM_FULL,
    onClose: ({ code: closeCode, willReconnect }) => {
      if (closeCode === CLOSE.HOST_TAKEN) {
        setRoomStatus('room.status.hostTaken', 'error');
      } else if (closeCode === CLOSE.NO_HOST || !willReconnect) {
        setRoomStatus('room.status.gone', 'error');
        closeAllListeners();
        roomCode = null;
        $('room-empty').hidden = false;
        $('room-ready').hidden = true;
        renderListeners();
        /** @type {HTMLButtonElement} */ ($('create-room')).disabled = false;
      } else {
        // Already-connected phones keep playing peer-to-peer; only new joins wait.
        setRoomStatus('room.status.reconnecting', 'warn');
      }
    },
  });
}

/** @param {any} msg */
function onMessage(msg) {
  switch (msg.type) {
    case 'welcome':
      // After a reconnect every listener got "host-left" and will rejoin with a new id,
      // so start from a clean slate.
      closeAllListeners();
      setRoomStatus('room.status.ready', 'ok');
      break;
    case 'peer-joined':
      if (typeof msg.id === 'string') addListener(msg.id);
      break;
    case 'peer-left':
      if (typeof msg.id === 'string') {
        const gone = listeners.get(msg.id);
        if (gone?.announced) showToast('toast.left', { name: displayName(gone) });
        removeListener(msg.id);
      }
      break;
    case 'signal':
      if (typeof msg.from === 'string' && msg.data && typeof msg.data === 'object') {
        handleSignal(msg.from, msg.data);
      }
      break;
    case 'error':
      console.warn('Server error:', msg.reason);
      break;
  }
}

/**
 * @param {string} to
 * @param {object} data
 */
function sendSignal(to, data) {
  signaling?.send({ type: 'signal', to, data });
}

// ---------------------------------------------------------------- peer connections

/**
 * @param {string} id
 * @returns {Listener}
 */
function addListener(id) {
  removeListener(id);
  const pc = new RTCPeerConnection(RTC_CONFIG);
  // A send-only audio transceiver exists from the start, even before sharing begins.
  // Starting/re-starting the capture then just swaps the track with replaceTrack(),
  // which needs no renegotiation (same codec, same SDP), so phones that joined before
  // sharing started get audio without a new offer/answer round.
  const transceiver = pc.addTransceiver('audio', { direction: 'sendonly' });

  /** @type {Listener} */
  const l = {
    id,
    index: ++listenerCounter,
    name: '',
    channel: 'both',
    pc,
    sender: transceiver.sender,
    queue: Promise.resolve(),
    pair: null,
    restarting: false,
    announced: false,
  };
  listeners.set(id, l);

  pc.onicecandidate = (e) => sendSignal(id, { kind: 'ice', candidate: candidateToJSON(e.candidate) });
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' && !l.restarting) {
      // Try an ICE restart once per failure (e.g. Wi-Fi roaming). Host always offers.
      l.restarting = true;
      enqueue(l, () => sendOffer(l, true));
    }
    if (pc.connectionState === 'connected') l.restarting = false;
    if (pc.connectionState === 'connected' && !l.announced) {
      l.announced = true;
      showToast('toast.joined', { name: displayName(l) }, 'ok');
    }
    renderListeners();
    if (pc.connectionState === 'connected') void updateStats(l);
  };

  enqueue(l, async () => {
    if (audioTrack) await l.sender.replaceTrack(audioTrack);
    await sendOffer(l, false);
  });
  renderListeners();
  return l;
}

/**
 * Run signaling work for one listener strictly in order (offer → answer → ICE).
 * @param {Listener} l
 * @param {() => Promise<void>} task
 */
function enqueue(l, task) {
  l.queue = l.queue.then(task).catch((err) => console.error(`[${l.id}]`, err));
}

/**
 * @param {Listener} l
 * @param {boolean} iceRestart
 */
async function sendOffer(l, iceRestart) {
  if (l.pc.signalingState === 'closed') return;
  const offer = await l.pc.createOffer({ iceRestart });
  await setLocalMunged(l.pc, offer);
  sendSignal(l.id, { kind: 'offer', sdp: l.pc.localDescription?.sdp });
}

/**
 * @param {string} from
 * @param {any} data
 */
function handleSignal(from, data) {
  // A hello may arrive before peer-joined; treat that id as a new listener. Other
  // messages from unknown ids are stale (peer already left) and are ignored.
  let l = listeners.get(from);
  if (!l) {
    if (data.kind !== 'hello') return;
    l = addListener(from);
  }
  switch (data.kind) {
    case 'hello':
      l.name = typeof data.name === 'string' ? data.name.trim().slice(0, 40) : '';
      l.channel = data.channel === 'left' || data.channel === 'right' ? data.channel : 'both';
      renderListeners();
      break;
    case 'answer':
      enqueue(l, async () => {
        if (l.pc.signalingState !== 'have-local-offer' || typeof data.sdp !== 'string') return;
        // Munging the remote answer is what makes *our* encoder send stereo at 256 kbps:
        // the receiver's fmtp tells the sender how to encode.
        await l.pc.setRemoteDescription({ type: 'answer', sdp: mungeOpusStereo(data.sdp) });
      });
      break;
    case 'ice':
      enqueue(l, async () => {
        if (!data.candidate || l.pc.signalingState === 'closed') return;
        try {
          await l.pc.addIceCandidate(data.candidate);
        } catch (err) {
          console.warn('addIceCandidate failed', err);
        }
      });
      break;
  }
}

/** @param {string} id */
function removeListener(id) {
  const l = listeners.get(id);
  if (!l) return;
  listeners.delete(id);
  l.pc.onconnectionstatechange = null;
  l.pc.onicecandidate = null;
  l.pc.close();
  renderListeners();
}

function closeAllListeners() {
  for (const id of [...listeners.keys()]) removeListener(id);
}

/** @param {MediaStreamTrack | null} track */
function setTrackOnAllSenders(track) {
  for (const l of listeners.values()) {
    if (l.pc.signalingState === 'closed') continue;
    l.sender.replaceTrack(track).catch((err) => console.error('replaceTrack failed', err));
  }
}

// ---------------------------------------------------------------- stats (UI timer only)

/** @param {Listener} l */
async function updateStats(l) {
  if (l.pc.connectionState === 'closed') return;
  try {
    const report = await l.pc.getStats();
    l.pair = describeSelectedPair(report);
  } catch {
    l.pair = null;
  }
}

setInterval(async () => {
  await Promise.all([...listeners.values()].map(updateStats));
  renderListeners();
}, 3000);

// ---------------------------------------------------------------- capture

$('start-share').addEventListener('click', startShare);
$('retry-share').addEventListener('click', startShare);
$('reshare').addEventListener('click', startShare);
$('reshare-2').addEventListener('click', startShare);
$('stop-share').addEventListener('click', () => stopShare(true));

async function startShare() {
  // Create/resume the meter AudioContext synchronously inside the click (user gesture).
  ensureAudioContext();
  $('no-audio').hidden = true;
  $('share-error').hidden = true;
  $('share-ended').hidden = true;

  /** @type {MediaStream} */
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(
      /** @type {any} */ ({
        video: true, // a video track is mandatory by spec; it is stopped right away
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        systemAudio: 'include',
        windowAudio: 'system',
        restrictOwnAudio: true,
      }),
    );
  } catch (err) {
    const name = /** @type {any} */ (err)?.name;
    if (name === 'NotAllowedError' || name === 'AbortError') {
      showShareError('audio.error.cancelled');
    } else {
      console.error(err);
      showShareError('audio.error.failed');
    }
    return;
  }

  // Only the audio is needed; stopping the video track removes its capture cost.
  for (const v of stream.getVideoTracks()) v.stop();
  const track = stream.getAudioTracks()[0];
  if (!track) {
    for (const t of stream.getTracks()) t.stop();
    $('no-audio').hidden = false;
    if (!audioTrack) showIdle();
    return;
  }

  track.contentHint = 'music';
  const previous = audioTrack;
  const previousStream = captureStream;
  audioTrack = track;
  captureStream = stream;
  track.addEventListener('ended', () => {
    // Fired when the user clicks Chrome's "Stop sharing" bar or the source disappears.
    if (audioTrack === track) stopShare(false);
  });
  track.addEventListener('mute', () => console.info('capture track muted'));
  track.addEventListener('unmute', () => console.info('capture track unmuted'));
  console.info('capture settings', track.getSettings());

  setTrackOnAllSenders(track);
  if (previous) previous.stop();
  previousStream?.getTracks().forEach((t) => t !== track && t.stop());

  startMeter(track);
  void requestWakeLock();
  $('share-idle').hidden = true;
  $('share-active').hidden = false;
  $('silence-warning').hidden = true;
  renderStepper();
}

/** @param {boolean} byUser */
function stopShare(byUser) {
  const track = audioTrack;
  audioTrack = null;
  captureStream = null;
  setTrackOnAllSenders(null);
  track?.stop();
  stopMeter();
  void wakeLock?.release().catch(() => {});
  wakeLock = null;
  showIdle();
  $('share-ended').hidden = byUser;
}

function showIdle() {
  $('share-idle').hidden = false;
  $('share-active').hidden = true;
  $('silence-warning').hidden = true;
  renderStepper();
}

/** @param {string} key i18n key */
function showShareError(key) {
  const el = $('share-error');
  setI18n(el, key);
  el.hidden = false;
}

// ---------------------------------------------------------------- level meter + silence watchdog

function ensureAudioContext() {
  if (!audioCtx) {
    audioCtx = new AudioContext({ latencyHint: 'playback' });
  }
  if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
  return audioCtx;
}

/** @param {MediaStreamTrack} track */
function startMeter(track) {
  const ctx = ensureAudioContext();
  meterSource?.disconnect();
  meterSource = ctx.createMediaStreamSource(new MediaStream([track]));
  if (!analyser) {
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    meterBuf = new Float32Array(analyser.fftSize);
  }
  // Deliberately NOT connected to ctx.destination: that would play the film audio on
  // the PC (and could loop back into the capture). AnalyserNode is pulled anyway.
  meterSource.connect(analyser);
  lastSoundAt = performance.now();
  if (!meterLoopRunning) {
    meterLoopRunning = true;
    requestAnimationFrame(drawMeter);
  }
}

function stopMeter() {
  meterSource?.disconnect();
  meterSource = null;
  lastPeak = 0;
  $('meter-bar').style.transform = 'scaleX(1)';
}

/** @returns {number} peak absolute sample value of the latest analyser window */
function readPeak() {
  if (!analyser || !meterBuf || !meterSource) return 0;
  analyser.getFloatTimeDomainData(/** @type {Float32Array<ArrayBuffer>} */ (meterBuf));
  let peak = 0;
  for (let i = 0; i < meterBuf.length; i++) {
    const v = Math.abs(meterBuf[i]);
    if (v > peak) peak = v;
  }
  return peak;
}

function drawMeter() {
  if (!meterSource) {
    meterLoopRunning = false;
    return;
  }
  const peak = readPeak();
  lastPeak = Math.max(peak, lastPeak * 0.85);
  // dB scale from -60 dBFS to 0 dBFS.
  const db = 20 * Math.log10(Math.max(lastPeak, 1e-6));
  const level = Math.min(1, Math.max(0, (db + 60) / 60));
  // #meter-bar is a mask over the unlit part of a fixed green→red track.
  $('meter-bar').style.transform = `scaleX(${(1 - level).toFixed(3)})`;
  requestAnimationFrame(drawMeter);
}

// Watchdog on a UI timer. In a background tab it may only tick once a minute, which is fine:
// it compares wall-clock time, and the audio itself never depends on this timer.
setInterval(() => {
  if (!audioTrack || !meterSource) return;
  const now = performance.now();
  if (readPeak() > SILENCE_PEAK) lastSoundAt = now;
  $('silence-warning').hidden = now - lastSoundAt < SILENCE_AFTER_MS;
}, 500);

// ---------------------------------------------------------------- wake lock (keeps the HDMI audio endpoint alive)

async function requestWakeLock() {
  if (!audioTrack || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  if (wakeLock && !wakeLock.released) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    wakeLock = null;
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void requestWakeLock();
});

window.addEventListener('beforeunload', (e) => {
  if (audioTrack || listeners.size > 0) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---------------------------------------------------------------- rendering

/**
 * @param {string} key i18n key
 * @param {'ok' | 'warn' | 'error' | ''} [kind]
 */
function setRoomStatus(key, kind = '') {
  const el = $('room-status');
  setI18n(el, key);
  el.dataset.kind = kind;
}

/** @param {Listener} l */
function displayName(l) {
  return l.name || t('phones.defaultName', { n: l.index });
}

function renderListeners() {
  const ul = $('listeners');
  const tpl = /** @type {HTMLTemplateElement} */ ($('listener-template'));
  ul.replaceChildren();
  let connected = 0;
  for (const l of listeners.values()) {
    const state = l.pc.connectionState;
    if (state === 'connected') connected++;

    const li = /** @type {HTMLElement} */ (/** @type {Element} */ (tpl.content.firstElementChild).cloneNode(true));
    li.dataset.state = state;
    /** @param {string} sel */
    const q = (sel) => /** @type {HTMLElement} */ (li.querySelector(sel));

    q('.listener-name').textContent = displayName(l);
    q('.listener-state').textContent = t(STATE_LABEL[state] ?? 'phones.state.connecting');

    const chan = q('.chan-badge');
    chan.textContent = t(CHANNEL_SHORT[l.channel]);
    chan.dataset.channel = l.channel;
    chan.title = t(CHANNEL_LONG[l.channel]);
    chan.setAttribute('aria-label', t(CHANNEL_LONG[l.channel]));

    if (state === 'connected' && l.pair) {
      const info = PATH_LABEL[l.pair.path] ?? PATH_LABEL.unknown;
      const types = `${l.pair.localType}/${l.pair.remoteType}`;
      const badge = q('.path-badge');
      badge.hidden = false;
      badge.textContent = t(info.label);
      badge.dataset.kind = info.kind;
      badge.title = info.title ? `${t(info.title)} (${types})` : types;
      if (l.pair.rttMs != null) q('.listener-rtt').textContent = t('phones.rtt', { ms: l.pair.rttMs });
      if (info.hint) {
        const hint = q('.listener-hint');
        hint.hidden = false;
        hint.textContent = t(info.hint);
      }
    }
    ul.append(li);
  }
  const count = $('phone-count');
  count.textContent = String(connected);
  count.dataset.count = String(connected);
  count.title = t('phones.count', { count: connected });
  count.setAttribute('aria-label', t('phones.count', { count: connected }));
  const empty = $('no-phones');
  empty.hidden = listeners.size > 0;
  setI18n(empty, roomCode ? 'phones.empty' : 'phones.waitingRoom');
  renderStepper();
}

/** Progress stepper: 1 room → 2 phones → 3 sound. Each step is done independently. */
function renderStepper() {
  const connected = [...listeners.values()].some((l) => l.pc.connectionState === 'connected');
  /** @type {Array<[string, boolean]>} */
  const steps = [
    ['room', !!roomCode],
    ['phones', connected],
    ['share', !!audioTrack],
  ];
  const currentStep = steps.find(([, done]) => !done)?.[0];
  for (const [name, done] of steps) {
    const li = /** @type {HTMLElement | null} */ (document.querySelector(`#stepper [data-step="${name}"]`));
    if (!li) continue;
    li.dataset.state = done ? 'done' : name === currentStep ? 'current' : 'todo';
    if (name === currentStep) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
  }
}

/**
 * Short-lived notification. The text is stored as a key so it follows language changes.
 * @param {string} key
 * @param {Record<string, unknown>} [params]
 * @param {'ok' | 'warn' | ''} [kind]
 */
function showToast(key, params, kind = '') {
  const box = $('toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.dataset.kind = kind;
  setI18n(el, key, params);
  box.append(el);
  while (box.childElementCount > 3) box.firstElementChild?.remove();
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 300);
  }, 3500);
}

/**
 * Draw a QR code as SVG (no inline styles, CSP-friendly).
 * @param {HTMLElement} container
 * @param {string} text
 */
function renderQr(container, text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  const size = n + quiet * 2;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
  }
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('width', String(size));
  bg.setAttribute('height', String(size));
  bg.setAttribute('fill', '#fff');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000');
  svg.append(bg, path);
  container.replaceChildren(svg);
}
