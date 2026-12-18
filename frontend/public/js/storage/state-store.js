// state-store.js — Yerel (tarayıcı içi) sürücünün kalıcı durumu: değişen yol durumları + geçmiş.
// Eskiden localStorage'daydı; artık IndexedDB "state" deposunda (tek kayıt: 'local-driver').
// Biçim: { key, durumlar: { Y01: 'kapali' }, gecmis: [ ...kayıtlar ], sonId: 3 }
// Eski localStorage kaydı (kisKalkani.demo.v1) varsa ilk açılışta içe aktarılır ve silinir.

import { createStore, openDatabase, STORE_STATE } from './indexed-db.js';

const RECORD_KEY = 'local-driver';
export const LEGACY_STORAGE_KEY = 'kisKalkani.demo.v1';

const emptyState = () => ({ durumlar: {}, gecmis: [], sonId: 0 });

function normalize(raw) {
  if (raw && typeof raw === 'object' && Array.isArray(raw.gecmis)) {
    return { durumlar: raw.durumlar || {}, gecmis: raw.gecmis, sonId: Number(raw.sonId) || 0 };
  }
  return emptyState();
}

/**
 * @param {object} [options]
 * @param {IDBFactory|null} [options.indexedDB]
 * @param {Storage|null} [options.legacyStorage] eski kaydın okunacağı localStorage
 */
export function createStateStore({ indexedDB = globalThis.indexedDB, legacyStorage } = {}) {
  const store = createStore(openDatabase(indexedDB), STORE_STATE);
  let legacy = legacyStorage;
  if (legacy === undefined) {
    try { legacy = globalThis.localStorage ?? null; } catch { legacy = null; }
  }

  function takeLegacy() {
    try {
      const raw = legacy?.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return null;
      legacy.removeItem(LEGACY_STORAGE_KEY);
      return normalize(JSON.parse(raw));
    } catch { return null; }
  }

  return {
    /** Kayıtlı durumu okur (yoksa eski localStorage'dan taşır, o da yoksa boş) */
    async load() {
      let record = null;
      try { record = await store.get(RECORD_KEY); } catch { /* boş başla */ }
      if (record) return normalize(record);
      const migrated = takeLegacy();
      if (migrated) { await this.save(migrated); return migrated; }
      return emptyState();
    },
    async save(state) {
      try { await store.put({ key: RECORD_KEY, ...normalize(state) }); } catch { /* yalnız bu oturumda kalır */ }
    },
    async reset() {
      try { await store.delete(RECORD_KEY); } catch { /* yok say */ }
      try { legacy?.removeItem(LEGACY_STORAGE_KEY); } catch { /* yok say */ }
    },
  };
}
