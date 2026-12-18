// Kış Kalkanı — Harita panosu (ister 1.4): ekranı kaplayan harita + üstünde yüzen göstergeler (map-panels.js)
// İki görünüm (sağdaki "Katman" menüsü): Harita = gerçek harita motoru, Şema = elle çizilen SVG (internetsiz).
// Gerçek harita yüklenemezse otomatik şemaya düşülür.
// Bu dosya: veri yükleme, Harita/Şema geçişi, süzme, seçim, şemada yakınlaştırma/kaydırma.

import { buildAdjacency, renderSvg, roadTooltipHtml, nodeTooltipHtml, kacis, r1 } from './map-geo.js';
import {
  iskeletHtml, roadInfoHtml, panelleriDoldur, gecmisDoldur, panelOlaylari, haritaBoslugu, ipucuYerlestir, semaKadraj, filtreDugmeleri,
  katmanDurumu, araclarGoster, konumIzle, semaHedef, svgOlcek, semaKlavye,
} from './map-panels.js';
import { glYukle, haritaKur } from './map-gl.js';
import { saatKur } from './map-saat.js'; import { ajanKur } from './map-ajan.js'; // M2 saat + rota paneli · M3 karar ajanı
import { havaKur } from './map-hava.js'; // üst çubuktaki "Kar örtüsü" düğmesi: arazide hava görünümü

// Diğer modüller (M2/M3 rota) tek yerden alabilsin diye yeniden dışa aktar
export {
  project, buildAdjacency, countByStatus, placeLabels, renderSvg, roadGeometry, bezier,
  kmOzeti, hastaneErisimi, DURUMLAR, DURUM_ETIKET, DURUM_RENK, TIP_ETIKET,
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
export const clearHighlight = () => highlightPath([]);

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
    graph: null, ham: null, // ham = sunucudaki graf; graph = çizilen (saatlik modda kopyası)
    byNode: {}, byRoad: {}, adj: {},
    filtre: { acik: true, riskli: true, kapali: true },
    secili: params.yol ? String(params.yol) : null, // #/harita?yol=Y01 ile açılabilir
    vb: null, // görünen alan {x, y, w, h} — yakınlaştırma/kaydırma
    boyut: null, // tam harita {w, h}
    vurgu: params.rota ? String(params.rota).split(',').filter(Boolean) : bekleyenVurgu,
    mod: params.gorunum === 'sema' ? 'sema' : 'harita', // varsayılan: gerçek harita
    ilkGit: !!params.yol, // ?yol= ile açıldıysa harita o yola gitsin
    zemin: null, izole: [], // seçili harita zemini; hastaneye ulaşamayan köyler
    sonOdak: params.yol ? 'yol:' + params.yol : 'genel', sayfaVurgu: false, // kalıcı sahne: son odak hedefi; vurgu bir sayfadan mı geldi
  };

  el.innerHTML = iskeletHtml(s.mod);
  const kok = el.querySelector('.map-view');
  const tuval = kok.querySelector('.map-canvas');
  const durumKutu = kok.querySelector('.map-status');
  const ipucu = kok.querySelector('.map-tooltip');
  const bilgi = kok.querySelector('.map-info');
  const lfKap = kok.querySelector('.map-lf'); // 3B haritanın (MapLibre) kutusu
  const uyari = kok.querySelector('.map-notice');
  let svg = null;
  let lf = null; // 3B harita denetleyicisi (map-gl.js; ilk gerçek harita açılışında kurulur)
  let deneme = 0; // eski bir yükleme denemesi geç biterse yok saymak için

  // ---- veri yükle + çiz ----
  async function yukle() {
    durumKutu.hidden = false;
    durumKutu.textContent = 'Harita yükleniyor…';
    gecmisYukle(); // geçmiş ayrı gelir; hata verse de harita çizilir
    try {
      if (!api || typeof api.getGraph !== 'function') throw new Error('API hazır değil (getGraph yok).');
      s.ham = await api.getGraph();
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
    s.graph = saat.graf(s.ham); // kayıtlı modda aynı graf; saatlik modda durumlar o saatin etkin durumu
    const g = s.graph || {};
    s.byNode = Object.fromEntries((g.dugumler || []).map((n) => [n.id, n]));
    s.byRoad = Object.fromEntries((g.kenarlar || []).map((e) => [e.id, e]));
    s.adj = buildAdjacency(g.kenarlar);
    panelleriCiz();
    if (s.mod === 'harita' && (await haritaCiz())) return;
    semaCiz();
  }

  // Son değişiklikler (alt panel): hata olursa panel hatayı yazar
  async function gecmisYukle() {
    let liste;
    try {
      liste = typeof api?.getAllHistory === 'function' ? await api.getAllHistory() : [];
    } catch (err) {
      liste = err instanceof Error ? err : new Error(String(err));
    }
    gecmisDoldur(kok, liste);
  }

  // Paneller (bölmeler, km, erişim, uyarılar) aynı graftan hesaplanır → map-panels.js
  // Hastaneden kopan köyler motor destekliyorsa haritada da işaretlenir
  const panelleriCiz = () => { s.izole = panelleriDoldur(kok, s.graph, s.filtre, s.secili); lf?.setIzole?.(s.izole); };

  // ---- Gerçek harita (MapLibre 3B): başarılıysa true, değilse false (çağıran şemaya düşer) ----
  async function haritaCiz() {
    const benim = ++deneme;
    svg?.remove(); svg = null;
    lfKap.hidden = false; // harita görünür bir kutuda kurulmalı
    durumKutu.hidden = !!lf;
    try {
      if (!lf) {
        durumKutu.textContent = 'Harita yükleniyor…';
        const gl = await glYukle(6000); // MapLibre (3B arazi) → map-gl.js
        if (benim !== deneme || !kok.isConnected) return true; // bu arada başka görünüme geçildi
        lf = haritaKur(gl, lfKap, {
          yolSec: (id) => etkinlestir({ road: id }),
          yerlesimAc: (id) => etkinlestir({ node: id }),
          bosluk: () => haritaBoslugu(kok),
        });
      }
      durumKutu.hidden = true;
      lf.boyutla();
      lf.ciz(s.graph, s.adj);
      lf.filtre(s.filtre);
      lf.sec(s.secili);
      lf.vurgula(s.vurgu || []);
      lf.setIzole?.(s.izole);
      if (s.zeminBekle) { s.zeminBekle = false; lf.zemin(s.zemin); } // şemadayken seçilen zemin
      s.zemin ||= lf.zeminAd?.() || (lf.egim ? 'arazi' : 'uydu'); // yoksa motorun varsayılanı
      modDugmeleri();
      seciliGoster();
      if (s.ilkGit) { s.ilkGit = false; lf.git(s.secili); }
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
    uyari.textContent = 'Gerçek harita açılamadı (internet yok, harita sunucusuna ulaşılamıyor ya da cihazda WebGL yok). '
      + 'Şema gösteriliyor; tekrar denemek için Katman menüsünden Arazi 3B, Uydu ya da Sade seçin.';
    uyari.hidden = false;
    if (semaDa) semaCiz();
  }

  // Katman menüsünde seçili satır + motorun kuzey/eğim düğmeleri (şemada gizli)
  function modDugmeleri() {
    kok.classList.toggle('is-sema', s.mod === 'sema');
    katmanDurumu(kok, s.mod, s.zemin);
    araclarGoster(kok, lf, s.mod);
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

  // Süzgeç: kapatılan durumdaki ve seçili tip dışındaki yolları gizle
  function filtreUygula() {
    lf?.filtre(s.filtre);
    filtreDugmeleri(kok, s.filtre);
    svg?.querySelectorAll('[data-road]').forEach((g) => {
      const e = s.byRoad[g.dataset.road];
      g.classList.toggle('is-hidden', !!e && (s.filtre[e.durum] === false || (!!s.filtre.tip && e.tip !== s.filtre.tip)));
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
  function ipucuGoster(h, cx, cy) {
    const html = h.road
      ? roadTooltipHtml(s.byRoad[h.road])
      : nodeTooltipHtml(s.byNode[h.node], (s.adj[h.node] || []).length);
    if (!html) return ipucuGizle();
    ipucu.innerHTML = html;
    ipucuYerlestir(ipucu, tuval, cx, cy);
  }
  function ipucuGizle() { ipucu.hidden = true; }

  // ---- seçim / bilgi paneli ----
  function seciliGoster() {
    lf?.sec(s.secili);
    svg?.querySelectorAll('[data-road]').forEach((g) => g.classList.toggle('is-selected', g.dataset.road === s.secili));
    bilgi.innerHTML = roadInfoHtml(s.byRoad[s.secili], typeof ui.openStatusDialog === 'function', s.graph);
    kok.classList.toggle('has-secim', !!s.byRoad[s.secili]); // bilgi paneli yalnız seçimde görünür
    kok.querySelectorAll('[data-yol]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.yol === s.secili)));
  }

  // Uyarı satırı: yolu seç ve haritayı ona götür (şemada yolun çevresine yakınlaş)
  function yolGit(id) {
    if (!s.byRoad[id]) return;
    s.secili = id;
    seciliGoster();
    if (s.mod === 'harita' && lf && !lfKap.hidden) { lf.git(id); return; }
    const k = svg?.querySelector(`[data-road="${CSS.escape(id)}"] .road-line`)?.getBBox();
    if (k && s.boyut) { s.vb = semaKadraj(k, s.boyut); vbUygula(); }
  }

  bilgi.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-eylem]');
    if (!b) return;
    const e = s.byRoad[s.secili];
    if (b.dataset.eylem === 'kapat') { s.secili = null; seciliGoster(); return; }
    if (!e) return;
    if (b.dataset.eylem === 'detay') git('#/yol/' + encodeURIComponent(e.id));
    if (b.dataset.eylem === 'durum' && typeof ui.openStatusDialog === 'function') {
      ui.openStatusDialog(e.kayitli || e); // saatlik modda da KAYITLI durum değişir; kaydedince kabuk (app.js) sahneyi yeniler: refresh()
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

  // ---- panel düğmeleri (dinleme map-panels.js'te; burada ne yapılacağı) ----
  const olay = {
    filtre(d) { s.filtre[d] = s.filtre[d] === false; filtreUygula(); },
    tip(t) { s.filtre.tip = t || null; filtreUygula(); }, // "" = tüm tipler
    yolGit, kuzey: () => lf?.kuzey?.(), egim: () => lf?.egim?.(),
    // Zemin seçilince şemadaysak önce gerçek haritaya dön (zemin orada uygulanır)
    zemin(ad) { s.zemin = ad; if (s.mod === 'sema') { s.zeminBekle = true; olay.mod('harita'); } else { lf?.zemin(ad); modDugmeleri(); } },
    zoom(z) {
      if (s.mod === 'harita' && lf && !lfKap.hidden) { lf.zoom(z); return; }
      if (z === 'in') zoom(1 / 1.4);
      else if (z === 'out') zoom(1.4);
      else if (z === 'reset' && s.boyut) { s.vb = { x: 0, y: 0, w: s.boyut.w, h: s.boyut.h }; vbUygula(); }
    },
    // Harita / Şema (seçim adrese yazılır: #/harita?gorunum=sema)
    mod(m) {
      if (m === s.mod || !s.graph) return;
      s.mod = m;
      uyari.hidden = true;
      modDugmeleri();
      if (typeof ctx.setQuery === 'function') ctx.setQuery({ ...(ctx.query || {}), gorunum: m === 'sema' ? 'sema' : '' });
      ipucuGizle();
      ciz();
    },
  };
  panelOlaylari(kok, olay);
  const saat = saatKur(kok, { api, ctx, ciz: () => s.ham && ciz(), vurgula, yolGit, noktalaraUc: (n) => s.mod === 'harita' && lf?.noktalaraUc(n) });
  ajanKur(kok, { api, saat, vurgula, yolGit }); // M3: doğal dilde soru paneli (map-ajan.js)
  havaKur(kok, { saat, ctx, graf: () => s.ham }); // kar örtüsü + kar taneleri + lejant (map-hava.js)
  konumIzle(kok, () => (s.mod === 'harita' ? lf : null));

  // ---- SVG olayları: tuvale bağlı (svg yeniden çizilse de dinleyici kalır); tekerlek ve klavye → map-panels.js ----
  semaKlavye(tuval, { svg: () => svg, zoom, etkinlestir, ipucuGoster, ipucuGizle });

  let surukle = null; // sürükleme başlangıcı {x, y, vb, id, oynadi, olcek}
  let tikYut = false; // sürüklemeden sonraki tıklama seçim yapmasın
  tuval.addEventListener('pointerdown', (ev) => {
    tikYut = false;
    if (!svg || ev.button !== 0 || !ev.target.closest('svg.map-svg')) return;
    surukle = { x: ev.clientX, y: ev.clientY, vb: { ...s.vb }, id: ev.pointerId, oynadi: false, olcek: svgOlcek(svg) };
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
    const h = semaHedef(ev.target);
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
    etkinlestir(semaHedef(ev.target));
  });

  // ---- Kalıcı sahne: harita bütün sayfaların arkasında yaşar; kabuk (app.js) her rota değişiminde çağırır ----
  // o = { sorgu } harita sekmesi (?yol, ?rota, ?yerlesim, ?gorunum) · { yol } yol detayı · { yerlesim } · {} listeler
  function odak(o = {}) {
    const q = o.sorgu || {};
    if (o.sorgu) ctx.query = q; // Şema seçimi adrese güncel sorguyla yazılsın
    const yer = o.yerlesim || q.yerlesim, yol = o.yol || q.yol;
    const rota = q.rota ? String(q.rota).split(',').filter(Boolean) : null;
    // Yerleşim sayfası: o yerleşime bağlı yollar öne çıkar; başka sayfaya geçince kalkar
    if (rota || yer || s.sayfaVurgu) vurgula(rota || (yer ? (s.adj[yer] || []).map((k) => k.yol) : []));
    s.sayfaVurgu = !!yer && !rota;
    if (q.gorunum === 'sema') olay.mod('sema');
    lf?.boyutla(); // dar ekranda sahne kutusu boyut değiştirmiş olabilir
    const onceki = s.sonOdak; // hedef aynıysa (adreste yalnız saat vb. değişti) kamera yeniden uçmaz
    s.sonOdak = yol ? 'yol:' + yol : yer ? 'yer:' + yer : o.sorgu ? 'harita' : 'genel';
    if (yol) return (o.sorgu && onceki === s.sonOdak) || yolGit(yol); // sayfalar (yol detayı) her zaman uçar
    if (!o.sorgu) { s.secili = null; seciliGoster(); } // harita sekmesinde seçim korunur
    if (yer) { if (!o.sorgu || onceki !== s.sonOdak) yereUc(yer); }
    else if (s.sonOdak === 'genel' && onceki !== 'genel') olay.zoom('reset'); // listeler: tüm ağ
  }
  // Yerleşime uç (eğim ve yön korunur; yörünge onun çevresinde sürer). Uçuşu motor yapar: açılış süzülmesi
  // sürerken de hedef bakışa varır (ara eğimde kalmaz), yerleşim panellerin arasındaki boş alana gelir
  function yereUc(id) {
    const n = s.byNode[id];
    if (n && s.mod === 'harita') lf?.noktalaraUc([[Number(n.lon), Number(n.lat)]], 11.2);
  }

  modDugmeleri();
  await yukle();
  // Kabuk bu örneği sahne denetleyicisi olarak kullanır (app.js)
  return { highlightPath: (ids) => vurgula(ids || []), clearHighlight: () => vurgula([]), refresh: yukle, odak };
}
