// =====================================================================
// Kış Kalkanı — Yapay zeka yolu testleri (ajan/test/yapay-zeka.test.js)
// Gerçek API çağrılmaz: SAHTE bir Messages API sunucusu kurulur ve ajan
// ANTHROPIC_BASE_URL ile ona yönlendirilir. Senaryolar:
//   geçerli cevap        → yontem 'yapay_zeka', gerekce_yazari 'yapay_zeka'
//   sayı uyduran cevap   → sayı denetimi yakalar, ŞABLON kullanılır (ister 3.3)
//   uydurma kimlik       → çözümleme reddedilir, kural tabanlı kullanılır
//   bozuk JSON / HTTP 500 / ret / zaman aşımı → kural + şablon; servis 200 döner
// Her durumda `rota` motordan gelir; API anahtarı loglara düşmez.
// =====================================================================
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { sahteCekirdekBaslat, ajanBaslat, istek, sor, klasorSil } from './sahte-cekirdek.js';
import { yzAyarlari, jsonAyikla, motorOzeti, VARSAYILAN_MODEL, API_SURUMU } from '../yapay-zeka.js';

const ANAHTAR = 'yz-test-servis-anahtari';
const API_ANAHTARI = 'sk-ant-test-0123456789abcdef';
const ORNEK = "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?";
const ZAMAN_ASIMI = 300;

// --- Sahte Messages API ------------------------------------------------------
// senaryo.cozumleme / senaryo.gerekce: (istekGovdesi) → { durum?, nesne?, ham?, gecikme?, stop? }
const senaryo = {};
const gelenler = [];
const mesaj = (metin, stop = 'end_turn') => ({
  id: 'msg_test', type: 'message', role: 'assistant', model: 'sahte-model',
  content: [{ type: 'text', text: metin }], stop_reason: stop, usage: { input_tokens: 10, output_tokens: 10 },
});
const GECERLI_COZUMLEME = () => ({ nesne: { niyet: 'rota', saat: 10, kaynak_id: 'K06', arac: '4x4', yol_id: '' } });
const GECERLI_GEREKCE = () => ({
  nesne: {
    cevap: 'Mutki, 17 birim maliyetle ulaşılır. Ambulans Y18 ve Y17 üzerinden 17 km gider.',
    gerekce: ['Y18 (Taşlıyamaç–Kayalıdere) açık, skor 2: stabilize yol ve kar.', 'Y17 (Kayalıdere–Mutki) açık, skor 1.'],
  },
});

let apiSunucu;
let apiUrl;
let sahte;
let ajan;

before(async () => {
  apiSunucu = createServer((req, res) => {
    const p = [];
    req.on('data', (x) => p.push(x));
    req.on('end', async () => {
      const govde = JSON.parse(Buffer.concat(p).toString('utf8'));
      gelenler.push({ yol: req.url, basliklar: req.headers, govde });
      const tur = govde.system.includes('soru çözümleyicisi') ? 'cozumleme' : 'gerekce';
      const s = (senaryo[tur] ?? (tur === 'cozumleme' ? GECERLI_COZUMLEME : GECERLI_GEREKCE))(govde);
      if (s.gecikme) await new Promise((c) => setTimeout(c, s.gecikme));
      if (res.destroyed) return;
      res.writeHead(s.durum ?? 200, { 'Content-Type': 'application/json' });
      if (s.ham !== undefined) res.end(s.ham);
      else if (s.durum && s.durum !== 200) res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'x' } }));
      else res.end(JSON.stringify(mesaj(JSON.stringify(s.nesne), s.stop)));
    });
  });
  await new Promise((c) => apiSunucu.listen(0, '127.0.0.1', c));
  apiUrl = `http://127.0.0.1:${apiSunucu.address().port}`;
  sahte = await sahteCekirdekBaslat({ anahtar: ANAHTAR });
  ajan = await ajanBaslat({
    cekirdekUrl: sahte.url, anahtar: ANAHTAR,
    ortam: { ANTHROPIC_API_KEY: API_ANAHTARI, ANTHROPIC_BASE_URL: apiUrl, AJAN_YZ_ZAMAN_ASIMI_MS: String(ZAMAN_ASIMI) },
  });
});

after(async () => {
  await ajan.kapat();
  await sahte.kapat();
  apiSunucu.closeAllConnections();
  await new Promise((c) => apiSunucu.close(c));
  klasorSil(ajan.veriKlasoru);
});

beforeEach(() => {
  delete senaryo.cozumleme;
  delete senaryo.gerekce;
  gelenler.length = 0;
  sahte.sifirla();
});

const adimAdlari = (veri) => veri.adimlar.map((a) => a.ad);

describe('yapay zeka açık: geçerli cevaplar', () => {
  test('/health yapay zekanın açık olduğunu ve modeli söyler', async () => {
    const { veri } = await istek(ajan.taban, '/health');
    assert.equal(veri.yapay_zeka, 'acik');
    assert.equal(veri.model, VARSAYILAN_MODEL);
  });

  test('çözümleme ve gerekçe yapay zekadan; rota yine motordan', async () => {
    senaryo.gerekce = () => ({ nesne: { ...GECERLI_GEREKCE().nesne, rota: ['Y99'] } }); // model rota yazsa bile
    const { kod, veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(kod, 200);
    assert.equal(veri.cozumleme.yontem, 'yapay_zeka');
    assert.equal(veri.gerekce_yazari, 'yapay_zeka');
    assert.equal(veri.cevap, GECERLI_GEREKCE().nesne.cevap);
    assert.deepEqual(veri.rota, ['Y18', 'Y17']);
    assert.ok(adimAdlari(veri).includes('yz_cozumleme'));
    assert.ok(adimAdlari(veri).includes('yz_gerekce'));
    assert.equal(veri.adimlar.find((a) => a.ad === 'sayi_denetimi').ozet.gecerli, true);
  });

  test('Messages API isteği: başlıklar, model, json_schema çıktı biçimi', async () => {
    await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(gelenler.length, 2);
    for (const g of gelenler) {
      assert.equal(g.yol, '/v1/messages');
      assert.equal(g.basliklar['x-api-key'], API_ANAHTARI);
      assert.equal(g.basliklar['anthropic-version'], API_SURUMU);
      assert.equal(g.govde.model, VARSAYILAN_MODEL);
      assert.equal(g.govde.output_config.format.type, 'json_schema');
      assert.ok(!('temperature' in g.govde));
    }
    // Çözümleme istemi yerleşim listesini bağlam olarak taşır
    assert.match(gelenler[0].govde.messages[0].content, /K06: Taşlıyamaç/);
    // Gerekçe istemi motorun ham verisini taşır
    assert.match(gelenler[1].govde.messages[0].content, /"maliyet":17/);
  });

  test('yapay zeka ile kural farklı anlarsa fark adım olarak loglanır', async () => {
    senaryo.cozumleme = () => ({ nesne: { niyet: 'rota', saat: 10, kaynak_id: 'K07', arac: '4x4', yol_id: '' } });
    senaryo.gerekce = () => ({ ham: '{}' });
    const { veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    const fark = veri.adimlar.find((a) => a.ad === 'cozumleme_farki');
    assert.deepEqual(fark.alanlar, ['kaynak']);
    assert.equal(veri.cozumleme.kaynak.id, 'K07');
  });
});

describe('yapay zeka yanılırsa ya da çökerse kural + şablon', () => {
  test('sayı uyduran gerekçe → şablon kullanılır, yabancı değerler loglanır', async () => {
    senaryo.gerekce = () => ({ nesne: { cevap: 'Mutki, 13,7 birim maliyetle ulaşılır.', gerekce: ['Y31 kapalı.'] } });
    const { veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(veri.gerekce_yazari, 'sablon');
    assert.match(veri.cevap, /^Mutki, 17 birim maliyetle ulaşılır/);
    const denetim = veri.adimlar.find((a) => a.ad === 'sayi_denetimi');
    assert.equal(denetim.ozet.gecerli, false);
    const donus = veri.adimlar.find((a) => a.ad === 'sablona_donuldu');
    assert.deepEqual(donus.yabanci, ['13,7', 'Y31']);
  });

  test('listede olmayan kimlik uyduran çözümleme reddedilir → kural', async () => {
    senaryo.cozumleme = () => ({ nesne: { niyet: 'rota', saat: 10, kaynak_id: 'K42', arac: '4x4', yol_id: '' } });
    const { veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(veri.cozumleme.yontem, 'kural');
    assert.match(veri.adimlar.find((a) => a.ad === 'yz_cozumleme_reddedildi').neden, /K42/);
    assert.deepEqual(veri.rota, ['Y18', 'Y17']);
  });

  test('bozuk JSON → kural + şablon, 200', async () => {
    senaryo.cozumleme = () => ({ ham: 'bu json değil' });
    senaryo.gerekce = () => ({ nesne: undefined, ham: JSON.stringify(mesaj('yarım {"cevap": ')) });
    const { kod, veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(kod, 200);
    assert.equal(veri.cozumleme.yontem, 'kural');
    assert.equal(veri.gerekce_yazari, 'sablon');
    assert.equal(veri.adimlar.find((a) => a.ad === 'yz_cozumleme').hata_turu, 'bozuk_json');
  });

  test('HTTP 500 ve ret (refusal) → kural + şablon', async () => {
    senaryo.cozumleme = () => ({ durum: 500 });
    senaryo.gerekce = () => ({ nesne: { cevap: 'x', gerekce: [] }, stop: 'refusal' });
    const { veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(veri.cozumleme.yontem, 'kural');
    assert.equal(veri.gerekce_yazari, 'sablon');
    assert.equal(veri.adimlar.find((a) => a.ad === 'yz_cozumleme').hata_turu, 'http');
    assert.equal(veri.adimlar.find((a) => a.ad === 'yz_gerekce').hata_turu, 'ret');
  });

  test(`zaman aşımı (${ZAMAN_ASIMI} ms) → kural + şablon, toplam süre sınırlı`, async () => {
    senaryo.cozumleme = () => ({ ...GECERLI_COZUMLEME(), gecikme: ZAMAN_ASIMI * 4 });
    senaryo.gerekce = () => ({ ...GECERLI_GEREKCE(), gecikme: ZAMAN_ASIMI * 4 });
    const bas = Date.now();
    const { kod, veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(kod, 200);
    assert.ok(Date.now() - bas < ZAMAN_ASIMI * 4, 'yapay zekayı sonuna kadar beklememeli');
    assert.equal(veri.adimlar.find((a) => a.ad === 'yz_cozumleme').hata_turu, 'zaman_asimi');
    assert.equal(veri.gerekce_yazari, 'sablon');
    assert.deepEqual(veri.rota, ['Y18', 'Y17']);
  });

  test('API anahtarı hiçbir log satırında geçmez', async () => {
    await sor(ajan.taban, ANAHTAR, ORNEK);
    for (const satir of ajan.loglar) {
      assert.ok(!satir.includes(API_ANAHTARI));
      assert.ok(!satir.includes(ANAHTAR));
    }
  });
});

describe('yapay zeka ile kural birbirini tamamlar', () => {
  test('kuralın anlayamadığını ("saat on") yapay zeka çözümler', async () => {
    const soru = "Taşlıyamaç'ın oradan bi ambulans lazım, saat on civarı";
    senaryo.cozumleme = () => GECERLI_COZUMLEME();
    const { veri } = await sor(ajan.taban, ANAHTAR, soru);
    assert.equal(veri.niyet, 'rota');
    assert.equal(veri.cozumleme.yontem, 'yapay_zeka');
    assert.equal(veri.adimlar.find((a) => a.ad === 'cozumleme').ozet.niyet, 'anlasilamadi'); // kural anlayamadı
    assert.deepEqual(veri.rota, ['Y18', 'Y17']);
  });

  test('yapay zeka "anlaşılamadı" der ama kural anlarsa kural kullanılır', async () => {
    senaryo.cozumleme = () => ({ nesne: { niyet: 'anlasilamadi', saat: -1, kaynak_id: '', arac: '', yol_id: '' } });
    const { veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(veri.cozumleme.yontem, 'kural');
    assert.ok(veri.adimlar.some((a) => a.ad === 'yz_cozumleme_reddedildi'));
  });

  test('yarıda kesilen cevap (max_tokens) → kesik, şablon', async () => {
    senaryo.gerekce = () => ({ nesne: { cevap: 'Mutki', gerekce: [] }, stop: 'max_tokens' });
    const { veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(veri.adimlar.find((a) => a.ad === 'yz_gerekce').hata_turu, 'kesik');
    assert.equal(veri.gerekce_yazari, 'sablon');
  });

  test('hava kesintisinde yapay zeka metnine hava satırı ajan tarafından eklenir', async () => {
    await sor(ajan.taban, ANAHTAR, ORNEK); // önbellek dolsun
    sahte.durum.havaAriza = true;
    const { veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(veri.gerekce_yazari, 'yapay_zeka');
    assert.match(veri.hava_verisi, /^son bilinen/);
    assert.match(veri.gerekce.at(-1), /son bilinen hava kaydıyla/);
  });

  test('AJAN_MODEL ile model değiştirilebilir', async () => {
    const diger = await ajanBaslat({
      cekirdekUrl: sahte.url, anahtar: ANAHTAR,
      ortam: { ANTHROPIC_API_KEY: API_ANAHTARI, ANTHROPIC_BASE_URL: apiUrl, AJAN_MODEL: 'claude-haiku-5-5' },
    });
    try {
      await sor(diger.taban, ANAHTAR, ORNEK);
      assert.ok(gelenler.length > 0 && gelenler.every((g) => g.govde.model === 'claude-haiku-5-5'));
      assert.equal((await istek(diger.taban, '/health')).veri.model, 'claude-haiku-5-5');
    } finally {
      await diger.kapat();
      klasorSil(diger.veriKlasoru);
    }
  });
});

describe('yardımcılar', () => {
  test('yzAyarlari: boş anahtar kapalı; model ve adres ortamdan', () => {
    assert.equal(yzAyarlari({ ANTHROPIC_API_KEY: '  ' }).acik, false);
    const a = yzAyarlari({ ANTHROPIC_API_KEY: 'k', AJAN_MODEL: 'claude-haiku-5-5', ANTHROPIC_BASE_URL: 'http://x/' });
    assert.deepEqual([a.acik, a.model, a.taban, a.zamanAsimiMs], [true, 'claude-haiku-5-5', 'http://x', 8000]);
  });

  test('jsonAyikla: kod çiti ve çevresindeki metin', () => {
    assert.deepEqual(jsonAyikla('```json\n{"a":1}\n```'), { a: 1 });
    assert.deepEqual(jsonAyikla('İşte: {"a":2} tamam'), { a: 2 });
    assert.throws(() => jsonAyikla('yok'), /JSON/);
  });

  test('motorOzeti: modele yalnız gerekli alanlar gider, sayılar aynen', () => {
    const o = motorOzeti('rota', {
      kaynak: { id: 'K06' }, maliyet: 17, toplam_km: 17, yollar: ['Y18'], adimlar: [],
      gerekce_verisi: { rota_yollari: [{ id: 'Y18', baslangic: 'K06', bitis: 'K07', skor: 2, gerekceler: [], hava: { kar_cm: 1 } }], engeller: [] },
    });
    assert.equal(o.maliyet, 17);
    assert.equal(o.rota_yollari[0].uclar, 'K06–K07');
    assert.ok(!('hava' in o.rota_yollari[0]));
  });
});
