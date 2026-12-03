# Sunum hazırlığı ve sunum günü adımları

Bu dosya, sunumu hazırlayacak ya da sunum günü yardım edecek bir agent (ya da ekip üyesi) içindir.
Kurallar için `CLAUDE.md`, geçmiş için `ILERLEME.md`.

## 1. Şu anki durum: 24 saatlik ham uçak kaydı

| | |
|---|---|
| Başlangıç | 01.12.2026 20:07 UTC (23:07 Türkiye) |
| Bitiş | 02.12.2026 20:07 UTC (23:07 Türkiye), `~/rfgozcu/ham/BITIS` dosyasında |
| Yer | Ev, 2. kat balkon; anten dikey, kısa çubuklar (~6,9 cm); kazanç 49,6 dB (oturum 2) |
| Script | `~/rfgozcu/kaydedici/ham_kayit.py --sure-saat 24` |
| Çıktı | `~/rfgozcu/ham/YYYY-AA-GGTHH.jsonl.gz` (saatlik), `olaylar.log`, `cikti.log`, `BITIS` |

- Kayıt **systemd servisi değil**: kurulum `sudo` şifresi istediği için `setsid nohup` ile arka planda başlatıldı.
  Pi yeniden başlarsa diye kullanıcının crontab'ında bir `@reboot` satırı var. Script `BITIS` dosyasına bakar
  ve aynı bitiş saatine kadar devam eder, süre dolmuşsa hemen çıkar. `kaydedici/rf-hamkayit.service` dosyası
  repoda duruyor ama Pi'ye kurulmadı.
- Dosyalar **gerçek çağrı adı, ICAO adresi ve squawk içerir**. Bu, "gerçek kimlik kaydedilmez" kuralına
  kullanıcının bilerek koyduğu tek istisnadır (01.12.2026). Dosyalar **Pi dışına çıkmaz**: bilgisayara `scp` ile
  alınmaz, Drive'a yüklenmez, repoya girmez (`.gitignore` kapsıyor), rapora ya da ekran görüntüsüne çağrı adı
  girmez. Sunumdan sonra silinir (bkz. bölüm 5).
- Arayüz (`rf-arayuz`, port 8080) canlı modda çalışmaya devam ediyor. Kayıt sürerken mod değiştirilmek istenirse
  "veri toplanıyor" uyarısını gösterir (`ham_kayit_suruyor()` kontrolü).

### Kayıt sürerken yapılmayacaklar
- Arayüzde **mod geçişi yapılmaz** (readsb durur, kayıtta boşluk olur).
- readsb durdurulmaz, kazanç (`readsb-gain`) değiştirilmez, anten ve konum değişmez, `apt upgrade` yapılmaz.
- Pi kapatılmaz, yeniden başlatılmaz.

### Kontrol komutları (Pi'de; `ssh rfgozcu@rfgozcu.local`)
```bash
pgrep -af "python ham_kayit"            # süreç çalışıyor mu
cat ~/rfgozcu/ham/olaylar.log           # başladı / kesinti uyarısı / bitti
ls -lh ~/rfgozcu/ham                    # saatlik dosyalar büyüyor mu
jq .last1min.messages /run/readsb/stats.json   # alıcı mesaj alıyor mu
```
`olaylar.log` içinde "aircraft.json 30 sn'dir güncellenmiyor" uyarısı varsa readsb durmuş demektir; kullanıcıya haber verilir.

## 2. Kayıt bittikten sonra (02.12.2026 23:07'den sonra)

**Durum (03.12.2026):** Kayıt tamamlandı (86.401 görüntü, 25 dosya, 8 MB, kesinti yok). Üç madde de yapıldı. Pi'de deneme tekrarı (03.12.2026) sorunsuz çalıştı: varsayılan başlangıç 16:00 UTC (en büyük dosya), istasyon `config.yaml`, LiteRT int8 ~0,1 ms/uçak. Çağrı adı, havayolu ve tip görünüyor. 50 km sahte konum 27–31 sn'de yakalandı (model |z| = 9,1–9,6; formül 3,4–3,6).

1. Bittiğini doğrula: `olaylar.log` son satırı "ham kayıt bitti (N anlık görüntü)" olmalı; `pgrep` boş dönmeli.
   N yaklaşık 86.000 olmalı (saniyede bir). Saatlik dosya sayısı 25 civarı olmalı.
2. Crontab satırını kaldır (Pi her açılışta scripti boşuna çalıştırmasın):
   ```bash
   crontab -l | grep -v ham_kayit | crontab -
   crontab -l        # satır gitmiş olmalı
   ```
3. Tekrarı Pi'de, canlı arayüzü bozmadan dene. İkinci bir sunucuyu 8081 portunda, **simüle donanımla** aç.
   Simüle donanım readsb'ye ve alıcıya dokunmaz:
   ```bash
   ~/rfgozcu/venv/bin/python ~/rfgozcu/arayuz/sunucu.py --kaynak ham --donanim simule --port 8081
   ```
   Tarayıcıda `http://rfgozcu.local:8081` adresini aç. Üstte "Kayıt tekrarı" rozeti, çağrı adları ve uçak sayısı
   görünmeli. Bitince `Ctrl+C`. En kalabalık saatler `ls -lS ~/rfgozcu/ham | head` ile görülebilir
   (en büyük dosya = en çok uçak); başka bir saatten başlatmak için `--saat 14.5` (UTC) kullanılır.

## 3. Sunum günü (okulda)

Pi okula götürülür. **Kayıt balkonda yapıldığı için tekrardaki skorlar doğrudur**: `--kaynak ham` iken arayüz
istasyon olarak `ayar.yaml` dosyasındaki okul konumunu değil, `kaydedici/config.yaml` dosyasındaki balkon
konumunu kullanır. Okulda canlı uçak skorları anlamlı değildir (model balkonu öğrendi), bu yüzden uçak kısmı
kayıttan gösterilir. 433 MHz ve spektrum modları canlıdır.

### Kurulum (sunumdan önce, ~10 dk)
1. Pi'yi aç, bilgisayardan `ssh rfgozcu@rfgozcu.local` ile bağlan.
2. Normal arayüzü durdur. Bu komut şifre ister, **şifreyi kullanıcı girer** (sudoers yalnızca `restart` izni veriyor):
   ```bash
   sudo systemctl stop rf-arayuz
   ```
3. Arayüzü kayıt tekrarıyla, gerçek donanımla başlat. SSH kopsa da çalışsın diye `tmux` içinde başlatılır
   (Pi'de kurulu):
   ```bash
   tmux new -s sunum
   ~/rfgozcu/venv/bin/python ~/rfgozcu/arayuz/sunucu.py --kaynak ham
   # istenirse belirli bir saatten:  ... --kaynak ham --saat 14.5
   # tmux'tan çıkmadan ayrılmak: Ctrl+B sonra D;  geri dönmek: tmux attach -t sunum
   ```
   Günlükte `kaynak: tekrar | donanım: gercek | istasyon: tamam` görülmeli.
4. Tarayıcıda `http://rfgozcu.local:8080` adresini aç. Haritanın sol üstündeki "Kayıt oynatılıyor" kartında
   **Zamanı seç → En kalabalık ana git** (2 Aralık ~18:20 Türkiye saati, aynı anda ~5–8 uçak). Seçilen andan önceki
   1 dakika hızlıca işlendiği için uçaklar ve skorlar ("doğrulandı") hemen görünür. Başka bir an için yoğunluk
   çubuğuna tıklanır ya da gün/saat seçilip "Git"e basılır (saatler Türkiye saati). Gece saatleri boştur (çubuk alçak).
5. **Projeksiyondan önce:** Ayarlar (dişli simgesi) → "İstasyon konumunu bulanıklaştır" kutusunu işaretle.
   Kayıt evde yapıldı; işaretlenmezse harita evin yerini gösterir.
6. Anten kısa çubuklarda (~6,9 cm) başlar.

### Gösteri akışı
1. **Uçaklar (kayıttan).** Üstte "Kayıt tekrarı · tarih" rozeti var. Harita, uçak listesi, uçak ayrıntıları
   (çağrı adı, irtifa, hız, RSSI) ve her uçağın şüphe skoru canlıymış gibi akar. Bir uçak seçilip
   "ölçülen ve beklenen sinyal" ile |z| değeri anlatılır (eşik 3,03; |z| küçükse normal).
2. **Sahte konum simülasyonu.** Uçak seçerken dikkat: listede **"doğrulandı"** yazan (yani 6/6 kanıtı dolmuş), menzilin içine doğru uçan bir uçak seç. Menzilden çıkan uçağın konumu donar; ölçüm birikmez ve karar hiç çıkmaz (Pi denemesinde 93 km'deki bir uçakta bu oldu). Konumu bilinen, 30–80 km uzaktaki bir uçağı seç → "Sahte konum dene" →
   50 km kayma → "Simülasyonu başlat". Hikâye paneli dört adımı gösterir: sahte konum → modelin beklentisi →
   kanıt birikiyor → karar. Model 30–60 sn içinde eşiği geçer, formül (baseline) genelde geçemez (kayıt
   testinde model |z| = 7,6, formül 2,5). Sahte konum yalnızca yazılımda üretilir, hiçbir RF yayını yapılmaz.
   Sonra "Simülasyonu bitir".
3. **433 MHz cihazlar (canlı).** Antene uzun çubukları (~52 cm) tak → arayüzde "Cihazlar" moduna geç. Hava
   istasyonu ya da sensör varsa çözülür. Araba anahtarına basılırsa dalga ekranı patlamayı yakalar; kod gösterilmez.
4. **Spektrum (canlı).** Örneğin 100 MHz merkez, 2,4 MHz genişlik: FM radyo istasyonları ve şelale.
5. **Uçak moduna dönüş.** Kısa çubukları geri tak (arayüz bunu soruyor) → uçak modu; kayıt tekrarı kaldığı
   zamandan sürer (tekrar saati duvar saatiyle ilerler).

### Sunum bitince
```bash
# sunucuyu Ctrl+C ile durdur, sonra normal arayüzü geri aç (şifreyi kullanıcı girer):
sudo systemctl start rf-arayuz
```

### Yedek plan (Pi çalışmazsa)
Bilgisayarda, 21 günlük CSV verisinin tekrarı (kimlikler hash'li, çağrı adı yok) ve simüle donanım:
```powershell
.\.venv\Scripts\python arayuz\sunucu.py --kaynak tekrar --veri logs --donanim simule
```
Tarayıcıda `http://127.0.0.1:8080` adresini aç. Sahte konum simülasyonu burada da çalışır. Ham kayıt bilgisayara alınmaz.

## 4. Sunumda söylenecek sayılar (ILERLEME.md ve PPR4'ten)
- Veri: oturum 1, 2–22 Kasım 2026, 21 gün, balkon.
- Tahmin hatası (RMSE, test): sabit ortalama 5,13 dB · formül (baseline) 4,07 dB · model (MLP) 2,38 dB.
- %1 yanlış alarmda yakalama (formül → model): 10 km %4,8 → %31,4 · 25 km %10,4 → %47,6 ·
  50 km %15,3 → %61,6 · 100 km %23,9 → %79,6.
- Eşik: |z| > 3,03 (model), 60 sn pencere; testte yanlış alarm %1,1.
- Pi'de LiteRT int8: model < 5 KB, uçak başına ~0,14 ms, int8 kaybı 0,055 dB.
- Tek cümle: "Uçağın bildirdiği konumdan beklenen sinyal gücünü tahmin ediyoruz; ölçülen sinyal bir dakika boyunca
  tutarlı biçimde saparsa uçak şüphelidir. Model normal uçakları iyi tahmin ettiği için ~4 dB'lik sapmayı yakalıyor,
  formülün ~8,6 dB'ye ihtiyacı var."

## 5. Sunumdan sonra
1. Ham kaydı sil. **Silmeyi kullanıcı onaylar** (geri alınamaz):
   ```bash
   rm -r ~/rfgozcu/ham
   ```
2. Pi'de, bilgisayarda ya da Drive'da kaydın başka kopyası olmadığını kontrol et.
3. `ILERLEME.md` dosyasına "ham kayıt silindi (tarih)" yaz. `CLAUDE.md` içindeki istisna notunu "silindi" olarak güncelle.
