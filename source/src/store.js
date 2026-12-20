// store.js — 端末内（ブラウザの IndexedDB）にセッション・軌跡・絵画画像を保存する
const DB_NAME = 'rft-frame';   // V mode 版とは別の保存領域
const VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('traj')) db.createObjectStore('traj', { keyPath: 'key' }).createIndex('sessionId', 'sessionId');
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const P = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

async function run(storeNames, mode, fn) {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, mode);
      let out;
      Promise.resolve(fn(tx)).then((v) => { out = v; }, reject);
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export const putSession = (s) => run(['sessions'], 'readwrite', (tx) => P(tx.objectStore('sessions').put(s)));
export const getSession = (id) => run(['sessions'], 'readonly', (tx) => P(tx.objectStore('sessions').get(id)));
export async function listSessions() {
  const all = await run(['sessions'], 'readonly', (tx) => P(tx.objectStore('sessions').getAll()));
  return (all || []).sort((a, b) => (b.startedISO || '').localeCompare(a.startedISO || ''));
}
export const putTraj = (t) => run(['traj'], 'readwrite', (tx) => P(tx.objectStore('traj').put(t)));
export const getTrajBySession = (sid) => run(['traj'], 'readonly', (tx) => P(tx.objectStore('traj').index('sessionId').getAll(sid)));
export const getAllTraj = () => run(['traj'], 'readonly', (tx) => P(tx.objectStore('traj').getAll()));

export async function deleteSession(id) {
  const keys = (await getTrajBySession(id)).map((t) => t.key);
  return run(['sessions', 'traj'], 'readwrite', (tx) => {
    tx.objectStore('sessions').delete(id);
    keys.forEach((k) => tx.objectStore('traj').delete(k));
  });
}

export async function importBackup(data) {
  const sessions = data.sessions || [], traj = data.traj || [];
  const existing = new Set((await listSessions()).map((s) => s.id));
  let added = 0, skipped = 0;
  const add = sessions.filter((s) => { const ok = s && s.id && Array.isArray(s.rows) && !existing.has(s.id); ok ? added++ : skipped++; return ok; });
  const ids = new Set(add.map((s) => s.id));
  await run(['sessions', 'traj'], 'readwrite', (tx) => {
    add.forEach((s) => tx.objectStore('sessions').put(s));
    traj.filter((t) => t && t.key && ids.has(t.sessionId)).forEach((t) => tx.objectStore('traj').put(t));
  });
  return { added, skipped };
}

export const putAsset = (key, value) => run(['assets'], 'readwrite', (tx) => P(tx.objectStore('assets').put({ key, value })));
export const getAsset = async (key) => { const r = await run(['assets'], 'readonly', (tx) => P(tx.objectStore('assets').get(key))); return r ? r.value : null; };
export const deleteAsset = (key) => run(['assets'], 'readwrite', (tx) => P(tx.objectStore('assets').delete(key)));

export async function requestPersist() {
  try { if (navigator.storage?.persist) return (await navigator.storage.persisted()) || (await navigator.storage.persist()); } catch (e) { /* 未対応 */ }
  return false;
}
export async function estimate() { try { return await navigator.storage?.estimate?.(); } catch (e) { return null; } }
