// =====================================================================
// Kış Kalkanı — Ajan dayanıklılık testleri (ajan/test/dayaniklilik.test.js)
//   ister 3.5  hava alınamazsa ajan çökmez: son bilinen veriyle cevap verir
//              ve bunu cevapta (hava_verisi + gerekçe) açıkça söyler
//   ayrıca     son bilinen önbellek diske yazılır ve yeniden açılışta yüklenir,
//              açılışta 24 saat ısıtılır, çekirdek tamamen kapalıysa 503 döner
//              ve servis ayakta kalır, zaman aşımı / bozuk cevap sınıflanır
// =====================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  sahteCekirdekBaslat, kapaliAdres, ajanBaslat, istek, sor, uctakiler, klasorSil, geciciKlasor, rotaHesapla,
} from './sahte-cekirdek.js';
import { SonHava, havaSagla, govdeHavasi } from '../araclar.js';

const ANAHTAR = 'dayaniklilik-anahtari';
const SORU = (saat) => `Saat ${saat}'de Sarıçiçek'ten ambulans çıkarsa hangi hastaneye gider?`;
const bekle = (ms) => new Promise((c) => setTimeout(c, ms));
let sahte;
const acilanlar = [];

async function yeniAjan(secenek = {}) {
  const a = await ajanBaslat({ cekirdekUrl: sahte.url, anahtar: ANAHTAR, ...secenek });
  acilanlar.push(a);
  return a;
}

before(async () => { sahte = await sahteCekirdekBaslat({ anahtar: ANAHTAR }); });
after(async () => {
  for (const a of acilanlar) { await a.kapat(); klasorSil(a.veriKlasoru); }
  await sahte.kapat();
});

describe('hava alınamazsa son bilinen veri (3.5)', () => {
  test('aynı saatin kaydı varsa o kullanılır; cevap ve gerekçe bunu söyler', async () => {
    sahte.sifirla();
    const ajan = await yeniAjan();
    const guncel = await sor(ajan.taban, ANAHTAR, SORU(10));
    assert.equal(guncel.veri.hava_verisi, 'güncel');

    sahte.durum.havaAriza = true;
    const { kod, veri } = await sor(ajan.taban, ANAHTAR, SORU(10));
    assert.equal(kod, 200);
    assert.match(veri.hava_verisi, /^son bilinen \(10:00 verisi, (az önce alındı|\d+ dk önce alındı); hava servisine ulaşılamadı, HTTP 503\)$/);
    assert.ok(veri.gerekce.some((g) => g.includes('son bilinen hava kaydıyla')));
    // Aynı hava → aynı sonuç: motor son bilinen havayla hesapladı
    assert.deepEqual(veri.rota, guncel.veri.rota);
    assert.equal(veri.sonuc.maliyet, guncel.veri.sonuc.maliyet);
    const sonRota = uctakiler(sahte, '/ic/rota').at(-1);
    assert.equal(sonRota.govde.hava.length, 7); // arıza sırasında da hava GÖVDEDE
    const adlar = veri.adimlar.map((a) => a.ad);
    assert.ok(adlar.includes('hava_son_bilinen'));
    assert.equal(veri.adimlar.find((a) => a.ad === 'arac:hava_getir').ozet.sonuc, 'son_bilinen');
    sahte.durum.havaAriza = false;
  });

  test('o saatin kaydı yoksa en yakın önceki saat kullanılır (ve saat alanı çıkarılır)', async () => {
    sahte.sifirla();
    const ajan = await yeniAjan();
    await sor(ajan.taban, ANAHTAR, SORU(10)); // önbellek: yalnız 10:00
    sahte.durum.havaAriza = true;
    const { veri } = await sor(ajan.taban, ANAHTAR, SORU(13));
    assert.match(veri.hava_verisi, /^son bilinen \(10:00 verisi — 13:00 için kayıt yoktu, /);
    const govde = uctakiler(sahte, '/ic/rota').at(-1).govde;
    assert.equal(govde.saat, 13);
    assert.ok(govde.hava.every((k) => !('saat' in k) && !('zaman' in k)));
    // Çekirdek 10:00 havasıyla 13:00 hesabı yaptı: sahte çekirdeğin aynı girdiyle sonucu
    const beklenen = rotaHesapla('K08', '4x4', 13, govde.hava);
    assert.equal(veri.sonuc.maliyet, beklenen.maliyet);
    sahte.durum.havaAriza = false;
  });

  test('önbellek boşsa hava: null ile hesaplanır ve "yok" denir — çökme yok', async () => {
    sahte.sifirla();
    sahte.durum.havaAriza = true;
    const ajan = await yeniAjan();
    const { kod, veri } = await sor(ajan.taban, ANAHTAR, SORU(7));
    assert.equal(kod, 200);
    assert.match(veri.hava_verisi, /^yok \(hava hiç alınamadı; yalnız kayıtlı yol durumları/);
    assert.equal(uctakiler(sahte, '/ic/rota').at(-1).govde.hava, null);
    assert.ok(veri.gerekce.some((g) => g.includes('etkisi YOK sayıldı')));
    assert.ok(veri.adimlar.some((a) => a.ad === 'hava_yok'));
    assert.ok(veri.rota.length > 0);
    sahte.durum.havaAriza = false;
  });
});

describe('önbelleğin diske yazılması ve açılış ısıtması', () => {
  test('son bilinen hava diske atomik yazılır ve yeniden açılışta yüklenir', async () => {
    sahte.sifirla();
    const klasor = geciciKlasor();
    const ilk = await ajanBaslat({ cekirdekUrl: sahte.url, anahtar: ANAHTAR, veriKlasoru: klasor });
    await sor(ilk.taban, ANAHTAR, SORU(10));
    await ilk.kapat();
    const dosya = join(klasor, 'son-hava.json');
    assert.ok(existsSync(dosya));
    const disk = JSON.parse(readFileSync(dosya, 'utf8'));
    assert.equal(disk.saatler['10'].kayitlar.length, 7);
    assert.ok(disk.saatler['10'].alindi);

    sahte.durum.havaAriza = true; // yeni süreç havayı hiç alamıyor
    const ikinci = await yeniAjan({ veriKlasoru: klasor });
    const saglik = await istek(ikinci.taban, '/health');
    assert.equal(saglik.veri.son_hava.saat_sayisi, 1);
    const { veri } = await sor(ikinci.taban, ANAHTAR, SORU(10));
    assert.match(veri.hava_verisi, /^son bilinen \(10:00 verisi/);
    const baslangic = ikinci.loglar.map((s) => JSON.parse(s)).find((k) => k.ad === 'baslangic');
    assert.equal(baslangic.son_hava_diskten, 1);
    sahte.durum.havaAriza = false;
  });

  test('bozuk önbellek dosyası açılışı engellemez', async () => {
    const klasor = geciciKlasor();
    mkdirSync(klasor, { recursive: true });
    writeFileSync(join(klasor, 'son-hava.json'), '{bozuk');
    const ajan = await yeniAjan({ veriKlasoru: klasor });
    assert.equal((await istek(ajan.taban, '/health')).veri.son_hava, null);
    assert.ok(ajan.loglar.some((s) => s.includes('son_hava_okunamadi')));
  });

  test('açılışta 24 saatin havası arka planda bir kez alınır', async () => {
    sahte.sifirla();
    const ajan = await yeniAjan({ isitma: true });
    for (let i = 0; i < 50 && !ajan.servis.sonHava.ozet(); i += 1) await bekle(20);
    assert.equal(ajan.servis.sonHava.ozet().saat_sayisi, 24);
    assert.equal(uctakiler(sahte, '/ic/hava').filter((i) => i.sorgu === '').length, 1);
  });

  test('ısıtma: çekirdek hazır değilse sessizce yeniden dener (açılışı engellemez)', async () => {
    sahte.sifirla();
    sahte.durum.havaAriza = true;
    const ajan = await yeniAjan({ isitma: true, isitmaBekleme: 30 });
    assert.equal((await istek(ajan.taban, '/health')).kod, 200); // açılış beklemedi
    await bekle(150);
    assert.ok(uctakiler(sahte, '/ic/hava').length >= 2, 'en az bir yeniden deneme');
    sahte.durum.havaAriza = false;
    for (let i = 0; i < 100 && !ajan.servis.sonHava.ozet(); i += 1) await bekle(20);
    assert.equal(ajan.servis.sonHava.ozet()?.saat_sayisi, 24);
  });
});

describe('çekirdeğe ulaşılamıyorsa (süreç çökmez)', () => {
  test('çekirdek tamamen kapalı → 503 JSON + adımlar; servis ayakta kalır', async () => {
    const ajan = await yeniAjan({ cekirdekUrl: await kapaliAdres(), isitma: true, isitmaBekleme: 20 });
    const { kod, veri } = await sor(ajan.taban, ANAHTAR, SORU(10));
    assert.equal(kod, 503);
    assert.match(veri.hata.mesaj, /Çekirdek servisine ulaşılamıyor/);
    assert.ok(veri.adimlar.some((a) => a.durum === 'hata' && a.hata_turu === 'baglanti'));
    const saglik = await istek(ajan.taban, '/health');
    assert.equal(saglik.kod, 200);
    assert.equal(saglik.veri.cekirdek, 'erisilemiyor');
    assert.equal((await sor(ajan.taban, ANAHTAR, SORU(10))).kod, 503); // ikinci istek de cevaplanır
  });

  test('çekirdek zaman aşımı → 503 (zaman_asimi olarak sınıflanır)', async () => {
    sahte.sifirla();
    const ajan = await yeniAjan({ cekirdekZamanAsimiMs: 100 });
    sahte.durum.gecikmeMs = 300;
    const { kod, veri } = await sor(ajan.taban, ANAHTAR, SORU(10));
    assert.equal(kod, 503);
    assert.ok(veri.adimlar.some((a) => a.hata_turu === 'zaman_asimi'));
    sahte.durum.gecikmeMs = 0;
  });

  test('çekirdekten JSON olmayan cevap → 502, servis ayakta', async () => {
    sahte.sifirla();
    const ajan = await yeniAjan();
    sahte.durum.bozuk.add('/ic/rota');
    const { kod, veri } = await sor(ajan.taban, ANAHTAR, SORU(10));
    assert.equal(kod, 502);
    assert.ok(veri.adimlar.some((a) => a.hata_turu === 'bozuk_cevap'));
    sahte.durum.bozuk.clear();
    assert.equal((await sor(ajan.taban, ANAHTAR, SORU(10))).kod, 200);
  });

  test('yanlış anahtar: çekirdek 401 verir, ajan 502 ile nedenini söyler', async () => {
    sahte.sifirla();
    const ajan = await yeniAjan({ anahtar: 'baska-anahtar' });
    const { kod, veri } = await sor(ajan.taban, 'baska-anahtar', SORU(10));
    assert.equal(kod, 502);
    assert.match(veri.hata.mesaj, /SERVIS_ANAHTARI iki serviste aynı/);
    assert.ok(veri.adimlar.some((a) => a.hata_turu === 'yetki'));
  });
});

describe('araç katmanı birim testleri', () => {
  test('SonHava.bul: aynı saat → önceki saat → sonraki saat → null', () => {
    const h = new SonHava();
    assert.equal(h.bul(5), null);
    h.saatler.set(8, { alindi: 'a', kayitlar: [] });
    h.saatler.set(12, { alindi: 'b', kayitlar: [] });
    assert.equal(h.bul(12).veri_saati, 12);
    assert.equal(h.bul(11).veri_saati, 8);
    assert.equal(h.bul(5).veri_saati, 8);
    assert.equal(h.bul(23).veri_saati, 12);
  });

  test('havaSagla: hata türü nedene çevrilir; önbellek yoksa hava null', async () => {
    const sonHava = new SonHava();
    const araclar = { sonHava, hava_getir: async () => { const e = new Error('x'); e.tur = 'zaman_asimi'; throw e; } };
    const r = await havaSagla(araclar, 10);
    assert.deepEqual(r.durum, { tur: 'yok', neden: 'hava servisi zamanında cevap vermedi' });
    assert.equal(r.hava, null);
  });

  test('govdeHavasi yalnız ilçe ve üç ölçümü bırakır', () => {
    const [k] = govdeHavasi([{ ilce: 'Mutki', saat: 9, zaman: 'z', kar_cm: 1, ruzgar_kmh: 2, sicaklik_c: -3, fazla: 1 }]);
    assert.deepEqual(k, { ilce: 'Mutki', kar_cm: 1, ruzgar_kmh: 2, sicaklik_c: -3 });
  });
});

describe('kesinti sonrası toparlanma', () => {
  test('arıza bitince yeniden "güncel" olur ve önbellek tazelenir; geçici dosya kalmaz', async () => {
    sahte.sifirla();
    const ajan = await yeniAjan();
    await sor(ajan.taban, ANAHTAR, SORU(10));
    const ilkAlinma = ajan.servis.sonHava.bul(10).alindi;
    sahte.durum.havaAriza = true;
    const kesik = await Promise.all([10, 10, 11].map((s) => sor(ajan.taban, ANAHTAR, SORU(s))));
    for (const c of kesik) assert.match(c.veri.hava_verisi, /^son bilinen/);
    sahte.durum.havaAriza = false;
    await bekle(5);
    const { veri } = await sor(ajan.taban, ANAHTAR, SORU(10));
    assert.equal(veri.hava_verisi, 'güncel');
    assert.ok(ajan.servis.sonHava.bul(10).alindi > ilkAlinma);
    await ajan.servis.sonHava.yazim;
    assert.deepEqual(readdirSync(ajan.veriKlasoru), ['son-hava.json']);
  });
});

// Gerçek giriş noktası: `node ajan/server.js` ayrı süreç olarak
describe('süreç olarak çalıştırma (node ajan/server.js)', () => {
  test('çekirdek yokken açılır, stdout JSON satırları, 503 verir ama ayakta kalır, SIGTERM ile kapanır', async () => {
    const port = Number(new URL(await kapaliAdres()).port);
    const veri = geciciKlasor();
    const surec = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), '..', 'server.js')], {
      env: { ...process.env, PORT: String(port), CEKIRDEK_URL: await kapaliAdres(), AJAN_VERI: veri, SERVIS_ANAHTARI: ANAHTAR, ANTHROPIC_API_KEY: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let cikti = '';
    surec.stdout.on('data', (p) => { cikti += p; });
    try {
      for (let i = 0; i < 100 && !cikti.includes('"baslangic"'); i += 1) await bekle(30);
      const taban = `http://127.0.0.1:${port}`;
      assert.equal((await istek(taban, '/health')).veri.cekirdek, 'erisilemiyor');
      assert.equal((await sor(taban, ANAHTAR, SORU(10))).kod, 503);
      assert.equal((await istek(taban, '/health')).kod, 200);
      const satirlar = cikti.trim().split('\n').map((s) => JSON.parse(s)); // her satır geçerli JSON
      assert.ok(satirlar.some((k) => k.ad === 'soru_alindi'));
      assert.ok(!cikti.includes(ANAHTAR));
    } finally {
      const kod = await new Promise((c) => { surec.once('exit', c); surec.kill('SIGTERM'); });
      assert.equal(kod, 0);
      assert.ok(cikti.includes('"kapaniyor"'));
      klasorSil(veri);
    }
  });
});
