"""Pruebas de la traducción de letras: rutas entre idiomas y la tarea con un traductor falso."""

import pytest

from musicnova_ai.jobs import Job
from musicnova_ai.tasks import translation
from musicnova_ai.tasks.translation import TranslateLyricsTask, route


def test_routes_direct_and_pivot():
    assert route("en", "es") == [("opus_mt_en_es", None)]
    assert route("de", "en") == [("opus_mt_de_en", None)]
    assert route("es", "fr") == [("opus_mt_es_en", None), ("opus_mt_en_fr", None)]
    assert route("en", "pt") == [("opus_mt_en_romance", ">>pt<<")]
    assert route("pt", "en") == [("opus_mt_romance_en", None)]
    assert route("it", "de") == [("opus_mt_romance_en", None), ("opus_mt_en_de", None)]
    assert route("es", "es") == []


def test_unsupported_languages():
    with pytest.raises(ValueError):
        route("ja", "es")
    with pytest.raises(ValueError):
        route("en", "ja")


def test_clean_removes_music_notes():
    assert translation._clean("♪ Bailamos   toda la noche ♪") == "Bailamos toda la noche"


class FakeModels:
    def __init__(self, installed):
        self.installed = set(installed)
        self.manifests = {m: object() for m in installed | {"opus_mt_en_fr"}}

    def is_installed(self, model_id):
        return model_id in self.installed

    def model_dir(self, model_id):
        return model_id


def test_task_pivots_and_translates_repeated_lines_once(monkeypatch):
    calls = []

    class FakeEngine:
        def __init__(self, model_dir):
            self.name = model_dir

        def translate(self, lines, prefix):
            calls.append((self.name, list(lines), prefix))
            return [f"[{self.name}]{t}" for t in lines]

    monkeypatch.setattr(translation, "_Engine", FakeEngine)
    task = TranslateLyricsTask(FakeModels({"opus_mt_es_en", "opus_mt_en_fr"}))
    lines = ["hola", "adiós", "hola", "  ", "hola"]
    res = task.run({"lines": lines, "source": "es", "target": "fr"}, Job("t", "translate_lyrics", lambda *a, **k: None))
    assert res["translations"] == [
        "[opus_mt_en_fr][opus_mt_es_en]hola",
        "[opus_mt_en_fr][opus_mt_es_en]adiós",
        "[opus_mt_en_fr][opus_mt_es_en]hola",
        "",
        "[opus_mt_en_fr][opus_mt_es_en]hola",
    ]
    # Primer paso con las dos frases distintas; las repetidas no se traducen otra vez.
    assert calls[0] == ("opus_mt_es_en", ["hola", "adiós"], None)


def test_missing_model_is_reported():
    task = TranslateLyricsTask(FakeModels({"opus_mt_es_en"}))
    with pytest.raises(ValueError, match="opus_mt_en_fr"):
        task.run({"lines": ["hola"], "source": "es", "target": "fr"}, Job("t", "x", lambda *a, **k: None))
