/** Persistent offline-first synchronization engine. */
import * as db from './database.js';
import * as api from './api.js';
import * as cloud from './cloud.js';
import { isSignedIn, userId, ensureValidToken } from './auth.js';
import { getConfig, isConfigured, getPref, setPref } from './config.js';
import { extensionForMime, validateImageBlob } from './storage.js';
import { notify } from './notifications.js';
import { t } from './i18n.js';

const BACKOFF_SECONDS = [5, 15, 45, 120, 300, 900];
let running = false;
let backendOnline = null;
let lastCheckAt = 0;
let retryTimer = null;
let listeners = [];
let currentProgress = null;

export function subscribe(fn) {
  listeners.push(fn);
  return () => { listeners = listeners.filter((x) => x !== fn); };
}
function emit() {
  const base = {
    running,
    backendOnline,
    progress: currentProgress,
    counts: { pending: 0, uploading: 0, synced: 0, failed: 0, waiting_for_internet: 0 }
  };
  for (const fn of listeners) { try { fn(base); } catch (e) { console.warn(e); } }
  getQueueSummary().then(({ counts }) => {
    const snapshot = { ...base, counts };
    for (const fn of listeners) { try { fn(snapshot); } catch (e) { console.warn(e); } }
  }).catch(() => {});
  return base;
}

export function getBackendOnline() { return backendOnline; }
export function isRunning() { return running; }

/** Add an image to the persistent queue (called immediately after local save). */
export async function enqueue(imageId) {
  const now = new Date().toISOString();
  const online = navigator.onLine && isSignedIn() && isConfigured();
  const entry = {
    imageId,
    status: online ? 'pending' : 'waiting_for_internet',
    retryCount: 0,
    lastError: '',
    createdAt: now,
    lastAttempt: null,
    nextRetryAt: 0,
    progress: 0
  };
  await db.put('queue', entry);
  await db.batch([
    { store: 'images', type: 'put', value: { ...(await db.get('images', imageId) || { id: imageId }), syncStatus: entry.status } }
  ]);
  emit();
  if (online) scheduleSync(150);
  return entry;
}

/** On startup: convert any interrupted "uploading" entries back to retryable pending. */
export async function recoverInterrupted() {
  const rows = await db.getAll('queue');
  let changed = false;
  for (const q of rows) {
    if (q.status === 'uploading') {
      q.status = 'pending';
      q.lastError = 'Interrupted — will retry safely';
      q.nextRetryAt = 0;
      await db.put('queue', q);
      const img = await db.get('images', q.imageId);
      if (img) { img.syncStatus = 'pending'; await db.put('images', img); }
      changed = true;
    }
  }
  if (changed) emit();
}

function backoffMs(retryCount) {
  const idx = Math.min(retryCount - 1, BACKOFF_SECONDS.length - 1);
  const base = BACKOFF_SECONDS[Math.max(0, idx)] * 1000;
  return base + Math.floor(Math.random() * 800); // jitter
}

async function updateStatus(q, status, extra = {}) {
  const next = { ...q, status, ...extra };
  await db.put('queue', next);
  const img = await db.get('images', q.imageId);
  if (img) {
    img.syncStatus = status;
    if (status === 'synced') {
      img.uploadedAt = next.uploadedAt || new Date().toISOString();
      img.storagePath = next.storagePath || img.storagePath;
    }
    await db.put('images', img);
  }
  return next;
}

/** Verify real backend connectivity (navigator.onLine alone is not enough). */
export async function checkConnectivity(force = false) {
  if (!navigator.onLine || !isConfigured() || !isSignedIn()) {
    backendOnline = false;
    emit();
    return false;
  }
  const now = Date.now();
  if (!force && backendOnline === true && now - lastCheckAt < 20000) return true;
  const ok = await api.checkBackendConnectivity();
  backendOnline = ok;
  lastCheckAt = now;
  emit();
  return ok;
}

export function scheduleSync(delay = 0) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { runSync().catch(() => {}); }, delay);
}

/** Process the queue. Safe to call repeatedly; only one run at a time. */
export async function runSync(force = false) {
  if (running) return;
  if (!force && getPref('autoSync') === false) return;
  if (!isConfigured() || !isSignedIn()) { emit(); return; }
  const online = await checkConnectivity(force);
  if (!online) {
    await markWaitingForInternet();
    emit();
    return;
  }
  running = true;
  emit();
  try {
    await ensureValidToken();
    await cloud.syncCatalog();
    const queue = await db.getAll('queue');
    const now = Date.now();
    const due = queue
      .filter((q) => (q.status === 'pending' || q.status === 'failed' || q.status === 'waiting_for_internet') && (q.nextRetryAt || 0) <= now)
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));

    let syncedCount = 0, failedCount = 0;
    for (const q of due) {
      if (!navigator.onLine) break;
      const ok = await uploadOne(q);
      if (ok) syncedCount++; else failedCount++;
    }

    if (syncedCount > 0) {
      setPref('lastSuccessfulSyncAt', new Date().toISOString());
      notify('syncComplete', t('toastSyncComplete'));
    } else if (failedCount > 0) {
      // error notification was already emitted per item
    }
  } catch (e) {
    console.warn('Sync cycle error:', e.message);
  } finally {
    running = false;
    currentProgress = null;
    emit();
    scheduleNextRetry();
  }
}

async function markWaitingForInternet() {
  const rows = await db.getAll('queue');
  for (const q of rows) {
    if (q.status === 'pending' || q.status === 'uploading') {
      await updateStatus(q, 'waiting_for_internet', { lastError: 'Waiting for internet' });
    }
  }
}

async function uploadOne(q) {
  const image = await db.get('images', q.imageId);
  if (!image || !image.originalBlob) {
    await updateStatus(q, 'failed', { lastError: 'Local original file is missing', retryCount: q.retryCount + 1, nextRetryAt: 0 });
    return false;
  }
  const err = validateImageBlob(image.originalBlob);
  if (err) {
    await updateStatus(q, 'failed', { lastError: err, retryCount: q.retryCount + 1, nextRetryAt: Date.now() + 3600000 });
    return false;
  }

  const attempt = { ...q, status: 'uploading', lastAttempt: new Date().toISOString(), progress: 0, lastError: '' };
  await updateStatus(q, 'uploading', { lastAttempt: attempt.lastAttempt, progress: 0, lastError: '' });
  currentProgress = { imageId: q.imageId, percent: 0, title: image.title };
  emit();

  try {
    const d = new Date(image.createdAt || Date.now());
    const ym = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const ext = extensionForMime(image.mimeType || image.originalBlob.type);
    const storagePath = `${userId()}/${ym}/${image.id}.${ext}`;

    // x-upsert:false + deterministic path => duplicate/interrupted uploads never create copies.
    let result;
    try {
      result = await api.uploadObject(storagePath, image.originalBlob, (percent) => {
        currentProgress = { imageId: q.imageId, percent, title: image.title };
        emit();
      });
    } catch (uploadErr) {
      if (uploadErr.status === 409) result = { conflict: true };
      else throw uploadErr;
    }

    const meta = await cloud.upsertImageMetadata({ ...image, storagePath });
    const uploadedAt = meta?.uploaded_at || new Date().toISOString();
    await updateStatus(attempt, 'synced', {
      retryCount: 0, lastError: '', progress: 100, nextRetryAt: 0, storagePath, uploadedAt
    });
    currentProgress = null;
    emit();
    notify('uploadSuccess', t('toastSynced'));
    return true;
  } catch (e) {
    const offlineish = !navigator.onLine || e.status === 0 || /network|abort|Failed to fetch/i.test(e.message || '');
    const retryCount = (attempt.retryCount || 0) + 1;
    const status = offlineish || e.status === 401 ? 'waiting_for_internet' : 'failed';
    await updateStatus(attempt, status, {
      retryCount,
      lastError: String(e.message || e).slice(0, 400),
      nextRetryAt: Date.now() + (offlineish ? 10000 : backoffMs(retryCount))
    });
    currentProgress = null;
    emit();
    if (status === 'failed' && retryCount <= 3) notify('uploadFailed', `${t('toastSyncFailed')} (${e.message || ''})`);
    return false;
  }
}

function scheduleNextRetry() {
  clearTimeout(retryTimer);
  if (!navigator.onLine || !isSignedIn() || getPref('autoSync') === false) return;
  db.getAll('queue').then((rows) => {
    const next = rows
      .filter((q) => (q.status === 'failed' || q.status === 'waiting_for_internet' || q.status === 'pending') && q.nextRetryAt > Date.now())
      .map((q) => q.nextRetryAt)
      .sort((a, b) => a - b)[0];
    if (next) {
      const delay = Math.min(next - Date.now(), 15 * 60 * 1000);
      retryTimer = setTimeout(() => { runSync().catch(() => {}); }, delay);
    }
  }).catch(() => {});
}

export async function retryFailed() {
  const rows = await db.getAll('queue');
  for (const q of rows) {
    if (q.status === 'failed' || q.status === 'waiting_for_internet') {
      await db.put('queue', { ...q, retryCount: 0, nextRetryAt: 0, lastError: '' });
    }
  }
  await runSync(true);
}

export async function requestBackgroundSync() {
  try {
    const reg = await navigator.serviceWorker?.ready;
    if (reg?.sync) await reg.sync.register('studysync-queue');
  } catch { /* unsupported on iOS / restricted tablets — app resumes on open */ }
}

export async function getQueueSummary() {
  const rows = await db.getAll('queue');
  const counts = { pending: 0, uploading: 0, synced: 0, failed: 0, waiting_for_internet: 0 };
  for (const q of rows) if (counts[q.status] !== undefined) counts[q.status]++;
  return { counts, rows };
}

/** Wire connectivity events & periodic real backend verification. */
export function initSyncEngine() {
  const onOnline = () => {
    backendOnline = null;
    checkConnectivity(true).then((ok) => { if (ok && getPref('autoSync') !== false) scheduleSync(200); });
  };
  const onOffline = () => {
    backendOnline = false;
    markWaitingForInternet().then(emit);
  };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && getPref('autoSync') !== false) scheduleSync(100);
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine && isSignedIn() && isConfigured()) {
      checkConnectivity();
      if (getPref('autoSync') !== false) scheduleSync(0);
    }
  }, (getConfig().syncPollSeconds || 30) * 1000);

  navigator.serviceWorker?.addEventListener?.('message', (e) => {
    if (e.data?.type === 'RUN_SYNC') scheduleSync(0);
  });
  recoverInterrupted().then(() => scheduleSync(300));
}
