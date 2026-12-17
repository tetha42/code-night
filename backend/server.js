// =====================================================================
// Kış Kalkanı — HTTP sunucusu (server.js)
// ---------------------------------------------------------------------
// Bağımlılık yok: node:http + node:sqlite.
//   /api/...  → REST API (JSON, UTF-8)
//   /ic/...   → Modül 3: ajanın anahtarlı iç uçları (ic.js), /health
//   /...      → frontend/ klasöründeki statik dosyalar
// Çalıştırma:  node backend/server.js   (PORT=3000, DB_PATH=backend/data/kiskalkani.db)
//
// Yeni uç nokta eklemek: ROTALAR dizisine { yontem, yol, isleyici } satırı
// eklemek yeterli (Modül 2 işleyicileri rotalar-m2.js'te).
// =====================================================================
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  dbAc, bossaIceAktar, DURUMLAR, TIPLER, TURLER,
  yerlesimListele, yerlesimDetay, yolListele, yolGetir, yolDurumGuncelle,
  yolGecmisi, graf, meta,
} from './db.js';

import {
  HttpHata, bulunamadi, gecersiz, CORS, jsonGonder, hataGonder, HamCevap,
  govdeOku, jsonCoz, sorguDegeri, listedeOlmali, zorunluMetin, kalipDerle, rotaBul, MIME,
} from './http-ortak.js';
import * as m2 from './rotalar-m2.js';
import { ilceEsle } from './risk.js';
import { kapatmaIceAktarIsleyici, izoleKoyAnalizi } from './kapatma.js';
import {
  IC_ROTALAR, icAyarlari, icYoluMu, servisYoluMu, anahtarDogrula, istekLogla,
} from './ic.js';

// Testler ve M2 modülü hata sınıfını buradan da alabilsin (eski içe aktarmalar bozulmasın)
export { HttpHata };

const BURASI = dirname(fileURLToPath(import.meta.url));
const FRONTEND = resolve(BURASI, '..', 'frontend');

// /hava ve /hava/ istekleri statik dosya değil API'dir (ister 2.1 örneği)
const HAVA_TAKMA_ADI = /^\/hava\/?$/;

// Sıralama seçenekleri: API adı → yerleşim alanı (db.js bu adları kullanır)
const SIRALAMALAR = ['rakim', 'nufus', 'ad'];
const YONLER = ['asc', 'desc'];

// =====================================================================
// İŞLEYİCİLER — her biri (baglam) alır, JSON'a çevrilecek veriyi döner
// baglam = { db, req, parametreler, sorgu }
// =====================================================================

function saglik() {
  return { ok: true };
}

// GET /api/yerlesimler?ilce=&tur=&sirala=&yon=   (ister 1.2)
function yerlesimlerListe({ db, sorgu }) {
  const tur = listedeOlmali(sorguDegeri(sorgu, 'tur'), TURLER, 'tur');
  const sirala = listedeOlmali(sorguDegeri(sorgu, 'sirala'), SIRALAMALAR, 'sirala');
  const yon = listedeOlmali(sorguDegeri(sorgu, 'yon'), YONLER, 'yon') ?? 'asc';
  const ham = sorguDegeri(sorgu, 'ilce');
  const ilce = ilceEsle(ham, meta(db).ilceler) ?? ham; // "guroymak" → "Güroymak" (/api/hava ile aynı esneklik)
  return yerlesimListele(db, { ilce, tur, sirala, yon });
}

// GET /api/yerlesimler/:id   (ister 1.6: bağlı yollar + komşular)
function yerlesimDetayi({ db, parametreler }) {
  const detay = yerlesimDetay(db, parametreler.id);
  if (!detay) throw bulunamadi(`Yerleşim bulunamadı: ${parametreler.id}`);
  return detay;
}

// GET /api/yollar?durum=&tip=&hava_bolgesi=   (ister 1.3)
function yollarListe({ db, sorgu }) {
  const durum = listedeOlmali(sorguDegeri(sorgu, 'durum'), DURUMLAR, 'durum');
  const tip = listedeOlmali(sorguDegeri(sorgu, 'tip'), TIPLER, 'tip');
  const ham = sorguDegeri(sorgu, 'hava_bolgesi');
  const hava_bolgesi = ilceEsle(ham, meta(db).hava_bolgeleri) ?? ham;
  return yolListele(db, { durum, tip, hava_bolgesi });
}

// GET /api/yollar/:id
function yolDetayi({ db, parametreler }) {
  const yol = yolGetir(db, parametreler.id);
  if (!yol) throw bulunamadi(`Yol bulunamadı: ${parametreler.id}`);
  return yol;
}

// PATCH|PUT /api/yollar/:id/durum  ve  /api/yollar/:id   (ister 1.5)
// Sıra: 1) yol var mı (404)  2) gövde JSON mu (400)  3) alanlar geçerli mi (400)
async function yolDurumDegistir({ db, req, parametreler }) {
  const metin = await govdeOku(req);
  const mevcut = yolGetir(db, parametreler.id);
  if (!mevcut) throw bulunamadi(`Yol bulunamadı: ${parametreler.id}`);

  const govde = jsonCoz(metin);
  if (typeof govde.durum !== 'string' || !DURUMLAR.includes(govde.durum)) {
    throw gecersiz(`Geçersiz durum değeri: ${JSON.stringify(govde.durum ?? null)}. ` +
      `Geçerli değerler: ${DURUMLAR.join(', ')}.`);
  }
  const kim = zorunluMetin(govde, 'kim', 100);
  const gerekce = zorunluMetin(govde, 'gerekce', 500);
  if (govde.durum === mevcut.durum) {
    throw gecersiz(`Yol ${mevcut.id} zaten "${mevcut.durum}" durumunda; değişiklik yok.`);
  }

  const sonuc = yolDurumGuncelle(db, mevcut.id, { durum: govde.durum, kim, gerekce });
  if (!sonuc) throw bulunamadi(`Yol bulunamadı: ${parametreler.id}`);
  return sonuc; // { yol, gecmis_kaydi }
}

// GET /api/yollar/:id/gecmis
function yolGecmisListe({ db, parametreler }) {
  if (!yolGetir(db, parametreler.id)) throw bulunamadi(`Yol bulunamadı: ${parametreler.id}`);
  return yolGecmisi(db, parametreler.id);
}

// =====================================================================
// YÖNLENDİRME (router) — yeni uç nokta = yeni satır
// =====================================================================
const ROTALAR = [
  { yontem: 'GET', yol: '/api/health', isleyici: saglik },
  { yontem: 'GET', yol: '/api/meta', isleyici: ({ db }) => meta(db) },
  { yontem: 'GET', yol: '/api/graf', isleyici: ({ db }) => graf(db) },
  { yontem: 'GET', yol: '/api/yerlesimler', isleyici: yerlesimlerListe },
  { yontem: 'GET', yol: '/api/yerlesimler/:id', isleyici: yerlesimDetayi },
  { yontem: 'GET', yol: '/api/yollar', isleyici: yollarListe },
  { yontem: 'GET', yol: '/api/yollar/:id', isleyici: yolDetayi },
  { yontem: 'PATCH', yol: '/api/yollar/:id', isleyici: yolDurumDegistir },
  { yontem: 'PUT', yol: '/api/yollar/:id', isleyici: yolDurumDegistir },
  { yontem: 'PATCH', yol: '/api/yollar/:id/durum', isleyici: yolDurumDegistir },
  { yontem: 'PUT', yol: '/api/yollar/:id/durum', isleyici: yolDurumDegistir },
  { yontem: 'GET', yol: '/api/yollar/:id/gecmis', isleyici: yolGecmisListe },
  // Geçmiş: filtresiz çağrı M1 ile aynı; ?kim=&yol=&limit= filtreleri eklendi
  { yontem: 'GET', yol: '/api/gecmis', isleyici: m2.gecmisListe },

  // --- Modül 2: hava, risk motoru ve rota (işleyiciler rotalar-m2.js'te) ---
  // Görev örneği /api öneki olmadan yazılmış: GET /hava da aynı işleyiciye gider
  { yontem: 'GET', yol: '/api/hava', isleyici: m2.havaListesi },
  { yontem: 'GET', yol: '/hava', isleyici: m2.havaListesi },
  { yontem: 'GET', yol: '/api/risk', isleyici: m2.riskListesi },
  { yontem: 'GET', yol: '/api/risk/kurallar', isleyici: m2.riskKurallari },
  { yontem: 'GET', yol: '/api/yollar/:id/risk', isleyici: m2.yolRiskDetay },
  { yontem: 'GET', yol: '/api/rota', isleyici: m2.rota },
  { yontem: 'GET', yol: '/api/rota/koyler', isleyici: m2.koylerinRotalari },
  // S1: kayıtlı duruma göre izole köyler (?kapat=&ac= benzetimi, yazmaz) — kapatma.js
  { yontem: 'GET', yol: '/api/analiz/izole-koyler', isleyici: izoleKoyAnalizi },
  // S1: valilik kapatma listesini içe aktar (tek transaction, ya hep ya hiç)
  { yontem: 'POST', yol: '/api/kapatma/ice-aktar', isleyici: kapatmaIceAktarIsleyici },

  // --- Sürpriz görevlere hazırlık: istatistik, CSV, toplu değişiklik ---
  { yontem: 'GET', yol: '/api/istatistik', isleyici: m2.istatistikler },
  { yontem: 'POST', yol: '/api/yollar/toplu-durum', isleyici: m2.topluDurum },
  // CSV: JSON listeleriyle AYNI filtreler (aynı işleyici), sadece biçim farklı
  { yontem: 'GET', yol: '/api/yollar.csv', isleyici: (b) => m2.yollarCsv(b, yollarListe(b)) },
  {
    yontem: 'GET', yol: '/api/yerlesimler.csv',
    isleyici: (b) => m2.yerlesimlerCsv(b, yerlesimlerListe(b)),
  },
  { yontem: 'GET', yol: '/api/gecmis.csv', isleyici: m2.gecmisCsv },

  // --- Modül 3: /health, anahtarlı /ic/* uçları ve /api/ajan/* vekili (ic.js) ---
  ...IC_ROTALAR,
].map((rota) => ({ ...rota, ...kalipDerle(rota.yol) }));

async function apiIsle(db, req, res, url, ayar) {
  // Sondaki "/" farkı sorun olmasın: /api/yollar/ == /api/yollar
  const yol = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
  if (icYoluMu(yol) || yol.startsWith('/api/ajan/')) istekLogla(req, res, yol, ayar);
  // İç uçlarda anahtar, 404/405'ten ÖNCE: anahtarsız istek hangi adresin var olduğunu da öğrenemez
  if (icYoluMu(yol)) anahtarDogrula(req, ayar);
  const { rota, parametreler } = rotaBul(ROTALAR, req.method, yol);
  const veri = await rota.isleyici({ db, req, parametreler, sorgu: url.searchParams, ayar });
  // CSV gibi JSON olmayan cevaplar olduğu gibi gönderilir
  if (veri instanceof HamCevap) return veri.gonder(res);
  jsonGonder(res, 200, veri);
}

// =====================================================================
// STATİK DOSYALAR (frontend/)
// =====================================================================
function metinGonder(res, kod, metin) {
  res.writeHead(kod, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(metin);
}

async function statikIsle(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return metinGonder(res, 405, 'Yöntem desteklenmiyor');
  }
  let istenen;
  try { istenen = decodeURIComponent(url.pathname); }
  catch { return metinGonder(res, 400, 'Bozuk URL'); }
  if (istenen.includes('\0')) return metinGonder(res, 400, 'Bozuk URL');

  // Klasör dışına çıkma (../) engeli: çözülmüş yol frontend/ içinde kalmalı
  let dosya = resolve(FRONTEND, '.' + normalize('/' + istenen));
  if (dosya !== FRONTEND && !dosya.startsWith(FRONTEND + sep)) {
    return metinGonder(res, 403, 'Erişim reddedildi');
  }
  try {
    // "/" veya klasör istenirse içindeki index.html verilir
    if ((await stat(dosya)).isDirectory()) dosya = join(dosya, 'index.html');
    const icerik = await readFile(dosya);
    res.writeHead(200, {
      'Content-Type': MIME[extname(dosya).toLowerCase()] || 'application/octet-stream',
      'Content-Length': icerik.length,
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : icerik);
  } catch {
    metinGonder(res, 404, 'Dosya bulunamadı');
  }
}

// =====================================================================
// SUNUCU
// =====================================================================

// Testlerin de kullanabilmesi için sunucu bir fonksiyonla kurulur.
// secenekler (Modül 3, hepsi isteğe bağlı; yoksa ortam değişkenleri):
//   { servisAnahtari, ajanUrl, havaArizasi, ajanZamanAsimiMs, log }
export function sunucuOlustur(db, secenekler = {}) {
  const ayar = icAyarlari(secenekler); // arıza bayrağı dahil: bu sunucuya özel
  return createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return hataGonder(res, 400, 'Geçersiz URL.');
    }
    const api = url.pathname === '/api' || url.pathname.startsWith('/api/')
      || HAVA_TAKMA_ADI.test(url.pathname) || servisYoluMu(url.pathname);
    try {
      // Tarayıcının CORS ön kontrolü (preflight)
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS);
        return res.end();
      }
      if (api) await apiIsle(db, req, res, url, ayar);
      else await statikIsle(req, res, url);
    } catch (hata) {
      if (res.headersSent) return res.end();
      if (hata instanceof HttpHata) {
        return hataGonder(res, hata.kod, hata.message, hata.basliklar, hata.ayrintilar);
      }
      console.error('Beklenmeyen hata:', hata);
      hataGonder(res, 500, 'Sunucu hatası. Lütfen tekrar deneyin.');
    }
  });
}

// Doğrudan çalıştırıldıysa: DB'yi aç, boşsa içe aktar, dinlemeye başla
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const db = dbAc();
  // Boşsa her şeyi; Modül 1'den kalma veritabanında sadece hava.json'u yükler
  const aktarilan = bossaIceAktar(db);
  if (aktarilan?.yerlesim) {
    console.log(`İlk çalıştırma: ${aktarilan.yerlesim} yerleşim, ${aktarilan.yol} yol içe aktarıldı.`);
  } else if (aktarilan?.hava) {
    console.log(`Hava verisi içe aktarıldı: ${aktarilan.hava} saatlik kayıt (data/hava.json).`);
  }
  const port = Number(process.env.PORT) || 3000;
  const ayar = icAyarlari();
  if (ayar.varsayilanAnahtar) {
    console.warn('UYARI: SERVIS_ANAHTARI tanımlı değil; geliştirme anahtarı kullanılıyor (üretimde değiştirin).');
  }
  if (ayar.ariza.hava) console.warn('UYARI: HAVA_ARIZA=1 → hava kaynağı arızalı başlatıldı (benzetim).');
  const sunucu = sunucuOlustur(db, { log: true });
  sunucu.listen(port, () => {
    console.log(`Kış Kalkanı çalışıyor → http://localhost:${port}  (API: /api, iç uçlar: /ic, ajan: ${ayar.ajanUrl})`);
  });
  // Ctrl+C ile düzgün kapanış: bağlantıları ve veritabanını kapat
  const kapat = () => {
    sunucu.close(() => { db.close(); process.exit(0); });
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', kapat);
  process.on('SIGTERM', kapat);
}
