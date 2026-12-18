// risk-kurallari.js — Modül 2 resmî kuralları (SAF fonksiyonlar: DOM, ağ, depolama yok)
// Aynı dosya iki yerde kullanılır:
//   1) api-engine/local-driver.js: sunucusuz modda risk ve rota bu fonksiyonlarla hesaplanır
//   2) map-saat.js: sunucudan gelen cevabı tek biçime çevirir (normalize)
// Böylece demo ile backend aynı sonucu verir (örnek testler: data/ornek_testler.json).
//
// RİSK SKORU (bir yol, bir saat) = parçaların toplamı:
//   Yol tipi  asfalt / stabilize / toprak            0 / 1 / 2
//   Kar       10–29 cm / 30–49 cm / 50 cm ve üzeri    +1 / +2 / +3
//   Rüzgâr    40–59 km/s / 60 km/s ve üzeri           +1 / +2
//   Rakım     en yüksek nokta 1800 m ve üzeri         +1
//   Buzlanma  sıcaklık −10 °C ve altı                 +1
//   Gece      22:00–06:00 (22 dahil, 6 hariç), en yüksek nokta ≥ 1800 m  +1  (S4)
//   Çamur     toprak yol ve sıcaklık > 0 °C           +1  (S4)
// Durum: 0–2 açık, 3–4 riskli, 5+ kapalı.
// Elle durum: kapali → her zaman kapalı; riskli → en az riskli; acik → hava belirler.

// --- Sabitler ---------------------------------------------------------
export const DURUMLAR = ['acik', 'riskli', 'kapali'];
export const ARACLAR = ['standart', '4x4'];
export const SENARYO_GUNU = '2027-01-15'; // hava.json'daki tek gün
export const ULASILAMAZ = 'ULAŞILAMAZ';

const TIP_PUANI = { asfalt: 0, stabilize: 1, toprak: 2 };
const SIRA = { acik: 0, riskli: 1, kapali: 2 }; // büyük = daha kötü

// Araç hangi durumdaki yollardan geçebilir (ambulanslar 4x4)
export const GECILIR = {
  standart: new Set(['acik']),
  '4x4': new Set(['acik', 'riskli']),
};
export const RISKLI_CARPAN = 1.5; // riskli yolda uzunluk ×1,5 sayılır

// --- Saat yardımcıları --------------------------------------------------

/** 7, "7", "07", "07:00", "2027-01-15T07:00" → 7 · geçersizse null */
export function saatNo(deger) {
  if (deger === null || deger === undefined || deger === '') return null;
  if (typeof deger === 'number') return Number.isInteger(deger) && deger >= 0 && deger <= 23 ? deger : null;
  const m = String(deger).trim().match(/(?:T|^)(\d{1,2})(?::\d{2})?(?::\d{2})?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0 && n <= 23 ? n : null;
}

/** 7 → "07" (adres ve API için) */
export const iki = (n) => String(n).padStart(2, '0');

/** 7 → "07:00" (ekran için) */
export const saatEtiketi = (n) => `${iki(n)}:00`;

// --- Parça puanları (tek tek test edilebilir) ---------------------------
export const tipPuani = (tip) => TIP_PUANI[tip] ?? 0;
export function karPuani(cm) {
  const k = Number(cm) || 0;
  return k >= 50 ? 3 : k >= 30 ? 2 : k >= 10 ? 1 : 0;
}
export function ruzgarPuani(kmh) {
  const r = Number(kmh) || 0;
  return r >= 60 ? 2 : r >= 40 ? 1 : 0;
}
export const rakimPuani = (m) => (Number(m) >= 1800 ? 1 : 0);
export function buzPuani(c) {
  if (c === null || c === undefined || c === '') return 0; // sıcaklık yok → buzlanma sayılmaz
  return Number(c) <= -10 ? 1 : 0;
}

/** S4 gece kuralı: saat 22:00–06:00 (22 dahil, 6 hariç) ve rakım ≥ 1800 m → +1 · saat yoksa 0 */
export const geceMi = (saat) => { const s = saatNo(saat); return s !== null && (s >= 22 || s < 6); };
export const gecePuani = (saat, m) => (geceMi(saat) && Number(m) >= 1800 ? 1 : 0);
/** S4 çamur kuralı: toprak yolda sıcaklık 0 °C'nin üzerindeyse +1 · sıcaklık yoksa 0 */
export function camurPuani(tip, c) {
  if (tip !== 'toprak' || c === null || c === undefined || c === '') return 0;
  return Number(c) > 0 ? 1 : 0;
}

/** Skor → durum: 0–2 açık, 3–4 riskli, 5+ kapalı */
export function skordanDurum(skor) {
  return skor >= 5 ? 'kapali' : skor >= 3 ? 'riskli' : 'acik';
}

/** İki durumdan daha kötüsü */
export const dahaKotu = (a, b) => ((SIRA[b] ?? 0) > (SIRA[a] ?? 0) ? b : a);

/**
 * Etkin durum: elle "kapali" → kapalı (hava ne olursa olsun);
 * elle "riskli" → en az riskli; elle "acik" → hesaplanan durum.
 */
export function etkinDurum(manuel, hesaplanan) {
  if (manuel === 'kapali') return 'kapali';
  if (manuel === 'riskli') return dahaKotu('riskli', hesaplanan);
  return hesaplanan;
}

/**
 * Bir yolun bir saatteki skoru.
 *   yol : { tip, en_yuksek_rakim_m }
 *   hava: { kar_cm, ruzgar_kmh, sicaklik_c } ya da null (veri yoksa hava parçaları 0)
 *   saat: sorgunun saati (gece kuralı için; verilmezse gece puanı 0)
 * Dönen: { skor, bilesenler: { tip, kar, ruzgar, rakim, buzlanma, gece, camur } }
 */
export function riskSkoru(yol, hava, saat = null) {
  const h = hava || {};
  const bilesenler = {
    tip: tipPuani(yol.tip),
    kar: karPuani(h.kar_cm),
    ruzgar: ruzgarPuani(h.ruzgar_kmh),
    rakim: rakimPuani(yol.en_yuksek_rakim_m),
    buzlanma: buzPuani(h.sicaklik_c),
    gece: gecePuani(saat, yol.en_yuksek_rakim_m),
    camur: camurPuani(yol.tip, h.sicaklik_c),
  };
  const skor = Object.values(bilesenler).reduce((t, p) => t + p, 0);
  return { skor, bilesenler };
}

// --- Hava kayıtları -------------------------------------------------------

// Bölge adı karşılaştırması: "GÜROYMAK" = "güroymak" = "Guroymak"
const HARF = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
export const bolgeAnahtari = (ad) =>
  String(ad ?? '').trim().toLocaleLowerCase('tr').replace(/[çğıöşüâîû]/g, (h) => HARF[h]);

/** Hava kaydını tek biçime getirir: { ilce, zaman, saat, kar_cm, ruzgar_kmh, sicaklik_c } */
export function havaKaydi(k) {
  const saat = saatNo(k.saat ?? k.zaman);
  return {
    ilce: k.ilce ?? k.hava_bolgesi ?? k.bolge,
    zaman: k.zaman ?? (saat === null ? null : `${SENARYO_GUNU}T${iki(saat)}:00`),
    saat,
    kar_cm: k.kar_cm ?? null,
    ruzgar_kmh: k.ruzgar_kmh ?? null,
    sicaklik_c: k.sicaklik_c ?? null,
  };
}

/** Kayıt listesi → hızlı arama tablosu: "bolge|saat" → kayıt */
export function havaIndeksi(kayitlar) {
  const tablo = new Map();
  for (const ham of kayitlar || []) {
    const k = havaKaydi(ham);
    if (k.saat !== null && k.ilce) tablo.set(`${bolgeAnahtari(k.ilce)}|${k.saat}`, k);
  }
  return tablo;
}

export const havaBul = (indeks, bolge, saat) => indeks.get(`${bolgeAnahtari(bolge)}|${saat}`) ?? null;

// --- Saatlik risk -----------------------------------------------------------

/**
 * Tek yol, tek saat: skor + bileşenler + hesaplanan / elle / etkin durum + o saatin havası.
 * yol.durum = yetkilinin kaydettiği (elle) durum.
 */
export function yolSaatRiski(yol, hava, saat) {
  const { skor, bilesenler } = riskSkoru(yol, hava, saat);
  const hesaplanan = skordanDurum(skor);
  const durum = etkinDurum(yol.durum, hesaplanan);
  return {
    id: yol.id,
    saat: saatEtiketi(saat),
    skor,
    bilesenler,
    hesaplanan_durum: hesaplanan,
    manuel_durum: yol.durum,
    durum,
    elle_belirlendi: durum !== hesaplanan, // elle durum hava sonucunu değiştirdi mi?
    hava_bolgesi: yol.hava_bolgesi,
    hava: hava ? { kar_cm: hava.kar_cm, ruzgar_kmh: hava.ruzgar_kmh, sicaklik_c: hava.sicaklik_c } : null,
  };
}

/** Bütün yollar, bir saat (yol id sırasıyla) */
export function saatlikRisk(yollar, indeks, saat) {
  return [...(yollar || [])]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((y) => yolSaatRiski(y, havaBul(indeks, y.hava_bolgesi, saat), saat));
}

/** Bir saatin özeti: { acik, riskli, kapali } yol sayıları (zaman şeridi ısı hücresi) */
export function durumSayilari(satirlar) {
  const say = { acik: 0, riskli: 0, kapali: 0 };
  for (const s of satirlar || []) if (s.durum in say) say[s.durum]++;
  return say;
}

// --- Rota: en yakın hastane (Dijkstra, dizi tarama — backend/graf.js ile aynı) ---

// Yol id dizilerini sözlük sırasıyla karşılaştırır: ["Y17"] < ["Y18","Y02"]
export function diziKarsilastir(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
}
// Etiket karşılaştırma: önce maliyet, eşitse yol id listesi (deterministik)
const etiketKarsilastir = (x, y) => (Math.abs(x.maliyet - y.maliyet) > 1e-9 ? x.maliyet - y.maliyet : diziKarsilastir(x.yollar, y.yollar));

/**
 * kaynak yerleşimden en yakın hastaneye rota.
 *   yerlesimler: [{ id, ad, hastane, tur }]
 *   yollar     : [{ id, baslangic, bitis, uzunluk_km, durum }]  (durum = o saatin etkin durumu)
 *   arac       : 'standart' | '4x4'
 * Maliyet = Σ uzunluk; riskli yolda ×1,5. Eşitlikte küçük hastane id'si, sonra küçük yol listesi.
 * Dönen: { ulasilabilir, kaynak, arac, hedef, maliyet, toplam_km, yollar, adimlar } ya da ULAŞILAMAZ
 */
export function enYakinHastane(yerlesimler, yollar, kaynak, arac) {
  const gecer = GECILIR[arac] || GECILIR['4x4'];
  const yer = new Map((yerlesimler || []).map((y) => [y.id, y]));
  const carpan = (y) => (y.durum === 'riskli' ? RISKLI_CARPAN : 1);
  const komsu = new Map();
  const ekle = (a, b, yol) => { if (!komsu.has(a)) komsu.set(a, []); komsu.get(a).push({ hedef: b, yol }); };
  for (const y of yollar || []) {
    if (!gecer.has(y.durum)) continue;
    ekle(y.baslangic, y.bitis, y);
    ekle(y.bitis, y.baslangic, y);
  }
  for (const l of komsu.values()) l.sort((p, q) => (p.yol.id < q.yol.id ? -1 : 1));

  // Etiket = { maliyet, km, yollar, dugumler }: yol listesi etiketle taşınır
  const etiket = new Map([[kaynak, { maliyet: 0, km: 0, yollar: [], dugumler: [kaynak] }]]);
  const bitti = new Set();
  for (;;) {
    let sec = null;
    for (const [d, e] of etiket) if (!bitti.has(d) && (sec === null || etiketKarsilastir(e, etiket.get(sec)) < 0)) sec = d;
    if (sec === null) break;
    bitti.add(sec);
    const e = etiket.get(sec);
    for (const { hedef, yol } of komsu.get(sec) || []) {
      if (bitti.has(hedef)) continue;
      const yeni = {
        maliyet: e.maliyet + Number(yol.uzunluk_km) * carpan(yol), km: e.km + Number(yol.uzunluk_km),
        yollar: [...e.yollar, yol.id], dugumler: [...e.dugumler, hedef],
      };
      const eski = etiket.get(hedef);
      if (!eski || etiketKarsilastir(yeni, eski) < 0) etiket.set(hedef, yeni);
    }
  }

  const hastaneli = (y) => y && (y.hastane === true || y.hastane === 1 || y.tur === 'merkez');
  const siralama = [...etiket.keys()].filter((id) => hastaneli(yer.get(id)))
    .sort((a, b) => {
      const p = etiket.get(a), q = etiket.get(b);
      if (Math.abs(p.maliyet - q.maliyet) > 1e-9) return p.maliyet - q.maliyet;
      return a !== b ? (a < b ? -1 : 1) : diziKarsilastir(p.yollar, q.yollar);
    });
  const kaynakBilgi = { id: kaynak, ad: yer.get(kaynak)?.ad ?? kaynak };
  if (!siralama.length) {
    // "Neden?": ulaşılan bölgeyi dışarı bağlayan ama bu araçla geçilemeyen yollar
    const erisilen = new Set(etiket.keys());
    const engelleyen_yollar = (yollar || [])
      .filter((y) => erisilen.has(y.baslangic) !== erisilen.has(y.bitis) && !gecer.has(y.durum))
      .map((y) => ({ id: y.id, baslangic: y.baslangic, bitis: y.bitis, durum: y.durum }))
      .sort((p, q) => (p.id < q.id ? -1 : 1));
    return { ulasilabilir: false, sonuc: ULASILAMAZ, kaynak: kaynakBilgi, arac, hedef: null, maliyet: null, yollar: [], adimlar: [], engelleyen_yollar };
  }

  const hedef = siralama[0], en = etiket.get(hedef);
  const yolMap = new Map((yollar || []).map((y) => [y.id, y]));
  const adimlar = en.yollar.map((id, i) => {
    const y = yolMap.get(id);
    return {
      yol: id, nereden: en.dugumler[i], nereye: en.dugumler[i + 1], uzunluk_km: Number(y.uzunluk_km),
      durum: y.durum, carpan: carpan(y), maliyet: yuvarla(Number(y.uzunluk_km) * carpan(y)),
    };
  });
  return {
    ulasilabilir: true,
    sonuc: hedef,
    kaynak: kaynakBilgi,
    arac,
    hedef: { id: hedef, ad: yer.get(hedef)?.ad ?? hedef },
    maliyet: yuvarla(en.maliyet),
    toplam_km: yuvarla(en.km),
    yollar: en.yollar,
    adimlar,
    // Ulaşılabilen diğer hastaneler (ucuzdan pahalıya; backend/rotalar-m2.js ile aynı): "neden bu hastane?"
    diger_hastaneler: siralama.slice(1).map((id) => ({ id, ad: yer.get(id)?.ad ?? id, maliyet: yuvarla(etiket.get(id).maliyet), yollar: etiket.get(id).yollar })),
  };
}

const yuvarla = (x) => Math.round(x * 100) / 100;

// --- Sunucu cevabını tek biçime çevirme (sunucu biçimi biraz farklı olsa da çalışsın) ---

const durumMu = (d) => (DURUMLAR.includes(d) ? d : undefined);

// Bileşenler nesne { tip: 1, ... } ya da dizi [{ ad, puan }] olabilir
function bilesenCoz(b) {
  if (Array.isArray(b)) return Object.fromEntries(b.map((x) => [x.ad ?? x.name, Number(x.puan ?? x.deger ?? 0)]));
  return b && typeof b === 'object' ? { ...b } : {};
}

/** Tek risk satırı → { id, skor, bilesenler, hesaplanan_durum, manuel_durum, durum, hava } */
export function riskSatiri(r) {
  const id = r.id ?? r.yol_id ?? r.yol?.id ?? r.yol;
  const skor = Number(r.skor ?? r.risk_skoru ?? r.risk?.skor ?? 0);
  const hesaplanan = durumMu(r.hesaplanan_durum) ?? durumMu(r.oneri) ?? durumMu(r.risk?.seviye) ?? skordanDurum(skor);
  const manuel = durumMu(r.manuel_durum) ?? durumMu(r.kayitli_durum) ?? durumMu(r.elle_durum);
  const durum = durumMu(r.durum_etkin) ?? durumMu(r.etkin_durum) ?? durumMu(r.durum) ?? etkinDurum(manuel, hesaplanan);
  return {
    id: String(id),
    skor,
    bilesenler: bilesenCoz(r.bilesenler ?? r.risk?.bilesenler),
    hesaplanan_durum: hesaplanan,
    manuel_durum: manuel ?? null,
    durum,
    elle_belirlendi: durum !== hesaplanan,
    hava: r.hava ?? null,
  };
}

/** getRisk cevabı: dizi ya da { yollar | sonuclar | risk: [...] } → Map(id → satır) */
export function riskCevabi(cevap) {
  const liste = Array.isArray(cevap) ? cevap : (cevap?.yollar ?? cevap?.sonuclar ?? cevap?.risk ?? []);
  return new Map(liste.map(riskSatiri).map((s) => [s.id, s]));
}

/** getRoute cevabı → tek biçim (hedef id ya da nesne; yollar id ya da nesne listesi) */
export function rotaCevabi(c) {
  if (!c || c.ulasilabilir === false || c.sonuc === ULASILAMAZ || c.durum === ULASILAMAZ) {
    return { ulasilabilir: false, sonuc: ULASILAMAZ, neden: c?.mesaj ?? c?.neden ?? null, engelleyen: (c?.engelleyen_yollar || []).map((y) => String(y.id ?? y)) };
  }
  const hedef = typeof c.hedef === 'object' && c.hedef ? c.hedef : { id: c.hedef ?? c.hastane, ad: c.hedef_ad ?? c.hedef ?? c.hastane };
  const yollar = (c.yollar ?? c.yol_listesi ?? c.rota ?? []).map((y) => (typeof y === 'object' ? (y.id ?? y.yol) : y)).map(String);
  const adimlar = Array.isArray(c.adimlar) ? c.adimlar.map((a) => ({ ...a, yol: String(a.yol ?? a.yol_id ?? a.id) })) : [];
  return {
    ulasilabilir: true,
    hedef: { id: String(hedef.id), ad: hedef.ad ?? hedef.id },
    maliyet: Number(c.maliyet ?? c.toplam_maliyet ?? 0),
    toplam_km: c.toplam_km ?? c.km ?? null,
    yollar,
    adimlar,
  };
}
