// Kış Kalkanı — Karar ajanı paneli (Modül 3): operatör doğal dilde sorar, ajan cevaplar
// Yer: masaüstünde sağ üstte küçük düğme; açılınca sağ kenarda tam boy panel (uyarılar
// paneli o sırada gizlenir, denetim düğmeleri ve alt şeritler panelin soluna kayar: üst üste
// binme yok). Dar ekranda saat şeridinin hemen altında, akışın içinde açılır.
//
// Harita bağı — tek doğruluk kaynağı (map-saat.js ajanaUy):
//   rota sorusu   → cevabın saati, köyü ve aracı ROTA PANELİNE yazılır; güzergâhı (ULAŞILAMAZ'da
//                   önünü kesen yolları) rota paneli hesaplar ve vurgular. Panelin sonucu ajanın
//                   cevabıyla karşılaştırılır; farklıysa (ör. son bilinen hava) kartta açıkça söylenir.
//   diğer sorular → rota panelinin rotası kaldırılır, saat şeridi cevabın saatine geçer,
//                   cevaptaki yollar bu panelden vurgulanır.
// Kullanıcı sonra saati/köyü değiştirirse kart "harita artık başka şeyi gösteriyor" der ve
// "Haritada göster" ile cevaba geri dönülür. Sayı üretilmez: hepsi ajanın cevabından.
// HTML → map-ajan-html.js · istemci ve tarayıcı içi demo ajanı → ../ajan/yerel.js

import { ajanIstemcisi } from '../agent/agent-client.js';
import {
  iskeletHtml, bosHtml, yukleniyorHtml, hataHtml, gecmisHtml, cevapHtml, vurguYollari, engelYollari, havaTuru, ORNEKLER, sozlesmeAlanlari,
} from './map-ajan-html.js';
import { kacis } from './map-geo.js';

const GECMIS_ANAHTAR = 'kisKalkani.ajan.gecmis';
const GECMIS_EN_COK = 5;
const iki = (n) => String(n).padStart(2, '0');
const hh = (n) => `${iki(n)}:00`;
const ayni = (a = [], b = []) => a.length === b.length && a.every((x, i) => x === b[i]);

// Son 5 soru: oturum belleği (sekme kapanınca silinir)
function gecmisOku() {
  try { const l = JSON.parse(sessionStorage.getItem(GECMIS_ANAHTAR)); return Array.isArray(l) ? l.filter((x) => typeof x === 'string').slice(0, GECMIS_EN_COK) : []; } catch { return []; }
}
function gecmisYaz(l) { try { sessionStorage.setItem(GECMIS_ANAHTAR, JSON.stringify(l)); } catch { /* gizli sekme: yalnız bellekte */ } }

/**
 * kok: .map-view · k = { api, saat (saatKur dönüşü), vurgula(ids), yolGit(id) } — map.js verir
 */
export function ajanKur(kok, k) {
  const { api, saat, vurgula } = k; // yolGit: çipler data-yol taşır → map-panels.js dinler
  kok.insertAdjacentHTML('beforeend', iskeletHtml());
  const kutu = kok.querySelector('.hd-ajan');
  const acDugme = kutu.querySelector('.hd-ajan-ac');
  const govde = kutu.querySelector('.hd-ajan-govde');
  const alan = (ad) => kutu.querySelector(`[data-ajan="${ad}"]`);
  const soruEl = kutu.querySelector('#hd-ajan-soru');
  const st = {
    acik: false, no: 0, son: null, sonSoru: '', ariza: false, demo: false, aktif: null,
    gecmis: gecmisOku(), istemci: null,
  };
  const istemci = () => (st.istemci ??= ajanIstemcisi(api).then((i) => { st.demo = i.tur === 'demo'; return i; })
    .catch((h) => { st.istemci = null; throw h; }));

  // ---- panel aç / kapat ----
  function panelAc(acik, { odak = true } = {}) {
    st.acik = acik;
    acDugme.setAttribute('aria-expanded', String(acik));
    govde.hidden = !acik;
    kok.classList.toggle('is-ajan', acik);
    if (acik) {
      durumYukle();
      if (!st.son && !alan('sonuc').childElementCount) alan('sonuc').innerHTML = bosHtml(st.demo);
      saatIpucu();
      if (odak) soruEl.focus();
    } else if (odak) acDugme.focus();
  }
  acDugme.addEventListener('click', () => panelAc(true));

  // ---- ajan durumu (başlık altı) + hava kesintisi bayrağı ----
  async function durumYukle() {
    const el = alan('durum');
    el.classList.remove('is-hata');
    try {
      const i = await istemci();
      const d = await i.durum();
      el.textContent = i.tur === 'demo'
        ? 'Tarayıcı içi demo · sunucu yok · kural tabanlı çözümleme'
        : `Ajan servisi çevrimiçi · çekirdek ${d.cekirdek === 'erisilebilir' ? 'erişilebilir' : 'ERİŞİLEMİYOR'} · yapay zeka ${d.yapay_zeka === 'acik' ? 'açık' : 'kapalı (kural tabanlı)'}`;
      el.classList.toggle('is-hata', i.tur !== 'demo' && d.cekirdek !== 'erisilebilir');
    } catch (h) {
      el.innerHTML = `${kacis(h?.status === 502 ? 'Ajan servisine ulaşılamıyor' : (h?.message || 'Ajan durumu alınamadı'))} <button type="button" class="hd-ajan-bag" data-ajan="durum-yenile">Yeniden dene</button>`;
      el.classList.add('is-hata');
    }
  }
  async function arizaOku() {
    try { arizaGoster((await (await istemci()).ariza()).hava); } catch { /* bayrak okunamazsa kapalı görünür */ }
  }
  function arizaGoster(acik) {
    st.ariza = !!acik;
    const b = alan('ariza');
    b.setAttribute('aria-checked', String(st.ariza));
    kutu.classList.toggle('is-ariza', st.ariza);
    acDugme.title = st.ariza ? 'Karar ajanı — hava kesintisi benzetimi AÇIK' : 'Karar ajanı: doğal dilde soru sorun';
    alan('ariza-not').textContent = st.ariza
      ? 'AÇIK · hava servisi bilerek bozuldu: ajan çökmez, son bilinen hava verisiyle cevaplar ve bunu cevapta söyler.'
      : `Kapalı · ajan havayı ${st.demo ? 'yerel hava kaynağından' : 'çekirdeğin hava aracından'} güncel alır.`;
  }
  async function arizaDegistir() {
    const b = alan('ariza');
    b.disabled = true;
    try { arizaGoster((await (await istemci()).arizaAyarla(!st.ariza)).hava); } catch (h) {
      alan('ariza-not').textContent = `Benzetim değiştirilemedi: ${h?.message || h}`;
    } finally { b.disabled = false; }
  }

  // ---- soru sor ----
  function hataGoster(m) {
    const el = alan('hata');
    el.hidden = !m;
    el.textContent = m || '';
    soruEl.setAttribute('aria-invalid', String(!!m));
  }
  async function sor(metin) {
    const soru = String(metin ?? '').trim();
    if (!soru) { hataGoster('Önce bir soru yazın ya da aşağıdaki örneklerden birini seçin.'); soruEl.focus(); return; }
    hataGoster('');
    soruEl.value = soru;
    boyla();
    st.sonSoru = soru;
    gecmisEkle(soru);
    const no = ++st.no;
    const sonuc = alan('sonuc');
    sonuc.innerHTML = yukleniyorHtml(soru);
    sonuc.setAttribute('aria-busy', 'true');
    alan('sor').disabled = true;
    alan('duyuru').textContent = 'Ajan çalışıyor…';
    try {
      const c = await (await istemci()).sor(soru, saat.durum().saat);
      if (no !== st.no) return;
      st.son = c;
      kartCiz();
      haritayaUygula(c);
      alan('duyuru').textContent = `Ajan cevabı: ${c.cevap}${havaTuru(c) === 'son' || havaTuru(c) === 'yok' ? ` Dikkat: hava verisi ${c.hava_verisi}` : ''}`;
    } catch (h) {
      if (no !== st.no) return;
      st.son = null;
      sonuc.innerHTML = hataHtml(h, st.demo);
      alan('duyuru').textContent = `Cevap alınamadı: ${h?.message || h}`;
      if (h?.status === 502) durumYukle();
    } finally {
      if (no === st.no) { sonuc.setAttribute('aria-busy', 'false'); alan('sor').disabled = false; }
    }
    alan('kaydir').scrollTop = 0;
  }

  function kartCiz() {
    if (!st.son) return;
    alan('sonuc').innerHTML = cevapHtml(st.son, {
      adimlarAdresi: (st.istemci && !st.demo) ? 'api/ajan/adimlar?son=50' : null,
      yerAdi: saat.yerAdi,
    });
    eskiCiz();
  }

  function gecmisEkle(soru) {
    st.gecmis = [soru, ...st.gecmis.filter((q) => q !== soru)].slice(0, GECMIS_EN_COK);
    gecmisYaz(st.gecmis);
    alan('gecmis').innerHTML = gecmisHtml(st.gecmis);
  }
  alan('gecmis').innerHTML = gecmisHtml(st.gecmis);

  // ---- harita bağı (dosya başındaki açıklama) ----
  function haritayaUygula(c) {
    const z = c.cozumleme || {};
    if (c.niyet === 'anlasilamadi' || z.saat == null) return;
    st.aktif = null; // ara bildirimler eski cevabı "değişti" saymasın
    if (c.niyet === 'rota' && z.kaynak) {
      saat.ajanaUy({ saat: z.saat, kaynak: z.kaynak.id, arac: z.arac });
      st.aktif = { niyet: 'rota', saat: z.saat, kaynak: z.kaynak.id, arac: z.arac, bekle: true, eski: false, fark: false };
    } else {
      const ids = vurguYollari(c);
      saat.ajanaUy({ saat: z.saat });
      vurgula(ids);
      saat.uc({ yollar: ids, dugumler: c.sonuc?.ulasilamayan || [] });
      st.aktif = { niyet: c.niyet, saat: z.saat, kaynak: '', ids, eski: false };
    }
    eskiCiz();
  }

  // Saat/rota paneli değişti: rota cevabında panelin sonucunu karşılaştır; başka saate geçildiyse işaretle
  saat.dinle((d) => {
    if (st.acik) saatIpucu();
    const a = st.aktif;
    if (!a || !st.son) return;
    if (a.niyet === 'rota' && a.bekle && d.rota.durum === 'tamam' && d.kaynak === a.kaynak && d.arac === a.arac && d.saat === a.saat) {
      a.bekle = false;
      const r = d.rota.sonuc;
      const ajan = st.son.sonuc || {};
      a.fark = r.ulasilabilir !== !!ajan.ulasilabilir || (r.ulasilabilir ? !ayni(r.yollar, st.son.rota) : !ayni(r.engelleyen, engelYollari(st.son).filter((id) => r.engelleyen.includes(id))));
      if (!r.ulasilabilir) saat.uc({ yollar: r.engelleyen, dugumler: [a.kaynak] }); // rota paneli ULAŞILAMAZ'da uçmaz
    }
    const eski = d.mod !== 'saat' || d.saat !== a.saat || (a.niyet === 'rota' ? d.kaynak !== a.kaynak || d.arac !== a.arac : !!d.kaynak);
    if (eski && !a.eski && a.niyet !== 'rota' && !d.kaynak) vurgula([]); // başka saatin vurgusu kalmasın
    if (eski !== a.eski || a.fark) { a.eski = eski; eskiCiz(); }
  });

  function eskiCiz() {
    const el = alan('sonuc').querySelector('[data-ajan="eski"]');
    const a = st.aktif;
    if (!el) return;
    if (!a || (!a.eski && !a.fark)) { el.innerHTML = ''; return; }
    const d = saat.durum();
    const neden = a.eski
      ? `Harita şu an ${d.mod === 'saat' ? `saat ${hh(d.saat)} durumunu` : 'kayıtlı durumu'}${d.kaynak && d.kaynak !== a.kaynak ? ' ve rota panelindeki başka bir köyü' : ''} gösteriyor; bu cevap saat ${hh(a.saat)} için.`
      : 'Haritadaki güzergâhı rota paneli çekirdeğin bu saatteki hava kaydıyla hesapladı; ajanın cevabı (son bilinen / eksik hava verisiyle) farklı çıktı.';
    el.innerHTML = `<p class="hd-ajan-eski" role="note"><span>${kacis(neden)}</span>${a.eski ? '<button type="button" class="hd-ajan-bag" data-ajan="goster">Haritada göster</button>' : ''}</p>`;
  }

  function saatIpucu() {
    const d = saat.durum();
    alan('saat-ipucu').textContent = `saat yazılmazsa seçili saat (${hh(d.saat)}) kullanılır`;
  }

  // ---- olaylar ----
  alan('form').addEventListener('submit', (ev) => { ev.preventDefault(); sor(soruEl.value); });
  soruEl.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); sor(soruEl.value); }
  });
  // Soru kutusu yazdıkça büyür (en fazla CSS max-height); örnek seçilince de
  const boyla = () => { soruEl.style.height = 'auto'; soruEl.style.height = `${soruEl.scrollHeight + 2}px`; };
  soruEl.addEventListener('input', () => { if (soruEl.value.trim()) hataGoster(''); boyla(); });
  soruEl.addEventListener('focus', saatIpucu);
  kutu.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && st.acik && govde.contains(ev.target)) { ev.preventDefault(); panelAc(false); }
  });
  govde.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b || !govde.contains(b)) return;
    const v = b.dataset;
    if (v.ajan === 'kapat') panelAc(false);
    else if (v.ajan === 'ariza') arizaDegistir();
    else if (v.ajan === 'yeniden') sor(st.sonSoru);
    else if (v.ajan === 'durum-yenile') durumYukle();
    else if (v.ajan === 'goster' && st.son) haritayaUygula(st.son);
    else if (v.ornek !== undefined) sor(ORNEKLER[Number(v.ornek)]?.soru);
    else if (v.soru) sor(v.soru);
    // data-yol çipleri: map-panels.js panelOlaylari zaten yolGit çağırır (çift seçim olmasın)
    else if (v.koy) saat.uc({ dugumler: [v.koy] });
    else if (v.ajan === 'kopyala') kopyala();
  });

  // Ham cevabı (sözleşme alanları) panoya kopyala; pano izni yoksa metni seçili bırak
  async function kopyala() {
    const not = alan('sonuc').querySelector('[data-ajan="kopya-not"]');
    const metin = st.son ? JSON.stringify(sozlesmeAlanlari(st.son), null, 2) : '';
    try {
      await navigator.clipboard.writeText(metin);
      if (not) not.textContent = 'Kopyalandı';
    } catch {
      const pre = alan('sonuc').querySelector('.hd-ajan-json pre');
      if (pre) getSelection()?.selectAllChildren(pre);
      if (not) not.textContent = 'Pano izni yok: metin seçildi (Ctrl+C)';
    }
  }

  // Kısayol: harita sekmesinde "/" → paneli aç ve soru kutusuna odaklan (yazı alanındayken değil)
  const kisayol = (ev) => {
    if (!kok.isConnected) { document.removeEventListener('keydown', kisayol); return; }
    if (ev.key !== '/' || ev.ctrlKey || ev.metaKey || ev.altKey || document.body.dataset.route !== 'harita') return;
    if (ev.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    ev.preventDefault();
    if (!st.acik) panelAc(true); else soruEl.focus();
  };
  document.addEventListener('keydown', kisayol);

  arizaOku(); // açılışta bayrağı oku: kesinti açıksa kapalı düğmede de işaret görünür
  return { sor, panelAc };
}
