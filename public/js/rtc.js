// Shared WebRTC helpers. No DOM access at import time; the pure functions
// (mungeOpusStereo, describeSelectedPair, isPrivateAddress) are unit-tested in Node.

/** @type {RTCConfiguration} */
export const RTC_CONFIG = Object.freeze({
  iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
  bundlePolicy: 'max-bundle',
});

/** Opus fmtp parameters from docs/protocol.md (stereo, 256 kbps, in-band FEC). */
export const OPUS_PARAMS = Object.freeze({
  stereo: '1',
  'sprop-stereo': '1',
  maxaveragebitrate: '256000',
  useinbandfec: '1',
});

/**
 * Add/overwrite Opus fmtp parameters in an SDP blob ("SDP munging").
 *
 * - Works per m= section, because payload type numbers are scoped to a section.
 * - Only payload types whose rtpmap is `opus/48000[/2]` are touched; other codecs
 *   (red, CN, telephone-event, video…) are left byte-for-byte unchanged.
 * - Existing fmtp parameters are kept in their order; parameters from `params`
 *   overwrite an existing value of the same key (case-insensitive) or are appended.
 *   Running it twice gives the same result (idempotent, no duplicates).
 * - If an Opus payload type has no fmtp line, one is inserted right after its rtpmap.
 * - The original line separator (CRLF or LF) is preserved.
 *
 * @param {string} sdp
 * @param {Readonly<Record<string, string>>} [params]
 * @returns {string}
 */
export function mungeOpusStereo(sdp, params = OPUS_PARAMS) {
  if (typeof sdp !== 'string' || sdp === '') return sdp;
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  const trailing = sdp.endsWith(eol);
  const lines = sdp.split(/\r?\n/);
  if (trailing) lines.pop();

  /** @type {string[][]} */
  const sections = [[]];
  for (const line of lines) {
    if (line.startsWith('m=')) sections.push([]);
    sections[sections.length - 1].push(line);
  }

  const out = sections.flatMap((section) => mungeSection(section, params));
  return out.join(eol) + (trailing ? eol : '');
}

/**
 * @param {string[]} section
 * @param {Readonly<Record<string, string>>} params
 * @returns {string[]}
 */
function mungeSection(section, params) {
  /** @type {Set<string>} */
  const opusPts = new Set();
  for (const line of section) {
    const m = /^a=rtpmap:(\d+)\s+opus\/48000(?:\/\d+)?\s*$/i.exec(line);
    if (m) opusPts.add(m[1]);
  }
  if (opusPts.size === 0) return section;

  /** @type {Set<string>} */
  const hasFmtp = new Set();
  const result = section.map((line) => {
    const m = /^a=fmtp:(\d+)(?:\s+(.*))?$/.exec(line);
    if (!m || !opusPts.has(m[1])) return line;
    hasFmtp.add(m[1]);
    return `a=fmtp:${m[1]} ${mergeFmtp(m[2] ?? '', params)}`;
  });

  /** @type {string[]} */
  const withInserted = [];
  for (const line of result) {
    withInserted.push(line);
    const m = /^a=rtpmap:(\d+)\s/i.exec(line);
    if (m && opusPts.has(m[1]) && !hasFmtp.has(m[1])) {
      withInserted.push(`a=fmtp:${m[1]} ${mergeFmtp('', params)}`);
      hasFmtp.add(m[1]);
    }
  }
  return withInserted;
}

/**
 * Merge `key=value` pairs into an fmtp parameter string.
 * @param {string} existing e.g. "minptime=10;useinbandfec=1"
 * @param {Readonly<Record<string, string>>} params
 * @returns {string}
 */
function mergeFmtp(existing, params) {
  /** @type {Array<[string, string | null]>} */
  const entries = [];
  for (const part of existing.split(';')) {
    const p = part.trim();
    if (!p) continue;
    const eq = p.indexOf('=');
    entries.push(eq === -1 ? [p, null] : [p.slice(0, eq).trim(), p.slice(eq + 1).trim()]);
  }
  for (const [key, value] of Object.entries(params)) {
    const idx = entries.findIndex(([k]) => k.toLowerCase() === key.toLowerCase());
    if (idx === -1) entries.push([key, value]);
    else entries[idx] = [entries[idx][0], value];
  }
  // Drop later duplicates of the same key that may have been present in the input.
  const seen = new Set();
  return entries
    .filter(([k]) => {
      const lk = k.toLowerCase();
      if (seen.has(lk)) return false;
      seen.add(lk);
      return true;
    })
    .map(([k, v]) => (v === null ? k : `${k}=${v}`))
    .join(';');
}

/**
 * True for addresses that can only be on the local network: RFC1918, CGNAT is NOT
 * included (100.64/10 is the ISP side), link-local, IPv6 ULA/link-local, loopback
 * and mDNS `.local` names that browsers use to hide LAN IPs.
 * @param {string | undefined | null} address
 * @returns {boolean}
 */
export function isPrivateAddress(address) {
  if (!address) return false;
  const a = address.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (a.endsWith('.local')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (v4) {
    const [o1, o2] = [Number(v4[1]), Number(v4[2])];
    return (
      o1 === 10 ||
      o1 === 127 ||
      (o1 === 172 && o2 >= 16 && o2 <= 31) ||
      (o1 === 192 && o2 === 168) ||
      (o1 === 169 && o2 === 254)
    );
  }
  if (a.includes(':')) {
    return a === '::1' || /^f[cd][0-9a-f]{2}:/.test(a) || /^fe[89ab][0-9a-f]:/.test(a);
  }
  return false;
}

/**
 * @typedef {'lan' | 'internet' | 'relay' | 'unknown'} PathKind
 * @typedef {{
 *   localType: string,
 *   remoteType: string,
 *   protocol: string,
 *   path: PathKind,
 *   rttMs: number | null,
 * }} PairInfo
 */

/**
 * Inspect an RTCStatsReport (or any iterable/Map of stats objects) and describe the
 * currently selected ICE candidate pair. Returns null while no pair is selected.
 *
 * `path`:
 * - 'relay'    – a TURN relay is in use (audio leaves the LAN),
 * - 'lan'      – both candidates are host candidates, or both addresses are private,
 * - 'internet' – a server-reflexive / public address is involved (no LAN path found),
 * - 'unknown'  – e.g. a peer-reflexive candidate whose address the browser hides.
 *
 * @param {Iterable<any> | Map<string, any> | { forEach: Function }} report
 * @returns {PairInfo | null}
 */
export function describeSelectedPair(report) {
  /** @type {Map<string, any>} */
  const byId = new Map();
  if (report && typeof (/** @type {any} */ (report).forEach) === 'function') {
    /** @type {any} */ (report).forEach((/** @type {any} */ s) => {
      if (s && s.id) byId.set(s.id, s);
    });
  } else if (report) {
    for (const s of /** @type {Iterable<any>} */ (report)) if (s && s.id) byId.set(s.id, s);
  }

  let pair = null;
  for (const s of byId.values()) {
    if (s.type === 'transport' && s.selectedCandidatePairId) {
      pair = byId.get(s.selectedCandidatePairId) ?? null;
      if (pair) break;
    }
  }
  if (!pair) {
    for (const s of byId.values()) {
      if (s.type === 'candidate-pair' && (s.selected === true || (s.nominated && s.state === 'succeeded'))) {
        pair = s;
        break;
      }
    }
  }
  if (!pair) return null;

  const local = byId.get(pair.localCandidateId) ?? {};
  const remote = byId.get(pair.remoteCandidateId) ?? {};
  const localType = String(local.candidateType ?? '?');
  const remoteType = String(remote.candidateType ?? '?');
  const localAddr = local.address ?? local.ip;
  const remoteAddr = remote.address ?? remote.ip;

  /** @type {PathKind} */
  let path;
  if (localType === 'relay' || remoteType === 'relay') path = 'relay';
  else if (localType === 'host' && remoteType === 'host') path = 'lan';
  else if (isPrivateAddress(localAddr) && isPrivateAddress(remoteAddr)) path = 'lan';
  else if (localType === 'srflx' || remoteType === 'srflx') path = 'internet';
  else if ((localAddr && !isPrivateAddress(localAddr)) || (remoteAddr && !isPrivateAddress(remoteAddr))) path = 'internet';
  else path = 'unknown';

  const rtt = typeof pair.currentRoundTripTime === 'number' ? Math.round(pair.currentRoundTripTime * 1000) : null;
  return {
    localType,
    remoteType,
    protocol: String(local.protocol ?? pair.protocol ?? '?'),
    path,
    rttMs: rtt,
  };
}

/**
 * Serialise an RTCIceCandidate for the signaling channel.
 * @param {RTCIceCandidate | null} candidate
 * @returns {RTCIceCandidateInit | null}
 */
export function candidateToJSON(candidate) {
  if (!candidate) return null;
  return typeof candidate.toJSON === 'function'
    ? candidate.toJSON()
    : {
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
        usernameFragment: candidate.usernameFragment,
      };
}

/**
 * setLocalDescription with a munged SDP, falling back to the unmodified description if
 * the browser refuses the munged one (some browsers restrict local SDP munging).
 * @param {RTCPeerConnection} pc
 * @param {RTCSessionDescriptionInit} desc
 * @returns {Promise<void>}
 */
export async function setLocalMunged(pc, desc) {
  const munged = { type: desc.type, sdp: mungeOpusStereo(desc.sdp ?? '') };
  try {
    await pc.setLocalDescription(munged);
  } catch (err) {
    console.warn('Munged local SDP rejected, using the original one', err);
    await pc.setLocalDescription(desc);
  }
}

/**
 * Session id from an SDP's `o=` line. It is random per RTCPeerConnection and stays the same
 * for every later offer of that connection (renegotiation, ICE restart), so it tells a phone
 * whether an offer continues its current connection or comes from a new one on the PC.
 * @param {string | null | undefined} sdp
 * @returns {string | null}
 */
export function sdpSessionId(sdp) {
  if (typeof sdp !== 'string') return null;
  const m = /^o=\S+ (\S+) /m.exec(sdp);
  return m ? m[1] : null;
}
