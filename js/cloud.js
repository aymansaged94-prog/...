/** Cloud catalog + image metadata synchronization (Supabase PostgREST + Storage). */
import * as api from './api.js';
import * as db from './database.js';
import { isSignedIn, userId } from './auth.js';
import { getPref } from './config.js';

const toCloudSubject = (s) => ({
  id: s.id, user_id: userId(), name: s.name, color: s.color, icon: s.icon,
  created_at: s.createdAt, updated_at: s.updatedAt || s.createdAt
});
const fromCloudSubject = (r) => ({
  id: r.id, name: r.name, color: r.color, icon: r.icon,
  createdAt: r.created_at, updatedAt: r.updated_at, cloudSynced: true
});

const toCloudLesson = (l) => ({
  id: l.id, user_id: userId(), subject_id: l.subjectId, title: l.title,
  teacher: l.teacher || '', notes: l.notes || '',
  lesson_date: l.lessonDate || null, lesson_time: l.lessonTime || null,
  created_at: l.createdAt, updated_at: l.updatedAt || l.createdAt
});
const fromCloudLesson = (r) => ({
  id: r.id, subjectId: r.subject_id, title: r.title, teacher: r.teacher || '',
  notes: r.notes || '', lessonDate: r.lesson_date || '', lessonTime: r.lesson_time || '',
  createdAt: r.created_at, updatedAt: r.updated_at, cloudSynced: true
});

export async function canSync() {
  return isSignedIn() && api.isApiReady() && await api.checkBackendConnectivity();
}

export async function pushSubject(s) {
  if (!await canSync()) return false;
  await api.dbUpsert('subjects', toCloudSubject(s), 'id');
  return true;
}

export async function pushLesson(l) {
  if (!await canSync()) return false;
  await api.dbUpsert('lessons', toCloudLesson(l), 'id');
  return true;
}

/** Bidirectional merge of subjects and lessons without overwriting newer local edits. */
export async function syncCatalog() {
  if (!await canSync()) return { subjects: 0, lessons: 0 };
  const [cloudSubjects, cloudLessons, localSubjects, localLessons] = await Promise.all([
    api.dbSelect('subjects', 'select=*'),
    api.dbSelect('lessons', 'select=*'),
    db.getAll('subjects'),
    db.getAll('lessons')
  ]);

  const sMap = new Map(localSubjects.map((x) => [x.id, x]));
  for (const r of cloudSubjects || []) {
    const remote = fromCloudSubject(r);
    const local = sMap.get(remote.id);
    if (!local || new Date(remote.updatedAt || 0) >= new Date(local.updatedAt || 0)) {
      sMap.set(remote.id, remote);
    }
  }
  const toPushSubjects = localSubjects.filter((s) =>
    !s.cloudSynced || !(cloudSubjects || []).some((r) => r.id === s.id && new Date(r.updated_at || 0) >= new Date(s.updatedAt || 0))
  );
  await db.bulkPut('subjects', [...sMap.values()]);
  for (const s of toPushSubjects) await api.dbUpsert('subjects', toCloudSubject(s), 'id');

  const lMap = new Map(localLessons.map((x) => [x.id, x]));
  for (const r of cloudLessons || []) {
    const remote = fromCloudLesson(r);
    const local = lMap.get(remote.id);
    if (!local || new Date(remote.updatedAt || 0) >= new Date(local.updatedAt || 0)) {
      lMap.set(remote.id, remote);
    }
  }
  const toPushLessons = localLessons.filter((l) =>
    !l.cloudSynced || !(cloudLessons || []).some((r) => r.id === l.id && new Date(r.updated_at || 0) >= new Date(l.updatedAt || 0))
  );
  await db.bulkPut('lessons', [...lMap.values()]);
  for (const l of toPushLessons) await api.dbUpsert('lessons', toCloudLesson(l), 'id');

  return { subjects: sMap.size, lessons: lMap.size };
}

/** Upsert image metadata after successful storage upload. Server confirms row. */
export async function upsertImageMetadata(image) {
  const row = {
    id: image.id,
    user_id: userId(),
    lesson_id: image.lessonId || null,
    subject_id: image.subjectId || null,
    storage_path: image.storagePath,
    original_filename: image.originalFilename || `${image.id}.jpg`,
    title: image.title || image.originalFilename || image.id,
    mime_type: image.mimeType || 'image/jpeg',
    file_size: image.fileSize || 0,
    ocr_text: image.ocrText || '',
    favorite: Boolean(image.favorite),
    device_id: getPref('clientId') || null,
    created_at: image.createdAt,
    uploaded_at: new Date().toISOString()
  };
  const data = await api.dbUpsert('images', row, 'id');
  return Array.isArray(data) ? data[0] : row;
}

export async function deleteCloudImageRow(id) {
  if (!await canSync()) return;
  await api.dbDelete('images', `id=eq.${encodeURIComponent(id)}`);
}

export async function deleteCloudStorageObject(storagePath) {
  if (!await canSync() || !storagePath) return;
  try { await api.deleteObject(storagePath); }
  catch (e) { if (e.status !== 404) throw e; }
}

/** Fetch metadata of all images uploaded by this account (tablet receives these). */
export async function fetchRemoteImages(limit = 500) {
  if (!await canSync()) return null;
  const rows = await api.dbSelect('images', `select=*&order=created_at.desc&limit=${limit}`);
  const list = (rows || []).map((r) => ({
    id: r.id, lessonId: r.lesson_id || '', subjectId: r.subject_id || '',
    storagePath: r.storage_path, title: r.title || r.original_filename || r.id,
    originalFilename: r.original_filename || r.title || r.id,
    mimeType: r.mime_type || 'image/jpeg', fileSize: r.file_size || 0,
    ocrText: r.ocr_text || '', favorite: Boolean(r.favorite),
    createdAt: r.created_at, uploadedAt: r.uploaded_at,
    deviceId: r.device_id || ''
  }));
  await db.bulkPut('remote_images', list);
  return list;
}

/** Download a remote original once and keep a cached copy for offline viewing on the tablet. */
export async function getRemoteBlob(image) {
  const cached = await db.get('remote_blobs', image.id);
  if (cached?.blob) return cached.blob;
  const blob = await api.downloadObject(image.storagePath);
  await db.put('remote_blobs', { id: image.id, blob, downloadedAt: new Date().toISOString() });
  return blob;
}

export async function removeCloudImageCompletely(image) {
  if (!image) return;
  await deleteCloudImageRow(image.id);
  await deleteCloudStorageObject(image.storagePath);
  await db.del('remote_blobs', image.id);
}
