// =====================================================================
// Kış Kalkanı — Veri katmanı (db.js)
// ---------------------------------------------------------------------
// Bu dosya üç iş yapar:
//   1) SQLite veritabanını açar ve şemayı (tabloları) kurar.
//   2) data/*.json tohum verisini (M2: hava.json dahil) içe aktarır (ister 1.1).
//   3) Sunucunun kullandığı sorgu fonksiyonlarını sağlar (depo / repository).
// Bağımlılık yok: Node'un yerleşik `node:sqlite` modülü kullanılır.
// Komut satırı kullanımı dosyanın sonunda (npm run import / npm run reset).
// =====================================================================
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { havaDosyasiCoz } from './risk.js';

const BURASI = dirname(fileURLToPath(import.meta.url));

// Varsayılan veritabanı dosyası (DB_PATH ortam değişkeni ile değiştirilebilir)
export const VARSAYILAN_DB = join(BURASI, 'data', 'kiskalkani.db');
// Tohum verinin bulunduğu klasör: repo kökündeki data/
export const VERI_KLASORU = join(BURASI, '..', 'data');

// --- Geçerli değer listeleri -----------------------------------------
// API doğrulaması ve tablo CHECK kısıtları aynı listelere dayanır.
export const DURUMLAR = ['acik', 'riskli', 'kapali'];
export const TIPLER = ['asfalt', 'stabilize', 'toprak'];
export const TURLER = ['merkez', 'koy'];

// --- Şema --------------------------------------------------------------
// yerlesimler : 7 ilçe merkezi (hastaneli) + 16 köy (nüfuslu)
// yollar      : 30 çift yönlü yol; durum yetkilinin elle girdiği değerdir
// durum_gecmisi: her durum değişikliğinin kaydı (kim, ne zaman, eski → yeni, gerekçe)
const SEMA = `
CREATE TABLE IF NOT EXISTS yerlesimler (
  id       TEXT PRIMARY KEY,
  ad       TEXT NOT NULL,
  ilce     TEXT NOT NULL,
  tur      TEXT NOT NULL CHECK (tur IN ('merkez','koy')),
  rakim_m  INTEGER NOT NULL,
  lat      REAL NOT NULL,
  lon      REAL NOT NULL,
  hastane  INTEGER NOT NULL DEFAULT 0,
  nufus    INTEGER NULL
);

CREATE TABLE IF NOT EXISTS yollar (
  id                 TEXT PRIMARY KEY,
  baslangic          TEXT NOT NULL REFERENCES yerlesimler(id),
  bitis              TEXT NOT NULL REFERENCES yerlesimler(id),
  uzunluk_km         REAL NOT NULL,
  tip                TEXT NOT NULL,
  en_yuksek_rakim_m  INTEGER NOT NULL,
  hava_bolgesi       TEXT NOT NULL,
  durum              TEXT NOT NULL CHECK (durum IN ('acik','riskli','kapali'))
);

CREATE TABLE IF NOT EXISTS durum_gecmisi (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  yol_id      TEXT NOT NULL REFERENCES yollar(id),
  kim         TEXT NOT NULL,
  ne_zaman    TEXT NOT NULL,   -- ISO 8601 UTC, ör. 2026-12-17T19:45:00.000Z
  eski_durum  TEXT NOT NULL,
  yeni_durum  TEXT NOT NULL,
  gerekce     TEXT NOT NULL
);

-- Modül 2: saatlik hava (data/hava.json). Her ilçe için 24 saat, (ilce, saat) tekil.
CREATE TABLE IF NOT EXISTS hava (
  ilce        TEXT NOT NULL,
  saat        INTEGER NOT NULL CHECK (saat BETWEEN 0 AND 23),
  zaman       TEXT NOT NULL,   -- dosyadaki gibi, ör. 2027-01-15T05:00
  kar_cm      REAL NOT NULL,
  ruzgar_kmh  REAL NOT NULL,
  sicaklik_c  REAL NOT NULL,
  PRIMARY KEY (ilce, saat)
);

CREATE INDEX IF NOT EXISTS idx_yollar_baslangic ON yollar(baslangic);
CREATE INDEX IF NOT EXISTS idx_yollar_bitis     ON yollar(bitis);
CREATE INDEX IF NOT EXISTS idx_gecmis_yol       ON durum_gecmisi(yol_id);
`;

// Veritabanını açar, yabancı anahtarları açar ve şemayı kurar
export function dbAc(yol = process.env.DB_PATH || VARSAYILAN_DB) {
  if (yol !== ':memory:') mkdirSync(dirname(yol), { recursive: true });
  const db = new DatabaseSync(yol);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;'); // okuma/yazma aynı anda sorunsuz
  db.exec(SEMA);
  return db;
}

// Bir işi tek transaction içinde çalıştırır: hata olursa hepsi geri alınır
export function transaction(db, is) {
  db.exec('BEGIN');
  try {
    const sonuc = is();
    db.exec('COMMIT');
    return sonuc;
  } catch (hata) {
    db.exec('ROLLBACK');
    throw hata;
  }
}

// =====================================================================
// 2) İÇE AKTARMA (ister 1.1)
// =====================================================================

function jsonOku(dosya, klasor) {
  return JSON.parse(readFileSync(join(klasor, dosya), 'utf8'));
}

// Tohum veriyi yazmadan önce kontrol eder; bozuk veri DB'ye girmesin
function tohumDogrula(yerlesimler, yollar) {
  const idler = new Set();
  for (const y of yerlesimler) {
    if (!y.id || !y.ad) throw new Error(`Yerleşimde id/ad eksik: ${JSON.stringify(y)}`);
    if (idler.has(y.id)) throw new Error(`Tekrarlanan yerleşim id: ${y.id}`);
    idler.add(y.id);
  }
  for (const r of yollar) {
    if (!idler.has(r.baslangic) || !idler.has(r.bitis)) {
      throw new Error(`Yol ${r.id} bilinmeyen yerleşime bağlı: ${r.baslangic} → ${r.bitis}`);
    }
    if (!DURUMLAR.includes(r.durum)) throw new Error(`Yol ${r.id} geçersiz durum: ${r.durum}`);
    if (!TIPLER.includes(r.tip)) throw new Error(`Yol ${r.id} geçersiz tip: ${r.tip}`);
  }
}

// JSON'ları okuyup tablolara yazar. Yazılan kayıt sayılarını döner.
// reset=true → önce tüm tablolar (geçmiş dahil) temizlenir.
export function iceAktar(db, { reset = false, klasor = VERI_KLASORU } = {}) {
  const yerlesimJson = jsonOku('yerlesimler.json', klasor);
  const yollarJson = jsonOku('yollar.json', klasor);

  // Merkezler hastaneli ilçe merkezleridir, köylerin nüfusu vardır
  const yerlesimler = [
    ...yerlesimJson.merkezler.map((m) => ({ ...m, tur: 'merkez' })),
    ...yerlesimJson.koyler.map((k) => ({ ...k, tur: 'koy' })),
  ];
  tohumDogrula(yerlesimler, yollarJson);

  // UPSERT: id varsa güncelle, yoksa ekle → komut tekrar çalıştırılabilir (idempotent)
  const yerlesimEkle = db.prepare(`
    INSERT INTO yerlesimler (id, ad, ilce, tur, rakim_m, lat, lon, hastane, nufus)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET ad=excluded.ad, ilce=excluded.ilce, tur=excluded.tur,
      rakim_m=excluded.rakim_m, lat=excluded.lat, lon=excluded.lon,
      hastane=excluded.hastane, nufus=excluded.nufus`);

  // Durum elle değiştirilmiş olabilir: tekrar içe aktarmada durumu EZMEYİZ.
  // (Durumları da sıfırlamak için --reset kullanılır.)
  const yolEkle = db.prepare(`
    INSERT INTO yollar (id, baslangic, bitis, uzunluk_km, tip, en_yuksek_rakim_m, hava_bolgesi, durum)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET baslangic=excluded.baslangic, bitis=excluded.bitis,
      uzunluk_km=excluded.uzunluk_km, tip=excluded.tip,
      en_yuksek_rakim_m=excluded.en_yuksek_rakim_m, hava_bolgesi=excluded.hava_bolgesi`);

  // hava.json (Modül 2) varsa önce TAMAMI doğrulanır; bozuksa hiçbir şey yazılmaz
  const hava = havaOku(klasor);

  transaction(db, () => {
    if (reset) {
      // Sıra önemli (yabancı anahtarlar): önce geçmiş, sonra yollar, en son yerleşimler
      db.exec('DELETE FROM durum_gecmisi; DELETE FROM hava;');
      db.exec('DELETE FROM yollar; DELETE FROM yerlesimler;');
      db.exec("DELETE FROM sqlite_sequence WHERE name = 'durum_gecmisi';");
    }
    if (hava) havaYaz(db, hava);
    for (const y of yerlesimler) {
      yerlesimEkle.run(y.id, y.ad, y.ilce, y.tur, y.rakim_m, y.lat, y.lon,
        y.hastane ? 1 : 0, y.nufus ?? null);
    }
    for (const r of yollarJson) {
      yolEkle.run(r.id, r.baslangic, r.bitis, r.uzunluk_km, r.tip,
        r.en_yuksek_rakim_m, r.hava_bolgesi, r.durum);
    }
  });

  return { yerlesim: yerlesimler.length, yol: yollarJson.length };
}

// data/hava.json → doğrulanmış kayıt listesi; dosya yoksa null
function havaOku(klasor) {
  const dosya = join(klasor, 'hava.json');
  if (!existsSync(dosya)) return null;
  return havaDosyasiCoz(JSON.parse(readFileSync(dosya, 'utf8').replace(/^\uFEFF/, '')));
}

// UPSERT: (ilce, saat) varsa değerler güncellenir → tekrar çalıştırılabilir
function havaYaz(db, kayitlar) {
  const ekle = db.prepare(`
    INSERT INTO hava (ilce, saat, zaman, kar_cm, ruzgar_kmh, sicaklik_c) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(ilce, saat) DO UPDATE SET zaman=excluded.zaman, kar_cm=excluded.kar_cm,
      ruzgar_kmh=excluded.ruzgar_kmh, sicaklik_c=excluded.sicaklik_c`);
  for (const k of kayitlar) ekle.run(k.ilce, k.saat, k.zaman, k.kar_cm, k.ruzgar_kmh, k.sicaklik_c);
}

export const havaSayisi = (db) => db.prepare('SELECT COUNT(*) AS n FROM hava').get().n;

// Tablolar boşsa her şeyi içe aktarır; doluysa dokunmaz (hava boşsa sadece hava).
export function bossaIceAktar(db, klasor = VERI_KLASORU) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM yerlesimler').get();
  if (n === 0) return iceAktar(db, { klasor });
  const hava = havaSayisi(db) === 0 ? havaOku(klasor) : null;
  if (!hava) return null;
  transaction(db, () => havaYaz(db, hava));
  return { hava: hava.length };
}

// =====================================================================
// 3) SORGULAR (sunucu sadece bu fonksiyonları çağırır)
// =====================================================================

// SQLite 0/1 tutar; API'de hastane boolean, nufus sayı ya da null olur
function yerlesimCevir(satir) {
  if (!satir) return null;
  return {
    id: satir.id, ad: satir.ad, ilce: satir.ilce, tur: satir.tur,
    rakim_m: satir.rakim_m, lat: satir.lat, lon: satir.lon,
    hastane: satir.hastane === 1, nufus: satir.nufus ?? null,
  };
}

// Yol sorgularının ortak kısmı: başlangıç/bitiş adlarını da getirir
const YOL_SELECT = `
  SELECT y.id, y.baslangic, y.bitis, b.ad AS baslangic_ad, s.ad AS bitis_ad,
         y.uzunluk_km, y.tip, y.en_yuksek_rakim_m, y.hava_bolgesi, y.durum
  FROM yollar y
  JOIN yerlesimler b ON b.id = y.baslangic
  JOIN yerlesimler s ON s.id = y.bitis`;

// node:sqlite satırları null-prototype nesnedir; düz nesneye çeviririz
const duz = (satir) => (satir ? { ...satir } : null);

// Türkçe alfabeye göre karşılaştırma (Ç, Ğ, İ, Ö, Ş, Ü doğru yere düşsün)
const turkce = new Intl.Collator('tr', { sensitivity: 'base' });

// Yerleşim listesi (ister 1.2): ilçe/tür filtresi + rakım/nüfus/ad sıralaması
// Parametreler sunucuda doğrulanmış olarak gelir.
export function yerlesimListele(db, { ilce, tur, sirala, yon = 'asc' } = {}) {
  const kosullar = [];
  const degerler = [];
  if (ilce) { kosullar.push('ilce = ?'); degerler.push(ilce); }
  if (tur) { kosullar.push('tur = ?'); degerler.push(tur); }
  const where = kosullar.length ? `WHERE ${kosullar.join(' AND ')}` : '';
  // Varsayılan sıra: önce merkezler, sonra köyler, kendi içinde id
  const satirlar = db.prepare(
    `SELECT * FROM yerlesimler ${where} ORDER BY tur DESC, id`).all(...degerler);
  const liste = satirlar.map(yerlesimCevir);

  const carpan = yon === 'desc' ? -1 : 1;
  if (sirala === 'rakim') {
    liste.sort((a, b) => carpan * (a.rakim_m - b.rakim_m) || a.id.localeCompare(b.id));
  } else if (sirala === 'nufus') {
    // Nüfusu olmayanlar (merkezler) yön ne olursa olsun en sona
    liste.sort((a, b) => {
      if (a.nufus === null && b.nufus === null) return a.id.localeCompare(b.id);
      if (a.nufus === null) return 1;
      if (b.nufus === null) return -1;
      return carpan * (a.nufus - b.nufus) || a.id.localeCompare(b.id);
    });
  } else if (sirala === 'ad') {
    liste.sort((a, b) => carpan * turkce.compare(a.ad, b.ad));
  }
  return liste;
}

export function yerlesimGetir(db, id) {
  return yerlesimCevir(db.prepare('SELECT * FROM yerlesimler WHERE id = ?').get(id));
}

// Yerleşim detayı (ister 1.6): bağlı yollar + komşu yerleşimler
// Yol çift yönlü olduğu için yerleşim başlangıç da olabilir bitiş de.
export function yerlesimDetay(db, id) {
  const yerlesim = yerlesimGetir(db, id);
  if (!yerlesim) return null;
  const yollar = db.prepare(`${YOL_SELECT}
    WHERE y.baslangic = ? OR y.bitis = ? ORDER BY y.id`).all(id, id).map(duz);
  const komsuBul = db.prepare('SELECT * FROM yerlesimler WHERE id = ?');

  const bagli_yollar = [];
  const komsular = [];
  for (const yol of yollar) {
    const komsuId = yol.baslangic === id ? yol.bitis : yol.baslangic;
    const k = yerlesimCevir(komsuBul.get(komsuId));
    bagli_yollar.push({ ...yol, komsu: { id: k.id, ad: k.ad, tur: k.tur, ilce: k.ilce } });
    komsular.push({
      id: k.id, ad: k.ad, ilce: k.ilce, tur: k.tur, rakim_m: k.rakim_m,
      yol_id: yol.id, uzunluk_km: yol.uzunluk_km, durum: yol.durum,
    });
  }
  return { ...yerlesim, bagli_yollar, komsular };
}

// Yol listesi (ister 1.3): durum, tip ve hava bölgesine göre filtre
export function yolListele(db, { durum, tip, hava_bolgesi } = {}) {
  const kosullar = [];
  const degerler = [];
  if (durum) { kosullar.push('y.durum = ?'); degerler.push(durum); }
  if (tip) { kosullar.push('y.tip = ?'); degerler.push(tip); }
  if (hava_bolgesi) { kosullar.push('y.hava_bolgesi = ?'); degerler.push(hava_bolgesi); }
  const where = kosullar.length ? `WHERE ${kosullar.join(' AND ')}` : '';
  return db.prepare(`${YOL_SELECT} ${where} ORDER BY y.id`).all(...degerler).map(duz);
}

export function yolGetir(db, id) {
  return duz(db.prepare(`${YOL_SELECT} WHERE y.id = ?`).get(id));
}

// Durum değişikliği (ister 1.5): yol güncellemesi ve geçmiş kaydı TEK transaction'da.
// İkisinden biri başarısız olursa ikisi de geri alınır.
export function yolDurumGuncelle(db, id, { durum, kim, gerekce }) {
  return transaction(db, () => {
    const eski = db.prepare('SELECT durum FROM yollar WHERE id = ?').get(id);
    if (!eski) return null; // çağıran 404 döner
    const ne_zaman = new Date().toISOString();
    db.prepare('UPDATE yollar SET durum = ? WHERE id = ?').run(durum, id);
    const ekle = db.prepare(`INSERT INTO durum_gecmisi
      (yol_id, kim, ne_zaman, eski_durum, yeni_durum, gerekce) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, kim, ne_zaman, eski.durum, durum, gerekce);
    const gecmis_kaydi = duz(db.prepare('SELECT * FROM durum_gecmisi WHERE id = ?')
      .get(ekle.lastInsertRowid));
    return { yol: yolGetir(db, id), gecmis_kaydi };
  });
}

// Bir yolun geçmişi, en yeni en üstte (aynı anda olanlarda büyük id önce)
export function yolGecmisi(db, id) {
  return db.prepare(`SELECT id, yol_id, kim, ne_zaman, eski_durum, yeni_durum, gerekce
    FROM durum_gecmisi WHERE yol_id = ? ORDER BY ne_zaman DESC, id DESC`).all(id).map(duz);
}

// Tüm geçmiş, yol uçlarının adlarıyla birlikte.
// İsteğe bağlı filtreler: kim (içinde geçen), yol (tam id), limit (en yeni N kayıt).
// Filtresiz çağrı Modül 1'deki cevabın aynısını döner.
export function tumGecmis(db, { kim, yol, limit } = {}) {
  const kosullar = [];
  const degerler = [];
  if (kim) { kosullar.push("g.kim LIKE '%' || ? || '%' ESCAPE '\\'"); degerler.push(kim.replace(/[\\%_]/g, '\\$&')); } // % ve _ harf sayılır
  if (yol) { kosullar.push('g.yol_id = ?'); degerler.push(yol); }
  const where = kosullar.length ? `WHERE ${kosullar.join(' AND ')}` : '';
  const sinir = limit ? 'LIMIT ?' : '';
  if (limit) degerler.push(limit);
  return db.prepare(`
    SELECT g.id, g.yol_id, g.kim, g.ne_zaman, g.eski_durum, g.yeni_durum, g.gerekce,
           b.ad AS baslangic_ad, s.ad AS bitis_ad
    FROM durum_gecmisi g
    JOIN yollar y ON y.id = g.yol_id
    JOIN yerlesimler b ON b.id = y.baslangic
    JOIN yerlesimler s ON s.id = y.bitis
    ${where}
    ORDER BY g.ne_zaman DESC, g.id DESC ${sinir}`).all(...degerler).map(duz);
}

// Graf görünümü (ister 1.4): düğümler = yerleşimler, kenarlar = yollar
export function graf(db) {
  return { dugumler: yerlesimListele(db), kenarlar: yolListele(db) };
}

// Filtre menüleri için veritabanındaki farklı değerler
export function meta(db) {
  const farkli = (sql) => db.prepare(sql).all().map((s) => s.d);
  return {
    ilceler: farkli('SELECT DISTINCT ilce AS d FROM yerlesimler ORDER BY ilce')
      .sort(turkce.compare),
    durumlar: [...DURUMLAR],
    tipler: farkli('SELECT DISTINCT tip AS d FROM yollar ORDER BY tip'),
    hava_bolgeleri: farkli('SELECT DISTINCT hava_bolgesi AS d FROM yollar')
      .sort(turkce.compare),
  };
}

// =====================================================================
// Komut satırı:
//   node backend/db.js --import [--reset]
//   node backend/db.js --kapatma data/S1_kapatma_listesi.json [--kuru]   (S1)
// =====================================================================
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  if (argv.includes('--kapatma')) {
    // Kapatma listesi işi kapatma.js'te (dinamik import: döngüsel bağımlılık olmasın)
    import('./kapatma.js').then((m) => {
      process.exitCode = m.kapatmaKomutu(argv.filter((a) => a !== '--kapatma'));
    });
  } else if (argv.includes('--import')) {
    const reset = argv.includes('--reset');
    const db = dbAc();
    const sonuc = iceAktar(db, { reset });
    console.log(`İçe aktarıldı${reset ? ' (sıfırlanarak)' : ''}: ${sonuc.yerlesim} yerleşim, ` +
      `${sonuc.yol} yol, ${havaSayisi(db)} saatlik hava → ${process.env.DB_PATH || VARSAYILAN_DB}`);
    db.close();
  } else {
    console.log('Kullanım: node backend/db.js --import [--reset] | --kapatma <dosya.json> [--kuru]');
    process.exit(1);
  }
}
