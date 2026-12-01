"""Uçak takibi, model çıkarımı ve sahte konum skoru.

Her uçak için en fazla 5 sn'de bir (konumu 1 sn'den tazeyse) bir ölçüm alınır:
bildirilen konumdan beklenen RSSI hesaplanır, ölçülen RSSI ile farkı tutulur.
Son 60 sn'deki farkların ortalaması doğrulama setine göre z-skoruna çevrilir;
|z| eşiği aşarsa uçak "şüpheli" olur. Bu, eğitimdeki değerlendirmenin aynısıdır.

Sahte konum simülasyonu: seçilen uçağın bildirdiği konum yazılımda kaydırılır,
ölçülen RSSI aynı kalır. Hiçbir RF yayını yapılmaz.
"""
import json
import math
import sys
import time
from collections import deque
from pathlib import Path

import numpy as np

PROJE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJE / "model"))
import ozellikler as oz  # noqa: E402

ORNEK_ARALIGI_S = 5.0      # kaydedicideki aralıkla aynı
GECMIS_S = 240             # grafik için tutulan ölçüm geçmişi
IZ_S = 900                 # haritadaki iz uzunluğu (15 dk)
KAYIP_S = 60               # bu kadar süre görünmeyen uçak listeden çıkar
MAKS_MESAFE_KM = 450

KATEGORI_ADI = {
    "A1": "Hafif uçak", "A2": "Küçük yolcu uçağı", "A3": "Yolcu uçağı",
    "A4": "Büyük yolcu uçağı", "A5": "Geniş gövdeli uçak", "A6": "Yüksek performanslı",
    "A7": "Helikopter", "B1": "Planör", "B2": "Balon", "B4": "Ultrahafif",
    "B6": "İnsansız hava aracı", "A0": "Bilinmiyor", "": "Bilinmiyor",
}


class Model:
    """int8 LiteRT modeli (varsa) ya da aynı ağın numpy karşılığı."""

    def __init__(self, klasor=PROJE / "model" / "dagitim"):
        klasor = Path(klasor)
        self.bilgi = json.loads((klasor / "model.json").read_text(encoding="utf-8"))
        if self.bilgi["ozellik_adlari"] != oz.OZELLIK_ADLARI:
            raise ValueError("model.json özellik listesi ozellikler.py ile uyuşmuyor")
        self.x_ort = np.array(self.bilgi["x_ort"], np.float32)
        self.x_std = np.array(self.bilgi["x_std"], np.float32)
        self.y_ort, self.y_std = self.bilgi["y_ort"], self.bilgi["y_std"]
        self.skor = self.bilgi["skor"]
        self._yor = None
        self._katmanlar = None
        self.sure_us = deque(maxlen=200)
        try:
            try:
                from ai_edge_litert.interpreter import Interpreter
            except ImportError:
                from tflite_runtime.interpreter import Interpreter
            y = Interpreter(model_path=str(klasor / "model_int8.tflite"))
            y.allocate_tensors()
            self._yor, self._g, self._c = y, y.get_input_details()[0], y.get_output_details()[0]
            self.motor = "LiteRT int8"
        except Exception:
            agir = json.loads((klasor / "agirliklar.json").read_text(encoding="utf-8"))
            self._katmanlar = [(np.array(k["W"], np.float32), np.array(k["b"], np.float32),
                                k["aktivasyon"]) for k in agir["katmanlar"]]
            self.motor = "numpy float32"

    def mlp(self, X):
        Xn = ((X - self.x_ort) / self.x_std).astype(np.float32)
        bas = time.perf_counter()
        if self._yor is not None:
            yn = np.empty(len(Xn), np.float32)
            for i in range(len(Xn)):
                self._yor.set_tensor(self._g["index"], Xn[i:i + 1])
                self._yor.invoke()
                yn[i] = self._yor.get_tensor(self._c["index"]).ravel()[0]
        else:
            h = Xn
            for W, b, akt in self._katmanlar:
                h = h @ W + b
                if akt == "relu":
                    h = np.maximum(h, 0)
            yn = h.ravel()
        if len(Xn):
            self.sure_us.append((time.perf_counter() - bas) / len(Xn) * 1e6)
        return yn * self.y_std + self.y_ort

    def baseline(self, X):
        b = self.bilgi["baseline"]
        return b["a"] - 10 * b["n"] * X[:, 0]

    def ozet(self):
        return {"motor": self.motor,
                "cikarim_us": round(float(np.median(self.sure_us)), 1) if self.sure_us else None,
                "esik": self.skor["mlp"]["esik_abs_z"], "pencere_s": self.skor["pencere_s"],
                "min_satir": self.skor["min_satir"], **self.bilgi["ozet"],
                "egitim_gunleri": self.bilgi.get("egitim_gunleri")}


def _yumusak(x):
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


def _sayi(v):
    try:
        f = float(v)
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


class UcakTakip:
    def __init__(self, model, istasyon=None):
        self.model = model
        self.istasyon = istasyon
        self.ucaklar = {}
        self.sahte = {}

    # --- ayarlar
    def istasyon_ayarla(self, istasyon):
        self.istasyon = istasyon
        for s in self.ucaklar.values():          # beklentiler değişti; skorları sıfırla
            s["olcum"].clear(); s["zgec"].clear(); s["z"] = s["z_b"] = None

    def sahte_ekle(self, uid, km, yon, rampa_s):
        if uid not in self.ucaklar:
            raise KeyError("Uçak artık görünmüyor")
        self.sahte[uid] = {"km": float(km), "yon": float(yon) % 360, "bas": time.time(),
                           "rampa": max(float(rampa_s), 0.0)}
        s = self.ucaklar[uid]
        s["olcum"].clear(); s["zgec"].clear()
        s["z"] = s["z_b"] = None; s["supheli_t"] = None; s["sahte_bas"] = time.time()

    def sahte_kaldir(self, uid=None):
        hedefler = list(self.sahte) if uid is None else [uid]
        for u in hedefler:
            self.sahte.pop(u, None)
            s = self.ucaklar.get(u)
            if s:                                  # temiz bir başlangıç için geçmişi sil
                s["olcum"].clear(); s["zgec"].clear()
                s["z"] = s["z_b"] = None; s["supheli_t"] = None; s["sahte_bas"] = None

    # --- ana döngü
    def guncelle(self, simdi, liste):
        orneklenecek = []
        for u in liste:
            uid = u["hex"]
            lat, lon = _sayi(u.get("lat")), _sayi(u.get("lon"))
            if lat is None or lon is None:
                continue
            s = self.ucaklar.get(uid)
            if s is None:
                s = self.ucaklar[uid] = {
                    "id": uid, "iz": deque(), "olcum": deque(), "zgec": deque(),
                    "son_ornek": 0.0, "z": None, "z_b": None, "supheli_t": None,
                    "sahte_bas": None, "beklenen": None, "beklenen_b": None, "n": 0}
            yerde = bool(u.get("yerde"))
            s.update(cagri=(u.get("cagri") or "").strip(), kategori=u.get("category") or "",
                     irtifa_ft=None if yerde else _sayi(u.get("alt_baro")),
                     irtifa_geo_ft=_sayi(u.get("alt_geom")), hiz_kt=_sayi(u.get("gs")),
                     yon_deg=_sayi(u.get("track")), dikey=_sayi(u.get("baro_rate")),
                     rssi=_sayi(u.get("rssi")), nic=_sayi(u.get("nic")), yerde=yerde,
                     seen_pos=_sayi(u.get("seen_pos")), son=simdi,
                     detay=u.get("detay") or {}, gizli=bool(u.get("gizli")))
            sh = self.sahte.get(uid)
            if sh:
                ilerleme = 1.0 if sh["rampa"] == 0 else _yumusak((simdi - sh["bas"]) / sh["rampa"])
                km = sh["km"] * ilerleme
                e2, b2 = oz.kaydir(lat, lon, km, sh["yon"])
                s["gercek"] = [round(lat, 5), round(lon, 5)]
                s["kayma_km"] = round(km, 1)
                lat, lon = float(e2), float(b2)
            else:
                s["gercek"] = None
                s["kayma_km"] = 0.0
            s["enlem"], s["boylam"] = lat, lon
            iz = s["iz"]
            if not iz or abs(iz[-1][1] - lat) + abs(iz[-1][2] - lon) > 2e-4:
                iz.append((simdi, round(lat, 5), round(lon, 5)))
            while iz and simdi - iz[0][0] > IZ_S:
                iz.popleft()
            irtifa_m = oz.irtifa_sec(s["irtifa_geo_ft"] if s["irtifa_geo_ft"] is not None else np.nan,
                                     s["irtifa_ft"] if s["irtifa_ft"] is not None else np.nan)
            s["irtifa_m"] = float(irtifa_m)
            if (self.istasyon and not yerde and s["rssi"] is not None and s["rssi"] > -49
                    and (s["seen_pos"] if s["seen_pos"] is not None else 99) < 1.0
                    and math.isfinite(s["irtifa_m"]) and simdi - s["son_ornek"] >= ORNEK_ARALIGI_S):
                orneklenecek.append(s)

        if self.istasyon and self.ucaklar:
            hepsi = list(self.ucaklar.values())
            d, az = oz.mesafe_azimut(self.istasyon["enlem"], self.istasyon["boylam"],
                                     [s["enlem"] for s in hepsi], [s["boylam"] for s in hepsi])
            for s, dk, a in zip(hepsi, np.atleast_1d(d), np.atleast_1d(az)):
                s["mesafe_km"] = round(float(dk) / 1000, 1)
                s["azimut"] = round(float(a), 1)

        if orneklenecek:
            X, mesafe = oz.ozellik_matrisi(
                np.array([s["enlem"] for s in orneklenecek]), np.array([s["boylam"] for s in orneklenecek]),
                np.array([s["irtifa_m"] for s in orneklenecek]),
                np.array([s["kategori"] for s in orneklenecek], dtype=object), self.istasyon)
            gecerli = mesafe / 1000 <= MAKS_MESAFE_KM
            if gecerli.any():
                bm = self.model.mlp(X[gecerli])
                bb = self.model.baseline(X[gecerli])
                for s, m, b in zip([s for s, g in zip(orneklenecek, gecerli) if g], bm, bb):
                    s["olcum"].append((simdi, s["rssi"], float(m), float(b)))
                    s["son_ornek"] = simdi
                    s["beklenen"], s["beklenen_b"] = round(float(m), 2), round(float(b), 2)
                    s["_yeni"] = True

        pen = self.model.skor["pencere_s"]
        mlp_p, base_p = self.model.skor["mlp"], self.model.skor["baseline"]
        for uid in list(self.ucaklar):
            s = self.ucaklar[uid]
            if simdi - s["son"] > KAYIP_S:
                del self.ucaklar[uid]
                self.sahte.pop(uid, None)
                continue
            o = s["olcum"]
            while o and simdi - o[0][0] > GECMIS_S:
                o.popleft()
            pencere = [x for x in o if simdi - x[0] <= pen]
            s["n"] = len(pencere)
            if len(pencere) >= self.model.skor["min_satir"]:
                fm = sum(x[1] - x[2] for x in pencere) / len(pencere)
                fb = sum(x[1] - x[3] for x in pencere) / len(pencere)
                s["fark"] = round(fm, 2)
                s["fark_b"] = round(fb, 2)
                s["z"] = round((fm - mlp_p["z_ort"]) / mlp_p["z_std"], 2)
                s["z_b"] = round((fb - base_p["z_ort"]) / base_p["z_std"], 2)
            elif not pencere:
                s["z"] = s["z_b"] = s["fark"] = s["fark_b"] = None
            if s.pop("_yeni", False):
                s["zgec"].append((simdi, s["rssi"], s["beklenen"], s["beklenen_b"], s["z"], s["z_b"]))
                while s["zgec"] and simdi - s["zgec"][0][0] > GECMIS_S:
                    s["zgec"].popleft()
            if s["z"] is None:
                s["durum"] = "izleniyor"
            elif abs(s["z"]) > mlp_p["esik_abs_z"]:
                s["durum"] = "supheli"
                if s["supheli_t"] is None:
                    s["supheli_t"] = simdi
            else:
                s["durum"] = "normal"
                s["supheli_t"] = None

    # --- arayüze giden veri
    def _ucak_json(self, s, ayrinti=False):
        sh = self.sahte.get(s["id"])
        d = {k: s.get(k) for k in ("id", "cagri", "kategori", "hiz_kt", "yon_deg", "dikey",
                                   "rssi", "beklenen", "beklenen_b", "fark", "fark_b", "z", "z_b", "n",
                                   "durum", "mesafe_km", "azimut", "gercek", "kayma_km", "nic", "yerde",
                                   "detay", "gizli", "irtifa_geo_ft")}
        d["irtifa_baro_ft"] = s["irtifa_ft"]
        d["enlem"], d["boylam"] = round(s["enlem"], 5), round(s["boylam"], 5)
        # barometrik irtifa yoksa GPS (geometrik) irtifayı göster
        d["irtifa_ft"] = s["irtifa_ft"] if s["irtifa_ft"] is not None else (
            None if s["yerde"] else s["irtifa_geo_ft"])
        d["kategori_adi"] = KATEGORI_ADI.get(s["kategori"], s["kategori"] or "Bilinmiyor")
        d["sahte"] = None if not sh else {"km": sh["km"], "yon": sh["yon"], "rampa": sh["rampa"],
                                           "gecen_s": round(time.time() - sh["bas"], 1)}
        d["supheli_s"] = round(time.time() - s["supheli_t"], 1) if s["supheli_t"] else None
        d["yakalama_s"] = (round(s["supheli_t"] - s["sahte_bas"], 1)
                           if s["supheli_t"] and s["sahte_bas"] else None)
        if s["zgec"] and s["zgec"][-1][0] >= time.time() - 1.5:
            d["ornek"] = [round(v, 2) if isinstance(v, float) else v for v in s["zgec"][-1]]
        if ayrinti:
            d["iz"] = [[a, b] for _, a, b in s["iz"]]
            d["gecmis"] = [[round(v, 2) if isinstance(v, float) else v for v in g] for g in s["zgec"]]
        return d

    def liste(self):
        return [self._ucak_json(s) for s in self.ucaklar.values()]

    def baslangic(self):
        return [self._ucak_json(s, ayrinti=True) for s in self.ucaklar.values()]
