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
| `npm test` | Tüm testleri çalıştırır (143 test: API, risk, rota, kapatma, harita) |
| `npm run import` | JSON dosyalarını yeniden içe aktarır; elle değiştirilen durumları ezmez |
| `npm run reset` | Veritabanını siler ve temiz veriyle yeniden kurar (geçmiş dahil) |

Farklı bir port için: `PORT=8080 npm start`. Farklı bir veritabanı dosyası için:
`DB_PATH=/yol/dosya.db npm start`.

### Docker ile (isteğe bağlı)

```bash
docker build -t kiskalkani .
docker run -p 3000:3000 kiskalkani
```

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
| 2.5 | `npm test` — 143 test; risk ve rota birim testleri `backend/test/risk-rota.test.js`, harita ve tarayıcı↔sunucu eşliği `backend/test/harita.test.js` |
| 2.6 | `main` + `dev` + `feature/*` dalları, Pull Request ile birleştirme |
| 2.7 | `.github/workflows/test.yml` — her push ve Pull Request'te `npm test` |

Risk puanı: yol tipi (asfalt 0, stabilize 1, toprak 2) + kar (10/30/50 cm: +1/+2/+3) +
rüzgâr (40/60 km/s: +1/+2) + rakım (1800 m ve üzeri: +1) + buzlanma (−10 °C ve altı: +1).
0–2 açık, 3–4 riskli, 5 ve üzeri kapalı. Elle kapatılan yol her zaman kapalıdır; elle riskli
işaretlenen yol en az riskli sayılır. Rota maliyeti yol uzunluklarının toplamıdır; riskli
yolun uzunluğu 1,5 ile çarpılır. Standart araç yalnızca açık, 4x4 açık ve riskli yolları kullanır.
`data/ornek_testler.json` içindeki 5 yol ve 2 rota sonucu testlerde doğrulanır.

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

### Hata kodları

Hatalar her zaman şu biçimdedir: `{ "hata": { "kod": 404, "mesaj": "Yol bulunamadı: Y999" } }`

| Kod | Ne zaman |
| --- | --- |
| 400 | Geçersiz durum değeri, boş `kim` / `gerekce`, bozuk JSON, geçersiz filtre veya sıralama değeri, yolun zaten o durumda olması |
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
