/** Blob utilities, thumbnails, quota checks and persistent storage. */
import { getConfig } from './config.js';

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif'];

export function formatBytes(bytes = 0) {
  if (!bytes || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = bytes;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function validateImageBlob(blob) {
  if (!blob || !(blob instanceof Blob)) return 'Invalid file';
  const type = (blob.type || '').toLowerCase().split(';')[0];
  if (!ALLOWED_IMAGE_TYPES.includes(type)) return `Unsupported image type: ${type || 'unknown'}`;
  if (blob.size > getConfig().maxUploadBytes) return `File too large (${formatBytes(blob.size)}). Limit is ${formatBytes(getConfig().maxUploadBytes)}.`;
  if (blob.size === 0) return 'Empty file';
  return null;
}

function loadImageElement(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Cannot decode image')); };
    img.src = url;
  });
}

/** Create a small preview only; the original Blob is never touched. */
export async function createThumbnail(blob, maxPx = getConfig().thumbnailMaxPx) {
  let width = 0, height = 0, source = null;
  try {
    source = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    width = source.width; height = source.height;
  } catch {
    const img = await loadImageElement(blob);
    source = img;
    width = img.naturalWidth; height = img.naturalHeight;
  }
  try {
    const scale = Math.min(1, maxPx / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const thumb = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.72));
    return thumb || blob;
  } finally {
    if (typeof source.close === 'function') source.close();
  }
}

export async function getImageDimensions(blob) {
  try {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const dims = { width: bmp.width, height: bmp.height };
    bmp.close();
    return dims;
  } catch {
    const img = await loadImageElement(blob);
    return { width: img.naturalWidth, height: img.naturalHeight };
  }
}

export async function requestPersistentStorage() {
  if (!navigator.storage?.persist) return false;
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return false; }
}

export async function isPersistentStorage() {
  try { return navigator.storage?.persisted ? await navigator.storage.persisted() : false; }
  catch { return false; }
}

export async function estimateStorage() {
  try {
    const est = await navigator.storage?.estimate?.();
    return est || { usage: 0, quota: 0 };
  } catch { return { usage: 0, quota: 0 }; }
}

export function safeFilename(name, fallback = 'photo') {
  const clean = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 100);
  return clean || fallback;
}

export function extensionForMime(mime) {
  return ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/avif': 'avif' })[mime] || 'jpg';
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeFilename(filename);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Convert a File/Blob to a properly typed Blob (iOS sometimes gives empty type). */
export function normalizeImageBlob(file) {
  const type = file.type || 'image/jpeg';
  return file instanceof Blob ? file.slice(0, file.size, type) : new Blob([file], { type });
}

export async function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export function dataURLToBlob(dataUrl) {
  const [head, b64] = String(dataUrl).split(',');
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
  const bin = atob(b64 || '');
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}
