# Kış Kalkanı — Mimari

> Bu belge güncel monorepo mimarisini anlatır (Go + PostgreSQL + S3 + PWA). Modül 1'in eski
> "frontend-first / mock" taslağı geride kaldı; ilk görev metni için `docs/M1_gorev.md`'ye bakın.
> Kurulum ve komutlar: `README.md`.

## 1. Temel kararlar

1. **Genel HTTP sözleşmesi değişmez.** Yollar, yöntemler, durum kodları, JSON alan adları (Türkçe),
   hata gövdesi `{"hata":{"kod":<int>,"mesaj":"..."}}`, CSV biçimleri ve `X-Servis-Anahtari` başlığı
   eski Node servisiyle aynıdır. Arayüz ve sözleşme testleri buna dayanır.
2. **Tek yerde hesap.** Risk puanı, rota ve maliyet yalnız Go servislerinde (`internal/risk`,
   `internal/routing`) üretilir. Ajan sayı üretmez; yazdığı her sayı motor verisinden gelmelidir.
3. **Adlar işi anlatır.** Go paketleri, dosyalar, make hedefleri ve ortam değişkenleri İngilizce ve
   yaptığı işe göre adlandırılır; JSON anahtarları Türkçe kalır.
4. **Dosya sınırı.** Her kaynak dosya en çok 400 satırdır (hedef 250+); `make lint` bunu denetler.

## 2. Çalışma zamanı

```mermaid
flowchart LR
  subgraph B["Tarayıcı · PWA"]
    E["API motoru<br/>uzak / yerel"]
    I[("IndexedDB<br/>varlık önbelleği")]
    S["Service worker"]
  end
  B --> W["web · nginx:alpine :3000"]
  W -->|/api /health /ic /hava| C["core-api · Go"]
  C --> P[("PostgreSQL")]
  C --> O[("S3 / MinIO")]
  C -->|/api/ajan/* vekil| A["agent-api · Go :3100"]
  A -->|/ic/* anahtarlı| C
  A -.->|isteğe bağlı| L["Anthropic API"]
```

Aynı çizimin elle yazılmış hali: `docs/assets/mimari.svg`.

| Bileşen | Görev |
| --- | --- |
| Tarayıcı / API motoru | `remote` kipinde core-api'ye `fetch`; `local` kipinde aynı kuralları tarayıcıda çalıştırır (sunucusuz demo) |
| IndexedDB | `/api/varliklar` ile indirilen dosyaların son sürümü; ETag ile tazelenir |
| Service worker | uygulama kabuğu önbelleği, çevrimdışı sayfa, kurulabilirlik (PWA) |
| web (nginx) | `frontend/public` statik sunumu; `/api`, `/health`, `/ic`, `/hava` isteklerini core-api'ye vekiller |
| core-api | REST API, risk motoru, rota, kapatma listesi, varlık sunumu, ajan vekili, `/ic/*` iç uçları |
| agent-api | soruyu çözümler, core-api'yi araç olarak çağırır, gerekçe yazar, adımları loglar |
| PostgreSQL | yerleşimler, yollar, durum geçmişi; gömülü SQL göçleri (`internal/store/migrations`) |
| S3 / MinIO | `kis-kalkani` kovası: `seed/*`, `geo/*`, `archive/closures/*`; S3 ayarı yoksa yerel dizin yedeği |

## 3. Servisler arası güven

`/ic/*` (core-api) ve `/sor`, `/adimlar` (agent-api) uçları `X-Servis-Anahtari` ister; anahtarsız
istek 401 alır, karşılaştırma sabit sürelidir. Tarayıcı ajana yalnız core-api'nin
`/api/ajan/*` vekili üzerinden ulaşır.

## 4. Kod düzeni (backend)

| Paket | Sorumluluk |
| --- | --- |
| `internal/model` | ortak alan türleri |
| `internal/risk` | risk puanı ve kurallar (gece, çamur dahil) |
| `internal/routing` | Dijkstra, en yakın hastane, izole köy taraması |
| `internal/closure` | kapatma listesi ayrıştırma ve doğrulama |
| `internal/store` | PostgreSQL deposu (pgx v5) + göçler |
| `internal/objectstore` | S3 (minio-go) + yerel dizin yedeği |
| `internal/httpkit` | yönlendirici, JSON hata, gövde/sorgu ayrıştırma, CSV, CORS, log |
| `internal/coreapi` | uç nokta işleyicileri ve servis birleşimi |
| `internal/agent/{language,intent,rationale}` | Türkçe ön işleme, niyet çözümleme, gerekçe + `sayiDenetimi` |
| `internal/agent/service` | core istemcisi, son bilinen hava önbelleği, LLM istemcisi, akış/iz, HTTP |
| `internal/seedaudit` | tohum verisi denetimi (`cmd/seed-data-audit`) |

## 5. Varlık önbelleği (istemci tarafı)

Varlıklar (`seed/*`, `geo/*`) `GET /api/varliklar/{anahtar}` ile iner. Sunucu `ETag` ve
`Cache-Control` döner, `If-None-Match` eşleşirse 304 verir. İstemci son sürümü IndexedDB'de tutar
ve her açılışta ETag ile doğrular. Service worker uygulama kabuğunu ayrıca önbelleğe alır.
<!-- TODO lead: verify (localStorage ara katmanı ve önbellek anahtarları kesinleşince güncelle) -->

## 6. Test ve yayın

Birim, altın dosya (eski JS ile eşlik), fuzz, race, Postgres/MinIO entegrasyon, kara kutu sözleşme
paketi, compose e2e, kapsama eşiği ve satır sınırı denetimi CI'da koşar. `vX.Y.Z` etiketi
`release.yml` ile çok mimarili imzalı ghcr.io imajlarını ve ikilileri üretir. Ayrıntı: `README.md`.
