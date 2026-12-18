<p align="center">
  <img src="docs/assets/banner.svg" alt="Kış Kalkanı: kar yağarken hangi yol açık, ambulans hangi hastaneye hangi yoldan gider? Bitlis kış yolları karar destek sistemi." width="100%">
</p>

<p align="center">
  <b>Bitlis'in 23 yerleşimini ve 30 yolunu tanıyan karar destek sistemi. Saat saat hangi yolun kapanacağını hesaplar, ambulansı en yakın hastaneye götüren yolu bulur ve "neden bu yol?" sorusunu Türkçe cevaplar.</b>
</p>

<p align="center">
  <a href="https://github.com/tetha42/code-night/actions/workflows/test.yml"><img alt="Testler" src="https://github.com/tetha42/code-night/actions/workflows/test.yml/badge.svg?branch=main"></a>
  <a href="https://tetha42.github.io/code-night/"><img alt="Canlı demo" src="https://img.shields.io/badge/canl%C4%B1%20demo-a%C3%A7%C4%B1k-3ddc97"></a>
  <img alt="346 test" src="https://img.shields.io/badge/test-346%20ge%C3%A7iyor-2ea44f">
  <img alt="Node.js 24 ve üstü" src="https://img.shields.io/badge/Node.js-24%2B-5fa04e">
  <img alt="Bağımlılık yok" src="https://img.shields.io/badge/ba%C4%9F%C4%B1ml%C4%B1l%C4%B1k-0-5fd4e8">
  <img alt="Docker Compose" src="https://img.shields.io/badge/docker%20compose-2%20servis-2496ed">
</p>

<p align="center">
  <a href="#kış-kalkanı-nedir">Nedir?</a> ·
  <a href="#ekran-görüntüleri">Ekranlar</a> ·
  <a href="#neler-yapar">Neler yapar?</a> ·
  <a href="#nasıl-çalışır">Nasıl çalışır?</a> ·
  <a href="#neyi-yapmaz">Neyi yapmaz?</a> ·
  <a href="#kurulum-ve-çalıştırma">Kurulum</a> ·
  <a href="#api">API</a> ·
  <a href="#ister-tablosu">İster tablosu</a>
</p>

> 🔗 **Canlı demo: <https://tetha42.github.io/code-night/>**
> Kurulum gerekmez, tarayıcıda açılır. Orada sunucu yoktur; aynı kurallar tarayıcıda çalışır ve
> sayfa bunu "Demo modu" diye belirtir. İki servisli gerçek kurulum için: `docker compose up --build`.

---

## Kış Kalkanı nedir?

Bitlis'te kış sert geçer: gece kar bastırır, bir köy yolu kapanır, sabah o köyden hasta çıkar.
Yetkilinin o anda bilmesi gereken üç şey vardır: **hangi yollar kapalı, hangi köyler kopuk,
ambulans nereden gider.**

**Kış Kalkanı bu üç soruyu cevaplar.** Yol verisini ve 24 saatlik hava tahminini alır, her yol
için saat saat risk puanı hesaplar, haritayı buna göre boyar ve her köy için en yakın hastaneye
giden yolu bulur.

- **Kurulum derdi yok:** `npm install` yok, harici paket yok; Node.js'in yerleşik modülleri yeter.
- **Sayılar hesaptan gelir:** rota, maliyet ve risk puanı kurallı bir motordan çıkar; hiçbiri tahmin değildir.
- **Soru sorulabilir:** "Saat 10'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider?" yazarsınız, gerekçesiyle cevap alırsınız.

> **Kısaca:** kar yağarken harita yalan söylemez, ambulans yolda kalmaz.

---

## Ekran görüntüleri

<p align="center">
  <img src="docs/assets/ekran/harita.jpg" alt="Harita: 3 boyutlu arazide Bitlis'in yolları durumuna göre renkli; solda açık, riskli, kapalı sayıları ve ulaşılabilirlik göstergesi, altta saat şeridi" width="100%">
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/assets/ekran/kar-ortusu.jpg" alt="Kar örtüsü açık, saat 04:00: arazi karla kaplı, 14 yol kapalı, 12 yol riskli, göller boyanmamış"></td>
    <td width="50%"><img src="docs/assets/ekran/karar-ajani.jpg" alt="Karar ajanı paneli: Taşlıyamaç sorusuna Mutki, 17 birim, Y18 sonra Y17 cevabı ve gerekçe satırları"></td>
  </tr>
  <tr>
    <td align="center"><sub>Kar örtüsü: arazi, seçili saatin kar verisine göre beyaza bürünür</sub></td>
    <td align="center"><sub>Karar ajanı: soru, cevap, rota ve gerekçe tek kartta</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/assets/ekran/ulasilamaz.jpg" alt="Ulaşılamaz durumu: saat 07:00'de Çatakbaşı'ndan hiçbir hastaneye yol yok; önünü kesen yollar Y09, Y10, Y12 ve hava verisinin son bilinen kayıt olduğu uyarısı" width="100%">
</p>

<sub>Görüntüler geliştirme sırasında alınmıştır; canlıdaki görünüm küçük ayrıntılarda farklı olabilir.</sub>

---

## Neler yapar?

### 🗺️ Harita
Yollar gerçek güzergâhlarını izler ve durumuna göre boyanır: **yeşil** açık, **turuncu** riskli,
**kırmızı** kapalı. Zemin 3 boyutlu arazi ve uydu görüntüsüdür. İnternet ya da WebGL yoksa harita
kendiliğinden elle çizilmiş şema görünümüne düşer.

### ⏱️ Saat saat risk
Alttaki saat şeridinde bir saat seçin ya da oynatın: harita o saatin hava verisine göre yeniden
boyanır, kaç yolun kapandığı ve kaç köyün hastaneye ulaşabildiği anında güncellenir. Bir yola
tıklayınca puanın nereden geldiğini (yol tipi, kar, rüzgâr, rakım, buzlanma, gece, çamur) görürsünüz.

### 🚑 En yakın hastane
Bir köy ve bir araç seçin: sistem en düşük maliyetli hastaneyi ve yol sırasını verir. Standart
araç yalnız açık yollardan, 4x4 ambulans açık ve riskli yollardan gider; riskli yolun maliyeti 1,5
katıdır. Yol yoksa "ULAŞILAMAZ" der ve önünü kesen yolları gösterir.

### 🤖 Karar ajanı
Soruyu Türkçe yazarsınız; ajan soruyu çözümler, çekirdek servisi araç olarak çağırır ve cevabı
gerekçesiyle JSON olarak döner. Hava servisi çökerse ajan çökmez: son bildiği veriyle cevaplar ve
bunu cevapta açıkça söyler.

### ❄️ Kar örtüsü
Üst çubuktaki düğme araziyi seçili saatin kar derinliğine göre karla kaplar; kar yağan saatlerde
kar taneleri düşer. Bu, veriden türetilen temsili bir görünümdür.

### 📝 Durum değiştirme ve geçmiş
Yetkili bir yolu elle açık, riskli ya da kapalı yapar; kim, ne zaman, neden değiştirdi, hepsi
geçmişe yazılır; geçmişe yalnızca eklenir, kayıt güncellenmez. Elle kapatılan yol, hava ne derse desin kapalı kalır.

---

## Nasıl çalışır?

<p align="center">
  <img src="docs/assets/mimari.svg" alt="Mimari: tarayıcı çekirdek servise bağlanır; çekirdek soruyu paylaşılan anahtarla ajan servisine iletir; ajan yine anahtarla çekirdeğin iç uçlarını araç olarak çağırır" width="100%">
</p>

- **Risk puanı toplanır.** Yol tipi, kar, rüzgâr, rakım, buzlanma, gece ve çamur puanları toplanır:
  0–2 açık, 3–4 riskli, 5 ve üzeri kapalı. Kurallar tek dosyada, saf fonksiyonlardır (`backend/risk.js`).
- **Rota Dijkstra ile bulunur.** Eşit maliyette hangi yolun seçileceği de kurala bağlıdır; aynı
  soru her zaman aynı cevabı verir (`backend/graf.js`).
- **Ajan sayı üretmez.** Yazılan her cümle bir denetimden geçer: metindeki bir sayı ya da yol
  kimliği motorun verisinde yoksa metin atılır, şablon kullanılır.
- **İki servis birbirine anahtarla güvenir.** Anahtarsız istek 401 alır; karşılaştırma sabit
  sürelidir.
- **Tarayıcıdaki kopya sunucuyla aynı sonucu verir.** Canlı demo aynı kuralları tarayıcıda
  çalıştırır; testler 720 risk ve 768 rota sonucunu sunucuyla birebir karşılaştırır.

## Neyi yapmaz?

Bir karar destek sisteminde en tehlikeli şey olduğundan fazlasını vaat etmektir. Kış Kalkanı'nın
**yapmadıkları:**

> ⚠️ **Gerçek hava servisine bağlı değildir.** Hava verisi yarışmanın verdiği 24 saatlik dosyadır
> (7 ilçe, 15 Ocak 2027). Canlı tahmin çekilmez.

- **Kar örtüsü bir uydu haritası değildir.** İlçe kar derinliği ve arazi yüksekliğinden türetilen
  temsili bir görünümdür; ekranda da böyle yazar.
- **Yapay zeka katmanı gerçek API ile denenmedi.** `ANTHROPIC_API_KEY` verilirse gerekçeyi model
  yazar; bu yol yalnız sahte bir API sunucusuyla sınandı. Teslim edilen kurulum anahtarsız, kural
  tabanlı çalışır.
- **Kullanıcı girişi yoktur.** Durum değiştiren kişi adını kendi yazar; kimlik doğrulanmaz.
- **Canlı demo iki servisi göstermez.** Orada sunucu olmadığı için `/health` uçları ve servisler
  arası anahtar yalnız yerelde ya da Docker ile görülür.
- **Ajan dört tür soruyu anlar:** rota, tek yolun durumu, kapalı yollar, ulaşılamayan köyler.
  Anlamadığı soruda bunu söyler ve örnek verir; uydurmaz.

---

## Gereksinimler

- **Node.js 24 veya üstü** (geliştirme Node 26 ile yapıldı; CI Node 24 ve 26'da koşar)

Başka hiçbir şey gerekmez: `npm install` yok, harici paket yok. Veritabanı olarak
Node'un yerleşik `node:sqlite` modülü kullanılır.

## Kurulum ve çalıştırma

```bash
git clone <repo-linki>
cd codenight
npm start
```

Ardından tarayıcıda <http://localhost:3000> adresini açın.

İlk çalıştırmada `data/yerlesimler.json` ve `data/yollar.json` otomatik olarak
SQLite veritabanına (`backend/data/kiskalkani.db`) aktarılır. Veri kalıcıdır:
sunucu yeniden başlatılsa da durum değişiklikleri ve geçmiş yerinde kalır.

| Komut | Ne yapar |
| --- | --- |
| `npm start` | Sunucuyu başlatır (arayüz + API), port 3000 |
| `npm test` | Tüm testleri çalıştırır (346 test: API, risk, rota, kapatma, harita, iç uçlar, ajan) |
| `npm run start:ajan` | Ajan servisini başlatır, port 3100 (çekirdek ayrıca `npm start` ile çalışmalı) |
| `npm run import` | JSON dosyalarını yeniden içe aktarır; elle değiştirilen durumları ezmez |
| `npm run reset` | Veritabanını siler ve temiz veriyle yeniden kurar (geçmiş dahil) |

Farklı bir port için: `PORT=8080 npm start`. Farklı bir veritabanı dosyası için:
`DB_PATH=/yol/dosya.db npm start`.

### Docker ile: iki servis tek komutta

```bash
docker compose up --build
```

Çekirdek servis (arayüz + API) http://localhost:3000, ajan servisi http://localhost:3100
adresinde açılır. Ayar gerekmez; anahtar ve portları değiştirmek için `.env.ornek` dosyasını
`.env` adıyla kopyalayın. Ayrıntı: [Modül 3](#modül-3--karar-ajanı-ve-servisler).

## Mimari

```
data/                  tohum veri (JSON)
backend/db.js          SQLite şeması, içe aktarma, tüm sorgular
backend/server.js      HTTP sunucusu: REST API (/api) + statik arayüz (/)
backend/risk.js        risk motoru (saf fonksiyonlar)
backend/graf.js        en yakın hastane rotası (Dijkstra)
backend/ic.js          anahtarlı iç uçlar ve ajan vekili (Modül 3)
backend/test/          çekirdek testleri (node:test)
ajan/                  karar ajanı servisi (Modül 3) ve testleri
frontend/index.html    arayüz iskeleti
frontend/js/core.js    API erişim katmanı + ortak arayüz yardımcıları
frontend/js/app.js     hash tabanlı yönlendirici
frontend/js/demo-source.js  sunucu yokken tarayıcı içi veri kaynağı (canlı demo)
frontend/js/views/     ekranlar: harita, yerleşimler, yollar, geçmiş
frontend/js/ajan/      soru çözümleyici ve gerekçe yazıcı (ajan ve tarayıcı ortak kullanır)
frontend/geo/          yolların gerçek güzergâh geometrisi
docs/assets/           README görselleri
docs/KAGIT_KONTROL.md  kod anlatımı için çalışma kâğıdı
```

- **Backend:** Node.js, `node:http` + `node:sqlite`. Bağımlılık yok.
- **Frontend:** saf HTML + CSS + JavaScript (ES modülleri). Derleme adımı yok.
- **Harita:** MapLibre GL (WebGL) ile 3 boyutlu arazi ve uydu zemini; kütüphane çalışma
  anında CDN'den yüklenir, depoya eklenmez. Yollar gerçek yol ağını izler; geometri bir kez
  hesaplanıp `frontend/geo/yol-geometri.json` dosyasına kaydedilmiştir. WebGL ya da internet
  yoksa harita kendiliğinden elle çizilen SVG şema görünümüne düşer.
- **Tarayıcı içi API motoru:** `frontend/js/demo-source.js` + `frontend/js/risk-kurallari.js`
  aynı kuralları (liste, filtre, durum değişikliği, geçmiş, hava, risk, rota) sunucu olmadan
  tarayıcıda çalıştırır. Arayüz açılışta `api/health` adresini yoklar; sunucu yoksa bu motora
  geçer. Sonuçlar sunucuyla birebir aynıdır (risk 720/720, rota 768/768 karşılaştırma).
- **Canlı demo:** <https://tetha42.github.io/code-night/> — GitHub Pages statik
  çalışır; sunucu olmadığı için veriyi tarayıcıda tutar ("Demo modu"). Gerçek API ve
  veritabanı için projeyi yerelde çalıştırın.

## İsterler

| # | İster | Nerede |
| --- | --- | --- |
| 1.1 | JSON içe aktarma + kalıcı depo | `backend/db.js` (SQLite) |
| 1.2 | Yerleşim listesi: ilçe filtresi, rakım/nüfus sıralaması | Arayüz → **Yerleşimler** |
| 1.3 | Yol listesi: durum, tip, hava bölgesi filtresi | Arayüz → **Yollar** |
| 1.4 | Harita: yollar durumuna göre renkli | Arayüz → **Harita** |
| 1.5 | Durum değiştirme + geçmiş (kim, ne zaman, eski → yeni, gerekçe) | **Yollar** / **Geçmiş** |
| 1.6 | Yerleşim detayı: bağlı yollar ve komşular | Listede bir yerleşime tıklayın |
| 1.7 | REST API, anlamlı hata kodları | Aşağıdaki tablo |
| 1.8 | README | Bu dosya |

Harita renkleri: **yeşil** = açık, **turuncu** = riskli, **kırmızı** = kapalı.

## Modül 2 — Risk motoru ve rota

| İster | Nerede |
| --- | --- |
| 2.1 | `GET /api/hava?ilce=Hizan&saat=05` |
| 2.2 | `GET /api/risk?saat=07` — kurallar `backend/risk.js` içinde saf fonksiyonlardır |
| 2.3 | `GET /api/rota?kaynak=K06&arac=4x4&saat=07` — Dijkstra, `backend/graf.js` |
| 2.4 | Arayüz → **Harita** → alttaki saat şeridi: "Saatlik risk" kipinde yollar seçilen saate göre renklenir |
| 2.5 | `npm test` — 346 test; risk ve rota birim testleri `backend/test/risk-rota.test.js`, harita ve tarayıcı↔sunucu eşliği `backend/test/harita.test.js` |
| 2.6 | `main` + `dev` + `feature/*` dalları, Pull Request ile birleştirme |
| 2.7 | `.github/workflows/test.yml` — her push ve Pull Request'te `npm test` |

Risk puanı: yol tipi (asfalt 0, stabilize 1, toprak 2) + kar (10/30/50 cm: +1/+2/+3) +
rüzgâr (40/60 km/s: +1/+2) + rakım (1800 m ve üzeri: +1) + buzlanma (−10 °C ve altı: +1) +
**gece** (22:00–06:00 arası, 22:00 dahil 06:00 hariç, en yüksek rakımı 1800 m ve üzeri olan yol: +1) +
**çamur** (toprak yolda sıcaklık 0 °C'nin üzerindeyse: +1).
0–2 açık, 3–4 riskli, 5 ve üzeri kapalı. Elle kapatılan yol her zaman kapalıdır; elle riskli
işaretlenen yol en az riskli sayılır. Rota maliyeti yol uzunluklarının toplamıdır; riskli
yolun uzunluğu 1,5 ile çarpılır. Standart araç yalnızca açık, 4x4 açık ve riskli yolları kullanır.
Gece kuralı hava kaydının değil sorgunun saatine bakar (`riskSkoru(yol, hava, saat)`); hava
verisi yoksa gece kuralı yine işler, çamur kuralı işlemez (sıcaklık bilinmez).
`data/ornek_testler.json` içindeki 5 yol ve 2 rota sonucu testlerde doğrulanır. Dosya gece/çamur
kurallarından önce yazıldığı için testler skorun Modül 2 kısmını dosyaya karşı denetler; gece
kuralı iki örneği değiştirir: Y26 01:00 → 5 / kapalı (dosyada 4 / riskli), Y29 03:00 → 7 / kapalı
(dosyada 6 / kapalı). Diğer 3 yol ve 2 rota aynen tutar.

### S4 — Valilik kararı (gece ve çamur kuralları)

Kurallar tek yerde: `backend/risk.js` → `RISK_KURALLARI.gece` / `RISK_KURALLARI.camur`
(tarayıcı kopyası `frontend/js/risk-kurallari.js`; `GET /api/risk/kurallar` ikisini de döner).
Harita saat şeridindeki puan tablosu ve seçili yolun puan dökümü Gece / Çamur satırlarını gösterir;
ajan gerekçelerinde "gece 22:00–06:00, rakım … m +1" ve "çamur … °C (toprak yol) +1" satırları yer alır.
Sorgu sonuçları (4x4 ambulans, en yakın hastane; `backend/test/m2.test.js` içinde kabul testi):

| Sorgu | Sonuç |
| --- | --- |
| Bozdağ (K15), 05:00 | ULAŞILAMAZ (Y29 ve Y30 kapalı: gece +1) |
| Bozdağ (K15), 06:00 | Güroymak — maliyet 19,5 — Y29, Y28 |
| Kartalkaya (K10), 01:00 | Ahlat — maliyet 30 — Y24, Y23 |
| Süphanaltı (K12), 23:00 | Adilcevaz — maliyet 25 — Y26, Y25 |
| Y22, 12:00 | skor 5, kapalı (toprak +2, kar 20 cm +1, rakım 2140 m +1, çamur 3 °C +1) |

## Modül 3 — Karar ajanı ve servisler

Operatör doğal dilde sorar; ajan soruyu çözümler, çekirdek servisin risk ve rota motorunu
araç olarak çağırır ve gerekçeli bir JSON cevap döner.

```
tarayıcı ──> ÇEKİRDEK :3000 ──(anahtarlı vekil /api/ajan/*)──> AJAN :3100
                 ^                                               │
                 └──────(anahtarlı araç çağrıları /ic/*)─────────┘
```

| İster | Nerede |
| --- | --- |
| 3.1 | İki servis: çekirdek `backend/` (veri + risk + rota) ve ajan `ajan/`. Paylaşılan anahtar `SERVIS_ANAHTARI`, başlık `X-Servis-Anahtari`; iki yönde de zorunlu (çekirdeğin `/ic/*` uçları ve ajanın `/sor`, `/adimlar` uçları anahtarsız 401 döner). `backend/ic.js`, `ajan/server.js` |
| 3.2 | `POST /api/ajan/sor` gövde `{ "soru": "…" }` → `{ soru, cevap, rota, gerekce, hava_verisi, … }`. Çözümleyici `frontend/js/ajan/cozumle.js`, akış `ajan/akis.js`, araçlar `ajan/araclar.js` |
| 3.3 | Rota, maliyet, skor ve durumlar yalnız motordan gelir (`/ic/rota`, `/ic/risk`). Yazılan her metin `sayiDenetimi`nden geçer: metindeki her sayı ve yol kimliği motor verisinde yoksa metin atılır, şablon kullanılır. `frontend/js/ajan/gerekce.js` |
| 3.4 | `docker compose up --build`; `GET /health` iki serviste; ajanın her adımı tek satır JSON olarak loglanır (`docker compose logs ajan`), cevabın `adimlar` alanında ve `GET /api/ajan/adimlar` ucunda da görünür |
| 3.5 | Ajan havayı ayrı bir araç çağrısıyla alır ve saklar (`/veri/son-hava.json`). Alınamazsa son bilinen kayıtla hesaplatır; `hava_verisi` alanı ve gerekçenin son satırı bunu söyler |

Örnek:

```bash
curl -X POST http://localhost:3000/api/ajan/sor -H 'Content-Type: application/json' \
  -d '{"soru":"Saat 10:00'"'"'da Taşlıyamaç'"'"'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?"}'
```

```json
{
  "soru": "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?",
  "cevap": "Mutki, 17 birim maliyetle ulaşılır: Taşlıyamaç'tan saat 10:00'da çıkan 4x4 araç (ambulans) Y18 → Y17 yolunu izler (17 km).",
  "rota": ["Y18", "Y17"],
  "gerekce": [
    "Y18 (Taşlıyamaç–Kayalıdere, stabilize, 10 km): açık (skor 2: stabilize yol +1, kar 24 cm +1); maliyet 10.",
    "Y17 (Kayalıdere–Mutki, asfalt, 7 km): açık (skor 1: kar 24 cm +1); maliyet 7.",
    "Hiçbir yol kapalı ya da riskli olmasaydı da en kısa rota buydu (Y18 → Y17, 17 km)."
  ],
  "hava_verisi": "güncel"
}
```

Cevapta ayrıca `niyet`, `cozumleme` (saat, kaynak, araç, yöntem, varsayımlar), `sonuc` (motorun
ham sayıları), `adimlar` ve `izleme` alanları vardır. Rota dışında üç soru türü daha anlaşılır:
"Y12 saat 5'te açık mı?", "Saat 7'de hangi yollar kapalı?", "Hangi köyler hastaneye ulaşamıyor?".

**Arayüzden:** **Harita** sekmesinde sağ üstteki "Karar ajanı · Soru sor" düğmesi (kısayol `/`).
Soru yazılır ya da örneklerden biri seçilir; cevap kartında rota çipleri, gerekçe, hava verisi
rozeti, ajanın adımları ve ham JSON görünür, rota haritada vurgulanır. Panelde "Hava kesintisi
benzetimi" anahtarı da vardır. Canlı demoda (sunucu yok) aynı çözümleyici ve gerekçe modülleri
tarayıcıda çalışır; panel bunu "Tarayıcı içi demo" diye belirtir ve cevaplar sunucudakiyle aynıdır.

**Kar örtüsü görünümü:** üst çubukta sekmelerin sağındaki "Kar örtüsü" düğmesi araziyi seçili
saatin hava verisine göre karla kaplar (adreste `?kar=1`). Örtü, ilçe kar derinliği ve arazi
yüksekliğinden tarayıcıda türetilen **temsili** bir görünümdür, uydu kar haritası değildir; göller
boyanmaz, kar yağan saatlerde kar taneleri düşer (hareket azaltma tercihi açıksa düşmez).

**Hava kesintisini denemek (3.5):**

```bash
curl -X POST http://localhost:3000/api/ajan/ariza -H 'Content-Type: application/json' -d '{"hava":true}'
# aynı soruyu yeniden sorun → "hava_verisi": "son bilinen (10:00 verisi, … önce alındı; hava servisine ulaşılamadı, HTTP 503)"
curl -X POST http://localhost:3000/api/ajan/ariza -H 'Content-Type: application/json' -d '{"hava":false}'
```

**Yapay zeka:** `ANTHROPIC_API_KEY` verilirse soru çözümleme ve gerekçe yazımı Claude ile
yapılır (`ajan/yapay-zeka.js`; model `AJAN_MODEL` ile seçilir). Anahtar yoksa ya da çağrı
başarısız olursa kural tabanlı Türkçe çözümleyici ve şablon gerekçe çalışır; servis anahtarsız
tam işlevlidir. Her iki durumda da `rota` ve bütün sayılar motordan gelir.

**Ajana doğrudan gitmek:** `curl -X POST http://localhost:3100/sor -H 'X-Servis-Anahtari: kis-kalkani-gelistirme-anahtari' -H 'Content-Type: application/json' -d '{"soru":"…"}'`
(anahtar ayarlanmadıysa varsayılan geliştirme anahtarı kullanılır; servisler açılışta bunu uyarı olarak loglar).

**Docker olmadan:** bir terminalde `npm start`, diğerinde `npm run start:ajan`.

## API

Tüm uç noktalar `/api` altındadır ve JSON döner.

| Yöntem | Yol | Açıklama |
| --- | --- | --- |
| GET | `/api/health` | Sunucu ayakta mı |
| GET | `/api/yerlesimler` | Liste. Parametreler: `ilce`, `tur` (`merkez`/`koy`), `sirala` (`rakim`/`nufus`/`ad`), `yon` (`asc`/`desc`) |
| GET | `/api/yerlesimler/:id` | Detay + `bagli_yollar` + `komsular` |
| GET | `/api/yollar` | Liste. Parametreler: `durum`, `tip`, `hava_bolgesi` |
| GET | `/api/yollar/:id` | Tek yol |
| PATCH | `/api/yollar/:id/durum` | Durum değiştirir. Gövde: `{ "durum", "kim", "gerekce" }` |
| GET | `/api/yollar/:id/gecmis` | Yolun durum geçmişi (yeniden eskiye) |
| GET | `/api/gecmis` | Tüm durum geçmişi |
| GET | `/api/graf` | Harita için `{ dugumler, kenarlar }` |
| GET | `/api/meta` | Filtre seçenekleri: ilçeler, durumlar, tipler, hava bölgeleri |
| GET | `/api/hava` | Saatlik hava (2.1). Parametreler: `ilce`, `saat` (`5`, `05`, `05:00`). `/hava` da aynı cevabı verir |
| GET | `/api/risk?saat=07` | O saat için tüm yolların skoru, puan dökümü ve durumu (2.2) |
| GET | `/api/yollar/:id/risk?saat=07` | Tek yolun risk dökümü |
| GET | `/api/rota?kaynak=K06&arac=4x4&saat=07` | En yakın hastane, maliyet, yol listesi ya da `ULAŞILAMAZ` (2.3). `arac`: `standart` / `4x4` |
| GET | `/api/rota/koyler?arac=4x4&saat=07` | Tüm köyler için en yakın hastane özeti |
| POST | `/api/kapatma/ice-aktar` | S1: kapatma listesini içe aktarır, hastaneye ulaşamayan köyleri döner |
| GET | `/api/analiz/izole-koyler` | S1: kayıtlı duruma göre hastaneye ulaşamayan köyler ve toplam nüfus |
| GET | `/health` | Servis sağlık ucu (çekirdek ve ajan) |
| POST | `/api/ajan/sor` | Modül 3: doğal dilde soru → ajanın JSON cevabı (çekirdek ajana anahtarla iletir) |
| GET | `/api/ajan/durum` · `/api/ajan/adimlar` | Ajanın sağlık durumu · son adım logları |
| GET, POST | `/api/ajan/ariza` | Hava kesintisi benzetimi: `{ "hava": true \| false }` |
| GET, POST | `/ic/*` | Servisler arası iç uçlar (`yerlesimler`, `yollar`, `hava`, `rota`, `risk`, `koyler`, `ariza`); `X-Servis-Anahtari` zorunlu |

### Hata kodları

Hatalar her zaman şu biçimdedir: `{ "hata": { "kod": 404, "mesaj": "Yol bulunamadı: Y999" } }`

| Kod | Ne zaman |
| --- | --- |
| 400 | Geçersiz durum değeri, boş `kim` / `gerekce`, bozuk JSON, geçersiz filtre veya sıralama değeri, yolun zaten o durumda olması |
| 401 | `/ic/*` uçlarında eksik ya da yanlış `X-Servis-Anahtari` |
| 404 | Olmayan yol veya yerleşim, bilinmeyen `/api` yolu |
| 405 | Bilinen bir yolda desteklenmeyen yöntem |

Önce kaynağın varlığına bakılır (404), sonra gövde doğrulanır (400).

### Örnekler

```bash
# Hizan hava bölgesindeki toprak yollar
curl "http://localhost:3000/api/yollar?tip=toprak&hava_bolgesi=Hizan"

# Yol durumunu değiştir
curl -X PATCH http://localhost:3000/api/yollar/Y10/durum \
  -H "Content-Type: application/json" \
  -d '{"durum":"kapali","kim":"Ayşe Yılmaz","gerekce":"Tipi nedeniyle geçit kapandı"}'

# Olmayan yol -> 404
curl -i http://localhost:3000/api/yollar/Y999

# Geçersiz durum -> 400
curl -i -X PATCH http://localhost:3000/api/yollar/Y01/durum \
  -H "Content-Type: application/json" \
  -d '{"durum":"buzlu","kim":"Ayşe","gerekce":"deneme"}'
```

## Tasarım kararları

- **Durum ve geçmiş tek transaction içinde yazılır.** Durum değişip geçmişin
  yazılmaması mümkün değildir.
- **Geçmiş yalnızca eklenir,** güncellenmez veya silinmez (denetim izi).
- **Aynı durumu tekrar göndermek 400 döner;** geçmişe anlamsız satır yazılmaz.
- **Zaman damgaları** ISO 8601, UTC olarak saklanır; arayüzde yerel saate çevrilir.

<a id="ister-tablosu"></a>

## İster tablosu — hangi ister nerede

Üç modül tek projedir ve tek klasör yapısını paylaşır: `backend/` (çekirdek servis), `frontend/`
(arayüz), `data/` (yarışma verisi). Ayrı klasör yalnız Modül 3'ün ikinci servisi içindir: `ajan/`.
Yapılamayan ister yoktur; eksik kalan tek nokta tablonun altında yazılıdır.

| İster | Durum | Dosya | Uç nokta / ekran |
| --- | --- | --- | --- |
| 1.1 JSON içe aktarma + kalıcı depo | yapıldı | `backend/db.js` | açılışta `data/*.json` → SQLite |
| 1.2 Yerleşim listesi, filtre ve sıralama | yapıldı | `backend/server.js`, `frontend/js/views/settlements.js` | `GET /api/yerlesimler` · **Yerleşimler** |
| 1.3 Yol listesi, filtreler | yapıldı | `backend/server.js`, `frontend/js/views/roads.js` | `GET /api/yollar` · **Yollar** |
| 1.4 Harita, yollar duruma göre renkli | yapıldı | `frontend/js/views/map.js`, `map-gl.js` | `GET /api/graf` · **Harita** |
| 1.5 Durum değiştirme + geçmiş | yapıldı | `backend/db.js`, `backend/server.js`, `frontend/js/views/roads.js` | `PATCH /api/yollar/:id/durum`, `GET /api/gecmis`, `GET /api/yollar/:id/gecmis` · **Geçmiş** |
| 1.6 Yerleşim detayı: bağlı yollar, komşular | yapıldı | `backend/server.js`, `frontend/js/views/settlements.js` | `GET /api/yerlesimler/:id` |
| 1.7 REST API, anlamlı hata kodları | yapıldı | `backend/server.js`, `backend/http-ortak.js` | `/api/*` (400, 404, 405, 415) |
| 1.8 README | yapıldı | `README.md` | — |
| 2.1 Saatlik hava | yapıldı | `backend/rotalar-m2.js`, `backend/depo-m2.js` | `GET /api/hava?ilce=&saat=` |
| 2.2 Risk motoru | yapıldı | `backend/risk.js` | `GET /api/risk?saat=`, `GET /api/yollar/:id/risk?saat=` |
| 2.3 En yakın hastane rotası | yapıldı | `backend/graf.js` | `GET /api/rota?kaynak=&arac=&saat=`, `GET /api/rota/koyler` |
| 2.4 Haritada saatlik risk | yapıldı | `frontend/js/views/map-saat.js`, `frontend/js/risk-kurallari.js` | **Harita** → saat şeridi |
| 2.5 Birim testleri | yapıldı | `backend/test/risk-rota.test.js`, `backend/test/m2.test.js`, `backend/test/harita.test.js` | `npm test` |
| 2.6 Dallar ve Pull Request | yapıldı | `main`, `dev`, `feature/m2-risk-rota`, `feature/m2-saat-secici` | Pull Request 1, 2, 3 |
| 2.7 Sürekli tümleştirme | yapıldı | `.github/workflows/test.yml` | her push ve Pull Request'te |
| 3.1 İki servis + paylaşılan anahtar | yapıldı | `backend/ic.js`, `ajan/server.js` | `/ic/*` ve ajan `POST /sor` (anahtarsız 401) |
| 3.2 Doğal dil sorusu → araç çağrısı → JSON | yapıldı | `ajan/akis.js`, `ajan/araclar.js`, `frontend/js/ajan/cozumle.js` | `POST /api/ajan/sor` · **Harita** → Karar ajanı |
| 3.3 Sayılar motordan, yapay zeka uydurmaz | yapıldı | `frontend/js/ajan/gerekce.js` (`sayiDenetimi`), `ajan/yapay-zeka.js` | `/ic/rota`, `/ic/risk`, `/ic/koyler` |
| 3.4 `docker compose up`, `/health`, adım logu | yapıldı | `docker-compose.yml`, `Dockerfile`, `ajan/Dockerfile` | `GET /health` (iki servis), `GET /api/ajan/adimlar` |
| 3.5 Hava kesintisinde son bilinen veri | yapıldı | `ajan/araclar.js` (`SonHava`), `ajan/akis.js` | `POST /api/ajan/ariza`, cevapta `hava_verisi` |
| S1 Fırtına uyarısı | yapıldı | `backend/kapatma.js` | `POST /api/kapatma/ice-aktar`, `GET /api/analiz/izole-koyler` |
| S4 Valilik kararı (gece, çamur) | yapıldı | `backend/risk.js`, `frontend/js/risk-kurallari.js` | `GET /api/risk?saat=`, `GET /api/rota` |

Eksik kalan: 3.2 ve 3.3'teki isteğe bağlı yapay zeka katmanı (`ANTHROPIC_API_KEY` verilirse
gerekçeyi model yazar) gerçek API ile **denenmedi**, yalnız sahte bir API sunucusuyla sınandı.
Teslim edilen kurulum anahtarsız, kural tabanlı çözümleyici ve şablon gerekçeyle çalışır.
