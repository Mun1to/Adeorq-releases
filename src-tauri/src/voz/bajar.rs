//! El modelo de voz se baja una vez, y solo cuando se pide.
//!
//! No va en el instalador: son 416 MB que quien no dicte no necesita, y con
//! VoCript en el equipo ni eso, porque se usa el suyo (`oido.rs`). Se baja
//! de una dirección fija (la revisión va dentro, no «la última»), a un archivo
//! aparte, y solo pasa a su sitio si pesa lo que tiene que pesar y su huella
//! coincide: así ni una bajada a medias ni otro archivo se usan nunca.

use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

struct Pieza {
    url: &'static str,
    nombre: &'static str,
    pesa: u64,
    sha256: &'static str,
}

/// NVIDIA Parakeet TDT 0.6B v3, comprimido por el proyecto whisper.cpp. El
/// modelo es CC-BY-4.0: su autor se nombra en `THIRD-PARTY-NOTICES`.
const MODELO: Pieza = Pieza {
    url: "https://huggingface.co/ggml-org/parakeet-GGUF/resolve/35156454d1a39de06863303dd209fd2bed6ee079/ggml-parakeet-tdt-0.6b-v3-q4_k.bin",
    nombre: "ggml-parakeet-tdt-0.6b-v3-q4_k.bin",
    pesa: 415_611_879,
    sha256: "8b205b8b39c6535e153de6fb11c51db46125d45c4f16ba496fe41a0fe71b885e",
};

/// El programa que lo corre, de whisper.cpp (MIT). Solo si no lo hay ya.
const MOTOR: Pieza = Pieza {
    url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
    nombre: "whisper-bin-x64.zip",
    pesa: 9_168_428,
    sha256: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
};

static BAJANDO: AtomicBool = AtomicBool::new(false);
static PARAR: AtomicBool = AtomicBool::new(false);
static HECHOS: AtomicU64 = AtomicU64::new(0);
static TOTAL: AtomicU64 = AtomicU64::new(0);
static FALLO: Mutex<Option<String>> = Mutex::new(None);

/// El modelo, si está entero. El tamaño basta: solo llega ahí con la huella buena.
pub fn modelo_bajado() -> Option<PathBuf> {
    let p = super::motor::carpeta().ok()?.join(MODELO.nombre);
    std::fs::metadata(&p).is_ok_and(|m| m.is_file() && m.len() == MODELO.pesa).then_some(p)
}

/// Lo que queda por bajar, en bytes; 0 si ya está todo.
pub fn falta() -> u64 {
    let modelo = if modelo_bajado().is_some() { 0 } else { MODELO.pesa };
    let motor = if super::motor::parakeet_exe().is_some() { 0 } else { MOTOR.pesa };
    modelo + motor
}

/// Lo que lleva bajado y el total, mientras baja.
pub fn como_va() -> Option<(u64, u64)> {
    BAJANDO.load(Ordering::SeqCst).then(|| (HECHOS.load(Ordering::Relaxed), TOTAL.load(Ordering::Relaxed)))
}

pub fn fallo() -> Option<String> {
    FALLO.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

pub fn parar() {
    PARAR.store(true, Ordering::SeqCst);
}

pub fn borrar() -> Result<(), String> {
    if como_va().is_some() {
        return Err("se está bajando ahora mismo".into());
    }
    let d = super::motor::carpeta()?;
    if d.is_dir() {
        std::fs::remove_dir_all(&d).map_err(|e| format!("no pude borrarlo: {e}"))?;
    }
    Ok(())
}

/// Baja lo que falte. Si ya se estaba bajando, no hace nada.
pub async fn bajar(contar: impl Fn()) -> Result<(), String> {
    if BAJANDO.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    PARAR.store(false, Ordering::SeqCst);
    HECHOS.store(0, Ordering::Relaxed);
    TOTAL.store(falta(), Ordering::Relaxed);
    *FALLO.lock().unwrap_or_else(|e| e.into_inner()) = None;
    let r = todo(&contar).await;
    if let Err(e) = &r {
        if e != super::motor::CANCELADO {
            crate::anotar(&format!("voz: la bajada del modelo falló: {e}"));
            *FALLO.lock().unwrap_or_else(|e| e.into_inner()) = Some(e.clone());
        }
    }
    BAJANDO.store(false, Ordering::SeqCst);
    r
}

async fn todo(contar: &impl Fn()) -> Result<(), String> {
    let dir = super::motor::carpeta()?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // El programa primero: si aquí no lo hay, no se bajan 416 MB para nada.
    if super::motor::parakeet_exe().is_none() {
        if !cfg!(windows) {
            return Err("falta whisper.cpp: instálalo y vuelve a intentarlo".into());
        }
        let zip = dir.join(MOTOR.nombre);
        traer(MOTOR.url, &zip, MOTOR.pesa, MOTOR.sha256, contar).await?;
        let r = desempaquetar(&zip, &dir);
        let _ = std::fs::remove_file(&zip);
        r?;
    }
    if modelo_bajado().is_none() {
        traer(MODELO.url, &dir.join(MODELO.nombre), MODELO.pesa, MODELO.sha256, contar).await?;
    }
    Ok(())
}

/// Un archivo de la red a su sitio, y solo si es el que tiene que ser.
async fn traer(url: &str, destino: &Path, pesa: u64, sha256: &str, contar: &impl Fn()) -> Result<(), String> {
    let parte = destino.with_extension("parte");
    let r = traer_a(url, &parte, pesa, sha256, contar).await;
    match r {
        Ok(()) => std::fs::rename(&parte, destino).map_err(|e| e.to_string()),
        Err(e) => {
            let _ = std::fs::remove_file(&parte);
            Err(e)
        }
    }
}

async fn traer_a(url: &str, parte: &Path, pesa: u64, sha256: &str, contar: &impl Fn()) -> Result<(), String> {
    let sin_red = |e: reqwest::Error| format!("no he podido bajarlo: {}", e.without_url());
    let cliente = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(45))
        .build()
        .map_err(sin_red)?;
    let mut res = cliente.get(url).send().await.and_then(|r| r.error_for_status()).map_err(sin_red)?;
    let mut f = std::io::BufWriter::new(std::fs::File::create(parte).map_err(|e| e.to_string())?);
    let (mut huella, mut hechos, mut dicho) = (Sha256::new(), 0u64, 0u64);
    while let Some(trozo) = res.chunk().await.map_err(sin_red)? {
        if PARAR.load(Ordering::SeqCst) {
            return Err(super::motor::CANCELADO.into());
        }
        hechos += trozo.len() as u64;
        if hechos > pesa {
            return Err("lo que llega no es el modelo: pesa más de la cuenta".into());
        }
        huella.update(&trozo);
        f.write_all(&trozo).map_err(|e| format!("no cabe o no se puede escribir: {e}"))?;
        HECHOS.fetch_add(trozo.len() as u64, Ordering::Relaxed);
        if hechos - dicho > 2_000_000 || hechos == pesa {
            dicho = hechos;
            contar();
        }
    }
    f.flush().map_err(|e| format!("no cabe o no se puede escribir: {e}"))?;
    if hechos != pesa {
        return Err("la bajada se cortó a medias: vuelve a intentarlo".into());
    }
    let sale: String = huella.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if sale != sha256 {
        return Err("lo que ha llegado no es el modelo de verdad (su huella no coincide) y lo he borrado".into());
    }
    Ok(())
}

/// Del zip solo salen el programa y lo suyo. Lo abre el `tar` de Windows, que
/// viene con el sistema: por su ruta entera, para no lanzar otro del PATH.
#[cfg(windows)]
fn desempaquetar(zip: &Path, dir: &Path) -> Result<(), String> {
    use crate::SinVentana;
    let nuevo = dir.join("motor-nuevo");
    let _ = std::fs::remove_dir_all(&nuevo);
    std::fs::create_dir_all(&nuevo).map_err(|e| e.to_string())?;
    let raiz = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let s = std::process::Command::new(Path::new(&raiz).join("System32").join("tar.exe"))
        .arg("-xf")
        .arg(zip)
        .arg("-C")
        .arg(&nuevo)
        .args(["--strip-components", "1", "Release/parakeet-cli.exe", "Release/parakeet.dll", "Release/ggml*.dll"])
        .sin_ventana()
        .output()
        .map_err(|e| format!("no pude abrir el programa de voz: {e}"))?;
    if !s.status.success() || !nuevo.join("parakeet-cli.exe").is_file() {
        let _ = std::fs::remove_dir_all(&nuevo);
        return Err(format!("no pude abrir el programa de voz: {}", String::from_utf8_lossy(&s.stderr).trim()));
    }
    let motor = dir.join("motor");
    let _ = std::fs::remove_dir_all(&motor);
    std::fs::rename(&nuevo, &motor).map_err(|e| e.to_string())
}

#[cfg(not(windows))]
fn desempaquetar(_: &Path, _: &Path) -> Result<(), String> {
    Err("falta whisper.cpp".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    /// Un servidor de una sola respuesta, que dice que manda `largo` bytes.
    fn servir(cuerpo: &'static [u8], largo: usize) -> String {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/m.bin", l.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let _ = s.read(&mut [0u8; 2048]);
            let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {largo}\r\nConnection: close\r\n\r\n");
            let _ = s.write_all(cuerpo);
        });
        url
    }

    #[test]
    fn solo_llega_a_su_sitio_lo_que_tiene_su_huella() {
        const HOLA: &str = "b221d9dbb083a7f33428d7c2a3c3198ae925614d70210e28716ccaa7cd4ddb79";
        let d = std::env::temp_dir().join(format!("adeorq-bajar-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let destino = d.join("m.bin");
        let ir = |cuerpo: &'static [u8], largo: usize, pesa: u64, sha: &str| {
            let r = tauri::async_runtime::block_on(traer(&servir(cuerpo, largo), &destino, pesa, sha, &|| {}));
            assert!(!d.join("m.parte").exists(), "no queda nada a medias");
            r
        };
        assert!(ir(b"hola", 4, 4, &"0".repeat(64)).unwrap_err().contains("huella"));
        assert!(ir(b"hola!", 5, 4, HOLA).unwrap_err().contains("pesa más"));
        assert!(ir(b"hol", 3, 4, HOLA).unwrap_err().contains("a medias"));
        assert!(ir(b"hol", 4, 4, HOLA).is_err(), "cortada por la red");
        assert!(!destino.exists());
        ir(b"hola", 4, 4, HOLA).unwrap();
        assert_eq!(std::fs::read(&destino).unwrap(), b"hola");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Con el zip de verdad en `ADEORQ_VOZ_ZIP`. Se lanza a mano.
    #[test]
    #[ignore = "necesita el zip de whisper.cpp"]
    fn el_motor_sale_del_zip() {
        let d = std::env::temp_dir().join(format!("adeorq-zip-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        desempaquetar(Path::new(&std::env::var("ADEORQ_VOZ_ZIP").unwrap()), &d).unwrap();
        let hay: Vec<String> = std::fs::read_dir(d.join("motor")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into()).collect();
        println!("{hay:?}");
        assert!(hay.contains(&"parakeet.dll".to_string()) && !hay.iter().any(|n| n.contains("whisper")));
        let _ = std::fs::remove_dir_all(&d);
    }
}
