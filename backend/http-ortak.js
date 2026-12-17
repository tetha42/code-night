// =====================================================================
// Kış Kalkanı — HTTP ortak yardımcıları (http-ortak.js)
// ---------------------------------------------------------------------
// server.js (Modül 1), rotalar-m2.js (Modül 2) ve kapatma.js (S1) aynı
// yardımcıları kullanır; tek yerde durdukları için davranış hep aynıdır:
//   • hata sözleşmesi  {hata:{kod, mesaj}}
//   • gövde okuma / JSON çözme
//   • sorgu ve gövde doğrulama (yanlış değer → 400)
//   • CSV üretimi (UTF-8 BOM, doğru tırnaklama)
// =====================================================================

// --- Hata yönetimi -------------------------------------------------------
// İşleyiciler HttpHata fırlatır; ana döngü onu {hata:{kod,mesaj}} gövdesine çevirir.
// `ayrintilar` isteğe bağlıdır (ör. toplu içe aktarmada satır satır hatalar).
export class HttpHata extends Error {
  constructor(kod, mesaj, basliklar = {}, ayrintilar = undefined) {
    super(mesaj);
    this.kod = kod;
    this.basliklar = basliklar;
    this.ayrintilar = ayrintilar;
  }
}
export const bulunamadi = (mesaj) => new HttpHata(404, mesaj);
export const gecersiz = (mesaj, ayrintilar) => new HttpHata(400, mesaj, {}, ayrintilar);

// CORS: frontend başka porttan (ör. python http.server) da çağırabilsin
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

export function jsonGonder(res, kod, veri, basliklar = {}) {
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

export function hataGonder(res, kod, mesaj, basliklar = {}, ayrintilar = undefined) {
  const hata = ayrintilar ? { kod, mesaj, ayrintilar } : { kod, mesaj };
  jsonGonder(res, kod, { hata }, basliklar);
}

// JSON olmayan cevaplar (CSV gibi) için: işleyici bunu döner,
// server.js görünce JSON'a çevirmeden olduğu gibi yollar.
export class HamCevap {
  constructor(kod, basliklar, govde) {
    this.kod = kod;
    this.basliklar = basliklar;
    this.govde = govde;
  }

  gonder(res) {
    const govde = Buffer.from(this.govde, 'utf8');
    res.writeHead(this.kod, {
      ...CORS, 'Content-Length': govde.length, 'Cache-Control': 'no-store', ...this.basliklar,
    });
    res.end(govde);
  }
}

// --- İstek gövdesi -------------------------------------------------------
const GOVDE_SINIRI = 1024 * 1024; // istek gövdesi en fazla 1 MB

// İstek gövdesini ham metin olarak okur (JSON'a çevirmek ayrı adımdır;
// böylece "yol yok → 404" kontrolü gövde doğrulamasından ÖNCE yapılabilir)
export function govdeOku(req) {
  return new Promise((coz, reddet) => {
    const parcalar = [];
    let boyut = 0;
    // Sınır aşılınca gövdenin kalanı saklanmadan okunur ve 413 sonda verilir: bağlantı hemen
    // kesilirse istemci cevabı göremez (ECONNRESET). Aşırı büyük gövdede (16 MB) bağlantı kesilir.
    req.on('data', (parca) => {
      boyut += parca.length;
      if (boyut <= GOVDE_SINIRI) parcalar.push(parca);
      else if (boyut > 16 * GOVDE_SINIRI) req.destroy(new HttpHata(413, 'İstek gövdesi çok büyük (en fazla 1 MB).'));
      else parcalar.length = 0;
    });
    req.on('end', () => (boyut > GOVDE_SINIRI
      ? reddet(new HttpHata(413, 'İstek gövdesi çok büyük (en fazla 1 MB).'))
      : coz(Buffer.concat(parcalar).toString('utf8'))));
    req.on('error', reddet);
  });
}

// Gövde bir JSON NESNESİ olmalı (dizi, sayı, null kabul edilmez)
export function jsonCoz(metin) {
  const veri = jsonCozHerhangi(metin);
  if (!veri || typeof veri !== 'object' || Array.isArray(veri)) {
    throw gecersiz('İstek gövdesi bir JSON nesnesi olmalı.');
  }
  return veri;
}

// Gövde herhangi bir JSON değeri olabilir (toplu içe aktarmada dizi gelir)
export function jsonCozHerhangi(metin) {
  if (!metin || !metin.trim()) throw gecersiz('İstek gövdesi boş; JSON bekleniyor.');
  try {
    // Excel/Notepad'in eklediği BOM karakteri JSON.parse'ı bozmasın
    return JSON.parse(metin.replace(/^\uFEFF/, ''));
  } catch {
    throw gecersiz('İstek gövdesi geçerli bir JSON değil.');
  }
}

// --- Doğrulama yardımcıları ------------------------------------------------
// Sorgu parametresi: boş string "filtre yok" demektir
export function sorguDegeri(sorgu, ad) {
  const deger = sorgu.get(ad);
  return deger === null || deger.trim() === '' ? undefined : deger.trim();
}

// Değer verilmişse izin verilen listede olmalı; değilse 400
export function listedeOlmali(deger, liste, alan) {
  if (deger !== undefined && !liste.includes(deger)) {
    throw gecersiz(`Geçersiz ${alan} değeri: "${deger}". Geçerli değerler: ${liste.join(', ')}.`);
  }
  return deger;
}

// Zorunlu metin alanı: string olmalı, boş olmamalı, çok uzun olmamalı
export function zorunluMetin(govde, alan, enFazla) {
  const deger = govde[alan];
  if (typeof deger !== 'string' || deger.trim() === '') {
    throw gecersiz(`"${alan}" alanı zorunludur ve boş olamaz.`);
  }
  if (deger.trim().length > enFazla) {
    throw gecersiz(`"${alan}" alanı en fazla ${enFazla} karakter olabilir.`);
  }
  return deger.trim();
}

// Gövdedeki bir alan JSON nesnesi olmalı (dizi, null, sayı değil)
export function nesneOlmali(deger, alan) {
  if (!deger || typeof deger !== 'object' || Array.isArray(deger)) {
    throw gecersiz(`"${alan}" alanı bir JSON nesnesi olmalı.`);
  }
  return deger;
}

// Tam sayı sorgu parametresi: ?limit=20. Verilmezse varsayılan; aralık dışı → 400
export function tamSayiSorgu(sorgu, ad, { min, max, varsayilan }) {
  const ham = sorguDegeri(sorgu, ad);
  if (ham === undefined) return varsayilan;
  if (!/^-?\d+$/.test(ham)) throw gecersiz(`"${ad}" bir tam sayı olmalı (gelen: "${ham}").`);
  const sayi = Number(ham);
  if (sayi < min || sayi > max) {
    throw gecersiz(`"${ad}" ${min} ile ${max} arasında olmalı (gelen: ${sayi}).`);
  }
  return sayi;
}

// Virgülle ayrılmış liste: ?kapat=Y14,Y15 → ['Y14','Y15'] (boşlar ve tekrarlar atılır)
export function listeSorgu(sorgu, ad) {
  const ham = sorguDegeri(sorgu, ad);
  if (ham === undefined) return [];
  return [...new Set(ham.split(',').map((s) => s.trim()).filter(Boolean))];
}

// --- CSV -------------------------------------------------------------------
// Excel'in Türkçe karakterleri doğru göstermesi için dosya BOM ile başlar.
const BOM = '\uFEFF';

// Tek hücre: virgül, tırnak, satır sonu veya baş/son boşluk varsa tırnak içine
// alınır; içteki tırnaklar ikilenir (RFC 4180). null/undefined → boş hücre.
export function csvHucre(deger, ayrac = ',') {
  if (deger === null || deger === undefined) return '';
  const metin = typeof deger === 'object' ? JSON.stringify(deger) : String(deger);
  const tirnakGerekli = metin.includes(ayrac) || /["\r\n]/.test(metin) || metin.trim() !== metin;
  return tirnakGerekli ? `"${metin.replace(/"/g, '""')}"` : metin;
}

// Satır listesini CSV metnine çevirir.
//   sutunlar: ['id', 'ad'] ya da [{ alan: 'id', baslik: 'Yol' }]
// Satır sonu CRLF (Excel ve RFC 4180 uyumlu).
export function toCSV(satirlar, sutunlar, ayrac = ',') {
  const tanim = sutunlar.map((s) => (typeof s === 'string' ? { alan: s, baslik: s } : s));
  const satir = (degerler) => degerler.map((d) => csvHucre(d, ayrac)).join(ayrac);
  const govde = [
    satir(tanim.map((s) => s.baslik)),
    ...satirlar.map((r) => satir(tanim.map((s) => r[s.alan]))),
  ];
  return BOM + govde.join('\r\n') + '\r\n';
}

// CSV cevabı: indirilebilir dosya olarak (Content-Disposition)
export function csvCevap(dosyaAdi, metin) {
  return new HamCevap(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${dosyaAdi}"`,
  }, metin);
}

// CSV ayıracı: Türkçe Excel ";" bekler → ?ayrac=noktali_virgul
export const AYRACLAR = { virgul: ',', noktali_virgul: ';' };
export function ayracSorgu(sorgu) {
  const ad = listedeOlmali(sorguDegeri(sorgu, 'ayrac'), Object.keys(AYRACLAR), 'ayrac');
  return AYRACLAR[ad ?? 'virgul'];
}

// --- Yönlendirme yardımcısı --------------------------------------------------
// "/api/yollar/:id" → /^\/api\/yollar\/([^/]+)$/ ve ['id']
export function kalipDerle(yol) {
  const adlar = [];
  const kaynak = yol.split('/').map((parca) => {
    if (parca.startsWith(':')) { adlar.push(parca.slice(1)); return '([^/]+)'; }
    return parca.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/');
  return { kalip: new RegExp(`^${kaynak}$`), adlar };
}

// Yolu eşleşen rotaları sırayla dener; yöntem uyuşmazsa 405, hiç eşleşme yoksa 404.
// rotalar: [{ yontem, kalip, adlar, isleyici }] (server.js'teki ROTALAR tablosu)
export function rotaBul(rotalar, yontem, yol) {
  const izinli = new Set();
  for (const rota of rotalar) {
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

// --- Statik dosya türleri (server.js frontend/ klasörünü sunarken kullanır) ---
export const MIME = {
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
