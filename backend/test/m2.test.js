// =====================================================================
// Kış Kalkanı — Modül 2 API testleri (gerçek HTTP, taze tohum veritabanı)
//   2.1 GET /api/hava (ve /hava)   2.2 GET /api/risk   2.3 GET /api/rota
//   + resmi ornek_testler.json beklentileri, hata kodları, içe aktarma,
//   istatistik, CSV, geçmiş filtreleri, toplu durum.
// Kendi geçici veritabanı + rastgele port; gerçek DB'ye dokunmaz.
// Testler SIRAYLA çalışır: durum değiştiren testler en sondadır.
// =====================================================================
import { test, before, after, describe } from 'node:test';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dbAc, bossaIceAktar, iceAktar, havaSayisi, yolGetir } from '../db.js';
import { sunucuOlustur } from '../server.js';

const VERI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
const ORNEKLER = JSON.parse(readFileSync(join(VERI, 'ornek_testler.json'), 'utf8'));

let klasor;
let db;
let sunucu;
let taban;

before(async () => {
  klasor = mkdtempSync(join(tmpdir(), 'kiskalkani-m2-'));
  db = dbAc(join(klasor, 'test.db'));
  bossaIceAktar(db);
  sunucu = sunucuOlustur(db);
  await new Promise((coz) => sunucu.listen(0, '127.0.0.1', coz));
  taban = `http://127.0.0.1:${sunucu.address().port}`;
});

after(async () => {
  await new Promise((coz) => sunucu.close(coz));
  db.close();
  rmSync(klasor, { recursive: true, force: true });
});

async function istek(yontem, yol, govde) {
  const secenekler = { method: yontem, headers: { 'Content-Type': 'application/json' } };
  if (govde !== undefined) secenekler.body = JSON.stringify(govde);
  const cevap = await fetch(taban + yol, secenekler);
  return { durum: cevap.status, govde: await cevap.json() };
}
const al = async (yol) => (await istek('GET', yol)).govde;

function hataBekle(cevap, kod) {
  assert.equal(cevap.durum, kod);
  assert.equal(cevap.govde.hata.kod, kod);
  assert.ok(cevap.govde.hata.mesaj.length > 0);
}
const ANAHTAR = { 'Content-Type': 'application/json', 'X-Servis-Anahtari': 'kis-kalkani-gelistirme-anahtari' }; // /ic/* için
const gecmisSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM durum_gecmisi').get().n;
const bul = (liste, id) => liste.find((y) => y.id === id);

// =====================================================================
describe('Resmi örnekler: ornek_testler.json API üzerinden', () => {
  const S4_SAPMA = { 'Y26|01:00': [5, 'kapali'], 'Y29|03:00': [7, 'kapali'] }; // dosya M2 kuralıyla; S4 gece bunları değiştirir
  for (const o of ORNEKLER.filter((x) => x.yol)) {
    test(`${o.yol} ${o.saat} → M2 ${o.beklenen_skor} / ${o.beklenen_durum}, S4 ${S4_SAPMA[`${o.yol}|${o.saat}`]?.join(' / ') ?? 'aynı'}`, async () => {
      const y = bul((await al(`/api/risk?saat=${o.saat}`)).yollar, o.yol);
      assert.equal(y.skor - y.bilesenler.gece - y.bilesenler.camur, o.beklenen_skor); // M2 kısmı aynen
      const [skor, durum] = S4_SAPMA[`${o.yol}|${o.saat}`] ?? [o.beklenen_skor, o.beklenen_durum];
      assert.deepEqual([y.skor, y.durum], [skor, durum]);
      const tek = await al(`/api/yollar/${o.yol}/risk?saat=${encodeURIComponent(o.saat)}`);
      assert.deepEqual([tek.skor, tek.durum, tek.saat_metni], [skor, durum, o.saat]);
    });
  }
  for (const o of ORNEKLER.filter((x) => x.sorgu)) {
    test(`${o.sorgu} ${o.arac} ${o.saat} → ${o.beklenen_hedef}`, async () => {
      const kaynak = o.sorgu.split(' ')[0];
      const r = await al(`/api/rota?kaynak=${kaynak}&arac=${o.arac}&saat=${o.saat}`);
      assert.equal(r.ulasilabilir, true);
      assert.equal(r.hedef.id, o.beklenen_hedef);
      assert.equal(r.sonuc, o.beklenen_hedef);
      assert.equal(r.maliyet, o.beklenen_maliyet);
      assert.deepEqual(r.yollar, o.beklenen_yollar);
    });
  }
});

// =====================================================================
describe('2.1 GET /api/hava ve /hava', () => {
  const HIZAN_05 = {
    ilce: 'Hizan', zaman: '2027-01-15T05:00', saat: 5, kar_cm: 42, ruzgar_kmh: 50, sicaklik_c: -12,
  };

  test('filtresiz 168 kayıt; ilçe → 24 saat; saat → 7 ilçe; ikisi → tek elemanlı dizi', async () => {
    assert.equal((await al('/api/hava')).length, 168);
    const hizan = await al('/api/hava?ilce=Hizan');
    assert.deepEqual(hizan.map((h) => h.saat), [...Array(24).keys()]);
    assert.equal((await al('/api/hava?saat=05')).length, 7);
    assert.deepEqual(await al('/api/hava?ilce=Hizan&saat=05'), [HIZAN_05]);
  });

  test('/hava takma adı aynı cevabı verir (görevdeki örnek adres)', async () => {
    const c = await istek('GET', '/hava?ilce=Hizan&saat=05');
    assert.equal(c.durum, 200);
    assert.deepEqual(c.govde, [HIZAN_05]);
    assert.equal((await al('/hava/')).length, 168);
  });

  test('saat yazımları ve ilçe yazımları esnek', async () => {
    for (const s of ['5', '05', '05:00', '2027-01-15T05:00']) {
      assert.deepEqual(await al(`/api/hava?ilce=Hizan&saat=${encodeURIComponent(s)}`), [HIZAN_05], s);
    }
    for (const i of ['hizan', 'HİZAN', 'HIZAN']) {
      assert.deepEqual(await al(`/api/hava?ilce=${encodeURIComponent(i)}&saat=5`), [HIZAN_05], i);
    }
    for (const i of ['Güroymak', 'guroymak', 'GUROYMAK']) {
      const liste = await al(`/api/hava?ilce=${encodeURIComponent(i)}`);
      assert.equal(liste.length, 24, i);
      assert.ok(liste.every((h) => h.ilce === 'Güroymak'));
    }
  });

  test('bilinmeyen ilçe 404 (saat bozuk olsa bile önce 404); geçersiz saat 400', async () => {
    hataBekle(await istek('GET', '/api/hava?ilce=Van'), 404);
    hataBekle(await istek('GET', '/api/hava?ilce=Van&saat=99'), 404);
    for (const s of ['24', '05:30', 'abc', '-1']) hataBekle(await istek('GET', `/api/hava?saat=${s}`), 400);
    hataBekle(await istek('GET', '/hava?saat=24'), 400);
  });
});

// =====================================================================
describe('2.2 GET /api/risk — 30 yolun skoru ve durumu', () => {
  test('saat 03: 30 yol, alanlar tam, özet toplamı 30; Y29 = 7 / kapali (S4 gece +1)', async () => {
    const r = await al('/api/risk?saat=03');
    assert.deepEqual([r.saat, r.saat_metni, r.zaman], [3, '03:00', '2027-01-15T03:00']);
    assert.equal(r.yollar.length, 30);
    assert.equal(r.ozet.acik + r.ozet.riskli + r.ozet.kapali, 30);
    assert.deepEqual(r.ozet, { acik: 6, riskli: 9, kapali: 15 }); // S4 gece: Y26 4 → 5, riskli → kapali
    const y29 = bul(r.yollar, 'Y29');
    assert.deepEqual(y29.hava, { kar_cm: 36, ruzgar_kmh: 48, sicaklik_c: -11 });
    assert.deepEqual(y29.bilesenler, { tip: 1, kar: 2, ruzgar: 1, rakim: 1, buzlanma: 1, gece: 1, camur: 0 });
    assert.deepEqual([y29.skor, y29.hesaplanan_durum, y29.manuel_durum, y29.durum], [7, 'kapali', 'acik', 'kapali']);
    for (const alan of ['id', 'baslangic', 'bitis', 'tip', 'uzunluk_km', 'hava_bolgesi', 'skor',
      'bilesenler', 'gerekceler', 'hesaplanan_durum', 'manuel_durum', 'durum']) {
      assert.ok(alan in y29, alan);
    }
  });

  test('manuel kurallar gerçek veride: Y12 elle kapali, Y16/Y27 elle riskli (saat 07)', async () => {
    const r = await al('/api/risk?saat=7');
    const ozet = (id) => {
      const y = bul(r.yollar, id);
      return [y.manuel_durum, y.hesaplanan_durum, y.durum];
    };
    assert.deepEqual(ozet('Y12'), ['kapali', 'riskli', 'kapali']); // hava ne olursa olsun kapalı
    assert.deepEqual(ozet('Y16'), ['riskli', 'riskli', 'riskli']);
    assert.deepEqual(ozet('Y27'), ['riskli', 'kapali', 'kapali']); // skor 7 → riskli tabanını aşar
    assert.equal((await al('/api/risk?saat=12')).ozet.kapali, 2); // öğlen Y12 (elle) + Y22 (S4 çamur, 3 °C)
  });

  test('hatalar: saat yok/bozuk 400; olmayan yol 404 (saat bozuk olsa bile)', async () => {
    hataBekle(await istek('GET', '/api/risk'), 400);
    hataBekle(await istek('GET', '/api/risk?saat=25'), 400);
    hataBekle(await istek('GET', '/api/yollar/Y99/risk?saat=xx'), 404);
    hataBekle(await istek('GET', '/api/yollar/Y01/risk'), 400);
  });

  test('GET /api/risk/kurallar: resmi tablo okunur', async () => {
    const k = await al('/api/risk/kurallar');
    assert.deepEqual(k.puanlar.tip, { asfalt: 0, stabilize: 1, toprak: 2 });
    assert.equal(k.puanlar.rakim_m.en_az, 1800);
    assert.equal(k.durum.riskli, '3–4 puan');
  });
});

// =====================================================================
describe('2.3 GET /api/rota — en yakın hastane', () => {
  const rota = (q) => al(`/api/rota?${q}`);

  test('adımlar, duraklar ve diğer hastaneler (K06, 4x4, 07)', async () => {
    const r = await rota('kaynak=K06&arac=4x4&saat=07');
    assert.deepEqual(r.kaynak, { id: 'K06', ad: r.kaynak.ad, ilce: r.kaynak.ilce, tur: 'koy' });
    assert.deepEqual([r.arac, r.saat, r.toplam_km], ['4x4', 7, 17]);
    assert.deepEqual(r.adimlar.map((a) => [a.yol, a.durum, a.maliyet]), [['Y18', 'acik', 10], ['Y17', 'acik', 7]]);
    assert.deepEqual(r.duraklar.map((d) => d.id), ['K06', r.adimlar[0].nereye, 'MUT']);
    assert.ok(r.diger_hastaneler.every((h) => h.maliyet >= r.maliyet));
  });

  test('riskli yol 4x4\'te ×1,5: K12 öğlen 4x4 → ADC 22,5; standart → ULAŞILAMAZ', async () => {
    const dort = await rota('kaynak=K12&arac=4x4&saat=12');
    assert.deepEqual([dort.sonuc, dort.maliyet, dort.toplam_km, dort.yollar], ['ADC', 22.5, 15, ['Y27']]);
    assert.equal(dort.adimlar[0].carpan, 1.5);
    const std = await rota('kaynak=K12&arac=standart&saat=12');
    assert.deepEqual([std.ulasilabilir, std.sonuc, std.hedef, std.maliyet], [false, 'ULAŞILAMAZ', null, null]);
    assert.deepEqual(std.engelleyen_yollar.map((y) => `${y.id}:${y.durum}`), ['Y26:riskli', 'Y27:riskli']);
  });

  test('ULAŞILAMAZ 200 döner: K03 4x4 07 → kapalı Y09, Y10, Y12 ayırıyor', async () => {
    const c = await istek('GET', '/api/rota?kaynak=K03&arac=ambulans&saat=07');
    assert.equal(c.durum, 200);
    assert.equal(c.govde.arac, '4x4'); // ambulans = 4x4
    assert.equal(c.govde.sonuc, 'ULAŞILAMAZ');
    assert.deepEqual(c.govde.yollar, []);
    assert.deepEqual(c.govde.engelleyen_yollar.map((y) => y.id), ['Y09', 'Y10', 'Y12']);
    assert.match(c.govde.mesaj, /hiçbir hastaneye ulaşamıyor/);
  });

  test('kaynak hastaneyse maliyet 0, yol yok; küçük harf id ve 4X4 kabul', async () => {
    const r = await rota('kaynak=HIZ&arac=standart&saat=3');
    assert.deepEqual([r.sonuc, r.maliyet, r.yollar, r.adimlar], ['HIZ', 0, [], []]);
    assert.equal((await rota('kaynak=k06&arac=4X4&saat=07:00')).maliyet, 17);
  });

  test('hatalar: kaynak yok 400, olmayan kaynak 404 (önce), araç/saat 400', async () => {
    hataBekle(await istek('GET', '/api/rota?arac=4x4&saat=07'), 400);
    hataBekle(await istek('GET', '/api/rota?kaynak=K99&arac=kamyon&saat=99'), 404);
    hataBekle(await istek('GET', '/api/rota?kaynak=K06&saat=07'), 400);
    hataBekle(await istek('GET', '/api/rota?kaynak=K06&arac=kamyon&saat=07'), 400);
    hataBekle(await istek('GET', '/api/rota?kaynak=K06&arac=4x4'), 400);
    hataBekle(await istek('GET', '/api/rota?kaynak=K06&arac=4x4&saat=7:30'), 400);
  });

  test('GET /api/rota/koyler: 07 4x4 → K03 K04 K12 ulaşamaz; 12 4x4 → hepsi ulaşır', async () => {
    const sabah = await al('/api/rota/koyler?arac=4x4&saat=07');
    assert.equal(sabah.koyler.length, 16);
    assert.deepEqual(sabah.koyler.filter((k) => !k.ulasilabilir).map((k) => k.koy.id), ['K03', 'K04', 'K12']);
    assert.deepEqual(sabah.ozet, { koy_sayisi: 16, ulasilabilir: 13, ulasilamaz: 3, ulasilamayan_nufus: 425 });
    const k06 = sabah.koyler.find((k) => k.koy.id === 'K06');
    assert.deepEqual([k06.sonuc, k06.maliyet, k06.yollar], ['MUT', 17, ['Y18', 'Y17']]);
    assert.equal((await al('/api/rota/koyler?arac=4x4&saat=12')).ozet.ulasilamaz, 0);
    hataBekle(await istek('GET', '/api/rota/koyler?saat=07'), 400);
  });
});

// =====================================================================
describe('İçe aktarma: hava.json veritabanına (idempotent)', () => {
  test('taze veritabanında 168 kayıt; tekrar ve reset yine 168', () => {
    const ayri = dbAc(join(klasor, 'ayri.db'));
    assert.deepEqual(iceAktar(ayri), { yerlesim: 23, yol: 30 });
    iceAktar(ayri);
    assert.equal(havaSayisi(ayri), 168);
    iceAktar(ayri, { reset: true });
    assert.equal(havaSayisi(ayri), 168);
    // Modül 1'den kalma veritabanı: yerleşimler dolu, hava boş → sadece hava yüklenir
    ayri.exec('DELETE FROM hava');
    assert.deepEqual(bossaIceAktar(ayri), { hava: 168 });
    assert.equal(bossaIceAktar(ayri), null);
    ayri.close();
  });

  test('bozuk hava.json → hata ve HİÇBİR şey yazılmaz', () => {
    const veri = join(klasor, 'bozuk-veri');
    mkdirSync(veri);
    for (const d of ['yerlesimler.json', 'yollar.json']) copyFileSync(join(VERI, d), join(veri, d));
    writeFileSync(join(veri, 'hava.json'), JSON.stringify([{ ilce: 'Hizan', zaman: 'dün', kar_cm: 1 }]));
    const ayri = dbAc(join(klasor, 'bozuk.db'));
    assert.throws(() => iceAktar(ayri, { klasor: veri }), /zaman/);
    assert.equal(ayri.prepare('SELECT COUNT(*) AS n FROM yollar').get().n, 0);
    ayri.close();
  });
});

// =====================================================================
describe('İstatistik ve CSV', () => {
  test('GET /api/istatistik: 30 yol / 482 km; ?saat=07 ulaşılamayan köyler', async () => {
    const g = await al('/api/istatistik');
    assert.deepEqual(g.yollar.toplam, { sayi: 30, km: 482 });
    assert.deepEqual(g.yollar.durum.kapali, { sayi: 1, km: 14 });
    assert.deepEqual([g.yerlesimler.merkez_sayisi, g.yerlesimler.koy_sayisi], [7, 16]);
    assert.deepEqual(g.hava, { kayit_sayisi: 168, ilce_sayisi: 7 });
    assert.equal(g.saat, null);
    const s = await al('/api/istatistik?saat=07');
    assert.deepEqual(s.saat.ulasilamayan['4x4'].map((k) => k.id), ['K03', 'K04', 'K12']);
    assert.equal(s.saat.durum.kapali.sayi, 7);
    hataBekle(await istek('GET', '/api/istatistik?saat=x'), 400);
  });

  test('yollar.csv: saat yoksa M1 sütunları; ?saat=03 risk sütunları eklenir', async () => {
    const csv = async (yol) => (await (await fetch(taban + yol)).text()).replace(/^\uFEFF/, '').split('\r\n');
    const duz = await csv('/api/yollar.csv?durum=kapali');
    assert.equal(duz[0], 'id,baslangic,baslangic_ad,bitis,bitis_ad,uzunluk_km,tip,en_yuksek_rakim_m,hava_bolgesi,durum');
    const riskli = await csv('/api/yollar.csv?saat=03');
    assert.match(riskli[0], /,durum,saat,skor,hesaplanan_durum,etkin_durum$/);
    assert.match(riskli.find((s) => s.startsWith('Y29,')), /,acik,03:00,7,kapali,kapali$/); // S4 gece +1
    hataBekle(await istek('GET', '/api/yollar.csv?saat=99'), 400);
  });
});

// =====================================================================
describe('S4 Valilik kararı — kabul sorguları (4x4 ambulans; /api/rota = /ic/rota)', () => {
  const icRota = async (g) => (await fetch(`${taban}/ic/rota`, { method: 'POST', headers: ANAHTAR, body: JSON.stringify(g) })).json();
  for (const [kaynak, saat, hedef, maliyet, yollar] of [['K15', 5, null, null, []],
    ['K15', 6, 'GUR', 19.5, ['Y29', 'Y28']], ['K10', 1, 'AHL', 30, ['Y24', 'Y23']], ['K12', 23, 'ADC', 25, ['Y26', 'Y25']]]) {
    test(`${kaynak} ${saat}:00 → ${hedef ?? 'ULAŞILAMAZ'} ${maliyet ?? ''}`, async () => { // + ajanın /ic/rota'sı
      const r = await al(`/api/rota?kaynak=${kaynak}&arac=ambulans&saat=${saat}`);
      assert.deepEqual([r.sonuc, r.hedef?.id ?? null, r.maliyet, r.yollar], [hedef ?? 'ULAŞILAMAZ', hedef, maliyet, yollar]);
      const ic = await icRota({ kaynak, arac: '4x4', saat });
      assert.deepEqual([ic.sonuc, ic.maliyet, ic.yollar], [r.sonuc, r.maliyet, r.yollar]);
      const gv = [...ic.gerekce_verisi.rota_yollari, ...ic.gerekce_verisi.engeller]; // gece saatinde gece satırı var
      assert.equal(gv.some((y) => y.gerekceler.some((s) => s.startsWith('gece 22:00–06:00'))), saat !== 6);
    });
  }
  test('Y22 12:00 → skor 5, kapali (toprak +2, kar +1, rakım +1, çamur +1; gece yok)', async () => {
    const y = await al('/api/yollar/Y22/risk?saat=12');
    assert.deepEqual([y.skor, y.durum, y.bilesenler, y.gerekceler.at(-1)],
      [5, 'kapali', { tip: 2, kar: 1, ruzgar: 0, rakim: 1, buzlanma: 0, gece: 0, camur: 1 }, 'çamur 3 °C (toprak yol) +1']);
  });
});

// =====================================================================
describe('Durum değiştirince risk ve rota anında değişir (en sonda)', () => {
  const neden = { kim: 'M2 Test', gerekce: 'Çığ, "acil" kapatma' };

  test('Y21 elle kapali → K09 standart artık Y21 kullanmaz; geri açınca 9 km', async () => {
    assert.equal((await istek('PATCH', '/api/yollar/Y21', { durum: 'kapali', ...neden })).durum, 200);
    const y21 = await al('/api/yollar/Y21/risk?saat=07');
    assert.deepEqual([y21.hesaplanan_durum, y21.durum], ['acik', 'kapali']);
    const r = await al('/api/rota?kaynak=K09&arac=standart&saat=07');
    assert.ok(!r.yollar.includes('Y21'));
    await istek('PATCH', '/api/yollar/Y21', { durum: 'acik', ...neden });
    assert.equal((await al('/api/rota?kaynak=K09&arac=standart&saat=07')).maliyet, 9);
  });

  test('geçmiş filtreleri ve gecmis.csv tırnaklama', async () => {
    assert.equal((await al('/api/gecmis?kim=M2')).length, 2);
    assert.deepEqual((await al('/api/gecmis?yol=Y21')).map((g) => g.yeni_durum), ['acik', 'kapali']);
    assert.equal((await al('/api/gecmis?limit=1')).length, 1);
    hataBekle(await istek('GET', '/api/gecmis?yol=Y99'), 404);
    hataBekle(await istek('GET', '/api/gecmis?limit=0'), 400);
    const metin = await (await fetch(`${taban}/api/gecmis.csv?yol=Y21`)).text();
    assert.ok(metin.includes('"Çığ, ""acil"" kapatma"'));
  });

  test('toplu durum: tek transaction, Türkçe bölge adı, 404 önce, geri alınır', async () => {
    const yol = '/api/yollar/toplu-durum';
    const once = gecmisSayisi();
    const c = await istek('POST', yol, { filtre: { hava_bolgesi: 'hizan', tip: 'stabilize' }, durum: 'riskli', ...neden });
    assert.deepEqual(c.govde.degisenler.map((d) => d.yol_id), ['Y09', 'Y11']);
    assert.equal(gecmisSayisi(), once + 2);
    assert.equal(yolGetir(db, 'Y11').durum, 'riskli');
    hataBekle(await istek('POST', yol, { filtre: { yollar: ['Y99'] }, durum: 'bozuk' }), 404);
    hataBekle(await istek('POST', yol, { filtre: { hava_bolgesi: 'Van' }, durum: 'acik', ...neden }), 404);
    hataBekle(await istek('POST', yol, { filtre: {}, durum: 'acik', ...neden }), 400);
    assert.equal(gecmisSayisi(), once + 2);
    const geri = await istek('POST', yol, { filtre: { yollar: ['Y09', 'Y11'] }, durum: 'acik', ...neden });
    assert.equal(geri.govde.degisen_sayisi, 2);
  });
});

// Bağımsız denetimde bulunan açıklar (Modül 3 iç uçları ve vekili dahil): gerileme testleri
describe('Sağlamlık: denetim bulguları', () => {
  const ic = async (yol, govde, basliklar = ANAHTAR) => {
    const c = await fetch(taban + yol, { method: 'POST', headers: basliklar, body: JSON.stringify(govde) });
    return { durum: c.status, govde: await c.json() };
  };

  test('nesne prototipindeki adlar araç sayılmaz: 500 değil 400', async () => {
    for (const arac of ['__proto__', 'constructor', 'toString']) {
      hataBekle(await istek('GET', `/api/rota?kaynak=K06&saat=10&arac=${arac}`), 400);
      hataBekle(await ic('/ic/rota', { kaynak: 'K06', saat: 10, arac }), 400);
    }
  });

  test('gövdedeki hava: fiziksel olmayan değer 400; eşleşen kayıt yoksa hava_kullanildi false', async () => {
    const kayit = { ilce: 'Mutki', kar_cm: 10, ruzgar_kmh: 10, sicaklik_c: -2 };
    for (const bozuk of [{ kar_cm: -1 }, { ruzgar_kmh: -5 }, { sicaklik_c: 99 }, { sicaklik_c: -61 }]) {
      hataBekle(await ic('/ic/risk', { saat: 10, hava: [{ ...kayit, ...bozuk }] }), 400);
    }
    const baskaSaat = await ic('/ic/risk', { saat: 10, hava: [{ ...kayit, saat: 9 }] });
    assert.equal(baskaSaat.durum, 200);
    assert.equal(baskaSaat.govde.hava_kullanildi, false); // saat 9 kaydı saat 10 hesabına katılmaz
    assert.equal((await ic('/ic/risk', { saat: 10, hava: [] })).govde.hava_kullanildi, false);
    assert.equal((await ic('/ic/risk', { saat: 10, hava: [kayit] })).govde.hava_kullanildi, true);
  });

  test('hava kesintisi düğmesi yalnız JSON içerik türüyle çalışır (başka siteden basit istek açamaz)', async () => {
    const duz = await ic('/api/ajan/ariza', { hava: true }, { 'Content-Type': 'text/plain' });
    hataBekle(duz, 415);
    assert.equal((await al('/api/ajan/ariza')).hava, false);
  });

  test('vekil, ajanın yönlendirmesini izlemez ve dev cevabı geçirmez (anahtar başka adrese gitmez)', async () => {
    let hedefeGelen = 0;
    const kotuAjan = createServer((req, res) => {
      if (req.url === '/hedef') { hedefeGelen += 1; res.end('{}'); return; }
      if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ x: 'a'.repeat(3 * 1024 * 1024) })); return; }
      res.writeHead(302, { Location: '/hedef' }); res.end();
    });
    await new Promise((coz) => kotuAjan.listen(0, '127.0.0.1', coz));
    const ikinci = sunucuOlustur(db, { ajanUrl: `http://127.0.0.1:${kotuAjan.address().port}` });
    await new Promise((coz) => ikinci.listen(0, '127.0.0.1', coz));
    try {
      const kok = `http://127.0.0.1:${ikinci.address().port}`;
      const sor = await fetch(kok + '/api/ajan/sor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"soru":"x"}' });
      assert.equal(sor.status, 502);
      assert.equal(hedefeGelen, 0);
      assert.equal((await fetch(kok + '/api/ajan/durum')).status, 502);
    } finally {
      await new Promise((coz) => ikinci.close(coz));
      await new Promise((coz) => kotuAjan.close(coz));
    }
  });
});
