r"""MLP mimarisinin rapor için görselini çizer.

Çıktı: output/gercek/mlp_mimarisi.png (300 dpi) ve .pdf (vektör).
Katman boyutları ve normalizasyon bilgisi model/dagitim/model.json'dan okunur.
Çalıştırma: .\.venv\Scripts\python model\mimari_gorsel.py
"""
import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection

KOK = Path(__file__).resolve().parent.parent

# Rapor İngilizce: girdi adlarının görseldeki karşılıkları
ETIKETLER = {
    "log10_mesafe_km": r"$\log_{10}$ distance (km)",
    "sin_azimut": "sin(azimuth)",
    "cos_azimut": "cos(azimuth)",
    "yukseklik_acisi_deg": "Elevation angle (°)",
    "irtifa_km": "Altitude (km)",
    "kat_diger": "Category: other",
}

RENK_SUREKLI = "#2a6f97"
RENK_KATEGORI = "#a3b18a"
RENK_GIZLI = "#6c757d"
RENK_CIKTI = "#d1495b"
RENK_KENAR = "#9aa0a6"
RENK_YAZI = "#222222"


def katman_y(n, aralik):
    """n düğümü 0 etrafında ortalanmış dikey konumlara yerleştirir (yukarıdan aşağı)."""
    return [(n - 1) / 2 * aralik - i * aralik for i in range(n)]


def ciz(model_json, cikti):
    bilgi = json.loads(Path(model_json).read_text(encoding="utf-8"))
    adlar = bilgi["ozellik_adlari"]
    agirlik = json.loads((Path(model_json).parent / "agirliklar.json").read_text(encoding="utf-8"))
    gizli = [len(k["b"]) if "b" in k else None for k in agirlik["katmanlar"]]
    boyutlar = [len(adlar)] + gizli
    assert None not in boyutlar, "agirliklar.json beklenen biçimde değil"

    n_surekli = sum(1 for a in adlar if not a.startswith("kat_"))
    etiketler = [ETIKETLER.get(a, "Category: " + a[4:] if a.startswith("kat_") else a) for a in adlar]

    xler = [0.0, 1.6, 3.2, 4.8]
    araliklar = [0.52, 0.215, 0.43, 0.0]
    ykonum = [katman_y(n, s) for n, s in zip(boyutlar, araliklar)]

    fig, ax = plt.subplots(figsize=(10.5, 6.2))
    plt.rcParams["font.family"] = "DejaVu Sans"

    # bağlantılar (tam bağlı)
    for k in range(len(boyutlar) - 1):
        cizgiler = [[(xler[k], y1), (xler[k + 1], y2)] for y1 in ykonum[k] for y2 in ykonum[k + 1]]
        ax.add_collection(LineCollection(cizgiler, colors=RENK_KENAR, linewidths=0.35,
                                         alpha=0.28 if k else 0.22, zorder=1))

    # düğümler
    girdi_renk = [RENK_SUREKLI] * n_surekli + [RENK_KATEGORI] * (len(adlar) - n_surekli)
    renkler = [girdi_renk, [RENK_GIZLI] * boyutlar[1], [RENK_GIZLI] * boyutlar[2], [RENK_CIKTI]]
    olcek = [95, 55, 80, 180]
    for x, ys, r, s in zip(xler, ykonum, renkler, olcek):
        ax.scatter([x] * len(ys), ys, s=s, c=r, edgecolors="white", linewidths=0.8, zorder=3)

    # girdi etiketleri
    for y, e in zip(ykonum[0], etiketler):
        ax.text(-0.18, y, e, ha="right", va="center", fontsize=9, color=RENK_YAZI)

    # girdi grupları için köşeli parantez
    def parantez(y_ust, y_alt, metin, renk):
        x = -2.05
        ax.plot([x + 0.08, x, x, x + 0.08], [y_ust + 0.18, y_ust + 0.18, y_alt - 0.18, y_alt - 0.18],
                color=renk, lw=1.2)
        ax.text(x - 0.08, (y_ust + y_alt) / 2, metin, ha="right", va="center", fontsize=8.5,
                color=renk, rotation=90, linespacing=1.3)

    parantez(ykonum[0][0], ykonum[0][n_surekli - 1], "geometry\n(z-score normalized)", RENK_SUREKLI)
    parantez(ykonum[0][n_surekli], ykonum[0][-1], "aircraft category\n(one-hot, 0/1)", "#6b7d4f")

    # çıktı etiketi
    ax.annotate("", xy=(5.55, 0), xytext=(4.95, 0),
                arrowprops=dict(arrowstyle="-|>", color=RENK_CIKTI, lw=1.3))
    ax.text(5.65, 0.12, "Expected RSSI", ha="left", va="bottom", fontsize=10.5,
            color=RENK_YAZI, weight="bold")
    ax.text(5.65, -0.05, r"$\hat{y}\cdot\sigma_y + \mu_y$  (dBFS)", ha="left", va="top",
            fontsize=9, color=RENK_YAZI)

    # katman başlıkları (altta)
    parametre = [None] + [boyutlar[i] * boyutlar[i + 1] + boyutlar[i + 1] for i in range(3)]
    basliklar = [
        f"Input\n{boyutlar[0]} features",
        f"Dense {boyutlar[1]}\nReLU",
        f"Dense {boyutlar[2]}\nReLU",
        f"Dense {boyutlar[3]}\nlinear",
    ]
    y_alt = min(min(ys) for ys in ykonum) - 0.75
    for x, b, p in zip(xler, basliklar, parametre):
        ax.text(x, y_alt, b, ha="center", va="top", fontsize=9.5, color=RENK_YAZI, weight="bold",
                linespacing=1.3)
        if p:
            ax.text(x, y_alt - 0.72, f"{p:,} params", ha="center", va="top", fontsize=8.5,
                    color="#555555")

    toplam = sum(p for p in parametre if p)
    ax.text(2.4, y_alt - 1.45,
            f"Total {toplam:,} parameters  ·  int8 LiteRT model: "
            f"{bilgi['ozet']['int8_bayt'] / 1000:.1f} KB  ·  test RMSE "
            f"{bilgi['ozet']['test_rmse_mlp_db']:.2f} dB",
            ha="center", va="top", fontsize=9, color="#555555", style="italic")

    ax.set_xlim(-3.0, 7.4)
    ax.set_ylim(y_alt - 1.95, max(max(ys) for ys in ykonum) + 0.4)
    ax.axis("off")
    fig.tight_layout()

    cikti = Path(cikti)
    cikti.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(cikti.with_suffix(".png"), dpi=300, bbox_inches="tight", facecolor="white")
    fig.savefig(cikti.with_suffix(".pdf"), bbox_inches="tight", facecolor="white")
    print("yazıldı:", cikti.with_suffix(".png"), cikti.with_suffix(".pdf"))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--model", default=KOK / "model" / "dagitim" / "model.json")
    p.add_argument("--cikti", default=KOK / "output" / "gercek" / "mlp_mimarisi")
    a = p.parse_args()
    ciz(a.model, a.cikti)
