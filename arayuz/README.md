# RF Gözcü birleşik arayüzü

Tek sayfada üç mod, port 8080. Eski `canli_dalga/` ve tar1090'ın yerini alır (tar1090 port 80'de çalışmaya devam eder).

| Mod | Pi'de ne olur | Ekranda |
|---|---|---|
| **Uçaklar** | readsb çalışır, arayüz `aircraft.json` okur | Harita, izler, sahte konum skoru, simülasyon |
| **Cihazlar** | readsb durur; `rtl_sdr` 433,92 MHz → hem `rtl_433`'e (stdin) hem dalga görüntüsüne | Canlı dalga, yakalanan paketler, çözülen sensörler |
| **Spektrum** | readsb durur; `rtl_sdr` seçilen frekansta | Spektrum, şelale, I/Q ve genlik |

## Güvenlik ve kurallar

- **Mod değişince ekranda adım adım ilerleme görünür.** Herhangi bir adım başarısız olursa sunucu her şeyi kapatır ve readsb'yi yeniden başlatır.
- **Otomatik dönüş:** Uçak modundan çıkıldıktan sonra 3 dakika boyunca hiçbir tarayıcı bağlı değilse, Pi kendiliğinden uçak moduna döner. Servis kapanırken de readsb yeniden başlatılır.
- **Onay pencereleri:** Uçak modundan çıkarken ekranda "veri toplama duraklar" uyarısı çıkar. Uçak moduna dönerken "anten kısa çubuklarda" onay kutusu işaretlenmeden geçiş yapılamaz.
- **Sahte konum simülasyonu yalnızca yazılımdadır.** Bildirilen konum bellekte kaydırılır, hiçbir RF yayını yapılmaz ve hiçbir şey diske yazılmaz.
- **Kimlik bilgileri:**
  - Uçak çağrı adı, ICAO adresi, squawk ve readsb'nin verdiği diğer alanlar tar1090'daki gibi canlı gösterilir ama hiçbir yere kaydedilmez. Kayıt tekrarında kimlikler zaten hash'lidir.
  - 433 MHz cihaz kimlikleri süreç başına rastgele tuzla hash'lenir.
  - Kumanda kodları gösterilmez ve saklanmaz.
- **İstasyon konumu:** Arayüzden girilen konum `arayuz/ayar.yaml` dosyasına yazılır (gitignore'da). Bu dosya yoksa `kaydedici/config.yaml` içindeki `istasyon` bloğu kullanılır.

## Pi'ye kurulum

```powershell
powershell -ExecutionPolicy Bypass -File arayuz\pi_kur.ps1 -Pi "rfgozcu@<pi-adresi>"
```

Betik ne yapar ve ne yapmaz:
- Dosyaları kopyalar ve `rf-arayuz` servisini kurar.
- `ai-edge-litert` paketini kurmayı dener. Kurulamazsa model numpy ile çalışır; sonuç aynıdır, fark 0,000003'ten küçüktür.
- Servis uçak modunda açılır. readsb'ye dokunmaz.

Mod değiştirebilmek için servisin `sudo -n systemctl stop|start readsb` çalıştırabilmesi gerekir. Betik buna izin olup olmadığını kontrol eder; izin yoksa eklenmesi gereken tek satırı ekrana yazar.

## Bilgisayarda deneme (Pi'siz)

```powershell
.\.venv\Scripts\python arayuz\sunucu.py --kaynak tekrar --veri logs --donanim simule
```

- **`--kaynak ham`:** `kaydedici/ham_kayit.py`'nin Pi'de `~/rfgozcu/ham/` klasörüne yazdığı ham `aircraft.json` kaydını oynatır; ekran canlıdakiyle aynıdır (çağrı adı, ICAO, squawk). Varsayılan olarak en kalabalık saatten başlar; `--saat 17.5` ile başka saat. İstasyon olarak balkon (`config.yaml`) kullanılır. Bu kayıt gerçek kimlik içerir, Pi dışına çıkarılmaz.
- **`--kaynak tekrar`:** `logs/` klasöründeki bir günü gerçek zamanlı oynatır. Varsayılan olarak en son günün en kalabalık saatinden başlar; başka bir gün için `--gun 2026-11-21`.
- **`--donanim simule`:** readsb, rtl_sdr ve rtl_433'ü taklit eder. 433 MHz'de araba anahtarı ve sensör paketleri, spektrumda taşıyıcılar üretir. Bu sinyaller uydurmadır.

Tarayıcıda `http://127.0.0.1:8080` adresini açın. Ekranın üstündeki rozetler kaynağı gösterir: "Kayıt tekrarı" ve "Simüle donanım".

## Dosyalar

| Dosya | İçerik |
|---|---|
| `sunucu.py` | aiohttp, HTTP API, WebSocket yayını, otomatik dönüş |
| `skor.py` | Model (LiteRT int8 ya da numpy), uçak takibi, 60 sn pencere z-skoru, sahte konum |
| `kaynaklar.py` | `aircraft.json` (canlı), CSV tekrar ve ham kayıt tekrar kaynakları |
| `donanim.py` | Mod yöneticisi, rtl_sdr/rtl_433 boruları, 433 MHz patlama yakalama, spektrum, simüle donanım |
| `static/` | Tek sayfa arayüz (derleme adımı yok; harita için Leaflet ve OpenStreetMap internetten yüklenir) |
| `rf-arayuz.service` | systemd birimi |
| `pi_kur.ps1` | Kurulum / güncelleme |

Kayıt tekrarında (`tekrar` ve `ham`) haritanın sol üstündeki kartla zaman seçilir: 10 dk'lık yoğunluk çubuğu (aynı anda ortalama uçak), gün/saat (Türkiye saati) ve "En kalabalık ana git". Atlanınca uçak takibi sıfırlanır; ham kayıtta önceki 60 sn hızlıca işlenir, skorlar hemen görünür.

API: `GET /api/tekrar` (aralık, yoğunluk, şu anki zaman), `POST /api/tekrar {t}` (UTC saniye), `GET /api/durum`, `POST /api/mod {mod, spektrum?}`, `POST /api/istasyon`, `POST /api/sahte {id, km, yon, rampa_s}`, `POST /api/sahte/kaldir {id?}`, `POST /api/spektrum`, `GET /ws` (durum, mod, ucaklar, zarf, patlama, cihaz, spektrum, uyari).
