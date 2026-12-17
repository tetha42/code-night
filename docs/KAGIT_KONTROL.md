# Kış Kalkanı — Kâğıt kontrolü çalışma notu

> Kod değişirse bu belge eskiyebilir; son güncelleme: 17 Aralık 2026

Bu not Modül 1 koduna göre yazıldı. Her dosya ve fonksiyon adı koddan kontrol edildi.
Yazılı sınavda dosya/fonksiyon adını hatırlamak artı puandır ama asıl istenen **neden**i anlatmak.

---

## 1. 30 saniyede proje

**Ne yapar:** Bitlis'teki 23 yerleşimi (7 hastaneli ilçe merkezi + 16 köy) ve 30 çift yönlü yolu
bir veritabanına yükler. Yerleşim ve yolları filtreli listeler, haritada yolları durumuna göre
renklendirir (yeşil açık / turuncu riskli / kırmızı kapalı). Yetkili bir yolun durumunu elle
değiştirir; her değişiklik geçmişe yazılır (kim, ne zaman, eski → yeni, gerekçe).

| Seçim | Neden | Bedeli (dürüstçe) |
| --- | --- | --- |
| Node.js, sadece yerleşik `node:http` + `node:sqlite` | `npm install` yok, sıfır bağımlılık; kurulum `npm start`. Tedarik zinciri riski yok. | Express gibi hazır router/middleware yok; router'ı (`rotaBul`, `kalipDerle`) kendimiz yazdık. `node:sqlite` yeni bir modül, Node ≥ 22.5 ister. |
| SQLite (tek dosya: `backend/data/kiskalkani.db`) | Sunucu kurulumu yok, gerçek SQL, transaction, CHECK ve yabancı anahtar var. Veri kalıcı. | Tek makine; çok yazıcılı yük için uygun değil. Yatay ölçek yok. |
| Saf JS, ES modülleri, derleme yok | Tarayıcı dosyaları doğrudan çalıştırır; build adımı yok, hata ayıklaması kolay. | React gibi bileşen/state sistemi yok; HTML'i template string ile üretiyoruz, XSS için `escapeHtml` şart. Tip denetimi yok. |
| Hash router (`#/yollar?durum=acik`) | Statik hosting'de (GitHub Pages) sunucu ayarı gerekmez; sayfa yenilenince ekran ve filtre korunur. | URL'ler biraz çirkin; `#` sonrası sunucuya gitmez (SEO yok — bizim için önemsiz). |
| Statik demo modu (GitHub Pages) | Sunucu yoksa `demo-source.js` aynı API'yi tarayıcıda taklit eder; jüri linke tıklayıp dener. | Demo verisi sadece o tarayıcının `localStorage`'ında. Kullanıcılar arası paylaşım yok. Mantık iki yerde (backend + demo) → kopya kod riski. |

Ek dağıtım: `Dockerfile` (node:24-alpine, `node backend/server.js`) ve `render.yaml` (Render, Docker).

---

## 2. İsterler tek tek (1.1 – 1.8)

### 1.1 İçe aktarma + kalıcı depo (2 puan)
- **Nerede:** `backend/db.js` → `dbAc`, `iceAktar`, `tohumDogrula`, `bossaIceAktar`, `transaction`.
- **Nasıl:** `dbAc` dosyayı açar, `PRAGMA foreign_keys = ON` ve `journal_mode = WAL` yapar, şemayı `CREATE TABLE IF NOT EXISTS` ile kurar.
  `iceAktar` iki JSON'u okur, merkezlere `tur:'merkez'`, köylere `tur:'koy'` ekler, `tohumDogrula` ile kontrol eder
  (id/ad var mı, tekrar eden id, yolun uçları var mı, durum ve tip geçerli mi).
  Sonra tek transaction içinde UPSERT (`INSERT ... ON CONFLICT(id) DO UPDATE`) yapar.
  Sunucu ilk açılışta `bossaIceAktar` çağırır: tablo boşsa aktarır, doluysa dokunmaz.
- **Jüri sorusu:** "Import'u iki kez çalıştırırsam ne olur?"
  **Cevap:** Hiçbir şey bozulmaz (idempotent). UPSERT var; yollar için `durum` UPDATE listesinde **yok**,
  yani elle değiştirilen durum ezilmez. Sıfırlamak için `npm run reset` (`--reset`): önce geçmiş, sonra yollar, sonra yerleşimler silinir (FK sırası).

### 1.2 Yerleşim listesi: ilçe filtresi, rakım/nüfus sıralama (2 puan)
- **Nerede:** `server.js` → `yerlesimlerListe`; `db.js` → `yerlesimListele`; arayüz `views/settlements.js` → `mountList`.
- **Nasıl:** `ilce` ve `tur` SQL `WHERE` ile parametreli süzülür. SQL'de sıra sabittir: `ORDER BY tur DESC, id`.
  `sirala` (`rakim`/`nufus`/`ad`) ve `yon` (`asc`/`desc`) önce izin listesinde mi diye kontrol edilir, sonra sıralama **JavaScript'te** yapılır.
  Nüfusu olmayan merkezler (null) her iki yönde de en sona gider. Ad sıralaması `Intl.Collator('tr')` ile (Ç, Ğ, İ doğru yerde).
- **Jüri sorusu:** "Merkezlerin nüfusu yok; nüfusa göre sıralayınca nereye düşüyorlar?"
  **Cevap:** Her iki yönde de sona. Karşılaştırıcıda `null` için özel dal var; testte de kontrol ediliyor.

### 1.3 Yol listesi: durum, tip, hava bölgesi filtresi (2 puan)
- **Nerede:** `server.js` → `yollarListe`; `db.js` → `yolListele`; arayüz `views/roads.js` → `mountList`.
- **Nasıl:** Her dolu filtre `kosullar` dizisine `y.durum = ?` gibi eklenir, değeri `degerler` dizisine.
  Filtreler `AND` ile birleşir. `durum` ve `tip` izin listesinde değilse 400. `hava_bolgesi` serbest metindir (bilinmeyen değer → boş liste, 200).
- **Jüri sorusu:** "Filtreleri birlikte kullanabiliyor musunuz?" **Cevap:** Evet, `AND`. Örn. `?tip=asfalt&durum=acik`; testte var.

### 1.4 Harita / graf görünümü, renkli yollar (3 puan) — *harita kodu güncelleniyor*
- **Veri:** `GET /api/graf` → `db.js graf()` → `{ dugumler: yerlesimListele(db), kenarlar: yolListele(db) }`.
- **Kavramlar** (dosyalar şu an yeniden yazılıyor; ayrıntı değil, fikir sorulursa):
  - **Projeksiyon:** lat/lon → ekran x/y. Min/max enlem-boylamdan kutu bulunur, boylam `cos(ortalama enlem)` ile düzeltilir
    (kuzeyde boylam dereceleri kısalır), sonra ekrana ölçeklenir. y ekseni ters: kuzey yukarı.
  - **Renk:** yol çizgisi duruma göre yeşil/turuncu/kırmızı. Renk körleri için rengin yanında yazı/desen de var.
  - **Gerçek harita:** Leaflet + OpenStreetMap karoları. Yolların gerçek güzergâhı önceden hesaplanıp
    `frontend/geo/yol-geometri.json`'a yazıldı (OSRM/OSM verisi, `[enlem, boylam]` noktaları; birkaç yol yaklaşık).
  - **Yedek:** Leaflet CDN'den yüklenemezse (internet yok) otomatik olarak elle çizilen SVG şemaya düşülür.
- **Jüri sorusu:** "İnternet yoksa harita çalışır mı?" **Cevap:** Gerçek harita çalışmaz; uygulama SVG şemaya geçer, renkler ve tıklama aynı.

### 1.5 Durum değiştirme + geçmiş (2 puan)
- **Nerede:** `server.js` → `yolDurumDegistir`; `db.js` → `yolDurumGuncelle`, `yolGecmisi`, `tumGecmis`;
  arayüz `core.js` → `openStatusDialog`, `views/roads.js` → `mountDetail`, `mountHistory`.
- **Nasıl:** Gövde `{durum, kim, gerekce}`. Doğrulamadan sonra `yolDurumGuncelle` tek transaction içinde
  eski durumu okur, `UPDATE yollar`, `INSERT INTO durum_gecmisi` yapar. Zaman sunucuda `new Date().toISOString()` (UTC) ile konur — istemciye güvenilmez.
  Cevap: `{ yol, gecmis_kaydi }`. Aynı duruma geçiş 400 döner, geçmişe boş satır yazılmaz.
- **Jüri sorusu:** "Zamanı neden istemci göndermiyor?" **Cevap:** İstemci saati yanlış veya sahte olabilir. Denetim izi sunucu saatine dayanmalı.

### 1.6 Yerleşim detayı: bağlı yollar + komşular (1 puan)
- **Nerede:** `db.js` → `yerlesimDetay`; `server.js` → `yerlesimDetayi`; arayüz `settlements.js` → `mountDetail`.
- **Nasıl:** `WHERE y.baslangic = ? OR y.bitis = ?` ile yollar çekilir (yollar çift yönlü). Her yol için komşu = "öteki uç":
  `yol.baslangic === id ? yol.bitis : yol.baslangic`. Cevapta `bagli_yollar` (yol + `komsu` özeti) ve `komsular` (komşu + hangi yol, km, durum) var.
  Arayüz, açık yolu hiç yoksa kırmızı uyarı gösterir.
- **Jüri sorusu:** "Bir köyün komşularını nasıl buluyorsunuz?" **Cevap:** Kenar listesinde o id'nin geçtiği yolları süzüp öteki ucu alıyoruz; `baslangic` ve `bitis` üzerinde index var.

### 1.7 REST API + anlamlı hata kodları (2 puan)
- **Nerede:** `server.js` → `ROTALAR`, `rotaBul`, `apiIsle`, `HttpHata`, `hataGonder`, `sunucuOlustur`.
- **Nasıl:** Rota tablosu: `{ yontem, yol, isleyici }`. `kalipDerle` `/api/yollar/:id`'yi regex'e çevirir.
  İşleyiciler `HttpHata(kod, mesaj)` fırlatır; `sunucuOlustur`'daki `catch` bunu `{ "hata": { "kod", "mesaj" } }` gövdesine çevirir.
  Beklenmeyen hata → 500 ve konsola log (iç ayrıntı istemciye sızmaz).
- **Jüri sorusu:** "Olmayan yola geçersiz gövde gönderirsem 404 mü 400 mü?" **Cevap:** 404. Önce kaynağın varlığı, sonra gövde. Testte `{bozuk` gövdesiyle bile 404 bekleniyor.

### 1.8 README (1 puan)
- **Nerede:** `README.md`: açıklama, `npm start` / `npm test` / `npm run import` / `npm run reset`, Docker, API tablosu, hata kodları, curl örnekleri, tasarım kararları.

---

## 3. Veri modeli (`db.js` içindeki `SEMA`)

**yerlesimler**

| Sütun | Tip / kısıt |
| --- | --- |
| id | TEXT PRIMARY KEY (ör. `M`, `HIZ`, `K03`) |
| ad, ilce | TEXT NOT NULL |
| tur | TEXT NOT NULL CHECK (tur IN ('merkez','koy')) |
| rakim_m | INTEGER NOT NULL |
| lat, lon | REAL NOT NULL |
| hastane | INTEGER NOT NULL DEFAULT 0 (0/1; API'de boolean'a çevrilir) |
| nufus | INTEGER NULL (merkezlerde null) |

**yollar**

| Sütun | Tip / kısıt |
| --- | --- |
| id | TEXT PRIMARY KEY (`Y01`…`Y30`) |
| baslangic, bitis | TEXT NOT NULL REFERENCES yerlesimler(id) |
| uzunluk_km | REAL NOT NULL |
| tip | TEXT NOT NULL (**CHECK yok**; geçerliliği `tohumDogrula` kontrol eder) |
| en_yuksek_rakim_m | INTEGER NOT NULL |
| hava_bolgesi | TEXT NOT NULL |
| durum | TEXT NOT NULL CHECK (durum IN ('acik','riskli','kapali')) |

**durum_gecmisi**

| Sütun | Tip / kısıt |
| --- | --- |
| id | INTEGER PRIMARY KEY AUTOINCREMENT |
| yol_id | TEXT NOT NULL REFERENCES yollar(id) |
| kim, gerekce | TEXT NOT NULL |
| ne_zaman | TEXT NOT NULL (ISO 8601 UTC) |
| eski_durum, yeni_durum | TEXT NOT NULL |

Index'ler: `idx_yollar_baslangic`, `idx_yollar_bitis`, `idx_gecmis_yol`.
Yabancı anahtarlar SQLite'ta varsayılan kapalıdır; `dbAc` bunları `PRAGMA foreign_keys = ON` ile açar.

**Neden geçmiş ayrı ve yalnızca eklenen (append-only) tablo?**
- Bir yolun çok sayıda değişikliği olur (1-N ilişki). Yol satırına sığmaz.
- Denetim izi: kayıt güncellenmez, silinmez. Kodda `durum_gecmisi` için UPDATE/DELETE yok (sadece `--reset` hepsini siler).
- `yollar.durum` = "şu an". `durum_gecmisi` = "nasıl buraya gelindi". Güncel durumu okumak için geçmişi taramaya gerek yok.

**Neden UPDATE + INSERT tek transaction?** (`transaction(db, is)`: `BEGIN` → iş → `COMMIT`, hata olursa `ROLLBACK`)
- Transaction yoksa: UPDATE başarılı, INSERT başarısız (disk dolu, kısıt hatası, süreç çöktü) → durum değişti ama **kimin değiştirdiği kaydı yok**. Denetim izi yalan söyler.
- Ya da tersi: geçmiş yazılır ama yol değişmez → geçmiş ile gerçek durum çelişir.
- Ayrıca eski durum transaction **içinde** okunur; `eski_durum` her zaman gerçek önceki değerdir.

---

## 4. İstek yürüyüşleri

### (a) `GET /api/yollar?durum=riskli&tip=toprak`
1. `sunucuOlustur` içindeki işleyici: `new URL(req.url, 'http://localhost')`. Yol `/api/` ile başlıyor → API.
2. Yöntem `OPTIONS` değil → `apiIsle(db, req, res, url)`. Sondaki `/` silinir.
3. `rotaBul('GET', '/api/yollar')`: `ROTALAR` sırayla regex ile denenir; `GET /api/yollar` eşleşir.
4. `yollarListe({ db, sorgu })`: `sorguDegeri` boş/eksik değeri `undefined` yapar, kırpar.
   `listedeOlmali('riskli', DURUMLAR, 'durum')` ✓, `listedeOlmali('toprak', TIPLER, 'tip')` ✓. `hava_bolgesi` = undefined.
5. `yolListele`: `WHERE y.durum = ? AND y.tip = ?` + `ORDER BY y.id`, `.all('riskli', 'toprak')`. `YOL_SELECT` iki JOIN ile uç adlarını da getirir.
6. `duz` ile düz nesneye çevrilir → `jsonGonder(res, 200, veri)` (CORS + `Cache-Control: no-store`).
7. Sonuç (tohum veride): **Y16** (Ilıcak–Kuşkonağı) ve **Y27** (Adilcevaz–Süphanaltı).

`?durum=karli` olsaydı: 4. adımda `HttpHata(400, 'Geçersiz durum değeri: "karli". Geçerli değerler: acik, riskli, kapali.')`.

### (b) `PATCH /api/yollar/Y10/durum`
Gövde: `{"durum":"kapali","kim":"Ayşe Yılmaz","gerekce":"Tipi nedeniyle geçit kapandı"}`

`yolDurumDegistir` içindeki **gerçek kontrol sırası:**

| # | Adım | Hata |
| --- | --- | --- |
| 0 | `rotaBul`: adres eşleşti mi, yöntem doğru mu | 404 bilinmeyen adres / 405 yanlış yöntem (`Allow` başlığıyla) |
| 1 | `govdeOku(req)`: gövde ham metin olarak okunur | 413 (1 MB'tan büyük) |
| 2 | `yolGetir(db, id)` → yok mu? | **404** `Yol bulunamadı: <id>` |
| 3 | `jsonCoz(metin)`: boş / bozuk JSON / nesne değil | 400 |
| 4 | `durum` string mi ve `DURUMLAR` içinde mi | **400** |
| 5 | `zorunluMetin(govde, 'kim', 100)` | 400 (boş, string değil, >100) |
| 6 | `zorunluMetin(govde, 'gerekce', 500)` | 400 |
| 7 | `govde.durum === mevcut.durum` | 400 `... zaten "acik" durumunda; değişiklik yok.` |
| 8 | `yolDurumGuncelle` (transaction: oku, UPDATE, INSERT) | — |
| 9 | `jsonGonder(res, 200, { yol, gecmis_kaydi })` | — |

Gövde JSON'a çevrilmeden önce ham okunur; bu yüzden 404 kontrolü gövde doğrulamasından önce yapılabiliyor.

- **Geçerli istek (Y10 tohumda `acik`):** 200, `yol.durum = "kapali"`, `gecmis_kaydi = { id, yol_id:"Y10", kim, ne_zaman, eski_durum:"acik", yeni_durum:"kapali", gerekce }`.
- **Olmayan yol** `PATCH /api/yollar/Y99/durum`: 2. adım →
  `{"hata":{"kod":404,"mesaj":"Yol bulunamadı: Y99"}}`
- **`durum:"buzlu"`**: 4. adım →
  `{"hata":{"kod":400,"mesaj":"Geçersiz durum değeri: \"buzlu\". Geçerli değerler: acik, riskli, kapali."}}`

Aynı işleyici 4 rotaya bağlı: `PATCH`/`PUT` × `/api/yollar/:id` ve `/api/yollar/:id/durum`.

### (c) Tarayıcıda "Durum değiştir" → liste yenilenir (`#/yollar`)
1. `roads.js mountList`: tablodaki `<button data-yol="Y10">` tıklanır. Olay `govde` üzerinde dinlenir (event delegation).
2. Yol nesnesi son yüklenen `sonListe`'den bulunur → `ui.openStatusDialog(yol, yukle)`.
3. `app.js` `openStatusDialog`'u sarmalar: kayıttan sonra önce üst bardaki özet (`ozetYenile`), sonra `yukle` çalışır.
4. `core.js openStatusDialog`: `<dialog>` kurulur; mevcut durum radyo düğmesi pasif; "kim" `localStorage`'dan (`kisKalkani.kim`) hatırlanır.
5. Gönderince: istemci kontrolü (durum seçili mi, kim/gerekçe dolu mu). Asıl doğrulama sunucuda.
6. `api.setRoadStatus(id, {durum,kim,gerekce})` → seçilen kaynak (backend'de `PATCH api/yollar/Y10/durum`).
7. Başarı: pencere kapanır, toast "Y10: Açık → Kapalı", `onSaved` → özet + liste yeniden çekilir.
8. Hata: `request` `ApiError(status, hata.mesaj)` fırlatır; mesaj pencerenin içindeki `.form-error` kutusunda "(HTTP 400)" ile gösterilir, buton tekrar aktif.

---

## 5. API tablosu (koddaki `ROTALAR`)

| Yöntem | Yol | Parametre / gövde | Başarı | Hatalar |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | — | 200 `{ok:true}` | — |
| GET | `/api/meta` | — | 200 `{ilceler, durumlar, tipler, hava_bolgeleri}` | — |
| GET | `/api/graf` | — | 200 `{dugumler, kenarlar}` | — |
| GET | `/api/yerlesimler` | `ilce`, `tur`, `sirala`, `yon` | 200 dizi | 400 (`tur`/`sirala`/`yon` geçersiz) |
| GET | `/api/yerlesimler/:id` | — | 200 + `bagli_yollar`, `komsular` | 404 |
| GET | `/api/yollar` | `durum`, `tip`, `hava_bolgesi` | 200 dizi | 400 (`durum`/`tip` geçersiz) |
| GET | `/api/yollar/:id` | — | 200 | 404 |
| PATCH, PUT | `/api/yollar/:id` ve `/api/yollar/:id/durum` | `{durum, kim, gerekce}` | 200 `{yol, gecmis_kaydi}` | 404, 400, 413 |
| GET | `/api/yollar/:id/gecmis` | — | 200 dizi (en yeni üstte) | 404 |
| GET | `/api/gecmis` | — | 200 dizi + uç adları | — |
| OPTIONS | her adres | — | 204 + CORS | — |
| (herhangi) | bilinen adres, yanlış yöntem | — | — | 405 + `Allow` |

**HTTP kodları — kısa liste**

| Kod | Anlam | Bizde |
| --- | --- | --- |
| 200 OK | Başarılı | Tüm GET'ler ve durum değişikliği |
| 201 Created | Yeni kaynak oluştu (genelde POST + `Location`) | **Kullanılmıyor.** Durum değişikliği mevcut yolu günceller → 200 |
| 204 No Content | Başarılı, gövde yok | `OPTIONS` ön kontrolü |
| 400 Bad Request | İstek kurala uymuyor | Geçersiz durum/filtre, boş kim/gerekçe, bozuk JSON, aynı durum |
| 403 Forbidden | Yetki yok | Statik dosyada `../` ile klasör dışına çıkma denemesi |
| 404 Not Found | Kaynak yok | Olmayan yol/yerleşim, bilinmeyen `/api` adresi |
| 405 Method Not Allowed | Adres var, yöntem yok | Ör. `DELETE /api/yollar/Y01`; `Allow` başlığı döner |
| 409 Conflict | Kaynağın durumuyla çakışma | **Kullanılmıyor.** "Zaten bu durumda" için 409 da savunulabilirdi; biz 400 seçtik |
| 413 Payload Too Large | Gövde çok büyük | Gövde > 1 MB (`GOVDE_SINIRI`) |
| 500 Internal Server Error | Beklenmeyen hata | `catch` → genel mesaj, ayrıntı sadece sunucu logunda |

**REST fiilleri**

| Fiil | Anlam | Idempotent? | Güvenli (veri değiştirmez)? |
| --- | --- | --- | --- |
| GET | Oku | Evet | Evet |
| POST | Yeni oluştur / işlem başlat | Hayır | Hayır |
| PUT | Kaynağı tümüyle değiştir | Evet | Hayır |
| PATCH | Kısmen değiştir | Garanti değil | Hayır |
| DELETE | Sil | Evet | Hayır |

Idempotent = aynı isteği N kez göndermek, 1 kez göndermekle aynı sonucu bırakır.
Bizde durum PATCH'i aynı değerle tekrar gönderilirse yol değişmez, ikincisi 400 "zaten" döner, geçmişe yazılmaz.

**SQL injection ve korunma**
- Saldırı: kullanıcı girdisi SQL metnine yapıştırılırsa, ör. `durum = '` + `x' OR '1'='1` + `'` → bütün satırlar gelir veya tablo silinir.
- Biz: her değer `?` yer tutucusuyla `db.prepare(...).all(...degerler)` üzerinden gider (prepared statement). Değer **veri** olarak bağlanır, SQL olarak yorumlanmaz.
- `WHERE` metnine sadece **sabit** parçalar (`'y.durum = ?'`) eklenir, kullanıcı metni asla.
- `ORDER BY` yer tutucu kabul etmez. Bizde `ORDER BY` metni sabittir; kullanıcının `sirala`/`yon` değeri önce `SIRALAMALAR`/`YONLER` izin listesinden geçer ve sıralama JS'te yapılır. Kullanıcı girdisi SQL'e hiç girmez.
- XSS için ayrıca: arayüz sunucu/kullanıcı metnini `escapeHtml` ile kaçırır.

---

## 6. Frontend

- **Giriş:** `index.html` → `<script type="module" src="js/app.js">`. Ekran `<main id="app">` içine çizilir.
- **Router (`app.js`):** `ROUTES` tablosu: `pattern`, `tab`, `title`, `load` (dinamik `import()`), `mount`.

| Hash | Modül → fonksiyon |
| --- | --- |
| `#/harita` (varsayılan) | `views/map.js` → `mount` (`optional: true`: yüklenmezse uyarı, uygulama çalışmaya devam) |
| `#/yerlesimler` | `views/settlements.js` → `mountList` |
| `#/yerlesim/:id` | `views/settlements.js` → `mountDetail` |
| `#/yollar` | `views/roads.js` → `mountList` |
| `#/yol/:id` | `views/roads.js` → `mountDetail` |
| `#/gecmis` | `views/roads.js` → `mountHistory` |

- **Akış:** `hashchange` → `render()` → `parseHash()` (`path` + `query`) → `match(path)` (parça parça karşılaştır, `:id` → `params.id`)
  → modülü yükle → taze `<div>` → `mount(el, ctx)`. Bilinmeyen adres → "Sayfa bulunamadı".
- **Yarış koruması:** `renderSayaci`. Hızlı sekme geçişinde eski ekranın geç gelen sonucu (`guncelMi()` false) çizilmez.
- **`ctx` nesnesi:** `{ api, ui, navigate, params, query, setQuery }`. Ekranlar `core.js`'i doğrudan import etmez; her şeyi `ctx`'ten alır (test etmesi ve değiştirmesi kolay).
- **Filtreler URL hash'inde:** ekran açılışta `ctx.query`'den okur; değişince `setQuery` → `history.replaceState`. Sayfa yenilense de filtre kalır, link paylaşılabilir, geri tuşu filtre adımlarıyla dolmaz.
- **Kaynak seçimi (`core.js`):** `kaynak()` ilk çağrıda bir kez `kaynakSec()` çalıştırır (`kaynakSozu ??= ...`).
  `backendVarMi()` 2 saniyelik zaman aşımıyla `api/health`'e sorar; `{ok:true}` gelirse `sunucuApi`.
  Gelmezse `import('./demo-source.js')`, demo şeridi gösterilir, `demoKaynagi(ApiError)` döner.
  `api` nesnesindeki her fonksiyon `yonlendir(ad)` ile seçilen kaynağa iletilir; ekranlar farkı bilmez.
- **Göreli adres:** `BASE = 'api'` (başında `/` yok) → site `/<repo>/` alt yolunda yayınlansa da doğru adrese gider.
- **Demo kaynağı:** tohum `data/*.json` fetch edilir; değişen durumlar ve geçmiş `localStorage['kisKalkani.demo.v1']`'de.
  Doğrulama sırası, mesajlar ve 400/404 backend'in aynısı. Durum + geçmiş tek `setItem` ile yazılır (ya hepsi ya hiçbiri).
- **Hatalar kullanıcıya nasıl ulaşır:**
  - `request()` → HTTP hata → `ApiError(status, hata.mesaj, hata.kod)`; ağ hatası → `ApiError(0, 'Sunucuya ulaşılamadı...')`.
  - Liste/detay ekranı: `ui.errorHtml(err)` → "Hata: <mesaj> (HTTP 404)".
  - Durum penceresi: hata pencerenin içinde; kullanıcı yazdıklarını kaybetmez.
  - `status === 0` → üstte "Sunucuya ulaşılamıyor" şeridi + "Tekrar dene".
  - Başarı: sağ altta 3,5 sn'lik toast.
- **Üst bar özeti:** `ozetYenile()` tüm yolları çekip "27 Açık · 2 Riskli · 1 Kapalı" sayar; her 60 sn'de (sekme görünürse) tazelenir.

---

## 7. Algoritmalar

> M1 kodunda rota algoritması yok; graf hazır (`/api/graf`). Bu bölüm M2/M3 ve jüri soruları için kavramsal.

| Algoritma | Fikir | Karmaşıklık |
| --- | --- | --- |
| Filtre | Her satırı bir kez kontrol et | O(n) |
| Sıralama | JS `sort` (TimSort, kararlı) | O(n log n) |
| Komşular (kenar listesinden) | Tüm kenarları tara, uçlardan biri id ise öteki ucu al | O(E); SQL'de index ile hızlı |
| Komşuluk listesi kurma | Her yol için `adj[a].push(b)` **ve** `adj[b].push(a)` (çift yönlü) | O(V+E) kurulum, komşu sorgusu O(derece) |
| BFS erişilebilirlik | Kuyruk; kapalı yolları atlayarak gezin; ziyaret edildi kümesi | O(V+E) |
| Dijkstra | En küçük mesafeli işlenmemiş düğümü seç, komşularını gevşet | Heap: O((V+E) log V); dizi taraması: O(V²) |

**Dijkstra adımları:** (1) kaynak = 0, diğerleri ∞. (2) İşlenmemişler içinden en küçük mesafeliyi al, "kesin" işaretle.
(3) Her komşu v için `d[u] + w < d[v]` ise `d[v]` güncelle, `önceki[v] = u` (gevşetme). (4) Hedef çıkınca dur; yolu `önceki` zincirinden geri oku.
**Neden negatif ağırlık olmaz:** "kesin" işaretlenen düğüme sonradan daha kısa yol bulunamayacağı varsayımı ancak ağırlıklar ≥ 0 iken doğru. Negatif kenar varsa Bellman-Ford gerekir. Km zaten negatif olamaz.
**Bizde:** V = 23, E = 30. Heap ile ~(53 · log 23) ≈ 240 işlem, dizi ile ~23² = 529. İkisi de anlık; basit dizi sürümü yeterli.

**Çok kaynaklı Dijkstra ("en yakın hastane"):** Ya köyden başlatıp ilk çıkan hastaneli düğümde durursun,
ya da 7 merkezin hepsini başta 0 mesafeyle kuyruğa koyup tek seferde her köyün en yakın hastanesini bulursun (graf yönsüz olduğu için mesafe aynı).

**El izi: K03 Çatakbaşı → en yakın hastane, Y12 kapalı** (`data/yollar.json`'dan kontrol edildi)
Kenarlar: Y09 K05–K03 11 km, Y10 K03–K04 7 km, Y08 HIZ–K05 9 km, Y11 HIZ–K04 18 km, Y12 K16–K03 14 km **kapalı → atlanır**.

| Adım | Seçilen (kesin) | Gevşetme | d(K04) | d(K05) | d(HIZ) |
| --- | --- | --- | --- | --- | --- |
| 0 | — | d(K03)=0 | ∞ | ∞ | ∞ |
| 1 | K03 (0) | K04 = 0+7, K05 = 0+11; Y12 kapalı | 7 | 11 | ∞ |
| 2 | K04 (7) | HIZ = 7+18 = 25 | **7** | 11 | 25 |
| 3 | K05 (11) | HIZ: 11+9 = 20 < 25 → güncelle, önceki=K05 | 7 | **11** | 20 |
| 4 | HIZ (20) | hastane → dur | | | **20** |

**Cevap: K03 → K05 → HIZ (Hizan) = 20 km** (Y09 + Y08). K04 üzerinden 25 km olurdu.
Not: Y12 açık olsa bile cevap aynı (K16 üzerinden en yakın merkez 33+ km).

**Riskli yol cezası örneği: K12 Süphanaltı → Adilcevaz**
- Doğrudan Y27: 15 km, toprak, **riskli**.
- Y26 (K12–K13, 12 km) + Y25 (K13–ADC, 7 km) = 19 km, ikisi de açık.
- Ceza yok: 15 < 19 → riskli yol seçilir. Riskli kenara ×1.5: 15 × 1.5 = 22,5 > 19 → **güvenli rota kazanır**.
- Fikir: ağırlık = km × çarpan (açık ×1, riskli ×1,5, kapalı = kenar yok). Ağırlıklar hâlâ ≥ 0 → Dijkstra geçerli.

**Köprü / eklem noktası (tek cümle):** Köprü, silinince grafı ikiye bölen yoldur; eklem noktası, silinince grafı bölen yerleşimdir (Tarjan, tek DFS, O(V+E)).
Bizim veride köprüler **Y03** (Merkez–Mutki) ve **Y06** (Ahlat–Adilcevaz); eklem noktaları M, TAT, AHL, ADC, MUT.
Yani Y03 kapanırsa Mutki ve köyleri, Y06 kapanırsa Adilcevaz ve köyleri ağdan kopar (kendi hastaneleri olduğu için yine hastaneye ulaşırlar).

---

## 8. Ezber veriler (scratchpad'de script ile kontrol edildi)

| Bilgi | Değer |
| --- | --- |
| Yerleşim | 23 = 7 merkez (hepsi hastaneli) + 16 köy |
| Yol | 30, çift yönlü, toplam 482 km |
| Durum | 27 açık, 2 riskli, 1 kapalı |
| Tip | 15 asfalt, 8 stabilize, 7 toprak |
| İlçe / hava bölgesi | 7 farklı ilçe, 7 farklı hava bölgesi |
| En yüksek köy | K10 Kartalkaya, 2120 m (Tatvan) — aynı zamanda en az nüfuslu: 85 |
| En kalabalık köy | K09 Gölkenarı, 740 (Tatvan) |
| Toplam köy nüfusu | 5.170 |
| En alçak yerleşim | MUT Mutki, 1150 m |
| En uzun / kısa yol | Y04 Merkez–Hizan 45 km / Y23 Ahlat–Selçukbağ 6 km |
| En yüksek geçiş | Y22 Gölkenarı–Kartalkaya, 2140 m |
| En çok bağlantılı | M (Bitlis Merkez), 6 yol |

**Açık olmayan yollar (tohum veri):**

| Yol | Güzergâh | km | Tip | Durum |
| --- | --- | --- | --- | --- |
| Y12 | K16 Kuşkonağı – K03 Çatakbaşı | 14 | toprak | kapalı |
| Y16 | K02 Ilıcak – K16 Kuşkonağı | 9 | toprak | riskli |
| Y27 | ADC Adilcevaz – K12 Süphanaltı | 15 | toprak | riskli |

Üçü de toprak. Kapalı yollar çıkarılınca da 23 yerleşimin hepsi birbirine bağlı kalır (BFS ile kontrol edildi).

**Veri tutarsızlığı:** Y11 (Hizan–Yaylakonak) `en_yuksek_rakim_m = 1950`, ama uç noktası K04 Yaylakonak 2050 m.
Yolun en yüksek noktası uçlarından alçak olamaz. 30 yol içinde bu tek örnek. `tohumDogrula` bunu yakalamıyor (sadece id/durum/tip kontrolü var).
M2'de rakıma göre risk hesaplanırsa `max(en_yuksek_rakim_m, uç rakımları)` kullanmak mantıklı.

---

## 9. Zor sorular

1. **İki yetkili aynı yolu aynı anda değiştirirse?**
   Node tek iş parçacıklı ve `node:sqlite` senkron; gövde okunduktan sonra kontrol + yazma araya başka istek girmeden biter. İkinci istek, birincinin yazdığı durumu "eski" olarak görür; geçmişte iki satır, zincir tutarlı. İkisi aynı durumu seçtiyse ikincisi 400 "zaten" alır. Zayıflık: "son yazan kazanır"; ikinci kişi ekranındaki eski durumu görerek karar vermiş olabilir. Çözüm: sürüm alanı / `If-Match` ile iyimser kilit ve 409.

2. **Neden 422 değil 400?**
   Görev metni "geçersiz durum → 400" diyor. 422 (Unprocessable Content) "JSON düzgün ama anlamı geçersiz" için daha ince bir kod; 400 daha genel ve yaygın. Tek tutarlı kural seçtik: istemci hatası → 400.

3. **"Zaten bu durumda" için neden 409 değil?**
   Savunulabilir bir alternatif. Biz bunu "anlamsız istek" saydık ve 400 verdik; geçmişe boş satır yazılmasın diye reddediyoruz. Mesajda "zaten" geçtiği için istemci ayırt edebilir.

4. **Neden PostgreSQL değil?**
   Hackathon: kurulum yok, tek dosya, sıfır bağımlılık, jüri `npm start` ile çalıştırır. Gerçek SQL, transaction, FK, CHECK SQLite'ta da var. Çok kullanıcılı, çok sunuculu üretimde PostgreSQL'e geçeriz; sorgular standart SQL olduğu için geçiş küçük.

5. **Kimlik doğrulama nasıl eklenir?**
   Şu an **yok**: `kim` alanı serbest metin, herkes yazabilir — en büyük zayıflığımız. Eklemek için: giriş (`POST /api/giris`), parola hash'i (bcrypt/scrypt), oturum çerezi (HttpOnly) veya JWT; PATCH'te `Authorization` kontrolü, yoksa 401, yetkisi yoksa 403. `kim` istemciden değil oturumdan alınır. CORS `*` da daraltılmalı.

6. **DB dosyası silinirse?**
   Sonraki başlangıçta `dbAc` boş şemayı kurar, `bossaIceAktar` tabloyu boş görüp JSON'dan yeniden yükler. Uygulama çalışır ama **tüm elle değişiklikler ve geçmiş kaybolur**. Yedek yok. Render ücretsiz planda disk de kalıcı değil; yeniden dağıtımda aynı şey olur.

7. **Kodun çalıştığını nereden biliyorsunuz?**
   `npm test` → `node --test`, 27 test geçiyor. Her koşu geçici klasörde ayrı DB ve rastgele port kullanır. Kapsam: filtreler, sıralama (null'lar sonda, Türkçe alfabe), 404/400/405, 404'ün 400'den önce gelmesi, geçersiz gövdede geçmişe yazılmaması, OPTIONS 204, `../` engeli, kalıcılık, import idempotentliği. Eksik: frontend testi yok, eşzamanlılık testi yok.

8. **10.000 yola nasıl ölçeklenir?**
   Liste uç noktası sayfalama (`limit`/`offset` veya imleç) ister; şu an hepsi döner. Sıralama JS'te — SQL'de izin listesiyle `ORDER BY` + index'e taşınmalı. `durum`, `tip`, `hava_bolgesi` için index. Harita için görünür alana göre kırpma. Dijkstra heap'le O((V+E) log V) — 10.000 kenar hâlâ milisaniyeler.

9. **Neden Express kullanmadınız?**
   Bağımlılık sıfır olsun, jüri kurulumla uğraşmasın. Bedeli: router'ı (`kalipDerle`, `rotaBul`), gövde okumayı (`govdeOku`), statik dosya sunumunu ve path traversal korumasını kendimiz yazdık ve test ettik.

10. **Sunucu yokken (GitHub Pages) nasıl çalışıyor?**
    `core.js` `api/health`'e 2 sn sorar; cevap yoksa `demo-source.js` yüklenir, aynı fonksiyon adlarıyla tarayıcıda çalışır. Veriler `localStorage`'da; herkes kendi kopyasını görür. Zayıflık: iş kuralları iki yerde (server.js + demo-source.js); biri değişip öteki unutulursa davranış ayrışır.

11. **Geçmiş değiştirilebilir mi, silinebilir mi?**
    API'de bunun için uç nokta yok, kodda geçmişe UPDATE/DELETE yok (sadece `--reset`). Ama DB dosyasına erişen biri SQLite ile değiştirebilir; gerçek sistemde ayrı yetkili DB kullanıcısı, yedek ve imzalı log gerekir.

12. **Sunucuya 50 MB gövde gönderirsem?**
    `govdeOku` okurken sayar; 1 MB'ı geçince 413 döner ve bağlantıyı keser. Bellek şişmez.

13. **XSS'e karşı ne yaptınız?**
    `gerekce`'ye `<script>` yazılsa bile arayüz her metni `escapeHtml` ile kaçırır (`&`, `<`, `>`, `"`, `'`). Toast `textContent` kullanır. Sunucu metni olduğu gibi saklar; kaçış gösterim anında yapılır.

14. **Saat dilimi?**
    `ne_zaman` sunucuda UTC ISO 8601 (`...Z`). Arayüz `toLocaleString('tr-TR')` ile kullanıcının yerel saatine çevirir. ISO metni sözlük sırasıyla da doğru sıralanır, bu yüzden `ORDER BY ne_zaman DESC` çalışır (eşitlikte `id DESC`).

15. **Bilinmeyen ilçe ile filtrelersem neden 400 değil?**
    `ilce` ve `hava_bolgesi` izin listesine bakılmadan parametreli sorguya gider; sonuç boş dizi, 200. Bilinçli: liste veriden gelir (`/api/meta`). Tutarlılık için `meta` listesiyle doğrulayıp 400 verilebilirdi — küçük bir eksik.

---

## 10. Kâğıda çizebileceğin mimari şema

```
 TARAYICI                                   SUNUCU  (node backend/server.js)
 +-----------------------------------+      +-----------------------------------+
 | app.js   hash router -> views/*   |      | sunucuOlustur -> apiIsle          |
 | core.js  api.request / ApiError   | HTTP |   -> rotaBul (ROTALAR) -> isleyici|
 |   backend var mi? (api/health)    |<---->|   hata -> HttpHata -> {hata:{..}} |
 |   yoksa: demo-source.js           | JSON | db.js: prepared SQL + transaction |
 |          + localStorage           |      | SQLite: yerlesimler, yollar,      |
 +-----------------------------------+      |         durum_gecmisi             |
 GitHub Pages: frontend/ + data/*.json      +-----------------^-----------------+
 (sunucusuz demo)                           data/*.json --iceAktar (ilk acilis)
```
