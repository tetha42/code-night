// preferences.js — Küçük kullanıcı tercihleri için localStorage sarmalayıcısı
// (ör. son yazılan "kim" adı). Büyük veri BURAYA yazılmaz: indirilen dosyalar
// IndexedDB'ye gider (asset-cache.js). localStorage yoksa/dolmuşsa bellekte tutar.

/**
 * @param {Storage|null} [storage] varsayılan: globalThis.localStorage (erişim hatası → bellek)
 */
export function createPreferences(storage) {
  let backend = storage;
  if (backend === undefined) {
    try { backend = globalThis.localStorage ?? null; } catch { backend = null; }
  }
  const memory = new Map();
  return {
    get(key, fallback = '') {
      try {
        const v = backend?.getItem(key);
        if (v !== null && v !== undefined) return v;
      } catch { /* erişim yok → bellek */ }
      return memory.has(key) ? memory.get(key) : fallback;
    },
    set(key, value) {
      memory.set(key, String(value));
      try { backend?.setItem(key, String(value)); } catch { /* kota/gizli sekme: yalnız bellekte */ }
    },
    remove(key) {
      memory.delete(key);
      try { backend?.removeItem(key); } catch { /* yok say */ }
    },
  };
}
