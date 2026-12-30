/** Direct Supabase REST/Auth/Storage client — zero external libraries, works offline. */
import { getConfig, normalizeSupabaseUrl } from './config.js';

let accessToken = '';
let authExpiredHandler = null;

export function setAccessToken(token) { accessToken = token || ''; }
export function getAccessToken() { return accessToken; }
export function onAuthExpired(fn) { authExpiredHandler = fn; }

export function baseUrl() {
  return normalizeSupabaseUrl(getConfig().supabaseUrl);
}
export function anonKey() { return getConfig().supabaseAnonKey.trim(); }
export function isApiReady() { return Boolean(baseUrl() && anonKey()); }

function headers(extra = {}) {
  return {
    apikey: anonKey(),
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    ...extra
  };
}

async function parseResponse(res) {
  const ct = res.headers.get('content-type') || '';
  let data = null;
  if (ct.includes('application/json')) {
    try { data = await res.json(); } catch { data = null; }
  } else if (!res.ok) {
    data = await res.text().catch(() => '');
  }
  if (!res.ok) {
    const msg = (data && (data.msg || data.message || data.error_description || data.error)) || `HTTP ${res.status}`;
    const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export async function apiFetch(path, options = {}) {
  if (!isApiReady()) throw new Error('Backend not configured');
  const res = await fetch(baseUrl() + path, {
    ...options,
    headers: headers(options.headers)
  });
  if (res.status === 401 && authExpiredHandler) authExpiredHandler();
  return parseResponse(res);
}

/* ---------------- Auth ---------------- */
export async function signUp(email, password) {
  return apiFetch('/auth/v1/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
}

export async function signIn(email, password) {
  return apiFetch('/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
}

export async function refreshToken(refresh_token) {
  return apiFetch('/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token })
  });
}

export async function getUser() {
  return apiFetch('/auth/v1/user');
}

export async function signOut() {
  try {
    await apiFetch('/auth/v1/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  } catch (e) { if (e.status !== 401) throw e; }
}

/* ---------------- PostgREST ---------------- */
export function dbSelect(table, query = '') {
  return apiFetch(`/rest/v1/${table}${query ? `?${query}` : ''}`);
}
export function dbInsert(table, body, prefer = 'return=representation') {
  return apiFetch(`/rest/v1/${table}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: prefer },
    body: JSON.stringify(body)
  });
}
export function dbUpsert(table, body, onConflict = 'id', prefer = 'resolution=merge-duplicates,return=representation') {
  return apiFetch(`/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: prefer },
    body: JSON.stringify(body)
  });
}
export function dbUpdate(table, query, body) {
  return apiFetch(`/rest/v1/${table}?${query}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify(body)
  });
}
export function dbDelete(table, query) {
  return apiFetch(`/rest/v1/${table}?${query}`, { method: 'DELETE' });
}

/** RPC function call (used for secure atomic pairing-code redemption). */
export function rpc(fnName, args) {
  return apiFetch(`/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args)
  });
}

/* ---------------- Storage (private bucket) ---------------- */
function objectPath(storagePath) {
  const bucket = encodeURIComponent(getConfig().bucket || 'whiteboard-photos');
  const clean = String(storagePath).replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
  return `/storage/v1/object/${bucket}/${clean}`;
}

/** Upload raw bytes with real progress events via XHR. 409 means object already exists. */
export function uploadObject(storagePath, blob, onProgress) {
  return new Promise((resolve, reject) => {
    if (!isApiReady()) return reject(new Error('Backend not configured'));
    const xhr = new XMLHttpRequest();
    xhr.open('POST', baseUrl() + objectPath(storagePath), true);
    xhr.setRequestHeader('apikey', anonKey());
    if (accessToken) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    xhr.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.setRequestHeader('cache-control', '3600');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { data = xhr.responseText; }
      if (xhr.status === 409) return resolve({ conflict: true, key: storagePath });
      if (xhr.status === 401 && authExpiredHandler) authExpiredHandler();
      if (xhr.status >= 200 && xhr.status < 300) return resolve({ conflict: false, data });
      const msg = (data && (data.message || data.error)) || `Upload failed (HTTP ${xhr.status})`;
      const err = new Error(msg);
      err.status = xhr.status;
      reject(err);
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.onabort = () => reject(new Error('Upload aborted'));
    xhr.send(blob);
  });
}

/** Download original bytes with the signed-in user's token. Never uses a public URL. */
export async function downloadObject(storagePath) {
  const res = await fetch(baseUrl() + objectPath(storagePath), { headers: headers() });
  if (res.status === 401 && authExpiredHandler) authExpiredHandler();
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    const err = new Error(`Download failed (HTTP ${res.status}) ${txt.slice(0, 120)}`);
    err.status = res.status;
    throw err;
  }
  return res.blob();
}

export async function deleteObject(storagePath) {
  return apiFetch(objectPath(storagePath), { method: 'DELETE' });
}

/** Lightweight real backend connectivity check (not just navigator.onLine). */
export async function checkBackendConnectivity() {
  if (!isApiReady() || !accessToken) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`${baseUrl()}/rest/v1/subjects?select=id&limit=1`, {
      headers: headers(), signal: controller.signal
    });
    clearTimeout(timer);
    if (res.status === 401 && authExpiredHandler) authExpiredHandler();
    return res.ok;
  } catch { return false; }
}
