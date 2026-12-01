#!/usr/bin/env python3
"""RF Gözcü ham uçak kaydı (sunum için, oturum 2).

readsb'nin aircraft.json dosyasını her güncellendiğinde olduğu gibi saklar
(çağrı adı, ICAO adresi, squawk dahil); stats.json'u dakikada bir ekler.
Arayüz bu kaydı `--kaynak ham` ile canlıymış gibi yeniden oynatır.

DİKKAT: Bu dosyalar gerçek kimlik içerir. Yalnızca Pi'de durur; Drive'a,
repoya ve rapora girmez, sunumdan sonra silinir (kullanıcı kararı, 01.12.2026).
Klasör `data/` dışındadır, bu yüzden yukle.py onlara dokunmaz.

Biçim: her UTC saati için bir dosya, ham/YYYY-AA-GGTHH.jsonl.gz. Her satır
  {"t": <readsb now>, "a": <aircraft.json>}   ya da   {"t": ..., "s": <stats.json>}
SD kartı korumak için satırlar bellekte toplanır, 30 sn'de bir gzip parçası
olarak dosyanın sonuna eklenir.

Süre: ilk çalıştırmada bitiş zamanı ham/BITIS dosyasına yazılır. Pi yeniden
başlarsa (servis etkinse) kayıt aynı bitiş zamanına kadar sürer; süre dolmuşsa
script hemen çıkar.

Çalıştırma:  python ham_kayit.py --sure-saat 24
"""
import argparse
import gzip
import json
import shutil
import signal
import sys
import time
from datetime import datetime, timezone
from pathlib import Path


def zaman():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class HamKayit:
    def __init__(self, a):
        self.klasor = Path(a.klasor).expanduser()
        self.klasor.mkdir(parents=True, exist_ok=True)
        self.aircraft = Path(a.aircraft)
        self.stats = Path(a.stats)
        self.yazma_araligi = a.yazma_araligi_s
        self.tampon = {}               # dosya adı -> satır listesi
        self.son_now = None
        self.son_stats = 0.0
        self.son_veri = time.time()
        self.kesinti = False
        self.sayac = 0
        self.dur = False
        self.olay_log = self.klasor / "olaylar.log"
        bitis_dosyasi = self.klasor / "BITIS"
        if bitis_dosyasi.exists():
            self.bitis = float(bitis_dosyasi.read_text().split()[0])
        else:
            self.bitis = time.time() + a.sure_saat * 3600
            bitis_dosyasi.write_text(f"{self.bitis:.0f} {datetime.fromtimestamp(self.bitis, timezone.utc).isoformat()}\n")

    def olay(self, mesaj):
        satir = f"{zaman()} {mesaj}\n"
        with open(self.olay_log, "a", encoding="utf-8") as f:
            f.write(satir)
        print(satir, end="", flush=True)

    def ekle(self, t, anahtar, veri):
        ad = datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H") + ".jsonl.gz"
        satir = json.dumps({"t": t, anahtar: veri}, ensure_ascii=False, separators=(",", ":"))
        self.tampon.setdefault(ad, []).append(satir)

    def yaz(self):
        for ad, satirlar in self.tampon.items():
            if satirlar:
                with gzip.open(self.klasor / ad, "at", encoding="utf-8", compresslevel=6) as f:
                    f.write("\n".join(satirlar) + "\n")
        self.tampon = {}

    def oku(self, yol):
        try:
            return json.loads(yol.read_text())
        except (OSError, ValueError):
            return None

    def calistir(self):
        if time.time() >= self.bitis:
            print(f"{zaman()} kayıt süresi zaten dolmuş (BITIS); çıkılıyor", flush=True)
            return
        bos = shutil.disk_usage(self.klasor).free / 1e9
        self.olay(f"ham kayıt başladı; bitiş {datetime.fromtimestamp(self.bitis, timezone.utc).isoformat(timespec='minutes')}, "
                  f"boş alan {bos:.1f} GB")
        if bos < 2:
            self.olay("UYARI: diskte 2 GB'tan az boş alan var")
        son_yazma = time.time()
        while not self.dur and time.time() < self.bitis:
            v = self.oku(self.aircraft)
            simdi = time.time()
            if v and v.get("now") != self.son_now:
                self.son_now = v.get("now")
                self.ekle(float(v.get("now", simdi)), "a", v)
                self.sayac += 1
                self.son_veri = simdi
                if self.kesinti:
                    self.olay("aircraft.json yeniden güncelleniyor")
                    self.kesinti = False
            elif simdi - self.son_veri > 30 and not self.kesinti:
                self.olay("UYARI: aircraft.json 30 sn'dir güncellenmiyor (readsb durdu mu?)")
                self.kesinti = True
            if simdi - self.son_stats >= 60:
                s = self.oku(self.stats)
                if s:
                    self.ekle(simdi, "s", s)
                self.son_stats = simdi
            if simdi - son_yazma >= self.yazma_araligi:
                self.yaz()
                son_yazma = simdi
            time.sleep(0.25)
        self.yaz()
        self.olay(f"ham kayıt bitti ({self.sayac} anlık görüntü)")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--sure-saat", type=float, default=24)
    p.add_argument("--klasor", default="~/rfgozcu/ham")
    p.add_argument("--aircraft", default="/run/readsb/aircraft.json")
    p.add_argument("--stats", default="/run/readsb/stats.json")
    p.add_argument("--yazma-araligi-s", type=float, default=30)
    k = HamKayit(p.parse_args())

    def durdur(*_):
        k.dur = True
    signal.signal(signal.SIGTERM, durdur)
    signal.signal(signal.SIGINT, durdur)
    k.calistir()
    return 0


if __name__ == "__main__":
    sys.exit(main())
