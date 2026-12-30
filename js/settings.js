/** Settings, account, backend connection, storage, backup/restore and cache cleanup. */
import * as db from './database.js';
import * as api from './api.js';
import * as cloud from './cloud.js';
import * as auth from './auth.js';
import * as sync from './sync.js';
import { getConfig, saveConfig, isConfigured, getPref, setPref, APP_VERSION, normalizeSupabaseUrl } from './config.js';
import { formatBytes, estimateStorage, requestPersistentStorage, isPersistentStorage, createThumbnail, downloadBlob, validateImageBlob, extensionForMime } from './storage.js';
import { enableNotifications, permission, isSupported } from './notifications.js';
import { createZip, readZip } from './zip.js';
import { t, setLang } from './i18n.js';
import { toast, esc, ico, showModal, closeModal, confirmDialog } from './ui.js';

function themeIcon(theme) { return theme === 'dark' ? 'moon' : 'sun'; }

export async function renderSettings(root, ctx) {
  const [images, subjects, lessons, est, persistent] = await Promise.all([
    db.getAll('images'), db.getAll('subjects'), db.getAll('lessons'), estimateStorage(), isPersistentStorage()
  ]);
  const localBytes = images.reduce((n, i) => n + (i.fileSize || i.originalBlob?.size || 0), 0);
  const cfg = getConfig();
  const signedIn = auth.isSignedIn();
  const user = auth.currentUser();

  root.innerHTML = `
    <section class="view">
      <h1 class="view-title">${esc(t('settingsTitle'))}</h1>
      <p class="view-sub">${esc(t('settingsSub'))}</p>

      <div class="card mb-2">
        <h3 class="section-title">${ico('settings')}${esc('Appearance & Language')}</h3>
        <div class="row-between switch-row"><span>${esc(t('language'))}</span>
          <div class="row" style="gap:4px">
            <button class="btn btn-sm ${getPref('lang') === 'ar' ? 'btn-primary' : 'btn-ghost'}" data-lang="ar">العربية</button>
            <button class="btn btn-sm ${getPref('lang') === 'en' ? 'btn-primary' : 'btn-ghost'}" data-lang="en">English</button>
          </div>
        </div>
        <div class="row-between switch-row"><span>${esc(t('theme'))}</span>
          <div class="row" style="gap:4px">
            ${['auto', 'light', 'dark'].map((th) => `<button class="btn btn-sm ${getPref('theme') === th ? 'btn-primary' : 'btn-ghost'}" data-theme="${th}">${ico(themeIcon(th))}${esc(t(th))}</button>`).join('')}
          </div>
        </div>
      </div>

      <div class="card mb-2">
        <h3 class="section-title">${ico('camera')}${esc(t('capturePrefs'))}</h3>
        <div class="switch-row"><div><strong>${esc(t('autoSave'))}</strong><div class="small muted">${esc('Save immediately after capture without confirmation preview')}</div></div>
          <label class="switch"><input type="checkbox" id="s-autosave" ${getPref('autoSave') ? 'checked' : ''}><span class="switch-track"></span></label>
        </div>
        <div class="switch-row"><div><strong>${esc(t('syncPrefs'))}</strong><div class="small muted">${esc('Upload pending photos automatically when online and app is active')}</div></div>
          <label class="switch"><input type="checkbox" id="s-autosync" ${getPref('autoSync') !== false ? 'checked' : ''}><span class="switch-track"></span></label>
        </div>
        <div class="switch-row"><div><strong>${esc(t('notificationsPrefs'))}</strong><div class="small muted">${esc('Permission status')}: ${esc(permission())}</div></div>
          <label class="switch"><input type="checkbox" id="s-notif" ${getPref('notifications') && permission() === 'granted' ? 'checked' : ''}><span class="switch-track"></span></label>
        </div>
      </div>

      <div class="card mb-2">
        <h3 class="section-title">${ico('cloud')}${esc(t('backendConfig'))}</h3>
        <div class="field"><label>${esc(t('supabaseUrl'))}</label><input class="input" id="s-url" dir="ltr" placeholder="https://xxxx.supabase.co" value="${esc(cfg.supabaseUrl)}"></div>
        <div class="field"><label>${esc(t('supabaseAnonKey'))}</label><input class="input" id="s-key" dir="ltr" placeholder="eyJhbGciOi..." value="${esc(cfg.supabaseAnonKey)}"></div>
        <div class="field"><label>${esc(t('bucketName'))}</label><input class="input" id="s-bucket" dir="ltr" value="${esc(cfg.bucket)}"></div>
        <div class="row wrap">
          <button class="btn btn-primary btn-sm" id="s-conn">${ico('check')}${esc(t('saveConnection'))}</button>
          <span class="badge ${isConfigured() ? 'synced' : 'pending'}">${esc(isConfigured() ? t('connected') : t('notConnected'))}</span>
        </div>
        <p class="small muted mt-2">${esc('Only the public anon key belongs in the browser. Your private bucket is protected by Row Level Security policies.')}</p>
      </div>

      <div class="card mb-2">
        <h3 class="section-title">${ico('user')}${esc('Account')}</h3>
        ${signedIn
          ? `<p class="small secondary">${esc(user?.email || '')}</p>
             <div class="row wrap"><button class="btn btn-ghost btn-sm" id="s-signout">${esc(t('signOut'))}</button>
             <button class="btn btn-danger btn-sm" id="s-delcloud">${ico('trash')}${esc(t('deleteAccountData'))}</button></div>`
          : `<p class="small muted">${esc(t('accountNeededDesc'))}</p>
             <div class="row wrap"><button class="btn btn-primary btn-sm" id="s-signin">${esc(t('signIn'))}</button>
             <button class="btn btn-accent btn-sm" id="s-signup">${esc(t('createAccount'))}</button></div>`}
      </div>

      <div class="card mb-2">
        <h3 class="section-title">${ico('devices')}${esc(t('storageUsage'))}</h3>
        <div class="stats-grid mb-2">
          <div class="stat-card"><div class="stat-num">${images.length}</div><div class="stat-label">${esc(t('localPhotos'))}</div></div>
          <div class="stat-card accent"><div class="stat-num">${esc(formatBytes(localBytes))}</div><div class="stat-label">${esc(t('approxSize'))}</div></div>
          <div class="stat-card"><div class="stat-num">${esc(formatBytes(est.usage))}</div><div class="stat-label">${esc('Browser used')}</div></div>
          <div class="stat-card"><div class="stat-num">${est.quota ? esc(formatBytes(est.quota)) : '—'}</div><div class="stat-label">${esc('Browser quota')}</div></div>
        </div>
        <div class="row-between switch-row"><span>${esc(t('persistentStorage'))}</span><span class="badge ${persistent ? 'synced' : 'pending'}">${esc(persistent ? t('persistentGranted') : t('persistentDenied'))}</span></div>
        ${persistent ? '' : `<button class="btn btn-sm btn-accent mt-2" id="s-persist">${esc('Request persistent storage')}</button>`}
        <p class="small muted mt-2">${esc('Browser storage can be cleared automatically on low space. Export backups regularly.')}</p>
      </div>

      <div class="card mb-2">
        <h3 class="section-title">${ico('download')}${esc(t('backupRestore'))}</h3>
        <p class="small muted">${esc(t('exportHint'))}</p>
        <div class="row wrap">
          <button class="btn btn-primary btn-sm" id="s-backup">${ico('download')}${esc(t('exportBackup'))}</button>
          <label class="btn btn-ghost btn-sm" for="s-restore">${ico('upload')}${esc(t('importBackup'))}</label>
          <input type="file" id="s-restore" accept=".zip,application/zip" hidden>
        </div>
      </div>

      <div class="card mb-2">
        <h3 class="section-title">${ico('trash')}${esc(t('clearCache'))}</h3>
        <p class="small muted">${esc(t('clearCacheHint'))}</p>
        <button class="btn btn-sm btn-ghost" id="s-cache">${esc(t('clearCache'))}</button>
      </div>

      <div class="card mb-2">
        <h3 class="section-title">${ico('download')}${esc(t('installInstructions'))}</h3>
        <p class="small secondary">${esc(t('installHow'))}</p>
        <button class="btn btn-accent btn-sm" id="s-install" ${ctx.canInstall() ? '' : 'hidden'}>${ico('download')}${esc(t('installApp'))}</button>
      </div>

      <p class="small muted center mt-3">${esc(t('version'))}: ${APP_VERSION} · StudySync</p>
    </section>`;

  root.querySelectorAll('[data-lang]').forEach((b) => b.onclick = () => { setLang(b.dataset.lang); ctx.rerender(); });
  root.querySelectorAll('[data-theme]').forEach((b) => b.onclick = () => { setPref('theme', b.dataset.theme); ctx.applyTheme(); ctx.rerender(); });
  root.querySelector('#s-autosave').onchange = (e) => setPref('autoSave', e.target.checked);
  root.querySelector('#s-autosync').onchange = (e) => { setPref('autoSync', e.target.checked); if (e.target.checked) sync.scheduleSync(0); };
  root.querySelector('#s-notif').onchange = async (e) => {
    if (e.target.checked) {
      const ok = await enableNotifications();
      toast(ok ? t('toastNotificationEnabled') : t('toastNotificationDenied'), ok ? 'success' : 'warning');
    } else setPref('notifications', false);
    ctx.rerender();
  };
  root.querySelector('#s-conn').onclick = async () => {
    const url = normalizeSupabaseUrl(root.querySelector('#s-url').value);
    const key = root.querySelector('#s-key').value.trim();
    const bucket = root.querySelector('#s-bucket').value.trim() || 'whiteboard-photos';
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) return toast('Invalid Supabase URL', 'error');
    if (key.length < 30) return toast('Invalid anon key', 'error');
    saveConfig({ supabaseUrl: url, supabaseAnonKey: key, bucket });
    toast(t('toastSaved'), 'success');
    ctx.rerender();
  };
  root.querySelector('#s-persist')?.addEventListener('click', async () => {
    const ok = await requestPersistentStorage();
    toast(ok ? t('persistentGranted') : t('persistentDenied'), ok ? 'success' : 'warning');
    ctx.rerender();
  });
  root.querySelector('#s-signin')?.addEventListener('click', () => authModal(ctx));
  root.querySelector('#s-signup')?.addEventListener('click', () => authModal(ctx, true));
  root.querySelector('#s-signout')?.addEventListener('click', async () => { await auth.signOut(); toast(t('toastSaved'), 'success'); ctx.rerender(); });
  root.querySelector('#s-delcloud')?.addEventListener('click', () => deleteCloudDataModal(ctx));
  root.querySelector('#s-backup').onclick = () => exportBackup(images, subjects, lessons);
  root.querySelector('#s-restore').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const n = await importBackup(file);
      toast(`${t('toastImported')} (${n})`, 'success');
      ctx.rerender();
    } catch (err) { toast(err.message || t('errorGeneric'), 'error'); }
    e.target.value = '';
  };
  root.querySelector('#s-cache').onclick = async () => {
    if (!await confirmDialog(t('confirmClearCache'))) return;
    await db.clear('remote_blobs');
    const refreshed = await db.getAll('images');
    for (const img of refreshed) {
      if (img.originalBlob) {
        img.thumbnailBlob = await createThumbnail(img.originalBlob).catch(() => img.thumbnailBlob);
        await db.put('images', img);
      }
    }
    toast(t('toastSaved'), 'success');
  };
  root.querySelector('#s-install')?.addEventListener('click', () => ctx.install());
}

export function authModal(ctx, signup = false) {
  let isSignup = signup;
  const body = () => `
    <h3 class="mb-2">${esc(isSignup ? t('createAccount') : t('loginTitle'))}</h3>
    <p class="small muted mb-2">${esc(t('loginDesc'))}</p>
    ${!isConfigured() ? `<div class="notice warn mb-2">${ico('warning')}<span>${esc(t('configureBackendDesc'))}</span></div>` : ''}
    <div class="field"><label>${esc(t('email'))}</label><input class="input" id="a-email" type="email" autocomplete="email" dir="ltr"></div>
    <div class="field"><label>${esc(t('password'))}</label><input class="input" id="a-pass" type="password" autocomplete="${isSignup ? 'new-password' : 'current-password'}" minlength="6"></div>
    <div id="a-err" class="small" style="color:var(--danger)"></div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-close-modal>${esc(t('cancel'))}</button>
      <button class="btn btn-primary" id="a-go">${esc(isSignup ? t('createAccount') : t('signIn'))}</button>
    </div>
    <button class="btn btn-ghost btn-block btn-sm mt-2" id="a-toggle">${esc(isSignup ? t('haveAccount') : t('noAccount'))}</button>`;

  const mount = (m) => {
    m.querySelector('#a-toggle').onclick = () => { isSignup = !isSignup; m.querySelector('.modal-body').innerHTML = body(); mount(m); };
    m.querySelector('#a-go').onclick = async () => {
      const email = m.querySelector('#a-email').value.trim();
      const password = m.querySelector('#a-pass').value;
      const err = m.querySelector('#a-err');
      err.textContent = '';
      if (!email || password.length < 6) { err.textContent = 'Enter email and password (6+ chars)'; return; }
      try {
        if (isSignup) {
          const res = await auth.signUp(email, password);
          if (res.needsConfirmation) {
            toast('Check your email to confirm your account, then sign in.', 'info', 6000);
            isSignup = false;
            m.querySelector('.modal-body').innerHTML = body();
            mount(m);
            return;
          }
        } else await auth.signIn(email, password);
        await cloud.syncCatalog().catch(() => {});
        await (await import('./devices.js')).registerThisDevice().catch(() => {});
        await sync.runSync(true);
        closeModal();
        ctx.rerender();
      } catch (e) { err.textContent = e.message || t('errorGeneric'); }
    };
  };
  showModal({ title: t('loginTitle'), body: body(), onMount: mount });
}

async function deleteCloudDataModal(ctx) {
  const val = await new Promise((resolve) => {
    showModal({
      title: t('deleteAccountData'),
      body: `<div class="notice error mb-2">${ico('warning')}<span>${esc(t('confirmDeleteAccount'))}</span></div>
        <input class="input" id="del-word" placeholder="DELETE" dir="ltr">
        <div class="modal-actions"><button class="btn btn-ghost" data-answer="no">${esc(t('cancel'))}</button>
        <button class="btn btn-danger" data-answer="yes">${esc(t('delete'))}</button></div>`,
      onMount(m) {
        m.querySelectorAll('[data-answer]').forEach((b) => b.onclick = () => {
          const ok = b.dataset.answer === 'yes' && m.querySelector('#del-word').value.trim() === 'DELETE';
          closeModal(); resolve(ok);
        });
      }
    });
  });
  if (!val) return;
  try {
    const [remote, cloudSubjects, cloudLessons] = await Promise.all([
      api.dbSelect('images', 'select=id,storage_path'),
      api.dbSelect('subjects', 'select=id'),
      api.dbSelect('lessons', 'select=id')
    ]);
    for (const r of remote || []) if (r.storage_path) await api.deleteObject(r.storage_path).catch(() => {});
    await api.dbDelete('images', 'id=neq.00000000-0000-0000-0000-000000000000');
    await api.dbDelete('lessons', 'id=neq.00000000-0000-0000-0000-000000000000');
    await api.dbDelete('subjects', 'id=neq.00000000-0000-0000-0000-000000000000');
    await api.dbDelete('devices', 'id=neq.00000000-0000-0000-0000-000000000000');
    await api.dbDelete('pairing_codes', 'code=neq.XXXXXX');
    await db.clear('remote_images');
    await db.clear('remote_blobs');
    toast(t('toastSaved'), 'success');
    ctx.rerender();
  } catch (e) { toast(e.message || t('errorGeneric'), 'error'); }
}

export async function exportBackup(images, subjects, lessons) {
  const files = [];
  const manifest = { version: 1, exportedAt: new Date().toISOString(), subjects, lessons, images: [] };
  for (const img of images) {
    const ext = extensionForMime(img.mimeType || img.originalBlob?.type);
    const path = `photos/${img.id}.${ext}`;
    files.push({ name: path, data: img.originalBlob });
    const entry = { ...img };
    delete entry.originalBlob; delete entry.thumbnailBlob; delete entry.enhancedBlob;
    entry.backupPath = path;
    if (img.enhancedBlob) {
      const ep = `enhanced/${img.id}.jpg`;
      files.push({ name: ep, data: img.enhancedBlob });
      entry.enhancedPath = ep;
    }
    manifest.images.push(entry);
  }
  files.push({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) });
  const zip = await createZip(files);
  downloadBlob(zip, `StudySync-backup-${new Date().toISOString().slice(0, 10)}.zip`);
  toast(t('toastExported'), 'success');
}

export async function importBackup(file) {
  const entries = await readZip(file);
  const raw = entries.get('manifest.json');
  if (!raw) throw new Error('Backup manifest missing');
  const manifest = JSON.parse(new TextDecoder().decode(raw));
  if (!Array.isArray(manifest.images)) throw new Error('Invalid backup');
  const dec = new TextDecoder();
  if (manifest.subjects?.length) await db.bulkPut('subjects', manifest.subjects);
  if (manifest.lessons?.length) await db.bulkPut('lessons', manifest.lessons);
  let restored = 0;
  for (const entry of manifest.images) {
    const bytes = entries.get(entry.backupPath);
    if (!bytes) continue;
    const blob = new Blob([bytes], { type: entry.mimeType || 'image/jpeg' });
    if (validateImageBlob(blob)) continue;
    const enhancedBytes = entry.enhancedPath ? entries.get(entry.enhancedPath) : null;
    const thumb = await createThumbnail(blob);
    const image = {
      ...entry, originalBlob: blob, thumbnailBlob: thumb,
      enhancedBlob: enhancedBytes ? new Blob([enhancedBytes], { type: 'image/jpeg' }) : null,
      fileSize: blob.size
    };
    await db.put('images', image);
    if (!entry.syncStatus || entry.syncStatus !== 'synced') {
      await db.put('queue', {
        imageId: entry.id, status: 'waiting_for_internet', retryCount: 0,
        lastError: '', createdAt: entry.createdAt || new Date().toISOString(),
        lastAttempt: null, nextRetryAt: 0, progress: 0
      });
    }
    restored++;
  }
  sync.scheduleSync(200);
  return restored;
}
