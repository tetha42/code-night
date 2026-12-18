// =====================================================================
// Kış Kalkanı — Karar ajanı istemcisi + tarayıcı içi demo ajanı (agent-client.js) — Modül 3
// ---------------------------------------------------------------------
// ajanIstemcisi(api) → { tur, sor(soru, saat), durum(), ariza(), arizaAyarla(bool), adimlarAdresi }
//
//   tur 'sunucu' → çekirdeğin açık vekil uçları (/api/ajan/*). Paylaşılan anahtarı
//                  çekirdek ekler; tarayıcı anahtarı hiç görmez (ister 3.1).
//   tur 'demo'   → sunucusuz canlı demo (GitHub Pages). Ajan tarayıcıda çalışır ama
//                  AYNI parçaları kullanır: çözümleyici (cozumle.js), şablon ve sayı
//                  denetimi (rationale.js), motor kuralları (risk-rules.js) ve
//                  demo-source.js'in verisi. Motor cevapları çekirdeğin /ic/* uçlarıyla
//                  AYNI biçimde kurulur (backend/ic.js: gerekce_verisi dahil), böylece
//                  cevap, rota ve gerekçe sunucudaki ajanla birebir aynı çıkar.
//                  Cevapta `calisma: "tarayici_demo"` alanı ve adım listesi bunu söyler.
//
// Demo kipinde "hava kesintisi benzetimi" de anlamlıdır (ister 3.5): açılışta 24 saatin
// havası yerel "son bilinen" önbelleğe yazılır; kesinti açıkken hava aracı hata verir,
// ajan önbellekteki kayıtla cevaplar ve bunu `hava_verisi` alanında söyler.
// Bu dosya SAYI ÜRETMEZ: skor, durum, maliyet risk-rules.js'in fonksiyonlarından gelir.
// =====================================================================
import { soruCozumle } from './intent.js';
import { cevapYaz, sayiDenetimi, havaVerisiMetni } from './rationale.js';
import {
  riskSkoru, skordanDurum, etkinDurum, enYakinHastane, bolgeAnahtari, GECILIR, SENARYO_GUNU, iki,
} from '../risk/risk-rules.js';

/** Ajan isteği hatası: status 0 = ağ hatası; govde = sunucunun gövdesi (adimlar olabilir) */
export class AjanHatasi extends Error {
  constructor(status, mesaj, govde = null) {
    super(mesaj);
    this.name = 'AjanHatasi';
    this.status = status;
    this.govde = govde;
  }
}

// =====================================================================
// 1) SUNUCU İSTEMCİSİ — /api/ajan/* (göreli adres: site alt yolda da çalışır)
// =====================================================================
const TABAN = 'api/ajan';
const ZAMAN_ASIMI_MS = 25_000; // çekirdeğin vekil zaman aşımı 20 sn; biz biraz daha bekleriz

async function istek(yol, { yontem = 'GET', govde } = {}) {
  let res;
  try {
    res = await fetch(TABAN + yol, {
      method: yontem,
      // POST /api/ajan/ariza bu başlık olmadan 415 döner (başka sitelerden tetiklenmesin)
      headers: govde === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: govde === undefined ? undefined : JSON.stringify(govde),
      cache: 'no-store',
      signal: AbortSignal.timeout(ZAMAN_ASIMI_MS),
    });
  } catch (hata) {
    const sure = hata?.name === 'TimeoutError';
    throw new AjanHatasi(0, sure ? 'Ajan zamanında cevap vermedi.' : 'Sunucuya ulaşılamadı (ağ hatası).');
  }
  let veri = null;
  try { veri = await res.json(); } catch { veri = null; }
  if (!res.ok) throw new AjanHatasi(res.status, veri?.hata?.mesaj || `İstek başarısız (HTTP ${res.status})`, veri);
  return veri;
}

const sunucuIstemcisi = {
  tur: 'sunucu',
  sor: (soru, saat) => istek('/sor', { yontem: 'POST', govde: { soru, saat } }),
  durum: () => istek('/durum'),
  ariza: () => istek('/ariza'),
  arizaAyarla: (hava) => istek('/ariza', { yontem: 'POST', govde: { hava: !!hava } }),
  adimlarAdresi: `${TABAN}/adimlar?son=50`,
};

/** Kip açılışta bir kez belirlenir (core.js: backend yoksa demo kaynağı) */
export async function ajanIstemcisi(api) {
  const tur = typeof api?.kaynakTuru === 'function' ? await api.kaynakTuru() : 'sunucu';
  return tur === 'demo' ? yerelAjan(api) : sunucuIstemcisi;
}

// =====================================================================
// 2) MOTOR — backend/ic.js uçlarının tarayıcıdaki karşılıkları (aynı biçim)
// =====================================================================
const saatBilgisi = (s) => ({ saat: s, saat_metni: `${iki(s)}:00`, zaman: `${SENARYO_GUNU}T${iki(s)}:00` });

// "kar 42 cm +2" … (backend/risk.js gerekceler ile aynı metin)
function gerekceler(yol, hava, b) {
  const satir = [];
  if (b.tip) satir.push(`${yol.tip} yol +${b.tip}`);
  if (b.kar) satir.push(`kar ${hava.kar_cm} cm +${b.kar}`);
  if (b.ruzgar) satir.push(`rüzgâr ${hava.ruzgar_kmh} km/s +${b.ruzgar}`);
  if (b.rakim) satir.push(`rakım ${yol.en_yuksek_rakim_m} m +${b.rakim}`);
  if (b.buzlanma) satir.push(`buzlanma ${hava.sicaklik_c} °C +${b.buzlanma}`);
  if (b.gece) satir.push(`gece 22:00–06:00, rakım ${yol.en_yuksek_rakim_m} m +${b.gece}`);
  if (b.camur) satir.push(`çamur ${hava.sicaklik_c} °C (toprak yol) +${b.camur}`);
  return satir;
}

// Bir yolun tam risk kaydı (backend/depo-m2.js riskKaydi ile aynı alanlar, aynı sıra)
// saat: sorgunun saati (gece kuralı; hava son bilinen başka saatten gelse de)
function riskKaydi(yol, hava, saat) {
  const { skor, bilesenler } = riskSkoru(yol, hava, saat);
  const hesaplanan = skordanDurum(skor);
  return {
    id: yol.id, baslangic: yol.baslangic, bitis: yol.bitis, baslangic_ad: yol.baslangic_ad, bitis_ad: yol.bitis_ad,
    tip: yol.tip, uzunluk_km: yol.uzunluk_km, en_yuksek_rakim_m: yol.en_yuksek_rakim_m, hava_bolgesi: yol.hava_bolgesi,
    hava: hava ? { kar_cm: hava.kar_cm, ruzgar_kmh: hava.ruzgar_kmh, sicaklik_c: hava.sicaklik_c } : null,
    skor, bilesenler, gerekceler: gerekceler(yol, hava, bilesenler),
    hesaplanan_durum: hesaplanan, manuel_durum: yol.durum, durum: etkinDurum(yol.durum, hesaplanan),
  };
}

// hava: kayıt dizisi (ilçe adına göre eşlenir) ya da null (hava etkisi yok)
function riskKayitlari(yollar, hava, saat) {
  const tablo = new Map((hava || []).map((k) => [bolgeAnahtari(k.ilce), k]));
  return [...yollar].sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((y) => riskKaydi(y, tablo.get(bolgeAnahtari(y.hava_bolgesi)) ?? null, saat));
}

const sayim = (liste) => {
  const s = { acik: 0, riskli: 0, kapali: 0 };
  for (const y of liste) if (y.durum in s) s[y.durum] += 1;
  return s;
};
const havaBilgisi = (hava) => ({ hava_kullanildi: hava !== null, hava_kaynagi: hava === null ? 'yok' : 'govde' });
const kisa = (y) => (y ? { id: y.id, ad: y.ad } : null);
const grafYollari = (risk) => risk.map((y) => ({ id: y.id, baslangic: y.baslangic, bitis: y.bitis, uzunluk_km: y.uzunluk_km, durum: y.durum }));

// POST /ic/risk karşılığı
function riskAraci(d, { saat, hava }) {
  const yollar = riskKayitlari(d.yollar, hava, saat);
  return { ...saatBilgisi(saat), ...havaBilgisi(hava), yollar, sayilar: sayim(yollar) };
}

// POST /ic/rota karşılığı: /api/rota cevabı + gerekce_verisi (backend/ic.js gerekceVerisi ile aynı kurallar)
function rotaAraci(d, { kaynak, arac, saat, hava }) {
  const risk = riskKayitlari(d.yollar, hava, saat);
  const riskMap = new Map(risk.map((y) => [y.id, y]));
  const yollar = grafYollari(risk);
  const yer = (id) => d.yerMap.get(id);
  const r = enYakinHastane(d.yerlesimler, yollar, kaynak, arac);
  const k = yer(kaynak);
  const temel = { kaynak: { id: k.id, ad: k.ad, ilce: k.ilce, tur: k.tur }, arac, ...saatBilgisi(saat) };
  const cevap = r.ulasilabilir
    ? {
      ...temel, ulasilabilir: true, sonuc: r.hedef.id,
      hedef: { id: r.hedef.id, ad: yer(r.hedef.id).ad, ilce: yer(r.hedef.id).ilce },
      maliyet: r.maliyet, toplam_km: r.toplam_km, yollar: r.yollar,
      duraklar: [kaynak, ...r.adimlar.map((a) => a.nereye)].map((id) => ({ id, ad: yer(id).ad, tur: yer(id).tur })),
      adimlar: r.adimlar, diger_hastaneler: r.diger_hastaneler,
    }
    : {
      ...temel, ulasilabilir: false, sonuc: 'ULAŞILAMAZ',
      hedef: null, maliyet: null, toplam_km: null, yollar: [], duraklar: [], adimlar: [],
      mesaj: `${k.ad} (${kaynak}) ${arac} araçla saat ${iki(saat)}:00'de hiçbir hastaneye ulaşamıyor.`,
      engelleyen_yollar: r.engelleyen_yollar,
    };
  // İdeal rota: hiçbir yol kapalı/riskli olmasaydı (hepsi açık)
  const i = enYakinHastane(d.yerlesimler, yollar.map((y) => ({ ...y, durum: 'acik' })), kaynak, arac);
  const ideal = i.ulasilabilir ? { hedef: kisa(yer(i.hedef.id)), toplam_km: i.toplam_km, yollar: i.yollar } : null;
  const engeller = [];
  const eklenen = new Set();
  const ekle = (id, neden) => {
    if (eklenen.has(id)) return;
    eklenen.add(id);
    const y = riskMap.get(id);
    engeller.push({ ...y, neden, kullanilabilir: (GECILIR[arac] || GECILIR['4x4']).has(y.durum) });
  };
  for (const e of cevap.engelleyen_yollar ?? []) ekle(e.id, 'sinirda');
  for (const id of ideal?.yollar ?? []) if (riskMap.get(id).durum !== 'acik') ekle(id, 'ideal_rotada');
  return {
    ...cevap,
    gerekce_verisi: { ...havaBilgisi(hava), rota_yollari: cevap.yollar.map((id) => riskMap.get(id)), ideal, engeller },
  };
}

// POST /ic/koyler karşılığı: 16 köyün en yakın hastanesi + özet
function koylerAraci(d, { arac, saat, hava }) {
  const yollar = grafYollari(riskKayitlari(d.yollar, hava, saat));
  const koyler = d.yerlesimler.filter((y) => y.tur === 'koy').sort((a, b) => (a.id < b.id ? -1 : 1)).map((y) => {
    const r = enYakinHastane(d.yerlesimler, yollar, y.id, arac);
    return {
      id: y.id, ad: y.ad, ilce: y.ilce, nufus: y.nufus, ulasilabilir: r.ulasilabilir,
      hedef: r.ulasilabilir ? kisa(d.yerMap.get(r.hedef.id)) : null, maliyet: r.maliyet, yollar: r.yollar,
    };
  });
  const kopuk = koyler.filter((k) => !k.ulasilabilir);
  return {
    ...saatBilgisi(saat), arac, ...havaBilgisi(hava), koyler,
    ozet: { toplam: koyler.length, ulasilamayan: kopuk.length, ulasilamayan_nufus: kopuk.reduce((t, k) => t + (k.nufus ?? 0), 0) },
  };
}

// =====================================================================
// 3) ADIM GÜNLÜĞÜ — ajan/akis.js Izleme ile aynı satır biçimi (sira, ad, sure_ms, durum, girdi, ozet)
// =====================================================================
function izlemeKur() {
  const adimlar = [];
  const kaydet = (ad, alanlar = {}, sure = 0) => { adimlar.push({ sira: adimlar.length + 1, ad, sure_ms: sure, ...alanlar }); };
  async function adim(ad, fn, { girdi, ozetle } = {}) {
    const bas = performance.now();
    const sure = () => Math.round(performance.now() - bas);
    try {
      const sonuc = await fn();
      kaydet(ad, { durum: 'tamam', ...(girdi ? { girdi } : {}), ozet: ozetle ? ozetle(sonuc) : undefined }, sure());
      return sonuc;
    } catch (hata) {
      kaydet(ad, { durum: 'hata', ...(girdi ? { girdi } : {}), hata: hata?.message ?? String(hata) }, sure());
      throw hata;
    }
  }
  return { id: Math.random().toString(16).slice(2, 10), adimlar, kaydet, adim };
}

// Log özetleri (ajan/akis.js ile aynı alanlar)
const rotaOzeti = (r) => ({
  ulasilabilir: r.ulasilabilir, hedef: r.hedef?.id ?? null, maliyet: r.maliyet, toplam_km: r.toplam_km,
  yollar: r.yollar, engeller: (r.gerekce_verisi?.engeller ?? []).map((e) => `${e.id}:${e.durum}`),
});
const cozumlemeOzeti = (c) => ({
  niyet: c.niyet, istenen_niyet: c.istenen_niyet, saat: c.saat, kaynak: c.kaynak?.id ?? null,
  arac: c.arac, yollar: c.yollar, varsayimlar: c.varsayimlar.length, eksik: c.eksik,
});
const havaGirdisi = (hava) => (hava === null ? 'null (hava etkisi yok)' : `${hava.length} ilçe kaydı`);

// Cevabın `sonuc` alanı: motorun ham sayıları (ajan/akis.js sonucAlani ile aynı)
function sonucAlani(niyet, m) {
  if (!m) return null;
  if (niyet === 'rota') {
    return { ulasilabilir: m.ulasilabilir, hedef: m.hedef ? { id: m.hedef.id, ad: m.hedef.ad } : null, maliyet: m.maliyet, toplam_km: m.toplam_km, adimlar: m.adimlar ?? [] };
  }
  if (niyet === 'ulasilamayan_koyler') {
    return { ozet: m.koyler.ozet, ulasilamayan: m.koyler.koyler.filter((k) => !k.ulasilabilir).map((k) => k.id) };
  }
  return { sayilar: m.sayilar, yollar: (m.yollar ?? []).map((y) => ({ id: y.id, durum: y.durum, skor: y.skor })) };
}

// =====================================================================
// 4) TARAYICI İÇİ AJAN — ajan/akis.js sor() akışının aynısı (yapay zeka yok: yöntem "kural")
// =====================================================================
const havaSatiri = ({ ilce, kar_cm, ruzgar_kmh, sicaklik_c }) => ({ ilce, kar_cm, ruzgar_kmh, sicaklik_c });

export function yerelAjan(api, { simdi = () => Date.now() } = {}) {
  const ariza = { hava: false };
  const sonHava = new Map(); // saat → { alindi, kayitlar }  ("son bilinen" önbellek)
  let havaSozu = null;
  // Hava kaynağı: data/hava.json (demo-source.js). Başarılı okuma önbelleği ısıtır (ajanın açılış ısıtması gibi)
  const havaHepsi = () => (havaSozu ??= Promise.resolve(api.getWeather({})).then((liste) => {
    const alindi = new Date(simdi()).toISOString();
    for (let s = 0; s < 24; s += 1) {
      const kayitlar = liste.filter((k) => k.saat === s);
      if (kayitlar.length && !sonHava.has(s)) sonHava.set(s, { alindi, kayitlar });
    }
    return liste;
  }).catch((hata) => { havaSozu = null; throw hata; }));
  havaHepsi().catch(() => {}); // açılışta bir kez dene; olmazsa ilk soruda yeniden

  const bul = (saat) => {
    if (sonHava.has(saat)) return { veri_saati: saat, ...sonHava.get(saat) };
    for (let s = saat - 1; s >= 0; s -= 1) if (sonHava.has(s)) return { veri_saati: s, ...sonHava.get(s) };
    for (let s = saat + 1; s <= 23; s += 1) if (sonHava.has(s)) return { veri_saati: s, ...sonHava.get(s) };
    return null;
  };

  // ajan/araclar.js havaSagla: önce güncel; olmazsa son bilinen; o da yoksa yok
  async function havaSagla(saat) {
    try {
      if (ariza.hava) throw new AjanHatasi(503, 'Hava verisi alınamıyor.');
      const kayitlar = (await havaHepsi()).filter((k) => k.saat === saat);
      sonHava.set(saat, { alindi: new Date(simdi()).toISOString(), kayitlar });
      return { durum: { tur: 'guncel' }, hava: kayitlar.map(havaSatiri) };
    } catch (hata) {
      const neden = `hava servisine ulaşılamadı${hata?.status ? ` (HTTP ${hata.status})` : ''}`;
      const k = bul(saat);
      if (k) {
        return {
          durum: { tur: 'son_bilinen', veri_saati: k.veri_saati, istenen_saat: saat, alindi: k.alindi, simdi: simdi(), neden },
          hava: k.kayitlar.map(havaSatiri), hata,
        };
      }
      return { durum: { tur: 'yok', neden }, hava: null, hata };
    }
  }

  // Yerleşimler + yollar (kayıtlı durum her soruda yeniden okunur: demoda değişmiş olabilir)
  async function veri(iz) {
    const graf = await iz.adim('arac:yollari_getir', () => api.getGraph(), { ozetle: (g) => ({ adet: g.kenarlar.length }) });
    const yerlesimler = graf.dugumler;
    iz.kaydet('arac:yerlesimleri_getir', { durum: 'tamam', ozet: { adet: yerlesimler.length } });
    return { yerlesimler, yerMap: new Map(yerlesimler.map((y) => [y.id, y])), yollar: graf.kenarlar };
  }

  function motoruCagir(iz, c, hava, d) {
    const ortak = { saat: c.saat, hava: havaGirdisi(hava) };
    if (c.niyet === 'rota') {
      return iz.adim('arac:rota_hesapla', () => rotaAraci(d, { kaynak: c.kaynak.id, arac: c.arac, saat: c.saat, hava }), {
        girdi: { kaynak: c.kaynak.id, arac: c.arac, ...ortak }, ozetle: rotaOzeti,
      });
    }
    const risk = () => iz.adim('arac:risk_getir', () => riskAraci(d, { saat: c.saat, hava }), {
      girdi: ortak, ozetle: (r) => ({ sayilar: r.sayilar, hava_kullanildi: r.hava_kullanildi }),
    });
    if (c.niyet !== 'ulasilamayan_koyler') return risk();
    return Promise.all([
      iz.adim('arac:koyleri_getir', () => koylerAraci(d, { arac: c.arac, saat: c.saat, hava }), {
        girdi: { arac: c.arac, ...ortak },
        ozetle: (r) => ({ ozet: r.ozet, ulasilamayan: r.koyler.filter((k) => !k.ulasilabilir).map((k) => k.id) }),
      }),
      risk(),
    ]).then(([koyler, r]) => ({ koyler, risk: r }));
  }

  async function sor(soru, varsayilanSaat) {
    if (typeof soru !== 'string' || !soru.trim()) throw new AjanHatasi(400, '"soru" alanı zorunlu: doğal dilde bir soru yazın.');
    const iz = izlemeKur();
    const bas = performance.now();
    iz.kaydet('soru_alindi', { soru, saat: varsayilanSaat ?? null, calisma: 'tarayici_demo' });
    const d = await veri(iz);
    const baglam = { yerlesimler: d.yerlesimler, yollar: d.yollar, varsayilanSaat };
    const c = await iz.adim('cozumleme', () => soruCozumle(soru, baglam), {
      girdi: { soru, varsayilan_saat: varsayilanSaat ?? null }, ozetle: cozumlemeOzeti,
    });
    let motor = null;
    let havaDurumu = null;
    if (c.niyet !== 'anlasilamadi') {
      const h = await iz.adim('arac:hava_getir', () => havaSagla(c.saat), {
        girdi: { saat: c.saat }, ozetle: (r) => ({ sonuc: r.durum.tur, ...(r.hata ? { hata: r.hata.message } : {}) }),
      });
      havaDurumu = h.durum;
      if (h.durum.tur === 'son_bilinen') iz.kaydet('hava_son_bilinen', { istenen_saat: c.saat, veri_saati: h.durum.veri_saati, alindi: h.durum.alindi });
      else if (h.durum.tur === 'yok') iz.kaydet('hava_yok', { istenen_saat: c.saat, not: 'önbellek boş; hava etkisi olmadan hesaplanacak' });
      motor = await motoruCagir(iz, c, h.hava, d);
    }
    const yazi = await iz.adim('gerekce_yazimi', () => cevapYaz(c, motor, havaDurumu), {
      girdi: { yazar: 'sablon' }, ozetle: (s) => ({ satir: s.gerekce.length }),
    });
    if (motor) {
      await iz.adim('sayi_denetimi', () => sayiDenetimi([yazi.cevap, ...yazi.gerekce], motor, { soru }), {
        girdi: { yazar: 'sablon' }, ozetle: (x) => x,
      });
    }
    const hava = havaDurumu ? havaVerisiMetni(havaDurumu) : 'kullanılmadı (soru anlaşılamadı; motor çağrılmadı)';
    const sure = Math.round(performance.now() - bas);
    iz.kaydet('cevap', { niyet: c.niyet, rota: yazi.rota, hava_verisi: hava, gerekce_yazari: 'sablon' }, sure);
    const { simdi: _s, ...havaOzet } = havaDurumu || {};
    return {
      soru, cevap: yazi.cevap, rota: yazi.rota, gerekce: yazi.gerekce, hava_verisi: hava, niyet: c.niyet,
      cozumleme: {
        saat: c.saat, saat_metni: c.saat_metni, kaynak: c.kaynak, arac: c.arac, yol: c.yol, yollar: c.yollar,
        istenen_niyet: c.istenen_niyet ?? null, yontem: c.yontem, varsayimlar: c.varsayimlar, eksik: c.eksik,
      },
      sonuc: sonucAlani(c.niyet, motor),
      hava_durumu: havaDurumu ? havaOzet : null,
      gerekce_yazari: 'sablon', adimlar: iz.adimlar, izleme: iz.id, sure_ms: sure,
      calisma: 'tarayici_demo',
    };
  }

  const sonHavaOzeti = () => (sonHava.size
    ? { saat_sayisi: sonHava.size, alindi: [...sonHava.values()].map((k) => k.alindi).sort().at(-1) } : null);

  return {
    tur: 'demo',
    sor,
    durum: async () => ({ ok: true, servis: 'ajan', calisma: 'tarayici_demo', cekirdek: 'tarayıcı içi', yapay_zeka: 'kapali', son_hava: sonHavaOzeti() }),
    ariza: async () => ({ hava: ariza.hava }),
    arizaAyarla: async (hava) => { ariza.hava = !!hava; return { hava: ariza.hava }; },
    adimlarAdresi: null, // demoda ayrı günlük ucu yok: adımlar cevabın içinde
  };
}
