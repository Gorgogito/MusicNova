"""Voice Studio: cambio de timbre de la voz con Seed-VC (modelo de voz cantada).

Seed-VC corre en su propio entorno (ver `seedvc_env`) y se lanza como subproceso con
`seedvc_runner.py`. Solo hace falta una grabación de referencia de la voz de destino
(5–30 s); no se entrena nada.
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from .. import seedvc_env
from ..jobs import Job
from . import Task, register
from .generation import run_runner

MODEL_ID = "seed_vc_f0"
RUNNER = Path(__file__).resolve().parent.parent / "seedvc_runner.py"
DEFAULT_STEPS = 30
MIN_STEPS, MAX_STEPS = 4, 100
MAX_SEMITONES = 24


def clean_params(params: dict[str, Any]) -> dict[str, Any]:
    """Valida y acota los parámetros de la conversión."""
    steps = int(params.get("steps") or DEFAULT_STEPS)
    semitones = int(params.get("semitones") or 0)
    cfg = float(params.get("cfg") if params.get("cfg") is not None else 0.7)
    return {
        "steps": max(MIN_STEPS, min(MAX_STEPS, steps)),
        "semitones": max(-MAX_SEMITONES, min(MAX_SEMITONES, semitones)),
        "cfg": max(0.0, min(2.0, cfg)),
        "auto_f0": bool(params.get("auto_f0", True)),
    }


@register
class InstallSeedVcTask(Task):
    id = "install_seedvc"
    name = "Entorno de Seed-VC"
    description = "Instala el entorno de Python aparte que necesita el cambio de voz (unos 3 GB)."

    def available(self) -> tuple[bool, str]:
        return True, ""

    def run(self, params: dict[str, Any], job: Job) -> dict[str, Any]:
        return seedvc_env.install(job)


@register
class ConvertVoiceTask(Task):
    id = "convert_voice"
    name = "Cambiar la voz"
    description = "Cambia el timbre de la voz por el de una grabación de referencia, conservando la melodía y la letra (Seed-VC)."
    model_task = "voice"

    def available(self) -> tuple[bool, str]:
        if not seedvc_env.is_ready():
            return False, "falta instalar el entorno de Seed-VC"
        return True, ""

    def run(self, params: dict[str, Any], job: Job) -> dict[str, Any]:
        if not seedvc_env.is_ready():
            raise RuntimeError("instala primero el entorno de Seed-VC")
        if MODEL_ID not in self.models.manifests or not self.models.is_installed(MODEL_ID):
            raise RuntimeError("descarga el modelo Seed-VC en «Modelos»")
        for key in ("input", "reference", "output"):
            if not params.get(key):
                raise ValueError(f"falta el parámetro {key}")
        for key in ("input", "reference"):
            if not Path(str(params[key])).is_file():
                raise ValueError(f"no existe el archivo {params[key]}")
        started = time.monotonic()
        job.report(0.0, "preparando Seed-VC", force=True)
        runner_params = {
            "checkpoints": str(self.models.model_dir(MODEL_ID)),
            "source": str(params["input"]),
            "reference": str(params["reference"]),
            "output": str(params["output"]),
            **clean_params(params),
        }
        result = run_runner(
            runner_params, job, seedvc_env.python_exe(), seedvc_env.source_dir(), runner=RUNNER, name="Seed-VC", cwd=seedvc_env.source_dir()
        )
        job.report(1.0, "listo", force=True)
        return {**result, "total_seconds": round(time.monotonic() - started, 1)}
