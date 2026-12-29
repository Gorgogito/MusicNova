//! Gestión de los proyectos de la biblioteca: renombrar, duplicar, borrar y
//! liberar el espacio de los archivos temporales.

use std::path::{Path, PathBuf};

use mn_core::project::{Project, PROJECT_FILE};
use tauri::{AppHandle, Manager};

use crate::{err, i18n, live, share, sync_plugin_states, unique_dir, AppState, Session};

/// Carpeta de un proyecto de la biblioteca. Solo admite hijas directas de `root`
/// que contengan un proyecto: ninguna orden de este módulo toca nada más.
fn library_dir(root: &Path, dir: &str) -> Result<PathBuf, String> {
    let given = PathBuf::from(dir);
    let name = given.file_name().ok_or("la carpeta no es un proyecto de la biblioteca")?;
    let dir = root.join(name);
    if given != dir || !dir.join(PROJECT_FILE).is_file() {
        return Err("la carpeta no es un proyecto de la biblioteca".into());
    }
    Ok(dir)
}

/// Bytes que ocupa una carpeta (sin seguir enlaces).
pub(crate) fn dir_size(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => dir_size(&e.path()),
            Ok(m) if m.is_file() => m.len(),
            _ => 0,
        })
        .sum()
}

/// Audio temporal de `cache/`: copias que se preparan para el proceso de IA y se
/// vuelven a crear cuando hacen falta. La previsualización de voz se conserva.
fn temp_files(dir: &Path) -> Vec<(PathBuf, u64)> {
    let Ok(entries) = std::fs::read_dir(dir.join("cache")) else { return Vec::new() };
    entries
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            let name = e.file_name().to_string_lossy().into_owned();
            let m = e.metadata().ok()?;
            (m.is_file() && name.ends_with(".wav") && !name.starts_with("voice_preview")).then_some((path, m.len()))
        })
        .collect()
}

pub(crate) fn temp_size(dir: &Path) -> u64 {
    temp_files(dir).iter().map(|f| f.1).sum()
}

/// Borra archivos de `cache/` que ya no hacen falta al terminar un trabajo.
pub(crate) fn drop_temp(dir: &Path, names: &[&str]) {
    for n in names {
        let _ = std::fs::remove_file(dir.join("cache").join(n));
    }
}

fn is_open(state: &AppState, dir: &Path) -> bool {
    state.session.lock().unwrap().dir.as_deref() == Some(dir)
}

/// Cambia el nombre visible. La carpeta no cambia: las etiquetas y los setlists
/// identifican el proyecto por ella.
#[tauri::command]
pub fn project_rename(state: tauri::State<'_, AppState>, dir: String, name: String) -> Result<String, String> {
    let dir = library_dir(&state.projects_root, &dir)?;
    let name: String = name.trim().chars().take(80).collect();
    if name.is_empty() {
        return Err("el nombre no puede estar vacío".into());
    }
    let mut s = state.session.lock().unwrap();
    if s.dir.as_deref() == Some(dir.as_path()) {
        if let Some(p) = s.project.as_mut() {
            p.name = name.clone();
            p.save(&dir).map_err(err)?;
            return Ok(name);
        }
    }
    drop(s);
    let mut p = Project::load(&dir).map_err(err)?;
    p.name = name.clone();
    p.save(&dir).map_err(err)?;
    Ok(name)
}

/// Copia un proyecto (sin su caché) con otro nombre. Devuelve la carpeta nueva.
#[tauri::command]
pub async fn project_duplicate(app: AppHandle, dir: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let dir = library_dir(&state.projects_root, &dir)?;
        if is_open(&state, &dir) {
            sync_plugin_states(&state)?;
        }
        duplicate(&dir, &state.projects_root).map(|d| d.display().to_string())
    })
    .await
    .map_err(err)?
}

fn duplicate(dir: &Path, root: &Path) -> Result<PathBuf, String> {
    let mut project = Project::load(dir).map_err(err)?;
    project.name = i18n::name_with("{} (copia)", &project.name);
    project.id = uuid::Uuid::new_v4();
    let dest = unique_dir(root, &project.name);
    let result = (|| -> Result<(), String> {
        Project::create_dirs(&dest).map_err(err)?;
        let mut files = Vec::new();
        share::collect(dir, dir, &mut files).map_err(err)?;
        for rel in files.iter().filter(|r| r.as_path() != Path::new(PROJECT_FILE)) {
            let to = dest.join(rel);
            if let Some(parent) = to.parent() {
                std::fs::create_dir_all(parent).map_err(err)?;
            }
            std::fs::copy(dir.join(rel), &to).map_err(err)?;
        }
        project.save(&dest).map_err(err)
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_dir_all(&dest);
        return Err(e);
    }
    Ok(dest)
}

/// Mueve un proyecto a la papelera de reciclaje. Si está abierto, lo cierra.
#[tauri::command]
pub async fn project_delete(app: AppHandle, dir: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let dir = library_dir(&state.projects_root, &dir)?;
        let open = is_open(&state, &dir);
        if open && state.engine.as_ref().is_some_and(|e| e.is_recording()) {
            return Err("no se puede eliminar el proyecto mientras se graba".into());
        }
        trash::delete(&dir).map_err(|e| format!("no se pudo mover el proyecto a la papelera: {e}"))?;
        if open {
            live::forget(&state);
            *state.session.lock().unwrap() = Session::default();
            if let Some(engine) = state.engine.as_ref() {
                engine.clear().map_err(err)?;
            }
            mn_plugin::retain_instances(|_| false);
        }
        Ok(())
    })
    .await
    .map_err(err)?
}

/// Borra el audio temporal de todos los proyectos. Devuelve los bytes liberados.
#[tauri::command]
pub async fn library_clean(app: AppHandle) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || clean(&app.state::<AppState>().projects_root)).await.map_err(err)
}

fn clean(root: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(root) else { return 0 };
    entries
        .flatten()
        .map(|e| e.path())
        .filter(|d| d.join(PROJECT_FILE).is_file())
        .flat_map(|d| temp_files(&d))
        .filter(|(path, _)| std::fs::remove_file(path).is_ok())
        .map(|f| f.1)
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn library() -> (PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("mn-library-{}", uuid::Uuid::new_v4().simple()));
        let dir = root.join("Canción");
        Project::create_dirs(&dir).unwrap();
        std::fs::write(dir.join("audio/original.wav"), b"audio").unwrap();
        std::fs::write(dir.join("cache/separation_input.wav"), b"temporal").unwrap();
        std::fs::write(dir.join("cache/voice_preview_1.wav"), b"previa").unwrap();
        std::fs::write(dir.join("cache/notes_1.json"), b"{}").unwrap();
        Project::new("Canción").save(&dir).unwrap();
        (root, dir)
    }

    #[test]
    fn only_direct_children_with_a_project_are_accepted() {
        let (root, dir) = library();
        std::fs::create_dir_all(root.join("otra")).unwrap();
        assert_eq!(library_dir(&root, dir.to_str().unwrap()).unwrap(), dir);
        for bad in [root.clone(), root.join("otra"), root.join(".."), dir.join("audio"), root.join("otra").join("..").join("Canción"), PathBuf::new()] {
            assert!(library_dir(&root, bad.to_str().unwrap()).is_err(), "{}", bad.display());
        }
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn duplicate_copies_audio_without_cache_and_renews_id() {
        let (root, dir) = library();
        let copy = duplicate(&dir, &root).unwrap();
        let (a, b) = (Project::load(&dir).unwrap(), Project::load(&copy).unwrap());
        assert_ne!(a.id, b.id);
        assert_ne!(a.name, b.name);
        assert_eq!(std::fs::read(copy.join("audio/original.wav")).unwrap(), b"audio");
        assert_eq!(dir_size(&copy.join("cache")), 0);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn clean_removes_only_temporary_audio() {
        let (root, dir) = library();
        // Una carpeta ajena, sin proyecto, no se toca.
        std::fs::create_dir_all(root.join("ajena/cache")).unwrap();
        std::fs::write(root.join("ajena/cache/x.wav"), b"mio").unwrap();
        assert_eq!(temp_size(&dir), 8);
        assert_eq!(clean(&root), 8);
        assert!(!dir.join("cache/separation_input.wav").exists());
        for keep in ["cache/voice_preview_1.wav", "cache/notes_1.json", "audio/original.wav"] {
            assert!(dir.join(keep).exists(), "{keep}");
        }
        assert!(root.join("ajena/cache/x.wav").exists());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
