/** Shared UI helpers: toasts, modals, full-screen image viewer, formatting. */
import { t } from './i18n.js';

export function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function ico(name, cls = '') {
  return `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

export function toast(message, type = 'info', duration = 3600) {
  const root = document.getElementById('toast-container');
  if (!root) return;
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  const icon = type === 'success' ? 'check' : type === 'error' ? 'warning' : 'sync';
  node.innerHTML = `${ico(icon)}<span>${esc(message)}</span>`;
  root.appendChild(node);
  setTimeout(() => { node.style.opacity = '0'; setTimeout(() => node.remove(), 220); }, duration);
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (root) { root.hidden = true; root.innerHTML = ''; }
}

/** Show a modal with arbitrary HTML body. Returns the modal element. */
export function showModal({ title, body, onMount, wide = false }) {
  const root = document.getElementById('modal-root');
  root.hidden = false;
  root.innerHTML = `<div class="modal" role="dialog" aria-modal="true" style="width:min(${wide ? 760 : 520}px,100%)">
    <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn sm" data-close-modal>${ico('close')}</button></div>
    <div class="modal-body">${body}</div>
  </div>`;
  root.onclick = (e) => { if (e.target === root || e.target.closest('[data-close-modal]')) closeModal(); };
  if (onMount) onMount(root.querySelector('.modal'));
  return root.querySelector('.modal');
}

export function confirmDialog(message, title = t('confirmDelete'), danger = true) {
  return new Promise((resolve) => {
    showModal({
      title,
      body: `<p class="secondary">${esc(message)}</p>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-answer="no">${esc(t('cancel'))}</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-answer="yes">${esc(t('confirm'))}</button>
        </div>`,
      onMount(modal) {
        modal.querySelectorAll('[data-answer]').forEach((btn) => {
          btn.onclick = () => { closeModal(); resolve(btn.dataset.answer === 'yes'); };
        });
      }
    });
  });
}

export function formatDate(iso, withTime = false) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const lang = document.documentElement.lang === 'en' ? 'en-GB' : 'ar-EG';
  return d.toLocaleString(lang, {
    year: 'numeric', month: 'short', day: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {})
  });
}

export function relativeTime(iso) {
  if (!iso) return t('never');
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return t('never');
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return document.documentElement.lang === 'en' ? 'just now' : 'الآن';
  if (mins < 60) return document.documentElement.lang === 'en' ? `${mins}m ago` : `منذ ${mins} د`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return document.documentElement.lang === 'en' ? `${hrs}h ago` : `منذ ${hrs} س`;
  const days = Math.floor(hrs / 24);
  return document.documentElement.lang === 'en' ? `${days}d ago` : `منذ ${days} ي`;
}

export function statusBadge(status) {
  const label = t(status) || status;
  return `<span class="badge ${esc(status)}">${esc(label)}</span>`;
}

/** Full-screen zoomable viewer. `actions` is an array of {label, icon, onClick, danger}. */
export function openViewer({ blobUrl, title, subtitle = '', actions = [] }) {
  const root = document.getElementById('viewer-root');
  root.hidden = false;
  let scale = 1, tx = 0, ty = 0, dragging = false, sx = 0, sy = 0;
  root.innerHTML = `
    <div class="viewer-top">
      <button class="icon-btn" data-v="close">${ico('close')}</button>
      <div class="grow" style="min-width:0">
        <div class="bold truncate">${esc(title || '')}</div>
        ${subtitle ? `<div class="small muted truncate">${esc(subtitle)}</div>` : ''}
      </div>
      <button class="icon-btn" data-v="zoom-out">${ico('zoom-out')}</button>
      <span class="small" id="viewer-zoom">100%</span>
      <button class="icon-btn" data-v="zoom-in">${ico('zoom-in')}</button>
    </div>
    <div class="viewer-canvas-area" id="viewer-area"><img src="${esc(blobUrl)}" alt="${esc(title || '')}" draggable="false"></div>
    <div class="viewer-bottom">
      ${actions.map((a, i) => `<button class="btn ${a.danger ? 'btn-danger' : 'btn-ghost'}" data-action="${i}">${ico(a.icon || 'download')}${esc(a.label)}</button>`).join('')}
    </div>`;
  const img = root.querySelector('img');
  const area = root.querySelector('#viewer-area');
  const zoomLabel = root.querySelector('#viewer-zoom');
  const apply = () => {
    img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
  };
  const zoom = (factor) => { scale = Math.min(6, Math.max(0.4, scale * factor)); apply(); };
  root.onclick = (e) => {
    const v = e.target.closest('[data-v]')?.dataset.v;
    if (v === 'close') closeViewer();
    if (v === 'zoom-in') zoom(1.3);
    if (v === 'zoom-out') zoom(1 / 1.3);
    const ai = e.target.closest('[data-action]')?.dataset.action;
    if (ai !== undefined && actions[Number(ai)]) actions[Number(ai)].onClick();
  };
  area.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
  area.addEventListener('pointerdown', (e) => { dragging = true; sx = e.clientX - tx; sy = e.clientY - ty; area.setPointerCapture(e.pointerId); });
  area.addEventListener('pointermove', (e) => { if (dragging) { tx = e.clientX - sx; ty = e.clientY - sy; apply(); } });
  area.addEventListener('pointerup', () => { dragging = false; });
  area.addEventListener('dblclick', () => { scale = scale === 1 ? 2 : 1; tx = 0; ty = 0; apply(); });
}

export function closeViewer() {
  const root = document.getElementById('viewer-root');
  if (root) { root.hidden = true; root.innerHTML = ''; }
}

export function renderEmpty(icon, title, desc = '') {
  return `<div class="empty">${ico(icon)}<h3>${esc(title)}</h3>${desc ? `<p class="small">${esc(desc)}</p>` : ''}</div>`;
}

export function debounce(fn, ms = 220) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}
