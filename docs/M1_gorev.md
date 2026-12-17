# Kış Kalkanı

Bitlis'te kış, ulaşım demektir. Kar, tipi ve buzlanma köy yollarını saatler içinde kapatır; bir hastanın hastaneye ulaşıp ulaşamayacağı o gece hangi yolun açık olduğuna bağlıdır.

Bu gece **Kış Kalkanı**'nı geliştireceksiniz: Bitlis'in köylerini ve yollarını tanıyan, havaya göre yolların riskini hesaplayan ve bir köyden en yakın hastaneye güvenli rotayı bulan bir karar destek sistemi.

## Gecenin kuralları

- Teknoloji serbest, yapay zeka kullanımı serbest.
- Ana proje üç modülde büyür. Modül 2 ve Modül 3 gece içinde bu panoda yayınlanır.
- Gece boyunca **sürpriz görevler** gelir. Her birinin kısa bir süresi vardır; süre dolunca teslim kabul edilmez. Görev gelince ana projeyi bırakıp göreve geçmenizi öneririz.
- Bazı görevler **kâğıt üzerinde**, cihazsız yapılır. Bu görevlerde kâğıdı kim dolduracaksa kura ile belirlenir. Ekipteki herkes kodunuzu anlatabilecek durumda olsun.
- Modül teslimleri (repo linki) gece boyunca güncellenebilir; son teslim **07:30**. Değerlendirme son teslim üzerinden yapılır.
- Puan dağılımı: modüller 35, sürpriz görevler 45, kâğıt kontrolleri 20.

**Not:** Yer adlarındaki ilçeler gerçektir; köyler, yollar ve sayılar bu yarışma için uydurulmuştur.

# Modül 1 — Temel sistem (15 puan)

## Veri

Bu görevin dosyalarını aşağıdan indirin.

- **`yerlesimler.json`**: `merkezler` (7 ilçe merkezi, hepsinde hastane var) ve `koyler` (16 köy). Alanlar: `id`, `ad`, `ilce`, `rakim_m`, `lat`, `lon`, `hastane` / `nufus`.
- **`yollar.json`**: 30 çift yönlü yol. Alanlar: `id`, `baslangic`, `bitis` (yerleşim id'leri), `uzunluk_km`, `tip` (`asfalt` / `stabilize` / `toprak`), `en_yuksek_rakim_m` (yolun geçtiği en yüksek nokta), `hava_bolgesi` (yolun hava verisini aldığı ilçe), `durum` (`acik` / `riskli` / `kapali`, yetkilinin elle girdiği durum).

## İsterler

| # | İster | Puan |
| --- | --- | --- |
| 1.1 | `yerlesimler.json` ve `yollar.json` içe aktarılır, kalıcı bir depoya (veritabanı) yazılır | 2 |
| 1.2 | Yerleşim listesi: ilçeye göre filtre, rakım ve nüfusa göre sıralama | 2 |
| 1.3 | Yol listesi: duruma, tipe ve hava bölgesine göre filtre | 2 |
| 1.4 | Harita veya graf görünümü: yerleşimler ve yollar, yollar durumuna göre renkli (yeşil / turuncu / kırmızı) | 3 |
| 1.5 | Yol durumu elle değiştirilir; her değişiklik geçmişe yazılır: kim, ne zaman, eski → yeni durum, gerekçe | 2 |
| 1.6 | Yerleşim detayı: bağlı yollar ve komşu yerleşimler | 1 |
| 1.7 | API (REST veya GraphQL). Anlamlı hata kodları: olmayan yol → 404, geçersiz durum değeri → 400 | 2 |
| 1.8 | README: kısa açıklama, kurulum ve çalıştırma komutları | 1 |

## Teslim

Bu panodan repo linkinizi ve tamamladığınız isterleri gönderin. Teslimi gece boyunca güncelleyebilirsiniz.
