// =====================================================================
// Kış Kalkanı — Risk motoru (risk.js)  — Modül 2, ister 2.2
// ---------------------------------------------------------------------
// SAF fonksiyonlar: veritabanı ve HTTP bilmez; aynı girdi → aynı çıktı.
// Birim testleri doğrudan bu dosyayı çağırır (backend/test/risk-rota.test.js).
//
// RESMİ KURAL (görev metni). Bir yolun riski, yolun hava_bolgesi
// ilçesinin O SAATTEKİ verisiyle hesaplanır; puanlar TOPLANIR:
//
//   Etken      Koşul                                   Puan
//   Yol tipi   asfalt / stabilize / toprak             0 / 1 / 2
//   Kar        10–29 cm / 30–49 cm / 50 cm ve üzeri    +1 / +2 / +3
//   Rüzgâr     40–59 km/s / 60 km/s ve üzeri           +1 / +2
//   Rakım      yolun en yüksek noktası ≥ 1800 m        +1
//   Buzlanma   sıcaklık −10 °C ve altı                 +1
//   Gece (S4)  22:00–06:00 arası, en yüksek nokta ≥ 1800 m +1
//   Çamur (S4) toprak yol ve sıcaklık 0 °C'nin üzerinde  +1
//
//   S4 "Valilik kararı" kuralları: gece aralığı 22:00 DAHİL, 06:00 HARİÇ
//   (saat 22, 23, 0, 1, …, 5). Çamur için tam 0 °C sayılmaz (> 0).
//   Gece kuralı havaya değil SORGUNUN SAATİNE bakar: saat verilmezse
//   gece puanı 0'dır; hava yoksa (null) çamur puanı 0'dır (sıcaklık bilinmez).
//
//   Durum: 0–2 puan acik, 3–4 puan riskli, 5 ve üzeri kapali.
//
// MANUEL DURUM (yolun veritabanındaki `durum` alanı = yetkilinin girdiği):
//   • elle kapali  → hava ne olursa olsun kapali
//   • elle riskli  → skor ne olursa olsun EN AZ riskli
//                    (skor kapali diyorsa kapali kalır)
//   • elle acik    → hesaplanan durum geçerlidir
//
// Bütün eşikler "dahil"dir: 10 cm kar +1 alır, 9 cm almaz;
// −10 °C buzlanma sayılır, −9 °C sayılmaz.
// =====================================================================

// Senaryo günü: hava.json'daki 24 saatlik kayıtların günü
export const SENARYO_GUNU = '2027-01-15';

// --- Resmi puan tablosu TEK yerde --------------------------------------
// Basamaklar büyükten küçüğe yazılır: ilk sağlanan basamağın puanı alınır.
export const RISK_KURALLARI = Object.freeze({
  tip: { asfalt: 0, stabilize: 1, toprak: 2 },
  kar_cm: [{ en_az: 50, puan: 3 }, { en_az: 30, puan: 2 }, { en_az: 10, puan: 1 }],
  ruzgar_kmh: [{ en_az: 60, puan: 2 }, { en_az: 40, puan: 1 }],
  rakim_m: { en_az: 1800, puan: 1 },
  sicaklik_c: { en_fazla: -10, puan: 1 },
  // S4: [baslangic, bitis) gece aralığı (gece yarısını aşar) + rakım eşiği
  gece: { baslangic: 22, bitis: 6, rakim_en_az: 1800, puan: 1 },
  // S4: bu tipteki yolda sıcaklık `sicaklik_ustu` değerinden BÜYÜKSE
  camur: { tip: 'toprak', sicaklik_ustu: 0, puan: 1 },
  // skor ≥ 5 → kapali, skor ≥ 3 → riskli, değilse acik
  durum_esikleri: { riskli: 3, kapali: 5 },
});

export const DURUMLAR = ['acik', 'riskli', 'kapali'];

// Durumların kötülük sırası: büyük sayı = daha kötü
const KOTULUK = { acik: 0, riskli: 1, kapali: 2 };

// İki durumdan daha kötüsü
export function dahaKotu(a, b) {
  return KOTULUK[b] > KOTULUK[a] ? b : a;
}

// Sayı mı? (null, undefined, NaN, metin → hayır)
const sayiMi = (x) => typeof x === 'number' && Number.isFinite(x);

// Basamaklı tablodan puan: değer en_az eşiğini sağlayan ilk basamak
export function basamakPuani(deger, basamaklar) {
  if (!sayiMi(deger)) return 0;
  for (const b of basamaklar) {
    if (deger >= b.en_az) return b.puan;
  }
  return 0;
}

// Saat gece aralığında mı? (22 dahil, 6 hariç; tam saat 0–23 değilse hayır)
export function geceMi(saat, kural = RISK_KURALLARI) {
  if (!Number.isInteger(saat) || saat < 0 || saat > 23) return false;
  const { baslangic, bitis } = kural.gece;
  return baslangic > bitis ? saat >= baslangic || saat < bitis : saat >= baslangic && saat < bitis;
}

// ---------------------------------------------------------------------
// riskSkoru(yol, hava, saat) → { skor, bilesenler }
//   yol : { tip, en_yuksek_rakim_m }
//   hava: { kar_cm, ruzgar_kmh, sicaklik_c } ya da null
//   saat: sorgunun saati (0–23). Hava kaydındaki saat KULLANILMAZ: Modül 3
//         ajanı havayı saat alanı olmadan (ya da başka saatin son bilinen
//         kaydıyla) yollayabilir. Verilmezse gece puanı 0.
// Hava yoksa (null) hava parçaları 0 sayılır: tip + rakım + gece kalır.
// Bilinmeyen yol tipi programcı hatasıdır → Error.
// ---------------------------------------------------------------------
export function riskSkoru(yol, hava, saat = null, kural = RISK_KURALLARI) {
  if (!(yol.tip in kural.tip)) throw new Error(`Bilinmeyen yol tipi: ${yol.tip}`);
  const h = hava ?? {};
  const bilesenler = {
    tip: kural.tip[yol.tip],
    kar: basamakPuani(h.kar_cm, kural.kar_cm),
    ruzgar: basamakPuani(h.ruzgar_kmh, kural.ruzgar_kmh),
    // Rakım: veri dosyasındaki en_yuksek_rakim_m alanı olduğu gibi kullanılır
    rakim: sayiMi(yol.en_yuksek_rakim_m) && yol.en_yuksek_rakim_m >= kural.rakim_m.en_az
      ? kural.rakim_m.puan : 0,
    buzlanma: sayiMi(h.sicaklik_c) && h.sicaklik_c <= kural.sicaklik_c.en_fazla
      ? kural.sicaklik_c.puan : 0,
    gece: geceMi(saat, kural) && sayiMi(yol.en_yuksek_rakim_m) && yol.en_yuksek_rakim_m >= kural.gece.rakim_en_az
      ? kural.gece.puan : 0,
    camur: yol.tip === kural.camur.tip && sayiMi(h.sicaklik_c) && h.sicaklik_c > kural.camur.sicaklik_ustu
      ? kural.camur.puan : 0,
  };
  const skor = Object.values(bilesenler).reduce((t, p) => t + p, 0);
  return { skor, bilesenler };
}

// Skor → durum: 0–2 acik, 3–4 riskli, 5+ kapali
export function skordanDurum(skor, kural = RISK_KURALLARI) {
  if (skor >= kural.durum_esikleri.kapali) return 'kapali';
  if (skor >= kural.durum_esikleri.riskli) return 'riskli';
  return 'acik';
}

// Manuel durum kuralı → yolun ETKİN durumu (rota ve harita bunu kullanır)
export function etkinDurum(manuelDurum, hesaplananDurum) {
  if (manuelDurum === 'kapali') return 'kapali';
  if (manuelDurum === 'riskli') return dahaKotu('riskli', hesaplananDurum);
  return hesaplananDurum;
}

// İnsan okuyabilir gerekçeler: "toprak yol +2", "kar 42 cm +2" ...
// Sadece puan getiren etkenler listelenir (arayüzde ipucu olarak gösterilir).
export function gerekceler(yol, hava, bilesenler, kural = RISK_KURALLARI) {
  const satirlar = [];
  const aralik = `${saatMetni(kural.gece.baslangic)}–${saatMetni(kural.gece.bitis)}`;
  if (bilesenler.tip) satirlar.push(`${yol.tip} yol +${bilesenler.tip}`);
  if (bilesenler.kar) satirlar.push(`kar ${hava.kar_cm} cm +${bilesenler.kar}`);
  if (bilesenler.ruzgar) satirlar.push(`rüzgâr ${hava.ruzgar_kmh} km/s +${bilesenler.ruzgar}`);
  if (bilesenler.rakim) satirlar.push(`rakım ${yol.en_yuksek_rakim_m} m +${bilesenler.rakim}`);
  if (bilesenler.buzlanma) satirlar.push(`buzlanma ${hava.sicaklik_c} °C +${bilesenler.buzlanma}`);
  if (bilesenler.gece) satirlar.push(`gece ${aralik}, rakım ${yol.en_yuksek_rakim_m} m +${bilesenler.gece}`);
  if (bilesenler.camur) satirlar.push(`çamur ${hava.sicaklik_c} °C (toprak yol) +${bilesenler.camur}`);
  return satirlar;
}

// ---------------------------------------------------------------------
// yolRiski(yol, hava, saat) → bir yolun o saatteki tam risk kaydı
//   yol.durum = yetkilinin elle girdiği (manuel) durum
// Dönüş: { skor, bilesenler, gerekceler, hesaplanan_durum, manuel_durum, durum }
//   durum = etkin durum (manuel kurallar uygulanmış)
// ---------------------------------------------------------------------
export function yolRiski(yol, hava, saat = null) {
  const { skor, bilesenler } = riskSkoru(yol, hava, saat);
  const hesaplanan = skordanDurum(skor);
  return {
    skor,
    bilesenler,
    gerekceler: gerekceler(yol, hava, bilesenler),
    hesaplanan_durum: hesaplanan,
    manuel_durum: yol.durum,
    durum: etkinDurum(yol.durum, hesaplanan),
  };
}

// Durumlara göre sayım: { acik: n, riskli: n, kapali: n } (hiç yoksa 0)
export function durumSayimi(kayitlar, alan = 'durum') {
  const sayim = Object.fromEntries(DURUMLAR.map((d) => [d, 0]));
  for (const k of kayitlar) sayim[k[alan]] += 1;
  return sayim;
}

// =====================================================================
// SAAT — sorgudaki saat yazımları tek biçime (0–23 tam sayı) çevrilir
//   "5", "05", "5:00", "05:00", "2027-01-15T05:00", "2027-01-15T05:00:00"
// Görev: "Gece 23:00 ve 01:00 gibi saatler bu günün aynı saat
// kayıtlarından okunur" → tarih kısmı ne olursa olsun SAAT kullanılır.
// Dakikası 00 olmayan ya da 0–23 dışı saat → null (çağıran 400 döner).
// =====================================================================
const SAAT_KALIBI = /^(?:\d{4}-\d{2}-\d{2}[T ])?(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?$/;

export function saatCoz(girdi) {
  if (typeof girdi === 'number') return Number.isInteger(girdi) && girdi >= 0 && girdi <= 23 ? girdi : null;
  if (typeof girdi !== 'string') return null;
  const e = SAAT_KALIBI.exec(girdi.trim());
  if (!e) return null;
  const saat = Number(e[1]);
  if (saat > 23) return null;
  if ((e[2] !== undefined && e[2] !== '00') || (e[3] !== undefined && e[3] !== '00')) return null;
  return saat;
}

// 7 → "07:00"
export const saatMetni = (saat) => `${String(saat).padStart(2, '0')}:00`;

// 7 → "2027-01-15T07:00" (hava.json'daki zaman biçimi)
export const zamanMetni = (saat) => `${SENARYO_GUNU}T${saatMetni(saat)}`;

// =====================================================================
// İLÇE ADI — büyük/küçük harf ve Türkçe harf farkı önemsiz
//   "Güroymak", "guroymak", "GÜROYMAK", "Guroymak" → aynı anahtar
// =====================================================================
const HARF = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

export function ilceAnahtari(metin) {
  return String(metin)
    .trim()
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (h) => HARF[h])
    // Kalan aksan işaretleri (ör. ayrık yazılmış "u + ¨") da atılır
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// Girdiyi bilinen ilçe adlarından birine eşler; bulunamazsa null
export function ilceEsle(girdi, ilceler) {
  if (typeof girdi !== 'string' || !girdi.trim()) return null;
  const aranan = ilceAnahtari(girdi);
  return ilceler.find((ad) => ilceAnahtari(ad) === aranan) ?? null;
}

// =====================================================================
// HAVA KAYDI — data/hava.json satırını doğrular ve DB biçimine çevirir
//   giriş : { ilce, zaman: "2027-01-15T05:00", kar_cm, ruzgar_kmh, sicaklik_c }
//   çıkış : aynı alanlar + saat (0–23)
// Bozuk kayıt → Error (içe aktarma tek transaction'da, hiçbiri yazılmaz).
// =====================================================================
const ZAMAN_KALIBI = /^\d{4}-\d{2}-\d{2}T(\d{2}):00(?::00)?$/;
export const HAVA_ALANLARI = ['kar_cm', 'ruzgar_kmh', 'sicaklik_c'];

export function havaKaydiCoz(ham, sira = 0) {
  const yer = `hava.json ${sira}. kayıt`;
  if (!ham || typeof ham !== 'object' || Array.isArray(ham)) throw new Error(`${yer}: nesne değil.`);
  if (typeof ham.ilce !== 'string' || !ham.ilce.trim()) throw new Error(`${yer}: "ilce" eksik.`);
  const eslesme = typeof ham.zaman === 'string' ? ZAMAN_KALIBI.exec(ham.zaman) : null;
  const saat = eslesme ? saatCoz(eslesme[1]) : null;
  if (saat === null) throw new Error(`${yer}: "zaman" YYYY-AA-GGTSS:00 biçiminde olmalı.`);
  for (const alan of HAVA_ALANLARI) {
    if (!sayiMi(ham[alan])) throw new Error(`${yer}: "${alan}" sayı olmalı.`);
  }
  return {
    ilce: ham.ilce.trim(),
    saat,
    zaman: ham.zaman,
    kar_cm: ham.kar_cm,
    ruzgar_kmh: ham.ruzgar_kmh,
    sicaklik_c: ham.sicaklik_c,
  };
}

// Tüm dosyayı doğrular: dizi olmalı ve aynı (ilçe, saat) iki kez geçmemeli
export function havaDosyasiCoz(veri) {
  if (!Array.isArray(veri)) throw new Error('hava.json bir dizi olmalı.');
  const gorulen = new Set();
  return veri.map((ham, sira) => {
    const kayit = havaKaydiCoz(ham, sira);
    const anahtar = `${ilceAnahtari(kayit.ilce)}|${kayit.saat}`;
    if (gorulen.has(anahtar)) {
      throw new Error(`hava.json ${sira}. kayıt: ${kayit.ilce} ${saatMetni(kayit.saat)} tekrar ediyor.`);
    }
    gorulen.add(anahtar);
    return kayit;
  });
}

// =====================================================================
// RİSK KURALLARI AÇIKLAMASI — GET /api/risk/kurallar cevabı
// Arayüz lejantı ve jüri sunumu için tablonun okunur hâli.
// =====================================================================
export function kurallarAciklamasi(kural = RISK_KURALLARI) {
  return {
    senaryo_gunu: SENARYO_GUNU,
    puanlar: {
      tip: kural.tip,
      kar_cm: kural.kar_cm,
      ruzgar_kmh: kural.ruzgar_kmh,
      rakim_m: kural.rakim_m,
      sicaklik_c: kural.sicaklik_c,
      gece: kural.gece,
      camur: kural.camur,
    },
    // S4 (Valilik kararı) kurallarının okunur hâli
    ek_kurallar: [
      `Gece: ${saatMetni(kural.gece.baslangic)}–${saatMetni(kural.gece.bitis)} arası ` +
        `(${saatMetni(kural.gece.baslangic)} dahil, ${saatMetni(kural.gece.bitis)} hariç) en yüksek rakımı ` +
        `${kural.gece.rakim_en_az} m ve üzeri olan yollara +${kural.gece.puan}.`,
      `Çamur: ${kural.camur.tip} yolda sıcaklık ${kural.camur.sicaklik_ustu} °C'nin üzerindeyse +${kural.camur.puan}.`,
    ],
    durum: {
      acik: `0–${kural.durum_esikleri.riskli - 1} puan`,
      riskli: `${kural.durum_esikleri.riskli}–${kural.durum_esikleri.kapali - 1} puan`,
      kapali: `${kural.durum_esikleri.kapali} puan ve üzeri`,
    },
    manuel_durum: [
      'Elle kapali yapılan yol hava ne olursa olsun kapalıdır.',
      'Elle riskli işaretlenen yol, skoru ne olursa olsun en az riskli sayılır.',
    ],
  };
}
