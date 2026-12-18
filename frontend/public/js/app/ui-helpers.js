// ui-helpers.js — Ekranların ortak UI yardımcıları (ctx.ui): HTML kaçışı, rozetler,
// biçimleme, yükleniyor/hata/boş kutuları, bildirim (toast), <select> seçenekleri.
// Veri katmanı (API) burada YOK: o js/api-engine/ içindedir. Durum penceresi: status-dialog.js.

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
export const uiHelpers = {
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
};
