// Kış Kalkanı — 3B harita: stil (zemin kaynakları, renk düzeltme, yol katmanları) ve veri
// map-gl.js haritayı kurar; bu dosya yalnız "neyin, nasıl çizileceğini" tanımlar.
// Ekrandaki yerleşim (rozet, ad, kadraj, tıklama, yana kayma) → map-gl-duzen.js
// Çalışan haritada katman süzgeçleri ve zemin değişimi de burada (dosyanın sonu).
// Zemin: Esri uydu görüntüsü koyu grafit tona çekilir, su siyaha yaklaşır;
// yükseklik (AWS Terrain Tiles) hem 3B arazi hem gölgelendirme (hillshade) için kullanılır.
// Yollar: koyu kenar + durum renkli çekirdek + yumuşak parıltı. Neon yok, ince ve net.

import { geometriYukle, yolCizgisi } from './map-geo.js';
import { KAY_DURAK, kaymaHesapla } from './map-gl-duzen.js';

// ---------------------------------------------------------------------------
// Gerçek yol güzergâhları: dosya (frontend/geo/yol-geometri.json) map-geo.js'te bir kez indirilir.
// "_yaklasik": gerçek rota bulunamayan (düz çizgi / uçta düz bağlantı) yollar.
// ---------------------------------------------------------------------------
let yaklasikListe = []; // dosyadaki "_yaklasik" listesi

/** Geometriyi yükler (ortak önbellek) ve yaklaşık yol listesini alır */
export function geometriHazir() {
  return geometriYukle().then((v) => { yaklasikListe = v?._yaklasik || []; return v; });
}

/** Güzergâh yaklaşık mı? (gerçek yol bulunamadı ya da dosyada yok → düz çizgi) */
export const yaklasikMi = (id, cizgi) => yaklasikListe.includes(id) || cizgi.length < 3;

// ---------------------------------------------------------------------------
// Renkler: kabuğun CSS değişkenlerinden (yoksa sabit yedek)
// ---------------------------------------------------------------------------
const YEDEK = { acik: '#3ddc84', riskli: '#ffb020', kapali: '#ff4d4f', vurgu: '#6fe3ff' };
const DEGISKEN = { acik: '--c-acik', riskli: '--c-riskli', kapali: '--c-kapali', vurgu: '--hud-accent' };

export function renkler() {
  const cs = getComputedStyle(document.documentElement);
  const r = {};
  for (const [ad, degisken] of Object.entries(DEGISKEN)) {
    const v = cs.getPropertyValue(degisken).trim();
    r[ad] = /^(#[0-9a-f]{3,8}|rgba?\(|hsla?\()/i.test(v) ? v : YEDEK[ad]; // WebGL'in anladığı biçimler
  }
  return r;
}

// Yol tipine göre çekirdek kalınlığı (px, yakınlık 10 civarında)
const TIP_GENISLIK = { asfalt: 3.4, stabilize: 2.6, toprak: 2 };

let kaymaOnbellek = { anahtar: '', deger: {} }; // yana kaymalar (map-gl-duzen.js) yalnız geometri değişince hesaplanır

/** Graf → GeoJSON (yol başına bir çizgi; özellikler katman ifadelerinde kullanılır) */
export function yolGeoJson(graph) {
  const byNode = Object.fromEntries((graph?.dugumler || []).map((n) => [n.id, n]));
  const yollar = [];
  for (const e of graph?.kenarlar || []) {
    const a = byNode[e.baslangic], b = byNode[e.bitis];
    if (!a || !b || !Number.isFinite(Number(a.lat)) || !Number.isFinite(Number(b.lat))) continue;
    yollar.push([e, yolCizgisi(e, a, b)]);
  }
  // Kayma yalnız geometriye bağlıdır; durum değişince yeniden hesaplanmaz
  const anahtar = yollar.map(([e, c]) => `${e.id}:${c.length}`).join('|');
  if (kaymaOnbellek.anahtar !== anahtar) {
    kaymaOnbellek = { anahtar, deger: kaymaHesapla(Object.fromEntries(yollar.map(([e, c]) => [e.id, c]))) };
  }
  const features = yollar.map(([e, cizgi]) => ({
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: cizgi.map(([lat, lon]) => [lon, lat]) },
    properties: {
      id: e.id,
      durum: ['acik', 'riskli', 'kapali'].includes(e.durum) ? e.durum : 'acik',
      tip: e.tip || 'toprak',
      w: TIP_GENISLIK[e.tip] || TIP_GENISLIK.toprak,
      yk: yaklasikMi(e.id, cizgi),
      kay: kaymaOnbellek.deger[e.id] || 0,
    },
  }));
  return { type: 'FeatureCollection', features };
}

// ---------------------------------------------------------------------------
// Zemin kaynakları ve atıflar
// ---------------------------------------------------------------------------
const ESRI_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const ESRI_ATIF = 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics';
const OSM_ATIF = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> katkıcıları';
const DEM_ATIF = 'Yükseklik: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen, AWS Terrain Tiles</a>';

// Uydu görüntüsünün renk düzeltmesi: "arazi" = sinema tonu (koyu grafit), "uydu" = daha doğal
export const UYDU_BOYA = {
  arazi: { 'raster-saturation': -0.62, 'raster-contrast': 0.22, 'raster-brightness-max': 0.5, 'raster-brightness-min': 0.015 },
  uydu: { 'raster-saturation': -0.28, 'raster-contrast': 0.1, 'raster-brightness-max': 0.74, 'raster-brightness-min': 0 },
};

export const ABARTI = 1.7; // 3B arazide yükseklik abartısı (dağlar okunaklı, gerçekçi)

/** Gökyüzü + ufuk sisi (3B bakışta dağların arkası soğuk laciverte kararır) */
const GOK = {
  'sky-color': '#03060a',
  'horizon-color': '#173547',
  'fog-color': '#08131b',
  'sky-horizon-blend': 0.55,
  'horizon-fog-blend': 0.75,
  'fog-ground-blend': 0.25,
};

/** Bütün stil: zemin katmanları + yol katmanları. Yollar boş başlar, map-gl.js doldurur. */
export function stilKur(r) {
  const dem = { type: 'raster-dem', tiles: [DEM_URL], encoding: 'terrarium', tileSize: 256, maxzoom: 15 };
  return {
    version: 8,
    sky: GOK,
    terrain: { source: 'dem', exaggeration: ABARTI },
    sources: {
      uydu: { type: 'raster', tiles: [ESRI_URL], tileSize: 256, maxzoom: 18, attribution: ESRI_ATIF },
      sade: { type: 'raster', tiles: [OSM_URL], tileSize: 256, maxzoom: 19, attribution: OSM_ATIF },
      dem: { ...dem, attribution: DEM_ATIF }, // 3B arazi
      golge: dem, // gölgelendirme ayrı kaynaktan (MapLibre önerisi: arazi ile aynı kaynak paylaşılmasın)
      yollar: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      ton: { type: 'geojson', data: { type: 'Polygon', coordinates: [[[38, 35], [47, 35], [47, 42], [38, 42], [38, 35]]] } },
    },
    layers: [
      { id: 'zemin', type: 'background', paint: { 'background-color': '#05080b' } },
      { id: 'uydu', type: 'raster', source: 'uydu', paint: { ...UYDU_BOYA.arazi, 'raster-fade-duration': 250 } },
      {
        // Sade: OSM ters çevrilir (parlaklık aralığı tersine) ve griye çekilir → koyu sokak haritası
        id: 'sade', type: 'raster', source: 'sade', layout: { visibility: 'none' },
        paint: { 'raster-saturation': -1, 'raster-brightness-min': 0.6, 'raster-brightness-max': 0.05, 'raster-contrast': 0.12 },
      },
      {
        id: 'golge', type: 'hillshade', source: 'golge',
        paint: {
          'hillshade-exaggeration': 0.42,
          'hillshade-illumination-direction': 320,
          'hillshade-shadow-color': '#000000',
          'hillshade-highlight-color': 'rgba(170, 215, 240, 0.16)',
          'hillshade-accent-color': '#02050a',
        },
      },
      {
        // Renk düzeltme perdesi: arazinin gölgelerine çok hafif soğuk lacivert (sinema tonu)
        id: 'ton', type: 'fill', source: 'ton', paint: { 'fill-color': '#0a2a3d', 'fill-opacity': 0.2, 'fill-antialias': false },
      },
      ...yolKatmanlari(r),
    ],
  };
}

// ---------------------------------------------------------------------------
// Yol katmanları (alttan üste)
// ---------------------------------------------------------------------------
/** Kalınlık: yakınlaştıkça kalınlaşır. f = çekirdeğe çarpan, ek = sabit ek (px) */
const gen = (f, ek) => ['interpolate', ['linear'], ['zoom'],
  8, ['+', ['*', ['get', 'w'], 0.7 * f], ek],
  11, ['+', ['*', ['get', 'w'], 1.05 * f], ek],
  15, ['+', ['*', ['get', 'w'], 1.9 * f], ek]];

const durumRengi = (r) => ['match', ['get', 'durum'], 'riskli', r.riskli, 'kapali', r.kapali, r.acik];
const yuvarlak = { 'line-cap': 'round', 'line-join': 'round' };

// Seçili yolun "akan" kesik çizgisi için desen dizisi (her karede bir adım kayar)
export const AKIS_ADIM = [
  [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0],
  [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5],
];

/**
 * Katman tanımları. `taban` süzgeci (filter) her katmanın kendi koşuludur;
 * görünürlük süzgeci (durum/tip) map-gl.js'te bununla birleştirilir.
 * `opak`: [normal, soluk] saydamlık — rota vurgusu varken diğer yollar soluklaşır.
 */
export const YOL_KATMAN = [
  { id: 'yol-parilti', taban: true, opak: [0.38, 0.04] },
  { id: 'yol-kasa', taban: ['!', ['get', 'yk']], opak: [0.88, 0.25] },
  { id: 'yol-kasa-yk', taban: ['get', 'yk'], opak: [0.7, 0.2] },
  { id: 'yol-rota', taban: false, opak: null },
  { id: 'yol-acik', taban: ['==', ['get', 'durum'], 'acik'], opak: [1, 0.28] },
  { id: 'yol-riskli', taban: ['==', ['get', 'durum'], 'riskli'], opak: [1, 0.28] },
  { id: 'yol-kapali', taban: ['==', ['get', 'durum'], 'kapali'], opak: [1, 0.28] },
  { id: 'yol-secili-isik', taban: false, opak: null },
  { id: 'yol-secili', taban: false, opak: null },
  { id: 'yol-akis', taban: false, opak: null },
  { id: 'yol-hit', taban: true, opak: null },
];

function yolKatmanlari(r) {
  // Her katman aynı yana kayar (kasa, çekirdek, seçim, dokunma alanı); yakınlaştıkça kayma da büyür
  const kay = ['interpolate', ['linear'], ['zoom'], ...KAY_DURAK.flatMap(([z, c]) => [z, ['*', ['get', 'kay'], c]])];
  const cizgi = (id, layout, paint) => ({ id, type: 'line', source: 'yollar', layout: { ...yuvarlak, ...layout }, paint: { ...paint, 'line-offset': kay } });
  return [
    // Yumuşak dış parıltı: durum renginde, bulanık, çok hafif
    cizgi('yol-parilti', {}, { 'line-color': durumRengi(r), 'line-width': gen(1, 9), 'line-blur': 8, 'line-opacity': 0.38 }),
    // Koyu kenar (kasa): renkli çizgi her zeminde ayrışsın; yaklaşık güzergâhta ince ve kesikli
    cizgi('yol-kasa', {}, { 'line-color': '#04070a', 'line-width': gen(1, 2.6), 'line-opacity': 0.88 }),
    cizgi('yol-kasa-yk', { 'line-cap': 'butt' }, {
      'line-color': '#04070a', 'line-width': gen(1, 1.6), 'line-opacity': 0.7, 'line-dasharray': [1.2, 1.1],
    }),
    // Rota (highlightPath): buz mavisi ince hale
    cizgi('yol-rota', {}, { 'line-color': r.vurgu, 'line-width': gen(1, 6), 'line-blur': 2.5, 'line-opacity': 0.85 }),
    // Çekirdek: açık düz, riskli kesik, kapalı noktalı (durum yalnız renkle verilmez)
    cizgi('yol-acik', {}, { 'line-color': r.acik, 'line-width': gen(1, 0) }),
    cizgi('yol-riskli', { 'line-cap': 'butt' }, { 'line-color': r.riskli, 'line-width': gen(1, 0.4), 'line-dasharray': [2.2, 1.3] }),
    cizgi('yol-kapali', {}, { 'line-color': r.kapali, 'line-width': gen(1, 1.6), 'line-dasharray': [0.1, 1.6] }),
    // Seçili yol: beyaz ışık + beyaz-sıcak çekirdek + üstünde akan durum renkli kesikler
    cizgi('yol-secili-isik', {}, { 'line-color': '#dff6ff', 'line-width': gen(1, 12), 'line-blur': 9, 'line-opacity': 0.42 }),
    cizgi('yol-secili', {}, { 'line-color': '#f4fbff', 'line-width': gen(1, 2.2) }),
    cizgi('yol-akis', { 'line-cap': 'butt' }, {
      'line-color': durumRengi(r), 'line-width': gen(1, 1.2), 'line-dasharray': AKIS_ADIM[0], 'line-opacity': 0.95,
    }),
    // Görünmez geniş dokunma alanı (≥ 28 px): parmakla seçmek kolay olsun
    cizgi('yol-hit', {}, { 'line-color': '#000000', 'line-width': 28, 'line-opacity': 0 }),
  ].map((k) => {
    const t = YOL_KATMAN.find((x) => x.id === k.id).taban;
    return t === true ? k : { ...k, filter: t === false ? ['==', ['get', 'id'], ''] : t };
  });
}

/** Rota vurgusu varken yolun saydamlığı: tutulanlar normal, diğerleri soluk */
function opaklik([normal, soluk], tut) {
  return tut ? ['case', ['in', ['get', 'id'], ['literal', tut]], normal, soluk] : normal;
}

// ---------------------------------------------------------------------------
// Çalışan haritada katman ayarları (map-gl.js çağırır)
// ---------------------------------------------------------------------------
/**
 * Görünürlük süzgeci, seçim ve rota vurgusu. d = { filtre: { acik, riskli, kapali, tip }, secili, vurgu: [id] }
 * Döner: rota/seçim varken soluklaşmayan yol id'leri (yoksa null) — işaretleri soldurmak için.
 */
export function katmanlariUygula(map, d) {
  const durumlar = ['acik', 'riskli', 'kapali'].filter((x) => d.filtre[x] !== false);
  const gorunur = ['all', ['in', ['get', 'durum'], ['literal', durumlar]]];
  if (d.filtre.tip) gorunur.push(['==', ['get', 'tip'], d.filtre.tip]);
  const sec = ['==', ['get', 'id'], d.secili || ''];
  const tut = d.vurgu.length ? [...d.vurgu, ...(d.secili ? [d.secili] : [])] : null; // soluklaşmayanlar
  for (const k of YOL_KATMAN) {
    const taban = k.id === 'yol-rota' ? ['in', ['get', 'id'], ['literal', d.vurgu]]
      : k.taban === false ? sec : k.taban;
    map.setFilter(k.id, ['all', taban, gorunur]);
    if (k.opak) map.setPaintProperty(k.id, 'line-opacity', opaklik(k.opak, tut));
  }
  return tut;
}

/** Zemin: "arazi" (3B) · "uydu" (düz, doğal tonlu) · "sade" (koyu OSM). ucBoyut: yükseklik verisi kullanılsın mı */
export function zeminiUygula(map, zemin, ucBoyut) {
  const uydu = zemin !== 'sade';
  map.setLayoutProperty('uydu', 'visibility', uydu ? 'visible' : 'none');
  map.setLayoutProperty('sade', 'visibility', uydu ? 'none' : 'visible');
  map.setLayoutProperty('golge', 'visibility', ucBoyut ? 'visible' : 'none');
  for (const [k, v] of Object.entries(UYDU_BOYA[zemin === 'uydu' ? 'uydu' : 'arazi'])) map.setPaintProperty('uydu', k, v);
  map.setTerrain(ucBoyut ? { source: 'dem', exaggeration: ABARTI } : null);
}
