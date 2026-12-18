// indexed-db.js — Küçük, bağımlılıksız IndexedDB sarmalayıcısı (Promise tabanlı).
// Tek veritabanı: "kis-kalkani". İki nesne deposu:
//   assets — indirilen dosyalar (asset-cache.js): { key, kind, body, etag, ... }
//   state  — yerel sürücünün yol durumu + geçmişi (state-store.js)
// IndexedDB yoksa (gizli sekme, eski tarayıcı, Node testi) createStore bellek içi bir
// depo döndürür: arayüz aynıdır, yalnızca kalıcı değildir.

export const DB_NAME = 'kis-kalkani';
export const DB_VERSION = 1;
export const STORE_ASSETS = 'assets';
export const STORE_STATE = 'state';
const KEY_PATH = 'key';

/** IDBRequest → Promise */
function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB isteği başarısız'));
  });
}

/** İşlem (transaction) bitince çözülen Promise; yazmalar tamamlanmadan "bitti" sayılmaz */
function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB işlemi başarısız'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB işlemi iptal edildi'));
  });
}

/**
 * Veritabanını açar (yoksa oluşturur). Açılamazsa null döner → çağıran bellek deposuna düşer.
 * @param {IDBFactory|null|undefined} factory  varsayılan: globalThis.indexedDB
 */
export function openDatabase(factory = globalThis.indexedDB, name = DB_NAME) {
  if (!factory) return Promise.resolve(null);
  return new Promise((resolve) => {
    let request;
    try { request = factory.open(name, DB_VERSION); } catch { resolve(null); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of [STORE_ASSETS, STORE_STATE]) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: KEY_PATH });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

/** Bellek içi depo (IndexedDB yokken): aynı arayüz */
function createMemoryStore() {
  const map = new Map();
  return {
    async get(key) { return map.has(key) ? structuredClone(map.get(key)) : undefined; },
    async put(record) { map.set(record[KEY_PATH], structuredClone(record)); },
    async delete(key) { map.delete(key); },
    async getAll() { return [...map.values()].map((v) => structuredClone(v)); },
    async clear() { map.clear(); },
  };
}

/**
 * Bir nesne deposu için arayüz: get / put / delete / getAll / clear.
 * Hata olursa (kota, iptal) çağıran try/catch ile yok sayabilir; veri kaybı yerine bellekte kalır.
 * @param {Promise<IDBDatabase|null>} dbPromise
 */
export function createStore(dbPromise, storeName) {
  const memory = createMemoryStore();
  const run = async (mode, action) => {
    const db = await dbPromise;
    if (!db) return { memory: true };
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const result = await requestToPromise(action(store));
    if (mode === 'readwrite') await transactionDone(tx);
    return { result };
  };
  return {
    async get(key) {
      const r = await run('readonly', (s) => s.get(key));
      return r.memory ? memory.get(key) : r.result;
    },
    async put(record) {
      const r = await run('readwrite', (s) => s.put(record));
      if (r.memory) await memory.put(record);
    },
    async delete(key) {
      const r = await run('readwrite', (s) => s.delete(key));
      if (r.memory) await memory.delete(key);
    },
    async getAll() {
      const r = await run('readonly', (s) => s.getAll());
      return r.memory ? memory.getAll() : r.result;
    },
    async clear() {
      const r = await run('readwrite', (s) => s.clear());
      if (r.memory) await memory.clear();
    },
  };
}
