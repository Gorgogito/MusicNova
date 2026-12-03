//! Fase 7: limpieza de ruido y acompañamientos generados con IA.
//!
//! - Ruido constante (zumbido, siseo) en cualquier pista: `mn_core::denoise`, en Rust.
//! - Voz: DeepFilterNet3 en el proceso de IA.
//! - Acompañamientos: ACE-Step 1.5 (tarea «lego») en el proceso de IA, con la
//!   mezcla audible o la original como contexto y el tempo y la tonalidad del análisis.
//!
//! Los resultados se añaden como pistas generadas alineadas con la canción.

use mn_core::analysis::Analysis;
use mn_core::audio::{self, AudioBuffer};
use mn_core::denoise::{denoise, DenoiseSettings};
use mn_core::export::{export_audio, ExportFormat};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

use mn_core::project::TrackKind;
use mn_fx::loudness;

use crate::transcribe::{add_generated_track_with_gain, render_track_audio};
use crate::{err, render_premaster, session_snapshot, write_mix_input, AppState, ProjectView};

/// Carpetas de las pistas que genera esta fase (se pueden borrar desde la interfaz).
pub const DENOISED_DIR: &str = "audio/denoised/";
pub const GENERATED_DIR: &str = "audio/generated/";

const VOICE_RATE: u32 = 48_000;
const GENERATE_RATE: u32 = 48_000;

/// Pistas que sabe generar ACE-Step, con su nombre en la interfaz.
pub const GENERATED_TRACKS: [(&str, &str); 12] = [
    ("drums", "Batería"),
    ("bass", "Bajo"),
    ("guitar", "Guitarra"),
    ("keyboard", "Teclado"),
    ("strings", "Cuerdas"),
    ("synth", "Sintetizador"),
    ("percussion", "Percusión"),
    ("brass", "Metales"),
    ("woodwinds", "Vientos de madera"),
    ("backing_vocals", "Coros"),
    ("vocals", "Voz"),
    ("fx", "Efectos"),
];

fn track_label(track: &str) -> Option<&'static str> {
    GENERATED_TRACKS.iter().find(|(id, _)| *id == track).map(|(_, l)| *l)
}

/// Escribe `buf` como FLAC en `rel` y lo añade como pista generada.
fn add_buffer_track(
    state: &AppState,
    buf: &AudioBuffer,
    rel: String,
    name: String,
    mute_source: Option<Uuid>,
    gain_db: f32,
) -> Result<ProjectView, String> {
    let (dir, _) = session_snapshot(state)?;
    let path = dir.join(&rel);
    std::fs::create_dir_all(path.parent().unwrap()).map_err(err)?;
    export_audio(&path, buf, ExportFormat::Flac24).map_err(err)?;
    add_generated_track_with_gain(state, rel, name, mute_source, gain_db)
}

// ---- Limpieza de ruido ----------------------------------------------------------------

/// Quita el ruido constante de una pista (rápido, sin IA). La original queda silenciada.
#[tauri::command]
pub async fn denoise_steady(app: AppHandle, track_id: Uuid, settings: DenoiseSettings) -> Result<ProjectView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (buf, info) = render_track_audio(&state, track_id)?;
        let clean = denoise(&buf, &settings);
        add_buffer_track(
            &state,
            &clean,
            format!("{DENOISED_DIR}{track_id}.flac"),
            crate::i18n::name_with("{} · sin ruido", &info.name),
            Some(track_id),
            0.0,
        )
    })
    .await
    .map_err(err)?
}

/// Lanza la limpieza de voz con DeepFilterNet3 en el proceso de IA.
#[tauri::command]
pub async fn denoise_voice_start(app: AppHandle, track_id: Uuid, atten_lim_db: Option<f32>) -> Result<Value, String> {
    let app2 = app.clone();
    let input = tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<AppState>();
        let (dir, _) = session_snapshot(&state)?;
        let (buf, _) = render_track_audio(&state, track_id)?;
        if buf.frames() == 0 {
            return Err("la pista está vacía".to_string());
        }
        let buf = audio::resample(&buf, VOICE_RATE).map_err(err)?;
        let path = dir.join("cache").join(format!("denoise_input_{track_id}.wav"));
        std::fs::create_dir_all(path.parent().unwrap()).map_err(err)?;
        audio::write_wav_f32(&path, &buf).map_err(err)?;
        Ok(path)
    })
    .await
    .map_err(err)??;
    let state = app.state::<AppState>();
    let (dir, _) = session_snapshot(&state)?;
    let params = json!({
        "input": input,
        "output": dir.join("cache").join(format!("denoised_{track_id}.wav")),
        "atten_lim_db": atten_lim_db.filter(|v| *v > 0.0),
    });
    state.worker.clone().call("tasks.run", json!({ "task": "denoise_voice", "params": params })).await
}

/// Añade la voz limpia como pista nueva (la original queda silenciada).
#[tauri::command]
pub async fn denoise_voice_apply(app: AppHandle, track_id: Uuid) -> Result<ProjectView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (dir, project) = session_snapshot(&state)?;
        let info = project.tracks.iter().find(|t| t.id == track_id).ok_or("pista desconocida")?.clone();
        let cache = dir.join("cache").join(format!("denoised_{track_id}.wav"));
        let buf = audio::decode_file(&cache).map_err(|_| "la limpieza de voz no generó resultados".to_string())?;
        let rate = state.engine()?.sample_rate();
        let buf = audio::resample(&buf, rate).map_err(err)?;
        let view = add_buffer_track(
            &state,
            &buf,
            format!("{DENOISED_DIR}{track_id}.flac"),
            format!("{} · voz limpia", info.name),
            Some(track_id),
            0.0,
        )?;
        let _ = std::fs::remove_file(cache);
        let _ = std::fs::remove_file(dir.join("cache").join(format!("denoise_input_{track_id}.wav")));
        Ok(view)
    })
    .await
    .map_err(err)?
}

// ---- Acompañamientos -------------------------------------------------------------------

/// Nombre de tonalidad que entiende ACE-Step («F# minor»).
fn keyscale(tonic: u8, mode: &str) -> String {
    const NAMES: [&str; 12] = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
    format!("{} {}", NAMES[(tonic % 12) as usize], if mode == "minor" { "minor" } else { "major" })
}

/// Lanza la generación de una pista con ACE-Step. `context`: «audible» (lo que
/// suena ahora, sin las pistas silenciadas) u «original» (la mezcla importada).
#[tauri::command]
pub async fn generate_start(
    app: AppHandle,
    track: String,
    caption: String,
    context: String,
    steps: Option<u32>,
    seed: Option<i64>,
) -> Result<Value, String> {
    if track_label(&track).is_none() {
        return Err(format!("pista desconocida: {track}"));
    }
    let state = app.state::<AppState>();
    let (dir, project) = session_snapshot(&state)?;
    let input = if context == "original" {
        write_mix_input(&dir, &project, "generate_input.wav", GENERATE_RATE).await?
    } else {
        let app2 = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = app2.state::<AppState>();
            let (mixed, _, dir, _) = render_premaster(&state)?;
            let buf = audio::resample(&mixed, GENERATE_RATE).map_err(err)?;
            let path = dir.join("cache").join("generate_input.wav");
            std::fs::create_dir_all(path.parent().unwrap()).map_err(err)?;
            audio::write_wav_f32(&path, &buf).map_err(err)?;
            Ok::<_, String>(path)
        })
        .await
        .map_err(err)??
    };
    let analysis = Analysis::load(&dir).ok().flatten();
    let mut params = json!({
        "input": input,
        "output": dir.join("cache").join(format!("generated_{track}.wav")),
        "track": track,
        "caption": caption,
        "steps": steps.unwrap_or(32).clamp(8, 100),
        "seed": seed.unwrap_or(-1),
    });
    if let Some(a) = &analysis {
        params["bpm"] = json!(a.bpm.round());
        params["keyscale"] = json!(keyscale(a.key.tonic, &a.key.mode));
        params["timesignature"] = json!(a.beats_per_bar.to_string());
    }
    state.worker.clone().call("tasks.run", json!({ "task": "generate_stem", "params": params })).await
}

/// Tipo de pista del proyecto al que corresponde una pista de ACE-Step.
fn kind_of(track: &str) -> Option<TrackKind> {
    Some(match track {
        "drums" | "percussion" => TrackKind::Drums,
        "bass" => TrackKind::Bass,
        "guitar" => TrackKind::Guitar,
        "keyboard" => TrackKind::Piano,
        "vocals" => TrackKind::Vocals,
        "backing_vocals" => TrackKind::BackingVocals,
        "strings" | "synth" | "brass" | "woodwinds" | "fx" => TrackKind::Other,
        _ => return None,
    })
}

/// Volumen inicial (dB) de una pista generada: ACE-Step normaliza su salida a
/// −1 dBFS y, sumada a los stems, la mezcla saturaba. Se iguala su sonoridad
/// integrada a la de la pista del mismo tipo (la que sustituye, aunque esté
/// silenciada) o, si no hay, se deja 6 LU por debajo de la mezcla original.
fn matched_gain(state: &AppState, generated: &AudioBuffer, track: &str) -> Result<f32, String> {
    let (_, project) = session_snapshot(state)?;
    let lufs = |b: &AudioBuffer| loudness::measure(&b.data, b.sample_rate).integrated;
    let gen = lufs(generated);
    if !gen.is_finite() {
        return Ok(0.0);
    }
    let same = kind_of(track).and_then(|k| project.tracks.iter().find(|t| t.kind == k));
    let target = match same {
        Some(t) => {
            let (buf, info) = render_track_audio(state, t.id)?;
            lufs(&buf) + info.gain_db as f64
        }
        None => match project.tracks.iter().find(|t| t.kind == TrackKind::Mix) {
            Some(m) => lufs(&render_track_audio(state, m.id)?.0) - 6.0,
            None => return Ok(0.0),
        },
    };
    Ok(if target.is_finite() { (target - gen).clamp(-24.0, 6.0) as f32 } else { 0.0 })
}

/// Añade la pista generada al proyecto (cada generación es una pista nueva).
#[tauri::command]
pub async fn generate_apply(app: AppHandle, track: String) -> Result<ProjectView, String> {
    let label = track_label(&track).ok_or_else(|| format!("pista desconocida: {track}"))?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (dir, _) = session_snapshot(&state)?;
        let cache = dir.join("cache").join(format!("generated_{track}.wav"));
        let buf = audio::decode_file(&cache).map_err(|_| "la generación no produjo audio".to_string())?;
        let rate = state.engine()?.sample_rate();
        let buf = audio::resample(&buf, rate).map_err(err)?;
        let id = Uuid::new_v4().simple().to_string();
        let gain = matched_gain(&state, &buf, &track)?;
        // Cada generación se distingue por su número («Batería · generado 2»).
        let (_, project) = session_snapshot(&state)?;
        let base = crate::i18n::name_with("{} · generado", &crate::i18n::name(label));
        let taken = |n: &str| project.tracks.iter().any(|t| t.name == n);
        let name = (1..).map(|k| if k == 1 { base.clone() } else { format!("{base} {k}") }).find(|n| !taken(n)).unwrap();
        let view = add_buffer_track(
            &state,
            &buf,
            format!("{GENERATED_DIR}{track}-{}.flac", &id[..8]),
            name,
            None,
            gain,
        )?;
        let _ = std::fs::remove_file(cache);
        Ok(view)
    })
    .await
    .map_err(err)?
}

// ---- Voice Studio: cambio de voz -------------------------------------------------------

/// Seed-VC trabaja a 44,1 kHz con la voz de referencia más corta de 30 s.
const VC_RATE: u32 = 44_100;
const VC_REFERENCE_MAX_SECS: f64 = 30.0;
const VC_REFERENCE_MIN_SECS: f64 = 3.0;
pub const VC_STEPS: (u32, u32) = (8, 100);

/// Voz de referencia guardada: ya recortada a 30 s y a 44,1 kHz, lista para Seed-VC.
#[derive(serde::Serialize)]
pub struct VoiceRef {
    pub name: String,
    pub path: String,
    pub seconds: f64,
}

fn voices_dir() -> Result<std::path::PathBuf, String> {
    Ok(mn_core::ffmpeg::data_dir().ok_or("no se encontró la carpeta de datos")?.join("voices"))
}

/// Nombre de archivo seguro: letras, números, espacios y unos pocos signos.
fn safe_voice_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '(' | ')') { c } else { '_' })
        .collect();
    cleaned.trim().trim_matches('.').chars().take(60).collect::<String>().trim().to_string()
}

/// Prepara una grabación de referencia: mezcla a 44,1 kHz y como máximo 30 s.
fn prepare_reference(path: &std::path::Path) -> Result<AudioBuffer, String> {
    let mut b = audio::decode_file(path).map_err(|e| format!("no se pudo leer la referencia: {e}"))?;
    if b.duration_secs() < VC_REFERENCE_MIN_SECS {
        return Err(format!("la referencia dura menos de {VC_REFERENCE_MIN_SECS} s; usa una grabación de 5 a 30 s"));
    }
    let keep = (VC_REFERENCE_MAX_SECS * b.sample_rate as f64) as usize * 2;
    b.data.truncate(keep);
    audio::resample(&b, VC_RATE).map_err(err)
}

/// Voces de referencia guardadas, por orden alfabético.
#[tauri::command]
pub fn voice_refs_list() -> Result<Vec<VoiceRef>, String> {
    let dir = voices_dir()?;
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten() {
            let path = e.path();
            if path.extension().and_then(|x| x.to_str()) != Some("wav") {
                continue;
            }
            let name = path.file_stem().and_then(|x| x.to_str()).unwrap_or_default().to_string();
            // Los WAV que escribe `write_wav_f32` son estéreo de 32 bits: 8 bytes por fotograma.
            let seconds = e.metadata().map(|m| (m.len().saturating_sub(44)) as f64 / (VC_RATE as f64 * 8.0)).unwrap_or(0.0);
            out.push(VoiceRef { name, path: path.to_string_lossy().into_owned(), seconds });
        }
    }
    out.sort_by_key(|v| v.name.to_lowercase());
    Ok(out)
}

/// Guarda una grabación como voz de referencia con ese nombre (si ya existe, la sustituye).
#[tauri::command]
pub async fn voice_ref_add(path: String, name: String) -> Result<Vec<VoiceRef>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let name = safe_voice_name(&name);
        if name.is_empty() {
            return Err("ponle un nombre a la voz".to_string());
        }
        let buf = prepare_reference(std::path::Path::new(&path))?;
        let dir = voices_dir()?;
        std::fs::create_dir_all(&dir).map_err(err)?;
        audio::write_wav_f32(&dir.join(format!("{name}.wav")), &buf).map_err(err)?;
        voice_refs_list()
    })
    .await
    .map_err(err)?
}

/// Borra una voz de referencia guardada.
#[tauri::command]
pub fn voice_ref_remove(name: String) -> Result<Vec<VoiceRef>, String> {
    let name = safe_voice_name(&name);
    if !name.is_empty() {
        let _ = std::fs::remove_file(voices_dir()?.join(format!("{name}.wav")));
    }
    voice_refs_list()
}

/// Duración de la previsualización del cambio de voz.
const VC_PREVIEW_SECS: f64 = 10.0;

/// El tramo de `secs` segundos con más energía (donde canta la voz), para previsualizar.
fn loudest_window(buf: &AudioBuffer, secs: f64) -> AudioBuffer {
    let rate = buf.sample_rate as usize;
    let want = (secs * rate as f64) as usize;
    if buf.frames() <= want {
        return buf.clone();
    }
    // Energía por bloques de medio segundo y ventana deslizante sobre los bloques.
    let block = rate / 2;
    let energy: Vec<f64> = buf.data.chunks(block * 2).map(|c| c.iter().map(|&x| (x as f64) * (x as f64)).sum()).collect();
    let span = (want / block).max(1);
    let (mut best, mut best_sum) = (0usize, -1.0f64);
    for i in 0..=energy.len().saturating_sub(span) {
        let sum: f64 = energy[i..(i + span).min(energy.len())].iter().sum();
        if sum > best_sum {
            best_sum = sum;
            best = i;
        }
    }
    let start = (best * block).min(buf.frames() - want);
    AudioBuffer { sample_rate: buf.sample_rate, data: buf.data[start * 2..(start + want) * 2].to_vec() }
}

/// WAV de 16 bits y dos canales en memoria, para que lo reproduzca el elemento `<audio>` de la página.
fn wav16_bytes(buf: &AudioBuffer) -> Vec<u8> {
    let data_len = (buf.data.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&buf.sample_rate.to_le_bytes());
    out.extend_from_slice(&(buf.sample_rate * 4).to_le_bytes());
    out.extend_from_slice(&4u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for &x in &buf.data {
        out.extend_from_slice(&((x.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes());
    }
    out
}

/// Audio de la previsualización del cambio de voz: «original» (el tramo elegido) o «converted».
#[tauri::command]
pub async fn voice_preview_audio(app: AppHandle, track_id: Uuid, which: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (dir, _) = session_snapshot(&state)?;
        let name = if which == "original" { format!("voice_preview_in_{track_id}.wav") } else { format!("voice_preview_{track_id}.wav") };
        let buf = audio::decode_file(&dir.join("cache").join(name)).map_err(|_| "no hay previsualización".to_string())?;
        Ok(tauri::ipc::Response::new(wav16_bytes(&buf)))
    })
    .await
    .map_err(err)?
}

/// Borra los archivos de la previsualización de una pista.
#[tauri::command]
pub fn voice_preview_clear(state: tauri::State<'_, AppState>, track_id: Uuid) -> Result<(), String> {
    let (dir, _) = session_snapshot(&state)?;
    for name in [format!("voice_preview_in_{track_id}.wav"), format!("voice_preview_{track_id}.wav")] {
        let _ = std::fs::remove_file(dir.join("cache").join(name));
    }
    Ok(())
}

/// Lanza el cambio de voz de una pista (voz aislada o cualquier pista cantada) con Seed-VC,
/// usando como destino el timbre de una grabación de referencia.
#[tauri::command]
pub async fn voice_start(
    app: AppHandle,
    track_id: Uuid,
    reference: String,
    steps: Option<u32>,
    semitones: Option<i32>,
    auto_f0: Option<bool>,
    preview: Option<bool>,
) -> Result<Value, String> {
    let preview = preview.unwrap_or(false);
    let app2 = app.clone();
    let (input, reference_wav) = tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<AppState>();
        let (dir, _) = session_snapshot(&state)?;
        let cache = dir.join("cache");
        std::fs::create_dir_all(&cache).map_err(err)?;
        let (buf, _) = render_track_audio(&state, track_id)?;
        if buf.frames() == 0 {
            return Err("la pista está vacía".to_string());
        }
        let input = cache.join(if preview { format!("voice_preview_in_{track_id}.wav") } else { format!("voice_input_{track_id}.wav") });
        let mut buf = audio::resample(&buf, VC_RATE).map_err(err)?;
        if preview {
            buf = loudest_window(&buf, VC_PREVIEW_SECS);
        }
        audio::write_wav_f32(&input, &buf).map_err(err)?;

        let refb = prepare_reference(std::path::Path::new(&reference))?;
        let reference_wav = cache.join("voice_reference.wav");
        audio::write_wav_f32(&reference_wav, &refb).map_err(err)?;
        Ok((input, reference_wav))
    })
    .await
    .map_err(err)??;
    let state = app.state::<AppState>();
    let (dir, _) = session_snapshot(&state)?;
    let params = json!({
        "input": input,
        "reference": reference_wav,
        "output": dir.join("cache").join(if preview { format!("voice_preview_{track_id}.wav") } else { format!("voice_{track_id}.wav") }),
        "steps": steps.unwrap_or(30).clamp(VC_STEPS.0, VC_STEPS.1),
        "semitones": semitones.unwrap_or(0).clamp(-24, 24),
        "auto_f0": auto_f0.unwrap_or(true),
    });
    state.worker.clone().call("tasks.run", json!({ "task": "convert_voice", "params": params })).await
}

/// Añade la voz convertida como pista nueva; la original no se toca (se puede comparar).
#[tauri::command]
pub async fn voice_apply(app: AppHandle, track_id: Uuid) -> Result<ProjectView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (dir, project) = session_snapshot(&state)?;
        let info = project.tracks.iter().find(|t| t.id == track_id).ok_or("pista desconocida")?.clone();
        let cache = dir.join("cache").join(format!("voice_{track_id}.wav"));
        let buf = audio::decode_file(&cache).map_err(|_| "el cambio de voz no produjo audio".to_string())?;
        let rate = state.engine()?.sample_rate();
        let buf = audio::resample(&buf, rate).map_err(err)?;
        let id = Uuid::new_v4().simple().to_string();
        let base = crate::i18n::name_with("{} · nueva voz", &info.name);
        let taken = |n: &str| project.tracks.iter().any(|t| t.name == n);
        let name = (1..).map(|k| if k == 1 { base.clone() } else { format!("{base} {k}") }).find(|n| !taken(n)).unwrap();
        let view = add_buffer_track(&state, &buf, format!("{GENERATED_DIR}voice-{}.flac", &id[..8]), name, None, 0.0)?;
        let _ = std::fs::remove_file(cache);
        let _ = std::fs::remove_file(dir.join("cache").join(format!("voice_input_{track_id}.wav")));
        for name in [format!("voice_preview_in_{track_id}.wav"), format!("voice_preview_{track_id}.wav")] {
            let _ = std::fs::remove_file(dir.join("cache").join(name));
        }
        Ok(view)
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_window_picks_the_loud_part_and_wav_is_valid() {
        let rate = 1000u32;
        // 30 s estéreo: silencio salvo de 20 a 25 s.
        let mut data = vec![0.0f32; 30 * rate as usize * 2];
        for f in 20 * rate as usize..25 * rate as usize {
            data[f * 2] = 0.5;
            data[f * 2 + 1] = 0.5;
        }
        let buf = AudioBuffer { sample_rate: rate, data };
        let w = loudest_window(&buf, 10.0);
        assert_eq!(w.frames(), 10 * rate as usize);
        assert!(w.data.iter().filter(|&&x| x > 0.0).count() == 5 * rate as usize * 2, "la ventana debe contener todo el tramo sonoro");
        let bytes = wav16_bytes(&w);
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(bytes.len(), 44 + w.data.len() * 2);
        // Un audio más corto que la ventana se devuelve entero.
        assert_eq!(loudest_window(&w, 20.0).frames(), w.frames());
    }

    #[test]
    fn voice_names_are_safe() {
        assert_eq!(safe_voice_name("  Mi voz (2) "), "Mi voz (2)");
        assert_eq!(safe_voice_name(r"../../x\y:z"), "_.._x_y_z");
        assert_eq!(safe_voice_name("..."), "");
        assert!(safe_voice_name(&"a".repeat(200)).len() <= 60);
    }

    #[test]
    fn keyscale_names_match_acestep() {
        assert_eq!(keyscale(0, "major"), "C major");
        assert_eq!(keyscale(6, "minor"), "F# minor");
        assert_eq!(keyscale(10, "major"), "Bb major");
        assert!(track_label("drums").is_some() && track_label("kazoo").is_none());
    }
}
