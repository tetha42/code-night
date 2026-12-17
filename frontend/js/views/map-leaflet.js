// Kış Kalkanı — Gerçek harita görünümü (Leaflet + OpenStreetMap karoları)
// Leaflet depoya konmaz; ilk kullanımda CDN'den (unpkg) yüklenir.
// İnternet yoksa / CDN engelliyse map.js otomatik olarak SVG şemaya döner.
// Bu dosya: Leaflet yükleme, gerçek yol güzergâhları, yol/yerleşim çizimi,
// seçim, süzme ve rota vurgusu. Ekran iskeleti ve panel → map.js

import {
  DURUM_RENK, DURUM_DESEN, DURUM_ETIKET, TIP_KALINLIK, project, placeLabels, roadTooltipHtml, nodeTooltipHtml, kacis,
} from './map-geo.js';

// ---------------------------------------------------------------------------
// Leaflet'i CDN'den yükleme (integrity = dosyanın değişmediğinin kontrolü)
// ---------------------------------------------------------------------------
const CDN = 'https://unpkg.com/leaflet@1.9.4/dist/';
const LEAFLET_JS = { url: CDN + 'leaflet.js', sri: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=' };
const LEAFLET_CSS = { url: CDN + 'leaflet.css', sri: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=' };

let yukleme = null; // aynı dosyalar iki kez eklenmesin

// <script> veya <link> ekler; yüklenince/başarısız olunca söz (Promise) biter
function dosyaEkle(etiket, kaynak) {
  return new Promise((tamam, hata) => {
    const el = document.createElement(etiket);
    if (etiket === 'script') el.src = kaynak.url;
    else { el.rel = 'stylesheet'; el.href = kaynak.url; }
    el.integrity = kaynak.sri;
    el.crossOrigin = 'anonymous';
    el.dataset.leaflet = '1';
    el.onload = () => tamam();
    el.onerror = () => { el.remove(); hata(new Error('Leaflet indirilemedi: ' + kaynak.url)); };
    document.head.append(el);
  });
}

/**
 * Leaflet'i yükler ve window.L'yi döner. `ms` içinde bitmezse hata verir
 * (çağıran şemaya düşer). Daha önce yüklendiyse hemen döner.
 */
export function leafletYukle(ms = 6000) {
  if (window.L && window.L.map) return geometriYukle().then(() => window.L);
  if (!yukleme) {
    yukleme = Promise.all([dosyaEkle('link', LEAFLET_CSS), dosyaEkle('script', LEAFLET_JS), geometriYukle()])
      .then(() => {
        if (!window.L) throw new Error('Leaflet yüklendi ama L bulunamadı');
        return window.L;
      });
    yukleme.catch(() => { yukleme = null; }); // başarısızsa sonra tekrar denenebilsin
  }
  const sure = new Promise((_, hata) => setTimeout(() => hata(new Error('Leaflet zaman aşımı')), ms));
  return Promise.race([yukleme, sure]);
}

// ---------------------------------------------------------------------------
// Gerçek yol güzergâhları (uydurma çizgi yok)
// ---------------------------------------------------------------------------
// frontend/geo/yol-geometri.json: her yol için [enlem, boylam] noktaları.
// Bir kez, önceden üretildi: iki yerleşim arası gerçek sürüş rotası OSRM'den
// (OpenStreetMap verisi) alındı, ~40 m hassasiyetle sadeleştirildi.
// Köyler uydurma olduğu için bazı yollarda gerçek rota yok/anlamsız:
// onlar düz çizgi (veya uçta kısa düz bağlantı) ve "_yaklasik" listesinde.
// Dosya yüklenemezse her yol düz çizgi çizilir.
const GEOMETRI_URL = new URL('../../geo/yol-geometri.json', import.meta.url);
let geometri = null; // yükleme sözü (Promise)
let geoVeri = {}; // { Y01: [[lat, lon], ...], _yaklasik: [...] }

export function geometriYukle() {
  geometri ||= fetch(GEOMETRI_URL)
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}))
    .then((v) => { geoVeri = v || {}; return geoVeri; });
  return geometri;
}

/** Yolun çizgisi: dosyada varsa gerçek güzergâh, yoksa iki yerleşim arası düz çizgi */
export function yolCizgisi(e, a, b) {
  const g = geoVeri[e.id];
  if (Array.isArray(g) && g.length >= 2) return g;
  return [[Number(a.lat), Number(a.lon)], [Number(b.lat), Number(b.lon)]];
}

/** Çizginin uzunluğa göre tam ortası (durum işareti buraya konur) */
export function ortaNokta(latlngs) {
  const k = Math.cos((latlngs[0][0] * Math.PI) / 180); // boylam düzeltmesi
  const parca = latlngs.slice(1).map((p, i) => Math.hypot(p[0] - latlngs[i][0], (p[1] - latlngs[i][1]) * k));
  let kalan = parca.reduce((x, y) => x + y, 0) / 2;
  for (let i = 0; i < parca.length; i++) {
    if (kalan <= parca[i]) {
      const t = parca[i] ? kalan / parca[i] : 0;
      const [a, b] = [latlngs[i], latlngs[i + 1]];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    kalan -= parca[i];
  }
  return latlngs[latlngs.length - 1];
}
// ---------------------------------------------------------------------------
// Harita kurulumu: taban katmanlar (sokak / arazi), ölçek, katman seçici
// ---------------------------------------------------------------------------
const OSM_ATIF = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> katkıcıları';
const TOPO_ATIF = 'Harita verisi: ' + OSM_ATIF + ', <a href="http://viewfinderpanoramas.org">SRTM</a> | '
  + 'Harita stili: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> '
  + '(<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC-BY-SA</a>)';

const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const koyuMu = () => !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
const SECILI = '#0ea5e9';
const ROTA = '#7c3aed';
// İşaret ölçüleri (px): boyut, uc = haritadaki noktaya denk gelen yer, bas = yuvarlak başın merkezi
// Hastane iğnesi (pin) ucuyla konumu gösterir; köy küçük nokta.
const ISARET = {
  merkez: { boyut: [28, 34], uc: [14, 34], bas: [14, 14] },
  koy: { boyut: [12, 12], uc: [6, 6], bas: [6, 6] },
};

/**
 * Leaflet haritasını `kap` içine kurar. olaylar: { yolSec(id), yerlesimAc(id) }
 * Dönen denetleyici: { ciz, filtre, sec, vurgula, zoom, boyutla, karoBekle }
 */
export function haritaKur(L, kap, olaylar) {
  const az = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; // hareket azaltma tercihi
  const harita = L.map(kap, {
    zoomControl: false, zoomSnap: 0.25, minZoom: 6, maxZoom: 18,
    zoomAnimation: !az, fadeAnimation: !az, markerZoomAnimation: !az,
  });
  // "Sade" zemin: aynı OSM karoları, CSS süzgeciyle soluk gri (koyu temada ters çevrilmiş koyu).
  // Anahtar/üyelik gerekmez; renkli yollar öne çıkar. (.lf-sade → map-leaflet.css)
  const sade = L.tileLayer(OSM_URL, { maxZoom: 19, attribution: OSM_ATIF, className: 'lf-sade' });
  const sokak = L.tileLayer(OSM_URL, { maxZoom: 19, attribution: OSM_ATIF });
  const arazi = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    subdomains: 'abc', maxZoom: 17, attribution: TOPO_ATIF,
  });
  sade.addTo(harita); // varsayılan: sade zemin → renkli yollar öne çıkar
  L.control.scale({ imperial: false, position: 'bottomright' }).addTo(harita);
  const katmanSec = L.control.layers({ 'Sade': sade, 'Sokak (OSM)': sokak, 'Arazi (dağlar)': arazi }, null, { position: 'bottomright' }).addTo(harita);
  const katmanDugme = katmanSec.getContainer().querySelector('.leaflet-control-layers-toggle');
  katmanDugme?.setAttribute('aria-label', 'Harita zeminini seç');
  katmanDugme?.setAttribute('title', 'Harita zeminini seç');
  // Sistem teması değişirse yol kenarı rengi de değişsin (zemin CSS ile kendiliğinden değişir)
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => stilleriUygula());

  // Karo sayacı: hiç karo gelmezse çağıran şemaya düşer
  const karo = { yuklenen: 0, hata: 0 };
  for (const k of [sade, sokak, arazi]) {
    k.on('tileload', () => { karo.yuklenen++; });
    k.on('tileerror', () => { karo.hata++; });
  }

  const yolKatman = L.layerGroup().addTo(harita);
  const dugumKatman = L.layerGroup().addTo(harita);
  let yollar = {}; // yolId → { e, w, grup, kasa, cizgi, hit }
  let dugumler = {}; // yerleşimId → işaret (marker)
  let sinir = null; // tüm yerleşimleri kapsayan alan (Sığdır için)
  // Tüm yerleşimleri göster; üstte yüzen araç çubuğunun altında kalmasın
  const sigdir = () => {
    const ust = kap.closest('.map-body')?.querySelector('.map-toolbar')?.offsetHeight || 0;
    const dar = kap.clientWidth < 720; // telefonda yakınlaştırma düğmeleri altta → sağda boşluk gerekmez
    harita.fitBounds(sinir, { paddingTopLeft: [12, ust + 20], paddingBottomRight: [dar ? 12 : 60, 12] });
  };
  const d = { secili: null, ustunde: null, vurgu: new Set(), vurguDugum: new Set(), filtre: {} };

  // ---- yol çizimi: kenar (açık temada beyaz, koyuda koyu) + durum renkli çizgi + orta işaret + görünmez geniş tıklama çizgisi ----
  function yolCiz(e, latlngs) {
    const durum = DURUM_RENK[e.durum] ? e.durum : 'acik';
    const w = (TIP_KALINLIK[e.tip] || TIP_KALINLIK.toprak) * 0.85 + 0.5; // asfalt kalın, toprak ince
    const yaklasik = (geoVeri._yaklasik || []).includes(e.id) || latlngs.length < 3; // gerçek rota yok/kısmen
    const ortak = { lineCap: 'round', lineJoin: 'round', smoothFactor: 0.5, interactive: false };
    // Yaklaşık güzergâhın kenarı ince ve kesikli → gerçek yoldan ayırt edilir
    const kasa = L.polyline(latlngs, { ...ortak, weight: w + 3, dashArray: yaklasik ? '3 5' : null });
    const cizgi = L.polyline(latlngs, {
      ...ortak, color: DURUM_RENK[durum], weight: w, opacity: 1, dashArray: DURUM_DESEN[durum] || null,
      className: `lf-yol st-${durum}`,
    });
    const hit = L.polyline(latlngs, { color: '#000', weight: 22, opacity: 0, className: 'lf-hit' });
    const katmanlar = [kasa, cizgi, hit];
    const ipucu = roadTooltipHtml(e) + (yaklasik ? '<div class="map-muted">Güzergâh yaklaşık (haritada gerçek yol bulunamadı)</div>' : '');
    if (durum !== 'acik') {
      // Renk körleri için ek işaret: kapalı = ✕, riskli = !
      const icon = L.divIcon({
        className: 'lf-rozet-kap', iconSize: [20, 20], iconAnchor: [10, 10],
        html: `<span class="lf-rozet r-${durum}">${durum === 'kapali' ? '✕' : '!'}</span>`,
      });
      const rozet = L.marker(ortaNokta(latlngs), { icon, keyboard: false, zIndexOffset: -100 });
      rozet.on('click', () => olaylar.yolSec(e.id));
      rozet.bindTooltip(ipucu, { direction: 'top', offset: [0, -10], className: 'lf-ipucu' });
      katmanlar.push(rozet);
    }
    hit.bindTooltip(ipucu, { sticky: true, direction: 'top', offset: [0, -10], className: 'lf-ipucu' });
    hit.on('click', (ev) => { L.DomEvent.stop(ev); olaylar.yolSec(e.id); });
    // Üstüne gelince çizgi ve kenarı biraz kalınlaşır (sade vurgu, parıltı yok)
    hit.on('mouseover', () => { d.ustunde = e.id; stilleriUygula(); });
    hit.on('mouseout', () => { if (d.ustunde === e.id) d.ustunde = null; stilleriUygula(); });
    // Klavye: Tab ile yola gel, Enter/Boşluk ile seç (öğe her eklenişte yeniden oluşur)
    hit.on('add', () => {
      const el = hit.getElement();
      if (!el) return;
      el.setAttribute('tabindex', '0');
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', `${e.id}: ${e.baslangic_ad || e.baslangic} – ${e.bitis_ad || e.bitis}, ${DURUM_ETIKET[durum]}`);
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); olaylar.yolSec(e.id); }
      });
    });
    yollar[e.id] = { e, w, yaklasik, kasa, cizgi, hit, grup: L.layerGroup(katmanlar) };
  }

  // ---- yerleşim: ilçe merkezi = mavi "H" iğnesi (hastane), köy = küçük nokta; ad her zaman görünür ----
  function dugumCiz(n, baglanti) {
    const merkez = n.tur === 'merkez';
    const t = ISARET[merkez ? 'merkez' : 'koy'];
    const icon = L.divIcon({
      className: 'lf-dugum', iconSize: t.boyut, iconAnchor: t.uc,
      html: (merkez ? '<span class="lf-pin"><b>H</b></span>' : '<span class="lf-koy"></span>')
        + `<span class="lf-ad lf-ad-sag${merkez ? ' is-merkez' : ''}">${kacis(n.ad)}</span>`,
    });
    const m = L.marker([Number(n.lat), Number(n.lon)], { icon, keyboard: true, riseOnHover: true, zIndexOffset: merkez ? 1000 : 500 });
    m.bindTooltip(nodeTooltipHtml(n, baglanti), { direction: 'top', offset: [0, -t.uc[1] - 4], className: 'lf-ipucu' });
    m.on('click', () => olaylar.yerlesimAc(n.id));
    m.on('add', () => {
      const el = m.getElement();
      el?.setAttribute('role', 'button');
      el?.setAttribute('aria-label', `${n.ad} (${merkez ? 'ilçe merkezi, hastane' : 'köy'})`);
    });
    dugumKatman.addLayer(m);
    dugumler[n.id] = m;
  }

  // Ad nereye yazılsın? Şemanın çakışma önleyici etiket yerleşimi (placeLabels:
  // 8 aday konumdan en az çakışanı) o anki yakınlığın piksel ölçeğinde çalıştırılır.
  let sonCizim = null; // { nodes, edges, proj } — yakınlık değişince yeniden kullanılır
  function etiketYerlestir() {
    if (!sonCizim) return;
    const { nodes, edges, proj } = sonCizim;
    const a = harita.latLngToContainerPoint(proj.geri(0, 0));
    const b = harita.latLngToContainerPoint(proj.geri(1000, 0));
    const f = Math.max(0.05, a.distanceTo(b) / 1000); // 1 şema birimi kaç piksel
    const pts = {}; // etiketler işaretin yuvarlak başına göre yerleşir (iğnede uçtan 20 px yukarı)
    const tur = Object.fromEntries(nodes.map((n) => [n.id, ISARET[n.tur === 'merkez' ? 'merkez' : 'koy']]));
    for (const [id, p] of Object.entries(proj.points)) {
      const t = tur[id] || ISARET.koy;
      pts[id] = { x: p.x * f, y: p.y * f - (t.uc[1] - t.bas[1]) };
    }
    const labels = placeLabels(nodes, pts, edges, { width: proj.width * f, height: proj.height * f });
    for (const n of nodes) {
      const l = labels[n.id];
      const span = dugumler[n.id]?.getElement()?.querySelector('.lf-ad');
      if (!l || !span) continue;
      // İşaretin sol üst köşesine göre piksel konumu (l.y = yazının taban çizgisi)
      const bas = tur[n.id].bas;
      span.style.left = `${bas[0] + l.x - pts[n.id].x}px`;
      span.style.top = `${bas[1] + l.y - pts[n.id].y - l.fs * 0.85}px`;
      span.style.transform = l.anchor === 'end' ? 'translateX(-100%)' : l.anchor === 'middle' ? 'translateX(-50%)' : 'none';
      // Gerçek haritalardaki gibi: uzakta köy adı başka ada/işarete çok biniyorsa gizle,
      // yakınlaşınca yer açılır ve görünür. İlçe merkezlerinin adı her zaman görünür.
      span.hidden = n.tur !== 'merkez' && l.puan > 500;
    }
  }
  harita.on('zoomend', etiketYerlestir);

  /** Grafı (yeniden) çizer. Görünüm (yakınlık/konum) yalnız ilk çizimde ayarlanır. */
  function ciz(graph, adj = {}) {
    const nodes = (graph?.dugumler || []).filter((n) => Number.isFinite(Number(n.lat)) && Number.isFinite(Number(n.lon)));
    const proj = project(nodes);
    const { points } = proj;
    const edges = (graph?.kenarlar || []).filter((e) => points[e.baslangic] && points[e.bitis]);
    const byNode = Object.fromEntries(nodes.map((n) => [n.id, n]));

    yolKatman.clearLayers();
    dugumKatman.clearLayers();
    yollar = {};
    dugumler = {};
    for (const e of edges) yolCiz(e, yolCizgisi(e, byNode[e.baslangic], byNode[e.bitis]));
    for (const n of nodes) dugumCiz(n, (adj[n.id] || []).length);
    if (nodes.length && !sinir) {
      sinir = L.latLngBounds(nodes.map((n) => [Number(n.lat), Number(n.lon)]));
      sigdir();
    }
    sonCizim = { nodes, edges, proj };
    etiketYerlestir();
    filtre(d.filtre);
    stilleriUygula();
  }

  // ---- görünürlük ve vurgu ----
  function filtre(f = {}) {
    d.filtre = { ...f };
    for (const y of Object.values(yollar)) {
      const goster = d.filtre[y.e.durum] !== false;
      if (goster && !yolKatman.hasLayer(y.grup)) yolKatman.addLayer(y.grup);
      if (!goster && yolKatman.hasLayer(y.grup)) yolKatman.removeLayer(y.grup);
    }
  }

  // Seçili yol: mavi hale; rota: mor hale; rota varken diğerleri soluk
  function stilleriUygula() {
    const vurguVar = d.vurgu.size > 0;
    const koyu = koyuMu();
    for (const [id, y] of Object.entries(yollar)) {
      const secili = id === d.secili, rota = d.vurgu.has(id), ustunde = id === d.ustunde;
      const soluk = vurguVar && !rota && !secili;
      const ek = secili || ustunde ? 1.5 : 0; // seçili/üstünde: biraz daha kalın
      y.kasa.setStyle({
        color: secili ? SECILI : rota ? ROTA : koyu ? '#0b1220' : '#ffffff',
        weight: y.w + ek + (secili || rota ? 7 : y.yaklasik ? 2 : 3),
        opacity: soluk ? 0.2 : secili || rota ? 0.5 : y.yaklasik ? 0.7 : koyu ? 0.85 : 0.95,
      });
      y.cizgi.setStyle({ weight: y.w + ek, opacity: soluk ? 0.3 : 1 });
      if (secili || rota) y.grup.eachLayer((k) => k.bringToFront?.());
    }
    for (const [id, m] of Object.entries(dugumler)) m.setOpacity(vurguVar && !d.vurguDugum.has(id) ? 0.4 : 1);
  }

  function sec(id) {
    d.secili = id || null;
    stilleriUygula();
  }

  function vurgula(ids = []) {
    d.vurgu = new Set((ids || []).map(String));
    d.vurguDugum = new Set();
    for (const id of d.vurgu) {
      const e = yollar[id]?.e;
      if (e) { d.vurguDugum.add(e.baslangic); d.vurguDugum.add(e.bitis); }
    }
    stilleriUygula();
  }

  function zoom(z) {
    if (z === 'in') harita.zoomIn();
    else if (z === 'out') harita.zoomOut();
    else if (z === 'reset' && sinir) sigdir();
  }

  /**
   * Karo (harita resmi) geldi mi? `ms` içinde en az bir karo yüklenirse true.
   * Hiç gelmezse ya da çok hata olursa false → çağıran şemaya düşer.
   */
  function karoBekle(ms = 6000) {
    return new Promise((sonuc) => {
      const bas = Date.now();
      const bak = () => {
        if (karo.yuklenen > 0) return sonuc(true);
        if (karo.hata >= 4 || Date.now() - bas > ms) return sonuc(false);
        setTimeout(bak, 200);
      };
      bak();
    });
  }

  return {
    ciz, filtre, sec, vurgula, zoom, karoBekle,
    boyutla: () => { harita.invalidateSize(); etiketYerlestir(); },
  };
}
