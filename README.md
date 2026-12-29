# MusicNova

Estudio musical de escritorio con IA **local, gratuita y de código abierto**: separación de stems,
acordes, tonalidad, tempo, letras, herramientas de práctica, edición multipista, partitura y tablatura, traducción de letras, cambio de voz y generación musical.
Sin suscripciones ni nube: todo se procesa en tu equipo.

Licencia: **GPL-3.0-or-later**. Cada modelo de IA muestra su propia licencia antes de descargarse.

Historial de versiones en [CHANGELOG.md](CHANGELOG.md).

## Arquitectura

```
app/            Interfaz (React + TypeScript) y shell de escritorio (Tauri 2, app/src-tauri)
crates/mn-core    Decodificación, remuestreo, formas de onda y formato de proyecto
crates/mn-engine  Motor de audio en tiempo real (cpal, mezcla sin bloqueos, bucle, metrónomo,
                  grabación con monitorización y compensación de latencia)
crates/mn-plugin  Alojamiento de plugins CLAP y VST3 (escaneo aislado, interfaz nativa, estado)
crates/mn-stretch Tempo y tono en tiempo real (Signalsmith Stretch, binding sin bindgen)
ai-worker/      Proceso de IA en Python (JSON-RPC por stdin/stdout, trabajos cancelables,
                gestor de modelos con manifiestos TOML y verificación SHA-256)
docs/PLAN.md    Análisis, decisiones y plan por fases
docs/PLUGINS.md Compatibilidad con plugins y sonda de pruebas
docs/TRANSCRIPCION.md  Medidas de transcripción, afinación e instrumentos con audio real
                       (scripts y descarga de datos en ai-worker/eval/)
docs/GENERACION.md     Limpieza de ruido y acompañamientos con IA: método y medidas
docs/PRUEBAS_UI.md     Pruebas de la interfaz con ratón (CDP de WebView2) y canciones reales
```

## Desarrollo (Windows)

Requisitos: Rust estable con MSVC (Visual Studio Build Tools), Node.js 20+, Python 3.11+ y WebView2.

```powershell
# 1. Proceso de IA
cd ai-worker
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
# PyTorch (CUDA 13; usa /whl/cpu si no tienes GPU NVIDIA) y dependencias de separación
.venv\Scripts\python -m pip install torch==2.11.0 torchaudio==2.11.0 --index-url https://download.pytorch.org/whl/cu130
.venv\Scripts\python -m pip install -e ".[dev,separation,analysis,lyrics,mastering]"
.venv\Scripts\python -m pytest

# 2. Interfaz y app
cd ..\app
npm install
npm run tauri dev
```

Pruebas del núcleo y el motor: `cargo test --workspace`.
Probar la salida de audio: `cargo run -p mn-engine --example play [archivo]`.
Probar la grabación (calibra la latencia y comprueba la alineación de la toma; necesita que la salida llegue al micrófono): `cargo run -p mn-engine --example record [segundos]`.

Variables opcionales:

| Variable | Uso |
|---|---|
| `MUSICNOVA_PYTHON` | Intérprete de Python para el worker (por defecto `ai-worker/.venv`) |
| `MUSICNOVA_WORKER_DIR` | Carpeta del worker |
| `MUSICNOVA_PROJECTS` | Carpeta de la biblioteca (por defecto `Música\MusicNova`) |
| `MUSICNOVA_DATA` | Carpeta de datos y modelos (por defecto `%LOCALAPPDATA%\MusicNova`) |

## Atajos de teclado (Estudio)

| Tecla | Acción |
|---|---|
| Espacio | Reproducir / pausar (con cuenta previa si está activada) |
| Inicio | Ir al inicio (o al inicio del bucle) |
| ← / → | Retroceder / avanzar 5 s (Mayús: 1 s) |
| [ / ] | Inicio / fin del bucle en la posición actual |
| L | Activar o desactivar el bucle |
| R | Grabar desde la posición actual / detener la toma (con una entrada activa) |
| M | Añadir marcador |
| − / = | Velocidad −5 % / +5 % |
| , / . | Tono −1 / +1 semitono |
| K | Metrónomo |
| S | Dividir en el cabezal (el clip seleccionado o todos los que estén debajo) |
| Supr | Eliminar el clip seleccionado |
| Ctrl+Z / Ctrl+Mayús+Z | Deshacer / rehacer la edición de clips |
| Ctrl + rueda | Zoom horizontal |
| ? | Ver los atajos y gestos |

## Añadir un modelo

Crea un manifiesto TOML en `ai-worker/musicnova_ai/manifests/` (o en `%LOCALAPPDATA%\MusicNova\manifests`):

```toml
id = "mi_modelo"
name = "Mi modelo"
task = "separation"          # separation | chords | beats | key | lyrics | transcription | instruments | denoise | generation
family = "demucs"
description = "..."
license = "MIT"
license_url = "https://..."
commercial_use = true

[[files]]
name = "pesos.th"
url = "https://..."
sha256 = "<hash completo o prefijo de al menos 8 hex>"
size = 123456
```
