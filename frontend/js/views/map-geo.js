// Kış Kalkanı — Harita yardımcıları (saf fonksiyonlar, DOM'a dokunmaz)
// Projeksiyon, komşuluk, etiket yerleşimi ve SVG/HTML metin üreticileri.
// Node'da test edilebilir; M2/M3 rota çizimi de bunları kullanır.

// ---------------------------------------------------------------------------
// Sabitler
// ---------------------------------------------------------------------------
export const DURUMLAR = ['acik', 'riskli', 'kapali'];
export const DURUM_ETIKET = { acik: 'Açık', riskli: 'Riskli', kapali: 'Kapalı' };
// CSS yüklenmezse diye yedek renkler (asıl renkler map.css değişkenlerinde)
export const DURUM_RENK = { acik: '#1e9e4a', riskli: '#e8850c', kapali: '#d32f2f' };
// Renge ek olarak çizgi deseni: riskli = kesik, kapalı = noktalı (+ ortada ✕)
export const DURUM_DESEN = { acik: '', riskli: '12 7', kapali: '2 7' };
export const TIP_ETIKET = { asfalt: 'Asfalt', stabilize: 'Stabilize', toprak: 'Toprak' };
// Yol tipi çizgi kalınlığıyla gösterilir
export const TIP_KALINLIK = { asfalt: 6, stabilize: 4, toprak: 2.5 };

const MERKEZ_R = 12; // ilçe merkezi (hastane) işaret yarıçapı
const KOY_R = 6; // köy işaret yarıçapı

// Küçük metin yardımcıları
export const kacis = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sayi = (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString('tr-TR'));
export const r1 = (v) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------------------
// Projeksiyon ve graf
// ---------------------------------------------------------------------------

/**
 * lat/lon → SVG koordinatı. Eşdikdörtgen projeksiyon:
 * boylam farkı cos(ortalama enlem) ile çarpılır ki harita yatayda geniş görünmesin.
 * Genişlik sabit, yükseklik verinin en/boy oranından hesaplanır.
 * Dönen: { points: {id: {x, y}}, width, height, geri(x, y) → [lat, lon] }
 */
export function project(nodes, { width = 1000, pad = 70 } = {}) {
  const gecerli = (nodes || []).filter(
    (n) => n && Number.isFinite(Number(n.lat)) && Number.isFinite(Number(n.lon))
  );
  if (gecerli.length === 0) return { points: {}, width, height: Math.round(width * 0.75), geri: () => [0, 0] };

  const lats = gecerli.map((n) => Number(n.lat));
  const lons = gecerli.map((n) => Number(n.lon));
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLon = Math.min(...lons), maxLon = Math.max(...lons);
  const ortLat = lats.reduce((a, b) => a + b, 0) / lats.length;
  const k = Math.cos((ortLat * Math.PI) / 180); // enlem düzeltmesi

  // Tek nokta / tek hat gibi uç durumlarda sıfıra bölmeyi önle
  const genX = Math.max((maxLon - minLon) * k, 0.01);
  const genY = Math.max(maxLat - minLat, 0.01);
  const olcek = (width - 2 * pad) / genX;
  const height = Math.round(genY * olcek + 2 * pad);
  // Veri yatayda dar kalırsa ortala
  const ofsX = (width - 2 * pad - (maxLon - minLon) * k * olcek) / 2;

  const points = {};
  for (const n of gecerli) {
    points[n.id] = {
      x: pad + ofsX + (Number(n.lon) - minLon) * k * olcek,
      y: pad + (maxLat - Number(n.lat)) * olcek, // kuzey yukarıda
    };
  }
  // Ters dönüşüm: SVG noktası → [enlem, boylam] (gerçek haritada çizmek için)
  const geri = (x, y) => [maxLat - (y - pad) / olcek, minLon + (x - pad - ofsX) / (k * olcek)];
  return { points, width, height, geri };
}

/**
 * Komşuluk listesi: her yerleşim için bağlı yollar ve karşı uçtaki yerleşim.
 * Yollar çift yönlü. Dönen: { yerlesimId: [{ yol: yolId, komsu: komsuId }] }
 */
export function buildAdjacency(edges) {
  const adj = {};
  for (const e of edges || []) {
    (adj[e.baslangic] ||= []).push({ yol: e.id, komsu: e.bitis });
    (adj[e.bitis] ||= []).push({ yol: e.id, komsu: e.baslangic });
  }
  return adj;
}

/** İkinci derece Bezier eğrisinde t (0..1) anındaki nokta */
export function bezier(p, c, q, t) {
  const a = (1 - t) * (1 - t), b = 2 * t * (1 - t), d = t * t;
  return { x: a * p.x + b * c.x + d * q.x, y: a * p.y + b * c.y + d * q.y };
}

/**
 * Yol geometrisi. Düz çizgi başka bir yerleşimin üstünden geçiyorsa
 * iki yöne birkaç kavis denenir; en az yerleşime değen (eşitse en düz) seçilir.
 * Dönen: { p, q, c } — c Bezier kontrol noktası (düz yolda orta nokta)
 */
export function roadGeometry(e, points) {
  const p = points[e.baslangic], q = points[e.bitis];
  const uzunluk = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const nx = -(q.y - p.y) / uzunluk, ny = (q.x - p.x) / uzunluk; // yola dik birim vektör
  const orta = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  const digerleri = Object.entries(points).filter(([id]) => id !== e.baslangic && id !== e.bitis);
  let enIyi = null;
  for (const k of [0, 40, -40, 80, -80, 130, -130]) {
    if (Math.abs(k) > uzunluk * 0.6) continue; // kısa yolu ilmeğe çevirme
    const c = { x: orta.x + nx * k, y: orta.y + ny * k };
    let puan = Math.abs(k) * 0.5;
    for (const [, n] of digerleri) {
      for (let t = 0.05; t < 0.96; t += 0.05) {
        const b = bezier(p, c, q, t);
        if (Math.hypot(b.x - n.x, b.y - n.y) < 15) { puan += 100; break; }
      }
    }
    if (!enIyi || puan < enIyi.puan) enIyi = { c, puan };
  }
  return { p, q, c: enIyi ? enIyi.c : orta };
}

/** Durum başına yol sayısı: { acik: n, riskli: n, kapali: n } */
export function countByStatus(edges) {
  const say = { acik: 0, riskli: 0, kapali: 0 };
  for (const e of edges || []) if (e.durum in say) say[e.durum]++;
  return say;
}

// ---------------------------------------------------------------------------
// Etiket yerleşimi (çakışmayı azaltmak için)
// ---------------------------------------------------------------------------

/** Etiket metninin kaba genişliği (SVG birimi), ölçmeden tahmin */
function metinGenisligi(metin, fs, kalin) {
  return String(metin).length * fs * (kalin ? 0.62 : 0.56);
}

/** İki dikdörtgenin kesişim alanı */
function kesisimAlani(a, b) {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Doğru parçası dikdörtgene değiyor mu? (Liang–Barsky kırpma) */
function parcaKutuyaDegiyor(p, q, r) {
  let t0 = 0, t1 = 1;
  const dx = q.x - p.x, dy = q.y - p.y;
  const kenarlar = [[-dx, p.x - r.x1], [dx, r.x2 - p.x], [-dy, p.y - r.y1], [dy, r.y2 - p.y]];
  for (const [pp, qq] of kenarlar) {
    if (pp === 0) { if (qq < 0) return false; continue; }
    const t = qq / pp;
    if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}

/**
 * Basit etiket yerleşimi: her yerleşim için 8 aday konumdan (sağ, sol, üst, alt,
 * çaprazlar) en az çakışanı seçilir. Çakışma = diğer etiketler + işaretler +
 * yol çizgileri + çerçeve dışına taşma. Önce merkezler yerleşir.
 * Dönen: { id: { x, y, anchor, fs, kutu } }
 */
export function placeLabels(nodes, points, edges, { width = 1000, height = 800 } = {}) {
  // Kavisli yolları 4 parçalı kırık çizgiyle yaklaşıkla
  const parcalar = [];
  for (const e of edges || []) {
    if (!points[e.baslangic] || !points[e.bitis]) continue;
    const { p, c, q } = roadGeometry(e, points);
    const n = [0, 0.25, 0.5, 0.75, 1].map((t) => bezier(p, c, q, t));
    for (let i = 0; i < 4; i++) parcalar.push([n[i], n[i + 1]]);
  }
  const isaretler = [];
  for (const n of nodes || []) {
    const p = points[n.id];
    if (!p) continue;
    const r = n.tur === 'merkez' ? MERKEZ_R : KOY_R;
    isaretler.push({ id: n.id, x1: p.x - r, y1: p.y - r, x2: p.x + r, y2: p.y + r });
  }

  const sirali = [...(nodes || [])].sort((a, b) => (a.tur === 'merkez' ? 0 : 1) - (b.tur === 'merkez' ? 0 : 1));
  const yerlesen = [];
  const sonuc = {};

  for (const n of sirali) {
    const p = points[n.id];
    if (!p) continue;
    const merkez = n.tur === 'merkez';
    const fs = merkez ? 15 : 13;
    const tw = metinGenisligi(n.ad, fs, merkez);
    const r = (merkez ? MERKEZ_R : KOY_R) + 4;
    const c = r * 0.75;
    // [dx, dy, anchor] — dy metnin taban çizgisine göre
    const adaylar = [
      [r, fs * 0.35, 'start'], [-r, fs * 0.35, 'end'],
      [0, -r - 2, 'middle'], [0, r + fs * 0.8, 'middle'],
      [c, -c, 'start'], [c, c + fs * 0.7, 'start'],
      [-c, -c, 'end'], [-c, c + fs * 0.7, 'end'],
    ];
    let enIyi = null;
    adaylar.forEach(([dx, dy, anchor], sira) => {
      const x = p.x + dx, y = p.y + dy;
      const x1 = anchor === 'start' ? x : anchor === 'end' ? x - tw : x - tw / 2;
      const kutu = { x1: x1 - 2, x2: x1 + tw + 2, y1: y - fs * 0.85, y2: y + fs * 0.25 };
      let puan = sira * 4; // eşitlikte sağ tarafı tercih et
      for (const k of yerlesen) puan += kesisimAlani(kutu, k) * 4;
      for (const k of isaretler) if (k.id !== n.id) puan += kesisimAlani(kutu, k) * 6;
      for (const [a, b] of parcalar) if (parcaKutuyaDegiyor(a, b, kutu)) puan += 120;
      if (kutu.x1 < 2 || kutu.y1 < 2 || kutu.x2 > width - 2 || kutu.y2 > height - 2) puan += 5000;
      if (!enIyi || puan < enIyi.puan) enIyi = { x, y, anchor, fs, kutu, puan };
    });
    yerlesen.push(enIyi.kutu);
    sonuc[n.id] = enIyi;
  }
  return sonuc;
}

// ---------------------------------------------------------------------------
// SVG üreticileri (metin döner; mount innerHTML ile basar)
// ---------------------------------------------------------------------------
function yolSvg(e, points) {
  const durum = DURUMLAR.includes(e.durum) ? e.durum : 'acik';
  const tip = TIP_KALINLIK[e.tip] ? e.tip : 'toprak';
  const { p, c, q } = roadGeometry(e, points);
  const ortak = `d="M${r1(p.x)} ${r1(p.y)}Q${r1(c.x)} ${r1(c.y)} ${r1(q.x)} ${r1(q.y)}" fill="none"`;
  const etiket = `${e.id}: ${e.baslangic_ad || e.baslangic} – ${e.bitis_ad || e.bitis}, ${DURUM_ETIKET[durum]}`;
  const { x: mx, y: my } = bezier(p, c, q, 0.5); // işaret yolun tam ortasına
  const s = 6;
  let isaret = '';
  if (durum === 'kapali') {
    // kapalı yolun ortasına ✕ (renk körleri için ek ipucu)
    isaret = `<path class="road-x" d="M${r1(mx - s)} ${r1(my - s)}L${r1(mx + s)} ${r1(my + s)}M${r1(mx + s)} ${r1(my - s)}L${r1(mx - s)} ${r1(my + s)}" stroke="${DURUM_RENK.kapali}" stroke-width="3"/>`;
  } else if (durum === 'riskli') {
    // riskli yolun ortasına "!" rozeti
    isaret = `<g class="road-warn"><circle cx="${r1(mx)}" cy="${r1(my)}" r="8" fill="${DURUM_RENK.riskli}"/><text x="${r1(mx)}" y="${r1(my + 4.5)}" text-anchor="middle" fill="#fff">!</text></g>`;
  }
  return `<g class="road st-${durum} tip-${tip}" data-road="${kacis(e.id)}">
    <path class="road-halo" ${ortak}/>
    <path class="road-line" ${ortak} stroke="${DURUM_RENK[durum]}" stroke-width="${TIP_KALINLIK[tip]}" stroke-dasharray="${DURUM_DESEN[durum]}" stroke-linecap="round"/>
    ${isaret}
    <path class="road-hit" ${ortak} stroke="transparent" stroke-width="18" tabindex="0" role="button" aria-label="${kacis(etiket)}"/>
  </g>`;
}

function dugumSvg(n, p) {
  const merkez = n.tur === 'merkez';
  const etiket = `${n.ad} (${merkez ? 'ilçe merkezi, hastane' : 'köy'})`;
  const isaret = merkez
    ? `<circle class="node-mark" cx="${r1(p.x)}" cy="${r1(p.y)}" r="${MERKEZ_R}" fill="#1d4ed8" stroke="#fff" stroke-width="2.5"/>
       <text class="node-h" x="${r1(p.x)}" y="${r1(p.y + 5)}" text-anchor="middle" fill="#fff">H</text>`
    : `<circle class="node-mark" cx="${r1(p.x)}" cy="${r1(p.y)}" r="${KOY_R}" fill="#fff" stroke="#334155" stroke-width="2"/>`;
  return `<g class="node ${merkez ? 'node-merkez' : 'node-koy'}" data-node="${kacis(n.id)}" tabindex="0" role="button" aria-label="${kacis(etiket)}">${isaret}</g>`;
}

function etiketSvg(n, l) {
  const sinif = n.tur === 'merkez' ? 'node-label is-merkez' : 'node-label';
  return `<text class="${sinif}" data-label="${kacis(n.id)}" x="${r1(l.x)}" y="${r1(l.y)}" text-anchor="${l.anchor}" font-size="${l.fs}">${kacis(n.ad)}</text>`;
}

/**
 * Grafın tüm SVG'sini metin olarak üretir. Katman sırası: yollar → işaretler → etiketler
 * (etiketler en üstte ki işaretlerin altında kalmasın).
 * Dönen: { svg, width, height, points, labels }
 */
export function renderSvg(graph, { width = 1000, pad = 70 } = {}) {
  const nodes = graph?.dugumler || [];
  const { points, height } = project(nodes, { width, pad });
  const edges = (graph?.kenarlar || []).filter((e) => points[e.baslangic] && points[e.bitis]);
  const labels = placeLabels(nodes, points, edges, { width, height });

  const yollar = edges.map((e) => yolSvg(e, points)).join('');
  const dugumler = nodes.filter((n) => points[n.id]).map((n) => dugumSvg(n, points[n.id])).join('');
  const etiketler = nodes.filter((n) => labels[n.id]).map((n) => etiketSvg(n, labels[n.id])).join('');

  const svg = `<svg class="map-svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Bitlis yerleşim ve yol haritası" xmlns="http://www.w3.org/2000/svg">
    <rect class="map-bg" x="-5000" y="-5000" width="${width + 10000}" height="${height + 10000}" fill="transparent"/>
    <g class="layer-roads">${yollar}</g>
    <g class="layer-nodes">${dugumler}</g>
    <g class="layer-labels" aria-hidden="true">${etiketler}</g>
  </svg>`;
  return { svg, width, height, points, labels };
}

// ---------------------------------------------------------------------------
// HTML üreticileri: lejant, ipucu (tooltip), yol bilgi paneli
// ---------------------------------------------------------------------------

// Lejant için küçük yol örneği
function lejantCizgi(durum, tip = 'stabilize') {
  return `<svg width="44" height="14" aria-hidden="true"><line x1="3" y1="7" x2="41" y2="7" class="road-line lg-${durum || 'tip'}" stroke="${DURUM_RENK[durum] || '#64748b'}" stroke-width="${TIP_KALINLIK[tip]}" stroke-dasharray="${DURUM_DESEN[durum] || ''}" stroke-linecap="round"/></svg>`;
}

/** Lejant: durum renkleri + sayılar, yol tipleri, merkez/köy işaretleri */
export function legendHtml() {
  return `<ul>${DURUMLAR.map((d) => `<li>${lejantCizgi(d)} ${DURUM_ETIKET[d]} <span class="map-muted">(<span data-sayac="${d}">0</span> yol)</span></li>`).join('')}</ul>
    <ul>${Object.keys(TIP_KALINLIK).map((t) => `<li>${lejantCizgi('', t)} ${TIP_ETIKET[t]}</li>`).join('')}</ul>
    <ul>
      <li><svg width="28" height="28" aria-hidden="true"><circle cx="14" cy="14" r="11" fill="#1d4ed8" stroke="#fff" stroke-width="2"/><text x="14" y="19" text-anchor="middle" class="node-h" fill="#fff">H</text></svg> İlçe merkezi (hastane)</li>
      <li><svg width="28" height="28" aria-hidden="true"><circle cx="14" cy="14" r="6" class="lg-koy" fill="#fff" stroke="#334155" stroke-width="2"/></svg> Köy</li>
    </ul>
    <p class="map-muted map-hint">Yerleşime tıkla → detay. Yola tıkla → bilgi ve durum değiştirme. Tekerlek: yakınlaştır, sürükle: kaydır.</p>`;
}

const rozet = (d) => `<span class="map-badge b-${kacis(d)}">${kacis(DURUM_ETIKET[d] || d)}</span>`;

/** Yol ipucu metni */
export function roadTooltipHtml(e) {
  if (!e) return '';
  return `<strong>${kacis(e.id)}</strong> · ${kacis(e.baslangic_ad || e.baslangic)} – ${kacis(e.bitis_ad || e.bitis)}
    <div>${sayi(e.uzunluk_km)} km · ${kacis(TIP_ETIKET[e.tip] || e.tip)}</div>
    <div>En yüksek nokta: ${sayi(e.en_yuksek_rakim_m)} m</div>
    <div>Hava bölgesi: ${kacis(e.hava_bolgesi)}</div>
    <div>Durum: ${rozet(e.durum)}</div>`;
}

/** Yerleşim ipucu metni (bağlı yol sayısı komşuluktan) */
export function nodeTooltipHtml(n, baglantiSayisi = 0) {
  if (!n) return '';
  const merkez = n.tur === 'merkez';
  return `<strong>${kacis(n.ad)}</strong> <span class="map-muted">(${kacis(n.id)})</span>
    <div>${kacis(n.ilce)} · ${merkez ? 'İlçe merkezi' : 'Köy'}</div>
    <div>Rakım: ${sayi(n.rakim_m)} m</div>
    <div>${n.hastane ? 'Hastane var' : `Nüfus: ${sayi(n.nufus)}`}</div>
    <div>Bağlı yol: ${baglantiSayisi}</div>`;
}

/** Seçili yolun bilgi paneli (butonlar mount'ta dinlenir) */
export function roadInfoHtml(e, dialogVar) {
  if (!e) return `<p class="map-muted">Ayrıntı için haritada bir yola tıklayın.</p>`;
  return `<h3>Yol ${kacis(e.id)} ${rozet(e.durum)}</h3>
    <dl class="map-dl">
      <dt>Güzergâh</dt><dd>${kacis(e.baslangic_ad || e.baslangic)} – ${kacis(e.bitis_ad || e.bitis)}</dd>
      <dt>Uzunluk</dt><dd>${sayi(e.uzunluk_km)} km</dd>
      <dt>Tip</dt><dd>${kacis(TIP_ETIKET[e.tip] || e.tip)}</dd>
      <dt>En yüksek nokta</dt><dd>${sayi(e.en_yuksek_rakim_m)} m</dd>
      <dt>Hava bölgesi</dt><dd>${kacis(e.hava_bolgesi)}</dd>
    </dl>
    <div class="map-actions">
      <button type="button" data-eylem="durum" ${dialogVar ? '' : 'disabled title="Durum penceresi kullanılamıyor"'}>Durumu değiştir</button>
      <button type="button" data-eylem="detay">Detay</button>
      <button type="button" data-eylem="kapat" class="map-link">Kapat</button>
    </div>`;
}

/**
 * Harita ekranının iskeleti. Harita kartı ekranı kaplar; denetimler üstünde
 * yüzen "cam" paneller: sol üst araç çubuğu (Harita/Şema, süzgeçler), sağ üst
 * yakınlaştırma, sol alt açılır lejant, sağda yol bilgi paneli (telefonda alttan).
 */
export function iskeletHtml(mod = 'harita') {
  const filtreler = DURUMLAR.map((d) => `<label class="map-chip chip-${d}">
      <input type="checkbox" data-filtre="${d}" checked>
      <span class="map-swatch sw-${d}"></span>${DURUM_ETIKET[d]} <b data-sayac="${d}">0</b></label>`).join('');
  const modBtn = (m, yazi) => `<button type="button" data-mod="${m}" aria-pressed="${mod === m}">${yazi}</button>`;
  return `<section class="map-view">
    <div class="map-body">
      <div class="map-canvas">
        <div class="map-status">Harita yükleniyor…</div>
        <div class="map-lf" hidden></div>
        <div class="map-tooltip" role="tooltip" hidden></div>
      </div>
      <div class="map-toolbar">
        <h2 class="map-title">Harita</h2>
        <div class="map-mode" role="group" aria-label="Görünüm">${modBtn('harita', 'Harita')}${modBtn('sema', 'Şema')}</div>
        <div class="map-filters" role="group" aria-label="Yolları duruma göre göster/gizle">${filtreler}</div>
      </div>
      <div class="map-zoom" role="group" aria-label="Yakınlaştırma">
        <button type="button" data-zoom="in" title="Yakınlaştır" aria-label="Yakınlaştır">+</button>
        <button type="button" data-zoom="out" title="Uzaklaştır" aria-label="Uzaklaştır">−</button>
        <button type="button" data-zoom="reset" title="Tüm haritayı göster" aria-label="Tüm haritayı göster">⤢</button>
      </div>
      <p class="map-notice" role="status" hidden></p>
      <details class="map-legend" open><summary>Lejant</summary>${legendHtml()}</details>
      <aside class="map-side" aria-label="Yol bilgisi">
        <div class="map-info" aria-live="polite"></div>
      </aside>
    </div>
  </section>`;
}
