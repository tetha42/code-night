// Kış Kalkanı — Harita göstergesi (HUD): haritanın üstünde yüzen cam paneller
// Hepsi GERÇEK veriden hesaplanır (ctx.api): uydurma sayı yok.
//   Sol ray:   ağ durumu (durum bölmeleri, ulaşılabilirlik ibresi, yol listesi)
//   Sol üst:   başlık · Sağ üst: uyarılar · Sağ kenar: yuvarlak denetim düğmeleri
//   Alt orta:  seçili yolun hedef sayfası ya da "son değişiklik" şeridi
// Bu dosya: iskelet, panelleri doldurma, açılış animasyonu, panel düğmelerini dinleme.
// Panellerin iç HTML'i → map-cards.js

import {
  DURUMLAR, DURUM_ETIKET, DURUM_RENK, DURUM_DESEN, TIP_ETIKET, TIP_KALINLIK,
  sayi, countByStatus, kmOzeti, hastaneErisimi, geometriYukle,
} from './map-geo.js';
import {
  ikon, durumBolmeleriHtml, ibreHtml, tipBolmeleriHtml, yolListesiHtml, uyarilarHtml, gecmisHtml,
} from './map-cards.js';

export { ikon, roadInfoHtml } from './map-cards.js';
import { rayBasligi } from './map-saat-html.js';

// ---------------------------------------------------------------------------
// İskelet: harita sahnesi + yüzen paneller (içleri sonra doldurulur)
// ---------------------------------------------------------------------------
const tur = (veri, etiket, ad, ek = '') =>
  `<button type="button" class="hd-tur" ${veri} aria-label="${etiket}" title="${etiket}" ${ek}>${ikon(ad)}</button>`;
const ZEMINLER = [['arazi', 'Arazi'], ['uydu', 'Uydu'], ['sade', 'Sade']];

export function iskeletHtml(mod = 'harita') {
  const zemin = ([z, ad]) => `<button type="button" class="hd-menu-sec" data-zemin="${z}" aria-pressed="false">${ad}</button>`;
  return `<section class="map-view is-acilis${mod === 'sema' ? ' is-sema' : ''}">
    <div class="map-stage">
      <div class="map-canvas">
        <div class="map-status">Harita yükleniyor…</div>
        <div class="map-lf" hidden></div>
        <div class="map-tooltip" role="tooltip" hidden></div>
      </div>
      <div class="hd-doku" aria-hidden="true"></div>
      <p class="map-notice" role="status" hidden></p>
      <div class="hd-araclar" role="group" aria-label="Harita denetimleri">
        <div class="hd-grup">${tur('data-zoom="in"', 'Yakınlaştır', 'arti')}${tur('data-zoom="out"', 'Uzaklaştır', 'eksi')}</div>
        <div class="hd-grup">${tur('data-zoom="reset"', 'Tüm ağı sığdır', 'sigdir')}${tur('data-arac="kuzey" hidden', 'Kuzeyi yukarı al', 'kuzey')}${tur('data-arac="egim" hidden', 'Eğimi değiştir (3B)', 'egim')}</div>
        <div class="hd-grup">
          ${tur('data-ac="katman" aria-expanded="false" aria-controls="pn-katman"', 'Harita katmanı', 'katman')}
          ${tur('data-ac="lejant" aria-expanded="false" aria-controls="pn-lejant"', 'Lejant', 'lejant')}
        </div>
        <div class="hud hd-menu" id="pn-katman" role="group" aria-label="Harita katmanı" hidden>
          <h3 class="hud-etiket">Katman</h3>${ZEMINLER.map(zemin).join('')}
          <button type="button" class="hd-menu-sec" data-mod="sema" aria-pressed="${mod === 'sema'}">Şema</button>
        </div>
        <div class="hud hd-menu map-legend" id="pn-lejant" hidden><h3 class="hud-etiket">Lejant</h3>${legendHtml()}</div>
      </div>
      <p class="hd-konum hd-mono" aria-hidden="true" hidden></p>
    </div>
    <header class="pn-baslik">
      <p class="hud-etiket" data-alan="altbaslik">Bitlis</p>
      <h2 class="map-title">Yol Durumu</h2>
    </header>
    <aside class="hd-ray pn-sol" aria-label="Ağ durumu">
      <section class="hud hd-blok hd-durum" aria-labelledby="hd-durum-bas">
      <div class="hd-ray-bas">
        <h2 class="hud-etiket" id="hd-durum-bas">Kayıtlı durum</h2>
        <span class="hd-canli" title="Verinin alındığı saat"><i aria-hidden="true"></i><span class="hd-mono" data-alan="saat">—</span></span>
      </div>
      <div class="hd-bolmeler" role="group" aria-label="Yolları duruma göre göster/gizle" data-alan="durumlar"></div>
      </section>
      <section class="hud hd-blok hd-ulasim" aria-labelledby="hd-ibre-bas" data-alan="kpi"></section>
      <section class="hud hd-blok hd-yollar" aria-labelledby="hd-yollar-bas">
        <div class="hd-yollar-bas">
          <h3 class="hud-etiket" id="hd-yollar-bas">Yollar</h3><span class="hd-mono hd-say" data-alan="yolSay"></span>
        </div>
        <div class="hd-segment" role="group" aria-label="Yol tipine göre süz" data-alan="tipler"></div>
        <ul class="hd-yol-liste" aria-label="Yollar (önce kapalı ve riskli)" data-alan="kartlar"></ul>
      </section>
    </aside>
    <section class="hud hd-uyarilar pn-uyarilar" aria-labelledby="pn-uyari-bas" style="--sira:2">
      <div class="hd-uyari-bas">
        <h3 class="hud-etiket" id="pn-uyari-bas">Uyarılar</h3><span class="hd-mono hd-say" data-alan="uyariSay">0</span>
        <span class="hd-uyari-yok">Uyarı yok</span>
      </div>
      <div data-alan="uyarilar"></div>
    </section>
    <section class="hud map-side" aria-labelledby="hd-hedef-bas"><div class="map-info" aria-live="polite"></div></section>
    <section class="hud pn-gecmis" aria-label="Son değişiklik" data-alan="gecmis" style="--sira:3"></section>
  </section>`;
}

// ---------------------------------------------------------------------------
// Lejant (açılır kutu): durum = renk + çizgi deseni, tip = kalınlık
// ---------------------------------------------------------------------------
function lejantCizgi(durum, tip = 'stabilize') {
  return `<svg width="40" height="12" aria-hidden="true"><line x1="3" y1="6" x2="37" y2="6" class="road-line lg-${durum || 'tip'}" stroke="${DURUM_RENK[durum] || '#8fa3ad'}" stroke-width="${TIP_KALINLIK[tip]}" stroke-dasharray="${DURUM_DESEN[durum] || ''}" stroke-linecap="round"/></svg>`;
}

export function legendHtml() {
  return `<ul>${DURUMLAR.map((d) => `<li>${lejantCizgi(d)} ${DURUM_ETIKET[d]} <span class="hd-mono map-muted" data-sayac="${d}">0</span></li>`).join('')}</ul>
    <ul>${Object.keys(TIP_KALINLIK).map((t) => `<li>${lejantCizgi('', t)} ${TIP_ETIKET[t]}</li>`).join('')}</ul>
    <ul>
      <li><span class="lg-isaret"><span class="hd-lg-h">H</span></span> İlçe merkezi (hastane)</li>
      <li><span class="lg-isaret"><span class="hd-lg-koy"></span></span> Köy</li>
    </ul>
    <p class="map-muted map-hint">Yerleşime dokun → detay. Yola dokun → bilgi ve durum değiştirme.</p>`;
}

// ---------------------------------------------------------------------------
// Panelleri doldurma: hepsi aynı graftan hesaplanır (durum değişince yeniden)
// Dönen: hastaneye ulaşamayan köylerin id'leri (harita motoru vurgulayabilsin)
// ---------------------------------------------------------------------------
const alan = (kok, ad) => kok.querySelector(`[data-alan="${ad}"]`);

export function panelleriDoldur(kok, graph, filtre, secili) {
  const { dugumler = [], kenarlar = [] } = graph || {};
  const say = countByStatus(kenarlar);
  const oz = kmOzeti(kenarlar);
  const er = hastaneErisimi(dugumler, kenarlar);
  alan(kok, 'altbaslik').textContent = `Bitlis · ${dugumler.length} yerleşim · ${kenarlar.length} yol`;
  alan(kok, 'saat').textContent = graph?.saat?.etiket || new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  kok.querySelector('#hd-durum-bas').textContent = rayBasligi(graph); // "Kayıtlı durum" ya da "Saat 07:00 · hava riski"
  alan(kok, 'durumlar').innerHTML = durumBolmeleriHtml(say, oz, filtre);
  alan(kok, 'kpi').innerHTML = ibreHtml(oz, er, !!graph?.saat);
  alan(kok, 'tipler').innerHTML = tipBolmeleriHtml(kenarlar, filtre.tip);
  alan(kok, 'uyarilar').innerHTML = uyarilarHtml(kenarlar, secili);
  alan(kok, 'uyariSay').textContent = say.riskli + say.kapali;
  kok.querySelector('.hd-uyarilar').classList.toggle('is-bos', !(say.riskli + say.kapali));
  kok.querySelectorAll('[data-sayac]').forEach((b) => { b.textContent = say[b.dataset.sayac] ?? 0; });
  // Yol satırlarındaki küçük çizimler gerçek güzergâh dosyasını bekler (bir kez indirilir)
  const byNode = Object.fromEntries(dugumler.map((n) => [n.id, n]));
  geometriYukle().then(() => {
    const sec = kok.querySelector('.hd-yol[aria-current="true"]')?.dataset.yol ?? secili;
    alan(kok, 'kartlar').innerHTML = yolListesiHtml(kenarlar, byNode, sec);
    filtreDugmeleri(kok, filtre);
  });
  filtreDugmeleri(kok, filtre);
  if (kok.classList.contains('is-acilis') && !kok.dataset.sayildi) { kok.dataset.sayildi = '1'; acilis(kok); }
  return er.kopuk.map((n) => n.id);
}

/** Süzgeç düğmeleri (aria-pressed) + yol listesinde süzgece uymayan satırları gizle */
export function filtreDugmeleri(kok, filtre) {
  kok.querySelectorAll('[data-filtre]').forEach((b) => b.setAttribute('aria-pressed', String(filtre[b.dataset.filtre] !== false)));
  kok.querySelectorAll('[data-tip]').forEach((b) => b.setAttribute('aria-pressed', String((filtre.tip || '') === b.dataset.tip)));
  let gorunen = 0, toplam = 0;
  kok.querySelectorAll('.hd-yol-liste > li').forEach((li) => {
    const goster = filtre[li.dataset.durum] !== false && (!filtre.tip || li.dataset.tipAd === filtre.tip);
    li.hidden = !goster;
    toplam++;
    if (goster) gorunen++;
  });
  const sayEl = alan(kok, 'yolSay');
  if (sayEl) sayEl.textContent = toplam ? (gorunen === toplam ? String(toplam) : `${gorunen}/${toplam}`) : '';
}

export function gecmisDoldur(kok, liste) {
  alan(kok, 'gecmis').innerHTML = gecmisHtml(liste);
}

// ---------------------------------------------------------------------------
// Açılış ("sistem açılıyor"): paneller sırayla belirir (CSS), sayılar sayarak gelir,
// ibre yayı sıfırdan dolar. Hareket azaltılmışsa hiçbiri olmaz.
// ---------------------------------------------------------------------------
function acilis(kok) {
  setTimeout(() => kok.classList.remove('is-acilis'), 1400);
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const sure = 900, bas = performance.now();
  const hedefler = [...kok.querySelectorAll('[data-hedef]')].map((el) => ({ el, n: Number(el.dataset.hedef) || 0 }));
  const adim = (t) => {
    const k = Math.min(1, (t - bas) / sure), e = 1 - (1 - k) ** 3; // yavaşlayarak biter
    for (const h of hedefler) if (h.el.isConnected) h.el.textContent = sayi(Math.round(h.n * e));
    if (k < 1) requestAnimationFrame(adim);
  };
  requestAnimationFrame(adim);
  // İbre: yay parçaları 0 uzunluktan asıl uzunluğa geçer (CSS geçişi)
  const yaylar = [...kok.querySelectorAll('.hd-ibre-svg g circle:not(.ib-iz)')];
  for (const c of yaylar) { c.dataset.son = c.getAttribute('stroke-dasharray'); c.setAttribute('stroke-dasharray', `0 ${c.dataset.son.split(' ')[1]}`); }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const c of yaylar) { c.classList.add('is-dolar'); c.setAttribute('stroke-dasharray', c.dataset.son); }
  }));
}

// ---------------------------------------------------------------------------
// Katman menüsü ve motorun isteğe bağlı düğmeleri (kuzey, eğim, konum)
// ---------------------------------------------------------------------------
/** Hangi katman seçili: şemadaysa "Şema", değilse geçerli zemin */
export function katmanDurumu(kok, mod, zemin) {
  kok.querySelectorAll('[data-zemin]').forEach((b) => b.setAttribute('aria-pressed', String(mod !== 'sema' && b.dataset.zemin === zemin)));
  kok.querySelectorAll('[data-mod]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mod === mod)));
}

/** Motor kuzey/eğim veriyorsa düğmeleri göster; 3B motorda "Arazi" → "Arazi 3B" */
export function araclarGoster(kok, lf, mod) {
  const var_ = (ad) => mod !== 'sema' && typeof lf?.[ad] === 'function';
  kok.querySelector('[data-arac="kuzey"]').hidden = !var_('kuzey');
  kok.querySelector('[data-arac="egim"]').hidden = !var_('egim');
  const arazi = kok.querySelector('[data-zemin="arazi"]');
  if (arazi && typeof lf?.egim === 'function') arazi.textContent = 'Arazi 3B';
}

/** Sol altta harita merkezi + yakınlık (motor konum() veriyorsa); görünüm kapanınca durur */
export function konumIzle(kok, motor) {
  const el = kok.querySelector('.hd-konum');
  const sayac = setInterval(() => {
    if (!kok.isConnected) { clearInterval(sayac); return; }
    const k = motor()?.konum?.();
    el.hidden = !k || kok.classList.contains('is-sema');
    if (el.hidden) return;
    const f = (v, n) => Number(v).toLocaleString('tr-TR', { minimumFractionDigits: n, maximumFractionDigits: n });
    el.textContent = `${f(k.lat, 4)}° K   ${f(k.lon, 4)}° D   Z ${f(k.zoom, 1)}`;
  }, 500);
}

/** Şema ipucunu imlecin yanına koyar; tuvalin kenarından taşmasın */
export function ipucuYerlestir(ipucu, tuval, cx, cy) {
  ipucu.hidden = false;
  const kutu = tuval.getBoundingClientRect();
  let x = cx - kutu.left + 14, y = cy - kutu.top + 14;
  const w = ipucu.offsetWidth, h = ipucu.offsetHeight;
  if (x + w > kutu.width - 4) x = Math.max(4, cx - kutu.left - w - 14);
  if (y + h > kutu.height - 4) y = Math.max(4, cy - kutu.top - h - 14);
  ipucu.style.left = `${x}px`;
  ipucu.style.top = `${y}px`;
}

// ---------------------------------------------------------------------------
// Panel olayları: süzgeçler, yol/uyarı satırları, denetim düğmeleri, açılır kutular
// e = { filtre(d), tip(t), yolGit(id), zoom(z), mod(m), zemin(ad), kuzey(), egim() } — map.js verir
// ---------------------------------------------------------------------------
export function panelOlaylari(kok, e) {
  const acilirKapat = (odakGeri) => kok.querySelectorAll('[data-ac]').forEach((b) => {
    if (b.getAttribute('aria-expanded') !== 'true') return;
    b.setAttribute('aria-expanded', 'false');
    kok.querySelector('#' + b.getAttribute('aria-controls')).hidden = true;
    if (odakGeri) b.focus();
  });

  kok.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!ev.target.closest('.hd-menu, [data-ac]')) acilirKapat(false); // dışarı dokununca kapanır
    if (!b || !kok.contains(b)) return;
    const v = b.dataset;
    if (v.filtre) e.filtre(v.filtre);
    else if ('tip' in v) e.tip(v.tip);
    else if (v.yol) e.yolGit(v.yol);
    else if (v.zoom) e.zoom(v.zoom);
    else if (v.arac) e[v.arac]?.();
    else if (v.zemin || v.mod) { acilirKapat(false); if (v.zemin) e.zemin(v.zemin); else e.mod(v.mod); }
    else if (v.ac) {
      const acik = b.getAttribute('aria-expanded') === 'true';
      acilirKapat(false);
      if (acik) return;
      b.setAttribute('aria-expanded', 'true');
      kok.querySelector('#' + b.getAttribute('aria-controls')).hidden = false;
    }
  });
  // Escape: açık menüyü kapat (odak nerede olursa olsun); görünüm kapanınca dinleyici kalkar
  const esc = (ev) => {
    if (!kok.isConnected) { document.removeEventListener('keydown', esc); return; }
    if (ev.key === 'Escape') acilirKapat(kok.contains(document.activeElement));
  };
  document.addEventListener('keydown', esc);
  kok.addEventListener('keydown', (ev) => {
    // Ok tuşları: yol listesinde ve uyarılarda bir sonraki/önceki satıra geç
    const b = ev.target.closest?.('.hd-yol, .hd-uyari');
    if (!b || !['ArrowDown', 'ArrowUp'].includes(ev.key)) return;
    const sinif = b.classList.contains('hd-yol') ? '.hd-yol' : '.hd-uyari';
    const liste = [...b.closest('ul').querySelectorAll(sinif)].filter((x) => !x.closest('li').hidden);
    const hedef = liste[liste.indexOf(b) + (ev.key === 'ArrowDown' ? 1 : -1)];
    if (!hedef) return;
    ev.preventDefault();
    hedef.focus();
  });

  // Alt şeridin/sayfanın yüksekliği → sol alttaki konum yazısı onun hizasında dursun (CSS --alt-h)
  const alt = kok.querySelector('.pn-gecmis');
  if (alt && window.ResizeObserver) {
    new ResizeObserver(() => kok.style.setProperty('--alt-h', alt.offsetHeight + 'px')).observe(alt);
  }
}

// ---------------------------------------------------------------------------
// Şema (SVG) yardımcıları: dokunulan öğe, ekran ↔ SVG koordinatı
// ---------------------------------------------------------------------------
/** Dokunulan/odaklanılan öğe: yol mu, yerleşim mi? */
export function semaHedef(t) {
  const r = t?.closest?.('[data-road]');
  if (r) return { road: r.dataset.road, el: r };
  const n = t?.closest?.('[data-node]');
  return n ? { node: n.dataset.node, el: n } : null;
}
/** Ekran pikseli → SVG birimi oranı (ekran dönüşüm matrisinden: iç boşluk ve "meet" dahil) */
export function svgOlcek(svg) {
  const m = svg.getScreenCTM();
  return m && m.a ? 1 / m.a : 1;
}
/** Ekran noktası → SVG koordinatı */
export function svgNokta(svg, cx, cy) {
  const m = svg.getScreenCTM();
  return m ? new DOMPoint(cx, cy).matrixTransform(m.inverse()) : { x: null, y: null };
}

/**
 * Şema tekerlek ve klavye olayları (tuvale bağlı; svg yeniden çizilse de kalır).
 * e = { svg(), zoom(carpan, x, y), etkinlestir(h), ipucuGoster(h, x, y), ipucuGizle() } — map.js verir
 */
export function semaKlavye(tuval, e) {
  // Tekerlek: imlecin altındaki nokta sabit kalacak şekilde yakınlaştır
  tuval.addEventListener('wheel', (ev) => {
    const svg = e.svg();
    if (!svg || !ev.target.closest('svg.map-svg')) return;
    ev.preventDefault();
    const p = svgNokta(svg, ev.clientX, ev.clientY);
    e.zoom(ev.deltaY > 0 ? 1.15 : 1 / 1.15, p.x, p.y);
  }, { passive: false });
  // Klavye: Tab ile yol/yerleşim gez, Enter/Boşluk ile aç
  tuval.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const h = semaHedef(ev.target);
    if (!h) return;
    ev.preventDefault();
    e.etkinlestir(h);
  });
  // Odaklanınca ipucu öğenin ortasında açılır
  tuval.addEventListener('focusin', (ev) => {
    const h = semaHedef(ev.target);
    if (!h) return;
    const k = h.el.getBoundingClientRect();
    e.ipucuGoster(h, k.left + k.width / 2, k.top + k.height / 2);
  });
  tuval.addEventListener('focusout', () => e.ipucuGizle());
}

/** Şemada yola yakınlaşma: yolun kutusunu (bbox) ortalayan, şema oranında görünüm alanı */
export function semaKadraj(k, boyut) {
  const w = Math.max(k.width, k.height * 1.4, boyut.w / 4) * 1.6;
  const h = w * (boyut.h / boyut.w);
  return { x: k.x + k.width / 2 - w / 2, y: k.y + k.height / 2 - h / 2, w, h };
}

/** Haritayı sığdırırken panellerin kapladığı kenar boşlukları (piksel) */
export function haritaBoslugu(kok) {
  const k = kok.getBoundingClientRect();
  const r = (s) => kok.querySelector(s)?.getBoundingClientRect();
  const sol = r('.hd-ray'), bas = r('.pn-baslik'), sag = r('.hd-uyarilar'), arac = r('.hd-araclar');
  const alt = kok.classList.contains('has-secim') ? r('.map-side') : r('.pn-gecmis');
  // Dar ekranda paneller haritanın altında: yalnız denetim düğmeleri kadar boşluk
  if (window.matchMedia?.('(max-width: 900px)').matches || !sol || !sag) return { ust: 16, sol: 16, sag: 72, alt: 16 };
  return {
    ust: Math.max(16, bas.bottom - k.top + 16),
    sol: Math.max(16, sol.right - k.left + 24),
    sag: Math.max(16, k.right - Math.min(sag.width ? sag.left : k.right, arac.left) + 16),
    alt: Math.max(16, alt && alt.height ? k.bottom - alt.top + 16 : 16),
  };
}
