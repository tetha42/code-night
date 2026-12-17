// =====================================================================
// Kış Kalkanı — Ajanın araç katmanı (araclar.js)  — ister 3.1 / 3.5
// ---------------------------------------------------------------------
// Ajan sayı HESAPLAMAZ; çekirdeğin /ic/* uçlarını ARAÇ olarak çağırır.
//
//   CekirdekIstemcisi  paylaşılan anahtarla (X-Servis-Anahtari) istek atar,
//                      zaman aşımı koyar ve hatayı sınıflar (CekirdekHatasi.tur):
//                        baglanti     çekirdeğe hiç ulaşılamadı (kapalı / ağ yok)
//                        zaman_asimi  süre içinde cevap gelmedi
//                        yetki        401 — anahtar yanlış
//                        istek        4xx — gönderdiğimiz değer geçersiz
//                        servis       5xx — ör. hava arızası 503
//                        bozuk_cevap  JSON olmayan cevap
//   araclarKur         hava_getir, rota_hesapla, risk_getir, koyleri_getir,
//                      yerlesimleri_getir, yollari_getir (son ikisi kısa önbellekli)
//   SonHava            "son bilinen hava" önbelleği (ister 3.5): bellekte +
//                      diskte (AJAN_VERI/son-hava.json, atomik yazım).
//                      Hava alınamazsa: aynı saat → en yakın önceki saat →
//                      (o da yoksa) en yakın sonraki saat → hiç yoksa null.
//   havaSagla          hava_getir + önbellek düşüşünü tek yerde toplar.
// =====================================================================
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const ANAHTAR_BASLIGI = 'X-Servis-Anahtari';
const KISA_ONBELLEK_MS = 60_000; // yerleşim ve yol listesi nadiren değişir

// =====================================================================
// ÇEKİRDEK İSTEMCİSİ
// =====================================================================
export class CekirdekHatasi extends Error {
  constructor(tur, mesaj, kod = null) {
    super(mesaj);
    this.name = 'CekirdekHatasi';
    this.tur = tur;
    this.kod = kod;
  }

  // Çekirdeğe hiç ulaşılamıyor mu? (→ ajan 503 döner)
  get ulasilamaz() {
    return this.tur === 'baglanti' || this.tur === 'zaman_asimi';
  }
}

export class CekirdekIstemcisi {
  constructor({ url, anahtar, zamanAsimiMs = 5000, fetchFn = globalThis.fetch }) {
    this.url = String(url).replace(/\/+$/, '');
    this.anahtar = anahtar;
    this.zamanAsimiMs = zamanAsimiMs;
    this.fetchFn = fetchFn;
  }

  async istek(yontem, yol, govde) {
    const basliklar = { [ANAHTAR_BASLIGI]: this.anahtar, Accept: 'application/json' };
    if (govde !== undefined) basliklar['Content-Type'] = 'application/json; charset=utf-8';
    let cevap;
    let metin;
    try {
      cevap = await this.fetchFn(this.url + yol, {
        method: yontem,
        headers: basliklar,
        body: govde === undefined ? undefined : JSON.stringify(govde),
        signal: AbortSignal.timeout(this.zamanAsimiMs),
      });
      metin = await cevap.text();
    } catch (hata) {
      if (hata?.name === 'TimeoutError' || hata?.name === 'AbortError') {
        throw new CekirdekHatasi('zaman_asimi', `Çekirdek ${this.zamanAsimiMs} ms içinde cevap vermedi (${yol}).`);
      }
      throw new CekirdekHatasi('baglanti', `Çekirdek servisine ulaşılamıyor (${yol}).`);
    }
    let veri;
    try {
      veri = metin ? JSON.parse(metin) : null;
    } catch {
      throw new CekirdekHatasi('bozuk_cevap', `Çekirdekten JSON olmayan cevap geldi (${yol}).`, cevap.status);
    }
    if (cevap.ok) return veri;
    const mesaj = veri?.hata?.mesaj ?? `HTTP ${cevap.status}`;
    if (cevap.status === 401) throw new CekirdekHatasi('yetki', `Çekirdek anahtarı reddetti: ${mesaj}`, 401);
    if (cevap.status >= 500) throw new CekirdekHatasi('servis', mesaj, cevap.status);
    throw new CekirdekHatasi('istek', mesaj, cevap.status);
  }

  // Çekirdek ayakta mı? (/health anahtarsızdır; kısa süre yeter)
  async saglik(zamanAsimiMs = 1500) {
    try {
      const cevap = await this.fetchFn(`${this.url}/health`, { signal: AbortSignal.timeout(zamanAsimiMs) });
      return cevap.ok;
    } catch {
      return false;
    }
  }
}

// =====================================================================
// SON BİLİNEN HAVA ÖNBELLEĞİ (ister 3.5)
// Biçim (disk): { surum: 1, saatler: { "10": { alindi: ISO, kayitlar: [...] } } }
// =====================================================================
const saatAnahtari = (k) => {
  if (Number.isInteger(k.saat)) return k.saat;
  const e = /T(\d{2}):/.exec(k.zaman ?? '');
  return e ? Number(e[1]) : null;
};

export class SonHava {
  constructor({ dosya = null, simdi = () => Date.now(), log = () => {} } = {}) {
    this.dosya = dosya;
    this.simdi = simdi;
    this.log = log;
    this.saatler = new Map(); // saat → { alindi, kayitlar }
    this.yazim = Promise.resolve(); // disk yazımları sıraya girer (yarış yok)
  }

  // Açılışta diskten yükle; dosya yoksa ya da bozuksa boş başla (çökme yok)
  async yukle() {
    if (!this.dosya) return 0;
    try {
      const veri = JSON.parse(await readFile(this.dosya, 'utf8'));
      for (const [s, kayit] of Object.entries(veri?.saatler ?? {})) {
        const saat = Number(s);
        if (Number.isInteger(saat) && saat >= 0 && saat <= 23 && Array.isArray(kayit?.kayitlar) && kayit.alindi) {
          this.saatler.set(saat, { alindi: kayit.alindi, kayitlar: kayit.kayitlar });
        }
      }
    } catch (hata) {
      if (hata.code !== 'ENOENT') this.log('son_hava_okunamadi', { hata: hata.message });
    }
    return this.saatler.size;
  }

  // Bir saatin kayıtları geldi: belleğe yaz, diske (atomik) aktar
  kaydet(saat, kayitlar, alindi = new Date(this.simdi()).toISOString()) {
    this.saatler.set(saat, { alindi, kayitlar });
    return this.diskeYaz();
  }

  // 24 saatin hepsi tek listede (GET /ic/hava): saate göre grupla
  kaydetHepsi(kayitlar, alindi = new Date(this.simdi()).toISOString()) {
    const gruplar = new Map();
    for (const k of kayitlar ?? []) {
      const saat = saatAnahtari(k);
      if (saat === null) continue;
      if (!gruplar.has(saat)) gruplar.set(saat, []);
      gruplar.get(saat).push(k);
    }
    for (const [saat, liste] of gruplar) this.saatler.set(saat, { alindi, kayitlar: liste });
    return this.diskeYaz();
  }

  // İstenen saat → { veri_saati, alindi, kayitlar } | null
  bul(saat) {
    if (this.saatler.has(saat)) return { veri_saati: saat, ...this.saatler.get(saat) };
    for (let s = saat - 1; s >= 0; s -= 1) if (this.saatler.has(s)) return { veri_saati: s, ...this.saatler.get(s) };
    for (let s = saat + 1; s <= 23; s += 1) if (this.saatler.has(s)) return { veri_saati: s, ...this.saatler.get(s) };
    return null;
  }

  ozet() {
    if (!this.saatler.size) return null;
    const alindi = [...this.saatler.values()].map((k) => k.alindi).sort().at(-1);
    return { saat_sayisi: this.saatler.size, alindi };
  }

  // Geçici dosyaya yaz → rename: yarım kalmış dosya hiç oluşmaz
  diskeYaz() {
    if (!this.dosya) return Promise.resolve();
    const icerik = JSON.stringify({
      surum: 1,
      saatler: Object.fromEntries([...this.saatler].sort((a, b) => a[0] - b[0])),
    });
    this.yazim = this.yazim.then(async () => {
      try {
        await mkdir(dirname(this.dosya), { recursive: true });
        const gecici = `${this.dosya}.${process.pid}.gecici`;
        await writeFile(gecici, icerik, 'utf8');
        await rename(gecici, this.dosya);
      } catch (hata) {
        this.log('son_hava_yazilamadi', { hata: hata.message });
      }
    });
    return this.yazim;
  }
}

// =====================================================================
// ARAÇLAR — çekirdek uçlarının ince sarmalayıcıları
// =====================================================================
export function araclarKur({ istemci, sonHava, simdi = () => Date.now() }) {
  const kisa = new Map(); // ad → { zaman, veri }
  const onbellekli = (ad, yol) => async () => {
    const k = kisa.get(ad);
    if (k && simdi() - k.zaman < KISA_ONBELLEK_MS) return { ...k, onbellekten: true };
    const veri = await istemci.istek('GET', yol);
    kisa.set(ad, { zaman: simdi(), veri });
    return { veri, onbellekten: false };
  };
  const yerlesimler = onbellekli('yerlesimler', '/ic/yerlesimler');
  const yollar = onbellekli('yollar', '/ic/yollar');

  return {
    istemci,
    sonHava,
    yerlesimleri_getir: async () => (await yerlesimler()).veri,
    yollari_getir: async () => (await yollar()).veri,
    // Başarılı her hava cevabı "son bilinen" önbelleğine yazılır
    hava_getir: async (saat) => {
      const veri = await istemci.istek('GET', `/ic/hava?saat=${encodeURIComponent(saat)}`);
      await sonHava.kaydet(saat, veri.kayitlar ?? []);
      return veri;
    },
    // 24 saatin hepsi (açılışta önbelleği ısıtmak için)
    hava_hepsi: async () => {
      const veri = await istemci.istek('GET', '/ic/hava');
      await sonHava.kaydetHepsi(veri.kayitlar ?? []);
      return veri;
    },
    rota_hesapla: ({ kaynak, arac, saat, hava }) => istemci.istek('POST', '/ic/rota', { kaynak, arac, saat, hava }),
    risk_getir: ({ saat, hava }) => istemci.istek('POST', '/ic/risk', { saat, hava }),
    koyleri_getir: ({ arac, saat, hava }) => istemci.istek('POST', '/ic/koyler', { arac, saat, hava }),
    onbellegiTemizle: () => kisa.clear(),
  };
}

// Kayıtları çekirdeğe gövdede verilecek biçime getir. Saat/zaman alanı
// çıkarılır: başka saatin (ör. 09:00) son bilinen kaydı istenen saat (10:00)
// için kullanılırken çekirdek onları "başka saat" diye atlamasın.
export const govdeHavasi = (kayitlar) => kayitlar.map(({ ilce, kar_cm, ruzgar_kmh, sicaklik_c }) => ({
  ilce, kar_cm, ruzgar_kmh, sicaklik_c,
}));

const HATA_NEDENI = {
  servis: 'hava servisine ulaşılamadı',
  baglanti: 'hava servisine ulaşılamadı',
  zaman_asimi: 'hava servisi zamanında cevap vermedi',
  bozuk_cevap: 'hava servisinden bozuk cevap geldi',
  yetki: 'hava servisi anahtarı reddetti',
  istek: 'hava isteği reddedildi',
};

// =====================================================================
// HAVA SAĞLA — önce güncel veri; olmazsa son bilinen; o da yoksa yok.
// Dönüş: { durum: havaDurumu (gerekce.js biçimi), hava: kayıt dizisi | null, hata }
// =====================================================================
export async function havaSagla(araclar, saat, { simdi = () => Date.now() } = {}) {
  try {
    const veri = await araclar.hava_getir(saat);
    return { durum: { tur: 'guncel' }, hava: govdeHavasi(veri.kayitlar ?? []), hata: null };
  } catch (hata) {
    const kod = hata?.kod ? `, HTTP ${hata.kod}` : '';
    const neden = `${HATA_NEDENI[hata?.tur] ?? 'hava servisine ulaşılamadı'}${kod}`;
    const kayit = araclar.sonHava.bul(saat);
    if (kayit) {
      return {
        durum: {
          tur: 'son_bilinen', veri_saati: kayit.veri_saati, istenen_saat: saat,
          alindi: kayit.alindi, simdi: simdi(), neden,
        },
        hava: govdeHavasi(kayit.kayitlar),
        hata,
      };
    }
    return { durum: { tur: 'yok', neden }, hava: null, hata };
  }
}

// =====================================================================
// AÇILIŞ ISITMASI — 24 saatin havası bir kez alınır. Çekirdek hazır değilse
// sessizce artan aralıkla yeniden denenir; açılışı ENGELLEMEZ (unref).
// Dönüş: durdur() fonksiyonu (testler ve kapanış için)
// =====================================================================
export function havaIsit(araclar, { log = () => {}, ilkBekleme = 1000, enFazlaBekleme = 30_000 } = {}) {
  let zamanlayici = null;
  let durdu = false;
  let bekleme = ilkBekleme;
  let deneme = 0;
  const dene = async () => {
    if (durdu) return;
    deneme += 1;
    try {
      const veri = await araclar.hava_hepsi();
      log('hava_isitma', { durum: 'tamam', deneme, kayit_sayisi: veri.kayitlar?.length ?? 0 });
    } catch (hata) {
      if (deneme === 1 || deneme % 10 === 0) {
        log('hava_isitma', { durum: 'bekliyor', deneme, hata: hata.message, sonraki_ms: bekleme });
      }
      if (durdu) return;
      zamanlayici = setTimeout(dene, bekleme);
      zamanlayici.unref?.();
      bekleme = Math.min(bekleme * 2, enFazlaBekleme);
    }
  };
  zamanlayici = setTimeout(dene, 0);
  zamanlayici.unref?.();
  return () => {
    durdu = true;
    clearTimeout(zamanlayici);
  };
}
