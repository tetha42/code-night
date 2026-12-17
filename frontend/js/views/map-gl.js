// Kış Kalkanı — Gerçek harita: 3B arazi (MapLibre GL JS, WebGL)
// MapLibre depoya konmaz; ilk kullanımda CDN'den (unpkg, sabit sürüm) yüklenir.
// Varsayılan: "Arazi 3B" — koyu tonlu uydu görüntüsü yükseklik verisiyle 3B arazi olarak,
// eğik kamera, ufukta sis. Yollar arazinin üstüne serilir; işaretler HTML'dir.
// WebGL yoksa / CDN engelliyse / karolar gelmezse map.js otomatik olarak SVG şemaya döner.
// Stil ve veri tanımları → map-gl-stil.js. Ekran iskeleti ve paneller → map.js

import { DURUM_ETIKET, kacis } from './map-geo.js';
import {
  geometriHazir, rozetYeri, renkler, stilKur, yolGeoJson, opaklik, kadrajHesapla,
  YOL_KATMAN, AKIS_ADIM, UYDU_BOYA, ABARTI, etiketleriYerlestir,
} from './map-gl-stil.js';


// ---------------------------------------------------------------------------
// MapLibre'yi CDN'den yükleme
// ---------------------------------------------------------------------------
const SURUM = '6.22.0'; // sabit sürüm: CDN'deki dosya değişmez
const CDN = `https://unpkg.com/maplibre-gl@${SURUM}/dist/`;
const CSS_SRI = 'sha384-JF+nm1xJ1Wse+O5mj+7zpKoPWmNhYx6UJf/zX+dqkO6GfbdjW/xnduVFSSPStPdA';
let yukleme = null; // aynı dosyalar iki kez indirilmesin
let denemeNo = 0;

/** Tarayıcı WebGL2 açabiliyor mu? (MapLibre 6 WebGL2 ister) Deneme bağlamı hemen bırakılır. */
function webgl2Var() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

function cssEkle() {
  if (document.querySelector('link[data-maplibre]')) return Promise.resolve();
  return new Promise((tamam, hata) => {
    const el = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: CDN + 'maplibre-gl.css' });
    el.integrity = CSS_SRI;
    el.crossOrigin = 'anonymous';
    el.dataset.maplibre = '1';
    el.onload = () => tamam();
    el.onerror = () => { el.remove(); hata(new Error('MapLibre CSS indirilemedi')); };
    document.head.append(el);
  });
}

/**
 * MapLibre'yi yükler, modülü döner. `ms` içinde bitmezse ya da WebGL2 yoksa hata verir
 * (çağıran şemaya düşer). Yol geometrisi de aynı anda indirilir.
 */
export function glYukle(ms = 6000) {
  if (!webgl2Var()) return Promise.reject(new Error('Bu cihazda WebGL2 kullanılamıyor'));
  if (!yukleme) {
    const ek = denemeNo++ ? `?tekrar=${denemeNo}` : ''; // başarısız denemeden sonra önbelleği atla
    yukleme = Promise.all([import(CDN + 'maplibre-gl.mjs' + ek), cssEkle(), geometriHazir()])
      .then(([ml]) => {
        if (!ml?.Map) throw new Error('MapLibre yüklendi ama Map bulunamadı');
        return ml;
      });
    yukleme.catch(() => { yukleme = null; }); // sonra tekrar denenebilsin
  }
  const sure = new Promise((_, hata) => setTimeout(() => hata(new Error('3B harita zaman aşımı')), ms));
  return Promise.race([yukleme, sure]);
}

// ---------------------------------------------------------------------------
// Harita kurulumu
// ---------------------------------------------------------------------------
const EGIM = 60; // 3B bakış eğimi (derece)
const YON = 14; // 3B bakış yönü: hafif kuzeydoğu → Van Gölü ve Süphan arkada, Bitlis vadisi önde
const IZOLE_YOK = new Set();

/**
 * MapLibre haritasını `kap` içine kurar. olaylar: { yolSec(id), yerlesimAc(id), bosluk() }
 * Dönen denetleyici (map.js kullanır, eski Leaflet sürümüyle aynı). olaylar.hareket(konum) isteğe bağlı:
 *   ciz, filtre, sec, vurgula, zoom, karoBekle, git, zemin, boyutla
 * Ek: kuzey(), egim(), setIzole(ids), konum(), zeminAd(), yokEt()
 */
export function haritaKur(ml, kap, olaylar) {
  const az = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; // hareket azaltma
  const r = renkler();
  const map = new ml.Map({
    container: kap,
    style: stilKur(r),
    center: [42.3, 38.55], zoom: 8.4, pitch: 0, bearing: 0,
    minZoom: 6.5, maxZoom: 16.5, maxPitch: 72,
    maxBounds: [[40.4, 37.3], [44.4, 39.9]], // Bitlis ve çevresinin dışına kaçılmasın
    renderWorldCopies: false,
    fadeDuration: az ? 0 : 250,
    attributionControl: { compact: false },
    canvasContextAttributes: { antialias: true },
  });

  kap.harita = map; // hata ayıklama ve testler için (konsoldan: $('.map-lf').harita)

  // Kenar kararması: tuvalin üstünde, işaretlerin altında (işaretler sonra eklenir)
  const perde = document.createElement('div');
  perde.className = 'gl-perde';
  map.getCanvasContainer().append(perde);

  const d = { secili: null, vurgu: [], filtre: {}, izole: IZOLE_YOK, zemin: 'arazi' };
  const sayac = { yuklenen: {}, hata: {}, genel: null }; // kaynak başına karo sayısı
  let yuklendi = false, yokEdildi = false, demYok = false;
  let veri = yolGeoJson(null), kenarlar = {}, sinir = null;
  let ilkUcus = true, elle = false; // elle: kullanıcı kamerayı oynattı mı
  let isaretler = []; // { id, el, ad, merkez, m }
  let rozetler = []; // { id, el, m }

  // ---- karo ve hata sayacı (geri düşme kararı için) ----
  map.on('data', (e) => {
    if (e.dataType === 'source' && e.tile && e.sourceId) sayac.yuklenen[e.sourceId] = (sayac.yuklenen[e.sourceId] || 0) + 1;
  });
  map.on('error', (e) => {
    const id = e.sourceId;
    if (!id) { sayac.genel = e.error?.message || 'hata'; return; }
    sayac.hata[id] = (sayac.hata[id] || 0) + 1;
    // Yükseklik verisi gelmiyorsa ama görüntü geliyorsa: düz haritaya geç
    if ((id === 'dem' || id === 'golge') && !demYok && !sayac.yuklenen.dem && sayac.hata[id] >= 3) {
      demYok = true;
      if (yuklendi) zeminUygula(false);
    }
  });

  // Stil hazır (karolar gelmeden): yollar ve zemin ayarı hemen uygulanır
  map.on('style.load', () => {
    yuklendi = true;
    map.getSource('yollar').setData(veri);
    zeminUygula(false);
    hepsiniUygula();
  });

  // ---- kenar boşlukları: paneller haritanın üstünde yüzer ----
  function kenar() {
    const b = olaylar.bosluk?.() || {};
    const p = { top: b.ust ?? 12, left: b.sol ?? 12, right: b.sag ?? 12, bottom: b.alt ?? 12 };
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    // Boşluklar tuvali aşmasın (dar pencerede fitBounds hata vermesin)
    const kx = Math.min(1, (w - 120) / Math.max(1, p.left + p.right));
    const ky = Math.min(1, (h - 120) / Math.max(1, p.top + p.bottom));
    for (const [k, f] of [['left', kx], ['right', kx], ['top', ky], ['bottom', ky]]) p[k] = Math.max(0, Math.round(p[k] * f));
    return p;
  }
  const bakis = () => (d.zemin === 'arazi' ? { pitch: EGIM, bearing: YON } : { pitch: 0, bearing: 0 }); // yükseklik yoksa da eğik

  // Kadraj hesabı (eğik bakışta panellerin arasına sığdırma) → map-gl-stil.js
  const kadraj = (noktalar, bak, enFazla, yazi) => kadrajHesapla(map, noktalar, kenar(), bak, enFazla, yazi);

  /** Tüm yerleşimleri panellerin arasındaki boş alana sığdır */
  function sigdir(sure = 0) {
    if (!sinir || yokEdildi) return;
    // Adlar işaretin sağına yazılır: her yerleşimin ad genişliği de kadraja katılır
    const k = kadraj(sinir, bakis(), 15, isaretler.map((i) => i.ad.offsetWidth + 20));
    k.zoom += 0.25; // ağ ekranı biraz daha doldursun (kenardaki köy adları taşabilir)
    (az || !sure) ? map.jumpTo(k) : map.easeTo({ ...k, duration: sure, essential: true });
  }

  // İlk açılış: yüksekten, düz bakıştan eğik bakışa kısa bir süzülme (hareket azaltılmışsa yok)
  function ucusBaslat() {
    ilkUcus = false;
    sigdir(0);
    if (az || d.zemin !== 'arazi') return;
    const son = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    map.jumpTo({ zoom: son.zoom - 1.2, pitch: 8, bearing: son.bearing - 24 });
    map.easeTo({ ...son, duration: 2400, easing: (t) => 1 - (1 - t) ** 3, essential: true });
  }

  // Kullanıcı elle oynatana kadar pencere boyutu değişince yeniden sığdır
  for (const ad of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart']) map.on(ad, (e) => { if (e.originalEvent) elle = true; });
  // Rozet, yana kaymış çizgisinin üstünde kalsın: kayma piksel olduğundan yeri yakınlıkla değişir
  map.on('zoom', () => { for (const z of rozetler) z.m.setLngLat(z.yer(map.getZoom())); });
  map.on('resize', () => { if (!elle && !ilkUcus) sigdir(0); });
  /** Kamera merkezi ve yakınlık (HUD'daki küçük koordinat göstergesi için) */
  const konum = () => { const c = map.getCenter(); return { lat: c.lat, lon: c.lng, zoom: map.getZoom() }; };
  map.on('moveend', () => {
    if (yorungede && performance.now() - sonEtiket < 500) return; // yörüngede etiketleri seyrek yerleştir
    sonEtiket = performance.now(); etiketYerlestir(); if (!yorungede) olaylar.hareket?.(konum());
  });

  // ---- dokunma / tıklama: yol seç (geniş görünmez çizgi + kutu sorgusu) ----
  map.on('click', (ev) => {
    if (ev.originalEvent?.target?.closest?.('.gl-yer, .gl-rozet')) return; // işaretin kendi tıklaması var
    const { x, y } = ev.point;
    // Önce tam nokta (en üstteki yol), yoksa çevresindeki 16 px'lik kutu
    const f = map.queryRenderedFeatures([x, y], { layers: ['yol-hit'] }).concat(
      map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: ['yol-hit'] }));
    if (f.length) olaylar.yolSec(f[0].properties.id);
  });
  map.on('mouseenter', 'yol-hit', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'yol-hit', () => { map.getCanvas().style.cursor = ''; });

  // ---- yerleşim işaretleri: hastane = halka içinde "H", köy = küçük nokta; ad her zaman görünür ----
  function yerlesimIsaret(n, baglanti) {
    const merkez = n.tur === 'merkez';
    const el = document.createElement('div');
    el.className = `gl-yer ${merkez ? 'gl-merkez' : 'gl-koy'}`;
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `${n.ad} (${merkez ? 'ilçe merkezi, hastane' : 'köy'}), ${baglanti} yol`);
    el.innerHTML = `<span class="gl-im">${merkez ? '<b>H</b>' : ''}</span><span class="gl-ad">${kacis(n.ad)}</span>`;
    const ac = (ev) => { ev.stopPropagation(); olaylar.yerlesimAc(n.id); };
    el.addEventListener('click', ac);
    el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ac(ev); } });
    const m = new ml.Marker({ element: el, anchor: 'center', opacityWhenCovered: '0.3' })
      .setLngLat([Number(n.lon), Number(n.lat)]).addTo(map);
    return { id: n.id, el, ad: el.querySelector('.gl-ad'), merkez, m };
  }

  // Riskli / kapalı yolun ortasında işaret (renk körleri için: kapalı = ✕, riskli = !)
  function yolRozeti(f) {
    const { id, durum } = f.properties;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `gl-rozet r-${durum}`;
    el.textContent = durum === 'kapali' ? '✕' : '!';
    const e = kenarlar[id] || {};
    el.setAttribute('aria-label', `${id}: ${e.baslangic_ad || ''} – ${e.bitis_ad || ''}, ${DURUM_ETIKET[durum]}`);
    el.addEventListener('click', (ev) => { ev.stopPropagation(); olaylar.yolSec(id); });
    const yer = rozetYeri(f);
    const m = new ml.Marker({ element: el, anchor: 'center', opacityWhenCovered: '0.3' }).setLngLat(yer(map.getZoom())).addTo(map);
    return { id, el, m, yer };
  }

  // Ad yerleşimi (çakışma önleme) → map-gl-stil.js
  function etiketYerlestir() {
    if (yokEdildi || kap.hidden) return;
    const p = kenar(), k = kap.getBoundingClientRect(); // panellerin kapatmadığı bölge (ekran px)
    const alan = { x1: k.left + p.left, x2: k.right - p.right, y1: k.top + p.top, y2: k.bottom - p.bottom };
    etiketleriYerlestir(isaretler, alan, rozetler.map((z) => z.el));
  }

  /** Grafı (yeniden) çizer. Kamera yalnız ilk çizimde ayarlanır. */
  function ciz(graph, adj = {}) {
    if (yokEdildi) return;
    const nodes = (graph?.dugumler || []).filter((n) => Number.isFinite(Number(n.lat)) && Number.isFinite(Number(n.lon)));
    kenarlar = Object.fromEntries((graph?.kenarlar || []).map((e) => [e.id, e]));
    veri = yolGeoJson(graph);
    if (yuklendi) map.getSource('yollar').setData(veri);
    for (const x of [...isaretler, ...rozetler]) x.m.remove();
    isaretler = nodes.map((n) => yerlesimIsaret(n, (adj[n.id] || []).length));
    rozetler = veri.features.filter((f) => f.properties.durum !== 'acik').map(yolRozeti);
    if (nodes.length && !sinir) {
      sinir = nodes.map((n) => [Number(n.lon), Number(n.lat)]); // kadraj noktaları
      if (ilkUcus) ucusBaslat(); // karolar gelirken süzülme başlar
    }
    hepsiniUygula();
    requestAnimationFrame(etiketYerlestir);
  }

  // ---- görünürlük, seçim ve rota vurgusu: katman süzgeçleri + saydamlık ----
  const gorunurMu = (e) => !!e && d.filtre[e.durum] !== false && (!d.filtre.tip || e.tip === d.filtre.tip);

  function hepsiniUygula() {
    if (!yuklendi || yokEdildi) return;
    const durumlar = ['acik', 'riskli', 'kapali'].filter((x) => d.filtre[x] !== false);
    const gorunur = ['all', ['in', ['get', 'durum'], ['literal', durumlar]]];
    if (d.filtre.tip) gorunur.push(['==', ['get', 'tip'], d.filtre.tip]);
    const sec = ['==', ['get', 'id'], d.secili || ''];
    const tut = d.vurgu.length ? [...d.vurgu, ...(d.secili ? [d.secili] : [])] : null; // soluklaşmayanlar
    for (const k of YOL_KATMAN) {
      const taban = k.id === 'yol-rota' ? ['in', ['get', 'id'], ['literal', d.vurgu]]
        : k.taban === false ? sec : k.taban;
      map.setFilter(k.id, ['all', taban, gorunur]);
      if (k.opak) map.setPaintProperty(k.id, 'line-opacity', opaklik(k.opak, tut));
    }
    // İşaretler: gizli yolun rozeti gizlenir; rota varken rotaya değmeyen yerleşimler soluk
    const dugum = new Set(tut ? tut.flatMap((id) => [kenarlar[id]?.baslangic, kenarlar[id]?.bitis]) : []);
    for (const z of rozetler) {
      z.el.hidden = !gorunurMu(kenarlar[z.id]);
      z.el.classList.toggle('is-soluk', !!tut && !tut.includes(z.id));
    }
    for (const i of isaretler) {
      i.el.classList.toggle('is-soluk', !!tut && !dugum.has(i.id));
      i.el.classList.toggle('is-izole', d.izole.has(i.id));
    }
    etiketYerlestir(); // gizlenen rozetler ad için yer açar
    akisBasla();
  }

  // Seçili yolda akan kesikler (requestAnimationFrame; seçim yoksa / hareket azaltılmışsa durur)
  let akisRaf = 0, akisKare = 0, akisZaman = 0;
  function akisBasla() {
    if (akisRaf || az || !d.secili || !yuklendi || yokEdildi) return;
    akisRaf = requestAnimationFrame(akis);
  }
  function akis(t) {
    akisRaf = 0;
    if (!d.secili || yokEdildi || kap.hidden || !kap.isConnected) return;
    if (t - akisZaman > 60) {
      akisZaman = t;
      akisKare = (akisKare + 1) % AKIS_ADIM.length;
      map.setPaintProperty('yol-akis', 'line-dasharray', AKIS_ADIM[akisKare]);
    }
    akisRaf = requestAnimationFrame(akis);
  }

  // Drone yörüngesi: odak (harita merkezi) sabit, kamera yavaşça döner; dokununca durur, 6 sn sonra sürer
  const TUR_HIZI = 1.5; // derece/saniye → tam tur 4 dakika
  let yorungeRaf = 0, sonKare = 0, sonDokunma = 0, sonEtiket = 0, yorungede = false;
  const dokunuldu = () => { sonDokunma = performance.now(); };
  for (const ad of ['pointerdown', 'wheel', 'touchstart', 'keydown']) kap.addEventListener(ad, dokunuldu, { passive: true });
  function yorunge(t) {
    if (yokEdildi) return;
    const dt = Math.min(t - sonKare, 100); sonKare = t;
    const bosta = yuklendi && d.zemin === 'arazi' && !document.hidden && !kap.hidden && t - sonDokunma > 6000 && !map.isMoving();
    if (bosta) { yorungede = true; map.setBearing(map.getBearing() + (TUR_HIZI * dt) / 1000); yorungede = false; }
    yorungeRaf = requestAnimationFrame(yorunge);
  }
  if (!az) yorungeRaf = requestAnimationFrame(yorunge);

  function filtre(f = {}) { d.filtre = { ...f }; hepsiniUygula(); }
  function sec(id) { d.secili = id || null; hepsiniUygula(); }
  function vurgula(ids = []) { d.vurgu = (ids || []).map(String); hepsiniUygula(); }
  /** Hastaneye ulaşamayan köyler (HUD verir): yavaş kırmızı nabız halkası */
  function setIzole(ids = []) { d.izole = new Set((ids || []).map(String)); hepsiniUygula(); }

  /** Yola uç: yolu panellerin arasındaki alana getirir (eğim ve yön korunur) */
  function git(id) {
    const f = veri.features.find((x) => x.properties.id === id);
    if (!f || yokEdildi) return;
    ilkUcus = false; // ?yol= ile açıldıysa açılış süzülmesi yerine doğrudan yola gidilir
    elle = true;
    const k = kadraj(f.geometry.coordinates, { pitch: map.getPitch(), bearing: map.getBearing() }, 12.5);
    if (az) map.jumpTo(k);
    else map.flyTo({ ...k, duration: 1500, curve: 1.2, essential: true });
  }

  function zoom(z) {
    const sure = az ? 0 : 300;
    if (z === 'in') map.zoomIn({ duration: sure });
    else if (z === 'out') map.zoomOut({ duration: sure });
    else if (z === 'reset') { elle = false; sigdir(900); }
  }
  /** Pusula: kuzeyi yukarı getir */
  function kuzey() { dokunuldu(); map.easeTo({ bearing: 0, duration: az ? 0 : 700 }); }
  /** Eğim düğmesi: 3B eğik ↔ tepeden düz. Yeni durumda eğikse true döner. */
  function egim() {
    const egik = map.getPitch() < 10;
    map.easeTo({ pitch: egik ? EGIM : 0, duration: az ? 0 : 800 });
    return egik;
  }

  /** Zemin: "arazi" (3B, varsayılan) · "uydu" (düz, doğal tonlu) · "sade" (koyu OSM) */
  function zemin(ad) {
    const ad2 = ad === 'arazi3b' || ad === '3b' ? 'arazi' : ad;
    if (!UYDU_BOYA[ad2] && ad2 !== 'sade') return;
    d.zemin = ad2;
    if (yuklendi) zeminUygula(true);
  }
  function zeminUygula(kamera) {
    const uydu = d.zemin !== 'sade', ucBoyut = d.zemin === 'arazi' && !demYok;
    map.setLayoutProperty('uydu', 'visibility', uydu ? 'visible' : 'none');
    map.setLayoutProperty('sade', 'visibility', uydu ? 'none' : 'visible');
    map.setLayoutProperty('golge', 'visibility', ucBoyut ? 'visible' : 'none');
    for (const [k, v] of Object.entries(UYDU_BOYA[d.zemin === 'uydu' ? 'uydu' : 'arazi'])) map.setPaintProperty('uydu', k, v);
    map.setTerrain(ucBoyut ? { source: 'dem', exaggeration: ABARTI } : null);
    if (kamera) map.easeTo({ ...bakis(), duration: az ? 0 : 1100, essential: true });
  }

  /**
   * Karo (harita resmi) geldi mi? `ms` içinde stil yüklenip en az bir zemin karosu gelirse true.
   * Hiç gelmezse, çok hata olursa ya da stil açılamazsa false → çağıran şemaya düşer.
   */
  function karoBekle(ms = 6000) {
    return new Promise((sonuc) => {
      const bas = Date.now();
      const bak = () => {
        if (yokEdildi) return sonuc(true); // görünüm kapandı: geri düşmeye gerek yok
        const k = d.zemin === 'sade' ? 'sade' : 'uydu';
        if (sayac.yuklenen[k] > 0) return sonuc(true);
        if (sayac.hata[k] >= 4 || (sayac.genel && !yuklendi) || Date.now() - bas > ms) return sonuc(false);
        setTimeout(bak, 150);
      };
      bak();
    });
  }

  /** Tüm GL kaynaklarını bırakır (görünüm kapanınca kendiliğinden de çağrılır) */
  function yokEt() {
    if (yokEdildi) return;
    yokEdildi = true;
    cancelAnimationFrame(akisRaf);
    cancelAnimationFrame(yorungeRaf);
    clearInterval(bekci);
    isaretler = [];
    rozetler = [];
    try { map.remove(); } catch { /* zaten kapanmış */ }
  }
  // Kabuk başka sayfaya geçince kutu DOM'dan çıkar → haritayı kapat
  const bekci = setInterval(() => { if (!kap.isConnected) yokEt(); }, 2000);

  const denetci = {
    ciz, filtre, sec, vurgula, zoom, karoBekle, git, zemin, kuzey, egim, setIzole, yokEt, konum,
    destroy: yokEt,
    zeminAd: () => d.zemin, // seçili zemin: "arazi" | "uydu" | "sade"
    boyutla: () => { if (yokEdildi) return; map.resize(); etiketYerlestir(); akisBasla(); },
  };
  kap.denetci = denetci; // hata ayıklama ve testler için
  return denetci;
}
