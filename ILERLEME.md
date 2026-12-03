# RF Gözcü: İlerleme Günlüğü

Son güncelleme: 1 Aralık 2026. Projenin ne olduğu ve kurallar için `CLAUDE.md`'ye bak; bu dosya şimdiye kadar ne yapıldığını, neden yapıldığını ve sırada ne olduğunu anlatır.

## 1. Güncel durum

- Pi evde, 2. kat balkonda çalışıyor. Anten dikey, kısa çubuklar ~6.9 cm.
- readsb kazancı **49.6 dB'de sabit**. Oturum 1 veri toplaması 02.11.2026 19:57 UTC'de başladı, 23.11.2026 00:35 UTC'de bitti (21 gün; `olaylar.log`).
- Kaydedici (`rf-logger`) 23.11'den beri durdurulmuş ve `disabled` (01.12.2026'da kontrol edildi). Gece yükleyicisi (`rf-uploader.timer`, 03:30) çalışıyor; bütün günler Drive'a yüklendi, Pi'deki `data/` klasöründe yalnızca `olaylar.log` kaldı.
- Google Drive izni 7 günde doluyor; 6 günde bir `rclone config reconnect gdrive:` ile yenileniyor.
- Model 21 günlük gerçek veriyle eğitildi ve değerlendirildi (23.11.2026). Sonuçlar Hafta 8 bölümünde. Model dosyaları bilgisayarda `output/gercek/` klasöründe; Pi'ye dağıtım paketi `~/rfgozcu/model/dagitim/` olarak gönderildi (23.11.2026 16:39).
- Birleşik arayüz (`arayuz/`) yazıldı: üç mod, mod yöneticisi, uçak haritası ve izler, canlı sahte konum skoru (Pi'de çıkarım bu sunucunun içinde), animasyonlu sahte konum simülasyonu, 433 MHz dalga + cihaz listesi, spektrum + şelale. **Pi'ye kuruldu ve çalışıyor** (01.12.2026'da kontrol edildi): `rf-arayuz` servisi aktif, port 8080 cevap veriyor, `ai-edge-litert` 2.4.0 kurulu; açılış logu `Model: LiteRT int8 | kaynak: canli | donanım: gercek | istasyon: tamam`. Henüz ölçülmeyenler: Pi'deki çıkarım süresi, 433 MHz ve spektrum modlarına gerçek donanımda geçiş.

### Doldurulması gereken bilgiler

Bunlar sohbette netleşmedi; bilen biri doldursun:

- [x] Oturum 1'in başladığı tarih ve saat: 02.11.2026 19:57 UTC (22:57 TSİ)
- [ ] PPR3'teki sarı yerler (`[XX.X]` → 49.6, `[DD.11.2026]` → başlangıç tarihi) dolduruldu ve rapor teslim edildi mi?
- [ ] Fan şu an takılı mı, çıkarıldı mı, 3.3 V'a (pin 1) mı alındı?
- [ ] Zemin rakımı ve anten yüksekliği `config.yaml`'a yazıldı mı? (2. kat ≈ yerden 7 m + zemin rakımı)
- [ ] Son Drive izni yenileme tarihi: `__.11.2026`
- [ ] GitHub reposu açıldı mı? Adresi:
- [ ] SD kart imajı alındı mı, nerede duruyor?

## 2. Sıradaki işler

Öncelik sırasıyla:

1. ~~Veri toplama~~ (tamamlandı: 2–22 Kasım, 21 gün).
2. ~~Eğitim~~ (23.11.2026, 21 günlük veriyle).
3. **Arayüzü gerçek donanımda denemek.** Kurulum yapıldı, uçak modu ve LiteRT int8 çıkarımı çalışıyor. Kalan kontroller: Pi'de çıkarım süresi (arayüzün alt satırında görünür), `rtl_433 -r cu8:-` stdin okuması, mod geçişinde `sudo -n systemctl` izni.
6. **Kural katmanı** (ani sıçrama, imkânsız hız).
7. **Mod yöneticisi:** readsb / rtl_433 / canlı sinyal arasında, aktif servisi durdurup diğerini başlatan servis.
8. **Birleşik web arayüzü:** mod seçici, uçak haritası + güven skoru, 433 MHz cihaz listesi, canlı sinyal, anten ayarı hatırlatıcısı.
9. Test (48 saat kesintisiz çalışma), replay/demo modu, final raporu ve sunum.

## 3. Tasarım kararları ve nedenleri

| Karar | Neden |
|---|---|
| TinyML = beklenen RSSI regresyonu ile sahte konum tespiti | Decoder'ın veremediği, if-else ile yazılamayan tek bilgi buydu. Sinyal yayılımı yöne ve açıya bağlı (bina, tepe, dipolün kör noktası); formül bunu bilemez. |
| Elenen TinyML fikirleri: frekansa göre sinyal sınıflandırma, modülasyon tanıma, 433 MHz cihaz sınıflandırma | İlkinde cevabı frekans zaten söylüyor; ikincisi serbest tarayıcı modu olmadan anlamsız; üçüncüsü rtl_433'ün yaptığını tekrarlıyor. |
| Model yalnızca normal veriyle eğitilir, sahte veri sadece testte | Gerçek saldırı kaydı yasal olarak alınamaz. Mesaj zamanlaması ve ilk görünme noktası gibi özellikler çıkarıldı, çünkü konum kaydırma bunları değiştirmiyor. |
| Baseline fizik formülü (log-mesafe) | Kural tabanlı sıçrama kontrolü, yavaş kaydırılan konumu tasarım gereği yakalayamaz; karşılaştırma adil olmazdı. |
| RTL-SDR Blog V3, tek alıcı | Bütçe. 433.92 ve 1090 MHz'i kapsıyor; 6 GHz'e çıkan alıcılar gereksiz pahalı. |
| Sistem yalnızca alıcı | Havacılık frekanslarında yayın yasak ve tehlikeli. |
| Gemi (AIS) modu çıkarıldı | Kapsam küçültüldü. AIS-catcher bir kez derlenip denendi (kampüsten tek mesaj alındı); `~/AIS-catcher` klasörü Pi'de kalmış olabilir, kullanılmıyor. |
| Bluetooth ile kalabalık tahmini yapılmayacak | Ekip tarafından ertelendi/bırakıldı; Bluetooth Pi'de kapatıldı. |
| Hava bandı ve deniz telsizi projeye girmedi | Türkiye'de yasal durumu belirsiz; yalnızca kısa test olarak denendi. |
| "Spektrum modu" → canlı zaman alanı (I/Q) görünümü | Ekip sinyalin dalga biçimini canlı görmek istedi. Zaman alanında aralık en fazla ~2.4 MHz olabildiği için kullanıcı merkez frekans + genişlik seçiyor. `rtl_power` ile tarama (`spektrum.py`) yalnızca prototip olarak kaldı. |
| Bulut = Google Drive + rclone | Ücretsiz, Pi'den otomatik yükleme, Colab'dan doğrudan okuma. İlk yol haritasındaki Firebase planı bırakıldı. |
| Veri UTC, günlük CSV, yalnızca biten günler yüklenir | Tutarlılık; yarım dosyanın tekrar tekrar yüklenmesini önlemek. |
| Ham veri kaydedilir, özellikler sonradan hesaplanır | Formül hatası çıkarsa 3 haftalık veri yeniden toplanmadan düzeltilebilir. |
| Uçak kimliği tuzlu hash, çağrı adı/squawk kaydedilmez | Veri minimizasyonu; yine de aynı uçağın satırları gruplanabiliyor. |
| Hava durumu modele girmiyor | 1090 MHz'de etkisi ihmal edilebilir; yalnızca Pi sıcaklığı kontrol amaçlı kaydediliyor. |

## 4. Kronoloji

### Hafta 1–2 (5–18 Ekim): fikir ve tasarım
- Proje fikri netleşti: mod seçilebilen RF alıcısı + ADS-B anomali tespiti.
- PPR1 yazıldı (06.10.2026). İncelemede bulunan tutarsızlıklar (tek alıcı–takvim çakışması, anten ayarı–RSSI çelişkisi, sahte verinin değiştirmediği özellikler, adaletsiz baseline) PPR2'de düzeltildi.

### Hafta 3 (19–25 Ekim): donanım ve ilk sinyaller
- Donanım toplandı. Maliyet: Pi 4 (4 GB) 7.405,50 TL (hocadan; piyasa fiyatı), RTL-SDR V3 kiti 6.500, kutu 385, fan 320, adaptör 550, 32 GB microSD 500. Toplam 15.660,50 TL; grubun harcaması 8.255 TL.
- Pi kurulumu: OS Lite 64-bit, SSH, Bluetooth ve triggerhappy kapalı, WiFi güç tasarrufu kapalı, journald 50 MB sınırı, `dvb_usb_rtl28xxu` kara listede.
- `rtl_test` ile alıcı doğrulandı; FM radyo SSH üzerinden bilgisayarda dinlenerek uçtan uca test edildi.
- readsb + tar1090 kuruldu. İlk test (bina içi, 19.10): 7 konumlu uçak, ~11 mesaj/sn, 32 NM'ye kadar; Flightradar24 ile doğrulandı.
- Bulut olarak Google Drive seçildi. PPR2 yazıldı (21.10.2026).

### Hafta 4 (26 Ekim – 1 Kasım): modlar, kazanç, bulut, kaydedici
- rtl_433 araba anahtarıyla doğrulandı (uzun çubuklar ~52 cm).
- Bina içi kazanç gözlemi: 20.7 dB'de hiç uçak yok; 49.6 dB'de gürültü −42.0, ortalama sinyal −29.8, tepe −25.2 dBFS (doyma yok). Aynı uçağın RSSI'ı kazançla birlikte kayıyor.
- Gözlemler: alçak uçaklar geç görünüp erken kayboluyor (bina + dipolün tepe kör noktası); Mode S'li askeri uçağın (C295) konumu gelmiyor; tar1090 menzil haritası yöne göre çok düzensiz.
- Canlı sinyal modu yazıldı (`canli_dalga/`), 433.92 MHz'de araba anahtarıyla test edildi. "En güçlü anı göster" seçeneği her 0.1 s'lik bloktaki tepe örneğin etrafını gösterir.
- rclone kuruldu. Ortak client ID 2026'da kaldırıldığı için Google Cloud Console'da kendi OAuth client'ımız oluşturuldu (Desktop app, `drive.file` kapsamı). Yayınlamak web sitesi ve gizlilik politikası gerektirdiği için **Testing modunda** kaldı; izin 7 günde doluyor.
- Kaydedici, yükleyici ve systemd birimleri yazıldı; kampüste oturum 0 olarak uçtan uca test edildi.
- Bağlantı diyagramı ve blok diyagramı hazırlandı.

### Hafta 5 (2–8 Kasım): eve taşıma ve veri toplama
- İstasyon balkona taşındı. İlk okuma (38.6 dB): 2245 mesaj/dk, güçlü sinyal 0, gürültü −43.6 dBFS; bina içine göre üç kattan fazla mesaj.
- 38.6 → 49.6 arası denendi; en çok mesaj ve en düşük gürültü 49.6'da, doyma hiç yok. Kazanç 49.6 dB'de sabitlendi, oturum 1 başlatıldı.
- PPR3 yazıldı (04.11.2026): bölüm 2.1 bağlantı diyagramı, 2.2 blok diyagramı, Table 2 kaydedici alanları, güncel Gantt.

### Hafta 8 (23–29 Kasım): model eğitim kodu
- Eğitimin Colab yerine bilgisayarda yapılmasına karar verildi. Gerekçe: veri küçük (milyonlarca satır, RAM'e sığıyor), model küçük (~1000 parametre, CPU'da dakikalar sürüyor) ve `ozellikler.py` hem eğitimde hem Pi'de aynı dosya olarak kullanılabiliyor.
- `model/` yazıldı: özellikler, okuma/filtreleme, güne göre ayırma, baseline, MLP, 60 sn pencere z-skoru, %1 yanlış alarm eşiği, 10/25/50/100 km kaydırma testi, int8 LiteRT dönüşümü.
- Sentetik veriyle deneme (14 gün, uydurma istasyon; yalnızca kodu doğrulamak için, raporda kullanılmaz):
  - Test RMSE: sabit ortalama 5.34 dB, baseline 2.43 dB, MLP 1.94 dB.
  - Yakalama oranı / AUC, baseline → MLP: 50 km'de 0.08/0.70 → 0.31/0.77; 100 km'de 0.21/0.80 → 0.48/0.85.
  - int8 model 4.8 KB, float32'ye göre RMSE kaybı 0.014 dB.
- **Gerçek veriyle ilk eğitim (23.11.2026).** Veri: 2–22 Kasım, 21 gün. Filtrelerden sonra 455.640 satır, 2.715 uçak, 11.294 geçiş. Ayırma: eğitim 2–16 Kasım (15 gün), doğrulama 17–19 Kasım, test 20–22 Kasım.
  - Test RMSE: sabit ortalama 5.13 dB, baseline 4.07 dB (a = −15.8 dBFS, n = 0.87), **MLP 2.38 dB**.
  - Baseline'ın yöne göre hatası büyük: doğuda (60–110°) ~5 dB fazla, güneyde (~155°) ~4 dB az tahmin ediyor. MLP'nin hatası bütün yönlerde ±0.5 dB içinde. MLP bina ve arazi etkisini öğrenmiş.
  - n = 0.87 serbest uzaydaki 2'den çok düşük. Yakındaki uçaklar yüksek açıda kalıyor, dipolün tepe kör noktasına giriyor ve sinyalleri zayıf geliyor. Bu da mesafe eğrisini düzleştiriyor.
  - Sahte konum testi (60 sn pencere, eşik doğrulamada %1 yanlış alarm; testte gerçekleşen: baseline %1.3, MLP %1.1). Yakalama / AUC:

    | Kaydırma | Baseline | MLP |
    |---|---|---|
    | 10 km | 0.05 / 0.54 | 0.31 / 0.77 |
    | 25 km | 0.10 / 0.58 | 0.48 / 0.85 |
    | 50 km | 0.15 / 0.62 | 0.62 / 0.91 |
    | 100 km | 0.24 / 0.78 | 0.80 / 0.96 |

  - int8 LiteRT: 4.792 bayt (float32 tflite 5.840, keras 37.538). RMSE kaybı 0.055 dB. Kategori sütunları normalize edilmeden 0/1 bırakıldı. Normalize edilince kayıp 0.21 dB'ydi.
  - Düşük NIC kontrolü güvenilir değil: test günlerindeki düşük NIC satırlarının %91'i tek bir B6 (İHA) aracına ait. Alarm oranı eğitimden eğitime %50–93 arasında değişti. Raporda genelleme yapılmamalı.
  - Veride görülenler: ~3.7 km'de, batı-güneybatıda, ~1.800 ft irtifada 507 uçaklık bir küme var (havalimanı iniş/kalkış yolu; gerçek veri, tutuldu). 202 satır −49.5 dBFS'de (readsb alt sınırı, filtrelendi). 2 Kasım dosyasında elektrik kesintisinden kalma bir NUL satırı vardı (okuyucu artık bunu temizliyor).
- **Birleşik arayüz (23.11.2026).** tar1090 ve `canli_dalga/` yerine tek sayfa (port 8080).
  - Sunucu: aiohttp, WebSocket yayını, `ModYoneticisi` (adım adım geçiş, hata olursa readsb'yi geri başlatıp uçak moduna döner, 3 dk tarayıcısız kalırsa otomatik dönüş), `UcakTakip` (5 sn'de bir ölçüm, 60 sn pencere, eğitimdeki değerlendirmeyle aynı z-skoru).
  - Model Pi'de `model/dagitim/` paketinden çalışır: LiteRT int8 varsa o, yoksa aynı ağın numpy karşılığı (keras ile fark < 3e-6).
  - 433 MHz: rtl_sdr örnekleri hem rtl_433'e (stdin, `-r cu8:-`) hem zarf/patlama yakalamaya gider; tek alıcı iki işi birden yapar.
  - Patlama yakalama ilk denemede gürültü tepelerini sinyal sanıyordu. 100 µs kayan ortalama ve 0,3 ms alt sınırla düzeldi.
  - Harita: CARTO karoları artık API anahtarı istiyor. OpenStreetMap karoları kullanılıyor, koyu temada CSS filtresiyle karartılıyor.
  - Kayıt tekrarında sahte konum testi: 37 km'deki uçak 50 km uzağa kaydırıldı. Model 30 sn'de (karar için gereken en kısa süre) yakaladı, |z| = 7,6. Formül |z| = 2,5'te kaldı, yakalayamadı.
  - Veride aynı anda görünen uçak sayısı az (ortalama ~1–5); sunumda bu normal.
- Pi'ye Ethernet ile bağlanırken ICS servisinin kapalı olduğu görüldü.

### Hafta 9 (30 Kasım – 6 Aralık): Pi'de arayüz, okulda test
- **Veri toplama bitti.** Oturum 1: 2–22 Kasım (21 gün). `rf-logger` durduruldu; `rf-uploader.timer` hâlâ açık (kalan günleri yükler). Pi okula taşındı.
- Arayüz Pi'ye kuruldu (`rf-arayuz`, port 8080). Model Pi'de **LiteRT int8** ile çalışıyor, uçak başına çıkarım **~0,15 ms**. sudoers kuralı eklendi (readsb start/stop, rf-arayuz restart). Bilgisayarın SSH anahtarı Pi'ye eklendi.
- Okulda (bina içi) ölçüm: dakikada ~650 mesaj (balkonda ~2.245), gürültü −42 dBFS, son 15 dk en uzak konum 95 km. Uçakların az ve çoğunlukla yakında görünmesinin nedeni bina zayıflatması; kazanç zaten 49,6 dB. Konum bildirmeyen ama duyulan uçaklar artık listede "Konumu bilinmeyen" bölümünde.
- Arayüz değişiklikleri (kullanıcı isteği):
  - Kimlik gizleme kalktı. Çağrı adı, ICAO adresi, squawk, havayolu (çağrı adından), kayıt ülkesi (ICAO adresinden), irtifalar, IAS/TAS/Mach, burun yönü, seçili irtifa/rota, QNH, rüzgâr, dış sıcaklık, NIC/NACp/SIL ve mesaj sayısı canlı gösteriliyor; hiçbiri kaydedilmiyor.
  - readsb'de uçak veritabanı yok, bu yüzden tescil ve tip boş gelir.
  - Her uçağa kimliğinden türetilen, ekranda çakışmayan canlı bir renk veriliyor. Uçaklar koyu kontur ve gölgeyle haritadan ayrılıyor. Önceki açık mavi ve gri tonlar harita üstünde seçilmiyordu.
  - Uçağın şekli kategorisine göre değişiyor: jet, geniş gövde, bölgesel jet, pervaneli, yüksek performans, helikopter, planör, balon, İHA, yer aracı.
  - Durum renkten ayrıldı: şüpheli uçağa kırmızı nabız halkası ve kırmızı etiket; etikette durum noktası.
- **433 MHz modu Pi'de denendi (01.12.2026).** rtl_sdr → rtl_433 (stdin) borusu çalışıyor ("Test mode active. Reading samples from file: <stdin>"). Dalga ekranı araba anahtarı paketini yakaladı (364 ms, 243 darbe, −14,9 dBFS), ama rtl_433 çözmedi. Doğrudan rtl_433 ve `-A` analiz modu testlerinde de paket görünmedi; o sürelerde anahtara basılıp basılmadığı kesinleşmedi. Kullanıcı isteğiyle ek test yapılmadı. Olası neden: anahtarın protokolü rtl_433'te yok (çoğu araba anahtarı rolling code). İleride: çözülemeyen paketler için "Tanınmayan verici" kartı (modülasyon/darbe süresi, kod yok).
  - Düzeltmeler: rtl_433 `stdbuf -oL` ile satır tamponlu (boruda paketler gecikmesin), `-F log:/dev/stderr` ile mesajları servis günlüğünde, çözülen paketlerin yalnızca model adı günlükte. Servis kapanırken readsb başlatma isteği en fazla 3 sn beklenir (systemd sıralaması yüzünden 30 sn kilitleniyordu). Pi bu durumda IPv4 almıyor, ama IPv6 yerel adresiyle (`fe80::...%<arayüz>`) erişilebiliyor.
- **Sunum için 24 saatlik ham uçak kaydı hazırlandı (01.12.2026, kullanıcı kararı).** Ekranın canlıdaki gibi (çağrı adı, ICAO, squawk dahil) oynatılabilmesi için readsb'nin `aircraft.json` çıktısı her güncellemede, `stats.json` dakikada bir saklanır. Bu, "gerçek kimlik kaydedilmez" kuralına bilinçli bir istisnadır: dosyalar yalnızca Pi'de (`~/rfgozcu/ham/`, `data/` dışında, yukle.py dokunmaz), Drive'a ve repoya gitmez, sunumdan sonra silinir. Kayıt evde balkonda yapılacak (oturum 2), kayıt boyunca mod geçişi yok, kazanç 49,6 dB, kısa çubuklar.
  - `kaydedici/ham_kayit.py` + `rf-hamkayit.service`: saatlik `YYYY-AA-GGTHH.jsonl.gz`, 30 sn'de bir gzip parçası eklenir. Bitiş zamanı `ham/BITIS`'te; Pi yeniden başlarsa aynı bitişe kadar sürer. Tahmini boyut ~300–400 MB/gün.
  - Arayüz: `--kaynak ham` (varsayılan klasör `~/rfgozcu/ham`). Saatlik dosyalar satır satır okunur, yalnızca gösterilen görüntü çözülür; varsayılan başlangıç en büyük (en kalabalık) saat. İstasyon olarak `ayar.yaml` yerine önce `config.yaml` (balkon) kullanılır. `rf-hamkayit` açıkken arayüz mod geçişinde veri toplama uyarısını gösterir.
  - Bilgisayarda sahte readsb çıktısıyla denendi (kayıt, saat geçişi, başa sarma, websocket).
  - **Kayıt başladı: 01.12.2026 20:07 UTC, bitiş 02.12.2026 20:07 UTC.** Pi balkonda, kısa çubuklar (kullanıcı onayladı); başlarken gece trafiği nedeniyle ~170–350 mesaj/dk. Servis kurulumu sudo şifresi istediği için `setsid nohup` ile başlatıldı, yeniden başlatmaya karşı crontab'da `@reboot` satırı var (kayıt bitince silinecek). Arayüz kaydın sürdüğünü dosyalardan anlıyor (`ham_kayit_suruyor`). Sonraki adımlar `SUNUM.md`'de.
  - **Kayıt bitti (02.12.2026 20:07 UTC):** 86.401 anlık görüntü, 25 saatlik dosya, toplam 8 MB; tam saatlerin hepsinde 3.600 görüntü, kesinti yok. Saatte 2–29 farklı uçak (gündüz 17–29), aynı anda en çok 8. En kalabalık saatler UTC 11–15. Crontab'daki `@reboot` satırı silindi.
  - **Pi'de tekrar denemesi (03.12.2026):** 8081 portunda simüle donanımla açıldı, canlı arayüze dokunulmadı. Ekran canlıdaki gibi; 63 km'deki uçakta 50 km sahte konum 31 sn'de yakalandı (model |z| = 9,1, formül 3,4). Menzilden çıkmakta olan bir uçakta konum donduğu için ölçüm birikmedi; sunumda "doğrulandı" durumundaki uçak seçilmeli.
  - **Kayıt tekrarına zaman seçici eklendi (03.12.2026):** harita kartında 10 dk'lık yoğunluk çubuğu, gün/saat (Türkiye saati), "En kalabalık ana git"; `GET/POST /api/tekrar`. Atlanınca önceki 60 sn hızlıca işlenir (ısınma), ekran ve skorlar hemen dolu gelir. Pi'de denendi: yoğunluk ~14 sn'de hesaplanıyor, en kalabalık an 2 Aralık 18:17 (ortalama 5,1 uçak); atlandığı anda 7 uçaktan 6'sı "doğrulandı". CSV tekrarında da çalışıyor (ısınma yok, satırlar zaten 60 sn geriden okunuyor).

## 5. Bilinen tuzaklar

- **`usb_claim_interface error -6`:** Alıcıyı başka bir program tutuyor. `sudo systemctl stop readsb; pkill rtl_fm; pkill rtl_sdr` ile serbest bırakılır. Veri toplama sırasında readsb durdurulmaz.
- **`ssh ... | ffplay` ve `scp` komutları bilgisayarda çalışır.** Pi'nin içinde çalıştırılınca "command not found" ya da satır devamı (`>`) beklemesi olur.
- **`rtl_test -t` çıktısındaki "No E4000 tuner found" ve "PLL not locked"** hata değildir.
- **Yükleyici bugünün dosyasını göndermez.** Yalnızca biten günleri sıkıştırıp yükler; bugünkü veri Türkiye saatiyle ertesi gece 03:30'da gider.
- **`drive.file` kapsamı:** rclone yalnızca kendi oluşturduğu klasörleri görür. Klasörler `rclone mkdir` ile açılır; Drive arayüzünden elle açılan klasörü rclone göremez.
- **İzin yenileme:** `rclone config reconnect gdrive:` → "replace token?" `y` → tarayıcı sorusuna `n` → çıkan `rclone authorize ...` satırı bilgisayarda çalıştırılır → kod Pi'ye yapıştırılır → Shared Drive `n`. Yenileme veri toplamayı bölmez; izin dolarsa yalnızca yükleme bekler, veri Pi'de kalır.
- **`rfgozcu.local` çözülmezse** IP ile bağlanılır (`hostname -I`). Windows İnternet Bağlantı Paylaşımı ile doğrudan Ethernet'te Pi `192.168.137.x` alır.
- **Windows'ta Python:** `python` Microsoft Store'u açabilir; `py` kullanılır.
- **Arayüzde mod geçişi "sudo izni eksik" derse:** `rf-arayuz` servisi readsb'yi `sudo -n /usr/bin/systemctl stop|start readsb` ile yönetir. Bunun için Pi'de bir kez `/etc/sudoers.d/rf-arayuz` kuralı eklenir (komut `arayuz/README.md`'de ve onay penceresinde). İzin yokken geçiş denenmez; readsb'ye dokunulmaz.
- **Arayüzde uçak listesi boşsa:** Liste nedenini yazar: "readsb'den veri gelmiyor", "N uçağın sinyali alınıyor ama konum yok" ya da "menzilde uçak yok". Karşılaştırma için `http://<pi>/tar1090` adresine bakılır.
- **Pi Ethernet'te bulunamıyorsa:** Windows'ta "Internet Bağlantısı Paylaşımı" (SharedAccess) servisi durmuş olabilir. Yönetici PowerShell'de `Start-Service SharedAccess` çalıştırılır, kablo çıkarılıp takılır.
- **TensorFlow 2.21 + Keras 3'te LiteRT dönüşümü** `from_concrete_functions` ile `READ_VARIABLE` hatası veriyor. `donustur.py` önce `model.export(...)` ile SavedModel üretir, dönüşümü oradan yapar.
- **RTL-SDR en yüksek kazancı 49.6 dB'dir;** geçerli değerler `rtl_test` çıktısındaki listeden seçilir.
- Yakından geçen uçaklarda doyma olup olmadığı arada bir kontrol edilmeli: `jq '.total.local.strong_signals' /run/readsb/stats.json`.

## 6. Dosyalar

Bilgisayarda (`C:\Users\ataka\Desktop\rfgozcu`):

| Dosya | Ne |
|---|---|
| `canli_dalga/canli_dalga.py`, `index.html` | Canlı sinyal sunucusu ve sayfası |
| `kaydedici/` | `kaydedici.py`, `yukle.py`, `config.example.yaml`, üç systemd birimi |
| `dalga.py` | Ham IQ kaydından statik dalga grafiği (prototip) |
| `spektrum.py` | `rtl_power` CSV'sinden spektrum + şelale (prototip) |
| `.gitignore` | Gizli dosyalar, veri, imajlar, Python artıkları |

Raporlar ve görseller: `Project Progress Report.docx` (PPR1), `PPR_2_GROUP_9.docx`, `PPR_3_GROUP_9.docx`, `connection_diagram.png`, `flow_diagram.png`, `PPR3_Gantt_Chart.png`.

Not: Sohbetin başında hazırlanan "RF Gözcü — Proje Yol Haritası" tasarım tuvali 12 haftalık ilk plandır; Firebase, gemi modu ve A/B/C rol ayrımı gibi sonradan değişen kısımlar içerir. Güncel plan bu dosya ve `CLAUDE.md`'dir.

## 7. Raporlarda kullanılan kaynaklar

[1] J. Sun, *The 1090 Megahertz Riddle*, TU Delft, 2021 · [2] Warden & Situnayake, *TinyML*, O'Reilly, 2020 · [3] readsb (wiedehopf) · [4] rtl_433 · [5] Google AI Edge, LiteRT · [6] tar1090 · [7] RTL-SDR Blog V3 quick start guide · [8] Raspberry Pi OS · [9] rclone Google Drive belgeleri · [10] aiohttp · [11] Osmocom rtl-sdr · [12] AIN, "GPS spoofing incidents increase in Middle East", 8 Kasım 2023.
