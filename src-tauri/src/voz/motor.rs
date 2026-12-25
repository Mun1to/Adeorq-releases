//! De muestras a texto.
//!
//! Sin hablar no hay nada cargado en memoria, que es lo que pidió Munir («que
//! pese muy poco»). Hay tres, y se usa el primero que esté: el Parakeet de
//! VoCript donde él lo tiene (`oido.rs`), el que se baja a mano desde Ajustes
//! (`bajar.rs`) y el whisper de siempre. Los números de la comparación, en
//! `docs/contexto/voz.md`.

use crate::SinVentana;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

pub const HZ: usize = 16_000;
/// Lo más largo que se dicta de una vez, en el PC y en el móvil.
pub const TOPE_SEGUNDOS: usize = 5 * 60;
/// Un trozo más largo gasta memoria sin entender más: con 48 s ya eran 750 MB.
const TROZO: usize = 40;
/// Y si se pasa al inglés, trozos cortos: en ellos no le da tiempo.
const TROZO_CORTO: usize = 15;
pub const PLAZO: Duration = Duration::from_secs(150);
const PREFIJO: &str = "adeorq-voz-";

#[derive(Debug, Clone, PartialEq)]
pub enum Motor {
    /// El modelo de VoCript, por su carpeta.
    #[cfg(windows)]
    DeVocript(PathBuf),
    /// El que baja Adeorq, con el programa de whisper.cpp.
    Bajado { exe: PathBuf, modelo: PathBuf },
    Whisper { exe: PathBuf, modelo: PathBuf },
}

impl Motor {
    pub fn nombre(&self) -> &'static str {
        match self {
            #[cfg(windows)]
            Motor::DeVocript(_) => "vocript",
            Motor::Bajado { .. } => "parakeet",
            Motor::Whisper { .. } => "whisper",
        }
    }
}

/// Lo que se baja desde Adeorq: el modelo y, si hace falta, su programa.
pub fn carpeta() -> Result<PathBuf, String> {
    Ok(crate::dir_datos()?.join("voz"))
}

fn whisper_dir() -> Option<PathBuf> {
    crate::dir_datos().ok().map(|d| d.join("whisper"))
}

fn con_extension(nombre: &str) -> String {
    if cfg!(windows) {
        format!("{nombre}.exe")
    } else {
        nombre.to_string()
    }
}

fn buscar(nombres: &[&str], antes: &[PathBuf], despues: &[PathBuf]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    antes
        .iter()
        .cloned()
        .chain(std::env::split_paths(&path))
        .chain(despues.iter().cloned())
        .flat_map(|d| nombres.iter().map(move |n| d.join(con_extension(n))))
        .find(|p| p.is_absolute() && p.is_file())
}

pub fn parakeet_exe() -> Option<PathBuf> {
    let propia = carpeta().ok()?.join("motor");
    let whisper: Vec<PathBuf> = whisper_dir().into_iter().collect();
    buscar(&["parakeet-cli"], &[propia], &whisper)
}

/// Primero el PATH, que es donde acaba si lo instala con winget; después la
/// carpeta de Adeorq. Los tres nombres porque el proyecto renombró `main` a
/// `whisper-cli` y por ahí circulan las dos versiones.
fn whisper_exe() -> Option<PathBuf> {
    let propia: Vec<PathBuf> = whisper_dir().into_iter().collect();
    buscar(&["whisper-cli", "whisper", "main"], &[], &propia)
}

/// El modelo de whisper, junto al binario o en la carpeta de Adeorq. El primero
/// por nombre que no sea de Parakeet, que se llama casi igual y es de otro programa.
fn whisper_modelo(exe: &Path) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(d) = exe.parent() {
        dirs.extend([d.to_path_buf(), d.join("models")]);
    }
    dirs.extend(whisper_dir());
    dirs.iter().find_map(|d| primer_modelo(d))
}

fn primer_modelo(dir: &Path) -> Option<PathBuf> {
    let mut hay: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            let n = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
            n.starts_with("ggml-") && n.ends_with(".bin") && !n.contains("parakeet") && !n.contains("silero")
        })
        .collect();
    hay.sort();
    hay.into_iter().next()
}

/// Con qué se puede transcribir ahora mismo, el mejor primero.
pub fn los_que_hay() -> Vec<Motor> {
    let mut v = Vec::new();
    #[cfg(windows)]
    v.extend(super::oido::modelo_de_vocript().map(Motor::DeVocript));
    if let (Some(exe), Some(modelo)) = (parakeet_exe(), super::bajar::modelo_bajado()) {
        v.push(Motor::Bajado { exe, modelo });
    }
    if let Some(exe) = whisper_exe() {
        if let Some(modelo) = whisper_modelo(&exe) {
            v.push(Motor::Whisper { exe, modelo });
        }
    }
    v
}

pub const FALTA: &str = "falta bajar el modelo de voz: Ajustes › Atajos";

/// Se empieza a hablar: que el modelo se vaya cargando, si es de los que esperan.
pub fn despertar() {
    #[cfg(windows)]
    if let Some(d) = super::oido::modelo_de_vocript() {
        super::oido::despertar(&d);
    }
}

/// El audio de un dictado en disco, que es de donde lo leen los programas. Se
/// borra al soltarlo, salga como salga la transcripción.
struct Temporal(PathBuf);

impl Temporal {
    fn nuevo(muestras: &[i16]) -> Result<Self, String> {
        // Un archivo por trozo y por dictado: con el pid solo, dos dictados de
        // la misma ventana se borraban el audio el uno al otro.
        static N: AtomicU64 = AtomicU64::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let t = Temporal(std::env::temp_dir().join(format!("{PREFIJO}{}-{n}.wav", std::process::id())));
        std::fs::write(&t.0, como_wav(muestras)).map_err(|e| format!("no pude guardar el audio: {e}"))?;
        Ok(t)
    }
}

impl Drop for Temporal {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Un dictado que se quedó en disco porque Adeorq se cerró a mitad: fuera.
fn recoger_olvidados() {
    let Ok(entradas) = std::fs::read_dir(std::env::temp_dir()) else { return };
    for e in entradas.flatten() {
        if !e.file_name().to_string_lossy().starts_with(PREFIJO) {
            continue;
        }
        let viejo = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|m| SystemTime::now().duration_since(m).ok())
            .is_some_and(|d| d > PLAZO * 4);
        if viejo {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// WAV de 16 kHz, mono y 16 bits, con medio segundo de silencio a cada lado: sin
/// él, Parakeet se come la primera palabra o cambia de idioma en un trozo suelto.
fn como_wav(muestras: &[i16]) -> Vec<u8> {
    let aire = HZ / 2;
    let datos = ((muestras.len() + 2 * aire) * 2) as u32;
    let mut w = Vec::with_capacity(44 + datos as usize);
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + datos).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&(HZ as u32).to_le_bytes());
    w.extend_from_slice(&(HZ as u32 * 2).to_le_bytes());
    w.extend_from_slice(&2u16.to_le_bytes());
    w.extend_from_slice(&16u16.to_le_bytes());
    w.extend_from_slice(b"data");
    w.extend_from_slice(&datos.to_le_bytes());
    w.resize(44 + aire * 2, 0);
    w.extend(muestras.iter().flat_map(|m| m.to_le_bytes()));
    w.resize(44 + datos as usize, 0);
    w
}

/// Las muestras de un WAV de 16 kHz mono de 16 bits (lo monta `lib/voz.ts`).
pub fn de_wav(wav: &[u8]) -> Result<Vec<i16>, String> {
    let mal = || "ese audio no es un WAV de 16 kHz".to_string();
    if wav.len() < 44 || &wav[..4] != b"RIFF" || &wav[8..12] != b"WAVE" {
        return Err(mal());
    }
    let u16_en = |i: usize| u16::from_le_bytes([wav[i], wav[i + 1]]);
    let u32_en = |i: usize| u32::from_le_bytes([wav[i], wav[i + 1], wav[i + 2], wav[i + 3]]) as usize;
    if u16_en(20) != 1 || u16_en(22) != 1 || u32_en(24) != HZ || u16_en(34) != 16 {
        return Err(mal());
    }
    let mut i = 12;
    while i + 8 <= wav.len() {
        let largo = u32_en(i + 4);
        let ini = i + 8;
        if &wav[i..i + 4] == b"data" {
            return Ok(de_bytes(&wav[ini..wav.len().min(ini.saturating_add(largo))]));
        }
        i = ini.saturating_add(largo).saturating_add(largo & 1);
    }
    Err(mal())
}

pub fn de_bytes(b: &[u8]) -> Vec<i16> {
    b.chunks_exact(2).map(|p| i16::from_le_bytes([p[0], p[1]])).collect()
}

/// Los trozos de un dictado largo, cortados donde menos se oye: en una pausa,
/// no a mitad de una palabra. Se busca en la segunda mitad de cada trozo.
fn trocear(m: &[i16], segundos: usize) -> Vec<&[i16]> {
    let (tope, paso, ventana) = (segundos * HZ, HZ / 20, HZ / 5);
    let mut trozos = Vec::new();
    let mut resto = m;
    // Un segundo de margen: mejor un trozo algo más largo que una coletilla suelta.
    while resto.len() > tope + HZ {
        let fuerza = |i: usize| resto[i..i + ventana].iter().map(|&x| (x as i64).pow(2)).sum::<i64>();
        let corte = (tope / 2..tope - ventana).step_by(paso).min_by_key(|&i| fuerza(i)).unwrap_or(tope) + ventana / 2;
        trozos.push(&resto[..corte]);
        resto = &resto[corte..];
    }
    trozos.push(resto);
    trozos
}

/// Hay algo que transcribir. Con el micrófono tapado o silenciado en Windows
/// llegan ceros, y a un modelo no se le da silencio: se lo inventa.
fn se_oye(m: &[i16]) -> bool {
    m.iter().any(|x| x.unsigned_abs() > 150)
}

pub fn hilos() -> usize {
    // Medido en 16 núcleos: de 4 a 6 hilos se gana, de 6 a 8 ya no.
    std::thread::available_parallelism().map_or(4, |n| (n.get() / 2).clamp(2, 6))
}

fn correr(motor: &Motor, trozos: &[&[i16]], idioma: &str, seguir: &dyn Fn() -> bool) -> Result<String, String> {
    let (exe, modelo) = match motor {
        #[cfg(windows)]
        Motor::DeVocript(d) => return super::oido::transcribir(d, trozos, seguir).map(|t| super::texto::limpiar(&t)),
        Motor::Bajado { exe, modelo } | Motor::Whisper { exe, modelo } => (exe, modelo),
    };
    let audios = trozos.iter().map(|t| Temporal::nuevo(t)).collect::<Result<Vec<_>, _>>()?;
    let mut c = Command::new(exe);
    c.arg("-m").arg(modelo).args(["-t", &hilos().to_string(), "-np"]);
    if matches!(motor, Motor::Whisper { .. }) {
        c.args(["-l", if idioma.is_empty() { "auto" } else { idioma }, "-nt", "--prompt", super::texto::PISTA]);
    }
    for a in &audios {
        c.arg("-f").arg(&a.0);
    }
    let mut hijo = c
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .sin_ventana()
        .spawn()
        .map_err(|e| format!("no pude lanzar el programa de voz: {e}"))?;
    // Los dos tubos se leen aparte: lleno uno, el programa se quedaría esperando.
    let leer = |tubo: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut v = Vec::new();
            if let Some(mut t) = tubo {
                let _ = t.read_to_end(&mut v);
            }
            String::from_utf8_lossy(&v).into_owned()
        })
    };
    let fuera = leer(hijo.stdout.take().map(|t| Box::new(t) as _));
    let quejas = leer(hijo.stderr.take().map(|t| Box::new(t) as _));
    let desde = Instant::now();
    let estado = loop {
        if let Some(e) = hijo.try_wait().map_err(|e| e.to_string())? {
            break e;
        }
        let tarde = desde.elapsed() > PLAZO;
        if tarde || !seguir() {
            let _ = hijo.kill();
            let _ = hijo.wait();
            return Err(if tarde { "tardaba demasiado y lo he parado".into() } else { CANCELADO.into() });
        }
        std::thread::sleep(Duration::from_millis(15));
    };
    let (texto, quejas) = (fuera.join().unwrap_or_default(), quejas.join().unwrap_or_default());
    if !estado.success() {
        let ultima = quejas.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("sin decir por qué").trim();
        return Err(format!("el programa de voz falló: {ultima}"));
    }
    Ok(super::texto::limpiar(&texto))
}

pub const CANCELADO: &str = "cancelado";

/// De muestras a texto. `seguir` se pregunta mientras corre: en cuanto diga que
/// no, se mata el programa.
pub fn transcribir(muestras: &[i16], idioma: &str, seguir: &dyn Fn() -> bool) -> Result<String, String> {
    // De uno en uno: dos a la vez son el doble de memoria y acaban más tarde.
    static TURNO: Mutex<()> = Mutex::new(());
    if !se_oye(muestras) {
        return Err("no se ha oído nada: mira que el micrófono no esté silenciado".into());
    }
    let motores = los_que_hay();
    let _turno = TURNO.lock().unwrap_or_else(|e| e.into_inner());
    recoger_olvidados();
    let muestras = &muestras[..muestras.len().min((TOPE_SEGUNDOS + 5) * HZ)];
    let mut fallo = FALTA.to_string();
    for motor in &motores {
        let desde = Instant::now();
        match con(motor, muestras, idioma, seguir) {
            Ok((texto, vueltas)) => {
                // Cuánto tardó, para poder mirarlo después. Lo dicho no se apunta en ningún sitio.
                crate::anotar_aviso(&format!(
                    "voz: {:.1} s de audio en {} ms con {}{}",
                    muestras.len() as f32 / HZ as f32,
                    desde.elapsed().as_millis(),
                    motor.nombre(),
                    if vueltas > 1 { ", dos vueltas" } else { "" },
                ));
                return Ok(texto);
            }
            Err(e) if e == CANCELADO => return Err(e),
            // Que uno se caiga (VoCript cambió su modelo, por ejemplo) no deja a
            // nadie sin lo que ha dicho: se prueba con el siguiente.
            Err(e) => {
                crate::anotar(&format!("voz: falló {}: {e}", motor.nombre()));
                fallo = e;
            }
        }
    }
    Err(fallo)
}

/// Con uno en concreto. Devuelve también las vueltas que hicieron falta.
fn con(motor: &Motor, muestras: &[i16], idioma: &str, seguir: &dyn Fn() -> bool) -> Result<(String, u8), String> {
    let texto = correr(motor, &trocear(muestras, TROZO), idioma, seguir)?;
    let ingles = super::texto::cuanto_ingles(&texto);
    if matches!(motor, Motor::Whisper { .. }) || idioma != "es" || ingles <= 0.08 {
        return Ok((texto, 1));
    }
    // Se ha pasado al inglés. En trozos cortos no le da por ahí; si también en
    // ellos sale inglés, es que se ha hablado en inglés, y vale la primera.
    let otra = correr(motor, &trocear(muestras, TROZO_CORTO), idioma, seguir)?;
    let mejor = super::texto::cuanto_ingles(&otra) < ingles * 0.7;
    Ok((if mejor { otra } else { texto }, 2))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_wav_va_y_vuelve_con_su_aire() {
        let m: Vec<i16> = (0..5000).map(|i| (i % 300) as i16 - 150).collect();
        let vuelta = de_wav(&como_wav(&m)).unwrap();
        assert_eq!(vuelta.len(), m.len() + HZ);
        assert_eq!(&vuelta[HZ / 2..HZ / 2 + m.len()], &m[..]);
        assert!(vuelta[..HZ / 2].iter().all(|&x| x == 0));
        assert!(de_wav(b"RIFFxxxxWAVE").is_err());
        assert!(de_wav(&vec![7u8; 200]).is_err());
        let mut roto = como_wav(&m);
        roto[40..44].copy_from_slice(&u32::MAX.to_le_bytes());
        assert_eq!(de_wav(&roto).unwrap().len(), m.len() + HZ, "un largo mentiroso no se sale del archivo");
    }

    #[test]
    fn se_corta_en_la_pausa_y_no_se_pierde_nada() {
        // 60 s hablando con una pausa en el segundo 33.
        let mut m = vec![5000i16; 60 * HZ];
        m[33 * HZ..33 * HZ + HZ / 2].fill(0);
        let t = trocear(&m, 40);
        assert_eq!(t.len(), 2);
        assert!((33 * HZ..34 * HZ).contains(&t[0].len()), "{}", t[0].len() as f32 / HZ as f32);
        assert_eq!(t.concat(), m);
        assert_eq!(trocear(&m[..30 * HZ], 40).len(), 1);
        for s in [41, 79, 120, 300] {
            let m = vec![1i16; s * HZ];
            let t = trocear(&m, 40);
            assert_eq!(t.iter().map(|t| t.len()).sum::<usize>(), m.len());
            assert!(t.iter().all(|t| t.len() <= 41 * HZ && t.len() >= HZ));
        }
    }

    #[test]
    fn al_modelo_no_se_le_da_silencio() {
        assert!(!se_oye(&vec![0; HZ]));
        assert!(!se_oye(&vec![90; HZ]));
        assert!(se_oye(&[0, 0, -900]));
        assert!(transcribir(&vec![0; HZ], "es", &|| true).unwrap_err().contains("no se ha oído nada"));
    }

    #[test]
    fn el_audio_se_borra_pase_lo_que_pase() {
        let t = Temporal::nuevo(&[1, 2, 3]).unwrap();
        let ruta = t.0.clone();
        assert!(ruta.is_file());
        drop(t);
        assert!(!ruta.exists());
        // Un programa que no existe: falla, y tampoco deja el audio.
        let antes = cuantos();
        let m = Motor::Bajado { exe: "no-existe-en-ningun-sitio".into(), modelo: "x".into() };
        assert!(correr(&m, &[&[1, 2, 3]], "es", &|| true).is_err());
        assert_eq!(cuantos(), antes);
        fn cuantos() -> usize {
            let mio = format!("{PREFIJO}{}-", std::process::id());
            std::fs::read_dir(std::env::temp_dir()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(&mio)).count()
        }
    }

    #[test]
    fn el_modelo_de_parakeet_no_se_le_da_a_whisper() {
        let d = std::env::temp_dir().join(format!("adeorq-modelos-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        for n in ["ggml-parakeet-tdt.bin", "ggml-small.bin", "ggml-base.bin", "leeme.txt"] {
            std::fs::write(d.join(n), b"x").unwrap();
        }
        assert_eq!(primer_modelo(&d).unwrap().file_name().unwrap(), "ggml-base.bin");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// De verdad, con un WAV y el modelo de esta máquina. Se lanza a mano:
    /// `ADEORQ_VOZ_WAV=x.wav cargo test --lib voz::motor -- --ignored --nocapture`
    #[test]
    #[ignore = "necesita el modelo bajado y un WAV"]
    fn transcribe_de_verdad() {
        let ruta = std::env::var("ADEORQ_VOZ_WAV").expect("ADEORQ_VOZ_WAV");
        let base = de_wav(&std::fs::read(ruta).unwrap()).unwrap();
        // Sin el de VoCript: su proceso es `adeorq.exe`, y esto es el de pruebas.
        for motor in los_que_hay().iter().filter(|m| m.nombre() != "vocript") {
            for s in [5, 30, 60] {
                let m: Vec<i16> = base.iter().copied().cycle().take(s * HZ).collect();
                let t = Instant::now();
                let (texto, vueltas) = con(motor, &m, "es", &|| true).unwrap();
                println!("{} {s} s -> {} ms, {vueltas} vuelta(s), {} letras", motor.nombre(), t.elapsed().as_millis(), texto.len());
            }
        }
    }
}
