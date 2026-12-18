// =====================================================================
// Kış Kalkanı — Gerekçe ve sayı denetimi testleri (ajan/test/gerekce.test.js)
// Motor verisi sahte çekirdeğin HTTP'siz hesaplarından gelir (gerçek kurallar:
// backend/risk.js + backend/graf.js + data/*.json). Beklenen değerler
// çekirdek ekibinin verdiği örneklerle aynıdır:
//   K06/4x4/10 → Y18, Y17 maliyet 17, engel yok
//   K08/4x4/10 → Y19, Y18, Y17; ideal Y20 (riskli, ideal_rotada)
//   K03/4x4/7  → ULAŞILAMAZ (Y09, Y10, Y12 sınırda; Y08 ideal_rotada)
//   standart/10 → K03, K04, K08, K10, K12, K15, K16 ulaşılamıyor
// =====================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  cevapYaz, sayiDenetimi, metinCoz, motorDegerleri, havaVerisiMetni, havaSatiri, yasMetni, durumNedeni,
  aracEtkisi, yolTanimi, skorAciklamasi,
} from '../../frontend/js/ajan/gerekce.js';
import { rotaHesapla, riskCevabi, koylerHesapla, YERLESIMLER } from './sahte-cekirdek.js';

const rotaC = (k, arac, saat, ek = {}) => ({
  niyet: 'rota', saat, kaynak: { id: k, ad: YERLESIMLER.find((y) => y.id === k).ad }, arac, yol: null, yollar: [], varsayimlar: [], eksik: [], ...ek,
});
const GUNCEL = { tur: 'guncel' };
const tumMetin = (s) => [s.cevap, ...s.gerekce];

describe('cevapYaz — rota', () => {
  test('görev örneği: K06 4x4 saat 10 → Mutki, 17 birim, Y18 → Y17', () => {
    const m = rotaHesapla('K06', '4x4', 10);
    const s = cevapYaz(rotaC('K06', '4x4', 10), m, GUNCEL);
    assert.match(s.cevap, /^Mutki, 17 birim maliyetle ulaşılır/);
    assert.ok(s.cevap.includes("Taşlıyamaç'tan saat 10:00'da"));
    assert.deepEqual(s.rota, ['Y18', 'Y17']);
    assert.ok(s.gerekce[0].startsWith('Y18 (Taşlıyamaç–Kayalıdere')); // gidiş yönünde
    assert.ok(s.gerekce.some((g) => g.includes('olmasaydı da en kısa rota buydu')));
    assert.ok(sayiDenetimi(tumMetin(s), m).gecerli);
  });

  test('K08: riskli Y19 ×1,5 maliyetle, ideal Y20 neden kullanılmadı', () => {
    const m = rotaHesapla('K08', '4x4', 10);
    const s = cevapYaz(rotaC('K08', '4x4', 10), m, GUNCEL);
    assert.deepEqual(s.rota, ['Y19', 'Y18', 'Y17']);
    const y19 = s.gerekce.find((g) => g.startsWith('Y19'));
    assert.match(y19, /riskli \(skor \d/);
    assert.match(y19, /× 1,5 = 12/);
    const y20 = s.gerekce.find((g) => g.startsWith('Y20'));
    assert.match(y20, /en kısa rotada; 4x4 geçebilir ama ×1,5 maliyetle başka rota daha ucuz kaldı/);
    assert.ok(s.gerekce.some((g) => g.includes('en kısa rota Y20 ile Mutki olurdu (22 km)')));
    assert.ok(sayiDenetimi(tumMetin(s), m).gecerli);
  });

  test('K03 saat 7: ULAŞILAMAZ, sınırdaki yollar ve elle kapatılan Y12', () => {
    const m = rotaHesapla('K03', '4x4', 7);
    const s = cevapYaz(rotaC('K03', '4x4', 7), m, GUNCEL);
    assert.match(s.cevap, /^ULAŞILAMAZ: Çatakbaşı'ndan saat 07:00'de/);
    assert.deepEqual(s.rota, []);
    for (const id of ['Y09', 'Y10', 'Y12']) {
      assert.ok(s.gerekce.some((g) => g.startsWith(id) && g.includes('dışarı çıkan')), id);
    }
    const y12 = s.gerekce.find((g) => g.startsWith('Y12'));
    assert.match(y12, /elle kapatıldı \(hava hesabı: skor \d/); // "skor 4, kapalı" çelişkisi yok
    assert.ok(s.gerekce.some((g) => g.startsWith('Y08') && g.includes('en kısa rota')));
    assert.ok(sayiDenetimi(tumMetin(s), m).gecerli);
  });

  test('standart araç ULAŞILAMAZ ise riskli engeller için 4x4 önerilir', () => {
    const m = rotaHesapla('K03', 'standart', 10);
    const s = cevapYaz(rotaC('K03', 'standart', 10), m, GUNCEL);
    assert.match(s.cevap, /^ULAŞILAMAZ/);
    assert.ok(s.gerekce.some((g) => g.includes('4x4 için yeniden sorun')));
  });

  test('hastaneli ilçe merkezinden soru: maliyet 0', () => {
    const m = rotaHesapla('TAT', '4x4', 10);
    const s = cevapYaz(rotaC('TAT', '4x4', 10), m, GUNCEL);
    assert.match(s.cevap, /hastaneli bir ilçe merkezi.*maliyet 0/);
    assert.deepEqual(s.rota, []);
  });

  test('varsayımlar gerekçenin sonuna eklenir', () => {
    const m = rotaHesapla('K06', '4x4', 10);
    const s = cevapYaz(rotaC('K06', '4x4', 10, { varsayimlar: ['Araç belirtilmedi: ambulans (4x4) varsayıldı.'] }), m, GUNCEL);
    assert.equal(s.gerekce.at(-1), 'Varsayım: Araç belirtilmedi: ambulans (4x4) varsayıldı.');
  });
});

describe('cevapYaz — diğer niyetler', () => {
  test('yol durumu: Y12 saat 5 KAPALI, elle kapatıldı', () => {
    const c = { niyet: 'yol_durumu', saat: 5, yol: 'Y12', yollar: ['Y12'], arac: '4x4', varsayimlar: [] };
    const s = cevapYaz(c, riskCevabi(5), GUNCEL);
    assert.match(s.cevap, /^Y12 \(Kuşkonağı–Çatakbaşı\) saat 05:00'te KAPALI: hiçbir araç geçemez/);
    assert.match(s.gerekce[0], /elle kapatıldı/);
  });

  test('yol durumu: birden çok yol tek cümlede', () => {
    const c = { niyet: 'yol_durumu', saat: 4, yol: 'Y12', yollar: ['Y12', 'Y14', 'Y16'], arac: '4x4', varsayimlar: [] };
    const s = cevapYaz(c, riskCevabi(4), GUNCEL);
    assert.match(s.cevap, /Y12 kapalı, Y14 \S+, Y16 \S+/);
    assert.equal(s.gerekce.length, 3);
  });

  test('kapalı yollar: sayılar motorun sayılarıyla aynı, her kapalı yol gerekçeli', () => {
    const m = riskCevabi(7);
    const s = cevapYaz({ niyet: 'kapali_yollar', saat: 7, arac: '4x4', varsayimlar: [] }, m, GUNCEL);
    assert.ok(s.cevap.includes(`${m.sayilar.kapali} yol kapalı`));
    assert.ok(s.cevap.includes(`${m.sayilar.riskli} yol riskli`));
    for (const y of m.yollar.filter((x) => x.durum !== 'acik')) assert.ok(s.gerekce.some((g) => g.startsWith(y.id)), y.id);
    assert.ok(sayiDenetimi(tumMetin(s), m).gecerli);
  });

  test('ulaşılamayan köyler: standart araç saat 10 → 7 köy, sınır yolları açıklanır', () => {
    const m = { koyler: koylerHesapla('standart', 10), risk: riskCevabi(10) };
    const s = cevapYaz({ niyet: 'ulasilamayan_koyler', saat: 10, arac: 'standart', varsayimlar: [] }, m, GUNCEL);
    for (const id of ['K03', 'K04', 'K08', 'K10', 'K12', 'K15', 'K16']) assert.ok(s.cevap.includes(`(${id})`), id);
    assert.match(s.cevap, /16 köyden 7 tanesi/);
    assert.ok(s.cevap.includes(`toplam ${m.koyler.ozet.ulasilamayan_nufus} kişi`));
    assert.ok(s.gerekce.some((g) => g.includes('tarafı kopuk')));
    assert.ok(sayiDenetimi(tumMetin(s), m).gecerli);
  });

  test('anlaşılamayan soru: yardım metni, rota ve gerekçe boş', () => {
    const s = cevapYaz({ niyet: 'anlasilamadi', eksik: ['çıkış yeri'] }, null, null);
    assert.match(s.cevap, /anlaşılamadı — eksik: çıkış yeri/);
    assert.deepEqual([s.rota, s.gerekce], [[], []]);
  });
});

describe('hava verisi metinleri (ister 3.5)', () => {
  const simdi = Date.parse('2027-01-15T10:30:00Z');
  test('güncel', () => {
    assert.equal(havaVerisiMetni(GUNCEL), 'güncel');
    assert.equal(havaSatiri(GUNCEL), null);
  });

  test('son bilinen: aynı saat ve yaş', () => {
    const h = { tur: 'son_bilinen', veri_saati: 10, istenen_saat: 10, alindi: '2027-01-15T10:26:00Z', simdi };
    assert.equal(havaVerisiMetni(h), 'son bilinen (10:00 verisi, 4 dk önce alındı; hava servisine ulaşılamadı)');
    assert.match(havaSatiri(h), /10:00 saatinin son bilinen hava kaydıyla/);
  });

  test('son bilinen: başka saatin verisi açıkça söylenir', () => {
    const h = { tur: 'son_bilinen', veri_saati: 9, istenen_saat: 10, alindi: '2027-01-15T08:30:00Z', simdi, neden: 'x' };
    assert.equal(havaVerisiMetni(h), 'son bilinen (09:00 verisi — 10:00 için kayıt yoktu, 2 sa önce alındı; x)');
  });

  test('yok: hava etkisi olmadan hesaplandığı söylenir', () => {
    assert.match(havaVerisiMetni({ tur: 'yok' }), /^yok \(hava hiç alınamadı; yalnız kayıtlı yol durumları/);
    const s = cevapYaz(rotaC('K06', '4x4', 10), rotaHesapla('K06', '4x4', 10, null), { tur: 'yok' });
    assert.match(s.gerekce.at(-1), /kar, rüzgâr, buzlanma ve çamur etkisi YOK sayıldı/);
  });

  test('yaş metni', () => {
    assert.equal(yasMetni('2027-01-15T10:29:40Z', simdi), 'az önce alındı');
    assert.equal(yasMetni('2027-01-13T10:30:00Z', simdi), '2 gün önce alındı');
  });
});

describe('sayiDenetimi (ister 3.3)', () => {
  const m = rotaHesapla('K08', '4x4', 10);

  test('motor verisindeki sayılar ve kimlikler geçer (Türkçe virgül, ×1,5, saat, 4x4)', () => {
    const metin = "Mutki, 29 birim maliyetle ulaşılır. 4x4 araç Y19'u ×1,5 maliyetle kullanır (8 × 1,5 = 12); saat 10:00.";
    const d = sayiDenetimi([metin], m, { soru: "Sarıçiçek'ten saat 10" });
    assert.deepEqual(d.yabanci, []);
    assert.equal(d.gecerli, true);
  });

  test('uydurma sayı yakalanır', () => {
    const d = sayiDenetimi(['Mutki, 27,5 birim maliyetle ulaşılır.'], m);
    assert.equal(d.gecerli, false);
    assert.deepEqual(d.yabanci, ['27,5']);
  });

  test('uydurma yol ve köy kimliği yakalanır', () => {
    const d = sayiDenetimi(['Rota Y19 → Y31 → K99 üzerinden.'], m);
    assert.deepEqual(d.yabanci, ['Y31', 'K99']);
  });

  test('sorudaki sayılar serbesttir; binlik nokta ve eksi işareti doğru okunur', () => {
    assert.ok(sayiDenetimi(['Saat 17:30 sorusu 17:00 verisiyle cevaplandı.'], m, { soru: 'saat 17:30' }).gecerli);
    assert.ok(sayiDenetimi(['Y19 1.980 m rakımda.'], m).gecerli);
    assert.ok(!sayiDenetimi(['Y19 1.985 m rakımda.'], m).gecerli);
  });

  test('metinCoz ayrıştırma', () => {
    const r = metinCoz('Y18 ve K06: 16,5 km, ×1,5, 4×4, 10:00, -12 °C');
    assert.deepEqual(r.kimlikler, ['Y18', 'K06']);
    assert.deepEqual(r.sayilar.map((x) => x.deger), [16.5, 1.5, 10, 0, 12]);
  });

  test('dizi uzunlukları da motor sayısıdır ("3 yol")', () => {
    assert.ok(motorDegerleri({ yollar: ['a', 'b', 'c'] }).sayilar.has(3));
  });

  test('ŞABLON hiçbir durumda sayı uydurmaz: 23 yerleşim × 2 araç × 6 saat', () => {
    let durum = 0;
    for (const y of YERLESIMLER) {
      for (const arac of ['4x4', 'standart']) {
        for (const saat of [0, 3, 7, 10, 15, 22]) {
          const motor = rotaHesapla(y.id, arac, saat);
          const s = cevapYaz(rotaC(y.id, arac, saat), motor, GUNCEL);
          const d = sayiDenetimi(tumMetin(s), motor);
          assert.ok(d.gecerli, `${y.id}/${arac}/${saat}: ${d.yabanci.join(', ')}`);
          assert.deepEqual(s.rota, motor.yollar);
          durum += 1;
        }
      }
    }
    assert.equal(durum, 276);
  });

  test('durumNedeni: elle riskli işaretlenen ama hesapta açık yol', () => {
    const y = { skor: 1, gerekceler: ['kar 12 cm +1'], hesaplanan_durum: 'acik', manuel_durum: 'riskli', durum: 'riskli' };
    assert.equal(durumNedeni(y), 'elle riskli işaretlendi (hava hesabı: skor 1: kar 12 cm +1 → açık)');
  });
});

describe('şablon tüm saatlerde sayı uydurmaz (diğer niyetler)', () => {
  test('kapalı yollar ve yol durumu: 24 saat', () => {
    for (let saat = 0; saat < 24; saat += 1) {
      const m = riskCevabi(saat);
      const k = cevapYaz({ niyet: 'kapali_yollar', saat, arac: '4x4', varsayimlar: [] }, m, GUNCEL);
      assert.ok(sayiDenetimi(tumMetin(k), m).gecerli, `kapalı yollar ${saat}`);
      const ids = m.yollar.map((y) => y.id);
      const y = cevapYaz({ niyet: 'yol_durumu', saat, yol: ids[0], yollar: ids, arac: '4x4', varsayimlar: [] }, m, GUNCEL);
      assert.equal(y.gerekce.length, 30);
      assert.ok(sayiDenetimi(tumMetin(y), m).gecerli, `yol durumu ${saat}`);
    }
  });

  test('ulaşılamayan köyler: 24 saat × 2 araç', () => {
    for (let saat = 0; saat < 24; saat += 1) {
      for (const arac of ['4x4', 'standart']) {
        const m = { koyler: koylerHesapla(arac, saat), risk: riskCevabi(saat) };
        const s = cevapYaz({ niyet: 'ulasilamayan_koyler', saat, arac, varsayimlar: [] }, m, GUNCEL);
        const d = sayiDenetimi(tumMetin(s), m);
        assert.ok(d.gecerli, `${arac}/${saat}: ${d.yabanci.join(', ')}`);
        for (const k of m.koyler.koyler.filter((x) => !x.ulasilabilir)) assert.ok(s.cevap.includes(k.id));
      }
    }
  });

  test('hiç kopuk köy yoksa "hepsi ulaşabiliyor" denir', () => {
    const m = { koyler: koylerHesapla('4x4', 10, null), risk: riskCevabi(10, null) };
    const s = cevapYaz({ niyet: 'ulasilamayan_koyler', saat: 10, arac: '4x4', varsayimlar: [] }, m, GUNCEL);
    if (m.koyler.ozet.ulasilamayan === 0) assert.match(s.cevap, /16 köyün hepsi bir hastaneye ulaşabiliyor/);
    else assert.match(s.cevap, /tanesi hiçbir hastaneye ulaşamıyor/);
  });

  test('hava satırı her niyette gerekçeye eklenir', () => {
    const h = { tur: 'son_bilinen', veri_saati: 6, istenen_saat: 7, alindi: new Date().toISOString() };
    const s = cevapYaz({ niyet: 'kapali_yollar', saat: 7, arac: '4x4', varsayimlar: [] }, riskCevabi(7), h);
    assert.match(s.gerekce.at(-1), /06:00 saatinin son bilinen hava kaydıyla/);
  });
});

describe('yol cümlesi parçaları', () => {
  const y = { id: 'Y20', baslangic_ad: 'Mutki', bitis_ad: 'Sarıçiçek', tip: 'stabilize', uzunluk_km: 22, skor: 3, gerekceler: ['stabilize yol +1', 'kar 24 cm +1', 'rakım 1990 m +1'], durum: 'riskli' };
  test('yolTanimi ve skorAciklamasi', () => {
    assert.equal(yolTanimi(y), 'Y20 (Mutki–Sarıçiçek, stabilize, 22 km)');
    assert.equal(skorAciklamasi(y), 'skor 3: stabilize yol +1, kar 24 cm +1, rakım 1990 m +1');
    assert.equal(skorAciklamasi({ skor: 0, gerekceler: [] }), 'skor 0');
  });

  test('aracEtkisi: riskli yol araca göre', () => {
    assert.match(aracEtkisi(y, '4x4'), /^4x4 \(ambulans\) geçebilir, uzunluğu ×1,5 sayılır/);
    assert.match(aracEtkisi(y, 'standart'), /^standart araç geçemez/);
    assert.equal(aracEtkisi({ durum: 'kapali' }, '4x4'), 'hiçbir araç geçemez');
    assert.equal(aracEtkisi({ durum: 'acik' }, 'standart'), 'her araç geçebilir');
  });
});
