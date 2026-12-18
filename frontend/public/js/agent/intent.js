// =====================================================================
// Kış Kalkanı — Türkçe soru çözümleyici (cozumle.js)  — ister 3.2 / 3.3
// ---------------------------------------------------------------------
// SAF modül: DOM, ağ, Node API yok. İki yerde çalışır:
//   1) ajan servisi (ajan/akis.js): kural tabanlı asıl yol; yapay zeka
//      açıksa onun çıktısı da cozumlemeKur() ile AYNI biçime getirilip doğrulanır
//   2) tarayıcı demo kipi: sunucusuz sayfada aynı çözümleme
//
// soruCozumle(soru, { yerlesimler, yollar, varsayilanSaat }) →
//   { niyet, istenen_niyet, saat, saat_metni, kaynak: {id, ad}|null, hedef, arac,
//     yol: "Y12"|null, yollar: [...], varsayimlar: [...], eksik: [...], yontem: 'kural' }
//
// NİYETLER
//   rota                → kaynaktan en yakın hastaneye rota (asıl iş)
//   yol_durumu          → "Y12 saat 5'te açık mı?", "Hizan–Dereboyu yolu kapalı mı?"
//   kapali_yollar       → "saat 7'de hangi yollar kapalı?"
//   ulasilamayan_koyler → "hangi köyler hastaneye ulaşamıyor?"
//   anlasilamadi        → gerekli bilgi eksik; istenen_niyet ne sorulduğunu,
//                         eksik ne gerektiğini söyler (cevap ona göre yazılır)
//
// Bu modül SAYI ÜRETMEZ: yalnız sorunun ne istediğini söyler. Maliyet, skor
// ve durumları çekirdek motor hesaplar (ister 3.3).
// =====================================================================
import { sadelestir, yerlesimleriBul, yerlesimListesi, saatBul } from './language.js';

export {
  sadelestir, yerlesimleriBul, saatBul, duzenlemeUzakligi, hataEsigi,
} from './language.js';

export const NIYETLER = Object.freeze(['rota', 'yol_durumu', 'kapali_yollar', 'ulasilamayan_koyler', 'anlasilamadi']);
export const ARAC_TIPLERI = Object.freeze(['4x4', 'standart']);
export const ORNEK_SORU = "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?";

const iki = (n) => String(n).padStart(2, '0');
export const saatMetni = (s) => `${iki(s)}:00`;

// --- Araç ------------------------------------------------------------------
const DORT_CEKER = /\b(ambulans\w*|4\s*x\s*4|4wd|arazi\s+arac\w*|dort\s+ceker\w*|cekici)\b/;
const STANDART = /\b(standart\w*|binek\w*|otomobil\w*|araba\w*|taksi\w*|sedan\w*|normal\s+arac\w*|hafif\s+arac\w*)\b/;

export function aracBul(sade) {
  const dort = DORT_CEKER.exec(sade);
  const std = STANDART.exec(sade);
  if (dort && std) {
    return { arac: '4x4', varsayim: `Soruda hem "${dort[1]}" hem "${std[1]}" geçiyor; 4x4 (ambulans) esas alındı.` };
  }
  if (dort) return { arac: '4x4', varsayim: null };
  if (std) return { arac: 'standart', varsayim: null };
  return { arac: '4x4', varsayim: 'Araç belirtilmedi: ambulans (4x4) varsayıldı.' };
}

// --- Yol kimliği -------------------------------------------------------------
// "Y12", "y 12", "Y-12", "12 numaralı yol", "12 nolu yol" → ["Y12"]
export function yolKimlikleriBul(sade) {
  const bulunan = [];
  const ekle = (n) => {
    const id = `Y${String(Number(n)).padStart(2, '0')}`;
    if (!bulunan.includes(id)) bulunan.push(id);
  };
  for (const e of sade.matchAll(/(?:^|[^a-z0-9])y\s?-?\s?(\d{1,2})(?![0-9])/g)) ekle(e[1]);
  for (const e of sade.matchAll(/(?:^|[^0-9])(\d{1,2})\s*(?:numarali|nolu|no|numara)\s*(?:yol|yolu)/g)) ekle(e[1]);
  return bulunan;
}

// --- Niyet işaretleri (sadeleştirilmiş metin üzerinde) ----------------------
const KOY_COGUL = /\b(koyler\w*|koylerin\w*|hangi\s+koy\w*|kac\s+koy\w*|koy\s+sayisi)\b/;
const KOPUKLUK = /(ulasa?ma|ulasilama|ulasim\w*\s+(yok|kes)|erisema|erisileme|mahsur|izole|kopuk|baglantisi\s+kes|kesik|tecrit|hastanesiz)/;
const YOL_COGUL = /\b(yollar\w*|hangi\s+yol|kac\s+yol)\b/;
const DURUM_KELIMESI = /(kapali|kapanan|kapanmis|kapandi|riskli|acik|durum|gecilmez|gecilemez|trafige)/;
const ROTA_KELIMESI = /(hastane|ambulans|rota|guzergah|gider|gidebilir|gitmek|gitsin|gidilir|ulas|sevk|nakil|\btasi|en\s+yakin|nasil\s+(?:gid|ulas|gel|var)|cikarsa|cikar\b|yola\s+cik|hangi\s+yoldan|yetis)/;
const YOL_SORUSU = /\byol(u|un|da|lari)?\b.*(acik\s*mi|kapali\s*mi|riskli\s*mi|acikmi|kapalimi|risklimi|durum|gecilir|gecebilir|kullanilabilir|guvenli)/;

// Bir yerleşime değen yollar (yollar listesinden)
const degenYollar = (yollar, id) => yollar.filter((y) => y.baslangic === id || y.bitis === id).map((y) => y.id);
// İki yerleşim arasındaki doğrudan yol(lar)
const aradakiYollar = (yollar, a, b) => yollar
  .filter((y) => (y.baslangic === a && y.bitis === b) || (y.baslangic === b && y.bitis === a))
  .map((y) => y.id);

// Niyete göre gereken alanlar eksikse 'anlasilamadi'
function sonuclandir(c) {
  if (c.eksik.length) return { ...c, istenen_niyet: c.niyet, niyet: 'anlasilamadi' };
  return { ...c, istenen_niyet: c.niyet };
}

// Saat: sorudan, yoksa arayüzde seçili saatten; o da yoksa eksik
function saatSec(sade, varsayilanSaat, varsayimlar, eksik) {
  const s = saatBul(sade);
  varsayimlar.push(...s.varsayimlar);
  if (s.hata) { eksik.push(`${s.hata} (0–23 arası tam saat yazın).`); return null; }
  if (s.saat !== undefined) return s.saat;
  if (Number.isInteger(varsayilanSaat) && varsayilanSaat >= 0 && varsayilanSaat <= 23) {
    varsayimlar.push(`Soruda saat yok: seçili saat ${saatMetni(varsayilanSaat)} kullanıldı.`);
    return varsayilanSaat;
  }
  eksik.push('saat (ör. "saat 10:00\'da")');
  return null;
}

// Rota sorusunda kaynak: "-dan/-den" ekli olan; yoksa "-e" ekli olmayan ilk ad
function kaynakSec(yerler) {
  return yerler.find((y) => y.ayrilma) ?? yerler.find((y) => !y.yonelme) ?? yerler[0] ?? null;
}

// =====================================================================
// ANA FONKSİYON
// =====================================================================
export function soruCozumle(soru, baglam = {}) {
  const { yerlesimler = [], yollar = [], varsayilanSaat } = baglam;
  const sade = sadelestir(soru);
  const varsayimlar = [];
  const eksik = [];
  const yerler = yerlesimleriBul(sade, yerlesimler);
  const yolIdleri = yolKimlikleriBul(sade);
  const bilinenYol = new Set(yollar.map((y) => y.id));
  const arac = aracBul(sade);
  const kaynakAdayi = kaynakSec(yerler);

  const koyMu = KOY_COGUL.test(sade) && (KOPUKLUK.test(sade) || /hastane/.test(sade));
  const rotaMi = yerler.length > 0 && (ROTA_KELIMESI.test(sade) || Boolean(kaynakAdayi?.ayrilma));
  const yolCogulMu = YOL_COGUL.test(sade) && DURUM_KELIMESI.test(sade);

  let niyet;
  if (koyMu) niyet = 'ulasilamayan_koyler';
  else if (yolIdleri.length && !(rotaMi && kaynakAdayi?.ayrilma)) niyet = 'yol_durumu';
  else if (yolCogulMu && !rotaMi) niyet = yerler.length ? 'yol_durumu' : 'kapali_yollar';
  else if (rotaMi) niyet = 'rota';
  else if (yerler.length && YOL_SORUSU.test(sade)) niyet = 'yol_durumu';
  else if (yerler.some((y) => y.uzaklik === 0)) {
    // Anahtar kelime yok ama yer adı birebir geçiyor → rota. Yalnız yazım
    // hatasıyla tutan bir ad ("tavan" ~ Tatvan) tek başına niyet sayılmaz.
    niyet = 'rota';
    varsayimlar.push('Soru rota sorusu olarak yorumlandı (en yakın hastane).');
  } else if (ROTA_KELIMESI.test(sade)) niyet = 'rota'; // rota soruluyor ama yer adı yok → eksik
  else niyet = 'anlasilamadi';

  const c = {
    niyet, saat: null, saat_metni: null, kaynak: null, hedef: null,
    arac: arac.arac, yol: null, yollar: [], varsayimlar, eksik, yontem: 'kural',
  };
  if (niyet === 'anlasilamadi') {
    eksik.push('ne sorulduğu (rota, yol durumu, kapalı yollar ya da ulaşılamayan köyler)');
    return { ...c, istenen_niyet: null };
  }

  c.saat = saatSec(sade, varsayilanSaat, varsayimlar, eksik);
  c.saat_metni = c.saat === null ? null : saatMetni(c.saat);
  const aracGerekli = niyet === 'rota' || niyet === 'ulasilamayan_koyler';
  if (aracGerekli && arac.varsayim) varsayimlar.push(arac.varsayim);

  if (niyet === 'rota') {
    if (!kaynakAdayi) eksik.push('çıkış yeri (ör. "Taşlıyamaç\'tan")');
    else {
      c.kaynak = { id: kaynakAdayi.id, ad: kaynakAdayi.ad };
      if (kaynakAdayi.uzaklik) varsayimlar.push(`"${kaynakAdayi.yazilan}" → ${kaynakAdayi.ad} (${kaynakAdayi.id}) olarak anlaşıldı.`);
      const hedef = yerler.find((y) => y !== kaynakAdayi);
      if (hedef) {
        c.hedef = { id: hedef.id, ad: hedef.ad };
        varsayimlar.push(`Soruda hedef olarak ${hedef.ad} geçiyor; motor her zaman EN YAKIN hastaneyi seçer, ` +
          `${hedef.ad} için ayrı rota hesaplanmadı.`);
      }
    }
  }

  if (niyet === 'yol_durumu') {
    if (yolIdleri.length) {
      const bilinmeyen = bilinenYol.size ? yolIdleri.filter((id) => !bilinenYol.has(id)) : [];
      for (const id of bilinmeyen) eksik.push(`geçerli yol kimliği (${id} diye bir yol yok)`);
      c.yollar = yolIdleri.filter((id) => !bilinmeyen.includes(id));
    } else if (yerler.length >= 2) {
      const [a, b] = yerler;
      c.yollar = aradakiYollar(yollar, a.id, b.id);
      if (!c.yollar.length) {
        eksik.push(`doğrudan bağlı iki yer (${a.ad} ile ${b.ad} arasında doğrudan yol yok; ` +
          `rota için "${a.ad}'dan hangi hastaneye gidilir?" diye sorun)`);
      }
    } else if (yerler.length === 1) {
      c.yollar = degenYollar(yollar, yerler[0].id);
      varsayimlar.push(`${yerler[0].ad} yerleşimine bağlanan bütün yollar listelendi.`);
      if (!c.yollar.length) eksik.push(`${yerler[0].ad} için yol bilgisi`);
    }
    c.yol = c.yollar[0] ?? null;
    if (!c.yol && !eksik.length) eksik.push('yol kimliği (ör. "Y12") ya da iki yer adı');
  }

  return sonuclandir(c);
}

// =====================================================================
// YAPAY ZEKA ÇIKTISINI DOĞRULAMA
// Model yalnız { niyet, saat, kaynak_id, arac, yol_id } döndürür. Her alan
// listeyle karşılaştırılır; uydurma kimlik ya da 0–23 dışı saat → hata ve
// çağıran kural tabanlı çözümlemeye düşer. Dönüş: { cozumleme } | { hata }
// =====================================================================
export function cozumlemeKur(ham, baglam = {}) {
  const { yerlesimler = [], yollar = [], varsayilanSaat } = baglam;
  if (!ham || typeof ham !== 'object' || Array.isArray(ham)) return { hata: 'nesne değil' };
  const { niyet, saat, kaynak_id: kaynakId, arac, yol_id: yolId } = ham;
  if (!NIYETLER.includes(niyet)) return { hata: `bilinmeyen niyet: ${JSON.stringify(niyet)}` };
  if (niyet === 'anlasilamadi') {
    return { cozumleme: {
      niyet, istenen_niyet: null, saat: null, saat_metni: null, kaynak: null, hedef: null, arac: '4x4',
      yol: null, yollar: [], varsayimlar: [], eksik: ['ne sorulduğu'], yontem: 'yapay_zeka',
    } };
  }
  const bos = (d) => d === null || d === undefined || d === '' || d === -1;
  if (!bos(saat) && !(Number.isInteger(saat) && saat >= 0 && saat <= 23)) {
    return { hata: `geçersiz saat: ${JSON.stringify(saat)}` };
  }
  if (!bos(arac) && !ARAC_TIPLERI.includes(arac)) return { hata: `geçersiz araç: ${JSON.stringify(arac)}` };
  const yer = bos(kaynakId) ? null : yerlesimListesi(yerlesimler).find((y) => y.id === kaynakId);
  if (!bos(kaynakId) && !yer) return { hata: `listede olmayan yerleşim: ${JSON.stringify(kaynakId)}` };
  const yol = bos(yolId) ? null : yollar.find((y) => y.id === yolId);
  if (!bos(yolId) && !yol) return { hata: `listede olmayan yol: ${JSON.stringify(yolId)}` };
  if (niyet === 'rota' && !yer) return { hata: 'rota niyeti ama kaynak yok' };
  if (niyet === 'yol_durumu' && !yol) return { hata: 'yol_durumu niyeti ama yol yok' };

  const varsayimlar = [];
  const eksik = [];
  let s = bos(saat) ? null : saat;
  if (s === null) {
    if (Number.isInteger(varsayilanSaat) && varsayilanSaat >= 0 && varsayilanSaat <= 23) {
      s = varsayilanSaat;
      varsayimlar.push(`Soruda saat yok: seçili saat ${saatMetni(s)} kullanıldı.`);
    } else eksik.push('saat (ör. "saat 10:00\'da")');
  }
  const aracGerekli = niyet === 'rota' || niyet === 'ulasilamayan_koyler';
  if (aracGerekli && bos(arac)) varsayimlar.push('Araç belirtilmedi: ambulans (4x4) varsayıldı.');
  return { cozumleme: sonuclandir({
    niyet, saat: s, saat_metni: s === null ? null : saatMetni(s),
    kaynak: yer ? { id: yer.id, ad: yer.ad } : null, hedef: null,
    arac: bos(arac) ? '4x4' : arac,
    yol: yol ? yol.id : null, yollar: yol ? [yol.id] : [],
    varsayimlar, eksik, yontem: 'yapay_zeka',
  }) };
}

// İki çözümleme aynı işi mi istiyor? (yapay zeka ↔ kural farkı adım loguna yazılır)
export function cozumlemeFarki(a, b) {
  const alanlar = ['niyet', 'saat', 'arac', 'yol'];
  const fark = alanlar.filter((k) => (a?.[k] ?? null) !== (b?.[k] ?? null));
  if ((a?.kaynak?.id ?? null) !== (b?.kaynak?.id ?? null)) fark.push('kaynak');
  return fark;
}

// Anlaşılamayan soruya yardımcı cevap: ne eksik + örnek sorular
export function yardimMetni(c) {
  const eksikler = (c?.eksik ?? []).join('; ');
  return `Soru anlaşılamadı${eksikler ? ` — eksik: ${eksikler}` : ''}. ` +
    `Örnek: "${ORNEK_SORU}" · "Y12 saat 5'te açık mı?" · "Saat 7'de hangi yollar kapalı?" · ` +
    '"Saat 3\'te standart araçla hangi köyler hastaneye ulaşamıyor?"';
}
