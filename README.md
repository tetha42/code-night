# Kış Kalkanı

Bitlis'in köy ve ilçe yollarını tanıyan bir karar destek sistemi. Yerleşimleri ve
yolları listeler, haritada yolları durumuna göre renklendirir, yol durumunun elle
değiştirilmesini sağlar ve her değişikliği geçmişe yazar.

Bu depo **Modül 1 — Temel sistem** ile **Modül 2 — Risk motoru ve rota**'yı içerir.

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
backend/test/          API testleri (node:test)
frontend/index.html    arayüz iskeleti
frontend/js/core.js    API erişim katmanı + ortak arayüz yardımcıları
frontend/js/app.js     hash tabanlı yönlendirici
frontend/js/demo-source.js  sunucu yokken tarayıcı içi veri kaynağı (canlı demo)
frontend/js/views/     ekranlar: harita, yerleşimler, yollar, geçmiş
frontend/geo/          yolların gerçek güzergâh geometrisi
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
