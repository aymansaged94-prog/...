/** Subject management (local-first, synced to account). */
import * as db from './database.js';
import * as cloud from './cloud.js';
import { uuid, getPref, setPref } from './config.js';

export const SUBJECT_ICONS = ['subjects', 'lesson', 'file', 'magic', 'star', 'grid', 'camera', 'sync'];
export const SUBJECT_COLORS = ['#3f51c8', '#0e9f9a', '#d97706', '#dc2626', '#7c3aed', '#0284c7', '#16a34a', '#db2777'];

export const DEFAULT_SUBJECTS = [
  { name: 'اللغة العربية', color: '#3f51c8', icon: 'subjects' },
  { name: 'اللغة الإنجليزية', color: '#0e9f9a', icon: 'file' },
  { name: 'الرياضيات', color: '#d97706', icon: 'grid' },
  { name: 'الفيزياء', color: '#7c3aed', icon: 'magic' },
  { name: 'الكيمياء', color: '#16a34a', icon: 'star' }
];

export async function ensureDefaults() {
  const existing = await db.getAll('subjects');
  if (existing.length) return existing;
  const now = new Date().toISOString();
  const defaults = DEFAULT_SUBJECTS.map((s) => ({
    id: uuid(), name: s.name, color: s.color, icon: s.icon,
    createdAt: now, updatedAt: now, cloudSynced: false
  }));
  await db.bulkPut('subjects', defaults);
  if (!getPref('lastSubjectId')) setPref('lastSubjectId', defaults[0].id);
  return defaults;
}

export async function listSubjects() {
  const rows = await db.getAll('subjects');
  return rows.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
}

export async function getSubject(id) { return db.get('subjects', id); }

export async function createSubject({ name, color, icon }) {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Subject name is required');
  const now = new Date().toISOString();
  const row = {
    id: uuid(), name: clean, color: color || SUBJECT_COLORS[0], icon: icon || 'subjects',
    createdAt: now, updatedAt: now, cloudSynced: false
  };
  await db.put('subjects', row);
  if (!getPref('lastSubjectId')) setPref('lastSubjectId', row.id);
  cloud.pushSubject(row).then(() => db.put('subjects', { ...row, cloudSynced: true })).catch(() => {});
  return row;
}

export async function updateSubject(id, patch) {
  const row = await db.get('subjects', id);
  if (!row) throw new Error('Subject not found');
  const next = {
    ...row,
    name: patch.name !== undefined ? String(patch.name).trim() || row.name : row.name,
    color: patch.color || row.color,
    icon: patch.icon || row.icon,
    updatedAt: new Date().toISOString(),
    cloudSynced: false
  };
  await db.put('subjects', next);
  cloud.pushSubject(next).then(() => db.put('subjects', { ...next, cloudSynced: true })).catch(() => {});
  return next;
}

export async function deleteSubject(id) {
  const lessons = await db.getByIndex('lessons', 'subjectId', id);
  const allImages = await db.getAll('images');
  const images = allImages.filter((img) => img.subjectId === id || lessons.some((l) => l.id === img.lessonId));
  const canCloud = await cloud.canSync().catch(() => false);

  if (canCloud) {
    for (const img of images) {
      if (img.syncStatus === 'synced' && img.storagePath) {
        await cloud.removeCloudImageCompletely(img).catch(() => {});
      }
    }
    for (const l of lessons) await apiDbDelete('lessons', l.id);
    await apiDbDelete('subjects', id);
  }

  const ops = [];
  for (const img of images) {
    ops.push({ store: 'images', type: 'delete', key: img.id });
    ops.push({ store: 'queue', type: 'delete', key: img.id });
  }
  for (const l of lessons) ops.push({ store: 'lessons', type: 'delete', key: l.id });
  ops.push({ store: 'subjects', type: 'delete', key: id });
  await db.batch(ops);

  if (getPref('lastSubjectId') === id) {
    const rest = await listSubjects();
    setPref('lastSubjectId', rest[0]?.id || '');
  }
}

async function apiDbDelete(table, id) {
  try {
    const api = await import('./api.js');
    await api.dbDelete(table, `id=eq.${encodeURIComponent(id)}`);
  } catch { /* best-effort cloud cleanup */ }
}
