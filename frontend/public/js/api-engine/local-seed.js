// local-seed.js — Yerel sürücünün tohum verisi: yerleşimler, yollar, hava.
// Dosyalar assetCache ile indirilir (IndexedDB'de saklanır, ETag ile yenilenir):
//   seed/yerlesimler.json, seed/yollar.json, seed/hava.json
// Satır biçimleri backend'in döndürdüğü alanlarla aynıdır (aynı sırada).

import { havaIndeksi, havaKaydi } from '../risk/risk-rules.js';
import { ASSET_KEYS } from '../storage/asset-catalog.js';
import { NetworkError } from './errors.js';

/** Yerleşim: hastane boolean, nufus sayı ya da null */
export function yerlesimCevir(y) {
  return {
    id: y.id, ad: y.ad, ilce: y.ilce, tur: y.tur,
    rakim_m: y.rakim_m, lat: y.lat, lon: y.lon,
    hastane: Boolean(y.hastane), nufus: y.nufus ?? null,
  };
}

/** Yol: uç adlarıyla birlikte; durum kayıtta varsa oradan gelir (d = { yerlesimHarita, kayit }) */
export function yolCevir(r, d) {
  return {
    id: r.id, baslangic: r.baslangic, bitis: r.bitis,
    baslangic_ad: d.yerlesimHarita.get(r.baslangic)?.ad ?? null,
    bitis_ad: d.yerlesimHarita.get(r.bitis)?.ad ?? null,
    uzunluk_km: r.uzunluk_km, tip: r.tip, en_yuksek_rakim_m: r.en_yuksek_rakim_m,
    hava_bolgesi: r.hava_bolgesi, durum: d.kayit.durumlar[r.id] ?? r.durum,
  };
}

/** @param {{ json(key: string): Promise<any> }} assets  assetCache */
export function createSeedLoader(assets) {
  let seedPromise = null;
  let weatherPromise = null;

  async function loadSeed() {
    try {
      const [yJson, yollar] = await Promise.all([
        assets.json(ASSET_KEYS.settlements), assets.json(ASSET_KEYS.roads),
      ]);
      // Merkezler hastaneli ilçe merkezleri, köyler nüfuslu (db.js iceAktar gibi)
      const yerlesimler = [
        ...yJson.merkezler.map((m) => ({ ...m, tur: 'merkez' })),
        ...yJson.koyler.map((k) => ({ ...k, tur: 'koy' })),
      ].map(yerlesimCevir);
      return { yerlesimler, yerlesimHarita: new Map(yerlesimler.map((y) => [y.id, y])), yollar };
    } catch (err) {
      seedPromise = null; // "Tekrar dene" yeniden denesin
      console.error('Yerel veri yüklenemedi:', err);
      throw new NetworkError('Demo verisi (data/*.json) yüklenemedi.');
    }
  }

  // hava.json bir kez indirilir (168 kayıt: 7 ilçe × 24 saat)
  function loadWeather() {
    return assets.json(ASSET_KEYS.weather)
      .then((ham) => ({ kayitlar: ham.map(havaKaydi), indeks: havaIndeksi(ham) }))
      .catch((err) => {
        weatherPromise = null;
        console.error('Hava verisi yüklenemedi:', err);
        throw new NetworkError('Hava verisi (data/hava.json) yüklenemedi.');
      });
  }

  return {
    seed: () => (seedPromise ??= loadSeed()),
    weather: () => (weatherPromise ??= loadWeather()),
  };
}
