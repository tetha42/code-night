// =====================================================================
// Kış Kalkanı — S1 "Fırtına uyarısı" testleri (kapatma listesi + izole köyler)
// Çalıştırma:  node --test backend/test/   (veya npm test)
// Kendi geçici veritabanını ve rastgele portunu kullanır; gerçek DB'ye dokunmaz.
//
// Doğrulanmış cevap (görev metnindeki kurala göre, hava yok):
//   kapatılan: Y08 Y11 Y14 Y19 Y20 Y22 Y27 (+ Y12 zaten kapalı)
//   izole: K03 (180), K04 (95), K05 (520), K08 (120) → toplam 915
// =====================================================================
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dbAc, bossaIceAktar, iceAktar, yolGetir, yolListele } from '../db.js';
import { sunucuOlustur } from '../server.js';
import { HttpHata } from '../http-ortak.js';
import { kapatmaListesiCoz, kapatmaUygula, izoleAnaliz } from '../kapatma.js';
import { izoleKoyIdleri, enYakinHastane } from '../graf.js';

const KOK = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const S1_DOSYA = join(KOK, 'data', 'S1_kapatma_listesi.json');
const S1 = JSON.parse(readFileSync(S1_DOSYA, 'utf8'));
const S1_YOLLAR = ['Y08', 'Y11', 'Y14', 'Y19', 'Y20', 'Y22', 'Y27'];
const S1_IZOLE = ['K03', 'K04', 'K05', 'K08'];

let klasor;
let db;
let sunucu;
let taban;

before(async () => {
  klasor = mkdtempSync(join(tmpdir(), 'kiskalkani-s1-'));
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

// İstek at → { durum, govde }. hamGovde verilirse olduğu gibi gönderilir.
async function istek(yontem, yol, govde, hamGovde) {
  const secenekler = { method: yontem, headers: { 'Content-Type': 'application/json' } };
  if (hamGovde !== undefined) secenekler.body = hamGovde;
  else if (govde !== undefined) secenekler.body = JSON.stringify(govde);
  const cevap = await fetch(taban + yol, secenekler);
  return { durum: cevap.status, govde: await cevap.json() };
}

function hataBekle(cevap, kod) {
  assert.equal(cevap.durum, kod);
  assert.equal(cevap.govde.hata.kod, kod);
  assert.ok(cevap.govde.hata.mesaj.length > 0);
}

// Veritabanının "parmak izi": tüm yol durumları + geçmiş satır sayısı
function durumOzeti(vt = db) {
  const yollar = vt.prepare('SELECT id, durum FROM yollar ORDER BY id').all()
    .map((s) => `${s.id}:${s.durum}`).join(',');
  const { n } = vt.prepare('SELECT COUNT(*) AS n FROM durum_gecmisi').get();
  return { yollar, gecmis: n };
}

const idler = (liste) => liste.map((k) => k.id);

// =====================================================================
describe('Saf hesap: liste çözme ve BFS', () => {
  test('resmi dosya biçimi: id, kaynak, not, yayın zamanı', () => {
    const l = kapatmaListesiCoz(S1);
    assert.deepEqual(l.idler, S1_YOLLAR);
    assert.match(l.kaynak, /AKOM/);
    assert.equal(l.yayin_zamani, '2027-01-15T21:30');
    assert.ok(l.not.length > 0);
  });

  test('çıplak dizi, nesne dizisi, küçük harf ve tekrarlar', () => {
    assert.deepEqual(kapatmaListesiCoz(['Y01', ' y02 ', 'Y01']).idler, ['Y01', 'Y02']);
    assert.deepEqual(kapatmaListesiCoz([{ id: 'Y03' }, { yol_id: 'Y04' }]).idler, ['Y03', 'Y04']);
    assert.deepEqual(kapatmaListesiCoz({ yollar: ['Y05'] }).idler, ['Y05']);
  });

  test('boş / bozuk liste → 400 (HttpHata)', () => {
    for (const bozuk of [[], { kapatilan_yollar: [] }, {}, 'Y01', null, [42], [{ ad: 'x' }], ['']]) {
      assert.throws(() => kapatmaListesiCoz(bozuk),
        (h) => h instanceof HttpHata && h.kod === 400, JSON.stringify(bozuk));
    }
  });

  test('BFS: riskli geçilir, kapali geçilmez, ac/kapat benzetimi', () => {
    const yerlesimler = [
      { id: 'H', tur: 'merkez', hastane: true },
      { id: 'A', tur: 'koy', hastane: false },
      { id: 'B', tur: 'koy', hastane: false },
    ];
    const yollar = [
      { id: 'R1', baslangic: 'H', bitis: 'A', durum: 'riskli' },
      { id: 'R2', baslangic: 'A', bitis: 'B', durum: 'kapali' },
    ];
    assert.deepEqual(izoleKoyIdleri(yerlesimler, yollar), ['B']);
    assert.deepEqual(izoleKoyIdleri(yerlesimler, yollar, { ac: new Set(['R2']) }), []);
    assert.deepEqual(izoleKoyIdleri(yerlesimler, yollar, { kapat: new Set(['R1']) }), ['A', 'B']);
  });

  test('ilçe merkezi hastane bayrağı olmasa da hastane sayılır', () => {
    const yerlesimler = [
      { id: 'M', tur: 'merkez', hastane: false },
      { id: 'K', tur: 'koy', hastane: false },
    ];
    const yollar = [{ id: 'R', baslangic: 'M', bitis: 'K', durum: 'acik' }];
    assert.deepEqual(izoleKoyIdleri(yerlesimler, yollar), []);
  });
});

// =====================================================================
describe('GET /api/analiz/izole-koyler (tohum veri)', () => {
  test('başlangıçta izole köy yok (Y12 kapalı ama K16 başka yoldan ulaşır)', async () => {
    const c = await istek('GET', '/api/analiz/izole-koyler');
    assert.equal(c.durum, 200);
    assert.equal(c.govde.esas, 'kayitli_durum');
    assert.equal(c.govde.koy_sayisi, 0);
    assert.equal(c.govde.toplam_nufus, 0);
    assert.deepEqual(c.govde.koyler, []);
  });

  test('?kapat=Y14,Y15 → K02 + K16, toplam 400, veritabanı değişmez', async () => {
    const once = durumOzeti();
    const c = await istek('GET', '/api/analiz/izole-koyler?kapat=Y14,Y15');
    assert.equal(c.durum, 200);
    assert.equal(c.govde.yazildi, false);
    assert.deepEqual(idler(c.govde.koyler), ['K02', 'K16']);
    assert.equal(c.govde.toplam_nufus, 400);
    assert.deepEqual(c.govde.yeni_izole, ['K02', 'K16']);
    assert.deepEqual(c.govde.gruplar, [
      { koyler: ['K02', 'K16'], nufus: 400, sinir_yollari: ['Y12', 'Y14', 'Y15'] },
    ]);
    assert.deepEqual(durumOzeti(), once);
    assert.equal(yolGetir(db, 'Y14').durum, 'acik');
  });

  test('küçük harf kabul; tek yol kapanınca riskli Y16 hâlâ geçilir', async () => {
    const c = await istek('GET', '/api/analiz/izole-koyler?kapat=y14');
    assert.equal(c.durum, 200);
    assert.deepEqual(c.govde.kapat, ['Y14']);
    assert.equal(c.govde.koy_sayisi, 0);
  });

  test('bilinmeyen id → 400; aynı yol hem kapat hem ac → 400', async () => {
    hataBekle(await istek('GET', '/api/analiz/izole-koyler?kapat=Y14,Y99'), 400);
    hataBekle(await istek('GET', '/api/analiz/izole-koyler?ac=YXX'), 400);
    hataBekle(await istek('GET', '/api/analiz/izole-koyler?kapat=Y14&ac=Y14'), 400);
  });

  test('S1 listesi benzetim olarak verilirse 915 çıkar, hiçbir şey yazılmaz', async () => {
    const once = durumOzeti();
    const c = await istek('GET', `/api/analiz/izole-koyler?kapat=${S1_YOLLAR.join(',')}`);
    assert.deepEqual(idler(c.govde.koyler), S1_IZOLE);
    assert.equal(c.govde.toplam_nufus, 915);
    assert.deepEqual(durumOzeti(), once);
  });
});

// =====================================================================
describe('POST /api/kapatma/ice-aktar (ya hep ya hiç)', () => {
  test('bilinmeyen id → 400, bilinmeyenler listelenir, HİÇBİR yol değişmez', async () => {
    const once = durumOzeti();
    const c = await istek('POST', '/api/kapatma/ice-aktar',
      { ...S1, kapatilan_yollar: [...S1.kapatilan_yollar, 'Y99', 'Z1'] });
    hataBekle(c, 400);
    assert.deepEqual(c.govde.hata.ayrintilar.bilinmeyen_yollar, ['Y99', 'Z1']);
    assert.deepEqual(durumOzeti(), once);
  });

  test('boş liste, bozuk JSON, geçersiz kim → 400 ve değişiklik yok', async () => {
    const once = durumOzeti();
    hataBekle(await istek('POST', '/api/kapatma/ice-aktar', { kapatilan_yollar: [] }), 400);
    hataBekle(await istek('POST', '/api/kapatma/ice-aktar', undefined, '{bozuk'), 400);
    hataBekle(await istek('POST', '/api/kapatma/ice-aktar', undefined, ''), 400);
    hataBekle(await istek('POST', '/api/kapatma/ice-aktar', { ...S1, kim: '  ' }), 400);
    hataBekle(await istek('POST', '/api/kapatma/ice-aktar', { ...S1, gerekce: 5 }), 400);
    assert.deepEqual(durumOzeti(), once);
  });

  test('gerçek S1 dosyası → 7 yol kapanır, izole K03 K04 K05 K08 = 915', async () => {
    const c = await istek('POST', '/api/kapatma/ice-aktar', undefined,
      readFileSync(S1_DOSYA, 'utf8'));
    assert.equal(c.durum, 200);
    assert.deepEqual(c.govde.kapatilan, S1_YOLLAR);
    assert.deepEqual(c.govde.zaten_kapali, []);
    assert.equal(c.govde.gecmis_kayitlari, 7);
    assert.deepEqual(idler(c.govde.izole.koyler), S1_IZOLE);
    assert.deepEqual(c.govde.izole.koyler.map((k) => k.nufus), [180, 95, 520, 120]);
    assert.equal(c.govde.izole.toplam_nufus, 915);
    assert.equal(c.govde.izole.koy_sayisi, 4);
    // Y27 elle "riskli" idi → eski durum doğru yazılmalı
    assert.equal(c.govde.degisenler.find((d) => d.yol_id === 'Y27').eski_durum, 'riskli');
  });

  test('7 geçmiş satırı: kim, ne zaman, eski → yeni, gerekçe', async () => {
    const c = await istek('GET', '/api/gecmis');
    assert.equal(c.govde.length, 7);
    assert.deepEqual(c.govde.map((g) => g.yol_id).sort(), S1_YOLLAR);
    for (const g of c.govde) {
      assert.equal(g.kim, S1.kaynak);
      assert.match(g.ne_zaman, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      assert.equal(g.yeni_durum, 'kapali');
      assert.ok(['acik', 'riskli'].includes(g.eski_durum));
      assert.match(g.gerekce, /2027\/03/);
      assert.match(g.gerekce, /2027-01-15T21:30/);
    }
  });

  test('Y12 zaten kapalıydı ve kapalı kalır; toplam 8 kapalı yol', async () => {
    assert.equal(yolGetir(db, 'Y12').durum, 'kapali');
    const c = await istek('GET', '/api/yollar?durum=kapali');
    assert.deepEqual(c.govde.map((y) => y.id), ['Y08', 'Y11', 'Y12', 'Y14', 'Y19', 'Y20', 'Y22', 'Y27']);
    assert.equal((await istek('GET', '/api/yollar/Y12/gecmis')).govde.length, 0);
  });

  test('güncel analiz uç noktası aynı sonucu ve grupları verir', async () => {
    const c = await istek('GET', '/api/analiz/izole-koyler');
    assert.deepEqual(idler(c.govde.koyler), S1_IZOLE);
    assert.equal(c.govde.toplam_nufus, 915);
    assert.deepEqual(c.govde.gruplar, [
      { koyler: ['K03', 'K04', 'K05'], nufus: 795, sinir_yollari: ['Y08', 'Y11', 'Y12'] },
      { koyler: ['K08'], nufus: 120, sinir_yollari: ['Y19', 'Y20'] },
    ]);
  });

  // Kayıtlı durumla (hava yok) resmi rota fonksiyonu: 4x4 riskli yolu kullanır
  test('riskli yollar geçilebilir: K16 → M (Y16+Y15), K12 → ADC, K10 → AHL', () => {
    const beklenen = { K16: ['M', ['Y16', 'Y15']], K12: ['ADC', ['Y26', 'Y25']], K10: ['AHL', ['Y24', 'Y23']] };
    const hastaneler = ['ADC', 'AHL', 'GUR', 'HIZ', 'M', 'MUT', 'TAT'];
    for (const [koy, [hastane, yollar]] of Object.entries(beklenen)) {
      const r = enYakinHastane({ kaynak: koy, arac: '4x4', yollar: yolListele(db), hastaneler });
      assert.equal(r.ulasilabilir, true, koy);
      assert.equal(r.hedef, hastane, koy);
      assert.deepEqual(r.yollar, yollar, koy);
    }
  });

  test('?ac=Y08 benzetimi: K03 K04 K05 kurtulur, sadece K08 (120) kalır', async () => {
    const c = await istek('GET', '/api/analiz/izole-koyler?ac=Y08');
    assert.deepEqual(idler(c.govde.koyler), ['K08']);
    assert.equal(c.govde.toplam_nufus, 120);
    assert.deepEqual(c.govde.kurtulan, ['K03', 'K04', 'K05']);
    assert.equal(yolGetir(db, 'Y08').durum, 'kapali');
  });

  test('aynı listeyi tekrar aktarmak hiçbir şeyi değiştirmez', async () => {
    const once = durumOzeti();
    const c = await istek('POST', '/api/kapatma/ice-aktar', S1);
    assert.equal(c.durum, 200);
    assert.deepEqual(c.govde.kapatilan, []);
    assert.deepEqual(c.govde.zaten_kapali, S1_YOLLAR);
    assert.equal(c.govde.gecmis_kayitlari, 0);
    assert.equal(c.govde.izole.toplam_nufus, 915);
    assert.deepEqual(durumOzeti(), once);
  });
});

// =====================================================================
describe('kapatmaUygula (ayrı bellek içi veritabanı)', () => {
  test('çıplak dizi + elle kim/gerekçe; zaten kapalı Y12 atlanır', () => {
    const vt = dbAc(':memory:');
    try {
      iceAktar(vt);
      const sonuc = kapatmaUygula(vt, kapatmaListesiCoz(['y12', { id: 'Y01' }]),
        { kim: 'Test Ekibi', gerekce: 'Deneme' });
      assert.deepEqual(sonuc.kapatilan, ['Y01']);
      assert.deepEqual(sonuc.zaten_kapali, ['Y12']);
      assert.equal(sonuc.kim, 'Test Ekibi');
      const satir = vt.prepare('SELECT * FROM durum_gecmisi').all();
      assert.equal(satir.length, 1);
      assert.equal(satir[0].gerekce, 'Deneme');
      // kaynak yoksa varsayılan kim "AKOM"
      assert.equal(kapatmaUygula(vt, kapatmaListesiCoz(['Y02'])).kim, 'AKOM');
      assert.equal(izoleAnaliz(vt).koy_sayisi, 0);
    } finally {
      vt.close();
    }
  });
});

// =====================================================================
describe('Komut satırı: npm run s1 / --kuru / db.js --kapatma', () => {
  const calistir = (dosya, argumanlar, dbYolu) => spawnSync(process.execPath,
    [join(KOK, 'backend', dosya), ...argumanlar],
    { cwd: KOK, env: { ...process.env, DB_PATH: dbYolu }, encoding: 'utf8' });

  test('--kuru yazmaz; normal çalıştırma yazar; ikinci çalıştırma atlar', () => {
    const dbYolu = join(klasor, 'cli.db');
    const kuru = calistir('kapatma.js', [S1_DOSYA, '--kuru'], dbYolu);
    assert.equal(kuru.status, 0, kuru.stderr);
    assert.match(kuru.stdout, /KURU/);
    assert.match(kuru.stdout, /TOPLAM NÜFUS: 915/);
    const vt = dbAc(dbYolu);
    assert.equal(durumOzeti(vt).gecmis, 0);
    vt.close();

    const gercek = calistir('kapatma.js', [S1_DOSYA], dbYolu);
    assert.equal(gercek.status, 0, gercek.stderr);
    assert.match(gercek.stdout, /Geçmişe yazılan kayıt: 7/);
    assert.match(gercek.stdout, /K05 Dereboyu/);
    assert.match(gercek.stdout, /TOPLAM NÜFUS: 915/);

    const tekrar = calistir('db.js', ['--kapatma', S1_DOSYA], dbYolu);
    assert.equal(tekrar.status, 0, tekrar.stderr);
    assert.match(tekrar.stdout, /Geçmişe yazılan kayıt: 0/);
    assert.match(tekrar.stdout, /TOPLAM NÜFUS: 915/);
  });

  test('bilinmeyen yol içeren dosya → çıkış kodu 1, hiçbir şey yazılmaz', () => {
    const dbYolu = join(klasor, 'cli-hata.db');
    const dosya = join(klasor, 'bozuk.json');
    writeFileSync(dosya, JSON.stringify({ kapatilan_yollar: ['Y08', 'Y99'] }));
    const c = calistir('kapatma.js', [dosya], dbYolu);
    assert.equal(c.status, 1);
    assert.match(c.stderr, /Y99/);
    const vt = dbAc(dbYolu);
    assert.equal(durumOzeti(vt).gecmis, 0);
    assert.equal(yolGetir(vt, 'Y08').durum, 'acik');
    vt.close();
  });
});
