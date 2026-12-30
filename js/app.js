/** StudySync — application bootstrap, router, dashboard, subjects/lessons and sync screens. */
import * as db from './database.js';
import * as auth from './auth.js';
import * as sync from './sync.js';
import * as cloud from './cloud.js';
import * as subjectsMod from './subjects.js';
import * as lessonsMod from './lessons.js';
import * as devicesMod from './devices.js';
import * as gallery from './gallery.js';
import * as tablet from './tablet.js';
import * as camera from './camera.js';
import * as settings from './settings.js';
import { getPref, setPref, isConfigured, APP_VERSION } from './config.js';
import { applyLang, t } from './i18n.js';
import { formatBytes, requestPersistentStorage } from './storage.js';
import { getNewCount } from './tablet.js';
import { formatDate, esc, ico, toast, showModal, closeModal, confirmDialog, relativeTime, renderEmpty } from './ui.js';

let currentRoute = 'home';
let viewCleanup = null;
let deferredInstall = null;
let syncSnapshot = null;

const ROUTES = ['home', 'camera', 'subjects', 'gallery', 'tablet', 'sync', 'devices', 'settings'];
const ctx = {
  rerender: () => renderRoute(currentRoute),
  navigate,
  applyTheme,
  canInstall: () => Boolean(deferredInstall),
  install: () => installPWA()
};

function applyTheme() {
  const pref = getPref('theme') || 'auto';
  const theme = pref === 'auto'
    ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : pref;
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', theme === 'dark' ? '#0c101c' : '#262d78');
  const btn = document.getElementById('btn-theme');
  if (btn) btn.querySelector('use').setAttribute('href', theme === 'dark' ? '#i-sun' : '#i-moon');
}

function setRouteActive(route) {
  document.querySelectorAll('[data-route]').forEach((el) => {
    el.classList.toggle('active', el.dataset.route === route);
  });
  closeDrawer();
}

function closeDrawer() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('drawer-backdrop').hidden = true;
}

function openDrawer() {
  document.getElementById('sidebar').classList.add('open');
  document.getElementById('drawer-backdrop').hidden = false;
}

function navigate(route) {
  if (route === 'menu') return openDrawer();
  if (!ROUTES.includes(route)) route = 'home';
  if (location.hash !== `#${route}`) location.hash = route;
  else renderRoute(route);
}

async function renderRoute(route) {
  if (!ROUTES.includes(route)) route = 'home';
  if (viewCleanup) { try { viewCleanup(); } catch {} viewCleanup = null; }
  currentRoute = route;
  setRouteActive(route);
  const root = document.getElementById('view-root');
  root.innerHTML = `<div class="skeleton" style="height:220px"></div>`;
  try {
    let cleanup = null;
    switch (route) {
      case 'home': await renderHome(root, ctx); break;
      case 'camera': cleanup = await camera.renderCamera(root, ctx); break;
      case 'subjects': await renderSubjects(root, ctx); break;
      case 'gallery': await gallery.renderGallery(root, ctx); break;
      case 'tablet': await tablet.renderTablet(root, ctx); break;
      case 'sync': await renderSync(root, ctx); break;
      case 'devices': await devicesMod.renderDevices(root, ctx); break;
      case 'settings': await settings.renderSettings(root, ctx); break;
    }
    viewCleanup = cleanup;
  } catch (e) {
    console.error('View error:', e);
    root.innerHTML = `<div class="card"><div class="notice error">${ico('warning')}<span>${esc(e.message || t('errorGeneric'))}</span></div>
      <button class="btn btn-primary mt-2" onclick="location.reload()">${esc(t('refresh'))}</button></div>`;
  }
  updateBadges();
  updateHeader();
}

/* ---------------- Home dashboard ---------------- */
async function renderHome(root, ctx) {
  const [images, subjects, lessons, queue, newCount, devices] = await Promise.all([
    db.getAll('images'), subjectsMod.listSubjects(), lessonsMod.listLessons(),
    db.getAll('queue'), getNewCount(),
    devicesMod.listDevices().catch(() => [])
  ]);
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const lessonMap = new Map(lessons.map((l) => [l.id, l]));
  const activeSubject = subjectMap.get(getPref('lastSubjectId')) || subjects[0];
  const activeLesson = lessonMap.get(getPref('lastLessonId')) || lessons[0];
  const pending = queue.filter((q) => q.status !== 'synced').length;
  const localBytes = images.reduce((n, i) => n + (i.fileSize || i.originalBlob?.size || 0), 0);
  images.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  const setupBanner = !isConfigured()
    ? `<div class="card tint mb-2 row-between wrap"><div class="row">
        ${ico('cloud')}<div><strong>${esc(t('configureBackend'))}</strong><div class="small secondary">${esc(t('configureBackendDesc'))}</div></div></div>
        <button class="btn btn-primary btn-sm" data-go="settings">${esc(t('setupNow'))}</button></div>`
    : !auth.isSignedIn()
      ? `<div class="card tint mb-2 row-between wrap"><div class="row">
          ${ico('lock')}<div><strong>${esc(t('accountNeeded'))}</strong><div class="small secondary">${esc(t('accountNeededDesc'))}</div></div></div>
          <button class="btn btn-primary btn-sm" id="h-signin">${esc(t('signIn'))}</button></div>`
      : '';

  root.innerHTML = `
    <section class="view">
      ${setupBanner}
      <div class="row-between wrap mb-2">
        <div>
          <h1 class="view-title">${esc(t('welcome'))}</h1>
          <p class="view-sub">${esc(t('welcomeSub'))}</p>
        </div>
        <button class="btn btn-accent btn-sm" id="h-theme-quick">${ico(themeIcon())}</button>
      </div>

      <div class="card tint mb-2 row-between wrap">
        <div class="row">
          <div class="avatar" style="width:46px;height:46px">${ico('camera')}</div>
          <div><strong>${esc(t('quickCapture'))}</strong>
            <div class="small secondary">${esc(activeSubject?.name || t('currentSubject'))} · ${esc(activeLesson?.title || t('noActiveLesson'))}</div></div>
        </div>
        <button class="btn btn-primary btn-lg" data-go="camera">${ico('camera')}${esc(t('quickCapture'))}</button>
      </div>

      <div class="stats-grid mb-3">
        <div class="stat-card warn"><div class="stat-num">${pending}</div><div class="stat-label">${esc(t('pendingUploads'))}</div></div>
        <div class="stat-card accent"><div class="stat-num">${images.length}</div><div class="stat-label">${esc(t('totalSaved'))}</div></div>
        <div class="stat-card"><div class="stat-num">${devices.length}</div><div class="stat-label">${esc(t('linkedDevices'))}</div></div>
        <div class="stat-card"><div class="stat-num">${newCount ? `<span style="color:var(--success)">${newCount}</span>` : '0'}</div><div class="stat-label">${esc(t('incoming'))}</div></div>
      </div>

      <div class="grid-2 mb-3">
        <div class="card">
          <div class="row-between mb-2"><h3 class="section-title" style="margin:0">${ico('lesson')}${esc(t('currentLesson'))}</h3>
            <button class="icon-btn sm" data-go="subjects" title="${esc(t('lessonsTitle'))}">${ico('plus')}</button></div>
          ${activeLesson ? `
            <div class="bold">${esc(activeLesson.title)}</div>
            <div class="small muted">${esc(subjectMap.get(activeLesson.subjectId)?.name || '')} · ${esc(formatDate(activeLesson.lessonDate))}</div>
            ${activeLesson.teacher ? `<div class="small muted">${esc(activeLesson.teacher)}</div>` : ''}
            ${activeLesson.notes ? `<p class="small secondary mt-1">${esc(activeLesson.notes)}</p>` : ''}
            <button class="btn btn-sm btn-accent mt-2" data-go="camera">${ico('camera')}${esc(t('quickCapture'))}</button>`
            : `<p class="small muted">${esc(t('noActiveLesson'))}</p><button class="btn btn-sm btn-accent" data-go="subjects">${ico('plus')}${esc(t('addLesson'))}</button>`}
        </div>
        <div class="card">
          <div class="row-between mb-2"><h3 class="section-title" style="margin:0">${ico('sync')}${esc(t('syncStatus'))}</h3>
            <button class="icon-btn sm" data-go="sync" title="${esc(t('syncTitle'))}">${ico('refresh')}</button></div>
          <div class="row"><span class="status-pill ${syncSnapshot?.backendOnline ? 'online' : 'offline'}"><i class="status-dot"></i>${esc(syncSnapshot?.backendOnline ? t('online') : t('offline'))}</span>
            <span class="badge ${pending ? 'pending' : 'synced'}">${pending ? `${pending} ${esc(t('pending'))}` : esc(t('synced'))}</span></div>
          <div class="small muted mt-2">${esc(t('lastSync'))}: ${esc(relativeTime(getPref('lastSuccessfulSyncAt')))}</div>
          <div class="small muted">${esc(t('approxSize'))}: ${esc(formatBytes(localBytes))}</div>
          <button class="btn btn-sm btn-ghost mt-2" data-go="sync">${esc(t('syncTitle'))}</button>
        </div>
      </div>

      <div class="row-between mb-2"><h3 class="section-title">${ico('subjects')}${esc(t('subjectCards'))}</h3>
        <button class="btn btn-sm btn-ghost" data-go="subjects">${esc(t('subjectsTitle'))}</button></div>
      <div class="grid-subjects mb-3">
        ${subjects.map((s) => {
          const count = images.filter((i) => i.subjectId === s.id).length;
          return `<div class="card card-subject" style="--subject-color:${esc(s.color)}" data-subject="${esc(s.id)}">
            <div class="subject-icon">${ico(s.icon || 'subjects')}</div>
            <div><div class="bold truncate">${esc(s.name)}</div><div class="small muted">${count} ${esc(t('photosCount'))}</div></div>
          </div>`;
        }).join('') || renderEmpty('subjects', t('subjectsTitle'))}
      </div>

      <div class="row-between mb-2"><h3 class="section-title">${ico('gallery')}${esc(t('recentPhotos'))}</h3>
        <button class="btn btn-sm btn-ghost" data-go="gallery">${esc(t('galleryTitle'))}</button></div>
      ${images.length ? `<div class="grid-gallery">${images.slice(0, 8).map((img) => `
        <div class="photo-tile" data-photo="${esc(img.id)}">
          <img src="${URL.createObjectURL(img.thumbnailBlob || img.originalBlob)}" alt="${esc(img.title)}" loading="lazy" data-url="1">
          <div class="tile-top"><span class="tile-status ${esc(img.syncStatus || 'pending')}">${esc(t(img.syncStatus || 'pending'))}</span></div>
          <div class="tile-bottom truncate">${esc(img.title)}</div>
        </div>`).join('')}</div>` : renderEmpty('camera', t('noPhotos'), t('noPhotosDesc'))}
    </section>`;

  root.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => navigate(b.dataset.go));
  root.querySelectorAll('[data-url="1"]').forEach((img) => {
    img.addEventListener('load', () => URL.revokeObjectURL(img.src), { once: true });
    img.addEventListener('error', () => URL.revokeObjectURL(img.src), { once: true });
  });
  root.querySelectorAll('[data-subject]').forEach((el) => el.onclick = () => {
    setPref('lastSubjectId', el.dataset.subject);
    navigate('camera');
  });
  root.querySelectorAll('[data-photo]').forEach((el) => el.onclick = () => navigate('gallery'));
  root.querySelector('#h-signin')?.addEventListener('click', () => settings.authModal(ctx));
  root.querySelector('#h-theme-quick').onclick = () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    setPref('theme', next); applyTheme(); ctx.rerender();
  };
}

function themeIcon() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'sun' : 'moon';
}

/* ---------------- Subjects & Lessons ---------------- */
async function renderSubjects(root, ctx) {
  const [subjects, lessons, images] = await Promise.all([
    subjectsMod.listSubjects(), lessonsMod.listLessons(), db.getAll('images')
  ]);
  const selectedId = getPref('lastSubjectId') || subjects[0]?.id || '';
  const selectedLessons = lessons.filter((l) => l.subjectId === selectedId);
  const activeLessonId = getPref('lastLessonId');

  root.innerHTML = `
    <section class="view">
      <div class="row-between wrap mb-2">
        <div><h1 class="view-title">${esc(t('subjectsTitle'))}</h1><p class="view-sub">${esc(t('subjectsSub'))}</p></div>
        <button class="btn btn-primary btn-sm" id="s-add">${ico('plus')}${esc(t('addSubject'))}</button>
      </div>
      <div class="grid-subjects mb-3">
        ${subjects.map((s) => {
          const cnt = images.filter((i) => i.subjectId === s.id).length;
          const lcnt = lessons.filter((l) => l.subjectId === s.id).length;
          return `<div class="card card-subject" style="--subject-color:${esc(s.color)}" data-s="${esc(s.id)}">
            <div class="row-between"><div class="subject-icon">${ico(s.icon || 'subjects')}</div>
              ${s.id === selectedId ? '<span class="badge synced">✓</span>' : ''}</div>
            <div><div class="bold truncate">${esc(s.name)}</div>
              <div class="small muted">${lcnt} ${esc(t('lessonsCount'))} · ${cnt} ${esc(t('photosCount'))}</div></div>
            <div class="row mt-1" style="gap:2px">
              <button class="icon-btn sm" data-edit-s="${esc(s.id)}" title="${esc(t('editSubject'))}">${ico('edit')}</button>
              <button class="icon-btn sm danger" data-del-s="${esc(s.id)}" title="${esc(t('deleteSubject'))}">${ico('trash')}</button>
            </div>
          </div>`;
        }).join('')}
      </div>

      <div class="row-between wrap mb-2">
        <h3 class="section-title">${ico('lesson')}${esc(t('lessonsTitle'))} (${selectedLessons.length})</h3>
        <button class="btn btn-accent btn-sm" id="l-add">${ico('plus')}${esc(t('addLesson'))}</button>
      </div>
      <div id="l-list" class="stack-sm"></div>
    </section>`;

  const list = root.querySelector('#l-list');
  const renderLessons = () => {
    if (!selectedLessons.length) { list.innerHTML = renderEmpty('lesson', t('noActiveLesson'), t('lessonsTitle')); return; }
    list.innerHTML = selectedLessons.map((l) => `
      <div class="card flat row-between wrap">
        <div class="grow" style="min-width:0">
          <div class="bold truncate">${esc(l.title)} ${l.id === activeLessonId ? `<span class="badge synced">${esc(t('activeLesson'))}</span>` : ''}</div>
          <div class="small muted">${esc(l.lessonDate || '')} ${esc(l.lessonTime || '')} ${l.teacher ? '· ' + esc(l.teacher) : ''}</div>
          ${l.notes ? `<div class="small secondary mt-1">${esc(l.notes)}</div>` : ''}
          <div class="tiny muted mt-1">${images.filter((i) => i.lessonId === l.id).length} ${esc(t('photosCount'))}</div>
        </div>
        <div class="row" style="gap:2px">
          <button class="btn btn-sm ${l.id === activeLessonId ? 'btn-accent' : 'btn-ghost'}" data-active="${esc(l.id)}">${ico('check')}${esc(t('setActiveLesson'))}</button>
          <button class="icon-btn sm" data-edit-l="${esc(l.id)}">${ico('edit')}</button>
          <button class="icon-btn sm danger" data-del-l="${esc(l.id)}">${ico('trash')}</button>
        </div>
      </div>`).join('');
    list.querySelectorAll('[data-active]').forEach((b) => b.onclick = async () => {
      await lessonsMod.setActiveLesson(b.dataset.active); ctx.rerender();
    });
    list.querySelectorAll('[data-edit-l]').forEach((b) => b.onclick = () => lessonModal(lessons.find((x) => x.id === b.dataset.editL), subjects, ctx));
    list.querySelectorAll('[data-del-l]').forEach((b) => b.onclick = async () => {
      if (!await confirmDialog(t('confirmDeleteLesson'))) return;
      await lessonsMod.deleteLesson(b.dataset.delL); ctx.rerender();
    });
  };
  renderLessons();

  root.querySelectorAll('[data-s]').forEach((el) => el.onclick = (e) => {
    if (e.target.closest('[data-edit-s],[data-del-s]')) return;
    setPref('lastSubjectId', el.dataset.s);
    ctx.rerender();
  });
  root.querySelectorAll('[data-edit-s]').forEach((b) => b.onclick = () => subjectModal(subjects.find((s) => s.id === b.dataset.editS), ctx));
  root.querySelectorAll('[data-del-s]').forEach((b) => b.onclick = async () => {
    if (!await confirmDialog(t('confirmDeleteSubject'))) return;
    await subjectsMod.deleteSubject(b.dataset.delS); ctx.rerender();
  });
  root.querySelector('#s-add').onclick = () => subjectModal(null, ctx);
  root.querySelector('#l-add').onclick = () => lessonModal(null, subjects, ctx, selectedId);
}

function subjectModal(subject, ctx) {
  const isEdit = Boolean(subject);
  let color = subject?.color || subjectsMod.SUBJECT_COLORS[0];
  let icon = subject?.icon || 'subjects';
  showModal({
    title: isEdit ? t('editSubject') : t('addSubject'),
    body: `<div class="field"><label>${esc(t('subjectName'))}</label><input class="input" id="m-name" value="${esc(subject?.name || '')}"></div>
      <div class="field"><label>${esc(t('subjectColor'))}</label><div class="row wrap" id="m-colors">
        ${subjectsMod.SUBJECT_COLORS.map((c) => `<button type="button" data-color="${c}" style="width:30px;height:30px;border-radius:50%;background:${c};border:3px solid ${c === color ? 'var(--text)' : 'transparent'}"></button>`).join('')}
      </div></div>
      <div class="field"><label>${esc(t('subjectIcon'))}</label><div class="row wrap" id="m-icons">
        ${subjectsMod.SUBJECT_ICONS.map((ic) => `<button type="button" class="icon-btn ${ic === icon ? 'active' : ''}" data-icon="${ic}">${ico(ic)}</button>`).join('')}
      </div></div>
      <div class="modal-actions"><button class="btn btn-ghost" data-close-modal>${esc(t('cancel'))}</button>
        <button class="btn btn-primary" id="m-ok">${esc(t('save'))}</button></div>`,
    onMount(m) {
      m.querySelector('#m-colors').onclick = (e) => {
        const b = e.target.closest('[data-color]'); if (!b) return;
        color = b.dataset.color;
        m.querySelectorAll('[data-color]').forEach((x) => x.style.borderColor = x.dataset.color === color ? 'var(--text)' : 'transparent');
      };
      m.querySelector('#m-icons').onclick = (e) => {
        const b = e.target.closest('[data-icon]'); if (!b) return;
        icon = b.dataset.icon;
        m.querySelectorAll('[data-icon]').forEach((x) => x.classList.toggle('active', x.dataset.icon === icon));
      };
      m.querySelector('#m-ok').onclick = async () => {
        const name = m.querySelector('#m-name').value.trim();
        if (!name) return toast(t('subjectName'), 'warning');
        try {
          if (isEdit) await subjectsMod.updateSubject(subject.id, { name, color, icon });
          else await subjectsMod.createSubject({ name, color, icon });
          closeModal(); ctx.rerender();
        } catch (e) { toast(e.message, 'error'); }
      };
    }
  });
}

function lessonModal(lesson, subjects, ctx, defaultSubjectId = '') {
  const isEdit = Boolean(lesson);
  const subjId = lesson?.subjectId || defaultSubjectId || getPref('lastSubjectId') || subjects[0]?.id || '';
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toTimeString().slice(0, 5);
  showModal({
    title: isEdit ? t('editLesson') : t('addLesson'),
    body: `<div class="field"><label>${esc(t('lessonTitle'))}</label><input class="input" id="lm-title" value="${esc(lesson?.title || '')}"></div>
      <div class="field"><label>${esc(t('lessonSubject'))}</label><select class="select" id="lm-subj">
        ${subjects.map((s) => `<option value="${esc(s.id)}" ${s.id === subjId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
      </select></div>
      <div class="grid-2">
        <div class="field"><label>${esc(t('lessonDate'))}</label><input class="input" type="date" id="lm-date" value="${esc(lesson?.lessonDate || today)}"></div>
        <div class="field"><label>${esc(t('lessonTime'))}</label><input class="input" type="time" id="lm-time" value="${esc(lesson?.lessonTime || now)}"></div>
      </div>
      <div class="field"><label>${esc(t('teacher'))}</label><input class="input" id="lm-teacher" value="${esc(lesson?.teacher || '')}"></div>
      <div class="field"><label>${esc(t('notes'))}</label><textarea class="textarea" id="lm-notes">${esc(lesson?.notes || '')}</textarea></div>
      <div class="modal-actions"><button class="btn btn-ghost" data-close-modal>${esc(t('cancel'))}</button>
        <button class="btn btn-primary" id="lm-ok">${esc(t('save'))}</button></div>`,
    onMount(m) {
      m.querySelector('#lm-ok').onclick = async () => {
        const title = m.querySelector('#lm-title').value.trim();
        if (!title) return toast(t('lessonTitle'), 'warning');
        const data = {
          title, subjectId: m.querySelector('#lm-subj').value,
          lessonDate: m.querySelector('#lm-date').value,
          lessonTime: m.querySelector('#lm-time').value,
          teacher: m.querySelector('#lm-teacher').value,
          notes: m.querySelector('#lm-notes').value
        };
        try {
          if (isEdit) await lessonsMod.updateLesson(lesson.id, data);
          else { const created = await lessonsMod.createLesson(data); await lessonsMod.setActiveLesson(created.id); }
          closeModal(); ctx.rerender();
        } catch (e) { toast(e.message, 'error'); }
      };
    }
  });
}

/* ---------------- Sync screen ---------------- */
async function renderSync(root, ctx) {
  const { counts, rows } = await sync.getQueueSummary();
  rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const images = new Map((await db.getAll('images')).map((i) => [i.id, i]));
  const prog = syncSnapshot?.progress;
  const statusList = (status) => rows.filter((q) => q.status === status);
  const itemHtml = (q) => {
    const img = images.get(q.imageId);
    return `<div class="sync-item">
      ${img?.thumbnailBlob ? `<img src="${URL.createObjectURL(img.thumbnailBlob)}" alt="" data-url="1">` : `<div class="avatar">${ico('file')}</div>`}
      <div class="grow" style="min-width:0">
        <div class="bold truncate">${esc(img?.title || q.imageId)}</div>
        <div class="small muted">${esc(relativeTime(q.createdAt))} ${q.retryCount ? `· ${q.retryCount} retries` : ''}</div>
        ${q.lastError ? `<div class="tiny" style="color:var(--danger)">${esc(q.lastError.slice(0, 110))}</div>` : ''}
        ${q.status === 'uploading' ? `<div class="progress-track mt-1"><div class="progress-fill" style="width:${q.progress || 0}%"></div></div>` : ''}
      </div>
      ${ico(statusIcon(q.status))}
    </div>`;
  };
  const section = (title, status) => {
    const list = statusList(status);
    if (!list.length) return '';
    return `<h3 class="section-title mt-3">${ico(statusIcon(status))}${esc(t(status))} (${list.length})</h3>
      <div class="stack-sm">${list.map(itemHtml).join('')}</div>`;
  };
  const actions = statusList('failed').length || statusList('waiting_for_internet').length;

  root.innerHTML = `
    <section class="view">
      <h1 class="view-title">${esc(t('syncTitle'))}</h1>
      <p class="view-sub">${esc(t('syncSub'))}</p>
      <div class="card mb-2">
        <div class="row-between wrap mb-2">
          <div class="row">
            <span class="status-pill ${syncSnapshot?.backendOnline ? 'online' : 'offline'}"><i class="status-dot"></i>${esc(syncSnapshot?.backendOnline ? t('online') : t('offline'))}</span>
            <span class="badge ${counts.pending + counts.uploading + counts.waiting_for_internet ? 'pending' : 'synced'}">${counts.pending + counts.uploading + counts.waiting_for_internet} ${esc(t('pending'))}</span>
          </div>
          <div class="row wrap">
            <button class="btn btn-primary btn-sm" id="y-all">${ico('sync')}${esc(t('syncAll'))}</button>
            ${actions ? `<button class="btn btn-ghost btn-sm" id="y-retry">${ico('refresh')}${esc(t('retryFailed'))}</button>` : ''}
          </div>
        </div>
        ${prog ? `<div class="small muted mb-1">${esc(t('uploadProgress'))}: ${esc(prog.title)} — ${prog.percent}%</div>
          <div class="progress-track"><div class="progress-fill" style="width:${prog.percent}%"></div></div>` : ''}
        <div class="small muted mt-2">${esc(t('lastSync'))}: ${esc(relativeTime(getPref('lastSuccessfulSyncAt')))}</div>
      </div>

      <div class="notice mb-2">${ico('sync')}<span>${esc(t('backgroundNote'))}</span></div>

      ${!rows.length ? renderEmpty('cloud', t('queueEmpty'), t('queueEmptyDesc'))
        : section('uploading', 'uploading') + section('pending', 'pending') + section('waiting_for_internet', 'waiting_for_internet')
          + section('failed', 'failed') + section('synced', 'synced')}
    </section>`;

  root.querySelectorAll('[data-url="1"]').forEach((img) => {
    img.addEventListener('load', () => URL.revokeObjectURL(img.src), { once: true });
    img.addEventListener('error', () => URL.revokeObjectURL(img.src), { once: true });
  });
  root.querySelector('#y-all').onclick = async () => {
    await sync.runSync(true);
    ctx.rerender();
  };
  root.querySelector('#y-retry')?.addEventListener('click', async () => {
    await sync.retryFailed();
    ctx.rerender();
  });
}

function statusIcon(status) {
  return ({ pending: 'upload', uploading: 'sync', synced: 'check', failed: 'warning', waiting_for_internet: 'wifi-off' })[status] || 'sync';
}

/* ---------------- Header, badges, PWA ---------------- */
function updateHeader() {
  const pill = document.getElementById('status-pill');
  const txt = document.getElementById('status-text');
  const busy = syncSnapshot?.running;
  pill.classList.toggle('online', Boolean(syncSnapshot?.backendOnline) && !busy);
  pill.classList.toggle('offline', !syncSnapshot?.backendOnline && !busy);
  pill.classList.toggle('busy', Boolean(busy));
  txt.textContent = busy ? t('syncing') : (syncSnapshot?.backendOnline ? t('online') : t('offline'));
  const name = auth.currentUser()?.email || t('guest');
  document.getElementById('account-name').textContent = auth.isSignedIn() ? name.split('@')[0] : t('guest');
  document.getElementById('account-email').textContent = auth.isSignedIn() ? name : '';
}

async function updateBadges() {
  const { counts } = await sync.getQueueSummary();
  const active = counts.pending + counts.uploading + counts.failed + counts.waiting_for_internet;
  const newCount = await getNewCount();
  for (const id of ['nav-pending-badge']) {
    const el = document.getElementById(id);
    el.hidden = active === 0; el.textContent = active;
  }
  const nb = document.getElementById('nav-new-badge');
  nb.hidden = newCount === 0; nb.textContent = newCount;
  document.getElementById('bottom-new-dot').hidden = newCount === 0;
}

async function installPWA() {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  const choice = await deferredInstall.userChoice;
  if (choice.outcome === 'accepted') toast(t('toastSaved'), 'success');
  deferredInstall = null;
  document.getElementById('btn-install').hidden = true;
}

function bindEvents() {
  document.getElementById('btn-menu').onclick = openDrawer;
  document.getElementById('btn-close-drawer').onclick = closeDrawer;
  document.getElementById('drawer-backdrop').onclick = closeDrawer;
  document.getElementById('btn-theme').onclick = () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    setPref('theme', next); applyTheme();
  };
  document.getElementById('btn-lang').onclick = () => {
    setPref('lang', getPref('lang') === 'ar' ? 'en' : 'ar');
    applyLang(); ctx.rerender();
  };
  document.getElementById('btn-install').onclick = installPWA;
  document.querySelectorAll('[data-route]').forEach((el) => el.onclick = () => navigate(el.dataset.route));
  window.addEventListener('hashchange', () => {
    const r = location.hash.replace('#', '');
    if (ROUTES.includes(r) && r !== currentRoute) renderRoute(r);
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (getPref('theme') === 'auto') applyTheme(); });
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); deferredInstall = e;
    document.getElementById('btn-install').hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    document.getElementById('btn-install').hidden = true;
    toast(t('toastSaved'), 'success');
  });
  sync.subscribe((snap) => {
    syncSnapshot = snap;
    updateHeader();
    updateBadges();
    if (currentRoute === 'sync' && !snap.running) renderRoute('sync');
  });
  auth.onChange(() => { updateHeader(); updateBadges(); });
}

async function registerSW() {
  if (!('serviceWorker' in navigator)) {
    document.getElementById('sw-status').textContent = `${APP_VERSION} · Service Worker unsupported`;
    return;
  }
  try {
    const reg = await navigator.serviceWorker.register('./service-worker.js', { scope: './' });
    document.getElementById('sw-status').textContent = `${APP_VERSION} · ${t('readyOffline')}`;
    if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
  } catch (e) {
    document.getElementById('sw-status').textContent = `${APP_VERSION} · ${t('offline')}`;
  }
}

async function boot() {
  applyTheme();
  applyLang();
  bindEvents();
  await auth.initAuth();
  await subjectsMod.ensureDefaults();
  requestPersistentStorage();
  sync.initSyncEngine();
  registerSW();
  if (auth.isSignedIn()) devicesMod.registerThisDevice().catch(() => {});
  const initial = location.hash.replace('#', '');
  await renderRoute(ROUTES.includes(initial) ? initial : 'home');
  sync.scheduleSync(500);
}

boot();
