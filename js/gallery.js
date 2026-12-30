/** Local gallery: organization, search, favorites, viewer, PDF export, optional enhancement & OCR. */
import * as db from './database.js';
import { listSubjects } from './subjects.js';
import { listLessons } from './lessons.js';
import { downloadBlob, safeFilename } from './storage.js';
import { buildPdf, pdfFilename } from './pdf.js';
import * as proc from './processing.js';
import { t } from './i18n.js';
import { formatDate, toast, esc, ico, showModal, closeModal, confirmDialog, openViewer, debounce, renderEmpty } from './ui.js';

const state = {
  subjectId: '', lessonId: '', search: '', favoritesOnly: false,
  view: 'grid', selected: new Set(), selectMode: false
};

let cleanupUrls = [];
function mkUrl(blob) { const u = URL.createObjectURL(blob); cleanupUrls.push(u); return u; }
export function cleanupGallery() { cleanupUrls.forEach((u) => URL.revokeObjectURL(u)); cleanupUrls = []; }

export async function renderGallery(root, ctx) {
  cleanupGallery();
  const [images, subjects, lessons] = await Promise.all([db.getAll('images'), listSubjects(), listLessons()]);
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const lessonMap = new Map(lessons.map((l) => [l.id, l]));
  images.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  const filtered = images.filter((img) => {
    if (state.subjectId && img.subjectId !== state.subjectId) return false;
    if (state.lessonId && img.lessonId !== state.lessonId) return false;
    if (state.favoritesOnly && !img.favorite) return false;
    if (state.search) {
      const q = state.search.toLowerCase();
      const hay = [img.title, img.ocrText, subjectMap.get(img.subjectId)?.name, lessonMap.get(img.lessonId)?.title,
        formatDate(img.createdAt)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const lessonOptions = lessons.filter((l) => !state.subjectId || l.subjectId === state.subjectId);

  root.innerHTML = `
    <section class="view">
      <div class="row-between wrap mb-2">
        <div><h1 class="view-title">${esc(t('galleryTitle'))}</h1><p class="view-sub">${esc(t('gallerySub'))} · ${images.length}</p></div>
        <div class="row wrap">
          <button class="btn btn-sm ${state.selectMode ? 'btn-accent' : 'btn-ghost'}" id="g-select">${ico('check')}${esc(state.selectMode ? `${t('clearSelection')} (${state.selected.size})` : t('selected'))}</button>
          <button class="icon-btn" id="g-view" title="${esc(state.view === 'grid' ? t('listView') : t('gridView'))}">${ico(state.view === 'grid' ? 'list' : 'grid')}</button>
        </div>
      </div>

      <div class="field"><input class="input" id="g-search" type="search" placeholder="${esc(t('search'))}" value="${esc(state.search)}"></div>
      <div class="chip-row mb-2">
        <button class="chip ${!state.subjectId ? 'active' : ''}" data-sub="">${esc(t('allSubjects'))}</button>
        ${subjects.map((s) => `<button class="chip ${state.subjectId === s.id ? 'active' : ''}" data-sub="${esc(s.id)}">${esc(s.name)}</button>`).join('')}
      </div>
      <div class="row wrap mb-2">
        <select class="select" id="g-lesson" style="max-width:240px">
          <option value="">${esc(t('allLessons'))}</option>
          ${lessonOptions.map((l) => `<option value="${esc(l.id)}" ${state.lessonId === l.id ? 'selected' : ''}>${esc(l.title)}</option>`).join('')}
        </select>
        <button class="chip ${state.favoritesOnly ? 'active' : ''}" id="g-fav">${ico('star')} ${esc(t('favorites'))}</button>
      </div>

      <div id="g-toolbar" ${state.selected.size ? '' : 'hidden'} class="card mb-2 row wrap">
        <span class="bold">${state.selected.size} ${esc(t('selected'))}</span>
        <span class="spacer"></span>
        <button class="btn btn-sm btn-primary" id="g-pdf">${ico('file')}${esc(t('exportPdf'))}</button>
        <button class="btn btn-sm btn-ghost" id="g-download">${ico('download')}${esc(t('downloadSelected'))}</button>
        <button class="btn btn-sm btn-ghost" id="g-move">${ico('lesson')}${esc(t('moveLesson'))}</button>
        <button class="btn btn-sm btn-danger" id="g-delete">${ico('trash')}${esc(t('delete'))}</button>
      </div>

      <div id="g-content"></div>
    </section>`;

  const content = root.querySelector('#g-content');
  const renderItems = () => {
    if (!filtered.length) {
      content.innerHTML = renderEmpty('gallery', t('noPhotos'), t('noPhotosDesc'));
      return;
    }
    if (state.view === 'list') {
      content.innerHTML = `<div class="stack-sm">${filtered.map((img) => {
        const subj = subjectMap.get(img.subjectId);
        const les = lessonMap.get(img.lessonId);
        return `<div class="photo-list-row" data-id="${esc(img.id)}">
          ${state.selectMode ? `<input type="checkbox" data-check="${esc(img.id)}" ${state.selected.has(img.id) ? 'checked' : ''}>` : ''}
          <img src="${mkUrl(img.thumbnailBlob || img.originalBlob)}" alt="">
          <div class="grow" style="min-width:0">
            <div class="bold truncate">${esc(img.title)}</div>
            <div class="small muted truncate">${esc(subj?.name || '')} · ${esc(les?.title || '')}</div>
            <div class="tiny muted">${esc(formatDate(img.createdAt, true))} · ${esc(img.fileSize ? (img.fileSize / 1048576).toFixed(1) + ' MB' : '')}</div>
          </div>
          ${statusPill(img)}
          <button class="icon-btn sm ${img.favorite ? 'active' : ''}" data-fav="${esc(img.id)}" title="${esc(t('favorites'))}">${ico('star', img.favorite ? 'filled' : '')}</button>
        </div>`;
      }).join('')}</div>`;
    } else {
      content.innerHTML = `<div class="grid-gallery">${filtered.map((img) => `
        <div class="photo-tile" data-id="${esc(img.id)}">
          <img src="${mkUrl(img.thumbnailBlob || img.originalBlob)}" alt="${esc(img.title)}" loading="lazy">
          <div class="tile-top">
            ${statusPill(img)}
            <button class="star-btn ${img.favorite ? 'on' : ''}" data-fav="${esc(img.id)}">${ico('star', img.favorite ? 'filled' : '')}</button>
          </div>
          <div class="tile-bottom truncate">${esc(img.title)}</div>
        </div>`).join('')}</div>`;
    }
    content.querySelectorAll('[data-fav]').forEach((btn) => btn.onclick = async (e) => {
      e.stopPropagation();
      await toggleFavorite(btn.dataset.fav);
      await ctx.rerender();
    });
    content.querySelectorAll('[data-check]').forEach((cb) => cb.onchange = () => {
      if (cb.checked) state.selected.add(cb.dataset.check); else state.selected.delete(cb.dataset.check);
      root.querySelector('#g-toolbar').hidden = !state.selected.size;
      root.querySelector('#g-select').textContent = `${t('clearSelection')} (${state.selected.size})`;
    });
    content.querySelectorAll('[data-id]').forEach((el) => el.onclick = async () => {
      if (state.selectMode) {
        const id = el.dataset.id;
        if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
        await ctx.rerender();
        return;
      }
      await openImageViewer(el.dataset.id, ctx);
    });
  };
  renderItems();

  root.querySelector('#g-search').oninput = debounce((e) => { state.search = e.target.value.trim(); renderItems(); }, 200);
  root.querySelectorAll('[data-sub]').forEach((b) => b.onclick = () => {
    state.subjectId = b.dataset.sub; state.lessonId = '';
    ctx.rerender();
  });
  root.querySelector('#g-lesson').onchange = (e) => { state.lessonId = e.target.value; ctx.rerender(); };
  root.querySelector('#g-fav').onclick = () => { state.favoritesOnly = !state.favoritesOnly; ctx.rerender(); };
  root.querySelector('#g-view').onclick = () => { state.view = state.view === 'grid' ? 'list' : 'grid'; ctx.rerender(); };
  root.querySelector('#g-select').onclick = () => {
    state.selectMode = !state.selectMode;
    state.selected.clear();
    ctx.rerender();
  };
  root.querySelector('#g-pdf').onclick = () => exportPdfModal([...state.selected], ctx);
  root.querySelector('#g-download').onclick = async () => {
    for (const id of state.selected) {
      const img = await db.get('images', id);
      if (img?.originalBlob) downloadBlob(img.originalBlob, safeFilename(img.title) + '.' + (img.mimeType?.split('/')[1] || 'jpg'));
    }
  };
  root.querySelector('#g-move').onclick = () => moveModal([...state.selected], ctx);
  root.querySelector('#g-delete').onclick = async () => {
    if (!await confirmDialog(`${t('confirmDeletePhoto')} (${state.selected.size})`)) return;
    for (const id of state.selected) await deleteImage(id);
    state.selected.clear(); state.selectMode = false;
    ctx.rerender();
  };
}

function statusPill(img) {
  const status = img.syncStatus || 'pending';
  return `<span class="tile-status ${esc(status)}">${esc(t(status))}</span>`;
}

async function toggleFavorite(id) {
  const img = await db.get('images', id);
  if (!img) return;
  img.favorite = !img.favorite;
  img.updatedAt = new Date().toISOString();
  await db.put('images', img);
  const cloud = await import('./cloud.js');
  if (img.syncStatus === 'synced') {
    const api = await import('./api.js');
    api.dbUpdate('images', `id=eq.${encodeURIComponent(id)}`, { favorite: img.favorite }).catch(() => {});
  }
}

export async function deleteImage(id, skipConfirm = false) {
  if (!skipConfirm && !await confirmDialog(t('confirmDeletePhoto'))) return false;
  const img = await db.get('images', id);
  if (!img) return false;
  if (img.syncStatus === 'synced' && img.storagePath) {
    const cloud = await import('./cloud.js');
    await cloud.removeCloudImageCompletely(img).catch((e) => toast(e.message, 'warning'));
  }
  await db.deleteLocalImage(id);
  return true;
}

async function openImageViewer(id, ctx) {
  const img = await db.get('images', id);
  if (!img) return toast(t('errorSelectFiles'), 'error');
  const subjects = await listSubjects();
  const lessons = await listLessons();
  const url = URL.createObjectURL(img.originalBlob);
  openViewer({
    blobUrl: url,
    title: img.title,
    subtitle: `${subjects.find((s) => s.id === img.subjectId)?.name || ''} · ${formatDate(img.createdAt, true)} · ${t(img.syncStatus || 'pending')}`,
    actions: [
      { label: t('downloadOriginal'), icon: 'download', onClick: () => downloadBlob(img.originalBlob, safeFilename(img.title) + '.' + (img.mimeType?.split('/')[1] || 'jpg')) },
      { label: t('enhance'), icon: 'magic', onClick: () => { closeViewer(); enhanceModal(id, ctx); } },
      { label: t('ocr'), icon: 'file', onClick: () => { closeViewer(); ocrModal(id, ctx); } },
      { label: t('rename'), icon: 'edit', onClick: () => { closeViewer(); renameModal(id, ctx); } },
      { label: t('delete'), icon: 'trash', danger: true, onClick: async () => { closeViewer(); if (await deleteImage(id)) ctx.rerender(); } }
    ]
  });
  const root = document.getElementById('viewer-root');
  const prev = root.querySelector('[data-v="close"]');
  prev.onclick = () => { URL.revokeObjectURL(url); closeViewer(); };
}

async function renameModal(id, ctx) {
  const img = await db.get('images', id);
  if (!img) return;
  showModal({
    title: t('rename'),
    body: `<div class="field"><label>${esc(t('photoTitle'))}</label><input class="input" id="m-title" value="${esc(img.title)}"></div>
      <div class="modal-actions"><button class="btn btn-ghost" data-close-modal>${esc(t('cancel'))}</button><button class="btn btn-primary" id="m-save">${esc(t('save'))}</button></div>`,
    onMount(m) {
      m.querySelector('#m-title').focus();
      m.querySelector('#m-save').onclick = async () => {
        const title = m.querySelector('#m-title').value.trim();
        if (!title) return;
        img.title = title; img.updatedAt = new Date().toISOString();
        await db.put('images', img);
        const api = await import('./api.js');
        if (img.syncStatus === 'synced') api.dbUpdate('images', `id=eq.${encodeURIComponent(id)}`, { title }).catch(() => {});
        closeModal(); ctx.rerender();
      };
    }
  });
}

async function moveModal(ids, ctx) {
  if (!ids.length) return;
  const lessons = await listLessons();
  const subjects = await listSubjects();
  showModal({
    title: t('moveLesson'),
    body: `<div class="field"><label>${esc(t('lessonTitle'))}</label><select class="select" id="m-lesson">
      ${lessons.map((l) => `<option value="${esc(l.id)}">${esc(subjects.find((s) => s.id === l.subjectId)?.name || '')} — ${esc(l.title)}</option>`).join('')}
    </select></div>
    <div class="modal-actions"><button class="btn btn-ghost" data-close-modal>${esc(t('cancel'))}</button><button class="btn btn-primary" id="m-apply">${esc(t('apply'))}</button></div>`,
    onMount(m) {
      m.querySelector('#m-apply').onclick = async () => {
        const lessonId = m.querySelector('#m-lesson').value;
        const lesson = lessons.find((l) => l.id === lessonId);
        const api = await import('./api.js');
        for (const id of ids) {
          const img = await db.get('images', id);
          if (!img) continue;
          img.lessonId = lessonId; img.subjectId = lesson?.subjectId || img.subjectId;
          img.updatedAt = new Date().toISOString();
          await db.put('images', img);
          if (img.syncStatus === 'synced') api.dbUpdate('images', `id=eq.${encodeURIComponent(id)}`, { lesson_id: lessonId, subject_id: img.subjectId }).catch(() => {});
        }
        state.selected.clear(); state.selectMode = false;
        closeModal(); ctx.rerender();
      };
    }
  });
}

async function exportPdfModal(ids, ctx) {
  const images = (await Promise.all(ids.map((id) => db.get('images', id)))).filter(Boolean);
  if (!images.length) return toast(t('errorSelectFiles'), 'warning');
  let order = images.map((x) => x.id);
  let orientation = 'portrait';

  const body = () => {
    const map = new Map(images.map((x) => [x.id, x]));
    return `<div class="field"><label>${esc(t('lessonTitle'))}</label><select class="select" id="p-orient">
      <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
    </select></div>
    <p class="small muted">${esc(t('exportPdf'))} — ${order.length}</p>
    <div class="stack-sm" style="max-height:240px;overflow:auto" id="p-order">
      ${order.map((id, i) => `<div class="row card flat" style="padding:6px 9px">
        <span class="small muted">${i + 1}</span><span class="grow truncate small">${esc(map.get(id)?.title || id)}</span>
        <button class="icon-btn sm" data-up="${i}" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button class="icon-btn sm" data-down="${i}" ${i === order.length - 1 ? 'disabled' : ''}>↓</button>
      </div>`).join('')}
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" data-close-modal>${esc(t('cancel'))}</button><button class="btn btn-primary" id="p-go">${ico('file')}${esc(t('exportPdf'))}</button></div>`;
  };

  const mount = (m) => {
    m.querySelector('#p-orient').onchange = (e) => { orientation = e.target.value; };
    m.querySelector('#p-order').onclick = (e) => {
      const up = e.target.closest('[data-up]')?.dataset.up;
      const down = e.target.closest('[data-down]')?.dataset.down;
      if (up !== undefined && Number(up) > 0) { const i = Number(up); [order[i - 1], order[i]] = [order[i], order[i - 1]]; }
      else if (down !== undefined && Number(down) < order.length - 1) { const i = Number(down); [order[i + 1], order[i]] = [order[i], order[i + 1]]; }
      else return;
      m.querySelector('.modal-body').innerHTML = body();
      mount(m);
    };
    m.querySelector('#p-go').onclick = async () => {
      try {
        const ordered = order.map((id) => images.find((x) => x.id === id)).filter(Boolean);
        const pdf = await buildPdf(ordered.map((x) => ({ blob: x.originalBlob, title: x.title })), { orientation });
        downloadBlob(pdf, pdfFilename(ordered[0]?.title || 'Lesson'));
        toast(t('toastPdfReady'), 'success');
        closeModal();
      } catch (e) { toast(e.message || t('errorGeneric'), 'error'); }
    };
  };
  showModal({ title: t('exportPdf'), body: body(), onMount: mount, wide: true });
}

/** Optional whiteboard enhancement with interactive 4-corner selection. */
async function enhanceModal(id, ctx) {
  const img = await db.get('images', id);
  if (!img) return;
  let corners = await proc.detectWhiteboardCorners(img.originalBlob).catch(() => [
    { x: 0.02, y: 0.02 }, { x: 0.98, y: 0.02 }, { x: 0.98, y: 0.98 }, { x: 0.02, y: 0.98 }
  ]);
  let contrast = 1.35, shadowReduction = 0.65, warp = true, activeCorner = -1, resultBlob = null;
  const previewUrl = URL.createObjectURL(img.originalBlob);

  showModal({
    title: t('enhance'),
    wide: true,
    body: `
      <div class="notice warn mb-2">${ico('warning')}<span>${esc(t('enhancements'))} — ${esc(t('enhancementNote'))}</span></div>
      <div style="position:relative;max-height:46dvh;overflow:auto;border-radius:14px;background:#000">
        <canvas id="e-canvas" style="width:100%;display:block;touch-action:none"></canvas>
      </div>
      <div class="row wrap mt-2">
        <button class="btn btn-sm btn-ghost" id="e-auto">${ico('magic')}${esc(t('autoBorder'))}</button>
        <label class="row small" style="gap:5px"><input type="checkbox" id="e-warp" checked> ${esc(t('perspectiveCrop'))}</label>
      </div>
      <div class="row wrap mt-2">
        <div style="flex:1;min-width:140px"><label class="small muted">${esc(t('contrast'))}: <span id="e-c-val">1.35</span></label>
          <input type="range" id="e-contrast" min="1" max="2" step="0.05" value="1.35" style="width:100%"></div>
        <div style="flex:1;min-width:140px"><label class="small muted">${esc(t('shadowReduction'))}: <span id="e-s-val">0.65</span></label>
          <input type="range" id="e-shadow" min="0" max="1" step="0.05" value="0.65" style="width:100%"></div>
      </div>
      <div class="modal-actions"><button class="btn btn-ghost" data-close-modal>${esc(t('cancel'))}</button>
        <button class="btn btn-primary" id="e-save">${ico('check')}${esc(t('saveEnhanced'))}</button></div>`,
    onMount(m) {
      const canvas = m.querySelector('#e-canvas');
      const ctx2d = canvas.getContext('2d');
      const baseImg = new Image();
      baseImg.onload = () => {
        const scale = Math.min(1, 900 / Math.max(baseImg.naturalWidth, baseImg.naturalHeight));
        canvas.width = Math.round(baseImg.naturalWidth * scale);
        canvas.height = Math.round(baseImg.naturalHeight * scale);
        draw();
      };
      baseImg.src = previewUrl;

      function draw() {
        ctx2d.drawImage(baseImg, 0, 0, canvas.width, canvas.height);
        ctx2d.strokeStyle = '#2dd4bf'; ctx2d.lineWidth = 2.5;
        ctx2d.beginPath();
        corners.forEach((p, i) => {
          const x = p.x * canvas.width, y = p.y * canvas.height;
          if (i === 0) ctx2d.moveTo(x, y); else ctx2d.lineTo(x, y);
        });
        ctx2d.closePath(); ctx2d.stroke();
        corners.forEach((p, i) => {
          ctx2d.fillStyle = activeCorner === i ? '#fbbf24' : '#2dd4bf';
          ctx2d.beginPath(); ctx2d.arc(p.x * canvas.width, p.y * canvas.height, 9, 0, Math.PI * 2); ctx2d.fill();
        });
      }
      function nearest(px, py) {
        let best = -1, d = 30;
        corners.forEach((p, i) => {
          const dist = Math.hypot(p.x * canvas.width - px, p.y * canvas.height - py);
          if (dist < d) { d = dist; best = i; }
        });
        return best;
      }
      const pos = (e) => {
        const r = canvas.getBoundingClientRect();
        return { x: (e.clientX - r.left) / r.width * canvas.width, y: (e.clientY - r.top) / r.height * canvas.height };
      };
      canvas.addEventListener('pointerdown', (e) => {
        const p = pos(e);
        activeCorner = nearest(p.x, p.y);
        if (activeCorner >= 0) canvas.setPointerCapture(e.pointerId);
        draw();
      });
      canvas.addEventListener('pointermove', (e) => {
        if (activeCorner < 0) return;
        const p = pos(e);
        corners[activeCorner] = { x: Math.max(0, Math.min(1, p.x / canvas.width)), y: Math.max(0, Math.min(1, p.y / canvas.height)) };
        draw();
      });
      canvas.addEventListener('pointerup', () => { activeCorner = -1; draw(); });

      m.querySelector('#e-auto').onclick = async () => {
        corners = await proc.detectWhiteboardCorners(img.originalBlob);
        draw();
      };
      m.querySelector('#e-warp').onchange = (e) => { warp = e.target.checked; };
      m.querySelector('#e-contrast').oninput = (e) => { contrast = Number(e.target.value); m.querySelector('#e-c-val').textContent = contrast.toFixed(2); };
      m.querySelector('#e-shadow').oninput = (e) => { shadowReduction = Number(e.target.value); m.querySelector('#e-s-val').textContent = shadowReduction.toFixed(2); };
      m.querySelector('#e-save').onclick = async () => {
        try {
          resultBlob = await proc.processWhiteboard(img.originalBlob, { corners, contrast, shadowReduction, warp });
          img.enhancedBlob = resultBlob;
          img.enhancedMime = 'image/jpeg';
          img.enhancedNote = `contrast=${contrast}, shadow=${shadowReduction}, warp=${warp}`;
          img.updatedAt = new Date().toISOString();
          await db.put('images', img);
          URL.revokeObjectURL(previewUrl);
          closeModal();
          toast(t('toastSaved'), 'success');
          ctx.rerender();
        } catch (e) { toast(e.message || t('errorGeneric'), 'error'); }
      };
      const onClose = () => URL.revokeObjectURL(previewUrl);
      m.closest('#modal-root').addEventListener('click', function once(ev) {
        if (ev.target.id === 'modal-root' || ev.target.closest('[data-close-modal]')) { onClose(); m.closest('#modal-root').removeEventListener('click', once); }
      });
    }
  });
}

async function ocrModal(id, ctx) {
  const img = await db.get('images', id);
  if (!img) return;
  const subjects = await listSubjects();
  showModal({
    title: t('ocr'),
    body: `<div class="notice mb-2">${ico('warning')}<span>${esc(t('ocrRequiresNet'))}</span></div>
      <div id="o-progress" class="small muted mb-2"></div>
      <div class="field"><label>${esc(t('extractedText'))}</label><textarea class="textarea" id="o-text" placeholder="${esc(t('noTextExtracted'))}">${esc(img.ocrText || '')}</textarea></div>
      <div id="o-suggest" class="mb-2"></div>
      <div class="modal-actions">
        <button class="btn btn-ghost" id="o-run">${ico('magic')}${esc(t('ocr'))}</button>
        <button class="btn btn-primary" id="o-save">${esc(t('save'))}</button>
      </div>`,
    onMount(m) {
      m.querySelector('#o-run').onclick = async () => {
        const prog = m.querySelector('#o-progress');
        prog.textContent = '…';
        try {
          const text = await proc.extractText(img.enhancedBlob || img.originalBlob, 'ara+eng', (p) => { prog.textContent = `${p}%`; });
          m.querySelector('#o-text').value = text;
          prog.textContent = text ? '✓' : t('noTextExtracted');
          const hint = proc.suggestSubject(text, subjects);
          if (hint) m.querySelector('#o-suggest').innerHTML = `<div class="notice">${ico('subjects')}<span>${esc(t('subjectSuggestion'))}: <strong>${esc(hint.subject.name)}</strong>
            <button class="btn btn-sm btn-accent" id="o-apply" style="margin-inline-start:8px">${esc(t('apply'))}</button></span></div>`;
          m.querySelector('#o-apply')?.addEventListener('click', () => {
            img.subjectId = hint.subject.id;
            db.put('images', img).then(() => ctx.rerender());
          });
        } catch (e) { prog.textContent = ''; toast(e.message || t('errorUnsupported'), 'error'); }
      };
      m.querySelector('#o-save').onclick = async () => {
        img.ocrText = m.querySelector('#o-text').value.trim();
        img.updatedAt = new Date().toISOString();
        await db.put('images', img);
        const api = await import('./api.js');
        if (img.syncStatus === 'synced') api.dbUpdate('images', `id=eq.${encodeURIComponent(id)}`, { ocr_text: img.ocrText }).catch(() => {});
        closeModal(); ctx.rerender();
      };
    }
  });
}
