// =====================================================================
// Kış Kalkanı — Kapatma listesi ve izole köy analizi (kapatma.js)
// ---------------------------------------------------------------------
// Sürpriz görev S1 "Fırtına uyarısı":
//   1) Valiliğin yayımladığı kapatma listesini sisteme aktar
//      (listedeki her yol → kapali, değişen her yol için bir geçmiş satırı).
//   2) Hiçbir hastaneye ulaşamayan köyleri bul.
//   3) Bu köylerin toplam nüfusunu hesapla.
//
// KURAL (görev metni): hava verisi KULLANILMAZ. Sadece yolun kayıtlı
// durumuna bakılır: acik ve riskli → geçilebilir, kapali → geçilemez.
// Tüm ilçe merkezlerinde hastane vardır.
//
// ALGORİTMA: çok kaynaklı BFS (genişlik öncelikli arama).
//   Kuyruğa önce TÜM hastaneler konur; geçilebilir yollar üzerinden
//   yayılınır. Hiç ziyaret edilmeyen köy = hastaneye ulaşamayan köy.
//   Mesafe önemli değil, sadece "bağlı mı?" sorusu → BFS yeterli.
//   (BFS'in kendisi graf.js'te: izoleKoyIdleri; burada veri + HTTP + CLI var.)
//
// Kullanım:
//   POST /api/kapatma/ice-aktar            gövde: S1_kapatma_listesi.json
//   GET  /api/analiz/izole-koyler?kapat=&ac=  (benzetim, hiçbir şey yazılmaz)
//   npm run s1        → listeyi veritabanına aktarır ve sonucu yazar
//   npm run s1:kuru   → sadece analiz (veritabanı değişmez)
// =====================================================================
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dbAc, bossaIceAktar, yerlesimListele, yolListele, VARSAYILAN_DB } from './db.js';
import {
  HttpHata, gecersiz, govdeOku, jsonCozHerhangi, zorunluMetin, listeSorgu,
} from './http-ortak.js';
import { topluDurumGuncelle } from './depo-m2.js';
import { kayitliKomsuluk, bfs, gecilebilirMi, izoleKoyIdleri } from './graf.js';

const GECILEMEZ = 'kapali';
const KIM_SINIRI = 100;
const GEREKCE_SINIRI = 500;

// Metni sınıra göre kısaltır (geçmiş tablosundaki alan sınırları)
const kisalt = (metin, sinir) => (metin.length > sinir ? `${metin.slice(0, sinir - 1)}…` : metin);
// Dolu bir metinse kırpılmış hâli, değilse null
const metinVeyaNull = (d) => (typeof d === 'string' && d.trim() ? d.trim() : null);

// =====================================================================
// 1) KAPATMA LİSTESİNİ ÇÖZME
// Kabul edilen biçimler:
//   { kaynak, kapatilan_yollar: ["Y08", ...], yayin_zamani, not }   (resmi dosya)
//   ["Y08", "Y11", ...]                                             (çıplak dizi)
//   [{ id: "Y08" }, { yol_id: "Y11" }]                              (nesne dizisi)
// Dönüş: { idler, kaynak, not, yayin_zamani }. Bozuk girdi → 400.
// =====================================================================
export function kapatmaListesiCoz(veri) {
  let ham;
  let bilgi = {};
  if (Array.isArray(veri)) {
    ham = veri;
  } else if (veri && typeof veri === 'object') {
    bilgi = veri;
    ham = veri.kapatilan_yollar ?? veri.yollar;
  }
  if (!Array.isArray(ham)) {
    throw gecersiz('"kapatilan_yollar" alanı yol id\'lerinden oluşan bir dizi olmalı.');
  }
  const hatalar = [];
  const idler = [];
  ham.forEach((oge, sira) => {
    const id = typeof oge === 'string' ? oge
      : (oge && typeof oge === 'object' ? (oge.id ?? oge.yol_id) : undefined);
    if (typeof id !== 'string' || !id.trim()) {
      hatalar.push(`${sira}. öğe geçerli bir yol id'si değil: ${JSON.stringify(oge)}`);
    } else {
      idler.push(id.trim().toUpperCase()); // "y08 " → "Y08"
    }
  });
  if (hatalar.length) throw gecersiz(`Kapatma listesi bozuk: ${hatalar.join('; ')}`, hatalar);
  const tekil = [...new Set(idler)]; // aynı yol iki kez yazılmışsa bir kez sayılır
  if (!tekil.length) throw gecersiz('Kapatma listesi boş; en az bir yol id\'si gerekli.');
  return {
    idler: tekil,
    kaynak: metinVeyaNull(bilgi.kaynak),
    not: metinVeyaNull(bilgi.not),
    yayin_zamani: metinVeyaNull(bilgi.yayin_zamani),
  };
}

// Veritabanında olmayan yol id'leri (sıra korunur)
export function bilinmeyenYollar(db, idler) {
  const sec = db.prepare('SELECT 1 AS var FROM yollar WHERE id = ?');
  return idler.filter((id) => !sec.get(id));
}

// Geçmişe yazılacak varsayılan gerekçe: kaynak + yayın zamanı + not
function varsayilanGerekce(liste) {
  const parcalar = [liste.kaynak ?? 'Kapatma listesi'];
  if (liste.yayin_zamani) parcalar.push(`(yayın: ${liste.yayin_zamani})`);
  if (liste.not) parcalar.push(`— ${liste.not}`);
  return kisalt(parcalar.join(' '), GEREKCE_SINIRI);
}

// =====================================================================
// 2) İZOLE KÖY ANALİZİ (kayıtlı duruma göre, hava YOK)
// =====================================================================

// İzole köyleri birbirine açık yolla bağlı gruplara ayırır.
// sinir_yollari: grubu dışarıya bağlayan (ve şu an geçilemeyen) yollar →
// "hangi yolu açarsak bu grup kurtulur?" sorusunun cevabı.
function gruplar(yerlesimler, yollar, izoleler, kapat, ac) {
  const acikYollar = yollar.filter((r) => gecilebilirMi(r, kapat, ac));
  const komsu = kayitliKomsuluk(yerlesimler, acikYollar);
  const nufus = new Map(yerlesimler.map((y) => [y.id, y.nufus ?? 0]));
  const kalan = new Set(izoleler);
  const sonuc = [];
  for (const koy of izoleler) {
    if (!kalan.has(koy)) continue;
    const grup = [...bfs(komsu, [koy])].sort();
    grup.forEach((id) => kalan.delete(id));
    const icinde = new Set(grup);
    sonuc.push({
      koyler: grup,
      nufus: grup.reduce((s, id) => s + nufus.get(id), 0),
      sinir_yollari: yollar.filter((r) => icinde.has(r.baslangic) !== icinde.has(r.bitis))
        .map((r) => r.id).sort(),
    });
  }
  return sonuc;
}

// Veritabanından okuyup tam analiz cevabını üretir.
// kapat / ac: benzetim için yol id dizileri (yazılmaz). Çağıran id'leri doğrulamış olmalı.
export function izoleAnaliz(db, { kapat = [], ac = [] } = {}) {
  const yerlesimler = yerlesimListele(db);
  const yollar = yolListele(db);
  const kapatK = new Set(kapat);
  const acK = new Set(ac);
  const simdi = izoleKoyIdleri(yerlesimler, yollar);
  const sonra = izoleKoyIdleri(yerlesimler, yollar, { kapat: kapatK, ac: acK });
  const harita = new Map(yerlesimler.map((y) => [y.id, y]));
  const koyler = sonra.map((id) => {
    const y = harita.get(id);
    return { id: y.id, ad: y.ad, ilce: y.ilce, nufus: y.nufus ?? 0 };
  });
  return {
    esas: 'kayitli_durum',
    kural: 'Hava verisi kullanılmaz: acik ve riskli yollar geçilebilir, kapali yollar geçilemez.',
    yazildi: false,
    kapat: [...kapat],
    ac: [...ac],
    koy_sayisi: koyler.length,
    toplam_nufus: koyler.reduce((s, k) => s + k.nufus, 0),
    koyler,
    simdiden_izole: simdi,
    yeni_izole: sonra.filter((id) => !simdi.includes(id)),
    kurtulan: simdi.filter((id) => !sonra.includes(id)),
    gruplar: gruplar(yerlesimler, yollar, sonra, kapatK, acK),
  };
}

// İçe aktarma cevabındaki kısa özet
const izoleOzeti = (a) => ({ koyler: a.koyler, toplam_nufus: a.toplam_nufus, koy_sayisi: a.koy_sayisi });

// =====================================================================
// 3) KAPATMA LİSTESİNİ UYGULAMA (veritabanına yazar)
// Ya hep ya hiç: bilinmeyen tek bir id varsa HİÇBİR yol değişmez (400).
// Yazma depo-m2.topluDurumGuncelle ile TEK transaction'da yapılır;
// zaten kapalı yollar atlanır, geçmişe boş kayıt düşmez.
// =====================================================================
export function kapatmaUygula(db, liste, { kim, gerekce } = {}) {
  const bilinmeyen = bilinmeyenYollar(db, liste.idler);
  if (bilinmeyen.length) {
    throw gecersiz(`Bilinmeyen yol id: ${bilinmeyen.join(', ')}. Hiçbir yol değiştirilmedi.`,
      { bilinmeyen_yollar: bilinmeyen });
  }
  const kimSon = kim ?? (liste.kaynak ? kisalt(liste.kaynak, KIM_SINIRI) : 'AKOM');
  const gerekceSon = gerekce ?? varsayilanGerekce(liste);
  const sonuc = topluDurumGuncelle(db, liste.idler,
    { durum: GECILEMEZ, kim: kimSon, gerekce: gerekceSon });
  return {
    kaynak: liste.kaynak,
    yayin_zamani: liste.yayin_zamani,
    kim: kimSon,
    gerekce: gerekceSon,
    ne_zaman: sonuc.ne_zaman,
    kapatilan: sonuc.degisenler.map((d) => d.yol_id),
    zaten_kapali: sonuc.atlananlar.map((a) => a.yol_id),
    gecmis_kayitlari: sonuc.degisen_sayisi,
    degisenler: sonuc.degisenler,
    izole: izoleOzeti(izoleAnaliz(db)),
  };
}

// =====================================================================
// 4) HTTP İŞLEYİCİLERİ (server.js ROTALAR tablosu çağırır)
// =====================================================================

// POST /api/kapatma/ice-aktar
// Gövde: kapatma listesi; isteğe bağlı "kim" ve "gerekce" alanları
// (verilmezse kim = listenin kaynağı, gerekce = kaynak + yayın zamanı + not)
export async function kapatmaIceAktarIsleyici({ db, req }) {
  const veri = jsonCozHerhangi(await govdeOku(req));
  const liste = kapatmaListesiCoz(veri);
  const ek = Array.isArray(veri) ? {} : veri;
  const kim = ek.kim === undefined ? undefined : zorunluMetin(ek, 'kim', KIM_SINIRI);
  const gerekce = ek.gerekce === undefined ? undefined : zorunluMetin(ek, 'gerekce', GEREKCE_SINIRI);
  return kapatmaUygula(db, liste, { kim, gerekce });
}

// GET /api/analiz/izole-koyler?kapat=Y14,Y15&ac=Y12 — benzetim, hiçbir şey yazılmaz
export function izoleKoyAnalizi({ db, sorgu }) {
  const kapat = listeSorgu(sorgu, 'kapat').map((id) => id.toUpperCase());
  const ac = listeSorgu(sorgu, 'ac').map((id) => id.toUpperCase());
  const bilinmeyen = bilinmeyenYollar(db, [...new Set([...kapat, ...ac])]);
  if (bilinmeyen.length) throw gecersiz(`Bilinmeyen yol id: ${bilinmeyen.join(', ')}.`);
  const ikisinde = kapat.filter((id) => ac.includes(id));
  if (ikisinde.length) {
    throw gecersiz(`Aynı yol hem "kapat" hem "ac" içinde olamaz: ${ikisinde.join(', ')}.`);
  }
  return izoleAnaliz(db, { kapat, ac });
}

// =====================================================================
// 5) KOMUT SATIRI
//   node backend/kapatma.js data/S1_kapatma_listesi.json [--kuru]
//   (aynı iş: node backend/db.js --kapatma <dosya> [--kuru])
// --kuru: veritabanına yazmaz, listeyi benzetim olarak uygular.
// Dönüş: çıkış kodu (0 başarılı, 1 hata)
// =====================================================================
function sonucuYaz(analiz) {
  console.log(`Hastaneye ulaşımı kalmayan köyler (${analiz.koy_sayisi}):`);
  for (const k of analiz.koyler) {
    console.log(`  ${k.id} ${k.ad} (${k.ilce}) — nüfus ${k.nufus}`);
  }
  if (!analiz.koyler.length) console.log('  (yok — her köy en az bir hastaneye ulaşabiliyor)');
  console.log(`TOPLAM NÜFUS: ${analiz.toplam_nufus}`);
}

export function kapatmaKomutu(argumanlar, dbYolu = process.env.DB_PATH || VARSAYILAN_DB) {
  const kuru = argumanlar.includes('--kuru');
  const dosya = argumanlar.find((a) => !a.startsWith('--'));
  if (!dosya) {
    console.error('Kullanım: node backend/kapatma.js <kapatma_listesi.json> [--kuru]');
    return 1;
  }
  const db = dbAc(dbYolu);
  try {
    bossaIceAktar(db); // veritabanı boşsa önce tohum veri yüklenir
    const liste = kapatmaListesiCoz(JSON.parse(readFileSync(resolve(dosya), 'utf8').replace(/^\uFEFF/, '')));
    console.log(`Kapatma listesi: ${liste.kaynak ?? dosya} — ${liste.idler.length} yol: ${liste.idler.join(', ')}`);
    if (kuru) {
      const bilinmeyen = bilinmeyenYollar(db, liste.idler);
      if (bilinmeyen.length) throw gecersiz(`Bilinmeyen yol id: ${bilinmeyen.join(', ')}.`);
      console.log('KURU ÇALIŞMA: veritabanına hiçbir şey yazılmadı.');
      sonucuYaz(izoleAnaliz(db, { kapat: liste.idler }));
      return 0;
    }
    const sonuc = kapatmaUygula(db, liste);
    console.log(`Kapatılan: ${sonuc.kapatilan.join(', ') || '-'}`);
    console.log(`Zaten kapalı (atlandı): ${sonuc.zaten_kapali.join(', ') || '-'}`);
    console.log(`Geçmişe yazılan kayıt: ${sonuc.gecmis_kayitlari} (kim: ${sonuc.kim})`);
    sonucuYaz(sonuc.izole);
    console.log(`Veritabanı: ${dbYolu}`);
    return 0;
  } catch (hata) {
    console.error(`HATA: ${hata instanceof HttpHata || hata instanceof SyntaxError ? hata.message : hata.stack}`);
    return 1;
  } finally {
    db.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = kapatmaKomutu(process.argv.slice(2));
}
