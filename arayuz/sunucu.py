#!/usr/bin/env python3
"""RF Gözcü birleşik arayüz sunucusu (aiohttp, port 8080).

Pi'de (servis olarak):
    ~/rfgozcu/venv/bin/python ~/rfgozcu/arayuz/sunucu.py
Bilgisayarda deneme (kayıtlı veriyi oynatır, donanımı taklit eder):
    .venv\\Scripts\\python arayuz\\sunucu.py --kaynak tekrar --veri logs --donanim simule

Güvenlik: uçak modundan çıkıldığında ve OTOMATIK_DONUS_S boyunca hiçbir
tarayıcı bağlı kalmazsa sunucu kendiliğinden uçak moduna döner; kapanırken de
readsb'yi yeniden başlatır. Böylece veri toplama unutularak durmuş kalmaz.
"""
import argparse
import asyncio
import json
import logging
import time
from pathlib import Path

import yaml
from aiohttp import web

from donanim import (GECERLI_HIZLAR, GECERLI_KAZANCLAR, MOD_ADLARI, SURELER, CihazListesi,
                     GercekDonanim, ModYoneticisi, SimuleDonanim, spektrum_ayar_dogrula)
from kaynaklar import DILIM_S, CanliKaynak, HamTekrarKaynak, TekrarKaynak
from skor import PROJE, Model, UcakTakip, oz

ARAYUZ = Path(__file__).resolve().parent
STATIK = ARAYUZ / "static"
AYAR_DOSYASI = ARAYUZ / "ayar.yaml"          # gitignore'da: arayüzden girilen istasyon
HAM_KLASOR = Path("~/rfgozcu/ham").expanduser()  # kaydedici/ham_kayit.py'nin klasörü


def ham_kayit_suruyor():
    """Ham kayıt sürüyor mu? Servis ya da arka plan süreci olarak başlatılmış olabilir; bu yüzden
    BITIS zamanına ve son dosyanın 2 dk içinde yazılmış olmasına bakılır."""
    try:
        if time.time() >= float((HAM_KLASOR / "BITIS").read_text().split()[0]):
            return False
        son = max(d.stat().st_mtime for d in HAM_KLASOR.glob("*.jsonl.gz"))
        return time.time() - son < 120
    except (OSError, ValueError):
        return False
OTOMATIK_DONUS_S = 180
ISTASYON_ALANLARI = ("enlem", "boylam", "zemin_rakimi_m", "anten_yerden_yukseklik_m")

log = logging.getLogger("arayuz")


def istasyon_ham_oku(yol):
    ayar = yaml.safe_load(Path(yol).read_text(encoding="utf-8-sig")) or {}
    ist = ayar.get("istasyon", ayar) or {}
    return {k: ist.get(k) for k in ISTASYON_ALANLARI}


def istasyon_hesapla(ham):
    if not ham or any(ham.get(k) is None for k in ISTASYON_ALANLARI):
        return None
    if float(ham["enlem"]) == 0 and float(ham["boylam"]) == 0:
        return None
    return {"enlem": float(ham["enlem"]), "boylam": float(ham["boylam"]),
            "anten_rakim_m": float(ham["zemin_rakimi_m"]) + float(ham["anten_yerden_yukseklik_m"])}


class Uygulama:
    def __init__(self, a):
        self.a = a
        self.istemciler = set()
        self.istemci_yok_bas = time.time()
        self.model = Model()
        self.ist_ham, self.ist_kaynak = self._istasyon_bul()
        self.takip = UcakTakip(self.model, istasyon_hesapla(self.ist_ham))
        if a.kaynak == "tekrar":
            self.kaynak = TekrarKaynak(a.veri, gun=a.gun, baslangic_saat=a.saat)
        elif a.kaynak == "ham":
            self.kaynak = HamTekrarKaynak(a.veri, gun=a.gun, baslangic_saat=a.saat)
        else:
            self.kaynak = CanliKaynak(a.aircraft)
        self.tekrar_isit()
        self.don = SimuleDonanim() if a.donanim == "simule" else GercekDonanim()
        self.cihazlar = CihazListesi()
        self.mod = ModYoneticisi(self.don, self.yayinla, self.cihazlar, self.aircraft_taze)
        self.readsb = None
        self.sudo = None              # readsb'yi şifresiz durdurma izni (mod geçişi için şart)
        self.kaydedici = None         # rf-logger açık mı (veri toplama sürüyor mu)
        self.gorevler = []

    def tekrar_isit(self):
        """Kayıt tekrarında zamana atlandığında: uçak takibini sıfırla ve atlanan andan önceki
        görüntüleri (ham kayıtta 60 sn) zaman damgalarıyla işle; ekran ve skorlar hemen dolsun."""
        if self.kaynak.ad != "tekrar":
            return
        self.takip.ucaklar.clear()
        self.takip.sahte.clear()
        simdi, tp = time.time(), self.kaynak.oynatma_zamani()
        for t, liste in self.kaynak.isinma():
            self.takip.guncelle(simdi - (tp - t), liste)

    async def sudo_kontrol(self):
        try:
            self.sudo = await self.don.sudo_izni()
        except Exception:
            self.sudo = None

    def _istasyon_bul(self):
        adaylar = [Path(self.a.istasyon)] if self.a.istasyon else [
            AYAR_DOSYASI, PROJE / "kaydedici" / "config.yaml", PROJE / "model" / "istasyon.yaml"]
        if self.a.kaynak == "ham" and not self.a.istasyon:
            # ham kayıt balkonda yapıldı: arayüzden girilmiş (ör. okul) konum değil, balkon kullanılmalı
            adaylar = adaylar[1:] + adaylar[:1]
        for yol in adaylar:
            if yol.exists():
                ham = istasyon_ham_oku(yol)
                if istasyon_hesapla(ham):
                    return ham, yol.name
        return {k: None for k in ISTASYON_ALANLARI}, None

    def aircraft_taze(self):
        taze = self.kaynak.oku()[2]
        if self.don.ad == "simule":
            taze = taze and self.don._readsb
        return taze

    # --- yayın
    async def yayinla(self, mesaj):
        if not self.istemciler:
            return
        metin = json.dumps(mesaj, ensure_ascii=False, separators=(",", ":"))
        for ws in list(self.istemciler):
            try:
                await ws.send_str(metin)
            except Exception:
                self.istemciler.discard(ws)

    def durum(self):
        sicaklik = None
        try:
            sicaklik = round(int(Path("/sys/class/thermal/thermal_zone0/temp").read_text()) / 1000, 1)
        except (OSError, ValueError):
            pass
        return {"tip": "durum", "kaynak": self.kaynak.ad, "donanim": self.don.ad,
                "istasyon": self.ist_ham, "istasyon_kaynak": self.ist_kaynak,
                "istasyon_tamam": self.takip.istasyon is not None, "model": self.model.ozet(),
                "readsb": self.readsb, "sudo": self.sudo, "kaydedici": self.kaydedici,
                "sicaklik": sicaklik, "istemci": len(self.istemciler),
                "otomatik_donus_s": OTOMATIK_DONUS_S, "mod_adlari": MOD_ADLARI,
                "secenekler": {"hizlar": GECERLI_HIZLAR, "kazanclar": GECERLI_KAZANCLAR, "sureler": SURELER},
                "tekrar": self.kaynak.bilgi() if self.kaynak.ad == "tekrar" else None}

    # --- döngüler
    async def ucak_dongusu(self):
        while True:
            await asyncio.sleep(1.0)
            if self.mod.mod != "ucak" or self.mod.gecis:
                continue
            try:
                _, liste, taze = self.kaynak.oku()
                if self.don.ad == "simule" and not self.don._readsb:
                    liste, taze = [], False
                self.takip.guncelle(time.time(), liste)
                # sinyali alınan ama konum bildirmeyen uçaklar (tar1090 tablosundaki gibi listelenir)
                konumsuz = [{"id": u["hex"], "cagri": (u.get("cagri") or "").strip(), "kategori": u.get("category") or "",
                             "irtifa_ft": u.get("alt_baro"), "rssi": u.get("rssi"), "gizli": bool(u.get("gizli")),
                             "squawk": (u.get("detay") or {}).get("squawk"),
                             "mesaj": (u.get("detay") or {}).get("messages"), "seen": (u.get("detay") or {}).get("seen")}
                            for u in liste if u.get("lat") is None or u.get("lon") is None]
                await self.yayinla({"tip": "ucaklar", "t": time.time(), "taze": taze,
                                    "ham": len(liste), "konumlu": len(liste) - len(konumsuz), "konumsuz": konumsuz,
                                    "liste": self.takip.liste(),
                                    "tekrar": self.kaynak.bilgi() if self.kaynak.ad == "tekrar" else None,
                                    "cikarim_us": self.model.ozet()["cikarim_us"]})
            except Exception:
                log.exception("uçak döngüsü")

    async def durum_dongusu(self):
        while True:
            try:
                self.readsb = await self.don.readsb_aktif()
                self.kaydedici = (await self.don.servis_aktif("rf-logger")
                                  or ham_kayit_suruyor())
                await self.yayinla(self.durum())
                if (self.mod.mod != "ucak" and not self.mod.gecis and not self.istemciler
                        and time.time() - self.istemci_yok_bas > OTOMATIK_DONUS_S):
                    log.info("Bağlı tarayıcı yok; uçak moduna otomatik dönülüyor")
                    await self.mod.degistir("ucak")
            except Exception:
                log.exception("durum döngüsü")
            await asyncio.sleep(5)

    # --- HTTP
    async def sayfa(self, request):
        return web.FileResponse(STATIK / "index.html", headers={"Cache-Control": "no-cache"})

    async def ws(self, request):
        ws = web.WebSocketResponse(heartbeat=20)
        await ws.prepare(request)
        self.istemciler.add(ws)
        await self.sudo_kontrol()     # sayfa her açıldığında: izin sonradan eklenmiş olabilir
        try:
            await ws.send_str(json.dumps(self.durum(), ensure_ascii=False))
            await ws.send_str(json.dumps({"tip": "mod", **self.mod.durum()}, ensure_ascii=False))
            await ws.send_str(json.dumps({"tip": "baslangic", "ucaklar": self.takip.baslangic(),
                                          "cihazlar": self.cihazlar.liste()}, ensure_ascii=False))
            async for _ in ws:
                pass
        finally:
            self.istemciler.discard(ws)
            if not self.istemciler:
                self.istemci_yok_bas = time.time()
        return ws

    async def _govde(self, request):
        try:
            return await request.json()
        except ValueError:
            raise web.HTTPBadRequest(text="JSON bekleniyor")

    async def api_durum(self, request):
        return web.json_response({**self.durum(), "mod": self.mod.durum()})

    async def api_mod(self, request):
        g = await self._govde(request)
        yeni = g.get("mod")
        if yeni not in MOD_ADLARI:
            return web.json_response({"hata": "Bilinmeyen mod"}, status=400)
        if self.mod.kilit.locked():
            return web.json_response({"hata": "Başka bir mod geçişi sürüyor"}, status=409)
        try:
            sp = spektrum_ayar_dogrula(g.get("spektrum") or {}, self.mod.spektrum_ayar)
        except (ValueError, TypeError) as e:
            return web.json_response({"hata": str(e)}, status=400)
        asyncio.create_task(self.mod.degistir(yeni, sp))
        return web.json_response({"tamam": True}, status=202)

    async def api_istasyon(self, request):
        g = await self._govde(request)
        try:
            ham = {k: float(g[k]) for k in ISTASYON_ALANLARI}
        except (KeyError, TypeError, ValueError):
            return web.json_response({"hata": "Dört alan da sayı olmalı"}, status=400)
        if not (-90 <= ham["enlem"] <= 90 and -180 <= ham["boylam"] <= 180):
            return web.json_response({"hata": "Enlem −90…90, boylam −180…180 olmalı"}, status=400)
        if not (-100 <= ham["zemin_rakimi_m"] <= 5000 and 0 <= ham["anten_yerden_yukseklik_m"] <= 300):
            return web.json_response({"hata": "Rakım ya da anten yüksekliği makul değil"}, status=400)
        AYAR_DOSYASI.write_text("# Arayüzden girilen istasyon bilgisi. GİZLİ: repoya girmez.\n"
                                + yaml.safe_dump({"istasyon": ham}, allow_unicode=True), encoding="utf-8")
        self.ist_ham, self.ist_kaynak = ham, AYAR_DOSYASI.name
        self.takip.istasyon_ayarla(istasyon_hesapla(ham))
        await self.yayinla(self.durum())
        return web.json_response({"tamam": True})

    async def api_sahte(self, request):
        g = await self._govde(request)
        if self.mod.mod != "ucak":
            return web.json_response({"hata": "Simülasyon yalnızca uçak modunda çalışır"}, status=409)
        try:
            km, yon, rampa = float(g["km"]), float(g["yon"]), float(g.get("rampa_s", 0))
            if not (1 <= km <= 300 and 0 <= rampa <= 180):
                raise ValueError
            self.takip.sahte_ekle(str(g["id"]), km, yon, rampa)
        except KeyError as e:
            return web.json_response({"hata": str(e).strip("'\"")}, status=404)
        except (TypeError, ValueError):
            return web.json_response({"hata": "km 1–300, rampa 0–180 sn olmalı"}, status=400)
        return web.json_response({"tamam": True})

    async def api_sahte_kaldir(self, request):
        g = await self._govde(request)
        self.takip.sahte_kaldir(g.get("id"))
        return web.json_response({"tamam": True})

    async def api_tekrar_bilgi(self, request):
        if self.kaynak.ad != "tekrar":
            return web.json_response({"hata": "Kayıt tekrarı açık değil"}, status=409)
        t0, t1 = self.kaynak.aralik()
        return web.json_response({"t0": t0, "t1": t1, "dilim_s": DILIM_S,
                                  "yogunluk": self.kaynak.yogunluk(), **self.kaynak.bilgi()})

    async def api_tekrar_git(self, request):
        if self.kaynak.ad != "tekrar":
            return web.json_response({"hata": "Kayıt tekrarı açık değil"}, status=409)
        g = await self._govde(request)
        t0, t1 = self.kaynak.aralik()
        try:
            t = float(g["t"])
        except (KeyError, TypeError, ValueError):
            return web.json_response({"hata": "Zaman (t, UTC saniye) gerekli"}, status=400)
        if not t0 <= t <= t1:
            return web.json_response({"hata": "Seçilen zaman kaydın dışında"}, status=400)
        self.kaynak.git(t)
        self.tekrar_isit()
        await self.yayinla({"tip": "baslangic", "ucaklar": self.takip.baslangic(), "cihazlar": self.cihazlar.liste()})
        await self.yayinla(self.durum())
        return web.json_response({"tamam": True, **self.kaynak.bilgi()})

    async def api_spektrum(self, request):
        g = await self._govde(request)
        try:
            ayar = spektrum_ayar_dogrula(g, self.mod.spektrum_ayar)
        except (ValueError, TypeError) as e:
            return web.json_response({"hata": str(e)}, status=400)
        if self.mod.mod == "spektrum":
            if self.mod.kilit.locked():
                return web.json_response({"hata": "Alıcı şu an yeniden ayarlanıyor"}, status=409)
            asyncio.create_task(self.mod.degistir("spektrum", ayar))
        else:
            self.mod.spektrum_ayar = ayar
        return web.json_response({"tamam": True, "ayar": ayar})

    # --- yaşam döngüsü
    async def acilis(self, app):
        try:
            await self.mod.acilis()
        except Exception:
            log.exception("readsb açılışta başlatılamadı")
        await self.sudo_kontrol()
        if self.sudo is False:
            log.warning("sudo izni yok: mod geçişleri çalışmaz (bkz. arayuz/README.md)")
        self.gorevler = [asyncio.create_task(self.ucak_dongusu()), asyncio.create_task(self.durum_dongusu())]

    async def kapanis(self, app):
        for g in self.gorevler:
            g.cancel()
        try:
            await self.mod.kapanis()
        except Exception:
            log.exception("kapanışta readsb başlatılamadı")

    def uygulama(self):
        @web.middleware
        async def onbellek_yok(request, handler):
            yanit = await handler(request)
            if request.path.startswith("/static/"):
                yanit.headers["Cache-Control"] = "no-cache"
            return yanit

        app = web.Application(middlewares=[onbellek_yok])
        app.router.add_get("/", self.sayfa)
        app.router.add_get("/ws", self.ws)
        app.router.add_get("/api/durum", self.api_durum)
        app.router.add_post("/api/mod", self.api_mod)
        app.router.add_post("/api/istasyon", self.api_istasyon)
        app.router.add_post("/api/sahte", self.api_sahte)
        app.router.add_post("/api/sahte/kaldir", self.api_sahte_kaldir)
        app.router.add_post("/api/spektrum", self.api_spektrum)
        app.router.add_get("/api/tekrar", self.api_tekrar_bilgi)
        app.router.add_post("/api/tekrar", self.api_tekrar_git)
        app.router.add_static("/static", STATIK)
        app.on_startup.append(self.acilis)
        app.on_cleanup.append(self.kapanis)
        return app


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--port", type=int, default=8080)
    p.add_argument("--kaynak", choices=["canli", "tekrar", "ham"], default="canli",
                   help="ham: kaydedici/ham_kayit.py kaydını oynatır (--veri ~/rfgozcu/ham)")
    p.add_argument("--aircraft", default="/run/readsb/aircraft.json")
    p.add_argument("--veri", help="tekrar için CSV klasörü (varsayılan logs) ya da ham kayıt klasörü (varsayılan ~/rfgozcu/ham)")
    p.add_argument("--gun", help="tekrar edilecek gün (YYYY-AA-GG); varsayılan en son gün")
    p.add_argument("--saat", type=float, help="tekrarın başlayacağı UTC saat; varsayılan en kalabalık saat")
    p.add_argument("--donanim", choices=["gercek", "simule"], default="gercek")
    p.add_argument("--istasyon", help="istasyon dosyası (varsayılan: ayar.yaml → kaydedici/config.yaml)")
    a = p.parse_args()
    if a.veri is None:
        a.veri = str(Path("~/rfgozcu/ham").expanduser()) if a.kaynak == "ham" else str(PROJE / "logs")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    u = Uygulama(a)
    log.info("Model: %s | kaynak: %s | donanım: %s | istasyon: %s", u.model.motor, u.kaynak.ad,
             u.don.ad, "tamam" if u.takip.istasyon else "GİRİLMEMİŞ")
    web.run_app(u.uygulama(), port=a.port, print=lambda *_: log.info("Arayüz: http://0.0.0.0:%d", a.port))


if __name__ == "__main__":
    main()
