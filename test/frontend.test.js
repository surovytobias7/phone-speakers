import { describe, it, expect } from 'vitest';
import { mungeOpusStereo, OPUS_PARAMS, describeSelectedPair, isPrivateAddress, sdpSessionId } from '../public/js/rtc.js';
import { normalizeRoomCode, isValidRoomCode, ROOM_CODE_ALPHABET } from '../public/js/room-code.js';
import {
  backoffDelay,
  roomSocketUrl,
  isValidSid,
  randomSid,
  getSessionId,
  listenerCloseAction,
  hostCloseAction,
  HOST_WAIT_MAX_MS,
} from '../public/js/signaling.js';
import { isMobileDevice, isDesktopChromeOrEdge } from '../public/js/device.js';

const CHROME_OFFER = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'a=msid-semantic: WMS',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111 63 9 0 8 13 110 126',
  'c=IN IP4 0.0.0.0',
  'a=rtcp:9 IN IP4 0.0.0.0',
  'a=mid:0',
  'a=sendonly',
  'a=rtpmap:111 opus/48000/2',
  'a=rtcp-fb:111 transport-cc',
  'a=fmtp:111 minptime=10;useinbandfec=1',
  'a=rtpmap:63 red/48000/2',
  'a=fmtp:63 111/111',
  'a=rtpmap:9 G722/8000',
  'a=rtpmap:0 PCMU/8000',
  'a=rtpmap:8 PCMA/8000',
  'a=rtpmap:13 CN/8000',
  'a=rtpmap:110 telephone-event/48000',
  'a=rtpmap:126 telephone-event/8000',
  '',
].join('\r\n');

/** @param {string} sdp @param {string} pt */
const fmtpLines = (sdp, pt) => sdp.split(/\r?\n/).filter((l) => l.startsWith(`a=fmtp:${pt} `));

describe('mungeOpusStereo', () => {
  it('adds the stereo / bitrate parameters to the Opus fmtp line', () => {
    const out = mungeOpusStereo(CHROME_OFFER);
    const [line] = fmtpLines(out, '111');
    expect(line).toBe('a=fmtp:111 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=256000');
  });

  it('preserves existing fmtp params and their order', () => {
    const out = mungeOpusStereo(CHROME_OFFER);
    const [line] = fmtpLines(out, '111');
    expect(line.startsWith('a=fmtp:111 minptime=10;useinbandfec=1;')).toBe(true);
  });

  it('overwrites conflicting values instead of duplicating keys', () => {
    const sdp = CHROME_OFFER.replace('a=fmtp:111 minptime=10;useinbandfec=1', 'a=fmtp:111 stereo=0; maxaveragebitrate=32000;minptime=10');
    const [line] = fmtpLines(mungeOpusStereo(sdp), '111');
    expect(line).toBe('a=fmtp:111 stereo=1;maxaveragebitrate=256000;minptime=10;sprop-stereo=1;useinbandfec=1');
  });

  it('is idempotent (no duplication when applied twice)', () => {
    const once = mungeOpusStereo(CHROME_OFFER);
    const twice = mungeOpusStereo(once);
    expect(twice).toBe(once);
    const [line] = fmtpLines(twice, '111');
    for (const key of Object.keys(OPUS_PARAMS)) {
      expect(line.split(/[ ;]/).filter((p) => p.startsWith(`${key}=`))).toHaveLength(1);
    }
  });

  it('touches only the Opus payload type', () => {
    const out = mungeOpusStereo(CHROME_OFFER);
    const before = CHROME_OFFER.split('\r\n');
    const after = out.split('\r\n');
    expect(after).toHaveLength(before.length);
    const changed = after.filter((l, i) => l !== before[i]);
    expect(changed).toHaveLength(1);
    expect(changed[0].startsWith('a=fmtp:111 ')).toBe(true);
    expect(fmtpLines(out, '63')).toEqual(['a=fmtp:63 111/111']);
  });

  it('inserts an fmtp line after the rtpmap when Opus has none', () => {
    const sdp = CHROME_OFFER.replace('a=fmtp:111 minptime=10;useinbandfec=1\r\n', '');
    const lines = mungeOpusStereo(sdp).split('\r\n');
    const i = lines.indexOf('a=rtpmap:111 opus/48000/2');
    expect(lines[i + 1]).toBe('a=fmtp:111 stereo=1;sprop-stereo=1;maxaveragebitrate=256000;useinbandfec=1');
    expect(lines.filter((l) => l.startsWith('a=fmtp:111'))).toHaveLength(1);
  });

  it('handles a non-default Opus payload type and leaves other sections alone', () => {
    const sdp = [
      'v=0',
      'm=audio 9 UDP/TLS/RTP/SAVPF 109 101',
      'a=rtpmap:109 opus/48000/2',
      'a=fmtp:109 maxplaybackrate=48000',
      'a=rtpmap:101 telephone-event/8000',
      'a=fmtp:101 0-15',
      'm=video 9 UDP/TLS/RTP/SAVPF 111',
      'a=rtpmap:111 VP8/90000',
      'a=fmtp:111 x-google-start-bitrate=1000',
      '',
    ].join('\n');
    const out = mungeOpusStereo(sdp);
    expect(out.includes('\r')).toBe(false); // LF preserved
    expect(fmtpLines(out, '109')).toEqual([
      'a=fmtp:109 maxplaybackrate=48000;stereo=1;sprop-stereo=1;maxaveragebitrate=256000;useinbandfec=1',
    ]);
    expect(fmtpLines(out, '101')).toEqual(['a=fmtp:101 0-15']);
    // PT 111 is VP8 in the video section and must not be touched.
    expect(fmtpLines(out, '111')).toEqual(['a=fmtp:111 x-google-start-bitrate=1000']);
  });

  it('returns input unchanged when there is no Opus', () => {
    const sdp = 'v=0\r\nm=audio 9 RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\n';
    expect(mungeOpusStereo(sdp)).toBe(sdp);
    expect(mungeOpusStereo('')).toBe('');
  });
});

describe('room codes', () => {
  it('normalises case, whitespace and separators', () => {
    expect(normalizeRoomCode(' k7qf ')).toBe('K7QF');
    expect(normalizeRoomCode('k7-q f')).toBe('K7QF');
    expect(normalizeRoomCode('K7QFXYZ')).toBe('K7QF');
  });

  it('extracts the code from a pasted join URL', () => {
    expect(normalizeRoomCode('https://speakers.surovytobias.com/join.html?room=k7qf')).toBe('K7QF');
    expect(normalizeRoomCode('/join.html?x=1&room=ab23#top')).toBe('AB23');
  });

  it('handles non-strings', () => {
    expect(normalizeRoomCode(undefined)).toBe('');
    expect(normalizeRoomCode(42)).toBe('');
  });

  it('validates against the alphabet and length', () => {
    expect(isValidRoomCode('K7QF')).toBe(true);
    expect(isValidRoomCode('ABCD')).toBe(true);
    expect(isValidRoomCode('k7qf')).toBe(false); // not normalised
    expect(isValidRoomCode('K7Q')).toBe(false);
    expect(isValidRoomCode('K7QFF')).toBe(false);
    expect(isValidRoomCode('K0QF')).toBe(false); // 0 excluded
    expect(isValidRoomCode('KOQF')).toBe(false); // O excluded
    expect(isValidRoomCode('K1QF')).toBe(false); // 1 excluded
    expect(isValidRoomCode('KIQF')).toBe(false); // I excluded
    expect(isValidRoomCode(null)).toBe(false);
    expect(ROOM_CODE_ALPHABET).toHaveLength(32);
  });
});

describe('describeSelectedPair', () => {
  const stats = (local, remote, extra = {}) =>
    new Map([
      ['T1', { id: 'T1', type: 'transport', selectedCandidatePairId: 'P1' }],
      ['P1', { id: 'P1', type: 'candidate-pair', localCandidateId: 'L', remoteCandidateId: 'R', currentRoundTripTime: 0.004, ...extra }],
      ['L', { id: 'L', type: 'local-candidate', protocol: 'udp', ...local }],
      ['R', { id: 'R', type: 'remote-candidate', protocol: 'udp', ...remote }],
    ]);

  it('reports host/host as LAN', () => {
    const info = describeSelectedPair(stats({ candidateType: 'host', address: '192.168.1.10' }, { candidateType: 'host', address: 'abc.local' }));
    expect(info).toMatchObject({ localType: 'host', remoteType: 'host', path: 'lan', rttMs: 4 });
  });

  it('reports relay', () => {
    expect(describeSelectedPair(stats({ candidateType: 'relay' }, { candidateType: 'host' }))?.path).toBe('relay');
  });

  it('reports srflx with public addresses as internet', () => {
    const info = describeSelectedPair(stats({ candidateType: 'srflx', address: '84.16.1.2' }, { candidateType: 'srflx', address: '91.2.3.4' }));
    expect(info?.path).toBe('internet');
  });

  it('treats prflx between private addresses as LAN', () => {
    const info = describeSelectedPair(stats({ candidateType: 'host', address: '10.0.0.5' }, { candidateType: 'prflx', address: '10.0.0.7' }));
    expect(info?.path).toBe('lan');
  });

  it('returns null without a selected pair', () => {
    expect(describeSelectedPair(new Map())).toBeNull();
  });
});

describe('misc helpers', () => {
  it('isPrivateAddress', () => {
    expect(isPrivateAddress('192.168.0.1')).toBe(true);
    expect(isPrivateAddress('172.20.1.1')).toBe(true);
    expect(isPrivateAddress('172.32.1.1')).toBe(false);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(isPrivateAddress('fd12:3456::1')).toBe(true);
    expect(isPrivateAddress('2a00:1450::1')).toBe(false);
    expect(isPrivateAddress(undefined)).toBe(false);
  });

  it('backoffDelay grows and is capped', () => {
    expect(backoffDelay(0, () => 0.5)).toBe(1000);
    expect(backoffDelay(3, () => 0.5)).toBe(8000);
    expect(backoffDelay(20, () => 0.5)).toBe(15000);
  });

  it('roomSocketUrl', () => {
    expect(roomSocketUrl('K7QF', 'host', {}, { protocol: 'https:', host: 'speakers.surovytobias.com' })).toBe(
      'wss://speakers.surovytobias.com/api/rooms/K7QF/ws?role=host',
    );
    expect(roomSocketUrl('K7QF', 'listener', { sid: 'abcd-EFGH_123' }, { protocol: 'http:', host: 'localhost:8787' })).toBe(
      'ws://localhost:8787/api/rooms/K7QF/ws?role=listener&sid=abcd-EFGH_123',
    );
    expect(
      roomSocketUrl('K7QF', 'host', { sid: 'abcdefgh', token: 'tok-_123' }, { protocol: 'https:', host: 'x.example' }),
    ).toBe('wss://x.example/api/rooms/K7QF/ws?role=host&sid=abcdefgh&token=tok-_123');
  });

  it('device detection', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    const edge = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0';
    const firefox = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0';
    expect(isMobileDevice(iphone, 5, undefined)).toBe(true);
    expect(isMobileDevice(ipad, 5, undefined)).toBe(true);
    expect(isMobileDevice(edge, 0, false)).toBe(false);
    expect(isDesktopChromeOrEdge(edge)).toBe(true);
    expect(isDesktopChromeOrEdge(firefox)).toBe(false);
    expect(isDesktopChromeOrEdge(iphone)).toBe(false);
  });
});

describe('session ids', () => {
  it('randomSid is 16 base64url chars and valid', () => {
    const a = randomSid();
    expect(a).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(isValidSid(a)).toBe(true);
    expect(randomSid()).not.toBe(a);
    expect(randomSid((b) => b.fill(0xfb))).toBe('-_v7-_v7-_v7-_v7');
  });

  it('isValidSid matches the server rule (8-32 of [A-Za-z0-9_-])', () => {
    expect(isValidSid('abcdefgh')).toBe(true);
    expect(isValidSid('a'.repeat(32))).toBe(true);
    expect(isValidSid('abcdefg')).toBe(false);
    expect(isValidSid('a'.repeat(33))).toBe(false);
    expect(isValidSid('abc def!')).toBe(false);
    expect(isValidSid(null)).toBe(false);
  });

  it('getSessionId is stable per role and replaces invalid stored values', () => {
    const map = new Map();
    const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
    const host = getSessionId('host', storage);
    expect(getSessionId('host', storage)).toBe(host);
    const listener = getSessionId('listener', storage);
    expect(listener).not.toBe(host);
    map.set('phone-speakers:sid:listener', 'bad!');
    const fresh = getSessionId('listener', storage);
    expect(isValidSid(fresh)).toBe(true);
    expect(map.get('phone-speakers:sid:listener')).toBe(fresh);
  });

  it('getSessionId still works when storage is missing or throws', () => {
    expect(isValidSid(getSessionId('host', null))).toBe(true);
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(isValidSid(getSessionId('host', broken))).toBe(true);
  });
});

describe('close handling', () => {
  const now = 1_000_000;
  const st = (hostGoneSince = null) => ({ hostGoneSince, now });

  it('phone: stops for unknown-room, room-full, forbidden and replaced', () => {
    expect(listenerCloseAction({ code: 4004, reason: 'unknown-room' }, st())).toBe('ended');
    expect(listenerCloseAction({ code: 4004, reason: '', lastError: 'unknown-room' }, st())).toBe('ended');
    expect(listenerCloseAction({ code: 4029, reason: 'room-full' }, st())).toBe('room-full');
    expect(listenerCloseAction({ code: 4003, reason: 'forbidden' }, st())).toBe('ended');
    expect(listenerCloseAction({ code: 1000, reason: 'replaced' }, st())).toBe('replaced');
  });

  it('phone: waits for an absent host for at most 10 minutes', () => {
    expect(listenerCloseAction({ code: 4004, reason: 'no-host' }, st())).toBe('wait-host');
    expect(listenerCloseAction({ code: 4004, reason: 'no-host' }, st(now - HOST_WAIT_MAX_MS + 1))).toBe('wait-host');
    expect(listenerCloseAction({ code: 4004, reason: 'no-host' }, st(now - HOST_WAIT_MAX_MS))).toBe('gave-up');
    expect(HOST_WAIT_MAX_MS).toBe(10 * 60 * 1000);
  });

  it('phone: retries anything else (network loss, rate limit, server restart)', () => {
    expect(listenerCloseAction({ code: 1006, reason: '' }, st())).toBe('retry');
    expect(listenerCloseAction({ code: 1001, reason: '' }, st())).toBe('retry');
    expect(listenerCloseAction({ code: 1000, reason: 'bye' }, st())).toBe('retry');
  });

  it('PC: gives the room up on 4004/4003, stops when replaced, retries otherwise', () => {
    expect(hostCloseAction({ code: 4004, reason: 'unknown-room' })).toBe('gone');
    expect(hostCloseAction({ code: 4003, reason: 'forbidden' })).toBe('gone');
    expect(hostCloseAction({ code: 1000, reason: 'replaced' })).toBe('replaced');
    expect(hostCloseAction({ code: 1006, reason: '' })).toBe('retry');
  });
});

describe('sdpSessionId', () => {
  it('reads the session id from the o= line', () => {
    expect(sdpSessionId(CHROME_OFFER)).toBe('4611731400430051336');
    // An ICE-restart offer from the same connection only bumps the version.
    expect(sdpSessionId(CHROME_OFFER.replace(' 2 IN IP4', ' 3 IN IP4'))).toBe('4611731400430051336');
  });

  it('returns null without an o= line', () => {
    expect(sdpSessionId('v=0\r\ns=-\r\n')).toBeNull();
    expect(sdpSessionId(null)).toBeNull();
    expect(sdpSessionId(undefined)).toBeNull();
  });
});
