"""Bajo y piano reales: notas de Basic Pitch frente a las anotadas, con el instrumento solo y
como stem separado de una mezcla.

- bajo:  IDMT-SMT-Bass-Single-Track (17 líneas de bajo eléctrico; CC BY-NC-ND, solo se evalúa)
- piano: Saarland Music Data (piezas clásicas con MIDI sincronizado)
Acierto = inicio a ±50 ms y altura a ±50 cents. El stem sale de mezclar el instrumento (−3 dB bajo,
−6 dB piano) con batería de MDB Drums (−3 dB), voz de Vocadito (−4 dB) y un acompañamiento de
guitarra de GuitarSet (−6 dB), separar con HTDemucs de 6 stems y tomar el stem del instrumento.

uso: notes_inst.py bajo|piano [ajuste|prueba]    (ajuste = pares, prueba = impares)
     MN_VARIANTS='{"nombre": {parámetros}}' añade variantes; MN_SOURCES=solo,stem"""
import glob
import json
import os
import re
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

SR = 44100
SECONDS = 30
kind = sys.argv[1] if len(sys.argv) > 1 else "bajo"
part = sys.argv[2] if len(sys.argv) > 2 else "ajuste"
# Lo que hace la aplicación (crates: app/src-tauri/src/transcribe.rs, `poly_cleanup`).
APP = {
    "bajo": {"clean": True, "min_hz": 38, "max_hz": 420, "max_voices": 2, "quiet": 0.35},
    "piano": {"clean": True, "max_voices": 10, "quiet": 0.3},
}[kind]
VARIANTS = {"sin limpiar": {}, "app": APP}
VARIANTS.update(json.loads(os.environ.get("MN_VARIANTS", "{}")))
STEM = {"bajo": "bass", "piano": "piano"}[kind]
GAIN = {"bajo": -3, "piano": -6}[kind]


def cases():
    out = []
    if kind == "bajo":
        base = os.path.join(DATA, "bass", "x")
        for xml in sorted(glob.glob(os.path.join(base, "annotation", "*.xml"))):
            s = open(xml, encoding="utf-8").read()
            ev = re.findall(r"<pitch>(\d+)</pitch>\s*<onsetSec>([\d.]+)</onsetSec>", s)
            out.append((os.path.basename(xml)[:-4], os.path.join(base, "audio", os.path.basename(xml)[:-4] + ".wav"), sorted((float(t), int(p)) for p, t in ev)))
    else:
        for wav in sorted(glob.glob(os.path.join(DATA, "smd", "*.wav"))):
            rows = open(wav[:-4] + ".csv", encoding="utf-8").read().splitlines()[1:]
            ref = sorted((float(r.split(";")[0]), int(r.split(";")[2])) for r in rows if r.strip())
            out.append((os.path.basename(wav)[:-4], wav, ref))
    return out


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
    y = y[int(offset * SR) : int((offset + seconds) * SR)]
    n = int(seconds * SR)
    if len(y) < n:
        y = np.tile(y, -(-n // max(len(y), 1)))[:n]
    return y / max(np.abs(y).max(), 1e-6)


def gain(db):
    return 10 ** (db / 20)


all_cases = cases()
chosen = [c for i, c in enumerate(all_cases) if (i % 2 == 0) == (part == "ajuste")]
drums = sorted(glob.glob(os.path.join(DATA, "mdb", "audio__drum_only__*.wav")))
voices = sorted(glob.glob(os.path.join(DATA, "vocadito", "x", "Audio", "*.wav")))
guitars = sorted(glob.glob(os.path.join(DATA, "guitarset", "audio", "*_comp_mic.wav")))
job = Job("e", "e", lambda *a, **k: None)
work = Path(DATA) / f"mix_{kind}"
work.mkdir(exist_ok=True)
sep = SeparateTask(ModelManager())
notes = NotesTask(ModelManager(Path(tempfile.mkdtemp())))
sources = os.environ.get("MN_SOURCES", "solo,stem").split(",")
tot = {(s, k): [0, 0, 0] for s in sources for k in VARIANTS}
for i, (name, wav, ref) in enumerate(chosen):
    ref = [(t, p) for t, p in ref if t < SECONDS]
    paths = {"solo": wav}
    if "stem" in sources:
        out = work / name
        if not list(out.glob(f"{STEM}.*")):
            inst = load(wav, SECONDS)
            mix = gain(GAIN) * inst + gain(-3) * load(drums[i % len(drums)], SECONDS, 5) + gain(-4) * load(voices[i % len(voices)], SECONDS) + gain(-6) * load(guitars[i % len(guitars)], SECONDS)
            mix *= 0.9 / np.abs(mix).max()
            mp = work / f"{name}_mix.wav"
            sf.write(mp, mix, SR, subtype="PCM_24")
            sep.run({"model_id": "htdemucs_6s", "input": str(mp), "output_dir": str(out), "device": "cuda"}, job)
        paths["stem"] = str(next(out.glob(f"{STEM}.*")))
    for src in sources:
        for key, extra in VARIANTS.items():
            p = {"input": paths[src], "bends": "none", **extra}
            if SECONDS and src == "solo":
                clip = work / f"{name}_solo30.wav"
                if not clip.exists():
                    sf.write(clip, load(wav, SECONDS) * 0.9, SR, subtype="PCM_24")
                p["input"] = str(clip)
            r = notes.run(p, job)
            est = [(n["start"], n["pitch"]) for n in r["notes"] if n["start"] < SECONDS]
            t = tot[(src, key)]
            t[0] += match(est, ref)
            t[1] += len(est)
            t[2] += len(ref)
    print(name, i + 1, len(chosen), flush=True)
print(f"{chr(10)}{'entrada':<8}{'variante':<24}{'notas':>7}{'precisión':>11}{'recall':>9}{'F1':>8}")
for (src, key), (tp, ne, nr) in tot.items():
    p, r = tp / max(ne, 1), tp / max(nr, 1)
    print(f"{src:<8}{key:<24}{ne:>7}{p*100:>10.1f}%{r*100:>8.1f}%{2*p*r/max(p+r,1e-9)*100:>8.1f}%")
