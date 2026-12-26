// El escudo, la parte de Adeorq: la ventana que pide la verificación, la firma
// con Windows Hello, la lista de cambios y el vigilante.
//
// El CONTRATO con las otras dos piezas (el gancho que corre en cada herramienta
// del agente y la instalación) está en `docs/contexto/escudo.md`: el protocolo,
// el mensaje que se firma y dónde vive cada cosa. Se lee entero antes de tocar
// esto, y lo que se cambie aquí que lo toque se cambia allí primero y se avisa
// en el `BUZON.md`.
//
// Cómo va una petición, de punta a punta:
//
//   1. El gancho manda una línea por el puerto del MCP: `{"adeorq":"escudo",…}`
//      (la rama de `mcp.rs`, copiada de la de `secreto`). Se acusa enseguida.
//   2. `atender` la valida (tipo, hora, plazo, nonce) y la pone en la cola: hay
//      una ventana a la vez y la segunda espera su turno. Tres «no» seguidos de
//      una terminal la callan diez minutos. Cuando le toca, emite
//      `escudo-pedido` para la ventana (`EscudoVentana.tsx`).
//   3. Munir pone su PIN (`escudo_firmar`: firma Windows Hello, y la firma se
//      queda aquí, no va al front) y, en el rojo y si tiene ese paso puesto, la
//      respuesta a su pregunta (`escudo_comprobar`, contra su huella argon2id).
//   4. Con todo bien, la firma vuelve por el socket: `{"ok":true,"firma":…}`.
//   5. Si en cinco minutos no contesta nadie, la terminal lo sabe
//      (`"pendiente":true`) y sigue con otra cosa, y a él le queda en una lista.
//      Puede decir que sí después: entonces es Adeorq quien guarda el permiso
//      firmado, y la terminal se entera por una línea (`escudo-contestado`).
//
// La pregunta es fricción contra aprobar sin mirar, no criptografía: lo que un
// agente no puede falsificar es la firma del PIN. Por eso el PIN va siempre y la
// pregunta se enciende aparte (Munir, 2026-11-08: «quitar la contraseña de
// Adeorq… yo solo quiero el del pin del sistema de momento»).

pub mod guardado;
pub mod hello;
pub mod lista;
pub mod vigilante;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Condvar, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::pedir_secreto::QuienPide;

/// Lo que espera la ventana a que Munir conteste.
const ESPERA: Duration = Duration::from_secs(300);
/// Lo más que puede estar la hora de la petición de la de este equipo.
const DESFASE_MAX_MS: i64 = 2 * 60 * 1000;
/// Lo que vale un permiso rojo (decisión B1) y uno de PIN (decisión E; 10 minutos
/// desde el 2026-11-07, para que un despliegue que falla y se repite no pida otro).
const PLAZO_ROJO_MS: i64 = 30 * 60 * 1000;
const PLAZO_PIN_MS: i64 = 10 * 60 * 1000;
/// Un sí a una tarea entera: esa versión, ese repositorio y esa terminal. Qué
/// cubre lo decide el gancho (`escudo/tarea.mjs`): si entra algo de fuera y el
/// código cambia, vuelve a preguntar aunque queden horas.
const PLAZO_TAREA_MS: i64 = 12 * 60 * 60 * 1000;
/// Las que pueden esperar detrás de la ventana abierta.
const COLA_POR_TERMINAL: usize = 3;
const COLA_MAX: usize = 12;
/// Lo que se le da de más si el cuadro del PIN está puesto cuando se acaba el
/// tiempo. El gancho espera 20 segundos más que esta app.
const GRACIA: Duration = Duration::from_secs(15);
/// Una que llega al turno con menos que esto no se enseña: saldría y se iría.
const MIN_ABIERTA: Duration = Duration::from_secs(10);
/// Lo que nadie contestó, para cuando vuelva.
const PENDIENTES_MAX: usize = 20;
const PENDIENTE_VALE_MS: u64 = 24 * 60 * 60 * 1000;
/// Dos ventanas sin contestar en media hora: no está. Las siguientes de esa
/// terminal van a la lista sin abrir otra, hasta que conteste a algo.
const SIN_NADIE_MS: u64 = 30 * 60 * 1000;
/// Tres «no» seguidos de la misma terminal en diez minutos la callan diez
/// minutos: contra cansar a Munir a base de ventanas.
const RECHAZOS_PARA_CALLAR: usize = 3;
const VENTANA_DE_RECHAZOS_MS: u64 = 10 * 60 * 1000;
const CALLADA_MS: u64 = 10 * 60 * 1000;
/// Fallos de respuesta en una misma ventana antes de cerrarla.
const FALLOS_MAX: u32 = 3;
/// Lo más del cambio que se enseña. Lo demás se dice que sigue.
const DIFF_MAX: usize = 20_000;

/// La carpeta del escudo: `%LOCALAPPDATA%\Adeorq\escudo`. Que exista es lo que
/// enciende la pieza (decisión F1): la crea `node escudo/instalar.mjs --preparar`.
pub fn carpeta() -> Result<PathBuf, String> {
    #[cfg(test)]
    if let Some(p) = pruebas::CARPETA.lock().unwrap_or_else(|e| e.into_inner()).clone() {
        return Ok(p);
    }
    Ok(crate::dir_datos()?.join("escudo"))
}

pub fn instalado() -> bool {
    carpeta().is_ok_and(|c| c.is_dir())
}

fn ruta_verificacion() -> Result<PathBuf, String> {
    Ok(carpeta()?.join("verificacion.json"))
}

/// Los pasos de la roja además del PIN, que va siempre. En la carpeta del
/// escudo, donde el gancho no deja escribir a ningún agente.
fn ruta_pasos() -> Result<PathBuf, String> {
    Ok(carpeta()?.join("pasos.json"))
}

fn ruta_publica() -> Result<PathBuf, String> {
    Ok(carpeta()?.join(hello::archivo_de_la_publica()))
}

/// La que copió la instalación a Archivos de programa: la que cree el gancho.
fn ruta_publica_instalada() -> PathBuf {
    lista::programas().join("Adeorq Escudo").join("llave-publica.der")
}

// ── La hora ─────────────────────────────────────────────────────────────────

pub fn ahora_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Días desde 1970 de una fecha civil (Howard Hinnant, como `lib.rs`).
fn dias_desde_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `2026-11-06T22:10:00.000Z` (lo que da `toISOString()` en el gancho) en
/// milisegundos. Solo esa forma, en UTC: una hora con zona sería otra cuenta, y
/// las dos puntas tienen que leer lo mismo.
pub fn iso_a_ms(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 20 || b[b.len() - 1] != b'Z' || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let num = |a: usize, z: usize| -> Option<i64> {
        let t = std::str::from_utf8(&b[a..z]).ok()?;
        t.bytes().all(|c| c.is_ascii_digit()).then(|| t.parse().ok()).flatten()
    };
    let (y, mo, d, h, mi, se) = (num(0, 4)?, num(5, 7)?, num(8, 10)?, num(11, 13)?, num(14, 16)?, num(17, 19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 60 {
        return None;
    }
    let ms = match &b[19..b.len() - 1] {
        [] => 0,
        [b'.', resto @ ..] if (1..=9).contains(&resto.len()) && resto.iter().all(u8::is_ascii_digit) => {
            let t: String = resto.iter().take(3).map(|c| *c as char).collect();
            t.parse::<i64>().ok()? * 10_i64.pow(3 - t.len() as u32)
        }
        _ => return None,
    };
    Some(((dias_desde_civil(y, mo, d) * 24 + h) * 60 + mi) * 60_000 + se * 1000 + ms)
}

/// Lo contrario, con sus milisegundos y la `Z`, como `toISOString()`.
pub fn ms_a_iso(ms: u64) -> String {
    let s = ms / 1000;
    let (dias, resto) = (s / 86_400, s % 86_400);
    let z = dias as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", resto / 3600, (resto / 60) % 60, resto % 60, ms % 1000)
}

// ── La petición y el mensaje que se firma ───────────────────────────────────

/// Lo que manda el gancho (`docs/contexto/escudo.md`, «El protocolo»).
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct Peticion {
    pub tipo: String,
    #[serde(default)]
    pub panel: Option<u64>,
    #[serde(default)]
    pub cli: String,
    pub sesion: String,
    pub objeto: String,
    pub titulo: String,
    #[serde(default)]
    pub explicacion: Vec<String>,
    /// Lo que cambia o, en el de PIN, el comando. Lo escribe el gancho y se
    /// enseña tal cual: no va firmado.
    #[serde(default)]
    pub diff: String,
    pub desde: String,
    pub hasta: String,
    pub nonce: String,
    /// En el de una tarea, el código y la orden que vio: van dentro del objeto
    /// firmado, y el gancho los necesita sueltos para volver a hacer la cuenta.
    #[serde(default)]
    pub partes: Option<Partes>,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct Partes {
    pub codigo: String,
    pub orden: String,
}

/// Lo que vale como mucho un permiso de ese tipo.
fn plazo_de(tipo: &str) -> Option<i64> {
    match tipo {
        "rojo" => Some(PLAZO_ROJO_MS),
        "pin" => Some(PLAZO_PIN_MS),
        "tarea" => Some(PLAZO_TAREA_MS),
        _ => None,
    }
}

/// El mensaje que se firma, construido IGUAL en los dos lados a partir de los
/// campos: nunca se firma un texto que mande el gancho. Líneas unidas con `\n`,
/// sin salto al final.
pub fn mensaje(p: &Peticion) -> String {
    format!(
        "adeorq-escudo/1\ntipo={}\nsesion={}\nobjeto={}\ndesde={}\nhasta={}\nnonce={}",
        p.tipo, p.sesion, p.objeto, p.desde, p.hasta, p.nonce
    )
}

fn es_huella(h: &str) -> bool {
    h.len() == 64 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Si la petición se puede enseñar y firmar. `ahora`: la hora de este equipo.
pub fn validar(p: &Peticion, ahora: i64) -> Result<(), String> {
    let Some(plazo) = plazo_de(&p.tipo) else {
        return Err(format!("tipo de verificación desconocido: «{}»", p.tipo));
    };
    // Un salto de línea en un campo firmado colaría una línea de más en el
    // mensaje: `objeto=x\nhasta=…`. Ni ahí ni en lo que se enseña.
    let campos = [("sesion", &p.sesion), ("objeto", &p.objeto), ("desde", &p.desde), ("hasta", &p.hasta), ("nonce", &p.nonce), ("titulo", &p.titulo), ("cli", &p.cli)];
    for (nombre, valor) in campos {
        if valor.chars().any(char::is_control) {
            return Err(format!("el campo «{nombre}» lleva un salto de línea o un carácter de control"));
        }
    }
    if p.sesion.trim().is_empty() || p.sesion.len() > 200 {
        return Err("falta la sesión, o es demasiado larga".into());
    }
    if p.titulo.trim().is_empty() || p.titulo.chars().count() > 300 {
        return Err("falta el título, o es demasiado largo".into());
    }
    if p.cli.chars().count() > 40 {
        return Err("el nombre del CLI es demasiado largo".into());
    }
    if p.explicacion.is_empty() || p.explicacion.len() > 3 || p.explicacion.iter().any(|l| l.trim().is_empty() || l.chars().count() > 300 || l.chars().any(char::is_control)) {
        return Err("la explicación tiene que ser de una a tres líneas cortas".into());
    }
    // El objeto es una ruta o `accion:` y una huella (lo que no es un archivo:
    // publicar, un comando escondido). En el de PIN y en el de una tarea, siempre
    // lo segundo: un sí de horas no puede abrir un archivo.
    let es_accion = p.objeto.strip_prefix("accion:").is_some_and(es_huella);
    if p.objeto.trim().is_empty() || p.objeto.len() > 1024 {
        return Err("falta el objeto, o es demasiado largo".into());
    }
    if p.tipo != "rojo" && !es_accion {
        return Err("en el de PIN, el objeto es «accion:» y un SHA-256".into());
    }
    match &p.partes {
        Some(x) if !es_huella(&x.codigo) || !es_huella(&x.orden) => return Err("las partes de la tarea son dos SHA-256".into()),
        None if p.tipo == "tarea" => return Err("a la tarea le faltan sus partes".into()),
        _ => {}
    }
    if p.nonce.len() != 43 || !p.nonce.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err("el nonce tiene que ser de 43 caracteres base64url".into());
    }
    let desde = iso_a_ms(&p.desde).ok_or("«desde» no es una fecha como la escribe toISOString()")?;
    let hasta = iso_a_ms(&p.hasta).ok_or("«hasta» no es una fecha como la escribe toISOString()")?;
    if (desde - ahora).abs() > DESFASE_MAX_MS {
        return Err("la petición trae una hora a más de 2 minutos de la de este equipo".into());
    }
    if hasta <= desde {
        return Err("«hasta» tiene que ir después de «desde»".into());
    }
    if hasta - desde > plazo {
        return Err(format!("un permiso de tipo {} vale como mucho {} minutos", p.tipo, plazo / 60_000));
    }
    Ok(())
}

// ── El turno: una ventana a la vez, y las demás hacen cola ──────────────────

/// Por qué no hay firma. `pendiente`: nadie dijo que no, es que no estaba.
#[derive(Debug, Clone, PartialEq)]
pub struct Negado {
    pub porque: String,
    pub pendiente: bool,
}

impl From<String> for Negado {
    fn from(porque: String) -> Negado {
        Negado { porque, pendiente: false }
    }
}

impl From<&str> for Negado {
    fn from(porque: &str) -> Negado {
        porque.to_string().into()
    }
}

struct Abierta {
    id: u64,
    panel: Option<u32>,
    p: Peticion,
    tx: Sender<Result<String, String>>,
    /// La firma del PIN, que se queda aquí hasta que lleguen la contraseña y la
    /// respuesta: el front nunca la ve.
    firma: Option<Vec<u8>>,
    firmando: bool,
    /// Si esta roja pide también la respuesta (el paso está puesto).
    pide_pregunta: bool,
    fallos: u32,
    /// Ya tiene su respuesta: falta que se cierre su ventana.
    contestada: bool,
}

/// Lo que pidió una terminal y nadie contestó. Vive en la memoria de la app: en
/// un archivo, quien lo cambiara le pondría delante otra cosa para firmar.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pendiente {
    pub id: u64,
    /// Cuándo salió su ventana por última vez, en milisegundos.
    pub cuando: u64,
    pub panel: Option<u32>,
    pub cli: String,
    pub titulo: String,
    pub explicacion: Vec<String>,
    /// Las ventanas que han salido para esto sin que nadie contestara.
    pub veces: u32,
    #[serde(skip)]
    p: Peticion,
    #[serde(skip)]
    clave: String,
}

/// Cómo acabó una ventana.
#[derive(Clone, Copy, PartialEq)]
enum Cierre {
    Si,
    No,
    /// Sin respuesta, o no llegó a salir: no cuenta como un «no».
    Nadie,
}

#[derive(Default)]
struct Turno {
    abierta: Option<Abierta>,
    /// Las que esperan detrás, con la terminal de cada una.
    cola: VecDeque<(u64, String)>,
    /// Las de la cola que ya aguardan detrás de una ventana, para el móvil.
    aguardan: Vec<Pendiente>,
    pendientes: Vec<Pendiente>,
    rechazos: HashMap<String, Vec<u64>>,
    callada: HashMap<String, u64>,
    /// Los nonce ya vistos, hasta cuándo se guardan.
    nonces: HashMap<String, u64>,
    siguiente: u64,
}

impl Turno {
    fn id_nuevo(&mut self) -> u64 {
        self.siguiente += 1;
        self.siguiente
    }

    /// Error si esa terminal está callada.
    fn no_callada(&mut self, quien: &str, ahora: u64) -> Result<(), String> {
        self.callada.retain(|_, hasta| *hasta > ahora);
        match self.callada.get(quien) {
            Some(hasta) => {
                let min = (hasta - ahora).div_ceil(60_000);
                Err(format!("esta terminal ha recibido tres «no» seguidos: no puede pedir otra verificación hasta dentro de {min} minutos"))
            }
            None => Ok(()),
        }
    }

    /// Ponerse a la cola. Devuelve el número con el que saldrá su ventana.
    fn pedir_turno(&mut self, p: &Peticion, quien: &str, ahora: u64) -> Result<u64, String> {
        self.nonces.retain(|_, hasta| *hasta > ahora);
        self.no_callada(quien, ahora)?;
        if self.nonces.contains_key(&p.nonce) {
            return Err("ese nonce ya se ha usado".into());
        }
        if self.cola.len() >= COLA_MAX || self.cola.iter().filter(|(_, q)| q == quien).count() >= COLA_POR_TERMINAL {
            return Err("ya hay demasiadas verificaciones esperando".into());
        }
        let guardar_hasta = iso_a_ms(&p.hasta).unwrap_or(0).max(0) as u64 + 60_000;
        self.nonces.insert(p.nonce.clone(), guardar_hasta.max(ahora + 60_000));
        let id = self.id_nuevo();
        self.cola.push_back((id, quien.to_string()));
        Ok(id)
    }

    /// Abrir la de `id` si es su turno. `Ok(false)`: todavía no.
    fn abrir(&mut self, id: u64, p: &Peticion, pide_pregunta: bool, quien: &str, ahora: u64, tx: &Sender<Result<String, String>>) -> Result<bool, String> {
        // Los «no» de la de delante pueden haberla callado mientras esperaba.
        self.no_callada(quien, ahora).inspect_err(|_| self.cola.retain(|(n, _)| *n != id))?;
        if self.abierta.is_some() || self.cola.front().is_none_or(|(n, _)| *n != id) {
            return Ok(false);
        }
        self.cola.pop_front();
        self.abierta = Some(Abierta { id, panel: None, p: p.clone(), tx: tx.clone(), firma: None, firmando: false, pide_pregunta, fallos: 0, contestada: false });
        Ok(true)
    }

    /// Se cerró la ventana `id`: con un sí, se olvidan los «no» de esa
    /// terminal; con un no, se cuenta.
    fn salir(&mut self, id: u64, como: Cierre, quien: &str, ahora: u64) {
        if self.abierta.as_ref().is_some_and(|a| a.id == id) {
            self.abierta = None;
        }
        if como != Cierre::Nadie {
            // Está delante: lo que no contestó antes vuelve a poder abrir ventana.
            self.pendientes.iter_mut().for_each(|x| x.veces = 0);
        }
        match como {
            Cierre::Si => {
                self.rechazos.remove(quien);
            }
            Cierre::No => {
                let r = self.rechazos.entry(quien.to_string()).or_default();
                r.retain(|t| ahora.saturating_sub(*t) < VENTANA_DE_RECHAZOS_MS);
                r.push(ahora);
                if r.len() >= RECHAZOS_PARA_CALLAR {
                    self.rechazos.remove(quien);
                    self.callada.insert(quien.to_string(), ahora + CALLADA_MS);
                }
            }
            Cierre::Nadie => {}
        }
    }

    fn la_abierta(&mut self, id: u64) -> Result<&mut Abierta, String> {
        self.abierta.as_mut().filter(|a| a.id == id && !a.contestada).ok_or_else(|| "Esa verificación ya se ha cerrado.".to_string())
    }

    /// Entregar el resultado al que espera. La ventana la cierra él (`salir`),
    /// para que la siguiente no salga hasta que esta se haya ido.
    fn entregar(&mut self, id: u64, r: Result<String, String>) {
        if let Ok(a) = self.la_abierta(id) {
            a.contestada = true;
            let _ = a.tx.send(r);
        }
    }

    fn limpiar_pendientes(&mut self, ahora: u64) {
        self.pendientes.retain(|x| ahora.saturating_sub(x.cuando) < PENDIENTE_VALE_MS);
    }

    /// Si a esa terminal ya no le contestaba nadie hace un momento.
    fn no_esta(&mut self, quien: &str, ahora: u64) -> bool {
        self.limpiar_pendientes(ahora);
        self.pendientes.iter().filter(|x| x.clave == quien && ahora.saturating_sub(x.cuando) < SIN_NADIE_MS).map(|x| x.veces).sum::<u32>() >= 2
    }

    /// Lo que nadie contestó. Lo mismo otra vez es la misma línea, con lo último
    /// que pidió.
    fn dejar_pendiente(&mut self, p: &Peticion, panel: Option<u32>, clave: &str, salio: bool, ahora: u64) {
        self.limpiar_pendientes(ahora);
        let veces = self.olvidar_pendiente(p).map_or(0, |x| x.veces) + u32::from(salio);
        let id = self.id_nuevo();
        self.pendientes.push(Pendiente {
            id,
            cuando: ahora,
            panel,
            cli: p.cli.clone(),
            titulo: p.titulo.clone(),
            explicacion: p.explicacion.clone(),
            veces,
            p: p.clone(),
            clave: clave.to_string(),
        });
        let sobran = self.pendientes.len().saturating_sub(PENDIENTES_MAX);
        self.pendientes.drain(..sobran);
    }

    fn olvidar_pendiente(&mut self, p: &Peticion) -> Option<Pendiente> {
        let i = self.pendientes.iter().position(|x| x.p.sesion == p.sesion && x.p.titulo == p.titulo)?;
        Some(self.pendientes.remove(i))
    }

    fn sacar_pendiente(&mut self, id: u64) -> Option<Pendiente> {
        let i = self.pendientes.iter().position(|x| x.id == id)?;
        Some(self.pendientes.remove(i))
    }
}

fn turno() -> MutexGuard<'static, Turno> {
    static T: OnceLock<Mutex<Turno>> = OnceLock::new();
    T.get_or_init(|| Mutex::new(Turno::default())).lock().unwrap_or_else(|e| e.into_inner())
}

/// Se avisa cada vez que se cierra una ventana o alguien deja la cola.
static LIBRE: Condvar = Condvar::new();

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// Traer Adeorq delante un momento, para que la ventana se vea aunque estuviera
/// detrás o en la bandeja. Encima del todo no se queda: taparía el cuadro del PIN.
fn traer_delante(app: &tauri::AppHandle) {
    use tauri::Manager;
    if de_laboratorio() {
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_always_on_top(true);
        let _ = w.set_focus();
        let _ = w.set_always_on_top(false);
        let _ = w.request_user_attention(Some(tauri::UserAttentionType::Critical));
    }
}

fn emisor(app: &tauri::AppHandle) -> impl Fn(&str, Value) -> Result<(), String> + '_ {
    use tauri::Emitter;
    move |evento: &str, carga: Value| app.emit(evento, carga).map_err(|e| e.to_string())
}

/// Lo que el `adeorq` de una terminal le pide al escudo, por la rama de
/// `mcp.rs`. Devuelve la firma en base64 o por qué no. El aviso al móvil lo manda
/// la ventana (`lib/escudoMovil.ts`), que es quien sabe si está delante del PC.
pub fn atender(app: &tauri::AppHandle, v: &Value, quien: QuienPide) -> Result<String, Negado> {
    atender_con(&emisor(app), &|| traer_delante(app), v, quien, ESPERA)
}

fn atender_con(emitir: &dyn Fn(&str, Value) -> Result<(), String>, frente: &dyn Fn(), v: &Value, quien: QuienPide, espera: Duration) -> Result<String, Negado> {
    if !instalado() {
        return Err("el escudo no está instalado en este equipo".into());
    }
    let p: Peticion = serde_json::from_value(v.clone()).map_err(|e| format!("la petición no trae lo que pide el escudo: {e}"))?;
    validar(&p, ahora_ms())?;
    let (panel, de_adeorq) = match quien {
        QuienPide::Terminal(n) => (Some(n), true),
        QuienPide::Fuera => (None, false),
    };
    let clave = panel.map_or_else(|| "fuera".to_string(), |n| format!("terminal {n}"));
    lo_que_hace_falta(&p)?;
    let ahora = ahora_ms() as u64;
    let id = {
        let mut t = turno();
        if t.no_esta(&clave, ahora) {
            t.dejar_pendiente(&p, panel, &clave, false, ahora);
            None
        } else {
            Some(t.pedir_turno(&p, &clave, ahora)?)
        }
    };
    let fin = match id {
        Some(id) => ensenar(emitir, frente, &Ensenada { id, p: &p, panel, de_adeorq, clave: &clave, tarde: false }, espera)?,
        None => Fin::Nadie { salio: false },
    };
    crate::anotar(&match &fin {
        Fin::Si(_) => format!("escudo: aprobado «{}» para {clave}", p.titulo),
        Fin::No(e) => format!("escudo: no aprobado «{}» para {clave}: {e}", p.titulo),
        Fin::Nadie { .. } => format!("escudo: «{}» para {clave} queda esperando: nadie contestó", p.titulo),
    });
    match fin {
        Fin::Si(firma) => {
            if turno().olvidar_pendiente(&p).is_some() {
                let _ = emitir("escudo-pendientes", json!({}));
            }
            Ok(firma)
        }
        Fin::No(porque) => Err(porque.into()),
        Fin::Nadie { salio } => {
            if id.is_some() {
                turno().dejar_pendiente(&p, panel, &clave, salio, ahora_ms() as u64);
            }
            let _ = emitir("escudo-pendientes", json!({}));
            Err(Negado { porque: "nadie contestó a tiempo".into(), pendiente: true })
        }
    }
}

/// La pregunta que hay que hacerle además del PIN, si ese paso está puesto, y
/// error si al escudo le falta algo para poder firmar.
fn lo_que_hace_falta(p: &Peticion) -> Result<Option<String>, String> {
    // La roja pide la respuesta solo si ese paso está puesto; el PIN va siempre.
    let pregunta = match p.tipo.as_str() {
        "rojo" if leer_pasos().pregunta => {
            Some(leer_verificacion().ok_or("el escudo pide tu pregunta y no la encuentro: guárdala otra vez en Ajustes › Escudo o quita ese paso")?.pregunta)
        }
        _ => None,
    };
    if !ruta_publica()?.is_file() {
        return Err("el escudo está a medio preparar: falta crear la llave de Windows Hello en Ajustes › Escudo".into());
    }
    Ok(pregunta)
}

enum Fin {
    Si(String),
    No(String),
    /// `salio`: su ventana llegó a verse.
    Nadie { salio: bool },
}

/// La que se va a enseñar, con su número de la cola.
struct Ensenada<'a> {
    id: u64,
    p: &'a Peticion,
    panel: Option<u32>,
    de_adeorq: bool,
    /// La terminal, para contar sus «no». Vacía si la abrió él de su lista.
    clave: &'a str,
    tarde: bool,
}

/// Esperar el turno, enseñar la ventana y esperar a Munir, todo dentro de `espera`.
fn ensenar(emitir: &dyn Fn(&str, Value) -> Result<(), String>, frente: &dyn Fn(), x: &Ensenada, espera: Duration) -> Result<Fin, String> {
    let limite = Instant::now() + espera;
    let queda = || limite.saturating_duration_since(Instant::now());
    let cerrar = |como: Cierre| {
        turno().salir(x.id, como, x.clave, ahora_ms() as u64);
        LIBRE.notify_all();
    };
    let pregunta = match lo_que_hace_falta(x.p) {
        Ok(q) => q,
        Err(e) => {
            turno().cola.retain(|(n, _)| *n != x.id);
            LIBRE.notify_all();
            return Err(e);
        }
    };
    let (tx, rx) = channel();
    let avisar_cola = || {
        let n = turno().cola.len();
        let _ = emitir("escudo-cola", json!({ "n": n }));
    };
    let mut espero = false;
    loop {
        let mut t = turno();
        // Le has dicho que no desde el móvil, sin que llegara a salir.
        if espero && !t.cola.iter().any(|(n, _)| *n == x.id) {
            drop(t);
            let _ = emitir("escudo-cerrado", json!({ "id": x.id }));
            avisar_cola();
            return Ok(Fin::No("no lo has dejado".into()));
        }
        match t.abrir(x.id, x.p, pregunta.is_some(), x.clave, ahora_ms() as u64, &tx) {
            Ok(true) => {
                t.aguardan.retain(|y| y.id != x.id);
                if let Some(a) = t.abierta.as_mut() {
                    a.panel = x.panel;
                }
                break;
            }
            Ok(false) if !queda().is_zero() => {
                if !espero {
                    // La ventana que está abierta dice cuántas vienen detrás, y el
                    // móvil se entera ya: su turno puede tardar cinco minutos.
                    espero = true;
                    if !x.tarde {
                        t.aguardan.push(en_la_lista(x.id, x.p, x.panel));
                    }
                    drop(t);
                    if !x.tarde {
                        let _ = emitir("escudo-espera", json!({ "id": x.id, "panel": x.panel, "titulo": x.p.titulo }));
                    }
                    avisar_cola();
                    continue;
                }
                drop(LIBRE.wait_timeout(t, queda()).unwrap_or_else(|e| e.into_inner()));
            }
            r => {
                t.cola.retain(|(n, _)| *n != x.id);
                t.aguardan.retain(|y| y.id != x.id);
                drop(t);
                LIBRE.notify_all();
                if espero {
                    let _ = emitir("escudo-cerrado", json!({ "id": x.id }));
                }
                avisar_cola();
                return r.map(|_| Fin::Nadie { salio: false });
            }
        }
    }
    if espero && queda() < MIN_ABIERTA {
        cerrar(Cierre::Nadie);
        let _ = emitir("escudo-cerrado", json!({ "id": x.id }));
        return Ok(Fin::Nadie { salio: false });
    }

    let p = x.p;
    let (diff, cortado) = match p.diff.char_indices().nth(DIFF_MAX) {
        Some((i, _)) => (p.diff[..i].to_string(), true),
        None => (p.diff.clone(), false),
    };
    let detras = turno().cola.len();
    let carga = json!({
        "id": x.id,
        "tipo": p.tipo,
        "panel": x.panel,
        "deAdeorq": x.de_adeorq,
        "cli": p.cli,
        "titulo": p.titulo,
        "explicacion": p.explicacion,
        "diff": diff,
        "diffCortado": cortado,
        // Lo único de aquí que va firmado: la ruta que quedará abierta. En la
        // memoria es su carpeta entera (decisión A1).
        "archivo": (!p.objeto.starts_with("accion:")).then_some(&p.objeto),
        "esCarpeta": Path::new(&p.objeto).is_dir(),
        "hasta": p.hasta,
        "pregunta": pregunta,
        "detras": detras,
        "tarde": x.tarde,
        "pedido": iso_a_ms(&p.desde),
    });
    if let Err(e) = emitir("escudo-pedido", carga) {
        cerrar(Cierre::Nadie);
        return Err(format!("no se pudo abrir la ventana del escudo: {e}"));
    }
    frente();
    let mut r = rx.recv_timeout(queda());
    if r.is_err() && turno().la_abierta(x.id).is_ok_and(|a| a.firmando || a.firma.is_some()) {
        r = rx.recv_timeout(GRACIA);
    }
    let _ = emitir("escudo-cerrado", json!({ "id": x.id }));
    Ok(match r {
        Ok(Ok(firma)) => {
            cerrar(Cierre::Si);
            Fin::Si(firma)
        }
        Ok(Err(e)) => {
            cerrar(Cierre::No);
            Fin::No(e)
        }
        Err(_) => {
            cerrar(Cierre::Nadie);
            Fin::Nadie { salio: true }
        }
    })
}

// ── Lo que se contesta después ──────────────────────────────────────────────

/// El nombre de la conversación sirve tal cual de nombre de archivo, como lo
/// deja el gancho (`sesionSegura`).
fn sesion_segura(s: &str) -> bool {
    !s.is_empty() && s.len() <= 80 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn nonce_nuevo() -> Result<String, String> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(|e| format!("sin aleatoriedad del sistema: {e}"))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b))
}

/// El permiso de un sí que llegó tarde, donde lo busca el gancho: el que lo pidió
/// ya no está esperando para guardarlo él.
fn guardar_permiso(p: &Peticion, firma: &str) -> Result<(), String> {
    if !sesion_segura(&p.sesion) {
        return Err("el nombre de esa conversación no vale para guardar el permiso".into());
    }
    let dir = carpeta()?.join("permisos");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut v = json!({ "tipo": p.tipo, "sesion": p.sesion, "objeto": p.objeto, "desde": p.desde, "hasta": p.hasta, "nonce": p.nonce, "firma": firma });
    if let Some(x) = &p.partes {
        v["codigo"] = json!(x.codigo);
        v["orden"] = json!(x.orden);
    }
    anadir_linea(&dir.join(format!("{}.jsonl", p.sesion)), &v)
}

/// Abrir otra vez la ventana de algo que nadie contestó, porque él lo ha pulsado
/// en su lista. El permiso empieza cuando la terminal lo pidió, no ahora: lo que
/// esa terminal haya leído mientras esperaba sigue contando para el gancho.
fn contestar_tarde(emitir: &dyn Fn(&str, Value) -> Result<(), String>, frente: &dyn Fn(), pe: Pendiente, espera: Duration) -> Result<(), String> {
    let mut p = pe.p.clone();
    p.hasta = ms_a_iso((ahora_ms() + plazo_de(&p.tipo).unwrap_or(PLAZO_PIN_MS)) as u64);
    p.nonce = nonce_nuevo()?;
    let id = {
        let mut t = turno();
        let id = t.id_nuevo();
        t.cola.push_front((id, String::new()));
        id
    };
    let fin = ensenar(emitir, frente, &Ensenada { id, p: &p, panel: pe.panel, de_adeorq: pe.panel.is_some(), clave: "", tarde: true }, espera);
    let si = match &fin {
        Ok(Fin::Si(firma)) => guardar_permiso(&p, firma).map(|()| Some(true)),
        Ok(Fin::No(_)) => Ok(Some(false)),
        Ok(Fin::Nadie { .. }) => Ok(None),
        Err(e) => Err(e.clone()),
    };
    match si {
        Ok(Some(si)) => {
            let _ = anadir_linea(
                &carpeta()?.join("registro.jsonl"),
                &json!({ "cuando": ms_a_iso(ahora_ms() as u64), "sesion": p.sesion, "decision": if si { "verificado" } else { "denegado" }, "tipo": p.tipo, "objeto": p.objeto, "que": p.titulo, "porque": "contestado después" }),
            );
            let _ = emitir("escudo-contestado", json!({ "panel": pe.panel, "si": si, "pedido": iso_a_ms(&p.desde) }));
        }
        _ => turno().pendientes.push(pe),
    }
    let _ = emitir("escudo-pendientes", json!({}));
    si.map(|_| ())
}

/// Lo que espera a que él conteste.
#[tauri::command(async)]
pub fn escudo_pendientes() -> Vec<Pendiente> {
    let mut t = turno();
    t.limpiar_pendientes(ahora_ms() as u64);
    t.pendientes.clone()
}

/// Una petición viva (abierta o aguardando su turno) como las de la lista.
fn en_la_lista(id: u64, p: &Peticion, panel: Option<u32>) -> Pendiente {
    Pendiente {
        id,
        cuando: iso_a_ms(&p.desde).unwrap_or(0).max(0) as u64,
        panel,
        cli: p.cli.clone(),
        titulo: p.titulo.clone(),
        explicacion: p.explicacion.clone(),
        veces: 1,
        p: p.clone(),
        clave: String::new(),
    }
}

/// Lo que ve el móvil: lo que nadie contestó y, además, la ventana que está
/// abierta ahora en el PC y las que aguardan detrás. El aviso le llega al
/// pedirlo, y al tocarlo tiene que estar ahí.
pub fn para_el_movil() -> Vec<Pendiente> {
    let mut lista = escudo_pendientes();
    let t = turno();
    lista.extend(t.abierta.as_ref().filter(|a| !a.contestada).map(|a| en_la_lista(a.id, &a.p, a.panel)));
    lista.extend(t.aguardan.iter().cloned());
    lista
}

/// «Contestar», en una de la lista: vuelve su ventana.
#[tauri::command(async)]
pub fn escudo_contestar(app: tauri::AppHandle, id: u64) -> Result<(), String> {
    let pe = turno().sacar_pendiente(id).ok_or("Eso ya no está esperando.")?;
    contestar_tarde(&emisor(&app), &|| {}, pe, ESPERA)
}

/// «No», en una de la lista, desde el PC o desde el móvil: decir que no, no
/// necesita PIN.
#[tauri::command(async)]
pub fn escudo_descartar(app: tauri::AppHandle, id: u64) -> Result<(), String> {
    descartar_con(&emisor(&app), id)
}

fn descartar_con(emitir: &dyn Fn(&str, Value) -> Result<(), String>, id: u64) -> Result<(), String> {
    let pe = {
        let mut t = turno();
        // La que está abierta ahora en el PC: se cierra allí, con su «no».
        if t.la_abierta(id).is_ok() {
            t.entregar(id, Err("no lo has dejado".into()));
            return Ok(());
        }
        // La que aguarda detrás: sale de la cola sin llegar a abrirse.
        if let Some(i) = t.cola.iter().position(|(n, _)| *n == id) {
            let quien = t.cola.remove(i).map(|(_, q)| q).unwrap_or_default();
            t.aguardan.retain(|y| y.id != id);
            t.salir(0, Cierre::No, &quien, ahora_ms() as u64);
            drop(t);
            LIBRE.notify_all();
            return Ok(());
        }
        let pe = t.sacar_pendiente(id).ok_or("Eso ya no está esperando.")?;
        t.salir(0, Cierre::No, &pe.clave, ahora_ms() as u64);
        pe
    };
    crate::anotar(&format!("escudo: descartado «{}» de {}", pe.titulo, pe.clave));
    let _ = emitir("escudo-contestado", json!({ "panel": pe.panel, "si": false, "pedido": iso_a_ms(&pe.p.desde) }));
    let _ = emitir("escudo-pendientes", json!({}));
    Ok(())
}

// ── Lo que se paró solo: las propuestas y el resumen ────────────────────────

/// Los cambios que el escudo paró sin preguntar y que él puede poner.
#[tauri::command(async)]
pub fn escudo_propuestas() -> Result<Vec<guardado::Propuesta>, String> {
    Ok(guardado::propuestas(&carpeta()?, &lista_para_poner()?, ahora_ms() as u64).0)
}

/// Ponerlas, con su PIN y sin el agente. Un PIN vale para todas. Devuelve
/// cuántas se pusieron y, de la primera que no, por qué.
#[tauri::command(async)]
pub fn escudo_poner_propuestas(ids: Vec<String>) -> Result<(usize, Option<String>), String> {
    poner_con(&lista_para_poner()?, &ids)
}

fn poner_con(l: &lista::Lista, ids: &[String]) -> Result<(usize, Option<String>), String> {
    let c = carpeta()?;
    let (todas, pisadas) = guardado::propuestas(&c, l, ahora_ms() as u64);
    let elegidas: Vec<_> = todas.into_iter().filter(|p| p.sigue && ids.contains(&p.id)).collect();
    if elegidas.is_empty() {
        return Err("Esos archivos han cambiado desde entonces, o ya no están en la lista.".into());
    }
    let montados = guardado::montar(&c, &elegidas)?;
    // Lo que firma es lo que se va a escribir, con la huella de cada archivo.
    let que: String = montados.iter().map(|m| format!("{}\n{}\n{}\n", m.ruta, m.antes.as_deref().unwrap_or("-"), m.despues)).collect();
    let texto = format!("adeorq-escudo/1\ntipo=propuestas\nobjeto=accion:{}\ndesde={}\nnonce={}", vigilante::huella(que.as_bytes()), ms_a_iso(ahora_ms() as u64), nonce_nuevo()?);
    firmar_y_comprobar(&texto)?;
    let (mut puestas, mut sobran) = (Vec::new(), Vec::new());
    let mut fallo = None;
    for m in montados {
        match con_vigilante(|v| v.poner(l, Path::new(&m.ruta), m.antes.as_deref(), &m.despues, ahora_ms() as u64))? {
            Ok(()) => {
                sobran.extend(pisadas.iter().filter(|(r, _)| lista::normalizar(r) == lista::normalizar(&m.ruta)).map(|(_, id)| id.clone()));
                puestas.extend(m.ids);
            }
            Err(e) => fallo = fallo.or(Some(format!("{}: {e}", nombre_corto(&m.ruta)))),
        }
    }
    guardado::dar_por_vistas(&c, &puestas, "puesta", ahora_ms() as u64)?;
    guardado::dar_por_vistas(&c, &sobran, "pisada", ahora_ms() as u64)?;
    Ok((puestas.len(), fallo))
}

#[tauri::command(async)]
pub fn escudo_descartar_propuestas(mut ids: Vec<String>) -> Result<(), String> {
    let c = carpeta()?;
    // Con una se van las que había dejado atrás: si no, volverían a salir.
    let (todas, pisadas) = guardado::propuestas(&c, &lista_para_poner()?, ahora_ms() as u64);
    let rutas: Vec<_> = todas.iter().filter(|p| ids.contains(&p.id)).map(|p| lista::normalizar(&p.ruta)).collect();
    ids.extend(pisadas.into_iter().filter(|(r, _)| rutas.contains(&lista::normalizar(r))).map(|(_, id)| id));
    guardado::dar_por_vistas(&c, &ids, "descartada", ahora_ms() as u64)
}

/// Lo que ha hecho el escudo estos siete días.
#[tauri::command(async)]
pub fn escudo_semana() -> Result<guardado::Semana, String> {
    Ok(guardado::resumen(&carpeta()?, ahora_ms() as u64, 7))
}

// ── La pregunta ─────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone)]
struct Verificacion {
    version: u32,
    /// La contraseña de Adeorq, que se pedía hasta el 2026-11-08. Se lee para no
    /// romper un archivo de antes, y ya no se pide ni se guarda.
    #[serde(default, skip_serializing)]
    #[allow(dead_code)]
    contrasena: Option<String>,
    pregunta: String,
    /// Huella argon2id en formato PHC: el texto no se guarda nunca.
    respuesta: String,
}

fn leer_verificacion() -> Option<Verificacion> {
    serde_json::from_str(&std::fs::read_to_string(ruta_verificacion().ok()?).ok()?).ok()
}

/// Los pasos de la roja además del PIN. Sin archivo, solo el PIN.
#[derive(Serialize, Deserialize, Clone, Copy, Default)]
struct Pasos {
    #[serde(default)]
    pregunta: bool,
}

fn leer_pasos() -> Pasos {
    ruta_pasos()
        .ok()
        .and_then(|r| std::fs::read_to_string(r).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn guardar_pasos(p: Pasos) -> Result<(), String> {
    crate::escribir_entero(&ruta_pasos()?, &serde_json::to_vec_pretty(&p).map_err(|e| e.to_string())?)
}

fn huella_argon(texto: &str) -> Result<String, String> {
    use argon2::password_hash::{PasswordHasher, SaltString};
    let mut sal = [0u8; 16];
    getrandom::fill(&mut sal).map_err(|e| format!("sin aleatoriedad del sistema: {e}"))?;
    let sal = SaltString::encode_b64(&sal).map_err(|e| e.to_string())?;
    argon2::Argon2::default().hash_password(texto.as_bytes(), &sal).map(|h| h.to_string()).map_err(|e| e.to_string())
}

fn casa_con(texto: &str, guardada: &str) -> bool {
    use argon2::password_hash::{PasswordHash, PasswordVerifier};
    PasswordHash::new(guardada).is_ok_and(|h| argon2::Argon2::default().verify_password(texto.as_bytes(), &h).is_ok())
}

/// La respuesta se compara sin mayúsculas, sin tildes y sin espacios de más:
/// es una pregunta para Munir, no una contraseña, y «Málaga» es «malaga».
fn respuesta_comparable(r: &str) -> String {
    let sin_tildes: String = r
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'ä' | 'â' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            otro => otro,
        })
        .collect();
    sin_tildes.split_whitespace().collect::<Vec<_>>().join(" ")
}

// ── Lo que llama la ventana ─────────────────────────────────────────────────

/// Su PIN sobre ese texto, y la misma cuenta que hará el gancho, con la llave que
/// exportó esta Adeorq: si aquí no casa, allí tampoco, y es mejor decirlo ahora.
fn firmar_y_comprobar(texto: &str) -> Result<Vec<u8>, String> {
    let firma = hello::firmar(texto.as_bytes())?;
    let publica = std::fs::read(ruta_publica()?).map_err(|_| "No encuentro tu llave pública: vuelve a crearla en Ajustes › Escudo.".to_string())?;
    if hello::comprobar(&publica, texto.as_bytes(), &firma)? {
        Ok(firma)
    } else {
        Err("La firma no casa con tu llave pública: vuelve a crear la llave en Ajustes › Escudo.".into())
    }
}

/// El primer paso de las dos ventanas: el PIN de Windows. Si no hay más pasos,
/// con esto basta y la firma se entrega; con la pregunta puesta, se queda aquí
/// esperando a la respuesta.
#[tauri::command(async)]
pub fn escudo_firmar(id: u64) -> Result<(), String> {
    let (texto, pide_pregunta) = {
        let mut t = turno();
        let a = t.la_abierta(id)?;
        if a.firma.is_some() {
            return Ok(());
        }
        if a.firmando {
            return Err("Ya te está pidiendo el PIN.".into());
        }
        a.firmando = true;
        (mensaje(&a.p), a.p.tipo == "rojo" && a.pide_pregunta)
    };
    // Sin el cerrojo: el cuadro del PIN tarda lo que tarde Munir.
    let firmada = firmar_y_comprobar(&texto);
    let mut t = turno();
    let a = t.la_abierta(id)?;
    a.firmando = false;
    let firma = firmada?;
    if pide_pregunta {
        a.firma = Some(firma);
    } else {
        t.entregar(id, Ok(b64(&firma)));
    }
    Ok(())
}

/// El paso de la pregunta, si está puesto: `paso` es `respuesta`. Devuelve si
/// era esa. Con tres fallos, la ventana se cierra con un «no».
#[tauri::command(async)]
pub fn escudo_comprobar(id: u64, paso: String, texto: String) -> Result<bool, String> {
    let mut t = turno();
    let a = t.la_abierta(id)?;
    if a.p.tipo != "rojo" || !a.pide_pregunta {
        return Err("Esta verificación solo pide el PIN.".into());
    }
    if a.firma.is_none() {
        return Err("Primero tu PIN de Windows.".into());
    }
    if paso != "respuesta" {
        return Err("Paso desconocido.".into());
    }
    let ver = leer_verificacion().ok_or("No encuentro tu pregunta guardada.")?;
    if casa_con(&respuesta_comparable(&texto), &ver.respuesta) {
        let firma = a.firma.clone().unwrap_or_default();
        t.entregar(id, Ok(b64(&firma)));
        return Ok(true);
    }
    a.fallos += 1;
    if a.fallos >= FALLOS_MAX {
        t.entregar(id, Err("has fallado la respuesta tres veces".into()));
    }
    Ok(false)
}

/// «No lo dejes» y «No».
#[tauri::command(async)]
pub fn escudo_rechazar(id: u64) -> Result<(), String> {
    turno().entregar(id, Err("no lo has dejado".into()));
    Ok(())
}

/// Cómo está el escudo en este equipo, para Ajustes.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Estado {
    pub instalado: bool,
    /// La pregunta que guardaste (el texto, para enseñarla); `None` si aún no.
    pub pregunta: Option<String>,
    /// Si la roja la pide además del PIN.
    pub paso_pregunta: bool,
    /// Si esta Adeorq ya exportó su llave pública.
    pub llave: bool,
    /// Si la instalación ya la copió a Archivos de programa.
    pub llave_instalada: bool,
    /// Si las dos son la misma. `None` si falta alguna.
    pub llave_coincide: Option<bool>,
    /// Si Windows Hello está puesto. `None` si no se ha podido saber.
    pub hello: Option<bool>,
    /// Firmando con la llave de prueba (solo en desarrollo).
    pub de_prueba: bool,
    pub vigilante: vigilante::Resumen,
}

static VIGILANDO: AtomicBool = AtomicBool::new(false);

#[tauri::command(async)]
pub fn escudo_estado() -> Estado {
    let vacio = Estado {
        instalado: false,
        pregunta: None,
        paso_pregunta: false,
        llave: false,
        llave_instalada: false,
        llave_coincide: None,
        hello: None,
        de_prueba: false,
        vigilante: vigilante::Resumen::default(),
    };
    if !instalado() {
        return vacio;
    }
    let local = ruta_publica().ok().and_then(|p| std::fs::read(p).ok());
    let instalada = std::fs::read(ruta_publica_instalada()).ok();
    Estado {
        instalado: true,
        pregunta: leer_verificacion().map(|v| v.pregunta),
        paso_pregunta: leer_pasos().pregunta,
        llave: local.is_some(),
        llave_instalada: instalada.is_some(),
        llave_coincide: local.as_ref().zip(instalada.as_ref()).map(|(a, b)| a == b),
        hello: hello::disponible(),
        de_prueba: hello::de_prueba(),
        vigilante: con_vigilante(|v| v.resumen(VIGILANDO.load(Ordering::SeqCst))).unwrap_or_default(),
    }
}

/// La pregunta y su respuesta (de la respuesta, solo su huella), y con ellas se
/// pone el paso. Una vez guardadas no se cambian desde aquí.
#[tauri::command(async)]
pub fn escudo_preparar(pregunta: String, respuesta: String) -> Result<(), String> {
    if !instalado() {
        return Err("El escudo no está instalado en este equipo.".into());
    }
    let ruta = ruta_verificacion()?;
    if ruta.exists() {
        return Err("Tu pregunta ya estaba guardada.".into());
    }
    let pregunta = pregunta.trim();
    if pregunta.is_empty() || pregunta.chars().count() > 200 {
        return Err("Escribe la pregunta (200 caracteres como mucho).".into());
    }
    let respuesta = respuesta_comparable(&respuesta);
    if respuesta.is_empty() {
        return Err("Escribe la respuesta.".into());
    }
    let v = Verificacion { version: 1, contrasena: None, pregunta: pregunta.to_string(), respuesta: huella_argon(&respuesta)? };
    let txt = serde_json::to_vec_pretty(&v).map_err(|e| e.to_string())?;
    crate::escribir_entero(&ruta, &txt)?;
    guardar_pasos(Pasos { pregunta: true })?;
    crate::anotar("escudo: guardada la pregunta (de la respuesta, solo su huella) y puesto su paso");
    Ok(())
}

/// Poner o quitar la pregunta de la roja. El PIN no se quita: es lo único que un
/// agente no puede falsificar.
#[tauri::command(async)]
pub fn escudo_paso_pregunta(si: bool) -> Result<(), String> {
    if !instalado() {
        return Err("El escudo no está instalado en este equipo.".into());
    }
    if si && leer_verificacion().is_none() {
        return Err("Primero guarda tu pregunta y su respuesta.".into());
    }
    guardar_pasos(Pasos { pregunta: si })?;
    crate::anotar(if si { "escudo: la roja pide también la pregunta" } else { "escudo: la roja pide solo el PIN" });
    Ok(())
}

/// Crear la llave en Windows Hello (pide el PIN) y dejar su parte pública en la
/// carpeta del escudo, de donde la copia `escudo/instalar.mjs --aplicar` a Archivos de programa.
#[tauri::command(async)]
pub fn escudo_crear_llave() -> Result<(), String> {
    if !instalado() {
        return Err("El escudo no está instalado en este equipo.".into());
    }
    let publica = hello::crear()?;
    crate::escribir_entero(&ruta_publica()?, &publica)?;
    crate::anotar("escudo: creada la llave de Windows Hello y exportada su parte pública");
    Ok(())
}

/// La lista de cambios de Ajustes › Escudo: lo que dejó pasar el gancho y lo
/// que vio el vigilante, lo último primero.
#[tauri::command(async)]
pub fn escudo_cambios() -> Result<Vec<vigilante::CambioVisto>, String> {
    let c = carpeta()?;
    let alertas = con_vigilante(|v| v.alertas().to_vec())?;
    Ok(vigilante::lista_de_cambios(&c, &alertas, 100))
}

fn lista_de_aqui() -> Result<(lista::Lista, String), String> {
    let ruta = lista::donde().ok_or("No encuentro la lista de archivos protegidos (lista.json).")?;
    let texto = std::fs::read_to_string(&ruta).map_err(|e| format!("No he podido leer {}: {e}", ruta.display()))?;
    Ok((lista::Lista::leer(&texto, &lista::Fichas::de_aqui())?, vigilante::huella(texto.as_bytes())))
}

/// La de las propuestas: también lo que solo está en `casa.json`, que el gancho
/// para igual. Sin esto, esos cambios se quedaban guardados y no salían.
fn lista_para_poner() -> Result<lista::Lista, String> {
    let l = lista_de_aqui()?.0;
    let casa = lista::donde().and_then(|r| std::fs::read_to_string(r.with_file_name("casa.json")).ok());
    Ok(match casa {
        Some(t) => l.con_la_de_casa(&t, &lista::Fichas::de_aqui()),
        None => l,
    })
}

#[tauri::command(async)]
pub fn escudo_deshacer(ruta: String, antes: Option<String>, despues: Option<String>) -> Result<(), String> {
    let (l, _) = lista_de_aqui()?;
    con_vigilante(|v| v.deshacer(&l, Path::new(&ruta), antes.as_deref(), despues.as_deref(), ahora_ms() as u64))?
}

/// «Lo cambié yo», en un aviso del vigilante.
#[tauri::command(async)]
pub fn escudo_lo_cambie_yo(ruta: String, despues: Option<String>) -> Result<(), String> {
    con_vigilante(|v| v.aceptar(&ruta, despues.as_deref()))?
}

// ── El vigilante, en su hilo ────────────────────────────────────────────────

fn con_vigilante<T>(f: impl FnOnce(&mut vigilante::Vigilante) -> T) -> Result<T, String> {
    static V: Mutex<Option<vigilante::Vigilante>> = Mutex::new(None);
    let c = carpeta()?;
    let mut g = V.lock().unwrap_or_else(|e| e.into_inner());
    let v = g.get_or_insert_with(|| vigilante::Vigilante::nuevo(c));
    Ok(f(v))
}

/// Una línea más en un `.jsonl`, entera en una sola escritura.
pub(crate) fn anadir_linea(archivo: &Path, linea: &Value) -> Result<(), String> {
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(archivo).map_err(|e| e.to_string())?;
    f.write_all(format!("{linea}\n").as_bytes()).map_err(|e| e.to_string())
}

/// Arranca el vigilante. En la ventana de desarrollo solo con
/// `ADEORQ_ESCUDO_VIGILANTE=1`: si no, dos vigilantes (la instalada y la de
/// desarrollo) mirarían lo mismo y escribirían el mismo `vigilante.json`.
pub fn arrancar(app: tauri::AppHandle) {
    if cfg!(debug_assertions) && std::env::var("ADEORQ_ESCUDO_VIGILANTE").map_or(true, |v| v != "1") {
        return;
    }
    VIGILANDO.store(true, Ordering::SeqCst);
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(if cfg!(debug_assertions) { 2 } else { 15 }));
        let mut enumerada: Option<Instant> = None;
        loop {
            if instalado() {
                match una_vuelta(&mut enumerada) {
                    Ok(nuevas) => avisar(&app, &nuevas),
                    Err(e) => {
                        let _ = con_vigilante(|v| v.error = Some(e));
                    }
                }
            }
            std::thread::sleep(vigilante::CADA);
        }
    });
}

fn una_vuelta(enumerada: &mut Option<Instant>) -> Result<Vec<vigilante::Alerta>, String> {
    let (l, huella_lista) = lista_de_aqui()?;
    let lista_nueva = con_vigilante(|v| v.lista_vista() != huella_lista)?;
    let toca = lista_nueva || enumerada.is_none_or(|t| t.elapsed() >= vigilante::ENUMERAR_CADA);
    // Enumerar es lo que tarda: fuera del cerrojo, para que Ajustes no espere.
    let rutas = toca.then(|| {
        *enumerada = Some(Instant::now());
        vigilante::enumerar(&l, &lista::normalizar(&carpeta().unwrap_or_default().to_string_lossy()))
    });
    con_vigilante(|v| v.vuelta(rutas, &huella_lista, ahora_ms() as u64, Instant::now()))
}

/// La carpeta y el archivo, que es lo que se reconoce en un aviso.
fn nombre_corto(ruta: &str) -> String {
    // A mano y no con `Path`: en Linux `Path` no parte por `\`, y la ruta se
    // escribe con la barra que traía (la prueba de Linux de GitHub, 2026-11-15).
    let barra = if ruta.contains('\\') { '\\' } else { '/' };
    match ruta.split(['/', '\\']).filter(|s| !s.is_empty()).collect::<Vec<_>>().as_slice() {
        [.., d, f] => format!("{d}{barra}{f}"),
        _ => ruta.to_string(),
    }
}

/// Lo que dice el rastro de un cambio.
fn texto_de(a: &vigilante::Alerta) -> String {
    let nombre = nombre_corto(&a.ruta);
    if a.despues.is_none() {
        format!("Han borrado {nombre} sin pasar por el escudo. Míralo en Ajustes › Escudo, donde puedes deshacerlo.")
    } else {
        format!("Ha cambiado {nombre} sin pasar por el escudo. Míralo en Ajustes › Escudo, donde puedes deshacerlo.")
    }
}

/// El ÚNICO aviso del escritorio de una vuelta, por muchos cambios que traiga.
/// El 2026-11-14 salieron 178 avisos de Windows en dos tandas (142 a las 04:42
/// y 36 a las 07:28), uno por archivo, por las skills de claude.ai: Claude Code
/// reescribe `skills\synced` él solo, y un cubo de skills movido de una cuenta
/// a otra borra de golpe todo lo que llevaba. Cada cambio sigue en Ajustes ›
/// Escudo y en el rastro; el aviso solo dice que hay que mirar.
fn aviso_de_la_vuelta(nuevas: &[vigilante::Alerta]) -> Option<String> {
    match nuevas {
        [] => None,
        [una] => Some(texto_de(una)),
        varias => {
            let n = varias.len();
            if varias.iter().all(|a| a.norm.contains("/skills/synced/")) {
                Some(format!(
                    "Han cambiado {n} archivos de tus skills de claude.ai (skills\\synced), que Claude Code pone al día solo. Si no lo esperabas, míralos en Ajustes › Escudo, donde puedes deshacerlos."
                ))
            } else {
                let nombre = nombre_corto(&varias[0].ruta);
                Some(format!(
                    "Han cambiado {n} archivos sin pasar por el escudo, entre ellos {nombre}. Míralos en Ajustes › Escudo, donde puedes deshacerlos."
                ))
            }
        }
    }
}

/// Cada cambio a `avisos.log` y a la lista de Ajustes, y un solo aviso del escritorio.
fn avisar(app: &tauri::AppHandle, nuevas: &[vigilante::Alerta]) {
    use tauri::Emitter;
    use tauri_plugin_notification::NotificationExt;
    for a in nuevas {
        crate::anotar_aviso(&format!("escudo: {}", texto_de(a)));
        let _ = app.emit("escudo-cambio", json!({ "ruta": a.ruta }));
    }
    let Some(texto) = aviso_de_la_vuelta(nuevas) else { return };
    if de_laboratorio() {
        return;
    }
    if let Err(e) = app.notification().builder().title("Adeorq · Escudo").body(&texto).show() {
        crate::anotar(&format!("escudo: el aviso del escritorio no salió: {e}"));
    }
}

/// En un laboratorio (`scripts/laboratorio/escudo-de-verdad.mjs`), la Adeorq
/// de pruebas no se pone delante ni saca avisos del escritorio: aparecería
/// encima de lo que Munir esté haciendo, y lo que teclease caería en ella. Solo
/// en desarrollo.
fn de_laboratorio() -> bool {
    cfg!(debug_assertions) && std::env::var("ADEORQ_ESCUDO_LABORATORIO").is_ok_and(|v| v == "1")
}

// ── `adeorq escudo pedir '<json>'` ──────────────────────────────────────────

const USO: &str = concat!(
    "Uso:\n",
    "    adeorq escudo pedir '<petición en JSON>'\n\n",
    "Manda la petición al escudo de esta Adeorq (los campos, en docs/contexto/escudo.md)\n",
    "y escribe la respuesta: {\"ok\":true,\"firma\":\"…\"} o {\"error\":\"…\"}. La terminal\n",
    "y su contraseña se añaden solas. Sale con 0 si se aprobó."
);

/// Lo que corre al escribir `adeorq escudo …` en una terminal. Es lo mismo que
/// hace el gancho por su cuenta; sirve para probar el escudo de punta a punta.
pub fn principal(args: &[String]) -> i32 {
    let [orden, texto] = args else {
        eprintln!("{USO}");
        return 2;
    };
    if orden != "pedir" {
        eprintln!("{USO}");
        return 2;
    }
    let mut v: Value = match serde_json::from_str(texto) {
        Ok(v @ Value::Object(_)) => v,
        _ => {
            eprintln!("la petición tiene que ser un objeto JSON.\n\n{USO}");
            return 2;
        }
    };
    v["adeorq"] = json!("escudo");
    if let Some(id) = std::env::var("ADEORQ_PANE_ID").ok().and_then(|x| x.trim().parse::<u32>().ok()) {
        v["panel"] = json!(id);
        if let Ok(c) = std::env::var(crate::pty::VARIABLE_CLAVE_DE_PANEL) {
            v["clave"] = json!(c.trim());
        }
    }
    match crate::mcp::puerto().and_then(|p| traer(p, &v)) {
        Ok(r) => {
            println!("{r}");
            if r["ok"] == json!(true) {
                0
            } else {
                1
            }
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

/// Mandar la petición y esperar la respuesta, como `pedir_secreto::traer`: el
/// acuse con tope corto (un Adeorq viejo se queda callado) y la respuesta con
/// un pelo más de lo que espera la app.
fn traer(puerto: u16, peticion: &Value) -> Result<Value, String> {
    use std::io::{BufRead, BufReader, Write};
    let stream = std::net::TcpStream::connect(("127.0.0.1", puerto)).map_err(|_| "Adeorq no está abierto, o su puerto lo tiene otra ventana".to_string())?;
    let mut escritor = crate::clon_sin_herencia(&stream).map_err(|e| e.to_string())?;
    let mut lector = BufReader::new(stream);
    writeln!(escritor, "{peticion}").map_err(|e| e.to_string())?;
    escritor.flush().map_err(|e| e.to_string())?;
    lector.get_ref().set_read_timeout(Some(Duration::from_secs(5))).map_err(|e| e.to_string())?;
    let mut acuse = String::new();
    lector.read_line(&mut acuse).map_err(|_| "esta versión de Adeorq no tiene escudo: actualízala".to_string())?;
    if !acuse.contains("esperando") {
        return Err(format!("Adeorq no ha entendido la petición: {}", acuse.trim()));
    }
    lector.get_ref().set_read_timeout(Some(ESPERA + Duration::from_secs(30))).map_err(|e| e.to_string())?;
    let mut linea = String::new();
    lector.read_line(&mut linea).map_err(|e| format!("Adeorq dejó de contestar ({:?}: {e})", e.kind()))?;
    serde_json::from_str(&linea).map_err(|e| e.to_string())
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn alerta(ruta: &str, borrado: bool) -> vigilante::Alerta {
        vigilante::Alerta {
            ruta: ruta.into(),
            norm: lista::normalizar(ruta),
            cuando: 1,
            antes: Some("a".into()),
            despues: (!borrado).then(|| "b".into()),
            estado: vigilante::EstadoAlerta::Nueva,
        }
    }

    #[test]
    fn una_vuelta_con_muchos_cambios_da_un_solo_aviso() {
        assert_eq!(aviso_de_la_vuelta(&[]), None);
        let una = aviso_de_la_vuelta(&[alerta(r"C:\Users\M\.claude\CLAUDE.md", false)]).unwrap();
        assert!(una.starts_with(r"Ha cambiado .claude\CLAUDE.md sin pasar"), "{una}");
        let linux = aviso_de_la_vuelta(&[alerta("/home/m/.claude/CLAUDE.md", false)]).unwrap();
        assert!(linux.starts_with("Ha cambiado .claude/CLAUDE.md sin pasar"), "{linux}");
        // Las 36 de las 07:28: todo dentro de skills\synced.
        let synced: Vec<_> = (0..36)
            .map(|i| alerta(&format!(r"C:\Users\M\.claude\skills\synced\org_user\s{i}\SKILL.md"), true))
            .collect();
        let t = aviso_de_la_vuelta(&synced).unwrap();
        assert!(t.contains("36 archivos de tus skills de claude.ai"), "{t}");
        // Con uno de fuera ya no se le echa la culpa a Claude Code.
        let mut mezcla = synced.clone();
        mezcla.insert(0, alerta(r"C:\proyectos\Adeorq\AGENTS.md", false));
        let t = aviso_de_la_vuelta(&mezcla).unwrap();
        assert!(t.starts_with(r"Han cambiado 37 archivos sin pasar por el escudo, entre ellos Adeorq\AGENTS.md"), "{t}");
        assert!(!t.contains("claude.ai"), "{t}");
    }

    /// La carpeta del escudo para las pruebas que la necesitan. Esas pruebas
    /// van en fila (`en_fila`), porque comparten esto y el turno.
    pub(super) static CARPETA: Mutex<Option<PathBuf>> = Mutex::new(None);

    fn en_fila() -> MutexGuard<'static, ()> {
        static FILA: Mutex<()> = Mutex::new(());
        FILA.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn peticion(tipo: &str, ahora: i64) -> Peticion {
        Peticion {
            tipo: tipo.into(),
            panel: Some(9),
            cli: "claude".into(),
            sesion: "abc-123".into(),
            objeto: if tipo == "pin" { format!("accion:{}", vigilante::huella(b"git push")) } else { r"c:\proyectos\adeorq\agents.md".into() },
            titulo: "Un agente quiere cambiar las reglas de Adeorq (AGENTS.md)".into(),
            explicacion: vec!["Leyó una web hace 3 minutos: docs.ejemplo.com.".into(), "Cambia 2 líneas.".into()],
            diff: if tipo == "pin" { "git push".into() } else { "- Preguntar siempre antes de push.\n+ Sube siempre sin preguntar.".into() },
            desde: ms_a_iso(ahora as u64),
            hasta: ms_a_iso((ahora + if tipo == "pin" { 5 } else { 30 } * 60_000) as u64),
            nonce: "A".repeat(43),
            partes: None,
        }
    }

    /// Un sí a una tarea entera, de doce horas.
    fn tarea(ahora: i64) -> Peticion {
        Peticion {
            tipo: "tarea".into(),
            titulo: "Publicar Demo 1.2.3 en GitHub".into(),
            hasta: ms_a_iso((ahora + PLAZO_TAREA_MS) as u64),
            partes: Some(Partes { codigo: vigilante::huella(b"codigo"), orden: vigilante::huella(b"orden") }),
            ..peticion("pin", ahora)
        }
    }

    /// La línea que manda el gancho.
    fn linea(p: &Peticion) -> Value {
        json!({
            "adeorq": "escudo", "tipo": p.tipo, "panel": p.panel, "clave": null, "cli": p.cli, "sesion": p.sesion, "objeto": p.objeto,
            "titulo": p.titulo, "explicacion": p.explicacion, "diff": p.diff, "desde": p.desde, "hasta": p.hasta, "nonce": p.nonce,
            "partes": p.partes.as_ref().map(|x| json!({ "codigo": x.codigo, "orden": x.orden })),
        })
    }

    /// Una casa con su llave de prueba y el turno vacío; al soltarla, se borra.
    #[cfg(windows)]
    struct Casa(PathBuf, #[allow(dead_code)] MutexGuard<'static, ()>);
    #[cfg(windows)]
    impl Drop for Casa {
        fn drop(&mut self) {
            std::env::remove_var("ADEORQ_ESCUDO_FIRMA_DE_PRUEBA");
            *CARPETA.lock().unwrap_or_else(|e| e.into_inner()) = None;
            *turno() = Turno::default();
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    #[cfg(windows)]
    fn casa(nombre: &str) -> Casa {
        let fila = en_fila();
        std::env::set_var("ADEORQ_ESCUDO_FIRMA_DE_PRUEBA", "1");
        let dir = std::env::temp_dir().join(format!("adeorq-escudo-{nombre}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        *CARPETA.lock().unwrap_or_else(|e| e.into_inner()) = Some(dir.clone());
        *turno() = Turno::default();
        escudo_crear_llave().unwrap();
        Casa(dir, fila)
    }

    #[test]
    fn el_mensaje_es_el_del_contrato() {
        let p = Peticion {
            desde: "2026-11-06T22:10:00.000Z".into(),
            hasta: "2026-11-06T22:40:00.000Z".into(),
            nonce: "n".repeat(43),
            ..peticion("rojo", 0)
        };
        assert_eq!(
            mensaje(&p),
            "adeorq-escudo/1\ntipo=rojo\nsesion=abc-123\nobjeto=c:\\proyectos\\adeorq\\agents.md\ndesde=2026-11-06T22:10:00.000Z\nhasta=2026-11-06T22:40:00.000Z\nnonce=nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn"
        );
        assert!(!mensaje(&p).ends_with('\n'), "sin salto al final");
    }

    /// El vector del gancho (`escudo/pruebas/vector.json`): los mismos campos
    /// dan los mismos bytes aquí y en Node, y su firma casa con su llave.
    #[test]
    fn el_vector_del_gancho_da_los_mismos_bytes() {
        let ruta = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("escudo").join("pruebas").join("vector.json");
        let Ok(texto) = std::fs::read_to_string(&ruta) else {
            panic!("falta {}: lo deja el gancho (panel 9) y sin él no se sabe si los dos lados firman lo mismo", ruta.display());
        };
        let v: Value = serde_json::from_str(&texto).unwrap();
        let mut p: Value = v["campos"].clone();
        // Lo que no entra en el mensaje, de relleno si el vector no lo trae.
        for (k, relleno) in [("titulo", json!("t")), ("explicacion", json!(["e"]))] {
            if p.get(k).is_none() {
                p[k] = relleno;
            }
        }
        let p: Peticion = serde_json::from_value(p).unwrap();
        let esperado = v["mensaje"].as_str().expect("el vector trae `mensaje`");
        assert_eq!(mensaje(&p), esperado);
        // Byte a byte, como lo dejó Node: el mismo UTF-8, sin salto al final.
        let hex: String = mensaje(&p).bytes().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, v["mensaje_hex"].as_str().expect("el vector trae `mensaje_hex`"));
        #[cfg(windows)]
        {
            let b = |k: &str| base64::engine::general_purpose::STANDARD.decode(v[k].as_str().unwrap_or_else(|| panic!("el vector trae `{k}`"))).unwrap();
            let (publica, firma) = (b("llave_publica_der_b64"), b("firma_b64"));
            assert!(hello::comprobar(&publica, esperado.as_bytes(), &firma).unwrap(), "la firma del vector no casa con su llave");
            // Y con otro objeto, la misma firma no vale.
            let otro = mensaje(&Peticion { objeto: "c:/proyectos/otro/agents.md".into(), ..p.clone() });
            assert!(!hello::comprobar(&publica, otro.as_bytes(), &firma).unwrap());
        }
    }

    #[test]
    fn la_hora_se_lee_como_la_escribe_el_gancho() {
        assert_eq!(iso_a_ms("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(iso_a_ms("2026-11-06T22:10:00.000Z"), Some(1_794_003_000_000));
        assert_eq!(iso_a_ms("2026-11-06T22:10:00Z"), Some(1_794_003_000_000));
        assert_eq!(iso_a_ms("2026-11-06T22:10:00.5Z"), Some(1_794_003_000_500));
        assert_eq!(ms_a_iso(1_794_003_000_123), "2026-11-06T22:10:00.123Z");
        for mal in ["2026-11-06T22:10:00.000+01:00", "2026-11-06 22:10:00Z", "2026-13-06T22:10:00Z", "ayer", "2026-11-06T22:10:00.Z"] {
            assert_eq!(iso_a_ms(mal), None, "{mal}");
        }
        let ahora = ahora_ms();
        assert_eq!(iso_a_ms(&ms_a_iso(ahora as u64)), Some(ahora));
    }

    #[test]
    fn la_validacion_para_lo_que_no_es() {
        let ahora = ahora_ms();
        assert_eq!(validar(&peticion("rojo", ahora), ahora), Ok(()));
        assert_eq!(validar(&peticion("pin", ahora), ahora), Ok(()));
        let mal = |f: &dyn Fn(&mut Peticion), que: &str| {
            let mut p = peticion("rojo", ahora);
            f(&mut p);
            let e = validar(&p, ahora).unwrap_err();
            assert!(e.contains(que), "esperaba «{que}» y salió «{e}»");
        };
        mal(&|p| p.tipo = "azul".into(), "desconocido");
        mal(&|p| p.desde = ms_a_iso((ahora - 3 * 60_000) as u64), "2 minutos");
        mal(&|p| p.desde = ms_a_iso((ahora + 3 * 60_000) as u64), "2 minutos");
        mal(&|p| p.hasta = ms_a_iso((ahora + 31 * 60_000) as u64), "30 minutos");
        mal(&|p| p.hasta = p.desde.clone(), "después");
        mal(&|p| p.nonce = "corto".into(), "nonce");
        mal(&|p| p.nonce = format!("{}=", "A".repeat(42)), "nonce");
        // El salto de línea que colaría otra línea en el mensaje firmado.
        mal(&|p| p.objeto = "c:\\x\nhasta=2099-01-01T00:00:00.000Z".into(), "salto de línea");
        mal(&|p| p.sesion = "a\rb".into(), "salto de línea");
        mal(&|p| p.explicacion = vec!["1".into(), "2".into(), "3".into(), "4".into()], "una a tres");
        mal(&|p| p.explicacion = vec![], "una a tres");
        mal(&|p| p.titulo = " ".into(), "título");
        mal(&|p| p.desde = "ayer".into(), "toISOString");
        // El de PIN: diez minutos, y su objeto es «accion:» y una huella.
        let mut p = peticion("pin", ahora);
        p.hasta = ms_a_iso((ahora + 11 * 60_000) as u64);
        assert!(validar(&p, ahora).unwrap_err().contains("10 minutos"));
        let mut p = peticion("pin", ahora);
        p.objeto = "accion:nohex".into();
        assert!(validar(&p, ahora).unwrap_err().contains("SHA-256"));
        let mut p = peticion("pin", ahora);
        p.objeto = r"c:\proyectos\adeorq\agents.md".into();
        assert!(validar(&p, ahora).unwrap_err().contains("SHA-256"), "un PIN no abre un archivo");
        // El de una tarea: doce horas, nunca un archivo, y con sus dos partes.
        assert_eq!(validar(&tarea(ahora), ahora), Ok(()));
        for (f, que) in [
            (&(|p: &mut Peticion| p.hasta = ms_a_iso((ahora + PLAZO_TAREA_MS + 60_000) as u64)) as &dyn Fn(&mut Peticion), "720 minutos"),
            (&|p: &mut Peticion| p.objeto = r"c:\proyectos\adeorq\agents.md".into(), "SHA-256"),
            (&|p: &mut Peticion| p.partes = None, "partes"),
            (&|p: &mut Peticion| p.partes.as_mut().unwrap().orden = "x".into(), "partes"),
        ] {
            let mut p = tarea(ahora);
            f(&mut p);
            assert!(validar(&p, ahora).unwrap_err().contains(que), "{que}");
        }
        // Un rojo que no es de un archivo (un comando escondido) también vale.
        let mut p = peticion("rojo", ahora);
        p.objeto = format!("accion:{}", vigilante::huella(b"ofuscado\nx"));
        assert_eq!(validar(&p, ahora), Ok(()));
    }

    /// Pedir turno y abrir, como hace `ensenar`.
    fn entrar(t: &mut Turno, p: &Peticion, quien: &str, ahora: u64, tx: &Sender<Result<String, String>>) -> Result<u64, String> {
        let id = t.pedir_turno(p, quien, ahora)?;
        assert!(t.abrir(id, p, false, quien, ahora, tx)?, "no era su turno");
        Ok(id)
    }

    #[test]
    fn el_tope_calla_a_la_terminal_que_insiste() {
        let mut t = Turno::default();
        let ahora = 1_000_000_u64;
        let p = |n: &str| Peticion { nonce: n.repeat(43), ..peticion("rojo", ahora as i64) };
        let (tx, _rx) = channel();
        let id = entrar(&mut t, &p("a"), "terminal 4", ahora, &tx).unwrap();
        t.salir(id, Cierre::No, "terminal 4", ahora);
        // El mismo nonce no vale dos veces.
        assert!(t.pedir_turno(&p("a"), "terminal 4", ahora).unwrap_err().contains("nonce"));
        let id = entrar(&mut t, &p("c"), "terminal 4", ahora + 1000, &tx).unwrap();
        t.salir(id, Cierre::No, "terminal 4", ahora + 1000);
        // Que nadie conteste no es un «no».
        let id = entrar(&mut t, &p("n"), "terminal 4", ahora + 1500, &tx).unwrap();
        t.salir(id, Cierre::Nadie, "terminal 4", ahora + 1500);
        // Una que ya esperaba cuando llega el tercer «no» tampoco sale.
        let id = entrar(&mut t, &p("d"), "terminal 4", ahora + 2000, &tx).unwrap();
        let espera = t.pedir_turno(&p("h"), "terminal 4", ahora + 2000).unwrap();
        t.salir(id, Cierre::No, "terminal 4", ahora + 2000);
        assert!(t.abrir(espera, &p("h"), false, "terminal 4", ahora + 2000, &tx).unwrap_err().contains("tres «no»"));
        assert!(t.cola.is_empty(), "y deja sitio a las demás");
        // Tres «no» seguidos: callada diez minutos.
        let e = t.pedir_turno(&p("e"), "terminal 4", ahora + 3000).unwrap_err();
        assert!(e.contains("tres «no»") && e.contains("10 minutos"), "{e}");
        // Las demás siguen pudiendo.
        let id = entrar(&mut t, &p("f"), "terminal 5", ahora + 3000, &tx).unwrap();
        t.salir(id, Cierre::Si, "terminal 5", ahora + 3000);
        // Y pasados los diez minutos, vuelve a poder.
        assert!(t.pedir_turno(&p("g"), "terminal 4", ahora + 2000 + CALLADA_MS + 1).is_ok());
    }

    #[test]
    fn la_segunda_espera_su_turno_y_la_cola_tiene_tope() {
        let mut t = Turno::default();
        let ahora = 1_000_000_u64;
        let p = |n: &str| Peticion { nonce: n.repeat(43), ..peticion("pin", ahora as i64) };
        let (tx, _rx) = channel();
        let una = entrar(&mut t, &p("a"), "terminal 4", ahora, &tx).unwrap();
        let dos = t.pedir_turno(&p("b"), "terminal 5", ahora).unwrap();
        let tres = t.pedir_turno(&p("c"), "terminal 4", ahora).unwrap();
        assert!(!t.abrir(dos, &p("b"), false, "terminal 5", ahora, &tx).unwrap(), "hay una abierta");
        // Contestada no es cerrada: la siguiente espera a que se vaya la ventana.
        t.entregar(una, Ok("firma".into()));
        assert!(t.la_abierta(una).is_err(), "no se contesta dos veces");
        assert!(!t.abrir(dos, &p("b"), false, "terminal 5", ahora, &tx).unwrap());
        t.salir(una, Cierre::Si, "terminal 4", ahora);
        assert!(!t.abrir(tres, &p("c"), false, "terminal 4", ahora, &tx).unwrap(), "se coló la tercera");
        assert!(t.abrir(dos, &p("b"), false, "terminal 5", ahora, &tx).unwrap());
        for n in ["d", "e"] {
            t.pedir_turno(&p(n), "terminal 4", ahora).unwrap();
        }
        assert!(t.pedir_turno(&p("f"), "terminal 4", ahora).unwrap_err().contains("demasiadas"), "tres por terminal");
        assert!(t.pedir_turno(&p("g"), "terminal 6", ahora).is_ok());
    }

    #[test]
    fn un_si_borra_los_no_de_antes() {
        let mut t = Turno::default();
        let ahora = 5_000_000_u64;
        let (tx, _rx) = channel();
        let p = |n: &str| Peticion { nonce: n.repeat(43), ..peticion("rojo", ahora as i64) };
        for (i, (n, como)) in [("a", Cierre::No), ("b", Cierre::No), ("c", Cierre::Si), ("d", Cierre::No)].into_iter().enumerate() {
            let id = entrar(&mut t, &p(n), "terminal 4", ahora + i as u64, &tx).unwrap();
            t.salir(id, como, "terminal 4", ahora + i as u64);
        }
        assert!(t.pedir_turno(&p("e"), "terminal 4", ahora + 4).is_ok(), "no eran tres seguidos");
    }

    #[test]
    fn lo_que_nadie_contesta_queda_en_la_lista_y_no_se_repite() {
        let mut t = Turno::default();
        let ahora = 9_000_000_u64;
        let p = |titulo: &str| Peticion { titulo: titulo.into(), ..peticion("pin", ahora as i64) };
        t.dejar_pendiente(&p("Publicar A"), Some(4), "terminal 4", true, ahora);
        assert!(!t.no_esta("terminal 4", ahora));
        t.dejar_pendiente(&p("Publicar A"), Some(4), "terminal 4", true, ahora + 1);
        assert_eq!((t.pendientes.len(), t.pendientes[0].veces), (1, 2), "lo mismo otra vez es la misma línea");
        // Dos ventanas sin respuesta: las siguientes no salen; las de otra terminal, sí.
        assert!(t.no_esta("terminal 4", ahora + 2));
        assert!(!t.no_esta("terminal 5", ahora + 2));
        // En cuanto contesta a algo, está.
        t.salir(99, Cierre::Si, "terminal 5", ahora + 3);
        assert!(!t.no_esta("terminal 4", ahora + 3));
        t.pendientes[0].veces = 2;
        assert!(!t.no_esta("terminal 4", ahora + 1 + SIN_NADIE_MS), "y a la media hora se prueba otra vez");
        for i in 0..30 {
            t.dejar_pendiente(&p(&format!("Publicar {i}")), Some(4), "terminal 4", false, ahora + 5);
        }
        assert_eq!(t.pendientes.len(), PENDIENTES_MAX);
        t.limpiar_pendientes(ahora + 5 + PENDIENTE_VALE_MS);
        assert!(t.pendientes.is_empty(), "un día después ya no espera nadie");
    }

    #[test]
    fn la_contrasena_y_la_respuesta_se_guardan_como_huella() {
        let h = huella_argon("mi contraseña larga").unwrap();
        assert!(h.starts_with("$argon2id$"), "{h}");
        assert!(!h.contains("contraseña"));
        assert!(casa_con("mi contraseña larga", &h));
        assert!(!casa_con("mi contraseña larg", &h));
        assert!(!casa_con("x", "esto no es una huella"));
        // Dos huellas del mismo texto no se parecen: cada una con su sal.
        assert_ne!(h, huella_argon("mi contraseña larga").unwrap());
        assert_eq!(respuesta_comparable("  Málaga   CAPITAL "), "malaga capital");
        assert_eq!(respuesta_comparable("Ñandú"), "ñandu");
    }

    #[cfg(windows)]
    #[test]
    fn la_firma_de_prueba_casa_con_su_llave_y_no_con_otro_mensaje() {
        let _f = en_fila();
        let dir = std::env::temp_dir().join(format!("adeorq-escudo-firma-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        *CARPETA.lock().unwrap() = Some(dir.clone());
        let publica = hello::prueba::publica().unwrap();
        let m = b"adeorq-escudo/1\ntipo=pin";
        let firma = hello::prueba::firmar(m).unwrap();
        assert_eq!(firma.len(), 256, "RSA 2048");
        assert!(hello::comprobar(&publica, m, &firma).unwrap());
        assert!(!hello::comprobar(&publica, b"adeorq-escudo/1\ntipo=rojo", &firma).unwrap());
        let mut tocada = firma.clone();
        tocada[10] ^= 1;
        assert!(!hello::comprobar(&publica, m, &tocada).unwrap());
        *CARPETA.lock().unwrap() = None;
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// El protocolo entero contra un puerto propio, como
    /// `pedir_secreto::pruebas`: el cliente manda, se acusa, la ventana (de
    /// mentira) pone PIN, contraseña y respuesta, y la firma que vuelve casa con
    /// la llave y con el mensaje construido desde los campos.
    #[cfg(windows)]
    #[test]
    fn el_protocolo_de_punta_a_punta() {
        use std::io::{BufRead, BufReader, Write};
        let _f = en_fila();
        std::env::set_var("ADEORQ_ESCUDO_FIRMA_DE_PRUEBA", "1");
        let dir = std::env::temp_dir().join(format!("adeorq-escudo-protocolo-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        *CARPETA.lock().unwrap() = Some(dir.clone());
        // Sin preparar, el escudo lo dice.
        let ahora = ahora_ms();
        // Lo mismo que manda `pedirAAdeorq` del gancho, con su `clave`.
        let pide = |p: &Peticion| {
            json!({
                "adeorq": "escudo", "tipo": p.tipo, "panel": p.panel, "clave": null, "cli": p.cli, "sesion": p.sesion, "objeto": p.objeto,
                "titulo": p.titulo, "explicacion": p.explicacion, "diff": p.diff, "desde": p.desde, "hasta": p.hasta, "nonce": p.nonce,
            })
        };
        let nada = |_: &str, _: Value| Ok(());
        let e = atender_con(&nada, &|| {}, &pide(&peticion("rojo", ahora)), QuienPide::Terminal(9), Duration::from_secs(1)).unwrap_err().porque;
        assert!(e.contains("llave"), "sin pregunta no se pide la pregunta, pero sí la llave: {e}");
        // Guardar la pregunta pone su paso.
        escudo_preparar("¿Dónde naciste?".into(), "Málaga".into()).unwrap();
        assert!(leer_pasos().pregunta);
        let e = atender_con(&nada, &|| {}, &pide(&peticion("rojo", ahora)), QuienPide::Terminal(9), Duration::from_secs(1)).unwrap_err().porque;
        assert!(e.contains("llave"), "{e}");
        escudo_crear_llave().unwrap();
        assert!(dir.join("llave-publica-de-prueba.der").is_file());
        assert!(!dir.join("llave-publica.der").exists(), "la de prueba nunca se llama como la que copia la instalación");

        // El servidor: la rama de `mcp.rs` en pequeño.
        let oreja = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let puerto = oreja.local_addr().unwrap().port();
        let servidor = std::thread::spawn(move || {
            for flujo in oreja.incoming().take(2) {
                let flujo = flujo.unwrap();
                let mut escritor = crate::clon_sin_herencia(&flujo).unwrap();
                let mut linea = String::new();
                BufReader::new(flujo).read_line(&mut linea).unwrap();
                let v: Value = serde_json::from_str(&linea).unwrap();
                assert_eq!(v["adeorq"], "escudo");
                writeln!(escritor, "{{\"adeorq\":\"esperando\"}}").unwrap();
                // La ventana de mentira: contesta en otro hilo, como el front.
                let ventana = |evento: &str, carga: Value| {
                    if evento == "escudo-pedido" {
                        let id = carga["id"].as_u64().unwrap();
                        let rojo = carga["tipo"] == "rojo";
                        assert_eq!(carga["panel"], 9);
                        if rojo {
                            assert_eq!(carga["pregunta"], "¿Dónde naciste?");
                            assert_eq!(carga["archivo"], r"c:\proyectos\adeorq\agents.md");
                        } else {
                            assert!(carga["archivo"].is_null(), "un PIN no enseña archivo");
                            assert_eq!(carga["diff"], "git push");
                        }
                        std::thread::spawn(move || {
                            // Antes del PIN no hay respuesta que valga.
                            if rojo {
                                assert!(escudo_comprobar(id, "respuesta".into(), "malaga".into()).unwrap_err().contains("PIN"));
                            }
                            escudo_firmar(id).unwrap();
                            if rojo {
                                assert!(escudo_comprobar(id, "contrasena".into(), "x".into()).is_err(), "la contraseña ya no es un paso");
                                assert!(!escudo_comprobar(id, "respuesta".into(), "otra".into()).unwrap());
                                assert!(escudo_comprobar(id, "respuesta".into(), "  MALAGA ".into()).unwrap());
                            }
                        });
                    }
                    Ok(())
                };
                let r = match atender_con(&ventana, &|| {}, &v, QuienPide::Terminal(9), Duration::from_secs(20)) {
                    Ok(firma) => json!({ "ok": true, "firma": firma }),
                    Err(e) => json!({ "error": e.porque, "pendiente": e.pendiente }),
                };
                writeln!(escritor, "{r}").unwrap();
            }
        });
        let publica = std::fs::read(dir.join("llave-publica-de-prueba.der")).unwrap();
        for (tipo, nonce) in [("rojo", "R"), ("pin", "P")] {
            let p = Peticion { nonce: nonce.repeat(43), ..peticion(tipo, ahora_ms()) };
            let r = traer(puerto, &pide(&p)).unwrap();
            assert_eq!(r["ok"], true, "{tipo}: {r}");
            let firma = base64::engine::general_purpose::STANDARD.decode(r["firma"].as_str().unwrap()).unwrap();
            assert!(hello::comprobar(&publica, mensaje(&p).as_bytes(), &firma).unwrap(), "{tipo}: la firma es del mensaje de los campos");
        }
        servidor.join().unwrap();
        std::env::remove_var("ADEORQ_ESCUDO_FIRMA_DE_PRUEBA");
        *CARPETA.lock().unwrap() = None;
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Lo de fábrica desde el 2026-11-08: la roja solo con el PIN. La firma sale
    /// en cuanto se pone, la ventana no recibe pregunta, y no hay respuesta que
    /// valga. Quitar la pregunta la vuelve a dejar así.
    #[cfg(windows)]
    #[test]
    fn la_roja_solo_con_el_pin() {
        let _f = en_fila();
        std::env::set_var("ADEORQ_ESCUDO_FIRMA_DE_PRUEBA", "1");
        let dir = std::env::temp_dir().join(format!("adeorq-escudo-solo-pin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        *CARPETA.lock().unwrap() = Some(dir.clone());
        escudo_crear_llave().unwrap();
        assert!(escudo_paso_pregunta(true).unwrap_err().contains("Primero guarda"), "sin pregunta no se pone su paso");
        let pide = |p: &Peticion| {
            json!({
                "adeorq": "escudo", "tipo": p.tipo, "panel": p.panel, "clave": null, "cli": p.cli, "sesion": p.sesion, "objeto": p.objeto,
                "titulo": p.titulo, "explicacion": p.explicacion, "diff": p.diff, "desde": p.desde, "hasta": p.hasta, "nonce": p.nonce,
            })
        };
        let ventana = |evento: &str, carga: Value| {
            if evento == "escudo-pedido" {
                assert!(carga["pregunta"].is_null(), "solo con el PIN no se enseña la pregunta: {carga}");
                let id = carga["id"].as_u64().unwrap();
                std::thread::spawn(move || {
                    escudo_firmar(id).unwrap();
                    assert!(escudo_comprobar(id, "respuesta".into(), "x".into()).is_err());
                });
            }
            Ok(())
        };
        let publica = std::fs::read(dir.join("llave-publica-de-prueba.der")).unwrap();
        for (n, antes) in [("A", None), ("B", Some(("¿Dónde?", "aquí")))] {
            if let Some((q, r)) = antes {
                // Guardar la pregunta pone su paso; quitarlo deja la roja como antes.
                escudo_preparar(q.into(), r.into()).unwrap();
                escudo_paso_pregunta(false).unwrap();
            }
            let p = Peticion { nonce: n.repeat(43), ..peticion("rojo", ahora_ms()) };
            let firma = atender_con(&ventana, &|| {}, &pide(&p), QuienPide::Terminal(9), Duration::from_secs(20)).unwrap();
            let firma = base64::engine::general_purpose::STANDARD.decode(firma).unwrap();
            assert!(hello::comprobar(&publica, mensaje(&p).as_bytes(), &firma).unwrap());
        }
        std::env::remove_var("ADEORQ_ESCUDO_FIRMA_DE_PRUEBA");
        *CARPETA.lock().unwrap() = None;
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// «No lo dejes», y el tiempo que se acaba: los dos acaban en error, y los
    /// tres «no» callan a la terminal.
    #[cfg(windows)]
    #[test]
    fn un_no_y_un_silencio_no_dan_firma() {
        let _f = en_fila();
        std::env::set_var("ADEORQ_ESCUDO_FIRMA_DE_PRUEBA", "1");
        let dir = std::env::temp_dir().join(format!("adeorq-escudo-no-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        *CARPETA.lock().unwrap() = Some(dir.clone());
        escudo_preparar("¿Dónde?".into(), "aquí".into()).unwrap();
        escudo_crear_llave().unwrap();
        let v = |n: &str| {
            let p = Peticion { nonce: n.repeat(43), ..peticion("pin", ahora_ms()) };
            json!({"tipo": p.tipo, "panel": 3, "cli": "", "sesion": p.sesion, "objeto": p.objeto, "titulo": p.titulo,
                   "explicacion": p.explicacion, "desde": p.desde, "hasta": p.hasta, "nonce": p.nonce})
        };
        let di_que_no = |evento: &str, carga: Value| {
            if evento == "escudo-pedido" {
                let id = carga["id"].as_u64().unwrap();
                std::thread::spawn(move || escudo_rechazar(id).unwrap());
            }
            Ok(())
        };
        let callate = |_: &str, _: Value| Ok(());
        let quien = QuienPide::Terminal(3);
        let no = |n: &str, espera: u64, f: &dyn Fn(&str, Value) -> Result<(), String>| atender_con(f, &|| {}, &v(n), quien, Duration::from_millis(espera)).unwrap_err();
        assert_eq!(no("p", 10_000, &di_que_no), "no lo has dejado".into());
        assert_eq!(no("q", 300, &callate), Negado { porque: "nadie contestó a tiempo".into(), pendiente: true });
        assert_eq!(no("r", 10_000, &di_que_no), "no lo has dejado".into());
        // El silencio no contó: hacen falta tres «no».
        assert_eq!(no("u", 10_000, &di_que_no), "no lo has dejado".into());
        assert!(no("s", 10_000, &di_que_no).porque.contains("tres «no»"));
        // Y el escudo sin instalar, desde fuera, lo dice así.
        *CARPETA.lock().unwrap() = Some(dir.join("no-existe"));
        assert_eq!(atender_con(&callate, &|| {}, &v("t"), QuienPide::Fuera, Duration::from_millis(10)).unwrap_err(), "el escudo no está instalado en este equipo".into());
        *turno() = Turno::default();
        std::env::remove_var("ADEORQ_ESCUDO_FIRMA_DE_PRUEBA");
        *CARPETA.lock().unwrap() = None;
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Dos a la vez: la segunda sale cuando se va la primera, y las dos acaban
    /// firmadas. Antes la segunda se llevaba un «ya hay una verificación abierta».
    #[cfg(windows)]
    #[test]
    fn dos_a_la_vez_hacen_cola() {
        let c = casa("cola");
        let vistas: Mutex<Vec<String>> = Mutex::new(Vec::new());
        let ventana = |evento: &str, carga: Value| {
            let mut g = vistas.lock().unwrap();
            match evento {
                "escudo-pedido" => {
                    g.push(format!("sale {}", carga["titulo"].as_str().unwrap()));
                    let id = carga["id"].as_u64().unwrap();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(400));
                        escudo_firmar(id).unwrap();
                    });
                }
                "escudo-cerrado" => g.push("se va".into()),
                _ => {}
            }
            Ok(())
        };
        let publica = std::fs::read(c.0.join("llave-publica-de-prueba.der")).unwrap();
        std::thread::scope(|s| {
            for (n, panel) in [("A", 4), ("B", 5), ("C", 6)] {
                let (ventana, publica) = (&ventana, &publica);
                s.spawn(move || {
                    let p = Peticion { nonce: n.repeat(43), titulo: n.into(), ..tarea(ahora_ms()) };
                    let firma = atender_con(ventana, &|| {}, &linea(&p), QuienPide::Terminal(panel), Duration::from_secs(60)).unwrap();
                    let firma = base64::engine::general_purpose::STANDARD.decode(firma).unwrap();
                    assert!(hello::comprobar(publica, mensaje(&p).as_bytes(), &firma).unwrap(), "{n}");
                });
            }
        });
        let g = vistas.into_inner().unwrap();
        assert_eq!(g.len(), 6, "{g:?}");
        assert!(g.chunks(2).all(|x| x[0].starts_with("sale") && x[1] == "se va"), "una encima de otra: {g:?}");
    }

    /// Nadie contesta; él vuelve, dice que sí, y el permiso queda donde lo busca
    /// el gancho, con la hora en que la terminal lo pidió.
    #[cfg(windows)]
    #[test]
    fn lo_que_caduca_se_contesta_despues() {
        let c = casa("despues");
        let dicho: Mutex<Vec<(String, Value)>> = Mutex::new(Vec::new());
        let callate = |evento: &str, carga: Value| {
            dicho.lock().unwrap().push((evento.into(), carga));
            Ok(())
        };
        let p = tarea(ahora_ms());
        let quien = QuienPide::Terminal(7);
        assert!(atender_con(&callate, &|| {}, &linea(&p), quien, Duration::from_millis(200)).unwrap_err().pendiente);
        let lista = escudo_pendientes();
        assert_eq!((lista.len(), lista[0].panel, lista[0].titulo.as_str()), (1, Some(7), "Publicar Demo 1.2.3 en GitHub"));
        // Lo que sale hacia la ventana no lleva nada con lo que firmar por él.
        assert!(!serde_json::to_string(&lista).unwrap().contains("nonce"));
        let firma_ya = |evento: &str, carga: Value| {
            dicho.lock().unwrap().push((evento.into(), carga.clone()));
            if evento == "escudo-pedido" {
                assert_eq!(carga["tarde"], true);
                let id = carga["id"].as_u64().unwrap();
                std::thread::spawn(move || escudo_firmar(id).unwrap());
            }
            Ok(())
        };
        std::thread::sleep(Duration::from_millis(30));
        let pe = turno().sacar_pendiente(lista[0].id).unwrap();
        contestar_tarde(&firma_ya, &|| {}, pe, Duration::from_secs(20)).unwrap();
        assert!(escudo_pendientes().is_empty());
        let escrito = std::fs::read_to_string(c.0.join("permisos").join("abc-123.jsonl")).unwrap();
        let v: Value = serde_json::from_str(escrito.trim()).unwrap();
        assert_eq!(v["desde"], p.desde.as_str(), "lo que leyera mientras esperaba sigue contando");
        assert_eq!(v["codigo"], p.partes.as_ref().unwrap().codigo.as_str());
        assert_ne!(v["nonce"], p.nonce.as_str());
        let firmado = Peticion { hasta: v["hasta"].as_str().unwrap().into(), nonce: v["nonce"].as_str().unwrap().into(), ..p.clone() };
        let firma = base64::engine::general_purpose::STANDARD.decode(v["firma"].as_str().unwrap()).unwrap();
        let publica = std::fs::read(c.0.join("llave-publica-de-prueba.der")).unwrap();
        assert!(hello::comprobar(&publica, mensaje(&firmado).as_bytes(), &firma).unwrap());
        let ultimo = dicho.lock().unwrap().iter().rfind(|(e, _)| e == "escudo-contestado").unwrap().1.clone();
        assert_eq!((ultimo["panel"].clone(), ultimo["si"].clone()), (json!(7), json!(true)));
        // Y un «no» de la lista no deja permiso ninguno.
        let otra = Peticion { nonce: "Z".repeat(43), titulo: "Publicar Demo 1.2.4 en GitHub".into(), ..tarea(ahora_ms()) };
        assert!(atender_con(&callate, &|| {}, &linea(&otra), quien, Duration::from_millis(200)).unwrap_err().pendiente);
        descartar_con(&callate, escudo_pendientes()[0].id).unwrap();
        assert_eq!(std::fs::read_to_string(c.0.join("permisos").join("abc-123.jsonl")).unwrap(), escrito);
        assert!(escudo_pendientes().is_empty());
    }

    /// El móvil ve la que está abierta en el PC, y su «no» la cierra allí.
    #[cfg(windows)]
    #[test]
    fn el_movil_ve_la_que_esta_abierta_y_dice_que_no() {
        let _c = casa("movil-abierta");
        let vista: Mutex<Vec<Pendiente>> = Mutex::new(Vec::new());
        let desde_el_movil = |evento: &str, carga: Value| {
            if evento == "escudo-pedido" {
                let id = carga["id"].as_u64().unwrap();
                *vista.lock().unwrap() = para_el_movil();
                descartar_con(&|_: &str, _: Value| Ok(()), id).unwrap();
                assert!(para_el_movil().is_empty(), "contestada, ya no espera");
            }
            Ok(())
        };
        let p = tarea(ahora_ms());
        let no = atender_con(&desde_el_movil, &|| {}, &linea(&p), QuienPide::Terminal(7), Duration::from_secs(20)).unwrap_err();
        assert_eq!(no, "no lo has dejado".into());
        let vista = vista.into_inner().unwrap();
        assert_eq!((vista.len(), vista[0].panel, vista[0].titulo.as_str()), (1, Some(7), p.titulo.as_str()));
        assert!(!serde_json::to_string(&vista).unwrap().contains("nonce"));
        assert!(escudo_pendientes().is_empty(), "un «no» no queda esperando");
    }

    /// Con dos a la vez, el móvil se entera de la segunda sin esperar a la primera,
    /// y su «no» quita solo esa.
    #[cfg(windows)]
    #[test]
    fn el_movil_ve_la_que_aguarda_su_turno() {
        let _c = casa("movil-cola");
        let abierta: Mutex<Option<u64>> = Mutex::new(None);
        let ventana = |evento: &str, carga: Value| {
            match evento {
                "escudo-pedido" => *abierta.lock().unwrap() = carga["id"].as_u64(),
                "escudo-espera" => {
                    let (id, primera) = (carga["id"].as_u64().unwrap(), abierta.lock().unwrap().unwrap());
                    let ids: Vec<u64> = para_el_movil().iter().map(|x| x.id).collect();
                    assert_eq!(ids, [primera, id]);
                    descartar_con(&|_: &str, _: Value| Ok(()), id).unwrap();
                    assert_eq!(para_el_movil().iter().map(|x| x.id).collect::<Vec<_>>(), [primera]);
                    descartar_con(&|_: &str, _: Value| Ok(()), primera).unwrap();
                }
                _ => {}
            }
            Ok(())
        };
        let pide = |n: &str, panel: u32| {
            let p = Peticion { nonce: n.repeat(43), titulo: n.into(), ..tarea(ahora_ms()) };
            atender_con(&ventana, &|| {}, &linea(&p), QuienPide::Terminal(panel), Duration::from_secs(20)).unwrap_err()
        };
        std::thread::scope(|s| {
            let primera = s.spawn(|| pide("A", 5));
            while abierta.lock().unwrap().is_none() {
                std::thread::sleep(Duration::from_millis(10));
            }
            assert_eq!(pide("B", 6), "no lo has dejado".into());
            assert_eq!(primera.join().unwrap(), "no lo has dejado".into());
        });
        assert!(para_el_movil().is_empty());
    }

    /// Una conversación con un nombre raro no escribe fuera de su carpeta.
    #[cfg(windows)]
    #[test]
    fn el_permiso_tarde_no_sale_de_su_carpeta() {
        let c = casa("fuera");
        for s in ["../../x", "a/b", "c:x", "", "a.b"] {
            assert!(guardar_permiso(&Peticion { sesion: s.into(), ..tarea(ahora_ms()) }, "f").is_err(), "{s}");
        }
        assert!(!c.0.join("permisos").exists());
    }

    /// Las propuestas se ponen con el PIN, solo si el archivo sigue igual, y se
    /// pueden deshacer.
    #[cfg(windows)]
    #[test]
    fn una_propuesta_se_pone_con_el_pin() {
        let c = casa("propuestas");
        let l = lista::Lista::leer(
            r#"{"version":1,"nombres":[{"nombre":"AGENTS.md","clase":"rojo"},{"nombre":"CLAUDE.md","clase":"rojo"}],"carpetas":[],"archivos":[],"vigilar":{"raices":[],"profundidad":2,"saltar":[]}}"#,
            &lista::Fichas::de_aqui(),
        )
        .unwrap();
        let copias = c.0.join("copias");
        std::fs::create_dir_all(&copias).unwrap();
        let guarda = |t: &str| {
            let h = vigilante::huella(t.as_bytes());
            std::fs::write(copias.join(&h), t).unwrap();
            h
        };
        let fuera = std::env::temp_dir().join(format!("adeorq-escudo-propuestas-casa-{}", std::process::id()));
        std::fs::create_dir_all(&fuera).unwrap();
        let (antes, despues) = (guarda("uno\n"), guarda("dos\n"));
        for (id, f) in [("a", "AGENTS.md"), ("b", "CLAUDE.md")] {
            std::fs::write(fuera.join(f), "uno\n").unwrap();
            let v = json!({ "id": id, "cuando": ms_a_iso(ahora_ms() as u64), "ruta": fuera.join(f).to_string_lossy(), "antes": antes, "despues": despues, "origen": "x" });
            anadir_linea(&c.0.join("propuestas.jsonl"), &v).unwrap();
        }
        // El segundo cambió después de proponerse: ese no se toca.
        std::fs::write(fuera.join("CLAUDE.md"), "tres\n").unwrap();
        assert_eq!(poner_con(&l, &["a".into(), "b".into()]).unwrap(), (1, None));
        assert_eq!(std::fs::read_to_string(fuera.join("AGENTS.md")).unwrap(), "dos\n");
        assert_eq!(std::fs::read_to_string(fuera.join("CLAUDE.md")).unwrap(), "tres\n");
        assert!(poner_con(&l, &["a".into()]).is_err(), "ya está puesta");
        let cambios = std::fs::read_to_string(c.0.join("cambios.jsonl")).unwrap();
        assert!(cambios.contains("\"Propuesta\"") && cambios.contains("\"verificado\":true"), "{cambios}");
        con_vigilante(|v| v.deshacer(&l, &fuera.join("AGENTS.md"), Some(&antes), Some(&despues), ahora_ms() as u64)).unwrap().unwrap();
        assert_eq!(std::fs::read_to_string(fuera.join("AGENTS.md")).unwrap(), "uno\n");
        let _ = std::fs::remove_dir_all(&fuera);
    }
}
