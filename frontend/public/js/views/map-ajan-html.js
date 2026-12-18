// Kış Kalkanı — Karar ajanı paneli: İÇ HTML (Modül 3, ister 3.2–3.5'in arayüzü)
// Yalnız HTML metni üretir; olaylar, istekler ve harita bağı map-ajan.js'te.
//   iskeletHtml     → kapalı düğme + açılır panel (başlık, hava kesintisi anahtarı, soru, örnekler)
//   cevapHtml       → cevap kartı: cevap, hava rozeti, rota çipleri, gerekçe, çözümleme, ajanın adımları
//   yukleniyorHtml / hataHtml / bosHtml / gecmisHtml → diğer durumlar
// Renk tek başına bilgi taşımaz: her durum çipinde simge + yazı vardır.

import { kacis, DURUM_ETIKET } from './map-geo.js';
import { ikon } from './map-cards.js';

// Panele özel ince çizgi simgeler (24×24)
const SIMGE = {
  ajan: '<path d="M12 3.5 13.6 9l5.4 1.6-5.4 1.6L12 17.6l-1.6-5.4L5 10.6 10.4 9 12 3.5Z"/><path d="M18.5 15.5 19.2 18l2.3.7-2.3.7-.7 2.4-.7-2.4-2.3-.7 2.3-.7.7-2.5Z"/>',
  gonder: '<path d="M5 12h13M13 6l6 6-6 6"/>',
  hava: '<path d="M7 17.5h10a4 4 0 0 0 .4-8A5.5 5.5 0 0 0 7 9a4.3 4.3 0 0 0 0 8.5Z"/>',
  kesik: '<path d="M7 17.5h10a4 4 0 0 0 .4-8A5.5 5.5 0 0 0 7 9a4.3 4.3 0 0 0 0 8.5Z"/><path d="M4 4l16 16"/>',
  saat: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  yenile: '<path d="M19 12a7 7 0 1 1-2.1-5"/><path d="M19 4.5V8h-3.5"/>',
  hedef: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/>',
};
export const simge = (ad) => `<svg class="pn-ik" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${SIMGE[ad] || ''}</svg>`;

// Örnek sorular: görev metnindeki soru, ULAŞILAMAZ örneği, standart araç, kapalı yollar, kopuk köyler.
// Kural çözümleyici rakamlı saati anlar ("saat on" değil "saat 10"): örnekler buna göre yazıldı.
export const ORNEKLER = [
  { etiket: 'Görevdeki soru', soru: "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?" },
  { etiket: 'Ulaşılamaz örneği', soru: "Sabah 7'de Çatakbaşı'ndan ambulans hastaneye ulaşır mı?" },
  { etiket: 'Standart araç', soru: "Saat 6'da Kuşkonağı'ndan standart araçla hangi hastaneye gidilir?" },
  { etiket: 'Kapalı yollar', soru: "Saat 7'de hangi yollar kapalı?" },
  { etiket: 'Kopuk köyler', soru: "Saat 7'de hangi köyler hastaneye ulaşamıyor?" },
];

// ---------------------------------------------------------------------------
// İskelet: kapalıyken tek düğme; açılınca sağda panel (dar ekranda akışın içinde)
// ---------------------------------------------------------------------------
export function iskeletHtml() {
  const cip = (o, i) => `<button type="button" class="hd-ajan-ornek" data-ornek="${i}" title="${kacis(o.soru)}">
      <span class="hd-ajan-ornek-ad">${kacis(o.etiket)}</span><span class="hd-ajan-ornek-soru">${kacis(o.soru)}</span></button>`;
  return `<section class="hud hd-ajan" aria-labelledby="hd-ajan-baslik">
    <button type="button" class="hd-ajan-ac" aria-expanded="false" aria-controls="hd-ajan-govde" aria-keyshortcuts="/">
      ${simge('ajan')}<span class="hd-ajan-ac-ad">Karar ajanı</span><span class="hd-ajan-ac-ipucu">Soru sor <kbd>/</kbd></span>
      <i class="hd-ajan-ac-nokta" aria-hidden="true"></i>
    </button>
    <div class="hd-ajan-govde" id="hd-ajan-govde" hidden>
      <header class="hd-ajan-bas">
        <span class="hd-ajan-logo" aria-hidden="true">${simge('ajan')}</span>
        <div class="hd-ajan-kim">
          <h2 class="hud-etiket" id="hd-ajan-baslik">Karar ajanı</h2>
          <p class="hd-ajan-durum" data-ajan="durum" role="status">Bağlanıyor…</p>
        </div>
        <button type="button" class="hd-ajan-kapat" data-ajan="kapat" aria-label="Karar ajanı panelini kapat" title="Kapat (Esc)">${ikon('kapat')}</button>
      </header>
      <div class="hd-ajan-ariza-satir">
        <span class="hd-ajan-ariza-ad" id="hd-ajan-ariza-ad">${simge('kesik')}Hava kesintisi benzetimi</span>
        <button type="button" class="hd-ajan-anahtar" role="switch" aria-checked="false" aria-labelledby="hd-ajan-ariza-ad" aria-describedby="hd-ajan-ariza-not" data-ajan="ariza"><i aria-hidden="true"></i></button>
      </div>
      <p class="hd-ajan-ariza-not" id="hd-ajan-ariza-not" data-ajan="ariza-not">Kapalı · ajan havayı hava servisinden güncel alır.</p>
      <form class="hd-ajan-form" data-ajan="form" novalidate>
        <label class="hd-ajan-etiket hud-etiket" for="hd-ajan-soru">Soru</label>
        <div class="hd-ajan-giris">
          <textarea id="hd-ajan-soru" rows="2" maxlength="500" autocomplete="off" spellcheck="false"
            placeholder="Ör. Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider?"
            aria-describedby="hd-ajan-ipucu hd-ajan-hata"></textarea>
          <button type="submit" class="hd-ajan-sor" data-ajan="sor">Sor${simge('gonder')}</button>
        </div>
        <p class="hd-ajan-hata" id="hd-ajan-hata" data-ajan="hata" hidden></p>
        <p class="hd-ajan-ipucu" id="hd-ajan-ipucu">Enter: sor · Shift+Enter: yeni satır · <span data-ajan="saat-ipucu">saat yazılmazsa seçili saat kullanılır</span></p>
      </form>
      <div class="hd-ajan-kaydir" data-ajan="kaydir">
        <div class="hd-ajan-sonuc" data-ajan="sonuc" aria-busy="false"></div>
        <div data-ajan="gecmis"></div>
        <h3 class="hud-etiket hd-ajan-ornek-bas" id="hd-ajan-ornek-bas">Örnek sorular · tıklayınca sorulur</h3>
        <div class="hd-ajan-ornekler" role="group" aria-labelledby="hd-ajan-ornek-bas">${ORNEKLER.map(cip).join('')}</div>
      </div>
      <p class="sr-only" aria-live="polite" data-ajan="duyuru"></p>
    </div>
  </section>`;
}

// ---------------------------------------------------------------------------
// Durumlar: boş, yükleniyor, hata
// ---------------------------------------------------------------------------
export function bosHtml(demo) {
  return `<div class="hd-ajan-bos">
      <p>Doğal dilde sorun: ajan soruyu çözümler, risk ve rota motorunu <b>araç olarak</b> çağırır ve gerekçeli cevap döner.
        Maliyet, skor ve durumları <b>motor hesaplar</b>; ajan sayı uydurmaz.</p>
      ${demo ? '<p class="hd-ajan-demo-not">Sunucu yok: ajan <b>tarayıcı içinde</b> çalışıyor (aynı çözümleyici, aynı şablon, aynı motor kuralları).</p>' : ''}
    </div>`;
}

export function yukleniyorHtml(soru) {
  return `<div class="hd-ajan-yuk" role="status">
      <p class="hd-ajan-yuk-bas"><span class="hd-ajan-nabiz" aria-hidden="true"></span>Ajan çalışıyor…</p>
      <p class="hd-ajan-soru-yank">“${kacis(soru)}”</p>
      <ol class="hd-ajan-yuk-adim" aria-hidden="true"><li>Soru çözümleniyor</li><li>Hava aracı çağrılıyor</li><li>Risk / rota motoru çağrılıyor</li><li>Gerekçe yazılıyor</li></ol>
      <div class="hd-ajan-iskelet" aria-hidden="true"><i></i><i></i><i></i></div>
    </div>`;
}

// status 0 = ağ, 502 = ajan kapalı (vekil), 503 = ajan çekirdeğe ulaşamadı, 4xx = istek
export function hataHtml(h, demo) {
  const s = h?.status;
  let bas = 'Cevap alınamadı';
  let not = '';
  if (s === 502) {
    bas = 'Ajan servisine ulaşılamıyor';
    not = 'Çekirdek ayakta ama ajan servisi cevap vermiyor. <code>docker compose up</code> iki servisi birlikte kaldırır; ajan açılınca yeniden deneyin.';
  } else if (s === 503) {
    bas = 'Ajan çekirdek servise ulaşamadı';
    not = 'Ajan çökmedi; çekirdeğin araç uçlarına (/ic/*) ulaşamadığı için soruyu cevaplayamadı.';
  } else if (s === 0) {
    bas = 'Sunucuya ulaşılamadı';
    not = 'Ağ bağlantısını ya da çekirdek servisi denetleyin.';
  } else if (s === 400) bas = 'Soru gönderilemedi';
  const adimlar = h?.govde?.adimlar;
  return `<div class="hd-ajan-hata-kart" role="alert">
      <p class="hd-ajan-hata-bas">${ikon('riskli')}<b>${kacis(bas)}</b>${s ? `<span class="hd-mono">HTTP ${s}</span>` : ''}</p>
      ${(h?.message || '').replace(/\.$/, '') === bas ? '' : `<p>${kacis(h?.message || 'Bilinmeyen hata')}</p>`}
      ${not && !demo ? `<p class="hd-ajan-hata-not">${not}</p>` : ''}
      <button type="button" class="hd-ajan-dugme" data-ajan="yeniden">${simge('yenile')}Yeniden dene</button>
      ${Array.isArray(adimlar) && adimlar.length ? adimlarHtml({ adimlar, izleme: h.govde.izleme }) : ''}
    </div>`;
}

export function gecmisHtml(liste) {
  if (!liste.length) return '';
  return `<details class="hd-ajan-gecmis">
      <summary>${simge('saat')}Son sorular <span class="hd-mono">${liste.length}</span></summary>
      <ul>${liste.map((q) => `<li><button type="button" data-soru="${kacis(q)}">${kacis(q)}</button></li>`).join('')}</ul>
    </details>`;
}

// ---------------------------------------------------------------------------
// Cevap kartı. y = { adimlarAdresi, yerAdi(id) }
// ---------------------------------------------------------------------------
const NIYET = {
  rota: 'Rota · en yakın hastane', yol_durumu: 'Yol durumu', kapali_yollar: 'Kapalı ve riskli yollar',
  ulasilamayan_koyler: 'Hastaneye ulaşamayan köyler', anlasilamadi: 'Soru anlaşılamadı',
};

/** hava_durumu.tur → rozet (metne değil yapılandırılmış alana bakılır) */
export function havaTuru(c) {
  const t = c?.hava_durumu?.tur;
  if (t === 'guncel') return 'guncel';
  if (t === 'son_bilinen') return 'son';
  if (t === 'yok') return 'yok';
  return 'yok-sayildi'; // soru anlaşılamadı: motor ve hava çağrılmadı
}
function havaRozeti(c) {
  const t = havaTuru(c);
  const ad = { guncel: 'Hava: güncel', son: 'Hava: son bilinen', yok: 'Hava: yok', 'yok-sayildi': 'Hava kullanılmadı' }[t];
  return `<span class="hd-ajan-hava h-${t}" title="${kacis(c.hava_verisi)}">${simge(t === 'guncel' ? 'hava' : 'kesik')}${ad}</span>`;
}

// Gerekçe metninde yol kimlikleri eş aralıklı yazılır (kaçıştan sonra: güvenli)
const kimlikli = (m) => kacis(m).replace(/\b(Y\d{2})\b/g, '<b class="hd-mono">$1</b>');

/** Vurgulanacak yollar ve çipler: niyete göre cevaptan (rota dışı niyetlerde `rota` boştur) */
export function vurguYollari(c) {
  const coz = c.cozumleme || {};
  if (c.niyet === 'rota') return c.rota?.length ? c.rota : engelYollari(c); // ULAŞILAMAZ: gerekçedeki engeller
  if (c.niyet === 'yol_durumu') return coz.yollar?.length ? coz.yollar : (coz.yol ? [coz.yol] : []);
  if (c.niyet === 'kapali_yollar') {
    const y = c.sonuc?.yollar || [];
    const kapali = y.filter((x) => x.durum === 'kapali');
    return (kapali.length ? kapali : y.filter((x) => x.durum === 'riskli')).map((x) => x.id);
  }
  if (c.niyet === 'ulasilamayan_koyler') return engelYollari(c);
  return [];
}
// Gerekçe satırının başındaki yol kimliği: "Y09 (Dereboyu–Çatakbaşı) kapalı …" (engel / sınır yolları)
export const engelYollari = (c) => [...new Set((c.gerekce || []).map((g) => /^(Y\d{2})\b/.exec(g)?.[1]).filter(Boolean))];
// Aynı satırdaki durum (ajanın kendi cümlesi): "Y09 (…) kapalı (skor 5 …" · "Y12 (…) elle kapatıldı …"
const DURUM_SOZU = { 'elle kapatıldı': 'kapali', 'elle riskli': 'riskli', kapalı: 'kapali', riskli: 'riskli', açık: 'acik' };
const engelDurumlari = (c) => new Map((c.gerekce || []).map((g) => /^(Y\d{2}) \([^)]*\):? (elle kapatıldı|elle riskli|kapalı|riskli|açık)/.exec(g))
  .filter(Boolean).reverse().map((e) => [e[1], DURUM_SOZU[e[2]]]));

function cip(id, durum, no) {
  const d = DURUM_ETIKET[durum] ? durum : null;
  return `<li><button type="button" class="hd-ajan-cip${d ? ` y-${d}` : ''}" data-yol="${kacis(id)}"
      aria-label="${no ? `${no}. ` : ''}${kacis(id)}${d ? `, ${DURUM_ETIKET[d]}` : ''} — haritada seç">
      ${no ? `<span class="hd-ajan-cip-no hd-mono">${no}</span>` : ''}${d ? ikon(d) : ''}<b class="hd-mono">${kacis(id)}</b>${d ? `<span>${DURUM_ETIKET[d]}</span>` : ''}</button></li>`;
}

function yollarHtml(c, y) {
  const s = c.sonuc || {};
  if (c.niyet === 'rota' && s.ulasilabilir && c.rota.length) {
    const durum = new Map((s.adimlar || []).map((a) => [a.yol, a.durum]));
    return `<section class="hd-ajan-bolum"><h3 class="hud-etiket">Rota <span class="hd-mono">${c.rota.length} yol · ${kacis(s.toplam_km)} km · maliyet ${kacis(s.maliyet)}</span></h3>
      <ol class="hd-ajan-cipler is-rota" aria-label="Güzergâh (köyden hastaneye)">${c.rota.map((id, i) => cip(id, durum.get(id), i + 1)).join('')}</ol></section>`;
  }
  const ids = vurguYollari(c);
  if (!ids.length) return '';
  const durum = s.yollar ? new Map(s.yollar.map((x) => [x.id, x.durum])) : engelDurumlari(c);
  const bas = c.niyet === 'rota' ? 'Gerekçede adı geçen yollar' : c.niyet === 'ulasilamayan_koyler' ? 'Köyleri koparan yollar' : 'Haritada vurgulanan yollar';
  return `<section class="hd-ajan-bolum"><h3 class="hud-etiket">${bas}</h3>
    <ul class="hd-ajan-cipler">${ids.map((id) => cip(id, durum.get(id))).join('')}</ul></section>`;
}

function cozumlemeHtml(c) {
  const z = c.cozumleme || {};
  const satir = (ad, deger) => (deger ? `<div><dt>${ad}</dt><dd>${deger}</dd></div>` : '');
  const yontem = z.yontem === 'yapay_zeka' ? 'Yapay zeka (doğrulandı)' : 'Kural tabanlı';
  return `<dl class="hd-ajan-coz">
      ${satir('Saat', z.saat_metni ? `<span class="hd-mono">${kacis(z.saat_metni)}</span>` : '')}
      ${satir('Kaynak', z.kaynak ? `${kacis(z.kaynak.ad)} <span class="hd-mono">${kacis(z.kaynak.id)}</span>` : '')}
      ${satir('Araç', c.niyet === 'rota' || c.niyet === 'ulasilamayan_koyler' ? (z.arac === 'standart' ? 'Standart' : '4×4 · ambulans') : '')}
      ${satir('Çözümleme', yontem)}
      ${satir('Gerekçe', c.gerekce_yazari === 'yapay_zeka' ? 'Yapay zeka (sayı denetiminden geçti)' : 'Şablon (motor verisi)')}
      ${satir('Çalışma', c.calisma === 'tarayici_demo' ? 'Tarayıcı içi demo' : 'Ajan servisi')}
    </dl>
    ${z.varsayimlar?.length ? `<ul class="hd-ajan-varsayim">${z.varsayimlar.map((v) => `<li>${kacis(v)}</li>`).join('')}</ul>` : ''}`;
}

// ---------------------------------------------------------------------------
// Ajanın adımları (ister 3.4: her adım loglanır; burada da görünür)
// ---------------------------------------------------------------------------
const ADIM_AD = {
  soru_alindi: 'Soru alındı', 'arac:yerlesimleri_getir': 'Araç · yerleşimler', 'arac:yollari_getir': 'Araç · yollar',
  cozumleme: 'Çözümleme (kural)', yz_cozumleme: 'Çözümleme (yapay zeka)', yz_cozumleme_reddedildi: 'Yapay zeka çözümlemesi reddedildi',
  cozumleme_farki: 'Kural ↔ yapay zeka farkı', 'arac:hava_getir': 'Araç · hava', hava_son_bilinen: 'Son bilinen hava kullanıldı',
  hava_yok: 'Hava yok: etkisiz hesap', 'arac:rota_hesapla': 'Araç · rota motoru', 'arac:risk_getir': 'Araç · risk motoru',
  'arac:koyleri_getir': 'Araç · köy erişimi', gerekce_yazimi: 'Gerekçe (şablon)', yz_gerekce: 'Gerekçe (yapay zeka)',
  sayi_denetimi: 'Sayı denetimi', sablona_donuldu: 'Şablona dönüldü', cevap: 'Cevap',
};
const ATLA = new Set(['sira', 'ad', 'sure_ms', 'durum', 'girdi', 'zaman', 'izleme']);
const degerYaz = (v) => (Array.isArray(v) ? (v.length ? v.join(',') : '—')
  : v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}:${degerYaz(x)}`).join(' ') : v === true ? 'evet' : v === false ? 'hayır' : String(v ?? '—'));

/** Adımın tek satırlık özeti: ozet alanı, yoksa kalan alanlar (girdi hariç); uzunsa kısaltılır */
export function ozetMetni(a) {
  if (a.durum === 'hata') return `HATA: ${a.hata ?? ''}`;
  const kaynak = a.ozet && typeof a.ozet === 'object' ? a.ozet : Object.fromEntries(Object.entries(a).filter(([k]) => !ATLA.has(k)));
  const m = Object.entries(kaynak).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${degerYaz(v)}`).join(' · ');
  return m.length > 180 ? `${m.slice(0, 177)}…` : m;
}

export function adimlarHtml(c, adres) {
  const liste = c.adimlar || [];
  const satir = (a) => `<li class="${a.durum === 'hata' ? 'is-hata' : ''}">
      <span class="hd-mono hd-ajan-adim-no">${String(a.sira).padStart(2, '0')}</span>
      <span class="hd-ajan-adim-ad">${kacis(ADIM_AD[a.ad] || a.ad)} <code>${kacis(a.ad)}</code></span>
      <span class="hd-mono hd-ajan-adim-sure">${kacis(a.sure_ms ?? 0)} ms</span>
      <span class="hd-ajan-adim-ozet">${kacis(ozetMetni(a))}</span></li>`;
  return `<details class="hd-ajan-adimlar">
      <summary>Ajanın adımları <span class="hd-mono">${liste.length}${c.izleme ? ` · iz ${kacis(c.izleme)}` : ''}${c.sure_ms != null ? ` · ${kacis(c.sure_ms)} ms` : ''}</span></summary>
      <ol>${liste.map(satir).join('')}</ol>
      ${adres ? `<a class="hd-ajan-gunluk" href="${kacis(adres)}" target="_blank" rel="noopener">Ajan günlüğü (son 50 adım, JSON)</a>` : ''}
    </details>`;
}

// Görevdeki cevap biçimi (soru, cevap, rota, gerekce, hava_verisi) olduğu gibi: jüri sözleşmeyi görebilsin
export const sozlesmeAlanlari = (c) => ({ soru: c.soru, cevap: c.cevap, rota: c.rota, gerekce: c.gerekce, hava_verisi: c.hava_verisi });
function jsonHtml(c) {
  return `<details class="hd-ajan-json">
      <summary>Ham cevap <span class="hd-mono">JSON · soru, cevap, rota, gerekce, hava_verisi</span></summary>
      <pre class="hd-mono">${kacis(JSON.stringify(sozlesmeAlanlari(c), null, 2))}</pre>
      <button type="button" class="hd-ajan-bag" data-ajan="kopyala">Kopyala</button> <span class="hd-ajan-kopya" data-ajan="kopya-not" role="status"></span>
    </details>`;
}

export function cevapHtml(c, y = {}) {
  const ulasamaz = c.niyet === 'rota' && c.sonuc && !c.sonuc.ulasilabilir;
  const t = havaTuru(c);
  return `<article class="hd-ajan-kart n-${kacis(c.niyet)}${ulasamaz ? ' is-ulasamaz' : ''}" aria-label="Ajan cevabı">
      <div class="hd-ajan-kart-ust"><span class="hud-etiket">${kacis(NIYET[c.niyet] || c.niyet)}</span>${havaRozeti(c)}</div>
      <p class="hd-ajan-soru-yank">“${kacis(c.soru)}”</p>
      <div data-ajan="eski"></div>
      <p class="hd-ajan-cevap">${ulasamaz ? `<span class="hd-ajan-damga">${ikon('kapali')}ULAŞILAMAZ</span>` : ''}${kimlikli(ulasamaz ? c.cevap.replace(/^ULAŞILAMAZ:\s*/, '') : c.cevap)}</p>
      ${t === 'son' || t === 'yok' ? `<p class="hd-ajan-hava-uyari h-${t}" role="note">${ikon('riskli')}<span><b>${t === 'son' ? 'Son bilinen hava verisiyle cevaplandı' : 'Hava verisi yok'}</b> — ${kacis(c.hava_verisi)}</span></p>` : ''}
      ${c.niyet === 'anlasilamadi' ? '<p class="hd-ajan-yonlendir">Yukarıdaki örnek sorulardan birini deneyin ya da yer adını ve saati açıkça yazın.</p>' : yollarHtml(c, y)}
      ${c.sonuc?.ulasilamayan?.length ? `<section class="hd-ajan-bolum"><h3 class="hud-etiket">Kopuk köyler</h3><ul class="hd-ajan-cipler">${c.sonuc.ulasilamayan.map((id) => `<li><button type="button" class="hd-ajan-cip y-kapali" data-koy="${kacis(id)}" aria-label="${kacis(y.yerAdi?.(id) || id)} (${kacis(id)}) — haritada göster">${simge('hedef')}${y.yerAdi?.(id) ? `<span>${kacis(y.yerAdi(id))}</span>` : ''}<b class="hd-mono">${kacis(id)}</b></button></li>`).join('')}</ul></section>` : ''}
      ${c.gerekce?.length ? `<section class="hd-ajan-bolum"><h3 class="hud-etiket">Gerekçe</h3><ul class="hd-ajan-gerekce">${c.gerekce.map((g) => `<li>${kimlikli(g)}</li>`).join('')}</ul></section>` : ''}
      ${cozumlemeHtml(c)}
      ${adimlarHtml(c, y.adimlarAdresi)}
      ${jsonHtml(c)}
    </article>`;
}
