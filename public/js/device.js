// Browser/device detection. Pure functions: inputs default to `navigator` but are read
// lazily inside each call, so the module can be imported in Node.

/** @returns {any} */
function nav() {
  return typeof navigator === 'undefined' ? {} : navigator;
}

/**
 * Is this a phone or tablet?
 * @param {string} [ua]
 * @param {number} [maxTouchPoints]
 * @param {boolean | undefined} [uaDataMobile]
 * @returns {boolean}
 */
export function isMobileDevice(
  ua = nav().userAgent ?? '',
  maxTouchPoints = nav().maxTouchPoints ?? 0,
  uaDataMobile = nav().userAgentData?.mobile,
) {
  if (uaDataMobile === true) return true;
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua)) return true;
  // iPadOS Safari reports itself as a Mac; touch support gives it away.
  return /Macintosh/.test(ua) && maxTouchPoints > 1;
}

/**
 * Desktop Chrome or Edge (the only browsers that capture system audio on Windows).
 * @param {string} [ua]
 * @returns {boolean}
 */
export function isDesktopChromeOrEdge(ua = nav().userAgent ?? '') {
  if (isMobileDevice(ua, 0, undefined)) return false;
  if (/Firefox|FxiOS|OPR\/|Opera|SamsungBrowser|YaBrowser|Vivaldi/i.test(ua)) return false;
  return /Edg\//.test(ua) || /Chrome\//.test(ua);
}

/**
 * @param {string} [ua]
 * @returns {boolean}
 */
export function isWindows(ua = nav().userAgent ?? '') {
  return /Windows/i.test(ua);
}

/**
 * Default listener name shown on the PC ('' when the device type is unknown; the caller
 * then uses a translated generic name).
 * @param {string} [ua]
 * @returns {string}
 */
export function guessDeviceName(ua = nav().userAgent ?? '') {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && (nav().maxTouchPoints ?? 0) > 1)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  return '';
}
