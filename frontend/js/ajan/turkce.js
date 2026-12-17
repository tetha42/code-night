// =====================================================================
// Kış Kalkanı — Türkçe metin yardımcıları (turkce.js)  — ister 3.2
// ---------------------------------------------------------------------
// SAF modül: DOM, ağ, Node API yok. Tarayıcıda ve ajan servisinde aynen çalışır.
// cozumle.js (soru → istek) ve gerekce.js (motor verisi → cümle) kullanır.
//
// İÇİNDEKİLER
//   sadelestir       "Taşlıyamaç'tan" → "tasliyamactan" (harf + kesme işareti)
//   yerlesimleriBul  sorudaki yer adları: çekim ekli, yazım hatalı, "K06" gibi
//   saatBul          "10:00", "10'da", "sabah 7", "akşam 8", "gece yarısı" ...
//   ekli / sayiYaz   Türkçe ek uyumu ("Taşlıyamaç'tan", "10:00'da"), "16,5"
//
// Yer adı eşleştirme: metin sadeleştirilir, kelimeden çekim eki ayrılır
// ve kök adla karşılaştırılır (ünsüz yumuşaması dahil: "Ovacığa" → Ovacık).
// Tam eşleşme yoksa düzenleme uzaklığına bakılır; eşik ad uzunluğuna
// göredir (≤4 harf: 0, 5–7: 1, 8+: 2) ve iki ada eşit yakın kelime hiçbir
// ada bağlanmaz — tahmin etmek yerine "anlaşılamadı" demek daha güvenli.
// =====================================================================

// --- Metin sadeleştirme ------------------------------------------------
const HARF = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

// "TAŞLIYAMAÇ'tan" → "tasliyamactan" · "4×4" → "4x4" · "Tatvan–Dereboyu" → "tatvan-dereboyu"
export function sadelestir(metin) {
  return String(metin ?? '')
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (h) => HARF[h])
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['’‘`´]/g, '') // kesme işareti: ek ada yapışır
    .replace(/×/g, 'x')
    .replace(/[–—]/g, '-');
}

// Harf/rakam dizileri ve metindeki yerleri
function kelimeler(sade) {
  const liste = [];
  for (const e of sade.matchAll(/[a-z0-9]+/g)) liste.push({ k: e[0], yer: e.index });
  return liste;
}

// Düzenleme uzaklığı (Levenshtein) — kısa dizgiler, tek satırlık tablo yeter
export function duzenlemeUzakligi(a, b) {
  if (a === b) return 0;
  let onceki = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const satir = [i];
    for (let j = 1; j <= b.length; j += 1) {
      satir[j] = Math.min(onceki[j] + 1, satir[j - 1] + 1, onceki[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    onceki = satir;
  }
  return onceki[b.length];
}

// Ad uzunluğuna göre izin verilen hata: kısa adda hata affı yok
export const hataEsigi = (uzunluk) => (uzunluk <= 4 ? 0 : uzunluk <= 7 ? 1 : 2);

// --- Yerleşim ve yol listeleri -------------------------------------------
// İki biçim kabul: /ic/yerlesimler dizisi ya da data/yerlesimler.json { merkezler, koyler }
export function yerlesimListesi(yerlesimler) {
  if (Array.isArray(yerlesimler)) return yerlesimler;
  if (yerlesimler && typeof yerlesimler === 'object') {
    return [
      ...(yerlesimler.merkezler ?? []).map((y) => ({ tur: 'merkez', hastane: true, ...y })),
      ...(yerlesimler.koyler ?? []).map((y) => ({ tur: 'koy', hastane: false, ...y })),
    ];
  }
  return [];
}

// Ad → aranacak tek kelimelik anahtarlar. "Bitlis Merkez" için "bitlis" de geçerli.
function adAnahtarlari(y) {
  const sade = sadelestir(y.ad).split(/[^a-z0-9]+/).filter(Boolean);
  const anahtarlar = new Set();
  if (sade.length === 1) anahtarlar.add(sade[0]);
  else for (const parca of sade) if (parca !== 'merkez') anahtarlar.add(parca);
  return [...anahtarlar];
}

// --- Ekler -----------------------------------------------------------------
// Yer adlarına gelebilecek çekim ekleri (sadeleştirilmiş). Uzundan kısaya denenir.
const EKLER = [
  'ndakiler', 'ndekiler', 'dakiler', 'dekiler', 'takiler', 'tekiler',
  'ndaki', 'ndeki', 'daki', 'deki', 'taki', 'teki', 'ndan', 'nden', 'nin', 'nun', 'nın',
  'dan', 'den', 'tan', 'ten', 'nda', 'nde', 'yla', 'yle', 'yi', 'yu', 'ya', 'ye', 'na', 'ne',
  'da', 'de', 'ta', 'te', 'la', 'le', 'in', 'un', 'ni', 'nu', 'a', 'e', 'i', 'u', '',
].sort((p, q) => q.length - p.length);
const AYRILMA = new Set(['ndan', 'nden', 'dan', 'den', 'tan', 'ten']); // "-den" = nereden
const YONELME = new Set(['ya', 'ye', 'na', 'ne', 'a', 'e']); // "-e" = nereye

// Eki ayrılmış kök adayları: [{ kok, ek }]
function kokAdaylari(kelime) {
  const adaylar = [];
  for (const ek of EKLER) {
    if (kelime.length - ek.length < 3 || !kelime.endsWith(ek)) continue;
    adaylar.push({ kok: kelime.slice(0, kelime.length - ek.length), ek });
  }
  return adaylar;
}

// Ünsüz yumuşaması: "Ovacık" + "a" → "Ovacığa" (kök "ovacig" = "ovacik")
const YUMUSAMA = { g: 'k', b: 'p', d: 't' };
function kokEsitMi(kok, ad) {
  if (kok === ad) return true;
  const son = kok.at(-1);
  return kok.length === ad.length && YUMUSAMA[son] === ad.at(-1) && kok.slice(0, -1) === ad.slice(0, -1);
}

// Çözümleyicinin kendi kelimeleri yer adına benzetilmesin (bulanık eşleşmede atlanır)
const SOZLUK = new Set(`saat sabah aksam gece ogle oglen ogleden sonra yarisi yol yolu yollar yollari yoldan
  hangi hastane hastaneye hastanesine ambulans arac araci araba binek taksi otomobil standart kapali kapalimi
  acik acikmi riskli durum durumu nasil gider gidebilir gitmek ulasir ulasabilir ulasamiyor koy koyler
  koyleri merkez merkezden cikarsa cikar cikan giderse rota rotasi en yakin kac numarali nolu hasta
  icin ile ve veya mi mu mı var yok gelir gelen yolda yolun yollarin arazi dort ceker kadar
  saatte saatinde simdi bugun yarin`.split(/\s+/));

// Tek kelime → { y, ek, uzaklik } ya da null
function yerlesimEsle(kelime, adaylar) {
  if (kelime.length < 3) return null;
  const kokler = kokAdaylari(kelime);
  // 1) Tam eşleşme (yumuşama dahil)
  for (const { kok, ek } of kokler) {
    for (const a of adaylar) if (kokEsitMi(kok, a.anahtar)) return { y: a.y, ek, uzaklik: 0 };
  }
  if (SOZLUK.has(kelime) || /\d/.test(kelime)) return null;
  // 2) Bulanık: en yakın tek aday, eşik ad uzunluğuna göre; ilk harf aynı olmalı
  let enIyi = null;
  let esitlik = false;
  for (const { kok, ek } of kokler) {
    if (kok.length < 4) continue;
    for (const a of adaylar) {
      if (kok[0] !== a.anahtar[0]) continue;
      const u = duzenlemeUzakligi(kok, a.anahtar);
      if (u === 0 || u > hataEsigi(a.anahtar.length)) continue;
      if (!enIyi || u < enIyi.uzaklik || (u === enIyi.uzaklik && ek.length > enIyi.ek.length && a.y === enIyi.y)) {
        esitlik = Boolean(enIyi && u === enIyi.uzaklik && a.y !== enIyi.y);
        enIyi = { y: a.y, ek, uzaklik: u };
      } else if (u === enIyi.uzaklik && a.y !== enIyi.y) {
        esitlik = true;
      }
    }
  }
  return enIyi && !esitlik ? enIyi : null; // iki ada eşit yakınsa tahmin etme
}

// "Taşlıyamaç köyünden", "Tatvan merkezden": tanım sözcüğü eki önceki ada taşır
const TANIM = /^(koy|ilce|merkez|kasaba|belde|mahalle)/;

// Sorudaki tüm yerleşimler: [{ id, ad, ayrilma, yonelme, yer, uzaklik }] (ilk geçiş sırasıyla)
export function yerlesimleriBul(sade, yerlesimler) {
  const liste = yerlesimListesi(yerlesimler);
  const adaylar = liste.flatMap((y) => adAnahtarlari(y).map((anahtar) => ({ y, anahtar })));
  const kimlikler = new Map(liste.map((y) => [sadelestir(y.id), y]));
  const bulunan = new Map();
  let onceki = null; // bir önceki kelime yer adıysa kaydı
  for (const { k, yer } of kelimeler(sade)) {
    if (onceki && TANIM.test(k)) {
      // "köyünden" → ek önceki ada ait
      if ([...AYRILMA].some((e) => k.endsWith(e))) onceki.ayrilma = true;
      if (/(ye|ya|ne|na)$/.test(k)) onceki.yonelme = true;
      onceki = null;
      continue;
    }
    let es = null;
    // Köy kimliği "K06", "k06dan". İlçe kodları (TAT, HIZ, MUT…) aranmaz:
    // sadeleşmiş metinde "tat", "hız", "mutlaka" gibi sözcüklerle karışır.
    const kimlik = /^(k\d{2})([a-z]*)$/.exec(k);
    if (kimlik && kimlikler.has(kimlik[1])) es = { y: kimlikler.get(kimlik[1]), ek: kimlik[2], uzaklik: 0 };
    // "merkez" tek başına: Bitlis Merkez (yukarıda bir ada bağlanmadıysa)
    if (!es && /^merkez/.test(k)) {
      const m = liste.find((y) => y.id === 'M');
      if (m) es = { y: m, ek: k.slice(6), uzaklik: 0 };
    }
    es = es ?? yerlesimEsle(k, adaylar);
    if (!es) { onceki = null; continue; }
    const kayit = bulunan.get(es.y.id) ?? {
      id: es.y.id, ad: es.y.ad, ayrilma: false, yonelme: false, yer, uzaklik: es.uzaklik, yazilan: k,
    };
    if (AYRILMA.has(es.ek)) kayit.ayrilma = true;
    if (YONELME.has(es.ek)) kayit.yonelme = true;
    bulunan.set(es.y.id, kayit);
    onceki = kayit;
  }
  return [...bulunan.values()].sort((p, q) => p.yer - q.yer);
}

// --- Saat ------------------------------------------------------------------
const DONEM = [
  { kalip: /ogleden\s+sonra/, ad: 'öğleden sonra', cevir: (s) => (s < 12 ? s + 12 : s) },
  { kalip: /\baksam/, ad: 'akşam', cevir: (s) => (s < 12 ? s + 12 : s) },
  { kalip: /\bgece\b(?!\s*yarisi)/, ad: 'gece', cevir: (s) => (s >= 9 && s <= 11 ? s + 12 : s === 12 ? 0 : s) },
  { kalip: /\bsabah/, ad: 'sabah', cevir: (s) => (s === 12 ? 0 : s) },
  { kalip: /\bogle(n|yin)?\b/, ad: 'öğle', cevir: (s) => (s >= 1 && s <= 5 ? s + 12 : s) },
];

// Sorudaki saat → { saat, varsayimlar, hata } (bulunamazsa saat undefined)
export function saatBul(sade) {
  const varsayimlar = [];
  if (/gece\s*yarisi/.test(sade)) return { saat: 0, varsayimlar };
  let saat;
  let dakika = 0;
  const dakikali = /(?:^|[^0-9a-z.,])(\d{1,2})[:.](\d{2})(?![0-9])/.exec(sade);
  const saatKelimesi = /\bsaat\s*(\d{1,2})(?![0-9])/.exec(sade);
  const donemli = /\b(?:sabah|aksam|gece|oglen?|ogleden\s+sonra)\s+(?:saat\s*)?(\d{1,2})(?![0-9])/.exec(sade);
  const ekli = /(?:^|[^0-9a-z])(\d{1,2})(?:de|da|te|ta|deki|daki|teki|taki|e|a|ye|ya)\b/.exec(sade);
  if (dakikali) { saat = Number(dakikali[1]); dakika = Number(dakikali[2]); }
  else if (saatKelimesi) saat = Number(saatKelimesi[1]);
  else if (donemli) saat = Number(donemli[1]);
  else if (ekli) saat = Number(ekli[1]);
  else if (/\boglen?\b/.test(sade) && !/ogleden/.test(sade)) return { saat: 12, varsayimlar };
  if (saat === undefined) return { saat: undefined, varsayimlar };
  if (dakika > 59 || saat > 24) return { saat: undefined, varsayimlar, hata: `Geçersiz saat: ${saat}:${String(dakika).padStart(2, '0')}` };
  if (saat === 24) { saat = 0; varsayimlar.push('24:00 gece yarısı (00:00) olarak alındı.'); }
  for (const d of DONEM) {
    if (!d.kalip.test(sade)) continue;
    const yeni = d.cevir(saat);
    if (yeni !== saat) varsayimlar.push(`"${d.ad} ${saat}" ${String(yeni).padStart(2, '0')}:00 olarak alındı.`);
    saat = yeni;
    break;
  }
  if (dakika) {
    varsayimlar.push(`Hava verisi saatliktir: ${String(saat).padStart(2, '0')}:${String(dakika).padStart(2, '0')} ` +
      `yerine ${String(saat).padStart(2, '0')}:00 verisi kullanıldı.`);
  }
  return { saat, varsayimlar };
}

// --- Cümle kurarken: ek uyumu ve sayı yazımı -----------------------------------
const KALIN = new Set(['a', 'ı', 'o', 'u']);
const SERT = new Set(['f', 's', 't', 'k', 'ç', 'ş', 'h', 'p']); // "fıstıkçı şahap"
const IYELIKLI = /(başı|boyu|kenarı|altı|üstü|konağı|ağzı|yanı|önü|içi)$/;

// Özel ada kesmeyle ek: ekli('Taşlıyamaç', 'ayrilma') → "Taşlıyamaç'tan"
//   ayrilma: -dan/-den/-tan/-ten · bulunma: -da/-de/-ta/-te · yonelme: -a/-e/-ya/-ye
export function ekli(ad, tur) {
  const kucuk = String(ad).toLocaleLowerCase('tr');
  const unluler = kucuk.match(/[aeıioöuü]/g) ?? ['e'];
  const kalin = KALIN.has(unluler.at(-1));
  const son = kucuk.at(-1);
  const unluIleBiter = /[aeıioöuü]/.test(son);
  // İyelikli birleşik adlar kaynaştırma "n"si alır: Çatakbaşı'ndan, Dereboyu'na, Gölkenarı'nda
  if (IYELIKLI.test(kucuk)) return `${ad}'n${tur === 'yonelme' ? '' : 'd'}${kalin ? 'a' : 'e'}${tur === 'ayrilma' ? 'n' : ''}`;
  if (tur === 'yonelme') return `${ad}'${unluIleBiter ? 'y' : ''}${kalin ? 'a' : 'e'}`;
  const d = SERT.has(son) ? 't' : 'd';
  const govde = `${d}${kalin ? 'a' : 'e'}`;
  return `${ad}'${tur === 'ayrilma' ? `${govde}n` : govde}`;
}

// Saatin okunuşuna göre bulunma eki: 10:00'da (on), 07:00'de (yedi), 03:00'te (üç)
const SAAT_EKI = ['da', 'de', 'de', 'te', 'te', 'te', 'da', 'de', 'de', 'da'];
export function saatEkli(saat) {
  const n = Number(saat);
  let ek;
  if (n === 0 || n === 10) ek = 'da'; // sıfır, on
  else if (n === 20) ek = 'de'; // yirmi
  else ek = SAAT_EKI[n % 10];
  return `${String(n).padStart(2, '0')}:00'${ek}`;
}

// 16.5 → "16,5" · 20 → "20" · -12 → "-12" (Türkçe ondalık virgül)
export function sayiYaz(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return String(n);
  const yuvarlak = Math.round(n * 100) / 100;
  return String(yuvarlak).replace('.', ',');
}

// Durum adlarının okunur hâli
export const DURUM_ADI = Object.freeze({ acik: 'açık', riskli: 'riskli', kapali: 'kapalı' });
export const durumAdi = (d) => DURUM_ADI[d] ?? String(d ?? 'bilinmiyor');
