/** Offline PDF builder — embeds JPEG originals directly, no external libraries. */
import { safeFilename } from './storage.js';

async function toJpegBytes(blob) {
  if ((blob.type || '').toLowerCase() === 'image/jpeg') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => {
      const el = new Image();
      el.onload = () => res(el);
      el.onerror = () => rej(new Error('Cannot decode image for PDF'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    const out = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.92));
    return new Uint8Array(await out.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}

async function jpegDimensions(bytes) {
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xFF) { i++; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
    if (marker === 0xD9 || marker === 0xDA) break;
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) {
      return { width: (bytes[i + 7] << 8) | bytes[i + 8], height: (bytes[i + 5] << 8) | bytes[i + 6] };
    }
    i += 2 + len;
  }
  return { width: 1600, height: 1200 };
}

/** Build a PDF from an ordered list of {blob, title}. Orientation: portrait | landscape. */
export async function buildPdf(images, { orientation = 'portrait' } = {}) {
  if (!images.length) throw new Error('No images selected');
  const enc = new TextEncoder();
  const A4W = 595.28, A4H = 841.89;
  const pw = orientation === 'landscape' ? A4H : A4W;
  const ph = orientation === 'landscape' ? A4W : A4H;
  const margin = 18;

  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; }; // 1-based object numbers
  const catalogNum = add(''); // placeholder 1
  const pagesNum = add('');   // placeholder 2
  const kids = [];

  for (let i = 0; i < images.length; i++) {
    const jpeg = await toJpegBytes(images[i].blob);
    const { width, height } = await jpegDimensions(jpeg);
    const scale = Math.min((pw - 2 * margin) / width, (ph - 2 * margin) / height);
    const dw = width * scale, dh = height * scale;
    const x = (pw - dw) / 2, y = (ph - dh) / 2;

    const imgNum = add(null); // binary object placeholder
    const contentNum = add(null);
    const pageNum = add(null);

    const content = enc.encode(`q\n${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm\n/Im${i} Do\nQ\n`);
    objects[contentNum - 1] = {
      header: enc.encode(`<< /Length ${content.length} >>\nstream\n`),
      bytes: content,
      footer: enc.encode('\nendstream')
    };
    objects[imgNum - 1] = {
      header: enc.encode(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      bytes: jpeg,
      footer: enc.encode('\nendstream')
    };
    objects[pageNum - 1] = enc.encode(
      `<< /Type /Page /Parent ${pagesNum} 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] ` +
      `/Resources << /XObject << /Im${i} ${imgNum} 0 R >> >> /Contents ${contentNum} 0 R >>`
    );
    kids.push(`${pageNum} 0 R`);
  }

  objects[catalogNum - 1] = enc.encode(`<< /Type /Catalog /Pages ${pagesNum} 0 R >>`);
  objects[pagesNum - 1] = enc.encode(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`);

  const chunks = [];
  let offset = 0;
  const push = (bytes) => { chunks.push(bytes); offset += bytes.length; };
  push(enc.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset);
    push(enc.encode(`${i + 1} 0 obj\n`));
    const obj = objects[i];
    if (typeof obj === 'string') push(enc.encode(obj));
    else if (obj instanceof Uint8Array) push(obj);
    else { push(obj.header); push(obj.bytes); push(obj.footer); }
    push(enc.encode('\nendobj\n'));
  }
  const xrefStart = offset;
  push(enc.encode(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`));
  for (let i = 1; i <= objects.length; i++) {
    push(enc.encode(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`));
  }
  push(enc.encode(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogNum} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`));
  return new Blob(chunks, { type: 'application/pdf' });
}

export function pdfFilename(title, date = '') {
  return safeFilename(`StudySync_${title || 'Lesson'}_${date || new Date().toISOString().slice(0, 10)}`, 'StudySync') + '.pdf';
}
