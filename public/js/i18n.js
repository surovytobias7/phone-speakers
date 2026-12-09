// Internationalisation core. Pure module: no DOM access at import time (it is unit-tested
// in Node). The DOM side lives in i18n-dom.js.
//
// Strings are flat dictionaries keyed like "host.audio.start". A value may contain
// `{name}` placeholders and a tiny, safe subset of inline markup (<strong>, <em>, <b>),
// which the DOM helper turns into elements without using innerHTML.

import en from './locales/en.js';
import sk from './locales/sk.js';
import cs from './locales/cs.js';
import de from './locales/de.js';

/** @typedef {'en' | 'sk' | 'cs' | 'de'} Lang */

/** Object.hasOwn without needing Safari 15.4+. @param {object} o @param {string} k */
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** @type {Readonly<Record<Lang, Readonly<Record<string, string>>>>} */
export const DICTIONARIES = Object.freeze({ en, sk, cs, de });

/** Native language names, in the order shown in the language switcher. */
export const LANGUAGES = Object.freeze(
  /** @type {const} */ ([
    { code: 'en', name: 'English' },
    { code: 'sk', name: 'Slovenčina' },
    { code: 'cs', name: 'Čeština' },
    { code: 'de', name: 'Deutsch' },
  ]),
);

/** @type {Lang} */
export const DEFAULT_LANG = 'en';

/** localStorage key holding the user's explicit choice. */
export const STORAGE_KEY = 'lang';

/**
 * Map a BCP 47 tag ("de-AT", "sk_SK", "CS") to a supported language, or null.
 * @param {unknown} tag
 * @returns {Lang | null}
 */
export function normalizeLang(tag) {
  if (typeof tag !== 'string') return null;
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
  if (primary === 'cz') return 'cs'; // common mistake (country code instead of language)
  return has(DICTIONARIES, primary) ? /** @type {Lang} */ (primary) : null;
}

/**
 * Pick the UI language. Priority: `?lang=` query → stored choice → browser languages → en.
 * Unsupported values at any level are skipped.
 *
 * @param {{ search?: string | null, stored?: string | null, navigatorLanguages?: readonly string[] | null }} [opts]
 * @returns {Lang}
 */
export function detectLanguage({ search = '', stored = null, navigatorLanguages = [] } = {}) {
  let fromQuery = null;
  try {
    fromQuery = normalizeLang(new URLSearchParams(search ?? '').get('lang'));
  } catch {
    /* malformed query */
  }
  if (fromQuery) return fromQuery;
  const fromStore = normalizeLang(stored);
  if (fromStore) return fromStore;
  for (const tag of navigatorLanguages ?? []) {
    const l = normalizeLang(tag);
    if (l) return l;
  }
  return DEFAULT_LANG;
}

/**
 * Replace `{param}` placeholders. Unknown placeholders are left as they are.
 * @param {string} str
 * @param {Record<string, unknown>} [params]
 * @returns {string}
 */
export function interpolate(str, params) {
  if (!params) return str;
  return str.replace(/\{(\w+)\}/g, (m, k) => (has(params, k) ? String(params[k]) : m));
}

/**
 * Translate `key` into `lang`, falling back to English and finally to the key itself.
 * @param {string} lang
 * @param {string} key
 * @param {Record<string, unknown>} [params]
 * @returns {string}
 */
export function translate(lang, key, params) {
  const dict = DICTIONARIES[/** @type {Lang} */ (lang)];
  let str = dict && has(dict, key) ? dict[key] : undefined;
  if (str === undefined || str === '') str = has(en, key) ? en[key] : undefined;
  return interpolate(str === undefined || str === '' ? key : str, params);
}

// ---------------------------------------------------------------- current language

/** @type {Lang} */
let current = DEFAULT_LANG;
/** @type {Set<(lang: Lang) => void>} */
const listeners = new Set();

/** @returns {Lang} */
export function getLanguage() {
  return current;
}

/**
 * Switch the current language and notify subscribers (in subscription order).
 * @param {string} lang
 * @returns {Lang} the language actually set
 */
export function setLanguage(lang) {
  const next = normalizeLang(lang) ?? DEFAULT_LANG;
  if (next === current) return current;
  current = next;
  for (const fn of listeners) {
    try {
      fn(next);
    } catch (err) {
      console.error(err);
    }
  }
  return current;
}

/**
 * @param {(lang: Lang) => void} fn
 * @returns {() => void} unsubscribe
 */
export function onLanguageChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Translate into the current language.
 * @param {string} key
 * @param {Record<string, unknown>} [params]
 * @returns {string}
 */
export function t(key, params) {
  return translate(current, key, params);
}
