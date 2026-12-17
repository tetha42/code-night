// demo-source.js — Sunucusuz DEMO veri kaynağı (GitHub Pages canlı demosu için).
// Backend'in (backend/db.js + backend/server.js) yaptığı işleri tarayıcıda taklit eder:
//   - Tohum veri: data/yerlesimler.json ve data/yollar.json (göreli adresten okunur)
//   - Yol durumları ve durum geçmişi: tarayıcının localStorage'ında saklanır
//   - Dönen nesneler, sıralamalar, hata kodları (400/404) ve Türkçe hata
//     mesajları backend ile AYNIDIR; ekranlar farkı anlamaz.
// core.js bu dosyayı yalnızca backend'e ulaşılamazsa yükler (dinamik import).

import { ARACLAR, saatNo, havaIndeksi, havaKaydi, saatlikRisk, durumSayilari, enYakinHastane, bolgeAnahtari } from './risk-kurallari.js';

// --- Sabitler (backend/db.js ve server.js ile aynı listeler) -----------
const DURUMLAR = ['acik', 'riskli', 'kapali'];
const TIPLER = ['asfalt', 'stabilize', 'toprak'];
const TURLER = ['merkez', 'koy'];
const SIRALAMALAR = ['rakim', 'nufus', 'ad'];
const YONLER = ['asc', 'desc'];

// localStorage anahtarı. Saklanan biçim değişirse sürüm (v1) artırılır,
// böylece eski biçimdeki kayıt yanlışlıkla okunmaz.
const ANAHTAR = 'kisKalkani.demo.v1';

// Tohum verinin adresi: bu dosya js/ içinde, data/ ise index.html'in yanında.
// import.meta.url sayesinde site bir alt yolda (/<repo>/) olsa da doğru çalışır.
const VERI_ADRESI = new URL('../data/', import.meta.url);

// Türkçe alfabeye göre karşılaştırma (backend'deki Intl.Collator ile aynı)
const turkce = new Intl.Collator('tr', { sensitivity: 'base' });

// SQLite'ın "ORDER BY id" sıralaması gibi: harf kodlarına göre (ikili) karşılaştırma
const ikili = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// =====================================================================
// KALICI KAYIT (localStorage)
// Biçim: { durumlar: { Y01: 'kapali', ... }, gecmis: [ ...kayıtlar ], sonId: 3 }
// Sadece DEĞİŞEN durumlar saklanır; değişmeyen yol tohumdaki durumdadır.
// =====================================================================

function kayitOku() {
  try {
    const k = JSON.parse(localStorage.getItem(ANAHTAR));
    if (k && typeof k === 'object' && Array.isArray(k.gecmis)) {
      return { durumlar: k.durumlar || {}, gecmis: k.gecmis, sonId: Number(k.sonId) || 0 };
    }
  } catch { /* bozuk kayıt veya erişim yok → boş başla */ }
  return { durumlar: {}, gecmis: [], sonId: 0 };
}

function kayitYaz(kayit) {
  try {
    localStorage.setItem(ANAHTAR, JSON.stringify(kayit));
  } catch { /* gizli sekme vb.: değişiklik sadece bu oturumda kalır */ }
}

// Demo verisini siler ve sayfayı yeniden yükler ("Sıfırla" butonu)
export function demoSifirla() {
  try { localStorage.removeItem(ANAHTAR); } catch { /* yok say */ }
  location.reload();
}

// =====================================================================
// VERİ KAYNAĞI
// ApiError core.js'ten parametre olarak gelir (döngüsel import olmasın diye).
// Dönen nesne core.js'teki sunucu API'si ile aynı fonksiyon adlarına sahiptir.
// =====================================================================

export function demoKaynagi(ApiError) {
  // Backend'in {hata:{kod,mesaj}} gövdesinin karşılığı: kod = HTTP kodu
  const gecersiz = (mesaj) => new ApiError(400, mesaj, 400);
  const bulunamadi = (mesaj) => new ApiError(404, mesaj, 404);

  // --- Tohum veriyi bir kez yükle -------------------------------------
  let tohumSozu = null;

  async function jsonGetir(dosya) {
    const res = await fetch(new URL(dosya, VERI_ADRESI));
    if (!res.ok) throw new Error(`${dosya}: HTTP ${res.status}`);
    return res.json();
  }

  async function tohumYukle() {
    try {
      const [yJson, yollar] = await Promise.all([
        jsonGetir('yerlesimler.json'), jsonGetir('yollar.json'),
      ]);
      // Merkezler hastaneli ilçe merkezleri, köyler nüfuslu (db.js iceAktar gibi)
      const yerlesimler = [
        ...yJson.merkezler.map((m) => ({ ...m, tur: 'merkez' })),
        ...yJson.koyler.map((k) => ({ ...k, tur: 'koy' })),
      ].map(yerlesimCevir);
      const yerlesimHarita = new Map(yerlesimler.map((y) => [y.id, y]));
      return { yerlesimler, yerlesimHarita, yollar };
    } catch (err) {
      tohumSozu = null; // "Tekrar dene" yeniden denesin
      console.error('Demo verisi yüklenemedi:', err);
      throw new ApiError(0, 'Demo verisi (data/*.json) yüklenemedi.', 'AG_HATASI');
    }
  }

  // Tohum + kalıcı kayıt birleştirilir. Kayıt HER çağrıda yeniden okunur,
  // böylece başka sekmede yapılan değişiklik de görünür.
  async function durumAl() {
    const tohum = await (tohumSozu ??= tohumYukle());
    return { ...tohum, kayit: kayitOku() };
  }

  // --- Satır biçimleri (backend'in döndürdüğü alanlar, aynı sırada) -----

  // Yerleşim: hastane boolean, nufus sayı ya da null
  function yerlesimCevir(y) {
    return {
      id: y.id, ad: y.ad, ilce: y.ilce, tur: y.tur,
      rakim_m: y.rakim_m, lat: y.lat, lon: y.lon,
      hastane: Boolean(y.hastane), nufus: y.nufus ?? null,
    };
  }

  // Yol: uç adlarıyla birlikte; durum kayıtta varsa oradan gelir
  function yolCevir(r, d) {
    return {
      id: r.id, baslangic: r.baslangic, bitis: r.bitis,
      baslangic_ad: d.yerlesimHarita.get(r.baslangic)?.ad ?? null,
      bitis_ad: d.yerlesimHarita.get(r.bitis)?.ad ?? null,
      uzunluk_km: r.uzunluk_km, tip: r.tip, en_yuksek_rakim_m: r.en_yuksek_rakim_m,
      hava_bolgesi: r.hava_bolgesi, durum: d.kayit.durumlar[r.id] ?? r.durum,
    };
  }

  // Tüm yollar id sırasıyla (SQL: ORDER BY y.id)
  const tumYollar = (d) => d.yollar.map((r) => yolCevir(r, d)).sort((a, b) => ikili(a.id, b.id));

  // Geçmiş sırası: en yeni üstte, aynı anda olanlarda büyük id önce
  const yeniUstte = (a, b) => ikili(b.ne_zaman, a.ne_zaman) || b.id - a.id;

  // --- Sorgu parametreleri (server.js'teki doğrulamanın aynısı) --------

  // Boş metin "filtre yok" demektir; değer kırpılır
  function sorguDegeri(params, ad) {
    const v = params?.[ad];
    if (v === undefined || v === null) return undefined;
    const s = String(v).trim();
    return s === '' ? undefined : s;
  }

  // Değer verilmişse izin verilen listede olmalı; değilse 400
  function listedeOlmali(deger, liste, alan) {
    if (deger !== undefined && !liste.includes(deger)) {
      throw gecersiz(`Geçersiz ${alan} değeri: "${deger}". Geçerli değerler: ${liste.join(', ')}.`);
    }
    return deger;
  }

  // Zorunlu metin alanı: string, boş değil, en fazla enFazla karakter
  function zorunluMetin(govde, alan, enFazla) {
    const deger = govde[alan];
    if (typeof deger !== 'string' || deger.trim() === '') {
      throw gecersiz(`"${alan}" alanı zorunludur ve boş olamaz.`);
    }
    if (deger.trim().length > enFazla) {
      throw gecersiz(`"${alan}" alanı en fazla ${enFazla} karakter olabilir.`);
    }
    return deger.trim();
  }

  // --- Sorgular (db.js'teki fonksiyonların karşılıkları) ---------------

  // Yerleşim listesi: ilçe/tür filtresi + rakım/nüfus/ad sıralaması
  function yerlesimListele(d, { ilce, tur, sirala, yon = 'asc' } = {}) {
    const liste = d.yerlesimler
      .filter((y) => (!ilce || y.ilce === ilce) && (!tur || y.tur === tur))
      .map((y) => ({ ...y }))
      // Varsayılan sıra: önce merkezler, sonra köyler, kendi içinde id
      .sort((a, b) => ikili(b.tur, a.tur) || ikili(a.id, b.id));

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

  // Tek yol (yoksa 404)
  function yolBul(d, id) {
    const r = d.yollar.find((y) => y.id === id);
    if (!r) throw bulunamadi(`Yol bulunamadı: ${id}`);
    return yolCevir(r, d);
  }

  // Saat: "07", "7", "07:00" kabul; zorunluysa boş geçilemez; geçersiz → 400
  function saatParam(deger, zorunlu = true) {
    if ((deger === undefined || deger === null || deger === '') && !zorunlu) return null;
    const s = saatNo(deger);
    if (s === null) throw gecersiz(`Geçersiz saat: ${JSON.stringify(deger ?? null)}. 00–23 arası olmalı (ör. 07).`);
    return s;
  }

  // data/hava.json bir kez indirilir (168 kayıt: 7 ilçe × 24 saat)
  let havaSozu = null;
  function havaAl() {
    return (havaSozu ??= jsonGetir('hava.json')
      .then((ham) => ({ kayitlar: ham.map(havaKaydi), indeks: havaIndeksi(ham) }))
      .catch((err) => {
        havaSozu = null;
        console.error('Hava verisi yüklenemedi:', err);
        throw new ApiError(0, 'Hava verisi (data/hava.json) yüklenemedi.', 'AG_HATASI');
      }));
  }

  // =====================================================================
  // DIŞA AÇILAN FONKSİYONLAR — core.js'teki sunucu API'si ile aynı imzalar
  // =====================================================================
  return {
    // Harita: { dugumler, kenarlar }
    async getGraph() {
      const d = await durumAl();
      return { dugumler: yerlesimListele(d), kenarlar: tumYollar(d) };
    },

    // Filtre seçenekleri: farklı değerler, backend ile aynı sırada
    async getMeta() {
      const d = await durumAl();
      const farkli = (dizi) => [...new Set(dizi)];
      return {
        ilceler: farkli(d.yerlesimler.map((y) => y.ilce)).sort(ikili).sort(turkce.compare),
        durumlar: [...DURUMLAR],
        tipler: farkli(d.yollar.map((r) => r.tip)).sort(ikili),
        hava_bolgeleri: farkli(d.yollar.map((r) => r.hava_bolgesi)).sort(turkce.compare),
      };
    },

    // GET /api/yerlesimler karşılığı (doğrulama sırası: tur, sirala, yon)
    async listSettlements(params) {
      const tur = listedeOlmali(sorguDegeri(params, 'tur'), TURLER, 'tur');
      const sirala = listedeOlmali(sorguDegeri(params, 'sirala'), SIRALAMALAR, 'sirala');
      const yon = listedeOlmali(sorguDegeri(params, 'yon'), YONLER, 'yon') ?? 'asc';
      const ilce = sorguDegeri(params, 'ilce');
      return yerlesimListele(await durumAl(), { ilce, tur, sirala, yon });
    },

    // Tek yerleşim + bağlı yollar + komşular (yoksa 404).
    // Yol çift yönlü: yerleşim başlangıç da olabilir bitiş de.
    async getSettlement(id) {
      const d = await durumAl();
      const yerlesim = d.yerlesimHarita.get(id);
      if (!yerlesim) throw bulunamadi(`Yerleşim bulunamadı: ${id}`);
      const bagli_yollar = [];
      const komsular = [];
      for (const yol of tumYollar(d)) {
        if (yol.baslangic !== id && yol.bitis !== id) continue;
        const k = d.yerlesimHarita.get(yol.baslangic === id ? yol.bitis : yol.baslangic);
        bagli_yollar.push({ ...yol, komsu: { id: k.id, ad: k.ad, tur: k.tur, ilce: k.ilce } });
        komsular.push({
          id: k.id, ad: k.ad, ilce: k.ilce, tur: k.tur, rakim_m: k.rakim_m,
          yol_id: yol.id, uzunluk_km: yol.uzunluk_km, durum: yol.durum,
        });
      }
      return { ...yerlesim, bagli_yollar, komsular };
    },

    // GET /api/yollar karşılığı (doğrulama sırası: durum, tip)
    async listRoads(params) {
      const durum = listedeOlmali(sorguDegeri(params, 'durum'), DURUMLAR, 'durum');
      const tip = listedeOlmali(sorguDegeri(params, 'tip'), TIPLER, 'tip');
      const hava_bolgesi = sorguDegeri(params, 'hava_bolgesi');
      return tumYollar(await durumAl()).filter((y) =>
        (!durum || y.durum === durum) && (!tip || y.tip === tip) &&
        (!hava_bolgesi || y.hava_bolgesi === hava_bolgesi));
    },

    // Tek yol (yoksa 404)
    async getRoad(id) {
      return yolBul(await durumAl(), id);
    },

    // Durum değiştirme. Sıra server.js ile aynı:
    // 1) yol var mı (404)  2) durum geçerli mi  3) kim, gerekce  4) gerçekten değişiyor mu
    async setRoadStatus(id, { durum, kim, gerekce } = {}) {
      const d = await durumAl();
      const mevcut = yolBul(d, id);
      // Gövde sunucuya JSON olarak gidiyormuş gibi: undefined alanlar düşer
      const govde = JSON.parse(JSON.stringify({ durum, kim, gerekce }));
      if (typeof govde.durum !== 'string' || !DURUMLAR.includes(govde.durum)) {
        throw gecersiz(`Geçersiz durum değeri: ${JSON.stringify(govde.durum ?? null)}. ` +
          `Geçerli değerler: ${DURUMLAR.join(', ')}.`);
      }
      const temizKim = zorunluMetin(govde, 'kim', 100);
      const temizGerekce = zorunluMetin(govde, 'gerekce', 500);
      if (govde.durum === mevcut.durum) {
        throw gecersiz(`Yol ${mevcut.id} zaten "${mevcut.durum}" durumunda; değişiklik yok.`);
      }

      // Yol durumu + geçmiş kaydı birlikte yazılır (tek setItem = ya hepsi ya hiçbiri)
      const kayit = d.kayit;
      const gecmis_kaydi = {
        id: kayit.sonId + 1, yol_id: mevcut.id, kim: temizKim,
        ne_zaman: new Date().toISOString(),
        eski_durum: mevcut.durum, yeni_durum: govde.durum, gerekce: temizGerekce,
      };
      kayit.sonId = gecmis_kaydi.id;
      kayit.durumlar[mevcut.id] = govde.durum;
      kayit.gecmis.push(gecmis_kaydi);
      kayitYaz(kayit);
      return { yol: { ...mevcut, durum: govde.durum }, gecmis_kaydi: { ...gecmis_kaydi } };
    },

    // Bir yolun geçmişi, en yeni üstte (yol yoksa 404)
    async getRoadHistory(id) {
      const d = await durumAl();
      yolBul(d, id);
      return d.kayit.gecmis.filter((g) => g.yol_id === id)
        .map((g) => ({ ...g })).sort(yeniUstte);
    },

    // Tüm geçmiş, yol uçlarının adlarıyla birlikte
    async getAllHistory() {
      const d = await durumAl();
      const yolHarita = new Map(tumYollar(d).map((y) => [y.id, y]));
      return d.kayit.gecmis
        .filter((g) => yolHarita.has(g.yol_id)) // SQL JOIN: yolu olmayan kayıt düşer
        .map((g) => ({
          ...g,
          baslangic_ad: yolHarita.get(g.yol_id).baslangic_ad,
          bitis_ad: yolHarita.get(g.yol_id).bitis_ad,
        }))
        .sort(yeniUstte);
    },

    // --- Modül 2: hava, saatlik risk, rota (kurallar risk-kurallari.js'te) ---

    // GET /api/hava?ilce=&saat= karşılığı: kayıt listesi (filtreler isteğe bağlı)
    async getWeather(params = {}) {
      const kayitlar = (await havaAl()).kayitlar;
      const ilce = sorguDegeri(params, 'ilce');
      const saat = saatParam(sorguDegeri(params, 'saat'), false);
      return kayitlar.filter((k) => (!ilce || bolgeAnahtari(k.ilce) === bolgeAnahtari(ilce))
        && (saat === null || k.saat === saat));
    },

    // GET /api/risk?saat=07 karşılığı: 30 yolun skoru, bileşenleri ve etkin durumu
    async getRisk(saat) {
      const s = saatParam(saat);
      const [d, h] = await Promise.all([durumAl(), havaAl()]);
      const yollar = saatlikRisk(tumYollar(d), h.indeks, s);
      return { saat: s, saat_metni: `${String(s).padStart(2, '0')}:00`, ozet: durumSayilari(yollar), yollar };
    },

    // GET /api/rota?kaynak=K06&arac=4x4&saat=07 karşılığı: en yakın hastane ya da ULAŞILAMAZ
    async getRoute(params = {}) {
      const d = await durumAl();
      const kaynak = sorguDegeri(params, 'kaynak');
      if (!kaynak) throw gecersiz('"kaynak" parametresi zorunlu (ör. ?kaynak=K06).');
      if (!d.yerlesimHarita.has(kaynak)) throw bulunamadi(`Yerleşim bulunamadı: ${kaynak}`);
      const arac = listedeOlmali(sorguDegeri(params, 'arac') ?? '4x4', ARACLAR, 'arac');
      const s = saatParam(sorguDegeri(params, 'saat'));
      const satirlar = saatlikRisk(tumYollar(d), (await havaAl()).indeks, s);
      const etkin = new Map(satirlar.map((r) => [r.id, r.durum]));
      const yollar = tumYollar(d).map((y) => ({ ...y, durum: etkin.get(y.id) }));
      return { saat: s, saat_metni: `${String(s).padStart(2, '0')}:00`, ...enYakinHastane(d.yerlesimler, yollar, kaynak, arac) };
    },
  };

}

// =====================================================================
// DEMO BİLDİRİMİ
// Üst barın altına küçük bir şerit: verinin nerede durduğunu söyler,
// "Sıfırla" ile demo verisi silinip sayfa baştan yüklenir.
// =====================================================================

export function demoBildirimiGoster() {
  if (document.getElementById('demo-banner')) return; // iki kez eklenmesin
  const serit = document.createElement('div');
  serit.id = 'demo-banner';
  serit.className = 'demo-banner';
  serit.setAttribute('role', 'note');
  serit.innerHTML = `
    <span>Demo modu: veriler bu tarayıcıda saklanır (sunucu yok)</span>
    <button type="button" class="btn btn-small" data-act="demo-sifirla">Sıfırla</button>`;

  serit.querySelector('[data-act=demo-sifirla]').addEventListener('click', () => {
    if (confirm('Demo verisindeki tüm durum değişiklikleri ve geçmiş silinsin mi?')) {
      demoSifirla();
    }
  });

  // Bağlantı uyarısı kutusunun hemen arkasına (yoksa ana içerikten önce) yerleştir
  const yer = document.getElementById('conn-banner') || document.querySelector('header');
  if (yer) yer.after(serit);
  else document.body.prepend(serit);
}
