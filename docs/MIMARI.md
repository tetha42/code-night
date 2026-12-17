# Kış Kalkanı — Mimari (Modül 1)

> **Güncel durum:** Modül 1, bu taslaktaki mock katmanı yerine doğrudan gerçek bir
> backend ile (Node.js + SQLite) yazıldı. Aşağıdaki API sözleşmesi korunmuştur;
> güncel kurulum ve dosya düzeni için `README.md` dosyasına bakın.

Bitlis'in köy/ilçe yollarını tanıyan, yol durumuna göre harita gösteren ve
(ileride) en yakın hastaneye güvenli rota bulan karar destek sistemi.

Bu dosya **Modül 1** için mimariyi tanımlar ama M2/M3 ve sürpriz görevler
geldiğinde büyüyebilecek şekilde kurulmuştur.

---

## 1. Temel karar: Frontend-first + takılıp çıkarılabilir veri kaynağı

Şu an backend **yok**. Ama kod öyle yazılır ki:

- Bugün: tarayıcıda, **mock veri** + tarayıcı içi kalıcı depo ile çalışır.
- Yarın: bir backend (REST) geldiğinde **tek satır config** ile gerçek
  veriye geçer. UI, servis imzaları, hata kodları **hiç değişmez**.

Bunu sağlayan şey: UI asla veriyi doğrudan okumaz. Her şey tek bir
**servis katmanından** (`api.js`) geçer. O katmanın arkasında iki uygulama vardır:

```
┌─────────────────────────────────────────────┐
│  UI KATMANI  (index.html + js/app.js)        │  butonlar, listeler, graf
│  "veri nereden geliyor" bilmez                │
└───────────────────────┬─────────────────────┘
                        │  app, sadece api.* çağırır
┌───────────────────────▼─────────────────────┐
│  SERVİS / API KATMANI  (js/api.js)           │  tek arayüz, tek hata sözleşmesi
│  mode = "mock" | "backend"  (buton ile)       │
└──────────┬───────────────────────┬──────────┘
           │ mock                   │ backend
┌──────────▼─────────┐   ┌──────────▼───────────────┐
│ MockSource          │   │ BackendSource             │
│ js/mock/*           │   │ fetch(BACKEND_URL + ...)  │
│ + js/store.js (DB)  │   │ gerçek REST               │
└─────────────────────┘   └───────────────────────────┘
```

**Buton:** sağ üstte "Veri Kaynağı: Mock / Canlı" anahtarı. `Canlı`'ya
basınca `api.js` `BACKEND_URL/health` adresini yoklar; cevap verirse backend'e
geçer, vermezse mock'a geri düşüp kullanıcıyı uyarır. Seçim `localStorage`'da saklanır.

---

## 2. Katmanlar ve dosyalar

| Katman | Dosya | Sorumluluk |
| --- | --- | --- |
| UI | `frontend/index.html` | iskelet, sekmeler, buton |
| UI | `frontend/js/app.js` | olayları dinler, `api.*` çağırır, DOM çizer |
| UI | `frontend/js/views/*.js` | her ekranın çizimi (liste, detay, graf) |
| Servis | `frontend/js/api.js` | **tek giriş noktası**; mock/backend seçer, hata sözleşmesini uygular |
| Veri (mock) | `frontend/js/mock/mock-source.js` | isterleri bellek içi/DB üzerinden karşılar |
| Veri (DB) | `frontend/js/store.js` | IndexedDB (fallback: localStorage) = **kalıcı depo (ister 1.1)** |
| Veri (backend) | `frontend/js/backend-source.js` | gerçek REST'e `fetch` |
| Domain | `frontend/js/graph.js` | komşuluk/graf kurma, renk, (ileride) rota |
| Config | `frontend/js/config.js` | `BACKEND_URL`, sabitler |
| Tohum veri | `data/yerlesimler.json`, `data/yollar.json` | ilk yükleme |

---

## 3. Veri modeli

**Yerleşim** (7 ilçe merkezi + 16 köy): `id, ad, ilce, rakim_m, lat, lon`,
merkezlerde `hastane:true`, köylerde `nufus`.

**Yol** (30 çift yönlü): `id, baslangic, bitis, uzunluk_km, tip`
(`asfalt|stabilize|toprak`), `en_yuksek_rakim_m`, `hava_bolgesi`,
`durum` (`acik|riskli|kapali`).

**Durum geçmişi** (ister 1.5): `{ yol_id, ne_zaman, kim, eski, yeni, gerekce }`
— mock modda `store`'da, backend modda sunucuda tutulur.

---

## 4. "API" sözleşmesi (ister 1.7)

`api.js` hem mock hem backend modda **aynı metot imzalarını** ve **aynı
hata kodlarını** sunar. Mock modda kodlar simüle edilir, backend modda
gerçek HTTP durumundan gelir. Backend yazıldığında bu sözleşmeyi birebir
uygulayacak:

| Metot | REST karşılığı | Başarı | Hata |
| --- | --- | --- | --- |
| `listSettlements({ilce, sortBy})` | `GET /yerlesimler` | 200 + liste | — |
| `getSettlement(id)` | `GET /yerlesimler/:id` | 200 | **404** yoksa |
| `listRoads({durum,tip,hava})` | `GET /yollar` | 200 + liste | — |
| `getRoad(id)` | `GET /yollar/:id` | 200 | **404** yoksa |
| `setRoadStatus(id,durum,gerekce,kim)` | `PATCH /yollar/:id` | 200 | **404** yoksa, **400** geçersiz durum |
| `getRoadHistory(id)` | `GET /yollar/:id/gecmis` | 200 + liste | **404** yoksa |
| `getGraph()` | `GET /graf` | 200 (düğüm+kenar) | — |

Hatalar tipli atılır: `NotFoundError(404)`, `ValidationError(400)`. UI bunları
yakalayıp anlamlı mesaj gösterir. Geçerli durumlar: `acik|riskli|kapali`
dışındaki her şey 400.

---

## 5. İster → çözüm eşlemesi (Modül 1, 15 puan)

| İster | Nerede | Not |
| --- | --- | --- |
| 1.1 JSON içe aktar + kalıcı depo | `store.js` | ilk açılışta IndexedDB'ye tohumlama; "DB'yi sıfırla" düğmesi |
| 1.2 Yerleşim listesi (ilçe filtre, rakım/nüfus sırala) | `views/settlements.js` | |
| 1.3 Yol listesi (durum/tip/hava filtre) | `views/roads.js` | |
| 1.4 Harita/graf, yollar renkli | `graph.js` + `views/map.js` | yeşil=acik, turuncu=riskli, kırmızı=kapali; SVG, bağımsız |
| 1.5 Durum değiştir + geçmiş | `views/roads.js` + `store.js` | her değişiklik `{kim,ne_zaman,eski,yeni,gerekce}` |
| 1.6 Yerleşim detayı (bağlı yollar + komşu) | `views/settlement-detail.js` | `graph.js` komşuluk |
| 1.7 API + hata kodları | `api.js` | yukarıdaki sözleşme, 404/400 |
| 1.8 README | `README.md` | kurulum + çalıştırma |

---

## 6. Teknoloji

- **Saf HTML + CSS + Vanilla JS (ES modülleri).** Framework yok, build yok,
  bağımlılık yok → `index.html`'i açmak yeter, "sanal JS motoru" = tarayıcı.
- Harita/graf **elle çizilen SVG** (harita kütüphanesi şart değil; lat/lon
  basit projeksiyonla SVG'ye konur). Bağımsız, internet gerektirmez.
- Kalıcı depo: **IndexedDB**, olmazsa `localStorage`.
- Statik sunum: `python3 -m http.server` yeter (ES modülleri için `file://`
  yerine `http://` gerekir).

## 7. Genişleme (M2/M3)

- `graph.js` içine **Dijkstra** eklenince "en yakın hastaneye güvenli rota"
  (hava + rakım + durum ağırlıklı kenar maliyeti) tak-çalıştır gelir.
- Backend gerçekleşince sadece `config.BACKEND_URL` doldurulur; `api.js`
  arayüzü sabit olduğu için UI'da **tek satır bile değişmez**.
