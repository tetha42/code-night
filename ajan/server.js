// =====================================================================
// Kış Kalkanı — AJAN servisi HTTP sunucusu (ajan/server.js)  — ister 3.1–3.5
// ---------------------------------------------------------------------
// Bağımlılık yok: node:http. Çekirdekten AYRI bir süreçtir (ayrı kapsayıcı).
//
//   GET  /health        → { ok, servis: "ajan", cekirdek, yapay_zeka, son_hava }   (anahtarsız)
//   POST /sor           → { soru, cevap, rota, gerekce, hava_verisi, ... }         (anahtarlı)
//   GET  /adimlar?son=  → son adım logları (bellekteki halka tampon)               (anahtarlı)
//   OPTIONS *           → 204 (CORS)
//
// Kimlik doğrulama (ister 3.1): /sor ve /adimlar X-Servis-Anahtari ister.
// Çekirdek tarayıcıdan gelen soruyu anahtarı ekleyerek buraya iletir
// (POST /api/ajan/sor); ajan da çekirdeğin /ic/* uçlarını aynı anahtarla
// çağırır. Karşılaştırma sabit zamanlıdır (SHA-256 + timingSafeEqual).
//
// Ortam: PORT (3100), CEKIRDEK_URL (http://127.0.0.1:3000), SERVIS_ANAHTARI,
//        AJAN_VERI (ajan/veri), ANTHROPIC_API_KEY, AJAN_MODEL, ANTHROPIC_BASE_URL
// Çalıştırma: node ajan/server.js
//
// Süreç ASLA çökmez: istek hataları 4xx/5xx JSON döner; yakalanmamış
// hatalar (unhandledRejection / uncaughtException) loglanır, servis sürer.
// =====================================================================
import { createServer } from 'node:http';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CekirdekIstemcisi, SonHava, araclarKur, havaIsit, ANAHTAR_BASLIGI } from './araclar.js';
import { Gunluk, ajanKur } from './akis.js';
import { yzAyarlari } from './yapay-zeka.js';

const BURASI = dirname(fileURLToPath(import.meta.url));
export const VARSAYILAN_ANAHTAR = 'kis-kalkani-gelistirme-anahtari';
const GOVDE_SINIRI = 16 * 1024; // bayt
const SORU_SINIRI = 500; // karakter

// =====================================================================
// HTTP yardımcıları (çekirdekle aynı hata biçimi: { hata: { kod, mesaj } })
// =====================================================================
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': `Content-Type, ${ANAHTAR_BASLIGI}`,
  'Access-Control-Max-Age': '600',
};

class IstekHatasi extends Error {
  constructor(kod, mesaj) {
    super(mesaj);
    this.kod = kod;
  }
}

function jsonGonder(res, kod, veri) {
  const govde = JSON.stringify(veri);
  res.writeHead(kod, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(govde);
}

const hataGonder = (res, kod, mesaj, ek = {}) => jsonGonder(res, kod, { hata: { kod, mesaj }, ...ek });

function govdeOku(req) {
  return new Promise((coz, reddet) => {
    const parcalar = [];
    let boy = 0;
    req.on('data', (p) => {
      boy += p.length;
      if (boy > GOVDE_SINIRI) {
        reddet(new IstekHatasi(413, `İstek gövdesi çok büyük (en fazla ${GOVDE_SINIRI} bayt).`));
        req.destroy();
        return;
      }
      parcalar.push(p);
    });
    req.on('end', () => coz(Buffer.concat(parcalar).toString('utf8')));
    req.on('error', reddet);
  });
}

// Sabit zamanlı anahtar karşılaştırması (uzunluk da sızmasın diye özet üzerinden)
const ozet = (m) => createHash('sha256').update(String(m), 'utf8').digest();
export function anahtarDogruMu(gelen, beklenen) {
  if (typeof gelen !== 'string' || !gelen) return false;
  return timingSafeEqual(ozet(gelen), ozet(beklenen));
}

// /sor gövdesi → { soru, saat? }. Geçersizse 400 (açık Türkçe mesajla)
export function sorGovdesiCoz(metin) {
  let govde;
  try {
    govde = JSON.parse(metin);
  } catch {
    throw new IstekHatasi(400, 'Gövde geçerli JSON değil. Örnek: {"soru": "Saat 10:00\'da Taşlıyamaç\'tan ambulans çıkarsa hangi hastaneye gider?"}');
  }
  if (!govde || typeof govde !== 'object' || Array.isArray(govde)) throw new IstekHatasi(400, 'Gövde bir JSON nesnesi olmalı.');
  if (typeof govde.soru !== 'string' || !govde.soru.trim()) throw new IstekHatasi(400, '"soru" alanı zorunlu (boş olmayan metin).');
  const soru = govde.soru.trim();
  if (soru.length > SORU_SINIRI) throw new IstekHatasi(400, `"soru" en fazla ${SORU_SINIRI} karakter olabilir.`);
  let saat;
  if (govde.saat !== undefined && govde.saat !== null && govde.saat !== '') {
    const e = /^(\d{1,2})(?::00)?$/.exec(String(govde.saat).trim());
    saat = e ? Number(e[1]) : NaN;
    if (!Number.isInteger(saat) || saat < 0 || saat > 23) {
      throw new IstekHatasi(400, `Geçersiz saat: ${JSON.stringify(govde.saat)}. 0–23 arası tam saat olmalı.`);
    }
  }
  return { soru, saat };
}

// =====================================================================
// SUNUCU
// secenekler (testler için; verilmezse ortamdan):
//   { ortam, port, cekirdekUrl, anahtar, veriKlasoru, yaz, isitma, yzFetch, cekirdekZamanAsimiMs, isitmaBekleme }
// =====================================================================
export function ajanSunucusu(secenekler = {}) {
  const ortam = secenekler.ortam ?? process.env;
  const anahtar = secenekler.anahtar ?? (ortam.SERVIS_ANAHTARI?.trim() || VARSAYILAN_ANAHTAR);
  const cekirdekUrl = secenekler.cekirdekUrl ?? (ortam.CEKIRDEK_URL?.trim() || 'http://127.0.0.1:3000');
  const veriKlasoru = secenekler.veriKlasoru ?? resolve(ortam.AJAN_VERI?.trim() || join(BURASI, 'veri'));
  const yz = yzAyarlari(ortam);
  const gunluk = new Gunluk({ yaz: secenekler.yaz, gizliler: [anahtar, yz.anahtar] });
  const olay = (ad, alanlar) => gunluk.olay(ad, alanlar);

  const istemci = new CekirdekIstemcisi({
    url: cekirdekUrl, anahtar, zamanAsimiMs: secenekler.cekirdekZamanAsimiMs ?? 5000,
  });
  const sonHava = new SonHava({ dosya: join(veriKlasoru, 'son-hava.json'), log: olay });
  const araclar = araclarKur({ istemci, sonHava });
  const ajan = ajanKur({ araclar, yz, gunluk, yzFetch: secenekler.yzFetch });
  let isitmaDurdur = () => {};

  async function saglik() {
    const cekirdek = await istemci.saglik();
    return {
      ok: true,
      servis: 'ajan',
      cekirdek: cekirdek ? 'erisilebilir' : 'erisilemiyor',
      yapay_zeka: yz.acik ? 'acik' : 'kapali',
      ...(yz.acik ? { model: yz.model } : {}),
      son_hava: sonHava.ozet(),
    };
  }

  function anahtarIste(req) {
    if (!anahtarDogruMu(req.headers[ANAHTAR_BASLIGI.toLowerCase()], anahtar)) {
      throw new IstekHatasi(401, `Servis anahtarı eksik ya da yanlış (${ANAHTAR_BASLIGI} başlığı). ` +
        'Tarayıcıdan çekirdeğin POST /api/ajan/sor ucunu kullanın.');
    }
  }

  async function isle(req, res) {
    const url = new URL(req.url, 'http://ajan');
    const yol = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS);
      res.end();
      return;
    }
    if (yol === '/' && req.method === 'GET') {
      // Kendini tanıtma: değerlendirici tarayıcıda açarsa ne yapacağını görsün
      jsonGonder(res, 200, {
        servis: 'Kış Kalkanı karar ajanı',
        uclar: {
          'GET /health': 'sağlık (anahtarsız)',
          'POST /sor': `{"soru": "...", "saat"?: 0-23} — ${ANAHTAR_BASLIGI} başlığı gerekir`,
          'GET /adimlar?son=50': `son adım logları — ${ANAHTAR_BASLIGI} başlığı gerekir`,
        },
        tarayicidan: 'Çekirdek üzerinden: POST /api/ajan/sor (anahtarı çekirdek ekler)',
      });
      return;
    }
    if (yol === '/health') {
      if (req.method !== 'GET') throw new IstekHatasi(405, '/health yalnız GET kabul eder.');
      jsonGonder(res, 200, await saglik());
      return;
    }
    if (yol === '/sor') {
      if (req.method !== 'POST') throw new IstekHatasi(405, '/sor yalnız POST kabul eder.');
      anahtarIste(req);
      const govde = sorGovdesiCoz(await govdeOku(req));
      const izlemeId = /^[\w-]{1,40}$/.test(req.headers['x-izleme'] ?? '') ? req.headers['x-izleme'] : undefined;
      const { kod, govde: cevap } = await ajan.sor(govde, { izlemeId });
      jsonGonder(res, kod, cevap);
      return;
    }
    if (yol === '/adimlar') {
      if (req.method !== 'GET') throw new IstekHatasi(405, '/adimlar yalnız GET kabul eder.');
      anahtarIste(req);
      const son = Number(url.searchParams.get('son') ?? 50);
      if (!Number.isInteger(son) || son < 1 || son > 500) throw new IstekHatasi(400, '"son" 1–500 arası tam sayı olmalı.');
      const adimlar = gunluk.son(son);
      jsonGonder(res, 200, { adet: adimlar.length, adimlar });
      return;
    }
    throw new IstekHatasi(404, `Bulunamadı: ${req.method} ${yol}. Uçlar: GET /health, POST /sor, GET /adimlar.`);
  }

  const sunucu = createServer((req, res) => {
    isle(req, res).catch((hata) => {
      if (res.headersSent) { res.destroy(); return; }
      if (hata instanceof IstekHatasi) { hataGonder(res, hata.kod, hata.message); return; }
      const izleme = randomUUID().slice(0, 8);
      olay('beklenmeyen_hata', { izleme_no: izleme, hata: hata?.message ?? String(hata), yigin: hata?.stack?.split('\n').slice(0, 4) });
      hataGonder(res, 500, `Ajan içinde beklenmeyen hata (kayıt: ${izleme}).`);
    });
  });

  return {
    sunucu, gunluk, sonHava, araclar, yz,
    async baslat(port = Number(ortam.PORT) || 3100, host = '0.0.0.0') {
      const yuklenen = await sonHava.yukle();
      if (anahtar === VARSAYILAN_ANAHTAR) {
        olay('uyari', { mesaj: 'SERVIS_ANAHTARI tanımlı değil; geliştirme anahtarı kullanılıyor (üretimde değiştirin).' });
      }
      await new Promise((coz, reddet) => {
        sunucu.once('error', reddet);
        sunucu.listen(port, host, () => { sunucu.off('error', reddet); coz(); });
      });
      if (secenekler.isitma !== false) {
        isitmaDurdur = havaIsit(araclar, { log: olay, ilkBekleme: secenekler.isitmaBekleme ?? 1000 });
      }
      olay('baslangic', {
        port: sunucu.address().port, cekirdek_url: cekirdekUrl,
        yapay_zeka: yz.acik ? `acik (${yz.model})` : 'kapali (kural + şablon)',
        son_hava_diskten: yuklenen, veri_klasoru: veriKlasoru,
      });
      return sunucu.address().port;
    },
    async kapat() {
      isitmaDurdur();
      await new Promise((coz) => sunucu.close(() => coz()));
      await sonHava.yazim;
    },
  };
}

// =====================================================================
// Doğrudan çalıştırılınca: başlat + süreç düzeyi koruma
// =====================================================================
const anaModulMu = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (anaModulMu) {
  const servis = ajanSunucusu();
  process.on('unhandledRejection', (neden) => {
    servis.gunluk.olay('yakalanmamis_hata', { tur: 'unhandledRejection', hata: neden?.message ?? String(neden) });
  });
  process.on('uncaughtException', (hata) => {
    servis.gunluk.olay('yakalanmamis_hata', { tur: 'uncaughtException', hata: hata?.message ?? String(hata) });
  });
  const kapan = (sinyal) => {
    servis.gunluk.olay('kapaniyor', { sinyal });
    servis.kapat().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', kapan);
  process.on('SIGINT', kapan);
  servis.baslat().catch((hata) => {
    servis.gunluk.olay('baslatilamadi', { hata: hata.message });
    process.exit(1);
  });
}
