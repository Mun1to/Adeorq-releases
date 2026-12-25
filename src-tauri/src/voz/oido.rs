//! El modelo que VoCript ya tiene en el disco, usado de ahí sin copiarlo.
//!
//! Munir, 2026-12-24: «que pese muy poco», y si VoCript ya tiene Parakeet, que
//! se use el suyo. Está en ONNX, que whisper.cpp no lee, pero Windows 11 trae
//! de serie el programa que lo corre (`System32\onnxruntime.dll`): ni un mega
//! de más en el instalador ni en la red.
//!
//! Cargarlo cuesta de uno a tres segundos, así que se carga al PULSAR, mientras
//! se habla, en un proceso aparte (`adeorq.exe --voz <carpeta>`). Al minuto sin
//! usarse, ese proceso se cierra y con él toda su memoria: sin hablar no hay
//! nada. Si Adeorq se muere, se le cierra la entrada y se va solo.

use super::motor::{CANCELADO, HZ, PLAZO};
use crate::SinVentana;
use ort::session::Session;
use ort::value::TensorRef;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const REPOSO: Duration = Duration::from_secs(60);
const CODIFICA: &str = "encoder-model.int8.onnx";
const DECODIFICA: &str = "decoder_joint-model.int8.onnx";
const PREPARA: &str = "nemo128.onnx";
const PALABRAS: &str = "vocab.txt";

/// El de Windows, por su ruta entera: nunca otro que haya en el PATH.
fn programa() -> Option<PathBuf> {
    let raiz = std::env::var_os("SystemRoot")?;
    Some(Path::new(&raiz).join("System32").join("onnxruntime.dll")).filter(|p| p.is_file())
}

/// La carpeta del Parakeet de VoCript, de cualquiera de sus ediciones, entera.
pub fn modelo_de_vocript() -> Option<PathBuf> {
    programa()?;
    carpetas_de_vocript(Path::new(&std::env::var_os("APPDATA")?)).into_iter().find(|d| entero(d))
}

/// Dónde lo tendría cada edición: todas guardan lo suyo en `com.vocript.<cuál>`.
/// En orden, para que con varias salga siempre la misma.
fn carpetas_de_vocript(datos: &Path) -> Vec<PathBuf> {
    let mut hay: Vec<PathBuf> = std::fs::read_dir(datos)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("com.vocript."))
        .map(|e| e.path().join("models").join("parakeet-tdt-0.6b-v3-int8"))
        .collect();
    hay.sort();
    hay
}

/// Con sus cuatro archivos y el grande de verdad grande: uno a medio bajar no vale.
fn entero(d: &Path) -> bool {
    let pesa = |n: &str| std::fs::metadata(d.join(n)).map_or(0, |m| m.len());
    pesa(CODIFICA) > 600_000_000 && pesa(DECODIFICA) > 10_000_000 && pesa(PREPARA) > 0 && pesa(PALABRAS) > 0
}

// ─── El modelo, dentro de su proceso ────────────────────────────────────────

struct Modelo {
    prepara: Session,
    codifica: Session,
    decodifica: Session,
    palabras: Vec<String>,
    nada: usize,
}

type R<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

impl Modelo {
    fn cargar(d: &Path, hilos: usize) -> R<Self> {
        let abrir = |n: &str| -> R<Session> {
            let s = Session::builder()?
                .with_intra_threads(hilos)
                .map_err(|e| e.to_string())?
                // Sin esto los hilos dan vueltas esperando trabajo y calientan el PC.
                .with_intra_op_spinning(false)
                // Sin su reserva propia de memoria: con 30 s de voz, 900 MB de pico en
                // vez de 1.500. Cuesta un segundo más, y solo en la primera frase larga.
                .and_then(|b| b.with_execution_providers([ort::ep::CPU::default().with_arena_allocator(false).build()]))
                .map_err(|e| e.to_string())?
                .commit_from_file(d.join(n))?;
            Ok(s)
        };
        let palabras: Vec<String> = std::fs::read_to_string(d.join(PALABRAS))?
            .lines()
            .filter_map(|l| l.rsplit_once(' ').map(|(p, _)| p.to_string()))
            .collect();
        let nada = palabras.iter().position(|p| p == "<blk>").ok_or("al vocabulario le falta su hueco")?;
        // El grande y los pequeños a la vez: se espera solo por el grande.
        std::thread::scope(|s| {
            let otros = s.spawn(|| -> R<(Session, Session)> { Ok((abrir(PREPARA)?, abrir(DECODIFICA)?)) });
            let codifica = abrir(CODIFICA)?;
            let (prepara, decodifica) = otros.join().map_err(|_| "se cayó al cargar")??;
            Ok(Modelo { prepara, codifica, decodifica, palabras, nada })
        })
    }

    fn oir(&mut self, muestras: &[i16]) -> R<String> {
        let aire = HZ / 2;
        let mut onda = vec![0f32; muestras.len() + 2 * aire];
        for (o, m) in onda[aire..].iter_mut().zip(muestras) {
            *o = f32::from(*m) / 32768.0;
        }
        let largo = [onda.len() as i64];
        let rasgos = self.prepara.run(ort::inputs![
            "waveforms" => TensorRef::from_array_view(([1, onda.len()], &onda[..]))?,
            "waveforms_lens" => TensorRef::from_array_view(([1usize], &largo[..]))?,
        ])?;
        let oido = self.codifica.run(ort::inputs![
            "audio_signal" => rasgos["features"].view(),
            "length" => rasgos["features_lens"].view(),
        ])?;
        let (forma, datos) = oido["outputs"].try_extract_tensor::<f32>()?;
        let (ancho, pasos) = (forma[1] as usize, forma[2] as usize);
        let pasos_buenos = oido["encoded_lengths"].try_extract_tensor::<i64>()?.1.first().map_or(pasos, |&n| (n as usize).min(pasos));

        // Se avanza por el audio de 80 en 80 ms: en cada paso el modelo dice
        // una sílaba más o «nada», y con «nada» se pasa al siguiente.
        let (mut uno, mut dos) = (vec![0f32; 2 * 640], vec![0f32; 2 * 640]);
        let (mut ultima, mut texto) = (self.nada, String::new());
        let mut paso = vec![0f32; ancho];
        for i in 0..pasos_buenos {
            for (c, p) in paso.iter_mut().enumerate() {
                *p = datos[c * pasos + i];
            }
            for _ in 0..10 {
                let sale = self.decodifica.run(ort::inputs![
                    "encoder_outputs" => TensorRef::from_array_view(([1, ancho, 1], &paso[..]))?,
                    "targets" => TensorRef::from_array_view(([1usize, 1], &[ultima as i32][..]))?,
                    "target_length" => TensorRef::from_array_view(([1usize], &[1i32][..]))?,
                    "input_states_1" => TensorRef::from_array_view(([2usize, 1, 640], &uno[..]))?,
                    "input_states_2" => TensorRef::from_array_view(([2usize, 1, 640], &dos[..]))?,
                ])?;
                let notas = sale["outputs"].try_extract_tensor::<f32>()?.1;
                let notas = &notas[..notas.len().min(self.palabras.len())];
                let mejor = notas.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)).map_or(self.nada, |(k, _)| k);
                if mejor == self.nada {
                    break;
                }
                let p = &self.palabras[mejor];
                if !(p.starts_with('<') && p.ends_with('>')) {
                    texto.push_str(&p.replace('\u{2581}', " "));
                }
                ultima = mejor;
                uno.copy_from_slice(sale["output_states_1"].try_extract_tensor::<f32>()?.1);
                dos.copy_from_slice(sale["output_states_2"].try_extract_tensor::<f32>()?.1);
            }
        }
        Ok(texto.trim().to_string())
    }
}

/// Abre el `onnxruntime.dll` de Windows y se lo da a `ort`. A mano, y no con su
/// `load-dynamic`, porque en la 2.0.0-rc.12 eso no compila con la API 17, que es
/// la que trae Windows 11. Solo se busca en `System32`.
fn enchufar() -> R<()> {
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32};
    programa().ok_or("a este Windows le falta onnxruntime.dll")?;
    let nombre: Vec<u16> = "onnxruntime.dll\0".encode_utf16().collect();
    let api = unsafe {
        let dll = LoadLibraryExW(nombre.as_ptr(), std::ptr::null_mut(), LOAD_LIBRARY_SEARCH_SYSTEM32);
        if dll.is_null() {
            return Err("no pude abrir el onnxruntime.dll de Windows".into());
        }
        let base = GetProcAddress(dll, c"OrtGetApiBase".as_ptr().cast()).ok_or("ese onnxruntime.dll no es de los que valen")?;
        let base: unsafe extern "system" fn() -> *const ort::sys::OrtApiBase = std::mem::transmute(base);
        ((*base()).GetApi)(ort::sys::ORT_API_VERSION).as_ref().ok_or("el onnxruntime.dll de este Windows es demasiado antiguo")?
    };
    ort::set_api(api.clone());
    Ok(())
}

fn cargar(d: &Path) -> R<Modelo> {
    enchufar()?;
    Modelo::cargar(d, super::motor::hilos())
}

/// `adeorq.exe --voz <carpeta>`: carga el modelo y contesta por su salida a lo
/// que le llega por su entrada, hasta que se la cierren. Cada petición es
/// cuántas muestras y las muestras; cada respuesta, si fue bien, cuántos bytes
/// y el texto.
pub fn principal(carpeta: &str) -> i32 {
    let mut modelo = cargar(Path::new(carpeta)).map_err(|e| e.to_string());
    let (mut entra, mut sale) = (std::io::stdin().lock(), std::io::stdout().lock());
    loop {
        let mut n = [0u8; 4];
        if entra.read_exact(&mut n).is_err() {
            return 0;
        }
        let mut datos = vec![0u8; u32::from_le_bytes(n) as usize * 2];
        if entra.read_exact(&mut datos).is_err() {
            return 0;
        }
        let r = match &mut modelo {
            Ok(m) => m.oir(&super::motor::de_bytes(&datos)).map_err(|e| e.to_string()),
            Err(e) => Err(e.clone()),
        };
        let (bien, texto) = match r {
            Ok(t) => (0u8, t),
            Err(e) => (1u8, e),
        };
        let mut v = vec![bien];
        v.extend_from_slice(&(texto.len() as u32).to_le_bytes());
        v.extend_from_slice(texto.as_bytes());
        if sale.write_all(&v).and_then(|()| sale.flush()).is_err() {
            return 0;
        }
    }
}

// ─── Desde Adeorq ───────────────────────────────────────────────────────────

struct Ayudante {
    hijo: Child,
    entra: ChildStdin,
    sale: Receiver<Result<String, String>>,
    carpeta: PathBuf,
}

impl Drop for Ayudante {
    fn drop(&mut self) {
        let _ = self.hijo.kill();
        let _ = self.hijo.wait();
    }
}

static AYUDANTE: Mutex<Option<Ayudante>> = Mutex::new(None);
/// Está transcribiendo: lo tiene cogido `transcribir`, no hay que lanzar otro.
static OCUPADO: AtomicBool = AtomicBool::new(false);
static NACE: LazyLock<Instant> = LazyLock::new(Instant::now);
static USADO: AtomicU64 = AtomicU64::new(0);

/// Se sigue hablando: que no se cierre todavía.
pub fn tocar() {
    USADO.store(NACE.elapsed().as_millis() as u64, Ordering::Relaxed);
}

fn lanzar(carpeta: &Path) -> Result<Ayudante, String> {
    let yo = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut hijo = Command::new(yo)
        .arg("--voz")
        .arg(carpeta)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .sin_ventana()
        .spawn()
        .map_err(|e| format!("no pude abrir el proceso de voz: {e}"))?;
    let (Some(entra), Some(mut tubo)) = (hijo.stdin.take(), hijo.stdout.take()) else {
        return Err("el proceso de voz nació sin tubos".into());
    };
    let (tx, sale) = channel();
    std::thread::spawn(move || {
        let mut uno = || -> std::io::Result<Result<String, String>> {
            let mut cabeza = [0u8; 5];
            tubo.read_exact(&mut cabeza)?;
            let mut v = vec![0u8; u32::from_le_bytes([cabeza[1], cabeza[2], cabeza[3], cabeza[4]]) as usize];
            tubo.read_exact(&mut v)?;
            let t = String::from_utf8_lossy(&v).into_owned();
            Ok(if cabeza[0] == 0 { Ok(t) } else { Err(t) })
        };
        while let Ok(r) = uno() {
            if tx.send(r).is_err() {
                return;
            }
        }
    });
    Ok(Ayudante { hijo, entra, sale, carpeta: carpeta.into() })
}

/// Que el modelo se vaya cargando: se llama al empezar a hablar.
pub fn despertar(carpeta: &Path) {
    tocar();
    if OCUPADO.load(Ordering::SeqCst) {
        return;
    }
    let mut a = AYUDANTE.lock().unwrap_or_else(|e| e.into_inner());
    if a.as_mut().is_some_and(|a| a.carpeta == carpeta && matches!(a.hijo.try_wait(), Ok(None))) {
        return;
    }
    *a = lanzar(carpeta).ok();
    if a.is_some() {
        vigilar();
    }
}

/// Un hilo mientras haya proceso, que lo cierra al minuto sin usarse.
fn vigilar() {
    static VIGILANDO: AtomicBool = AtomicBool::new(false);
    if VIGILANDO.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(2));
        let quieto = NACE.elapsed().saturating_sub(Duration::from_millis(USADO.load(Ordering::Relaxed)));
        if quieto < REPOSO || OCUPADO.load(Ordering::SeqCst) {
            continue;
        }
        let mut a = AYUDANTE.lock().unwrap_or_else(|e| e.into_inner());
        *a = None;
        VIGILANDO.store(false, Ordering::SeqCst);
        return;
    });
}

/// Los trozos a texto. Cancelar mata el proceso, que es lo que para el cálculo.
pub fn transcribir(carpeta: &Path, trozos: &[&[i16]], seguir: &dyn Fn() -> bool) -> Result<String, String> {
    struct Ocupado;
    impl Drop for Ocupado {
        fn drop(&mut self) {
            OCUPADO.store(false, Ordering::SeqCst);
        }
    }
    despertar(carpeta);
    let mut a = {
        let mut sitio = AYUDANTE.lock().unwrap_or_else(|e| e.into_inner());
        OCUPADO.store(true, Ordering::SeqCst);
        sitio.take()
    }
    .ok_or("no pude abrir el proceso de voz")?;
    let ocupado = Ocupado;
    let desde = Instant::now();
    let mut lineas = Vec::new();
    for t in trozos {
        let mut v = Vec::with_capacity(4 + t.len() * 2);
        v.extend_from_slice(&(t.len() as u32).to_le_bytes());
        v.extend(t.iter().flat_map(|m| m.to_le_bytes()));
        a.entra.write_all(&v).and_then(|()| a.entra.flush()).map_err(|e| format!("el proceso de voz se cerró: {e}"))?;
        lineas.push(loop {
            match a.sale.recv_timeout(Duration::from_millis(20)) {
                Ok(r) => break r?,
                Err(RecvTimeoutError::Disconnected) => return Err("el proceso de voz se cerró".into()),
                Err(RecvTimeoutError::Timeout) if !seguir() => return Err(CANCELADO.into()),
                Err(RecvTimeoutError::Timeout) if desde.elapsed() > PLAZO => return Err("tardaba demasiado y lo he parado".into()),
                Err(RecvTimeoutError::Timeout) => {}
            }
        });
    }
    tocar();
    *AYUDANTE.lock().unwrap_or_else(|e| e.into_inner()) = Some(a);
    drop(ocupado);
    Ok(lineas.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_modelo_a_medias_no_vale() {
        let d = std::env::temp_dir().join(format!("adeorq-oido-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        assert!(!entero(&d));
        for n in [CODIFICA, DECODIFICA, PREPARA, PALABRAS] {
            std::fs::write(d.join(n), b"x").unwrap();
        }
        assert!(!entero(&d), "están los cuatro, pero el grande no lo es");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn se_mira_en_todas_las_ediciones_de_vocript_y_en_nada_mas() {
        let d = std::env::temp_dir().join(format!("adeorq-ediciones-{}", std::process::id()));
        for n in ["com.vocript.b", "com.otra.app", "com.vocript.a"] {
            std::fs::create_dir_all(d.join(n)).unwrap();
        }
        let de = |n: &str| d.join(n).join("models").join("parakeet-tdt-0.6b-v3-int8");
        assert_eq!(carpetas_de_vocript(&d), [de("com.vocript.a"), de("com.vocript.b")]);
        assert!(carpetas_de_vocript(&d.join("no-existe")).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Con el modelo de VoCript de esta máquina y los WAV de `ADEORQ_VOZ_WAVS`.
    /// Se lanza a mano.
    #[test]
    #[ignore = "necesita el modelo de VoCript y unos WAV"]
    fn oye_de_verdad() {
        let d = modelo_de_vocript().expect("sin modelo");
        let t = Instant::now();
        let mut m = cargar(&d).unwrap();
        println!("cargar: {} ms", t.elapsed().as_millis());
        for ruta in std::env::var("ADEORQ_VOZ_WAVS").unwrap().split(';') {
            let a = crate::voz::motor::de_wav(&std::fs::read(ruta).unwrap()).unwrap();
            let t = Instant::now();
            let texto = m.oir(&a).unwrap();
            println!("{:.1} s -> {} ms | {}", a.len() as f32 / HZ as f32, t.elapsed().as_millis(), crate::voz::texto::limpiar(&texto));
        }
    }
}
