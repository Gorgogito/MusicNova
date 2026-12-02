"""Entorno aparte para Seed-VC (cambio de voz, «Voice Studio»).

Seed-VC (GPL-3.0) pide versiones de librerías distintas de las del worker, así que
vive en su propio venv (`<datos>/envs/seedvc`) y su código se descarga en un commit
fijo y se verifica con SHA-256, igual que ACE-Step. El worker lo lanza como
subproceso con `seedvc_runner.py`.

Del paquete `descript-audio-codec` solo hace falta `VectorQuantize`; se extrae de
la rueda (MIT) sin instalar el paquete entero, que arrastra decenas de dependencias.
"""

from __future__ import annotations

import hashlib
import io
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

from .jobs import Job
from .models import USER_AGENT, data_dir

SEEDVC_COMMIT = "51383efd921027683c89e5348211d93ff12ac2a8"
SEEDVC_ZIP = f"https://github.com/Plachtaa/seed-vc/archive/{SEEDVC_COMMIT}.zip"
SEEDVC_ZIP_SHA256 = "72a27a1d20efec1489041eac2854e3e1c9c23d650ac15900821ad3ab367f0290"

DAC_REQUIREMENT = "descript-audio-codec==1.0.0"
DAC_WHEEL_SHA256 = "7ecd1883040613d143494f27f199c11c7053a8a7f9fd2120568c5a98db926e61"

TORCH_INDEX = "https://download.pytorch.org/whl/cu128"
TORCH = ["torch==2.7.1+cu128", "torchaudio==2.7.1+cu128"]
# Lo que usa la inferencia de voz cantada (sin interfaz web ni entrenamiento).
DEPS = [
    "numpy==1.26.4",
    "scipy==1.13.1",
    "librosa==0.10.2.post1",
    "transformers==4.46.3",
    "huggingface-hub==0.26.5",
    "safetensors",
    "munch==4.0.0",
    "einops==0.8.0",
    "soundfile==0.12.1",
    "matplotlib==3.9.4",
    "pyyaml",
    "tqdm",
]


def env_dir() -> Path:
    return data_dir() / "envs" / "seedvc"


def python_exe() -> Path:
    d = env_dir()
    return d / "Scripts" / "python.exe" if os.name == "nt" else d / "bin" / "python"


def source_dir() -> Path:
    """Carpeta con `inference.py` y `modules/` de Seed-VC (va en PYTHONPATH y es el directorio de trabajo)."""
    return env_dir() / "src"


def is_ready() -> bool:
    return python_exe().is_file() and (source_dir() / "inference.py").is_file() and (env_dir() / "READY").is_file()


def _base_python() -> str:
    return getattr(sys, "_base_executable", None) or sys.executable


def _pip(args: list[str], job: Job, label: str, start: float, end: float) -> None:
    cmd = [str(python_exe()), "-m", "pip", "install", "--disable-pip-version-check", "--no-input", *args]
    job.report(start, label, force=True)
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    tail: list[str] = []
    assert proc.stdout is not None
    for line in proc.stdout:
        tail = (tail + [line.rstrip()])[-20:]
        try:
            job.check()
        except Exception:
            proc.kill()
            raise
        if line.startswith(("Collecting", "Downloading", "Installing")):
            job.report(start + (end - start) * 0.5, f"{label}: {line.strip()[:80]}")
    if proc.wait() != 0:
        raise RuntimeError(f"pip falló ({label}):\n" + "\n".join(tail))
    job.report(end, label, force=True)


def _download_zip(url: str, sha256: str, what: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=180) as r:
        data = r.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != sha256:
        raise ValueError(f"la suma SHA-256 de {what} no coincide ({digest})")
    return data


def _extract_source(data: bytes, src: Path) -> None:
    """Deja en `src` solo el código que hace falta (inferencia y módulos), sin ejemplos ni interfaces."""
    if src.exists():
        shutil.rmtree(src)
    src.mkdir(parents=True)
    wanted = ("modules/", "configs/")
    files = ("inference.py", "hf_utils.py", "LICENSE")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        prefix = z.namelist()[0]
        for name in z.namelist():
            rel = name[len(prefix) :]
            if ".." in rel.split("/") or not (rel.startswith(wanted) or rel in files):
                continue
            # Los módulos de entrenamiento o de otros modelos (v2, openvoice) no se usan.
            if rel.startswith(("modules/v2/", "modules/openvoice/", "modules/astral_quantization/")):
                continue
            target = src / rel
            if name.endswith("/"):
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with z.open(name) as fsrc, open(target, "wb") as fdst:
                shutil.copyfileobj(fsrc, fdst)


def _install_dac(src: Path) -> None:
    with tempfile.TemporaryDirectory(prefix="mn_dac_", ignore_cleanup_errors=True) as tmp:
        subprocess.run(
            [str(python_exe()), "-m", "pip", "download", "--no-deps", "--disable-pip-version-check", "-d", tmp, DAC_REQUIREMENT],
            check=True,
            capture_output=True,
        )
        wheel = next(Path(tmp).glob("descript_audio_codec-*.whl"))
        if hashlib.sha256(wheel.read_bytes()).hexdigest() != DAC_WHEEL_SHA256:
            raise ValueError("la suma SHA-256 de descript-audio-codec no coincide")
        pkg = src / "dac" / "nn"
        pkg.mkdir(parents=True, exist_ok=True)
        (src / "dac" / "__init__.py").write_text("", encoding="utf-8")
        (pkg / "__init__.py").write_text("", encoding="utf-8")
        with zipfile.ZipFile(wheel) as z:
            for name in ("dac/nn/layers.py", "dac/nn/quantize.py"):
                (src / name).write_bytes(z.read(name))
            (src / "dac" / "LICENSE").write_bytes(z.read("descript_audio_codec-1.0.0.dist-info/LICENSE"))


def install(job: Job) -> dict[str, str]:
    """Crea (o completa) el entorno. Descarga unos 3 GB la primera vez."""
    d = env_dir()
    marker = d / "READY"
    if marker.exists():
        marker.unlink()
    if not python_exe().is_file():
        job.report(0.0, "creando el entorno de Python", force=True)
        d.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run([_base_python(), "-m", "venv", str(d)], check=True)
    _pip(["--index-url", TORCH_INDEX, *TORCH], job, "instalando PyTorch 2.7.1 (CUDA 12.8)", 0.02, 0.6)
    _pip(DEPS, job, "instalando dependencias de Seed-VC", 0.6, 0.85)

    job.report(0.86, "descargando Seed-VC", force=True)
    src = source_dir()
    _extract_source(_download_zip(SEEDVC_ZIP, SEEDVC_ZIP_SHA256, "el código de Seed-VC"), src)
    _install_dac(src)
    job.report(0.95, "comprobando el entorno", force=True)
    check = subprocess.run(
        [
            str(python_exe()),
            "-c",
            "import torch, transformers, librosa, munch; from dac.nn.quantize import VectorQuantize; "
            "from modules.rmvpe import RMVPE; from modules.commons import build_model; "
            "print(torch.__version__, torch.cuda.is_available())",
        ],
        capture_output=True,
        text=True,
        cwd=str(src),
        env={**os.environ, "PYTHONPATH": str(src), "PYTHONIOENCODING": "utf-8"},
    )
    if check.returncode != 0:
        raise RuntimeError("el entorno de Seed-VC no arranca:\n" + check.stderr[-2000:])
    marker.write_text(SEEDVC_COMMIT, encoding="utf-8")
    job.report(1.0, "listo", force=True)
    return {"python": str(python_exe()), "torch": check.stdout.strip()}
