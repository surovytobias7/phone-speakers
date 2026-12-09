// PC side: create a room, capture system audio and send it to every phone over WebRTC.
import { createSignaling, roomSocketUrl, getSessionId, hostCloseAction, backoffDelay } from './signaling.js';
import {
  RTC_CONFIG,
  mungeOpusStereo,
  describeSelectedPair,
  candidateToJSON,
  setLocalMunged,
  sdpSessionId,
} from './rtc.js';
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
 *   session: string | null,
 *   restartAttempts: number,
 *   recoveryTimer: ReturnType<typeof setTimeout> | null,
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
/** ICE restarts tried for a failed connection before it is replaced by a new one. */
const MAX_ICE_RESTARTS = 3;
/** An ICE restart that has not reached 'connected' after this long counts as failed. */
const RESTART_TIMEOUT_MS = 10_000;
/** sessionStorage: { code, token } of this tab's room, so a reload can reclaim it. */
const ROOM_STORE_KEY = 'phone-speakers:host-room';

// ---------------------------------------------------------------- state

/** @type {string | null} */
let roomCode = null;
/** Set while re-opening a room saved in sessionStorage; cleared by the first welcome. */
let reclaiming = false;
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
    if (res.status === 429) {
      setRoomStatus('room.status.rateLimited', 'error');
      btn.disabled = false;
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const code = normalizeRoomCode(body?.code);
    if (!isValidRoomCode(code)) throw new Error('Invalid room code from the server');
    if (typeof body?.hostToken !== 'string' || !body.hostToken) throw new Error('No host token from the server');
    saveRoom(code, body.hostToken);
    openRoom(code, body.hostToken);
  } catch (err) {
    console.error(err);
    setRoomStatus('room.status.createFailed', 'error');
    btn.disabled = false;
  }
}

/**
 * @param {string} code
 * @param {string} token
 */
function saveRoom(code, token) {
  try {
    sessionStorage.setItem(ROOM_STORE_KEY, JSON.stringify({ code, token }));
  } catch {
    /* storage blocked: a reload then creates a new room */
  }
}

function forgetRoom() {
  try {
    sessionStorage.removeItem(ROOM_STORE_KEY);
  } catch {
    /* ignore */
  }
}

/** @returns {{ code: string, token: string } | null} */
function loadSavedRoom() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(ROOM_STORE_KEY) ?? 'null');
    const code = normalizeRoomCode(saved?.code);
    if (isValidRoomCode(code) && typeof saved?.token === 'string' && saved.token) return { code, token: saved.token };
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * @param {string} code
 * @param {string} token
 */
function openRoom(code, token) {
  roomCode = code;
  $('room-code').textContent = code;
  renderJoinLink(code);
  $('room-empty').hidden = true;
  $('room-ready').hidden = false;
  renderListeners();
  connectSignaling(code, token);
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

/**
 * @param {string} code
 * @param {string} token
 */
function connectSignaling(code, token) {
  signaling?.close();
  setRoomStatus('room.status.connecting');
  signaling = createSignaling({
    url: roomSocketUrl(code, 'host', { sid: getSessionId('host'), token }),
    onMessage,
    shouldReconnect: (ev) => hostCloseAction(ev) === 'retry',
    onClose: (ev) => {
      const action = hostCloseAction(ev);
      if (action === 'replaced') {
        // Another tab with this room's token (e.g. a duplicated tab) is the host now.
        setRoomStatus('room.status.hostTaken', 'error');
        closeAllListeners();
      } else if (action === 'gone') {
        forgetRoom();
        if (reclaiming) {
          // The room saved before a reload expired meanwhile: start a fresh one.
          reclaiming = false;
          resetRoomUi();
          void createRoom();
          return;
        }
        setRoomStatus('room.status.gone', 'error');
        resetRoomUi();
      } else {
        // WebRTC connections do not depend on this socket: connected phones keep playing,
        // and the server keeps us (and them) in the room for a grace period while we reconnect.
        setRoomStatus('room.status.reconnecting', 'warn');
      }
    },
  });
}

function resetRoomUi() {
  closeAllListeners();
  roomCode = null;
  $('room-empty').hidden = false;
  $('room-ready').hidden = true;
  renderListeners();
  /** @type {HTMLButtonElement} */ ($('create-room')).disabled = false;
}

/** @param {any} msg */
function onMessage(msg) {
  switch (msg.type) {
    case 'welcome':
      // Phones keep their ids across reconnects (sid), so existing peer connections stay.
      // `peers` lists every phone the room still counts; anyone else left while we were
      // away (its peer-left could not reach us), so drop it.
      reclaiming = false;
      if (Array.isArray(msg.peers)) {
        const present = new Set(msg.peers);
        for (const id of [...listeners.keys()]) if (!present.has(id)) removeListener(id);
      }
      setRoomStatus('room.status.ready', 'ok');
      break;
    case 'peer-joined':
      if (typeof msg.id === 'string') ensureListener(msg.id);
      break;
    case 'peer-left':
      // Only sent after the phone's grace period: it really is gone.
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
 * A phone (re)joined the signaling room. Its id is stable across reconnects, so a working
 * connection is kept; only a missing or dead one is (re)created.
 * @param {string} id
 */
function ensureListener(id) {
  const l = listeners.get(id);
  if (!l) {
    addListener(id);
    return;
  }
  const state = l.pc.connectionState;
  if (state === 'failed' || state === 'closed') {
    replacePc(l);
  } else if (l.pc.signalingState === 'have-local-offer') {
    // Our offer may have been lost with the phone's previous socket: send it again.
    enqueue(l, async () => {
      if (l.pc.signalingState === 'have-local-offer' && l.pc.localDescription) {
        sendSignal(l.id, { kind: 'offer', sdp: l.pc.localDescription.sdp });
      }
    });
  }
}

/**
 * Replace a listener's peer connection with a fresh one (new offer), keeping its card.
 * @param {Listener} l
 */
function replacePc(l) {
  if (listeners.get(l.id) !== l) return;
  addListener(l.id, l);
}

/**
 * @param {string} id
 * @param {Listener} [prev] listener whose name, channel and card are carried over
 * @returns {Listener}
 */
function addListener(id, prev) {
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
    index: prev?.index ?? ++listenerCounter,
    name: prev?.name ?? '',
    channel: prev?.channel ?? 'both',
    pc,
    sender: transceiver.sender,
    queue: Promise.resolve(),
    pair: null,
    session: null,
    restartAttempts: 0,
    recoveryTimer: null,
    announced: prev?.announced ?? false,
  };
  listeners.set(id, l);

  pc.onicecandidate = (e) => sendSignal(id, { kind: 'ice', candidate: candidateToJSON(e.candidate) });
  pc.onconnectionstatechange = () => {
    if (listeners.get(id) !== l) return;
    const state = pc.connectionState;
    if (state === 'closed') {
      removeListener(id);
      return;
    }
    if (state === 'failed') recover(l);
    if (state === 'connected') {
      l.restartAttempts = 0;
      clearRecovery(l);
      if (!l.announced) {
        l.announced = true;
        showToast('toast.joined', { name: displayName(l) }, 'ok');
      }
    }
    renderListeners();
    if (state === 'connected') void updateStats(l);
  };

  enqueue(l, async () => {
    if (audioTrack) await l.sender.replaceTrack(audioTrack);
    await sendOffer(l, false);
  });
  renderListeners();
  return l;
}

/**
 * A connection failed (or an ICE restart did not get it back in time): try an ICE restart,
 * up to MAX_ICE_RESTARTS times with backoff, then replace the connection. The host always offers.
 * @param {Listener} l
 */
function recover(l) {
  clearRecovery(l);
  if (l.restartAttempts >= MAX_ICE_RESTARTS) {
    replacePc(l);
    return;
  }
  const delay = l.restartAttempts === 0 ? 0 : backoffDelay(l.restartAttempts - 1);
  l.recoveryTimer = setTimeout(() => {
    l.recoveryTimer = null;
    if (listeners.get(l.id) !== l || l.pc.connectionState === 'connected') return;
    l.restartAttempts++;
    enqueue(l, () => sendOffer(l, true));
    // A restart that fails again re-enters recover() via 'failed'; this catches one that
    // never gets an answer (e.g. the phone's socket is down).
    l.recoveryTimer = setTimeout(() => {
      l.recoveryTimer = null;
      if (listeners.get(l.id) === l && l.pc.connectionState !== 'connected') recover(l);
    }, RESTART_TIMEOUT_MS);
  }, delay);
}

/** @param {Listener} l */
function clearRecovery(l) {
  if (l.recoveryTimer !== null) clearTimeout(l.recoveryTimer);
  l.recoveryTimer = null;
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
  l.session = sdpSessionId(l.pc.localDescription?.sdp);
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
      {
        // `session` is the connection the phone currently uses (null: none). If it is not
        // ours although the phone already answered our offer, the phone lost our connection
        // (e.g. page reload with the same sid): start a new one.
        const theirs = typeof data.session === 'string' ? data.session : null;
        const cur = l;
        enqueue(cur, async () => {
          if (listeners.get(cur.id) !== cur || !cur.session) return;
          if (cur.pc.signalingState === 'stable' && theirs !== cur.session) replacePc(cur);
        });
      }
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
  clearRecovery(l);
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

// ---------------------------------------------------------------- reclaim after reload

// A reload in the same tab takes the room back (phones keep their code); if the room is
// gone by now, a new one is created instead (see connectSignaling).
{
  const saved = loadSavedRoom();
  if (saved) {
    reclaiming = true;
    /** @type {HTMLButtonElement} */ ($('create-room')).disabled = true;
    openRoom(saved.code, saved.token);
  }
}
