// Kış Kalkanı — Harita / graf görünümü (ister 1.4)
// İki görünüm (araç çubuğundaki "Harita / Şema" düğmesi):
//   Harita: gerçek harita (Leaflet + OpenStreetMap), kıvrımlı yollar → map-leaflet.js
//   Şema:   elle çizilen SVG, internetsiz çalışır (bu dosya + map-geo.js)
// Gerçek harita yüklenemezse (internet yok, CDN engelli) otomatik şemaya düşülür.
// Yol rengi duruma göre: açık = yeşil, riskli = turuncu, kapalı = kırmızı.
// Bu dosya: ekran iskeleti, görünüm geçişi, süzme, bilgi paneli, şema etkileşimi.

import {
  buildAdjacency, countByStatus, renderSvg, iskeletHtml,
  roadTooltipHtml, nodeTooltipHtml, roadInfoHtml, kacis, r1,
} from './map-geo.js';
import { leafletYukle, haritaKur } from './map-leaflet.js';

// Diğer modüller (M2/M3 rota) tek yerden alabilsin diye yeniden dışa aktar
export {
  project, buildAdjacency, countByStatus, placeLabels, renderSvg, roadGeometry, bezier,
  DURUMLAR, DURUM_ETIKET, DURUM_RENK, TIP_ETIKET,
} from './map-geo.js';

// ---------------------------------------------------------------------------
// Rota vurgulama (M2/M3: hesaplanan rota bu harita üzerinde gösterilecek)
// ---------------------------------------------------------------------------
let aktifHarita = null; // en son mount edilen haritanın denetleyicisi
let bekleyenVurgu = null; // harita hazır olmadan gelen vurgu isteği

/**
 * Verilen yol id'lerini öne çıkarır, diğer yolları soluklaştırır.
 * Harita henüz çizilmediyse istek saklanır, çizilince uygulanır.
 * Boş liste / null → vurguyu kaldırır.
 */
export function highlightPath(roadIds) {
  const ids = Array.isArray(roadIds) ? roadIds.map(String) : [];
  bekleyenVurgu = ids.length ? ids : null;
  if (aktifHarita && aktifHarita.bagli()) aktifHarita.vurgula(ids);
  return ids;
}

/** Vurguyu kaldırır */
export function clearHighlight() {
  return highlightPath([]);
}

// ---------------------------------------------------------------------------
// mount(el, ctx) — kabuk (app.js) bu görünümü açarken çağırır
// ---------------------------------------------------------------------------
export async function mount(el, ctx = {}) {
  const api = ctx.api;
  const ui = ctx.ui || {};
  const git = typeof ctx.navigate === 'function' ? ctx.navigate : (h) => { location.hash = h; };
  // #/harita?yol=Y01&rota=Y01,Y02 adresteki sorgudan da okunur
  const params = { ...(ctx.query || {}), ...(ctx.params || {}) };

  // Görünüm durumu
  const s = {
    graph: null,
    byNode: {}, byRoad: {}, adj: {},
    filtre: { acik: true, riskli: true, kapali: true },
    secili: params.yol ? String(params.yol) : null, // #/harita?yol=Y01 ile açılabilir
    vb: null, // görünen alan {x, y, w, h} — yakınlaştırma/kaydırma
    boyut: null, // tam harita {w, h}
    vurgu: params.rota ? String(params.rota).split(',').filter(Boolean) : bekleyenVurgu,
    mod: params.gorunum === 'sema' ? 'sema' : 'harita', // varsayılan: gerçek harita
  };

  el.innerHTML = iskeletHtml(s.mod);
  const kok = el.querySelector('.map-view');
  const tuval = kok.querySelector('.map-canvas');
  const durumKutu = kok.querySelector('.map-status');
  const ipucu = kok.querySelector('.map-tooltip');
  const bilgi = kok.querySelector('.map-info');
  const lfKap = kok.querySelector('.map-lf'); // Leaflet haritasının kutusu
  const uyari = kok.querySelector('.map-notice');
  let svg = null;
  let lf = null; // Leaflet denetleyicisi (ilk "Harita" açılışında kurulur)
  let deneme = 0; // eski bir yükleme denemesi geç biterse yok saymak için

  // ---- veri yükle + çiz ----
  async function yukle() {
    durumKutu.hidden = false;
    durumKutu.textContent = 'Harita yükleniyor…';
    try {
      if (!api || typeof api.getGraph !== 'function') throw new Error('API hazır değil (getGraph yok).');
      s.graph = await api.getGraph();
    } catch (err) {
      durumKutu.innerHTML = `Harita yüklenemedi: ${kacis(err?.message || err)}
        <button type="button" class="map-retry">Tekrar dene</button>`;
      durumKutu.querySelector('.map-retry')?.addEventListener('click', yukle);
      return;
    }
    await ciz();
  }

  // Veri hazırla, sonra seçili görünümü çiz (harita olmazsa şema)
  async function ciz() {
    const g = s.graph || {};
    s.byNode = Object.fromEntries((g.dugumler || []).map((n) => [n.id, n]));
    s.byRoad = Object.fromEntries((g.kenarlar || []).map((e) => [e.id, e]));
    s.adj = buildAdjacency(g.kenarlar);
    sayaclar();
    if (s.mod === 'harita' && (await haritaCiz())) return;
    semaCiz();
  }

  // ---- Harita (Leaflet): başarılıysa true, değilse false (çağıran şemaya düşer) ----
  async function haritaCiz() {
    const benim = ++deneme;
    svg?.remove(); svg = null;
    lfKap.hidden = false; // Leaflet görünür bir kutuda kurulmalı
    durumKutu.hidden = !!lf;
    try {
      if (!lf) {
        durumKutu.textContent = 'Harita yükleniyor…';
        const L = await leafletYukle(6000);
        if (benim !== deneme || !kok.isConnected) return true; // bu arada başka görünüme geçildi
        lf = haritaKur(L, lfKap, { yolSec: (id) => etkinlestir({ road: id }), yerlesimAc: (id) => etkinlestir({ node: id }) });
      }
      durumKutu.hidden = true;
      lf.boyutla();
      lf.ciz(s.graph, s.adj);
      lf.filtre(s.filtre);
      lf.sec(s.secili);
      lf.vurgula(s.vurgu || []);
      seciliGoster();
      // Karolar gelmezse (internet yok) arka planda şemaya geç
      lf.karoBekle(6000).then((ok) => { if (!ok && benim === deneme && s.mod === 'harita') geriDus(); });
      return true;
    } catch (err) {
      if (benim !== deneme) return true;
      console.warn('Gerçek harita açılamadı:', err?.message || err);
      geriDus(false);
      return false;
    }
  }

  // Gerçek harita olmadı → kısa uyarı + şema
  function geriDus(semaDa = true) {
    deneme++;
    s.mod = 'sema';
    modDugmeleri();
    uyari.textContent = 'Gerçek harita yüklenemedi (internet yok ya da harita sunucusuna ulaşılamıyor). '
      + 'Şema görünümü gösteriliyor; tekrar denemek için "Harita" düğmesine basın.';
    uyari.hidden = false;
    if (semaDa) semaCiz();
  }

  function modDugmeleri() {
    kok.querySelectorAll('[data-mod]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mod === s.mod)));
    kok.classList.toggle('is-sema', s.mod === 'sema');
  }

  // ---- Şema (SVG) ----
  function semaCiz() {
    const g = s.graph || {};
    lfKap.hidden = true;
    const { svg: metin, width, height } = renderSvg(g);
    s.boyut = { w: width, h: height };
    if (!s.vb) s.vb = { x: 0, y: 0, w: width, h: height }; // yenilemede görünüm korunur

    svg?.remove();
    tuval.insertAdjacentHTML('afterbegin', metin);
    svg = tuval.querySelector('svg.map-svg');
    const bos = !(g.dugumler || []).length;
    durumKutu.hidden = !bos;
    if (bos) durumKutu.textContent = 'Gösterilecek yerleşim yok.';

    vbUygula();
    filtreUygula();
    seciliGoster();
    vurgula(s.vurgu || []);
  }

  // Durum başına sayılar (araç çubuğu + lejant)
  function sayaclar() {
    const say = countByStatus(s.graph?.kenarlar);
    kok.querySelectorAll('[data-sayac]').forEach((b) => { b.textContent = say[b.dataset.sayac] ?? 0; });
  }

  // İşareti kaldırılan durumdaki yolları gizle
  function filtreUygula() {
    lf?.filtre(s.filtre);
    svg?.querySelectorAll('[data-road]').forEach((g) => {
      const e = s.byRoad[g.dataset.road];
      g.classList.toggle('is-hidden', !!e && s.filtre[e.durum] === false);
    });
  }

  // ---- vurgu (rota): seçilen yollar + uçlarındaki yerleşimler öne çıkar ----
  function vurgula(ids) {
    s.vurgu = ids && ids.length ? ids.map(String) : null;
    lf?.vurgula(s.vurgu || []);
    if (!svg) return;
    const kume = new Set(s.vurgu || []);
    const dugumKume = new Set();
    for (const id of kume) {
      const e = s.byRoad[id];
      if (e) { dugumKume.add(e.baslangic); dugumKume.add(e.bitis); }
    }
    svg.classList.toggle('has-highlight', kume.size > 0);
    svg.querySelectorAll('[data-road]').forEach((g) => g.classList.toggle('is-hl', kume.has(g.dataset.road)));
    svg.querySelectorAll('[data-node]').forEach((g) => g.classList.toggle('is-hl', dugumKume.has(g.dataset.node)));
    svg.querySelectorAll('[data-label]').forEach((t) => t.classList.toggle('is-hl', dugumKume.has(t.dataset.label)));
  }

  // highlightPath() dışarıdan bu haritaya ulaşsın
  aktifHarita = { bagli: () => kok.isConnected, vurgula };

  // ---- ipucu (tooltip) ----
  function hedefBul(t) {
    const r = t?.closest?.('[data-road]');
    if (r) return { road: r.dataset.road, el: r };
    const n = t?.closest?.('[data-node]');
    if (n) return { node: n.dataset.node, el: n };
    return null;
  }

  function ipucuGoster(h, cx, cy) {
    const html = h.road
      ? roadTooltipHtml(s.byRoad[h.road])
      : nodeTooltipHtml(s.byNode[h.node], (s.adj[h.node] || []).length);
    if (!html) return ipucuGizle();
    ipucu.innerHTML = html;
    ipucu.hidden = false;
    const kutu = tuval.getBoundingClientRect();
    let x = cx - kutu.left + 14, y = cy - kutu.top + 14;
    const w = ipucu.offsetWidth, hh = ipucu.offsetHeight;
    // tuvalin kenarından taşmasın
    if (x + w > kutu.width - 4) x = Math.max(4, cx - kutu.left - w - 14);
    if (y + hh > kutu.height - 4) y = Math.max(4, cy - kutu.top - hh - 14);
    ipucu.style.left = `${x}px`;
    ipucu.style.top = `${y}px`;
  }
  function ipucuGizle() { ipucu.hidden = true; }

  // ---- seçim / bilgi paneli ----
  function seciliGoster() {
    lf?.sec(s.secili);
    svg?.querySelectorAll('[data-road]').forEach((g) => g.classList.toggle('is-selected', g.dataset.road === s.secili));
    bilgi.innerHTML = roadInfoHtml(s.byRoad[s.secili], typeof ui.openStatusDialog === 'function');
    kok.classList.toggle('has-secim', !!s.byRoad[s.secili]); // bilgi paneli yalnız seçimde görünür
  }

  bilgi.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-eylem]');
    if (!b) return;
    const e = s.byRoad[s.secili];
    if (b.dataset.eylem === 'kapat') { s.secili = null; seciliGoster(); return; }
    if (!e) return;
    if (b.dataset.eylem === 'detay') git('#/yol/' + encodeURIComponent(e.id));
    if (b.dataset.eylem === 'durum' && typeof ui.openStatusDialog === 'function') {
      // Kaydedilince grafı yeniden çek ve çiz (görünüm, süzgeç, seçim korunur)
      ui.openStatusDialog(e, () => { if (kok.isConnected) yukle(); });
    }
  });

  // Tıklama / Enter: yerleşim → detay sayfası, yol → bilgi paneli
  function etkinlestir(h) {
    if (!h) return;
    if (h.node) { git('#/yerlesim/' + encodeURIComponent(h.node)); return; }
    s.secili = h.road;
    seciliGoster();
  }

  // ---- yakınlaştırma / kaydırma (SVG viewBox değiştirilerek) ----
  function vbUygula() {
    if (svg && s.vb) svg.setAttribute('viewBox', `${r1(s.vb.x)} ${r1(s.vb.y)} ${r1(s.vb.w)} ${r1(s.vb.h)}`);
  }
  // (px, py) SVG noktası sabit kalacak şekilde ölçekle
  function zoom(carpan, px, py) {
    if (!s.vb || !s.boyut) return;
    const yeniW = Math.min(s.boyut.w * 1.5, Math.max(s.boyut.w / 8, s.vb.w * carpan));
    const f = yeniW / s.vb.w;
    if (px == null) { px = s.vb.x + s.vb.w / 2; py = s.vb.y + s.vb.h / 2; }
    s.vb = { x: px - (px - s.vb.x) * f, y: py - (py - s.vb.y) * f, w: s.vb.w * f, h: s.vb.h * f };
    vbUygula();
  }
  // Ekran pikseli → SVG birimi oranı ("meet" kenar boşluğu hesaba katılır)
  function pikselOlcegi() {
    const k = svg.getBoundingClientRect();
    return Math.max(s.vb.w / (k.width || 1), s.vb.h / (k.height || 1));
  }
  function ekranToSvg(cx, cy) {
    const m = svg.getScreenCTM();
    if (!m) return { x: null, y: null };
    const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }

  kok.querySelector('.map-zoom').addEventListener('click', (ev) => {
    const z = ev.target.closest('button[data-zoom]')?.dataset.zoom;
    if (s.mod === 'harita' && lf && !lfKap.hidden) { if (z) lf.zoom(z); return; }
    if (z === 'in') zoom(1 / 1.4);
    else if (z === 'out') zoom(1.4);
    else if (z === 'reset' && s.boyut) { s.vb = { x: 0, y: 0, w: s.boyut.w, h: s.boyut.h }; vbUygula(); }
  });

  // Harita / Şema düğmesi (seçim adrese yazılır: #/harita?gorunum=sema)
  kok.querySelector('.map-mode').addEventListener('click', (ev) => {
    const m = ev.target.closest('button[data-mod]')?.dataset.mod;
    if (!m || m === s.mod || !s.graph) return;
    s.mod = m;
    uyari.hidden = true;
    modDugmeleri();
    if (typeof ctx.setQuery === 'function') ctx.setQuery({ ...(ctx.query || {}), gorunum: m === 'sema' ? 'sema' : '' });
    ipucuGizle();
    ciz();
  });

  kok.querySelector('.map-filters').addEventListener('change', (ev) => {
    const d = ev.target.dataset?.filtre;
    if (!d) return;
    s.filtre[d] = ev.target.checked;
    filtreUygula();
  });

  // ---- SVG olayları: tuvale bağlı (svg yeniden çizilse de dinleyici kalır) ----
  tuval.addEventListener('wheel', (ev) => {
    if (!svg || !ev.target.closest('svg.map-svg')) return;
    ev.preventDefault();
    const p = ekranToSvg(ev.clientX, ev.clientY);
    zoom(ev.deltaY > 0 ? 1.15 : 1 / 1.15, p.x, p.y);
  }, { passive: false });

  let surukle = null; // sürükleme başlangıcı {x, y, vb, id, oynadi, olcek}
  let tikYut = false; // sürüklemeden sonraki tıklama seçim yapmasın
  tuval.addEventListener('pointerdown', (ev) => {
    tikYut = false;
    if (!svg || ev.button !== 0 || !ev.target.closest('svg.map-svg')) return;
    surukle = { x: ev.clientX, y: ev.clientY, vb: { ...s.vb }, id: ev.pointerId, oynadi: false, olcek: pikselOlcegi() };
  });
  tuval.addEventListener('pointermove', (ev) => {
    if (surukle && surukle.id === ev.pointerId) {
      const dx = ev.clientX - surukle.x, dy = ev.clientY - surukle.y;
      if (!surukle.oynadi && Math.hypot(dx, dy) > 4) {
        surukle.oynadi = true;
        svg.setPointerCapture?.(ev.pointerId); // ancak hareketten sonra: tıklama bozulmasın
        svg.classList.add('is-dragging');
        ipucuGizle();
      }
      if (surukle.oynadi) {
        s.vb = { ...surukle.vb, x: surukle.vb.x - dx * surukle.olcek, y: surukle.vb.y - dy * surukle.olcek };
        vbUygula();
        return;
      }
    }
    const h = hedefBul(ev.target);
    if (h) ipucuGoster(h, ev.clientX, ev.clientY); else ipucuGizle();
  });
  const surukleBitir = () => {
    if (!surukle) return;
    tikYut = surukle.oynadi;
    svg?.classList.remove('is-dragging');
    surukle = null;
  };
  tuval.addEventListener('pointerup', surukleBitir);
  tuval.addEventListener('pointercancel', surukleBitir);
  tuval.addEventListener('pointerleave', () => { if (!surukle) ipucuGizle(); });

  tuval.addEventListener('click', (ev) => {
    if (tikYut) { tikYut = false; return; }
    etkinlestir(hedefBul(ev.target));
  });

  // Klavye: Tab ile yol/yerleşim gez, Enter/Boşluk ile aç
  tuval.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const h = hedefBul(ev.target);
    if (!h) return;
    ev.preventDefault();
    etkinlestir(h);
  });
  tuval.addEventListener('focusin', (ev) => {
    const h = hedefBul(ev.target);
    if (!h) return;
    const k = h.el.getBoundingClientRect();
    ipucuGoster(h, k.left + k.width / 2, k.top + k.height / 2);
  });
  tuval.addEventListener('focusout', ipucuGizle);

  modDugmeleri();
  if (window.matchMedia?.('(max-width: 720px)').matches) kok.querySelector('.map-legend').open = false; // telefonda lejant kapalı başlar
  await yukle();
  // Kabuk isterse bu örneği doğrudan da kullanabilir
  return { highlightPath: (ids) => vurgula(ids || []), clearHighlight: () => vurgula([]), refresh: yukle };
}
