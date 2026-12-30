/** Account authentication with local session persistence and automatic token refresh. */
import * as api from './api.js';
import { setAccessToken, onAuthExpired } from './api.js';

const SESSION_KEY = 'studysync_session_v1';
let session = null;
let listeners = [];
let refreshing = null;

export function onChange(fn) { listeners.push(fn); return () => { listeners = listeners.filter((x) => x !== fn); }; }
function notify() { for (const fn of listeners) { try { fn(session); } catch (e) { console.warn(e); } } }

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    session = raw ? JSON.parse(raw) : null;
    if (session?.access_token) setAccessToken(session.access_token);
    if (session && !session.expires_at && session.expires_in) {
      session.expires_at = Math.floor(Date.now() / 1000) + session.expires_in;
    }
  } catch { session = null; }
  return session;
}

function saveSession(data) {
  if (!data?.access_token) {
    session = null;
    setAccessToken('');
    localStorage.removeItem(SESSION_KEY);
    notify();
    return null;
  }
  session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || session?.refresh_token || '',
    expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
    user: data.user || session?.user || null
  };
  setAccessToken(session.access_token);
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  notify();
  return session;
}

export async function initAuth() {
  loadSession();
  if (!session) return null;
  if (session.expires_at - Math.floor(Date.now() / 1000) < 120) {
    try { await ensureValidToken(); }
    catch { saveSession(null); }
  }
  return session;
}

export function getSession() { return session; }
export function currentUser() { return session?.user || null; }
export function isSignedIn() { return Boolean(session?.access_token); }
export function userId() { return session?.user?.id || ''; }

export async function signIn(email, password) {
  const data = await api.signIn(email.trim(), password);
  return saveSession(data);
}

export async function signUp(email, password) {
  const data = await api.signUp(email.trim(), password);
  // When email confirmation is enabled, Supabase returns user without session.
  if (data?.access_token) saveSession(data);
  return { needsConfirmation: !data?.access_token, user: data?.user || null };
}

export async function signOut() {
  try { await api.signOut(); }
  finally { saveSession(null); }
}

export async function ensureValidToken() {
  if (!api.isApiReady()) return '';
  if (!session?.access_token) return '';
  const secondsLeft = (session.expires_at || 0) - Math.floor(Date.now() / 1000);
  if (secondsLeft > 90) return session.access_token;
  if (!session.refresh_token) throw new Error('Session expired');
  if (!refreshing) {
    refreshing = api.refreshToken(session.refresh_token)
      .then((data) => saveSession(data))
      .finally(() => { refreshing = null; });
  }
  const refreshed = await refreshing;
  if (!refreshed) throw new Error('Session expired');
  return refreshed.access_token;
}

onAuthExpired(async () => {
  if (!session?.refresh_token) { saveSession(null); return; }
  try { await ensureValidToken(); }
  catch { saveSession(null); }
});
