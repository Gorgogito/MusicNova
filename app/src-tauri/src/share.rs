//! Compartir proyectos: un paquete `.musicnova` (ZIP) con todo lo del proyecto salvo la caché,
//! y su importación como proyecto nuevo.

use std::fs::File;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use mn_core::project::Project;
use tauri::{AppHandle, Manager};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::{err, load_into_engine, session_snapshot, unique_dir, AppState, ProjectView};

/// Marca del paquete: sirve para reconocer el archivo y para versionar el formato.
const MARKER: &str = "musicnova-package.json";
const PACKAGE_FORMAT: u32 = 1;
/// Límites al importar, contra paquetes malformados o bombas de compresión.
const MAX_ENTRIES: usize = 20_000;
const MAX_TOTAL_BYTES: u64 = 16 << 30;
/// Lo que no viaja en el paquete: la caché se regenera y los temporales no sirven.
fn skipped(rel: &Path) -> bool {
    let first = rel.components().next().and_then(|c| c.as_os_str().to_str()).unwrap_or("");
    first == "cache" || rel.extension().and_then(|e| e.to_str()) == Some("tmp") || rel.to_string_lossy().ends_with(".tmp")
}

pub(crate) fn collect(dir: &Path, base: &Path, out: &mut Vec<PathBuf>) -> io::Result<()> {
    for e in std::fs::read_dir(dir)? {
        let e = e?;
        let path = e.path();
        let rel = path.strip_prefix(base).unwrap_or(&path).to_path_buf();
        if skipped(&rel) {
            continue;
        }
        let ty = e.file_type()?;
        if ty.is_dir() {
            collect(&path, base, out)?;
        } else if ty.is_file() {
            out.push(rel);
        }
    }
    Ok(())
}

/// Guarda el proyecto abierto como paquete `.musicnova`. Devuelve su tamaño en bytes.
#[tauri::command]
pub async fn project_export(app: AppHandle, path: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (dir, mut project) = session_snapshot(&state)?;
        // Lo que hay en memoria es lo último: se guarda antes de empaquetar.
        project.save(&dir).map_err(err)?;
        write_package(&dir, &project, Path::new(&path)).map_err(err)
    })
    .await
    .map_err(err)?
}

fn write_package(dir: &Path, project: &Project, dest: &Path) -> io::Result<u64> {
    let mut files = Vec::new();
    collect(dir, dir, &mut files)?;
    files.sort();
    let tmp = dest.with_extension("musicnova.part");
    let result = (|| -> io::Result<()> {
        let mut zip = ZipWriter::new(File::create(&tmp)?);
        let json = serde_json::json!({ "format": PACKAGE_FORMAT, "app_version": env!("CARGO_PKG_VERSION"), "name": project.name });
        zip.start_file(MARKER, SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)).map_err(io::Error::other)?;
        zip.write_all(json.to_string().as_bytes())?;
        for rel in &files {
            let full = dir.join(rel);
            let size = std::fs::metadata(&full)?.len();
            // El audio (WAV sin comprimir) gana con deflate; FLAC y MP3 no, pero no estorba.
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated).large_file(size >= (1 << 32) - (1 << 20));
            zip.start_file(rel.to_string_lossy().replace('\\', "/"), opts).map_err(io::Error::other)?;
            io::copy(&mut File::open(&full)?, &mut zip)?;
        }
        zip.finish().map_err(io::Error::other)?;
        Ok(())
    })();
    match result {
        Ok(()) => {
            std::fs::rename(&tmp, dest)?;
            Ok(std::fs::metadata(dest)?.len())
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

/// Importa un paquete `.musicnova` como proyecto nuevo (nunca pisa uno existente) y lo abre.
#[tauri::command]
pub async fn project_import(app: AppHandle, path: String) -> Result<ProjectView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (dir, project) = read_package(Path::new(&path), &state.projects_root)?;
        load_into_engine(&state, dir, project)
    })
    .await
    .map_err(err)?
}

/// Extrae el paquete en una carpeta nueva de `root`; si algo falla, la borra.
fn read_package(path: &Path, root: &Path) -> Result<(PathBuf, Project), String> {
    let mut zip = ZipArchive::new(File::open(path).map_err(err)?).map_err(|_| "no es un paquete de MusicNova".to_string())?;
    let marker: serde_json::Value = {
        let mut f = zip.by_name(MARKER).map_err(|_| "no es un paquete de MusicNova".to_string())?;
        let mut s = String::new();
        f.read_to_string(&mut s).map_err(err)?;
        serde_json::from_str(&s).map_err(err)?
    };
    if marker["format"].as_u64().unwrap_or(0) > PACKAGE_FORMAT as u64 {
        return Err("el paquete es de una versión más nueva de MusicNova".into());
    }
    if zip.len() > MAX_ENTRIES {
        return Err("el paquete tiene demasiados archivos".into());
    }
    let name = marker["name"].as_str().filter(|n| !n.trim().is_empty()).unwrap_or("Proyecto importado").to_string();
    let dir = unique_dir(root, &name);
    let result = extract(&mut zip, &dir);
    match result {
        Ok(project) => Ok((dir, project)),
        Err(e) => {
            let _ = std::fs::remove_dir_all(&dir);
            Err(e)
        }
    }
}

fn extract(zip: &mut ZipArchive<File>, dir: &Path) -> Result<Project, String> {
    std::fs::create_dir_all(dir).map_err(err)?;
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(err)?;
        if f.is_dir() || f.name().is_ok_and(|n| n == MARKER) {
            continue;
        }
        // `enclosed_name` rechaza rutas absolutas y con `..`; los enlaces simbólicos no se aceptan.
        let rel = f.enclosed_name().ok_or("el paquete contiene una ruta no válida")?;
        if f.is_symlink() || skipped(&rel) {
            continue;
        }
        total += f.size();
        if total > MAX_TOTAL_BYTES {
            return Err("el paquete es demasiado grande".into());
        }
        let out = dir.join(&rel);
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(err)?;
        }
        // Se copia como mucho lo declarado, para que una cabecera mentirosa no llene el disco.
        let mut dest = File::create(&out).map_err(err)?;
        let declared = f.size();
        let copied = io::copy(&mut (&mut f).take(declared + 1), &mut dest).map_err(err)?;
        if copied > declared {
            return Err("el paquete está dañado".into());
        }
    }
    let mut project = Project::load(dir).map_err(|e| format!("el paquete no contiene un proyecto válido: {e}"))?;
    // Otro identificador: el proyecto importado es una copia, no el mismo proyecto.
    project.id = uuid::Uuid::new_v4();
    project.source_path = None;
    for sub in ["audio", "analysis", "cache"] {
        std::fs::create_dir_all(dir.join(sub)).map_err(err)?;
    }
    project.save(dir).map_err(err)?;
    Ok(project)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mn-share-{name}-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn sample_project(dir: &Path) -> Project {
        Project::create_dirs(dir).unwrap();
        std::fs::write(dir.join("audio/original.wav"), b"RIFFdemo").unwrap();
        std::fs::write(dir.join("analysis/chords.json"), b"{}").unwrap();
        std::fs::write(dir.join("cache/huge.wav"), b"no viaja").unwrap();
        std::fs::write(dir.join("project.json.tmp"), b"x").unwrap();
        let mut p = Project::new("Mi canción");
        p.save(dir).unwrap();
        p
    }

    #[test]
    fn export_then_import_roundtrip_skips_cache_and_renews_id() {
        let src = temp("src");
        let p = sample_project(&src);
        let pkg = src.join("a.musicnova");
        write_package(&src, &p, &pkg).unwrap();
        let root = temp("root");
        let (dir, imported) = read_package(&pkg, &root).unwrap();
        assert_eq!(imported.name, "Mi canción");
        assert_ne!(imported.id, p.id, "el proyecto importado lleva otro identificador");
        assert_eq!(std::fs::read(dir.join("audio/original.wav")).unwrap(), b"RIFFdemo");
        assert!(dir.join("analysis/chords.json").is_file());
        assert!(!dir.join("cache/huge.wav").exists(), "la caché no viaja");
        assert!(!dir.join("project.json.tmp").exists());
        // Importar otra vez no pisa la carpeta anterior.
        let (dir2, _) = read_package(&pkg, &root).unwrap();
        assert_ne!(dir, dir2);
        assert!(dir.join("project.json").is_file());
    }

    #[test]
    fn rejects_foreign_zips_and_path_traversal() {
        let root = temp("bad");
        // Un ZIP cualquiera, sin marca de MusicNova.
        let plain = root.join("plain.zip");
        let mut z = ZipWriter::new(File::create(&plain).unwrap());
        z.start_file("project.json", SimpleFileOptions::default()).unwrap();
        z.write_all(b"{}").unwrap();
        z.finish().unwrap();
        assert!(read_package(&plain, &root).unwrap_err().contains("no es un paquete"));
        // Con la marca, pero con una ruta que se sale de la carpeta.
        let evil = root.join("evil.musicnova");
        let mut z = ZipWriter::new(File::create(&evil).unwrap());
        z.start_file(MARKER, SimpleFileOptions::default()).unwrap();
        z.write_all(br#"{"format":1,"name":"x"}"#).unwrap();
        z.start_file("../escape.txt", SimpleFileOptions::default()).unwrap();
        z.write_all(b"fuera").unwrap();
        z.finish().unwrap();
        let before: Vec<_> = std::fs::read_dir(&root).unwrap().flatten().map(|e| e.path()).collect();
        assert!(read_package(&evil, &root).is_err());
        assert!(!root.parent().unwrap().join("escape.txt").exists());
        // Y no deja carpetas a medias.
        let after: Vec<_> = std::fs::read_dir(&root).unwrap().flatten().map(|e| e.path()).collect();
        assert_eq!(before.len(), after.len());
    }
}
