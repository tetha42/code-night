// fake-indexeddb.js — indexed-db.js'in kullandığı IndexedDB alt kümesinin sahtesi (sıfır bağımlılık).
// open/onupgradeneeded, transaction/objectStore, get/put/delete/getAll/clear + oncomplete.
// Veri, aynı fabrikadan açılan bağlantılar arasında paylaşılır (sayfa yenileme benzetimi için).

function makeRequest(run) {
  const req = { result: undefined, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => {
    try { req.result = run(); } catch (e) { req.error = e; req.onerror?.(); return; }
    req.onsuccess?.();
  });
  return req;
}

export function createFakeIndexedDB() {
  const databases = new Map(); // ad → { stores: Map<ad, Map<key, value>>, version }
  const factory = {
    databases,
    open(name, version) {
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        let entry = databases.get(name);
        const fresh = !entry;
        if (fresh) { entry = { stores: new Map(), version }; databases.set(name, entry); }
        const db = {
          objectStoreNames: { contains: (s) => entry.stores.has(s) },
          createObjectStore: (s) => { entry.stores.set(s, new Map()); },
          transaction(storeName) {
            const data = entry.stores.get(storeName);
            const tx = { oncomplete: null, onerror: null, onabort: null };
            const objectStore = {
              get: (k) => makeRequest(() => (data.has(k) ? structuredClone(data.get(k)) : undefined)),
              put: (v) => makeRequest(() => { data.set(v.key, structuredClone(v)); return v.key; }),
              delete: (k) => makeRequest(() => { data.delete(k); }),
              getAll: () => makeRequest(() => [...data.values()].map((v) => structuredClone(v))),
              clear: () => makeRequest(() => { data.clear(); }),
            };
            tx.objectStore = () => objectStore;
            setTimeout(() => tx.oncomplete?.(), 0); // istekler microtask'ta biter; sonra "tamam"
            return tx;
          },
          close() {},
        };
        req.result = db;
        if (fresh) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
  return factory;
}
