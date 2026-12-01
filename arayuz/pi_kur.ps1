# RF Gözcü: birleşik arayüzü Pi'ye kurar / günceller.
#
# Ne yapar:
#   1. model/ozellikler.py ve model/dagitim/ (int8 model) -> ~/rfgozcu/model/
#   2. arayuz/*.py, arayuz/static/, rf-arayuz.service     -> ~/rfgozcu/arayuz/
#   3. LiteRT çalıştırıcısını venv'e kurmayı dener (yalnızca hazır paket; derleme yapmaz).
#      Kurulamazsa arayüz aynı modeli numpy ile çalıştırır.
#   4. rf-arayuz servisini kurar ve başlatır (port 8080). Servis UÇAK modunda açılır;
#      readsb'ye dokunmaz, veri toplama sürer.
#
# readsb'yi durdurmaz, kazanca ve ~/rfgozcu/data/ klasörüne dokunmaz.
#
# Kullanım (proje klasöründe):
#   powershell -ExecutionPolicy Bypass -File arayuz\pi_kur.ps1
#   powershell -ExecutionPolicy Bypass -File arayuz\pi_kur.ps1 -Pi "rfgozcu@192.168.137.50"

param([string]$Pi = "rfgozcu@rfgozcu.local")
$ErrorActionPreference = "Stop"
$Proje = Split-Path -Parent $PSScriptRoot
$Kullanici, $Adres = $Pi -split "@", 2
$ScpPi = if ($Adres -match ":") { "$Kullanici@[$Adres]" } else { $Pi }

function Adim($metin) { Write-Host "`n== $metin" -ForegroundColor Cyan }
function Kontrol($ne) { if ($LASTEXITCODE -ne 0) { throw "$ne başarısız (kod $LASTEXITCODE)" } }

Adim "1/5 Bağlantı ve ön kontroller"
ssh $Pi "mkdir -p ~/rfgozcu/model/dagitim ~/rfgozcu/arayuz/static && ~/rfgozcu/venv/bin/python -c 'import aiohttp, numpy, yaml' && echo 'venv tamam' && (command -v rtl_433 >/dev/null && echo 'rtl_433 var' || echo 'UYARI: rtl_433 bulunamadı') && (sudo -n true 2>/dev/null && echo 'sudo şifresiz' || echo 'UYARI: sudo şifre istiyor')"
Kontrol "Ön kontrol"

Adim "2/5 Dosyalar kopyalanıyor"
scp -q "$Proje\model\ozellikler.py" "${ScpPi}:rfgozcu/model/"; Kontrol "scp ozellikler"
scp -q "$Proje\model\dagitim\model.json" "$Proje\model\dagitim\agirliklar.json" "$Proje\model\dagitim\model_int8.tflite" "${ScpPi}:rfgozcu/model/dagitim/"; Kontrol "scp dagitim"
scp -q "$Proje\arayuz\sunucu.py" "$Proje\arayuz\skor.py" "$Proje\arayuz\kaynaklar.py" "$Proje\arayuz\donanim.py" "$Proje\arayuz\rf-arayuz.service" "${ScpPi}:rfgozcu/arayuz/"; Kontrol "scp arayuz"
scp -q "$Proje\arayuz\static\index.html" "$Proje\arayuz\static\stil.css" "$Proje\arayuz\static\uygulama.js" "${ScpPi}:rfgozcu/arayuz/static/"; Kontrol "scp static"

Adim "3/5 LiteRT çalıştırıcısı (isteğe bağlı)"
ssh $Pi "~/rfgozcu/venv/bin/python -c 'import ai_edge_litert' 2>/dev/null && echo 'ai-edge-litert zaten kurulu' || ~/rfgozcu/venv/bin/pip install --quiet --only-binary :all: ai-edge-litert && echo 'ai-edge-litert kuruldu' || echo 'LiteRT kurulamadı; arayüz numpy ile çalışacak'"

Adim "4/5 readsb'yi durdurup başlatma izni"
Write-Host "Arayüz mod değiştirirken 'sudo -n systemctl stop/start readsb' çalıştırır."
Write-Host "Yukarıda 'sudo şifre istiyor' uyarısı çıktıysa Pi'de şu satırı bir kez çalıştırın:"
Write-Host "  echo 'rfgozcu ALL=(root) NOPASSWD: /usr/bin/systemctl start readsb, /usr/bin/systemctl stop readsb, /usr/bin/systemctl restart rf-arayuz' | sudo tee /etc/sudoers.d/rf-arayuz && sudo chmod 440 /etc/sudoers.d/rf-arayuz && sudo visudo -cf /etc/sudoers.d/rf-arayuz" -ForegroundColor Yellow

Adim "5/5 Servis kuruluyor (port 8080, uçak modunda açılır)"
Write-Host "Not: elle başlatılmış eski canli_dalga.py 8080'i tutuyorsa önce onu kapatın (Ctrl+C)."
ssh -t $Pi "sudo cp ~/rfgozcu/arayuz/rf-arayuz.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable rf-arayuz && sudo systemctl restart rf-arayuz && sleep 4 && systemctl is-active rf-arayuz && systemctl is-active readsb && journalctl -u rf-arayuz -n 5 --no-pager"
Kontrol "Servis kurulumu"

$host_ = if ($Adres -match ":") { "[$Adres]" } else { $Adres }
Write-Host "`nTamam. Tarayıcıda açın: http://${host_}:8080" -ForegroundColor Green
