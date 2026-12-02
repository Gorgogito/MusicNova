"""Cambia el timbre de una voz con Seed-VC (modelo de voz cantada, 44,1 kHz). Se ejecuta
con el Python del entorno de Seed-VC, no con el del worker:

    python seedvc_runner.py parametros.json

Parámetros (JSON): checkpoints (carpeta del modelo `seed_vc_f0`), source (voz a
convertir), reference (grabación de la voz de destino), output (wav), steps (pasos de
difusión), semitones (transposición), auto_f0 (ajustar el tono a la voz de referencia),
cfg (guía), fp16.

Salida por stdout, una línea por evento:
    MN-PROGRESS <0–1> <mensaje>
    MN-RESULT <json>
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
import types
from pathlib import Path


def emit(kind: str, payload) -> None:
    sys.stdout.write(f"MN-{kind} {payload}\n")
    sys.stdout.flush()


def progress(value: float, message: str) -> None:
    emit("PROGRESS", f"{value:.3f} {message}")


def main() -> int:
    params = json.load(open(sys.argv[1], encoding="utf-8"))
    ck = Path(params["checkpoints"])
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    progress(0.02, "cargando Seed-VC")

    import soundfile as sf
    import torch
    import torchaudio
    import yaml

    # Los pesos se verificaron con SHA-256 al descargarlos; torch 2.6+ rechaza por defecto los
    # checkpoints que guardan algo más que tensores.
    _load = torch.load
    torch.load = lambda *a, **k: _load(*a, **{**k, "weights_only": False})  # type: ignore[assignment]

    import inference  # del código de Seed-VC (PYTHONPATH)

    local = {"rmvpe.pt": ck / "rmvpe" / "rmvpe.pt", "campplus_cn_common.bin": ck / "campplus" / "campplus_cn_common.bin"}
    inference.load_custom_model_from_hf = lambda repo, filename="", config_filename=None: str(local[filename])

    written: list[Path] = []

    def save(path, wave, sr):  # torchaudio.save necesita un backend extra que aquí no se instala
        data = wave.detach().cpu().numpy()
        data = data.T if data.ndim == 2 else data
        sf.write(path, data, sr)
        written.append(Path(path))

    torchaudio.save = save  # type: ignore[assignment]

    with tempfile.TemporaryDirectory(prefix="mn_seedvc_") as tmp:
        config = yaml.safe_load(open(ck / "seedvc" / "config_f0_44k.yml", encoding="utf-8"))
        config["model_params"]["vocoder"]["name"] = str(ck / "bigvgan")
        config["model_params"]["speech_tokenizer"]["name"] = str(ck / "whisper-small")
        cfg_path = Path(tmp) / "config.yml"
        cfg_path.write_text(yaml.safe_dump(config), encoding="utf-8")

        args = types.SimpleNamespace(
            source=params["source"],
            target=params["reference"],
            output=tmp,
            diffusion_steps=int(params.get("steps", 30)),
            length_adjust=1.0,
            inference_cfg_rate=float(params.get("cfg", 0.7)),
            f0_condition=True,
            auto_f0_adjust=bool(params.get("auto_f0", True)),
            semi_tone_shift=int(params.get("semitones", 0)),
            checkpoint=str(ck / "seedvc" / "DiT_f0_44k.pth"),
            config=str(cfg_path),
            fp16=bool(params.get("fp16", True)),
        )
        started = time.monotonic()
        progress(0.05, "convirtiendo la voz")

        # Avance por trozos: Seed-VC convierte ventanas de 30 s (menos la referencia) y llama al
        # vocoder una vez por ventana, así que se cuenta ahí y se estima el total por la duración.
        sr_f0, hop_f0 = 44100, 512
        window = sr_f0 // hop_f0 * 30
        ref_frames = min(sf.info(params["reference"]).duration, 25.0) * sr_f0 / hop_f0
        src_frames = sf.info(params["source"]).duration * sr_f0 / hop_f0
        total_chunks = max(1, -(-int(src_frames) // max(1, int(window - ref_frames))))
        done = {"n": 0}
        load_models = inference.load_models

        def load_with_progress(a):
            loaded = list(load_models(a))
            vocoder = loaded[3]

            def counted(x):
                y = vocoder(x)
                done["n"] += 1
                progress(0.08 + 0.9 * min(1.0, done["n"] / total_chunks), "convirtiendo la voz")
                return y

            loaded[3] = counted
            return tuple(loaded)

        inference.load_models = load_with_progress
        inference.main(args)
        if not written:
            raise RuntimeError("Seed-VC no produjo audio")
        out = Path(params["output"])
        out.parent.mkdir(parents=True, exist_ok=True)
        data, sr = sf.read(str(written[-1]), always_2d=False)
        sf.write(str(out), data, sr, subtype="PCM_24")
    emit("RESULT", json.dumps({"output": str(out), "sample_rate": int(sr), "seconds": round(time.monotonic() - started, 1)}))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # noqa: BLE001 - el worker muestra el mensaje
        emit("ERROR", json.dumps(f"{type(e).__name__}: {e}"))
        raise
