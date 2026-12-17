// core.js — Uygulamanın ortak çekirdeği. İki bölümden oluşur:
//   1) API katmanı: TÜM veri istekleri buradan geçer. Açılışta bir kez
//      veri kaynağı seçilir: backend varsa o, yoksa tarayıcıdaki demo kaynağı.
//   2) UI yardımcıları: HTML kaçışı, durum rozeti, bildirim, durum değiştirme penceresi.
// Ekranlar (views) bu dosyayı doğrudan içe aktarmaz; app.js onlara
// ctx.api ve ctx.ui olarak bu bölümleri verir.

// =====================================================================
// 1) API KATMANI
// =====================================================================

// GÖRELİ adres ("/api" değil): site bir alt yolda (/<repo>/) yayınlansa da
// istek sayfanın yanındaki api/ adresine gider. Backend'de bu yine /api olur.
const BASE = 'api';

// Sunucudan gelen hatayı taşıyan özel hata tipi.
// .status = HTTP kodu (0 = ağ hatası), .kod = makine kodu, .message = Türkçe mesaj
export class ApiError extends Error {
  constructor(status, message, kod) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.kod = kod;
  }
}

// Ortak istek fonksiyonu: JSON gönderir/alır.
// Hata gövdesi sözleşmesi: { hata: { kod, mesaj } }
async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(BASE + path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
  } catch {
    // fetch sadece ağ hatasında fırlatır (sunucu kapalı vb.)
    throw new ApiError(0, 'Sunucuya ulaşılamadı. Backend çalışıyor mu?', 'AG_HATASI');
  }

  // Gövdeyi güvenli biçimde JSON olarak oku (boş veya bozuk olabilir)
  let body = null;
  const text = await res.text();
  if (text) {
    try { body = JSON.parse(text); } catch { body = null; }
  }

  if (!res.ok) {
    const mesaj = body?.hata?.mesaj || `İstek başarısız (HTTP ${res.status})`;
    throw new ApiError(res.status, mesaj, body?.hata?.kod);
  }
  return body;
}

// Boş olmayan parametrelerden sorgu metni üretir: {a:1,b:''} → "?a=1"
function query(params = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

const enc = encodeURIComponent;

// Gerçek backend'e giden API fonksiyonları
const sunucuApi = {
  // Harita için tüm düğüm ve kenarlar: { dugumler, kenarlar }
  getGraph: () => request('/graf'),

  // Filtre seçenekleri: { ilceler, durumlar, tipler, hava_bolgeleri }
  getMeta: () => request('/meta'),

  // Yerleşim listesi. params: { ilce, tur, sirala: rakim|nufus|ad, yon: asc|desc }
  listSettlements: (params) => request('/yerlesimler' + query(params)),

  // Tek yerleşim + bagli_yollar + komsular (yoksa 404)
  getSettlement: (id) => request(`/yerlesimler/${enc(id)}`),

  // Yol listesi. params: { durum, tip, hava_bolgesi } — birlikte kullanılabilir
  listRoads: (params) => request('/yollar' + query(params)),

  // Tek yol (yoksa 404)
  getRoad: (id) => request(`/yollar/${enc(id)}`),

  // Yol durumunu elle değiştirir; sunucu geçmişe kayıt yazar.
  // Dönen: { yol, gecmis_kaydi }. Hatalar: 404 yol yok, 400 geçersiz değer.
  setRoadStatus: (id, { durum, kim, gerekce }) =>
    request(`/yollar/${enc(id)}/durum`, {
      method: 'PATCH',
      body: JSON.stringify({ durum, kim, gerekce }),
    }),

  // Bir yolun durum geçmişi (en yeni üstte)
  getRoadHistory: (id) => request(`/yollar/${enc(id)}/gecmis`),

  // Tüm yolların durum geçmişi (en yeni üstte)
  getAllHistory: () => request('/gecmis'),
  // Modül 2: hava kayıtları, saatlik risk (30 yol), en yakın hastaneye rota
  getWeather: (params) => request('/hava' + query(params)),
  getRisk: (saat) => request('/risk' + query({ saat })),
  getRoute: (params) => request('/rota' + query(params)),
};

// ---------------------------------------------------------------------
// Veri kaynağı seçimi (açılışta bir kez)
// api/health {ok:true} dönerse backend kullanılır (eskisi gibi).
// Cevap yoksa / 404 ise (ör. GitHub Pages) demo kaynağı yüklenir.
// ---------------------------------------------------------------------

// Backend ayakta mı? Kısa süre bekler; cevap gelmezse "yok" sayar.
async function backendVarMi() {
  const iptal = new AbortController();
  const zamanlayici = setTimeout(() => iptal.abort(), 2000);
  try {
    const res = await fetch(`${BASE}/health`, { signal: iptal.signal, cache: 'no-store' });
    if (!res.ok) return false;
    const govde = await res.json();
    return govde?.ok === true;
  } catch {
    return false; // ağ hatası, zaman aşımı veya JSON değil
  } finally {
    clearTimeout(zamanlayici);
  }
}

async function kaynakSec() {
  if (await backendVarMi()) return sunucuApi;
  // Demo dosyası sadece gerektiğinde yüklenir; ApiError'ı ona biz veririz
  const demo = await import('./demo-source.js');
  demo.demoBildirimiGoster();
  return demo.demoKaynagi(ApiError);
}

let kaynakSozu = null; // seçim sonucu (Promise) burada saklanır, tekrar sorulmaz
const kaynak = () => (kaynakSozu ??= kaynakSec());

// Seçilen kaynağın aynı adlı fonksiyonunu çağırır
const yonlendir = (ad) => async (...args) => (await kaynak())[ad](...args);

// Ekranların kullandığı API fonksiyonları (ctx.api). İmzalar ve dönen veriler
// iki kaynakta da aynıdır; ekranlar hangisinin çalıştığını bilmez.
export const api = {
  getGraph: yonlendir('getGraph'), // { dugumler, kenarlar }
  getMeta: yonlendir('getMeta'), // { ilceler, durumlar, tipler, hava_bolgeleri }
  listSettlements: yonlendir('listSettlements'), // params: { ilce, tur, sirala, yon }
  getSettlement: yonlendir('getSettlement'), // + bagli_yollar, komsular (yoksa 404)
  listRoads: yonlendir('listRoads'), // params: { durum, tip, hava_bolgesi }
  getRoad: yonlendir('getRoad'), // tek yol (yoksa 404)
  setRoadStatus: yonlendir('setRoadStatus'), // { yol, gecmis_kaydi }; 400/404
  getRoadHistory: yonlendir('getRoadHistory'), // en yeni üstte
  getAllHistory: yonlendir('getAllHistory'), // en yeni üstte, uç adlarıyla
  getWeather: yonlendir('getWeather'), // params: { ilce, saat } → hava kayıtları
  getRisk: yonlendir('getRisk'), // saat "07" → 30 yolun skoru, bileşenleri, etkin durumu
  getRoute: yonlendir('getRoute'), // { kaynak, arac, saat } → en yakın hastane | ULAŞILAMAZ
  kaynakTuru: async () => ((await kaynak()) === sunucuApi ? 'sunucu' : 'demo'), // M3 karar ajanı: sunucu mu, tarayıcı içi demo mu
};

// =====================================================================
// 2) UI YARDIMCILARI
// =====================================================================

// Durum/tip/tür değerlerinin Türkçe etiketleri.
// Renk her zaman yazıyla birlikte gösterilir (renk körlüğü için).
const DURUMLAR = ['acik', 'riskli', 'kapali'];
const DURUM_ETIKET = { acik: 'Açık', riskli: 'Riskli', kapali: 'Kapalı' };
const TIP_ETIKET = { asfalt: 'Asfalt', stabilize: 'Stabilize', toprak: 'Toprak' };
const TUR_ETIKET = { merkez: 'İlçe merkezi', koy: 'Köy' };

// XSS'e karşı: sunucu/kullanıcı metnini HTML'e koymadan önce kaçır
function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Renkli durum rozeti: yeşil=Açık, turuncu=Riskli, kırmızı=Kapalı
function statusBadge(durum) {
  const etiket = DURUM_ETIKET[durum] || durum || '—';
  return `<span class="badge badge-${escapeHtml(durum)}"><span class="dot" aria-hidden="true"></span>${escapeHtml(etiket)}</span>`;
}

// Eski → yeni durum geçişi (geçmiş tablolarında)
function statusChange(eski, yeni) {
  return `${statusBadge(eski)} <span class="arrow" aria-label="değişti">→</span> ${statusBadge(yeni)}`;
}

// Hastane işareti (sadece hastane varsa)
function hospitalMark(varMi) {
  return varMi ? '<span class="hospital" title="Hastane var">✚ Hastane</span>' : '';
}

// Yerleşim türü etiketi (İlçe merkezi / Köy)
function typeLabel(tur) {
  return `<span class="tag tag-${escapeHtml(tur)}">${escapeHtml(TUR_ETIKET[tur] || tur)}</span>`;
}

// ISO (UTC) zamanı kullanıcının yerel saatine çevirir
function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return escapeHtml(iso);
  return d.toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'medium' });
}

// Sayıyı Türkçe biçimde yazar (12.345); boşsa "—"
function formatNumber(n) {
  return n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString('tr-TR');
}

// Yükleniyor kutusu: dönen işaret + iskelet satırlar (parıltı efekti CSS'te)
function loadingHtml(mesaj = 'Yükleniyor…') {
  return `<div class="state state-loading" role="status">
    <div class="state-loading-label"><span class="spinner" aria-hidden="true"></span>${escapeHtml(mesaj)}</div>
    <div class="skeleton" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
  </div>`;
}

// Hata kutusu: küçük etiket (Hata · HTTP kodu) + sunucunun Türkçe mesajı
function errorHtml(err) {
  const kod = err?.status ? ` · HTTP ${err.status}` : '';
  return `<div class="state state-error" role="alert"><div>
    <p class="hud-label">Hata${kod}</p>
    <p>${escapeHtml(err?.message || String(err))}</p></div></div>`;
}

// Boş sonuç kutusu
function emptyHtml(mesaj) {
  return `<div class="state state-empty">${escapeHtml(mesaj)}</div>`;
}

// Sağ altta birkaç saniyelik bildirim. tur: 'ok' | 'error'
function toast(mesaj, tur = 'ok') {
  const kutu = document.getElementById('toasts');
  if (!kutu) return;
  const el = document.createElement('div');
  el.className = `toast toast-${tur}`;
  el.textContent = mesaj;
  kutu.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

// <select> seçenekleri üretir; seçili değer işaretlenir.
// En başta "Tümü" (boş değer) olur; bosEtiket = null verilirse boş seçenek eklenmez.
function options(liste, secili, etiketler = {}, bosEtiket = 'Tümü') {
  const bos = bosEtiket === null ? '' : `<option value="">${escapeHtml(bosEtiket)}</option>`;
  return bos + (liste || []).map((v) =>
    `<option value="${escapeHtml(v)}"${v === secili ? ' selected' : ''}>${escapeHtml(etiketler[v] || v)}</option>`
  ).join('');
}

// Yol için okunur başlık: "Y01 · Bitlis Merkez – Tatvan"
function roadTitle(road) {
  const a = road.baslangic_ad || road.baslangic;
  const b = road.bitis_ad || road.bitis;
  return `${road.id} · ${a} – ${b}`;
}

// ---------------------------------------------------------------------
// Durum değiştirme penceresi (ister 1.5)
// road: { id, durum, ... }; onSaved(sonuc) kayıt başarılı olunca çağrılır.
// Liste, detay ve harita ekranlarının hepsi bunu kullanır.
// ---------------------------------------------------------------------

const KIM_KEY = 'kisKalkani.kim'; // son yazılan "kim" adı tarayıcıda hatırlanır

function openStatusDialog(road, onSaved) {
  const dlg = document.createElement('dialog');
  dlg.className = 'dialog';
  const sonKim = localStorage.getItem(KIM_KEY) || '';
  // Varsayılan yeni durum: mevcut durumdan farklı ilk değer
  const varsayilan = DURUMLAR.find((d) => d !== road.durum) || 'acik';

  const a = road.baslangic_ad || road.baslangic;
  const b = road.bitis_ad || road.bitis;
  dlg.setAttribute('aria-labelledby', 'dlg-baslik');
  dlg.innerHTML = `
    <form class="dialog-form" novalidate>
      <header class="dialog-head">
        <p class="hud-label">Durum değişikliği</p>
        <h2 id="dlg-baslik"><span class="dialog-id">${escapeHtml(road.id)}</span>
          ${a && b ? `${escapeHtml(a)} – ${escapeHtml(b)}` : 'Yol durumu'}</h2>
        <p class="dialog-current"><span class="hud-label">Şu an</span> ${statusBadge(road.durum)}</p>
      </header>

      <fieldset class="status-choices">
        <legend class="hud-label">Yeni durum</legend>
        <div class="choice-row">
        ${DURUMLAR.map((d) => `
          <label class="choice choice-${d}">
            <input type="radio" name="durum" value="${d}"
              ${d === varsayilan ? 'checked' : ''} ${d === road.durum ? 'disabled' : ''}>
            <span class="dot dot-${d}" aria-hidden="true"></span>${DURUM_ETIKET[d]}
            ${d === road.durum ? '<small class="choice-now">Şu an</small>' : ''}
          </label>`).join('')}
        </div>
      </fieldset>

      <label class="field"><span class="hud-label">Kim · ad soyad / birim</span>
        <input name="kim" required maxlength="100" autocomplete="name"
          value="${escapeHtml(sonKim)}" placeholder="ör. Ayşe Yılmaz — Karayolları">
      </label>
      <label class="field"><span class="hud-label">Gerekçe</span>
        <textarea name="gerekce" required rows="3" maxlength="500"
          placeholder="ör. Tipi nedeniyle yol kapandı, ekip yönlendirildi"></textarea>
      </label>

      <div class="form-error" role="alert" hidden></div>

      <div class="dialog-actions">
        <button type="button" class="btn" data-act="iptal">Vazgeç</button>
        <button type="submit" class="btn btn-primary">Kaydet</button>
      </div>
    </form>`;

  document.body.appendChild(dlg);
  const form = dlg.querySelector('form');
  const hataKutusu = dlg.querySelector('.form-error');
  const kaydetBtn = dlg.querySelector('button[type=submit]');

  // Pencereyi kapat ve DOM'dan sil
  const kapat = () => { dlg.close(); dlg.remove(); };
  dlg.querySelector('[data-act=iptal]').addEventListener('click', kapat);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); kapat(); }); // Esc tuşu

  const hataGoster = (mesaj) => {
    hataKutusu.textContent = mesaj;
    hataKutusu.hidden = false;
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hataKutusu.hidden = true;
    const durum = form.elements.durum.value;
    const kim = form.elements.kim.value.trim();
    const gerekce = form.elements.gerekce.value.trim();

    // Basit istemci kontrolü; asıl doğrulamayı sunucu yapar (400 döner)
    if (!durum) return hataGoster('Yeni durumu seçin.');
    if (!kim || !gerekce) return hataGoster('"Kim" ve "Gerekçe" alanları zorunludur.');

    kaydetBtn.disabled = true;
    kaydetBtn.textContent = 'Kaydediliyor…';
    try {
      const sonuc = await api.setRoadStatus(road.id, { durum, kim, gerekce });
      localStorage.setItem(KIM_KEY, kim);
      kapat();
      toast(`${road.id}: ${DURUM_ETIKET[road.durum] || road.durum} → ${DURUM_ETIKET[durum]}`);
      if (onSaved) onSaved(sonuc);
    } catch (err) {
      // Sunucu hatasını (400/404 vb.) pencerenin içinde göster
      hataGoster(`${err.message}${err.status ? ` (HTTP ${err.status})` : ''}`);
      kaydetBtn.disabled = false;
      kaydetBtn.textContent = 'Kaydet';
    }
  });

  dlg.showModal();
  // Ad zaten hatırlanıyorsa doğrudan gerekçeye odaklan
  (sonKim ? form.elements.gerekce : form.elements.kim).focus();
  return dlg;
}

// "Haritada göster": haritayı o yol/yerleşim seçili açan bağlantı (#/harita?yol=Y05).
// ikonlu = true → tabloda yer kaplamayan 48 px kare düğme (adı ekran okuyucuda ve ipucunda)
const HARITA_IKON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6Z"/><path d="M9 4v14M15 6v14"/></svg>';
function mapLink(sorgu, ikonlu = false) {
  const href = `#/harita?${new URLSearchParams(sorgu)}`;
  return ikonlu
    ? `<a class="btn btn-small btn-ikon" href="${escapeHtml(href)}" title="Haritada göster" aria-label="Haritada göster">${HARITA_IKON}</a>`
    : `<a class="btn" href="${escapeHtml(href)}">${HARITA_IKON}Haritada göster</a>`;
}

// Ekranların kullandığı UI yardımcıları (ctx.ui)
export const ui = {
  mapLink,
  DURUMLAR,
  DURUM_ETIKET,
  TIP_ETIKET,
  TUR_ETIKET,
  escapeHtml,
  statusBadge,
  statusChange,
  hospitalMark,
  typeLabel,
  formatDate,
  formatNumber,
  loadingHtml,
  errorHtml,
  emptyHtml,
  toast,
  options,
  roadTitle,
  openStatusDialog,
};
