"""Eğitilmiş modeli Pi'deki arayüzün kullanacağı biçimde paketler.

output/gercek/ → model/dagitim/
    model_int8.tflite   LiteRT int8 model (Pi'de ai-edge-litert varsa kullanılır)
    agirliklar.json     aynı MLP'nin float32 ağırlıkları (LiteRT yoksa numpy ile çalışır)
    model.json          özellik adları, normalizasyon, baseline, skor eşiği ve pencere

Dağıtım klasöründe istasyon koordinatı ya da ham veri YOKTUR; repoya girebilir.

Kullanım:
    .venv\\Scripts\\python model\\dagitim_hazirla.py --model output\\gercek
"""
import argparse
import json
import os
import shutil
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

import numpy as np

import ozellikler as oz


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--model", default="output/gercek")
    p.add_argument("--hedef", default=str(Path(__file__).with_name("dagitim")))
    a = p.parse_args()
    kaynak, hedef = Path(a.model), Path(a.hedef)
    hedef.mkdir(parents=True, exist_ok=True)

    norm = json.loads((kaynak / "normalizasyon.json").read_text(encoding="utf-8"))
    deg = json.loads((kaynak / "degerlendirme.json").read_text(encoding="utf-8"))
    don = json.loads((kaynak / "donusum.json").read_text(encoding="utf-8"))
    met = json.loads((kaynak / "metrikler.json").read_text(encoding="utf-8"))

    import keras
    model = keras.models.load_model(kaynak / "model.keras")
    katmanlar = []
    for k in model.layers:
        w = k.get_weights()
        if w:
            katmanlar.append({"W": np.asarray(w[0]).round(7).tolist(),
                              "b": np.asarray(w[1]).round(7).tolist(),
                              "aktivasyon": k.get_config().get("activation", "linear")})
    (hedef / "agirliklar.json").write_text(json.dumps({"katmanlar": katmanlar}), encoding="utf-8")

    bilgi = {
        "ozellik_adlari": norm["ozellik_adlari"],
        "x_ort": norm["x_ort"], "x_std": norm["x_std"],
        "y_ort": norm["y_ort"], "y_std": norm["y_std"],
        "baseline": norm["baseline"],
        "egitim_gunleri": [norm["gunler"]["egitim"][0], norm["gunler"]["egitim"][-1]],
        "skor": {
            "pencere_s": int(deg["pencere"].rstrip("s")), "min_satir": deg["min_satir"],
            "mlp": {k: deg["mlp"][k] for k in ("z_ort", "z_std", "esik_abs_z")},
            "baseline": {k: deg["baseline"][k] for k in ("z_ort", "z_std", "esik_abs_z")},
        },
        "ozet": {
            "test_rmse_mlp_db": met["test"]["rmse_mlp_db"],
            "test_rmse_baseline_db": met["test"]["rmse_baseline_db"],
            "auc_mlp": {k: v["auc"] for k, v in deg["mlp"]["kaydirma"].items()},
            "auc_baseline": {k: v["auc"] for k, v in deg["baseline"]["kaydirma"].items()},
            "int8_bayt": don["boyut_bayt"]["tflite_int8"],
            "int8_rmse_kaybi_db": don["rmse_kaybi_db"],
        },
    }
    (hedef / "model.json").write_text(json.dumps(bilgi, indent=1, ensure_ascii=False), encoding="utf-8")
    shutil.copy2(kaynak / "model_int8.tflite", hedef / "model_int8.tflite")

    # numpy ileri geçişi keras ile aynı sonucu veriyor mu?
    rng = np.random.default_rng(0)
    X = rng.normal(size=(500, len(oz.OZELLIK_ADLARI))).astype(np.float32)
    beklenen = model.predict(X, verbose=0).ravel()
    h = X
    for k in katmanlar:
        h = h @ np.array(k["W"], np.float32) + np.array(k["b"], np.float32)
        if k["aktivasyon"] == "relu":
            h = np.maximum(h, 0)
    fark = float(np.max(np.abs(h.ravel() - beklenen)))
    print(f"Paket yazıldı: {hedef}")
    print(f"numpy ile keras arasındaki en büyük fark: {fark:.2e} (normalize birimde)")
    if fark > 1e-4:
        raise SystemExit("HATA: numpy ileri geçişi keras ile uyuşmuyor")


if __name__ == "__main__":
    main()
