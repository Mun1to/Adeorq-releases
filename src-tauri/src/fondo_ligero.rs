//! The light copy of a background video.
//!
//! A 4K video at 60 frames per second behind the glass has to be decoded, and the whole
//! window blurred again, on every one of its frames, to show on a 1080p screen something
//! that sits behind a blur. On the integrated GPU the app stuttered (Munir, 2026-12-22).
//! So a heavy video gets a copy of the size of the screen, at 30 frames at most and in
//! H.264, NEXT TO the original, which is never touched, and the page shows the copy
//! (`lib/fondoLigero.ts`). If it cannot be made, the original is shown, as before.
//!
//! It is made by the transcoder Windows already has, and not by the page with WebCodecs,
//! which was the first try: there, every frame goes through the one thread of the WebView
//! that also draws the window, and the app froze while the copy was being made (keys took
//! 136 ms to show up instead of 16). Windows does it outside that thread, but it still fills
//! the video decoder for a minute (keys at 80 ms in one of two runs), so it is only made
//! with nobody at the computer, and dropped as soon as somebody comes back. On the other
//! systems there is no copy yet.
//!
//! What each background costs: `scripts/laboratorio/fondo-fluido.mjs`. The whole path with
//! the real app: `scripts/laboratorio/fondo-ligero-de-verdad.mjs`.

// Only Windows makes the copy; the rest is still tested everywhere.
#![cfg_attr(not(windows), allow(dead_code))]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

/// Goes up when what is asked of the copy changes: the old ones are made again.
const PREFIJO: &str = "fondo-ligero-1-";

/// With this long without touching the keyboard or the mouse, nobody is there.
const NADIE: Duration = Duration::from_secs(45);

/// One at a time: a reload of the page asks again while the first is still going.
static HACIENDO: Mutex<()> = Mutex::new(());
/// Whoever changes the background needs the original closed, and does not want this copy.
static PARAR: AtomicBool = AtomicBool::new(false);

/// Size and frame rate (`num / den`) of the copy.
#[derive(Debug, PartialEq, Clone, Copy)]
struct Medida {
    ancho: u32,
    alto: u32,
    num: u32,
    den: u32,
}

impl Medida {
    fn puntos_por_segundo(&self) -> f64 {
        f64::from(self.ancho) * f64::from(self.alto) * f64::from(self.num) / f64::from(self.den)
    }
    /// 5 Mb/s at 1080p30.
    fn bits(&self) -> u32 {
        (self.puntos_por_segundo() * 0.08) as u32
    }
}

/// The copy a video deserves, or `None` if it is light already.
fn medida(v: Medida) -> Option<Medida> {
    if v.ancho == 0 || v.alto == 0 || v.num == 0 || v.den == 0 {
        return None;
    }
    let (ancho, alto) = (f64::from(v.ancho), f64::from(v.alto));
    // Just enough to fill a 1080p window, without going past 2560 on a portrait or a very
    // wide one, and never enlarging it.
    let escala = (1920.0 / ancho).max(1080.0 / alto).min(2560.0 / ancho.max(alto)).min(1.0);
    // H.264 wants even sides.
    let par = |n: f64| ((n * escala / 2.0).round() as u32 * 2).max(2);
    // One frame out of N, not a flat 30: 50 gives an even 25, where 30 would stutter. The
    // half is for the videos of 30 that say 30.0x.
    let cada = (f64::from(v.num) / f64::from(v.den) / 30.5).ceil() as u32;
    let m = Medida { ancho: par(ancho), alto: par(alto), num: v.num, den: v.den.checked_mul(cada)? };
    // Below this, it does not save what making it costs.
    (v.puntos_por_segundo() / m.puntos_por_segundo() >= 1.5).then_some(m)
}

/// Where the copy of THIS original goes. Its size and date are in the name, so the copy of
/// a video that is gone is never taken for the one there is now.
fn copia_de(original: &Path) -> Option<PathBuf> {
    let ext = original.extension()?.to_str()?.to_lowercase();
    if ext != "mp4" && ext != "webm" {
        return None;
    }
    let meta = fs::metadata(original).ok()?;
    let fecha = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
    Some(original.with_file_name(format!("{PREFIJO}{}-{fecha}.mp4", meta.len())))
}

/// Deletes the copies, finished or halfway, except `salvo`.
fn barrer(dir: &Path, salvo: Option<&Path>) {
    let Ok(leido) = fs::read_dir(dir) else { return };
    for p in leido.flatten().map(|e| e.path()) {
        let nombre = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
        let copia = nombre.starts_with("fondo-ligero-") && (nombre.ends_with(".mp4") || nombre.ends_with(".mp4.part"));
        if copia && Some(p.as_path()) != salvo {
            let _ = fs::remove_file(p);
        }
    }
}

/// The background is about to change or go: stops the copy being made, which has the
/// original open, and deletes the ones there are.
pub(crate) fn olvidar() {
    PARAR.store(true, Ordering::SeqCst);
    let turno = HACIENDO.lock().unwrap_or_else(|e| e.into_inner());
    PARAR.store(false, Ordering::SeqCst);
    if let Ok(dir) = crate::dir_datos_creado() {
        barrer(&dir, None);
    }
    drop(turno);
}

/// The light copy of the background video, or "" if there is none (yet).
#[tauri::command(async)]
pub fn fondo_ligero() -> String {
    crate::manage::fondo_actual()
        .and_then(|p| copia_de(&p))
        .filter(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[derive(serde::Serialize, Default)]
pub struct Hecha {
    /// The copy, or "" if there is none.
    ruta: String,
    /// Somebody is at the computer: ask again later.
    luego: bool,
}

/// How `hacer` ended without a copy.
#[derive(Debug, PartialEq)]
enum Sin {
    /// The video is light already, or the background changed halfway.
    NoHaceFalta,
    /// Somebody came back.
    HayAlguien,
    NoSePuede(String),
}

/// How long since the last key or mouse move anywhere in Windows.
#[cfg(windows)]
fn sin_tocar() -> Duration {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    // The laboratory cannot touch the keyboard of whoever is working: it says it here.
    #[cfg(debug_assertions)]
    if let Some(s) = crate::dir_datos_creado().ok().and_then(|d| fs::read_to_string(d.join("sin-tocar.txt")).ok()) {
        return Duration::from_secs(s.trim().parse().unwrap_or(0));
    }
    let mut info = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    // SAFETY: `info` is ours, alive during the call and says its own size.
    let ahora = unsafe {
        if !GetLastInputInfo(&mut info).as_bool() {
            return Duration::ZERO;
        }
        GetTickCount()
    };
    // Both turn over every 49 days, and the subtraction with them.
    Duration::from_millis(u64::from(ahora.wrapping_sub(info.dwTime)))
}

/// Makes the copy if the video needs one and nobody is at the computer. With no copy and
/// no `luego`, it is light already or this machine cannot: why goes to the log.
#[tauri::command(async)]
pub fn fondo_ligero_hacer() -> Hecha {
    // Somebody else is making it: ask again later, instead of holding a thread meanwhile.
    let Ok(_turno) = HACIENDO.try_lock() else { return Hecha { luego: true, ..Default::default() } };
    let Some(original) = crate::manage::fondo_actual() else { return Hecha::default() };
    let Some(copia) = copia_de(&original) else { return Hecha::default() };
    if let Some(dir) = original.parent() {
        barrer(dir, Some(&copia));
    }
    if !copia.is_file() {
        match hacer(&original, &copia) {
            Ok(()) => {}
            Err(Sin::NoHaceFalta) => return Hecha::default(),
            Err(Sin::HayAlguien) => return Hecha { luego: true, ..Default::default() },
            Err(Sin::NoSePuede(e)) => {
                crate::anotar(&format!("fondo: no pude hacer la copia ligera del vídeo: {e}"));
                return Hecha::default();
            }
        }
    }
    Hecha { ruta: copia.to_string_lossy().into_owned(), luego: false }
}

#[cfg(windows)]
fn hacer(original: &Path, copia: &Path) -> Result<(), Sin> {
    let mut parte = copia.as_os_str().to_owned();
    parte.push(".part");
    let parte = PathBuf::from(parte);
    // Whole or not at all: only a finished copy gets its name.
    let bien = convertir(original, &parte).and_then(|()| fs::rename(&parte, copia).map_err(|e| Sin::NoSePuede(e.to_string())));
    if bien.is_err() {
        let _ = fs::remove_file(&parte);
    }
    bien
}

#[cfg(windows)]
impl From<windows::core::Error> for Sin {
    fn from(e: windows::core::Error) -> Self {
        Sin::NoSePuede(e.to_string())
    }
}

#[cfg(windows)]
fn convertir(original: &Path, parte: &Path) -> Result<(), Sin> {
    use windows::core::HSTRING;
    use windows::Media::MediaProperties::{MediaEncodingProfile, VideoEncodingQuality};
    use windows::Media::Transcoding::MediaTranscoder;
    use windows::Storage::StorageFile;
    // `AsyncStatus`, whose names live in a crate that is not a direct dependency.
    const EN_MARCHA: i32 = 0;

    let abrir = |p: &Path| StorageFile::GetFileFromPathAsync(&HSTRING::from(p)).and_then(|a| a.join());
    let de = abrir(original)?;
    let video = MediaEncodingProfile::CreateFromFileAsync(&de)?.join()?.Video()?;
    let suyo = video.FrameRate()?;
    let m = medida(Medida { ancho: video.Width()?, alto: video.Height()?, num: suyo.Numerator()?, den: suyo.Denominator()? })
        .ok_or(Sin::NoHaceFalta)?;
    if sin_tocar() < NADIE {
        return Err(Sin::HayAlguien);
    }
    let perfil = MediaEncodingProfile::CreateMp4(VideoEncodingQuality::HD1080p)?;
    perfil.SetAudio(None)?;
    let v = perfil.Video()?;
    v.SetWidth(m.ancho)?;
    v.SetHeight(m.alto)?;
    v.SetBitrate(m.bits())?;
    v.FrameRate()?.SetNumerator(m.num)?;
    v.FrameRate()?.SetDenominator(m.den)?;

    fs::File::create(parte).map_err(|e| Sin::NoSePuede(e.to_string()))?;
    let conversor = MediaTranscoder::new()?;
    conversor.SetHardwareAccelerationEnabled(true)?;
    let listo = conversor.PrepareFileTranscodeAsync(&de, &abrir(parte)?, &perfil)?.join()?;
    if !listo.CanTranscode()? {
        return Err(Sin::NoSePuede(format!("Windows no puede con este vídeo ({:?})", listo.FailureReason()?)));
    }
    let marcha = listo.TranscodeAsync()?;
    let mut sobra = None;
    // Whoever cancels it is waiting: five seconds at most to let go.
    let mut quedan = 50;
    while marcha.Status()?.0 == EN_MARCHA && quedan > 0 {
        if sobra.is_none() {
            sobra = if PARAR.load(Ordering::SeqCst) {
                Some(Sin::NoHaceFalta)
            } else if sin_tocar() < NADIE {
                Some(Sin::HayAlguien)
            } else {
                None
            };
            if sobra.is_some() {
                marcha.Cancel()?;
            }
        } else {
            quedan -= 1;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    if let Some(motivo) = sobra {
        return Err(motivo);
    }
    marcha.GetResults()?;
    Ok(())
}

#[cfg(not(windows))]
fn hacer(_original: &Path, _copia: &Path) -> Result<(), Sin> {
    Err(Sin::NoHaceFalta)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn de(ancho: u32, alto: u32, num: u32, den: u32) -> Option<(u32, u32, f64)> {
        medida(Medida { ancho, alto, num, den }).map(|m| (m.ancho, m.alto, f64::from(m.num) / f64::from(m.den)))
    }

    #[test]
    fn un_video_pesado_baja_a_1080_y_30_y_uno_ligero_se_queda() {
        assert_eq!(de(3840, 2160, 60, 1), Some((1920, 1080, 30.0)));
        assert_eq!(de(3840, 2160, 50, 1), Some((1920, 1080, 25.0)));
        assert_eq!(de(3840, 2160, 24, 1), Some((1920, 1080, 24.0)));
        assert_eq!(de(1920, 1080, 60, 1), Some((1920, 1080, 30.0)));
        assert_eq!(de(2160, 3840, 60, 1), Some((1440, 2560, 30.0)));
        assert_eq!(de(1280, 720, 60, 1), Some((1280, 720, 30.0)));
        let (_, _, fps) = de(3840, 2160, 60000, 1001).unwrap();
        assert!((fps - 29.97).abs() < 0.01);
        assert_eq!(de(1920, 1080, 30, 1), None);
        assert_eq!(de(1920, 1080, 30020, 1000), None);
        assert_eq!(de(2048, 1152, 30, 1), None);
        assert_eq!(de(0, 0, 0, 0), None);
        let bits = medida(Medida { ancho: 3840, alto: 2160, num: 60, den: 1 }).unwrap().bits();
        assert!((4_500_000..5_500_000).contains(&bits));
        for (a, b, f) in [(2161, 3841, 50), (7680, 4320, 60), (3440, 1440, 100), (5120, 1440, 60)] {
            let (x, y, fps) = de(a, b, f, 1).unwrap();
            assert!(x % 2 == 0 && y % 2 == 0 && x.max(y) <= 2560 && fps <= 30.5, "{a}x{b}: {x}x{y} a {fps}");
        }
    }

    #[test]
    fn la_copia_es_de_su_video_y_el_original_no_se_toca() {
        let dir = std::env::temp_dir().join(format!("adeorq-ligero-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let original = dir.join("fondo.mp4");
        fs::write(&original, b"uno").unwrap();
        let copia = copia_de(&original).unwrap();
        assert_eq!(copia.parent(), original.parent());
        fs::write(&copia, b"ligera").unwrap();
        fs::write(dir.join("fondo-ligero-1-9-9.mp4"), b"de otro").unwrap();
        fs::write(dir.join("fondo-ligero-1-9-9.mp4.part"), b"a medias").unwrap();
        fs::write(dir.join("fondo-mio.mp4"), b"no es una copia").unwrap();

        barrer(&dir, Some(&copia));
        assert!(copia.is_file() && original.is_file());
        assert!(!dir.join("fondo-ligero-1-9-9.mp4").exists());
        assert!(!dir.join("fondo-ligero-1-9-9.mp4.part").exists());
        assert!(dir.join("fondo-mio.mp4").is_file());

        // Another video in the same place: the copy from before is no longer its own.
        fs::write(&original, b"otro mas largo").unwrap();
        assert_ne!(copia_de(&original).unwrap(), copia);
        // A picture has no light copy.
        assert!(copia_de(&dir.join("fondo.png")).is_none());

        barrer(&dir, None);
        assert!(!copia.exists() && original.is_file());
        let _ = fs::remove_dir_all(&dir);
    }
}
