// =====================================================================
// Kış Kalkanı — Soru çözümleyici testleri (ajan/test/cozumle.test.js)
// Çalıştırma: node --test ajan/test/*.test.js
// Gerçek yer adları data/yerlesimler.json'dan, yollar data/yollar.json'dan gelir.
// TABLO: her satır bir operatör sorusu ve beklenen çözümleme (yalnız
// belirtilen alanlar karşılaştırılır). Tuzak satırlar "yanlış eşleşmemeli".
// =====================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  soruCozumle, cozumlemeKur, cozumlemeFarki, yardimMetni, sadelestir, duzenlemeUzakligi, hataEsigi,
  saatBul, aracBul, yolKimlikleriBul, yerlesimleriBul, ORNEK_SORU,
} from '../../frontend/js/ajan/cozumle.js';
import { ekli, saatEkli, sayiYaz } from '../../frontend/js/ajan/turkce.js';

const KOK = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const yerlesimler = JSON.parse(readFileSync(join(KOK, 'data', 'yerlesimler.json'), 'utf8'));
const yollar = JSON.parse(readFileSync(join(KOK, 'data', 'yollar.json'), 'utf8'));
const coz = (soru, varsayilanSaat) => soruCozumle(soru, { yerlesimler, yollar, varsayilanSaat });

// [soru, beklenen, varsayilanSaat?]
// beklenen: n niyet · s saat · k kaynak id · a araç · y yollar · i istenen niyet · v varsayım sayısı (en az)
const TABLO = [
  // --- Görev metnindeki örnek ve varyantları
  [ORNEK_SORU, { n: 'rota', s: 10, k: 'K06', a: '4x4' }],
  ["saat 10.00'da taslıyamactan ambulans çıkarsa hangi hastaneye gider", { n: 'rota', s: 10, k: 'K06', a: '4x4' }],
  ["Taslıyamac'dan saat 10'da ambulans", { n: 'rota', s: 10, k: 'K06', a: '4x4' }],
  ['TAŞLIYAMAÇ KÖYÜNDEN SAAT 10 AMBULANS HANGİ HASTANEYE', { n: 'rota', s: 10, k: 'K06', a: '4x4' }],
  ["Taşlıyamaç köyünden akşam 8'de standart araçla hastaneye nasıl gidilir?", { n: 'rota', s: 20, k: 'K06', a: 'standart' }],
  ['K06 saat 10 ambulans', { n: 'rota', s: 10, k: 'K06', a: '4x4' }],
  ["Taşliyamç'tan saat 7'de ambulans", { n: 'rota', s: 7, k: 'K06' }], // yazım hatası (bir harf eksik)
  // --- Saat biçimleri
  ["Taşlıyamaç'tan 17:30'da ambulans", { n: 'rota', s: 17, k: 'K06', v: 1 }], // dakika → saat başı + varsayım
  ["Kayalıdere'den sabah 7'de ambulans", { n: 'rota', s: 7, k: 'K07' }],
  ["Kayalıdere'den öğleden sonra 3'te ambulans", { n: 'rota', s: 15, k: 'K07' }],
  ["Kayalıdere'den gece 2'de ambulans", { n: 'rota', s: 2, k: 'K07' }],
  ["Kayalıdere'den gece 11'de ambulans", { n: 'rota', s: 23, k: 'K07' }],
  ['Kayalıdere’den gece yarısı ambulans', { n: 'rota', s: 0, k: 'K07' }],
  ["Kayalıdere'den öğlen ambulans", { n: 'rota', s: 12, k: 'K07' }],
  ['Kayalıdereden saat 23:00 ambulans', { n: 'rota', s: 23, k: 'K07' }],
  ["Kayalıdere'den ambulans hangi hastaneye gider?", { n: 'rota', s: 9, k: 'K07', v: 1 }, 9], // saat yok → seçili saat
  ["Kayalıdere'den ambulans hangi hastaneye gider?", { n: 'anlasilamadi', i: 'rota' }], // saat yok, seçili saat de yok
  // --- Araç eş anlamlıları
  ["Ovacık'tan saat 5'te 4×4 ile", { n: 'rota', s: 5, k: 'K14', a: '4x4' }],
  ["Ovacık'tan saat 5'te arazi aracıyla", { n: 'rota', k: 'K14', a: '4x4' }],
  ["Ovacık'tan saat 5'te dört çeker araçla", { n: 'rota', k: 'K14', a: '4x4' }],
  ["Ovacık'tan saat 5'te binek araçla hastane", { n: 'rota', k: 'K14', a: 'standart' }],
  ["Ovacık'tan saat 5'te taksiyle hastaneye", { n: 'rota', k: 'K14', a: 'standart' }],
  ["Ovacık'tan saat 5'te otomobil", { n: 'rota', k: 'K14', a: 'standart' }],
  ["Ovacık'tan saat 5'te hastaneye", { n: 'rota', k: 'K14', a: '4x4', v: 1 }], // araç yok → ambulans varsayımı
  // --- Çekim ekleri ve yerleşim türleri
  ["Dereboyu'ndan saat 4'te ambulans", { n: 'rota', k: 'K05', s: 4 }],
  ["Süphanaltı'ndan saat 6 ambulans", { n: 'rota', k: 'K12', s: 6 }],
  ["Bitlis Merkez'den saat 9 hastane", { n: 'rota', k: 'M', s: 9 }],
  ["Selçukbağ'dan sabah 7'de taksi ile hastaneye", { n: 'rota', k: 'K11', s: 7, a: 'standart' }],
  ["Tatvan merkezden Kuşkonağı'na saat 8 ambulans", { n: 'rota', k: 'TAT', s: 8 }], // kaynak "-den" ekli olan
  ["Kuşkonağı'na Tatvan'dan saat 8 ambulans", { n: 'rota', k: 'TAT', s: 8 }],
  ["Kartalkya'dan gece 2'de dört çeker", { n: 'rota', k: 'K10', s: 2, a: '4x4' }],
  ["Bozdağ'dan saat 14'te 4x4 ile hastaneye", { n: 'rota', k: 'K15', s: 14, a: '4x4' }],
  ["Gölkenarı köyünden saat 9'da ambulans", { n: 'rota', k: 'K09', s: 9 }],
  ["Cevizlik'ten saat 22'de ambulans gönderilirse nereye gider?", { n: 'rota', k: 'K13', s: 22 }],
  ["ılıcak'tan saat 1 ambulans", { n: 'rota', k: 'K02', s: 1 }],
  ["Yaylakonak'tan sabah 6'da standart araçla hastaneye", { n: 'rota', k: 'K04', s: 6, a: 'standart' }],
  ["Karapınar'dan 13:45'te ambulans", { n: 'rota', k: 'K01', s: 13, v: 1 }],
  ["Hızan'dan saat 9'da ambulans", { n: 'rota', k: 'HIZ', s: 9 }],
  // --- Yol durumu
  ["Y08 ve Y09 saat 7'de açık mı?", { n: 'yol_durumu', s: 7, y: ['Y08', 'Y09'] }],
  ["Selçukbağ ile Kartalkaya arasındaki yol saat 3'te riskli mi?", { n: 'yol_durumu', s: 3, y: ['Y24'] }],
  ["Y12 saat 5'te açık mı?", { n: 'yol_durumu', s: 5, y: ['Y12'] }],
  ['y 12 saat 5 kapalı mı', { n: 'yol_durumu', s: 5, y: ['Y12'] }],
  ['12 numaralı yol öğlen kapalı mı?', { n: 'yol_durumu', s: 12, y: ['Y12'] }],
  ["Hizan–Dereboyu yolu saat 7'de kapalı mı?", { n: 'yol_durumu', s: 7, y: ['Y08'] }],
  ["Kuşkonağı yolları saat 4'te kapalı mı?", { n: 'yol_durumu', s: 4, y: ['Y12', 'Y14', 'Y16'] }],
  ["Tatvan–Dereboyu yolu saat 7'de kapalı mı?", { n: 'anlasilamadi', i: 'yol_durumu' }], // doğrudan yol yok
  ["Y45 saat 5'te açık mı?", { n: 'anlasilamadi', i: 'yol_durumu' }], // böyle yol yok
  // --- Kapalı yollar ve ulaşılamayan köyler
  ["saat 7'de hangi yollar kapalı?", { n: 'kapali_yollar', s: 7 }],
  ["Saat 7'de hangi yollar riskli?", { n: 'kapali_yollar', s: 7 }],
  ['Sabah 6 itibarıyla kapalı yollar hangileri?', { n: 'kapali_yollar', s: 6 }],
  ["Gece yarısı hangi köyler hastaneye ulaşamıyor?", { n: 'ulasilamayan_koyler', s: 0, a: '4x4' }],
  ["Saat 3'te standart araçla kaç köy hastanesiz kalır?", { n: 'ulasilamayan_koyler', s: 3, a: 'standart' }],
  ['Saat 10 mahsur kalan köyler hangileri', { n: 'ulasilamayan_koyler', s: 10 }],
  // --- Anlaşılamayan sorular ve tuzaklar (yanlış eşleşmemeli)
  ['merhaba nasılsın', { n: 'anlasilamadi', i: null }],
  ["Saat 10'da kar kaç cm?", { n: 'anlasilamadi' }],
  ["Ahmet saat 3'te nerede?", { n: 'anlasilamadi' }], // "ahmet" ~ Ahlat: iki harf fark, eşik 1
  ['tavan akıyor', { n: 'anlasilamadi' }], // "tavan" ~ Tatvan: tek başına niyet sayılmaz
  ["Saat 10'da ambulans hangi hastaneye gider?", { n: 'anlasilamadi', i: 'rota' }], // yer adı yok
  ["İstanbul'dan saat 10'da ambulans", { n: 'anlasilamadi', i: 'rota' }], // listede olmayan yer
  ["Saat 10'da 4x4 ile Ankara'dan hastaneye", { n: 'anlasilamadi', i: 'rota' }],
  ["Mutlaka saat 10'da hastaneye gitmek lazım", { n: 'anlasilamadi', i: 'rota' }], // "mutlaka" ≠ Mutki
];

describe('soruCozumle — soru tablosu', () => {
  test(`tabloda en az 40 soru var (${TABLO.length})`, () => assert.ok(TABLO.length >= 40));
  for (const [soru, b, varsayilan] of TABLO) {
    test(`${soru}${varsayilan !== undefined ? ` [seçili saat ${varsayilan}]` : ''}`, () => {
      const c = coz(soru, varsayilan);
      assert.equal(c.niyet, b.n, `niyet (eksik: ${c.eksik.join('; ')})`);
      if ('s' in b) assert.equal(c.saat, b.s, 'saat');
      if ('k' in b) assert.equal(c.kaynak?.id, b.k, 'kaynak');
      if ('a' in b) assert.equal(c.arac, b.a, 'araç');
      if ('y' in b) assert.deepEqual(c.yollar, b.y, 'yollar');
      if ('i' in b) assert.equal(c.istenen_niyet, b.i, 'istenen niyet');
      if ('v' in b) assert.ok(c.varsayimlar.length >= b.v, `varsayımlar: ${JSON.stringify(c.varsayimlar)}`);
      if (c.niyet === 'anlasilamadi') assert.ok(c.eksik.length > 0, 'anlaşılamadıysa ne eksik söylenmeli');
    });
  }
});

describe('soruCozumle — ayrıntılar', () => {
  test('dakikalı saat saat başına iner ve varsayıma yazılır', () => {
    const c = coz("Taşlıyamaç'tan 17:30'da ambulans");
    assert.equal(c.saat_metni, '17:00');
    assert.ok(c.varsayimlar.some((v) => v.includes('17:30') && v.includes('17:00')));
  });

  test('araç belirtilmezse ambulans (4x4) varsayılır ve söylenir', () => {
    const c = coz("Ovacık'tan saat 5'te hastaneye");
    assert.ok(c.varsayimlar.some((v) => v.includes('4x4')));
  });

  test('kapalı yollar sorusunda araç varsayımı yazılmaz (araç önemsiz)', () => {
    assert.equal(coz("saat 7'de hangi yollar kapalı?").varsayimlar.length, 0);
  });

  test('ikinci yer adı hedef olarak not edilir (motor en yakın hastaneyi seçer)', () => {
    const c = coz("Tatvan merkezden Kuşkonağı'na saat 8 ambulans");
    assert.equal(c.hedef?.id, 'K16');
    assert.ok(c.varsayimlar.some((v) => v.includes('EN YAKIN')));
  });

  test('yazım hatası düzeltildiyse varsayımda söylenir', () => {
    const c = coz("Kartalkya'dan gece 2'de dört çeker");
    assert.ok(c.varsayimlar.some((v) => v.includes('Kartalkaya')));
  });

  test('/ic/yerlesimler dizisi biçimi de kabul edilir', () => {
    const dizi = [{ id: 'K06', ad: 'Taşlıyamaç', ilce: 'Mutki', tur: 'koy', hastane: false }];
    const c = soruCozumle("Taşlıyamaç'tan saat 10", { yerlesimler: dizi, yollar });
    assert.equal(c.kaynak.id, 'K06');
  });

  test('geçersiz saat (25:00) eksik olarak döner', () => {
    const c = coz("Taşlıyamaç'tan saat 25:00'te ambulans");
    assert.equal(c.niyet, 'anlasilamadi');
    assert.ok(c.eksik.some((e) => e.includes('25')));
  });
});

describe('saflık', () => {
  test('girdi verisi değiştirilmez, aynı soru aynı sonucu verir', () => {
    const dondur = (o) => { Object.values(o).forEach((v) => v && typeof v === 'object' && dondur(v)); return Object.freeze(o); };
    const y = dondur(structuredClone(yerlesimler));
    const l = dondur(structuredClone(yollar));
    const a = soruCozumle(ORNEK_SORU, { yerlesimler: y, yollar: l });
    const b = soruCozumle(ORNEK_SORU, { yerlesimler: y, yollar: l });
    assert.deepEqual(a, b);
  });
});

describe('yardımcılar', () => {
  test('sadelestir: Türkçe harf, büyük harf ve kesme işareti', () => {
    assert.equal(sadelestir("TAŞLIYAMAÇ'tan"), 'tasliyamactan');
    assert.equal(sadelestir('Güroymak’a 4×4'), 'guroymaka 4x4');
    assert.equal(sadelestir('İLICAK'), 'ilicak');
  });

  test('düzenleme uzaklığı ve ad uzunluğuna göre eşik', () => {
    assert.equal(duzenlemeUzakligi('kartalkya', 'kartalkaya'), 1);
    assert.equal(duzenlemeUzakligi('tavan', 'tatvan'), 1);
    assert.equal(hataEsigi(4), 0);
    assert.equal(hataEsigi(5), 1);
    assert.equal(hataEsigi(10), 2);
  });

  test('saatBul: biçimler', () => {
    assert.equal(saatBul(sadelestir('saat 10:00')).saat, 10);
    assert.equal(saatBul(sadelestir("10'da")).saat, 10);
    assert.equal(saatBul(sadelestir('akşam 8')).saat, 20);
    assert.equal(saatBul(sadelestir('gece yarısı')).saat, 0);
    assert.equal(saatBul(sadelestir('öğlen')).saat, 12);
    assert.equal(saatBul(sadelestir('saat 24')).saat, 0);
    assert.equal(saatBul(sadelestir('Y12 açık mı')).saat, undefined); // yol numarası saat değildir
    assert.equal(saatBul(sadelestir('4x4 ile')).saat, undefined);
  });

  test('aracBul: ikisi birden geçerse ambulans esas alınır ve not edilir', () => {
    const a = aracBul(sadelestir('standart değil ambulans'));
    assert.equal(a.arac, '4x4');
    assert.ok(a.varsayim);
  });

  test('yolKimlikleriBul', () => {
    assert.deepEqual(yolKimlikleriBul(sadelestir('Y12 ve y 4 ile 30 nolu yol')), ['Y12', 'Y04', 'Y30']);
    assert.deepEqual(yolKimlikleriBul(sadelestir('saat 10')), []);
  });

  test('yerlesimleriBul: ünsüz yumuşaması (Ovacığa → Ovacık)', () => {
    const [y] = yerlesimleriBul(sadelestir('Ovacığa yol'), yerlesimler);
    assert.equal(y.id, 'K14');
    assert.equal(y.yonelme, true);
  });

  test('ek uyumu ve sayı yazımı', () => {
    assert.equal(ekli('Taşlıyamaç', 'ayrilma'), "Taşlıyamaç'tan");
    assert.equal(ekli('Mutki', 'ayrilma'), "Mutki'den");
    assert.equal(ekli('Hizan', 'yonelme'), "Hizan'a");
    assert.equal(ekli('Kartalkaya', 'yonelme'), "Kartalkaya'ya");
    assert.equal(saatEkli(10), "10:00'da");
    assert.equal(saatEkli(7), "07:00'de");
    assert.equal(saatEkli(3), "03:00'te");
    assert.equal(saatEkli(0), "00:00'da");
    assert.equal(sayiYaz(16.5), '16,5');
    assert.equal(sayiYaz(17), '17');
  });
});

describe('cozumlemeKur — yapay zeka çıktısının doğrulanması', () => {
  const baglam = { yerlesimler, yollar, varsayilanSaat: 9 };

  test('geçerli çıktı kural çıktısıyla aynı biçime gelir', () => {
    const { cozumleme } = cozumlemeKur({ niyet: 'rota', saat: 10, kaynak_id: 'K06', arac: '4x4', yol_id: '' }, baglam);
    assert.equal(cozumleme.yontem, 'yapay_zeka');
    assert.deepEqual(cozumleme.kaynak, { id: 'K06', ad: 'Taşlıyamaç' });
    assert.equal(cozumleme.saat_metni, '10:00');
    assert.deepEqual(cozumlemeFarki(cozumleme, coz(ORNEK_SORU)), []);
  });

  test('saat yoksa (-1) seçili saat kullanılır, araç yoksa 4x4 varsayılır', () => {
    const { cozumleme } = cozumlemeKur({ niyet: 'rota', saat: -1, kaynak_id: 'K07', arac: '', yol_id: '' }, baglam);
    assert.equal(cozumleme.saat, 9);
    assert.equal(cozumleme.arac, '4x4');
    assert.equal(cozumleme.varsayimlar.length, 2);
  });

  test('uydurma kimlik, geçersiz saat ve araç reddedilir', () => {
    assert.match(cozumlemeKur({ niyet: 'rota', saat: 10, kaynak_id: 'K99', arac: '4x4', yol_id: '' }, baglam).hata, /K99/);
    assert.match(cozumlemeKur({ niyet: 'rota', saat: 25, kaynak_id: 'K06', arac: '4x4', yol_id: '' }, baglam).hata, /saat/);
    assert.match(cozumlemeKur({ niyet: 'rota', saat: 10, kaynak_id: 'K06', arac: 'tır', yol_id: '' }, baglam).hata, /araç/);
    assert.match(cozumlemeKur({ niyet: 'yol_durumu', saat: 5, kaynak_id: '', arac: '', yol_id: 'Y99' }, baglam).hata, /Y99/);
    assert.match(cozumlemeKur({ niyet: 'uçuş', saat: 5 }, baglam).hata, /niyet/);
    assert.ok(cozumlemeKur(null, baglam).hata);
    assert.ok(cozumlemeKur({ niyet: 'rota', saat: 10, kaynak_id: '', arac: '4x4', yol_id: '' }, baglam).hata);
  });

  test('yardım metni eksikleri ve örnek soruyu söyler', () => {
    const m = yardimMetni(coz('merhaba'));
    assert.ok(m.includes('anlaşılamadı'));
    assert.ok(m.includes(ORNEK_SORU));
  });
});
