"""Alıcı donanımı, sinyal işleme boruları ve mod yöneticisi.

Tek RTL-SDR olduğu için aynı anda tek mod çalışır:
  ucak     : readsb çalışır (alıcıyı o tutar), arayüz aircraft.json okur.
  cihaz433 : readsb durur; rtl_sdr 433.92 MHz örneklerini hem rtl_433'e (cihaz
             çözme) hem de dalga görüntüsüne verir.
  spektrum : readsb durur; rtl_sdr seçilen frekansta, FFT + zaman alanı.

GercekDonanim Pi'de çalışır (sudo -n systemctl, rtl_sdr, rtl_433).
SimuleDonanim bilgisayarda arayüzü denemek içindir; sinyaller uydurmadır.
Hiçbir modda RF yayını yapılmaz; RTL-SDR yalnızca alıcıdır.
"""
import asyncio
import hashlib
import json
import logging
import math
import os
import time
from collections import deque

import numpy as np

log = logging.getLogger("arayuz")
BLOK_S = 0.1
FREK_433 = 433_920_000
HIZ_433 = 250_000
KAZANC_433 = 40.2
GECERLI_HIZLAR = [0.25, 1.024, 1.4, 1.8, 2.048, 2.4]                     # MHz
GECERLI_KAZANCLAR = [0.0, 0.9, 1.4, 2.7, 3.7, 7.7, 8.7, 12.5, 14.4, 15.7, 16.6, 19.7, 20.7,
                     22.9, 25.4, 28.0, 29.7, 32.8, 33.8, 36.4, 37.2, 38.6, 40.2, 42.1, 43.4,
                     43.9, 44.5, 48.0, 49.6]
SURELER = [50, 100, 200, 500, 1000]                                       # µs


def ham_iq(ham):
    x = (np.frombuffer(ham, np.uint8).astype(np.float32) - 127.5) / 127.5
    return x[0::2] + 1j * x[1::2]


async def _stderr_topla(akis, depo, ad=None):
    try:
        while True:
            s = await akis.readline()
            if not s:
                return
            satir = s.decode(errors="replace").strip()
            depo.append(satir)
            if ad and satir:
                log.info("%s: %s", ad, satir[:200])
    except (asyncio.CancelledError, ValueError):
        pass


async def _surec_kapat(p, zaman=3):
    if p is None or p.returncode is not None:
        return
    try:
        p.terminate()
        await asyncio.wait_for(p.wait(), zaman)
    except (asyncio.TimeoutError, ProcessLookupError):
        try:
            p.kill()
        except ProcessLookupError:
            pass


# ----------------------------------------------------------------- gerçek donanım
class RtlSdrAkisi:
    def __init__(self, p, hiz):
        self.p, self.hiz = p, hiz
        self.blok_bayt = int(hiz * BLOK_S) * 2
        self.hatalar = deque(maxlen=20)
        self._g = asyncio.create_task(_stderr_topla(p.stderr, self.hatalar))

    async def oku(self):
        return await self.p.stdout.readexactly(self.blok_bayt)

    def hata_metni(self):
        metin = " ".join(self.hatalar)
        if "usb_claim_interface" in metin:
            return "Alıcı başka bir program tarafından kullanılıyor (usb_claim_interface error -6)."
        if "No supported devices" in metin:
            return "RTL-SDR bulunamadı. USB kablosunu kontrol edin."
        return metin[-300:] or "rtl_sdr beklenmedik şekilde kapandı."

    async def kapat(self):
        await _surec_kapat(self.p)
        self._g.cancel()


class Rtl433Cozucu:
    def __init__(self, p):
        self.p = p
        self.hatalar = deque(maxlen=20)
        self._g = asyncio.create_task(_stderr_topla(p.stderr, self.hatalar, "rtl_433"))

    async def yaz(self, ham):
        if self.p.returncode is not None:
            return False
        try:
            self.p.stdin.write(ham)
            await self.p.stdin.drain()
            return True
        except (BrokenPipeError, ConnectionResetError):
            return False

    async def olaylar(self):
        while True:
            satir = await self.p.stdout.readline()
            if not satir:
                return
            try:
                yield json.loads(satir)
            except ValueError:
                continue

    async def kapat(self):
        try:
            if self.p.stdin:
                self.p.stdin.close()
        except Exception:
            pass
        await _surec_kapat(self.p)
        self._g.cancel()


class GercekDonanim:
    ad = "gercek"

    async def _komut(self, *args, zaman=30):
        p = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.PIPE,
                                                 stderr=asyncio.subprocess.STDOUT)
        try:
            cikti, _ = await asyncio.wait_for(p.communicate(), zaman)
        except asyncio.TimeoutError:
            p.kill()
            raise RuntimeError(f"{' '.join(args)} {zaman} sn içinde bitmedi")
        return p.returncode, cikti.decode(errors="replace").strip()

    async def readsb_aktif(self):
        _, c = await self._komut("systemctl", "is-active", "readsb", zaman=10)
        return c == "active"

    async def servis_aktif(self, ad):
        _, c = await self._komut("systemctl", "is-active", ad, zaman=10)
        return c == "active"

    async def sudo_izni(self):
        """readsb'yi şifresiz durdurma izni var mı? (komutu çalıştırmaz, yalnızca sorar)"""
        kod, _ = await self._komut("sudo", "-n", "-l", "/usr/bin/systemctl", "stop", "readsb", zaman=10)
        return kod == 0

    async def readsb(self, eylem):
        # Tam yol: sudoers kuralı (/etc/sudoers.d/rf-arayuz) bu komutla birebir eşleşmeli
        kod, c = await self._komut("sudo", "-n", "/usr/bin/systemctl", eylem, "readsb")
        if kod != 0:
            if "password" in c.lower() or "parola" in c.lower():
                raise RuntimeError(
                    "Pi'de sudo izni eksik: arayüz readsb'yi şifresiz durdurup başlatamıyor. "
                    "Pi'de bir kez /etc/sudoers.d/rf-arayuz kuralını ekleyin (arayuz/README.md, 'Pi'ye kurulum'). "
                    "readsb'ye dokunulmadı, veri toplama sürüyor.")
            raise RuntimeError(f"readsb {eylem} başarısız: {c or kod}")

    async def iq_ac(self, merkez_hz, hiz_hz, kazanc):
        p = await asyncio.create_subprocess_exec(
            "rtl_sdr", "-f", str(int(merkez_hz)), "-s", str(int(hiz_hz)), "-g", str(kazanc), "-",
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        return RtlSdrAkisi(p, hiz_hz)

    async def cozucu_ac(self):
        # rtl_433 örnekleri stdin'den okur; alıcıyı rtl_sdr tutar, iki program çakışmaz.
        # Çıktı boruya gidince stdio blok tamponlar ve paketler gecikir; stdbuf -oL satır satır verdirir.
        p = await asyncio.create_subprocess_exec(
            "stdbuf", "-oL", "-eL", "rtl_433", "-r", "cu8:-", "-s", str(HIZ_433), "-F", "json", "-M", "level",
            "-F", "log:/dev/stderr",                     # uyarı ve bilgiler servis günlüğüne düşsün
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        return Rtl433Cozucu(p)


# ----------------------------------------------------------------- simüle donanım
SIM_CIHAZLAR = [
    {"model": "Nexus-TH", "id": 135, "channel": 1, "battery_ok": 1, "temperature_C": 17.6, "humidity": 62},
    {"model": "Acurite-Tower", "id": 4022, "channel": "A", "battery_ok": 1, "temperature_C": 21.4, "humidity": 44},
    {"model": "Schrader-EG53MA4", "type": "TPMS", "id": "0A1B2C3D", "pressure_kPa": 232.0, "temperature_C": 14.0},
    {"model": "Fineoffset-WH24", "id": 77, "battery_ok": 0, "temperature_C": 9.8, "humidity": 81,
     "wind_avg_m_s": 3.4, "wind_max_m_s": 6.1, "wind_dir_deg": 225, "rain_mm": 12.6},
]


class SimuleAkis:
    """Gerçek zamanlı uydurma IQ üretir (uint8, rtl_sdr ile aynı biçim)."""

    def __init__(self, merkez_hz, hiz_hz, donanim):
        self.merkez, self.hiz, self.don = merkez_hz, hiz_hz, donanim
        self.n = int(hiz_hz * BLOK_S)
        self.rng = np.random.default_rng()
        self.k = 0
        self.bas = time.monotonic()
        simdi = time.monotonic()
        self.sonraki_tus, self.sonraki_sensor, self.sira = simdi + 3, simdi + 6, 0
        self.t = np.arange(self.n) / hiz_hz

    def _darbeler(self, desen_us, genlik, ofset_hz):
        zarf = np.concatenate([np.full(int(us * self.hiz / 1e6), float(v)) for v, us in desen_us])
        zarf = zarf[: self.n - 10]
        bas = int(self.rng.integers(0, max(1, self.n - len(zarf) - 5)))
        s = np.zeros(self.n, np.complex64)
        tt = np.arange(len(zarf)) / self.hiz
        s[bas:bas + len(zarf)] = genlik * zarf * np.exp(2j * np.pi * ofset_hz * tt)
        return s

    async def oku(self):
        self.k += 1
        await asyncio.sleep(max(0.0, self.bas + self.k * BLOK_S - time.monotonic()))
        x = (self.rng.normal(size=self.n) + 1j * self.rng.normal(size=self.n)) * 0.012
        simdi = time.monotonic()
        if abs(self.merkez - FREK_433) < self.hiz / 2:
            if simdi >= self.sonraki_tus:            # araba anahtarı benzeri OOK/PWM paketi
                bitler = self.rng.integers(0, 2, 48)
                desen = [(1, 2000), (0, 1500)] + [d for b in bitler for d in
                                                  (((1, 900), (0, 350)) if b else ((1, 350), (0, 900)))]
                x += self._darbeler(desen, 0.65, 31_000)
                self.sonraki_tus = simdi + float(self.rng.uniform(8, 15))
                if self.rng.random() < 0.5:
                    self.don.olay_gonder({"model": "Generic-Remote", "id": 51234, "cmd": 3,
                                          "tristate": "X0F1F0X0F1F0", "rssi": -2.1, "snr": 30.4})
            if simdi >= self.sonraki_sensor:         # uzaktaki sensör: zayıf PPM paketi
                bitler = self.rng.integers(0, 2, 36)
                desen = [(1, 500), (0, 4000)] + [d for b in bitler for d in
                                                 ((1, 500), (0, 2000 if b else 1000))]
                x += self._darbeler(desen, 0.09, -46_000)
                c = dict(SIM_CIHAZLAR[self.sira % len(SIM_CIHAZLAR)])
                for k in ("temperature_C", "humidity"):
                    if k in c:
                        c[k] = round(c[k] + float(self.rng.normal(0, 0.3)), 1)
                c.update(rssi=round(float(self.rng.uniform(-22, -14)), 1),
                         snr=round(float(self.rng.uniform(9, 16)), 1), noise=-34.5)
                self.don.olay_gonder(c)
                self.sira += 1
                self.sonraki_sensor = simdi + float(self.rng.uniform(5, 11))
        else:                                        # birkaç taşıyıcı (yavaş FM salınımlı)
            zaman = self.k * BLOK_S + self.t
            for oran, gen, sap in ((-0.31, 0.10, 18e3), (0.12, 0.25, 40e3), (0.36, 0.05, 8e3)):
                f = oran * self.hiz
                faz = 2 * np.pi * (f * zaman + sap / 1.7 * np.sin(2 * np.pi * 1.7 * zaman))
                x += gen * np.exp(1j * faz)
            if abs(self.merkez - 1_090_000_000) < self.hiz / 2:
                for _ in range(int(self.rng.integers(5, 20))):
                    i = int(self.rng.integers(0, self.n - 300))
                    x[i:i + 240:2] += 0.4
        x = np.clip(x, -1, 1)
        u = np.empty(2 * self.n, np.uint8)
        u[0::2] = np.round(x.real * 127.5 + 127.5).astype(np.uint8)
        u[1::2] = np.round(x.imag * 127.5 + 127.5).astype(np.uint8)
        return u.tobytes()

    def hata_metni(self):
        return "Simülasyon akışı kapandı."

    async def kapat(self):
        pass


class SimuleCozucu:
    def __init__(self, kuyruk):
        self.kuyruk = kuyruk

    async def yaz(self, ham):
        return True

    async def olaylar(self):
        while True:
            yield await self.kuyruk.get()

    async def kapat(self):
        pass


class SimuleDonanim:
    ad = "simule"

    def __init__(self):
        self._readsb = True
        self.kuyruk = None

    async def readsb_aktif(self):
        return self._readsb

    async def sudo_izni(self):
        return True

    async def servis_aktif(self, ad):
        return False

    async def readsb(self, eylem):
        await asyncio.sleep(1.2)
        self._readsb = eylem == "start"

    async def iq_ac(self, merkez_hz, hiz_hz, kazanc):
        await asyncio.sleep(0.6)
        return SimuleAkis(merkez_hz, hiz_hz, self)

    async def cozucu_ac(self):
        self.kuyruk = asyncio.Queue()
        return SimuleCozucu(self.kuyruk)

    def olay_gonder(self, olay):
        if self.kuyruk is not None:
            asyncio.get_running_loop().call_later(0.2, self.kuyruk.put_nowait, olay)


# ----------------------------------------------------------------- 433 MHz işleme
class Zarf433:
    """Genlik zarfı (dBFS) ve sinyal patlaması (kumanda, sensör paketi) yakalama."""
    INCE = 5          # 20 µs çözünürlük
    GOSTER = 10       # gösterim: 200 µs / nokta, blok başına 500 nokta
    ESIK_DB = 8       # gürültü tabanının bu kadar üstü "sinyal" sayılır

    def __init__(self, hiz=HIZ_433, merkez=FREK_433):
        self.hiz, self.merkez = hiz, merkez
        self.us = self.INCE * 1e6 / hiz
        self.taban = None
        self.gecmis = np.zeros(0, np.float32)
        self.son_i = 0
        self.aktif = False

    def isle(self, blok):
        n = len(blok) // self.INCE * self.INCE
        # 20 µs ortalama + 100 µs kayan ortalama: gürültü tepeleri bastırılır,
        # kumanda/sensör darbeleri (≥ 300 µs) korunur.
        genlik = np.abs(blok[:n]).reshape(-1, self.INCE).mean(1)
        genlik = np.convolve(genlik, np.ones(5) / 5, "same")
        db = (20 * np.log10(genlik + 1e-5)).astype(np.float32)
        p30 = float(np.percentile(db, 30))
        self.taban = p30 if self.taban is None else 0.92 * self.taban + 0.08 * p30
        esik = self.taban + self.ESIK_DB
        g0 = self.son_i
        self.gecmis = np.concatenate([self.gecmis, db])[-int(1.6e6 / self.us):]
        self.son_i += len(db)
        ust = np.flatnonzero(db > esik)
        cikan = []
        if len(ust):
            if not self.aktif:
                self.aktif, self.bas, self.tepe, self.frekans = True, g0 + int(ust[0]), -999.0, None
            self.son_ust = g0 + int(ust[-1])
            k = int(np.argmax(db))
            if db[k] > self.tepe:
                self.tepe = float(db[k])
                i0 = max(0, k * self.INCE - 1024)
                seg = blok[i0:i0 + 2048]
                if len(seg) >= 256:
                    F = np.abs(np.fft.fftshift(np.fft.fft(seg * np.hanning(len(seg)))))
                    self.frekans = (self.merkez + (int(np.argmax(F)) - len(seg) / 2) * self.hiz / len(seg)) / 1e6
        if self.aktif and (self.son_i - self.son_ust > 30_000 / self.us or
                           self.son_ust - self.bas > 1e6 / self.us):
            if (self.son_ust - self.bas) * self.us >= 300:      # 0,3 ms'den kısası gürültü
                cikan.append(self._bitir(esik))
            self.aktif = False
        m = len(db) // self.GOSTER * self.GOSTER
        return db[:m].reshape(-1, self.GOSTER).max(1), cikan

    def _bitir(self, esik):
        bas0 = self.son_i - len(self.gecmis)
        pay = int(2000 / self.us)
        a = max(0, self.bas - pay - bas0)
        b = min(len(self.gecmis), self.son_ust + pay - bas0)
        seg = self.gecmis[a:b]
        ust = seg > esik
        if len(ust) > 3:                              # 60 µs'den kısa boşlukları birleştir
            ust = np.convolve(ust.astype(np.int8), np.ones(3, np.int8), "same") > 0
        darbe = int(np.count_nonzero(ust[1:] & ~ust[:-1]) + (1 if len(ust) and ust[0] else 0))
        k = max(1, math.ceil(len(seg) / 900))
        m = len(seg) // k * k
        goster = seg[:m].reshape(-1, k).max(1) if m else seg
        return {"tip": "patlama", "t": time.time(), "sure_ms": round((self.son_ust - self.bas) * self.us / 1000, 1),
                "tepe_dbfs": round(self.tepe, 1), "taban_dbfs": round(self.taban, 1), "esik_dbfs": round(esik, 1),
                "darbe": darbe, "frekans_mhz": round(self.frekans, 4) if self.frekans else None,
                "zarf": np.round(goster, 1).tolist(), "nokta_us": self.us * k}


# Yalnızca ölçüm değerleri gösterilir. Kimlik (id) alanı kısaltılmış, tuzlu hash olur;
# kumanda kodu, düğme, tristate vb. alanlar hiçbir zaman gösterilmez ya da saklanmaz.
OLCUMLER = {
    "temperature_C": ("Sıcaklık", "°C", 1), "temperature_1_C": ("Sıcaklık 1", "°C", 1),
    "temperature_2_C": ("Sıcaklık 2", "°C", 1), "humidity": ("Nem", "%", 0),
    "moisture": ("Toprak nemi", "%", 0), "pressure_hPa": ("Basınç", "hPa", 1),
    "pressure_kPa": ("Lastik basıncı", "kPa", 0), "pressure_PSI": ("Lastik basıncı", "psi", 1),
    "wind_avg_km_h": ("Rüzgâr", "km/sa", 1), "wind_max_km_h": ("Hamle", "km/sa", 1),
    "wind_avg_m_s": ("Rüzgâr", "m/s", 1), "wind_max_m_s": ("Hamle", "m/s", 1),
    "wind_dir_deg": ("Rüzgâr yönü", "°", 0), "rain_mm": ("Toplam yağış", "mm", 1),
    "rain_rate_mm_h": ("Yağış hızı", "mm/sa", 1), "uv": ("UV indeksi", "", 1),
    "light_lux": ("Işık", "lux", 0), "power_W": ("Güç", "W", 0), "energy_kWh": ("Enerji", "kWh", 2),
    "current_A": ("Akım", "A", 2), "voltage_V": ("Gerilim", "V", 0), "co2_ppm": ("CO₂", "ppm", 0),
    "pm2_5_ug_m3": ("PM2.5", "µg/m³", 0), "pm10_ug_m3": ("PM10", "µg/m³", 0), "depth_cm": ("Derinlik", "cm", 0),
}


class CihazListesi:
    def __init__(self):
        self.tuz = os.urandom(16).hex()               # süreç başına; diske yazılmaz
        self.cihazlar = {}

    def isle(self, olay):
        model = str(olay.get("model", "Bilinmeyen"))
        if "temperature_F" in olay and "temperature_C" not in olay:
            try:
                olay["temperature_C"] = (float(olay["temperature_F"]) - 32) * 5 / 9
            except (TypeError, ValueError):
                pass
        degerler = []
        for alan, (ad, birim, ondalik) in OLCUMLER.items():
            if alan in olay:
                try:
                    degerler.append({"ad": ad, "deger": round(float(olay[alan]), ondalik), "birim": birim})
                except (TypeError, ValueError):
                    pass
        alanlar = set(olay)
        if "TPMS" in model or olay.get("type") == "TPMS" or alanlar & {"pressure_kPa", "pressure_PSI"}:
            tur = "lastik"
        elif alanlar & {"wind_avg_km_h", "wind_avg_m_s", "rain_mm", "rain_rate_mm_h"}:
            tur = "hava"
        elif alanlar & {"temperature_C", "temperature_1_C"}:
            tur = "termometre"
        elif alanlar & {"power_W", "energy_kWh", "current_A"}:
            tur = "enerji"
        elif degerler:
            tur = "olcer"
        else:
            tur = "kumanda"
        kimlik = f"{model}|{olay.get('id', '')}|{olay.get('channel', '')}"
        anahtar = hashlib.sha256((self.tuz + kimlik).encode()).hexdigest()[:6]
        simdi = time.time()
        c = self.cihazlar.get(anahtar) or {"anahtar": anahtar, "ilk": simdi, "sayi": 0}
        pil = olay.get("battery_ok")
        c.update(model=model, tur=tur, kanal=olay.get("channel"), degerler=degerler,
                 pil=None if pil is None else bool(pil), son=simdi, sayi=c["sayi"] + 1,
                 rssi=olay.get("rssi"), snr=olay.get("snr"))
        self.cihazlar[anahtar] = c
        for k in [k for k, v in self.cihazlar.items() if simdi - v["son"] > 3600]:
            del self.cihazlar[k]
        return c

    def liste(self):
        return sorted(self.cihazlar.values(), key=lambda c: -c["son"])


# ----------------------------------------------------------------- borular
class Boru433:
    def __init__(self, donanim, yayinla, cihazlar):
        self.don, self.yayinla, self.cihazlar = donanim, yayinla, cihazlar
        self.son_patlamalar = deque(maxlen=8)
        self.gorevler, self.iq, self.cozucu = [], None, None
        self.cozucu_uyarildi = False

    async def baslat(self, adim):
        async with adim("Alıcı 433.92 MHz'e ayarlanıyor"):
            self.iq = await self.don.iq_ac(FREK_433, HIZ_433, KAZANC_433)
        async with adim("rtl_433 çözücüsü başlatılıyor"):
            self.cozucu = await self.don.cozucu_ac()
        self.zarf = Zarf433()
        self.ilk = asyncio.Event()
        self.gorevler = [asyncio.create_task(self._oku()), asyncio.create_task(self._olaylar())]
        async with adim("İlk örnekler bekleniyor"):
            try:
                await asyncio.wait_for(self.ilk.wait(), 6)
            except asyncio.TimeoutError:
                raise RuntimeError(self.iq.hata_metni())

    async def _oku(self):
        ilk = True
        try:
            while True:
                ham = await self.iq.oku()
                if ilk:                                # açılıştaki geçiş verisini at
                    ilk = False
                    self.ilk.set()
                    continue
                if not await self.cozucu.yaz(ham) and not self.cozucu_uyarildi:
                    self.cozucu_uyarildi = True
                    await self.yayinla({"tip": "uyari", "metin": "rtl_433 durdu; dalga görüntüsü sürüyor "
                                        "ama cihazlar çözülemiyor."})
                noktalar, patlamalar = self.zarf.isle(ham_iq(ham))
                await self.yayinla({"tip": "zarf", "t": time.time(), "db": np.round(noktalar, 1).tolist(),
                                    "taban": round(self.zarf.taban, 1), "esik": round(self.zarf.taban + Zarf433.ESIK_DB, 1),
                                    "nokta_us": self.zarf.us * Zarf433.GOSTER})
                for p in patlamalar:
                    self.son_patlamalar.append(p)
                    await self.yayinla(p)
        except asyncio.IncompleteReadError:
            await self.yayinla({"tip": "uyari", "metin": "Alıcı kapandı: " + self.iq.hata_metni()})

    async def _olaylar(self):
        async for olay in self.cozucu.olaylar():
            c = self.cihazlar.isle(olay)
            log.info("433 paket çözüldü: %s (%s)", c["model"], c["tur"])     # kimlik/kod yazılmaz
            await self.yayinla({"tip": "cihaz", "cihaz": c})

    async def durdur(self):
        for g in self.gorevler:
            g.cancel()
        for nesne in (self.cozucu, self.iq):
            if nesne:
                await nesne.kapat()


def pencere_sec(blok, ayar):
    n = max(16, min(int(ayar["sure"] * ayar["hiz"]), len(blok)))
    if ayar.get("tetik", True):
        tepe = int(np.argmax(np.abs(blok)))
        bas = min(max(0, tepe - n // 4), len(blok) - n)
    else:
        bas = len(blok) - n
    p = blok[bas:bas + n]
    adim = max(1, math.ceil(len(p) / 1200))
    return p[::adim]


def spektrum_hesapla(ham, ayar, N=1024):
    blok = ham_iq(ham)
    seg = max(1, min(48, len(blok) // N))
    pen = np.hanning(N).astype(np.float32)
    X = np.fft.fft(blok[: seg * N].reshape(seg, N) * pen, axis=1)
    P = (np.abs(X) ** 2).mean(0) / (pen.sum() ** 2)
    db = np.fft.fftshift(10 * np.log10(P + 1e-12))
    db[N // 2] = (db[N // 2 - 1] + db[N // 2 + 1]) / 2          # RTL-SDR'nin DC çıkıntısı
    p = pencere_sec(blok, ayar)
    genlik = np.abs(blok)
    return {"tip": "spektrum", "ayar": ayar, "guc": np.round(db, 1).tolist(),
            "i": np.round(p.real, 3).tolist(), "q": np.round(p.imag, 3).tolist(),
            "tepe": round(float(genlik.max()), 3), "ortalama": round(float(genlik.mean()), 3),
            "taban": round(float(np.percentile(db, 25)), 1)}


class BoruSpektrum:
    def __init__(self, donanim, yayinla, ayar):
        self.don, self.yayinla, self.ayar = donanim, yayinla, dict(ayar)
        self.gorevler, self.iq = [], None

    async def baslat(self, adim):
        async with adim(f"Alıcı {self.ayar['merkez']:g} MHz'e ayarlanıyor "
                        f"({self.ayar['hiz']:g} MHz genişlik)"):
            self.iq = await self.don.iq_ac(self.ayar["merkez"] * 1e6, self.ayar["hiz"] * 1e6, self.ayar["kazanc"])
        self.ilk = asyncio.Event()
        self.gorevler = [asyncio.create_task(self._oku())]
        async with adim("İlk örnekler bekleniyor"):
            try:
                await asyncio.wait_for(self.ilk.wait(), 6)
            except asyncio.TimeoutError:
                raise RuntimeError(self.iq.hata_metni())

    async def _oku(self):
        ilk = True
        try:
            while True:
                ham = await self.iq.oku()
                if ilk:
                    ilk = False
                    self.ilk.set()
                    continue
                await self.yayinla(await asyncio.to_thread(spektrum_hesapla, ham, self.ayar))
        except asyncio.IncompleteReadError:
            await self.yayinla({"tip": "uyari", "metin": "Alıcı kapandı: " + self.iq.hata_metni()})

    async def durdur(self):
        for g in self.gorevler:
            g.cancel()
        if self.iq:
            await self.iq.kapat()


def spektrum_ayar_dogrula(yeni, eski):
    a = dict(eski)
    if "merkez" in yeni:
        m = float(yeni["merkez"])
        if not 24 <= m <= 1766:
            raise ValueError("Merkez frekans 24 ile 1766 MHz arasında olmalı.")
        a["merkez"] = round(m, 4)
    if "hiz" in yeni:
        if float(yeni["hiz"]) not in GECERLI_HIZLAR:
            raise ValueError("Geçersiz genişlik.")
        a["hiz"] = float(yeni["hiz"])
    if "kazanc" in yeni:
        if float(yeni["kazanc"]) not in GECERLI_KAZANCLAR:
            raise ValueError("Geçersiz kazanç.")
        a["kazanc"] = float(yeni["kazanc"])
    if "sure" in yeni:
        if int(yeni["sure"]) not in SURELER:
            raise ValueError("Geçersiz süre.")
        a["sure"] = int(yeni["sure"])
    if "tetik" in yeni:
        a["tetik"] = bool(yeni["tetik"])
    return a


# ----------------------------------------------------------------- mod yöneticisi
MOD_ADLARI = {"ucak": "Uçak", "cihaz433": "433 MHz cihazlar", "spektrum": "Spektrum"}


class ModYoneticisi:
    def __init__(self, donanim, yayinla, cihazlar, aircraft_taze):
        self.don, self.yayinla, self.cihazlar = donanim, yayinla, cihazlar
        self.aircraft_taze = aircraft_taze      # uçak verisinin aktığını kontrol eden fonksiyon
        self.mod = "ucak"
        self.gecis = False
        self.adimlar = []
        self.hata = None
        self.boru = None
        self.mod_bas = time.time()
        self.kilit = asyncio.Lock()
        self.spektrum_ayar = {"merkez": 433.92, "hiz": 2.048, "kazanc": 40.2, "sure": 200, "tetik": True}

    def durum(self):
        return {"mod": self.mod, "gecis": self.gecis, "adimlar": self.adimlar, "hata": self.hata,
                "mod_s": round(time.time() - self.mod_bas), "spektrum_ayar": self.spektrum_ayar,
                "patlamalar": list(self.boru.son_patlamalar) if isinstance(self.boru, Boru433) else []}

    async def _durum_yayinla(self):
        await self.yayinla({"tip": "mod", **self.durum()})

    def _adim(self, metin):
        yonetici = self

        class Adim:
            async def __aenter__(self):
                self.k = {"metin": metin, "durum": "suruyor"}
                yonetici.adimlar.append(self.k)
                await yonetici._durum_yayinla()

            async def __aexit__(self, tur, deger, iz):
                self.k["durum"] = "hata" if tur else "tamam"
                if tur:
                    self.k["ayrinti"] = str(deger)
                await yonetici._durum_yayinla()
                return False
        return Adim()

    async def acilis(self):
        """Sunucu açılırken uçak modunu garanti et (veri toplama sürsün)."""
        if not await self.don.readsb_aktif():
            await self.don.readsb("start")

    async def degistir(self, yeni, spektrum_ayar=None):
        if yeni not in MOD_ADLARI:
            raise ValueError("Bilinmeyen mod")
        if self.kilit.locked():
            raise RuntimeError("Başka bir mod geçişi sürüyor")
        async with self.kilit:
            if spektrum_ayar:
                self.spektrum_ayar = spektrum_ayar_dogrula(spektrum_ayar, self.spektrum_ayar)
            if yeni == self.mod and yeni != "spektrum":
                return
            eski = self.mod
            self.gecis, self.adimlar, self.hata = True, [], None
            await self._durum_yayinla()
            try:
                await self._gec(eski, yeni)
                self.mod, self.mod_bas = yeni, time.time()
            except Exception as e:
                self.hata = f"{MOD_ADLARI[yeni]} moduna geçilemedi: {e}"
                await self._kurtar()
            finally:
                self.gecis = False
                await self._durum_yayinla()

    async def _gec(self, eski, yeni):
        if self.boru:
            async with self._adim("Önceki dinleme kapatılıyor"):
                await self.boru.durdur()
                self.boru = None
                await asyncio.sleep(0.5)               # USB aygıtı serbest kalsın
        if eski == "ucak" and yeni != "ucak":
            async with self._adim("readsb durduruluyor (uçak verisi toplama duraklar)"):
                await self.don.readsb("stop")
                await asyncio.sleep(0.5)
        if yeni == "ucak":
            async with self._adim("readsb başlatılıyor"):
                await self.don.readsb("start")
            async with self._adim("Uçak verisi bekleniyor"):
                for _ in range(30):
                    if self.aircraft_taze():
                        break
                    await asyncio.sleep(0.5)
                else:
                    raise RuntimeError("readsb çalışıyor ama aircraft.json güncellenmiyor")
        elif yeni == "cihaz433":
            self.boru = Boru433(self.don, self.yayinla, self.cihazlar)
            await self.boru.baslat(self._adim)
        else:
            self.boru = BoruSpektrum(self.don, self.yayinla, self.spektrum_ayar)
            await self.boru.baslat(self._adim)

    async def _kurtar(self):
        """Hata olursa her şeyi kapatıp uçak moduna dön; readsb mutlaka çalışsın."""
        try:
            if self.boru:
                await self.boru.durdur()
        except Exception:
            pass
        self.boru = None
        try:
            async with self._adim("Güvenli moda dönülüyor: readsb başlatılıyor"):
                if not await self.don.readsb_aktif():
                    await self.don.readsb("start")
        except Exception as e:
            self.hata += f" | readsb de başlatılamadı: {e}. Pi'de elle çalıştırın: sudo systemctl start readsb"
        self.mod, self.mod_bas = "ucak", time.time()

    async def kapanis(self):
        if self.boru:
            await self.boru.durdur()
            self.boru = None
        if not await self.don.readsb_aktif():
            # Servis kapanırken systemd readsb'yi bizim kapanmamızdan sonraya sıralar; beklersek
            # ikimiz de birbirini bekler. İsteği sıraya bırakıp en fazla 3 sn bekle; iş systemd'de kalır.
            try:
                await asyncio.wait_for(self.don.readsb("start"), 3)
            except asyncio.TimeoutError:
                log.info("readsb başlatma isteği sıraya alındı (arayüz kapanırken)")
