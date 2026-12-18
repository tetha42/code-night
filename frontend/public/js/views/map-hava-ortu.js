// Kış Kalkanı — Hava görünümü: arazide kar örtüsü (map-hava.js kullanır)
// Örtü UYDURULMAZ, iki veriden türetilir:
//   1) İlçenin o saatteki kar derinliği (hava verisi, 7 ilçe × 24 saat). Bir noktanın ilçesi bilinmediği için
//      yerleşimlere ve yol güzergâhlarına (yolun hava bölgesi) olan uzaklıkla ağırlıklandırılır;
//      verili noktalardan uzaklaştıkça örtü söner (il dışını boyamaz).
//   2) Yükseklik (AWS Terrain Tiles, haritanın 3B arazisiyle aynı kaynak): yükseldikçe derinlik artar
//      (temsili katsayı), alçak vadilerde azalır. Göl yüzeyi düzdür → düzlük maskesiyle boyanmaz.
// Çizim: tek bir RGBA görüntü (yaklaşık 1280×1024 px, ~120 m/px) → MapLibre "image" kaynağı + "raster" katman.
// Doğrulama: style-spec "image" kaynağı (url isteğe bağlı, coordinates: sol üst, sağ üst, sağ alt, sol alt) ve
// ImageSource.updateImage({ image }) — MapLibre 6.22 derlemesinde var. Saat değişince iki katman (a/b) arasında
// yumuşak geçiş yapılır (raster-opacity, requestAnimationFrame ile).

import { geometriYukle, yolCizgisi } from './map-geo.js';
import { bolgeAnahtari } from '../risk/risk-rules.js';

const DEM = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const Z = 10; // yükseklik karolarının yakınlığı (~120 m/px; 20 civarı karo)
const KARO = 256;
const IZGARA = 8; // ilçe ağırlıkları her 8 px'te bir hesaplanır, aradakiler doğrusal
const PAY = 0.16; // verili noktaların çevresine bırakılan pay (derece)
const RAKIM_ETKI = 0.6; // 1000 m yükseldikçe kar derinliği ×1,6 (temsili; alçalınca azalır)
const KAR_ALT = 6, KAR_UST = 44; // cm: örtü bu derinlikte başlar / bu derinlikte tamamlanır
const ORTU_EN = 0.84; // en yoğun örtünün saydamlığı (yollar ve adlar okunur kalsın)
const SOLMA_KM = [7, 18]; // verili noktaya bu uzaklıktan sonra örtü söner
const ISIK = [244, 249, 252], GOLGE = [150, 176, 196]; // kar: aydınlık yamaç / gölgeli yamaç
const KATMAN = ['hava-kar-a', 'hava-kar-b'];

// --- Web Mercator karo hesapları ---
const lonX = (lon) => ((lon + 180) / 360) * 2 ** Z;
const latY = (lat) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** Z;
const xLon = (x) => (x / 2 ** Z) * 360 - 180;
const yLat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI;
const yumusak = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Verili noktalar: yerleşimler (ilçesi) + yol güzergâhı boyunca ~1 km'de bir nokta (yolun hava bölgesi) */
function noktalar(graf) {
  const byNode = Object.fromEntries((graf?.dugumler || []).map((n) => [n.id, n]));
  const liste = [];
  for (const n of graf?.dugumler || []) {
    if (Number.isFinite(Number(n.lat)) && n.ilce) liste.push({ lat: Number(n.lat), lon: Number(n.lon), b: bolgeAnahtari(n.ilce) });
  }
  for (const e of graf?.kenarlar || []) {
    const a = byNode[e.baslangic], c = byNode[e.bitis];
    if (!a || !c || !e.hava_bolgesi) continue;
    let son = null;
    for (const [lat, lon] of yolCizgisi(e, a, c)) {
      if (son && Math.hypot(lat - son[0], (lon - son[1]) * 0.78) < 0.009) continue; // ~1 km
      son = [lat, lon];
      liste.push({ lat, lon, b: bolgeAnahtari(e.hava_bolgesi) });
    }
  }
  return liste;
}

/** İlçe başına başvuru yüksekliği: ilçe merkezinin rakımı (yoksa ilçedeki yerleşimlerin ortalaması) */
function baslangicRakim(graf) {
  const r = new Map();
  for (const n of graf?.dugumler || []) {
    const b = bolgeAnahtari(n.ilce), m = Number(n.rakim_m);
    if (!n.ilce || !Number.isFinite(m)) continue;
    const v = r.get(b) || { merkez: null, top: 0, say: 0 };
    if (n.tur === 'merkez') v.merkez = m;
    v.top += m; v.say++;
    r.set(b, v);
  }
  return new Map([...r].map(([b, v]) => [b, v.merkez ?? v.top / v.say]));
}

/** Yükseklik karolarını indirip tek mozaikte çözer → { yuk: Float32Array (m), w, h } */
async function yukseklikYukle(tx0, ty0, nx, ny) {
  const w = nx * KARO, h = ny * KARO;
  const tuval = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const c = tuval.getContext('2d', { willReadFrequently: true });
  const isler = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    isler.push(fetch(DEM(Z, tx0 + i, ty0 + j), { mode: 'cors' })
      .then((r) => { if (!r.ok) throw new Error('karo ' + r.status); return r.blob(); })
      .then((b) => createImageBitmap(b))
      .then((bmp) => { c.drawImage(bmp, i * KARO, j * KARO); bmp.close?.(); return true; }, () => false));
  }
  const sonuc = await Promise.all(isler);
  if (sonuc.filter(Boolean).length < sonuc.length * 0.6) throw new Error('Yükseklik verisi indirilemedi');
  const p = c.getImageData(0, 0, w, h).data;
  const yuk = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) {
    // Terrarium: (R·256 + G + B/256) − 32768 m. Gelmeyen karo saydam kalır → NaN (örtü yok)
    yuk[k] = p[k * 4 + 3] ? p[k * 4] * 256 + p[k * 4 + 1] + p[k * 4 + 2] / 256 - 32768 : NaN;
  }
  return { yuk, w, h };
}

/**
 * Su maskesi + yamaç gölgesi. Göl yüzeyi yükseklik verisinde tamamen düzdür (Van Gölü ≈ 1648 m tek değer):
 * 3×3 komşulukta fark < 0,5 m olan noktalar, 5×5 pencerede çoğunluktaysa su sayılır (kıyıda kırpıntı kalmaz).
 * Gölge: kuzeybatıdan 40° yüksekten ışık (harita gölgelendirmesiyle aynı yön).
 */
function suVeGolge(yuk, w, h, mpp) {
  const duz = new Uint8Array(w * h), su = new Uint8Array(w * h), gol = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const k = y * w + x, v = yuk[k];
    let en = v, ek = v;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const u = yuk[k + dy * w + dx];
      if (u > en) en = u; if (u < ek) ek = u;
    }
    duz[k] = en - ek < 0.5 ? 1 : 0; // NaN karşılaştırması false → düz sayılmaz
  }
  // Toplam tablo ile 5×5 pencere sayımı
  const T = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let satir = 0;
    for (let x = 0; x < w; x++) { satir += duz[y * w + x]; T[(y + 1) * (w + 1) + x + 1] = T[y * (w + 1) + x + 1] + satir; }
  }
  const L = Math.cos((40 * Math.PI) / 180) / Math.SQRT2, U = Math.sin((40 * Math.PI) / 180);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - 2), x1 = Math.min(w, x + 3), y0 = Math.max(0, y - 2), y1 = Math.min(h, y + 3);
    const say = T[y1 * (w + 1) + x1] - T[y0 * (w + 1) + x1] - T[y1 * (w + 1) + x0] + T[y0 * (w + 1) + x0];
    const k = y * w + x;
    su[k] = say * 2 > (x1 - x0) * (y1 - y0) ? 1 : 0;
    const sx = Math.min(w - 1, x + 1), ox = Math.max(0, x - 1), sy = Math.min(h - 1, y + 1), oy = Math.max(0, y - 1);
    const gx = ((yuk[y * w + sx] - yuk[y * w + ox]) / ((sx - ox) * mpp)) * 2; // ×2: kar üstünde kabartma okunsun
    const gy = ((yuk[sy * w + x] - yuk[oy * w + x]) / ((sy - oy) * mpp)) * 2;
    const n = Math.hypot(gx, gy, 1);
    const d = (gx * L + gy * L + U) / n; // ışık kuzeybatıdan (−x, −y yönü)
    gol[k] = Number.isFinite(d) ? Math.round(255 * Math.min(1, Math.max(0, d / U) * 0.82)) : 200;
  }
  return { su, gol };
}

/**
 * Durağan hazırlık (bir kez): alan, yükseklik, su maskesi, gölge, ilçe ağırlık ızgarası.
 * Dönen alan nesnesi her saat için ciz(karlar) ile görüntü üretir.
 */
export async function alanHazirla(graf) {
  await geometriYukle();
  const nok = noktalar(graf);
  if (!nok.length) throw new Error('Yerleşim verisi yok');
  const enlem = nok.map((n) => n.lat), boylam = nok.map((n) => n.lon);
  const tx0 = Math.floor(lonX(Math.min(...boylam) - PAY)), tx1 = Math.floor(lonX(Math.max(...boylam) + PAY));
  const ty0 = Math.floor(latY(Math.max(...enlem) + PAY)), ty1 = Math.floor(latY(Math.min(...enlem) - PAY));
  const nx = tx1 - tx0 + 1, ny = ty1 - ty0 + 1;
  const { yuk, w, h } = await yukseklikYukle(tx0, ty0, nx, ny);
  const orta = (Math.min(...enlem) + Math.max(...enlem)) / 2;
  const mpp = (40075016.686 * Math.cos((orta * Math.PI) / 180)) / (2 ** Z * KARO); // metre / px
  const { su, gol } = suVeGolge(yuk, w, h, mpp);

  // İlçe ağırlıkları (ters uzaklık karesi), başvuru rakımı ve sönme — kaba ızgarada
  const ilceler = [...new Set(nok.map((n) => n.b))];
  const rakim = baslangicRakim(graf);
  const px = nok.map((n) => [(lonX(n.lon) - tx0) * KARO, (latY(n.lat) - ty0) * KARO, ilceler.indexOf(n.b)]);
  const gw = Math.ceil(w / IZGARA) + 1, gh = Math.ceil(h / IZGARA) + 1, D = ilceler.length;
  const agirlik = new Float32Array(gw * gh * D), ref = new Float32Array(gw * gh), solma = new Float32Array(gw * gh);
  const enYakin = new Float64Array(D);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const cx = i * IZGARA, cy = j * IZGARA, c = j * gw + i;
    enYakin.fill(Infinity);
    for (const [x, y, d] of px) { const u = (x - cx) ** 2 + (y - cy) ** 2; if (u < enYakin[d]) enYakin[d] = u; }
    let top = 0, enAz = Infinity, r = 0;
    for (let d = 0; d < D; d++) {
      const km2 = (enYakin[d] * mpp * mpp) / 1e6;
      const a = 1 / (km2 + 4); // 2 km'ye kadar düz, sonra uzaklığın karesiyle azalır
      agirlik[c * D + d] = a; top += a;
      r += a * (rakim.get(ilceler[d]) ?? 1600);
      enAz = Math.min(enAz, Math.sqrt(km2));
    }
    for (let d = 0; d < D; d++) agirlik[c * D + d] /= top;
    ref[c] = r / top;
    solma[c] = 1 - yumusak(SOLMA_KM[0], SOLMA_KM[1], enAz);
  }
  const koseler = [[xLon(tx0), yLat(ty0)], [xLon(tx1 + 1), yLat(ty0)], [xLon(tx1 + 1), yLat(ty1 + 1)], [xLon(tx0), yLat(ty1 + 1)]];
  return { w, h, gw, gh, D, ilceler, yuk, su, gol, agirlik, ref, solma, koseler, mpp };
}

/**
 * Bir saatin örtüsünü `tuval`e çizer. karlar: Map(ilçe anahtarı → kar_cm). Verisi olmayan ilçe ağırlıktan düşer.
 * Dönen: örtülü alanın oranı (0..1) — ölçüm/test için.
 */
export function ortuCiz(A, karlar, tuval) {
  const { w, h, gw, gh, D } = A;
  const izKar = new Float32Array(gw * gh);
  const kar = A.ilceler.map((b) => karlar.get(b));
  for (let c = 0; c < gw * gh; c++) {
    let t = 0, a = 0;
    for (let d = 0; d < D; d++) if (Number.isFinite(kar[d])) { t += A.agirlik[c * D + d] * kar[d]; a += A.agirlik[c * D + d]; }
    izKar[c] = a ? t / a : 0;
  }
  if (tuval.width !== w || tuval.height !== h) Object.assign(tuval, { width: w, height: h });
  const ctx = tuval.getContext('2d');
  const img = ctx.createImageData(w, h), p = img.data;
  let dolu = 0;
  // Izgara → piksel: önce satırın ızgara değerleri (y'de doğrusal), sonra her piksel (x'te doğrusal)
  const satir = [new Float32Array(gw), new Float32Array(gw), new Float32Array(gw)];
  const alanlar = [izKar, A.ref, A.solma];
  for (let y = 0; y < h; y++) {
    const fy = y / IZGARA, j = Math.min(gh - 2, Math.floor(fy)), ty = fy - j;
    for (let f = 0; f < 3; f++) {
      const v = alanlar[f], s = satir[f];
      for (let i = 0; i < gw; i++) s[i] = v[j * gw + i] * (1 - ty) + v[(j + 1) * gw + i] * ty;
    }
    const [sKar, sRef, sSol] = satir;
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (A.su[k]) continue;
      const e = A.yuk[k];
      if (!Number.isFinite(e)) continue;
      const fx = x / IZGARA, i = Math.min(gw - 2, Math.floor(fx)), tx = fx - i;
      const sol = sSol[i] + (sSol[i + 1] - sSol[i]) * tx;
      if (sol <= 0.004) continue;
      const ref = sRef[i] + (sRef[i + 1] - sRef[i]) * tx;
      const derin = (sKar[i] + (sKar[i + 1] - sKar[i]) * tx) * Math.min(2.5, Math.max(0.25, 1 + (RAKIM_ETKI * (e - ref)) / 1000));
      const a = yumusak(KAR_ALT, KAR_UST, derin) * sol;
      if (a <= 0.004) continue;
      const g = A.gol[k] / 255, o = k * 4;
      p[o] = GOLGE[0] + (ISIK[0] - GOLGE[0]) * g;
      p[o + 1] = GOLGE[1] + (ISIK[1] - GOLGE[1]) * g;
      p[o + 2] = GOLGE[2] + (ISIK[2] - GOLGE[2]) * g;
      p[o + 3] = 255 * a * ORTU_EN;
      if (a > 0.5) dolu++;
    }
  }
  ctx.putImageData(img, 0, 0);
  return dolu / (w * h);
}

/**
 * Haritadaki iki katmanlı örtü (a/b): göster(map, A, karlar) yeni saati boş katmana çizip yumuşakça geçer;
 * gizle(map) ikisini de söndürür. Katmanlar zemin ve gölgelendirmenin arasına (yolların, adların ALTINA) konur.
 */
export function ortuKatmani() {
  const tuvaller = KATMAN.map(() => document.createElement('canvas'));
  const opak = [0, 0]; // katmanların şu anki saydamlığı
  const imza = ['', '']; // katmandaki görüntünün kar değerleri
  let etkin = 1, harita = null, gecis = 0, kurulu = false, oran = 0;

  function kur(map, A) {
    if (harita === map && kurulu && map.getLayer(KATMAN[0])) return true;
    harita = map; kurulu = false; opak.fill(0); imza.fill('');
    try {
      const once = map.getLayer('golge') ? 'golge' : undefined; // gölgelendirme karın üstünde: yamaçlar okunur
      for (const id of KATMAN) {
        if (!map.getSource(id)) map.addSource(id, { type: 'image', coordinates: A.koseler });
        if (!map.getLayer(id)) {
          map.addLayer({
            id, type: 'raster', source: id, layout: { visibility: 'none' },
            paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-resampling': 'linear' },
          }, once);
        }
      }
      kurulu = true;
    } catch (err) {
      console.warn('Kar örtüsü katmanı eklenemedi:', err?.message || err);
    }
    return kurulu;
  }

  function opaklikUygula(map) {
    KATMAN.forEach((id, i) => {
      if (!map.getLayer(id)) return;
      map.setLayoutProperty(id, 'visibility', opak[i] > 0.001 ? 'visible' : 'none');
      map.setPaintProperty(id, 'raster-opacity', opak[i]);
    });
  }

  /** hedef: [a, b] saydamlıkları; sure ms (0 → hemen) */
  function gec(map, hedef, sure) {
    cancelAnimationFrame(gecis);
    const bas = [...opak], t0 = performance.now();
    const adim = (t) => {
      const u = sure ? Math.min(1, (t - t0) / sure) : 1, e = u * u * (3 - 2 * u);
      for (let i = 0; i < 2; i++) opak[i] = bas[i] + (hedef[i] - bas[i]) * e;
      try { opaklikUygula(map); } catch { return; } // harita kapandı
      gecis = u < 1 ? requestAnimationFrame(adim) : 0;
    };
    if (sure) gecis = requestAnimationFrame(adim); else adim(t0);
  }

  return {
    /** Yeni saatin örtüsü. Dönen: örtülü alan oranı (ya da kurulamadıysa null) */
    goster(map, A, karlar, sure = 700) {
      if (!kur(map, A)) return null;
      const anahtar = A.ilceler.map((b) => karlar.get(b)).join(','); // aynı kar → aynı görüntü (ör. 11:00–23:00)
      if (anahtar === imza[etkin] && opak[etkin] > 0) { gec(map, etkin ? [0, 1] : [1, 0], sure); return oran; }
      const yeni = 1 - etkin;
      imza[yeni] = anahtar;
      oran = ortuCiz(A, karlar, tuvaller[yeni]);
      map.getSource(KATMAN[yeni]).updateImage({ image: tuvaller[yeni], coordinates: A.koseler });
      etkin = yeni;
      gec(map, yeni ? [0, 1] : [1, 0], sure);
      return oran;
    },
    gizle(map, sure = 500) {
      if (map && harita === map && kurulu) gec(map, [0, 0], sure);
    },
    /** Harita yeniden kurulduysa (ya da kapandıysa) eski bağı unut */
    unut() { cancelAnimationFrame(gecis); harita = null; kurulu = false; opak.fill(0); imza.fill(''); },
    durum: () => ({ opak: [...opak], etkin, kurulu }),
  };
}
