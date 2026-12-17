// views/roads.js — Yol ekranları
//   mountList    → #/yollar     (ister 1.3: durum / tip / hava bölgesi filtresi)
//   mountDetail  → #/yol/:id    (ister 1.5: durum değiştir + o yolun geçmişi)
//   mountHistory → #/gecmis     (ister 1.5: tüm yolların değişiklik geçmişi)
// Her mount(el, ctx): el = çizilecek kutu, ctx = { api, ui, navigate, params, query, setQuery }

// Yol detay başlığındaki simge (iki nokta arasında kıvrımlı yol)
const IKON_YOL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16"/></svg>';

// Geçmiş tablosu (detay ve genel geçmiş ekranı ortak kullanır).
// yolSutunu = true ise hangi yol olduğu da gösterilir.
function historyTable(ui, kayitlar, yolSutunu) {
  if (!kayitlar.length) return ui.emptyHtml('Henüz durum değişikliği yapılmamış.');
  return `
    <div class="table-wrap">
      <table class="table">
        <thead><tr>
          <th>Ne zaman</th>
          ${yolSutunu ? '<th>Yol</th>' : ''}
          <th>Kim</th><th>Değişiklik</th><th>Gerekçe</th>
        </tr></thead>
        <tbody>
          ${kayitlar.map((h) => `
            <tr>
              <td class="${yolSutunu ? 'cell-aside' : 'cell-title'}" data-th="Ne zaman"><time datetime="${ui.escapeHtml(h.ne_zaman)}">${ui.formatDate(h.ne_zaman)}</time></td>
              ${yolSutunu ? `<td class="cell-title"><a href="#/yol/${encodeURIComponent(h.yol_id)}">${ui.escapeHtml(h.yol_id)}</a>
                ${h.baslangic_ad ? `<small class="muted">${ui.escapeHtml(h.baslangic_ad)} – ${ui.escapeHtml(h.bitis_ad)}</small>` : ''}</td>` : ''}
              <td data-th="Kim">${ui.escapeHtml(h.kim)}</td>
              <td class="nowrap" data-th="Değişiklik">${ui.statusChange(h.eski_durum, h.yeni_durum)}</td>
              <td class="reason cell-wide" data-th="Gerekçe">${ui.escapeHtml(h.gerekce)}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

// =====================================================================
// YOL LİSTESİ
// =====================================================================

export async function mountList(el, ctx) {
  const { api, ui } = ctx;
  const q = ctx.query || {};

  // Filtre durumu adresten okunur: #/yollar?durum=kapali&tip=toprak
  const state = { durum: q.durum || '', tip: q.tip || '', hava_bolgesi: q.hava_bolgesi || '' };

  el.innerHTML = ui.loadingHtml();
  const meta = await api.getMeta(); // açılır menülerin seçenekleri

  el.innerHTML = `
    <div class="page-head">
      <h1>Yollar</h1>
      <p class="muted">Filtreler birlikte çalışır. Durumu değiştirmek için satırdaki butonu kullanın.</p>
    </div>

    <form class="filters" aria-label="Yol filtreleri">
      <label>Durum
        <select name="durum">${ui.options(meta.durumlar || ui.DURUMLAR, state.durum, ui.DURUM_ETIKET)}</select>
      </label>
      <label>Tip
        <select name="tip">${ui.options(meta.tipler, state.tip, ui.TIP_ETIKET)}</select>
      </label>
      <label>Hava bölgesi
        <select name="hava_bolgesi">${ui.options(meta.hava_bolgeleri, state.hava_bolgesi)}</select>
      </label>
      <button type="reset" class="btn">Temizle</button>
    </form>

    <p class="result-count" aria-live="polite"></p>
    <div class="list-body"></div>`;

  const form = el.querySelector('.filters');
  const sayac = el.querySelector('.result-count');
  const govde = el.querySelector('.list-body');
  let sonListe = []; // dialog açarken yol nesnesini buradan buluruz

  // Filtreli listeyi sunucudan çek ve çiz
  async function yukle() {
    ctx.setQuery(state);
    govde.innerHTML = ui.loadingHtml();
    sayac.textContent = '';
    try {
      sonListe = await api.listRoads(state);
      sayac.innerHTML = `${sonListe.length} yol bulundu ${ozet(sonListe)}`;
      govde.innerHTML = sonListe.length ? tablo(sonListe) : ui.emptyHtml('Bu filtreye uyan yol yok.');
    } catch (err) {
      govde.innerHTML = ui.errorHtml(err);
    }
  }

  // Sonuçtaki durum dağılımı: "· 3 Açık · 1 Kapalı"
  function ozet(liste) {
    return ui.DURUMLAR
      .map((d) => [d, liste.filter((r) => r.durum === d).length])
      .filter(([, n]) => n > 0)
      .map(([d, n]) => `<span class="count-chip">${n} ${ui.statusBadge(d)}</span>`)
      .join(' ');
  }

  function tablo(liste) {
    return `
      <div class="table-wrap">
        <table class="table">
          <thead><tr>
            <th>Yol</th><th>Güzergâh</th><th class="num">Uzunluk</th><th>Tip</th>
            <th class="num">En yüksek nokta</th><th>Hava bölgesi</th><th>Durum</th><th><span class="sr-only">İşlem</span></th>
          </tr></thead>
          <tbody>
            ${liste.map((r) => `
              <tr>
                <td class="cell-title"><a href="#/yol/${encodeURIComponent(r.id)}">${ui.escapeHtml(r.id)}</a></td>
                <td class="cell-wide" data-th="Güzergâh">
                  <a href="#/yerlesim/${encodeURIComponent(r.baslangic)}">${ui.escapeHtml(r.baslangic_ad || r.baslangic)}</a>
                  –
                  <a href="#/yerlesim/${encodeURIComponent(r.bitis)}">${ui.escapeHtml(r.bitis_ad || r.bitis)}</a>
                </td>
                <td class="num" data-th="Uzunluk">${ui.formatNumber(r.uzunluk_km)} km</td>
                <td data-th="Tip">${ui.escapeHtml(ui.TIP_ETIKET[r.tip] || r.tip)}</td>
                <td class="num" data-th="En yüksek nokta">${ui.formatNumber(r.en_yuksek_rakim_m)} m</td>
                <td data-th="Hava bölgesi">${ui.escapeHtml(r.hava_bolgesi)}</td>
                <td class="cell-aside" data-th="Durum">${ui.statusBadge(r.durum)}</td>
                <td><button type="button" class="btn btn-small" data-yol="${ui.escapeHtml(r.id)}">Durum değiştir</button></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  // Herhangi bir filtre değişince yeniden yükle
  form.addEventListener('change', () => {
    const fd = new FormData(form);
    for (const k of Object.keys(state)) state[k] = fd.get(k) || '';
    yukle();
  });

  // "Temizle": tüm filtreleri boşalt
  form.addEventListener('reset', (e) => {
    e.preventDefault();
    for (const k of Object.keys(state)) { state[k] = ''; form.elements[k].value = ''; }
    yukle();
  });

  // Satırdaki "Durum değiştir" → pencere; kayıttan sonra liste yenilenir
  govde.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-yol]');
    if (!btn) return;
    const yol = sonListe.find((r) => r.id === btn.dataset.yol);
    if (yol) ui.openStatusDialog(yol, yukle);
  });

  await yukle();
}

// =====================================================================
// YOL DETAYI
// =====================================================================

export async function mountDetail(el, ctx) {
  const { api, ui } = ctx;
  const id = ctx.params.id;
  const geri = '<p><a class="back" href="#/yollar">← Yol listesi</a></p>';

  // Yol bilgisi ve geçmişini birlikte çek; durum değişince tekrar çağrılır
  async function yukle() {
    el.innerHTML = ui.loadingHtml();
    let yol, gecmis;
    try {
      [yol, gecmis] = await Promise.all([api.getRoad(id), api.getRoadHistory(id)]);
    } catch (err) {
      // Olmayan yol → sunucu 404 döner, mesajı gösteririz
      el.innerHTML = geri + ui.errorHtml(err);
      return;
    }

    const a = yol.baslangic_ad || yol.baslangic;
    const b = yol.bitis_ad || yol.bitis;
    el.innerHTML = `
      ${geri}
      <header class="detail-head">
        <span class="detail-icon" aria-hidden="true">${IKON_YOL}</span>
        <div class="detail-title">
          <h1>Yol ${ui.escapeHtml(yol.id)} ${ui.statusBadge(yol.durum)}</h1>
          <p class="detail-meta">
            <a href="#/yerlesim/${encodeURIComponent(yol.baslangic)}">${ui.escapeHtml(a)}</a>
            <span aria-label="ile">↔</span>
            <a href="#/yerlesim/${encodeURIComponent(yol.bitis)}">${ui.escapeHtml(b)}</a>
            <span class="tag">${ui.escapeHtml(ui.TIP_ETIKET[yol.tip] || yol.tip)}</span>
          </p>
        </div>
        <button type="button" class="btn btn-primary" data-act="durum">Durum değiştir</button>
      </header>

      <dl class="facts">
        <div><dt>Uzunluk</dt><dd>${ui.formatNumber(yol.uzunluk_km)}<span class="unit">km</span></dd></div>
        <div><dt>Tip</dt><dd>${ui.escapeHtml(ui.TIP_ETIKET[yol.tip] || yol.tip)}</dd></div>
        <div><dt>En yüksek nokta</dt><dd>${ui.formatNumber(yol.en_yuksek_rakim_m)}<span class="unit">m</span></dd></div>
        <div><dt>Hava bölgesi</dt><dd>${ui.escapeHtml(yol.hava_bolgesi)}</dd></div>
        <div><dt>Değişiklik sayısı</dt><dd>${gecmis.length}</dd></div>
      </dl>

      <section class="card">
        <h2>Durum geçmişi</h2>
        <p class="muted">Bu yolda yapılan tüm elle değişiklikler (en yeni üstte).</p>
        ${historyTable(ui, gecmis, false)}
      </section>`;

    el.querySelector('[data-act=durum]').addEventListener('click', () => ui.openStatusDialog(yol, yukle));
  }

  await yukle();
}

// =====================================================================
// GENEL GEÇMİŞ
// =====================================================================

export async function mountHistory(el, ctx) {
  const { api, ui } = ctx;
  const q = ctx.query || {};
  // İstemci tarafı süzme: yol kimliği / kişi / gerekçe içinde arama
  const state = { ara: q.ara || '' };

  el.innerHTML = `
    <div class="page-head">
      <h1>Durum değişiklik geçmişi</h1>
      <p class="muted">Kim, ne zaman, eski → yeni durum ve gerekçe. Saatler yerel saattir.</p>
    </div>
    <form class="filters" aria-label="Geçmiş araması">
      <label>Ara (yol, kişi, gerekçe)
        <input type="search" name="ara" value="${ui.escapeHtml(state.ara)}" placeholder="ör. Y07 veya tipi">
      </label>
      <button type="button" class="btn" data-act="yenile">Yenile</button>
    </form>
    <p class="result-count" aria-live="polite"></p>
    <div class="list-body">${ui.loadingHtml()}</div>`;

  const sayac = el.querySelector('.result-count');
  const govde = el.querySelector('.list-body');
  const input = el.querySelector('input[name=ara]');
  let tumu = [];

  // Arama metnine göre kayıtları süz ve tabloyu çiz
  function ciz() {
    const t = state.ara.trim().toLocaleLowerCase('tr-TR');
    const liste = t
      ? tumu.filter((h) =>
          [h.yol_id, h.kim, h.gerekce, h.baslangic_ad, h.bitis_ad]
            .some((v) => String(v ?? '').toLocaleLowerCase('tr-TR').includes(t)))
      : tumu;
    sayac.textContent = t ? `${liste.length} / ${tumu.length} kayıt` : `${tumu.length} kayıt`;
    govde.innerHTML = historyTable(ui, liste, true);
  }

  // Tüm geçmişi sunucudan çek
  async function yukle() {
    govde.innerHTML = ui.loadingHtml();
    try {
      tumu = await api.getAllHistory();
      ciz();
    } catch (err) {
      govde.innerHTML = ui.errorHtml(err);
    }
  }

  input.addEventListener('input', () => {
    state.ara = input.value;
    ctx.setQuery(state);
    ciz();
  });
  el.querySelector('form').addEventListener('submit', (e) => e.preventDefault());
  el.querySelector('[data-act=yenile]').addEventListener('click', yukle);

  await yukle();
}
