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
use super::{Microfono, MicrofonoEnUso};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows::core::HSTRING;
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Media::Audio::{
    eCapture, eConsole, IAudioCaptureClient, IAudioClient, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator,
    AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
    AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, DEVICE_STATE_ACTIVE, WAVEFORMATEX, WAVE_FORMAT_PCM,
};
use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};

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
    Preparar(Option<String>),
    Listar(Sender<Result<Vec<Microfono>, String>>),
    Empezar(Avisar, Option<String>, Sender<Result<MicrofonoEnUso, String>>),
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

pub fn preparar(microfono: Option<String>) {
    mandar(Orden::Preparar(microfono));
}

pub fn listar() -> Result<Vec<Microfono>, String> {
    let (tx, rx) = channel();
    mandar(Orden::Listar(tx));
    rx.recv_timeout(Duration::from_secs(10)).map_err(|_| SIN_HILO.to_string())?
}

pub fn empezar(avisar: Avisar, microfono: Option<String>) -> Result<MicrofonoEnUso, String> {
    let (tx, rx) = channel();
    mandar(Orden::Empezar(avisar, microfono, tx));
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
    predeterminado: bool,
    nombre: String,
    aviso: Option<String>,
    cliente: IAudioClient,
    captura: IAudioCaptureClient,
}

struct Endpoint {
    microfono: Microfono,
    dispositivo: IMMDevice,
}

struct FuenteAbierta {
    fuente: Box<dyn Fuente>,
    seleccionado: Option<String>,
    nombre: String,
    aviso: Option<String>,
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

fn texto_hstring(texto: &HSTRING) -> String {
    texto.to_string_lossy().trim_end_matches('\0').to_owned()
}

fn id_de(dispositivo: &IMMDevice) -> Result<String, String> {
    let p = unsafe { dispositivo.GetId().map_err(por_que)? };
    let id = unsafe { String::from_utf16_lossy(p.as_wide()).trim_end_matches('\0').to_owned() };
    unsafe { CoTaskMemFree(Some(p.0 as *const _)) };
    Ok(id)
}

fn nombre_de(dispositivo: &IMMDevice) -> String {
    let propiedad = unsafe {
        let Ok(store) = dispositivo.OpenPropertyStore(STGM_READ) else { return "Micrófono".into() };
        let Ok(valor) = store.GetValue(&PKEY_Device_FriendlyName) else { return "Micrófono".into() };
        let Ok(texto) = PropVariantToStringAlloc(&valor) else { return "Micrófono".into() };
        texto
    };
    let nombre = unsafe { String::from_utf16_lossy(propiedad.as_wide()).trim_end_matches('\0').trim().to_owned() };
    unsafe { CoTaskMemFree(Some(propiedad.0 as *const _)) };
    if nombre.is_empty() { "Micrófono".into() } else { nombre }
}

fn endpoints(e: &IMMDeviceEnumerator, id_predeterminado: &str) -> Result<Vec<Endpoint>, String> {
    let lista = unsafe { e.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE).map_err(por_que)? };
    let cantidad = unsafe { lista.GetCount().map_err(por_que)? };
    let mut salidas = Vec::with_capacity(cantidad as usize);
    for indice in 0..cantidad {
        let dispositivo = unsafe { lista.Item(indice).map_err(por_que)? };
        let id = id_de(&dispositivo)?;
        salidas.push(Endpoint {
            microfono: Microfono {
                predeterminado: id == id_predeterminado,
                id,
                nombre: nombre_de(&dispositivo),
            },
            dispositivo,
        });
    }
    Ok(salidas)
}

fn elegir_endpoint(disponibles: &[Microfono], predeterminado: &str, elegido: Option<&str>) -> (String, bool) {
    if let Some(id) = elegido {
        if disponibles.iter().any(|microfono| microfono.id == id) {
            return (id.to_owned(), false);
        }
        return (predeterminado.to_owned(), true);
    }
    (predeterminado.to_owned(), false)
}

fn enumerar() -> Result<Vec<Microfono>, String> {
    let enumerador: IMMDeviceEnumerator = unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(por_que)? };
    let (_, predeterminado) = unsafe { el_de_windows(&enumerador).map_err(por_que)? };
    let salidas = endpoints(&enumerador, &texto_hstring(&predeterminado))?;
    Ok(salidas.into_iter().map(|endpoint| endpoint.microfono).collect())
}

impl Wasapi {
    fn abrir(elegido: Option<&str>) -> Result<Self, String> {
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
            let (dispositivo_predeterminado, id_predeterminado) = el_de_windows(&enumerador).map_err(por_que)?;
            let id_predeterminado_texto = texto_hstring(&id_predeterminado);
            let disponibles = endpoints(&enumerador, &id_predeterminado_texto)?;
            let nombres: Vec<Microfono> = disponibles.iter().map(|endpoint| endpoint.microfono.clone()).collect();
            let (id_elegido, no_disponible) = elegir_endpoint(&nombres, &id_predeterminado_texto, elegido);
            let usa_predeterminado = id_elegido == id_predeterminado_texto;
            let (aparato, nombre) = if usa_predeterminado {
                let nombre = disponibles
                    .iter()
                    .find(|endpoint| endpoint.microfono.id == id_predeterminado_texto)
                    .map(|endpoint| endpoint.microfono.nombre.clone())
                    .unwrap_or_else(|| nombre_de(&dispositivo_predeterminado));
                (dispositivo_predeterminado, nombre)
            } else {
                let endpoint = disponibles
                    .into_iter()
                    .find(|endpoint| endpoint.microfono.id == id_elegido)
                    .ok_or_else(|| "no encuentro el micrófono elegido".to_string())?;
                (endpoint.dispositivo, endpoint.microfono.nombre)
            };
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
            Ok(Wasapi {
                enumerador,
                id: HSTRING::from(id_elegido),
                predeterminado: usa_predeterminado,
                nombre,
                aviso: no_disponible.then(|| "El micrófono elegido no está conectado; se usa el de Windows.".into()),
                cliente,
                captura,
            })
        }
    }
}

impl Fuente for Wasapi {
    /// Si ha enchufado unos cascos desde que se preparó, el bueno es otro.
    fn vale_todavia(&self) -> bool {
        if self.predeterminado {
            return unsafe { el_de_windows(&self.enumerador).is_ok_and(|(_, id)| id == self.id) };
        }
        endpoints(&self.enumerador, "").is_ok_and(|lista| lista.iter().any(|endpoint| endpoint.microfono.id == texto_hstring(&self.id)))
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

fn abrir(seleccionado: Option<&str>) -> Result<FuenteAbierta, String> {
    #[cfg(debug_assertions)]
    if let Ok(ruta) = std::env::var("ADEORQ_MICRO_WAV") {
        let muestras = super::motor::de_wav(&std::fs::read(ruta).map_err(|e| e.to_string())?)?;
        return Ok(FuenteAbierta {
            fuente: Box::new(Archivo { muestras, desde: Instant::now(), leidas: 0 }),
            seleccionado: seleccionado.map(str::to_owned),
            nombre: "Micrófono de prueba".into(),
            aviso: None,
        });
    }
    let mut wasapi = match Wasapi::abrir(seleccionado) {
        Ok(wasapi) => wasapi,
        Err(error)
            if seleccionado.is_some()
                && matches!(error.as_str(), "no encuentro ningún micrófono conectado" | "el micrófono se ha desconectado") =>
        {
            let mut wasapi = Wasapi::abrir(None)?;
            wasapi.aviso = Some("El micrófono elegido no está conectado; se usa el de Windows.".into());
            wasapi
        }
        Err(error) => return Err(error),
    };
    let aviso = wasapi.aviso.take();
    let nombre = wasapi.nombre.clone();
    let seleccionado = if aviso.is_some() { None } else { seleccionado.map(str::to_owned) };
    Ok(FuenteAbierta { fuente: Box::new(wasapi), seleccionado, nombre, aviso })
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
    let mut fuente: Option<FuenteAbierta> = None;
    let mut grabando: Option<Grabando> = None;
    loop {
        let espera = if grabando.as_ref().is_some_and(|g| !g.acabado) { CADA } else { REPOSO };
        let orden = match ordenes.recv_timeout(espera) {
            Ok(o) => Some(o),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        match orden {
            Some(Orden::Preparar(seleccionado)) => {
                if grabando.is_none()
                    && !fuente.as_ref().is_some_and(|f| {
                        f.seleccionado == seleccionado && f.fuente.vale_todavia()
                    })
                {
                    fuente = abrir(seleccionado.as_deref()).ok();
                }
            }
            Some(Orden::Listar(tx)) => {
                let _ = tx.send(enumerar());
            }
            Some(Orden::Empezar(avisar, seleccionado, tx)) => {
                if let (Some(_), Some(f)) = (grabando.take(), fuente.as_mut()) {
                    f.fuente.parar();
                }
                let r = arrancar(&mut fuente, seleccionado.as_deref());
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
                            let _ = f.fuente.leer(&mut g.muestras);
                            f.fuente.parar();
                        }
                        Ok(g.muestras)
                    }
                    None => Err("no se estaba grabando".into()),
                });
            }
            Some(Orden::Cancelar) => {
                if let (Some(_), Some(f)) = (grabando.take(), fuente.as_mut()) {
                    f.fuente.parar();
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
        let leido = f.fuente.leer(&mut g.muestras);
        if leido.is_err() || g.muestras.len() >= TOPE_SEGUNDOS * HZ {
            g.acabado = true;
            f.fuente.parar();
            g.contar(true);
            if leido.is_err() {
                fuente = None;
            }
        } else if (g.dicho == 0 && !g.muestras.is_empty()) || g.muestras.len() - g.dicho >= HZ / 12 {
            g.contar(false);
        }
    }
}

fn arrancar(fuente: &mut Option<FuenteAbierta>, seleccionado: Option<&str>) -> Result<MicrofonoEnUso, String> {
    let clave = seleccionado.map(str::to_owned);
    if let Some(f) = fuente.as_mut() {
        if f.seleccionado == clave && f.fuente.vale_todavia() && f.fuente.arrancar().is_ok() {
            return Ok(MicrofonoEnUso { nombre: f.nombre.clone(), aviso: f.aviso.clone() });
        }
    }
    let mut nueva = abrir(seleccionado)?;
    nueva.fuente.arrancar()?;
    let usado = MicrofonoEnUso { nombre: nueva.nombre.clone(), aviso: nueva.aviso.clone() };
    *fuente = Some(nueva);
    Ok(usado)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn microfono(id: &str, nombre: &str, predeterminado: bool) -> Microfono {
        Microfono { id: id.into(), nombre: nombre.into(), predeterminado }
    }

    #[test]
    fn el_elegido_se_usa_y_el_que_falta_vuelve_al_de_windows() {
        let disponibles = vec![microfono("windows", "Micrófono del portátil", true), microfono("usb", "fifine SC3", false)];
        assert_eq!(elegir_endpoint(&disponibles, "windows", Some("usb")), ("usb".into(), false));
        assert_eq!(elegir_endpoint(&disponibles, "windows", Some("desenchufado")), ("windows".into(), true));
        assert_eq!(elegir_endpoint(&disponibles, "windows", None), ("windows".into(), false));
    }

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
        let mut f = Wasapi::abrir(None).unwrap();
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
