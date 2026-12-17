// Kış Kalkanı — 3B harita: ekrandaki yerleşim düzeni (saf yardımcılar, harita durumunu tutmaz)
// Rozetin yeri ve çakışan rozetlerin ayrılması, tıklanan noktaya en yakın yol,
// kadraj (panellerin arasına sığdırma) ve yerleşim adlarının çakışmasız yerleşimi.
// Stil ve yol verisi → map-gl-stil.js. Haritanın kurulumu ve olaylar → map-gl.js

import { DURUM_ETIKET, kacis } from './map-geo.js';

/** Çizginin uzunluğunun `oran` kadarındaki nokta: { nokta: [lat, lon], a, b } (a→b = noktanın düştüğü parça) */
function ortaBul(latlngs, oran = 0.5) {
  const k = Math.cos((latlngs[0][0] * Math.PI) / 180); // boylam düzeltmesi
  const parca = latlngs.slice(1).map((p, i) => Math.hypot(p[0] - latlngs[i][0], (p[1] - latlngs[i][1]) * k));
  let kalan = parca.reduce((x, y) => x + y, 0) * oran;
  for (let i = 0; i < parca.length; i++) {
    const [a, b] = [latlngs[i], latlngs[i + 1]];
    if (kalan <= parca[i]) {
      const t = parca[i] ? kalan / parca[i] : 0;
      return { nokta: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], a, b };
    }
    kalan -= parca[i];
  }
  const n = latlngs.length;
  return { nokta: latlngs[n - 1], a: latlngs[Math.max(0, n - 2)], b: latlngs[n - 1] };
}


// Yana kaymanın yakınlığa göre çarpanı: [yakınlık, çarpan]. Hem çizgi katmanları hem rozet bunu kullanır.
export const KAY_DURAK = [[8, 0.7], [11, 1], [15, 1.5]];
export function kayCarpan(z) {
  if (z <= KAY_DURAK[0][0]) return KAY_DURAK[0][1];
  for (let i = 1; i < KAY_DURAK.length; i++) {
    const [z0, c0] = KAY_DURAK[i - 1], [z1, c1] = KAY_DURAK[i];
    if (z <= z1) return c0 + ((c1 - c0) * (z - z0)) / (z1 - z0);
  }
  return KAY_DURAK[KAY_DURAK.length - 1][1];
}

/**
 * Durum rozetinin yeri: yolun `oran` kadarı (0,5 = ortası), çizgiyle aynı yana kaymış (rozet kendi çizgisinin üstünde dursun).
 * Kayma ekran pikselidir; o yakınlıktaki metre karşılığı kadar çizgi yönünün sağına gidilir.
 * Döner: (yakınlık) → [lon, lat]
 */
export function rozetYeri(f, oran = 0.5) {
  const { nokta: [lat, lon], a, b } = ortaBul(f.geometry.coordinates.map(([x, y]) => [y, x]), oran);
  const kay = f.properties.kay || 0, k = Math.cos((lat * Math.PI) / 180);
  const dx = (b[1] - a[1]) * k, dy = b[0] - a[0], boy = Math.hypot(dx, dy) || 1; // doğu, kuzey
  return (z) => {
    const m = (kay * kayCarpan(z) * 40075016.686 * k) / (512 * 2 ** z); // px → metre
    return [lon + ((dy / boy) * m) / (111320 * k), lat - ((dx / boy) * m) / 111320];
  };
}

// ---------------------------------------------------------------------------
// Aynı hattı paylaşan yollar: çizgiler üst üste binince alttaki yolun durumu görünmez.
// Çakışan yollara farklı yana kayma (px) verilir; ikisinin rengi de yan yana okunur.
// Kayma çizgi yönüne göredir: ortak hatta ters yönde çizilen iki yolda ekrandaki aralık
// |a + b|, aynı yönde |a − b| olur. Atama bu aralığı her çift için en az ARALIK px tutar.
// ---------------------------------------------------------------------------
const ARALIK = 5; // yan yana iki çizginin merkezleri arası (px, yakınlık 11)
const ADAY = [0, ARALIK, -ARALIK, 2 * ARALIK, -2 * ARALIK, 3 * ARALIK, -3 * ARALIK];
const ORNEK_M = 150, YAKIN_M = 40, ORTAK_EN_AZ = 2; // 2 örnek ≈ 300 m ortak hat

/** { id: [[lat, lon], ...] } → { id: kayma px }. Saf fonksiyon; sonuç girdi sırasından bağımsız. */
export function kaymaHesapla(cizgiler) {
  const k = Math.cos((38.5 * Math.PI) / 180);
  const yol = Object.keys(cizgiler).sort().map((id) => {
    const p = cizgiler[id].map(([lat, lon]) => [lon * k * 111320, lat * 111320]); // metre düzlemi
    const ornek = []; // hat boyunca eşit aralıklı (ORNEK_M) noktalar: [x, y, yön x, yön y]
    let kalan = 0; // bir sonraki örneğe kalan mesafe
    for (let i = 1; i < p.length; i++) {
      const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], boy = Math.hypot(dx, dy);
      for (; kalan <= boy; kalan += ORNEK_M) ornek.push([p[i - 1][0] + (dx * kalan) / boy, p[i - 1][1] + (dy * kalan) / boy, dx, dy]);
      kalan -= boy;
    }
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
    return { id, p, ornek, kutu: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  const uzaklik = ([x, y], [ax, ay], [bx, by]) => {
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - dx * t, y - ay - dy * t);
  };
  // a'nın örneklerinden kaçı b'nin hattına YAKIN_M'den yakın → [sayı, yön oyu (+ aynı, − ters)]
  const ortak = (a, b) => {
    let n = 0, yon = 0;
    for (const q of a.ornek) {
      const i = b.p.findIndex((s, j) => j && uzaklik(q, b.p[j - 1], s) < YAKIN_M);
      if (i < 1) continue;
      n++;
      yon += Math.sign(q[2] * (b.p[i][0] - b.p[i - 1][0]) + q[3] * (b.p[i][1] - b.p[i - 1][1]));
    }
    return [n, yon];
  };
  const ayrik = (a, b) => a.kutu[0] > b.kutu[2] + YAKIN_M || b.kutu[0] > a.kutu[2] + YAKIN_M || a.kutu[1] > b.kutu[3] + YAKIN_M || b.kutu[1] > a.kutu[3] + YAKIN_M;
  const sonuc = {};
  yol.forEach((a, i) => {
    const komsu = []; // [komşunun kayması, ters yönde mi]
    for (const b of yol.slice(0, i)) {
      if (ayrik(a, b)) continue;
      const [n1, y1] = ortak(a, b), [n2, y2] = ortak(b, a);
      if (Math.max(n1, n2) >= ORTAK_EN_AZ) komsu.push([sonuc[b.id], y1 + y2 < 0]);
    }
    sonuc[a.id] = ADAY.find((v) => komsu.every(([o, ters]) => Math.abs(ters ? v + o : v - o) >= ARALIK)) ?? 0;
  });
  return sonuc;
}

// ---------------------------------------------------------------------------
// İşaretler (HTML): hastane = halka içinde "H", köy = küçük nokta; riskli/kapalı yolda rozet
// ---------------------------------------------------------------------------
const isaretKur = (ml, map, el, konum) => new ml.Marker({ element: el, anchor: 'center', opacityWhenCovered: '0.3' }).setLngLat(konum).addTo(map);

/** Yerleşim işareti. ac(): tıklama / Enter / boşluk. Döner: { id, el, ad, merkez, m } */
export function yerlesimIsareti(ml, map, n, baglanti, ac) {
  const merkez = n.tur === 'merkez';
  const el = document.createElement('div');
  el.className = `gl-yer ${merkez ? 'gl-merkez' : 'gl-koy'}`;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', `${n.ad} (${merkez ? 'ilçe merkezi, hastane' : 'köy'}), ${baglanti} yol`);
  el.innerHTML = `<span class="gl-im">${merkez ? '<b>H</b>' : ''}</span><span class="gl-ad">${kacis(n.ad)}</span>`;
  el.addEventListener('click', (ev) => { ev.stopPropagation(); ac(); });
  el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); ac(); } });
  return { id: n.id, el, ad: el.querySelector('.gl-ad'), merkez, m: isaretKur(ml, map, el, [Number(n.lon), Number(n.lat)]) };
}

/** Riskli / kapalı yolun rozeti (renk körleri için: kapalı = ✕, riskli = !). e = yol kaydı, sec(): tıklama */
export function rozetKur(ml, map, f, e = {}, sec) {
  const { id, durum } = f.properties;
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `gl-rozet r-${durum}`;
  el.textContent = durum === 'kapali' ? '✕' : '!';
  el.setAttribute('aria-label', `${id}: ${e.baslangic_ad || ''} – ${e.bitis_ad || ''}, ${DURUM_ETIKET[durum]}`);
  el.addEventListener('click', (ev) => { ev.stopPropagation(); sec(); });
  const yerler = ROZET_ORAN.map((oran) => rozetYeri(f, oran)); // ortası + çakışırsa çizgi boyunca yedekler
  return { id, durum, el, m: isaretKur(ml, map, el, yerler[0](map.getZoom())), yerler, yer: yerler[0] };
}

// ---------------------------------------------------------------------------
// Çakışan rozetler: iki yolun ortası ekranda aynı yere düşerse rozetler üst üste biner.
// Her rozet sırayla yolunun ortasını, olmazsa çizgi boyunca biraz ilerisini/gerisini dener.
// ---------------------------------------------------------------------------
export const ROZET_ORAN = [0.5, 0.36, 0.64, 0.43, 0.57, 0.24, 0.76, 0.3, 0.7, 0.14, 0.86, 0.19, 0.81];
const ROZET_ARA = 22; // iki rozetin merkezleri arası en az (px); rozet çapı 18

/**
 * rozetler: [{ m (Marker), yerler: ROZET_ORAN sırasıyla (yakınlık) → [lon, lat], el }]
 * engeller: rozetin üstüne gelmemesi gereken noktalar [[lon, lat], ...] (hastane işaretleri)
 * Her rozete `yer` (seçilen konum fonksiyonu) yazar ve işareti oraya taşır.
 */
export function rozetleriAyir(map, rozetler, engeller = []) {
  const z = map.getZoom();
  const dolu = engeller.map((e) => map.project(e));
  const enYakin = (q) => Math.min(Infinity, ...dolu.map((o) => Math.hypot(o.x - q.x, o.y - q.y)));
  for (const r of rozetler) {
    if (r.el.hidden) continue;
    const aday = r.yerler.map((yer) => { const q = map.project(yer(z)); return { yer, q, ara: enYakin(q) }; });
    // İlk boş aday; kısa yolda hiçbiri boş değilse diğer rozetlere en uzak olanı
    const secim = aday.find((a) => a.ara >= ROZET_ARA) || aday.reduce((x, y) => (y.ara > x.ara ? y : x));
    r.yer = secim.yer;
    r.m.setLngLat(secim.yer(z));
    // Çok uzaktan bakışta rozetler yığılır: büyük ölçüde üst üste binecek rozet gizlenir (yakınlaşınca döner)
    const sikisik = secim.ara < ROZET_ARA / 2;
    r.el.classList.toggle('is-sikisik', sikisik);
    if (!sikisik) dolu.push(secim.q);
  }
}

// ---------------------------------------------------------------------------
// Tıklama: yan yana (kaymış) çizgilerde "en üstteki" değil, tıklanan noktaya EN YAKIN yol seçilir
// ---------------------------------------------------------------------------
/**
 * features: yol GeoJSON özellikleri (properties.kay = yana kayma px). nokta: { x, y } ekran px.
 * Her çizgi ekrana izdüşürülür, kendi kayması kadar sağına ötelenir ve noktaya uzaklığı ölçülür.
 * `enFazla` px içinde yol yoksa null döner.
 */
export function enYakinYol(map, features, nokta, enFazla = 14) {
  const carpan = kayCarpan(map.getZoom());
  let en = null, enUzak = enFazla;
  for (const f of features) {
    const p = f.geometry.coordinates.map((c) => map.project(c));
    const kay = (f.properties.kay || 0) * carpan;
    for (let i = 1; i < p.length; i++) {
      const dx = p[i].x - p[i - 1].x, dy = p[i].y - p[i - 1].y, boy = Math.hypot(dx, dy) || 1;
      // Ekranda (y aşağı) yönün sağı = (−dy, dx)
      const ax = p[i - 1].x - (dy / boy) * kay, ay = p[i - 1].y + (dx / boy) * kay;
      const t = Math.max(0, Math.min(1, ((nokta.x - ax) * dx + (nokta.y - ay) * dy) / (boy * boy)));
      const uzak = Math.hypot(nokta.x - ax - dx * t, nokta.y - ay - dy * t);
      if (uzak < enUzak) { enUzak = uzak; en = f.properties.id; }
    }
  }
  return en;
}

// ---------------------------------------------------------------------------
// Kadraj: noktaların ekrandaki kutusu panellerin arasındaki boş alanı doldursun
// ---------------------------------------------------------------------------
/**
 * Eğik bakışta uzak kısım küçük görünür; fitBounds bunu bilmez. Bu yüzden noktalar ekrana
 * izdüşürülür, yakınlık ve merkez birkaç adımda düzeltilir. Kamera yerinde bırakılır,
 * hedef kamera döner. p = kenar boşlukları (px), yazi[i] = i. noktanın sağındaki ad genişliği.
 */
export function kadrajHesapla(map, noktalar, p, { pitch, bearing }, enFazla = 15, yazi = []) {
  const once = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
  const { clientWidth: W, clientHeight: H } = map.getContainer();
  const pay = 16; // işaretin kendi yarıçapı + nefes payı
  const alan = { x1: p.left + pay, x2: W - p.right - pay, y1: p.top + pay, y2: H - p.bottom - pay };
  const lon = noktalar.map((n) => n[0]), lat = noktalar.map((n) => n[1]);
  const orta = [(Math.min(...lon) + Math.max(...lon)) / 2, (Math.min(...lat) + Math.max(...lat)) / 2];
  map.jumpTo({ center: orta, pitch, bearing, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
  for (let i = 0; i < 5; i++) {
    const ek = noktalar.map((n) => map.project(n));
    const x1 = Math.min(...ek.map((q) => q.x)), x2 = Math.max(...ek.map((q, k) => q.x + (yazi[k] || 0)));
    const y1 = Math.min(...ek.map((q) => q.y)), y2 = Math.max(...ek.map((q) => q.y));
    const f = Math.min(4, Math.max(0.25, Math.min((alan.x2 - alan.x1) / Math.max(30, x2 - x1), (alan.y2 - alan.y1) / Math.max(30, y2 - y1))));
    // Kutunun ortası alanın ortasına gelsin: o kadar kaydırılmış ekran noktası yeni merkez olur
    const dx = (x1 + x2) / 2 - (alan.x1 + alan.x2) / 2, dy = (y1 + y2) / 2 - (alan.y1 + alan.y2) / 2;
    map.jumpTo({ center: map.unproject([W / 2 + dx, H / 2 + dy]), zoom: Math.min(enFazla, map.getZoom() + Math.log2(f) * 0.92) });
  }
  const hedef = { center: map.getCenter(), zoom: map.getZoom(), pitch, bearing };
  map.jumpTo(once);
  return hedef;
}

// ---------------------------------------------------------------------------
// Yerleşim adları: çakışma önleyici yerleşim (ekran pikselinde, her kamera hareketinden sonra)
// ---------------------------------------------------------------------------
/**
 * isaretler: [{ el, ad, merkez }] — el = işaretin kökü, ad = ad yazısı.
 * alan: panellerin kapatmadığı ekran bölgesi {x1, x2, y1, y2}; ad bunun dışına taşmasın.
 * engel: adın üstüne binmemesi gereken başka öğeler (yol rozetleri).
 * Sağ, sol, üst, alt sırayla denenir; köy adı hiçbir yere sığmazsa gizlenir
 * (gerçek haritalardaki gibi: yakınlaşınca yer açılır). Hastane adları her zaman görünür.
 */
export function etiketleriYerlestir(isaretler, alan, engel = []) {
  // Ekranda kaplanan kutular: önce rozetler
  const dolu = engel.filter((el) => !el.hidden && !el.classList.contains('is-sikisik')).map((el) => {
    const k = el.getBoundingClientRect();
    return { x1: k.left, x2: k.right, y1: k.top, y2: k.bottom };
  });
  const cakisir = (k) => dolu.some((o) => k.x1 < o.x2 && k.x2 > o.x1 && k.y1 < o.y2 && k.y2 > o.y1);
  // Önce bütün işaretlerin kendisi: hiçbir ad başka bir işaretin üstüne yazılmasın
  const merkezler = isaretler.map((i) => {
    const k = i.el.getBoundingClientRect();
    const c = { x: k.left + k.width / 2, y: k.top + k.height / 2, r: i.merkez ? 12 : 5 };
    dolu.push({ x1: c.x - c.r, x2: c.x + c.r, y1: c.y - c.r, y2: c.y + c.r });
    return c;
  });
  // Hastaneler önce yer seçer
  const sira = isaretler.map((i, k) => [i, merkezler[k]]).sort((a, b) => b[0].merkez - a[0].merkez);
  for (const [i, c] of sira) {
    const w = i.ad.offsetWidth, h = i.ad.offsetHeight, bos = c.r + 6;
    const yer = {
      sag: { x1: c.x + bos, x2: c.x + bos + w, y1: c.y - h / 2, y2: c.y + h / 2 },
      sol: { x1: c.x - bos - w, x2: c.x - bos, y1: c.y - h / 2, y2: c.y + h / 2 },
      ust: { x1: c.x - w / 2, x2: c.x + w / 2, y1: c.y - bos - h, y2: c.y - bos },
      alt: { x1: c.x - w / 2, x2: c.x + w / 2, y1: c.y + bos, y2: c.y + bos + h },
    };
    const icinde = (k) => !alan || (k.x1 >= alan.x1 && k.x2 <= alan.x2 && k.y1 >= alan.y1 && k.y2 <= alan.y2);
    // Hastane adı geniş ekranda her zaman yazılır; dar ekranda (telefon) yer yoksa o da gizlenir
    const dar = alan && alan.x2 - alan.x1 < 520;
    const secim = Object.keys(yer).find((k) => icinde(yer[k]) && !cakisir(yer[k])) || (i.merkez && !dar ? 'sag' : null);
    i.el.dataset.yon = secim || 'sag'; // CSS adı bu yöne koyar (map-gl.css)
    i.ad.classList.toggle('ad-gizli', !secim);
    if (secim) dolu.push(yer[secim]);
  }
}
