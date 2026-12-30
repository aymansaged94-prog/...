/** Tablet receiving dashboard — original-quality downloads and offline cached copies. */
import * as db from './database.js';
import * as cloud from './cloud.js';
import { getPref, setPref } from './config.js';
import { formatBytes, downloadBlob, safeFilename } from './storage.js';
import { listSubjects } from './subjects.js';
import { listLessons } from './lessons.js';
import { notifyNewPhotos } from './notifications.js';
import { t } from './i18n.js';
import { formatDate, toast, esc, ico, openViewer, debounce, renderEmpty } from './ui.js';

const state = { tab: 'recent', subjectId: '', lessonId: '', search: '', selected: new Set(), selectMode: false, view: 'grid' };
let urls = [];
const thumbCache = new Map();
const PLACEHOLDER = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#e2e8f0"/></svg>');
function mkUrl(blob) {
  if (!blob) return PLACEHOLDER;
  const u = URL.createObjectURL(blob);
  urls.push(u);
  return u;
}
export function cleanupTablet() { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; thumbCache.clear(); }

async function refreshRemote() {
  if (!await cloud.canSync()) return null;
  await cloud.syncCatalog();
  return cloud.fetchRemoteImages();
}

async function getSeenSet() {
  return new Set(await db.getKV('seenRemoteIds', []));
}

async function computeNewIds(remote) {
  const seen = await getSeenSet();
  return new Set(remote.filter((r) => !seen.has(r.id)).map((r) => r.id));
}

export async function markAllRemoteRead() {
  const remote = await db.getAll('remote_images');
  await db.setKV('seenRemoteIds', remote.map((r) => r.id));
  setPref('lastSeenNewCount', 0);
}

export async function getNewCount() {
  const remote = await db.getAll('remote_images');
  const seen = await getSeenSet();
  return remote.filter((r) => !seen.has(r.id)).length;
}

export async function renderTablet(root, ctx) {
  cleanupTablet();
  let remote = (await db.getAll('remote_images')).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const online = await cloud.canSync();
  if (online) {
    const fresh = await refreshRemote();
    if (fresh) remote = fresh;
  }
  const newIds = await computeNewIds(remote);
  if (online && newIds.size > 0 && Number(getPref('lastSeenNewCount') || 0) < newIds.size) {
    notifyNewPhotos(newIds.size);
    setPref('lastSeenNewCount', newIds.size);
  }
  const [subjects, lessons] = await Promise.all([listSubjects(), listLessons()]);
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const lessonMap = new Map(lessons.map((l) => [l.id, l]));

  const filtered = remote.filter((r) => {
    if (state.tab === 'incoming' && !newIds.has(r.id)) return false;
    if (state.subjectId && r.subjectId !== state.subjectId) return false;
    if (state.lessonId && r.lessonId !== state.lessonId) return false;
    if (state.search) {
      const q = state.search.toLowerCase();
      const hay = [r.title, r.ocrText, r.originalFilename, subjectMap.get(r.subjectId)?.name,
        lessonMap.get(r.lessonId)?.title, formatDate(r.createdAt)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  root.innerHTML = `
    <section class="view">
      <div class="row-between wrap mb-2">
        <div><h1 class="view-title">${esc(t('tabletTitle'))}</h1><p class="view-sub">${esc(t('tabletSub'))}</p></div>
        <div class="row wrap">
          ${online ? `<button class="btn btn-sm btn-ghost" id="t-refresh">${ico('refresh')}${esc(t('refresh'))}</button>` : ''}
          <button class="btn btn-sm btn-ghost" id="t-read">${ico('check')}${esc(t('markRead'))}</button>
        </div>
      </div>
      ${online ? '' : `<div class="notice warn mb-2">${ico('wifi-off')}<span>${esc(t('offlineReady'))}</span></div>`}
      <div class="tabs">
        <button class="tab ${state.tab === 'incoming' ? 'active' : ''}" data-tab="incoming">${esc(t('incoming'))} ${newIds.size ? `<span class="badge failed">${newIds.size}</span>` : ''}</button>
        <button class="tab ${state.tab === 'recent' ? 'active' : ''}" data-tab="recent">${esc(t('recentReceived'))}</button>
        <button class="tab ${state.tab === 'subjects' ? 'active' : ''}" data-tab="subjects">${esc(t('subjectCards'))}</button>
        <button class="tab ${state.tab === 'lessons' ? 'active' : ''}" data-tab="lessons">${esc(t('lessonsTitle'))}</button>
        <button class="tab ${state.tab === 'dates' ? 'active' : ''}" data-tab="dates">${esc(t('lessonDate'))}</button>
      </div>
      <div class="field"><input class="input" id="t-search" type="search" placeholder="${esc(t('search'))}" value="${esc(state.search)}"></div>
      <div class="chip-row mb-2">
        <button class="chip ${!state.subjectId ? 'active' : ''}" data-sub="">${esc(t('allSubjects'))}</button>
        ${subjects.map((s) => `<button class="chip ${state.subjectId === s.id ? 'active' : ''}" data-sub="${esc(s.id)}">${esc(s.name)}</button>`).join('')}
      </div>
      <div class="row wrap mb-2">
        <select class="select" id="t-lesson" style="max-width:240px"><option value="">${esc(t('allLessons'))}</option>
          ${lessons.filter((l) => !state.subjectId || l.subjectId === state.subjectId).map((l) => `<option value="${esc(l.id)}" ${state.lessonId === l.id ? 'selected' : ''}>${esc(l.title)}</option>`).join('')}
        </select>
        <button class="btn btn-sm ${state.selectMode ? 'btn-accent' : 'btn-ghost'}" id="t-select">${ico('check')}${esc(state.selectMode ? t('clearSelection') : t('selected'))}</button>
        <button class="icon-btn" id="t-view">${ico(state.view === 'grid' ? 'list' : 'grid')}</button>
      </div>
      <div id="t-toolbar" class="card mb-2 row wrap" ${state.selected.size ? '' : 'hidden'}>
        <span class="bold">${state.selected.size} ${esc(t('selected'))}</span><span class="spacer"></span>
        <button class="btn btn-sm btn-primary" id="t-download-many">${ico('download')}${esc(t('downloadSelected'))}</button>
      </div>
      <div id="t-content"></div>
    </section>`;

  const content = root.querySelector('#t-content');
  const groupBy = (items, keyFn) => {
    const groups = new Map();
    for (const item of items) {
      const k = keyFn(item) || '—';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(item);
    }
    return groups;
  };
  const renderCard = (r) => `
    <div class="photo-tile" data-rid="${esc(r.id)}">
      <img src="${mkUrl(thumbCache.get(r.id))}" alt="" loading="lazy" data-thumb="${esc(r.id)}">
      <div class="tile-top">
        ${newIds.has(r.id) ? `<span class="tile-status synced">${esc(t('newBadge'))}</span>` : '<span></span>'}
        ${state.selectMode ? `<input type="checkbox" data-check="${esc(r.id)}" ${state.selected.has(r.id) ? 'checked' : ''}>` : ''}
      </div>
      <div class="tile-bottom truncate">${esc(r.title)}</div>
    </div>`;

  if (!filtered.length) {
    content.innerHTML = renderEmpty('tablet', t('noRemotePhotos'), t('noRemotePhotosDesc'));
  } else if (state.tab === 'subjects') {
    const groups = groupBy(filtered, (r) => subjectMap.get(r.subjectId)?.name || t('allSubjects'));
    content.innerHTML = [...groups].map(([name, items]) => `
      <div class="mb-3"><h3 class="section-title">${ico('subjects')}${esc(name)} (${items.length})</h3>
        <div class="${state.view === 'list' ? 'stack-sm' : 'grid-gallery'}">${items.map(renderCard).join('')}</div></div>`).join('');
  } else if (state.tab === 'lessons') {
    const groups = groupBy(filtered, (r) => lessonMap.get(r.lessonId)?.title || '—');
    content.innerHTML = [...groups].map(([name, items]) => `
      <div class="mb-3"><h3 class="section-title">${ico('lesson')}${esc(name)} (${items.length})</h3>
        <div class="${state.view === 'list' ? 'stack-sm' : 'grid-gallery'}">${items.map(renderCard).join('')}</div></div>`).join('');
  } else if (state.tab === 'dates') {
    const groups = groupBy(filtered, (r) => formatDate(r.createdAt));
    content.innerHTML = [...groups].map(([name, items]) => `
      <div class="mb-3"><h3 class="section-title">${ico('lesson')}${esc(name)} (${items.length})</h3>
        <div class="${state.view === 'list' ? 'stack-sm' : 'grid-gallery'}">${items.map(renderCard).join('')}</div></div>`).join('');
  } else {
    content.innerHTML = `<div class="${state.view === 'list' ? 'stack-sm' : 'grid-gallery'}">${filtered.map(renderCard).join('')}</div>`;
  }

  content.querySelectorAll('[data-check]').forEach((cb) => cb.onchange = () => {
    if (cb.checked) state.selected.add(cb.dataset.check); else state.selected.delete(cb.dataset.check);
    root.querySelector('#t-toolbar').hidden = !state.selected.size;
  });
  content.querySelectorAll('[data-rid]').forEach((el) => el.onclick = async () => {
    if (state.selectMode) {
      const id = el.dataset.rid;
      if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
      ctx.rerender(); return;
    }
    const r = remote.find((x) => x.id === el.dataset.rid);
    if (r) await openRemoteViewer(r, ctx);
  });

  root.querySelector('#t-refresh')?.addEventListener('click', async () => {
    const fresh = await refreshRemote();
    if (fresh) toast(`${fresh.length}`, 'success');
    ctx.rerender();
  });
  root.querySelector('#t-read').onclick = async () => { await markAllRemoteRead(); ctx.rerender(); };
  root.querySelector('#t-search').oninput = debounce((e) => { state.search = e.target.value.trim(); ctx.rerender(); }, 220);
  root.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { state.tab = b.dataset.tab; state.selected.clear(); ctx.rerender(); });
  root.querySelectorAll('[data-sub]').forEach((b) => b.onclick = () => { state.subjectId = b.dataset.sub; state.lessonId = ''; ctx.rerender(); });
  root.querySelector('#t-lesson').onchange = (e) => { state.lessonId = e.target.value; ctx.rerender(); };
  root.querySelector('#t-select').onclick = () => { state.selectMode = !state.selectMode; state.selected.clear(); ctx.rerender(); };
  root.querySelector('#t-view').onclick = () => { state.view = state.view === 'grid' ? 'list' : 'grid'; ctx.rerender(); };
  root.querySelector('#t-download-many').onclick = async () => {
    let ok = 0;
    for (const id of state.selected) {
      const r = remote.find((x) => x.id === id);
      if (r && await downloadRemote(r)) ok++;
    }
    toast(`${ok} / ${state.selected.size}`, 'success');
    state.selected.clear(); state.selectMode = false;
  };

  attachThumbs(root, filtered);
}

async function attachThumbs(root, remote) {
  const { createThumbnail } = await import('./storage.js');
  for (const r of remote.slice(0, 60)) {
    const img = root.querySelector(`img[data-thumb="${CSS.escape(r.id)}"]`);
    if (!img) continue;
    try {
      const blob = await cloud.getRemoteBlob(r);
      const thumb = await createThumbnail(blob);
      thumbCache.set(r.id, thumb);
      img.src = mkUrl(thumb);
    } catch { /* offline & not cached yet: keep placeholder */ }
  }
}

async function downloadRemote(r) {
  try {
    const blob = await cloud.getRemoteBlob(r);
    const ext = (r.mimeType || 'image/jpeg').split('/')[1] || 'jpg';
    downloadBlob(blob, safeFilename(r.originalFilename || r.title) + '.' + ext);
    return true;
  } catch (e) {
    toast(e.message || t('errorGeneric'), 'error');
    return false;
  }
}

async function openRemoteViewer(r, ctx) {
  try {
    const blob = await cloud.getRemoteBlob(r);
    const url = URL.createObjectURL(blob);
    openViewer({
      blobUrl: url,
      title: r.title,
      subtitle: `${formatDate(r.createdAt, true)} · ${formatBytes(r.fileSize || blob.size)}`,
      actions: [
        { label: t('downloadOriginal'), icon: 'download', onClick: () => downloadBlob(blob, safeFilename(r.originalFilename || r.title)) }
      ]
    });
    document.getElementById('viewer-root').querySelector('[data-v="close"]').onclick = () => { URL.revokeObjectURL(url); document.getElementById('viewer-root').hidden = true; document.getElementById('viewer-root').innerHTML = ''; };
  } catch (e) { toast(e.message || t('errorGeneric'), 'error'); }
}
