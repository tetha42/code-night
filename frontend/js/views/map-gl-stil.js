// Kış Kalkanı — 3B harita: stil (zemin kaynakları, renk düzeltme, yol katmanları) ve veri
// map-gl.js haritayı kurar; bu dosya yalnız "neyin, nasıl çizileceğini" tanımlar.
// Zemin: Esri uydu görüntüsü koyu grafit tona çekilir, su siyaha yaklaşır;
// yükseklik (AWS Terrain Tiles) hem 3B arazi hem gölgelendirme (hillshade) için kullanılır.
// Yollar: koyu kenar + durum renkli çekirdek + yumuşak parıltı. Neon yok, ince ve net.

import { geometriYukle, yolCizgisi } from './map-geo.js';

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

/** Çizginin uzunluğa göre tam ortası: { nokta: [lat, lon], a, b } (a→b = ortanın düştüğü parça) */
function ortaBul(latlngs) {
  const k = Math.cos((latlngs[0][0] * Math.PI) / 180); // boylam düzeltmesi
  const parca = latlngs.slice(1).map((p, i) => Math.hypot(p[0] - latlngs[i][0], (p[1] - latlngs[i][1]) * k));
  let kalan = parca.reduce((x, y) => x + y, 0) / 2;
  for (let i = 0; i < parca.length; i++) {
    const [a, b] = [latlngs[i], latlngs[i + 1]];
    if (kalan <= parca[i]) {
      const t = parca[i] ? kalan / parca[i] : 0;
      return { nokta: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], a, b };
    }
    kalan -= parca[i];
  }
  const n = latlngs.length;
  return { nokta: latlngs[n - 1], a: latlngs[Math.max(0, n - 2)], b: latlngs[n - 1] };
}


// Yana kaymanın yakınlığa göre çarpanı: [yakınlık, çarpan]. Hem çizgi katmanları hem rozet bunu kullanır.
const KAY_DURAK = [[8, 0.7], [11, 1], [15, 1.5]];
function kayCarpan(z) {
  if (z <= KAY_DURAK[0][0]) return KAY_DURAK[0][1];
  for (let i = 1; i < KAY_DURAK.length; i++) {
    const [z0, c0] = KAY_DURAK[i - 1], [z1, c1] = KAY_DURAK[i];
    if (z <= z1) return c0 + ((c1 - c0) * (z - z0)) / (z1 - z0);
  }
  return KAY_DURAK[KAY_DURAK.length - 1][1];
}

/**
 * Durum rozetinin yeri: yolun ortası, çizgiyle aynı yana kaymış (rozet kendi çizgisinin üstünde dursun).
 * Kayma ekran pikselidir; o yakınlıktaki metre karşılığı kadar çizgi yönünün sağına gidilir.
 * Döner: (yakınlık) → [lon, lat]
 */
export function rozetYeri(f) {
  const { nokta: [lat, lon], a, b } = ortaBul(f.geometry.coordinates.map(([x, y]) => [y, x]));
  const kay = f.properties.kay || 0, k = Math.cos((lat * Math.PI) / 180);
  const dx = (b[1] - a[1]) * k, dy = b[0] - a[0], boy = Math.hypot(dx, dy) || 1; // doğu, kuzey
  return (z) => {
    const m = (kay * kayCarpan(z) * 40075016.686 * k) / (512 * 2 ** z); // px → metre
    return [lon + ((dy / boy) * m) / (111320 * k), lat - ((dx / boy) * m) / 111320];
  };
}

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

// ---------------------------------------------------------------------------
// Aynı hattı paylaşan yollar: çizgiler üst üste binince alttaki yolun durumu görünmez.
// Çakışan yollara farklı yana kayma (px) verilir; ikisinin rengi de yan yana okunur.
// Kayma çizgi yönüne göredir: ortak hatta ters yönde çizilen iki yolda ekrandaki aralık
// |a + b|, aynı yönde |a − b| olur. Atama bu aralığı her çift için en az ARALIK px tutar.
// ---------------------------------------------------------------------------
const ARALIK = 5; // yan yana iki çizginin merkezleri arası (px, yakınlık 11)
const ADAY = [0, ARALIK, -ARALIK, 2 * ARALIK, -2 * ARALIK, 3 * ARALIK, -3 * ARALIK];
const ORNEK_M = 150, YAKIN_M = 40, ORTAK_EN_AZ = 2; // 2 örnek ≈ 300 m ortak hat
let kaymaOnbellek = { anahtar: '', deger: {} };

/** { id: [[lat, lon], ...] } → { id: kayma px }. Saf fonksiyon; sonuç girdi sırasından bağımsız. */
export function kaymaHesapla(cizgiler) {
  const k = Math.cos((38.5 * Math.PI) / 180);
  const yol = Object.keys(cizgiler).sort().map((id) => {
    const p = cizgiler[id].map(([lat, lon]) => [lon * k * 111320, lat * 111320]); // metre düzlemi
    const ornek = []; // hat boyunca eşit aralıklı (ORNEK_M) noktalar: [x, y, yön x, yön y]
    let kalan = 0; // bir sonraki örneğe kalan mesafe
    for (let i = 1; i < p.length; i++) {
      const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], boy = Math.hypot(dx, dy);
      for (; kalan <= boy; kalan += ORNEK_M) ornek.push([p[i - 1][0] + (dx * kalan) / boy, p[i - 1][1] + (dy * kalan) / boy, dx, dy]);
      kalan -= boy;
    }
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
    return { id, p, ornek, kutu: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  const uzaklik = ([x, y], [ax, ay], [bx, by]) => {
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - dx * t, y - ay - dy * t);
  };
  // a'nın örneklerinden kaçı b'nin hattına YAKIN_M'den yakın → [sayı, yön oyu (+ aynı, − ters)]
  const ortak = (a, b) => {
    let n = 0, yon = 0;
    for (const q of a.ornek) {
      const i = b.p.findIndex((s, j) => j && uzaklik(q, b.p[j - 1], s) < YAKIN_M);
      if (i < 1) continue;
      n++;
      yon += Math.sign(q[2] * (b.p[i][0] - b.p[i - 1][0]) + q[3] * (b.p[i][1] - b.p[i - 1][1]));
    }
    return [n, yon];
  };
  const ayrik = (a, b) => a.kutu[0] > b.kutu[2] + YAKIN_M || b.kutu[0] > a.kutu[2] + YAKIN_M || a.kutu[1] > b.kutu[3] + YAKIN_M || b.kutu[1] > a.kutu[3] + YAKIN_M;
  const sonuc = {};
  yol.forEach((a, i) => {
    const komsu = []; // [komşunun kayması, ters yönde mi]
    for (const b of yol.slice(0, i)) {
      if (ayrik(a, b)) continue;
      const [n1, y1] = ortak(a, b), [n2, y2] = ortak(b, a);
      if (Math.max(n1, n2) >= ORTAK_EN_AZ) komsu.push([sonuc[b.id], y1 + y2 < 0]);
    }
    sonuc[a.id] = ADAY.find((v) => komsu.every(([o, ters]) => Math.abs(ters ? v + o : v - o) >= ARALIK)) ?? 0;
  });
  return sonuc;
}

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
export function opaklik([normal, soluk], tut) {
  return tut ? ['case', ['in', ['get', 'id'], ['literal', tut]], normal, soluk] : normal;
}

// ---------------------------------------------------------------------------
// Kadraj: noktaların ekrandaki kutusu panellerin arasındaki boş alanı doldursun
// ---------------------------------------------------------------------------
/**
 * Eğik bakışta uzak kısım küçük görünür; fitBounds bunu bilmez. Bu yüzden noktalar ekrana
 * izdüşürülür, yakınlık ve merkez birkaç adımda düzeltilir. Kamera yerinde bırakılır,
 * hedef kamera döner. p = kenar boşlukları (px), yazi[i] = i. noktanın sağındaki ad genişliği.
 */
export function kadrajHesapla(map, noktalar, p, { pitch, bearing }, enFazla = 15, yazi = []) {
  const once = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
  const { clientWidth: W, clientHeight: H } = map.getContainer();
  const pay = 16; // işaretin kendi yarıçapı + nefes payı
  const alan = { x1: p.left + pay, x2: W - p.right - pay, y1: p.top + pay, y2: H - p.bottom - pay };
  const lon = noktalar.map((n) => n[0]), lat = noktalar.map((n) => n[1]);
  const orta = [(Math.min(...lon) + Math.max(...lon)) / 2, (Math.min(...lat) + Math.max(...lat)) / 2];
  map.jumpTo({ center: orta, pitch, bearing, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
  for (let i = 0; i < 5; i++) {
    const ek = noktalar.map((n) => map.project(n));
    const x1 = Math.min(...ek.map((q) => q.x)), x2 = Math.max(...ek.map((q, k) => q.x + (yazi[k] || 0)));
    const y1 = Math.min(...ek.map((q) => q.y)), y2 = Math.max(...ek.map((q) => q.y));
    const f = Math.min(4, Math.max(0.25, Math.min((alan.x2 - alan.x1) / Math.max(30, x2 - x1), (alan.y2 - alan.y1) / Math.max(30, y2 - y1))));
    // Kutunun ortası alanın ortasına gelsin: o kadar kaydırılmış ekran noktası yeni merkez olur
    const dx = (x1 + x2) / 2 - (alan.x1 + alan.x2) / 2, dy = (y1 + y2) / 2 - (alan.y1 + alan.y2) / 2;
    map.jumpTo({ center: map.unproject([W / 2 + dx, H / 2 + dy]), zoom: Math.min(enFazla, map.getZoom() + Math.log2(f) * 0.92) });
  }
  const hedef = { center: map.getCenter(), zoom: map.getZoom(), pitch, bearing };
  map.jumpTo(once);
  return hedef;
}

// ---------------------------------------------------------------------------
// Yerleşim adları: çakışma önleyici yerleşim (ekran pikselinde, her kamera hareketinden sonra)
// ---------------------------------------------------------------------------
/**
 * isaretler: [{ el, ad, merkez }] — el = işaretin kökü, ad = ad yazısı.
 * alan: panellerin kapatmadığı ekran bölgesi {x1, x2, y1, y2}; ad bunun dışına taşmasın.
 * engel: adın üstüne binmemesi gereken başka öğeler (yol rozetleri).
 * Sağ, sol, üst, alt sırayla denenir; köy adı hiçbir yere sığmazsa gizlenir
 * (gerçek haritalardaki gibi: yakınlaşınca yer açılır). Hastane adları her zaman görünür.
 */
export function etiketleriYerlestir(isaretler, alan, engel = []) {
  // Ekranda kaplanan kutular: önce rozetler
  const dolu = engel.filter((el) => !el.hidden).map((el) => {
    const k = el.getBoundingClientRect();
    return { x1: k.left, x2: k.right, y1: k.top, y2: k.bottom };
  });
  const cakisir = (k) => dolu.some((o) => k.x1 < o.x2 && k.x2 > o.x1 && k.y1 < o.y2 && k.y2 > o.y1);
  // Önce bütün işaretlerin kendisi: hiçbir ad başka bir işaretin üstüne yazılmasın
  const merkezler = isaretler.map((i) => {
    const k = i.el.getBoundingClientRect();
    const c = { x: k.left + k.width / 2, y: k.top + k.height / 2, r: i.merkez ? 12 : 5 };
    dolu.push({ x1: c.x - c.r, x2: c.x + c.r, y1: c.y - c.r, y2: c.y + c.r });
    return c;
  });
  // Hastaneler önce yer seçer
  const sira = isaretler.map((i, k) => [i, merkezler[k]]).sort((a, b) => b[0].merkez - a[0].merkez);
  for (const [i, c] of sira) {
    const w = i.ad.offsetWidth, h = i.ad.offsetHeight, bos = c.r + 6;
    const yer = {
      sag: { x1: c.x + bos, x2: c.x + bos + w, y1: c.y - h / 2, y2: c.y + h / 2 },
      sol: { x1: c.x - bos - w, x2: c.x - bos, y1: c.y - h / 2, y2: c.y + h / 2 },
      ust: { x1: c.x - w / 2, x2: c.x + w / 2, y1: c.y - bos - h, y2: c.y - bos },
      alt: { x1: c.x - w / 2, x2: c.x + w / 2, y1: c.y + bos, y2: c.y + bos + h },
    };
    const icinde = (k) => !alan || (k.x1 >= alan.x1 && k.x2 <= alan.x2 && k.y1 >= alan.y1 && k.y2 <= alan.y2);
    const secim = Object.keys(yer).find((k) => icinde(yer[k]) && !cakisir(yer[k])) || (i.merkez ? 'sag' : null);
    i.el.dataset.yon = secim || 'sag'; // CSS adı bu yöne koyar (map-gl.css)
    i.ad.classList.toggle('ad-gizli', !secim);
    if (secim) dolu.push(yer[secim]);
  }
}
