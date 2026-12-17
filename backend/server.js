// =====================================================================
// Kış Kalkanı — HTTP sunucusu (server.js)
// ---------------------------------------------------------------------
// Bağımlılık yok: node:http + node:sqlite.
//   /api/...  → REST API (JSON, UTF-8)
//   /...      → frontend/ klasöründeki statik dosyalar
// Çalıştırma:  node backend/server.js   (PORT=3000, DB_PATH=backend/data/kiskalkani.db)
//
// Yeni uç nokta eklemek (M2 hava riski, M3 rota): ROTALAR dizisine
// { yontem, yol, isleyici } satırı eklemek yeterli.
// =====================================================================
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  dbAc, bossaIceAktar, DURUMLAR, TIPLER, TURLER,
  yerlesimListele, yerlesimDetay, yolListele, yolGetir, yolDurumGuncelle,
  yolGecmisi, tumGecmis, graf, meta,
} from './db.js';

const BURASI = dirname(fileURLToPath(import.meta.url));
const FRONTEND = resolve(BURASI, '..', 'frontend');
const GOVDE_SINIRI = 1024 * 1024; // istek gövdesi en fazla 1 MB

// Sıralama seçenekleri: API adı → yerleşim alanı (db.js bu adları kullanır)
const SIRALAMALAR = ['rakim', 'nufus', 'ad'];
const YONLER = ['asc', 'desc'];

// --- Hata yönetimi -------------------------------------------------------
// İşleyiciler HttpHata fırlatır; ana döngü onu {hata:{kod,mesaj}} gövdesine çevirir.
export class HttpHata extends Error {
  constructor(kod, mesaj, basliklar = {}) {
    super(mesaj);
    this.kod = kod;
    this.basliklar = basliklar;
  }
}
const bulunamadi = (mesaj) => new HttpHata(404, mesaj);
const gecersiz = (mesaj) => new HttpHata(400, mesaj);

// CORS: frontend başka porttan (ör. python http.server) da çağırabilsin
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

function jsonGonder(res, kod, veri, basliklar = {}) {
  const govde = JSON.stringify(veri);
  res.writeHead(kod, {
    ...CORS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(govde),
    'Cache-Control': 'no-store',
    ...basliklar,
  });
  res.end(govde);
}

function hataGonder(res, kod, mesaj, basliklar = {}) {
  jsonGonder(res, kod, { hata: { kod, mesaj } }, basliklar);
}

// İstek gövdesini ham metin olarak okur (JSON'a çevirmek ayrı adımdır;
// böylece "yol yok → 404" kontrolü gövde doğrulamasından ÖNCE yapılabilir)
function govdeOku(req) {
  return new Promise((coz, reddet) => {
    const parcalar = [];
    let boyut = 0;
    req.on('data', (parca) => {
      boyut += parca.length;
      if (boyut > GOVDE_SINIRI) {
        reddet(new HttpHata(413, 'İstek gövdesi çok büyük (en fazla 1 MB).'));
        req.destroy();
        return;
      }
      parcalar.push(parca);
    });
    req.on('end', () => coz(Buffer.concat(parcalar).toString('utf8')));
    req.on('error', reddet);
  });
}

function jsonCoz(metin) {
  if (!metin || !metin.trim()) throw gecersiz('İstek gövdesi boş; JSON bekleniyor.');
  let veri;
  try {
    veri = JSON.parse(metin);
  } catch {
    throw gecersiz('İstek gövdesi geçerli bir JSON değil.');
  }
  if (!veri || typeof veri !== 'object' || Array.isArray(veri)) {
    throw gecersiz('İstek gövdesi bir JSON nesnesi olmalı.');
  }
  return veri;
}

// --- Doğrulama yardımcıları ------------------------------------------------
// Sorgu parametresi: boş string "filtre yok" demektir
function sorguDegeri(sorgu, ad) {
  const deger = sorgu.get(ad);
  return deger === null || deger.trim() === '' ? undefined : deger.trim();
}

// Değer verilmişse izin verilen listede olmalı; değilse 400
function listedeOlmali(deger, liste, alan) {
  if (deger !== undefined && !liste.includes(deger)) {
    throw gecersiz(`Geçersiz ${alan} değeri: "${deger}". Geçerli değerler: ${liste.join(', ')}.`);
  }
  return deger;
}

// Zorunlu metin alanı: string olmalı, boş olmamalı, çok uzun olmamalı
function zorunluMetin(govde, alan, enFazla) {
  const deger = govde[alan];
  if (typeof deger !== 'string' || deger.trim() === '') {
    throw gecersiz(`"${alan}" alanı zorunludur ve boş olamaz.`);
  }
  if (deger.trim().length > enFazla) {
    throw gecersiz(`"${alan}" alanı en fazla ${enFazla} karakter olabilir.`);
  }
  return deger.trim();
}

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
  const ilce = sorguDegeri(sorgu, 'ilce');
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
  const hava_bolgesi = sorguDegeri(sorgu, 'hava_bolgesi');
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
  { yontem: 'GET', yol: '/api/gecmis', isleyici: ({ db }) => tumGecmis(db) },
].map((rota) => ({ ...rota, ...kalipDerle(rota.yol) }));

// "/api/yollar/:id" → /^\/api\/yollar\/([^/]+)$/ ve ['id']
function kalipDerle(yol) {
  const adlar = [];
  const kaynak = yol.split('/').map((parca) => {
    if (parca.startsWith(':')) { adlar.push(parca.slice(1)); return '([^/]+)'; }
    return parca.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/');
  return { kalip: new RegExp(`^${kaynak}$`), adlar };
}

// Yolu eşleşen rotaları bulur; yöntem uyuşmazsa 405, hiç eşleşme yoksa 404
function rotaBul(yontem, yol) {
  const izinli = new Set();
  for (const rota of ROTALAR) {
    const eslesme = rota.kalip.exec(yol);
    if (!eslesme) continue;
    const parametreler = {};
    rota.adlar.forEach((ad, i) => {
      try { parametreler[ad] = decodeURIComponent(eslesme[i + 1]); }
      catch { throw gecersiz('URL kodlaması bozuk.'); }
    });
    if (rota.yontem === yontem) return { rota, parametreler };
    izinli.add(rota.yontem);
  }
  if (izinli.size) {
    const allow = [...izinli, 'OPTIONS'].join(', ');
    throw new HttpHata(405, `Bu adreste ${yontem} yöntemi desteklenmiyor. İzinli: ${allow}.`,
      { Allow: allow });
  }
  throw bulunamadi(`API adresi bulunamadı: ${yontem} ${yol}`);
}

async function apiIsle(db, req, res, url) {
  // Sondaki "/" farkı sorun olmasın: /api/yollar/ == /api/yollar
  const yol = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
  const { rota, parametreler } = rotaBul(req.method, yol);
  const veri = await rota.isleyici({ db, req, parametreler, sorgu: url.searchParams });
  jsonGonder(res, 200, veri);
}

// =====================================================================
// STATİK DOSYALAR (frontend/)
// =====================================================================
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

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

// Testlerin de kullanabilmesi için sunucu bir fonksiyonla kurulur
export function sunucuOlustur(db) {
  return createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return hataGonder(res, 400, 'Geçersiz URL.');
    }
    const api = url.pathname === '/api' || url.pathname.startsWith('/api/');
    try {
      // Tarayıcının CORS ön kontrolü (preflight)
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS);
        return res.end();
      }
      if (api) await apiIsle(db, req, res, url);
      else await statikIsle(req, res, url);
    } catch (hata) {
      if (res.headersSent) return res.end();
      if (hata instanceof HttpHata) return hataGonder(res, hata.kod, hata.message, hata.basliklar);
      console.error('Beklenmeyen hata:', hata);
      hataGonder(res, 500, 'Sunucu hatası. Lütfen tekrar deneyin.');
    }
  });
}

// Doğrudan çalıştırıldıysa: DB'yi aç, boşsa içe aktar, dinlemeye başla
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const db = dbAc();
  const aktarilan = bossaIceAktar(db);
  if (aktarilan) {
    console.log(`İlk çalıştırma: ${aktarilan.yerlesim} yerleşim, ${aktarilan.yol} yol içe aktarıldı.`);
  }
  const port = Number(process.env.PORT) || 3000;
  const sunucu = sunucuOlustur(db);
  sunucu.listen(port, () => {
    console.log(`Kış Kalkanı çalışıyor → http://localhost:${port}  (API: /api)`);
  });
  // Ctrl+C ile düzgün kapanış: bağlantıları ve veritabanını kapat
  const kapat = () => {
    sunucu.close(() => { db.close(); process.exit(0); });
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', kapat);
  process.on('SIGTERM', kapat);
}
