// app.js — Uygulamanın giriş noktası.
// Görevleri:
//   1) Hash tabanlı yönlendirici (router): adresteki #/... kısmına göre ekranı seçer.
//   2) Her ekrana ortak bağlamı (ctx) verir: { api, ui, navigate, params, query, setQuery }
//   3) Üst bardaki yol durumu özetini (Açık / Riskli / Kapalı sayıları) günceller.
//   4) Sunucu bağlantısı yoksa üstte uyarı şeridi gösterir.

import { api, ui as baseUi } from './core.js';

const app = document.getElementById('app');
const ozetKutusu = document.getElementById('status-summary');
const uyariKutusu = document.getElementById('conn-banner');

// ---------------------------------------------------------------------
// Ortak UI: durum penceresi kaydedince üst bardaki özet de yenilensin diye
// openStatusDialog'u sarmalıyoruz. Harita ekranı da bu sürümü alır.
// ---------------------------------------------------------------------
const ui = {
  ...baseUi,
  openStatusDialog(road, onSaved) {
    return baseUi.openStatusDialog(road, (sonuc) => {
      ozetYenile();
      if (onSaved) onSaved(sonuc);
    });
  },
};

// ---------------------------------------------------------------------
// ROTA TABLOSU
// pattern: adres deseni (:id → params.id)
// load:    ekran modülünü gerektiğinde yükler (dinamik import)
// mount:   modülün hangi fonksiyonu çağrılacak
// tab:     üst menüde hangi sekme aktif olacak
// title:   tarayıcı sekmesi başlığı
// ---------------------------------------------------------------------
const ROUTES = [
  {
    pattern: '/harita', tab: 'harita', title: 'Harita', optional: true,
    load: () => import('./views/map.js'), mount: 'mount',
  },
  {
    pattern: '/yerlesimler', tab: 'yerlesimler', title: 'Yerleşimler',
    load: () => import('./views/settlements.js'), mount: 'mountList',
  },
  {
    pattern: '/yerlesim/:id', tab: 'yerlesimler', title: 'Yerleşim detayı',
    load: () => import('./views/settlements.js'), mount: 'mountDetail',
  },
  {
    pattern: '/yollar', tab: 'yollar', title: 'Yollar',
    load: () => import('./views/roads.js'), mount: 'mountList',
  },
  {
    pattern: '/yol/:id', tab: 'yollar', title: 'Yol detayı',
    load: () => import('./views/roads.js'), mount: 'mountDetail',
  },
  {
    pattern: '/gecmis', tab: 'gecmis', title: 'Geçmiş',
    load: () => import('./views/roads.js'), mount: 'mountHistory',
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

  // Bilinmeyen adres → bulunamadı ekranı
  if (!m) {
    setActiveTab(null);
    document.title = 'Bulunamadı — Kış Kalkanı';
    app.innerHTML = `
      <div class="state state-error" role="alert"><div>
        Sayfa bulunamadı: <code>${ui.escapeHtml(path)}</code>.
        <a href="#${VARSAYILAN}">Ana ekrana dön</a>
      </div></div>`;
    return;
  }

  setActiveTab(m.route.tab);
  document.title = `${m.route.title} — Kış Kalkanı`;
  app.innerHTML = ui.loadingHtml();

  // 1) Ekran modülünü yükle
  let mod;
  try {
    mod = await m.route.load();
  } catch (err) {
    if (!guncelMi()) return;
    console.error(err);
    app.innerHTML = m.route.optional
      // Harita modülü henüz yoksa uygulamanın geri kalanı yine çalışsın
      ? `<div class="state">Harita görünümü henüz hazır değil.
           <a href="#/yollar">Yol listesine</a> veya <a href="#/yerlesimler">yerleşimlere</a> gidin.</div>`
      : ui.errorHtml(err);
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
        <span class="dot" aria-hidden="true"></span><strong>${sayilar[d]}</strong> ${ui.DURUM_ETIKET[d]}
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
// BAŞLAT
// ---------------------------------------------------------------------

window.addEventListener('hashchange', render);

// Adres boşsa varsayılan ekrana yönlendir (geçmişe yeni kayıt eklemeden)
if (!location.hash) history.replaceState(null, '', `#${VARSAYILAN}`);

render();
ozetYenile();

// Başka sekmede/ekipte yapılan değişiklikler için özeti 60 sn'de bir tazele
setInterval(() => {
  if (document.visibilityState === 'visible') ozetYenile();
}, 60_000);
