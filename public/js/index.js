// Landing page: translate, then pre-highlight the option that matches the device.
import { isMobileDevice } from './device.js';
import { initPageI18n } from './i18n-dom.js';

initPageI18n();

const mobile = isMobileDevice();
const preferred = document.getElementById(mobile ? 'choice-join' : 'choice-host');
preferred?.classList.add('preferred');
if (mobile) {
  const join = document.getElementById('choice-join');
  // Put the phone option first on phones.
  join?.parentElement?.prepend(join);
  const hint = document.getElementById('mobile-hint');
  if (hint) hint.hidden = false;
}
