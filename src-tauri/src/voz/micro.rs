//! El micrófono, abierto por Adeorq y no por la página.
//!
//! Por la ventana (`getUserMedia`) se tardaba medio segundo en oír la primera
//! muestra, y más de uno la primera vez: el principio de la frase se perdía.
//! Aquí se prepara antes (al pasar el ratón por el icono o al pulsar las teclas
//! del atajo) y preparado NO escucha: Windows ni enciende su indicador. Empezar
//! es ya instantáneo.
//!
//! Un hilo lleva el micrófono entero, porque sus objetos no cambian de hilo, y
//! al minuto sin usarse lo suelta y se muere: en reposo no queda nada.

use super::motor::{HZ, TOPE_SEGUNDOS};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows::core::HSTRING;
use windows::Win32::Media::Audio::{
    eCapture, eConsole, IAudioCaptureClient, IAudioClient, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator,
    AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
    AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, WAVEFORMATEX, WAVE_FORMAT_PCM,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED};

const REPOSO: Duration = Duration::from_secs(60);
/// Lo que se sigue oyendo tras decir «para»: la última sílaba.
const COLA: Duration = Duration::from_millis(180);
const CADA: Duration = Duration::from_millis(20);

/// Lo que se le va contando a la pantalla mientras se graba.
#[derive(Clone, serde::Serialize)]
pub struct Pulso {
    /// Cuánto se oye, de 0 a 1.
    pub nivel: f32,
    pub ms: u64,
    /// Ya no se graba más: se llegó al tope o el micrófono se desconectó.
    pub fin: bool,
}

type Avisar = Box<dyn Fn(Pulso) + Send>;
enum Orden {
    Preparar,
    Empezar(Avisar, Sender<Result<(), String>>),
    Parar(Sender<Result<Vec<i16>, String>>),
    Cancelar,
}

static HILO: Mutex<Option<Sender<Orden>>> = Mutex::new(None);

fn mandar(mut orden: Orden) {
    let mut hilo = HILO.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(h) = hilo.as_ref() {
        match h.send(orden) {
            Ok(()) => return,
            // El hilo ya no está: la orden vuelve y va al nuevo.
            Err(e) => orden = e.0,
        }
    }
    if matches!(orden, Orden::Cancelar) {
        return;
    }
    let (tx, rx) = channel();
    let _ = tx.send(orden);
    if std::thread::Builder::new().name("microfono".into()).spawn(move || llevar(&rx)).is_ok() {
        *hilo = Some(tx);
    }
}

const SIN_HILO: &str = "el micrófono no contesta";

pub fn preparar() {
    mandar(Orden::Preparar);
}

pub fn empezar(avisar: Avisar) -> Result<(), String> {
    let (tx, rx) = channel();
    mandar(Orden::Empezar(avisar, tx));
    rx.recv_timeout(Duration::from_secs(10)).map_err(|_| SIN_HILO.to_string())?
}

pub fn parar() -> Result<Vec<i16>, String> {
    let (tx, rx) = channel();
    mandar(Orden::Parar(tx));
    rx.recv_timeout(Duration::from_secs(10)).map_err(|_| SIN_HILO.to_string())?
}

pub fn cancelar() {
    mandar(Orden::Cancelar);
}

/// Un micrófono preparado. Mientras no se le diga `arrancar`, no oye.
trait Fuente {
    fn vale_todavia(&self) -> bool;
    fn arrancar(&mut self) -> Result<(), String>;
    /// Lo que haya llegado desde la última vez.
    fn leer(&mut self, a: &mut Vec<i16>) -> Result<(), String>;
    fn parar(&mut self);
}

struct Wasapi {
    enumerador: IMMDeviceEnumerator,
    id: HSTRING,
    cliente: IAudioClient,
    captura: IAudioCaptureClient,
}

fn por_que(e: windows::core::Error) -> String {
    match e.code().0 as u32 {
        0x8007_0490 => "no encuentro ningún micrófono conectado".into(),
        0x8007_0005 => "Windows tiene el micrófono bloqueado: Configuración › Privacidad › Micrófono".into(),
        0x8889_000A => "el micrófono lo está usando otro programa".into(),
        0x8889_0004 => "el micrófono se ha desconectado".into(),
        _ => format!("el micrófono falló: {}", e.message()),
    }
}

/// El micrófono que Windows tiene puesto por defecto, y su nombre interno.
unsafe fn el_de_windows(e: &IMMDeviceEnumerator) -> windows::core::Result<(IMMDevice, HSTRING)> {
    unsafe {
        let d = e.GetDefaultAudioEndpoint(eCapture, eConsole)?;
        let p = d.GetId()?;
        let id = HSTRING::from_wide(p.as_wide());
        CoTaskMemFree(Some(p.0 as *const _));
        Ok((d, id))
    }
}

impl Wasapi {
    fn abrir() -> Result<Self, String> {
        // El remuestreo lo hace Windows: se le pide lo que quiere el modelo.
        let formato = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16,
            nChannels: 1,
            nSamplesPerSec: HZ as u32,
            nAvgBytesPerSec: HZ as u32 * 2,
            nBlockAlign: 2,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        unsafe {
            let enumerador: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(por_que)?;
            let (aparato, id) = el_de_windows(&enumerador).map_err(por_que)?;
            let cliente: IAudioClient = aparato.Activate(CLSCTX_ALL, None).map_err(por_que)?;
            cliente
                .Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                    20_000_000, // dos segundos de sitio, en centenas de nanosegundos
                    0,
                    &formato,
                    None,
                )
                .map_err(por_que)?;
            let captura: IAudioCaptureClient = cliente.GetService().map_err(por_que)?;
            Ok(Wasapi { enumerador, id, cliente, captura })
        }
    }
}

impl Fuente for Wasapi {
    /// Si ha enchufado unos cascos desde que se preparó, el bueno es otro.
    fn vale_todavia(&self) -> bool {
        unsafe { el_de_windows(&self.enumerador).is_ok_and(|(_, id)| id == self.id) }
    }
    fn arrancar(&mut self) -> Result<(), String> {
        unsafe { self.cliente.Start().map_err(por_que) }
    }
    fn leer(&mut self, a: &mut Vec<i16>) -> Result<(), String> {
        unsafe {
            while self.captura.GetNextPacketSize().map_err(por_que)? > 0 {
                let (mut datos, mut n, mut marcas) = (std::ptr::null_mut(), 0u32, 0u32);
                self.captura.GetBuffer(&mut datos, &mut n, &mut marcas, None, None).map_err(por_que)?;
                if datos.is_null() || marcas & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                    a.resize(a.len() + n as usize, 0);
                } else {
                    a.extend_from_slice(std::slice::from_raw_parts(datos.cast::<i16>(), n as usize));
                }
                self.captura.ReleaseBuffer(n).map_err(por_que)?;
            }
        }
        Ok(())
    }
    fn parar(&mut self) {
        unsafe {
            let _ = self.cliente.Stop();
            let _ = self.cliente.Reset();
        }
    }
}

/// Un WAV que hace de micrófono, para probar el camino entero sin voz ni ruido.
/// Solo en desarrollo: en la app publicada no existe.
#[cfg(debug_assertions)]
struct Archivo {
    muestras: Vec<i16>,
    desde: Instant,
    leidas: usize,
}

#[cfg(debug_assertions)]
impl Fuente for Archivo {
    fn vale_todavia(&self) -> bool {
        true
    }
    fn arrancar(&mut self) -> Result<(), String> {
        (self.desde, self.leidas) = (Instant::now(), 0);
        Ok(())
    }
    fn leer(&mut self, a: &mut Vec<i16>) -> Result<(), String> {
        let hasta = self.desde.elapsed().as_millis() as usize * HZ / 1000;
        a.extend((self.leidas..hasta).map(|i| self.muestras.get(i).copied().unwrap_or(0)));
        self.leidas = hasta;
        Ok(())
    }
    fn parar(&mut self) {}
}

fn abrir() -> Result<Box<dyn Fuente>, String> {
    #[cfg(debug_assertions)]
    if let Ok(ruta) = std::env::var("ADEORQ_MICRO_WAV") {
        let muestras = super::motor::de_wav(&std::fs::read(ruta).map_err(|e| e.to_string())?)?;
        return Ok(Box::new(Archivo { muestras, desde: Instant::now(), leidas: 0 }));
    }
    Ok(Box::new(Wasapi::abrir()?))
}

/// De la fuerza del sonido a una barra: de -55 dB (un cuarto callado) a -10.
fn nivel(m: &[i16]) -> f32 {
    if m.is_empty() {
        return 0.0;
    }
    let media = m.iter().map(|&x| (x as f32).powi(2)).sum::<f32>() / m.len() as f32;
    let db = 20.0 * (media.sqrt().max(1.0) / 32768.0).log10();
    ((db + 55.0) / 45.0).clamp(0.0, 1.0)
}

struct Grabando {
    muestras: Vec<i16>,
    desde: Instant,
    avisar: Avisar,
    dicho: usize,
    acabado: bool,
}

impl Grabando {
    fn contar(&mut self, fin: bool) {
        let nuevas = &self.muestras[self.dicho..];
        (self.avisar)(Pulso { nivel: nivel(nuevas), ms: self.desde.elapsed().as_millis() as u64, fin });
        self.dicho = self.muestras.len();
    }
}

fn llevar(ordenes: &Receiver<Orden>) {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let mut fuente: Option<Box<dyn Fuente>> = None;
    let mut grabando: Option<Grabando> = None;
    loop {
        let espera = if grabando.as_ref().is_some_and(|g| !g.acabado) { CADA } else { REPOSO };
        let orden = match ordenes.recv_timeout(espera) {
            Ok(o) => Some(o),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        match orden {
            Some(Orden::Preparar) => {
                if grabando.is_none() && !fuente.as_ref().is_some_and(|f| f.vale_todavia()) {
                    fuente = abrir().ok();
                }
            }
            Some(Orden::Empezar(avisar, tx)) => {
                if let (Some(_), Some(f)) = (grabando.take(), fuente.as_mut()) {
                    f.parar();
                }
                let r = arrancar(&mut fuente);
                if r.is_ok() {
                    grabando = Some(Grabando { muestras: Vec::new(), desde: Instant::now(), avisar, dicho: 0, acabado: false });
                }
                let _ = tx.send(r);
            }
            Some(Orden::Parar(tx)) => {
                let _ = tx.send(match grabando.take() {
                    Some(mut g) => {
                        if let (false, Some(f)) = (g.acabado, fuente.as_mut()) {
                            std::thread::sleep(COLA);
                            let _ = f.leer(&mut g.muestras);
                            f.parar();
                        }
                        Ok(g.muestras)
                    }
                    None => Err("no se estaba grabando".into()),
                });
            }
            Some(Orden::Cancelar) => {
                if let (Some(_), Some(f)) = (grabando.take(), fuente.as_mut()) {
                    f.parar();
                }
            }
            None if grabando.is_none() => {
                // Con el cerrojo puesto nadie puede estar mandando otra orden.
                let mut hilo = HILO.lock().unwrap_or_else(|e| e.into_inner());
                *hilo = None;
                let tarde = ordenes.try_recv();
                drop(hilo);
                if let Ok(o) = tarde {
                    mandar(o);
                }
                return;
            }
            None => {}
        }
        let (Some(g), Some(f)) = (grabando.as_mut(), fuente.as_mut()) else { continue };
        if g.acabado {
            continue;
        }
        let leido = f.leer(&mut g.muestras);
        if leido.is_err() || g.muestras.len() >= TOPE_SEGUNDOS * HZ {
            g.acabado = true;
            f.parar();
            g.contar(true);
            if leido.is_err() {
                fuente = None;
            }
        } else if (g.dicho == 0 && !g.muestras.is_empty()) || g.muestras.len() - g.dicho >= HZ / 12 {
            g.contar(false);
        }
    }
}

fn arrancar(fuente: &mut Option<Box<dyn Fuente>>) -> Result<(), String> {
    if let Some(f) = fuente.as_mut() {
        if f.vale_todavia() && f.arrancar().is_ok() {
            return Ok(());
        }
    }
    let mut f = abrir()?;
    f.arrancar()?;
    *fuente = Some(f);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_nivel_va_de_nada_a_todo() {
        assert_eq!(nivel(&[]), 0.0);
        assert_eq!(nivel(&[0; 100]), 0.0);
        assert_eq!(nivel(&[i16::MAX; 100]), 1.0);
        let (bajo, alto) = (nivel(&[300; 100]), nivel(&[3000; 100]));
        assert!(0.0 < bajo && bajo < alto && alto < 1.0, "{bajo} {alto}");
    }

    /// Con el micrófono de esta máquina, medio segundo y sin guardar nada: que
    /// preparado no oiga, y cuánto tarda en oír. Se lanza a mano.
    #[test]
    #[ignore = "abre el micrófono de verdad"]
    fn preparado_no_oye_y_al_empezar_oye_ya() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        let t = Instant::now();
        let mut f = Wasapi::abrir().unwrap();
        println!("preparar: {} ms", t.elapsed().as_millis());
        let mut m = Vec::new();
        std::thread::sleep(Duration::from_millis(400));
        f.leer(&mut m).unwrap();
        assert!(m.is_empty(), "preparado no se oye nada");
        for _ in 0..3 {
            let t = Instant::now();
            assert!(f.vale_todavia());
            f.arrancar().unwrap();
            let arrancado = t.elapsed();
            while m.is_empty() {
                std::thread::sleep(Duration::from_millis(1));
                f.leer(&mut m).unwrap();
            }
            println!("empezar: {} ms, primera muestra a los {} ms", arrancado.as_millis(), t.elapsed().as_millis());
            std::thread::sleep(Duration::from_millis(100));
            f.leer(&mut m).unwrap();
            f.parar();
            println!("  {} ms de audio en {} ms", m.len() * 1000 / HZ, t.elapsed().as_millis());
            m.clear();
        }
    }
}
