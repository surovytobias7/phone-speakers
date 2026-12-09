// DOM side of i18n: applies translations to the page and wires the language switcher.
// Nothing here touches the DOM at import time; call initPageI18n() from a page script.
//
// Markup conventions:
//   <p data-i18n="key">                       → element content (with <strong>/<em>/<b>)
//   <p data-i18n="key" data-i18n-params='{"n":2}'>  → with {param} interpolation
//   <input data-i18n-attr="placeholder:key;aria-label:key2">  → attributes
//   <title data-i18n="key">                   → also sets document.title
//   <select id="lang-select">                 → language switcher

import {
  DEFAULT_LANG,
  LANGUAGES,
  STORAGE_KEY,
  detectLanguage,
  getLanguage,
  onLanguageChange,
  setLanguage,
  t,
} from './i18n.js';

const RICH_RE = /<(strong|em|b)>(.*?)<\/\1>/g;

/**
 * Set an element's content from a translated string. The only markup honoured is
 * <strong>, <em> and <b> (no attributes, no nesting); everything else is plain text.
 * @param {Element} el
 * @param {string} text
 */
export function setRichText(el, text) {
  if (!text.includes('<')) {
    if (el.textContent !== text) el.textContent = text;
    return;
  }
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of text.matchAll(RICH_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) frag.append(text.slice(last, idx));
    const node = document.createElement(m[1]);
    node.textContent = m[2];
    frag.append(node);
    last = idx + m[0].length;
  }
  if (last < text.length) frag.append(text.slice(last));
  el.replaceChildren(frag);
}

/**
 * Parse a data-i18n-attr value ("placeholder:key;aria-label:key2").
 * @param {string} spec
 * @returns {Array<[string, string]>}
 */
export function parseAttrSpec(spec) {
  /** @type {Array<[string, string]>} */
  const out = [];
  for (const part of spec.split(';')) {
    const i = part.indexOf(':');
    if (i <= 0) continue;
    const attr = part.slice(0, i).trim();
    const key = part.slice(i + 1).trim();
    if (attr && key) out.push([attr, key]);
  }
  return out;
}

/**
 * @param {string | undefined} json
 * @returns {Record<string, unknown> | undefined}
 */
function parseParams(json) {
  if (!json) return undefined;
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/**
 * Show a translated string in `el` and remember the key (and params) on the element, so a
 * later language switch re-renders it automatically. Pass key = '' to clear the element.
 * @param {HTMLElement} el
 * @param {string} key
 * @param {Record<string, unknown>} [params]
 */
export function setI18n(el, key, params) {
  if (!key) {
    delete el.dataset.i18n;
    delete el.dataset.i18nParams;
    el.textContent = '';
    return;
  }
  el.dataset.i18n = key;
  if (params) el.dataset.i18nParams = JSON.stringify(params);
  else delete el.dataset.i18nParams;
  setRichText(el, t(key, params));
}

/**
 * Translate every annotated element below `root` and update <html lang> / document.title.
 * @param {ParentNode} [root]
 */
export function applyTranslations(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    const { i18n: key, i18nParams } = /** @type {HTMLElement} */ (el).dataset;
    if (key) setRichText(el, t(key, parseParams(i18nParams)));
  }
  for (const el of root.querySelectorAll('[data-i18n-attr]')) {
    const spec = /** @type {HTMLElement} */ (el).dataset.i18nAttr ?? '';
    for (const [attr, key] of parseAttrSpec(spec)) el.setAttribute(attr, t(key));
  }
  document.documentElement.lang = getLanguage();
  const titleKey = /** @type {HTMLElement | null} */ (document.querySelector('title[data-i18n]'))?.dataset.i18n;
  if (titleKey) document.title = t(titleKey);
}

/** @returns {string | null} */
function readStored() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** @param {string} lang */
function store(lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* private mode */
  }
}

/**
 * If the URL carries ?lang=, keep it in sync so a reload shows the chosen language.
 * @param {string} lang
 */
function syncUrl(lang) {
  const url = new URL(location.href);
  if (!url.searchParams.has('lang')) return;
  url.searchParams.set('lang', lang);
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

/**
 * Detect the language, translate the page, and wire the switcher. Call once per page,
 * before rendering dynamic strings. Subscribe with onLanguageChange() to re-render
 * dynamic texts; this function's own subscriber (static markup) always runs first.
 */
export function initPageI18n() {
  // Subscribe before switching so static markup is updated before page-specific renderers.
  onLanguageChange(() => applyTranslations(document));

  const lang = detectLanguage({
    search: location.search,
    stored: readStored(),
    navigatorLanguages: typeof navigator !== 'undefined' ? navigator.languages : [],
  });
  if (lang === getLanguage()) applyTranslations(document);
  else setLanguage(lang);

  const select = /** @type {HTMLSelectElement | null} */ (document.getElementById('lang-select'));
  if (select) {
    if (select.options.length === 0) {
      for (const { code, name } of LANGUAGES) {
        const opt = new Option(name, code);
        opt.lang = code;
        select.append(opt);
      }
    }
    select.value = getLanguage();
    select.addEventListener('change', () => {
      const next = setLanguage(select.value || DEFAULT_LANG);
      select.value = next;
      store(next);
      syncUrl(next);
    });
  }
  document.documentElement.classList.remove('i18n-pending');
}
