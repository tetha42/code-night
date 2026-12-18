// Kış Kalkanı — Saat seçici ve rota paneli: İÇ HTML (Modül 2, ister 2.3 + 2.4)
// Yalnız HTML metni üretir; olaylar ve veri map-saat.js'te.
//   seritHtml        → alt ortadaki zaman şeridi (24 saat, ısı çubukları, oynat)
//   cubuklarHtml     → her saatin kapalı/riskli yol sayısından küçük çubuk
//   rotaPanelHtml    → sol raydaki "Rota · en yakın hastane" bölümü
//   rotaSonucHtml    → hastane, maliyet, yol listesi ya da ULAŞILAMAZ
//   riskDokumHtml    → seçili yol sayfasında skorun parçaları + o saatin havası

import { DURUM_ETIKET, kacis, sayi } from './map-geo.js';
import { ikon, durumHap, ondalik } from './map-cards.js';

// Senaryo günü (hava.json): 15 Ocak 2027
export const GUN_ETIKET = '15 Oca 2027';
const iki = (n) => String(n).padStart(2, '0');

// Şeride özel ince çizgi ikonlar (24×24)
const SIMGE = {
  onceki: '<path d="m14.5 6-6 6 6 6"/>',
  sonraki: '<path d="m9.5 6 6 6-6 6"/>',
  oynat: '<path d="M8 5.5v13l10.5-6.5Z"/>',
  durdur: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
  rota: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h5.5a3.5 3.5 0 0 0 0-7h-3a3.5 3.5 0 0 1 0-7H16"/>',
  ac: '<path d="m6 9 6 6 6-6"/>',
};
export const simge = (ad) =>
  `<svg class="pn-ik" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${SIMGE[ad] || ''}</svg>`;

// ---------------------------------------------------------------------------
// 1) Zaman şeridi: üstte mod düğmesi + okunan saat + düğmeler, altta 24 saatlik iz
//    İz bir "slider": fareyle sürüklenir, dokunulur, ←/→ ile değişir.
// ---------------------------------------------------------------------------
export function seritHtml() {
  const etiketler = [0, 3, 6, 9, 12, 15, 18, 21]
    .map((h) => `<span style="--h:${h}">${iki(h)}</span>`).join('');
  return `<section class="hud hd-saat" aria-label="Saat seçici: yolların hava riskine göre durumu">
    <div class="hd-saat-ust">
      <div class="hd-saat-mod" role="group" aria-label="Harita hangi durumu göstersin">
        <button type="button" data-saat-mod="kayit" aria-pressed="true">Kayıtlı durum</button>
        <button type="button" data-saat-mod="saat" aria-pressed="false">Saatlik risk</button>
      </div>
      <p class="hd-saat-oku" aria-live="polite">
        <span class="hud-etiket" data-saat-alan="gun">${GUN_ETIKET}</span>
        <b class="hd-mono" data-saat-alan="saat">--:--</b>
        <span class="hd-saat-not" data-saat-alan="not"></span>
      </p>
      <div class="hd-saat-dugmeler">
        <button type="button" class="hd-saat-btn" data-saat-adim="-1" aria-label="Önceki saat" title="Önceki saat">${simge('onceki')}</button>
        <button type="button" class="hd-saat-btn is-oynat" data-saat-oynat aria-pressed="false" aria-label="Saatleri oynat" title="Oynat: saat saat ilerler">${simge('oynat')}</button>
        <button type="button" class="hd-saat-btn" data-saat-adim="1" aria-label="Sonraki saat" title="Sonraki saat">${simge('sonraki')}</button>
      </div>
    </div>
    <div class="hd-saat-iz" role="slider" tabindex="0" aria-label="Saat (15 Ocak 2027)"
      aria-valuemin="0" aria-valuemax="23" aria-valuenow="0" aria-valuetext="00:00">
      <div class="hd-saat-cubuklar" data-saat-alan="cubuklar" aria-hidden="true">${cubuklarHtml([])}</div>
      <span class="hd-saat-imlec" aria-hidden="true"></span>
      <div class="hd-saat-etiketler" aria-hidden="true">${etiketler}<i class="hd-saat-simdi" title="Şimdi"></i></div>
    </div>
  </section>`;
}

/**
 * 24 küçük çubuk: o saatte kapalı (alt, kırmızı) ve riskli (üst, turuncu) yol sayısı.
 * Yükseklik en kötü saate göre ölçeklenir: en kötü saat tam boy, sakin saatler kısa.
 * ozetler[h] = { acik, riskli, kapali } ya da yoksa boş (henüz yüklenmedi).
 */
export function cubuklarHtml(ozetler) {
  const enCok = Math.max(1, ...ozetler.filter(Boolean).map((o) => o.riskli + o.kapali));
  return Array.from({ length: 24 }, (_, h) => {
    const o = ozetler[h];
    if (!o) return '<i class="is-bos"></i>';
    const k = ((o.kapali / enCok) * 100).toFixed(1), r = ((o.riskli / enCok) * 100).toFixed(1);
    return `<i style="--k:${k}%;--r:${r}%" title="${iki(h)}:00 · ${o.kapali} kapalı, ${o.riskli} riskli"></i>`;
  }).join('');
}

/**
 * Şeridi duruma göre boyar (DOM): mod düğmeleri, okunan saat, imleç, oynat düğmesi.
 * d = { mod: 'kayit'|'saat', saat, oynuyor, hareketAz }
 */
export function seritBoya(serit, d) {
  const saatli = d.mod === 'saat', et = `${iki(d.saat)}:00`;
  const iz = serit.querySelector('.hd-saat-iz');
  serit.classList.toggle('is-saat', saatli);
  serit.querySelectorAll('[data-saat-mod]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.saatMod === d.mod)));
  serit.querySelector('[data-saat-alan="saat"]').textContent = et;
  iz.style.setProperty('--h', d.saat);
  iz.setAttribute('aria-valuenow', d.saat);
  iz.setAttribute('aria-valuetext', saatli ? et : `${et} (kayıtlı durum gösteriliyor; seçince hava riskine geçer)`);
  serit.querySelector('.hd-saat-simdi').style.setProperty('--h', new Date().getHours());
  const oy = serit.querySelector('[data-saat-oynat]');
  oy.setAttribute('aria-pressed', String(d.oynuyor));
  oy.setAttribute('aria-label', d.oynuyor ? 'Durdur' : 'Saatleri oynat');
  oy.innerHTML = simge(d.oynuyor ? 'durdur' : 'oynat');
  oy.disabled = d.hareketAz; // hareket azaltma açıkken otomatik ilerleme yok
  oy.title = d.hareketAz ? 'Hareket azaltma açık: oynatma kapalı' : (d.oynuyor ? 'Durdur' : 'Oynat: saat saat ilerler');
}

// ---------------------------------------------------------------------------
// 2) Rota paneli (sol ray): köy seç + araç tipi → en yakın hastane
// ---------------------------------------------------------------------------
export function rotaPanelHtml(koyler, secili, arac, acik) {
  const sec = koyler.map((k) => `<option value="${kacis(k.id)}"${k.id === secili ? ' selected' : ''}>${kacis(k.ad)} (${kacis(k.id)})</option>`).join('');
  const aracBtn = (v, ad) => `<button type="button" data-rota-arac="${v}" aria-pressed="${arac === v}">${ad}</button>`;
  return `<button type="button" class="hd-rota-bas" aria-expanded="${!!acik}" aria-controls="hd-rota-govde">
      ${simge('rota')}<span class="hud-etiket" id="hd-rota-bas">Rota · en yakın hastane</span>
      <span class="hd-mono hd-rota-saat" data-rota-alan="saat"></span>${simge('ac')}
    </button>
    <div class="hd-rota-govde" id="hd-rota-govde"${acik ? '' : ' hidden'}>
      <label class="hd-rota-alan"><span class="hud-etiket">Köy</span>
        <select data-rota-kaynak aria-label="Kaynak köy">
          <option value="">Köy seçin…</option>${sec}
        </select>
      </label>
      <div class="hd-segment hd-rota-arac" role="group" aria-label="Araç tipi">
        ${aracBtn('standart', 'Standart')}${aracBtn('4x4', '4×4 · ambulans')}
      </div>
      <p class="hd-rota-kural">${arac === 'standart' ? 'Yalnız açık yollar.' : 'Açık + riskli yollar; riskli yol ×1,5.'}</p>
      <div class="hd-rota-sonuc" data-rota-alan="sonuc" aria-live="polite"></div>
    </div>`;
}

/**
 * Rota sonucu. d = { durum: 'bos'|'yukleniyor'|'hata'|'tamam', sonuc, mesaj, saat, arac, adlar }
 * adlar: yerleşim id → ad (adım satırlarında uç adları için)
 */
export function rotaSonucHtml(d) {
  if (!d || d.durum === 'bos') return '<p class="hd-rota-ipucu">Köy seçin: o saatin yol durumuna göre en yakın hastane ve güzergâh haritada gösterilir.</p>';
  if (d.durum === 'yukleniyor') return '<p class="hd-rota-ipucu">Hesaplanıyor…</p>';
  if (d.durum === 'hata') return `<p class="hd-rota-ipucu is-hata">Rota alınamadı: ${kacis(d.mesaj)}</p>`;
  const r = d.sonuc;
  if (!r.ulasilabilir) {
    const diger = d.arac === 'standart'
      ? '<button type="button" class="hd-rota-dene" data-rota-arac="4x4">4×4 ile dene</button>' : '';
    return `<div class="hd-rota-yok" role="alert">
        <b>ULAŞILAMAZ</b>
        <span>${kacis(d.kaynakAd)} · ${d.saat} · ${d.arac === 'standart' ? 'standart araç' : '4×4'}: hiçbir hastaneye geçilebilir yol yok.</span>
        ${r.engelleyen?.length ? `<span class="hd-rota-engel">Önünü kesen yollar: ${r.engelleyen.map((id) => `<button type="button" class="hd-mono" data-yol="${kacis(id)}">${kacis(id)}</button>`).join(' ')}</span>` : ''}
        ${diger}
      </div>`;
  }
  const adimlar = r.adimlar.map((a, i) => `<li>
      <button type="button" class="hd-rota-adim y-${kacis(a.durum)}" data-yol="${kacis(a.yol)}" aria-label="${i + 1}. ${kacis(a.yol)}, ${kacis(a.nereyeAd)} yönüne, ${sayi(a.uzunluk_km)} km, ${kacis(DURUM_ETIKET[a.durum] || a.durum)}">
        <span class="hd-yol-ik">${ikon(a.durum)}</span>
        <b class="hd-mono">${kacis(a.yol)}</b>
        <span class="hd-rota-uc">${kacis(a.neredenAd)} → ${kacis(a.nereyeAd)}</span>
        <span class="hd-mono hd-rota-km">${sayi(a.uzunluk_km)}${a.durum === 'riskli' ? '<small>×1,5</small>' : ''}</span>
      </button></li>`).join('');
  return `<div class="hd-rota-hedef">
      <span class="hd-rota-h" aria-hidden="true">H</span>
      <span class="hd-rota-ad"><span class="hud-etiket">En yakın hastane</span><b>${kacis(r.hedef.ad)}</b></span>
      <span class="hd-rota-maliyet"><span class="hud-etiket">Maliyet</span><b class="hd-mono">${maliyetYaz(r.maliyet)}</b></span>
    </div>
    <p class="hd-rota-ozet hd-mono">${r.toplam_km != null ? `${maliyetYaz(r.toplam_km)} km · ` : ''}${r.yollar.length} yol · ${d.saat}</p>
    <ol class="hd-rota-adimlar" aria-label="Güzergâh (köyden hastaneye)">${adimlar}</ol>
    <button type="button" class="hd-rota-temizle" data-rota-temizle>Rotayı kaldır</button>`;
}

/**
 * Rota adımlarını ekrana hazırlar: sunucu "adimlar" verdiyse onları, vermediyse
 * yol id'lerinden köyden hastaneye uç uca yürüyerek kurar.
 *   kenarlar: o saatin grafı (durum = etkin durum) · adlar: yerleşim id → ad
 */
export function rotaAdimlari(r, kaynak, kenarlar, adlar) {
  if (!r.ulasilabilir) return [];
  const yolMap = new Map(kenarlar.map((e) => [String(e.id), e]));
  let d = kaynak;
  return r.yollar.map((id, i) => {
    const e = yolMap.get(id) || {};
    const hazir = r.adimlar[i] || {};
    const nereden = hazir.nereden || d;
    const nereye = hazir.nereye || (e.baslangic === nereden ? e.bitis : e.baslangic);
    d = nereye;
    return {
      yol: id, nereden, nereye, neredenAd: adlar[nereden] || nereden, nereyeAd: adlar[nereye] || nereye,
      durum: hazir.durum || e.durum, uzunluk_km: hazir.uzunluk_km ?? e.uzunluk_km,
    };
  });
}

// 17 → "17", 16.5 → "16,5"
const maliyetYaz = (v) => (Number.isInteger(Number(v)) ? sayi(v) : ondalik(v, 1));

// ---------------------------------------------------------------------------
// 3) Seçili yol sayfası (saatlik risk modunda): skorun parçaları + hava
//    e.saatRisk = { saat, skor, bilesenler, hesaplanan_durum, manuel_durum, durum, hava }
// ---------------------------------------------------------------------------
const PARCALAR = [['tip', 'Tip'], ['kar', 'Kar'], ['ruzgar', 'Rüzgâr'], ['rakim', 'Rakım'], ['buzlanma', 'Buzlanma'],
  ['gece', 'Gece'], ['camur', 'Çamur']]; // gece + çamur: S4 Valilik kararı

export function riskDokumHtml(e) {
  const r = e?.saatRisk;
  if (!r) return '';
  const b = r.bilesenler || {};
  const parca = ([k, ad]) => {
    const p = Number(b[k]) || 0;
    return `<div class="${p ? '' : 'is-sifir'}"><dt>${ad}</dt><dd class="hd-mono">+${p}</dd></div>`;
  };
  const formul = PARCALAR.map(([k, ad]) => `${ad.toLocaleLowerCase('tr')} +${Number(b[k]) || 0}`).join(' + ');
  return `<div class="hd-risk" aria-label="Saat ${kacis(r.saat)} hava riski: ${formul} = ${r.skor}, ${kacis(DURUM_ETIKET[r.hesaplanan_durum])}">
      <div class="hd-risk-bas">
        <span class="hud-etiket">Saat ${kacis(r.saat)} · hava riski</span>
        <span class="hd-risk-skor">Skor <b class="hd-mono">${r.skor}</b> → ${durumHap(r.hesaplanan_durum)}</span>
      </div>
      <dl class="hd-risk-parca">${PARCALAR.map(parca).join('')}<div class="hd-risk-top"><dt>Toplam</dt><dd class="hd-mono">= ${r.skor}</dd></div></dl>
      ${havaHtml(r.hava, e.hava_bolgesi)}
      ${elleHtml(r)}
    </div>`;
}

// "Hizan · kar 42 cm · rüzgâr 55 km/s · −12 °C"
function havaHtml(h, bolge) {
  if (!h) return `<p class="hd-risk-hava">${kacis(bolge)} · bu saat için hava verisi yok</p>`;
  const derece = (c) => `${Number(c) < 0 ? '−' : ''}${Math.abs(Number(c))} °C`;
  const kalem = [];
  if (h.kar_cm != null) kalem.push(`kar <b class="hd-mono">${sayi(h.kar_cm)}</b> cm`);
  if (h.ruzgar_kmh != null) kalem.push(`rüzgâr <b class="hd-mono">${sayi(h.ruzgar_kmh)}</b> km/s`);
  if (h.sicaklik_c != null) kalem.push(`<b class="hd-mono">${derece(h.sicaklik_c)}</b>`);
  return `<p class="hd-risk-hava"><span class="hud-etiket">${kacis(bolge)}</span> ${kalem.join('<i aria-hidden="true">·</i>')}</p>`;
}

// Elle durum hava sonucunu değiştirdiyse açıkça söyle
function elleHtml(r) {
  if (!r.manuel_durum || r.durum === r.hesaplanan_durum) return '';
  const ne = r.manuel_durum === 'kapali' ? 'Elle kapatıldı' : 'Elle riskli işaretlendi';
  return `<p class="hd-risk-elle">${ikon(r.durum)}<span><b>${ne}</b> — hava skoru ${r.skor} (${kacis(DURUM_ETIKET[r.hesaplanan_durum])}), yol <b>${kacis(DURUM_ETIKET[r.durum])}</b> sayılır.</span></p>`;
}

// ---------------------------------------------------------------------------
// 4) Lejant: saatlik risk puan tablosu (görevdeki resmî kural)
// ---------------------------------------------------------------------------
const KURALLAR = [
  ['Yol tipi', 'asfalt / stabilize / toprak', '0 / 1 / 2'],
  ['Kar', '10–29 / 30–49 / 50+ cm', '+1 / +2 / +3'],
  ['Rüzgâr', '40–59 / 60+ km/s', '+1 / +2'],
  ['Rakım', 'en yüksek nokta ≥ 1800 m', '+1'],
  ['Buzlanma', 'sıcaklık ≤ −10 °C', '+1'],
  ['Gece', '22:00–06:00 (06 hariç) ve rakım ≥ 1800 m', '+1'],
  ['Çamur', 'toprak yol ve sıcaklık > 0 °C', '+1'],
];
export function kuralTablosuHtml() {
  const satir = ([ad, kosul, puan]) => `<tr><th scope="row">${ad}</th><td>${kosul}</td><td class="hd-mono">${puan}</td></tr>`;
  return `<div class="hd-kural">
      <p class="hud-etiket">Saatlik risk puanı</p>
      <table><tbody>${KURALLAR.map(satir).join('')}</tbody></table>
      <p class="hd-kural-sonuc"><span class="h-acik">0–2 açık</span> · <span class="h-riskli">3–4 riskli</span> · <span class="h-kapali">5+ kapalı</span></p>
      <p class="hd-kural-not">Elle kapatılan yol hep kapalı; elle riskli işaretlenen en az riskli sayılır.</p>
    </div>`;
}

// ---------------------------------------------------------------------------
// 5) Sol ray başlığı ve ulaşım satırı için kısa metinler (map-panels.js kullanır)
// ---------------------------------------------------------------------------
/** graph.saat varsa "Saat 07:00 · hava riski", yoksa "Kayıtlı durum" */
export const rayBasligi = (graph) => (graph?.saat ? `Saat ${graph.saat.etiket} · hava riski` : 'Kayıtlı durum');

/** Okunan saatin altındaki kısa not: o saatte kaç yol kapalı/riskli */
export function saatNotu(ozet) {
  if (!ozet) return 'hesaplanıyor…';
  return `${ozet.kapali} kapalı · ${ozet.riskli} riskli`;
}
