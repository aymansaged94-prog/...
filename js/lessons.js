/** Lesson sessions (local-first, synced to account). */
import * as db from './database.js';
import * as cloud from './cloud.js';
import { uuid, getPref, setPref } from './config.js';

export async function listLessons(subjectId = null) {
  const rows = await db.getAll('lessons');
  const filtered = subjectId ? rows.filter((l) => l.subjectId === subjectId) : rows;
  return filtered.sort((a, b) => (b.lessonDate || b.createdAt || '').localeCompare(a.lessonDate || a.createdAt || ''));
}

export async function getLesson(id) { return db.get('lessons', id); }
export async function getActiveLesson() {
  const id = getPref('lastLessonId');
  const lesson = id ? await getLesson(id) : null;
  if (lesson) return lesson;
  const all = await listLessons();
  return all[0] || null;
}

export async function createLesson({ subjectId, title, teacher = '', notes = '', lessonDate, lessonTime = '', setActive = true }) {
  const clean = String(title || '').trim();
  if (!clean) throw new Error('Lesson title is required');
  const now = new Date().toISOString();
  const row = {
    id: uuid(), subjectId, title: clean, teacher: String(teacher || '').trim(),
    notes: String(notes || '').trim(),
    lessonDate: lessonDate || now.slice(0, 10),
    lessonTime: lessonTime || new Date().toTimeString().slice(0, 5),
    active: Boolean(setActive), createdAt: now, updatedAt: now, cloudSynced: false
  };
  await db.put('lessons', row);
  if (setActive) {
    for (const l of await db.getAll('lessons')) {
      if (l.id !== row.id && l.active) await db.put('lessons', { ...l, active: false });
    }
    setPref('lastLessonId', row.id);
  }
  cloud.pushLesson(row).then(() => db.put('lessons', { ...row, cloudSynced: true })).catch(() => {});
  return row;
}

export async function updateLesson(id, patch) {
  const row = await db.get('lessons', id);
  if (!row) throw new Error('Lesson not found');
  const next = {
    ...row,
    title: patch.title !== undefined ? String(patch.title).trim() || row.title : row.title,
    teacher: patch.teacher !== undefined ? String(patch.teacher).trim() : row.teacher,
    notes: patch.notes !== undefined ? String(patch.notes).trim() : row.notes,
    subjectId: patch.subjectId || row.subjectId,
    lessonDate: patch.lessonDate || row.lessonDate,
    lessonTime: patch.lessonTime || row.lessonTime,
    updatedAt: new Date().toISOString(),
    cloudSynced: false
  };
  await db.put('lessons', next);
  cloud.pushLesson(next).then(() => db.put('lessons', { ...next, cloudSynced: true })).catch(() => {});
  return next;
}

export async function setActiveLesson(id) {
  const all = await db.getAll('lessons');
  for (const l of all) await db.put('lessons', { ...l, active: l.id === id });
  setPref('lastLessonId', id || '');
}

export async function deleteLesson(id) {
  const images = (await db.getAll('images')).filter((img) => img.lessonId === id);
  if (await cloud.canSync().catch(() => false)) {
    for (const img of images) {
      if (img.syncStatus === 'synced' && img.storagePath) await cloud.removeCloudImageCompletely(img).catch(() => {});
    }
    try {
      const api = await import('./api.js');
      await api.dbDelete('lessons', `id=eq.${encodeURIComponent(id)}`);
    } catch { /* best-effort */ }
  }
  const ops = [];
  for (const img of images) {
    ops.push({ store: 'images', type: 'delete', key: img.id });
    ops.push({ store: 'queue', type: 'delete', key: img.id });
  }
  ops.push({ store: 'lessons', type: 'delete', key: id });
  await db.batch(ops);
  if (getPref('lastLessonId') === id) {
    const rest = await listLessons();
    setPref('lastLessonId', rest[0]?.id || '');
  }
}
