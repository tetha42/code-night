// =====================================================================
// Kış Kalkanı — Testler için SAHTE çekirdek (ajan/test/sahte-cekirdek.js)
// ---------------------------------------------------------------------
// Ajan testleri gerçek çekirdeğe bağlı olmasın diye /ic/* sözleşmesini
// (bkz. scratchpad SOZLESME.md "ÇEKİRDEK — iç uçlar") bağımsız uygular.
// Sayılar yine GERÇEK kurallarla hesaplanır: risk → backend/risk.js,
// rota → backend/graf.js, veri → data/*.json. Böylece testlerdeki
// beklenen değerler (K06/4x4/10 → Y18, Y17, maliyet 17) gerçekçidir.
//
// Testin kurcalayabildiği durum (sahte.durum):
//   havaAriza   true → /ic/hava ve havası verilmemiş hesaplar 503
//   gecikmeMs   her cevaptan önce bekleme (zaman aşımı testi)
//   bozuk       Set(yol) → o uç JSON olmayan metin döner
// sahte.istekler: gelen her istek { yontem, yol, anahtar, govde } (anahtar
// gönderiliyor mu, hava gövdede mi gibi sorular için).
// =====================================================================
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { yolRiski, ilceAnahtari, saatMetni, zamanMetni, durumSayimi } from '../../backend/risk.js';
import { enYakinHastane, kullanilabilirMi } from '../../backend/graf.js';
import { ajanSunucusu } from '../server.js';

const KOK = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const oku = (ad) => JSON.parse(readFileSync(join(KOK, 'data', ad), 'utf8'));

const hamYerlesim = oku('yerlesimler.json');
export const YERLESIMLER = [
  ...hamYerlesim.merkezler.map((y) => ({ id: y.id, ad: y.ad, ilce: y.ilce, tur: 'merkez', hastane: true, nufus: null })),
  ...hamYerlesim.koyler.map((y) => ({ id: y.id, ad: y.ad, ilce: y.ilce, tur: 'koy', hastane: false, nufus: y.nufus })),
];
const YER = new Map(YERLESIMLER.map((y) => [y.id, y]));
export const YOLLAR = oku('yollar.json')
  .map((y) => ({ ...y, baslangic_ad: YER.get(y.baslangic).ad, bitis_ad: YER.get(y.bitis).ad }))
  .sort((a, b) => (a.id < b.id ? -1 : 1));
export const HAVA = oku('hava.json').map((k) => ({ ...k, saat: Number(k.zaman.slice(11, 13)) }));
const HASTANELER = YERLESIMLER.filter((y) => y.hastane).map((y) => y.id);
const kisa = (y) => (y ? { id: y.id, ad: y.ad } : null);

// --- Hesap: verilen (ya da kendi) havayla 30 yolun risk kaydı -------------------
function havaHaritasi(govdeHavasi, saat) {
  const kayitlar = govdeHavasi === undefined ? HAVA.filter((k) => k.saat === saat) : (govdeHavasi ?? []);
  const harita = new Map();
  for (const k of kayitlar) {
    if (k.saat !== undefined && k.saat !== saat) continue; // başka saatin kaydı atlanır (gerçek çekirdek gibi)
    harita.set(ilceAnahtari(k.ilce), { kar_cm: k.kar_cm, ruzgar_kmh: k.ruzgar_kmh, sicaklik_c: k.sicaklik_c });
  }
  return harita;
}

export function riskler(saat, govdeHavasi) {
  const harita = havaHaritasi(govdeHavasi, saat);
  return YOLLAR.map((y) => {
    const hava = harita.get(ilceAnahtari(y.hava_bolgesi)) ?? null;
    const { baslangic, bitis, baslangic_ad: ba, bitis_ad: bi, uzunluk_km, tip, en_yuksek_rakim_m, hava_bolgesi } = y;
    return {
      id: y.id, baslangic, bitis, baslangic_ad: ba, bitis_ad: bi, uzunluk_km, tip, en_yuksek_rakim_m, hava_bolgesi,
      hava, ...yolRiski(y, hava, saat),
    };
  });
}

export function rotaHesapla(kaynak, arac, saat, govdeHavasi) {
  const risk = riskler(saat, govdeHavasi);
  const yollar = risk.map((y) => ({ id: y.id, baslangic: y.baslangic, bitis: y.bitis, uzunluk_km: y.uzunluk_km, durum: y.durum }));
  const r = enYakinHastane({ kaynak, arac, yollar, hastaneler: HASTANELER });
  const temel = {
    kaynak: { id: kaynak, ad: YER.get(kaynak).ad, ilce: YER.get(kaynak).ilce, tur: YER.get(kaynak).tur },
    arac, saat, saat_metni: saatMetni(saat), zaman: zamanMetni(saat),
  };
  const cevap = r.ulasilabilir
    ? {
      ...temel, ulasilabilir: true, sonuc: r.hedef, hedef: { id: r.hedef, ad: YER.get(r.hedef).ad },
      maliyet: r.maliyet, toplam_km: r.km, yollar: r.yollar,
      duraklar: r.dugumler.map((id) => ({ id, ad: YER.get(id).ad })), adimlar: r.adimlar,
      diger_hastaneler: r.siralama.slice(1).map((s) => ({ id: s.hastane, ad: YER.get(s.hastane).ad, maliyet: s.maliyet, yollar: s.yollar })),
    }
    : {
      ...temel, ulasilabilir: false, sonuc: 'ULAŞILAMAZ', hedef: null, maliyet: null, toplam_km: null,
      yollar: [], duraklar: [], adimlar: [], engelleyen_yollar: r.engelleyen_yollar,
    };
  // gerekce_verisi: ideal rota (hepsi açık) + engeller
  const harita = new Map(risk.map((y) => [y.id, y]));
  const i = enYakinHastane({ kaynak, arac, yollar: yollar.map((y) => ({ ...y, durum: 'acik' })), hastaneler: HASTANELER });
  const ideal = i.ulasilabilir ? { hedef: kisa(YER.get(i.hedef)), toplam_km: i.km, yollar: i.yollar } : null;
  const engeller = [];
  const ekle = (id, neden) => {
    if (engeller.some((e) => e.id === id)) return;
    const y = harita.get(id);
    engeller.push({ ...y, neden, kullanilabilir: kullanilabilirMi(arac, y.durum) });
  };
  for (const e of cevap.engelleyen_yollar ?? []) ekle(e.id, 'sinirda');
  for (const id of ideal?.yollar ?? []) if (harita.get(id).durum !== 'acik') ekle(id, 'ideal_rotada');
  cevap.gerekce_verisi = {
    hava_kullanildi: govdeHavasi !== null,
    hava_kaynagi: govdeHavasi === undefined ? 'cekirdek' : govdeHavasi === null ? 'yok' : 'govde',
    rota_yollari: cevap.yollar.map((id) => harita.get(id)), ideal, engeller,
  };
  return cevap;
}

export function koylerHesapla(arac, saat, govdeHavasi) {
  const risk = riskler(saat, govdeHavasi);
  const yollar = risk.map((y) => ({ id: y.id, baslangic: y.baslangic, bitis: y.bitis, uzunluk_km: y.uzunluk_km, durum: y.durum }));
  const koyler = YERLESIMLER.filter((y) => y.tur === 'koy').map((y) => {
    const r = enYakinHastane({ kaynak: y.id, arac, yollar, hastaneler: HASTANELER });
    return {
      id: y.id, ad: y.ad, ilce: y.ilce, nufus: y.nufus, ulasilabilir: r.ulasilabilir,
      hedef: r.ulasilabilir ? kisa(YER.get(r.hedef)) : null, maliyet: r.maliyet, yollar: r.yollar,
    };
  });
  const kopuk = koyler.filter((k) => !k.ulasilabilir);
  return {
    saat, saat_metni: saatMetni(saat), arac, hava_kullanildi: govdeHavasi !== null, koyler,
    ozet: { toplam: koyler.length, ulasilamayan: kopuk.length, ulasilamayan_nufus: kopuk.reduce((t, k) => t + k.nufus, 0) },
  };
}

// /ic/risk cevabı (HTTP'siz; gerekçe testleri doğrudan kullanır)
export function riskCevabi(saat, govdeHavasi) {
  const yollar = riskler(saat, govdeHavasi);
  return { saat, saat_metni: saatMetni(saat), zaman: zamanMetni(saat), hava_kullanildi: govdeHavasi !== null, yollar, sayilar: durumSayimi(yollar) };
}

// --- HTTP --------------------------------------------------------------------------
class Hata extends Error {
  constructor(kod, mesaj) { super(mesaj); this.kod = kod; }
}

const govdeOku = (req) => new Promise((coz) => {
  const p = [];
  req.on('data', (x) => p.push(x));
  req.on('end', () => coz(Buffer.concat(p).toString('utf8')));
});

function saatGecerli(saat) {
  const s = typeof saat === 'string' ? Number(saat.replace(/:00$/, '')) : saat;
  if (!Number.isInteger(s) || s < 0 || s > 23) throw new Hata(400, `Geçersiz saat: ${JSON.stringify(saat)}`);
  return s;
}

function aracGecerli(arac) {
  const a = arac === 'ambulans' ? '4x4' : arac;
  if (a !== '4x4' && a !== 'standart') throw new Hata(400, `Geçersiz arac: ${JSON.stringify(arac)}`);
  return a;
}

export async function sahteCekirdekBaslat({ anahtar = 'test-anahtari' } = {}) {
  const durum = { havaAriza: false, gecikmeMs: 0, bozuk: new Set() };
  const istekler = [];

  async function isle(req, res) {
    const url = new URL(req.url, 'http://sahte');
    const metin = await govdeOku(req);
    const govde = metin ? JSON.parse(metin) : undefined;
    istekler.push({ yontem: req.method, yol: url.pathname, anahtar: req.headers['x-servis-anahtari'] ?? null, govde, sorgu: url.search });
    if (durum.gecikmeMs) await new Promise((c) => setTimeout(c, durum.gecikmeMs));
    if (url.pathname === '/health') return { ok: true, servis: 'cekirdek' };
    if (req.headers['x-servis-anahtari'] !== anahtar) throw new Hata(401, 'Servis anahtarı eksik ya da yanlış.');
    if (durum.bozuk.has(url.pathname)) return { ham: '<html>bozuk</html>' };
    const havaLazim = (g) => {
      if (g.hava === undefined && durum.havaAriza) throw new Hata(503, 'Hava verisi alınamıyor.');
      return g.hava;
    };
    switch (`${req.method} ${url.pathname}`) {
      case 'GET /ic/yerlesimler': return YERLESIMLER.map(({ nufus, ...y }) => y);
      case 'GET /ic/yollar': return YOLLAR;
      case 'GET /ic/hava': {
        if (durum.havaAriza) throw new Hata(503, 'Hava verisi alınamıyor.');
        const s = url.searchParams.get('saat');
        if (s === null) return { kayitlar: HAVA };
        const saat = saatGecerli(Number(s));
        return { saat, saat_metni: saatMetni(saat), zaman: zamanMetni(saat), kayitlar: HAVA.filter((k) => k.saat === saat) };
      }
      case 'POST /ic/rota': {
        if (!YER.has(govde?.kaynak)) throw new Hata(404, `Yerleşim bulunamadı: ${govde?.kaynak}`);
        return rotaHesapla(govde.kaynak, aracGecerli(govde.arac), saatGecerli(govde.saat), havaLazim(govde));
      }
      case 'POST /ic/risk': {
        const saat = saatGecerli(govde?.saat);
        return riskCevabi(saat, havaLazim(govde));
      }
      case 'POST /ic/koyler': return koylerHesapla(aracGecerli(govde?.arac), saatGecerli(govde?.saat), havaLazim(govde));
      default: throw new Hata(404, `Bulunamadı: ${req.method} ${url.pathname}`);
    }
  }

  const sunucu = createServer((req, res) => {
    isle(req, res).then((veri) => {
      if (veri?.ham) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(veri.ham); return; }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(veri));
    }, (hata) => {
      const kod = hata.kod ?? 500;
      res.writeHead(kod, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ hata: { kod, mesaj: hata.message } }));
    });
  });
  await new Promise((c) => sunucu.listen(0, '127.0.0.1', c));
  const url = `http://127.0.0.1:${sunucu.address().port}`;
  return {
    url, anahtar, durum, istekler,
    sifirla() { istekler.length = 0; durum.havaAriza = false; durum.gecikmeMs = 0; durum.bozuk.clear(); },
    kapat: () => new Promise((c) => { sunucu.closeAllConnections?.(); sunucu.close(() => c()); }),
  };
}

// Kapalı bir adres: dinleyen yok → bağlantı reddedilir ("çekirdek tamamen kapalı")
export async function kapaliAdres() {
  const s = createServer();
  await new Promise((c) => s.listen(0, '127.0.0.1', c));
  const { port } = s.address();
  await new Promise((c) => s.close(c));
  return `http://127.0.0.1:${port}`;
}

// =====================================================================
// AJAN TEST YARDIMCILARI — servis testleri ortak kurulumu buradan alır
// =====================================================================

export const geciciKlasor = () => mkdtempSync(join(tmpdir(), 'kk-ajan-test-'));
export const klasorSil = (k) => rmSync(k, { recursive: true, force: true });

// Ajanı rastgele portta başlatır; stdout'a yazılacak satırlar `loglar` dizisine düşer.
// ortam: yzAyarlari'na giden ortam (ANTHROPIC_API_KEY vb.); varsayılan boş = yapay zeka kapalı.
export async function ajanBaslat({
  cekirdekUrl, anahtar, veriKlasoru = geciciKlasor(), isitma = false, ortam = {}, yzFetch,
  cekirdekZamanAsimiMs = 2000, isitmaBekleme = 50,
}) {
  const loglar = [];
  const servis = ajanSunucusu({
    ortam, cekirdekUrl, anahtar, veriKlasoru, isitma, yzFetch, cekirdekZamanAsimiMs, isitmaBekleme,
    yaz: (satir) => loglar.push(satir),
  });
  const port = await servis.baslat(0, '127.0.0.1');
  return {
    servis, loglar, veriKlasoru,
    taban: `http://127.0.0.1:${port}`,
    kapat: () => servis.kapat(),
  };
}

// Küçük HTTP istemcisi: { kod, veri, basliklar } (JSON değilse veri = ham metin)
export async function istek(taban, yol, { yontem = 'GET', govde, anahtar, ham } = {}) {
  const basliklar = {};
  if (anahtar) basliklar['X-Servis-Anahtari'] = anahtar;
  if (govde !== undefined || ham !== undefined) basliklar['Content-Type'] = 'application/json';
  const cevap = await fetch(taban + yol, {
    method: yontem, headers: basliklar, body: ham ?? (govde === undefined ? undefined : JSON.stringify(govde)),
  });
  const metin = await cevap.text();
  let veri = metin;
  try { veri = JSON.parse(metin); } catch { /* ham metin kalır */ }
  return { kod: cevap.status, veri, basliklar: cevap.headers };
}

// Soru sor (anahtarlı)
export const sor = (taban, anahtar, soru, saat) => istek(taban, '/sor', {
  yontem: 'POST', anahtar, govde: saat === undefined ? { soru } : { soru, saat },
});

// Çekirdeğe giden istekler içinde belirli uca gidenler
export const uctakiler = (sahte, yol) => sahte.istekler.filter((i) => i.yol === yol);
