"""Uçak verisi kaynakları.

CanliKaynak : Pi'de readsb'nin /run/readsb/aircraft.json dosyası.
TekrarKaynak: Kaydedicinin günlük CSV dosyasını gerçek zamanlı yeniden oynatır
              (Pi'siz deneme ve sunum için). Kimlikler zaten tuzlu hash'tir.
HamTekrarKaynak: kaydedici/ham_kayit.py'nin aircraft.json kaydını oynatır (sunum için;
              gerçek kimlikler içerir, yalnızca Pi'de durur).
"""
import csv
import gzip
import io
import json
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from skor import oz


DILIM_S = 600          # yoğunluk çubuğunun bir dilimi (10 dk)
ISINMA_S = 60          # zamana atlarken önceden işlenen süre (skor penceresi kadar)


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
        return simdi, aircraft_donustur(v, self.db), time.time() - simdi < 10

    def mesaj_sayisi(self):
        return None


def aircraft_donustur(v, db):
    """readsb aircraft.json içeriğini arayüzün uçak listesine çevirir (canlı ve ham tekrar ortak)."""
    liste = []
    for u in v.get("aircraft", []):
        if u.get("seen", 99) > 60 or "hex" not in u:
            continue
        alt = u.get("alt_baro")
        detay = {k: u[k] for k in DETAY_ALANLARI if k in u}
        kayit = db.bul(u["hex"])
        if kayit:                               # readsb'de veritabanı yok; tar1090'ınkini kullan
            for k, d in kayit.items():
                if d and not detay.get(k):
                    detay[k] = d
        liste.append({
            "hex": u["hex"], "cagri": u.get("flight", ""), "lat": u.get("lat"), "lon": u.get("lon"),
            "alt_baro": None if alt == "ground" else alt, "alt_geom": u.get("alt_geom"),
            "yerde": alt == "ground", "gs": u.get("gs"), "track": u.get("track"),
            "baro_rate": u.get("baro_rate", u.get("geom_rate")), "rssi": u.get("rssi"),
            "category": u.get("category", ""), "seen_pos": u.get("seen_pos", 99), "nic": u.get("nic"),
            "detay": detay,
        })
    return liste


class HamTekrarKaynak:
    """kaydedici/ham_kayit.py'nin kaydettiği aircraft.json anlık görüntülerini, saatini şimdiye
    kaydırarak oynatır. Ekran canlıdakiyle aynıdır (çağrı adı, ICAO, squawk dahil).

    Kayıt saatlik .jsonl.gz dosyalarıdır; dosya belleğe alınmaz, satır satır okunur ve yalnızca
    gösterilecek son görüntü JSON olarak çözülür. Kayıt bitince başa sarar. Arayüzden istenen
    zamana atlanabilir (git); atlarken önceki ISINMA_S saniyelik görüntüler saklanır, sunucu
    bunları hızlıca işleyerek skorları hemen doldurur (isinma). Yoğunluk (10 dk'lık dilimlerde
    aynı anda ortalama uçak) arka planda bir kez hesaplanır.
    """
    ad = "tekrar"

    def __init__(self, klasor, gun=None, baslangic_saat=None, hiz=1.0):
        self.dosyalar = sorted(Path(klasor).expanduser().glob("????-??-??T??.jsonl.gz"))
        if not self.dosyalar:
            raise FileNotFoundError(f"{klasor} içinde ham kayıt (.jsonl.gz) yok")
        self.db = TipVeritabani()
        self.hiz = hiz
        self.f = None
        self._isinma = []
        self._yogunluk = None
        self.t0 = self._ilk_t(self.dosyalar[0])
        self.t1 = self._dosya_saati(self.dosyalar[-1]) + 3600     # yoğunluk hesabı kesin değeri bulur
        if baslangic_saat is None:                  # en büyük dosya = en kalabalık saat
            en_iyi = max(self.dosyalar, key=lambda d: d.stat().st_size)
            baslangic = self._dosya_saati(en_iyi) + 30 * 60
        else:
            gun = gun or self.dosyalar[0].name[:10]
            baslangic = datetime.fromisoformat(gun + "T00:00:00+00:00").timestamp() + baslangic_saat * 3600
            if baslangic < self.t0 and self.t0 <= baslangic + 86400 < self.t1:
                baslangic += 86400                  # kayıt o saatten sonra başladıysa ertesi günkü aynı saat
        self.git(baslangic)
        threading.Thread(target=self._yogunluk_hesapla, daemon=True).start()

    @staticmethod
    def _dosya_saati(d):
        return datetime.fromisoformat(d.name[:13] + ":00:00+00:00").timestamp()

    @staticmethod
    def _t(satir):
        # satırlar {"t":<sayı>,... ile başlar; tüm satırı çözmeden zamanı al
        return float(satir[5:satir.index(",", 5)])

    @staticmethod
    def _goruntu_mu(satir):
        return satir.startswith('{"t":') and '"a":' in satir[:40]

    def _ilk_t(self, d):
        with gzip.open(d, "rt", encoding="utf-8") as f:
            for satir in f:
                if satir.startswith('{"t":'):
                    return self._t(satir)
        return self._dosya_saati(d)

    # --- konum
    def aralik(self):
        return self.t0, self.t1

    def git(self, t):
        self._sar(min(max(float(t), self.t0), self.t1 - 60))

    def _sar(self, oynatma_t):
        self.duvar0, self.oynatma0 = time.time(), oynatma_t
        self.bekleyen = None
        self.son, self.son_t = None, None
        bas = oynatma_t - ISINMA_S
        hedef = max((k for k, d in enumerate(self.dosyalar) if self._dosya_saati(d) <= bas), default=0)
        self._ac(hedef)
        self._ilerle(bas)                           # baştaki satırları çözmeden atla
        topla = []
        self._ilerle(oynatma_t, topla)              # son ISINMA_S saniyeyi sakla
        self._isinma = topla

    def _ac(self, k):
        if self.f:
            self.f.close()
        self.sira = k
        self.f = gzip.open(self.dosyalar[k], "rt", encoding="utf-8") if k < len(self.dosyalar) else None

    def _sonraki(self):
        while self.f:
            try:
                satir = self.f.readline()
            except (OSError, EOFError):           # son parça yarım yazılmışsa (kayıt sürerken) dosyayı bitmiş say
                satir = ""
            if satir:
                if self._goruntu_mu(satir):
                    return self._t(satir), satir
                continue
            self._ac(self.sira + 1)
        return None

    def _ilerle(self, tp, topla=None):
        while True:
            if self.bekleyen is None:
                self.bekleyen = self._sonraki()
                if self.bekleyen is None:
                    return False                    # kayıt bitti
            t, satir = self.bekleyen
            if t > tp:
                return True
            self.son, self.son_t, self.bekleyen = satir, t, None
            if topla is not None:
                topla.append((t, satir))

    def oynatma_zamani(self):
        return self.oynatma0 + (time.time() - self.duvar0) * self.hiz

    def isinma(self):
        """git() ile atlanan andan önceki görüntüler: [(kayıt_zamanı, uçak_listesi), ...]."""
        satirlar, self._isinma = self._isinma, []
        return [(t, aircraft_donustur(json.loads(satir)["a"], self.db)) for t, satir in satirlar]

    def oku(self):
        tp = self.oynatma_zamani()
        if not self._ilerle(tp) and (self.son_t is None or tp - self.son_t > 10):
            self._sar(self.t0)
            tp = self.oynatma_zamani()
        if self.son is None:
            return time.time(), [], False
        if isinstance(self.son, str):              # yalnızca gösterilecek görüntüyü çöz
            self.son = json.loads(self.son)["a"]
        return time.time(), aircraft_donustur(self.son, self.db), tp - self.son_t < 10

    def mesaj_sayisi(self):
        return None

    # --- yoğunluk (arka planda, bir kez)
    def _yogunluk_hesapla(self, ornek_s=20):
        toplam, sayi, son_ornek, son_t = {}, {}, 0.0, self.t0
        try:
            for d in self.dosyalar:
                with gzip.open(d, "rt", encoding="utf-8") as f:
                    for satir in f:
                        if not self._goruntu_mu(satir):
                            continue
                        t = self._t(satir)
                        son_t = max(son_t, t)
                        if t - son_ornek < ornek_s:
                            continue
                        son_ornek = t
                        a = json.loads(satir)["a"].get("aircraft", [])
                        n = sum(1 for u in a if u.get("lat") is not None and u.get("seen_pos", 99) <= 60)
                        k = int((t - self.t0) // DILIM_S)
                        toplam[k] = toplam.get(k, 0) + n
                        sayi[k] = sayi.get(k, 0) + 1
        except (OSError, EOFError, ValueError):
            pass                                    # yarım dosya: okunabilen kadarı yeter
        self.t1 = son_t
        n = int((son_t - self.t0) // DILIM_S) + 1
        self._yogunluk = [[self.t0 + k * DILIM_S, round(toplam.get(k, 0) / sayi[k], 1) if sayi.get(k) else 0]
                          for k in range(n)]

    def yogunluk(self):
        return self._yogunluk                       # hesaplanırken None

    def bilgi(self):
        tp = self.oynatma_zamani()
        return {"gun": datetime.fromtimestamp(tp, timezone.utc).strftime("%Y-%m-%d"), "t": round(tp, 1),
                "saat_utc": datetime.fromtimestamp(tp, timezone.utc).strftime("%H:%M:%S"), "ham": True}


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
        self._yogunluk = None
        self._sar(baslangic)

    def aralik(self):
        return self.t0, self.t1

    def git(self, t):
        self._sar(min(max(float(t), self.t0), self.t1 - 60))

    def isinma(self):
        return []                                   # satırlar zaten 60 sn geriden okunuyor

    def yogunluk(self):
        """10 dk'lık dilimlerde aynı anda ortalama uçak sayısı (her uçak en fazla 5 sn'de bir satır)."""
        if self._yogunluk is None:
            sayac = {}
            for t, _ in self.satirlar:
                k = int((t - self.t0) // DILIM_S)
                sayac[k] = sayac.get(k, 0) + 1
            n = int((self.t1 - self.t0) // DILIM_S) + 1
            self._yogunluk = [[self.t0 + k * DILIM_S, round(sayac.get(k, 0) * 5 / DILIM_S, 1)] for k in range(n)]
        return self._yogunluk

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
        return {"gun": self.gun, "t": round(self.oynatma_zamani(), 1),
                "saat_utc": datetime.fromtimestamp(self.oynatma_zamani(), timezone.utc).strftime("%H:%M:%S")}
