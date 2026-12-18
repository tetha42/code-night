// =====================================================================
// Kış Kalkanı — Modül 3: iç servis uçları ve ajan vekili (ic.js)
// ---------------------------------------------------------------------
// Çekirdek servis (veri + risk + rota) ile ajan servisi arasındaki köprü.
//
//   /ic/*         → ajanın ARAÇ olarak çağırdığı uçlar. Hepsi paylaşılan
//                   anahtar ister (X-Servis-Anahtari); anahtar 404/405
//                   kontrolünden ÖNCE bakılır → anahtarsız istek hiçbir şey
//                   öğrenemez (hangi adreslerin var olduğunu bile).
//   /api/ajan/*   → tarayıcının ajanla konuştuğu açık uçlar. Çekirdek isteği
//                   anahtarı ekleyerek ajana iletir (vekil); tarayıcı anahtarı
//                   hiç görmez.
//   /health       → servis ayakta mı (docker compose sağlık kontrolü)
//
// Sayıların tek kaynağı motordur: burada da hesap YAPILMAZ. Risk → risk.js,
// rota → graf.js; bu dosya yalnız girdiyi doğrular ve cevabı biçimler.
//
// HAVA (ister 3.5): ajan havayı GET /ic/hava ile ayrı alır, kendi "son bilinen"
// önbelleğine yazar ve rota/risk çağrısında gövdede geri verir. Gövdedeki
// `hava` alanının üç anlamı vardır:
//   dizi       → risk bu kayıtlarla hesaplanır (kaydı olmayan bölge: hava etkisi yok)
//   verilmemiş → çekirdeğin kendi veritabanındaki o saatin havası
//   null       → hava etkisi hiç katılmaz (yalnız yol tipi + rakım + gece + elle durum)
// "Hava arızası" bayrağı hava kaynağını bilerek bozar: /ic/hava ve havası
// verilmemiş hesaplar 503 döner. Bayrak sunucu örneği başınadır (testler
// paralel sunucu kurabilir); HAVA_ARIZA=1 ile açık başlar.
// =====================================================================
import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpHata, HamCevap, bulunamadi, gecersiz, govdeOku, jsonCoz } from './http-ortak.js';
import { yerlesimListele, yerlesimGetir, yolListele } from './db.js';
import { saatCoz, ilceAnahtari, durumSayimi, HAVA_ALANLARI } from './risk.js';
import { ARACLAR, aracCoz, enYakinHastane, kullanilabilirMi } from './graf.js';
import * as depo from './depo-m2.js';
import { rotaCevabi, saatSorgu } from './rotalar-m2.js';

// Ortamda SERVIS_ANAHTARI yoksa iki servis de bunu kullanır (yalnız geliştirme)
export const VARSAYILAN_ANAHTAR = 'kis-kalkani-gelistirme-anahtari';
export const VARSAYILAN_AJAN_URL = 'http://127.0.0.1:3100';
const ANAHTAR_BASLIGI = 'x-servis-anahtari'; // Node başlık adlarını küçük harfle verir
const AJAN_ZAMAN_ASIMI_MS = 20_000;
const HAVA_KAYIT_SINIRI = 500; // 24 saat × 7 ilçe = 168; fazlası bozuk istektir

// =====================================================================
// AYARLAR — sunucu örneği başına (global durum yok)
// secenekler: { servisAnahtari, ajanUrl, havaArizasi, ajanZamanAsimiMs, log }
// =====================================================================
export function icAyarlari(secenekler = {}, ortam = process.env) {
  const anahtar = secenekler.servisAnahtari ?? (ortam.SERVIS_ANAHTARI?.trim() || VARSAYILAN_ANAHTAR);
  const ajanUrl = secenekler.ajanUrl ?? (ortam.AJAN_URL?.trim() || VARSAYILAN_AJAN_URL);
  return {
    anahtar,
    varsayilanAnahtar: anahtar === VARSAYILAN_ANAHTAR,
    ajanUrl: ajanUrl.replace(/\/+$/, ''),
    ajanZamanAsimiMs: secenekler.ajanZamanAsimiMs ?? AJAN_ZAMAN_ASIMI_MS,
    ariza: { hava: secenekler.havaArizasi ?? ortam.HAVA_ARIZA === '1' },
    log: secenekler.log ?? false,
  };
}

// /ic/... ve /health API sayılır (statik dosya aranmaz)
export const icYoluMu = (yol) => yol === '/ic' || yol.startsWith('/ic/');
export const servisYoluMu = (yol) => icYoluMu(yol) || /^\/health\/?$/.test(yol);

// =====================================================================
// KİMLİK DOĞRULAMA — paylaşılan anahtar, sabit zamanlı karşılaştırma
// İki taraf önce SHA-256 özetine çevrilir: timingSafeEqual eşit uzunluk ister
// ve böylece süre anahtarın uzunluğunu da ele vermez.
// =====================================================================
const ozet = (metin) => createHash('sha256').update(String(metin), 'utf8').digest();

export function anahtarDogruMu(gelen, beklenen) {
  if (typeof gelen !== 'string' || gelen === '') return false;
  return timingSafeEqual(ozet(gelen), ozet(beklenen));
}

export function anahtarDogrula(req, ayar) {
  if (!anahtarDogruMu(req.headers[ANAHTAR_BASLIGI], ayar.anahtar)) {
    throw new HttpHata(401, 'Servis anahtarı eksik ya da yanlış (X-Servis-Anahtari başlığı).');
  }
}

// Servisler arası trafik tek satırla loglanır: "[ic] POST /ic/rota → 200 (4 ms)"
export function istekLogla(req, res, yol, ayar) {
  if (!ayar.log) return;
  const baslangic = performance.now();
  res.on('finish', () => {
    const sure = Math.round(performance.now() - baslangic);
    console.log(`[ic] ${new Date().toISOString()} ${req.method} ${yol} → ${res.statusCode} (${sure} ms)`);
  });
}

// =====================================================================
// GÖVDE ALANLARI (geçersiz değer → 400, açık Türkçe mesajla)
// =====================================================================
const havaArizasi = () => new HttpHata(503, 'Hava verisi alınamıyor.');

function saatAlani(govde) {
  if (govde.saat === undefined || govde.saat === null || govde.saat === '') {
    throw gecersiz('"saat" alanı zorunlu: 0–23 arası saat (ör. 10 ya da "10:00").');
  }
  const saat = saatCoz(govde.saat);
  if (saat === null) throw gecersiz(`Geçersiz saat: ${JSON.stringify(govde.saat)}. 0–23 arası tam saat olmalı.`);
  return saat;
}

function aracAlani(govde) {
  const arac = aracCoz(govde.arac);
  if (!arac) {
    throw gecersiz(`Geçersiz arac değeri: ${JSON.stringify(govde.arac ?? null)}. ` +
      `Geçerli değerler: ${Object.keys(ARACLAR).join(', ')} (ambulans = 4x4).`);
  }
  return arac;
}

// Kaynak yerleşim: yoksa 404 (değer kontrollerinden önce)
function kaynakAlani(db, govde) {
  const ham = typeof govde.kaynak === 'string' ? govde.kaynak.trim() : '';
  if (!ham) throw gecersiz('"kaynak" alanı zorunlu: yerleşim id\'si (ör. "K06").');
  const kaynak = yerlesimGetir(db, ham) ?? yerlesimGetir(db, ham.toUpperCase());
  if (!kaynak) throw bulunamadi(`Yerleşim bulunamadı: ${ham}`);
  return kaynak;
}

// Gövdedeki hava kayıtları → Map(ilçe anahtarı → kayıt), yalnız istenen saat.
// Kaydın saati (`saat` ya da `zaman`) varsa ve istenen saat değilse atlanır;
// böylece ajan 24 saatlik önbelleğin tamamını da yollayabilir.
export function havaKayitlariCoz(liste, saat) {
  if (!Array.isArray(liste)) throw gecersiz('"hava" alanı kayıt dizisi ya da null olmalı.');
  if (liste.length > HAVA_KAYIT_SINIRI) {
    throw gecersiz(`"hava" en fazla ${HAVA_KAYIT_SINIRI} kayıt olabilir (gelen: ${liste.length}).`);
  }
  const harita = new Map();
  liste.forEach((k, i) => {
    const yer = `"hava" ${i}. kayıt`;
    if (!k || typeof k !== 'object' || Array.isArray(k)) throw gecersiz(`${yer} bir nesne olmalı.`);
    if (typeof k.ilce !== 'string' || !k.ilce.trim()) throw gecersiz(`${yer}: "ilce" zorunlu.`);
    for (const alan of HAVA_ALANLARI) {
      if (typeof k[alan] !== 'number' || !Number.isFinite(k[alan])) throw gecersiz(`${yer}: "${alan}" sayı olmalı.`);
    }
    // Fiziksel olmayan değer sessizce "hava etkisi yok" gibi hesaplanmasın
    if (k.kar_cm < 0 || k.ruzgar_kmh < 0 || Math.abs(k.sicaklik_c) > 60) throw gecersiz(`${yer}: kar ve rüzgâr eksi olamaz, sıcaklık −60…60 °C arasında olmalı.`);
    const hamSaat = k.saat ?? k.zaman;
    if (hamSaat !== undefined && hamSaat !== null) {
      const kayitSaati = saatCoz(hamSaat);
      if (kayitSaati === null) throw gecersiz(`${yer}: geçersiz saat ${JSON.stringify(hamSaat)}.`);
      if (kayitSaati !== saat) return;
    }
    const anahtar = ilceAnahtari(k.ilce);
    if (harita.has(anahtar)) throw gecersiz(`${yer}: ${k.ilce} için bu saatte birden fazla kayıt var.`);
    harita.set(anahtar, { ilce: k.ilce.trim(), kar_cm: k.kar_cm, ruzgar_kmh: k.ruzgar_kmh, sicaklik_c: k.sicaklik_c });
  });
  return harita;
}

// `hava` alanının üç anlamı (dosya başına bakın). Dönüş: saatlikRisk'e verilecek
// Map (undefined = veritabanı) + cevapta gösterilecek bilgi.
function havaAlani(govde, saat, ayar) {
  if (govde.hava === undefined) {
    if (ayar.ariza.hava) throw havaArizasi();
    return { hava: undefined, hava_kullanildi: true, hava_kaynagi: 'cekirdek' };
  }
  if (govde.hava === null) return { hava: new Map(), hava_kullanildi: false, hava_kaynagi: 'yok' };
  // İstenen saate uyan kayıt kalmadıysa (ya da dizi boşsa) hava etkisi yoktur: cevap bunu doğru söylesin
  const hava = havaKayitlariCoz(govde.hava, saat);
  return { hava, hava_kullanildi: hava.size > 0, hava_kaynagi: 'govde' };
}

const govdeNesnesi = async (req) => jsonCoz(await govdeOku(req));
const kisa = (y) => (y ? { id: y.id, ad: y.ad } : null);

// =====================================================================
// İÇ UÇLAR (anahtarlı)
// =====================================================================

// GET /ic/yerlesimler → ad eşleştirme için kısa liste (23 kayıt)
function icYerlesimler({ db }) {
  return yerlesimListele(db).map((y) => ({ id: y.id, ad: y.ad, ilce: y.ilce, tur: y.tur, hastane: y.hastane }));
}

// GET /ic/yollar → 30 yol, durum = kayıtlı (elle girilen) durum
function icYollar({ db }) {
  return yolListele(db);
}

// GET /ic/hava?saat=10 → o saatin 7 ilçe kaydı; saat yoksa 168 kaydın hepsi
function icHava({ db, sorgu, ayar }) {
  const saat = saatSorgu(sorgu, { zorunlu: false }); // önce 400
  if (ayar.ariza.hava) throw havaArizasi(); // sonra kaynak arızası
  if (saat === undefined) return { kayitlar: depo.havaListele(db) };
  return { ...depo.saatBilgisi(saat), kayitlar: depo.havaListele(db, { saat }) };
}

// Arıza bayrağı: GET → { hava }, POST { hava: bool } → yeni durum
function arizaDurumu({ ayar }) {
  return { hava: ayar.ariza.hava };
}

async function arizaDegistir({ req, ayar }) {
  // JSON içerik türü zorunlu: başka bir sitedeki sayfa "basit istek"le (ön kontrolsüz) bayrağı açamasın
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new HttpHata(415, 'Bu uç yalnız "Content-Type: application/json" kabul eder.');
  }
  const govde = await govdeNesnesi(req);
  if (typeof govde.hava !== 'boolean') throw gecersiz('"hava" alanı true ya da false olmalı.');
  if (ayar.log && govde.hava !== ayar.ariza.hava) {
    console.log(`[ic] hava arızası benzetimi ${govde.hava ? 'AÇILDI' : 'kapatıldı'}`);
  }
  ayar.ariza.hava = govde.hava;
  return arizaDurumu({ ayar });
}

// ---------------------------------------------------------------------
// GEREKÇE VERİSİ — ajan "hangi yol neden kapalı?" cümlesini buradan kurar.
//   rota_yollari : seçilen rotanın yolları, sırayla, tam risk kaydıyla
//   ideal        : hiçbir yol kapalı/riskli olmasaydı gidilecek en kısa rota
//   engeller     : ideal_rotada → ideal rotada olup bu araçla kullanılamayan
//                  (ya da riskli olduğu için ×1,5 pahalılaşan) yollar
//                  sinirda      → ULAŞILAMAZ'da ulaşılan bölgeyi dışarıya
//                  bağlayan ama kullanılamayan yollar
//   Her engelde `kullanilabilir`: bu araç o yoldan geçebilir mi.
// ---------------------------------------------------------------------
export function gerekceVerisi(g, cevap, arac, havaBilgisi) {
  const risk = new Map(g.risk.map((y) => [y.id, y]));
  const hepsiAcik = g.yollar.map((y) => ({ ...y, durum: 'acik' }));
  const i = enYakinHastane({ kaynak: cevap.kaynak.id, arac, yollar: hepsiAcik, hastaneler: g.hastaneler });
  const ideal = i.ulasilabilir
    ? { hedef: kisa(g.yerlesimMap.get(i.hedef)), toplam_km: i.km, yollar: i.yollar }
    : null;

  const engeller = [];
  const eklenen = new Set();
  const ekle = (id, neden) => {
    if (eklenen.has(id)) return;
    eklenen.add(id);
    const y = risk.get(id);
    engeller.push({ ...y, neden, kullanilabilir: kullanilabilirMi(arac, y.durum) });
  };
  // ULAŞILAMAZ'da asıl sebep sınırdaki yollardır: önce onlar
  for (const e of cevap.engelleyen_yollar ?? []) ekle(e.id, 'sinirda');
  for (const id of ideal?.yollar ?? []) if (risk.get(id).durum !== 'acik') ekle(id, 'ideal_rotada');

  return {
    hava_kullanildi: havaBilgisi.hava_kullanildi,
    hava_kaynagi: havaBilgisi.hava_kaynagi,
    rota_yollari: cevap.yollar.map((id) => risk.get(id)),
    ideal,
    engeller,
  };
}

// POST /ic/rota { kaynak, arac, saat, hava? } → /api/rota cevabı + gerekce_verisi
async function icRota({ db, req, ayar }) {
  const govde = await govdeNesnesi(req);
  const kaynak = kaynakAlani(db, govde); // önce 404
  const arac = aracAlani(govde); // sonra 400
  const saat = saatAlani(govde);
  const havaBilgisi = havaAlani(govde, saat, ayar);
  const g = depo.rotaGirdisi(db, saat, havaBilgisi.hava);
  const cevap = rotaCevabi(g, kaynak.id, arac, saat);
  return { ...cevap, gerekce_verisi: gerekceVerisi(g, cevap, arac, havaBilgisi) };
}

// POST /ic/risk { saat, hava? } → 30 yolun risk kaydı + durum sayıları
async function icRisk({ db, req, ayar }) {
  const govde = await govdeNesnesi(req);
  const saat = saatAlani(govde);
  const { hava, hava_kullanildi, hava_kaynagi } = havaAlani(govde, saat, ayar);
  const yollar = depo.saatlikRisk(db, saat, {}, hava);
  return { ...depo.saatBilgisi(saat), hava_kullanildi, hava_kaynagi, yollar, sayilar: durumSayimi(yollar) };
}

// POST /ic/koyler { arac, saat, hava? } → 16 köyün en yakın hastanesi + özet
async function icKoyler({ db, req, ayar }) {
  const govde = await govdeNesnesi(req);
  const arac = aracAlani(govde);
  const saat = saatAlani(govde);
  const { hava, hava_kullanildi, hava_kaynagi } = havaAlani(govde, saat, ayar);
  const g = depo.rotaGirdisi(db, saat, hava);
  const koyler = g.koyler.map((id) => {
    const y = g.yerlesimMap.get(id);
    const r = enYakinHastane({ kaynak: id, arac, yollar: g.yollar, hastaneler: g.hastaneler });
    return {
      id, ad: y.ad, ilce: y.ilce, nufus: y.nufus,
      ulasilabilir: r.ulasilabilir,
      hedef: r.ulasilabilir ? kisa(g.yerlesimMap.get(r.hedef)) : null,
      maliyet: r.maliyet,
      yollar: r.yollar,
    };
  });
  const kopuk = koyler.filter((k) => !k.ulasilabilir);
  return {
    ...depo.saatBilgisi(saat), arac, hava_kullanildi, hava_kaynagi,
    koyler,
    ozet: {
      toplam: koyler.length,
      ulasilamayan: kopuk.length,
      ulasilamayan_nufus: kopuk.reduce((t, k) => t + (k.nufus ?? 0), 0),
    },
  };
}

// =====================================================================
// AJAN VEKİLİ (açık uçlar) — anahtarı çekirdek ekler, tarayıcı görmez
// Ajanın durum kodu ve JSON gövdesi aynen döner; ulaşılamaz/zaman aşımı → 502.
// =====================================================================
const AJAN_CEVAP_SINIRI = 2 * 1024 * 1024; // ajan cevabı bundan büyükse 502 (bellek koruması)
async function ajanaIlet(ayar, yol, { yontem = 'GET', govde } = {}) {
  const basliklar = { 'X-Servis-Anahtari': ayar.anahtar };
  if (govde !== undefined) basliklar['Content-Type'] = 'application/json; charset=utf-8';
  let cevap;
  let metin;
  try {
    cevap = await fetch(ayar.ajanUrl + yol, {
      method: yontem, headers: basliklar, body: govde,
      redirect: 'manual', // yönlendirme izlenmez: anahtar başka adrese taşınmasın
      signal: AbortSignal.timeout(ayar.ajanZamanAsimiMs),
    });
    if (cevap.status >= 300 && cevap.status < 400) throw new Error('yönlendirme');
    if (Number(cevap.headers.get('content-length')) > AJAN_CEVAP_SINIRI) throw new Error('çok büyük');
    metin = await cevap.text();
    if (metin.length > AJAN_CEVAP_SINIRI) throw new Error('çok büyük');
  } catch (hata) {
    if (hata?.name === 'TimeoutError') {
      throw new HttpHata(502, `Ajan servisi ${Math.round(ayar.ajanZamanAsimiMs / 1000)} sn içinde cevap vermedi.`);
    }
    throw new HttpHata(502, 'Ajan servisine ulaşılamıyor.');
  }
  try {
    JSON.parse(metin);
  } catch {
    throw new HttpHata(502, 'Ajan servisinden JSON olmayan bir cevap geldi.');
  }
  return new HamCevap(cevap.status, { 'Content-Type': 'application/json; charset=utf-8' }, metin);
}

// POST /api/ajan/sor → ajanın POST /sor (gövde olduğu gibi)
async function ajanSor({ req, ayar }) {
  return ajanaIlet(ayar, '/sor', { yontem: 'POST', govde: await govdeOku(req) });
}

// GET /api/ajan/adimlar?son=50 → ajanın GET /adimlar (sorgu olduğu gibi)
function ajanAdimlar({ sorgu, ayar }) {
  const q = sorgu.toString();
  return ajanaIlet(ayar, `/adimlar${q ? `?${q}` : ''}`);
}

// =====================================================================
// YÖNLENDİRME TABLOSU — server.js kendi ROTALAR dizisine ekler
// =====================================================================
export const IC_ROTALAR = [
  { yontem: 'GET', yol: '/health', isleyici: ({ ayar }) => ({ ok: true, servis: 'cekirdek', hava_arizasi: ayar.ariza.hava }) },
  { yontem: 'GET', yol: '/ic/yerlesimler', isleyici: icYerlesimler },
  { yontem: 'GET', yol: '/ic/yollar', isleyici: icYollar },
  { yontem: 'GET', yol: '/ic/hava', isleyici: icHava },
  { yontem: 'GET', yol: '/ic/ariza', isleyici: arizaDurumu },
  { yontem: 'POST', yol: '/ic/ariza', isleyici: arizaDegistir },
  { yontem: 'POST', yol: '/ic/rota', isleyici: icRota },
  { yontem: 'POST', yol: '/ic/risk', isleyici: icRisk },
  { yontem: 'POST', yol: '/ic/koyler', isleyici: icKoyler },
  // Tarayıcıya açık: ajan vekili + arayüzdeki "hava kesintisi benzetimi" düğmesi
  { yontem: 'POST', yol: '/api/ajan/sor', isleyici: ajanSor },
  { yontem: 'GET', yol: '/api/ajan/durum', isleyici: ({ ayar }) => ajanaIlet(ayar, '/health') },
  { yontem: 'GET', yol: '/api/ajan/adimlar', isleyici: ajanAdimlar },
  { yontem: 'GET', yol: '/api/ajan/ariza', isleyici: arizaDurumu },
  { yontem: 'POST', yol: '/api/ajan/ariza', isleyici: arizaDegistir },
];
