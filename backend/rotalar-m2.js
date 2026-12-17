// =====================================================================
// Kış Kalkanı — Modül 2 HTTP işleyicileri (rotalar-m2.js)
// ---------------------------------------------------------------------
// server.js'teki ROTALAR tablosu bu fonksiyonları çağırır. Kural aynı:
//   işleyici (baglam) alır → JSON'a çevrilecek veri döner ya da HttpHata atar.
//   Sıra: önce 404 (olmayan kaynak), sonra 400 (geçersiz değer).
// Hesap burada YAPILMAZ: risk → risk.js, rota → graf.js, SQL → depo-m2.js.
// Burada sadece doğrulama ve cevabın biçimi vardır.
//
// Uç noktalar:
//   GET /api/hava?ilce=&saat=          (ister 2.1; /hava da aynı işleyici)
//   GET /api/risk?saat=                (ister 2.2: 30 yolun skoru ve durumu)
//   GET /api/risk/kurallar             (puan tablosu, arayüz lejantı için)
//   GET /api/yollar/:id/risk?saat=     (tek yol)
//   GET /api/rota?kaynak=&arac=&saat=  (ister 2.3: en yakın hastane)
//   GET /api/rota/koyler?arac=&saat=   (16 köyün hepsi için)
//   + istatistik, geçmiş filtreleri, CSV, toplu durum
// =====================================================================
import {
  DURUMLAR, TIPLER, yolGetir, yerlesimGetir, yolListele, tumGecmis, meta,
} from './db.js';
import {
  bulunamadi, gecersiz, govdeOku, jsonCoz, sorguDegeri, listedeOlmali,
  zorunluMetin, tamSayiSorgu, toCSV, csvCevap, ayracSorgu, nesneOlmali,
} from './http-ortak.js';
import { saatCoz, saatMetni, kurallarAciklamasi, ilceEsle } from './risk.js';
import { aracCoz, ARACLAR, enYakinHastane } from './graf.js';
import * as depo from './depo-m2.js';

// =====================================================================
// PARAMETRE OKUYUCULAR (geçersiz değer → 400, açık Türkçe mesajla)
// =====================================================================

const SAAT_ORNEGI = '0–23 arası bir saat olmalı (ör. 7, 07, 07:00 ya da 2027-01-15T07:00)';

// ?saat= — zorunlu=false ise verilmeyince undefined döner
export function saatSorgu(sorgu, { zorunlu = true } = {}) {
  const ham = sorguDegeri(sorgu, 'saat');
  if (ham === undefined) {
    if (zorunlu) throw gecersiz(`"saat" parametresi zorunlu: ${SAAT_ORNEGI}.`);
    return undefined;
  }
  const saat = saatCoz(ham);
  if (saat === null) throw gecersiz(`Geçersiz saat: "${ham}". ${SAAT_ORNEGI}.`);
  return saat;
}

// ?arac= — standart | 4x4 (4X4 ve ambulans da 4x4 sayılır)
export function aracSorgu(sorgu) {
  const ham = sorguDegeri(sorgu, 'arac');
  if (ham === undefined) {
    throw gecersiz(`"arac" parametresi zorunlu. Geçerli değerler: ${Object.keys(ARACLAR).join(', ')}.`);
  }
  const arac = aracCoz(ham);
  if (!arac) {
    throw gecersiz(`Geçersiz arac değeri: "${ham}". Geçerli değerler: ${Object.keys(ARACLAR).join(', ')} ` +
      '(ambulans = 4x4).');
  }
  return arac;
}

// ?ilce= — bilinmeyen ilçe 404 (filtrelenecek kaynak yok)
function ilceSorgu(db, sorgu) {
  const ham = sorguDegeri(sorgu, 'ilce');
  if (ham === undefined) return undefined;
  const ilce = depo.ilceBul(db, ham);
  if (!ilce) {
    throw bulunamadi(`İlçe bulunamadı: "${ham}". Bilinenler: ${depo.havaIlceleri(db).join(', ')}.`);
  }
  return ilce;
}

// =====================================================================
// HAVA (ister 2.1)
// =====================================================================

// GET /api/hava?ilce=Hizan&saat=05  (ve takma adı GET /hava)
// Cevap HER ZAMAN dizidir; iki filtre birlikte verilirse tek elemanlı dizi.
// Kayıt: { ilce, zaman, saat, kar_cm, ruzgar_kmh, sicaklik_c }
export function havaListesi({ db, sorgu }) {
  const ilce = ilceSorgu(db, sorgu); // önce 404
  const saat = saatSorgu(sorgu, { zorunlu: false }); // sonra 400
  return depo.havaListele(db, { ilce, saat });
}

// =====================================================================
// RİSK (ister 2.2)
// =====================================================================

// GET /api/risk?saat=07 → { saat, saat_metni, zaman, ozet, hesaplanan_ozet, yollar[30] }
export function riskListesi({ db, sorgu }) {
  return depo.riskCevabi(db, saatSorgu(sorgu));
}

// GET /api/risk/kurallar → resmi puan tablosu (salt okunur)
export function riskKurallari() {
  return kurallarAciklamasi();
}

// GET /api/yollar/:id/risk?saat=07 → tek yolun kaydı + saat bilgisi
export function yolRiskDetay({ db, parametreler, sorgu }) {
  if (!yolGetir(db, parametreler.id)) throw bulunamadi(`Yol bulunamadı: ${parametreler.id}`);
  const saat = saatSorgu(sorgu);
  const [kayit] = depo.saatlikRisk(db, saat).filter((y) => y.id === parametreler.id);
  return { ...depo.saatBilgisi(saat), ...kayit };
}

// =====================================================================
// ROTA (ister 2.3)
// =====================================================================

const kisaYerlesim = (y) => ({ id: y.id, ad: y.ad, ilce: y.ilce, tur: y.tur });

// graf.enYakinHastane sonucunu API biçimine çevirir.
//   g = depo.rotaGirdisi(db, saat[, hava]): hastaneler + o saatteki etkin yol durumları
// Modül 3'teki POST /ic/rota da aynı kurucuyu kullanır (iki cevap birebir aynı biçimde).
export function rotaCevabi(g, kaynakId, arac, saat) {
  const r = enYakinHastane({ kaynak: kaynakId, arac, yollar: g.yollar, hastaneler: g.hastaneler });
  const yer = (id) => g.yerlesimMap.get(id);
  const temel = { kaynak: kisaYerlesim(yer(kaynakId)), arac, ...depo.saatBilgisi(saat) };
  if (!r.ulasilabilir) {
    return {
      ...temel,
      ulasilabilir: false,
      sonuc: 'ULAŞILAMAZ',
      hedef: null, maliyet: null, toplam_km: null, yollar: [], duraklar: [], adimlar: [],
      mesaj: `${yer(kaynakId).ad} (${kaynakId}) ${arac} araçla saat ${saatMetni(saat)}'de hiçbir hastaneye ulaşamıyor.`,
      // Ulaşılan bölgeyi dışarıya bağlayan ama bu araçla kullanılamayan yollar
      engelleyen_yollar: r.engelleyen_yollar,
    };
  }
  return {
    ...temel,
    ulasilabilir: true,
    sonuc: r.hedef,
    hedef: { id: r.hedef, ad: yer(r.hedef).ad, ilce: yer(r.hedef).ilce },
    maliyet: r.maliyet,
    toplam_km: r.km,
    yollar: r.yollar,
    duraklar: r.dugumler.map((id) => ({ id, ad: yer(id).ad, tur: yer(id).tur })),
    adimlar: r.adimlar,
    // Ulaşılabilen diğer hastaneler (en ucuzdan pahalıya): "neden bu hastane?"
    diger_hastaneler: r.siralama.slice(1).map((s) => ({
      id: s.hastane, ad: yer(s.hastane).ad, maliyet: s.maliyet, yollar: s.yollar,
    })),
  };
}

// GET /api/rota?kaynak=K06&arac=4x4&saat=07
// Ulaşılamıyorsa da 200 döner: { ulasilabilir: false, sonuc: "ULAŞILAMAZ", ... }
export function rota({ db, sorgu }) {
  const kaynakId = sorguDegeri(sorgu, 'kaynak');
  if (!kaynakId) throw gecersiz('"kaynak" parametresi zorunlu (ör. ?kaynak=K06&arac=4x4&saat=07).');
  const kaynak = yerlesimGetir(db, kaynakId) ?? yerlesimGetir(db, kaynakId.toUpperCase());
  if (!kaynak) throw bulunamadi(`Yerleşim bulunamadı: ${kaynakId}`);
  // 404 bitti; şimdi değer kontrolleri (400)
  const arac = aracSorgu(sorgu);
  const saat = saatSorgu(sorgu);
  return rotaCevabi(depo.rotaGirdisi(db, saat), kaynak.id, arac, saat);
}

// GET /api/rota/koyler?arac=standart&saat=03 → 16 köyün hepsi + özet
export function koylerinRotalari({ db, sorgu }) {
  const arac = aracSorgu(sorgu);
  const saat = saatSorgu(sorgu);
  return depo.koylerinRotalari(db, arac, saat);
}

// =====================================================================
// SÜRPRİZ GÖREV HAZIRLIĞI: istatistik, geçmiş filtresi, CSV, toplu durum
// =====================================================================

// GET /api/istatistik[?saat=07]  (saat verilirse o saatin etkin durumları da)
export function istatistikler({ db, sorgu }) {
  return depo.istatistik(db, saatSorgu(sorgu, { zorunlu: false }));
}

// Geçmiş filtreleri: ?kim= (içinde geçen) &yol= (olmayan yol → 404) &limit=
function gecmisFiltresi(db, sorgu) {
  const yol = sorguDegeri(sorgu, 'yol');
  if (yol && !yolGetir(db, yol)) throw bulunamadi(`Yol bulunamadı: ${yol}`);
  return {
    kim: sorguDegeri(sorgu, 'kim'),
    yol,
    limit: tamSayiSorgu(sorgu, 'limit', { min: 1, max: 10000, varsayilan: undefined }),
  };
}

// GET /api/gecmis?kim=&yol=&limit=  (filtresiz → Modül 1 cevabının aynısı)
export function gecmisListe({ db, sorgu }) {
  return tumGecmis(db, gecmisFiltresi(db, sorgu));
}

const YOL_SUTUNLARI = ['id', 'baslangic', 'baslangic_ad', 'bitis', 'bitis_ad', 'uzunluk_km', 'tip',
  'en_yuksek_rakim_m', 'hava_bolgesi', 'durum'];
// ?saat= verilirse eklenen sütunlar: durum = manuel, etkin_durum = kurallar sonrası
const RISK_SUTUNLARI = ['saat', 'skor', 'hesaplanan_durum', 'etkin_durum'];
const YERLESIM_SUTUNLARI = ['id', 'ad', 'ilce', 'tur', 'rakim_m', 'lat', 'lon', 'hastane', 'nufus'];
const GECMIS_SUTUNLARI = ['id', 'yol_id', 'baslangic_ad', 'bitis_ad', 'kim', 'ne_zaman',
  'eski_durum', 'yeni_durum', 'gerekce'];

// GET /api/yollar.csv[?saat=] — liste, server.js'te /api/yollar ile AYNI filtrelerden geçmiş gelir
export function yollarCsv({ db, sorgu }, liste) {
  const ayrac = ayracSorgu(sorgu);
  const saat = saatSorgu(sorgu, { zorunlu: false });
  if (saat === undefined) return csvCevap('yollar.csv', toCSV(liste, YOL_SUTUNLARI, ayrac));
  const risk = new Map(depo.saatlikRisk(db, saat).map((y) => [y.id, y]));
  const satirlar = liste.map((y) => ({
    ...y,
    saat: depo.saatBilgisi(saat).saat_metni,
    skor: risk.get(y.id).skor,
    hesaplanan_durum: risk.get(y.id).hesaplanan_durum,
    etkin_durum: risk.get(y.id).durum,
  }));
  return csvCevap('yollar.csv', toCSV(satirlar, [...YOL_SUTUNLARI, ...RISK_SUTUNLARI], ayrac));
}

// GET /api/yerlesimler.csv — /api/yerlesimler ile aynı filtre ve sıralama
export function yerlesimlerCsv({ sorgu }, liste) {
  return csvCevap('yerlesimler.csv', toCSV(liste, YERLESIM_SUTUNLARI, ayracSorgu(sorgu)));
}

// GET /api/gecmis.csv — /api/gecmis ile aynı filtreler
export function gecmisCsv({ db, sorgu }) {
  const satirlar = tumGecmis(db, gecmisFiltresi(db, sorgu));
  return csvCevap('gecmis.csv', toCSV(satirlar, GECMIS_SUTUNLARI, ayracSorgu(sorgu)));
}

// POST /api/yollar/toplu-durum
// Gövde: { filtre: {hava_bolgesi?, tip?, durum?, yollar?: [id]}, durum, kim, gerekce }
// Örnek: Hizan'daki tüm toprak yolları kapat → tek transaction, yol başına bir geçmiş satırı
export async function topluDurum({ db, req }) {
  const govde = jsonCoz(await govdeOku(req));
  const filtre = nesneOlmali(govde.filtre, 'filtre');
  const bilinen = ['hava_bolgesi', 'tip', 'durum', 'yollar'];
  const fazla = Object.keys(filtre).filter((k) => !bilinen.includes(k));
  if (fazla.length) throw gecersiz(`Bilinmeyen filtre alanı: ${fazla.join(', ')}. Geçerli: ${bilinen.join(', ')}.`);
  const dolu = (a) => filtre[a] !== undefined && filtre[a] !== null && filtre[a] !== '';
  if (!bilinen.some(dolu)) throw gecersiz('En az bir filtre gerekli (tüm yolları yanlışlıkla değiştirmeyelim).');

  // Önce 404: gövdede adı geçen bölge / yollar var mı?
  let hava_bolgesi;
  if (dolu('hava_bolgesi')) {
    if (typeof filtre.hava_bolgesi !== 'string') throw gecersiz('"filtre.hava_bolgesi" metin olmalı.');
    // "guroymak" da kabul: yolların hava_bolgesi değerlerine eşlenir
    hava_bolgesi = ilceEsle(filtre.hava_bolgesi, meta(db).hava_bolgeleri);
    if (!hava_bolgesi) throw bulunamadi(`Hava bölgesi bulunamadı: ${filtre.hava_bolgesi}`);
  }
  let idler = null;
  if (dolu('yollar')) {
    if (!Array.isArray(filtre.yollar) || !filtre.yollar.every((id) => typeof id === 'string')) {
      throw gecersiz('"filtre.yollar" yol id\'lerinden oluşan bir dizi olmalı.');
    }
    const yok = filtre.yollar.filter((id) => !yolGetir(db, id));
    if (yok.length) throw bulunamadi(`Yol bulunamadı: ${yok.join(', ')}`);
    idler = new Set(filtre.yollar);
  }
  // Sonra 400: değerler geçerli mi?
  const tip = dolu('tip') ? listedeOlmali(filtre.tip, TIPLER, 'filtre.tip') : undefined;
  const eski = dolu('durum') ? listedeOlmali(filtre.durum, DURUMLAR, 'filtre.durum') : undefined;
  if (typeof govde.durum !== 'string' || !DURUMLAR.includes(govde.durum)) {
    throw gecersiz(`Geçersiz durum değeri: ${JSON.stringify(govde.durum ?? null)}. ` +
      `Geçerli değerler: ${DURUMLAR.join(', ')}.`);
  }
  const kim = zorunluMetin(govde, 'kim', 100);
  const gerekce = zorunluMetin(govde, 'gerekce', 500);

  const hedefler = yolListele(db, { durum: eski, tip, hava_bolgesi })
    .map((y) => y.id)
    .filter((id) => !idler || idler.has(id));
  const sonuc = depo.topluDurumGuncelle(db, hedefler, { durum: govde.durum, kim, gerekce });
  return { eslesen_sayisi: hedefler.length, ...sonuc };
}
