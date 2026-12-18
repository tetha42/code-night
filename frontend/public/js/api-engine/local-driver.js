// local-driver.js — Tamamen tarayıcıda çalışan sürücü (GitHub Pages / çevrimdışı).
// Backend'in (Go core-api) yaptığı işleri taklit eder:
//   - Tohum veri: assetCache (IndexedDB) üzerinden seed/yerlesimler.json, yollar.json, hava.json
//   - Yol durumları ve durum geçmişi: stateStore (IndexedDB "state" deposu)
//   - Risk ve rota: risk/risk-rules.js (backend ile aynı kurallar)
//   - Dönen nesneler, sıralamalar, hata kodları (400/404) ve Türkçe mesajlar backend ile AYNIDIR.

import { ARACLAR, saatlikRisk, durumSayilari, enYakinHastane, bolgeAnahtari } from '../risk/risk-rules.js';
import { NotFoundError, ValidationError } from './errors.js';
import { createSeedLoader, yolCevir } from './local-seed.js';
import {
  DURUMLAR, TIPLER, TURLER, SIRALAMALAR, YONLER,
  sorguDegeri, listedeOlmali, zorunluMetin, saatParam,
} from './local-validation.js';

// Türkçe alfabeye göre karşılaştırma (backend'deki Intl.Collator ile aynı)
const turkce = new Intl.Collator('tr', { sensitivity: 'base' });

// SQLite'ın "ORDER BY id" sıralaması gibi: harf kodlarına göre (ikili) karşılaştırma
const ikili = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Tüm yollar id sırasıyla (SQL: ORDER BY y.id)
const tumYollar = (d) => d.yollar.map((r) => yolCevir(r, d)).sort((a, b) => ikili(a.id, b.id));

// Geçmiş sırası: en yeni üstte, aynı anda olanlarda büyük id önce
const yeniUstte = (a, b) => ikili(b.ne_zaman, a.ne_zaman) || b.id - a.id;

// Tek yol (yoksa 404)
function yolBul(d, id) {
  const r = d.yollar.find((y) => y.id === id);
  if (!r) throw new NotFoundError(`Yol bulunamadı: ${id}`);
  return yolCevir(r, d);
}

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

/**
 * @param {{ assets: { json(key: string): Promise<any> }, stateStore: { load(): Promise<object>, save(s: object): Promise<void> } }} deps
 */
export function createLocalDriver({ assets, stateStore }) {
  const seeds = createSeedLoader(assets);
  let kayitSozu = null; // kalıcı kayıt bir kez okunur, bellekte yazılır (ve IndexedDB'ye aktarılır)

  // Tohum + kalıcı kayıt birleştirilir
  async function durumAl() {
    const tohum = await seeds.seed();
    const kayit = await (kayitSozu ??= stateStore.load());
    return { ...tohum, kayit };
  }

  return {
    name: 'local',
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
      if (!yerlesim) throw new NotFoundError(`Yerleşim bulunamadı: ${id}`);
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
        throw new ValidationError(`Geçersiz durum değeri: ${JSON.stringify(govde.durum ?? null)}. ` +
          `Geçerli değerler: ${DURUMLAR.join(', ')}.`);
      }
      const temizKim = zorunluMetin(govde, 'kim', 100);
      const temizGerekce = zorunluMetin(govde, 'gerekce', 500);
      if (govde.durum === mevcut.durum) {
        throw new ValidationError(`Yol ${mevcut.id} zaten "${mevcut.durum}" durumunda; değişiklik yok.`);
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
      await stateStore.save(kayit);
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
      const kayitlar = (await seeds.weather()).kayitlar;
      const ilce = sorguDegeri(params, 'ilce');
      const saat = saatParam(sorguDegeri(params, 'saat'), false);
      return kayitlar.filter((k) => (!ilce || bolgeAnahtari(k.ilce) === bolgeAnahtari(ilce))
        && (saat === null || k.saat === saat));
    },

    // GET /api/risk?saat=07 karşılığı: 30 yolun skoru, bileşenleri ve etkin durumu
    async getRisk(saat) {
      const s = saatParam(saat);
      const [d, h] = await Promise.all([durumAl(), seeds.weather()]);
      const yollar = saatlikRisk(tumYollar(d), h.indeks, s);
      return { saat: s, saat_metni: `${String(s).padStart(2, '0')}:00`, ozet: durumSayilari(yollar), yollar };
    },

    // GET /api/rota?kaynak=K06&arac=4x4&saat=07 karşılığı: en yakın hastane ya da ULAŞILAMAZ
    async getRoute(params = {}) {
      const d = await durumAl();
      const kaynak = sorguDegeri(params, 'kaynak');
      if (!kaynak) throw new ValidationError('"kaynak" parametresi zorunlu (ör. ?kaynak=K06).');
      if (!d.yerlesimHarita.has(kaynak)) throw new NotFoundError(`Yerleşim bulunamadı: ${kaynak}`);
      const arac = listedeOlmali(sorguDegeri(params, 'arac') ?? '4x4', ARACLAR, 'arac');
      const s = saatParam(sorguDegeri(params, 'saat'));
      const satirlar = saatlikRisk(tumYollar(d), (await seeds.weather()).indeks, s);
      const etkin = new Map(satirlar.map((r) => [r.id, r.durum]));
      const yollar = tumYollar(d).map((y) => ({ ...y, durum: etkin.get(y.id) }));
      return { saat: s, saat_metni: `${String(s).padStart(2, '0')}:00`, ...enYakinHastane(d.yerlesimler, yollar, kaynak, arac) };
    },
  };
}
