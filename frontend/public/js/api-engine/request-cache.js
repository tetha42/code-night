// request-cache.js — GET tekilleştirme (de-dupe) + kısa süreli bellek (memoization).
//   - Aynı anahtarla uçuşta olan istek varsa yenisi açılmaz, aynı söz paylaşılır.
//   - Başarılı sonuç ttlMs boyunca bellekte tutulur; hatalar ASLA saklanmaz.
//   - invalidate() (yazma işlemlerinden sonra) belleği boşaltır ve uçuştaki okumaların
//     sonucunun belleğe yazılmasını engeller (kuşak sayacı).
// Çağırana her seferinde derin kopya verilir; ekran sonucu değiştirse bile önbellek bozulmaz.

export function createRequestCache({ ttlMs = 10_000, now = () => Date.now() } = {}) {
  const memo = new Map(); // anahtar → { value, expires }
  const inflight = new Map(); // anahtar → Promise
  let generation = 0;

  const copy = (v) => (v === undefined || v === null ? v : structuredClone(v));

  return {
    /** @param {string} key  @param {() => Promise<any>} producer */
    async run(key, producer) {
      const hit = memo.get(key);
      if (hit && hit.expires > now()) return copy(hit.value);
      if (hit) memo.delete(key);
      let pending = inflight.get(key);
      if (!pending) {
        const started = generation;
        pending = producer().then((value) => {
          if (started === generation && ttlMs > 0) memo.set(key, { value, expires: now() + ttlMs });
          return value;
        }).finally(() => { if (inflight.get(key) === pending) inflight.delete(key); });
        inflight.set(key, pending);
      }
      return copy(await pending);
    },
    /** Yazma sonrası: bellek ve uçuştaki paylaşım sıfırlanır */
    invalidate() {
      generation++;
      memo.clear();
      inflight.clear();
    },
    size: () => memo.size,
  };
}
