// Kış Kalkanı — Harita göstergesi (HUD): panellerin İÇ HTML'i
// Sol ray: durum bölmeleri (süzgeç) → ulaşılabilirlik ibresi → yol listesi.
// Sağ: uyarı satırları. Alt orta: seçili yolun "hedef" sayfası (+ kapanma etkisi).
// Hepsi grafın gerçek verisinden üretilir; uydurma sayı yok. Yalnız HTML metni döner.

import {
  DURUMLAR, DURUM_ETIKET, TIP_ETIKET, kacis, sayi, hastaneErisimi, yolCizgisi, sematikMi,
} from './map-geo.js';
import { riskDokumHtml } from './map-saat-html.js'; // saatlik modda seçili yolun skor dökümü

// ---------------------------------------------------------------------------
// İkonlar: 24×24 ince çizgi SVG (renk yazı renginden gelir)
// ---------------------------------------------------------------------------
const IKON = {
  katman: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12.5 9 5 9-5"/>',
  lejant: '<path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20"/><circle cx="5" cy="6.5" r="1.2"/><circle cx="5" cy="12" r="1.2"/><circle cx="5" cy="17.5" r="1.2"/>',
  arti: '<path d="M12 5v14M5 12h14"/>',
  eksi: '<path d="M5 12h14"/>',
  sigdir: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><circle cx="12" cy="12" r="2"/>',
  kuzey: '<path d="m12 3 4 9h-8l4-9Z"/><path d="m8 12 4 9 4-9" opacity=".45"/>',
  egim: '<path d="M3 18 7.5 8h9L21 18H3Z"/><path d="M8.6 13h6.8"/>',
  ok: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  sag: '<path d="m9 6 6 6-6 6"/>',
  kapat: '<path d="M6 6l12 12M18 6 6 18"/>',
  acik: '<circle cx="12" cy="12" r="8"/><path d="m8.5 12.2 2.4 2.4 4.6-4.8"/>',
  riskli: '<path d="M12 4.2 3 19.5h18L12 4.2Z"/><path d="M12 10v4.2M12 16.9v.2"/>',
  kapali: '<circle cx="12" cy="12" r="8"/><path d="M8 12h8"/>',
};
export const ikon = (ad) =>
  `<svg class="pn-ik" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${IKON[ad] || ''}</svg>`;

// Ondalık virgüllü sayı (tr-TR): 92,1
export const ondalik = (v, n = 1) =>
  Number(v).toLocaleString('tr-TR', { minimumFractionDigits: n, maximumFractionDigits: n });
const km = (v) => sayi(Math.round(Number(v) || 0));
const uclar = (e) => `${kacis(e.baslangic_ad || e.baslangic)} – ${kacis(e.bitis_ad || e.bitis)}`;
// Sıralama: önce kapalı, sonra riskli, sonra açık; aynı durumda yol koduna göre
const SIRA = { kapali: 0, riskli: 1, acik: 2 };
const sirala = (liste) => [...liste].sort((p, q) => (SIRA[p.durum] ?? 3) - (SIRA[q.durum] ?? 3)
  || String(p.id).localeCompare(String(q.id), 'tr'));

/** Durum rozeti: şekil (ikon) + yazı + renk — renk tek başına anlam taşımaz */
export const durumHap = (d) =>
  `<span class="hd-hap h-${kacis(d)}">${ikon(d)}${kacis(DURUM_ETIKET[d] || d)}</span>`;

// ---------------------------------------------------------------------------
// 1) Durum bölmeleri: tek satır, üç bölme = süzgeç düğmeleri (aria-pressed)
//    Büyük ince sayı (yol adedi) + ad + km. data-hedef: açılışta sayı sayarak gelir.
// ---------------------------------------------------------------------------
export function durumBolmeleriHtml(say, oz, filtre) {
  return DURUMLAR.map((d) => `<button type="button" class="hd-bolme b-${d}" data-filtre="${d}" aria-pressed="${filtre[d] !== false}"
      aria-label="${DURUM_ETIKET[d]}: ${say[d]} yol, ${km(oz[d])} km. Haritada göster ya da gizle">
      <span class="hd-bolme-ad">${ikon(d)}${DURUM_ETIKET[d]}</span>
      <span class="hd-bolme-sayi" data-hedef="${say[d]}">${say[d]}</span>
      <span class="hd-bolme-km">${km(oz[d])} km</span>
    </button>`).join('');
}

// ---------------------------------------------------------------------------
// 2) Ulaşılabilirlik ibresi: 270° yay, açık km payı
//    Yay parçaları km payına göre: açık (buz mavisinden yeşile), riskli, kapalı.
// ---------------------------------------------------------------------------
const R = 80, CEVRE = 2 * Math.PI * R, YAY = CEVRE * 0.75; // yay = çemberin 3/4'ü

function ibreSvg(oz) {
  const top = oz.toplam || 1;
  let bas = 0;
  const parca = DURUMLAR.map((d) => {
    const uzun = (oz[d] / top) * YAY;
    if (uzun <= 0) return '';
    const bosluk = bas > 0 ? 2.5 : 0; // parçalar arası ince boşluk
    const c = `<circle class="ib-${d}" cx="100" cy="100" r="${R}"
      stroke-dasharray="${Math.max(0, uzun - bosluk).toFixed(2)} ${CEVRE.toFixed(2)}" stroke-dashoffset="${(-(bas + bosluk)).toFixed(2)}"/>`;
    bas += uzun;
    return c;
  }).join('');
  // Kadran çizgileri: her %10'da bir; %0, %50, %100 uzun
  const cizgi = Array.from({ length: 11 }, (_, i) => {
    const a = ((135 + i * 27) * Math.PI) / 180, ic = i % 5 ? 90 : 88, dis = 94;
    const p = (r) => `${(100 + r * Math.cos(a)).toFixed(1)} ${(100 + r * Math.sin(a)).toFixed(1)}`;
    return `M${p(ic)}L${p(dis)}`;
  }).join('');
  return `<svg class="hd-ibre-svg" viewBox="0 0 200 172" aria-hidden="true" focusable="false">
    <defs><linearGradient id="hd-ibre-renk" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" style="stop-color: var(--hud-accent, #6fe3ff)"/><stop offset="1" style="stop-color: var(--c-acik, #3ddc84)"/></linearGradient></defs>
    <path class="ib-kadran" d="${cizgi}"/>
    <g transform="rotate(135 100 100)">
      <circle class="ib-iz" cx="100" cy="100" r="${R}" stroke-dasharray="${YAY.toFixed(2)} ${CEVRE.toFixed(2)}"/>${parca}
    </g>
  </svg>`;
}

/** Ulaşılabilirlik bölümü: ibre + "444 / 482 km açık" + köylerin hastane erişimi
 *  Erişim varsayımı 4×4 (ambulans): açık + riskli yollar geçilir, kapalı geçilmez. */
export function ibreHtml(oz, er, saatli = false) {
  const yuzde = oz.acikOran * 100;
  const [tam, kesir] = ondalik(yuzde).split(',');
  const n = er.koyler.length, ulasan = n - er.kopuk.length;
  const kopuk = er.kopuk.length
    ? `<ul class="hd-kopuk" aria-label="Hastaneye yolu kesilen köyler">${er.kopuk.map((k) =>
      `<li><a href="#/yerlesim/${encodeURIComponent(k.id)}">${ikon('kapali')}${kacis(k.ad)}</a></li>`).join('')}</ul>`
    : '';
  const etiket = `Açık yol payı yüzde ${ondalik(yuzde)}: ${km(oz.acik)} / ${km(oz.toplam)} km açık, `
    + `riskli ${km(oz.riskli)} km, kapalı ${km(oz.kapali)} km`;
  return `<h3 class="hud-etiket" id="hd-ibre-bas">Ulaşılabilirlik</h3>
    <div class="hd-ibre" role="img" aria-label="${etiket}">
      ${ibreSvg(oz)}
      <div class="hd-ibre-orta" aria-hidden="true">
        <span class="hd-ibre-sayi"><span data-hedef="${tam}">${tam}</span><span class="hd-kesir"><span class="hd-virgul">,</span>${kesir}</span><small>%</small></span>
        <span class="hd-ibre-alt">açık yol</span>
      </div>
    </div>
    <p class="hd-satir"><b class="hd-mono">${km(oz.acik)}</b><span class="hd-mono"> / ${km(oz.toplam)} km</span> açık</p>
    <p class="hd-satir hd-erisim ${er.kopuk.length ? 'is-kopuk' : ''}">${ikon(er.kopuk.length ? 'kapali' : 'acik')}
      <span><b class="hd-mono">${ulasan}/${n}</b> köy hastaneye ulaşıyor<small class="hd-varsayim">${saatli ? 'bu saatte · ' : ''}4×4 · açık + riskli yol</small></span></p>${kopuk}`;
}

// ---------------------------------------------------------------------------
// 3) Yol listesi: tip süzgeci (bölmeli düğme) + satırlar
// ---------------------------------------------------------------------------
export function tipBolmeleriHtml(kenarlar, tip) {
  const say = {};
  for (const e of kenarlar) say[e.tip] = (say[e.tip] || 0) + 1;
  const btn = (t, ad, n) => `<button type="button" data-tip="${t}" aria-pressed="${(tip || '') === t}"
      aria-label="${ad}: ${n} yol${t ? ', yalnız bu tipi göster' : ', tüm tipleri göster'}">${ad}</button>`;
  return btn('', 'Tümü', kenarlar.length)
    + Object.keys(TIP_ETIKET).filter((t) => say[t]).map((t) => btn(t, TIP_ETIKET[t], say[t])).join('');
}

/**
 * Yolun gerçek güzergâhından küçük çizim (SVG). [enlem, boylam] noktaları
 * kutuya sığdırılır (boylam cos(enlem) ile düzeltilir, oran korunur, kuzey yukarıda).
 */
export function miniSekil(e, a, b, W = 44, H = 28) {
  if (!a || !b) return '';
  const pts = yolCizgisi(e, a, b);
  const k = Math.cos((pts[0][0] * Math.PI) / 180);
  const xs = pts.map((p) => p[1] * k), ys = pts.map((p) => -p[0]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const gw = Math.max(...xs) - x0 || 1e-6, gh = Math.max(...ys) - y0 || 1e-6;
  const pay = 4, olcek = Math.min((W - 2 * pay) / gw, (H - 2 * pay) / gh);
  const ox = (W - gw * olcek) / 2, oy = (H - gh * olcek) / 2;
  const P = xs.map((v, i) => [ox + (v - x0) * olcek, oy + (ys[i] - y0) * olcek]);
  const yol = P.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const uc = (p) => `<circle class="sk-uc" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="1.6"/>`;
  return `<svg class="hd-sekil" viewBox="0 0 ${W} ${H}" aria-hidden="true" focusable="false">
    <polyline class="sk-yol sk-${kacis(e.durum)}" points="${yol}"/>${uc(P[0])}${uc(P[P.length - 1])}
  </svg>`;
}

/** Satırlar: önce kapalı → riskli → açık. Süzgeç (durum/tip) satırları da gizler (map-panels.js) */
export function yolListesiHtml(kenarlar, byNode, secili) {
  return sirala(kenarlar).map((e) => `<li data-durum="${kacis(e.durum)}" data-tip-ad="${kacis(e.tip)}">
      <button type="button" class="hd-yol y-${kacis(e.durum)}" data-yol="${kacis(e.id)}" aria-current="${e.id === secili}"
        aria-label="${kacis(e.id)}: ${uclar(e)}, ${sayi(e.uzunluk_km)} km, ${DURUM_ETIKET[e.durum] || kacis(e.durum)}. Haritada göster">
        <span class="hd-yol-ik">${ikon(e.durum)}</span>
        <span class="hd-yol-metin"><span class="hd-yol-ust"><b class="hd-mono">${kacis(e.id)}</b><span class="hd-yol-uc">${uclar(e)}</span></span>
          <span class="hd-yol-alt hd-mono">${sayi(e.uzunluk_km)} km · ${kacis(TIP_ETIKET[e.tip] || e.tip)}</span></span>
        ${miniSekil(e, byNode[e.baslangic], byNode[e.bitis])}
      </button>
    </li>`).join('');
}

// ---------------------------------------------------------------------------
// 4) Sağ: uyarılar (riskli + kapalı yollar). Boşsa tek bir "Uyarı yok" çipi.
// ---------------------------------------------------------------------------
export function uyariListesi(kenarlar) {
  return sirala((kenarlar || []).filter((e) => e.durum === 'kapali' || e.durum === 'riskli'));
}

export function uyarilarHtml(kenarlar, secili) {
  const liste = uyariListesi(kenarlar);
  if (!liste.length) return '';
  return `<ul class="hd-uyari-liste">${liste.map((e) => `<li><button type="button" class="hd-uyari u-${e.durum}" data-yol="${kacis(e.id)}" aria-current="${e.id === secili}"
      aria-label="${kacis(e.id)} ${DURUM_ETIKET[e.durum]}: ${uclar(e)}, ${sayi(e.uzunluk_km)} km. Haritada göster">
      <span class="hd-yol-ik">${ikon(e.durum)}</span>
      <span class="hd-yol-metin"><span class="hd-yol-ust"><b class="hd-mono">${kacis(e.id)}</b><span class="hd-uyari-durum">${DURUM_ETIKET[e.durum]}</span></span>
        <span class="hd-yol-alt">${uclar(e)}</span></span>
      <span class="hd-uyari-km hd-mono">${sayi(e.uzunluk_km)}<small> km</small></span>
    </button></li>`).join('')}</ul>`;
}

// ---------------------------------------------------------------------------
// 5) Alt orta: seçili yolun hedef sayfası (düğmeler map.js'te dinlenir)
// ---------------------------------------------------------------------------
export function roadInfoHtml(e, dialogVar, graph) {
  if (!e) return '';
  const olcu = (ad, deger) => `<div><dt>${ad}</dt><dd class="hd-mono">${deger}</dd></div>`;
  return `<span class="hd-tutamak" aria-hidden="true"></span>
    <div class="hd-hedef-ust">
      <h3 class="hud-etiket" id="hd-hedef-bas">Seçili yol</h3>${durumHap(e.durum)}
    </div>
    <div class="hd-kimlik">
      <b class="hd-id hd-mono">${kacis(e.id)}</b>
      <span class="hd-uclar">${kacis(e.baslangic_ad || e.baslangic)}<i aria-label="ile"></i>${kacis(e.bitis_ad || e.bitis)}</span>
    </div>
    <dl class="hd-olcu">
      ${olcu('Uzunluk', `${sayi(e.uzunluk_km)} km`)}${olcu('Tip', kacis(TIP_ETIKET[e.tip] || e.tip))}
      ${olcu('En yüksek', `${sayi(e.en_yuksek_rakim_m)} m`)}${olcu('Hava bölgesi', kacis(e.hava_bolgesi))}
    </dl>
    ${sematikMi(e.id) ? '<p class="map-hint">Güzergâh şematik: haritadaki yay gerçek yolu göstermez, yalnız iki ucu bağlar.</p>' : ''}
    ${riskDokumHtml(e)}
    ${etkiHtml(graph, e)}
    <div class="map-actions">
      <button type="button" class="is-ana" data-eylem="durum" ${dialogVar ? '' : 'disabled title="Durum penceresi kullanılamıyor"'}>Durumu değiştir</button>
      <button type="button" data-eylem="detay">Detay${ikon('ok')}</button>
      <button type="button" class="is-sessiz" data-eylem="kapat">Kapat</button>
    </div>`;
}

/**
 * "Bu yol kapanırsa ne olur?" — hastaneErisimi (BFS) yolun durumu değiştirilerek
 * yeniden çalıştırılır. Açık/riskli yol: kapanırsa hastaneden kopacak köyler.
 * Kapalı yol: açılırsa hastaneye yeniden bağlanacak köyler.
 */
export function kapanmaEtkisi(graph, id) {
  const { dugumler = [], kenarlar = [] } = graph || {};
  const e = kenarlar.find((k) => k.id === id);
  if (!e) return null;
  const once = new Set(hastaneErisimi(dugumler, kenarlar).kopuk.map((n) => n.id));
  const yeniDurum = e.durum === 'kapali' ? 'acik' : 'kapali';
  const sonra = hastaneErisimi(dugumler, kenarlar.map((k) => (k.id === id ? { ...k, durum: yeniDurum } : k))).kopuk;
  const sonraSet = new Set(sonra.map((n) => n.id));
  return e.durum === 'kapali'
    ? { acilirsa: true, koyler: dugumler.filter((n) => once.has(n.id) && !sonraSet.has(n.id)) }
    : { acilirsa: false, koyler: sonra.filter((n) => !once.has(n.id)) };
}

function etkiHtml(graph, e) {
  const etki = kapanmaEtkisi(graph, e.id);
  if (!etki) return '';
  const adlar = etki.koyler.map((n) => kacis(n.ad)).join(', ');
  const metin = etki.acilirsa
    ? (etki.koyler.length ? `Açılırsa <b>${etki.koyler.length} köy</b> hastaneye yeniden bağlanır: ${adlar}` : 'Açılması hiçbir köyün hastane erişimini değiştirmez.')
    : (etki.koyler.length ? `Kapanırsa <b>${etki.koyler.length} köy</b> hastaneden kopar: ${adlar}` : 'Kapanırsa hiçbir köy hastaneden kopmaz — başka yol var.');
  return `<p class="pn-etki ${etki.koyler.length ? 'is-onemli' : ''}">${ikon(etki.koyler.length ? 'riskli' : 'acik')}<span>${metin}</span></p>`;
}

// ---------------------------------------------------------------------------
// 6) Alt orta (seçim yokken): son değişiklik şeridi → #/gecmis
// ---------------------------------------------------------------------------
const zaman = (iso) => {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? '—'
    : t.toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

/** liste: getAllHistory() sonucu (en yeni üstte); null = yükleniyor; Error = alınamadı */
export function gecmisHtml(liste) {
  const bas = '<span class="hud-etiket">Son değişiklik</span>';
  if (liste == null) return `<p class="hd-serit is-sessiz">${bas}<span class="hd-serit-not">Yükleniyor…</span></p>`;
  if (liste instanceof Error) return `<p class="hd-serit is-sessiz">${bas}<span class="hd-serit-not">Geçmiş alınamadı: ${kacis(liste.message)}</span></p>`;
  if (!liste.length) {
    return `<p class="hd-serit is-sessiz">${bas}<span class="hd-serit-not">Henüz değişiklik yok — bir yola dokunup durumunu güncelleyin.</span></p>`;
  }
  const g = liste[0];
  return `<a class="hd-serit" href="#/gecmis" aria-label="Son değişiklik: ${kacis(g.yol_id)}, ${kacis(g.kim)}, ${zaman(g.ne_zaman)}, ${kacis(DURUM_ETIKET[g.eski_durum] || g.eski_durum)} → ${kacis(DURUM_ETIKET[g.yeni_durum] || g.yeni_durum)}. Tüm geçmiş (${liste.length} kayıt)">
    ${bas}<b class="hd-mono">${kacis(g.yol_id)}</b>
    <span class="hd-serit-kim">${kacis(g.kim)}</span>
    <time class="hd-mono" datetime="${kacis(g.ne_zaman)}">${zaman(g.ne_zaman)}</time>
    <span class="hd-degisim">${durumHap(g.eski_durum)}<span aria-hidden="true">→</span>${durumHap(g.yeni_durum)}</span>
    <span class="hd-serit-say hd-mono">${liste.length} kayıt</span>${ikon('sag')}
  </a>`;
}
