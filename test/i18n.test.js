import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DICTIONARIES,
  LANGUAGES,
  DEFAULT_LANG,
  detectLanguage,
  normalizeLang,
  interpolate,
  translate,
  t,
  setLanguage,
  getLanguage,
  onLanguageChange,
} from '../public/js/i18n.js';
import { parseAttrSpec } from '../public/js/i18n-dom.js';

const en = DICTIONARIES.en;
const enKeys = Object.keys(en).sort();
const locales = /** @type {Array<keyof typeof DICTIONARIES>} */ (Object.keys(DICTIONARIES));

/** @param {string} s */
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
/** @param {string} s */
const tags = (s) => [...s.matchAll(/<\/?(\w+)>/g)].map((m) => m[0]);

/** @param {string} rel */
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('locale dictionaries', () => {
  it('offers en, sk, cs and de with native names', () => {
    expect(locales.sort()).toEqual(['cs', 'de', 'en', 'sk']);
    expect(LANGUAGES.map((l) => l.name)).toEqual(['English', 'Slovenčina', 'Čeština', 'Deutsch']);
    expect(DEFAULT_LANG).toBe('en');
  });

  it.each(locales)('%s has exactly the same keys as en', (lang) => {
    expect(Object.keys(DICTIONARIES[lang]).sort()).toEqual(enKeys);
  });

  it.each(locales)('%s has no empty or non-string values', (lang) => {
    for (const [key, value] of Object.entries(DICTIONARIES[lang])) {
      expect(typeof value, `${lang}:${key}`).toBe('string');
      expect(value.trim(), `${lang}:${key}`).not.toBe('');
    }
  });

  it.each(locales)('%s keeps every {param} placeholder from en', (lang) => {
    for (const key of enKeys) {
      expect(placeholders(DICTIONARIES[lang][key]), `${lang}:${key}`).toEqual(placeholders(en[key]));
    }
  });

  it.each(locales)('%s uses only <strong>/<em>/<b> markup, balanced', (lang) => {
    for (const [key, value] of Object.entries(DICTIONARIES[lang])) {
      for (const tag of tags(value)) expect(tag, `${lang}:${key}`).toMatch(/^<\/?(strong|em|b)>$/);
      const opens = tags(value).filter((x) => !x.startsWith('</')).length;
      const closes = tags(value).filter((x) => x.startsWith('</')).length;
      expect(opens, `${lang}:${key}`).toBe(closes);
    }
  });
});

describe('normalizeLang', () => {
  it('maps BCP 47 tags to supported languages', () => {
    expect(normalizeLang('sk-SK')).toBe('sk');
    expect(normalizeLang('de_AT')).toBe('de');
    expect(normalizeLang('CS')).toBe('cs');
    expect(normalizeLang('cz')).toBe('cs');
    expect(normalizeLang('en-GB')).toBe('en');
  });

  it('returns null for unsupported or invalid input', () => {
    expect(normalizeLang('fr')).toBeNull();
    expect(normalizeLang('')).toBeNull();
    expect(normalizeLang(undefined)).toBeNull();
    expect(normalizeLang(42)).toBeNull();
  });
});

describe('detectLanguage', () => {
  it('prefers ?lang= over storage and browser languages', () => {
    expect(detectLanguage({ search: '?room=K7QF&lang=de', stored: 'sk', navigatorLanguages: ['cs'] })).toBe('de');
  });

  it('uses the stored choice when there is no query', () => {
    expect(detectLanguage({ search: '?room=K7QF', stored: 'sk', navigatorLanguages: ['cs', 'de'] })).toBe('sk');
  });

  it('falls back to the first supported browser language', () => {
    expect(detectLanguage({ search: '', stored: null, navigatorLanguages: ['fr-FR', 'cs-CZ', 'de'] })).toBe('cs');
  });

  it('defaults to English', () => {
    expect(detectLanguage({ search: '', stored: null, navigatorLanguages: ['fr', 'pl'] })).toBe('en');
    expect(detectLanguage({})).toBe('en');
    expect(detectLanguage()).toBe('en');
  });

  it('skips unknown values at every level', () => {
    expect(detectLanguage({ search: '?lang=xx', stored: 'yy', navigatorLanguages: ['zz', 'sk-SK'] })).toBe('sk');
    expect(detectLanguage({ search: '?lang=fr', stored: 'de', navigatorLanguages: [] })).toBe('de');
  });

  it('copes with missing inputs', () => {
    expect(detectLanguage({ search: null, stored: null, navigatorLanguages: null })).toBe('en');
  });
});

describe('t / translate', () => {
  afterEach(() => {
    setLanguage('en');
  });

  it('interpolates {params}', () => {
    expect(translate('en', 'toast.joined', { name: 'iPhone' })).toBe('iPhone connected');
    expect(translate('sk', 'phones.defaultName', { n: 3 })).toBe('Mobil 3');
    expect(interpolate('{a} and {b}', { a: 1 })).toBe('1 and {b}');
    expect(interpolate('no params')).toBe('no params');
  });

  it('follows the current language', () => {
    expect(t('join.connect')).toBe('Connect and play');
    setLanguage('sk');
    expect(getLanguage()).toBe('sk');
    expect(t('join.connect')).toBe('Pripojiť a prehrávať');
    setLanguage('de');
    expect(t('join.leave')).toBe('Trennen');
  });

  it('falls back to English, then to the key', () => {
    expect(translate('fr', 'join.connect')).toBe('Connect and play');
    expect(translate('sk', 'does.not.exist')).toBe('does.not.exist');
    expect(t('does.not.exist', { x: 1 })).toBe('does.not.exist');
  });

  it('setLanguage normalises, ignores no-ops and notifies subscribers', () => {
    /** @type {string[]} */
    const seen = [];
    const off = onLanguageChange((l) => seen.push(l));
    setLanguage('cs-CZ');
    setLanguage('cs');
    setLanguage('nonsense');
    off();
    setLanguage('de');
    expect(seen).toEqual(['cs', 'en']);
  });
});

describe('keys used by the pages exist in en', () => {
  const pages = ['index.html', 'host.html', 'join.html'];

  it.each(pages)('%s: data-i18n and data-i18n-attr keys', (page) => {
    const html = read(`../public/${page}`);
    /** @type {string[]} */
    const keys = [];
    for (const m of html.matchAll(/data-i18n="([^"]+)"/g)) keys.push(m[1]);
    for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) {
      const pairs = parseAttrSpec(m[1]);
      expect(pairs.length, m[1]).toBeGreaterThan(0);
      for (const [, key] of pairs) keys.push(key);
    }
    expect(keys.length).toBeGreaterThan(5);
    const missing = keys.filter((k) => !Object.prototype.hasOwnProperty.call(en, k));
    expect(missing).toEqual([]);
  });

  it.each(pages)('%s has a language switcher with every language', (page) => {
    const html = read(`../public/${page}`);
    expect(html).toContain('id="lang-select"');
    for (const { code, name } of LANGUAGES) expect(html).toContain(`<option value="${code}" lang="${code}">${name}</option>`);
  });

  it.each(['index.js', 'host.js', 'join.js'])('%s: literal keys passed to t() / setI18n() / maps', (file) => {
    const js = read(`../public/js/${file}`);
    const keys = new Set();
    // t('key'), setI18n(el, 'key'), showToast('key'), setStatus(kind, 'key', 'key'), and
    // quoted 'section.word' literals in key maps.
    for (const m of js.matchAll(/'((?:[a-z]+\.)+[a-zA-Z0-9]+)'/g)) keys.add(m[1]);
    const ignored = (/** @type {string} */ k) => /\.(js|mjs|html)$/.test(k);
    const missing = [...keys].filter((k) => !ignored(k) && !Object.prototype.hasOwnProperty.call(en, k));
    expect(missing).toEqual([]);
  });
});

describe('parseAttrSpec', () => {
  it('parses attribute:key pairs', () => {
    expect(parseAttrSpec('placeholder:join.roomPlaceholder; aria-label:room.qrLabel')).toEqual([
      ['placeholder', 'join.roomPlaceholder'],
      ['aria-label', 'room.qrLabel'],
    ]);
    expect(parseAttrSpec('content:meta.index.description')).toEqual([['content', 'meta.index.description']]);
    expect(parseAttrSpec('broken;:nokey;attr:')).toEqual([]);
  });
});
