"""Guitarra polifónica real (GuitarSet, CC BY 4.0): notas de Basic Pitch frente a las
notas anotadas por cuerda (acierto = inicio a ±50 ms y altura a ±50 cents).

Compara la salida sin limpiar con la limpieza de la aplicación y variantes.
uso: notes_guitarset.py [ajuste|prueba]   (ajuste = 1ª mitad de los archivos, prueba = 2ª)"""
import glob
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import DATA  # noqa: E402

from musicnova_ai.jobs import Job  # noqa: E402
from musicnova_ai.models import ModelManager  # noqa: E402
from musicnova_ai.tasks.transcription import NotesTask  # noqa: E402

ROOT = os.path.join(DATA, "guitarset")
GUITAR = {"clean": True, "min_hz": 78, "max_hz": 1400, "max_voices": 6, "quiet": 0.35}
VARIANTS = {
    "sin limpiar": {},
    "app (0.2.0)": GUITAR,
}
VARIANTS.update(json.loads(os.environ.get("MN_VARIANTS", "{}")))


def reference(name):
    j = json.load(open(os.path.join(ROOT, "ann", name + ".jams"), encoding="utf-8"))
    out = []
    for a in j["annotations"]:
        if a["namespace"] == "note_midi":
            out += [(d["time"], d["value"]) for d in a["data"]]
    return sorted(out)


def match(est, ref):
    used = set()
    tp = 0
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


part = sys.argv[1] if len(sys.argv) > 1 else "ajuste"
wavs = sorted(glob.glob(os.path.join(ROOT, "audio", "*_comp_mic.wav")))
wavs = wavs[: len(wavs) // 2] if part == "ajuste" else wavs[len(wavs) // 2 :]
task = NotesTask(ModelManager(Path(tempfile.mkdtemp())))
job = Job("e", "e", lambda *a, **k: None)
tot = {k: [0, 0, 0] for k in VARIANTS}
for w in wavs:
    name = os.path.basename(w).replace("_mic.wav", "")
    ref = reference(name)
    for key, extra in VARIANTS.items():
        r = task.run({"input": w, "bends": "none", **extra}, job)
        est = [(n["start"], n["pitch"]) for n in r["notes"]]
        tp = match(est, ref)
        tot[key][0] += tp
        tot[key][1] += len(est)
        tot[key][2] += len(ref)
    print(name, len(wavs), flush=True)
print(f"\n{'variante':<28}{'notas':>7}{'precisión':>11}{'recall':>9}{'F1':>8}")
for key, (tp, ne, nr) in tot.items():
    p, r = tp / max(ne, 1), tp / max(nr, 1)
    print(f"{key:<28}{ne:>7}{p*100:>10.1f}%{r*100:>8.1f}%{2*p*r/max(p+r,1e-9)*100:>8.1f}%")
