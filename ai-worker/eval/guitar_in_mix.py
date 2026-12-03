"""Guitarra dentro de una mezcla (GuitarSet + batería de MDB Drums + voz de Vocadito): se mezcla,
se separa con HTDemucs de 6 stems y se transcribe el stem de guitarra frente a las notas anotadas.

Mide cuánto pierde la transcripción con un stem real (con restos de batería y voz) frente a la
guitarra sola. Mezcla = guitarra a −6 dB, batería a −3 dB y voz a −4 dB respecto al pico de cada
una (guitarra de acompañamiento, como en una canción de pop-rock).
uso: guitar_in_mix.py [ajuste|prueba] [n_archivos]"""
import glob
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import DATA  # noqa: E402

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
import soxr  # noqa: E402

from musicnova_ai.jobs import Job  # noqa: E402
from musicnova_ai.models import ModelManager  # noqa: E402
from musicnova_ai.tasks.separation import SeparateTask  # noqa: E402
from musicnova_ai.tasks.transcription import NotesTask  # noqa: E402

ROOT = os.path.join(DATA, "guitarset")
SR = 44100
GUITAR_NEW = {**{"clean": True, "min_hz": 78, "max_hz": 1400, "max_voices": 6, "quiet": 0.35},
              "harmonic_ratio": 0.5, "min_note_ms": 90, "onset_threshold": 0.6}
GUITAR_OLD = {"clean": True, "min_hz": 78, "max_hz": 1400, "max_voices": 6, "quiet": 0.35}
VARIANTS = {"sin limpiar": {}, "0.2.0": GUITAR_OLD, "actual (0.2.1)": GUITAR_NEW}
VARIANTS.update(json.loads(os.environ.get("MN_VARIANTS", "{}")))


def reference(name):
    j = json.load(open(os.path.join(ROOT, "ann", name + ".jams"), encoding="utf-8"))
    return sorted((d["time"], d["value"]) for a in j["annotations"] if a["namespace"] == "note_midi" for d in a["data"])


def match(est, ref):
    used, tp = set(), 0
    for t, p in sorted(est):
        best = None
        for k, (rt, rp) in enumerate(ref):
            if k in used or abs(rt - t) > 0.05 or abs(rp - p) > 0.5:
                continue
            if best is None or abs(rt - t) < abs(ref[best][0] - t):
                best = k
        if best is not None:
            used.add(best)
            tp += 1
    return tp


def load(path, seconds, offset=0.0):
    y, sr = sf.read(path, always_2d=True)
    y = y.mean(axis=1)
    if sr != SR:
        y = soxr.resample(y, sr, SR)
    start = int(offset * SR)
    y = y[start : start + int(seconds * SR)]
    if len(y) < int(seconds * SR):  # se repite si es más corto
        y = np.tile(y, -(-int(seconds * SR) // max(len(y), 1)))[: int(seconds * SR)]
    return y / max(np.abs(y).max(), 1e-6)


def gain(db):
    return 10 ** (db / 20)


part = sys.argv[1] if len(sys.argv) > 1 else "ajuste"
limit = int(sys.argv[2]) if len(sys.argv) > 2 else 99
wavs = sorted(glob.glob(os.path.join(ROOT, "audio", "*_comp_mic.wav")))
wavs = (wavs[: len(wavs) // 2] if part == "ajuste" else wavs[len(wavs) // 2 :])[:limit]
drums = sorted(glob.glob(os.path.join(DATA, "mdb", "audio__drum_only__*.wav")))
voices = sorted(glob.glob(os.path.join(DATA, "vocadito", "x", "Audio", "*.wav")))
job = Job("e", "e", lambda *a, **k: None)
work = Path(DATA) / "guitar_in_mix"  # caché: las mezclas y los stems se reutilizan
work.mkdir(exist_ok=True)
sep = SeparateTask(ModelManager())
notes = NotesTask(ModelManager(Path(tempfile.mkdtemp())))
tot = {(src, k): [0, 0, 0] for src in os.environ.get("MN_SOURCES", "solo,stem").split(",") for k in VARIANTS}
for i, w in enumerate(wavs):
    name = os.path.basename(w).replace("_mic.wav", "")
    ref = reference(name)
    gtr = load(w, 30)
    mix = gain(-6) * gtr + gain(-3) * load(drums[i % len(drums)], 30, 5) + gain(-4) * load(voices[i % len(voices)], 30)
    mix *= 0.9 / np.abs(mix).max()
    mix_path = work / f"{name}_mix.wav"
    out = work / name
    if not list(out.glob("guitar.*")):
        sf.write(mix_path, mix, SR, subtype="PCM_24")
        sep.run({"model_id": "htdemucs_6s", "input": str(mix_path), "output_dir": str(out), "device": "cuda"}, job)
    stem = next(out.glob("guitar.*"))
    out4 = work / (name + "_4")
    if "otro4" in os.environ.get("MN_SOURCES", "") and not list(out4.glob("other.*")):
        sep.run({"model_id": "htdemucs", "input": str(mix_path), "output_dir": str(out4), "device": "cuda"}, job)
    other4 = next(out4.glob("other.*"), "")
    g6, sr6 = sf.read(str(stem))
    o6, _ = sf.read(str(next(out.glob("other.*"))))
    both = work / f"{name}_guitar_other.wav"
    sf.write(both, g6 + o6, sr6, subtype="PCM_24")
    for src, path in (("solo", w), ("stem", str(stem)), ("mix", str(mix_path)), ("guitar+otros", str(both)), ("otro4", str(other4))):
        if (src, next(iter(VARIANTS))) not in tot:
            continue
        for key, extra in VARIANTS.items():
            r = notes.run({"input": path, "bends": "none", **extra}, job)
            est = [(n["start"], n["pitch"]) for n in r["notes"]]
            t = tot[(src, key)]
            t[0] += match(est, ref)
            t[1] += len(est)
            t[2] += len(ref)
    print(name, i + 1, len(wavs), flush=True)
print(f"{chr(10)}{'entrada':<8}{'variante':<22}{'notas':>7}{'precisión':>11}{'recall':>9}{'F1':>8}")
for (src, key), (tp, ne, nr) in tot.items():
    p, r = tp / max(ne, 1), tp / max(nr, 1)
    print(f"{src:<8}{key:<22}{ne:>7}{p*100:>10.1f}%{r*100:>8.1f}%{2*p*r/max(p+r,1e-9)*100:>8.1f}%")
