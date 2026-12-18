// asset-catalog.js — İndirilen varlıkların (asset) anahtarları ve statik yedek adresleri.
// Anahtarlar bucket "kis-kalkani" içindeki nesne anahtarlarıyla aynıdır (S3 rolü).
// API varsa: GET api/varliklar/<anahtar>. API yoksa (GitHub Pages, çevrimdışı sunucu):
// sayfanın yanındaki statik yola düşülür. Göreli adresler site alt yolda da çalışır.

export const ASSET_KEYS = Object.freeze({
  settlements: 'seed/yerlesimler.json',
  roads: 'seed/yollar.json',
  weather: 'seed/hava.json',
  closureList: 'seed/S1_kapatma_listesi.json',
  roadGeometry: 'geo/yol-geometri.json',
});

/** seed/<dosya> → data/<dosya> (Pages dağıtımı data/seed içeriğini data/ altına koyar); geo/ aynı kalır */
export function staticPathFor(key) {
  if (key.startsWith('seed/')) return `data/${key.slice('seed/'.length)}`;
  return key;
}

/** Bir anahtar için denenecek adresler, sırayla: önce API, sonra statik yedek */
export function assetSources(key, { apiBase = 'api/varliklar', staticBase = '' } = {}) {
  const path = key.split('/').map(encodeURIComponent).join('/');
  const sources = [];
  if (apiBase) sources.push(`${apiBase}/${path}`);
  sources.push(`${staticBase}${staticPathFor(key)}`);
  return sources;
}
