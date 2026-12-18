// Kış Kalkanı — Saat seçici + rota paneli (Modül 2: ister 2.4 ve 2.3'ün haritadaki gösterimi)
// İki mod:
//   "Kayıtlı durum" (varsayılan): yetkilinin kaydettiği durum — Modül 1 davranışı aynen
//   "Saatlik risk"  : seçilen saatin hava riski + elle durum kuralı → ETKİN durum
// Akış: map.js ciz() her çizimde saat.graf(ham) çağırır. Saatlik modda bu fonksiyon
// grafın KOPYASINI döner; her kenarın durum'u o saatin etkin durumudur. Harita renkleri,
// rozetler, sol ray sayıları, ibre, uyarılar, yol listesi aynı graftan okuduğu için
// hepsi kendiliğinden o saate uyar. Saat değişince yalnız ciz() yeniden çağrılır
// (graf yeniden indirilmez; risk cevabı saat başına önbellekte durur).
// Adres: #/harita?saat=07 (saatlik mod) · &kaynak=K06&arac=4x4 (rota paneli)

import { riskCevabi, rotaCevabi, durumSayilari, etkinDurum, saatNo, saatEtiketi, iki, havaIndeksi, havaBul } from '../risk/risk-rules.js';
import { seritHtml, seritBoya, cubuklarHtml, rotaPanelHtml, rotaSonucHtml, rotaAdimlari, saatNotu, kuralTablosuHtml } from './map-saat-html.js';

const ADIM_MS = 1200; // oynatırken bir saat kaç ms
const turkce = new Intl.Collator('tr');
const hareketAz = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const haritaSekmesi = () => document.body.dataset.route === 'harita';
let haber = () => {}; // M3: saat/rota değişince ajan panelini haberdar et (aşağıda kurulur)

/**
 * kok: .map-view · k = { api, ctx, ciz(), vurgula(ids), yolGit(id), noktalaraUc(noktalar) } (map.js verir)
 * Dönen: { graf(ham) } — map.js ciz() içinde çağırır
 */
export function saatKur(kok, k) {
  const { api, ctx } = k;
  const q0 = ctx.query || {};
  const s = {
    mod: saatNo(q0.saat) !== null ? 'saat' : 'kayit',
    saat: saatNo(q0.saat) ?? new Date().getHours(), // senaryo günü: şu anki saatin kaydı
    ham: null, surum: 0, // ham graf (sunucudan) ve her yenilemede artan sürüm
    onbellek: new Map(), // saat → { surum, satirlar: Map(id → risk), hava: indeks, ozet }
    bekleyen: new Map(), // saat → istek sözü (aynı istek iki kez gitmesin)
    oynuyor: null, // setInterval kimliği
    rota: { kaynak: q0.kaynak || '', arac: q0.arac === 'standart' ? 'standart' : '4x4', acik: !!q0.kaynak, d: { durum: 'bos' }, no: 0 },
  };

  // ---- iskelet: şerit (alt orta) + rota bölümü (sol ray, yol listesinin üstü) ----
  kok.insertAdjacentHTML('beforeend', seritHtml());
  kok.querySelector('#pn-lejant .map-hint')?.insertAdjacentHTML('beforebegin', kuralTablosuHtml()); // lejanta puan tablosu
  const serit = kok.querySelector('.hd-saat');
  const iz = serit.querySelector('.hd-saat-iz');
  const alanS = (ad) => serit.querySelector(`[data-saat-alan="${ad}"]`);
  const rotaKutu = document.createElement('section');
  rotaKutu.className = 'hud hd-blok hd-rota';
  rotaKutu.setAttribute('aria-labelledby', 'hd-rota-bas');
  kok.querySelector('.hd-ray')?.insertBefore(rotaKutu, kok.querySelector('.hd-ulasim')); // ağ durumunun hemen altı
  // Şeridin yüksekliği → CSS --saat-h (alt şerit / seçili yol sayfası onun üstünde durur)
  if (window.ResizeObserver) new ResizeObserver(() => kok.style.setProperty('--saat-h', serit.offsetHeight + 'px')).observe(serit);

  // ---- veri: bir saatin risk satırları + o saatin havası (önbellekli) ----
  function saatYukle(h) {
    const surum = s.surum;
    const var_ = s.onbellek.get(h);
    if (var_ && var_.surum === surum) return Promise.resolve(var_);
    const anahtar = `${h}|${surum}`;
    if (s.bekleyen.has(anahtar)) return s.bekleyen.get(anahtar);
    const soz = Promise.all([
      api.getRisk(iki(h)),
      api.getWeather({ saat: iki(h) }).catch(() => []), // hava satırı isteğe bağlı
    ]).then(([risk, hava]) => {
      const satirlar = riskCevabi(risk);
      const kayit = { surum, satirlar, hava: havaIndeksi(Array.isArray(hava) ? hava : hava?.kayitlar || []), ozet: null };
      kayit.ozet = durumSayilari([...grafaUygula(s.ham, kayit, h)?.kenarlar || satirlar.values()]);
      if (surum === s.surum) s.onbellek.set(h, kayit);
      return kayit;
    }).finally(() => s.bekleyen.delete(anahtar));
    s.bekleyen.set(anahtar, soz);
    return soz;
  }

  // Seçili saat yüklenince haritayı yeniden çiz; hata olursa kayıtlı duruma dön
  function seciliYukle() {
    const h = s.saat;
    saatYukle(h).then(() => {
      if (s.mod === 'saat' && h === s.saat) { k.ciz(); seritGuncelle(); }
    }).catch((err) => {
      if (s.mod !== 'saat') return;
      console.warn('Saatlik risk alınamadı:', err?.message || err);
      ctx.ui?.toast?.(`Saatlik risk alınamadı: ${err?.message || err}`, 'error');
      modSec('kayit');
    });
  }

  // Isı çubukları: 24 saatin hepsi (arka planda, bir kez; durum değişince yeniden)
  let isiSurum = -1;
  function isiYukle() {
    if (isiSurum === s.surum) return;
    isiSurum = s.surum;
    for (let h = 0; h < 24; h++) saatYukle(h).then(isiCiz, () => {});
  }
  function isiCiz() {
    const ozetler = Array.from({ length: 24 }, (_, h) => s.onbellek.get(h)?.ozet);
    alanS('cubuklar').innerHTML = cubuklarHtml(ozetler);
    alanS('not').textContent = s.mod === 'saat' ? saatNotu(s.onbellek.get(s.saat)?.ozet) : 'saat seçin → hava riski';
  }

  // ---- grafın saatlik kopyası: her kenarın durumu = o saatin ETKİN durumu ----
  function grafaUygula(ham, kayit, h) {
    if (!ham || !kayit) return null;
    const kenarlar = (ham.kenarlar || []).map((e) => {
      const r = kayit.satirlar.get(String(e.id));
      if (!r) return e;
      // Sunucu elle durumu vermediyse kuralı burada uygula (elle kapalı → kapalı)
      const durum = r.manuel_durum ? r.durum : etkinDurum(e.durum, r.hesaplanan_durum);
      const hava = r.hava || havaBul(kayit.hava, e.hava_bolgesi, h);
      return { ...e, durum, kayitli: e, saatRisk: { ...r, saat: saatEtiketi(h), manuel_durum: r.manuel_durum || e.durum, durum, hava } };
    });
    return { ...ham, kenarlar, saat: { no: h, etiket: saatEtiketi(h) } };
  }

  /** map.js ciz() her çizimde çağırır: kayıtlı modda ham graf, saatlik modda kopya */
  function graf(ham) {
    if (ham !== s.ham) { // yeni graf (ilk yükleme ya da durum değişikliği sonrası yenileme)
      const ilk = !s.ham;
      s.ham = ham; s.surum++;
      rotaDoldur(ilk);
      if (s.mod === 'saat') { isiYukle(); if (s.rota.kaynak) rotaHesapla(); }
    }
    if (s.mod !== 'saat' || !ham) return ham;
    const kayit = s.onbellek.get(s.saat);
    if (!kayit || kayit.surum !== s.surum) seciliYukle();
    return grafaUygula(ham, kayit, s.saat) || ham; // yüklenene kadar eski veri ya da kayıtlı durum
  }

  // ---- durum değişiklikleri ----
  function modSec(m) {
    if (m === s.mod) return;
    s.mod = m;
    if (m === 'saat') { isiYukle(); if (s.rota.kaynak) rotaHesapla(); } else { durdur(); rotaKaldir(false); }
    seritGuncelle(); adresYaz(); k.ciz();
  }
  function saatSec(h, { oynatma = false } = {}) {
    h = ((h % 24) + 24) % 24;
    if (!oynatma) durdur();
    if (s.mod !== 'saat') { s.saat = h; modSec('saat'); }
    else if (h !== s.saat) { s.saat = h; seritGuncelle(); adresYaz(); k.ciz(); }
    if (s.rota.kaynak) rotaHesapla();
  }

  // ---- oynat / durdur (hareket azaltılmışsa kapalı) ----
  function oynat() {
    if (s.oynuyor || hareketAz()) return;
    s.oynuyor = setInterval(() => {
      if (!kok.isConnected || !haritaSekmesi()) return durdur();
      saatSec(s.saat + 1, { oynatma: true });
    }, ADIM_MS);
    if (s.mod !== 'saat') modSec('saat'); // oynuyor işaretinden sonra: rota yeniden hesaplanırken kamera uçmasın
    seritGuncelle();
  }
  function durdur() {
    if (!s.oynuyor) return;
    clearInterval(s.oynuyor); s.oynuyor = null;
    seritGuncelle();
  }

  // ---- şeridin görünümü (boyama map-saat-html.js'te) ----
  function seritGuncelle() {
    kok.classList.toggle('is-saatli', s.mod === 'saat');
    seritBoya(serit, { mod: s.mod, saat: s.saat, oynuyor: !!s.oynuyor, hareketAz: hareketAz() });
    isiCiz();
    rotaSaat();
    haber();
  }

  // ---- adres: ?saat=07&kaynak=K06&arac=4x4 (yalnız harita sekmesinde yazılır) ----
  function adresYaz() {
    if (!haritaSekmesi() || typeof ctx.setQuery !== 'function') return;
    const r = s.rota.kaynak && s.mod === 'saat';
    const q = { ...(ctx.query || {}), saat: s.mod === 'saat' ? iki(s.saat) : '', kaynak: r ? s.rota.kaynak : '', arac: r ? s.rota.arac : '' };
    if (r) q.rota = ''; // panel rotası ?rota= vurgusunun yerini alır
    ctx.query = q;
    ctx.setQuery(q);
  }
  // Bağlantıyla gelinirse (#/harita?saat=03) uygula; sorgusuz gelinirse mevcut seçimi adrese yaz
  const adresDinle = () => {
    if (!kok.isConnected) return window.removeEventListener('hashchange', adresDinle);
    if (!haritaSekmesi()) return durdur();
    const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
    const h = saatNo(q.saat);
    if (q.kaynak && q.kaynak !== s.rota.kaynak) { s.rota.kaynak = q.kaynak; s.rota.acik = true; rotaDoldur(true); }
    if (q.arac === 'standart' || q.arac === '4x4') s.rota.arac = q.arac;
    if (h !== null) saatSec(h); else adresYaz();
    // Yerleşim sayfasından dönüşte sayfa vurgusu kalkar: etkin rota vurgusunu geri getir
    const r = s.rota.d.sonuc;
    if (!q.rota && r) setTimeout(() => k.vurgula(r.ulasilabilir ? r.yollar : r.engelleyen), 0);
  };
  window.addEventListener('hashchange', adresDinle);

  // ---- şerit olayları ----
  serit.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.saatMod) { durdur(); modSec(b.dataset.saatMod); }
    else if (b.dataset.saatAdim) saatSec(s.saat + Number(b.dataset.saatAdim));
    else if ('saatOynat' in b.dataset) { if (s.oynuyor) durdur(); else oynat(); }
  });
  // Klavye: şeritte ←/→ saat değiştirir; izde Home/End/PageUp/PageDown da çalışır
  serit.addEventListener('keydown', (ev) => {
    const ad = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -3, PageUp: 3 }[ev.key];
    const izde = ev.target === iz;
    if (ad !== undefined && (izde || ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) { ev.preventDefault(); saatSec(s.saat + ad); }
    else if (izde && (ev.key === 'Home' || ev.key === 'End')) { ev.preventDefault(); saatSec(ev.key === 'Home' ? 0 : 23); }
  });
  // Sürükle / dokun: imlecin altındaki saat
  const izSaati = (x) => {
    const r = iz.querySelector('.hd-saat-cubuklar').getBoundingClientRect();
    return Math.max(0, Math.min(23, Math.floor(((x - r.left) / r.width) * 24)));
  };
  let surukle = null;
  iz.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    surukle = ev.pointerId;
    iz.setPointerCapture?.(ev.pointerId);
    iz.classList.add('is-surukle');
    saatSec(izSaati(ev.clientX));
  });
  iz.addEventListener('pointermove', (ev) => { if (surukle === ev.pointerId) { const h = izSaati(ev.clientX); if (h !== s.saat) saatSec(h); } });
  const birak = () => { surukle = null; iz.classList.remove('is-surukle'); };
  iz.addEventListener('pointerup', birak);
  iz.addEventListener('pointercancel', birak);

  // =====================================================================
  // ROTA PANELİ: köy + araç + seçili saat → en yakın hastane (api.getRoute)
  // =====================================================================
  const adlar = () => Object.fromEntries((s.ham?.dugumler || []).map((n) => [n.id, n.ad]));

  // Köy listesi değişebilir (ilk yükleme): paneli yeniden kur, seçim korunur
  function rotaDoldur(ilk) {
    const koyler = (s.ham?.dugumler || []).filter((n) => n.tur === 'koy').sort((a, b) => turkce.compare(a.ad, b.ad));
    if (!ilk && rotaKutu.childElementCount) return;
    rotaKutu.innerHTML = rotaPanelHtml(koyler, s.rota.kaynak, s.rota.arac, s.rota.acik);
    rotaCiz();
  }
  function rotaCiz() {
    const kutu = rotaKutu.querySelector('[data-rota-alan="sonuc"]');
    if (!kutu) return;
    kutu.innerHTML = rotaSonucHtml(s.rota.d);
    rotaKutu.querySelectorAll('[data-rota-arac]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rotaArac === s.rota.arac)));
    const kural = rotaKutu.querySelector('.hd-rota-kural');
    if (kural) kural.textContent = s.rota.arac === 'standart' ? 'Yalnız açık yollar.' : 'Açık + riskli yollar; riskli yol ×1,5.';
    rotaSaat();
    haber();
  }
  const rotaSaat = () => {
    const el = rotaKutu.querySelector('[data-rota-alan="saat"]');
    if (el) el.textContent = s.mod === 'saat' ? saatEtiketi(s.saat) : '';
  };

  async function rotaHesapla() {
    const no = ++s.rota.no;
    const { kaynak, arac } = s.rota, oynarken = !!s.oynuyor; // oynatma sırasında istenen rota kamerayı oynatmaz
    if (!kaynak) return rotaKaldir();
    if (s.mod !== 'saat') return modSec('saat'); // saatlik moda geçer, rotayı o yeniden ister
    const saat = saatEtiketi(s.saat);
    if (s.rota.d.durum !== 'tamam') { s.rota.d = { durum: 'yukleniyor' }; rotaCiz(); }
    try {
      // Rota ile birlikte o saatin riski de beklenir: adım satırları kayıtlı değil, saatlik durumu göstersin
      const sonuc = rotaCevabi((await Promise.all([api.getRoute({ kaynak, arac, saat: iki(s.saat) }), saatYukle(s.saat).catch(() => null)]))[0]);
      if (no !== s.rota.no) return; // daha yeni bir istek var
      const ad = adlar();
      // Adım satırları: o saatin etkin durumları (elle durum kuralı dahil) ve uç adlarıyla
      const gorunen = grafaUygula(s.ham, s.onbellek.get(s.saat), s.saat) || s.ham;
      sonuc.adimlar = rotaAdimlari(sonuc, kaynak, gorunen?.kenarlar || [], ad);
      s.rota.d = { durum: 'tamam', sonuc, saat, arac, kaynakAd: ad[kaynak] || kaynak };
      k.vurgula(sonuc.ulasilabilir ? sonuc.yollar : sonuc.engelleyen); // ULAŞILAMAZ: önünü kesen yollar öne çıkar
      if (sonuc.ulasilabilir && !ayniRota(sonuc)) rotayaUc(sonuc.adimlar, oynarken);
    } catch (err) {
      if (no !== s.rota.no) return;
      s.rota.d = { durum: 'hata', mesaj: err?.message || String(err) };
      k.vurgula([]);
    }
    rotaCiz();
  }

  // Haritayı güzergâha sığdır (kaynak + hastane + aradaki yerleşimler); saat değişip rota aynıysa kımıldama.
  // Oynatma sürerken güzergâh değişse de kamera yerinde kalır (yalnız vurgu güncellenir): kullanıcının bıraktığı
  // bakış ve yörünge dönüşü saat geçişlerinde bozulmaz. Uçuşta eğim ve yön korunur (motor: noktalaraUc).
  let sonUcus = '';
  const ayniRota = (r) => sonUcus === r.yollar.join(',');
  function rotayaUc(adimlar, oynarken) {
    const byNode = new Map((s.ham?.dugumler || []).map((n) => [n.id, n]));
    const noktalar = adimlar.flatMap((a) => [byNode.get(a.nereden), byNode.get(a.nereye)]).filter(Boolean).map((n) => [Number(n.lon), Number(n.lat)]);
    sonUcus = adimlar.map((a) => a.yol).join(',');
    if (oynarken || s.oynuyor || kok.classList.contains('is-sema')) return;
    k.noktalaraUc(noktalar);
  }

  function rotaKaldir(secimiSil = true) {
    sonUcus = '';
    s.rota.no++;
    if (secimiSil) { s.rota.kaynak = ''; const sel = rotaKutu.querySelector('[data-rota-kaynak]'); if (sel) sel.value = ''; }
    if (s.rota.d.durum !== 'bos') k.vurgula([]);
    s.rota.d = { durum: 'bos' };
    rotaCiz();
    adresYaz();
  }

  rotaKutu.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.classList.contains('hd-rota-bas')) {
      s.rota.acik = b.getAttribute('aria-expanded') !== 'true';
      b.setAttribute('aria-expanded', String(s.rota.acik));
      rotaKutu.querySelector('.hd-rota-govde').hidden = !s.rota.acik;
    } else if (b.dataset.rotaArac) {
      durdur();
      s.rota.arac = b.dataset.rotaArac;
      rotaCiz();
      if (s.rota.kaynak) { rotaHesapla(); adresYaz(); }
    } else if ('rotaTemizle' in b.dataset) rotaKaldir();
    else if (b.dataset.yol) k.yolGit(b.dataset.yol);
  });
  rotaKutu.addEventListener('change', (ev) => {
    if (!ev.target.matches('[data-rota-kaynak]')) return;
    durdur();
    s.rota.kaynak = ev.target.value;
    if (!s.rota.kaynak) return rotaKaldir();
    s.rota.d = { durum: 'yukleniyor' };
    if (s.mod !== 'saat') modSec('saat'); else rotaHesapla();
    adresYaz();
  });

  // =====================================================================
  // MODÜL 3 KARAR AJANI (map-ajan.js) — tek doğruluk kaynağı
  // Ajan cevabının saati, köyü ve aracı BU panele yazılır: rota sorusunda haritadaki güzergâhı
  // yine rota paneli hesaplar ve vurgular (ULAŞILAMAZ'da önünü kesen yollar); başka sorularda
  // panelin rotası kaldırılır ki iki vurgu kaynağı kavga etmesin. Dinleyiciler saat/rota
  // değişince haber alır (ajan kartı "harita artık başka saati gösteriyor" diyebilsin).
  // =====================================================================
  const dinleyiciler = new Set();
  const durumOzeti = () => ({ mod: s.mod, saat: s.saat, kaynak: s.rota.kaynak, arac: s.rota.arac, rota: s.rota.d });
  haber = () => dinleyiciler.forEach((f) => f(durumOzeti()));

  function ajanaUy({ saat, kaynak = '', arac }) {
    durdur();
    sonUcus = ''; // yeni soru = açık istek: güzergâh aynı olsa da kamera ona gider
    if (arac === 'standart' || arac === '4x4') s.rota.arac = arac;
    if (kaynak) { s.rota.kaynak = kaynak; s.rota.acik = true; s.rota.d = { durum: 'yukleniyor' }; rotaDoldur(true); }
    else if (s.rota.kaynak) rotaKaldir();
    const h = saatNo(saat);
    if (h !== null) saatSec(h); // saatlik moda geçer; köy varsa rotayı o hesaplar
    else if (s.rota.kaynak) rotaHesapla();
    adresYaz();
  }

  // Yolların uçları + yerleşimler → kamera kadrajı (oynatılırken ve şemada kımıldamaz)
  function uc({ yollar = [], dugumler = [] } = {}) {
    if (s.oynuyor || kok.classList.contains('is-sema')) return;
    const byNode = new Map((s.ham?.dugumler || []).map((n) => [n.id, n]));
    const kenar = new Map((s.ham?.kenarlar || []).map((e) => [String(e.id), e]));
    const idler = [...dugumler, ...yollar.flatMap((id) => [kenar.get(id)?.baslangic, kenar.get(id)?.bitis])];
    const noktalar = [...new Set(idler)].map((id) => byNode.get(id)).filter(Boolean).map((n) => [Number(n.lon), Number(n.lat)]);
    if (noktalar.length) k.noktalaraUc(noktalar);
  }

  seritGuncelle();
  return {
    graf, ajanaUy, uc, durum: durumOzeti, hava: (h) => saatYukle(h).then((x) => x.hava), // hava: map-hava.js (önbellekten)
    yerAdi: (id) => (s.ham?.dugumler || []).find((n) => n.id === id)?.ad ?? null,
    dinle: (f) => { dinleyiciler.add(f); return () => dinleyiciler.delete(f); },
  };
}
