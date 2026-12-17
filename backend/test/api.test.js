// =====================================================================
// Kış Kalkanı — API testleri (node:test, bağımlılık yok)
// Çalıştırma:  node --test backend/test/     (veya npm test)
// Her test koşusu geçici bir veritabanı ve rastgele bir port kullanır;
// gerçek backend/data/kiskalkani.db dosyasına dokunulmaz.
// =====================================================================
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dbAc, iceAktar, bossaIceAktar } from '../db.js';
import { sunucuOlustur } from '../server.js';

let klasor; // geçici klasör
let dbYolu; // geçici veritabanı dosyası
let db;
let sunucu;
let taban; // ör. http://127.0.0.1:54321

before(async () => {
  klasor = mkdtempSync(join(tmpdir(), 'kiskalkani-test-'));
  dbYolu = join(klasor, 'test.db');
  db = dbAc(dbYolu);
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

// Kısa yardımcı: istek at, {durum, govde, basliklar} dön
async function istek(yontem, yol, govde, hamGovde) {
  const secenekler = { method: yontem, headers: {} };
  if (hamGovde !== undefined) {
    secenekler.body = hamGovde;
    secenekler.headers['Content-Type'] = 'application/json';
  } else if (govde !== undefined) {
    secenekler.body = JSON.stringify(govde);
    secenekler.headers['Content-Type'] = 'application/json';
  }
  const cevap = await fetch(taban + yol, secenekler);
  const metin = await cevap.text();
  let veri = metin;
  try { veri = JSON.parse(metin); } catch { /* JSON değilse metin kalır */ }
  return { durum: cevap.status, govde: veri, basliklar: cevap.headers };
}

// Hata gövdesi sözleşmesi: {hata: {kod, mesaj}}
function hataBekle(cevap, kod) {
  assert.equal(cevap.durum, kod);
  assert.equal(cevap.govde.hata.kod, kod);
  assert.equal(typeof cevap.govde.hata.mesaj, 'string');
  assert.ok(cevap.govde.hata.mesaj.length > 0);
}

const gecerliGovde = (durum) => ({ durum, kim: 'Test Operatörü', gerekce: 'Test gerekçesi' });

describe('Sağlık ve meta', () => {
  test('GET /api/health → {ok:true}', async () => {
    const c = await istek('GET', '/api/health');
    assert.equal(c.durum, 200);
    assert.deepEqual(c.govde, { ok: true });
    assert.match(c.basliklar.get('content-type'), /application\/json/);
    assert.equal(c.basliklar.get('access-control-allow-origin'), '*');
  });

  test('GET /api/meta → farklı değerler', async () => {
    const { durum, govde } = await istek('GET', '/api/meta');
    assert.equal(durum, 200);
    assert.equal(govde.ilceler.length, 7);
    assert.ok(govde.ilceler.includes('Güroymak'));
    assert.deepEqual(govde.durumlar, ['acik', 'riskli', 'kapali']);
    assert.deepEqual(govde.tipler, ['asfalt', 'stabilize', 'toprak']);
    assert.equal(govde.hava_bolgeleri.length, 7);
  });
});

describe('Yerleşimler (ister 1.2, 1.6)', () => {
  test('liste: 23 kayıt, alan tipleri doğru', async () => {
    const { durum, govde } = await istek('GET', '/api/yerlesimler');
    assert.equal(durum, 200);
    assert.equal(govde.length, 23);
    const merkez = govde.find((y) => y.id === 'M');
    assert.equal(merkez.tur, 'merkez');
    assert.equal(merkez.hastane, true);
    assert.equal(merkez.nufus, null);
    const koy = govde.find((y) => y.id === 'K01');
    assert.equal(koy.tur, 'koy');
    assert.equal(koy.hastane, false);
    assert.equal(koy.nufus, 410);
    for (const alan of ['id', 'ad', 'ilce', 'tur', 'rakim_m', 'lat', 'lon', 'hastane', 'nufus']) {
      assert.ok(alan in koy, `alan eksik: ${alan}`);
    }
  });

  test('ilçe ve tür filtresi', async () => {
    const ilce = await istek('GET', '/api/yerlesimler?ilce=Merkez');
    assert.ok(ilce.govde.length > 1);
    assert.ok(ilce.govde.every((y) => y.ilce === 'Merkez'));
    const turkceIlce = await istek('GET', `/api/yerlesimler?ilce=${encodeURIComponent('Güroymak')}`);
    assert.ok(turkceIlce.govde.length >= 1);
    const merkezler = await istek('GET', '/api/yerlesimler?tur=merkez');
    assert.equal(merkezler.govde.length, 7);
    const koyler = await istek('GET', '/api/yerlesimler?tur=koy');
    assert.equal(koyler.govde.length, 16);
    const yok = await istek('GET', '/api/yerlesimler?ilce=Yok');
    assert.deepEqual(yok.govde, []);
  });

  test('rakıma göre sıralama (artan/azalan)', async () => {
    const artan = (await istek('GET', '/api/yerlesimler?sirala=rakim')).govde;
    for (let i = 1; i < artan.length; i++) assert.ok(artan[i - 1].rakim_m <= artan[i].rakim_m);
    const azalan = (await istek('GET', '/api/yerlesimler?sirala=rakim&yon=desc')).govde;
    for (let i = 1; i < azalan.length; i++) assert.ok(azalan[i - 1].rakim_m >= azalan[i].rakim_m);
  });

  test('nüfusa göre sıralama: null olanlar her iki yönde de sonda', async () => {
    for (const yon of ['asc', 'desc']) {
      const liste = (await istek('GET', `/api/yerlesimler?sirala=nufus&yon=${yon}`)).govde;
      const dolu = liste.filter((y) => y.nufus !== null);
      assert.equal(dolu.length, 16);
      assert.ok(liste.slice(16).every((y) => y.nufus === null), `${yon}: null'lar sonda değil`);
      for (let i = 1; i < dolu.length; i++) {
        if (yon === 'asc') assert.ok(dolu[i - 1].nufus <= dolu[i].nufus);
        else assert.ok(dolu[i - 1].nufus >= dolu[i].nufus);
      }
    }
  });

  test('ada göre sıralama (Türkçe alfabe)', async () => {
    const liste = (await istek('GET', '/api/yerlesimler?sirala=ad')).govde;
    const adlar = liste.map((y) => y.ad);
    const beklenen = [...adlar].sort(new Intl.Collator('tr').compare);
    assert.deepEqual(adlar, beklenen);
  });

  test('geçersiz sirala / yon / tur → 400', async () => {
    hataBekle(await istek('GET', '/api/yerlesimler?sirala=boy'), 400);
    hataBekle(await istek('GET', '/api/yerlesimler?sirala=rakim&yon=yukari'), 400);
    hataBekle(await istek('GET', '/api/yerlesimler?tur=sehir'), 400);
  });

  test('detay: bağlı yollar ve komşular tutarlı', async () => {
    const { durum, govde } = await istek('GET', '/api/yerlesimler/M');
    assert.equal(durum, 200);
    assert.equal(govde.id, 'M');
    assert.ok(govde.bagli_yollar.length > 0);
    assert.equal(govde.bagli_yollar.length, govde.komsular.length);
    for (const yol of govde.bagli_yollar) {
      assert.ok(yol.baslangic === 'M' || yol.bitis === 'M');
      assert.notEqual(yol.komsu.id, 'M');
      assert.deepEqual(Object.keys(yol.komsu).sort(), ['ad', 'id', 'ilce', 'tur']);
      assert.ok(yol.baslangic_ad && yol.bitis_ad);
    }
    const k = govde.komsular[0];
    for (const alan of ['id', 'ad', 'ilce', 'tur', 'rakim_m', 'yol_id', 'uzunluk_km', 'durum']) {
      assert.ok(alan in k, `komşu alanı eksik: ${alan}`);
    }
    // Yolların toplamı: her yol iki ucun detayında da görünmeli
    const tum = (await istek('GET', '/api/yollar')).govde;
    const beklenen = tum.filter((y) => y.baslangic === 'M' || y.bitis === 'M').length;
    assert.equal(govde.bagli_yollar.length, beklenen);
  });

  test('olmayan yerleşim → 404', async () => {
    hataBekle(await istek('GET', '/api/yerlesimler/YOK99'), 404);
  });
});

describe('Yollar (ister 1.3)', () => {
  test('liste: 30 yol, adlarla birlikte', async () => {
    const { durum, govde } = await istek('GET', '/api/yollar');
    assert.equal(durum, 200);
    assert.equal(govde.length, 30);
    const y = govde[0];
    for (const alan of ['id', 'baslangic', 'bitis', 'baslangic_ad', 'bitis_ad', 'uzunluk_km',
      'tip', 'en_yuksek_rakim_m', 'hava_bolgesi', 'durum']) {
      assert.ok(alan in y, `alan eksik: ${alan}`);
    }
  });

  test('durum / tip / hava bölgesi filtreleri ve birleşimi', async () => {
    const tum = (await istek('GET', '/api/yollar')).govde;
    for (const durum of ['acik', 'riskli', 'kapali']) {
      const l = (await istek('GET', `/api/yollar?durum=${durum}`)).govde;
      assert.equal(l.length, tum.filter((y) => y.durum === durum).length);
      assert.ok(l.every((y) => y.durum === durum));
    }
    const toprak = (await istek('GET', '/api/yollar?tip=toprak')).govde;
    assert.ok(toprak.every((y) => y.tip === 'toprak'));
    const hava = (await istek('GET', `/api/yollar?hava_bolgesi=${encodeURIComponent('Güroymak')}`)).govde;
    assert.ok(hava.length > 0 && hava.every((y) => y.hava_bolgesi === 'Güroymak'));
    const birlesik = (await istek('GET', '/api/yollar?tip=asfalt&durum=acik')).govde;
    assert.ok(birlesik.every((y) => y.tip === 'asfalt' && y.durum === 'acik'));
  });

  test('geçersiz durum / tip filtresi → 400', async () => {
    hataBekle(await istek('GET', '/api/yollar?durum=karli'), 400);
    hataBekle(await istek('GET', '/api/yollar?tip=beton'), 400);
  });

  test('tek yol ve olmayan yol → 404', async () => {
    const c = await istek('GET', '/api/yollar/Y01');
    assert.equal(c.durum, 200);
    assert.equal(c.govde.id, 'Y01');
    hataBekle(await istek('GET', '/api/yollar/Y999'), 404);
  });
});

describe('Durum değişikliği ve geçmiş (ister 1.5, 1.7)', () => {
  test('PATCH /api/yollar/:id/durum → yol + geçmiş kaydı', async () => {
    const once = (await istek('GET', '/api/yollar/Y01')).govde;
    const yeni = once.durum === 'kapali' ? 'acik' : 'kapali';
    const c = await istek('PATCH', '/api/yollar/Y01/durum', gecerliGovde(yeni));
    assert.equal(c.durum, 200);
    assert.equal(c.govde.yol.durum, yeni);
    const k = c.govde.gecmis_kaydi;
    assert.equal(k.yol_id, 'Y01');
    assert.equal(k.eski_durum, once.durum);
    assert.equal(k.yeni_durum, yeni);
    assert.equal(k.kim, 'Test Operatörü');
    assert.equal(k.gerekce, 'Test gerekçesi');
    assert.match(k.ne_zaman, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    assert.equal((await istek('GET', '/api/yollar/Y01')).govde.durum, yeni);
  });

  test('PATCH /api/yollar/:id ve PUT varyantları da çalışır', async () => {
    let c = await istek('PATCH', '/api/yollar/Y02', gecerliGovde('riskli'));
    assert.equal(c.durum, 200);
    c = await istek('PUT', '/api/yollar/Y02/durum', gecerliGovde('kapali'));
    assert.equal(c.durum, 200);
    c = await istek('PUT', '/api/yollar/Y02', gecerliGovde('acik'));
    assert.equal(c.durum, 200);
    assert.equal(c.govde.gecmis_kaydi.eski_durum, 'kapali');
  });

  test('olmayan yol → 404 (gövde bozuk olsa bile önce 404)', async () => {
    hataBekle(await istek('PATCH', '/api/yollar/Y999/durum', gecerliGovde('acik')), 404);
    hataBekle(await istek('PATCH', '/api/yollar/Y999/durum', undefined, '{bozuk'), 404);
    hataBekle(await istek('PATCH', '/api/yollar/Y999', { durum: 'uçuk' }), 404);
  });

  test('geçersiz gövdeler → 400 ve geçmişe yazılmaz', async () => {
    const onceki = (await istek('GET', '/api/yollar/Y03/gecmis')).govde.length;
    const durum = (await istek('GET', '/api/yollar/Y03')).govde.durum;
    const baska = durum === 'acik' ? 'riskli' : 'acik';
    hataBekle(await istek('PATCH', '/api/yollar/Y03/durum', gecerliGovde('karli')), 400);
    hataBekle(await istek('PATCH', '/api/yollar/Y03/durum', { durum: baska, gerekce: 'x' }), 400);
    hataBekle(await istek('PATCH', '/api/yollar/Y03/durum', { durum: baska, kim: 'x' }), 400);
    hataBekle(await istek('PATCH', '/api/yollar/Y03/durum',
      { durum: baska, kim: '   ', gerekce: 'x' }), 400);
    hataBekle(await istek('PATCH', '/api/yollar/Y03/durum',
      { durum: baska, kim: 5, gerekce: 'x' }), 400);
    hataBekle(await istek('PATCH', '/api/yollar/Y03/durum', undefined, '{bozuk json'), 400);
    hataBekle(await istek('PATCH', '/api/yollar/Y03/durum', undefined, '[1,2]'), 400);
    hataBekle(await istek('PATCH', '/api/yollar/Y03/durum'), 400); // gövde yok
    // Aynı duruma geçiş anlamsız → 400
    const ayni = await istek('PATCH', '/api/yollar/Y03/durum', gecerliGovde(durum));
    hataBekle(ayni, 400);
    assert.match(ayni.govde.hata.mesaj, /zaten/);
    const sonraki = (await istek('GET', '/api/yollar/Y03/gecmis')).govde.length;
    assert.equal(sonraki, onceki);
    assert.equal((await istek('GET', '/api/yollar/Y03')).govde.durum, durum);
  });

  test('yol geçmişi en yeni üstte; olmayan yol → 404', async () => {
    const g = (await istek('GET', '/api/yollar/Y02/gecmis')).govde;
    assert.equal(g.length, 3);
    assert.deepEqual(g.map((k) => k.yeni_durum), ['acik', 'kapali', 'riskli']);
    assert.ok(g[0].id > g[1].id && g[1].id > g[2].id);
    for (const alan of ['id', 'yol_id', 'kim', 'ne_zaman', 'eski_durum', 'yeni_durum', 'gerekce']) {
      assert.ok(alan in g[0], `alan eksik: ${alan}`);
    }
    hataBekle(await istek('GET', '/api/yollar/Y999/gecmis'), 404);
  });

  test('GET /api/gecmis: tüm geçmiş, yol uç adlarıyla', async () => {
    const g = (await istek('GET', '/api/gecmis')).govde;
    assert.equal(g.length, 4); // Y01 ×1 + Y02 ×3
    assert.equal(g[0].yol_id, 'Y02');
    assert.ok(g.every((k) => k.baslangic_ad && k.bitis_ad));
  });
});

describe('Graf, yönlendirme, CORS, statik', () => {
  test('GET /api/graf → düğümler + kenarlar', async () => {
    const { govde } = await istek('GET', '/api/graf');
    assert.equal(govde.dugumler.length, 23);
    assert.equal(govde.kenarlar.length, 30);
    const idler = new Set(govde.dugumler.map((d) => d.id));
    assert.ok(govde.kenarlar.every((k) => idler.has(k.baslangic) && idler.has(k.bitis)));
  });

  test('bilinmeyen API → 404, yanlış yöntem → 405', async () => {
    hataBekle(await istek('GET', '/api/olmayan'), 404);
    hataBekle(await istek('GET', '/api'), 404);
    const c = await istek('DELETE', '/api/yollar/Y01');
    hataBekle(c, 405);
    assert.match(c.basliklar.get('allow'), /GET/);
    hataBekle(await istek('POST', '/api/yerlesimler'), 405);
  });

  test('OPTIONS ön kontrolü → 204 + CORS başlıkları', async () => {
    const c = await fetch(taban + '/api/yollar/Y01/durum', { method: 'OPTIONS' });
    assert.equal(c.status, 204);
    assert.equal(c.headers.get('access-control-allow-origin'), '*');
    assert.match(c.headers.get('access-control-allow-methods'), /PATCH/);
  });

  test('statik: klasör dışına çıkılamaz', async () => {
    // fetch "../" kısmını kendisi temizler; bu yüzden ham http isteği atıyoruz
    const kod = await new Promise((coz, reddet) => {
      const r = request(taban + '/', { path: '/%2e%2e/%2e%2e/package.json' }, (cevap) => {
        cevap.resume();
        coz(cevap.statusCode);
      });
      r.on('error', reddet);
      r.end();
    });
    assert.notEqual(kod, 200);
  });

  test('statik: kök (/) index.html ya da 404 döner, asla 500 değil', async () => {
    const c = await fetch(taban + '/');
    assert.ok([200, 404].includes(c.status));
    if (c.status === 200) assert.match(c.headers.get('content-type'), /text\/html/);
  });
});

describe('Kalıcılık ve içe aktarma (ister 1.1)', () => {
  test('veri, bağlantı kapatılıp yeniden açılınca korunur', () => {
    const db2 = dbAc(dbYolu); // aynı dosyaya ikinci bağlantı (yeniden başlatma benzetimi)
    const { n } = db2.prepare('SELECT COUNT(*) AS n FROM durum_gecmisi').get();
    assert.equal(n, 4);
    const y2 = db2.prepare("SELECT durum FROM yollar WHERE id = 'Y02'").get();
    assert.equal(y2.durum, 'acik');
    db2.close();
  });

  test('tekrar içe aktarma idempotent: elle girilen durum ve geçmiş korunur', () => {
    const ayri = dbAc(join(klasor, 'ayri.db'));
    iceAktar(ayri);
    ayri.prepare("UPDATE yollar SET durum = 'kapali' WHERE id = 'Y05'").run();
    const sonuc = iceAktar(ayri);
    assert.deepEqual(sonuc, { yerlesim: 23, yol: 30 });
    assert.equal(ayri.prepare('SELECT COUNT(*) AS n FROM yollar').get().n, 30);
    assert.equal(ayri.prepare("SELECT durum FROM yollar WHERE id = 'Y05'").get().durum, 'kapali');
    assert.equal(bossaIceAktar(ayri), null); // dolu tabloya dokunmaz
    iceAktar(ayri, { reset: true });
    assert.equal(ayri.prepare('SELECT COUNT(*) AS n FROM durum_gecmisi').get().n, 0);
    assert.equal(ayri.prepare('SELECT COUNT(*) AS n FROM yerlesimler').get().n, 23);
    ayri.close();
  });
});

describe('Sağlamlık: uç girdiler', () => {
  test('1 MB üstü gövde → 413 cevabı istemciye ulaşır, yol değişmez', async () => {
    const once = (await istek('GET', '/api/yollar/Y07')).govde.durum;
    const c = await istek('PATCH', '/api/yollar/Y07/durum', undefined, 'a'.repeat(1_100_000));
    hataBekle(c, 413);
    assert.equal((await istek('GET', '/api/yollar/Y07')).govde.durum, once);
  });

  test('geçmişte kim filtresi % ve _ karakterlerini joker değil harf sayar', async () => {
    const hepsi = (await istek('GET', '/api/gecmis')).govde;
    assert.ok(hepsi.length > 0 && hepsi.every((g) => !/[%_]/.test(g.kim)));
    assert.deepEqual((await istek('GET', '/api/gecmis?kim=%25')).govde, []);
    assert.deepEqual((await istek('GET', '/api/gecmis?kim=_')).govde, []);
  });

  test('ilçe filtreleri /api/hava gibi esnektir: "guroymak", "HIZAN"', async () => {
    const tam = (await istek('GET', `/api/yerlesimler?ilce=${encodeURIComponent('Güroymak')}`)).govde;
    assert.ok(tam.length > 0);
    assert.deepEqual((await istek('GET', '/api/yerlesimler?ilce=guroymak')).govde, tam);
    const yollar = (await istek('GET', '/api/yollar?hava_bolgesi=HIZAN')).govde;
    assert.ok(yollar.length > 0 && yollar.every((y) => y.hava_bolgesi === 'Hizan'));
    assert.deepEqual((await istek('GET', '/api/yerlesimler?ilce=Yok')).govde, []);
  });
});
