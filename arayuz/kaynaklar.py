"""Uçak verisi kaynakları.

CanliKaynak : Pi'de readsb'nin /run/readsb/aircraft.json dosyası.
TekrarKaynak: Kaydedicinin günlük CSV dosyasını gerçek zamanlı yeniden oynatır
              (Pi'siz deneme ve sunum için). Kimlikler zaten tuzlu hash'tir.
"""
import csv
import gzip
import io
import json
import time
from datetime import datetime, timezone
from pathlib import Path

from skor import oz


def _f(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


# tar1090'daki gibi ayrıntı panelinde gösterilen alanlar (yalnızca canlı gösterilir, kaydedilmez)
DETAY_ALANLARI = ("squawk", "emergency", "r", "t", "desc", "ownOp", "year", "ias", "tas", "mach",
                  "true_heading", "mag_heading", "geom_rate", "nav_altitude_mcp", "nav_altitude_fms",
                  "nav_heading", "nav_qnh", "oat", "tat", "ws", "wd", "nac_p", "nac_v", "sil", "sil_type",
                  "gva", "sda", "nic_baro", "version", "messages", "seen", "type", "mlat", "tisb", "alert",
                  "spi", "roll", "track_rate")


class TipVeritabani:
    """tar1090'ın kendi uçak veritabanı (html/db-*/): ICAO adresi → tescil, tip kodu, model adı.

    Dosyalar ICAO adresinin ilk karakterlerine göre bölünmüştür (4.js, 40.js ...); bir dosyada
    adres yoksa "children" listesi bir alt dosyayı gösterir (tar1090'daki arama ile aynı).
    Dosyalar gzip'li olabilir. Yüklenen dosyalar bellekte tutulur; hiçbir şey diske yazılmaz.
    """

    def __init__(self, kok="/usr/local/share/tar1090/html"):
        klasorler = sorted(Path(kok).glob("db-*"), key=lambda p: p.stat().st_mtime) if Path(kok).exists() else []
        self.klasor = klasorler[-1] if klasorler else None
        self.dosyalar = {}
        self.sonuc = {}

    def _dosya(self, ad):
        if ad not in self.dosyalar:
            try:
                ham = (self.klasor / f"{ad}.js").read_bytes()
                if ham[:2] == b"\x1f\x8b":
                    ham = gzip.decompress(ham)
                self.dosyalar[ad] = json.loads(ham)
            except (OSError, ValueError):
                self.dosyalar[ad] = {}
        return self.dosyalar[ad]

    def bul(self, hex_):
        if not self.klasor:
            return None
        icao = hex_.upper().lstrip("~")
        if icao in self.sonuc:
            return self.sonuc[icao]
        bulunan = None
        for duzey in range(1, len(icao)):
            anahtar, kalan = icao[:duzey], icao[duzey:]
            veri = self._dosya(anahtar)
            if kalan in veri:
                k = veri[kalan]
                bulunan = {"r": k[0] or None, "t": k[1] or None,
                           "askeri": bool(int(k[2] or "0", 16) & 1) if len(k) > 2 and k[2] else False,
                           "desc": k[3] if len(k) > 3 else None}
                break
            if icao[:duzey + 1] not in (veri.get("children") or []):
                break
        self.sonuc[icao] = bulunan
        return bulunan


class CanliKaynak:
    ad = "canli"

    def __init__(self, yol="/run/readsb/aircraft.json"):
        self.yol = Path(yol)
        self.db = TipVeritabani()

    def oku(self):
        try:
            v = json.loads(self.yol.read_text())
            simdi = float(v["now"])
        except (OSError, ValueError, KeyError):
            return time.time(), [], False
        liste = []
        for u in v.get("aircraft", []):
            if u.get("seen", 99) > 60 or "hex" not in u:
                continue
            alt = u.get("alt_baro")
            detay = {k: u[k] for k in DETAY_ALANLARI if k in u}
            kayit = self.db.bul(u["hex"])
            if kayit:                               # readsb'de veritabanı yok; tar1090'ınkini kullan
                for k, v in kayit.items():
                    if v and not detay.get(k):
                        detay[k] = v
            liste.append({
                "hex": u["hex"], "cagri": u.get("flight", ""), "lat": u.get("lat"), "lon": u.get("lon"),
                "alt_baro": None if alt == "ground" else alt, "alt_geom": u.get("alt_geom"),
                "yerde": alt == "ground", "gs": u.get("gs"), "track": u.get("track"),
                "baro_rate": u.get("baro_rate", u.get("geom_rate")), "rssi": u.get("rssi"),
                "category": u.get("category", ""), "seen_pos": u.get("seen_pos", 99), "nic": u.get("nic"),
                "detay": detay,
            })
        return simdi, liste, time.time() - simdi < 10

    def mesaj_sayisi(self):
        return None


class TekrarKaynak:
    """Bir günün kaydını, saatini şimdiye kaydırarak oynatır. Gün bitince başa sarar."""
    ad = "tekrar"

    def __init__(self, klasor, gun=None, baslangic_saat=None, hiz=1.0):
        dosyalar = sorted(Path(klasor).glob("*.csv.gz"))
        if not dosyalar:
            raise FileNotFoundError(f"{klasor} içinde .csv.gz yok")
        dosya = next((d for d in dosyalar if d.name.startswith(gun)), None) if gun else dosyalar[-1]
        if dosya is None:
            raise FileNotFoundError(f"{gun} günü bulunamadı")
        self.gun = dosya.name[:10]
        metin = gzip.open(dosya).read().replace(b"\x00", b"").decode("utf-8", "replace")
        satirlar = []
        for r in csv.DictReader(io.StringIO(metin)):
            try:
                if r["oturum"] != "1" or r["yerde"] == "1" or not r["enlem"]:
                    continue
                t = datetime.fromisoformat(r["zaman_utc"].strip().replace("Z", "+00:00")).timestamp()
            except (KeyError, ValueError):
                continue
            satirlar.append((t, r))
        satirlar.sort(key=lambda x: x[0])
        self.satirlar = satirlar
        self.t0, self.t1 = satirlar[0][0], satirlar[-1][0]
        if baslangic_saat is None:                  # en çok farklı uçağın görüldüğü saatten başla
            saatler = {}
            for t, r in satirlar:
                saatler.setdefault(int((t - self.t0) // 3600), set()).add(r["ucak_id"])
            en_iyi = max(saatler, key=lambda h: len(saatler[h]))
            baslangic = self.t0 + en_iyi * 3600
        else:
            gun0 = datetime.fromisoformat(self.gun + "T00:00:00+00:00").timestamp()
            baslangic = gun0 + baslangic_saat * 3600
        self.hiz = hiz
        self._sar(baslangic)

    def _sar(self, oynatma_t):
        self.duvar0, self.oynatma0 = time.time(), oynatma_t
        self.i = next((k for k, (t, _) in enumerate(self.satirlar) if t >= oynatma_t - 60), 0)
        self.son = {}

    def oynatma_zamani(self):
        return self.oynatma0 + (time.time() - self.duvar0) * self.hiz

    def oku(self):
        tp = self.oynatma_zamani()
        if tp > self.t1:
            self._sar(self.t0)
            tp = self.oynatma_zamani()
        while self.i < len(self.satirlar) and self.satirlar[self.i][0] <= tp:
            t, r = self.satirlar[self.i]
            self.son[r["ucak_id"]] = (t, r)
            self.i += 1
        liste = []
        for uid, (t, r) in list(self.son.items()):
            dt = tp - t
            if dt > 30:
                del self.son[uid]
                continue
            lat, lon = _f(r["enlem"]), _f(r["boylam"])
            gs, trk = _f(r["hiz_kt"]), _f(r["yon_deg"])
            if gs and trk is not None and dt > 0:          # satırlar arası konumu tahmin et
                e2, b2 = oz.kaydir(lat, lon, min(dt, 10) * gs * 1.852 / 3600, trk)
                lat, lon = float(e2), float(b2)
            liste.append({
                "hex": uid, "cagri": "", "lat": lat, "lon": lon,
                "alt_baro": _f(r["irtifa_baro_ft"]), "alt_geom": _f(r["irtifa_geo_ft"]), "yerde": False,
                "gs": gs, "track": trk, "baro_rate": _f(r["dikey_hiz_fpm"]), "rssi": _f(r["rssi_dbfs"]),
                "category": r["kategori"], "seen_pos": dt, "nic": _f(r["nic"]),
                "gizli": True,                      # kimlik tuzlu hash; gerçek ICAO yok
                "detay": {"nac_p": _f(r["nac_p"]), "messages": _f(r["mesaj"]), "seen": round(dt, 1)},
            })
        return time.time(), liste, True

    def bilgi(self):
        return {"gun": self.gun,
                "saat_utc": datetime.fromtimestamp(self.oynatma_zamani(), timezone.utc).strftime("%H:%M:%S")}
