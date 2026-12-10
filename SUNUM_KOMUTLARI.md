# Sunum: hangi sunucu, hangi komut

Bütün komutlar **bilgisayarda (PowerShell)** çalışır. `ssh` ile Pi'ye bağlanır, Pi'nin içinde ayrıca bir şey yazmana gerek yoktur.

## Hangisini seçeyim?

| Durum | Sunucu | Adres | Şifre |
|---|---|---|---|
| Sadece uçak kaydı gösterilecek (en kolayı) | A: Pi, kayıt tekrarı, simüle donanım | `http://rfgozcu.local:8081` | Gerekmez |
| Kayıt + 433 MHz + spektrum canlı gösterilecek | B: Pi, kayıt tekrarı, gerçek donanım | `http://rfgozcu.local:8080` | `sudo` şifresini sen girersin |
| Pi çalışmazsa | C: Bilgisayar, 21 günlük CSV tekrarı | `http://127.0.0.1:8080` | Gerekmez |

Normal canlı arayüz (`rf-arayuz` servisi, port 8080) Pi'de zaten kendiliğinden çalışır; kayıt göstermez, anlık uçakları gösterir.

---

## A. Pi: kayıt tekrarı, port 8081 (önerilen)

24 saatlik ham uçak kaydını (çağrı adlı) oynatır. Donanım simüle olduğu için readsb'ye ve alıcıya dokunmaz, canlı arayüzü bozmaz. 433 MHz ve spektrum modları **çalışmaz**.

Başlat:

```powershell
ssh rfgozcu@rfgozcu.local "tmux kill-session -t sunum8081 2>/dev/null; tmux new -d -s sunum8081 '~/rfgozcu/venv/bin/python ~/rfgozcu/arayuz/sunucu.py --kaynak ham --donanim simule --port 8081'"
```

Çalışıyor mu kontrol:

```powershell
ssh rfgozcu@rfgozcu.local "tmux ls"
```

Tarayıcıda `http://rfgozcu.local:8081` aç. Belirli bir saatten başlatmak için komutun sonuna `--saat 14.5` ekle (UTC).

Durdur:

```powershell
ssh rfgozcu@rfgozcu.local "tmux kill-session -t sunum8081"
```

---

## B. Pi: kayıt tekrarı + gerçek donanım, port 8080

433 MHz ve spektrum da canlı gösterilecekse. Önce normal arayüz servisi durdurulmalı (aynı port).

1. Servisi durdur. Pi'de `sudo` şifresi sorar, **şifreyi sen yaz**:

```powershell
ssh -t rfgozcu@rfgozcu.local "sudo systemctl stop rf-arayuz"
```

2. Tekrarı gerçek donanımla başlat:

```powershell
ssh rfgozcu@rfgozcu.local "tmux kill-session -t sunum 2>/dev/null; tmux new -d -s sunum '~/rfgozcu/venv/bin/python ~/rfgozcu/arayuz/sunucu.py --kaynak ham'"
```

3. Tarayıcıda `http://rfgozcu.local:8080` aç. Günlükte `kaynak: tekrar | donanım: gercek | istasyon: tamam` olmalı:

```powershell
ssh rfgozcu@rfgozcu.local "tmux capture-pane -t sunum -p | tail -n 5"
```

Sunum bitince, normal arayüze dön:

```powershell
ssh rfgozcu@rfgozcu.local "tmux kill-session -t sunum"
```

```powershell
ssh -t rfgozcu@rfgozcu.local "sudo systemctl start rf-arayuz"
```

---

## C. Bilgisayar: yedek plan

Pi çalışmazsa. 21 günlük CSV verisini oynatır (kimlikler hash'li, çağrı adı yok), donanım simüle.

```powershell
cd C:\Users\ataka\Desktop\rfgozcu
.\.venv\Scripts\python arayuz\sunucu.py --kaynak tekrar --veri logs --donanim simule
```

Tarayıcıda `http://127.0.0.1:8080` aç. İstasyon bilgisini `model\istasyon.yaml` dosyasından bulamazsa `--istasyon model\istasyon.yaml` ekle. Durdurmak için `Ctrl+C`.

Not: zaman seçici kartı (gün/saat, yoğunluk çubuğu) en son commit'te eklendi. Ana klasörde yoksa bu daldaki (`claude/dazzling-nash-752a7a`) kodu kullan.

---

## D. Pi: kayıt tekrarsız, düz canlı anten verisi

Normal arayüz `rf-arayuz` servisidir (port 8080, `--kaynak canli`, gerçek donanım). Pi açılınca kendiliğinden başlar, ayrı bir komut gerekmez. Adres: `http://rfgozcu.local:8080`.

Çalışıyor mu bak:

```powershell
ssh rfgozcu@rfgozcu.local "systemctl is-active rf-arayuz"
```

Çıktı `active` ise doğrudan tarayıcıdan aç. Değilse (ya da B'den dönüyorsan) önce varsa tekrar oturumunu kapat, sonra servisi başlat. Şifreyi sen yaz:

```powershell
ssh rfgozcu@rfgozcu.local "tmux kill-session -t sunum 2>/dev/null"
```

```powershell
ssh -t rfgozcu@rfgozcu.local "sudo systemctl start rf-arayuz"
```

Yalnızca yeniden başlatmak gerekiyorsa şifre istemez:

```powershell
ssh rfgozcu@rfgozcu.local "sudo -n /usr/bin/systemctl restart rf-arayuz"
```

Kaynağın canlı olduğunu doğrula (`"kaynak": "canli"`, `"donanim": "gercek"` görünmeli):

```powershell
curl.exe -s http://rfgozcu.local:8080/api/durum
```

Not: Okulda canlı uçak skorları anlamlı değildir (model balkonu öğrendi). Düz canlı veriyi uçak haritası, 433 MHz ve spektrum için kullan; skor için A veya B.

---

## Sunumdan önce

- Ayarlar (dişli) → **"İstasyon konumunu bulanıklaştır"** kutusunu işaretle (kayıt evde yapıldı, harita evi gösterir).
- Haritanın sol üstündeki karttan **Zamanı seç → En kalabalık ana git**.
- Sahte konum denemesi için listede **"doğrulandı"** yazan, menzilin içine doğru uçan, 30–80 km uzaktaki bir uçak seç.
- Ham kayıt sunumdan sonra silinir (silmeyi sen onaylarsın; adımlar `SUNUM.md` bölüm 5).
