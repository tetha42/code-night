// views/settlements.js — Yerleşim ekranları
//   mountList   → #/yerlesimler      (ister 1.2: ilçe filtresi, rakım/nüfus sıralama)
//   mountDetail → #/yerlesim/:id     (ister 1.6: bağlı yollar ve komşu yerleşimler)
// Her mount(el, ctx) fonksiyonu: el = çizilecek kutu,
// ctx = { api, ui, navigate, params, query, setQuery } (app.js verir)

// Sıralama seçenekleri (backend "sirala" parametresi)
const SIRALAMA = { ad: 'Ada göre', rakim: 'Rakıma göre', nufus: 'Nüfusa göre' };
const YON = { asc: 'Artan', desc: 'Azalan' };

// Yön düğmelerindeki oklar
const YON_OK = { asc: '↑', desc: '↓' };

// Sayı + soluk birim: "1.540 m" (rakam eş aralıklı, birim küçük)
const olcu = (ui, n, birim) => `${ui.formatNumber(n)}<span class="unit">${birim}</span>`;

// =====================================================================
// YERLEŞİM LİSTESİ
// =====================================================================

export async function mountList(el, ctx) {
  const { api, ui } = ctx;
  const q = ctx.query || {};

  // Filtre durumu adres çubuğundan okunur (#/yerlesimler?ilce=Tatvan&sirala=rakim&yon=desc)
  const state = {
    ilce: q.ilce || '',
    tur: q.tur || '',
    sirala: q.sirala || 'ad',
    yon: q.yon || 'asc',
  };

  // İlçe listesi meta servisinden gelir (açılır menü için)
  el.innerHTML = ui.loadingHtml();
  const meta = await api.getMeta();

  el.innerHTML = `
    <div class="page-head">
      <p class="hud-label">02 · Yerleşim yerleri</p>
      <h1>Yerleşimler</h1>
      <p class="muted">İlçe merkezleri (hepsinde hastane var) ve köyler. Satıra dokununca detay açılır.</p>
    </div>

    <form class="filters" aria-label="Yerleşim filtreleri">
      <label class="filter-group"><span class="hud-label">İlçe</span>
        <select name="ilce">${ui.options(meta.ilceler, state.ilce)}</select>
      </label>
      ${ui.segmented({ name: 'tur', label: 'Tür', values: ['merkez', 'koy'], selected: state.tur,
        labels: { merkez: 'Merkez', koy: 'Köy' } })}
      ${ui.segmented({ name: 'sirala', label: 'Sırala', values: Object.keys(SIRALAMA), selected: state.sirala,
        labels: { ad: 'Ad', rakim: 'Rakım', nufus: 'Nüfus' }, empty: null })}
      ${ui.segmented({ name: 'yon', label: 'Yön', values: Object.keys(YON), selected: state.yon,
        labels: YON, empty: null, icons: YON_OK })}
      <button type="reset" class="btn">Temizle</button>
    </form>

    <p class="result-count" aria-live="polite"></p>
    <div class="list-body"></div>`;

  const form = el.querySelector('.filters');
  const sayac = el.querySelector('.result-count');
  const govde = el.querySelector('.list-body');

  // Listeyi sunucudan (filtreli + sıralı) çekip tabloyu çizer
  async function yukle() {
    ctx.setQuery(state); // filtreyi adrese yaz (yenileyince kaybolmasın)
    ui.syncSegments(form);
    govde.innerHTML = ui.loadingHtml();
    sayac.textContent = '';
    try {
      const liste = await api.listSettlements(state);
      const merkez = liste.filter((y) => y.tur === 'merkez').length;
      const sep = '<span class="result-sep" aria-hidden="true">·</span>';
      sayac.innerHTML = `<span class="count-chip"><strong>${liste.length}</strong> yerleşim</span>
        ${sep}<span class="count-chip"><strong>${merkez}</strong> ilçe merkezi</span>
        ${sep}<span class="count-chip"><strong>${liste.length - merkez}</strong> köy</span>`;
      govde.innerHTML = liste.length
        ? tablo(liste)
        : ui.emptyHtml('Bu filtreye uyan yerleşim yok.');
    } catch (err) {
      govde.innerHTML = ui.errorHtml(err);
    }
  }

  // Sütun başlığı: rakım ve nüfus başlıklarına tıklayınca sıralama değişir
  function baslik(alan, metin) {
    const aktif = state.sirala === alan;
    const ok = aktif ? (state.yon === 'asc' ? ' ▲' : ' ▼') : '';
    const aria = aktif ? (state.yon === 'asc' ? 'ascending' : 'descending') : 'none';
    return `<th class="num" aria-sort="${aria}">
      <button type="button" class="th-sort" data-sirala="${alan}">${metin}${ok}</button></th>`;
  }

  function tablo(liste) {
    return `
      <div class="table-wrap">
        <table class="table">
          <thead><tr>
            <th>Ad</th><th>Tür</th><th>İlçe</th>
            ${baslik('rakim', 'Rakım')}
            ${baslik('nufus', 'Nüfus')}
            <th>Hastane</th>
          </tr></thead>
          <tbody>
            ${liste.map((y) => `
              <tr class="row-link" data-id="${ui.escapeHtml(y.id)}" tabindex="0">
                <td class="cell-title"><a href="#/yerlesim/${encodeURIComponent(y.id)}">${ui.escapeHtml(y.ad)}</a>
                  <small class="muted mono">${ui.escapeHtml(y.id)}</small></td>
                <td class="cell-aside" data-th="Tür">${ui.typeLabel(y.tur)}</td>
                <td data-th="İlçe">${ui.escapeHtml(y.ilce)}</td>
                <td class="num" data-th="Rakım">${olcu(ui, y.rakim_m, 'm')}</td>
                <td class="num" data-th="Nüfus">${ui.formatNumber(y.nufus)}</td>
                <td data-th="Hastane">${ui.hospitalMark(y.hastane) || '<span class="muted">Yok</span>'}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  // Bölmeli seçim düğmeleri gizli select'leri sürer
  ui.bindSegments(form);

  // Filtre değişince yeniden yükle
  form.addEventListener('change', () => {
    const fd = new FormData(form);
    for (const k of Object.keys(state)) state[k] = fd.get(k) || '';
    if (!state.sirala) state.sirala = 'ad';
    if (!state.yon) state.yon = 'asc';
    yukle();
  });

  // "Temizle": tüm filtreleri varsayılana döndür
  form.addEventListener('reset', (e) => {
    e.preventDefault();
    Object.assign(state, { ilce: '', tur: '', sirala: 'ad', yon: 'asc' });
    form.elements.ilce.value = '';
    form.elements.tur.value = '';
    form.elements.sirala.value = 'ad';
    form.elements.yon.value = 'asc';
    yukle();
  });

  // Tablo içi tıklamalar: sıralama başlığı veya satıra gitme
  govde.addEventListener('click', (e) => {
    const th = e.target.closest('.th-sort');
    if (th) {
      // Aynı sütuna tekrar tıklanırsa yön tersine döner
      if (state.sirala === th.dataset.sirala) state.yon = state.yon === 'asc' ? 'desc' : 'asc';
      else { state.sirala = th.dataset.sirala; state.yon = 'desc'; }
      form.elements.sirala.value = state.sirala;
      form.elements.yon.value = state.yon;
      yukle();
      return;
    }
    const tr = e.target.closest('tr.row-link');
    if (tr && !e.target.closest('a')) ctx.navigate(`#/yerlesim/${encodeURIComponent(tr.dataset.id)}`);
  });

  // Klavye ile satır açma (Enter)
  govde.addEventListener('keydown', (e) => {
    const tr = e.target.closest('tr.row-link');
    if (tr && e.key === 'Enter') ctx.navigate(`#/yerlesim/${encodeURIComponent(tr.dataset.id)}`);
  });

  await yukle();
}

// =====================================================================
// YERLEŞİM DETAYI
// =====================================================================

export async function mountDetail(el, ctx) {
  const { api, ui } = ctx;
  const id = ctx.params.id;

  // Detayı çeker ve çizer; durum değişince tekrar çağrılır
  async function yukle() {
    el.innerHTML = ui.loadingHtml();
    let y;
    try {
      y = await api.getSettlement(id);
    } catch (err) {
      // 404 ise anlaşılır mesaj + listeye dönüş bağlantısı
      el.innerHTML = `${geriLink()}${ui.errorHtml(err)}`;
      return;
    }
    el.innerHTML = cizim(y);
  }

  function geriLink() {
    return `<nav class="crumbs" aria-label="Konum"><a href="#/yerlesimler">← Yerleşimler</a>
      <span aria-hidden="true">/</span><span aria-current="page">${ui.escapeHtml(id)}</span></nav>`;
  }

  function cizim(y) {
    const yollar = y.bagli_yollar || [];
    const komsular = y.komsular || [];
    const acikSayisi = yollar.filter((r) => r.durum === 'acik').length;

    return `
      ${geriLink()}
      <header class="detail-head">
        <div class="detail-title">
          <h1>${ui.escapeHtml(y.ad)} <span class="detail-id">${ui.escapeHtml(y.id)}</span></h1>
          <p class="detail-meta">
            ${ui.typeLabel(y.tur)} <span>${ui.escapeHtml(y.ilce)}</span> ${ui.hospitalMark(y.hastane)}
          </p>
        </div>
        <div class="head-acts">${ui.mapLink({ yerlesim: y.id })}</div>
      </header>

      <dl class="facts">
        <div><dt>İlçe</dt><dd class="txt">${ui.escapeHtml(y.ilce)}</dd></div>
        <div><dt>Rakım</dt><dd>${olcu(ui, y.rakim_m, 'm')}</dd></div>
        <div><dt>Nüfus</dt><dd>${ui.formatNumber(y.nufus)}<span class="unit">kişi</span></dd></div>
        <div><dt>Konum</dt><dd class="coord">${ui.escapeHtml(y.lat)}<span class="unit">K</span><br>${ui.escapeHtml(y.lon)}<span class="unit">D</span></dd></div>
        <div><dt>Bağlı yol</dt><dd>${yollar.length}<span class="unit">${acikSayisi} açık</span></dd></div>
      </dl>

      ${acikSayisi === 0 && yollar.length > 0
        ? `<div class="state state-error" role="alert"><div><p class="hud-label">Uyarı</p>
            <p>Bu yerleşime açık yol yok — ulaşım riskli.</p></div></div>`
        : ''}

      <section class="card">
        <div class="card-head"><h2>Bağlı yollar</h2>
          <p class="muted">${yollar.length} yol · ${acikSayisi} açık</p></div>
        ${yollar.length ? yolTablosu(yollar) : ui.emptyHtml('Bu yerleşime bağlı yol yok.')}
      </section>

      <section class="card">
        <div class="card-head"><h2>Komşu yerleşimler</h2>
          <p class="muted">Tek yolla ulaşılan yerler</p></div>
        ${komsular.length ? komsuListesi(komsular) : ui.emptyHtml('Komşu yerleşim yok.')}
      </section>`;
  }

  // Bağlı yollar tablosu: her yol ve komşu tıklanabilir, durum değiştirilebilir
  function yolTablosu(yollar) {
    return `
      <div class="table-wrap">
        <table class="table">
          <thead><tr>
            <th>Yol</th><th>Gittiği yer</th><th class="num">Uzunluk</th><th>Tip</th>
            <th class="num">En yüksek nokta</th><th>Hava bölgesi</th><th>Durum</th><th><span class="sr-only">İşlem</span></th>
          </tr></thead>
          <tbody>
            ${yollar.map((r) => `
              <tr>
                <td class="cell-title id-cell"><a href="#/yol/${encodeURIComponent(r.id)}">${ui.escapeHtml(r.id)}</a></td>
                <td class="cell-wide" data-th="Gittiği yer">${r.komsu
                  ? `<a href="#/yerlesim/${encodeURIComponent(r.komsu.id)}">${ui.escapeHtml(r.komsu.ad)}</a>
                     <small class="muted">${ui.escapeHtml(r.komsu.ilce)}</small>`
                  : '—'}</td>
                <td class="num" data-th="Uzunluk">${olcu(ui, r.uzunluk_km, 'km')}</td>
                <td data-th="Tip">${ui.escapeHtml(ui.TIP_ETIKET[r.tip] || r.tip)}</td>
                <td class="num" data-th="En yüksek nokta">${olcu(ui, r.en_yuksek_rakim_m, 'm')}</td>
                <td data-th="Hava bölgesi">${ui.escapeHtml(r.hava_bolgesi)}</td>
                <td class="cell-aside" data-th="Durum">${ui.statusBadge(r.durum)}</td>
                <td><span class="row-acts"><button type="button" class="btn btn-small" data-yol="${ui.escapeHtml(r.id)}">Durum değiştir</button>${ui.mapLink({ yol: r.id }, true)}</span></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  // Komşu satırları: ad + tür | ilçe · rakım | hangi yolla, kaç km, yol durumu
  function komsuListesi(komsular) {
    return `
      <ul class="neighbor-list">
        ${komsular.map((k) => `
          <li class="neighbor">
            <span class="neighbor-main">
              <a class="neighbor-name" href="#/yerlesim/${encodeURIComponent(k.id)}">${ui.escapeHtml(k.ad)}</a>
              ${ui.typeLabel(k.tur)}
            </span>
            <span class="neighbor-meta">${ui.escapeHtml(k.ilce)} · <span class="mono">${olcu(ui, k.rakim_m, 'm')}</span> rakım</span>
            <span class="neighbor-road">
              <a class="id-cell" href="#/yol/${encodeURIComponent(k.yol_id)}">${ui.escapeHtml(k.yol_id)}</a>
              <span class="mono">${olcu(ui, k.uzunluk_km, 'km')}</span> ${ui.statusBadge(k.durum)}
            </span>
          </li>`).join('')}
      </ul>`;
  }

  // "Durum değiştir" butonu: pencereyi aç, kayıttan sonra detayı yenile
  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-yol]');
    if (!btn) return;
    try {
      const yol = await api.getRoad(btn.dataset.yol);
      ui.openStatusDialog(yol, yukle);
    } catch (err) {
      ui.toast(err.message, 'error');
    }
  });

  await yukle();
}
