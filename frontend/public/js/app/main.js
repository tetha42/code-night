// app.js — Uygulamanın giriş noktası.
// Görevleri:
//   1) Hash tabanlı yönlendirici (router): adresteki #/... kısmına göre ekranı seçer.
//   2) Her ekrana ortak bağlamı (ctx) verir: { api, ui, navigate, params, query, setQuery }
//   3) Üst bardaki yol durumu özetini (Açık / Riskli / Kapalı sayıları) günceller.
//   4) Sunucu bağlantısı yoksa üstte uyarı şeridi gösterir.
//   5) <body data-route="..."> işaretini günceller (CSS düzeni buna bakar:
//      "harita" rotasında göstergeler, diğerlerinde haritanın üstünde cam sayfalar).
//   6) Kalıcı harita sahnesi (#stage): harita bir kez kurulur, bütün sekmelerde
//      arkada yaşar; sayfalar ona yalnız "nereye bak" der (odak).

import { api, baseUi } from './bootstrap.js';

const app = document.getElementById('app');
const ozetKutusu = document.getElementById('status-summary');
const uyariKutusu = document.getElementById('conn-banner');
const sahneKutu = document.getElementById('stage');

// ---------------------------------------------------------------------
// Ortak UI: durum penceresi kaydedince üst bardaki özet ve arkadaki harita da
// yenilensin diye openStatusDialog'u sarmalıyoruz. Harita ekranı da bu sürümü alır.
// ---------------------------------------------------------------------
const ui = {
  ...baseUi,
  openStatusDialog(road, onSaved) {
    return baseUi.openStatusDialog(road, (sonuc) => {
      ozetYenile();
      sahne?.refresh?.(); // renkler her sayfada güncel kalsın
      if (onSaved) onSaved(sonuc);
    });
  },
  segmented,
  bindSegments,
  syncSegments,
};

// ---------------------------------------------------------------------
// BÖLMELİ SEÇİM (≤ 4 seçenek: durum, tip, tür, sıralama)
// Asıl değer gizli bir <select>'te durur; düğmeler onu değiştirip 'change'
// olayı yollar. Böylece ekranların FormData / change mantığı aynı kalır.
// ---------------------------------------------------------------------

// HTML üretir. secenek: { name, label, values, selected, labels, empty, glyph }
// empty = null ise "Tümü" düğmesi olmaz; glyph = true ise durum işareti eklenir.
function segmented({ name, label, values, selected = '', labels = {}, empty = 'Tümü', glyph = false, icons = {} }) {
  const esc = baseUi.escapeHtml;
  const degerler = (empty === null ? [] : ['']).concat(values || []);
  const dugmeler = degerler.map((v) => {
    const etiket = v === '' ? empty : (labels[v] || v);
    const isaret = glyph && v ? `<span class="dot dot-${esc(v)}" aria-hidden="true"></span>` : '';
    const ikon = icons[v] ? `<span class="seg-ikon" aria-hidden="true">${icons[v]}</span>` : '';
    return `<button type="button" class="seg-btn" data-seg="${esc(name)}" data-val="${esc(v)}"
      aria-pressed="${v === selected}">${isaret}${ikon}<span class="seg-txt">${esc(etiket)}</span></button>`;
  }).join('');
  return `
    <div class="filter-group">
      <span class="hud-label" id="seg-${esc(name)}">${esc(label)}</span>
      <div class="seg" role="group" aria-labelledby="seg-${esc(name)}">
        <select name="${esc(name)}" hidden tabindex="-1">${baseUi.options(values, selected, labels, empty)}</select>
        ${dugmeler}
      </div>
    </div>`;
}

// Düğmeye basınca gizli select'i güncelle ve formun change olayını tetikle
function bindSegments(form) {
  form.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn || !form.contains(btn)) return;
    const sec = form.elements[btn.dataset.seg];
    if (!sec || sec.value === btn.dataset.val) return;
    sec.value = btn.dataset.val;
    sec.dispatchEvent(new Event('change', { bubbles: true }));
  });
  syncSegments(form);
}

// Seçili düğmeyi select'in güncel değerine göre işaretle (her yüklemede çağrılır)
function syncSegments(form) {
  form.querySelectorAll('.seg-btn').forEach((btn) => {
    const sec = form.elements[btn.dataset.seg];
    btn.setAttribute('aria-pressed', String(!!sec && sec.value === btn.dataset.val));
  });
}

// ---------------------------------------------------------------------
// ROTA TABLOSU
// pattern: adres deseni (:id → params.id)
// load:    ekran modülünü gerektiğinde yükler (dinamik import)
// mount:   modülün hangi fonksiyonu çağrılacak
// name:    rota adı → body[data-route] (harita, yerlesimler, yerlesim, yollar, yol, gecmis)
// tab:     üst menüde hangi sekme aktif olacak
// title:   tarayıcı sekmesi başlığı
// ---------------------------------------------------------------------
const ROUTES = [
  {
    // Harita #app'e çizilmez: kalıcı sahnede yaşar (aşağıda "KALICI HARİTA SAHNESİ")
    pattern: '/harita', name: 'harita', tab: 'harita', title: 'Harita', sahne: true,
  },
  {
    pattern: '/yerlesimler', name: 'yerlesimler', tab: 'yerlesimler', title: 'Yerleşimler',
    load: () => import('../views/settlements.js'), mount: 'mountList',
  },
  {
    pattern: '/yerlesim/:id', name: 'yerlesim', tab: 'yerlesimler', title: 'Yerleşim detayı',
    load: () => import('../views/settlements.js'), mount: 'mountDetail',
  },
  {
    pattern: '/yollar', name: 'yollar', tab: 'yollar', title: 'Yollar',
    load: () => import('../views/roads.js'), mount: 'mountList',
  },
  {
    pattern: '/yol/:id', name: 'yol', tab: 'yollar', title: 'Yol detayı',
    load: () => import('../views/roads.js'), mount: 'mountDetail',
  },
  {
    pattern: '/gecmis', name: 'gecmis', tab: 'gecmis', title: 'Geçmiş',
    load: () => import('../views/roads.js'), mount: 'mountHistory',
  },
];

const VARSAYILAN = '/harita'; // adres boşsa açılan ekran

// "#/yollar?durum=acik" → { path: '/yollar', query: { durum: 'acik' } }
function parseHash() {
  const raw = location.hash.replace(/^#/, '') || VARSAYILAN;
  const [path, qs = ''] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs)) };
}

// Yolu rota desenleriyle tek tek karşılaştırır; eşleşeni ve parametreleri döner
function match(path) {
  const parts = path.split('/').filter(Boolean);
  for (const route of ROUTES) {
    const pp = route.pattern.split('/').filter(Boolean);
    if (pp.length !== parts.length) continue;
    const params = {};
    const ok = pp.every((p, i) => {
      if (p.startsWith(':')) {
        params[p.slice(1)] = decodeURIComponent(parts[i]);
        return true;
      }
      return p === parts[i];
    });
    if (ok) return { route, params };
  }
  return null;
}

// Başka ekrana geçiş. Aynı adrese tekrar gidilirse ekranı yeniden çizer.
function navigate(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

// Filtreler değişince adresteki sorgu kısmını günceller.
// replaceState kullanılır: ekran yeniden yüklenmez, geri tuşu da filtrelerle dolmaz.
function setQuery(query) {
  const { path } = parseHash();
  const temiz = Object.entries(query || {})
    .filter(([, v]) => v !== '' && v !== undefined && v !== null);
  const qs = new URLSearchParams(temiz).toString();
  history.replaceState(null, '', `#${path}${qs ? '?' + qs : ''}`);
}

// Üst menüde aktif sekmeyi işaretler (ekran okuyucu için aria-current)
function setActiveTab(tab) {
  document.querySelectorAll('.tabs a').forEach((a) => {
    const aktif = a.dataset.tab === tab;
    a.classList.toggle('active', aktif);
    if (aktif) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

// Sayfa düzeni işareti: <body data-route="yollar"> vb.
// Harita ekranı (map*.js / map*.css) da bu işarete güvenir.
function setRouteMark(ad) {
  document.body.dataset.route = ad || 'bulunamadi';
}

// ---------------------------------------------------------------------
// EKRAN ÇİZİMİ
// ---------------------------------------------------------------------

// Hızlı sekme geçişlerinde eski ekranın geç gelen çizimini yok saymak için sayaç
let renderSayaci = 0;

async function render() {
  const benim = ++renderSayaci;
  const guncelMi = () => benim === renderSayaci;
  const { path, query } = parseHash();
  const m = match(path);

  // Arkadaki harita bu rotaya göre bakar (yol detayı → o yol, listeler → tüm ağ)
  sahneyeBildir(m?.route.name, m?.params || {}, query);

  // Bilinmeyen adres → bulunamadı ekranı
  if (!m) {
    setActiveTab(null);
    setRouteMark(null);
    document.title = 'Bulunamadı — Kış Kalkanı';
    app.innerHTML = `
      <div class="state state-error" role="alert"><div>
        Sayfa bulunamadı: <code>${ui.escapeHtml(path)}</code>.
        <a href="#${VARSAYILAN}">Ana ekrana dön</a>
      </div></div>`;
    return;
  }

  setActiveTab(m.route.tab);
  setRouteMark(m.route.name);
  document.title = `${m.route.title} — Kış Kalkanı`;

  // Harita sekmesi: sayfa kutusu boşalır, arkadaki sahnenin göstergeleri belirir (CSS)
  if (m.route.sahne) {
    app.replaceChildren();
    if (!(await sahneKur()) && guncelMi()) {
      // Harita modülü açılamadıysa uygulamanın geri kalanı yine çalışsın
      app.innerHTML = `<div class="state">Harita görünümü şu an açılamadı.
        <a href="#/yollar">Yol listesine</a> veya <a href="#/yerlesimler">yerleşimlere</a> gidin.</div>`;
    }
    return;
  }
  app.innerHTML = ui.loadingHtml();

  // 1) Ekran modülünü yükle
  let mod;
  try {
    mod = await m.route.load();
  } catch (err) {
    if (!guncelMi()) return;
    console.error(err);
    app.innerHTML = ui.errorHtml(err);
    return;
  }
  if (!guncelMi()) return;

  const mount = mod[m.route.mount];
  if (typeof mount !== 'function') {
    app.innerHTML = ui.errorHtml(new Error(`Ekran fonksiyonu bulunamadı: ${m.route.mount}`));
    return;
  }

  // 2) Ekranın içine çizileceği taze kutu
  const el = document.createElement('div');
  el.className = `view view-${m.route.tab}`;
  app.replaceChildren(el);
  window.scrollTo(0, 0);
  app.scrollTop = 0; // geniş ekranda sayfa kendi kutusunda kayar (harita kımıldamaz)
  // Klavye/ekran okuyucu kullanıcıları için odağı yeni içeriğe taşı
  app.focus({ preventScroll: true });

  // 3) Ekranı çiz; ekrandaki yakalanmamış hatalar burada mesaj olarak gösterilir
  const ctx = { api, ui, navigate, params: m.params, query, setQuery };
  try {
    await mount(el, ctx);
  } catch (err) {
    if (!guncelMi()) return;
    console.error(err);
    el.innerHTML = ui.errorHtml(err);
    if (err?.status === 0) baglantiUyarisi(true);
  }
}

// ---------------------------------------------------------------------
// KALICI HARİTA SAHNESİ
// map.js bir kez #stage içine kurulur ve hiç kaldırılmaz (kutu DOM'da kaldıkça
// map-gl.js haritayı kapatmaz). Harita sekmesinde göstergeleri görünür; diğer
// sekmelerde göstergeler solar, harita cam sayfaların arkasında döner ve dokunmaya
// kapanır (inert). Rota değişince sahneye yalnız "nereye bak" söylenir: odak().
// ---------------------------------------------------------------------

let sahne = null; // map.js mount() dönüşü: { odak, refresh, highlightPath, ... }
let sahneSozu = null; // kurulum bir kez yapılır
let sahneIstek = null; // en son istenen odak (sahne hazır olmadan gelebilir)

// Rota → sahne odağı. Harita sekmesinde adresteki sorgu (?yol=Y05 …) uygulanır.
function sahneyeBildir(ad, params, query) {
  sahneIstek = ad === 'harita' ? { sorgu: query }
    : ad === 'yol' ? { yol: params.id }
      : ad === 'yerlesim' ? { yerlesim: params.id } : {};
  if (sahneKutu) sahneKutu.inert = ad !== 'harita'; // sayfadayken klavye/fare haritaya gitmez
  sahne?.odak?.(sahneIstek);
  sahneKur();
}

// İlk çağrıda map.js'i yükleyip kurar; başarılıysa true döner (sonrakilerde aynı söz)
function sahneKur() {
  if (sahneSozu) return sahneSozu;
  if (!sahneKutu) return Promise.resolve(false);
  const ilk = sahneIstek;
  sahneSozu = import('../views/map.js')
    // Harita sekmesiyle açıldıysa sorgu kuruluşta uygulanır (map.js ?yol= ile uçar)
    .then((mod) => mod.mount(sahneKutu, { api, ui, navigate, params: {}, query: ilk?.sorgu || {}, setQuery }))
    .then((d) => {
      sahne = d || null;
      // Kurulum sürerken başka sayfaya geçildiyse ya da sayfayla açıldıysa son odağı uygula
      if (sahneIstek && (sahneIstek !== ilk || !ilk.sorgu)) sahne?.odak?.(sahneIstek);
      return true;
    })
    .catch((err) => {
      console.error(err);
      document.body.dataset.sahne = 'yok'; // CSS: sayfalar düz koyu zeminde kalır
      return false;
    });
  return sahneSozu;
}

// ---------------------------------------------------------------------
// ÜST BAR: YOL DURUMU ÖZETİ
// Örn: "18 Açık · 8 Riskli · 4 Kapalı" — her biri ilgili filtreli listeye götürür.
// ---------------------------------------------------------------------

async function ozetYenile() {
  if (!ozetKutusu) return;
  try {
    const yollar = await api.listRoads();
    const sayilar = { acik: 0, riskli: 0, kapali: 0 };
    for (const y of yollar) if (y.durum in sayilar) sayilar[y.durum]++;

    ozetKutusu.innerHTML = ui.DURUMLAR.map((d) => `
      <a class="summary-chip summary-${d}" href="#/yollar?durum=${d}"
         title="${ui.DURUM_ETIKET[d]} yolları listele">
        <span class="dot" aria-hidden="true"></span><strong>${sayilar[d]}</strong>
        <span class="summary-label">${ui.DURUM_ETIKET[d]}</span>
      </a>`).join('');
    ozetKutusu.hidden = false;
    baglantiUyarisi(false);
  } catch (err) {
    ozetKutusu.hidden = true;
    if (err?.status === 0) baglantiUyarisi(true);
  }
}

// ---------------------------------------------------------------------
// BAĞLANTI UYARISI: backend kapalıysa üstte şerit + "Tekrar dene" butonu
// ---------------------------------------------------------------------

function baglantiUyarisi(goster) {
  if (!uyariKutusu) return;
  if (!goster) {
    uyariKutusu.hidden = true;
    return;
  }
  uyariKutusu.innerHTML = `
    Sunucuya ulaşılamıyor. Backend'in çalıştığından emin olun.
    <button type="button" class="btn btn-small" data-act="tekrar">Tekrar dene</button>`;
  uyariKutusu.hidden = false;
}

// "Tekrar dene": özeti ve mevcut ekranı yeniden yükle
uyariKutusu?.addEventListener('click', (e) => {
  if (!e.target.closest('[data-act=tekrar]')) return;
  ozetYenile();
  render();
});

// ---------------------------------------------------------------------
// YEREL SAAT: üst barda SS:DD:ss, her saniye (ekran okuyucudan gizli)
// ---------------------------------------------------------------------

function saatBaslat() {
  const saat = document.getElementById('hud-clock');
  const yazi = saat?.querySelector('.hud-clock-t');
  if (!yazi) return;
  const iki = (n) => String(n).padStart(2, '0');
  const tik = () => {
    const d = new Date();
    const metin = `${iki(d.getHours())}:${iki(d.getMinutes())}:${iki(d.getSeconds())}`;
    yazi.textContent = metin;
    saat.setAttribute('datetime', metin);
    // Bir sonraki tam saniyeye hizala (kayma olmasın)
    setTimeout(tik, 1000 - (Date.now() % 1000) + 5);
  };
  tik();
}

// ---------------------------------------------------------------------
// BAŞLAT
// ---------------------------------------------------------------------

window.addEventListener('hashchange', render);

// Adres boşsa varsayılan ekrana yönlendir (geçmişe yeni kayıt eklemeden)
if (!location.hash) history.replaceState(null, '', `#${VARSAYILAN}`);

// İlk boyamadan önce düzen işaretini koy (harita ↔ liste düzeni sıçramasın)
setRouteMark(match(parseHash().path)?.route.name);

render();
ozetYenile();
saatBaslat();

// Başka sekmede/ekipte yapılan değişiklikler için özeti 60 sn'de bir tazele
setInterval(() => {
  if (document.visibilityState === 'visible') ozetYenile();
}, 60_000);
