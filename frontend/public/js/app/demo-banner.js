// demo-banner.js — Yerel sürücü seçildiyse üst barın altına küçük bir şerit koyar:
// verinin nerede durduğunu söyler; "Sıfırla" ile yerel veri silinip sayfa baştan yüklenir.

export function demoBildirimiGoster(onReset) {
  if (document.getElementById('demo-banner')) return; // iki kez eklenmesin
  const serit = document.createElement('div');
  serit.id = 'demo-banner';
  serit.className = 'demo-banner';
  serit.setAttribute('role', 'note');
  serit.innerHTML = `
    <span>Demo modu: veriler bu tarayıcıda saklanır (sunucu yok)</span>
    <button type="button" class="btn btn-small" data-act="demo-sifirla">Sıfırla</button>`;

  serit.querySelector('[data-act=demo-sifirla]').addEventListener('click', () => {
    if (confirm('Demo verisindeki tüm durum değişiklikleri ve geçmiş silinsin mi?')) {
      onReset();
    }
  });

  // Bağlantı uyarısı kutusunun hemen arkasına (yoksa ana içerikten önce) yerleştir
  const yer = document.getElementById('conn-banner') || document.querySelector('header');
  if (yer) yer.after(serit);
  else document.body.prepend(serit);
}
