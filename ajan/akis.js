// =====================================================================
// Kış Kalkanı — Ajanın karar akışı ve adım günlüğü (akis.js)  — ister 3.2–3.5
// ---------------------------------------------------------------------
// Bir soru şu adımlardan geçer; HER adım tek satır JSON olarak stdout'a
// yazılır, bellekteki halka tampona (GET /adimlar) ve cevabın `adimlar`
// alanına girer (ister 3.4):
//
//   soru_alindi → arac:yerlesimleri_getir / arac:yollari_getir
//   → cozumleme (kural) [→ yz_cozumleme]
//   → arac:hava_getir [→ hava_son_bilinen | hava_yok]          (ister 3.5)
//   → arac:rota_hesapla | arac:risk_getir | arac:koyleri_getir
//   → gerekce_yazimi (şablon) [→ yz_gerekce] → sayi_denetimi → cevap
//
// Sayılar (maliyet, km, skor, durum) yalnız çekirdekten gelir. Yapay zeka
// açıksa yalnız soruyu çözümler ve gerekçe metnini yazar; metni sayı
// denetiminden geçmezse şablon kullanılır (ister 3.3).
// Anahtarlar ASLA loglanmaz: günlük, bilinen gizli değerleri ve anahtar
// adlı alanları yazmadan önce siler.
// =====================================================================
import { randomUUID } from 'node:crypto';
import {
  soruCozumle, cozumlemeKur, cozumlemeFarki,
} from '../frontend/js/ajan/cozumle.js';
import {
  cevapYaz, sayiDenetimi, havaVerisiMetni, havaSatiri,
} from '../frontend/js/ajan/gerekce.js';
import { havaSagla, CekirdekHatasi } from './araclar.js';
import { yzCozumle, yzGerekce } from './yapay-zeka.js';

// =====================================================================
// ADIM GÜNLÜĞÜ
// =====================================================================
const GIZLI_ALAN = /anahtar|api[_-]?key|authorization|x-api-key|secret|token/i;

export class Gunluk {
  constructor({ kapasite = 500, yaz = (satir) => process.stdout.write(`${satir}\n`), gizliler = [] } = {}) {
    this.kapasite = kapasite;
    this.yaz = yaz;
    this.gizliler = gizliler.filter((g) => typeof g === 'string' && g.length >= 4);
    this.tampon = [];
  }

  // Gizli alan adlarını at, gizli değerleri maskele
  temizle(kayit) {
    const metin = JSON.stringify(kayit, (k, v) => (k && GIZLI_ALAN.test(k) ? undefined : v));
    return this.gizliler.reduce((m, g) => m.split(g).join('***'), metin);
  }

  kaydet(kayit) {
    const satir = this.temizle(kayit);
    try { this.yaz(satir); } catch { /* stdout kapalıysa bile servis çalışır */ }
    const temiz = JSON.parse(satir);
    this.tampon.push(temiz);
    if (this.tampon.length > this.kapasite) this.tampon.splice(0, this.tampon.length - this.kapasite);
    return temiz;
  }

  son(n = 50) {
    return this.tampon.slice(-Math.max(1, Math.min(n, this.kapasite)));
  }

  izleme(id = randomUUID().slice(0, 8)) {
    return new Izleme(this, id);
  }

  // İstek dışı olaylar (açılış, ısıtma, beklenmeyen hata)
  olay(ad, alanlar = {}) {
    return this.kaydet({ zaman: new Date().toISOString(), izleme: 'servis', sira: 0, ad, ...alanlar });
  }
}

// Bir sorunun adımları: sıra numarası, süre, kısa özet
export class Izleme {
  constructor(gunluk, id) {
    this.gunluk = gunluk;
    this.id = id;
    this.sira = 0;
    this.adimlar = [];
  }

  kaydet(ad, alanlar = {}, sureMs = 0) {
    this.sira += 1;
    const kayit = this.gunluk.kaydet({
      zaman: new Date().toISOString(), izleme: this.id, sira: this.sira, ad, sure_ms: sureMs, ...alanlar,
    });
    const { zaman, izleme, ...kisa } = kayit;
    this.adimlar.push(kisa);
    return kayit;
  }

  // fn'i çalıştır, süreyi ölç; ozetle(sonuc) → loglanacak özet
  async adim(ad, fn, { girdi, ozetle } = {}) {
    const bas = performance.now();
    try {
      const sonuc = await fn();
      const sure = Math.round(performance.now() - bas);
      this.kaydet(ad, { durum: 'tamam', ...(girdi ? { girdi } : {}), ozet: ozetle ? ozetle(sonuc) : undefined }, sure);
      return sonuc;
    } catch (hata) {
      const sure = Math.round(performance.now() - bas);
      this.kaydet(ad, {
        durum: 'hata', ...(girdi ? { girdi } : {}), hata: hata?.message ?? String(hata), hata_turu: hata?.tur ?? null,
      }, sure);
      throw hata;
    }
  }
}

// =====================================================================
// ÖZETLER — log satırları kısa kalsın (ham motor cevabı loglanmaz)
// =====================================================================
const rotaOzeti = (r) => ({
  ulasilabilir: r.ulasilabilir, hedef: r.hedef?.id ?? null, maliyet: r.maliyet, toplam_km: r.toplam_km,
  yollar: r.yollar, engeller: (r.gerekce_verisi?.engeller ?? []).map((e) => `${e.id}:${e.durum}`),
});
const riskOzeti = (r) => ({ sayilar: r.sayilar, hava_kullanildi: r.hava_kullanildi });
const koyOzeti = (r) => ({ ozet: r.ozet, ulasilamayan: (r.koyler ?? []).filter((k) => !k.ulasilabilir).map((k) => k.id) });
const cozumlemeOzeti = (c) => ({
  niyet: c.niyet, istenen_niyet: c.istenen_niyet, saat: c.saat, kaynak: c.kaynak?.id ?? null,
  arac: c.arac, yollar: c.yollar, varsayimlar: c.varsayimlar.length, eksik: c.eksik,
});
const havaGirdisi = (hava) => (hava === null ? 'null (hava etkisi yok)' : `${hava.length} ilçe kaydı`);

// Motorun ham sayıları (cevabın `sonuc` alanı)
function sonucAlani(niyet, motor) {
  if (!motor) return null;
  if (niyet === 'rota') {
    return {
      ulasilabilir: motor.ulasilabilir, hedef: motor.hedef ? { id: motor.hedef.id, ad: motor.hedef.ad } : null,
      maliyet: motor.maliyet, toplam_km: motor.toplam_km, adimlar: motor.adimlar ?? [],
    };
  }
  if (niyet === 'ulasilamayan_koyler') {
    return { ozet: motor.koyler.ozet, ulasilamayan: motor.koyler.koyler.filter((k) => !k.ulasilabilir).map((k) => k.id) };
  }
  return {
    sayilar: motor.sayilar,
    yollar: (motor.yollar ?? []).map((y) => ({ id: y.id, durum: y.durum, skor: y.skor })),
  };
}

// Çekirdek hatası → HTTP cevabı. Ulaşılamıyor / 5xx → 503; anahtar reddi ve
// geçersiz cevap → 502 (ajan ayakta, sorun çekirdek tarafında). Süreç çökmez.
function cekirdekHatasiCevabi(hata, iz) {
  let kod = 502;
  let mesaj = `Çekirdek isteği başarısız: ${hata.message}`;
  if (hata.ulasilamaz || hata.tur === 'servis') {
    kod = 503;
    mesaj = `Çekirdek servisine ulaşılamıyor; soru cevaplanamadı. (${hata.message})`;
  } else if (hata.tur === 'yetki') {
    mesaj = 'Çekirdek servis anahtarını reddetti: SERVIS_ANAHTARI iki serviste aynı olmalı.';
  }
  return { kod, govde: { hata: { kod, mesaj }, izleme: iz.id, adimlar: iz.adimlar } };
}

// =====================================================================
// AJAN — sor(govde) → { kod, govde }
// baglam: { araclar, yz (yzAyarlari), gunluk, simdi, fetchFn? }
// =====================================================================
export function ajanKur({ araclar, yz, gunluk, simdi = () => Date.now(), yzFetch }) {
  const yzSecenek = yzFetch ? { fetchFn: yzFetch } : {};

  async function cozumle(iz, soru, baglam) {
    const kural = await iz.adim('cozumleme', () => soruCozumle(soru, baglam), {
      girdi: { soru, varsayilan_saat: baglam.varsayilanSaat ?? null }, ozetle: cozumlemeOzeti,
    });
    if (!yz.acik) return kural;
    try {
      const { ham } = await iz.adim('yz_cozumleme', () => yzCozumle(yz, soru, baglam, yzSecenek), {
        girdi: { model: yz.model }, ozetle: (r) => ({ ham: r.ham }),
      });
      const { cozumleme, hata } = cozumlemeKur(ham, baglam);
      if (!cozumleme) {
        iz.kaydet('yz_cozumleme_reddedildi', { neden: hata, kullanilan: 'kural' });
        return kural;
      }
      if (cozumleme.niyet === 'anlasilamadi' && kural.niyet !== 'anlasilamadi') {
        iz.kaydet('yz_cozumleme_reddedildi', { neden: 'yapay zeka anlaşılamadı dedi, kural anladı', kullanilan: 'kural' });
        return kural;
      }
      const fark = cozumlemeFarki(cozumleme, kural);
      if (fark.length) iz.kaydet('cozumleme_farki', { alanlar: fark, kural: cozumlemeOzeti(kural), kullanilan: 'yapay_zeka' });
      return cozumleme;
    } catch {
      return kural; // hata adımı zaten loglandı (zaman aşımı, HTTP, bozuk JSON)
    }
  }

  // Niyete göre motor çağrısı (hava her zaman gövdede: dizi ya da null)
  async function motoruCagir(iz, c, hava) {
    const ortak = { saat: c.saat, hava: havaGirdisi(hava) };
    if (c.niyet === 'rota') {
      return iz.adim('arac:rota_hesapla', () => araclar.rota_hesapla({ kaynak: c.kaynak.id, arac: c.arac, saat: c.saat, hava }), {
        girdi: { kaynak: c.kaynak.id, arac: c.arac, ...ortak }, ozetle: rotaOzeti,
      });
    }
    if (c.niyet === 'ulasilamayan_koyler') {
      const [koyler, risk] = await Promise.all([
        iz.adim('arac:koyleri_getir', () => araclar.koyleri_getir({ arac: c.arac, saat: c.saat, hava }), {
          girdi: { arac: c.arac, ...ortak }, ozetle: koyOzeti,
        }),
        iz.adim('arac:risk_getir', () => araclar.risk_getir({ saat: c.saat, hava }), { girdi: ortak, ozetle: riskOzeti }),
      ]);
      return { koyler, risk };
    }
    return iz.adim('arac:risk_getir', () => araclar.risk_getir({ saat: c.saat, hava }), { girdi: ortak, ozetle: riskOzeti });
  }

  // Şablon her zaman yazılır; yapay zeka açıksa onun metni denetimden geçerse kullanılır
  async function gerekceYaz(iz, soru, c, motor, havaDurumu) {
    const sablon = await iz.adim('gerekce_yazimi', () => cevapYaz(c, motor, havaDurumu), {
      girdi: { yazar: 'sablon' }, ozetle: (s) => ({ satir: s.gerekce.length }),
    });
    const ekSatirlar = [havaSatiri(havaDurumu), ...c.varsayimlar.map((v) => `Varsayım: ${v}`)].filter(Boolean);
    let secilen = { ...sablon, yazar: 'sablon' };
    if (yz.acik && motor) {
      try {
        const metin = await iz.adim('yz_gerekce', () => yzGerekce(yz, { soru, cozumleme: c, motor, sablon }, yzSecenek), {
          girdi: { model: yz.model }, ozetle: (r) => ({ cevap: r.cevap, satir: r.gerekce.length }),
        });
        const denetim = await iz.adim('sayi_denetimi', () => sayiDenetimi([metin.cevap, ...metin.gerekce], motor, { soru }), {
          girdi: { yazar: 'yapay_zeka' }, ozetle: (d) => d,
        });
        if (denetim.gecerli) {
          secilen = { cevap: metin.cevap, rota: sablon.rota, gerekce: [...metin.gerekce, ...ekSatirlar], yazar: 'yapay_zeka' };
        } else {
          iz.kaydet('sablona_donuldu', { neden: 'yapay zeka metninde motor verisinde olmayan değer', yabanci: denetim.yabanci });
        }
      } catch {
        iz.kaydet('sablona_donuldu', { neden: 'yapay zeka gerekçesi alınamadı' });
      }
    }
    if (secilen.yazar === 'sablon' && motor) {
      // Şablonun kendisi de denetlenir (öz denetim: şablon sayı uydurmamalı)
      await iz.adim('sayi_denetimi', () => sayiDenetimi([sablon.cevap, ...sablon.gerekce], motor ?? {}, { soru }), {
        girdi: { yazar: 'sablon' }, ozetle: (d) => d,
      });
    }
    return secilen;
  }

  async function sor(govde, { izlemeId } = {}) {
    const iz = gunluk.izleme(izlemeId);
    const bas = performance.now();
    const { soru } = govde;
    const varsayilanSaat = govde.saat;
    iz.kaydet('soru_alindi', { soru, saat: varsayilanSaat ?? null });

    let baglam;
    try {
      const [yerlesimler, yollar] = await Promise.all([
        iz.adim('arac:yerlesimleri_getir', () => araclar.yerlesimleri_getir(), { ozetle: (l) => ({ adet: l.length }) }),
        iz.adim('arac:yollari_getir', () => araclar.yollari_getir(), { ozetle: (l) => ({ adet: l.length }) }),
      ]);
      baglam = { yerlesimler, yollar, varsayilanSaat };
    } catch (hata) {
      if (hata instanceof CekirdekHatasi) return cekirdekHatasiCevabi(hata, iz);
      throw hata;
    }

    const c = await cozumle(iz, soru, baglam);
    let motor = null;
    let havaDurumu = null;
    if (c.niyet !== 'anlasilamadi') {
      const h = await iz.adim('arac:hava_getir', () => havaSagla(araclar, c.saat, { simdi }), {
        girdi: { saat: c.saat },
        ozetle: (r) => ({ sonuc: r.durum.tur, ...(r.hata ? { hata: r.hata.message, hata_turu: r.hata.tur } : {}) }),
      });
      havaDurumu = h.durum;
      if (h.durum.tur === 'son_bilinen') {
        iz.kaydet('hava_son_bilinen', { istenen_saat: c.saat, veri_saati: h.durum.veri_saati, alindi: h.durum.alindi });
      } else if (h.durum.tur === 'yok') {
        iz.kaydet('hava_yok', { istenen_saat: c.saat, not: 'önbellek boş; hava etkisi olmadan hesaplanacak' });
      }
      try {
        motor = await motoruCagir(iz, c, h.hava);
      } catch (hata) {
        if (hata instanceof CekirdekHatasi) return cekirdekHatasiCevabi(hata, iz);
        throw hata;
      }
    }

    const yazi = await gerekceYaz(iz, soru, c, motor, havaDurumu);
    const hava = havaDurumu ? havaVerisiMetni(havaDurumu) : 'kullanılmadı (soru anlaşılamadı; motor çağrılmadı)';
    const sure = Math.round(performance.now() - bas);
    iz.kaydet('cevap', { niyet: c.niyet, rota: yazi.rota, hava_verisi: hava, gerekce_yazari: yazi.yazar }, sure);
    return {
      kod: 200,
      govde: {
        soru,
        cevap: yazi.cevap,
        rota: yazi.rota,
        gerekce: yazi.gerekce,
        hava_verisi: hava,
        niyet: c.niyet,
        cozumleme: {
          saat: c.saat, saat_metni: c.saat_metni, kaynak: c.kaynak, arac: c.arac, yol: c.yol, yollar: c.yollar,
          istenen_niyet: c.istenen_niyet ?? null, yontem: c.yontem, varsayimlar: c.varsayimlar, eksik: c.eksik,
        },
        sonuc: sonucAlani(c.niyet, motor),
        hava_durumu: havaDurumu ? { ...havaDurumu, simdi: undefined } : null,
        gerekce_yazari: yazi.yazar,
        adimlar: iz.adimlar,
        izleme: iz.id,
        sure_ms: sure,
      },
    };
  }

  return { sor };
}
