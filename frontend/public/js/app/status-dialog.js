// status-dialog.js — Yol durumu değiştirme penceresi (ister 1.5).
// Liste, detay ve harita ekranlarının hepsi bunu kullanır. Veri yazma `api` (API engine)
// üzerinden yapılır; "kim" adı küçük bir tercih olarak preferences ile hatırlanır.

import { uiHelpers } from './ui-helpers.js';

const { DURUMLAR, DURUM_ETIKET, escapeHtml, statusBadge, toast } = uiHelpers;
const KIM_KEY = 'kisKalkani.kim'; // son yazılan "kim" adı tarayıcıda hatırlanır

/** @returns {(road: object, onSaved?: Function) => HTMLDialogElement} */
export function createStatusDialog({ api, preferences }) {
  return function openStatusDialog(road, onSaved) {
  const dlg = document.createElement('dialog');
  dlg.className = 'dialog';
  const sonKim = preferences.get(KIM_KEY) || '';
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
      preferences.set(KIM_KEY, kim);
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
};
}
