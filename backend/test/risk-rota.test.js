// =====================================================================
// Kış Kalkanı — Modül 2 BİRİM testleri (ister 2.5)
//   risk.js : riskSkoru, skordanDurum, etkinDurum, yolRiski, saat/ilçe/hava çözümleme
//   graf.js : enYakinHastane (Dijkstra), araç kuralları, maliyet, eşitlik
// Veritabanı ve HTTP YOK: sadece saf fonksiyonlar. Son bölüm, resmi
// data/ornek_testler.json beklentilerini yine saf fonksiyonlarla doğrular.
// Çalıştırma:  node --test backend/test/   (veya npm test)
// =====================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  riskSkoru, skordanDurum, etkinDurum, yolRiski, durumSayimi, basamakPuani, RISK_KURALLARI, geceMi,
  kurallarAciklamasi,
  saatCoz, saatMetni, zamanMetni, ilceAnahtari, ilceEsle, havaKaydiCoz, havaDosyasiCoz,
} from '../risk.js';
import {
  enYakinHastane, aracCoz, kullanilabilirMi, yolMaliyeti, diziKarsilastir, yuvarla,
} from '../graf.js';

const VERI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
const oku = (dosya) => JSON.parse(readFileSync(join(VERI, dosya), 'utf8'));

// Sadece tek etkeni ölçmek için: asfalt, alçak yol ve "sakin" hava
const ALCAK_ASFALT = { tip: 'asfalt', en_yuksek_rakim_m: 1000 };
const SAKIN = { kar_cm: 0, ruzgar_kmh: 0, sicaklik_c: 0 };
const parca = (alan, hava) => riskSkoru(ALCAK_ASFALT, { ...SAKIN, ...hava }).bilesenler[alan];

// =====================================================================
describe('risk.js — her etkenin eşikleri (sınırlar dahil)', () => {
  test('yol tipi: asfalt 0, stabilize 1, toprak 2; bilinmeyen tip → hata', () => {
    for (const [tip, puan] of [['asfalt', 0], ['stabilize', 1], ['toprak', 2]]) {
      const r = riskSkoru({ tip, en_yuksek_rakim_m: 1000 }, SAKIN);
      assert.equal(r.bilesenler.tip, puan);
      assert.equal(r.skor, puan);
    }
    assert.throws(() => riskSkoru({ tip: 'beton', en_yuksek_rakim_m: 1000 }, SAKIN), /beton/);
  });

  test('kar: 9→0, 10→+1, 29→+1, 30→+2, 49→+2, 50→+3, 120→+3', () => {
    const beklenen = [[0, 0], [9, 0], [10, 1], [29, 1], [30, 2], [49, 2], [50, 3], [120, 3]];
    for (const [cm, puan] of beklenen) assert.equal(parca('kar', { kar_cm: cm }), puan, `${cm} cm`);
  });

  test('rüzgâr: 39→0, 40→+1, 59→+1, 60→+2, 95→+2', () => {
    const beklenen = [[39, 0], [40, 1], [59, 1], [60, 2], [95, 2]];
    for (const [kmh, puan] of beklenen) assert.equal(parca('ruzgar', { ruzgar_kmh: kmh }), puan, `${kmh} km/s`);
  });

  test('rakım: en yüksek nokta 1799 m → 0, 1800 m → +1 (havadan bağımsız)', () => {
    assert.equal(riskSkoru({ tip: 'asfalt', en_yuksek_rakim_m: 1799 }, SAKIN).bilesenler.rakim, 0);
    assert.equal(riskSkoru({ tip: 'asfalt', en_yuksek_rakim_m: 1800 }, SAKIN).bilesenler.rakim, 1);
    assert.equal(riskSkoru({ tip: 'asfalt', en_yuksek_rakim_m: 2050 }, null).skor, 1);
  });

  test('buzlanma: −9 °C → 0, −10 °C → +1, −25 °C → +1, 0 °C → 0', () => {
    const beklenen = [[0, 0], [-9, 0], [-9.9, 0], [-10, 1], [-25, 1]];
    for (const [c, puan] of beklenen) assert.equal(parca('buzlanma', { sicaklik_c: c }), puan, `${c} °C`);
  });

  test('puanlar TOPLANIR: en kötü durum 2+3+2+1+1+1 = 10 (gece dahil; çamur buzlanmayla birlikte olamaz)', () => {
    const r = riskSkoru({ tip: 'toprak', en_yuksek_rakim_m: 2100 },
      { kar_cm: 80, ruzgar_kmh: 70, sicaklik_c: -15 }, 3);
    assert.deepEqual(r.bilesenler, { tip: 2, kar: 3, ruzgar: 2, rakim: 1, buzlanma: 1, gece: 1, camur: 0 });
    assert.equal(r.skor, 10);
  });

  test('hava yoksa ya da alan sayı değilse o etken 0 sayılır', () => {
    assert.equal(riskSkoru({ tip: 'toprak', en_yuksek_rakim_m: 1900 }, null).skor, 3);
    const eksik = riskSkoru(ALCAK_ASFALT, { kar_cm: null, ruzgar_kmh: '70', sicaklik_c: Number.NaN });
    assert.equal(eksik.skor, 0);
    assert.equal(basamakPuani(undefined, RISK_KURALLARI.kar_cm), 0);
  });
});

// =====================================================================
// S4 "Valilik kararı": gece (22:00 dahil – 06:00 hariç, rakım ≥ 1800 m) ve çamur (toprak, > 0 °C)
describe('risk.js — S4 gece ve çamur kuralları (sınırlar)', () => {
  const YUKSEK = { tip: 'asfalt', en_yuksek_rakim_m: 1800 };
  test('gece: 21 → 0, 22 → +1, 23/0/5 → +1, 6 → 0; saat verilmezse ya da geçersizse 0', () => {
    for (const [saat, puan] of [[21, 0], [22, 1], [23, 1], [0, 1], [5, 1], [6, 0], [12, 0]]) {
      assert.equal(riskSkoru(YUKSEK, SAKIN, saat).bilesenler.gece, puan, `saat ${saat}`);
    }
    for (const saat of [undefined, null, 24, -1, 3.5, '03']) assert.equal(riskSkoru(YUKSEK, SAKIN, saat).bilesenler.gece, 0, `${saat}`);
    assert.deepEqual([geceMi(22), geceMi(5), geceMi(6), geceMi(21)], [true, true, false, false]);
  });

  test('gece rakım eşiği: 1799 m → 0, 1800 m → +1; hava null iken de işler', () => {
    assert.equal(riskSkoru({ tip: 'asfalt', en_yuksek_rakim_m: 1799 }, SAKIN, 3).bilesenler.gece, 0);
    assert.equal(riskSkoru(YUKSEK, SAKIN, 3).bilesenler.gece, 1);
    assert.deepEqual(riskSkoru(YUKSEK, null, 3), { skor: 2, bilesenler: { tip: 0, kar: 0, ruzgar: 0, rakim: 1, buzlanma: 0, gece: 1, camur: 0 } });
  });

  test('çamur: toprakta 0 °C → 0, 0,1 °C → +1, −1 °C → 0; toprak dışı tipte ve hava null iken 0', () => {
    const toprak = { tip: 'toprak', en_yuksek_rakim_m: 1000 };
    for (const [c, puan] of [[0, 0], [0.1, 1], [3, 1], [-1, 0]]) {
      assert.equal(riskSkoru(toprak, { ...SAKIN, sicaklik_c: c }).bilesenler.camur, puan, `${c} °C`);
    }
    for (const tip of ['asfalt', 'stabilize']) assert.equal(riskSkoru({ tip, en_yuksek_rakim_m: 1000 }, { ...SAKIN, sicaklik_c: 5 }).bilesenler.camur, 0, tip);
    assert.equal(riskSkoru(toprak, null).bilesenler.camur, 0);
    assert.equal(riskSkoru(toprak, { ...SAKIN, sicaklik_c: '5' }).bilesenler.camur, 0); // sayı değil → bilinmiyor
  });

  test('gerekçe satırları ve /api/risk/kurallar yeni kuralları içerir', () => {
    const r = yolRiski({ tip: 'toprak', en_yuksek_rakim_m: 2140, durum: 'acik' }, { kar_cm: 20, ruzgar_kmh: 12, sicaklik_c: 3 }, 23);
    assert.deepEqual(r.gerekceler, ['toprak yol +2', 'kar 20 cm +1', 'rakım 2140 m +1',
      'gece 22:00–06:00, rakım 2140 m +1', 'çamur 3 °C (toprak yol) +1']);
    assert.deepEqual([r.skor, r.durum], [6, 'kapali']);
    const k = kurallarAciklamasi();
    assert.deepEqual([k.puanlar.gece, k.puanlar.camur], [RISK_KURALLARI.gece, RISK_KURALLARI.camur]);
    assert.equal(k.ek_kurallar.length, 2);
  });
});

// =====================================================================
describe('risk.js — durum ve manuel durum kuralları', () => {
  test('skor → durum: 0–2 acik, 3–4 riskli, 5+ kapali', () => {
    const beklenen = [[0, 'acik'], [1, 'acik'], [2, 'acik'], [3, 'riskli'], [4, 'riskli'],
      [5, 'kapali'], [6, 'kapali'], [9, 'kapali']];
    for (const [skor, durum] of beklenen) assert.equal(skordanDurum(skor), durum, `skor ${skor}`);
  });

  test('etkinDurum: 3 manuel × 3 hesaplanan durumun hepsi', () => {
    const tablo = {
      acik: { acik: 'acik', riskli: 'riskli', kapali: 'kapali' }, // hesaplanan geçerli
      riskli: { acik: 'riskli', riskli: 'riskli', kapali: 'kapali' }, // en az riskli
      kapali: { acik: 'kapali', riskli: 'kapali', kapali: 'kapali' }, // her zaman kapalı
    };
    for (const [manuel, satir] of Object.entries(tablo)) {
      for (const [hesaplanan, sonuc] of Object.entries(satir)) {
        assert.equal(etkinDurum(manuel, hesaplanan), sonuc, `${manuel} + ${hesaplanan}`);
      }
    }
  });

  test('elle kapali: hava tamamen iyi olsa da (skor 0) yol kapalı', () => {
    const r = yolRiski({ ...ALCAK_ASFALT, durum: 'kapali' }, SAKIN);
    assert.equal(r.skor, 0);
    assert.equal(r.hesaplanan_durum, 'acik');
    assert.equal(r.manuel_durum, 'kapali');
    assert.equal(r.durum, 'kapali');
  });

  test('elle riskli: skor 0 iken riskli; skor kapali diyorsa kapali (taban, tavan değil)', () => {
    const dusuk = yolRiski({ ...ALCAK_ASFALT, durum: 'riskli' }, SAKIN);
    assert.deepEqual([dusuk.skor, dusuk.hesaplanan_durum, dusuk.durum], [0, 'acik', 'riskli']);
    const yuksek = yolRiski({ tip: 'toprak', en_yuksek_rakim_m: 1000, durum: 'riskli' },
      { kar_cm: 50, ruzgar_kmh: 0, sicaklik_c: 0 });
    assert.deepEqual([yuksek.skor, yuksek.hesaplanan_durum, yuksek.durum], [5, 'kapali', 'kapali']);
  });

  test('elle acik yol hava yüzünden kapanabilir; gerekçeler okunur', () => {
    const r = yolRiski({ tip: 'stabilize', en_yuksek_rakim_m: 1840, durum: 'acik' },
      { kar_cm: 36, ruzgar_kmh: 48, sicaklik_c: -11 }, 3); // Y29, saat 03:00 (M2: 6, S4 gece +1 → 7)
    assert.equal(r.skor, 7);
    assert.equal(r.durum, 'kapali');
    assert.deepEqual(r.gerekceler, ['stabilize yol +1', 'kar 36 cm +2', 'rüzgâr 48 km/s +1',
      'rakım 1840 m +1', 'buzlanma -11 °C +1', 'gece 22:00–06:00, rakım 1840 m +1']);
  });

  test('durumSayimi: olmayan durum da 0 ile gelir', () => {
    assert.deepEqual(durumSayimi([{ durum: 'acik' }, { durum: 'acik' }]), { acik: 2, riskli: 0, kapali: 0 });
  });
});

// =====================================================================
describe('risk.js — saat, ilçe adı ve hava.json çözümleme', () => {
  test('saat yazımları: 5, 05, 5:00, 05:00, 2027-01-15T05:00 → 5', () => {
    for (const g of ['5', '05', '5:00', '05:00', '2027-01-15T05:00', '2027-01-15T05:00:00', ' 05 ', 5]) {
      assert.equal(saatCoz(g), 5, JSON.stringify(g));
    }
    assert.equal(saatCoz('0'), 0);
    assert.equal(saatCoz('23:00'), 23);
    assert.equal(saatCoz('2027-01-16T01:00'), 1); // başka gün → aynı saatin kaydı
  });

  test('geçersiz saat → null: 24, -1, 05:30, abc, boş, 7.5', () => {
    for (const g of ['24', '-1', '05:30', '05:00:15', 'abc', '', '7.5', '123', null, 7.5, 24]) {
      assert.equal(saatCoz(g), null, JSON.stringify(g));
    }
  });

  test('saatMetni / zamanMetni', () => {
    assert.equal(saatMetni(7), '07:00');
    assert.equal(zamanMetni(23), '2027-01-15T23:00');
  });

  test('ilçe adı: büyük/küçük harf ve Türkçe harf farkı önemsiz', () => {
    const ilceler = ['Adilcevaz', 'Güroymak', 'Hizan', 'Merkez'];
    for (const g of ['Hizan', 'hizan', 'HİZAN', 'HIZAN', ' hizan ']) assert.equal(ilceEsle(g, ilceler), 'Hizan');
    for (const g of ['Güroymak', 'guroymak', 'GÜROYMAK', 'Guroymak', 'gu\u0308roymak']) {
      assert.equal(ilceEsle(g, ilceler), 'Güroymak', g);
    }
    assert.equal(ilceEsle('Van', ilceler), null);
    assert.equal(ilceEsle('', ilceler), null);
    assert.equal(ilceAnahtari('Çığlı Şeşöü'), 'cigli sesou');
  });

  test('gerçek hava.json: 168 kayıt = 7 ilçe × 24 saat', () => {
    const kayitlar = havaDosyasiCoz(oku('hava.json'));
    assert.equal(kayitlar.length, 168);
    assert.equal(new Set(kayitlar.map((k) => k.ilce)).size, 7);
    const hizan5 = kayitlar.find((k) => k.ilce === 'Hizan' && k.saat === 5);
    assert.deepEqual(hizan5, {
      ilce: 'Hizan', saat: 5, zaman: '2027-01-15T05:00', kar_cm: 42, ruzgar_kmh: 50, sicaklik_c: -12,
    });
  });

  test('bozuk hava kaydı → hata: eksik ilçe, bozuk zaman, metin sayı, tekrar', () => {
    const iyi = { ilce: 'Hizan', zaman: '2027-01-15T05:00', kar_cm: 1, ruzgar_kmh: 2, sicaklik_c: 3 };
    assert.throws(() => havaKaydiCoz({ ...iyi, ilce: '' }), /ilce/);
    assert.throws(() => havaKaydiCoz({ ...iyi, zaman: '2027-01-15 05' }), /zaman/);
    assert.throws(() => havaKaydiCoz({ ...iyi, zaman: '2027-01-15T25:00' }), /zaman/);
    assert.throws(() => havaKaydiCoz({ ...iyi, kar_cm: '1' }), /kar_cm/);
    assert.throws(() => havaDosyasiCoz([iyi, { ...iyi, ilce: 'hizan' }]), /tekrar/);
    assert.throws(() => havaDosyasiCoz({ kayitlar: [] }), /dizi/);
  });
});

// =====================================================================
// ROTA — küçük yapay graflar. H1, H2 hastane; K köy; A, B ara düğüm.
// =====================================================================
const yol = (id, baslangic, bitis, uzunluk_km, durum = 'acik') => ({ id, baslangic, bitis, uzunluk_km, durum });
const hastaneBul = (yollar, arac, kaynak = 'K', hastaneler = ['H1', 'H2']) =>
  enYakinHastane({ kaynak, arac, yollar, hastaneler });

describe('graf.js — araç kuralları ve maliyet', () => {
  test('araç adları: standart, 4x4, 4X4, ambulans (= 4x4); bilinmeyen → null', () => {
    assert.equal(aracCoz('standart'), 'standart');
    for (const g of ['4x4', '4X4', ' 4x4 ', 'ambulans', 'AMBULANS']) assert.equal(aracCoz(g), '4x4', g);
    for (const g of ['kamyon', '', null, '4x2']) assert.equal(aracCoz(g), null);
  });

  test('standart sadece acik; 4x4 acik + riskli; kimse kapali kullanamaz', () => {
    assert.deepEqual(['acik', 'riskli', 'kapali'].map((d) => kullanilabilirMi('standart', d)), [true, false, false]);
    assert.deepEqual(['acik', 'riskli', 'kapali'].map((d) => kullanilabilirMi('4x4', d)), [true, true, false]);
  });

  test('maliyet: acik = uzunluk, riskli = uzunluk × 1,5', () => {
    assert.equal(yolMaliyeti(yol('Y1', 'a', 'b', 10)), 10);
    assert.equal(yolMaliyeti(yol('Y1', 'a', 'b', 7, 'riskli')), 10.5);
    assert.equal(yuvarla(1.1 * 1.5 + 2.2 * 1.5), 4.95); // kayan nokta gürültüsü yok
  });

  test('yol dizisi karşılaştırma sözlük sırasıdır', () => {
    assert.ok(diziKarsilastir(['Y01', 'Y09'], ['Y02', 'Y05']) < 0);
    assert.ok(diziKarsilastir(['Y17'], ['Y17', 'Y02']) < 0);
    assert.equal(diziKarsilastir(['Y1'], ['Y1']), 0);
  });
});

describe('graf.js — enYakinHastane (Dijkstra)', () => {
  test('standart riskli yoldan kaçar; 4x4 aynı yolu ×1,5 ile kullanır', () => {
    const yollar = [yol('Y1', 'K', 'H1', 10, 'riskli'), yol('Y2', 'K', 'A', 5), yol('Y3', 'A', 'H2', 20)];
    const std = hastaneBul(yollar, 'standart');
    assert.deepEqual([std.hedef, std.maliyet, std.yollar], ['H2', 25, ['Y2', 'Y3']]);
    const dort = hastaneBul(yollar, '4x4');
    assert.deepEqual([dort.hedef, dort.maliyet, dort.km, dort.yollar], ['H1', 15, 10, ['Y1']]);
    assert.deepEqual(dort.adimlar[0], {
      yol: 'Y1', nereden: 'K', nereye: 'H1', uzunluk_km: 10, durum: 'riskli', carpan: 1.5, maliyet: 15,
    });
  });

  test('×1,5 cezası kararı değiştirir: riskli 10 km (15) yerine açık 14 km', () => {
    const yollar = [yol('Y1', 'K', 'H1', 10, 'riskli'), yol('Y2', 'K', 'H2', 14)];
    const r = hastaneBul(yollar, '4x4');
    assert.deepEqual([r.hedef, r.maliyet], ['H2', 14]);
    assert.deepEqual(r.siralama.map((s) => [s.hastane, s.maliyet]), [['H2', 14], ['H1', 15]]);
  });

  test('en az maliyet, en az yol değil: 3 yol × 5 km, tek 30 km yolu yener', () => {
    const yollar = [yol('Y1', 'K', 'H1', 30), yol('Y2', 'K', 'A', 5), yol('Y3', 'A', 'B', 5), yol('Y4', 'B', 'H1', 5)];
    const r = hastaneBul(yollar, 'standart', 'K', ['H1']);
    assert.deepEqual([r.maliyet, r.yollar, r.dugumler], [15, ['Y2', 'Y3', 'Y4'], ['K', 'A', 'B', 'H1']]);
  });

  test('kapali yol 4x4 için de yok; tek yol kapalıysa ULAŞILAMAZ + engelleyen yol', () => {
    const yollar = [yol('Y1', 'K', 'A', 4, 'riskli'), yol('Y2', 'A', 'H1', 3, 'kapali'), yol('Y3', 'H1', 'H2', 9)];
    const r = hastaneBul(yollar, '4x4');
    assert.equal(r.ulasilabilir, false);
    assert.equal(r.hedef, null);
    assert.deepEqual(r.yollar, []);
    assert.deepEqual(r.erisilen, ['A', 'K']);
    assert.deepEqual(r.engelleyen_yollar, [{ id: 'Y2', baslangic: 'A', bitis: 'H1', durum: 'kapali' }]);
    // standart araç riskli Y1'i bile geçemez: engelleyen Y1 olur
    assert.deepEqual(hastaneBul(yollar, 'standart').engelleyen_yollar.map((y) => y.id), ['Y1']);
  });

  test('yollar çift yönlü: bitişten başlangıca da gidilir, adımlar yönü doğru yazar', () => {
    const r = hastaneBul([yol('Y1', 'H1', 'A', 4), yol('Y2', 'A', 'K', 6)], 'standart', 'K', ['H1']);
    assert.deepEqual(r.adimlar.map((a) => [a.yol, a.nereden, a.nereye]), [['Y2', 'K', 'A'], ['Y1', 'A', 'H1']]);
  });

  test('kaynak hastaneyse maliyet 0 ve yol listesi boş', () => {
    const r = hastaneBul([yol('Y1', 'H1', 'H2', 5)], 'standart', 'H1');
    assert.deepEqual([r.ulasilabilir, r.hedef, r.maliyet, r.yollar], [true, 'H1', 0, []]);
  });

  test('eşitlik: eşit maliyetli hastanelerden id\'si küçük olan seçilir', () => {
    const yollar = [yol('Y1', 'K', 'H2', 10), yol('Y2', 'K', 'H1', 10)];
    assert.equal(hastaneBul(yollar, 'standart').hedef, 'H1');
    assert.equal(hastaneBul([...yollar].reverse(), 'standart').hedef, 'H1');
  });

  test('eşitlik: aynı hastaneye eşit iki rota → yol id dizisi küçük olan, girdi sırası önemsiz', () => {
    const yollar = [yol('Y02', 'K', 'A', 5), yol('Y05', 'A', 'H1', 5), yol('Y01', 'K', 'B', 5), yol('Y09', 'B', 'H1', 5)];
    for (const liste of [yollar, [...yollar].reverse()]) {
      assert.deepEqual(hastaneBul(liste, 'standart', 'K', ['H1']).yollar, ['Y01', 'Y09']);
    }
  });

  test('kesirli maliyet gürültüsüz döner: 1,1 + 2,2 km riskli → 4,95', () => {
    const r = hastaneBul([yol('Y1', 'K', 'A', 1.1, 'riskli'), yol('Y2', 'A', 'H1', 2.2, 'riskli')], '4x4');
    assert.equal(r.maliyet, 4.95);
    assert.equal(r.km, 3.3);
  });

  test('bilinmeyen araç programcı hatasıdır → Error', () => {
    assert.throws(() => hastaneBul([], 'kamyon'), /araç/);
  });
});

// =====================================================================
// RESMİ ÖRNEKLER — data/ornek_testler.json, veritabanı olmadan
// =====================================================================
describe('ornek_testler.json (saf fonksiyonlarla)', () => {
  const ornekler = oku('ornek_testler.json');
  const yollarJson = oku('yollar.json');
  const yerlesimler = oku('yerlesimler.json');
  const hava = havaDosyasiCoz(oku('hava.json'));
  const havasi = (ilce, saat) => hava.find((h) => h.ilce === ilce && h.saat === saat);
  const etkinYollar = (saat) => yollarJson.map((y) => ({
    ...y, durum: yolRiski(y, havasi(y.hava_bolgesi, saat), saat).durum,
  }));
  // Dosya Modül 2 kuralıyla yazıldı; S4 gece kuralı iki örneği değiştirir (dosya değiştirilemez)
  const S4_SAPMA = { 'Y26|01:00': [5, 'kapali'], 'Y29|03:00': [7, 'kapali'] };

  for (const o of ornekler.filter((x) => x.yol)) {
    test(`${o.yol} saat ${o.saat} → M2 skoru ${o.beklenen_skor}, ${o.beklenen_durum}; S4 ile ${S4_SAPMA[`${o.yol}|${o.saat}`]?.join(' / ') ?? 'aynı'}`, () => {
      const y = yollarJson.find((r) => r.id === o.yol);
      const saat = saatCoz(o.saat);
      const m2 = yolRiski(y, havasi(y.hava_bolgesi, saat)); // saatsiz: gece 0; bu yollarda/saatlerde çamur da 0
      assert.deepEqual([m2.skor, m2.durum, m2.bilesenler.camur], [o.beklenen_skor, o.beklenen_durum, 0]);
      const r = yolRiski(y, havasi(y.hava_bolgesi, saat), saat);
      assert.deepEqual([r.skor, r.durum], S4_SAPMA[`${o.yol}|${o.saat}`] ?? [o.beklenen_skor, o.beklenen_durum]);
    });
  }

  for (const o of ornekler.filter((x) => x.sorgu)) {
    test(`${o.sorgu} (${o.arac}, ${o.saat}) → ${o.beklenen_hedef} ${o.beklenen_maliyet}`, () => {
      const r = enYakinHastane({
        kaynak: o.sorgu.split(' ')[0],
        arac: aracCoz(o.arac),
        yollar: etkinYollar(saatCoz(o.saat)),
        hastaneler: yerlesimler.merkezler.map((m) => m.id),
      });
      assert.equal(r.hedef, o.beklenen_hedef);
      assert.equal(r.maliyet, o.beklenen_maliyet);
      assert.deepEqual(r.yollar, o.beklenen_yollar);
    });
  }
});
