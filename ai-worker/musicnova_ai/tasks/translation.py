"""Traducción de letras con modelos Opus-MT (CTranslate2), en local y por línea.

Cada modelo traduce un par de idiomas. Entre dos idiomas sin modelo directo se pasa por el
inglés (pivote). Los modelos multilingües «ROMANCE» necesitan una etiqueta de idioma de destino
(`>>pt<<`) como primer token de la frase.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any

from ..jobs import Job
from . import Task, register

DEPS = ("ctranslate2", "sentencepiece")

#: Idiomas que se ofrecen como destino.
TARGETS = ("en", "es", "fr", "de", "it", "pt")
#: Pares con modelo propio.
_DIRECT = {("en", "es"), ("es", "en"), ("en", "fr"), ("fr", "en"), ("en", "de"), ("de", "en")}
#: Idiomas que sabe leer el modelo ROMANCE → inglés, y los que sabe escribir el inglés → ROMANCE.
_ROMANCE_SOURCES = {"es", "fr", "it", "pt", "ca", "gl", "ro"}
_ROMANCE_TARGETS = {"es", "fr", "it", "pt"}

Step = tuple[str, str | None]  # (id del modelo, etiqueta de destino)


def _to_english(src: str) -> list[Step]:
    if src == "en":
        return []
    if (src, "en") in _DIRECT:
        return [(f"opus_mt_{src}_en", None)]
    if src in _ROMANCE_SOURCES:
        return [("opus_mt_romance_en", None)]
    raise ValueError(f"no hay modelo para traducir desde «{src}»")


def _from_english(tgt: str) -> list[Step]:
    if tgt == "en":
        return []
    if ("en", tgt) in _DIRECT:
        return [(f"opus_mt_en_{tgt}", None)]
    if tgt in _ROMANCE_TARGETS:
        return [("opus_mt_en_romance", f">>{tgt}<<")]
    raise ValueError(f"no hay modelo para traducir a «{tgt}»")


def route(src: str, tgt: str) -> list[Step]:
    """Modelos que hay que encadenar para ir de `src` a `tgt` (vacío si son el mismo idioma)."""
    if src == tgt:
        return []
    return _to_english(src) + _from_english(tgt)


def _clean(text: str) -> str:
    """Quita las notas musicales que los modelos copian de las letras y los espacios sobrantes."""
    return " ".join(text.replace("♪", " ").split())


class _Engine:
    def __init__(self, model_dir: Path):
        import ctranslate2
        import sentencepiece as spm

        self.translator = ctranslate2.Translator(str(model_dir), device="cpu", compute_type="auto")
        self.source = spm.SentencePieceProcessor(str(model_dir / "source.spm"))
        self.target = spm.SentencePieceProcessor(str(model_dir / "target.spm"))

    def translate(self, lines: list[str], prefix: str | None) -> list[str]:
        head = [prefix] if prefix else []
        tokens = [head + self.source.encode(line, out_type=str) + ["</s>"] for line in lines]
        results = self.translator.translate_batch(tokens, beam_size=4, max_decoding_length=200)
        return [_clean(self.target.decode(r.hypotheses[0])) for r in results]


@register
class TranslateLyricsTask(Task):
    id = "translate_lyrics"
    name = "Traducción de letras"
    description = "Traduce la letra línea a línea con modelos Opus-MT locales."
    model_task = "translation"

    def available(self) -> tuple[bool, str]:
        missing = [m for m in DEPS if importlib.util.find_spec(m) is None]
        if missing:
            return False, "faltan dependencias de Python: " + ", ".join(missing)
        return True, ""

    def run(self, params: dict[str, Any], job: Job) -> dict[str, Any]:
        lines: list[str] = [str(t) for t in params["lines"]]
        src = str(params["source"]).lower()
        tgt = str(params["target"]).lower()
        steps = route(src, tgt)
        for model_id, _ in steps:
            if model_id not in self.models.manifests or not self.models.is_installed(model_id):
                raise ValueError(f"el modelo de traducción {model_id} no está instalado")
        # Las líneas repetidas (estribillos) se traducen una sola vez y de forma coherente.
        unique = list(dict.fromkeys(t.strip() for t in lines if t.strip()))
        current = unique
        total = max(1, len(steps))
        for i, (model_id, prefix) in enumerate(steps):
            job.report(i / total, "cargando modelo", force=True)
            engine = _Engine(self.models.model_dir(model_id))
            out: list[str] = []
            for start in range(0, len(current), 16):
                job.check()
                out += engine.translate(current[start : start + 16], prefix)
                job.report((i + min(1.0, (start + 16) / max(1, len(current)))) / total, "traduciendo")
            current = out
            del engine
        table = dict(zip(unique, current))
        job.report(1.0, "listo", force=True)
        return {"source": src, "target": tgt, "translations": [table.get(t.strip(), "") for t in lines]}
