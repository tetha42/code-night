// =====================================================================
// Kış Kalkanı — harita tarafının saf mantığı için testler
//   1) map-gl-duzen.js : kaymaHesapla (çakışan yolların yana kayması), rozetYeri
//   2) frontend/geo/yol-geometri.json sağlığı
//   3) tarayıcı kopyası (frontend/js/risk-kurallari.js) ↔ sunucu (risk.js + graf.js) eşliği
// DOM, ağ, harita YOK: yalnız saf fonksiyonlar ve repodaki gerçek veri.
// =====================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { yolRiski, ilceAnahtari, saatCoz } from "../risk.js";
import { enYakinHastane as sunucuRota } from '../graf.js';
import * as tarayici from '../../frontend/js/risk-kurallari.js';

globalThis.document ??= {}; // map-gl-duzen.js DOM'a dokunmaz; yine de güvenli olsun
const { kaymaHesapla, rozetYeri } = await import('../../frontend/js/views/map-gl-duzen.js');

const KOK = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const oku = (yol) => JSON.parse(readFileSync(join(KOK, yol), 'utf8'));
const GEO = oku('frontend/geo/yol-geometri.json');
const YOLLAR = oku('data/yollar.json');
const YERLESIM = oku('data/yerlesimler.json');
const YER = [...YERLESIM.merkezler, ...YERLESIM.koyler];
const HAVA = oku('data/hava.json');
const yerBul = Object.fromEntries(YER.map((y) => [y.id, y]));

// --- Yardımcılar -----------------------------------------------------
const ARALIK = 5;
const ekranAraligi = (a, b, ters) => Math.abs(ters ? a + b : a - b);
const ters = (c) => [...c].reverse();
const KUZEY = (lat0, lon, km) => [[lat0, lon], [lat0 + km / 111.32, lon]]; // kuzeye giden çizgi

/** Haversine, metre */
function mesafe([la1, lo1], [la2, lo2]) {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(la2 - la1) / 2) ** 2 + Math.cos(r(la1)) * Math.cos(r(la2)) * Math.sin(r(lo2 - lo1) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
}
const cizgiUzunlugu = (c) => c.slice(1).reduce((t, p, i) => t + mesafe(c[i], p), 0);

// ---- Bağımsız ortak-hat ölçümü (kaymaHesapla'dan ayrı yazıldı) -------
const K = Math.cos((38.5 * Math.PI) / 180);
const duz = (c) => c.map(([lat, lon]) => [lon * K * 111320, lat * 111320]);
function noktaParcaya(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], u = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / u));
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}
/** c'yi 50 m aralıkla örnekler: [{ x, y, yon: [dx, dy] }] */
function orneklePuan(m, adim = 50) {
  const cikti = [];
  let kalan = 0; // bir sonraki örneğe kalan mesafe
  for (let i = 1; i < m.length; i++) {
    const dx = m[i][0] - m[i - 1][0], dy = m[i][1] - m[i - 1][1], boy = Math.hypot(dx, dy);
    if (!boy) continue;
    for (; kalan <= boy; kalan += adim) cikti.push({ x: m[i - 1][0] + (dx * kalan) / boy, y: m[i - 1][1] + (dy * kalan) / boy, yon: [dx, dy] });
    kalan -= boy;
  }
  return cikti;
}
/** a'nın b'ye 30 m'den yakın kalan uzunluğu (m) ve yön oyu toplamı (+ aynı, − ters) */
function ortakOlcum(a, b, yakin = 30) {
  let n = 0, oy = 0;
  for (const q of orneklePuan(a)) {
    let enYakin = null, d0 = Infinity;
    for (let j = 1; j < b.length; j++) {
      const d = noktaParcaya([q.x, q.y], b[j - 1], b[j]);
      if (d < d0) { d0 = d; enYakin = j; }
    }
    if (d0 >= yakin) continue;
    n++;
    oy += Math.sign(q.yon[0] * (b[enYakin][0] - b[enYakin - 1][0]) + q.yon[1] * (b[enYakin][1] - b[enYakin - 1][1]));
  }
  return { metre: n * 50, oy };
}

// =====================================================================
describe('kaymaHesapla — sentetik çizgiler', () => {
  const A = KUZEY(38.5, 42.0, 3);

  test('ortak hattı olmayan yollar kaymaz (hepsi 0)', () => {
    const s = kaymaHesapla({ a: A, b: KUZEY(38.5, 42.2, 3), c: KUZEY(38.5, 42.4, 3) });
    assert.deepEqual(s, { a: 0, b: 0, c: 0 });
  });

  test('aynı yönde çizilen iki yol: farklı kayma, ekran aralığı |a − b| ≥ 5 px', () => {
    const s = kaymaHesapla({ a: A, b: A });
    assert.notEqual(s.a, s.b);
    assert.ok(ekranAraligi(s.a, s.b, false) >= ARALIK, JSON.stringify(s));
  });

  test('ters yönde çizilen iki yol: ekran aralığı |a + b| ≥ 5 px', () => {
    const s = kaymaHesapla({ a: A, b: ters(A) });
    assert.ok(ekranAraligi(s.a, s.b, true) >= ARALIK, JSON.stringify(s));
  });

  test('üç yol aynı hattı paylaşınca her çift ≥ 5 px ayrılır', () => {
    const s = kaymaHesapla({ a: A, b: A, c: ters(A) });
    assert.ok(ekranAraligi(s.a, s.b, false) >= ARALIK);
    assert.ok(ekranAraligi(s.a, s.c, true) >= ARALIK);
    assert.ok(ekranAraligi(s.b, s.c, true) >= ARALIK);
  });

  test('kısa (300 m\'den az) kesişen yollar kaymaz', () => {
    const kisa = [[38.5, 42.0], [38.5 + 0.1 / 111.32, 42.0], [38.5 + 0.1 / 111.32, 42.05]]; // 100 m ortak, sonra doğuya
    assert.deepEqual(kaymaHesapla({ a: A, b: kisa }), { a: 0, b: 0 });
  });

  test('dik kesişen yollar kaymaz', () => {
    const dogu = [[38.515, 41.97], [38.515, 42.03]];
    assert.deepEqual(kaymaHesapla({ a: A, b: dogu }), { a: 0, b: 0 });
  });

  test('sonuç girdi (anahtar) sırasından bağımsızdır', () => {
    const girdi = { z: ters(A), m: A, a: A, k: KUZEY(38.5, 42.5, 2) };
    const ters_sira = Object.fromEntries(Object.entries(girdi).reverse());
    const karisik = Object.fromEntries(['m', 'k', 'z', 'a'].map((i) => [i, girdi[i]]));
    const ref = kaymaHesapla(girdi);
    assert.deepEqual(kaymaHesapla(ters_sira), ref);
    assert.deepEqual(kaymaHesapla(karisik), ref);
  });

  test('boş girdi → boş sonuç', () => {
    assert.deepEqual(kaymaHesapla({}), {});
  });
});

// =====================================================================
describe('kaymaHesapla — gerçek veri', () => {
  const cizgiler = Object.fromEntries(YOLLAR.map((y) => {
    const g = GEO[y.id];
    const c = g && g.length >= 2 ? g : [[yerBul[y.baslangic].lat, yerBul[y.baslangic].lon], [yerBul[y.bitis].lat, yerBul[y.bitis].lon]];
    return [y.id, c];
  }));
  const kayma = kaymaHesapla(cizgiler);

  test('30 yolun hepsi bir kayma alır, |kayma| ≤ 15 px', () => {
    assert.equal(YOLLAR.length, 30);
    for (const y of YOLLAR) {
      assert.ok(Number.isFinite(kayma[y.id]), `${y.id} kayması yok`);
      assert.ok(Math.abs(kayma[y.id]) <= 15, `${y.id}: ${kayma[y.id]}`);
    }
  });

  test('ortak hattı ≥ 500 m olan hiçbir çiftte ekran aralığı 5 px\'in altına inmez', () => {
    const m = Object.fromEntries(Object.entries(cizgiler).map(([id, c]) => [id, duz(c)]));
    const idler = Object.keys(m).sort();
    let incelenen = 0;
    for (let i = 0; i < idler.length; i++) {
      for (let j = i + 1; j < idler.length; j++) {
        const [a, b] = [idler[i], idler[j]];
        const x = ortakOlcum(m[a], m[b]), y = ortakOlcum(m[b], m[a]);
        if (Math.max(x.metre, y.metre) < 500) continue;
        incelenen++;
        const aralik = ekranAraligi(kayma[a], kayma[b], x.oy + y.oy < 0);
        assert.ok(aralik >= ARALIK, `${a}–${b}: ortak ${Math.max(x.metre, y.metre)} m, aralık ${aralik} px (kayma ${kayma[a]}, ${kayma[b]})`);
      }
    }
    assert.ok(incelenen > 0, 'veride ortak hatlı çift bulunamadı; ölçüm anlamsız');
  });
});

// =====================================================================
describe('rozetYeri', () => {
  const ozellik = (koordinatlar, kay) => ({ geometry: { coordinates: koordinatlar }, properties: { kay } });
  const KUZEYDEKI = [[42.0, 38.5], [42.0, 38.6]]; // [lon, lat], kuzeye
  const DOGUDAKI = [[42.0, 38.5], [42.1, 38.5]];
  const metreFark = ([lo, la], [lo0, la0]) => [(lo - lo0) * 111320 * Math.cos((38.5 * Math.PI) / 180), (la - la0) * 111320];

  test('kay = 0: her yakınlıkta çizginin orta noktası', () => {
    const f = ozellik([[42.0, 38.5], [42.1, 38.5], [42.1, 38.6]], 0);
    const yer = rozetYeri(f);
    // toplam uzunluk (boylam düzeltmeli) ≈ 0.0780 + 0.1 → orta nokta ikinci parçada
    const boy1 = 0.1 * Math.cos((38.5 * Math.PI) / 180), boy2 = 0.1, ortaUzaklik = (boy1 + boy2) / 2;
    const beklenen = [42.1, 38.5 + (ortaUzaklik - boy1)];
    for (const z of [6, 8, 11, 13, 15, 17]) {
      const [lon, lat] = yer(z);
      assert.ok(Math.abs(lon - beklenen[0]) < 1e-9 && Math.abs(lat - beklenen[1]) < 1e-9, `z=${z}: ${lon},${lat}`);
    }
  });

  test('kay > 0: kuzeye giden çizgide doğuya, doğuya giden çizgide güneye kayar', () => {
    const [lon0, lat0] = rozetYeri(ozellik(KUZEYDEKI, 0))(11);
    const [lon, lat] = rozetYeri(ozellik(KUZEYDEKI, 5))(11);
    assert.ok(lon > lon0 && Math.abs(lat - lat0) < 1e-9);
    const [lonD0, latD0] = rozetYeri(ozellik(DOGUDAKI, 0))(11);
    const [lonD, latD] = rozetYeri(ozellik(DOGUDAKI, 5))(11);
    assert.ok(latD < latD0 && Math.abs(lonD - lonD0) < 1e-9);
  });

  test('kay işareti kayma yönünü değiştirir (simetrik)', () => {
    const o = rozetYeri(ozellik(KUZEYDEKI, 0))(11);
    const [ar, ek] = [rozetYeri(ozellik(KUZEYDEKI, 5))(11), rozetYeri(ozellik(KUZEYDEKI, -5))(11)];
    assert.ok(ar[0] > o[0] && ek[0] < o[0]);
    assert.ok(Math.abs((ar[0] - o[0]) + (ek[0] - o[0])) < 1e-12);
  });

  test('kayma mesafesi (metre) yakınlık arttıkça küçülür', () => {
    const o = rozetYeri(ozellik(KUZEYDEKI, 0));
    const yer = rozetYeri(ozellik(KUZEYDEKI, 5));
    const m = [8, 10, 12, 14, 16].map((z) => Math.abs(metreFark(yer(z), o(z))[0]));
    for (let i = 1; i < m.length; i++) assert.ok(m[i] < m[i - 1], `metre dizisi azalmıyor: ${m}`);
  });

  test('kayma ekran pikseliyle orantılı: |kay| 2 katına çıkınca metre de 2 katı', () => {
    const o = rozetYeri(ozellik(KUZEYDEKI, 0))(11);
    const bir = metreFark(rozetYeri(ozellik(KUZEYDEKI, 4))(11), o)[0];
    const iki = metreFark(rozetYeri(ozellik(KUZEYDEKI, 8))(11), o)[0];
    assert.ok(Math.abs(iki / bir - 2) < 1e-6);
  });
});

// =====================================================================
describe('yol-geometri.json sağlığı', () => {
  const idler = Object.keys(GEO).filter((k) => !k.startsWith('_'));
  const yolMap = Object.fromEntries(YOLLAR.map((y) => [y.id, y]));

  test('her geometri anahtarı yollar.json\'da bir yola karşılık gelir', () => {
    assert.ok(idler.length > 0);
    for (const id of idler) assert.ok(yolMap[id], `${id} yollar.json'da yok`);
  });

  test('her çizgi ≥ 2 nokta ve tüm noktalar Bitlis kutusunda', () => {
    for (const id of idler) {
      assert.ok(GEO[id].length >= 2, `${id}: ${GEO[id].length} nokta`);
      for (const [lat, lon] of GEO[id]) {
        assert.ok(lat >= 37.9 && lat <= 39.0 && lon >= 41.5 && lon <= 43.2, `${id}: ${lat},${lon} kutu dışı`);
      }
    }
  });

  test('ilk nokta başlangıç, son nokta bitiş yerleşimine ≤ 100 m', () => {
    for (const id of idler) {
      const c = GEO[id], y = yolMap[id];
      const bas = mesafe(c[0], [yerBul[y.baslangic].lat, yerBul[y.baslangic].lon]);
      const bit = mesafe(c[c.length - 1], [yerBul[y.bitis].lat, yerBul[y.bitis].lon]);
      assert.ok(bas <= 100, `${id}: başlangıç ${bas.toFixed(0)} m`);
      assert.ok(bit <= 100, `${id}: bitiş ${bit.toFixed(0)} m`);
    }
  });

  test('çizgi uzunluğu / uzunluk_km oranı 0,4–1,6 arasında', () => {
    for (const id of idler) {
      const oran = cizgiUzunlugu(GEO[id]) / 1000 / yolMap[id].uzunluk_km;
      assert.ok(oran >= 0.4 && oran <= 1.6, `${id}: oran ${oran.toFixed(2)}`);
    }
  });

  test('gerçek güzergâhı olmayan Y08 ve Y14 şematik yay olarak işaretli', () => {
    assert.deepEqual(GEO._sematik, ['Y08', 'Y14']);
    for (const id of GEO._sematik) assert.ok(GEO._yaklasik.includes(id) && GEO[id].length >= 3, `${id} yaklaşık ve yay olmalı`);
  });

  test('_yaklasik ve _bosluk_m içindeki her id dosyada geometrisi olan bir yol', () => {
    for (const id of GEO._yaklasik) assert.ok(GEO[id], `_yaklasik: ${id} geometrisiz`);
    for (const id of Object.keys(GEO._bosluk_m)) assert.ok(GEO[id], `_bosluk_m: ${id} geometrisiz`);
  });
});

// =====================================================================
describe('tarayıcı kopyası ↔ sunucu eşliği (gerçek veri)', () => {
  const saatler = Array.from({ length: 24 }, (_, i) => i);
  const sunucuHava = new Map(HAVA.map((k) => [`${ilceAnahtari(k.ilce)}|${saatCoz(k.zaman.slice(11, 13))}`, k]));
  const tarayiciIndeks = tarayici.havaIndeksi(HAVA);

  test('30 yol × 24 saat: skor ve durum aynı', () => {
    let karsilastirilan = 0;
    for (const saat of saatler) {
      const t = Object.fromEntries(tarayici.saatlikRisk(YOLLAR, tarayiciIndeks, saat).map((r) => [r.id, r]));
      for (const y of YOLLAR) {
        const s = yolRiski(y, sunucuHava.get(`${ilceAnahtari(y.hava_bolgesi)}|${saat}`) ?? null, saat);
        assert.equal(t[y.id].skor, s.skor, `${y.id} saat ${saat}: skor`);
        assert.deepEqual(t[y.id].bilesenler, s.bilesenler, `${y.id} saat ${saat}: bileşenler (S4 gece/çamur dahil)`);
        assert.equal(t[y.id].durum, s.durum, `${y.id} saat ${saat}: durum`);
        assert.equal(t[y.id].hesaplanan_durum, s.hesaplanan_durum, `${y.id} saat ${saat}: hesaplanan`);
        karsilastirilan++;
      }
    }
    assert.equal(karsilastirilan, 720);
  });

  test('16 köy × 2 araç × 24 saat: hedef, maliyet ve yol listesi aynı', () => {
    const hastaneler = YERLESIM.merkezler.filter((m) => m.hastane).map((m) => m.id);
    let karsilastirilan = 0, ulasilamaz = 0;
    for (const saat of saatler) {
      const yollar = YOLLAR.map((y) => ({
        ...y, durum: yolRiski(y, sunucuHava.get(`${ilceAnahtari(y.hava_bolgesi)}|${saat}`) ?? null, saat).durum,
      }));
      for (const koy of YERLESIM.koyler) {
        for (const arac of ['standart', '4x4']) {
          const s = sunucuRota({ kaynak: koy.id, arac, yollar, hastaneler });
          const t = tarayici.enYakinHastane(YER, yollar, koy.id, arac);
          const ad = `${koy.id} ${arac} saat ${saat}`;
          assert.equal(t.ulasilabilir, s.ulasilabilir, `${ad}: ulaşılabilirlik`);
          assert.equal(t.hedef?.id ?? null, s.hedef, `${ad}: hedef`);
          assert.equal(t.maliyet, s.maliyet, `${ad}: maliyet`);
          assert.deepEqual(t.yollar, s.yollar, `${ad}: yol listesi`);
          karsilastirilan++;
          if (!s.ulasilabilir) ulasilamaz++;
        }
      }
    }
    assert.equal(karsilastirilan, 768);
    assert.ok(ulasilamaz < karsilastirilan, 'hiçbir sorgu ulaşılabilir değil; test anlamsız');
  });
});
