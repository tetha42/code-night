// =====================================================================
// Kış Kalkanı — Rota ve erişim algoritmaları (graf.js)  — ister 2.3
// ---------------------------------------------------------------------
// SAF fonksiyonlar: veritabanı ve HTTP bilmez. Yollar çift yönlüdür.
//
// RESMİ KURAL (görev metni):
//   • Standart araç yalnızca AÇIK yolları kullanır.
//   • 4x4 araç (ambulanslar 4x4'tür) açık ve RİSKLİ yolları kullanır,
//     KAPALI yolu kullanamaz.
//   • Rota maliyeti = yol uzunluklarının toplamı; riskli yolda uzunluk ×1,5.
//   • En yakın hastane = maliyeti en düşük hastaneye giden rota.
//     Hiçbir hastaneye yol yoksa sonuç ULAŞILAMAZ.
// Buradaki "durum" yolun ETKİN durumudur (risk.js → manuel kurallar dahil).
//
// ALGORİTMA: Dijkstra, "dizi tarama" sürümü. 23 düğüm için yeterince
// hızlıdır ve kâğıt üzerinde adım adım anlatılabilir:
//   1) Kaynağın etiketi 0, diğerleri ∞.
//   2) Bitmemiş düğümler içinden etiketi en küçük olanı seç, "bitti" yap.
//   3) Onun komşularını gevşet: daha ucuz bir yol bulunduysa etiketi güncelle.
//   4) Seçilecek düğüm kalmayınca dur.
// ETİKET = { maliyet, km, yollar, dugumler } — yol listesi etiketin içinde
// taşınır, böylece geriye doğru iz sürmeye gerek kalmaz.
//
// EŞİTLİK (deterministik sonuç):
//   aynı düğüme eşit maliyetli iki rota → yol id dizisi sözlük sırasında
//   küçük olan; eşit maliyetli iki hastane → hastane id'si küçük olan.
// =====================================================================

// Kayan nokta toplamında 16.500000001 ile 16.5 eşit sayılsın
const EPS = 1e-9;

// Kuruş hatası olmadan yuvarlama: 16.499999 → 16.5
export const yuvarla = (x) => Math.round(x * 100) / 100;

// --- Araçlar ------------------------------------------------------------
// Her araç tipinin kullanabildiği (etkin) yol durumları
export const ARACLAR = Object.freeze({
  standart: ['acik'],
  '4x4': ['acik', 'riskli'],
});

// Sorgudaki araç yazımları: "4X4", "ambulans" da kabul (ambulans = 4x4)
const ARAC_ESANLAMLI = { standart: 'standart', '4x4': '4x4', ambulans: '4x4' };

// Girdi → 'standart' | '4x4' | null (bilinmiyorsa)
export function aracCoz(girdi) {
  if (typeof girdi !== 'string') return null;
  const k = girdi.trim().toLocaleLowerCase('tr'); // hasOwn: "__proto__", "constructor" araç sayılmasın
  return Object.hasOwn(ARAC_ESANLAMLI, k) ? ARAC_ESANLAMLI[k] : null;
}

// Bu araç bu durumdaki yolu kullanabilir mi?
export function kullanilabilirMi(arac, durum) {
  return (ARACLAR[arac] ?? []).includes(durum);
}

// Riskli yolda uzunluk ×1,5 sayılır
export const MALIYET_CARPANI = Object.freeze({ acik: 1, riskli: 1.5 });

// Bir yolun rota maliyeti (kapalı yol rotaya hiç girmez)
export function yolMaliyeti(yol) {
  return yol.uzunluk_km * (MALIYET_CARPANI[yol.durum] ?? Infinity);
}

// --- Karşılaştırmalar ------------------------------------------------------
// Yol id dizilerini sözlük sırasıyla karşılaştırır: ["Y17"] < ["Y18","Y02"]
export function diziKarsilastir(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
}

// Etiket karşılaştırma: negatif → x daha iyi. Önce maliyet, sonra yol id'leri.
export function etiketKarsilastir(x, y) {
  const fark = x.maliyet - y.maliyet;
  if (Math.abs(fark) > EPS) return fark;
  return diziKarsilastir(x.yollar, y.yollar);
}

// ---------------------------------------------------------------------
// Komşuluk listesi: düğüm → [{ hedef, yol }]. Sadece bu aracın
// kullanabildiği yollar eklenir; her yol iki uca da eklenir (çift yönlü).
//   yollar: [{ id, baslangic, bitis, uzunluk_km, durum }]
// ---------------------------------------------------------------------
export function komsulukKur(yollar, arac) {
  const komsu = new Map();
  const ekle = (d, hedef, yol) => {
    if (!komsu.has(d)) komsu.set(d, []);
    komsu.get(d).push({ hedef, yol });
  };
  for (const yol of yollar) {
    if (!kullanilabilirMi(arac, yol.durum)) continue;
    ekle(yol.baslangic, yol.bitis, yol);
    ekle(yol.bitis, yol.baslangic, yol);
  }
  // Sabit sıra: komşular yol id'sine göre (sonuç girdi sırasına bağlı olmasın)
  for (const liste of komsu.values()) liste.sort((p, q) => (p.yol.id < q.yol.id ? -1 : 1));
  return komsu;
}

// ---------------------------------------------------------------------
// DIJKSTRA — tek kaynak. Dönüş: Map(düğüm → etiket)
// Haritada olmayan düğüme bu araçla ulaşılamaz.
// ---------------------------------------------------------------------
export function dijkstra(komsu, kaynak) {
  const etiket = new Map([[kaynak, { maliyet: 0, km: 0, yollar: [], dugumler: [kaynak] }]]);
  const bitti = new Set();
  while (true) {
    // 1) Bitmemiş düğümler içinde en küçük etiketliyi seç
    let secilen = null;
    for (const [d, e] of etiket) {
      if (bitti.has(d)) continue;
      if (secilen === null || etiketKarsilastir(e, etiket.get(secilen)) < 0) secilen = d;
    }
    if (secilen === null) break; // ulaşılabilen her yer bitti
    bitti.add(secilen);

    // 2) Komşuları gevşet (relax)
    const e = etiket.get(secilen);
    for (const { hedef, yol } of komsu.get(secilen) ?? []) {
      if (bitti.has(hedef)) continue;
      const yeni = {
        maliyet: e.maliyet + yolMaliyeti(yol),
        km: e.km + yol.uzunluk_km,
        yollar: [...e.yollar, yol.id],
        dugumler: [...e.dugumler, hedef],
      };
      const eski = etiket.get(hedef);
      if (!eski || etiketKarsilastir(yeni, eski) < 0) etiket.set(hedef, yeni);
    }
  }
  return etiket;
}

// Rotanın adım adım dökümü: her yol için nereden → nereye ve maliyeti
export function adimlar(etiket, yolHaritasi) {
  return etiket.yollar.map((id, i) => {
    const yol = yolHaritasi.get(id);
    return {
      yol: id,
      nereden: etiket.dugumler[i],
      nereye: etiket.dugumler[i + 1],
      uzunluk_km: yol.uzunluk_km,
      durum: yol.durum,
      carpan: MALIYET_CARPANI[yol.durum],
      maliyet: yuvarla(yolMaliyeti(yol)),
    };
  });
}

// Ulaşılan bölgeyi dışarıya bağlayan ama bu araçla kullanılamayan yollar.
// ULAŞILAMAZ cevabında "neden?" sorusunun cevabı bunlardır.
export function engelleyenYollar(yollar, erisilen, arac) {
  return yollar
    .filter((y) => erisilen.has(y.baslangic) !== erisilen.has(y.bitis))
    .filter((y) => !kullanilabilirMi(arac, y.durum))
    .map((y) => ({ id: y.id, baslangic: y.baslangic, bitis: y.bitis, durum: y.durum }))
    .sort((p, q) => (p.id < q.id ? -1 : 1));
}

// ---------------------------------------------------------------------
// EN YAKIN HASTANE
//   kaynak    : yerleşim id'si (ör. 'K06')
//   arac      : 'standart' | '4x4'
//   yollar    : [{ id, baslangic, bitis, uzunluk_km, durum }]  (durum = etkin)
//   hastaneler: hastaneli yerleşim id'leri
// Dönüş (ulaşılabilir):
//   { ulasilabilir: true, hedef, maliyet, km, yollar, dugumler, adimlar, siralama }
// Dönüş (ulaşılamaz):
//   { ulasilabilir: false, hedef: null, ..., engelleyen_yollar }
// Kaynak hastaneyse: maliyet 0, yol listesi boş.
// ---------------------------------------------------------------------
export function enYakinHastane({ kaynak, arac, yollar, hastaneler }) {
  if (!ARACLAR[arac]) throw new Error(`Bilinmeyen araç tipi: ${arac}`);
  const etiket = dijkstra(komsulukKur(yollar, arac), kaynak);
  const yolHaritasi = new Map(yollar.map((y) => [y.id, y]));

  // Ulaşılan hastaneler: maliyet, sonra hastane id'si, sonra yol id'leri
  const siralama = hastaneler
    .filter((h) => etiket.has(h))
    .map((h) => ({ hastane: h, ...etiket.get(h) }))
    .sort((p, q) => {
      const fark = p.maliyet - q.maliyet;
      if (Math.abs(fark) > EPS) return fark;
      if (p.hastane !== q.hastane) return p.hastane < q.hastane ? -1 : 1;
      return diziKarsilastir(p.yollar, q.yollar);
    });

  if (!siralama.length) {
    return {
      ulasilabilir: false, hedef: null, maliyet: null, km: null,
      yollar: [], dugumler: [], adimlar: [], siralama: [],
      erisilen: [...etiket.keys()].sort(),
      engelleyen_yollar: engelleyenYollar(yollar, new Set(etiket.keys()), arac),
    };
  }
  const enIyi = siralama[0];
  return {
    ulasilabilir: true,
    hedef: enIyi.hastane,
    maliyet: yuvarla(enIyi.maliyet),
    km: yuvarla(enIyi.km),
    yollar: enIyi.yollar,
    dugumler: enIyi.dugumler,
    adimlar: adimlar(enIyi, yolHaritasi),
    // Ulaşılabilen diğer hastaneler de (en yakından uzağa) döner: "neden bu?"
    siralama: siralama.map((s) => ({ hastane: s.hastane, maliyet: yuvarla(s.maliyet), yollar: s.yollar })),
  };
}

// =====================================================================
// KAYITLI DURUMLA ULAŞILABİLİRLİK (S1 "Fırtına uyarısı", kapatma.js kullanır)
// Burada hava YOKTUR ve mesafe önemsizdir: sadece "bağlı mı?" sorulur.
// Girdi DB biçimindedir: yerlesimler [{id, tur, hastane}],
// yollar [{id, baslangic, bitis, durum}]. acik + riskli geçilir, kapali geçilmez.
// Algoritma: çok kaynaklı BFS — kuyruğa önce TÜM hastaneler konur.
// =====================================================================

// Hastaneli yerleşim: hastane bayrağı ya da ilçe merkezi (görev: hepsinde hastane var)
export const hastaneli = (y) => Boolean(y.hastane) || y.tur === 'merkez';

// Komşuluk listesi: yerleşim → [{ hedef, yol }]; yollar çift yönlüdür
export function kayitliKomsuluk(yerlesimler, yollar) {
  const komsu = new Map(yerlesimler.map((y) => [y.id, []]));
  for (const r of yollar) {
    komsu.get(r.baslangic).push({ hedef: r.bitis, yol: r.id });
    komsu.get(r.bitis).push({ hedef: r.baslangic, yol: r.id });
  }
  return komsu;
}

// BFS: kaynaklardan geçilebilir yollarla ulaşılan tüm yerleşimler
export function bfs(komsu, kaynaklar) {
  const ulasilan = new Set(kaynaklar);
  const kuyruk = [...kaynaklar];
  for (let i = 0; i < kuyruk.length; i += 1) {
    for (const { hedef } of komsu.get(kuyruk[i]) ?? []) {
      if (ulasilan.has(hedef)) continue;
      ulasilan.add(hedef);
      kuyruk.push(hedef);
    }
  }
  return ulasilan;
}

// Yol geçilebilir mi? Benzetimde: `ac` her zaman açık, `kapat` her zaman kapalı sayılır
export function gecilebilirMi(yol, kapat, ac) {
  if (ac.has(yol.id)) return true;
  if (kapat.has(yol.id)) return false;
  return yol.durum !== 'kapali';
}

// Saf hesap (veritabanı bilmez): hastaneye ulaşamayan köylerin id listesi
export function izoleKoyIdleri(yerlesimler, yollar, { kapat = new Set(), ac = new Set() } = {}) {
  const acikYollar = yollar.filter((r) => gecilebilirMi(r, kapat, ac));
  const ulasilan = bfs(kayitliKomsuluk(yerlesimler, acikYollar),
    yerlesimler.filter(hastaneli).map((y) => y.id));
  return yerlesimler.filter((y) => y.tur === 'koy' && !ulasilan.has(y.id))
    .map((y) => y.id).sort();
}
