"""Pruebas de Voice Studio: parámetros, manifiesto y tarea con un lanzador falso."""

import pytest

from musicnova_ai.jobs import Job
from musicnova_ai.tasks import voice
from musicnova_ai.tasks.voice import ConvertVoiceTask, clean_params


def test_clean_params_clamps():
    assert clean_params({}) == {"steps": 30, "semitones": 0, "cfg": 0.7, "auto_f0": True}
    p = clean_params({"steps": 1000, "semitones": -80, "cfg": 9, "auto_f0": False})
    assert p == {"steps": 100, "semitones": -24, "cfg": 2.0, "auto_f0": False}
    assert clean_params({"steps": 1})["steps"] == 4


def test_manifest_is_valid():
    import tomllib
    from pathlib import Path

    import musicnova_ai

    MANIFEST_DIR = Path(musicnova_ai.__file__).parent / "manifests"

    data = tomllib.loads((MANIFEST_DIR / "seed_vc_f0.toml").read_text(encoding="utf-8"))
    assert data["task"] == "voice" and data["license"] == "GPL-3.0"
    names = [f["name"] for f in data["files"]]
    assert "seedvc/DiT_f0_44k.pth" in names and "whisper-small/model.safetensors" in names
    assert all(len(f["sha256"]) == 64 and f["url"].startswith("https://huggingface.co/") and "/resolve/" in f["url"] for f in data["files"])
    # Cada URL fija una revisión (40 hex), no «main».
    assert all(len(f["url"].split("/resolve/")[1].split("/")[0]) == 40 for f in data["files"])


class FakeModels:
    manifests = {voice.MODEL_ID: object()}

    def is_installed(self, model_id):
        return True

    def model_dir(self, model_id):
        return "modelos/seed_vc_f0"


def test_task_runs_runner_with_clean_params(monkeypatch, tmp_path):
    src = tmp_path / "voz.wav"
    ref = tmp_path / "ref.wav"
    src.write_bytes(b"x")
    ref.write_bytes(b"x")
    seen = {}

    def fake_run(params, job, python, source, runner, name, cwd):
        seen.update(params=params, name=name)
        return {"output": params["output"], "sample_rate": 44100}

    monkeypatch.setattr(voice.seedvc_env, "is_ready", lambda: True)
    monkeypatch.setattr(voice, "run_runner", fake_run)
    task = ConvertVoiceTask(FakeModels())
    res = task.run(
        {"input": str(src), "reference": str(ref), "output": str(tmp_path / "out.wav"), "steps": 500, "semitones": 3},
        Job("t", "convert_voice", lambda *a, **k: None),
    )
    assert res["sample_rate"] == 44100 and seen["name"] == "Seed-VC"
    assert seen["params"]["steps"] == 100 and seen["params"]["semitones"] == 3
    assert seen["params"]["checkpoints"] == "modelos/seed_vc_f0"


def test_task_requires_environment_and_files(monkeypatch, tmp_path):
    task = ConvertVoiceTask(FakeModels())
    monkeypatch.setattr(voice.seedvc_env, "is_ready", lambda: False)
    assert task.available()[0] is False
    with pytest.raises(RuntimeError, match="instala primero"):
        task.run({}, Job("t", "x", lambda *a, **k: None))
    monkeypatch.setattr(voice.seedvc_env, "is_ready", lambda: True)
    with pytest.raises(ValueError, match="input"):
        task.run({"reference": "r", "output": "o"}, Job("t", "x", lambda *a, **k: None))
    with pytest.raises(ValueError, match="no existe"):
        task.run({"input": str(tmp_path / "no.wav"), "reference": "r", "output": "o"}, Job("t", "x", lambda *a, **k: None))
