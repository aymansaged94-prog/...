/**
 * Optional whiteboard processing. Honest, transparent methods:
 *  - Heuristic brightness-based border detection (NOT AI)
 *  - Manual 4-corner homography perspective correction
 *  - Contrast stretch + coarse background shadow reduction
 *  - Optional Tesseract.js OCR (open-source, downloads on first use, requires internet)
 *  - Keyword-rule subject suggestion (NOT AI)
 * Original image is NEVER modified; results are returned as a separate Blob.
 */
import { getImageDimensions } from './storage.js';

const MAX_PROCESS_DIM = 2400; // protects low-RAM Android devices

function decodeToCanvas(blob, maxDim = MAX_PROCESS_DIM) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, w, h);
      resolve(c);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Cannot decode image')); };
    img.src = url;
  });
}

/** Solve A x = b by Gaussian elimination (8x8). */
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    if (Math.abs(M[col][col]) < 1e-10) return null;
    const div = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { u, v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solveLinear(A, b);
  return h ? [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1] : null;
}

function invert3(H) {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const D = -(b * i - c * h), E = a * i - c * g, F = -(a * h - b * g);
  const G = b * f - c * e, H2 = -(a * f - c * d), I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [A / det, D / det, G / det, B / det, E / det, H2 / det, C / det, F / det, I / det];
}

/** Heuristic whiteboard boundary guess (bright rectangular area). Returns corners in normalized 0..1 coords. */
export async function detectWhiteboardCorners(blob) {
  const c = await decodeToCanvas(blob, 360);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const { data, width: w, height: h } = ctx.getImageData(0, 0, c.width, c.height);
  const lum = new Uint8Array(w * h);
  let sum = 0;
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const v = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) | 0;
    lum[i] = v; sum += v;
  }
  const avg = sum / (w * h);
  const threshold = Math.max(115, Math.min(205, avg + 28));
  let minX = w, minY = h, maxX = 0, maxY = 0, count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (lum[y * w + x] >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        count++;
      }
    }
  }
  if (count < w * h * 0.05 || (maxX - minX) < w * 0.25 || (maxY - minY) < h * 0.2) {
    return [{ x: 0.03, y: 0.03 }, { x: 0.97, y: 0.03 }, { x: 0.97, y: 0.97 }, { x: 0.03, y: 0.97 }];
  }
  // Trim 2% to tolerate bright walls/frames around the board
  const padX = (maxX - minX) * 0.02, padY = (maxY - minY) * 0.02;
  const x0 = Math.max(0, (minX + padX) / w), x1 = Math.min(1, (maxX - padX) / w);
  const y0 = Math.max(0, (minY + padY) / h), y1 = Math.min(1, (maxY - padY) / h);
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
}

/** Perspective-warp normalized corners [TL,TR,BR,BL] to a clean rectangle. */
export async function warpWhiteboard(blob, corners) {
  if (corners.length !== 4) throw new Error('Four corners required');
  const srcCanvas = await decodeToCanvas(blob);
  const sw = srcCanvas.width, sh = srcCanvas.height;
  const src = corners.map((p) => ({ x: Math.max(0, Math.min(1, p.x)) * sw, y: Math.max(0, Math.min(1, p.y)) * sh }));
  const topW = Math.hypot(src[1].x - src[0].x, src[1].y - src[0].y);
  const botW = Math.hypot(src[2].x - src[3].x, src[2].y - src[3].y);
  const leftH = Math.hypot(src[3].x - src[0].x, src[3].y - src[0].y);
  const rightH = Math.hypot(src[2].x - src[1].x, src[2].y - src[1].y);
  const W = Math.min(MAX_PROCESS_DIM, Math.max(400, Math.round((topW + botW) / 2)));
  const H = Math.min(MAX_PROCESS_DIM, Math.max(300, Math.round((leftH + rightH) / 2)));
  const inv = invert3(homography(src, [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }]));
  if (!inv) throw new Error('Cannot correct perspective with these corners');

  const srcData = srcCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const octx = out.getContext('2d');
  const dst = octx.createImageData(W, H);
  const od = dst.data;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const den = inv[6] * x + inv[7] * y + inv[8];
      const sx = (inv[0] * x + inv[1] * y + inv[2]) / den;
      const sy = (inv[3] * x + inv[4] * y + inv[5]) / den;
      const di = (y * W + x) * 4;
      if (sx < 0 || sy < 0 || sx >= sw - 1 || sy >= sh - 1) {
        od[di] = od[di + 1] = od[di + 2] = 255; od[di + 3] = 255;
        continue;
      }
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      for (let ch = 0; ch < 3; ch++) {
        const v = srcData[i00 + ch] * (1 - fx) * (1 - fy) + srcData[i10 + ch] * fx * (1 - fy)
          + srcData[i01 + ch] * (1 - fx) * fy + srcData[i11 + ch] * fx * fy;
        od[di + ch] = v;
      }
      od[di + 3] = 255;
    }
  }
  octx.putImageData(dst, 0, 0);
  return out;
}

/** Improve contrast and reduce uneven lighting using a coarse background estimate. */
export function enhanceCanvas(canvas, { contrast = 1.35, shadowReduction = 0.65 } = {}) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const w = canvas.width, h = canvas.height;

  // Coarse 12x12 background luminance grid, bilinearly interpolated
  const gw = 12, gh = 12;
  const bg = new Float32Array(gw * gh);
  const cellW = Math.max(1, Math.floor(w / gw)), cellH = Math.max(1, Math.floor(h / gh));
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let total = 0, n = 0;
      const yEnd = Math.min(h, (gy + 1) * cellH), xEnd = Math.min(w, (gx + 1) * cellW);
      for (let y = gy * cellH; y < yEnd; y += 3) {
        for (let x = gx * cellW; x < xEnd; x += 3) {
          const i = (y * w + x) * 4;
          total += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
          n++;
        }
      }
      bg[gy * gw + gx] = n ? Math.max(80, total / n) : 220;
    }
  }
  const sampleBg = (x, y) => {
    const fx = Math.min(gw - 1.001, x / w * (gw - 1)), fy = Math.min(gh - 1.001, y / h * (gh - 1));
    const gx = fx | 0, gy = fy | 0, tx = fx - gx, ty = fy - gy;
    const a = bg[gy * gw + gx], b = bg[gy * gw + gx + 1];
    const c = bg[(gy + 1) * gw + gx], e = bg[(gy + 1) * gw + gx + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + e * tx) * ty;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const bgLum = shadowReduction > 0 ? sampleBg(x, y) : 255;
      const gain = 1 + shadowReduction * (235 / Math.max(100, bgLum) - 1);
      for (let ch = 0; ch < 3; ch++) {
        let v = d[i + ch] * gain;
        v = (v - 128) * contrast + 128; // contrast stretch around mid-grey
        d[i + ch] = Math.max(0, Math.min(255, v));
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export async function processWhiteboard(blob, { corners, contrast = 1.35, shadowReduction = 0.65, warp = true } = {}) {
  const canvas = warp && corners ? await warpWhiteboard(blob, corners) : await decodeToCanvas(blob);
  enhanceCanvas(canvas, { contrast, shadowReduction });
  const out = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.92));
  return out;
}

let tesseractPromise = null;
async function loadTesseract() {
  if (!tesseractPromise) {
    tesseractPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      s.onload = () => window.Tesseract ? resolve(window.Tesseract) : reject(new Error('OCR library unavailable'));
      s.onerror = () => reject(new Error('OCR requires internet on first use'));
      document.head.appendChild(s);
    }).catch((e) => { tesseractPromise = null; throw e; });
  }
  return tesseractPromise;
}

export async function extractText(blob, lang = 'ara+eng', onProgress = null) {
  const Tesseract = await loadTesseract();
  const worker = await Tesseract.createWorker(lang, 1, {
    logger: (m) => { if (m.status === 'recognizing text' && onProgress) onProgress(Math.round(m.progress * 100)); }
  });
  try {
    const { data } = await worker.recognize(blob);
    return (data?.text || '').trim();
  } finally {
    await worker.terminate();
  }
}

const KEYWORDS = {
  riyadiyat: ['equation', 'matrix', 'integral', 'derivative', 'algebra', 'x²', 'sin', 'cos', 'معرّفة', 'مصفوفة', 'تكامل', 'مشقة', 'معادلة', 'جبر'],
  fizya: ['force', 'velocity', 'energy', 'newton', 'current', 'voltage', 'قوة', 'سرعة', 'طاقة', 'نيوتن', 'تيار', 'جهد'],
  kimya: ['atom', 'molecule', 'reaction', 'acid', 'moles', 'ذرة', 'جزيء', 'تفاعل', 'حمض', 'مول'],
  english: ['grammar', 'verb', 'sentence', 'article', 'قواعد', 'فعل', 'جملة'],
  arabic: ['نحو', 'صرف', 'إعراب', 'جملة اسمية', 'فعل ماضٍ', 'اللغة العربية']
};

/** Rule-based keyword hint (explicitly not AI). */
export function suggestSubject(text, subjects) {
  const lower = String(text || '').toLowerCase();
  let best = null, bestScore = 0;
  for (const s of subjects) {
    const key = Object.keys(KEYWORDS).find((k) => s.name.toLowerCase().includes(k) || s.name.includes({
      riyadiyat: 'الرياضيات', fizya: 'الفيزياء', kimya: 'الكيمياء', english: 'الإنجليزية', arabic: 'العربية'
    }[k] || '@@'));
    if (!key) continue;
    const score = KEYWORDS[key].reduce((n, w) => n + (lower.includes(w.toLowerCase()) ? 1 : 0), 0);
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return bestScore >= 2 ? { subject: best, score: bestScore } : null;
}

export async function getDimensions(blob) { return getImageDimensions(blob); }
