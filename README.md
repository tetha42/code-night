# Kış Kalkanı

Bitlis'in köy ve ilçe yollarını tanıyan bir karar destek sistemi. Yerleşimleri ve
yolları listeler, haritada yolları durumuna göre renklendirir, yol durumunun elle
değiştirilmesini sağlar ve her değişikliği geçmişe yazar.

Bu depo **Modül 1 — Temel sistem**'i içerir.

## Gereksinimler

- **Node.js 22.5 veya üstü** (geliştirme Node 26 ile yapıldı)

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
| `npm test` | API testlerini çalıştırır (27 test) |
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
frontend/js/views/     ekranlar: harita, yerleşimler, yollar, geçmiş
```

- **Backend:** Node.js, `node:http` + `node:sqlite`. Bağımlılık yok.
- **Frontend:** saf HTML + CSS + JavaScript (ES modülleri). Derleme adımı yok.
- **Harita:** elle çizilen SVG; internet veya harita servisi gerektirmez.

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
