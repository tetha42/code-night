// Kış Kalkanı — Hava görünümü: üst çubuktaki "Kar örtüsü" düğmesi (aç/kapa)
// Açıkken arazi, seçili saatin hava verisine göre karla kaplanır (örtü: map-hava-ortu.js), kar yağıyorsa
// (ilçenin kar derinliği bir önceki saate göre artmışsa) hafif kar taneleri düşer, küçük bir lejant
// hangi saatin havası olduğunu ve örtünün veriden türetilmiş TEMSİLİ bir görünüm olduğunu yazar.
// Saat: saatlik kipte seçili saat; "Kayıtlı durum" kipinde saat şeridinin saati (varsayılan şimdiki saat).
// Hava verisi yeniden istenmez: saat modülünün önbelleği kullanılır (saat.hava(h)).
// Şema (SVG, WebGL yok): zemin soğuk tona döner, yerleşimlerin çevresinde ilçenin kar derinliği kadar beyaz hale.
// Adres: #/harita?kar=1 (paylaşılabilir, yenilemede korunur). Kamera hiçbir durumda oynatılmaz.

import { alanHazirla, ortuKatmani } from './map-hava-ortu.js';
import { kacis } from './map-geo.js';
import { bolgeAnahtari, saatEtiketi } from '../risk/risk-rules.js';

const NS = 'http://www.w3.org/2000/svg';
const GECIS_MS = 700; // saat değişince örtünün yumuşak geçişi
const hareketAz = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const haritaSekmesi = () => document.body.dataset.route === 'harita';
const sorgu = () => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));

const KAR_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
  <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.6 4.6 12 6.4l2.4-1.8M9.6 19.4 12 17.6l2.4 1.8M4 10.3l2.9-.9-.6-2.9M20 13.7l-2.9.9.6 2.9M17.7 6.5l-.6 2.9 2.9.9M6.3 17.5l.6-2.9-2.9-.9"/></svg>`;

/**
 * kok: .map-view · k = { saat (saatKur dönüşü), ctx, graf() → ham graf }
 * Dönen: { acik() } (testler ve hata ayıklama için)
 */
export function havaKur(kok, k) {
  const { saat, ctx } = k;
  const tuval = kok.querySelector('.map-canvas');
  const lfKap = kok.querySelector('.map-lf');
  const ortu = ortuKatmani();
  const s = {
    acik: String(ctx.query?.kar ?? '') === '1',
    alan: null, alanSoz: null, alanHata: null, // durağan hazırlık (yükseklik, su, ilçe ağırlıkları)
    son: null, // son çizilen saatin özeti { h, karlar, ... }
    anahtar: '', istek: 0, harita: null, deneme: 0,
  };

  // ---- düğme: üst çubukta sekmelerin hemen sağı ----
  document.querySelector('.topbar .hava-dugme')?.remove(); // sahne yeniden kurulduysa eskisi gitsin
  const dugme = document.createElement('button');
  dugme.type = 'button';
  dugme.className = 'hava-dugme';
  dugme.title = 'Hava görünümü: seçili saatin kar örtüsünü arazide göster';
  dugme.innerHTML = `${KAR_SVG}<span class="hava-dugme-t">Kar örtüsü</span><span class="hava-dugme-k" aria-hidden="true">Kar</span>`;
  dugme.setAttribute('aria-label', 'Hava görünümü: kar örtüsü');
  const sekmeler = document.querySelector('.topbar .tabs');
  if (sekmeler) sekmeler.after(dugme); else document.querySelector('.topbar')?.append(dugme);

  // ---- lejant ve kar taneleri: harita tuvalinin içinde (paneller üstte kalır) ----
  const lejant = document.createElement('aside');
  lejant.className = 'hava-lejant';
  lejant.setAttribute('aria-label', 'Hava görünümü');
  lejant.setAttribute('aria-live', 'polite');
  lejant.hidden = true;
  const taneTuval = Object.assign(document.createElement('canvas'), { className: 'hava-tane' });
  taneTuval.setAttribute('aria-hidden', 'true');
  taneTuval.hidden = true;
  tuval.append(taneTuval, lejant);

  // ---- veri: bir saatin ilçe kar derinlikleri + bir önceki saatle fark (yağış) ----
  async function saatOzeti(h) {
    const [simdi, once] = await Promise.all([saat.hava(h), h > 0 ? saat.hava(h - 1).catch(() => null) : null]);
    const satirlar = [...simdi.values()].filter((r) => r.saat === h && Number.isFinite(Number(r.kar_cm)));
    if (!satirlar.length) throw new Error('Bu saatin hava verisi yok');
    const karlar = new Map(satirlar.map((r) => [bolgeAnahtari(r.ilce), Number(r.kar_cm)]));
    const enCok = satirlar.reduce((a, b) => (Number(b.kar_cm) > Number(a.kar_cm) ? b : a));
    let yagis = null, yagan = null; // en büyük saatlik artış (cm/sa) ve o ilçe
    if (once) {
      yagis = 0;
      for (const r of satirlar) {
        const o = once.get(`${bolgeAnahtari(r.ilce)}|${h - 1}`);
        const fark = Number(r.kar_cm) - Number(o?.kar_cm);
        if (Number.isFinite(fark) && fark > yagis) { yagis = fark; yagan = r.ilce; }
      }
    }
    const ruzgar = Math.max(...satirlar.map((r) => Number(r.ruzgar_kmh) || 0));
    return { h, karlar, enCok, yagis, yagan, ruzgar };
  }

  function alanAl() {
    if (s.alan || s.alanHata) return Promise.resolve(s.alan);
    const graf = k.graf?.();
    if (!graf?.dugumler?.length) return Promise.resolve(null); // graf gelince yeniden denenir
    s.alanSoz ||= alanHazirla(graf).then((a) => { s.alan = a; return a; }, (err) => {
      s.alanHata = err?.message || String(err);
      console.warn('Kar örtüsü hazırlanamadı:', s.alanHata);
      return null;
    });
    return s.alanSoz;
  }

  // ---- ana güncelleme: düğme, saat, görünüm (harita/şema) ya da harita değişince ----
  async function guncelle(zorla = false) {
    dugme.setAttribute('aria-pressed', String(s.acik));
    kok.classList.toggle('is-kar', s.acik);
    const sema = kok.classList.contains('is-sema');
    const map = sema ? null : lfKap?.harita || null;
    if (map !== s.harita) { if (s.harita) ortu.unut(); s.harita = map; zorla = true; }
    if (!s.acik) {
      s.anahtar = ''; s.istek++;
      if (map) ortu.gizle(map, hareketAz() ? 0 : 500);
      lejant.hidden = true; taneDurdur(); semaHale();
      return;
    }
    const d = saat.durum();
    const anahtar = `${d.saat}|${d.mod}|${sema}`;
    if (!zorla && anahtar === s.anahtar) return;
    s.anahtar = anahtar;
    const no = ++s.istek;
    let oz;
    try {
      [oz] = await Promise.all([saatOzeti(d.saat), sema ? null : alanAl()]);
    } catch (err) {
      if (no !== s.istek) return;
      s.anahtar = ''; // sonra yeniden denensin
      lejantYaz(d, null, `Hava verisi alınamadı: ${err?.message || err}`);
      return;
    }
    if (no !== s.istek || !s.acik) return;
    await new Promise((r) => setTimeout(r, 0)); // haritanın saat çizimiyle aynı uzun göreve binmesin
    if (no !== s.istek || !s.acik) return;
    s.son = oz;
    let not = '';
    if (map && s.alan) {
      const oran = ortu.goster(map, s.alan, oz.karlar, hareketAz() ? 0 : GECIS_MS);
      if (oran === null) beklet(map); // stil henüz hazır değil → harita boşa çıkınca yeniden
      else s.deneme = 0;
    } else if (!sema && s.alanHata) not = 'Kar örtüsü çizilemedi: yükseklik verisi indirilemedi.';
    lejantYaz(d, oz, not);
    taneBasla();
    semaHale();
  }
  function beklet(map) {
    if (s.deneme++ > 6) return;
    map.once('idle', () => guncelle(true));
  }

  // ---- lejant ----
  function lejantYaz(d, oz, hata) {
    const saatYazi = saatEtiketi(d.saat);
    const kip = d.mod === 'saat' ? 'seçili saat' : 'saat şeridinin saati (kayıtlı durum kipi)';
    const yagis = !oz ? '' : oz.yagis === null ? 'Yağış: önceki saat verisi yok'
      : oz.yagis > 0 ? `Kar yağıyor: +${oz.yagis} cm/sa (${kacis(oz.yagan)})` : 'Yağış yok: kar derinliği sabit ya da azalıyor';
    // Kapalıyken tek satır özet (saat, en çok kar, "temsili"); açılınca ayrıntılar. Varsayılan: çok geniş ekranda açık
    s.lejantSon = [d, oz, hata];
    const acik = s.lejantAcik ?? window.innerWidth > 1500;
    lejant.classList.toggle('is-kapali', !acik);
    lejant.innerHTML = `
      <button type="button" class="hava-lejant-bas" aria-expanded="${acik}" title="${acik ? 'Ayrıntıları gizle' : 'Ayrıntıları göster'}">
        ${KAR_SVG}<span>Hava görünümü</span><b>${saatYazi}</b><i class="hava-lejant-ok" aria-hidden="true"></i></button>
      <p class="hava-lejant-ozet">${oz ? `En çok kar <b>${kacis(oz.enCok.ilce)} ${kacis(oz.enCok.kar_cm)} cm</b> · temsili örtü` : 'Hava verisi yok'}</p>
      <div class="hava-lejant-govde">
      <p class="hava-lejant-kip">${kip}</p>
      ${oz ? `<p class="hava-lejant-satir"><span>En çok kar</span><b>${kacis(oz.enCok.ilce)} · ${kacis(oz.enCok.kar_cm)} cm</b></p>
      <p class="hava-lejant-satir"><span>${yagis}</span></p>
      <p class="hava-lejant-satir hava-lejant-ruzgar"><span>En güçlü rüzgâr</span><b>${oz.ruzgar} km/sa</b></p>
      <div class="hava-lejant-olcek" aria-hidden="true"><span>az</span><i></i><span>çok kar</span></div>` : ''}
      <p class="hava-lejant-not">Temsili örtü: ilçelerin kar derinliği ve arazi yüksekliğinden türetildi; uydu kar haritası değildir.</p>
      </div>
      ${hata ? `<p class="hava-lejant-hata" role="alert">${kacis(hata)}</p>` : ''}`;
    lejant.hidden = false;
    yerlestir();
  }
  lejant.addEventListener('click', (ev) => {
    if (!ev.target.closest('.hava-lejant-bas')) return;
    s.lejantAcik = lejant.classList.contains('is-kapali');
    if (s.lejantSon) lejantYaz(...s.lejantSon);
    lejant.querySelector('.hava-lejant-bas')?.focus();
  });
  // Geniş ekranda lejant düğmenin hemen altında; dar ekranda haritanın sol üst köşesinde (CSS)
  // Yer bulma: önce düğmenin altı; bir panelle (ör. karar ajanı, başlık) çakışırsa onun soluna, olmazsa altına
  function yerlestir() {
    if (lejant.hidden || window.innerWidth <= 900) { lejant.style.left = lejant.style.top = ''; return; }
    const b = dugme.getBoundingClientRect(), t = tuval.getBoundingClientRect();
    if (!b.width) return;
    const W = lejant.offsetWidth, H = lejant.offsetHeight;
    const engeller = [...kok.querySelectorAll('.hud, .pn-baslik')].map((e) => e.getBoundingClientRect())
      .filter((r) => r.width && r.height && r.height < window.innerHeight * 0.6); // açık büyük paneller sayılmaz
    const carpan = (x, y) => engeller.find((r) => x < r.right + 8 && x + W > r.left - 8 && y < r.bottom + 8 && y + H > r.top - 8);
    let x = Math.min(b.left, t.right - W - 12), y = b.bottom + 10;
    for (let i = 0; i < 4; i++) {
      const r = carpan(x, y);
      if (!r) break;
      const solda = r.left - 10 - W;
      if (solda >= t.left + 12 && !carpan(solda, y)) { x = solda; break; }
      y = r.bottom + 10; // engelin altına in
    }
    lejant.style.left = Math.round(Math.max(12, x - t.left)) + 'px';
    lejant.style.top = Math.round(y - t.top) + 'px';
  }

  // ---- şema karşılığı: yerleşimlerin çevresinde ilçenin kar derinliğine göre beyaz hale ----
  function semaHale() {
    const svg = tuval.querySelector('svg.map-svg');
    if (!svg) return;
    svg.querySelector('.hava-hale')?.remove();
    if (!s.acik || !s.son) return;
    const ilce = new Map((k.graf?.()?.dugumler || []).map((n) => [n.id, bolgeAnahtari(n.ilce)]));
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'hava-hale');
    g.setAttribute('aria-hidden', 'true');
    g.innerHTML = `<defs><radialGradient id="hava-hale-g"><stop offset="0" stop-color="#f4f9fc" stop-opacity="0.55"/>
      <stop offset="0.55" stop-color="#dcebf4" stop-opacity="0.22"/><stop offset="1" stop-color="#dcebf4" stop-opacity="0"/></radialGradient></defs>`;
    for (const n of svg.querySelectorAll('[data-node]')) {
      const c = n.querySelector('.node-mark');
      const kar = s.son.karlar.get(ilce.get(n.dataset.node));
      if (!c || !Number.isFinite(kar)) continue;
      const daire = document.createElementNS(NS, 'circle');
      daire.setAttribute('cx', c.getAttribute('cx'));
      daire.setAttribute('cy', c.getAttribute('cy'));
      daire.setAttribute('r', String(Math.round(16 + kar * 1.3)));
      daire.setAttribute('fill', 'url(#hava-hale-g)');
      daire.setAttribute('opacity', String(Math.min(1, 0.35 + kar / 60).toFixed(2)));
      g.append(daire);
    }
    svg.insertBefore(g, svg.querySelector('.layer-roads'));
  }

  // ---- kar taneleri: yalnız yağış varken; hareket azaltılmışsa, sekme gizliyken, başka sayfadayken yok ----
  let taneler = [], taneRaf = 0, taneSon = 0;
  function taneBasla() {
    const yogun = s.acik && s.son?.yagis > 0 && !hareketAz() && haritaSekmesi(); // sayfaların arkasında yağmaz
    if (!yogun) return taneDurdur();
    const sayi = Math.min(240, Math.round(60 + s.son.yagis * 35));
    const w = tuval.clientWidth, h = tuval.clientHeight;
    if (taneTuval.width !== w || taneTuval.height !== h) Object.assign(taneTuval, { width: w, height: h });
    while (taneler.length < sayi) taneler.push(yeniTane(w, h, true));
    taneler.length = sayi;
    taneTuval.hidden = false;
    if (!taneRaf) taneRaf = requestAnimationFrame(taneKare);
  }
  function yeniTane(w, h, her) {
    const r = 0.7 + Math.random() * 1.6; // uzaktaki küçük ve yavaş, yakındaki iri ve hızlı
    return { x: Math.random() * w, y: her ? Math.random() * h : -4, r, v: 22 + r * 26, f: Math.random() * 6.28 };
  }
  function taneKare(t) {
    taneRaf = 0;
    if (!s.acik || taneTuval.hidden || !kok.isConnected) return;
    if (!haritaSekmesi()) return taneDurdur(); // başka sayfada durur; harita sekmesine dönünce yeniden başlar
    const dt = Math.min(0.1, (t - (taneSon || t)) / 1000);
    if (t - taneSon >= 32 || !taneSon) { // ~30 kare/sn yeter
      taneSon = t;
      const w = taneTuval.width, h = taneTuval.height, c = taneTuval.getContext('2d');
      const ruzgar = Math.min(1.2, (s.son?.ruzgar || 0) / 60); // yatay sürüklenme (yön verisi yok: temsili)
      c.clearRect(0, 0, w, h);
      c.fillStyle = 'rgba(244, 249, 252, 0.78)';
      c.beginPath();
      for (const p of taneler) {
        p.f += dt * 1.3;
        p.y += p.v * dt;
        p.x += (Math.sin(p.f) * 8 + ruzgar * p.v * 0.9) * dt;
        if (p.y > h + 4 || p.x > w + 6) Object.assign(p, yeniTane(w, h, false), { x: Math.random() * w * 1.1 - w * 0.1 });
        c.moveTo(p.x + p.r, p.y);
        c.arc(p.x, p.y, p.r, 0, 6.2832);
      }
      c.fill();
    }
    taneRaf = requestAnimationFrame(taneKare);
  }
  function taneDurdur() {
    cancelAnimationFrame(taneRaf); taneRaf = 0; taneSon = 0;
    taneTuval.hidden = true;
    taneTuval.getContext('2d')?.clearRect(0, 0, taneTuval.width, taneTuval.height);
  }
  window.matchMedia?.('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => (s.acik ? taneBasla() : null));

  // ---- adres: ?kar=1 (yalnız harita sekmesinde yazılır; başka sekmede durum bellekte kalır) ----
  function adresYaz() {
    if (!haritaSekmesi() || typeof ctx.setQuery !== 'function') return;
    const q = { ...sorgu(), kar: s.acik ? '1' : '' };
    ctx.query = q; // saat modülünün sonraki adres yazımları da kar'ı korusun
    ctx.setQuery(q);
  }
  const adresDinle = () => {
    if (!kok.isConnected) { window.removeEventListener('hashchange', adresDinle); return; }
    if (!haritaSekmesi()) return;
    taneBasla(); // başka sayfadayken durmuştu
    const q = sorgu();
    if ('kar' in q && (q.kar === '1') !== s.acik) { s.acik = q.kar === '1'; guncelle(); } // bağlantıyla gelindi
    else if (!('kar' in q) && s.acik) adresYaz(); // sorgusuz sekme bağlantısı: seçim adrese geri yazılır
    yerlestir();
  };
  window.addEventListener('hashchange', adresDinle);

  dugme.addEventListener('click', () => {
    s.acik = !s.acik;
    adresYaz();
    guncelle(true);
  });

  // ---- değişiklikleri izle: saat/rota (saat.dinle), görünüm sınıfları, harita kurulumu, şema yeniden çizimi ----
  saat.dinle(() => guncelle());
  new MutationObserver(() => guncelle()).observe(kok, { attributes: true, attributeFilter: ['class'] });
  if (lfKap) new MutationObserver(() => guncelle()).observe(lfKap, { childList: true });
  new MutationObserver(() => semaHale()).observe(tuval, { childList: true });
  window.addEventListener('resize', () => { yerlestir(); if (taneRaf) taneBasla(); });

  guncelle(true);
  return { acik: () => s.acik, durum: () => ({ ...s, ortu: ortu.durum() }) };
}
