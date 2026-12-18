// =====================================================================
// Kış Kalkanı — Gerekçe yazımı ve sayı denetimi (rationale.js)  — ister 3.2 / 3.3
// ---------------------------------------------------------------------
// SAF modül: DOM, ağ, Node API yok (ajan servisi ve tarayıcı demo kipi).
//
// cevapYaz(cozumleme, motorCevabi, havaDurumu) → { cevap, rota, gerekce }
//   ŞABLONLA yazar ve YALNIZ motorun verdiği sayıları kullanır: maliyet,
//   km, skor, skoru oluşturan puanlar ve durumlar çekirdekten gelir; burada
//   tek bir sayı bile hesaplanmaz (toplama/çarpma yok, yalnız biçimleme).
//   motorCevabi niyete göre:
//     rota                → POST /ic/rota cevabı (gerekce_verisi ile)
//     yol_durumu          → POST /ic/risk cevabı
//     kapali_yollar       → POST /ic/risk cevabı
//     ulasilamayan_koyler → { koyler: POST /ic/koyler cevabı, risk: POST /ic/risk cevabı }
//
// sayiDenetimi(metinler, motorCevabi, { soru }) → { gecerli, yabanci, denetlenen }
//   Yapay zekanın yazdığı metindeki HER sayı ve HER yol/köy kimliği motor
//   verisinde (ya da soruda) geçiyor mu? Geçmeyen değer = uydurma → çağıran
//   şablon metne döner (ister 3.3). "16,5" ondalık virgülü, "×1,5" çarpanı,
//   "10:00" saati ve "4x4" araç adı doğru ayrıştırılır.
// =====================================================================
import { ekli, saatEkli, sayiYaz, durumAdi } from './language.js';
import { yardimMetni } from './intent.js';

export { sayiYaz, ekli, saatEkli };

// --- Hava verisi durumu (ister 3.5) ----------------------------------------
// havaDurumu: { tur: 'guncel' }
//           | { tur: 'son_bilinen', veri_saati, istenen_saat, alindi: ISO, simdi?: ms, neden? }
//           | { tur: 'yok', neden? }
const hh = (s) => `${String(s).padStart(2, '0')}:00`;

export function yasMetni(alindi, simdi = Date.now()) {
  const fark = Math.max(0, simdi - Date.parse(alindi));
  if (!Number.isFinite(fark)) return 'alınma zamanı bilinmiyor';
  const dk = Math.floor(fark / 60000);
  if (dk < 1) return 'az önce alındı';
  if (dk < 60) return `${dk} dk önce alındı`;
  const sa = Math.floor(dk / 60);
  if (sa < 48) return `${sa} sa önce alındı`;
  return `${Math.floor(sa / 24)} gün önce alındı`;
}

export function havaVerisiMetni(h) {
  if (!h || h.tur === 'guncel') return 'güncel';
  const neden = h.neden ?? 'hava servisine ulaşılamadı';
  if (h.tur === 'son_bilinen') {
    const fark = h.istenen_saat !== undefined && h.istenen_saat !== h.veri_saati
      ? ` — ${hh(h.istenen_saat)} için kayıt yoktu` : '';
    return `son bilinen (${hh(h.veri_saati)} verisi${fark}, ${yasMetni(h.alindi, h.simdi)}; ${neden})`;
  }
  return `yok (hava hiç alınamadı; yalnız kayıtlı yol durumları, yol tipi, rakım ve gece kuralı kullanıldı; ${neden})`;
}

// Gerekçeye eklenen hava satırı (güncelse satır yok)
export function havaSatiri(h) {
  if (!h || h.tur === 'guncel') return null;
  if (h.tur === 'son_bilinen') {
    return `Hava verisi alınamadı; risk ${hh(h.veri_saati)} saatinin son bilinen hava kaydıyla hesaplandı ` +
      `(${yasMetni(h.alindi, h.simdi)}). Kar/rüzgâr o andan beri değişmiş olabilir.`;
  }
  return 'Hava verisi hiç alınamadı; risk yalnız yol tipi, rakım, gece kuralı ve elle girilen yol durumlarıyla ' +
    'hesaplandı — kar, rüzgâr, buzlanma ve çamur etkisi YOK sayıldı, gerçek durum daha kötü olabilir.';
}

// --- Yol cümleleri ------------------------------------------------------------
export const aracAdi = (a) => (a === 'standart' ? 'standart araç' : '4x4 araç (ambulans)');
const uclar = (y) => `${y.baslangic_ad ?? y.baslangic}–${y.bitis_ad ?? y.bitis}`;
export const yolTanimi = (y) => `${y.id} (${uclar(y)}, ${y.tip}, ${sayiYaz(y.uzunluk_km)} km)`;

// "skor 6: toprak yol +2, kar 45 cm +2, rakım 2010 m +1"
export function skorAciklamasi(y) {
  const g = y.gerekceler ?? [];
  return `skor ${y.skor}${g.length ? `: ${g.join(', ')}` : ''}`;
}

// Durumun nedeni: elle verilen karar hava hesabından ayrı söylenir
// ("skor 4, kapalı" çelişkili görünmesin → "elle kapatıldı")
export function durumNedeni(y) {
  if (y.manuel_durum === 'kapali') {
    return `elle kapatıldı (hava hesabı: ${skorAciklamasi(y)} → ${durumAdi(y.hesaplanan_durum)})`;
  }
  if (y.manuel_durum === 'riskli' && y.hesaplanan_durum !== 'riskli' && y.durum === 'riskli') {
    return `elle riskli işaretlendi (hava hesabı: ${skorAciklamasi(y)} → ${durumAdi(y.hesaplanan_durum)})`;
  }
  return `${durumAdi(y.durum)} (${skorAciklamasi(y)})`;
}

export function aracEtkisi(y, arac) {
  if (y.durum === 'acik') return 'her araç geçebilir';
  if (y.durum === 'kapali') return 'hiçbir araç geçemez';
  return arac === 'standart'
    ? 'standart araç geçemez (yalnız açık yollar); 4x4 geçebilir'
    : '4x4 (ambulans) geçebilir, uzunluğu ×1,5 sayılır; standart araç geçemez';
}

// --- ROTA --------------------------------------------------------------------
// Yolu rotanın gidiş yönünde yaz: Y18 (Taşlıyamaç–Kayalıdere), kayıttaki yön ters olsa da
const yonlu = (y, adim) => (adim && adim.nereden === y.bitis
  ? { ...y, baslangic: y.bitis, bitis: y.baslangic, baslangic_ad: y.bitis_ad, bitis_ad: y.baslangic_ad }
  : y);

function rotaYolSatiri(yol, adim, arac) {
  const y = yonlu(yol, adim);
  let maliyet = '';
  if (adim) {
    maliyet = adim.carpan && adim.carpan !== 1
      ? `; maliyet ${sayiYaz(adim.uzunluk_km)} × ${sayiYaz(adim.carpan)} = ${sayiYaz(adim.maliyet)}`
      : `; maliyet ${sayiYaz(adim.maliyet)}`;
  }
  const etki = y.durum === 'riskli' ? `; ${aracEtkisi(y, arac)}` : '';
  return `${yolTanimi(y)}: ${durumNedeni(y)}${etki}${maliyet}.`;
}

function engelSatiri(e, arac, rotadaMi, ulasilir = true) {
  const bas = `${e.id} (${uclar(e)}) ${durumNedeni(e)}`;
  if (e.neden === 'sinirda') {
    return `${bas}: ulaşılabilen bölgeden dışarı çıkan yollardan biri; ${aracEtkisi(e, arac)}.`;
  }
  if (e.durum === 'riskli' && arac !== 'standart') {
    if (rotadaMi) return `${bas}: en kısa rotada; 4x4 geçebildiği için rota yine bu yoldan geçiyor (×1,5 maliyetle).`;
    return ulasilir
      ? `${bas}: en kısa rotada; 4x4 geçebilir ama ×1,5 maliyetle başka rota daha ucuz kaldı.`
      : `${bas}: en kısa rotada; 4x4 geçebilir (×1,5 maliyetle) ama rotanın kalanı kapalı olduğu için işe yaramıyor.`;
  }
  return `${bas}: en kısa rota bu yoldan geçerdi; ${aracEtkisi(e, arac)}, bu yüzden kullanılmadı.`;
}

const ayniDizi = (a = [], b = []) => a.length === b.length && a.every((x, i) => x === b[i]);

function rotaYaz(c, m) {
  const gv = m.gerekce_verisi ?? {};
  const kaynak = m.kaynak ?? c.kaynak;
  const saat = m.saat ?? c.saat;
  const arac = m.arac ?? c.arac;
  const yollar = m.yollar ?? [];
  const gerekce = [];
  let cevap;
  if (m.ulasilabilir && !yollar.length) {
    cevap = `${kaynak.ad} hastaneli bir ilçe merkezi: ambulans yola çıkmadan hastanededir (maliyet ${sayiYaz(m.maliyet)}).`;
  } else if (m.ulasilabilir) {
    cevap = `${m.hedef.ad}, ${sayiYaz(m.maliyet)} birim maliyetle ulaşılır: ${ekli(kaynak.ad, 'ayrilma')} ` +
      `saat ${saatEkli(saat)} çıkan ${aracAdi(arac)} ${yollar.join(' → ')} yolunu izler ` +
      `(${sayiYaz(m.toplam_km)} km).`;
  } else {
    cevap = `ULAŞILAMAZ: ${ekli(kaynak.ad, 'ayrilma')} saat ${saatEkli(saat)} ${aracAdi(arac)} ile ` +
      'hiçbir hastaneye ulaşılamıyor.';
  }

  // 1) Rotadaki her yol: durum, skor ve skoru oluşturan puanlar
  const adimlar = new Map((m.adimlar ?? []).map((a) => [a.yol, a]));
  for (const y of gv.rota_yollari ?? []) gerekce.push(rotaYolSatiri(y, adimlar.get(y.id), arac));

  // 2) Engeller: neden ideal rotadan sapıldı / neden ulaşılamıyor
  const rotada = new Set(yollar);
  for (const e of gv.engeller ?? []) gerekce.push(engelSatiri(e, arac, rotada.has(e.id), m.ulasilabilir));
  if (!gv.engeller && Array.isArray(m.engelleyen_yollar)) {
    for (const e of m.engelleyen_yollar) gerekce.push(`${e.id} ${durumAdi(e.durum)}: ulaşılabilen bölgeden çıkışı kesiyor.`);
  }

  // 3) İdeal rota ile karşılaştırma
  const ideal = gv.ideal;
  if (ideal && m.ulasilabilir && yollar.length) {
    if (ayniDizi(ideal.yollar, yollar)) {
      gerekce.push(`Hiçbir yol kapalı ya da riskli olmasaydı da en kısa rota buydu (${ideal.yollar.join(' → ')}, ` +
        `${sayiYaz(ideal.toplam_km)} km).`);
    } else {
      gerekce.push(`Hiçbir yol kapalı ya da riskli olmasaydı en kısa rota ${ideal.yollar.join(' → ')} ile ` +
        `${ideal.hedef.ad} olurdu (${sayiYaz(ideal.toplam_km)} km); yukarıdaki engeller yüzünden ` +
        `${m.hedef.ad} rotası (${sayiYaz(m.toplam_km)} km) seçildi.`);
    }
  } else if (ideal && !m.ulasilabilir) {
    gerekce.push(`Yollar açık olsaydı ${ekli(ideal.hedef.ad, 'yonelme')} ${ideal.yollar.join(' → ')} ile ` +
      `${sayiYaz(ideal.toplam_km)} km'de gidilirdi.`);
  }
  if (!m.ulasilabilir && arac === 'standart' && (gv.engeller ?? []).some((e) => e.durum === 'riskli')) {
    gerekce.push('Engellerden bazıları yalnız riskli: 4x4 araç (ambulans) bunlardan geçebilir — 4x4 için yeniden sorun.');
  }

  // 4) Diğer hastaneler (motorun sıraladığı)
  const diger = (m.diger_hastaneler ?? []).slice(0, 2);
  if (diger.length) {
    gerekce.push(`Sonraki seçenekler: ${diger.map((d) => `${d.ad} ${sayiYaz(d.maliyet)} birim (${d.yollar.join(' → ')})`).join('; ')}.`);
  }
  return { cevap, rota: [...yollar], gerekce };
}

// --- YOL DURUMU / KAPALI YOLLAR ------------------------------------------------
const BUYUK = { acik: 'AÇIK', riskli: 'RİSKLİ', kapali: 'KAPALI' };

function yolDurumuYaz(c, m) {
  const harita = new Map((m.yollar ?? []).map((y) => [y.id, y]));
  const secili = (c.yollar?.length ? c.yollar : [c.yol]).map((id) => harita.get(id)).filter(Boolean);
  const saat = m.saat ?? c.saat;
  if (!secili.length) return { cevap: `İstenen yol motor cevabında bulunamadı (${c.yol ?? '?'}).`, rota: [], gerekce: [] };
  const gerekce = secili.map((y) => `${yolTanimi(y)}: ${durumNedeni(y)}; ${aracEtkisi(y, c.arac)}.`);
  let cevap;
  if (secili.length === 1) {
    const y = secili[0];
    cevap = `${y.id} (${uclar(y)}) saat ${saatEkli(saat)} ${BUYUK[y.durum] ?? y.durum}: ${aracEtkisi(y, c.arac)}.`;
  } else {
    cevap = `Saat ${saatEkli(saat)} ${secili.map((y) => `${y.id} ${durumAdi(y.durum)}`).join(', ')}.`;
  }
  return { cevap, rota: [], gerekce };
}

function kapaliYollarYaz(c, m) {
  const yollar = m.yollar ?? [];
  const kapali = yollar.filter((y) => y.durum === 'kapali');
  const riskli = yollar.filter((y) => y.durum === 'riskli');
  const sayi = m.sayilar ?? {};
  const saat = m.saat ?? c.saat;
  const liste = (d) => d.map((y) => y.id).join(', ');
  const cevap = `Saat ${saatEkli(saat)} ` +
    (kapali.length ? `${sayi.kapali ?? kapali.length} yol kapalı (${liste(kapali)})` : 'kapalı yol yok') +
    (riskli.length ? `, ${sayi.riskli ?? riskli.length} yol riskli (${liste(riskli)})` : ', riskli yol yok') +
    (sayi.acik !== undefined ? `; ${sayi.acik} yol açık.` : '.');
  const gerekce = [
    ...kapali.map((y) => `${yolTanimi(y)}: ${durumNedeni(y)}; hiçbir araç geçemez.`),
    ...riskli.map((y) => `${yolTanimi(y)}: ${durumNedeni(y)}; yalnız 4x4 (ambulans) geçebilir.`),
  ];
  return { cevap, rota: [], gerekce };
}

// --- ULAŞILAMAYAN KÖYLER ---------------------------------------------------------
function koylerYaz(c, m) {
  const k = m.koyler && !Array.isArray(m.koyler) ? m.koyler : m;
  const koyler = k.koyler ?? [];
  const kopuk = koyler.filter((x) => !x.ulasilabilir);
  const ozet = k.ozet ?? {};
  const arac = k.arac ?? c.arac;
  const saat = k.saat ?? c.saat;
  const toplam = ozet.toplam ?? koyler.length;
  if (!kopuk.length) {
    return { cevap: `Saat ${saatEkli(saat)} ${aracAdi(arac)} ile ${toplam} köyün hepsi bir hastaneye ulaşabiliyor.`, rota: [], gerekce: [] };
  }
  const cevap = `Saat ${saatEkli(saat)} ${aracAdi(arac)} ile ${toplam} köyden ` +
    `${ozet.ulasilamayan ?? kopuk.length} tanesi hiçbir hastaneye ulaşamıyor: ` +
    `${kopuk.map((x) => `${x.ad} (${x.id})`).join(', ')}` +
    (ozet.ulasilamayan_nufus !== undefined ? ` — toplam ${ozet.ulasilamayan_nufus} kişi.` : '.');
  // Ulaşılamayan köyleri dışarıya bağlayan yollar: tanım gereği hepsi bu araçla kullanılamıyor
  const kopukKume = new Set(kopuk.map((x) => x.id));
  const sinir = (m.risk?.yollar ?? []).filter((y) => kopukKume.has(y.baslangic) !== kopukKume.has(y.bitis));
  const gerekce = sinir.map((y) => `${yolTanimi(y)}: ${durumNedeni(y)}; ${aracEtkisi(y, arac)} → ` +
    `${kopukKume.has(y.baslangic) ? y.baslangic_ad ?? y.baslangic : y.bitis_ad ?? y.bitis} tarafı kopuk.`);
  gerekce.push(`Kopuk köyler: ${kopuk.map((x) => `${x.ad} (${x.ilce}, ${x.nufus} kişi)`).join('; ')}.`);
  if (arac === 'standart' && sinir.some((y) => y.durum === 'riskli')) {
    gerekce.push('Bu yollardan bazıları yalnız riskli: 4x4 araçla (ambulans) durum farklı olabilir.');
  }
  return { cevap, rota: [], gerekce };
}

// =====================================================================
// ANA FONKSİYON
// =====================================================================
export function cevapYaz(cozumleme, motorCevabi, havaDurumu) {
  const c = cozumleme ?? {};
  const m = motorCevabi ?? {};
  let sonuc;
  if (c.niyet === 'rota') sonuc = rotaYaz(c, m);
  else if (c.niyet === 'yol_durumu') sonuc = yolDurumuYaz(c, m);
  else if (c.niyet === 'kapali_yollar') sonuc = kapaliYollarYaz(c, m);
  else if (c.niyet === 'ulasilamayan_koyler') sonuc = koylerYaz(c, m);
  else return { cevap: yardimMetni(c), rota: [], gerekce: [] };
  const satir = havaSatiri(havaDurumu);
  if (satir) sonuc.gerekce.push(satir);
  for (const v of c.varsayimlar ?? []) sonuc.gerekce.push(`Varsayım: ${v}`);
  return sonuc;
}

// =====================================================================
// SAYI DENETİMİ (ister 3.3) — yapay zeka metni motor verisine karşı
// =====================================================================
// Kural sabitleri: riskli yol çarpanı ×1,5 ve durum eşikleri (3 riskli, 5 kapalı)
const KURAL_SAYILARI = [0, 1.5, 3, 5];
const KIMLIK = /\b([YK])(\d{2})\b/gi;

// Metinden sayılar ve kimlikler: "×1,5" → 1.5 · "16,5 km" → 16.5 · "10:00" → 10, 0
// "1.800 m" → 1800 (binlik nokta) · "4x4" ve "Y12" sayı sayılmaz
export function metinCoz(metin) {
  let s = String(metin ?? '');
  const kimlikler = [];
  s = s.replace(/\b4\s*[x×]\s*4\b/gi, ' ');
  s = s.replace(KIMLIK, (_, h, n) => { kimlikler.push(`${h.toUpperCase()}${n}`); return ' '; });
  s = s.replace(/[x×]\s*(?=\d)/g, ' ');
  s = s.replace(/\b\d{1,3}(?:\.\d{3})+(?![\d,])/g, (b) => b.replace(/\./g, ''));
  const sayilar = [];
  for (const e of s.matchAll(/\d+(?:[.,]\d+)?/g)) sayilar.push({ metin: e[0], deger: Number(e[0].replace(',', '.')) });
  return { sayilar, kimlikler };
}

// Motor verisindeki tüm sayılar (dizi uzunlukları dahil: "3 yol kapalı") ve kimlikler
export function motorDegerleri(veri, ek = {}) {
  const sayilar = new Set(KURAL_SAYILARI);
  const kimlikler = new Set();
  const gez = (d) => {
    if (typeof d === 'number' && Number.isFinite(d)) sayilar.add(Math.abs(d));
    else if (typeof d === 'string') {
      const r = metinCoz(d);
      for (const x of r.sayilar) sayilar.add(x.deger);
      for (const id of r.kimlikler) kimlikler.add(id);
    } else if (Array.isArray(d)) { sayilar.add(d.length); d.forEach(gez); }
    else if (d && typeof d === 'object') Object.values(d).forEach(gez);
  };
  gez(veri);
  if (ek.soru) gez(String(ek.soru));
  return { sayilar, kimlikler };
}

export function sayiDenetimi(metinler, motorCevabi, ek = {}) {
  const izinli = motorDegerleri(motorCevabi, ek);
  const izinliSayilar = [...izinli.sayilar];
  const yabanci = [];
  const liste = (Array.isArray(metinler) ? metinler.flat(2) : [metinler]).filter((m) => m !== null && m !== undefined);
  let denetlenen = 0;
  for (const metin of liste) {
    const { sayilar, kimlikler } = metinCoz(metin);
    for (const x of sayilar) {
      denetlenen += 1;
      if (!izinliSayilar.some((d) => Math.abs(d - x.deger) < 1e-6) && !yabanci.includes(x.metin)) yabanci.push(x.metin);
    }
    for (const id of kimlikler) {
      denetlenen += 1;
      if (!izinli.kimlikler.has(id) && !yabanci.includes(id)) yabanci.push(id);
    }
  }
  return { gecerli: yabanci.length === 0, yabanci, denetlenen };
}
