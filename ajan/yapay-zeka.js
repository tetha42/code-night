// =====================================================================
// Kış Kalkanı — İsteğe bağlı yapay zeka katmanı (yapay-zeka.js)  — ister 3.2 / 3.3
// ---------------------------------------------------------------------
// ANTHROPIC_API_KEY varsa iki iş yapay zekaya verilir; yoksa ya da çağrı
// hata verir / zaman aşımına uğrarsa kural tabanlı çözümleyici + şablon
// çalışır. Servis anahtarsız da TAM işlevlidir.
//
//   (a) yzCozumle   soru → { niyet, saat, kaynak_id, arac, yol_id }
//                   Yerleşim ve yol listesi bağlam olarak verilir; dönen
//                   değerler cozumle.js/cozumlemeKur ile listeye karşı
//                   doğrulanır (uydurma kimlik → kural tabanlıya düşülür).
//   (b) yzGerekce   motorun HAM verisi → { cevap, gerekce: [...] }
//                   "Yalnız bu veriyi kullan, sayı uydurma" denir; çıktı
//                   gerekce.js/sayiDenetimi'nden geçmezse ŞABLON kullanılır.
//   Rota (yol kimlikleri dizisi) HER ZAMAN motordan gelir, modelden değil.
//
// SDK yok (sıfır bağımlılık): Messages API'ye doğrudan fetch.
//   POST {ANTHROPIC_BASE_URL}/v1/messages
//   başlıklar: x-api-key, anthropic-version: 2026-10-21
//   gövde: model, max_tokens, system, messages, output_config { effort, format }
// output_config.format = json_schema → cevap şemaya uyan JSON metnidir.
// =====================================================================
import { ARAC_TIPLERI, NIYETLER } from '../frontend/js/ajan/cozumle.js';

export const VARSAYILAN_MODEL = 'claude-opus-5-5';
export const VARSAYILAN_TABAN = 'https://api.anthropic.com';
export const API_SURUMU = '2026-10-21';
const ZAMAN_ASIMI_MS = 8000;

export class YzHatasi extends Error {
  constructor(tur, mesaj, kod = null) {
    super(mesaj);
    this.name = 'YzHatasi';
    this.tur = tur; // zaman_asimi | baglanti | http | ret | kesik | bozuk_json
    this.kod = kod;
  }
}

// Ortamdan ayarlar. Anahtar boş metinse kapalı sayılır (compose "" verir).
export function yzAyarlari(ortam = process.env) {
  const anahtar = (ortam.ANTHROPIC_API_KEY ?? '').trim();
  return {
    acik: anahtar.length > 0,
    anahtar,
    model: (ortam.AJAN_MODEL ?? '').trim() || VARSAYILAN_MODEL,
    taban: ((ortam.ANTHROPIC_BASE_URL ?? '').trim() || VARSAYILAN_TABAN).replace(/\/+$/, ''),
    zamanAsimiMs: Number(ortam.AJAN_YZ_ZAMAN_ASIMI_MS) > 0 ? Number(ortam.AJAN_YZ_ZAMAN_ASIMI_MS) : ZAMAN_ASIMI_MS,
  };
}

// Cevaptaki metin bloklarından JSON nesnesi (kod çiti varsa ayıklanır)
export function jsonAyikla(metin) {
  const temiz = String(metin ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(temiz);
  } catch {
    const bas = temiz.indexOf('{');
    const son = temiz.lastIndexOf('}');
    if (bas >= 0 && son > bas) {
      try { return JSON.parse(temiz.slice(bas, son + 1)); } catch { /* aşağıda hata */ }
    }
    throw new YzHatasi('bozuk_json', 'Yapay zeka cevabı JSON olarak okunamadı.');
  }
}

// Tek Messages API çağrısı → şemaya uyan nesne
export async function mesajGonder(ayar, { sistem, kullanici, sema, maxTokens = 4096, fetchFn = globalThis.fetch }) {
  let cevap;
  let govde;
  try {
    cevap = await fetchFn(`${ayar.taban}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': ayar.anahtar,
        'anthropic-version': API_SURUMU,
      },
      body: JSON.stringify({
        model: ayar.model,
        max_tokens: maxTokens,
        system: sistem,
        messages: [{ role: 'user', content: kullanici }],
        // Basit bir çıkarım işi: düşük efor yeter ve 8 sn sınırında kalır
        output_config: { effort: 'low', format: { type: 'json_schema', schema: sema } },
      }),
      signal: AbortSignal.timeout(ayar.zamanAsimiMs),
    });
    govde = await cevap.text();
  } catch (hata) {
    if (hata?.name === 'TimeoutError' || hata?.name === 'AbortError') {
      throw new YzHatasi('zaman_asimi', `Yapay zeka ${ayar.zamanAsimiMs} ms içinde cevap vermedi.`);
    }
    throw new YzHatasi('baglanti', 'Yapay zeka servisine ulaşılamadı.');
  }
  let veri;
  try {
    veri = JSON.parse(govde);
  } catch {
    throw new YzHatasi('bozuk_json', `Yapay zeka servisi JSON olmayan cevap verdi (HTTP ${cevap.status}).`, cevap.status);
  }
  if (!cevap.ok) {
    throw new YzHatasi('http', `Yapay zeka HTTP ${cevap.status}: ${veri?.error?.type ?? 'hata'}`, cevap.status);
  }
  if (veri.stop_reason === 'refusal') throw new YzHatasi('ret', 'Yapay zeka isteği reddetti.');
  if (veri.stop_reason === 'max_tokens') throw new YzHatasi('kesik', 'Yapay zeka cevabı yarıda kesildi.');
  const metin = (veri.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  // Yalnız düşünme bloğu dönüp metin dönmezse (ya da içerik hiç yoksa) kullanılacak çıktı yok
  if (!metin.trim()) throw new YzHatasi('bozuk_json', 'Yapay zeka boş cevap verdi.');
  return { nesne: jsonAyikla(metin), kullanim: veri.usage ?? null, model: veri.model ?? ayar.model };
}

// =====================================================================
// (a) SORU ÇÖZÜMLEME
// =====================================================================
const COZUMLEME_SEMASI = {
  type: 'object',
  properties: {
    niyet: { type: 'string', enum: [...NIYETLER] },
    saat: { type: 'integer', description: '0-23; soruda saat yoksa -1' },
    kaynak_id: { type: 'string', description: 'Listedeki yerleşim kimliği; yoksa boş metin' },
    arac: { type: 'string', enum: [...ARAC_TIPLERI, ''] },
    yol_id: { type: 'string', description: 'Listedeki yol kimliği (Y01–Y30); yoksa boş metin' },
  },
  required: ['niyet', 'saat', 'kaynak_id', 'arac', 'yol_id'],
  additionalProperties: false,
};

const COZUMLEME_SISTEMI = `Sen Bitlis valiliği kış afet koordinasyon merkezinin soru çözümleyicisisin.
Operatörün Türkçe sorusunu yapılandırılmış bir isteğe çevirirsin. HESAP YAPMAZSIN, cevap yazmazsın.
Niyetler:
- rota: bir yerleşimden en yakın hastaneye rota ("X'ten ambulans çıkarsa hangi hastaneye gider?")
- yol_durumu: tek bir yolun durumu ("Y12 açık mı?", "Hizan–Dereboyu yolu kapalı mı?")
- kapali_yollar: o saatte kapalı/riskli yolların listesi
- ulasilamayan_koyler: hiçbir hastaneye ulaşamayan köyler
- anlasilamadi: soru bunlardan biri değil ya da gerekli bilgi yok
Kurallar:
- kaynak_id ve yol_id YALNIZ verilen listelerdeki kimliklerden biri olabilir; emin değilsen boş metin.
- Yazım hatalı ya da çekim ekli adları ("Taslıyamac'dan") listedeki ada eşle.
- saat 0–23 tam sayı: "akşam 8" = 20, "öğleden sonra 3" = 15, "gece yarısı" = 0; dakika varsa saat başına indir; saat yoksa -1.
- arac: ambulans / 4x4 / arazi aracı / dört çeker → "4x4"; binek / otomobil / taksi / standart → "standart"; belirtilmemişse "".
- Yalnız şemaya uyan JSON döndür.
Örnekler (kimlikler yalnız örnek; gerçek listeye bak):
"Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider?"
  → {"niyet":"rota","saat":10,"kaynak_id":"K06","arac":"4x4","yol_id":""}
"Kayalıdere'den akşam 8'de binek araçla hastaneye nasıl gidilir?"
  → {"niyet":"rota","saat":20,"kaynak_id":"K07","arac":"standart","yol_id":""}
"Y12 saat 5'te açık mı?" → {"niyet":"yol_durumu","saat":5,"kaynak_id":"","arac":"","yol_id":"Y12"}
"Hizan ile Dereboyu arasındaki yol kapalı mı?" → yolu listeden bul (Hizan–Dereboyu): yol_durumu
"Sabah 7'de hangi yollar kapalı?" → {"niyet":"kapali_yollar","saat":7,"kaynak_id":"","arac":"","yol_id":""}
"Gece yarısı standart araçla hangi köyler hastaneye ulaşamaz?"
  → {"niyet":"ulasilamayan_koyler","saat":0,"kaynak_id":"","arac":"standart","yol_id":""}
"Yarın hava nasıl olacak?" → {"niyet":"anlasilamadi","saat":-1,"kaynak_id":"","arac":"","yol_id":""}`;

export function cozumlemeIstemi(soru, { yerlesimler = [], yollar = [], varsayilanSaat } = {}) {
  const yerler = yerlesimler.map((y) => `${y.id}: ${y.ad} (${y.ilce}, ${y.tur === 'merkez' ? 'ilçe merkezi, hastaneli' : 'köy'})`);
  const yolSatirlari = yollar.map((y) => `${y.id}: ${y.baslangic_ad ?? y.baslangic}–${y.bitis_ad ?? y.bitis}`);
  return [
    'Yerleşimler:', ...yerler, '',
    'Yollar:', ...yolSatirlari, '',
    `Arayüzde seçili saat: ${Number.isInteger(varsayilanSaat) ? varsayilanSaat : 'yok'} (soruda saat yoksa -1 döndür; seçili saati ajan uygular).`,
    '', `Soru: ${soru}`,
  ].join('\n');
}

export async function yzCozumle(ayar, soru, baglam, secenek = {}) {
  const { nesne, kullanim, model } = await mesajGonder(ayar, {
    sistem: COZUMLEME_SISTEMI,
    kullanici: cozumlemeIstemi(soru, baglam),
    sema: COZUMLEME_SEMASI,
    maxTokens: 2048,
    fetchFn: secenek.fetchFn,
  });
  return { ham: nesne, kullanim, model };
}

// =====================================================================
// (b) GEREKÇE YAZIMI — model motor verisini insan diline çevirir
// =====================================================================
const GEREKCE_SEMASI = {
  type: 'object',
  properties: {
    cevap: { type: 'string', description: 'Operatöre tek cümlelik net cevap' },
    gerekce: { type: 'array', items: { type: 'string' }, description: 'Her yol/neden için bir kısa satır' },
  },
  required: ['cevap', 'gerekce'],
  additionalProperties: false,
};

const GEREKCE_SISTEMI = `Sen Bitlis kış afet koordinasyon merkezinin karar destek asistanısın.
Sana risk ve rota MOTORUNUN hesapladığı ham veri ve şablonla yazılmış bir taslak verilir.
Görevin: operatör için kısa, net, Türkçe bir cevap ve gerekçe satırları yazmak.
KESİN KURALLAR:
- YALNIZ verilen veriyi kullan. Yeni sayı ÜRETME: toplama, çıkarma, yüzde, tahmin, yuvarlama YOK.
  Metne yazdığın her sayı ve her yol/köy kimliği (Y.., K..) veride aynen geçmeli.
- Ondalıkları Türkçe yaz (16,5). Durumları değiştirme; motor "kapalı" dediyse kapalıdır.
- "cevap" ilk cümlesi şu kalıpta olsun (rota sorularında): "<hastane>, <maliyet> birim maliyetle ulaşılır."
- Gerekçede her satır bir yol ya da bir neden: hangi yol neden kapalı/riskli (skoru oluşturan
  etkenlerle), elle kapatılan yolu "elle kapatıldı" diye belirt, ideal rotadan neden sapıldığını söyle.
- En fazla 8 gerekçe satırı. Hava verisi ve varsayım satırlarını ajan ayrıca ekler, sen yazma.
- Yalnız şemaya uyan JSON döndür.`;

// Modele verilecek veri: gereksiz alanlar atılır (kısa istem), sayılar aynen kalır
export function motorOzeti(niyet, motor) {
  if (!motor) return null;
  const yolKisa = (y) => ({
    id: y.id, uclar: `${y.baslangic_ad ?? y.baslangic}–${y.bitis_ad ?? y.bitis}`, tip: y.tip,
    uzunluk_km: y.uzunluk_km, skor: y.skor, gerekceler: y.gerekceler, durum: y.durum,
    hesaplanan_durum: y.hesaplanan_durum, manuel_durum: y.manuel_durum,
    ...(y.neden ? { neden: y.neden } : {}),
  });
  if (niyet === 'rota') {
    const gv = motor.gerekce_verisi ?? {};
    return {
      kaynak: motor.kaynak, arac: motor.arac, saat_metni: motor.saat_metni, ulasilabilir: motor.ulasilabilir,
      hedef: motor.hedef, maliyet: motor.maliyet, toplam_km: motor.toplam_km, yollar: motor.yollar,
      adimlar: motor.adimlar, diger_hastaneler: (motor.diger_hastaneler ?? []).slice(0, 2),
      rota_yollari: (gv.rota_yollari ?? []).map(yolKisa), engeller: (gv.engeller ?? []).map(yolKisa),
      ideal: gv.ideal ?? null,
    };
  }
  if (niyet === 'ulasilamayan_koyler') {
    return {
      saat_metni: motor.koyler?.saat_metni, arac: motor.koyler?.arac, ozet: motor.koyler?.ozet,
      ulasilamayan: (motor.koyler?.koyler ?? []).filter((k) => !k.ulasilabilir),
      yollar: (motor.risk?.yollar ?? []).filter((y) => y.durum !== 'acik').map(yolKisa),
    };
  }
  return {
    saat_metni: motor.saat_metni, sayilar: motor.sayilar,
    yollar: (motor.yollar ?? []).filter((y) => niyet !== 'kapali_yollar' || y.durum !== 'acik').map(yolKisa),
  };
}

export async function yzGerekce(ayar, { soru, cozumleme, motor, sablon }, secenek = {}) {
  const veri = motorOzeti(cozumleme.niyet, motor);
  const kullanici = [
    `Soru: ${soru}`,
    `Niyet: ${cozumleme.niyet}${cozumleme.yollar?.length ? ` (yollar: ${cozumleme.yollar.join(', ')})` : ''}`,
    '', 'Motor verisi (JSON):', JSON.stringify(veri), '',
    'Şablon taslak (doğru ama mekanik; daha anlaşılır yaz, sayıları değiştirme):',
    JSON.stringify({ cevap: sablon.cevap, gerekce: sablon.gerekce }),
  ].join('\n');
  const { nesne, kullanim, model } = await mesajGonder(ayar, {
    sistem: GEREKCE_SISTEMI, kullanici, sema: GEREKCE_SEMASI, maxTokens: 4096, fetchFn: secenek.fetchFn,
  });
  if (typeof nesne?.cevap !== 'string' || !nesne.cevap.trim() || !Array.isArray(nesne.gerekce)
    || nesne.gerekce.some((s) => typeof s !== 'string')) {
    throw new YzHatasi('bozuk_json', 'Yapay zeka gerekçesi beklenen biçimde değil.');
  }
  return { cevap: nesne.cevap.trim(), gerekce: nesne.gerekce.map((s) => s.trim()).filter(Boolean).slice(0, 12), kullanim, model };
}
