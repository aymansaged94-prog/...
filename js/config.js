/**
 * StudySync configuration.
 * You normally do NOT need to edit this file: enter your Supabase URL and anon key
 * inside the app (Settings → Backend connection). Those values are stored only on
 * this device. They are public "anon" keys protected by database RLS policies.
 */
export const APP_VERSION = '1.0.0';

export const DEFAULT_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  bucket: 'whiteboard-photos',
  maxUploadBytes: 48 * 1024 * 1024, // Supabase Free allows 50 MB per object
  syncPollSeconds: 30,
  thumbnailMaxPx: 480
};

export const DEFAULT_PREFS = {
  theme: 'auto',            // auto | light | dark
  lang: 'ar',               // ar | en
  autoSync: true,
  autoSave: false,
  notifications: false,
  deviceType: 'phone',      // phone | tablet
  deviceName: '',
  clientId: '',
  lastSubjectId: '',
  lastLessonId: '',
  lastRemoteSyncAt: '',
  lastSuccessfulSyncAt: '',
  lastSeenNewCount: 0,
  processedBackendAt: 0
};

const CONFIG_KEY = 'studysync_config_v1';
const PREFS_KEY = 'studysync_prefs_v1';

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : { ...fallback };
  } catch { return { ...fallback }; }
}

function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch (e) { console.warn('Could not save local preference:', e); }
}

export function getConfig() { return readJson(CONFIG_KEY, DEFAULT_CONFIG); }
export function saveConfig(patch) {
  const next = { ...getConfig(), ...patch };
  writeJson(CONFIG_KEY, next);
  return next;
}
export function isConfigured() {
  const c = getConfig();
  return /^https:\/\/.+\.supabase\.co$/i.test(c.supabaseUrl.trim()) && c.supabaseAnonKey.trim().length > 30;
}

export function getPrefs() { return readJson(PREFS_KEY, DEFAULT_PREFS); }
export function getPref(key) { return getPrefs()[key]; }
export function setPref(key, value) {
  const next = getPrefs();
  next[key] = value;
  writeJson(PREFS_KEY, next);
  return next;
}
export function setPrefs(patch) {
  const next = { ...getPrefs(), ...patch };
  writeJson(PREFS_KEY, next);
  return next;
}

export function getClientId() {
  let id = getPref('clientId');
  if (!id) {
    id = (self.crypto?.randomUUID?.() || `ss-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    setPref('clientId', id);
  }
  return id;
}

export function uuid() {
  return self.crypto?.randomUUID?.() || `ss-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function normalizeSupabaseUrl(url) {
  const trimmed = String(url || '').trim().replace(/\/+$/, '');
  return trimmed;
}
