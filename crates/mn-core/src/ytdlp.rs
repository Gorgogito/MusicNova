//! Descarga del audio de un enlace con yt-dlp, para importarlo como proyecto.
//!
//! yt-dlp no se incluye con la aplicación: se instala bajo demanda desde el gestor de modelos
//! (`<datos>/models/yt_dlp/yt-dlp.exe`) o se usa el del PATH.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::ffmpeg::data_dir;
use crate::{CoreError, Result};

fn command(exe: &Path) -> Command {
    let mut cmd = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Busca yt-dlp: primero el instalado por MusicNova y después el del PATH.
pub fn locate() -> Option<PathBuf> {
    let exe = if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" };
    if let Some(p) = data_dir().map(|d| d.join("models").join("yt_dlp").join(exe)) {
        if p.is_file() {
            return Some(p);
        }
    }
    let system = PathBuf::from(exe);
    let ok = command(&system)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    ok.then_some(system)
}

/// Comprueba que el texto es un enlace http(s) razonable y lo devuelve limpio.
pub fn validate_url(text: &str) -> Result<String> {
    let url = text.trim();
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err(CoreError::Format("el enlace debe empezar por http:// o https://".into()));
    }
    if url.len() > 2000 || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(CoreError::Format("el enlace no es válido".into()));
    }
    if url.len() <= "https://".len() + 3 {
        return Err(CoreError::Format("el enlace está incompleto".into()));
    }
    Ok(url.to_string())
}

fn run(exe: &Path, url: &str, dir: &Path) -> std::io::Result<std::process::Output> {
    command(exe)
        .args(["--no-playlist", "--no-warnings", "--no-progress", "--windows-filenames", "--socket-timeout", "30"])
        .args(["-f", "bestaudio[ext=m4a]/bestaudio/best"])
        .arg("-o")
        .arg(dir.join("%(title).100B.%(ext)s"))
        .arg("--")
        .arg(url)
        .stdin(Stdio::null())
        .output()
}

/// Archivo descargado en `dir` (el más grande: descarta restos como miniaturas).
fn downloaded(dir: &Path) -> Option<PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|e| e.path().is_file())
        .max_by_key(|e| e.metadata().map(|m| m.len()).unwrap_or(0))
        .map(|e| e.path())
}

/// Descarga el mejor audio de `url` en `dir`. Si falla, actualiza yt-dlp (los sitios cambian
/// a menudo) y lo intenta una vez más.
pub fn download_audio(exe: &Path, url: &str, dir: &Path) -> Result<PathBuf> {
    let url = validate_url(url)?;
    std::fs::create_dir_all(dir)?;
    let mut out = run(exe, &url, dir)?;
    if !out.status.success() || downloaded(dir).is_none() {
        let _ = command(exe).arg("-U").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
        out = run(exe, &url, dir)?;
    }
    if out.status.success() {
        if let Some(p) = downloaded(dir) {
            return Ok(p);
        }
    }
    let text = String::from_utf8_lossy(&out.stderr);
    let last = text.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("error desconocido");
    Err(CoreError::Decode(format!("no se pudo descargar el audio: {last}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_links() {
        assert_eq!(validate_url("  https://example.com/a?b=1 ").unwrap(), "https://example.com/a?b=1");
        assert!(validate_url("example.com/a").is_err());
        assert!(validate_url("file:///C:/x.wav").is_err());
        assert!(validate_url("https://exa mple.com").is_err());
        assert!(validate_url("https://").is_err());
        assert!(validate_url("--exec=calc https://x.y").is_err());
    }
}
