// =====================================================================
// Kış Kalkanı — Modül 2 veri katmanı (depo-m2.js)
// ---------------------------------------------------------------------
// db.js'in devamıdır: Modül 1 sorgularına dokunmadan yeni sorgular ekler.
//   1) Hava: saatlik kayıtlar (data/hava.json → hava tablosu)
//   2) Risk: verilen saatte TÜM yolların skoru ve etkin durumu
//   3) Rota: kaynak + araç + saat → en yakın hastane (ya da ULAŞILAMAZ)
//   4) İstatistik ve 5) toplu durum değişikliği
// Hesap burada YAPILMAZ: puan → risk.js, Dijkstra → graf.js.
// Sonuçlar önbelleğe alınmaz: yetkili bir yolu elle kapatınca bir sonraki
// istek yeni durumu görür.
// =====================================================================
import { DURUMLAR, TIPLER, transaction, yolListele, yerlesimListele } from './db.js';
import {
  yolRiski, durumSayimi, ilceEsle, ilceAnahtari, zamanMetni, saatMetni,
} from './risk.js';
import { ARACLAR, enYakinHastane, hastaneli, izoleKoyIdleri } from './graf.js';

const duz = (satir) => (satir ? { ...satir } : null);
const turkce = new Intl.Collator('tr', { sensitivity: 'base' });

// =====================================================================
// 1) HAVA
// =====================================================================

// Hava verisi olan ilçeler (Türkçe alfabe sırası)
export function havaIlceleri(db) {
  return db.prepare('SELECT DISTINCT ilce FROM hava').all()
    .map((s) => s.ilce).sort(turkce.compare);
}

// "hizan" / "GÜROYMAK" / "Guroymak" → veritabanındaki yazım; yoksa null
export function ilceBul(db, girdi) {
  return ilceEsle(girdi, havaIlceleri(db));
}

// API biçimi: dosyadaki alanlar aynen + saat (0–23)
const havaCevir = (s) => ({
  ilce: s.ilce, zaman: s.zaman, saat: s.saat,
  kar_cm: s.kar_cm, ruzgar_kmh: s.ruzgar_kmh, sicaklik_c: s.sicaklik_c,
});

// GET /api/hava: isteğe bağlı ilçe ve saat filtresi (parametreler doğrulanmış gelir)
export function havaListele(db, { ilce, saat } = {}) {
  const kosullar = [];
  const degerler = [];
  if (ilce !== undefined) { kosullar.push('ilce = ?'); degerler.push(ilce); }
  if (saat !== undefined) { kosullar.push('saat = ?'); degerler.push(saat); }
  const where = kosullar.length ? `WHERE ${kosullar.join(' AND ')}` : '';
  return db.prepare(`SELECT * FROM hava ${where}`).all(...degerler)
    .map(havaCevir)
    .sort((a, b) => turkce.compare(a.ilce, b.ilce) || a.saat - b.saat);
}

// Bir saatin havası: Map(ilçe anahtarı → kayıt). Anahtar Türkçe harf
// farkına dayanıklıdır (yolun hava_bolgesi "Güroymak" ↔ hava "Guroymak").
export function saatlikHava(db, saat) {
  const satirlar = db.prepare('SELECT * FROM hava WHERE saat = ?').all(saat);
  return new Map(satirlar.map((s) => [ilceAnahtari(s.ilce), havaCevir(s)]));
}

// =====================================================================
// 2) RİSK — verilen saatte yolların skoru ve durumu (ister 2.2)
// =====================================================================

// Tek yolun API kaydı: yol bilgisi + o saatteki hava + risk sonucu
// (saat motora ayrıca verilir: S4 gece kuralı havaya değil sorgunun saatine bakar)
function riskKaydi(yol, hava, saat) {
  return {
    id: yol.id,
    baslangic: yol.baslangic,
    bitis: yol.bitis,
    baslangic_ad: yol.baslangic_ad,
    bitis_ad: yol.bitis_ad,
    tip: yol.tip,
    uzunluk_km: yol.uzunluk_km,
    en_yuksek_rakim_m: yol.en_yuksek_rakim_m,
    hava_bolgesi: yol.hava_bolgesi,
    hava: hava ? { kar_cm: hava.kar_cm, ruzgar_kmh: hava.ruzgar_kmh, sicaklik_c: hava.sicaklik_c } : null,
    ...yolRiski(yol, hava, saat),
  };
}

// Tüm yollar (ya da filtreli) bu saatte: [{ ...yol, skor, bilesenler, durum, ... }]
// `hava` verilirse (Map: ilçe anahtarı → kayıt) veritabanı yerine o kullanılır:
// Modül 3 ajanı havayı kendisi getirip gövdede yollar (boş Map = hava etkisi yok).
export function saatlikRisk(db, saat, filtre = {}, hava = saatlikHava(db, saat)) {
  return yolListele(db, filtre)
    .map((yol) => riskKaydi(yol, hava.get(ilceAnahtari(yol.hava_bolgesi)) ?? null, saat));
}

// Saat bilgisi her M2 cevabında aynı biçimde
export const saatBilgisi = (saat) => ({ saat, saat_metni: saatMetni(saat), zaman: zamanMetni(saat) });

// GET /api/risk?saat= cevabı: özet (etkin durum + hesaplanan durum) ve yollar
export function riskCevabi(db, saat) {
  const yollar = saatlikRisk(db, saat);
  return {
    ...saatBilgisi(saat),
    ozet: durumSayimi(yollar, 'durum'),
    hesaplanan_ozet: durumSayimi(yollar, 'hesaplanan_durum'),
    yollar,
  };
}

// =====================================================================
// 3) ROTA (ister 2.3)
// =====================================================================

// Rota için ortak girdi: yerleşimler, hastaneler ve o saatteki etkin yol durumları
// (`hava` isteğe bağlı: saatlikRisk ile aynı anlam; `risk` = yolların tam risk kaydı)
export function rotaGirdisi(db, saat, hava) {
  const yerlesimler = yerlesimListele(db);
  const risk = saatlikRisk(db, saat, {}, hava);
  return {
    risk,
    yerlesimMap: new Map(yerlesimler.map((y) => [y.id, y])),
    hastaneler: yerlesimler.filter(hastaneli).map((y) => y.id).sort(),
    koyler: yerlesimler.filter((y) => y.tur === 'koy').map((y) => y.id).sort(),
    // graf.js sadece bu alanları bilir; durum = ETKİN durum
    yollar: risk.map((y) => ({
      id: y.id, baslangic: y.baslangic, bitis: y.bitis, uzunluk_km: y.uzunluk_km, durum: y.durum,
    })),
  };
}

// GET /api/rota/koyler: her köyün en yakın hastanesi (aynı araç ve saat)
export function koylerinRotalari(db, arac, saat) {
  const g = rotaGirdisi(db, saat);
  const koyler = g.koyler.map((id) => {
    const r = enYakinHastane({ kaynak: id, arac, yollar: g.yollar, hastaneler: g.hastaneler });
    const y = g.yerlesimMap.get(id);
    const h = r.ulasilabilir ? g.yerlesimMap.get(r.hedef) : null;
    return {
      koy: { id, ad: y.ad, ilce: y.ilce, nufus: y.nufus },
      ulasilabilir: r.ulasilabilir,
      sonuc: r.ulasilabilir ? r.hedef : 'ULAŞILAMAZ',
      hedef: h && { id: h.id, ad: h.ad, ilce: h.ilce },
      maliyet: r.maliyet, toplam_km: r.km, yollar: r.yollar,
    };
  });
  const kopuk = koyler.filter((k) => !k.ulasilabilir);
  return {
    arac,
    ...saatBilgisi(saat),
    ozet: {
      koy_sayisi: koyler.length,
      ulasilabilir: koyler.length - kopuk.length,
      ulasilamaz: kopuk.length,
      ulasilamayan_nufus: kopuk.reduce((t, k) => t + (k.koy.nufus ?? 0), 0),
    },
    koyler,
  };
}

// =====================================================================
// 4) İSTATİSTİK (GET /api/istatistik[?saat=])
// =====================================================================

// {acik:{sayi,km}, riskli:{...}, kapali:{...}} — hiç olmayan değer de 0 ile gelir
function grupla(satirlar, anahtarlar) {
  const sonuc = Object.fromEntries(anahtarlar.map((a) => [a, { sayi: 0, km: 0 }]));
  for (const s of satirlar) {
    sonuc[s.anahtar] ??= { sayi: 0, km: 0 };
    sonuc[s.anahtar].sayi += 1;
    sonuc[s.anahtar].km += s.km;
  }
  return sonuc;
}

// Saat verilirse: etkin durum dağılımı + her araç için ulaşılamayan köyler
function saatIstatistigi(db, saat) {
  const yollar = saatlikRisk(db, saat);
  const g = rotaGirdisi(db, saat);
  const ulasilamayan = {};
  for (const arac of Object.keys(ARACLAR)) {
    ulasilamayan[arac] = g.koyler
      .filter((id) => !enYakinHastane({ kaynak: id, arac, yollar: g.yollar, hastaneler: g.hastaneler }).ulasilabilir)
      .map((id) => g.yerlesimMap.get(id))
      .map((y) => ({ id: y.id, ad: y.ad, nufus: y.nufus }));
  }
  return {
    ...saatBilgisi(saat),
    durum: grupla(yollar.map((y) => ({ anahtar: y.durum, km: y.uzunluk_km })), DURUMLAR),
    ulasilamayan,
  };
}

export function istatistik(db, saat) {
  const yollar = yolListele(db);
  const yerlesimler = yerlesimListele(db);
  const toplamKm = yollar.reduce((t, y) => t + y.uzunluk_km, 0);

  // İlçe başına köy sayısı ve nüfus
  const ilceler = db.prepare(`SELECT ilce, SUM(tur = 'koy') AS koy_sayisi,
    COALESCE(SUM(nufus), 0) AS nufus, MAX(hastane) AS hastane
    FROM yerlesimler GROUP BY ilce`).all()
    .map((s) => ({ ilce: s.ilce, koy_sayisi: s.koy_sayisi, nufus: s.nufus, hastane: s.hastane === 1 }))
    .sort((a, b) => turkce.compare(a.ilce, b.ilce));

  // Kayıtlı (elle girilen) duruma göre hastaneye ulaşamayan köyler (S1 kuralı)
  const harita = new Map(yerlesimler.map((y) => [y.id, y]));
  const kopuk = izoleKoyIdleri(yerlesimler, yollar)
    .map((id) => harita.get(id))
    .map((y) => ({ id: y.id, ad: y.ad, ilce: y.ilce, nufus: y.nufus }));
  const toplamNufus = ilceler.reduce((t, i) => t + i.nufus, 0);
  const kopukNufus = kopuk.reduce((t, k) => t + k.nufus, 0);

  // En sık durumu değişen yol (eşitlikte küçük id)
  const enCok = duz(db.prepare(`SELECT g.yol_id, COUNT(*) AS degisiklik_sayisi,
      b.ad AS baslangic_ad, s.ad AS bitis_ad
    FROM durum_gecmisi g JOIN yollar y ON y.id = g.yol_id
    JOIN yerlesimler b ON b.id = y.baslangic JOIN yerlesimler s ON s.id = y.bitis
    GROUP BY g.yol_id ORDER BY degisiklik_sayisi DESC, g.yol_id LIMIT 1`).get());
  const gecmisToplam = db.prepare('SELECT COUNT(*) AS n FROM durum_gecmisi').get().n;
  const havaKayit = db.prepare('SELECT COUNT(*) AS n FROM hava').get().n;

  return {
    yollar: {
      toplam: { sayi: yollar.length, km: toplamKm },
      durum: grupla(yollar.map((y) => ({ anahtar: y.durum, km: y.uzunluk_km })), DURUMLAR),
      tip: grupla(yollar.map((y) => ({ anahtar: y.tip, km: y.uzunluk_km })), TIPLER),
    },
    yerlesimler: {
      merkez_sayisi: yerlesimler.filter(hastaneli).length,
      koy_sayisi: yerlesimler.filter((y) => y.tur === 'koy').length,
      toplam_nufus: toplamNufus,
      ilceler,
    },
    erisim: {
      esas: 'kayitli_durum',
      kopuk_koy_sayisi: kopuk.length,
      kopuk_nufus: kopukNufus,
      ulasabilen_nufus: toplamNufus - kopukNufus,
      kopuk_koyler: kopuk,
    },
    gecmis: { toplam_degisiklik: gecmisToplam, en_cok_degisen_yol: enCok },
    hava: { kayit_sayisi: havaKayit, ilce_sayisi: havaIlceleri(db).length },
    saat: saat === undefined ? null : saatIstatistigi(db, saat),
  };
}

// =====================================================================
// 5) TOPLU DURUM DEĞİŞİKLİĞİ (POST /api/yollar/toplu-durum, S1 kapatma)
// Hepsi TEK transaction: biri bile hata verirse hiçbiri yazılmaz.
// Zaten o durumda olan yol atlanır ve raporlanır (geçmişe boş kayıt düşmez).
// =====================================================================
export function topluDurumGuncelle(db, yolIdler, { durum, kim, gerekce }) {
  return transaction(db, () => {
    const ne_zaman = new Date().toISOString(); // hepsine aynı zaman damgası
    const sec = db.prepare('SELECT durum FROM yollar WHERE id = ?');
    const guncelle = db.prepare('UPDATE yollar SET durum = ? WHERE id = ?');
    const ekle = db.prepare(`INSERT INTO durum_gecmisi
      (yol_id, kim, ne_zaman, eski_durum, yeni_durum, gerekce) VALUES (?, ?, ?, ?, ?, ?)`);
    const degisenler = [];
    const atlananlar = [];
    for (const id of yolIdler) {
      const eski = sec.get(id);
      if (eski.durum === durum) {
        atlananlar.push({ yol_id: id, neden: `zaten "${durum}" durumunda` });
        continue;
      }
      guncelle.run(durum, id);
      const sonuc = ekle.run(id, kim, ne_zaman, eski.durum, durum, gerekce);
      degisenler.push({
        yol_id: id, eski_durum: eski.durum, yeni_durum: durum,
        gecmis_id: Number(sonuc.lastInsertRowid),
      });
    }
    return {
      ne_zaman, durum, kim, gerekce,
      degisen_sayisi: degisenler.length, degisenler,
      atlanan_sayisi: atlananlar.length, atlananlar,
    };
  });
}
