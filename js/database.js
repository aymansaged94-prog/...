/** IndexedDB — local-first persistent storage for originals, metadata and sync queue. */
const DB_NAME = 'studysync-db';
const DB_VERSION = 1;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('images')) {
        const s = db.createObjectStore('images', { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
        s.createIndex('subjectId', 'subjectId');
        s.createIndex('lessonId', 'lessonId');
        s.createIndex('syncStatus', 'syncStatus');
      }
      if (!db.objectStoreNames.contains('queue')) {
        const s = db.createObjectStore('queue', { keyPath: 'imageId' });
        s.createIndex('status', 'status');
        s.createIndex('nextRetryAt', 'nextRetryAt');
      }
      if (!db.objectStoreNames.contains('subjects')) {
        db.createObjectStore('subjects', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('lessons')) {
        const s = db.createObjectStore('lessons', { keyPath: 'id' });
        s.createIndex('subjectId', 'subjectId');
      }
      if (!db.objectStoreNames.contains('remote_images')) {
        const s = db.createObjectStore('remote_images', { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
        s.createIndex('subjectId', 'subjectId');
        s.createIndex('lessonId', 'lessonId');
      }
      if (!db.objectStoreNames.contains('remote_blobs')) {
        db.createObjectStore('remote_blobs', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database blocked by another tab'));
  });
  return dbPromise;
}

function tx(storeName, mode = 'readonly') {
  return openDB().then((db) => db.transaction(storeName, mode).objectStore(storeName));
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAll(store) { return wrap((await tx(store)).getAll()); }
export async function get(store, key) { return wrap((await tx(store)).get(key)); }
export async function put(store, value) {
  const s = await tx(store, 'readwrite');
  return wrap(s.put(value));
}
export async function bulkPut(store, values) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const v of values) s.put(v);
    t.oncomplete = () => resolve(values.length);
    t.onerror = () => reject(t.error);
  });
}
export async function del(store, key) {
  const s = await tx(store, 'readwrite');
  return wrap(s.delete(key));
}
export async function clear(store) {
  const s = await tx(store, 'readwrite');
  return wrap(s.clear());
}
export async function count(store) { return wrap((await tx(store)).count()); }

export async function getByIndex(store, indexName, key) {
  const s = await tx(store);
  return wrap(s.index(indexName).getAll(key));
}

/** Run multiple operations in one atomic transaction. */
export async function batch(operations) {
  const db = await openDB();
  const stores = [...new Set(operations.map((o) => o.store))];
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, 'readwrite');
    for (const op of operations) {
      const s = t.objectStore(op.store);
      if (op.type === 'put') s.put(op.value);
      else if (op.type === 'delete') s.delete(op.key);
      else if (op.type === 'clear') s.clear();
    }
    t.oncomplete = () => resolve(true);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  });
}

export async function getKV(key, fallback = null) {
  const row = await get('kv', key);
  return row ? row.value : fallback;
}
export async function setKV(key, value) { return put('kv', { key, value }); }

/** Delete a local image together with its queue entry, atomically. */
export async function deleteLocalImage(id) {
  return batch([
    { store: 'images', type: 'delete', key: id },
    { store: 'queue', type: 'delete', key: id }
  ]);
}
