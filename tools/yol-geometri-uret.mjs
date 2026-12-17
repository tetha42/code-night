#!/usr/bin/env node
// Kış Kalkanı — yol geometrisi üretici ve denetleyici
//
// frontend/geo/yol-geometri.json dosyasını OpenStreetMap verisi üzerinde
// yönlendirme (OSRM) ile TAM çözünürlükte yeniden üretir ve yol yol rapor verir.
//
//   node tools/yol-geometri-uret.mjs            → yalnız rapor (dosyaya yazmaz)
//   node tools/yol-geometri-uret.mjs --yaz      → rapor + dosyayı yazar
//   seçenekler: --yol Y08,Y16  (yalnız bu yollar)   --onbellek <klasör>
//               --cikti <dosya>  (başka yere yaz; önizleme için)
//
// Yöntem
//  1. İlçe merkezleri doğrudan yönlendirilir. Köyler gerçek yola uzak olabilir:
//     her köy için Overpass'tan 2,5 km içindeki highway yolları alınır; köyün
//     kendisi + en yakın birkaç farklı yol üzerindeki en yakın nokta "aday uç" olur.
//  2. Her (aday baş × aday son) çifti için araç (OSRM demo) ve yaya
//     (routing.openstreetmap.de, patika/stabilize yolları da içerir) profilleriyle
//     OSRM "table" hizmeti mesafe verir. Seçim: güzergâh / veri uzunluğu ≤ 2,5
//     olanlar arasında en düşük puan = km + 8 × (iki uçtaki düz bağlantı km);
//     yaya profiline +%15 +0,5 km ceza (araç yolu tercih edilir).
//     (Uydurma düz çizgi, dolambaçtan çok daha pahalı sayılır.)
//  3. Seçilen çift tam geometriyle yönlendirilir (overview=full), çok küçük
//     toleransla (3 m, Douglas–Peucker) sadeleştirilir, 5 ondalığa yuvarlanır.
//  4. Yol ucu yerleşimden 60 m'den uzaksa yerleşim noktası uca eklenir; bu düz
//     bağlantı 150 m'yi aşarsa yol "_yaklasik" listesine, uzunluğu "_bosluk_m"ye yazılır.
//  Hiçbir eğri uydurulmaz: dosyadaki her nokta ya yönlendiricinin döndürdüğü
//  gerçek yol noktasıdır ya da yerleşim noktasının kendisidir.
//
// Ağ istekleri sıralıdır, aralarında ~1,1 s beklenir; yanıtlar önbelleğe yazılır
// (yeniden çalıştırma ağa çıkmaz). Yalnız veri dosyalarındaki herkese açık
// koordinatlar gönderilir.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERI = path.join(KOK, 'data');
const arg = process.argv.slice(2);
const secenek = (ad) => { const i = arg.indexOf(ad); return i >= 0 ? arg[i + 1] : null; };
const CIKTI = path.resolve(secenek('--cikti') || path.join(KOK, 'frontend', 'geo', 'yol-geometri.json'));
const YAZ = arg.includes('--yaz');
const SADECE = secenek('--yol')?.split(',') || null;
const ONBELLEK = secenek('--onbellek') || path.join(os.tmpdir(), 'kis-kalkani-yol-onbellek');

const AYAR = {
  tolerans_m: 3, // Douglas–Peucker: yalnız neredeyse doğrusal noktalar atılır
  ucEsik_m: 60, // yol ucu yerleşime bundan uzaksa yerleşim noktası eklenir
  boslukEsik_m: 150, // bundan uzun düz bağlantı "yaklaşık" sayılır
  uzunParca_m: 300, // raporda elle bakılacak uzun düz parça eşiği
  oranSiniri: 2.5, // güzergâh / veri uzunluğu üst sınırı (dolambaç)
  boslukAgirlik: 8, // 1 km düz bağlantı = 8 km dolambaç
  adayYaricap_m: 2500, // köy çevresinde aranan yollar
  adayPencere_m: 1000, // en yakın yoldan en fazla bu kadar uzaktaki yollar aday
  adaySayisi: 5,
};

const PROFIL = {
  arac: 'https://router.project-osrm.org/{hizmet}/v1/driving/',
  yaya: 'https://routing.openstreetmap.de/routed-foot/{hizmet}/v1/driving/',
};
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const AJAN = { 'User-Agent': 'road-geometry-tool/1.0 (offline cache)' };

// ---------------------------------------------------------------------------
// Geometri yardımcıları (yerel düzlem yaklaşımı; birkaç km için yeterli)
// ---------------------------------------------------------------------------
const M_DERECE = 111320;
const kx = (lat) => Math.cos((lat * Math.PI) / 180) * M_DERECE;

/** İki [lat, lon] arası metre */
export function mesafe(a, b) {
  return Math.hypot((a[0] - b[0]) * M_DERECE, (a[1] - b[1]) * kx((a[0] + b[0]) / 2));
}

/** p noktasının [a, b] parçasına uzaklığı (m) ve parçadaki en yakın nokta */
function parcayaUzaklik(p, a, b) {
  const k = kx(p[0]);
  const ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * M_DERECE;
  const dx = (b[1] - a[1]) * k, dy = (b[0] - a[0]) * M_DERECE;
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  const x = ax + t * dx, y = ay + t * dy;
  return { d: Math.hypot(x, y), q: [p[0] + y / M_DERECE, p[1] + x / k] };
}

/** Douglas–Peucker (metre toleransı, yinelemeli — uzun çizgilerde yığın taşmaz) */
export function sadelestir(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const tut = new Uint8Array(pts.length);
  tut[0] = tut[pts.length - 1] = 1;
  const yigin = [[0, pts.length - 1]];
  while (yigin.length) {
    const [i, j] = yigin.pop();
    let enUzak = -1, idx = -1;
    for (let n = i + 1; n < j; n++) {
      const d = parcayaUzaklik(pts[n], pts[i], pts[j]).d;
      if (d > enUzak) { enUzak = d; idx = n; }
    }
    if (enUzak > tol) { tut[idx] = 1; yigin.push([i, idx], [idx, j]); }
  }
  return pts.filter((_, i) => tut[i]);
}

const yuvarla = (p) => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5];
const cizgiUzunluk = (pts) => pts.slice(1).reduce((s, p, i) => s + mesafe(pts[i], p), 0);

// ---------------------------------------------------------------------------
// Ağ (önbellekli, sıralı, nazik)
// ---------------------------------------------------------------------------
fs.mkdirSync(ONBELLEK, { recursive: true });
let sonIstek = 0;
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));

async function getir(anahtar, url, govde) {
  const dosya = path.join(ONBELLEK, anahtar.replace(/[^\w.-]/g, '_') + '.json');
  if (fs.existsSync(dosya)) return JSON.parse(fs.readFileSync(dosya, 'utf8'));
  for (let deneme = 1; ; deneme++) {
    await bekle(Math.max(0, sonIstek + 1100 - Date.now()));
    sonIstek = Date.now();
    try {
      const r = await fetch(url, govde
        ? { method: 'POST', headers: { ...AJAN, 'Content-Type': 'application/x-www-form-urlencoded' }, body: govde }
        : { headers: AJAN });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      fs.writeFileSync(dosya, JSON.stringify(j));
      return j;
    } catch (h) {
      if (deneme >= 3) throw new Error(`${anahtar}: ${h.message}`);
      await bekle(5000 * deneme);
    }
  }
}

const koordDizi = (noktalar) => noktalar.map((p) => `${p[1].toFixed(6)},${p[0].toFixed(6)}`).join(';');

// ---------------------------------------------------------------------------
// Veri ve aday uçlar
// ---------------------------------------------------------------------------
const oku = (ad) => JSON.parse(fs.readFileSync(path.join(VERI, ad), 'utf8'));
const yerlesimler = Object.values(oku('yerlesimler.json')).flat();
const DUGUM = Object.fromEntries(yerlesimler.map((s) => [s.id, s]));
const YOLLAR = oku('yollar.json');
const koyMu = (s) => !s.hastane; // ilçe merkezleri (hastaneli) yol ağının içinde

async function cevreYollari() {
  const koyler = yerlesimler.filter(koyMu);
  const sorgu = `[out:json][timeout:120];(${koyler
    .map((s) => `way[highway](around:${AYAR.adayYaricap_m},${s.lat},${s.lon});`).join('')});out tags geom;`;
  const j = await getir('overpass-koy-cevresi', OVERPASS, 'data=' + encodeURIComponent(sorgu));
  return j.elements.filter((e) => e.type === 'way' && e.geometry?.length > 1);
}

/** Köyün aday uçları: kendisi (yönlendirici kendisi yapıştırır) + en yakın farklı yollar */
function adaylar(s, yollarOsm) {
  const p = [Number(s.lat), Number(s.lon)];
  const liste = [{ q: p, d: 0, ad: 'kendisi' }];
  if (!koyMu(s)) return liste;
  const yakin = yollarOsm.map((w) => {
    let en = { d: Infinity };
    for (let i = 1; i < w.geometry.length; i++) {
      const g = w.geometry;
      const r = parcayaUzaklik(p, [g[i - 1].lat, g[i - 1].lon], [g[i].lat, g[i].lon]);
      if (r.d < en.d) en = r;
    }
    return { ...en, ad: `${w.tags.highway}#${w.id}` };
  }).sort((a, b) => a.d - b.d);
  for (const c of yakin) {
    if (c.d > yakin[0].d + AYAR.adayPencere_m || liste.length > AYAR.adaySayisi) break;
    liste.push(c);
  }
  return liste;
}

// ---------------------------------------------------------------------------
// Bir yolun güzergâhını seç ve üret
// ---------------------------------------------------------------------------
async function yolUret(yol, yollarOsm) {
  const a = DUGUM[yol.baslangic], b = DUGUM[yol.bitis];
  const A = adaylar(a, yollarOsm), B = adaylar(b, yollarOsm);
  const nokta = [...A, ...B].map((c) => c.q);
  const kaynak = A.map((_, i) => i).join(';'), hedef = B.map((_, i) => i + A.length).join(';');
  const secenekler = [];
  for (const [profil, kalip] of Object.entries(PROFIL)) {
    const url = kalip.replace('{hizmet}', 'table') + koordDizi(nokta)
      + `?sources=${kaynak}&destinations=${hedef}&annotations=distance`;
    const t = await getir(`tablo-${yol.id}-${profil}-${A.length}x${B.length}`, url);
    if (t.code !== 'Ok') continue;
    A.forEach((ca, i) => B.forEach((cb, k) => {
      const m = t.distances[i]?.[k];
      if (m == null) return;
      const bosluk = ca.d + t.sources[i].distance + cb.d + t.destinations[k].distance;
      const km = m / 1000;
      // Yaya profili (patika/stabilize de girer) ancak belirgin kazanç varsa seçilsin: +%15 ve +0,5 km
      const ceza = profil === 'yaya' ? 0.15 * km + 0.5 : 0;
      secenekler.push({ profil, i, k, km, bosluk, oran: km / yol.uzunluk_km,
        puan: km + ceza + (AYAR.boslukAgirlik * bosluk) / 1000 });
    }));
  }
  if (!secenekler.length) throw new Error(`${yol.id}: hiçbir profil güzergâh bulamadı`);
  const makul = secenekler.filter((s) => s.oran <= AYAR.oranSiniri);
  const secim = (makul.length ? makul : secenekler).sort((x, y) => x.puan - y.puan)[0];

  const url = PROFIL[secim.profil].replace('{hizmet}', 'route')
    + koordDizi([A[secim.i].q, B[secim.k].q]) + '?overview=full&geometries=geojson&steps=false';
  const r = await getir(`rota-${yol.id}-${secim.profil}-${secim.i}-${secim.k}`, url);
  if (r.code !== 'Ok') throw new Error(`${yol.id}: rota alınamadı (${r.code})`);
  const ham = r.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]);

  let cizgi = sadelestir(ham, AYAR.tolerans_m).map(yuvarla);
  const pa = [Number(a.lat), Number(a.lon)], pb = [Number(b.lat), Number(b.lon)];
  const basUc = mesafe(pa, cizgi[0]), sonUc = mesafe(pb, cizgi[cizgi.length - 1]);
  if (basUc > AYAR.ucEsik_m) cizgi.unshift(pa);
  if (sonUc > AYAR.ucEsik_m) cizgi.push(pb);
  cizgi = cizgi.filter((p, i) => i === 0 || p[0] !== cizgi[i - 1][0] || p[1] !== cizgi[i - 1][1]);

  return { yol, cizgi, ham, secim, secenekSayisi: secenekler.length, adayA: A[secim.i].ad, adayB: B[secim.k].ad,
    rotaKm: r.routes[0].distance / 1000, basUc, sonUc, makulYok: !makul.length };
}

// ---------------------------------------------------------------------------
// Denetim: uzun düz parçalar, geri dönüşler, uç bağlantıları
// ---------------------------------------------------------------------------
function denetle(s) {
  const c = s.cizgi;
  const ucBaglanti = (i) => (i === 0 && s.basUc > AYAR.ucEsik_m) || (i === c.length - 2 && s.sonUc > AYAR.ucEsik_m);
  const uzun = [];
  let enUzun = 0;
  for (let i = 0; i < c.length - 1; i++) {
    if (ucBaglanti(i)) continue; // uç bağlantısı ayrıca raporlanır
    const d = mesafe(c[i], c[i + 1]);
    enUzun = Math.max(enUzun, d);
    if (d > AYAR.uzunParca_m) uzun.push({ m: Math.round(d), orta: yuvarla([(c[i][0] + c[i + 1][0]) / 2, (c[i][1] + c[i + 1][1]) / 2]) });
  }
  // Geri dönüş: aynı parçadan ters yönde dönen keskin (≈180°) kırılma
  const geri = [];
  for (let i = 1; i < s.ham.length - 1; i++) {
    const [p, q, r] = [s.ham[i - 1], s.ham[i], s.ham[i + 1]];
    const k = kx(q[0]);
    const v1 = [(q[1] - p[1]) * k, (q[0] - p[0]) * M_DERECE], v2 = [(r[1] - q[1]) * k, (r[0] - q[0]) * M_DERECE];
    const n1 = Math.hypot(...v1), n2 = Math.hypot(...v2);
    if (n1 > 15 && n2 > 15 && (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2) < -0.97) geri.push(yuvarla(q));
  }
  const bosluk = (s.basUc > AYAR.ucEsik_m ? s.basUc : 0) + (s.sonUc > AYAR.ucEsik_m ? s.sonUc : 0);
  const yaklasik = s.basUc > AYAR.boslukEsik_m || s.sonUc > AYAR.boslukEsik_m;
  return { enUzun: Math.round(enUzun), uzun, geri, bosluk: Math.round(bosluk), yaklasik };
}

function raporYaz(sonuclar, eski) {
  const sutun = (v, n) => String(v).padStart(n);
  console.log('\nYOL  uçlar      eski→yeni nokta   veri km  rota km  oran  profil  baş/son uç (m)  en uzun düz (m)  durum');
  for (const { s, d } of sonuclar) {
    const y = s.yol;
    const durum = d.yaklasik ? `kısmi: düz bağlantı ${d.bosluk} m` : 'yolda';
    console.log(`${y.id}  ${(y.baslangic + '→' + y.bitis).padEnd(9)} ${sutun(eski[y.id]?.length ?? '-', 5)}→${sutun(s.cizgi.length, 5)}     `
      + `${sutun(y.uzunluk_km, 6)}  ${sutun(s.rotaKm.toFixed(1), 7)}  ${sutun(s.secim.oran.toFixed(2), 4)}  ${s.secim.profil.padEnd(6)}  `
      + `${sutun(Math.round(s.basUc), 5)}/${String(Math.round(s.sonUc)).padEnd(6)}  ${sutun(d.enUzun, 9)}        ${durum}`
      + (s.makulYok ? `  [UYARI: ${AYAR.oranSiniri}× altında güzergâh yok, en iyisi alındı]` : ''));
  }
  console.log(`\nElle bakılacak yerler (uç bağlantısı dışında > ${AYAR.uzunParca_m} m düz parça, geri dönüş).`
    + ' Düz parçalar OSM\'deki seyrek düğümlerdir (çoğu ovada düz giden ana yol); tam liste: denetim-noktalari.json');
  let say = 0;
  for (const { s, d } of sonuclar) {
    if (d.uzun.length) {
      const en = d.uzun.reduce((a, b) => (b.m > a.m ? b : a));
      say++; console.log(`  ${s.yol.id}  ${String(d.uzun.length).padStart(2)} düz parça, en uzunu ${en.m} m @ ${en.orta.join(', ')}`);
    }
    for (const g of d.geri) { say++; console.log(`  ${s.yol.id}  geri dönüş @ ${g.join(', ')}`); }
  }
  if (!say) console.log('  yok');
  // Başka yolla örtüşme: aynı gerçek yolu paylaşan güzergâhlar (ör. köy yolu ilçe yolunun üstünden gider)
  const anahtar = (p) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
  const kume = sonuclar.map(({ s }) => [s.yol.id, new Set(s.cizgi.map(anahtar))]);
  console.log('\nÖrtüşme (noktalarının %30\'undan fazlası başka bir yolla ortak):');
  for (const [id, k] of kume) {
    const ortak = kume.filter(([j]) => j !== id)
      .map(([j, k2]) => [j, [...k].filter((x) => k2.has(x)).length / k.size]).filter(([, o]) => o > 0.3);
    if (ortak.length) console.log(`  ${id}  ` + ortak.map(([j, o]) => `${j} %${Math.round(o * 100)}`).join(', '));
  }
  console.log('\nSeçilen uç adayları (köy için en yakın gerçek yol):');
  for (const { s } of sonuclar) console.log(`  ${s.yol.id}  ${s.adayA} → ${s.adayB}  (${s.secenekSayisi} seçenek)`);
}

/** Denetim noktaları: her yolun başı, ortası, sonu (görsel kontrol betiği için) */
function denetimNoktalari(sonuclar) {
  return sonuclar.map(({ s, d }) => {
    const c = s.cizgi;
    const uz = cizgiUzunluk(c);
    let kalan = uz / 2, orta = c[0];
    for (let i = 1; i < c.length; i++) {
      const p = mesafe(c[i - 1], c[i]);
      if (kalan <= p) { const t = kalan / p; orta = [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * t, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t]; break; }
      kalan -= p;
    }
    const ic = s.basUc > AYAR.ucEsik_m ? c[1] : c[0];
    const dis = s.sonUc > AYAR.ucEsik_m ? c[c.length - 2] : c[c.length - 1];
    return { id: s.yol.id, bas: ic, orta: yuvarla(orta), son: dis, uzun: d.uzun.map((u) => u.orta) };
  });
}

// ---------------------------------------------------------------------------
// Ana akış
// ---------------------------------------------------------------------------
const ESKI = path.join(KOK, 'frontend', 'geo', 'yol-geometri.json'); // "eski → yeni" karşılaştırması için
const eski = fs.existsSync(ESKI) ? JSON.parse(fs.readFileSync(ESKI, 'utf8')) : {};
const yollarOsm = await cevreYollari();
const sonuclar = [];
for (const yol of YOLLAR) {
  if (SADECE && !SADECE.includes(yol.id)) continue;
  const s = await yolUret(yol, yollarOsm);
  sonuclar.push({ s, d: denetle(s) });
  process.stderr.write(`${yol.id} `);
}
raporYaz(sonuclar, eski);
fs.writeFileSync(path.join(ONBELLEK, 'denetim-noktalari.json'), JSON.stringify(denetimNoktalari(sonuclar)));

if (YAZ) {
  if (SADECE) throw new Error('--yaz yalnız bütün yollarla birlikte kullanılır');
  const yaklasik = sonuclar.filter(({ d }) => d.yaklasik).map(({ s }) => s.yol.id);
  const cikti = {
    _aciklama: 'Yolların gerçek güzergâhı, [enlem, boylam]. OpenStreetMap yol ağı üzerinde OSRM ile tam çözünürlükte '
      + `yönlendirildi, ${AYAR.tolerans_m} m toleransla sadeleştirildi (tools/yol-geometri-uret.mjs). `
      + '_yaklasik: yerleşim noktası haritalanmış en yakın yola uzak olduğu için uçta düz bağlantı içeren yollar; '
      + '_bosluk_m: bu düz bağlantıların toplam uzunluğu (metre).',
    _kaynak: '© OpenStreetMap katkıcıları (ODbL); yönlendirme: OSRM — router.project-osrm.org (araç), '
      + 'routing.openstreetmap.de (yaya profili); çevre yolları: Overpass API',
    _yaklasik: yaklasik,
    _bosluk_m: Object.fromEntries(sonuclar.filter(({ d }) => d.yaklasik).map(({ s, d }) => [s.yol.id, d.bosluk])),
  };
  for (const { s } of sonuclar) cikti[s.yol.id] = s.cizgi;
  const metin = JSON.stringify(cikti);
  fs.writeFileSync(CIKTI, metin + '\n');
  console.log(`\nYazıldı: ${path.relative(KOK, CIKTI)} (${(metin.length / 1024).toFixed(0)} KB, `
    + `${sonuclar.reduce((t, { s }) => t + s.cizgi.length, 0)} nokta)`);
} else {
  console.log('\n(Dosyaya yazılmadı; yazmak için --yaz)');
}
