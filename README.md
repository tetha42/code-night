<p align="center">
  <img src="docs/assets/banner.svg" alt="Kış Kalkanı: kar yağarken hangi yol açık, ambulans hangi hastaneye hangi yoldan gider? Bitlis kış yolları karar destek sistemi." width="100%">
</p>

<p align="center">
  <b>Bitlis'in 23 yerleşimini ve 30 yolunu tanıyan karar destek sistemi. Saat saat hangi yolun kapanacağını hesaplar, ambulansı en yakın hastaneye götüren yolu bulur ve "neden bu yol?" sorusunu Türkçe cevaplar.</b>
</p>

<p align="center">
  <a href="https://github.com/tetha42/code-night/actions"><img alt="CI" src="https://github.com/tetha42/code-night/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="Go" src="https://img.shields.io/badge/backend-Go-00add8">
  <img alt="PostgreSQL" src="https://img.shields.io/badge/db-PostgreSQL-336791">
  <img alt="PWA" src="https://img.shields.io/badge/PWA-haz%C4%B1r-5fd4e8">
  <img alt="Alpine imajları" src="https://img.shields.io/badge/docker-alpine-2496ed">
  <img alt="ghcr.io" src="https://img.shields.io/badge/imaj-ghcr.io-3ddc97">
</p>

<p align="center">
  <a href="#kış-kalkanı-nedir">Nedir?</a> ·
  <a href="#ekran-görüntüleri">Ekranlar</a> ·
  <a href="#neler-yapar">Neler yapar?</a> ·
  <a href="#hızlı-başlangıç">Hızlı başlangıç</a> ·
  <a href="#make-hedefleri">Make</a> ·
  <a href="#mimari">Mimari</a> ·
  <a href="#api">API</a> ·
  <a href="#test-stratejisi">Test</a> ·
  <a href="#ci-cd-ve-sürüm-çıkarma">Yayın</a> ·
  <a href="#ister-tablosu">İster tablosu</a>
</p>

---

## Kış Kalkanı nedir?

Bitlis'te kış sert geçer: gece kar bastırır, bir köy yolu kapanır, sabah o köyden hasta çıkar.
Yetkilinin o anda bilmesi gereken üç şey vardır: **hangi yollar kapalı, hangi köyler kopuk,
ambulans nereden gider.**

**Kış Kalkanı bu üç soruyu cevaplar.** Yol verisini ve 24 saatlik hava tahminini alır, her yol
için saat saat risk puanı hesaplar, haritayı buna göre boyar ve her köy için en yakın hastaneye
giden yolu bulur.

- **Tek komutla ayağa kalkar:** `make up` PostgreSQL, S3 uyumlu MinIO, iki Go servisi ve web arayüzünü Docker ile başlatır.
- **Sayılar hesaptan gelir:** rota, maliyet ve risk puanı kurallı bir motordan çıkar; hiçbiri tahmin değildir.
- **Soru sorulabilir:** "Saat 10'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider?" yazarsınız, gerekçesiyle cevap alırsınız.
- **PWA:** arayüz kurulabilir; indirilen dosyalar tarayıcıda IndexedDB'de önbelleklenir.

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

<sub>Görüntüler eski (Node.js) sürümde, geliştirme sırasında alınmıştır; arayüz aynı kaldığı için geçerlidir, küçük ayrıntılarda fark olabilir.</sub>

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
Soruyu Türkçe yazarsınız; ajan soruyu çözümler, core-api'yi araç olarak çağırır ve cevabı
gerekçesiyle JSON olarak döner. Hava servisi çökerse ajan çökmez: son bildiği veriyle cevaplar ve
bunu cevapta açıkça söyler.

### ❄️ Kar örtüsü
Üst çubuktaki düğme araziyi seçili saatin kar derinliğine göre karla kaplar; kar yağan saatlerde
kar taneleri düşer. Bu, veriden türetilen temsili bir görünümdür.

### 📝 Durum değiştirme ve geçmiş
Yetkili bir yolu elle açık, riskli ya da kapalı yapar; kim, ne zaman, neden değiştirdi, hepsi
geçmişe yazılır; geçmişe yalnızca eklenir, kayıt güncellenmez. Elle kapatılan yol, hava ne derse desin kapalı kalır.

### 📲 PWA ve çevrimdışı önbellek
Arayüz kurulabilir bir PWA'dır (manifest + service worker). Uygulama kabuğu service worker ile,
indirilen veri dosyaları (`/api/varliklar/*`) tarayıcıda IndexedDB'de önbelleklenir ve ETag ile tazelenir.
<!-- TODO lead: verify (localStorage ara katmanının son hali) -->

---

## Hızlı başlangıç

Gereken: Docker (Compose v2) ve `make`. Geliştirme/test için ayrıca Go 1.26 ve Node.js.

```bash
git clone https://github.com/tetha42/code-night.git
cd code-night
make up
```

| Adres | Ne |
| --- | --- |
| <http://localhost:3000> | Web arayüzü (nginx) + API vekili |
| <http://localhost:3100> | agent-api (karar ajanı; `X-Servis-Anahtari` ister) |
| MinIO konsolu | `make s3-console` adresi gösterir/açar <!-- TODO lead: verify konsol portu (varsayım :9001) --> |

`make up` PostgreSQL'i ve MinIO'yu başlatır, `database-seed` tek seferlik işiyle veriyi yükler, sonra
`core-api`, `agent-api` ve `web` ayağa kalkar. Durdurmak için `make down`, günlükler için `make logs`.
Ayarlar `deploy/env/example.env` dosyasındadır (`.env` olarak kopyalayıp değiştirebilirsiniz).

## Make hedefleri

Kökteki `Makefile` yalnızca dağıtır; asıl hedefler `backend/Makefile` ve `frontend/Makefile` içindedir.
Hepsini `make help` listeler.

| Hedef | Ne yapar |
| --- | --- |
| `help` | Hedefleri ve açıklamalarını listeler |
| `setup` | Geliştirme araçlarını ve bağımlılıkları hazırlar |
| `fmt` | Go ve JS kodunu biçimlendirir |
| `lint` | Statik denetim: `go vet`, biçim denetimi, satır sınırı bekçisi |
| `test` | Tüm birim testleri (Go + frontend `node --test`) |
| `test-race` | Go testleri `-race` ile |
| `test-cover` | Kapsama raporu; eşik altında başarısız olur |
| `fuzz` | Go fuzz testleri (kısa süreli) |
| `bench` | Risk ve rota kıyas testleri |
| `build` | İkilileri ve gerekirse imajları derler |
| `run` | Servisleri Docker olmadan yerelde çalıştırır |
| `up` / `down` | Compose yığınını başlatır / durdurur |
| `logs` | Compose günlüklerini izler |
| `ps` | Çalışan servislerin durumu |
| `images` | Alpine tabanlı imajları yerelde derler |
| `db-up` | Yalnız PostgreSQL'i başlatır |
| `db-seed` | Göçleri çalıştırıp `data/seed` verisini yükler |
| `db-reset` | Veritabanını silip yeniden kurar ve tohumlar |
| `db-psql` | Veritabanına `psql` ile bağlanır |
| `s3-up` | MinIO'yu başlatır ve kovayı oluşturur |
| `s3-seed` | `data/seed` ve `geo` dosyalarını kovaya yükler |
| `s3-ls` | Kovadaki nesneleri listeler |
| `s3-console` | MinIO konsolunu açar |
| `contract-test` | Çalışan servise karşı kara kutu sözleşme testleri |
| `e2e` | Compose yığınını kaldırıp uçtan uca doğrular |
| `ci` | CI'ın yerel eşdeğeri (lint + test + race + kapsama + sözleşme) |
| `release-tag` | `vX.Y.Z` etiketini doğrulayıp oluşturur ve iter |

<!-- TODO lead: verify (hedef açıklamaları Makefile'larla birebir mi?) -->

## Mimari

```mermaid
flowchart LR
  subgraph B["Tarayıcı · PWA"]
    E["API motoru<br/>uzak / yerel"]
    I[("IndexedDB<br/>varlık önbelleği")]
    S["Service worker"]
  end
  B --> W["web · nginx:alpine :3000"]
  W -->|/api /health /ic /hava| C["core-api · Go :3000"]
  C --> P[("PostgreSQL")]
  C --> O[("S3 / MinIO")]
  C -->|/api/ajan/* vekil| A["agent-api · Go :3100"]
  A -->|/ic/* anahtarlı| C
  A -.->|isteğe bağlı| L["Anthropic API"]
```

<p align="center">
  <img src="docs/assets/mimari.svg" alt="Mimari: tarayıcıdaki PWA nginx web servisine bağlanır; web istekleri Go ile yazılmış core-api'ye gider; core-api PostgreSQL ve S3/MinIO kullanır; agent-api core-api'nin anahtarlı /ic uçlarını araç olarak çağırır, isteğe bağlı olarak Anthropic API'ye gider" width="100%">
</p>

- **Risk puanı toplanır.** Yol tipi, kar, rüzgâr, rakım, buzlanma, gece ve çamur puanları toplanır:
  0–2 açık, 3–4 riskli, 5 ve üzeri kapalı. Kurallar saf fonksiyonlardır (`backend/internal/risk`).
- **Rota Dijkstra ile bulunur.** Eşit maliyette hangi yolun seçileceği de kurala bağlıdır; aynı
  soru her zaman aynı cevabı verir (`backend/internal/routing`).
- **Ajan sayı üretmez.** Yazılan her cümle bir denetimden geçer: metindeki bir sayı ya da yol
  kimliği motorun verisinde yoksa metin atılır, şablon kullanılır (`backend/internal/agent/rationale`).
- **İki servis birbirine anahtarla güvenir.** Anahtarsız istek 401 alır; karşılaştırma sabit sürelidir.
- **API motoru iki kiptedir.** Uzak kipte core-api'ye `fetch` eder; yerel kipte aynı kurallar
  tarayıcıda çalışır (sunucusuz demo). İkisinin sonucu aynı olmalıdır.
- **Varlıklar S3'ten gelir.** `seed/*` ve `geo/*` dosyaları kovadan `/api/varliklar` ile iner,
  IndexedDB'de önbelleklenir. S3 ayarı yoksa core-api yerel dizin yedeğine düşer.
- **Harita:** MapLibre GL (WebGL) ile 3 boyutlu arazi ve uydu zemini; kütüphane çalışma anında
  CDN'den yüklenir. WebGL ya da internet yoksa SVG şema görünümü devreye girer.

### Klasör yapısı (modüler monorepo)

Kökte yalnız `Makefile`, `README.md` ve `LICENSE` bulunur; diğer her şey modüllere ayrılmıştır.

```
Makefile  README.md  LICENSE
.github/workflows/                 CI, release ve diğer iş akışları
backend/                           Go modülü: github.com/tetha42/code-night/backend
  cmd/core-api-server/             core-api girişi (port 3000)
  cmd/agent-api-server/            agent-api girişi (port 3100)
  cmd/database-seed/               göç + tohum yükleme (-reset, -if-empty)
  cmd/seed-data-audit/             tohum verisi denetim aracı
  cmd/road-closure-import/         kapatma listesini API'ye aktaran araç (-dry-run)
  cmd/object-store-sync/           data/seed ve geo dosyalarını kovaya yükler
  internal/model/                  ortak alan türleri
  internal/buildinfo/              sürüm / commit / tarih (-ldflags)
  internal/risk/                   risk motoru (+ altın dosya eşlik testleri)
  internal/routing/                Dijkstra, en yakın hastane, izole köy taraması
  internal/store/                  PostgreSQL deposu (pgx v5) + gömülü SQL göçleri
  internal/objectstore/            S3 (minio-go) + yerel dizin yedeği
  internal/httpkit/                yönlendirici, JSON hata, gövde/sorgu, CSV, CORS, log
  internal/coreapi/                uç nokta işleyicileri, /ic/*, ajan vekili, varlıklar
  internal/seedaudit/              tohum denetimi
  internal/closure/                kapatma listesi ayrıştırma ve doğrulama
  internal/agent/language/         Türkçe metin ön işleme
  internal/agent/intent/           soru → niyet çözümleme
  internal/agent/rationale/        gerekçe yazımı + sayı denetimi
  internal/agent/service/          core istemcisi, hava önbelleği, LLM istemcisi, akış, HTTP
  test/contract/                   kara kutu HTTP sözleşme testleri (build tag: contract)
  build/docker/                    core-api ve agent-api Dockerfile'ları
frontend/                          web kökü: frontend/public (derleme adımı yok, ES modülleri)
  public/                          index.html, css/, geo/, js/ (API motoru, ekranlar, ajan modülleri)
  public/js/pwa/ , sw.js           PWA: service worker, IndexedDB önbelleği, manifest
  test/                            node --test testleri (bağımlılıksız)
  build/docker/                    web.Dockerfile + nginx yapılandırması
data/seed/                         tohum veri: yerleşimler, yollar, hava, S1 kapatma listesi, örnek testler
deploy/compose/compose.yml         postgres, object-storage(+init), database-seed, core-api, agent-api, web
deploy/env/example.env             örnek ortam değişkenleri
scripts/{dev,db,s3,ci,release}/    make hedeflerinin çağırdığı betikler
docs/                              mimari, görev metni, görseller
```

Docker imajları (hepsi Alpine tabanlı, derleme bağlamı depo kökü):
`ghcr.io/tetha42/code-night/core-api`, `.../agent-api`, `.../web`.

### Ortam değişkenleri

**core-api**

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `PORT` | `3000` | Dinlenecek port |
| `DATABASE_URL` | — | PostgreSQL bağlantı adresi |
| `SERVICE_KEY` | `kis-kalkani-gelistirme-anahtari` | Servisler arası anahtar (eski ad `SERVIS_ANAHTARI`) |
| `AGENT_URL` | `http://127.0.0.1:3100` | Ajan adresi (eski `AJAN_URL`) |
| `WEATHER_FAULT` | — | Hava kesintisi benzetimi (eski `HAVA_ARIZA`) |
| `WEB_ROOT` | — | Ayarlanırsa arayüzü bu dizinden sunar |
| `SEED_DIR` | `data/seed` | Tohum veri dizini |
| `S3_ENDPOINT` · `S3_ACCESS_KEY` · `S3_SECRET_KEY` | — | S3/MinIO erişimi |
| `S3_BUCKET` | `kis-kalkani` | Kova adı |
| `S3_REGION` | `us-east-1` | Bölge |
| `S3_USE_SSL` | `false` | TLS kullanımı |

**agent-api**

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `PORT` | `3100` | Dinlenecek port |
| `CORE_URL` | — | core-api adresi (eski `CEKIRDEK_URL`) |
| `SERVICE_KEY` | `kis-kalkani-gelistirme-anahtari` | Servisler arası anahtar |
| `AGENT_DATA_DIR` | — | Son bilinen hava kaydı dizini (eski `AJAN_VERI`) |
| `ANTHROPIC_API_KEY` | — | Verilirse soru çözümleme ve gerekçe Claude ile yapılır |
| `AGENT_MODEL` | — | Kullanılacak model (eski `AJAN_MODEL`) |

Entegrasyon testleri için `TEST_DATABASE_URL` kullanılır; tanımlı değilse DB testleri atlanır.

## API

Tüm uç noktalar JSON döner (CSV dönenler belirtilmiştir). Sözleşme eski Node servisiyle birebir aynıdır.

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
| GET | `/api/hava` | Saatlik hava. Parametreler: `ilce`, `saat` (`5`, `05`, `05:00`). `/hava` da aynı cevabı verir |
| GET | `/api/risk?saat=07` | O saat için tüm yolların skoru, puan dökümü ve durumu |
| GET | `/api/risk/kurallar` | Risk kuralları (gece ve çamur dahil) |
| GET | `/api/yollar/:id/risk?saat=07` | Tek yolun risk dökümü |
| GET | `/api/rota?kaynak=K06&arac=4x4&saat=07` | En yakın hastane, maliyet, yol listesi ya da `ULAŞILAMAZ`. `arac`: `standart` / `4x4` |
| GET | `/api/rota/koyler?arac=4x4&saat=07` | Tüm köyler için en yakın hastane özeti |
| POST | `/api/kapatma/ice-aktar` | S1: kapatma listesini içe aktarır, hastaneye ulaşamayan köyleri döner |
| GET | `/api/analiz/izole-koyler` | S1: kayıtlı duruma göre hastaneye ulaşamayan köyler ve toplam nüfus |
| GET | `/api/varliklar` | Nesne deposundaki varlıkların listesi |
| GET | `/api/varliklar/{anahtar}` | Varlığı akıtır; `ETag`, `Cache-Control`; `If-None-Match` eşleşirse 304 |
| GET | `/health` | Servis sağlık ucu (core-api ve agent-api) |
| POST | `/api/ajan/sor` | Doğal dilde soru → ajanın JSON cevabı (core-api ajana anahtarla iletir) |
| GET | `/api/ajan/durum` · `/api/ajan/adimlar` | Ajanın sağlık durumu · son adım logları |
| GET, POST | `/api/ajan/ariza` | Hava kesintisi benzetimi: `{ "hava": true \| false }` |
| GET, POST | `/ic/*` | Servisler arası iç uçlar (`yerlesimler`, `yollar`, `hava`, `rota`, `risk`, `koyler`, `ariza`); `X-Servis-Anahtari` zorunlu |

<!-- TODO lead: verify (CSV dönen uç noktaları ve eksik/fazla uçlar contract paketiyle karşılaştır) -->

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

# Karar ajanına sor
curl -X POST http://localhost:3000/api/ajan/sor -H 'Content-Type: application/json' \
  -d '{"soru":"Saat 10:00'"'"'da Taşlıyamaç'"'"'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?"}'

# Hava kesintisi benzetimi (3.5)
curl -X POST http://localhost:3000/api/ajan/ariza -H 'Content-Type: application/json' -d '{"hava":true}'
```

Ajan cevabı `soru`, `cevap`, `rota`, `gerekce`, `hava_verisi` alanlarının yanında `niyet`,
`cozumleme`, `sonuc`, `adimlar` ve `izleme` alanlarını da taşır. Dört soru türü anlaşılır: rota,
tek yolun durumu, kapalı yollar, ulaşılamayan köyler. Ajana doğrudan gitmek için:
`curl -X POST http://localhost:3100/sor -H 'X-Servis-Anahtari: …' -H 'Content-Type: application/json' -d '{"soru":"…"}'`.

## Risk kuralları (Modül 2 ve S4)

Risk puanı: yol tipi (asfalt 0, stabilize 1, toprak 2) + kar (10/30/50 cm: +1/+2/+3) +
rüzgâr (40/60 km/s: +1/+2) + rakım (1800 m ve üzeri: +1) + buzlanma (−10 °C ve altı: +1) +
**gece** (22:00–06:00 arası, 22:00 dahil 06:00 hariç, en yüksek rakımı 1800 m ve üzeri olan yol: +1) +
**çamur** (toprak yolda sıcaklık 0 °C'nin üzerindeyse: +1).
0–2 açık, 3–4 riskli, 5 ve üzeri kapalı. Elle kapatılan yol her zaman kapalıdır; elle riskli
işaretlenen yol en az riskli sayılır. Rota maliyeti yol uzunluklarının toplamıdır; riskli
yolun uzunluğu 1,5 ile çarpılır. Standart araç yalnızca açık, 4x4 açık ve riskli yolları kullanır.
Gece kuralı hava kaydının değil sorgunun saatine bakar; hava verisi yoksa gece kuralı yine işler,
çamur kuralı işlemez (sıcaklık bilinmez).

Valilik kararı sorgu sonuçları (4x4 ambulans, en yakın hastane):

| Sorgu | Sonuç |
| --- | --- |
| Bozdağ (K15), 05:00 | ULAŞILAMAZ (Y29 ve Y30 kapalı: gece +1) |
| Bozdağ (K15), 06:00 | Güroymak — maliyet 19,5 — Y29, Y28 |
| Kartalkaya (K10), 01:00 | Ahlat — maliyet 30 — Y24, Y23 |
| Süphanaltı (K12), 23:00 | Adilcevaz — maliyet 25 — Y26, Y25 |
| Y22, 12:00 | skor 5, kapalı (toprak +2, kar 20 cm +1, rakım 2140 m +1, çamur 3 °C +1) |

`data/seed/ornek_testler.json` içindeki örnekler testlerde doğrulanır; gece kuralı iki örneği
değiştirir: Y26 01:00 → 5 / kapalı, Y29 03:00 → 7 / kapalı.

## Test stratejisi

Amaç: davranış eski Node servisiyle aynı kalsın ve her katman kendi seviyesinde sınansın.

| Katman | Ne sınanır | Nasıl |
| --- | --- | --- |
| Birim | risk, rota, kapatma ayrıştırma, NLP modülleri, httpkit | `make test` |
| Altın dosya eşliği | Go motorlarının sonucu eski JS motorunun çıktısıyla birebir | `internal/risk`, `internal/routing` altındaki golden fixture'lar |
| Fuzz | ayrıştırıcılar ve sorgu/gövde girdileri | `make fuzz` |
| Race | eşzamanlılık hataları | `make test-race` |
| Entegrasyon | gerçek PostgreSQL ve MinIO ile depo / nesne deposu | `TEST_DATABASE_URL` ve S3 ayarı varsa koşar, yoksa atlanır |
| Kara kutu sözleşme | çalışan servislere HTTP ile: yollar, durum kodları, hata gövdesi, CSV, başlıklar | `make contract-test` (`BASE_URL`, `AGENT_URL`, `SERVICE_KEY`) |
| Compose e2e | tüm yığın ayağa kalkar, uçtan uca doğrulanır | `make e2e` |
| Kapsama eşiği | eşik altı kapsama CI'ı kırar | `make test-cover` |
| Satır sınırı bekçisi | hiçbir kaynak dosya 400 satırı geçemez | `make lint` |
| Frontend | API motoru, yerel/uzak eşliği, ajan modülleri | `node --test` (`frontend/test`) |

<!-- TODO lead: verify (kapsama eşik değeri ve gerçek test sayıları) -->

## CI/CD ve sürüm çıkarma

- **CI (`.github/workflows`)**: her push ve Pull Request'te biçim/lint, birim, race, kapsama eşiği,
  fuzz (kısa), PostgreSQL/MinIO servisleriyle entegrasyon, sözleşme ve compose e2e koşar.
- **Release**: `git tag vX.Y.Z && git push --tags` (ya da `make release-tag`) → `release.yml`
  çalışır → çok mimarili (multi-arch), imzalı Alpine imajları `ghcr.io/tetha42/code-night/{core-api,agent-api,web}`
  adresine ve ikili dosyalar GitHub Release'e yüklenir. Sürüm bilgisi `-ldflags` ile ikiliye gömülür
  (`internal/buildinfo`).

```bash
docker pull ghcr.io/tetha42/code-night/core-api:vX.Y.Z
```

<!-- TODO lead: verify (imza aracı, mimari listesi ve iş akışı dosya adları) -->

## Neyi yapmaz? Sınırlar

Bir karar destek sisteminde en tehlikeli şey olduğundan fazlasını vaat etmektir. Kış Kalkanı'nın
**yapmadıkları:**

> ⚠️ **Gerçek hava servisine bağlı değildir.** Hava verisi yarışmanın verdiği 24 saatlik dosyadır
> (7 ilçe, 15 Ocak 2027). Canlı tahmin çekilmez.

- **Kar örtüsü bir uydu haritası değildir.** İlçe kar derinliği ve arazi yüksekliğinden türetilen
  temsili bir görünümdür; ekranda da böyle yazar.
- **Yapay zeka katmanı gerçek API ile denenmedi.** `ANTHROPIC_API_KEY` verilirse gerekçeyi model
  yazar; bu yol yalnız sahte bir API sunucusuyla sınandı. Anahtarsız, kural tabanlı çalışır.
  <!-- TODO lead: verify (Go sürümünde de aynı durum mu?) -->
- **Kullanıcı girişi yoktur.** Durum değiştiren kişi adını kendi yazar; kimlik doğrulanmaz.
- **Varsayılan servis anahtarı bir geliştirme anahtarıdır.** Gerçek kurulumda `SERVICE_KEY` değiştirilmelidir.
- **Ajan dört tür soruyu anlar:** rota, tek yolun durumu, kapalı yollar, ulaşılamayan köyler.
  Anlamadığı soruda bunu söyler ve örnek verir; uydurmaz.

## Tasarım kararları

- **Durum ve geçmiş tek transaction içinde yazılır.** Durum değişip geçmişin yazılmaması mümkün değildir.
- **Geçmiş yalnızca eklenir,** güncellenmez veya silinmez (denetim izi).
- **Aynı durumu tekrar göndermek 400 döner;** geçmişe anlamsız satır yazılmaz.
- **Zaman damgaları** ISO 8601, UTC olarak saklanır; arayüzde yerel saate çevrilir.

<a id="ister-tablosu"></a>

## İster tablosu — hangi ister nerede

Üç modül tek monorepodur. Yapılamayan ister yoktur; eksik kalan tek nokta tablonun altında yazılıdır.

| İster | Durum | Dosya | Uç nokta / ekran |
| --- | --- | --- | --- |
| 1.1 JSON içe aktarma + kalıcı depo | yapıldı | `backend/internal/store`, `backend/cmd/database-seed` | `data/seed/*.json` → PostgreSQL |
| 1.2 Yerleşim listesi, filtre ve sıralama | yapıldı | `backend/internal/coreapi`, `frontend/public/js/views/settlements.js` | `GET /api/yerlesimler` · **Yerleşimler** |
| 1.3 Yol listesi, filtreler | yapıldı | `backend/internal/coreapi`, `frontend/public/js/views/roads.js` | `GET /api/yollar` · **Yollar** |
| 1.4 Harita, yollar duruma göre renkli | yapıldı | `frontend/public/js/views/map.js`, `map-gl.js` | `GET /api/graf` · **Harita** |
| 1.5 Durum değiştirme + geçmiş | yapıldı | `backend/internal/store`, `backend/internal/coreapi` | `PATCH /api/yollar/:id/durum`, `GET /api/gecmis`, `GET /api/yollar/:id/gecmis` · **Geçmiş** |
| 1.6 Yerleşim detayı: bağlı yollar, komşular | yapıldı | `backend/internal/coreapi` | `GET /api/yerlesimler/:id` |
| 1.7 REST API, anlamlı hata kodları | yapıldı | `backend/internal/httpkit`, `backend/internal/coreapi` | `/api/*` (400, 404, 405, 415) |
| 1.8 README | yapıldı | `README.md` | — |
| 2.1 Saatlik hava | yapıldı | `backend/internal/coreapi`, `backend/internal/store` | `GET /api/hava?ilce=&saat=` |
| 2.2 Risk motoru | yapıldı | `backend/internal/risk` | `GET /api/risk?saat=`, `GET /api/yollar/:id/risk?saat=` |
| 2.3 En yakın hastane rotası | yapıldı | `backend/internal/routing` | `GET /api/rota?kaynak=&arac=&saat=`, `GET /api/rota/koyler` |
| 2.4 Haritada saatlik risk | yapıldı | `frontend/public/js/views/map-saat.js`, `frontend/public/js/risk-kurallari.js` | **Harita** → saat şeridi |
| 2.5 Birim testleri | yapıldı | `backend/internal/risk`, `backend/internal/routing`, `frontend/test` | `make test` |
| 2.6 Dallar ve Pull Request | yapıldı | `main`, `dev`, `feature/*` | Pull Request ile birleştirme |
| 2.7 Sürekli tümleştirme | yapıldı | `.github/workflows/` | her push ve Pull Request'te |
| 3.1 İki servis + paylaşılan anahtar | yapıldı | `backend/internal/coreapi` (`/ic/*`), `backend/internal/agent/service` | `/ic/*` ve ajan `POST /sor` (anahtarsız 401) |
| 3.2 Doğal dil sorusu → araç çağrısı → JSON | yapıldı | `backend/internal/agent/intent`, `backend/internal/agent/service` | `POST /api/ajan/sor` · **Harita** → Karar ajanı |
| 3.3 Sayılar motordan, yapay zeka uydurmaz | yapıldı | `backend/internal/agent/rationale` (`sayiDenetimi`), `backend/internal/agent/service` (LLM) | `/ic/rota`, `/ic/risk`, `/ic/koyler` |
| 3.4 `docker compose up`, `/health`, adım logu | yapıldı | `deploy/compose/compose.yml`, `backend/build/docker`, `make up` | `GET /health` (iki servis), `GET /api/ajan/adimlar` |
| 3.5 Hava kesintisinde son bilinen veri | yapıldı | `backend/internal/agent/service` (hava önbelleği) | `POST /api/ajan/ariza`, cevapta `hava_verisi` |
| S1 Fırtına uyarısı | yapıldı | `backend/internal/closure`, `backend/cmd/road-closure-import` | `POST /api/kapatma/ice-aktar`, `GET /api/analiz/izole-koyler` |
| S4 Valilik kararı (gece, çamur) | yapıldı | `backend/internal/risk`, `frontend/public/js/risk-kurallari.js` | `GET /api/risk?saat=`, `GET /api/rota` |

<!-- TODO lead: verify (dosya adları son koda göre: views/*.js, agent paket içi dosyalar) -->

Eksik kalan: 3.2 ve 3.3'teki isteğe bağlı yapay zeka katmanı (`ANTHROPIC_API_KEY` verilirse
gerekçeyi model yazar) gerçek API ile **denenmedi**. Teslim edilen kurulum anahtarsız, kural
tabanlı çözümleyici ve şablon gerekçeyle çalışır.

## Lisans

MIT — ayrıntı için [LICENSE](LICENSE).
