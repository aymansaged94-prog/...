/** Smart Whiteboard Camera — original quality capture, ImageCapture first, canvas/file fallback. */
import * as db from './database.js';
import * as sync from './sync.js';
import { uuid, getPref, setPref } from './config.js';
import { createThumbnail, normalizeImageBlob, validateImageBlob, formatBytes } from './storage.js';
import { listSubjects } from './subjects.js';
import { listLessons } from './lessons.js';
import { t } from './i18n.js';
import { toast, esc, ico } from './ui.js';

let stream = null;
let imageCapture = null;
let facing = 'environment';
let torchOn = false;
let previewBlob = null;
let mounted = false;

export function stopCamera() {
  mounted = false;
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }
  imageCapture = null;
  torchOn = false;
}

function supportsTorch(track) {
  try { return Boolean(track?.getCapabilities?.().torch); }
  catch { return false; }
}

async function startStream(video, mode = 'environment') {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(location.protocol === 'https:' || location.hostname === 'localhost' ? 'cameraUnavailable' : 'cameraSecure');
  }
  if (stream) { for (const t of stream.getTracks()) t.stop(); stream = null; }
  const attempts = [
    { video: { facingMode: { ideal: mode }, width: { ideal: 4096 }, height: { ideal: 3072 } }, audio: false },
    { video: { facingMode: mode, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
    { video: true, audio: false }
  ];
  let lastErr = null;
  for (const constraints of attempts) {
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
      break;
    } catch (e) { lastErr = e; }
  }
  if (!stream) {
    if (lastErr?.name === 'NotAllowedError' || lastErr?.name === 'PermissionDeniedError') throw new Error('cameraDenied');
    throw new Error('cameraUnavailable');
  }
  video.srcObject = stream;
  await video.play().catch(() => {});
  const track = stream.getVideoTracks()[0];
  if ('ImageCapture' in window && typeof ImageCapture === 'function') {
    try { imageCapture = new ImageCapture(track); } catch { imageCapture = null; }
  }
  return track;
}

async function captureOriginal(video) {
  // ImageCapture returns the camera's native full-resolution image without canvas re-encoding.
  if (imageCapture) {
    try {
      const blob = await imageCapture.takePhoto();
      if (blob && blob.size > 0) return normalizeImageBlob(blob);
    } catch { /* fall through to canvas */ }
  }
  const w = video.videoWidth || 0;
  const h = video.videoHeight || 0;
  if (!w || !h) throw new Error('cameraUnavailable');
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(video, 0, 0, w, h);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.96));
  if (!blob) throw new Error('cameraUnavailable');
  return blob;
}

function nowLocalDate() { return new Date().toISOString().slice(0, 10); }
function nowLocalTime() { return new Date().toTimeString().slice(0, 5); }

export async function saveCapturedPhoto(blob, meta) {
  const check = validateImageBlob(blob);
  if (check) throw new Error(check);
  const subjects = await listSubjects();
  const lessons = await listLessons();
  const subjectId = meta.subjectId || getPref('lastSubjectId') || subjects[0]?.id || '';
  let lessonId = meta.lessonId || getPref('lastLessonId') || '';

  // Quick capture mode: automatically create a lesson for today if none is selected.
  if (!lessonId && subjectId) {
    const today = nowLocalDate();
    const existing = lessons.find((l) => l.subjectId === subjectId && l.lessonDate === today);
    if (existing) lessonId = existing.id;
    else {
      const { createLesson } = await import('./lessons.js');
      const created = await createLesson({ subjectId, title: `${today} — ${subjects.find((s) => s.id === subjectId)?.name || ''}`, lessonDate: today, lessonTime: nowLocalTime() });
      lessonId = created.id;
    }
  }

  const thumb = await createThumbnail(blob);
  const now = new Date().toISOString();
  const id = uuid();
  const image = {
    id,
    title: (meta.title || '').trim() || `Whiteboard ${now.slice(0, 16).replace('T', ' ')}`,
    subjectId, lessonId,
    createdAt: now, updatedAt: now,
    mimeType: blob.type || 'image/jpeg',
    fileSize: blob.size,
    originalBlob: blob,
    thumbnailBlob: thumb,
    enhancedBlob: null, enhancedMime: '', enhancedNote: '',
    ocrText: '', ocrLang: '',
    favorite: false,
    syncStatus: 'pending',
    retryCount: 0, lastError: '', storagePath: '', uploadedAt: null
  };
  await db.put('images', image);
  await sync.enqueue(id);
  setPref('lastSubjectId', subjectId);
  if (lessonId) setPref('lastLessonId', lessonId);
  return image;
}

/** Mount the camera screen. Returns a cleanup function. */
export async function renderCamera(root, ctx) {
  stopCamera();
  mounted = true;
  previewBlob = null;
  const [subjects, lessons] = await Promise.all([listSubjects(), listLessons()]);
  const activeSubject = getPref('lastSubjectId') || subjects[0]?.id || '';
  const activeLesson = getPref('lastLessonId') || lessons[0]?.id || '';

  root.innerHTML = `
    <section class="view">
      <h1 class="view-title">${esc(t('cameraTitle'))}</h1>
      <p class="view-sub">${esc(t('cameraSub'))}</p>
      <div class="camera-stage" id="camera-stage">
        <video id="camera-video" playsinline autoplay muted></video>
        <div class="camera-controls-top">
          <span class="camera-glass" id="cam-subject-label">${esc(subjects.find((s) => s.id === activeSubject)?.name || t('currentSubject'))}</span>
          <div class="row" style="gap:6px">
            <button class="camera-glass icon-only" id="cam-flash" title="${esc(t('flash'))}">${ico('flash')}</button>
            <button class="camera-glass icon-only" id="cam-switch" title="${esc(t('switchCamera'))}">${ico('switch')}</button>
          </div>
        </div>
      </div>
      <div class="camera-bottom" id="camera-bottom">
        <label class="btn btn-ghost btn-sm" for="cam-file">${ico('gallery')}${esc(t('fileFallback'))}</label>
        <input id="cam-file" type="file" accept="image/*" capture="environment" hidden>
        <button class="shutter" id="cam-shutter" aria-label="${esc(t('quickCapture'))}" disabled></button>
        <button class="btn btn-ghost btn-sm" id="cam-autosave">${ico('check')}${esc(t('autoSave'))}: ${getPref('autoSave') ? '✓' : '✗'}</button>
      </div>
      <div class="grid-2 mt-2">
        <div class="field"><label>${esc(t('currentSubject'))}</label>
          <select class="select" id="cam-subject">${subjects.map((s) => `<option value="${esc(s.id)}" ${s.id === activeSubject ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
        </div>
        <div class="field"><label>${esc(t('currentLessonLabel'))}</label>
          <select class="select" id="cam-lesson">
            <option value="">—</option>
            ${lessons.map((l) => `<option value="${esc(l.id)}" ${l.id === activeLesson ? 'selected' : ''}>${esc(l.title)}</option>`).join('')}
          </select>
        </div>
      </div>
      <p class="small muted center" id="cam-hint">${esc(t('captureHint'))}</p>
    </section>`;

  const video = root.querySelector('#camera-video');
  const stage = root.querySelector('#camera-stage');
  const shutter = root.querySelector('#cam-shutter');
  const flashBtn = root.querySelector('#cam-flash');
  const switchBtn = root.querySelector('#cam-switch');
  const autoBtn = root.querySelector('#cam-autosave');
  const fileInput = root.querySelector('#cam-file');
  const hint = root.querySelector('#cam-hint');
  const subjectSel = root.querySelector('#cam-subject');
  const lessonSel = root.querySelector('#cam-lesson');
  const subjectLabel = root.querySelector('#cam-subject-label');

  subjectSel.onchange = () => {
    setPref('lastSubjectId', subjectSel.value);
    subjectLabel.textContent = subjects.find((s) => s.id === subjectSel.value)?.name || t('currentSubject');
    const filtered = lessons.filter((l) => l.subjectId === subjectSel.value);
    lessonSel.innerHTML = `<option value="">—</option>` + filtered.map((l) => `<option value="${esc(l.id)}" ${l.id === getPref('lastLessonId') ? 'selected' : ''}>${esc(l.title)}</option>`).join('');
  };
  lessonSel.onchange = () => { if (lessonSel.value) setPref('lastLessonId', lessonSel.value); };
  const bindAutoSave = (btn) => {
    btn.onclick = () => {
      const next = !getPref('autoSave');
      setPref('autoSave', next);
      btn.innerHTML = `${ico('check')}${esc(t('autoSave'))}: ${next ? '✓' : '✗'}`;
      btn.classList.toggle('btn-accent', next);
    };
    btn.classList.toggle('btn-accent', getPref('autoSave'));
  };
  bindAutoSave(autoBtn);

  async function initCamera(mode = 'environment') {
    try {
      const track = await startStream(video, mode);
      shutter.disabled = false;
      flashBtn.style.display = supportsTorch(track) ? 'inline-flex' : 'none';
      hint.textContent = `${t('captureHint')} · ${video.videoWidth || '?'}×${video.videoHeight || '?'}`;
    } catch (e) {
      shutter.disabled = true;
      const msg = t(e.message) || e.message || t('cameraUnavailable');
      hint.innerHTML = `<span style="color:var(--warning)">${esc(msg)}</span>`;
      toast(msg, 'warning', 5000);
    }
  }

  flashBtn.onclick = async (e) => {
    const btn = e?.currentTarget || flashBtn;
    const track = stream?.getVideoTracks()[0];
    if (!track || !supportsTorch(track)) return;
    torchOn = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: torchOn }] });
      btn.classList.toggle('active', torchOn);
    } catch { torchOn = false; toast(t('errorUnsupported'), 'warning'); }
  };

  switchBtn.onclick = () => {
    facing = facing === 'environment' ? 'user' : 'environment';
    initCamera(facing);
  };

  async function showPreview(blob) {
    previewBlob = blob;
    stopCamera();
    const url = URL.createObjectURL(blob);
    stage.innerHTML = `<img class="preview-img" src="${url}" alt="preview">`;
    root.querySelector('#camera-bottom').innerHTML = `
      <button class="btn btn-danger" id="cam-retake">${ico('back')}${esc(t('retake'))}</button>
      <button class="btn btn-primary btn-lg" id="cam-save">${ico('check')}${esc(t('saveAndQueue'))}</button>`;
    hint.textContent = `${formatBytes(blob.size)} · ${blob.type}`;
    root.querySelector('#cam-retake').onclick = async () => {
      URL.revokeObjectURL(url);
      previewBlob = null;
      stage.innerHTML = `<video id="camera-video" playsinline autoplay muted></video>
        <div class="camera-controls-top">
          <span class="camera-glass" id="cam-subject-label">${esc(subjectSel.selectedOptions[0]?.textContent || '')}</span>
          <div class="row" style="gap:6px">
            <button class="camera-glass icon-only" id="cam-flash">${ico('flash')}</button>
            <button class="camera-glass icon-only" id="cam-switch">${ico('switch')}</button>
          </div>
        </div>`;
      root.querySelector('#camera-bottom').innerHTML = `
        <label class="btn btn-ghost btn-sm" for="cam-file">${ico('gallery')}${esc(t('fileFallback'))}</label>
        <button class="shutter" id="cam-shutter"></button>
        <button class="btn btn-ghost btn-sm" id="cam-autosave">${ico('check')}${esc(t('autoSave'))}: ${getPref('autoSave') ? '✓' : '✗'}</button>`;
      mounted = true;
      bindAutoSave(root.querySelector('#cam-autosave'));
      root.querySelector('#cam-shutter').onclick = doCapture;
      root.querySelector('#cam-switch').onclick = () => { facing = facing === 'environment' ? 'user' : 'environment'; initCamera(facing); };
      root.querySelector('#cam-flash').onclick = flashBtn.onclick;
      await initCamera(facing);
    };
    root.querySelector('#cam-save').onclick = async () => {
      try {
        await saveCapturedPhoto(blob, { subjectId: subjectSel.value, lessonId: lessonSel.value });
        URL.revokeObjectURL(url);
        toast(t('toastSaved') + (navigator.onLine ? '' : ` · ${t('toastNoInternet')}`), 'success');
        await ctx.rerender();
      } catch (e) {
        toast(e.message || t('errorGeneric'), 'error');
      }
    };
    if (getPref('autoSave')) {
      try {
        await saveCapturedPhoto(blob, { subjectId: subjectSel.value, lessonId: lessonSel.value });
        URL.revokeObjectURL(url);
        toast(t('toastSaved'), 'success');
        await ctx.rerender();
      } catch (e) { toast(e.message || t('errorGeneric'), 'error'); }
    }
  }

  async function doCapture() {
    if (!mounted || shutter.disabled) return;
    shutter.disabled = true;
    hint.textContent = t('capturing');
    try {
      const blob = await captureOriginal(video);
      await showPreview(blob);
    } catch (e) {
      toast(t(e.message) || e.message || t('errorGeneric'), 'error');
      shutter.disabled = false;
      hint.textContent = t('captureHint');
    }
  }

  shutter.onclick = doCapture;
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      await showPreview(normalizeImageBlob(file));
    } catch (e) { toast(e.message || t('errorSelectFiles'), 'error'); }
    fileInput.value = '';
  };

  await initCamera(facing);
  return () => { stopCamera(); };
}
