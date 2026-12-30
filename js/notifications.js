/** Optional browser notifications — requested only after a user action. */
import { getPref, setPref } from './config.js';
import { t } from './i18n.js';

export function isSupported() { return 'Notification' in window; }
export function permission() { return isSupported() ? Notification.permission : 'unsupported'; }

/** Must be called directly from a click handler. */
export async function enableNotifications() {
  if (!isSupported()) return false;
  const result = await Notification.requestPermission();
  const granted = result === 'granted';
  setPref('notifications', granted);
  return granted;
}

export function notify(kind, body, title = 'StudySync') {
  if (!getPref('notifications') || !isSupported() || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && kind === 'uploadSuccess') return; // avoid toast + notification spam
  try {
    const n = new Notification(title, { body, tag: `studysync-${kind}`, icon: './assets/icons/icon-192.png' });
    n.onclick = () => { window.focus(); n.close(); };
  } catch { /* some restricted browsers block notifications; app stays functional */ }
}

export function notifyNewPhotos(count) {
  if (count > 0) notify('newPhotos', count === 1 ? t('newBadge') : `${t('newBadge')}: ${count}`);
}
