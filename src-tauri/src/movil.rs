// El conserje en el móvil, estés donde estés.
//
// Munir, 2026-09-30: «¿puedes hacer que el chat principal se pueda conectar
// desde el móvil si estoy, por ejemplo, en Italia?», y ante los cuatro caminos
// que se le enseñaron, «elige las mejores opciones». Se eligió Tailscale: una
// red privada entre su PC y su móvil, con `tailscale serve` llevando HTTPS
// hasta aquí. El 13 de agosto había decidido «solo por el mismo wifi»; este
// camino lo sustituye y, en casa, entra igual por Tailscale.
//
// Lo que hace que esto se pueda dejar encendido:
//
//   1. Solo escucha en 127.0.0.1. Desde la red de casa no se ve, y desde
//      internet menos: al móvil le llega por Tailscale, que solo deja entrar a
//      los aparatos de su cuenta.
//   2. Aun así, cada petición lleva la clave de un móvil emparejado. Hace falta
//      porque 127.0.0.1 no es solo Tailscale: cualquier web abierta en este PC
//      puede intentar hablarle, y el conserje hace que los agentes editen
//      código. La clave va en una cabecera, y una web de otro sitio no puede
//      ponerla sin que el navegador pregunte antes; aquí no se le contesta.
//   3. Se empareja con un código de seis cifras que enseña Ajustes, vale diez
//      minutos y aguanta cinco fallos. En disco no queda la clave: queda su
//      huella (sha256), que no sirve para entrar.
//   4. Un `Host` que no sea este PC ni un nombre de Tailscale se rechaza: es lo
//      que corta el truco de apuntar un dominio ajeno a 127.0.0.1.
//   5. Desde el móvil solo se habla con el CONSERJE, nunca con una terminal: su
//      reja de Rust sigue decidiendo qué se abre y dónde se escribe.
//
// Lo que NO está aquí, a propósito: abrir paneles. Eso lo monta la ventana, así
// que se le pide por un puente con la misma forma que el del MCP
// (`movil:pedido` / `movil_reply`), y el envío corre por el MISMO camino que el
// hilo del PC (`enviarAlConserje` en `lib/conserjeEnvio.ts`).
//
// El HTTP es de mano y mínimo, como el IPC de `discord.rs`: una petición por
// conexión, con `Content-Length` y topes duros. Quien habla con él es
// `tailscale serve` o el navegador del móvil, nada más.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager};

use crate::SinVentana;

pub const PUERTO: u16 = 3013;

/// El puerto de la página del móvil: el 3013, salvo que `ADEORQ_MOVIL_PUERTO` diga otro.
/// Lo cambia una Adeorq aislada de pruebas, que si no pelea el 3013 con la de verdad (y
/// el móvil encendido no se podía medir nunca). Como con el MCP (`mcp::puerto`), un valor
/// que no es un puerto es un error y no cae en el 3013, que es el de la de verdad.
pub fn puerto() -> Result<u16, String> {
    puerto_de(std::env::var("ADEORQ_MOVIL_PUERTO").ok().as_deref())
}

fn puerto_de(valor: Option<&str>) -> Result<u16, String> {
    match valor {
        None => Ok(PUERTO),
        Some(p) => p
            .trim()
            .parse::<u16>()
            .ok()
            .filter(|&n| n != 0)
            .ok_or_else(|| format!("ADEORQ_MOVIL_PUERTO={p} no es un puerto, y no se usa el {PUERTO} en su lugar porque es el de la Adeorq de verdad")),
    }
}

const TOPE_CABECERAS: usize = 16 * 1024;
const TOPE_CUERPO: usize = 64 * 1024;
/// En caracteres. Era 8.000 y el mensaje de compactación de un `/fin` largo,
/// con su `/compact` delante, no cabía; 16.000 siguen siendo 32 KB como mucho.
const TOPE_TEXTO: usize = 16_000;
/// Un adjunto llega a TROZOS, cada uno una petición normal con su clave, sus
/// 64 KB y sus diez segundos: así subir una foto no obliga a aflojar ningún
/// tope de arriba. 45.000 bytes son 60.000 en base64, y caben con su JSON.
const TROZO_ADJUNTO: usize = 45_000;
const TOPE_ADJUNTO: usize = 25 * 1024 * 1024;
const SUBIDAS_A_LA_VEZ: usize = 4;
/// Una subida a medias (el móvil se quedó sin cobertura) se tira a los diez minutos.
const VIDA_SUBIDA: Duration = Duration::from_secs(10 * 60);
const VIDA_CODIGO: Duration = Duration::from_secs(10 * 60);
const INTENTOS: u8 = 5;
/// Lo que se espera a la ventana. Contestar el estado es leer un fichero, y
/// empezar un envío es solo apuntarlo: si pasa de aquí, la ventana está mal.
const ESPERA_VENTANA: Duration = Duration::from_secs(20);
const LECTURA: Duration = Duration::from_secs(15);
/// Para leer la petición ENTERA, no cada trozo: con el plazo solo por lectura,
/// quien mandara un byte cada catorce segundos retenía un hilo durante días.
const PLAZO_PETICION: Duration = Duration::from_secs(10);
/// Conexiones a la vez. Un móvil pregunta de una en una; muchas más es alguien
/// abriendo hilos para tumbar la app que lleva tus terminales.
const TOPE_CONEXIONES: usize = 32;
/// Cada cuánto se apunta en disco que un móvil se ha visto: con el sondeo cada
/// pocos segundos, apuntarlo siempre sería escribir el fichero sin parar.
const APUNTAR_VISTO: u64 = 60;

static PAGINA: &str = include_str!("movil.html");

/// La página en el idioma de la app: lo lleva en `<html lang>`, que es lo que
/// lee su diccionario al cargar (el idioma del teléfono no cuenta).
fn pagina_en(ingles: bool) -> String {
    if ingles {
        PAGINA.replacen("<html lang=\"es\">", "<html lang=\"en\">", 1)
    } else {
        PAGINA.to_string()
    }
}

const ICONO: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="22" fill="#0d1a33"/><path d="M48 18l7.5 17.5L73 43l-17.5 7.5L48 68l-7.5-17.5L23 43l17.5-7.5z" fill="#4d9fff"/><path d="M71 60l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#9cc7ff"/></svg>"##;

/// El service worker de la página: recibe el aviso cifrado (el navegador ya lo
/// descifró con su clave) y lo enseña aunque la página esté cerrada; un toque
/// abre el conserje. Solo `showNotification` y `openWindow`: nada más.
/// El micrófono de la página (`voz/voz.js`): corre en el hilo de audio del móvil.
const VOZ: &str = include_str!("voz/voz.js");
const SERVICE_WORKER: &str = r##"self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { cuerpo: e.data ? e.data.text() : "" }; }
  // Cada cosa, su aviso: con el mismo `tag` el segundo tapa al primero. Una terminal
  // se queda con lo último suyo, y lo tuyo de hoy con una sola cosa; lo demás se
  // distingue por lo que dice.
  const url = d.url || "/";
  e.waitUntil(self.registration.showNotification(d.titulo || "Adeo", {
    body: d.cuerpo || "",
    icon: "/icono.svg",
    badge: "/icono.svg",
    silent: !!d.silencio,
    tag: url.startsWith("/#tarea=") ? "tarea" : url.startsWith("/#terminal=") ? url : `${d.titulo || "Adeo"}\n${d.cuerpo || ""}`,
    renotify: true,
    data: { url: d.url || "/" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((lista) => {
    const abierta = lista.find((c) => "focus" in c);
    if (abierta) { abierta.navigate(url); return abierta.focus(); }
    return self.clients.openWindow(url);
  }));
});
"##;

/// Instalada en el móvil ya no es solo el conserje: también lleva las
/// terminales, así que se llama Adeorq y lleva su logo. El PNG es el de la web,
/// con su fondo oscuro: un iPhone pinta de negro lo transparente, y Chrome pide
/// un icono de 144 px o más para dejar instalarla.
const MANIFIESTO: &str =r##"{"name":"Adeorq","short_name":"Adeorq","start_url":"/","display":"standalone","background_color":"#0b1220","theme_color":"#0b1220","icons":[{"src":"/icono-180.png","sizes":"180x180","type":"image/png","purpose":"any"}]}"##;

static ICONO_APP: &[u8] = include_bytes!("../../web/assets/favicon-180.png");

// ─── Lo que se guarda ───────────────────────────────────────────────────────

#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
pub struct Dispositivo {
    pub nombre: String,
    /// sha256 de su clave, en hexadecimal. La clave no se guarda nunca.
    pub huella: String,
    pub creado: u64,
    #[serde(default)]
    pub visto: u64,
    /// Si pidió avisos: lo que dio su navegador al suscribirse (ver `push.rs`).
    #[serde(default)]
    pub push: Option<crate::push::Suscripcion>,
    /// Cuáles quiere y si suenan: lo elige ese móvil en sus Ajustes.
    #[serde(default)]
    pub avisos: PrefsAvisos,
    /// Emparejado «por un rato» (un PC que no es suyo): el segundo, en Unix, en
    /// que se olvida solo. Sin esto es para siempre.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hasta: Option<u64>,
}

/// Cuánto dura un aparato emparejado «por un rato» con un código sacado desde
/// otro aparato (Munir, 2026-11-13: para el PC de clase, que no es suyo).
pub const VIDA_POR_UN_RATO: u64 = 8 * 60 * 60;

/// Qué avisos quiere un móvil. Se filtra AQUÍ y no en el móvil: el navegador
/// obliga a enseñar todo aviso que llega (`userVisibleOnly`), así que uno que
/// no quiere no se le puede mandar para que lo tire él.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PrefsAvisos {
    /// Una terminal espera tu OK, o un agente te pide una decisión.
    #[serde(default = "si")]
    pub preguntas: bool,
    /// Una sesión terminó.
    #[serde(default = "si")]
    pub terminadas: bool,
    /// Un encargo programado se paró.
    #[serde(default = "si")]
    pub programados: bool,
    /// Lo tuyo de hoy, de una en una (`tareas.rs`).
    #[serde(default = "si")]
    pub tareas: bool,
    /// Que lleguen sin sonido ni vibración.
    #[serde(default)]
    pub silencio: bool,
}

fn si() -> bool {
    true
}

impl Default for PrefsAvisos {
    fn default() -> Self {
        PrefsAvisos { preguntas: true, terminadas: true, programados: true, tareas: true, silencio: false }
    }
}

impl PrefsAvisos {
    /// Si quiere los de esa clase. Lo que no la lleva (la prueba de Ajustes, un
    /// reloj del lienzo) llega siempre: lo pediste tú en ese momento.
    pub fn quiere(&self, tipo: Option<&str>) -> bool {
        match tipo {
            Some("pregunta") => self.preguntas,
            Some("termino") => self.terminadas,
            Some("programado") => self.programados,
            Some("tarea") => self.tareas,
            _ => true,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Ajustes {
    #[serde(default)]
    pub encendido: bool,
    #[serde(default)]
    pub dispositivos: Vec<Dispositivo>,
    /// La app está en inglés: la página del móvil también. Lo dice la ventana
    /// (`movil_idioma`), y se guarda para que, al volver a abrir Adeorq, la
    /// primera página que se sirva ya salga en el suyo.
    #[serde(default)]
    pub ingles: bool,
}

fn ruta_ajustes() -> Result<PathBuf, String> {
    Ok(crate::dir_datos_creado()?.join("movil.json"))
}

fn leer_ajustes() -> Ajustes {
    ruta_ajustes()
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Al lado y encima: a medias, se perderían los móviles emparejados.
fn guardar_ajustes(a: &Ajustes) -> Result<(), String> {
    let ruta = ruta_ajustes()?;
    let temporal = ruta.with_extension("json.tmp");
    std::fs::write(&temporal, serde_json::to_vec_pretty(a).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    std::fs::rename(&temporal, &ruta).map_err(|e| {
        let _ = std::fs::remove_file(&temporal);
        e.to_string()
    })
}

// ─── El emparejamiento y las claves ─────────────────────────────────────────

struct Codigo {
    valor: String,
    hasta: Instant,
    fallos: u8,
    /// El aparato que entre con él se olvida solo a las `VIDA_POR_UN_RATO`.
    por_un_rato: bool,
}

/// Quién puede entrar. Sin disco dentro, para poder probarlo: quien la usa
/// guarda los ajustes cuando algo cambia.
#[derive(Default)]
pub struct Guardia {
    pub ajustes: Ajustes,
    codigo: Option<Codigo>,
}

impl Guardia {
    pub fn con(ajustes: Ajustes) -> Self {
        Guardia { ajustes, codigo: None }
    }

    pub fn nuevo_codigo(&mut self, ahora: Instant) -> Result<String, String> {
        self.codigo_para(ahora, false)
    }

    /// Como `nuevo_codigo`, y si `por_un_rato`, el aparato que entre con él se
    /// olvida solo a las ocho horas.
    pub fn codigo_para(&mut self, ahora: Instant, por_un_rato: bool) -> Result<String, String> {
        let valor = seis_cifras()?;
        self.codigo = Some(Codigo { valor: valor.clone(), hasta: ahora + VIDA_CODIGO, fallos: 0, por_un_rato });
        Ok(valor)
    }

    /// Quita los emparejados «por un rato» a los que se les acabó, y dice cuáles.
    pub fn caducar(&mut self, cuando: u64) -> Vec<String> {
        let mut idos = Vec::new();
        self.ajustes.dispositivos.retain(|d| {
            let vale = d.hasta.is_none_or(|h| cuando < h);
            if !vale {
                idos.push(d.nombre.clone());
            }
            vale
        });
        idos
    }

    fn codigo_visible(&self, ahora: Instant) -> Option<(String, u64)> {
        let c = self.codigo.as_ref()?;
        (ahora < c.hasta).then(|| (c.valor.clone(), (c.hasta - ahora).as_secs()))
    }

    /// La clave nueva si el código vale. Cada fallo cuenta, y al quinto el
    /// código deja de valer aunque después se acierte: seis cifras no aguantan
    /// que se prueben todas.
    pub fn emparejar(&mut self, codigo: &str, nombre: &str, ahora: Instant, cuando: u64) -> Result<String, String> {
        let Some(c) = self.codigo.as_mut() else {
            return Err("No hay ningún emparejamiento abierto: pídelo en Ajustes > Móvil.".into());
        };
        if ahora >= c.hasta {
            self.codigo = None;
            return Err("El código ha caducado: pide otro en Ajustes > Móvil.".into());
        }
        if !iguales(codigo.trim().as_bytes(), c.valor.as_bytes()) {
            c.fallos += 1;
            if c.fallos >= INTENTOS {
                self.codigo = None;
                return Err("Demasiados intentos: pide otro código en Ajustes > Móvil.".into());
            }
            return Err("Ese código no es.".into());
        }
        let por_un_rato = c.por_un_rato;
        self.codigo = None;
        let clave = clave_nueva()?;
        self.ajustes.dispositivos.push(Dispositivo {
            nombre: limpiar_nombre(nombre),
            huella: huella(&clave),
            creado: cuando,
            visto: cuando,
            push: None,
            avisos: PrefsAvisos::default(),
            hasta: por_un_rato.then_some(cuando + VIDA_POR_UN_RATO),
        });
        Ok(clave)
    }

    /// De quién es esta clave, y si hay que guardar que se acaba de ver.
    pub fn quien(&mut self, clave: &str, cuando: u64) -> Option<(String, bool)> {
        let h = huella(clave);
        let d = self.ajustes.dispositivos.iter_mut().find(|d| iguales(d.huella.as_bytes(), h.as_bytes()))?;
        // Una llave «por un rato» que ya pasó no abre, aunque nadie la haya quitado aún.
        if d.hasta.is_some_and(|fin| cuando >= fin) {
            return None;
        }
        let apuntar = cuando.saturating_sub(d.visto) >= APUNTAR_VISTO;
        if apuntar {
            d.visto = cuando;
        }
        Some((d.nombre.clone(), apuntar))
    }

    /// Quita un móvil por el principio de su huella, que es lo que enseña Ajustes.
    pub fn olvidar(&mut self, id: &str) -> bool {
        let antes = self.ajustes.dispositivos.len();
        self.ajustes.dispositivos.retain(|d| id.is_empty() || !d.huella.starts_with(id));
        self.ajustes.dispositivos.len() != antes
    }

    /// Guarda (o quita, con `None`) la suscripción de avisos del móvil que
    /// lleva esa clave. Devuelve si cambió algo.
    pub fn poner_push(&mut self, clave: &str, sub: Option<crate::push::Suscripcion>) -> bool {
        let h = huella(clave);
        let Some(d) = self.ajustes.dispositivos.iter_mut().find(|d| iguales(d.huella.as_bytes(), h.as_bytes())) else {
            return false;
        };
        if d.push == sub {
            return false;
        }
        d.push = sub;
        true
    }

    /// Los móviles que pidieron avisos y quieren los de esa clase, con su
    /// suscripción y si los quieren en silencio.
    pub fn suscripciones(&self, tipo: Option<&str>) -> Vec<(String, crate::push::Suscripcion, bool)> {
        self.ajustes
            .dispositivos
            .iter()
            .filter(|d| d.avisos.quiere(tipo) && d.hasta.is_none_or(|fin| crate::conserje::ahora() < fin))
            .filter_map(|d| d.push.clone().map(|s| (d.nombre.clone(), s, d.avisos.silencio)))
            .collect()
    }

    fn dispositivo_de(&mut self, clave: &str) -> Option<&mut Dispositivo> {
        let h = huella(clave);
        self.ajustes.dispositivos.iter_mut().find(|d| iguales(d.huella.as_bytes(), h.as_bytes()))
    }

    /// Qué avisos quiere el móvil que lleva esa clave.
    pub fn avisos_de(&mut self, clave: &str) -> Option<PrefsAvisos> {
        self.dispositivo_de(clave).map(|d| d.avisos.clone())
    }

    /// Guarda qué avisos quiere ese móvil. Devuelve si cambió algo.
    pub fn poner_avisos(&mut self, clave: &str, avisos: PrefsAvisos) -> bool {
        match self.dispositivo_de(clave) {
            Some(d) if d.avisos != avisos => {
                d.avisos = avisos;
                true
            }
            _ => false,
        }
    }

    /// Los emparejados como los enseñan Ajustes del PC y «Tus aparatos» de la
    /// página; `este` marca el de esa clave.
    pub fn visibles(&self, clave: Option<&str>) -> Vec<DispositivoVisible> {
        let mia = clave.map(huella);
        self.ajustes
            .dispositivos
            .iter()
            .map(|d| DispositivoVisible {
                id: d.huella.chars().take(12).collect(),
                nombre: d.nombre.clone(),
                creado: d.creado,
                visto: d.visto,
                avisos: d.push.is_some(),
                este: mia.as_ref().is_some_and(|h| iguales(d.huella.as_bytes(), h.as_bytes())),
                hasta: d.hasta,
            })
            .collect()
    }

    /// Un aparato quita a OTRO desde «Tus aparatos» (Munir, 2026-11-13: el PC de
    /// clase solo se podía quitar desde ese PC o desde el de casa). Por el id de la
    /// lista, que es el principio de la huella, y tiene que señalar a uno solo.
    /// Uno mismo se olvida por `/api/olvidarme`, que además borra su clave del
    /// navegador; por aquí se quedaría dentro con una clave que ya no vale.
    /// Devuelve el nombre del quitado, o el estado y el porqué.
    pub fn quitar_otro(&mut self, clave: &str, id: &str) -> Result<String, (u16, &'static str)> {
        if id.len() < 8 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err((400, "Ese aparato no se reconoce."));
        }
        let mia = huella(clave);
        let cuales: Vec<usize> = (0..self.ajustes.dispositivos.len())
            .filter(|&i| self.ajustes.dispositivos[i].huella.starts_with(id))
            .collect();
        let [i] = cuales[..] else {
            return Err(if cuales.is_empty() { (404, "Ese aparato ya no está emparejado.") } else { (400, "Ese aparato no se reconoce.") });
        };
        if iguales(self.ajustes.dispositivos[i].huella.as_bytes(), mia.as_bytes()) {
            return Err((400, "Para olvidar este aparato, usa el último botón de Ajustes."));
        }
        Ok(self.ajustes.dispositivos.remove(i).nombre)
    }

    /// El móvil que lleva esa clave se olvida a sí mismo, desde sus Ajustes.
    pub fn olvidar_clave(&mut self, clave: &str) -> bool {
        let h = huella(clave);
        let antes = self.ajustes.dispositivos.len();
        self.ajustes.dispositivos.retain(|d| !iguales(d.huella.as_bytes(), h.as_bytes()));
        self.ajustes.dispositivos.len() != antes
    }

    /// El servicio de push dijo que esa suscripción ya no existe.
    pub fn caduco_push(&mut self, endpoint: &str) -> bool {
        let mut cambio = false;
        for d in self.ajustes.dispositivos.iter_mut() {
            if d.push.as_ref().is_some_and(|s| s.endpoint == endpoint) {
                d.push = None;
                cambio = true;
            }
        }
        cambio
    }
}

fn aleatorio(buf: &mut [u8]) -> Result<(), String> {
    getrandom::fill(buf).map_err(|e| format!("sin aleatoriedad del sistema: {e}"))
}

fn seis_cifras() -> Result<String, String> {
    // Por debajo de un múltiplo exacto de un millón, o unos códigos saldrían
    // más que otros.
    loop {
        let mut b = [0u8; 4];
        aleatorio(&mut b)?;
        let n = u32::from_le_bytes(b);
        if n < 4_294_000_000 {
            return Ok(format!("{:06}", n % 1_000_000));
        }
    }
}

fn clave_nueva() -> Result<String, String> {
    let mut b = [0u8; 32];
    aleatorio(&mut b)?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b))
}

fn huella(clave: &str) -> String {
    format!("{:x}", Sha256::digest(clave.as_bytes()))
}

/// El pase de un vídeo de «Para ver» para el aparato de esa huella. Un
/// `<video>` no sabe mandar la clave en `Authorization`, y Chrome en Android
/// pide el vídeo a trozos desde su propia dirección: esa dirección lleva este
/// pase. Sale de la huella de la clave, que nunca viaja, y del id; vale solo
/// para ese vídeo, y solo mientras el aparato siga emparejado y el vídeo
/// compartido. Lo da la lista (`/api/compartidos`), que ya pide la clave.
fn pase_de_video(huella_del_aparato: &str, id: &str) -> String {
    let h = Sha256::digest(format!("adeorq-video\n{huella_del_aparato}\n{id}").as_bytes());
    h.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

/// Un vídeo compartido, entero o a trozos (`compartidos::video`), para el
/// `<video>` de «Para ver», que entra con su pase y no con la clave.
fn video_compartido(p: &Peticion, guardia: &Mutex<Guardia>, casa: &dyn Casa, reloj: (Instant, u64)) -> Respuesta {
    use crate::compartidos::Video;
    let id = p.consulta.get("id").map(String::as_str).unwrap_or("");
    let pase = p.consulta.get("pase").map(String::as_str).unwrap_or("");
    let vale = guardia.lock().unwrap().ajustes.dispositivos.iter().any(|d| {
        !d.hasta.is_some_and(|fin| reloj.1 >= fin) && iguales(pase_de_video(&d.huella, id).as_bytes(), pase.as_bytes())
    });
    if !vale {
        return Respuesta::error(401, "Ese enlace del vídeo ya no vale: ábrelo otra vez desde «Para ver».");
    }
    let Some(c) = casa.compartidos().ok().and_then(|dir| crate::compartidos::buscar(&dir, id, reloj.1.saturating_mul(1000))) else {
        return Respuesta::error(404, "Eso ya no está compartido.");
    };
    match crate::compartidos::video(&c, &casa.raices_compartibles(), p.cabeceras.get("range").map(String::as_str)) {
        Ok(Video::Entero { tipo, bytes }) => Respuesta { estado: 200, tipo, cuerpo: bytes, rango: None },
        Ok(Video::Parte { tipo, desde, total, bytes }) => {
            let hasta = desde + bytes.len() as u64 - 1;
            Respuesta { estado: 206, tipo, cuerpo: bytes, rango: Some(format!("bytes {desde}-{hasta}/{total}")) }
        }
        Ok(Video::Fuera { total }) => Respuesta { rango: Some(format!("bytes */{total}")), ..Respuesta::error(416, "Ese trozo no está en el vídeo.") },
        Err(e) => Respuesta::error(409, &e),
    }
}

/// Comparar sin cortar al primer byte distinto, para que el tiempo no cuente
/// cuánto se acertó.
fn iguales(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn limpiar_nombre(n: &str) -> String {
    let s: String = n.chars().filter(|c| !c.is_control()).take(40).collect();
    let s = s.trim();
    if s.is_empty() { "Aparato".into() } else { s.into() }
}

// ─── HTTP, lo justo ─────────────────────────────────────────────────────────

#[derive(Debug, Default)]
pub struct Peticion {
    pub metodo: String,
    pub ruta: String,
    pub consulta: HashMap<String, String>,
    /// Con el nombre en minúsculas.
    pub cabeceras: HashMap<String, String>,
    pub cuerpo: Vec<u8>,
}

fn buscar(pajar: &[u8], aguja: &[u8]) -> Option<usize> {
    pajar.windows(aguja.len()).position(|w| w == aguja)
}

/// `%20` y compañía; `+` es espacio solo en la consulta.
fn descodificar(s: &str, mas_es_espacio: bool) -> String {
    let b = s.as_bytes();
    let mut fuera = Vec::with_capacity(b.len());
    let mut i = 0;
    // Los dos dígitos se leen como bytes: cortar el texto por posición partiría
    // una letra con tilde que viniera detrás del `%`, y eso es un pánico.
    let hex = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
    while i < b.len() {
        match b[i] {
            b'%' if i + 2 < b.len() => match (hex(b[i + 1]), hex(b[i + 2])) {
                (Some(a), Some(z)) => {
                    fuera.push(a * 16 + z);
                    i += 3;
                    continue;
                }
                _ => fuera.push(b'%'),
            },
            b'+' if mas_es_espacio => fuera.push(b' '),
            c => fuera.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&fuera).into_owned()
}

fn consulta_de(q: &str) -> HashMap<String, String> {
    q.split('&')
        .filter(|p| !p.is_empty())
        .map(|p| match p.split_once('=') {
            Some((k, v)) => (descodificar(k, true), descodificar(v, true)),
            None => (descodificar(p, true), String::new()),
        })
        .collect()
}

pub fn leer_peticion(r: &mut impl Read) -> Result<Peticion, (u16, &'static str)> {
    let mut buf = Vec::with_capacity(2048);
    let mut trozo = [0u8; 4096];
    let fin = loop {
        if let Some(p) = buscar(&buf, b"\r\n\r\n") {
            break p;
        }
        if buf.len() > TOPE_CABECERAS {
            return Err((431, "cabeceras demasiado largas"));
        }
        let n = r.read(&mut trozo).map_err(|_| (408, "no ha llegado la petición entera"))?;
        if n == 0 {
            return Err((400, "petición cortada"));
        }
        buf.extend_from_slice(&trozo[..n]);
    };
    let cabeza = std::str::from_utf8(&buf[..fin]).map_err(|_| (400, "cabeceras que no son texto"))?;
    let mut lineas = cabeza.split("\r\n");
    let mut primera = lineas.next().unwrap_or("").split(' ');
    let metodo = primera.next().unwrap_or("").to_string();
    let destino = primera.next().unwrap_or("");
    if metodo.is_empty() || !destino.starts_with('/') {
        return Err((400, "petición mal formada"));
    }
    let (ruta, consulta) = destino.split_once('?').unwrap_or((destino, ""));
    let mut cabeceras = HashMap::new();
    for l in lineas {
        if let Some((k, v)) = l.split_once(':') {
            cabeceras.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    if cabeceras.contains_key("transfer-encoding") {
        return Err((411, "hace falta Content-Length"));
    }
    let largo = match cabeceras.get("content-length") {
        Some(v) => v.parse::<usize>().map_err(|_| (400, "Content-Length raro"))?,
        None => 0,
    };
    if largo > TOPE_CUERPO {
        return Err((413, "demasiado grande"));
    }
    let mut cuerpo = buf[fin + 4..].to_vec();
    while cuerpo.len() < largo {
        let n = r.read(&mut trozo).map_err(|_| (408, "no ha llegado el cuerpo entero"))?;
        if n == 0 {
            return Err((400, "cuerpo cortado"));
        }
        cuerpo.extend_from_slice(&trozo[..n]);
    }
    cuerpo.truncate(largo);
    Ok(Peticion {
        metodo,
        ruta: descodificar(ruta, false),
        consulta: consulta_de(consulta),
        cabeceras,
        cuerpo,
    })
}

#[derive(Debug)]
pub struct Respuesta {
    pub estado: u16,
    pub tipo: &'static str,
    pub cuerpo: Vec<u8>,
    /// El `Content-Range` de un trozo de vídeo (206) o de un rango que no está (416).
    pub rango: Option<String>,
}

impl Respuesta {
    fn json(estado: u16, v: Value) -> Self {
        Respuesta { estado, tipo: "application/json; charset=utf-8", cuerpo: v.to_string().into_bytes(), rango: None }
    }
    fn error(estado: u16, mensaje: &str) -> Self {
        Self::json(estado, json!({ "error": mensaje }))
    }
    fn texto(tipo: &'static str, cuerpo: &str) -> Self {
        Respuesta { estado: 200, tipo, cuerpo: cuerpo.as_bytes().to_vec(), rango: None }
    }
}

/// Una huella corta de un JSON (FNV-1a de 64 bits): no protege nada, solo dice
/// si dos respuestas son la misma sin mandar la segunda.
/// Qué cara de la conversación se está subiendo.
#[derive(Clone, Copy)]
pub enum LoDeAntes {
    Chat,
    Pantalla,
}

/// Lo que se manda de una conversación que se vigila cada 3 s, a menudo con datos
/// móviles: nada si la firma (`si`) es la misma; y si el móvil ya tiene hasta `tras`
/// (el byte en que empieza lo último suyo), solo de ahí en adelante, que es lo único
/// que puede haber cambiado. Entera pesaba 170 KB en cada paso del agente
/// (2027-01-01); así, lo que dura el último turno.
fn lo_que_cambia(v: Value, campo: &str, sitio: &str, consulta: &HashMap<String, String>) -> Value {
    let firma = firma_de(&v);
    if consulta.get("si") == Some(&firma) {
        return json!({ "firma": firma, "igual": true });
    }
    let tras = consulta.get("tras").and_then(|t| t.parse::<u64>().ok()).filter(|t| *t > 0);
    if let (Some(tras), Some(lista)) = (tras, v.as_array()) {
        if let Some(i) = lista.iter().position(|x| x[sitio].as_u64() == Some(tras)) {
            return json!({ "firma": firma, "tras": tras, campo: &lista[i..] });
        }
    }
    json!({ "firma": firma, campo: v })
}

fn firma_de(v: &Value) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in v.to_string().bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

fn razon(estado: u16) -> &'static str {
    match estado {
        200 => "OK",
        202 => "Accepted",
        206 => "Partial Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        408 => "Request Timeout",
        409 => "Conflict",
        411 => "Length Required",
        413 => "Payload Too Large",
        416 => "Range Not Satisfiable",
        421 => "Misdirected Request",
        431 => "Request Header Fields Too Large",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        _ => "Error",
    }
}

/// La única página que puede llevar dentro la del móvil: el panel personal de
/// Munir, que desde el 2026-10-08 tiene un apartado «Conexión remota a Adeorq»
/// (lo eligió él frente a una tarjeta con un enlace). Una sola dirección, y
/// exacta: cualquier otra que la metiera en un marco podría tapar sus botones
/// con los de encima y hacerle pulsar lo que no ve.
pub const PANEL_DE_MUNIR: &str = "https://munito-panel.pages.dev";

pub(crate) fn escribir(w: &mut impl Write, r: &Respuesta) -> std::io::Result<()> {
    let mut cabeza = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\
         Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n",
        r.estado,
        razon(r.estado),
        r.tipo,
        r.cuerpo.len()
    );
    // Un vídeo dice que se le puede pedir a trozos, y cada trozo, cuál es.
    if r.tipo.starts_with("video/") || r.rango.is_some() {
        cabeza.push_str("Accept-Ranges: bytes\r\n");
    }
    if let Some(rango) = &r.rango {
        cabeza.push_str(&format!("Content-Range: {rango}\r\n"));
    }
    if r.tipo.starts_with("text/html") {
        // Todo lo de la página va dentro de ella; fuera no se carga nada. Y en
        // un marco, solo dentro del panel (`X-Frame-Options` no sabe decir «solo
        // esta», así que la página va sin él y con `frame-ancestors`).
        // `media-src`: sin él, un `<video>` cae en `default-src 'self'`, y la
        // página que un agente comparte se pinta con `srcdoc`, que hereda esta
        // política: su `<video src="data:…">` o `blob:` no sonaba ni se veía
        // (Munir, 2026-12-07: «que no se vea el vídeo en mi móvil»).
        cabeza.push_str(&format!(
            "Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; \
             style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; \
             connect-src 'self'; frame-ancestors 'self' {PANEL_DE_MUNIR}; base-uri 'none'; form-action 'none'\r\n",
        ));
    } else {
        cabeza.push_str("X-Frame-Options: DENY\r\n");
    }
    cabeza.push_str("\r\n");
    w.write_all(cabeza.as_bytes())?;
    w.write_all(&r.cuerpo)?;
    w.flush()
}

/// Este PC o un nombre de Tailscale, con o sin puerto. Lo demás es alguien
/// apuntando un dominio suyo a 127.0.0.1.
pub fn host_valido(host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    let sin_puerto = h.rsplit_once(':').map(|(a, p)| if p.chars().all(|c| c.is_ascii_digit()) { a } else { h.as_str() }).unwrap_or(&h);
    sin_puerto == "127.0.0.1"
        || sin_puerto == "localhost"
        || (sin_puerto.ends_with(".ts.net") && sin_puerto.len() > ".ts.net".len() && !sin_puerto.contains('/'))
}

/// Si el navegador dice de dónde viene la petición, tiene que ser de aquí.
pub fn origen_valido(origen: &str, host: &str) -> bool {
    let sin_esquema = origen.split_once("://").map(|(_, r)| r).unwrap_or("");
    !sin_esquema.is_empty() && sin_esquema.eq_ignore_ascii_case(host.trim())
}

/// Lo mismo que acepta `conserje.rs` para el nombre de su fichero.
fn id_valido(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

// ─── Los adjuntos ───────────────────────────────────────────────────────────
// Munir, 2026-10-08: «haz que también se puedan adjuntar archivos, imágenes».
// Van a la carpeta de las capturas pegadas en el PC (`pastes`), así que las
// imágenes salen también en la galería del lienzo, y a la terminal o al
// conserje les llega la RUTA, que es lo que lee Claude Code.

struct Subida {
    id: String,
    nombre: String,
    siguiente: u32,
    total: u32,
    bytes: usize,
    desde: Instant,
}
static SUBIDAS: Mutex<Vec<Subida>> = Mutex::new(Vec::new());

/// El nombre que dio el móvil, sin nada que no sea letra, cifra, punto o raya:
/// nada de rutas, ni de nombres que empiecen por punto.
fn nombre_de_adjunto(nombre: &str) -> String {
    let limpio: String = nombre
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .collect();
    let limpio = limpio.trim_start_matches(['.', '_']);
    // Largo, se recorta por delante y se conserva la extensión.
    let (base, ext) = match limpio.rsplit_once('.') {
        Some((b, e)) if !b.is_empty() && e.len() <= 8 => (b, Some(e)),
        _ => (limpio, None),
    };
    let base: String = base.chars().take(48).collect();
    match (base.is_empty(), ext) {
        (true, _) => "adjunto".into(),
        (false, Some(e)) => format!("{base}.{e}"),
        (false, None) => base,
    }
}

/// Un trozo más de un adjunto. Con el último, el archivo pasa a su sitio y se
/// devuelve su ruta. Los trozos van en orden: uno fuera de sitio es un móvil
/// que reintenta mal, y se le dice en vez de coser un archivo roto.
pub fn guardar_trozo(
    dir: &std::path::Path,
    id: &str,
    nombre: &str,
    parte: u32,
    total: u32,
    datos: &[u8],
    ahora: Instant,
) -> Result<Option<PathBuf>, String> {
    if !id_valido(id) || total == 0 || parte >= total || datos.is_empty() || datos.len() > TROZO_ADJUNTO {
        return Err("Ese trozo no tiene forma.".into());
    }
    let subiendo = dir.join(".subiendo");
    std::fs::create_dir_all(&subiendo).map_err(|e| e.to_string())?;
    let temporal = subiendo.join(id);
    let mut subidas = SUBIDAS.lock().unwrap_or_else(|e| e.into_inner());
    subidas.retain(|s| {
        let viva = ahora.saturating_duration_since(s.desde) < VIDA_SUBIDA;
        if !viva {
            let _ = std::fs::remove_file(subiendo.join(&s.id));
        }
        viva
    });
    if parte == 0 {
        subidas.retain(|s| s.id != id);
        if subidas.len() >= SUBIDAS_A_LA_VEZ {
            return Err("Hay demasiadas subidas a la vez; espera a que acabe una.".into());
        }
        std::fs::write(&temporal, b"").map_err(|e| e.to_string())?;
        subidas.push(Subida { id: id.into(), nombre: nombre_de_adjunto(nombre), siguiente: 0, total, bytes: 0, desde: ahora });
    }
    let Some(i) = subidas.iter().position(|s| s.id == id) else {
        return Err("Esa subida ya no está: vuelve a adjuntarlo.".into());
    };
    if parte != subidas[i].siguiente || total != subidas[i].total {
        return Err("Ese trozo no toca ahora: vuelve a adjuntarlo.".into());
    }
    if subidas[i].bytes + datos.len() > TOPE_ADJUNTO {
        subidas.remove(i);
        let _ = std::fs::remove_file(&temporal);
        return Err("Pesa demasiado: como mucho 25 MB.".into());
    }
    let mut f = std::fs::OpenOptions::new().append(true).open(&temporal).map_err(|e| e.to_string())?;
    f.write_all(datos).map_err(|e| e.to_string())?;
    subidas[i].siguiente += 1;
    subidas[i].bytes += datos.len();
    if subidas[i].siguiente < subidas[i].total {
        return Ok(None);
    }
    let hecha = subidas.remove(i);
    drop(f);
    let sello = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let destino = dir.join(format!("movil-{sello}-{}", hecha.nombre));
    std::fs::rename(&temporal, &destino).map_err(|e| e.to_string())?;
    Ok(Some(destino))
}

// ─── Lo que se atiende ──────────────────────────────────────────────────────

/// Las teclas sueltas que se pueden mandar a una terminal desde el móvil
/// (decisión E3). Las mismas que `TECLAS` en `src/lib/movil.ts`, que es quien
/// pone los bytes. La flecha derecha es el «Listo» de una pregunta de elegir
/// varias: en Claude Code el número solo marca la casilla, y esa flecha lleva
/// al repaso que la envía (medido con la v2.1.302, 2026-10-17).
pub const TECLAS_DEL_MOVIL: &[&str] = &["esc", "shift+tab", "right"];
/// La marca de lo que se escribe desde el móvil. Munir, 2026-11-10, ya en el
/// PC y harto de que una terminal le siguiera hablando como si estuviera en
/// clase: «¿Y Adeorq no sabes si te escribo desde el móvil o el pc?». Lo que se
/// teclea en el PC va directo al xterm y no se puede marcar, así que la regla
/// es esta: con la marca viene del móvil, sin ella del PC. La explican las
/// instrucciones del MCP (`instrucciones` en mcp.rs) a cada agente conectado.
pub const MARCA_DEL_MOVIL: &str = "[móvil] ";

/// Un mensaje que sale del móvil hacia una terminal o hacia Adeo, con la marca
/// delante. Las respuestas a un menú no pasan por aquí (las teclas van por
/// `/api/terminal/tecla` y los números y «la tuya» de un menú llevan `menu`):
/// con la marca, un número dejaría de elegir. Tampoco la llevan una orden de
/// barra (`/compact …`) o de consola (`!…`), que dejarían de serlo, ni lo que
/// ya la trae (un reintento manda lo mismo otra vez).
pub fn con_marca_del_movil(texto: &str) -> String {
    let t = texto.trim_start();
    if t.is_empty() || t.starts_with(['/', '!']) || t.starts_with(MARCA_DEL_MOVIL.trim_end()) {
        return texto.to_string();
    }
    format!("{MARCA_DEL_MOVIL}{texto}")
}

/// Los modelos que el móvil puede pedirle a una terminal: los nombres de la
/// casa, que la ventana traduce al programa de cada una.
pub const MODELOS_DEL_MOVIL: &[&str] = &["haiku", "sonnet", "opus", "fable"];
/// Y los esfuerzos (`ESFUERZOS` en router.ts): lo que se le teclea es `/effort <esto>`.
pub const ESFUERZOS_DEL_MOVIL: &[&str] = &["low", "medium", "high", "xhigh", "max"];

/// Los números de panel vuelven a empezar en cada arranque de Adeorq, así que
/// el móvil dice en qué arranque vio la terminal a la que habla: lo trae la
/// lista (`/api/terminales`) y el aviso que la abre (`sellar_aviso`). Sin esto,
/// un aviso de anoche o una página que siguió abierta mientras Adeorq se
/// actualizaba leían y escribían en el «panel 3» de hoy, que es otra terminal.
fn mismo_arranque(visto: Option<u64>, casa: &dyn Casa) -> Result<(), Respuesta> {
    match visto {
        None => Err(Respuesta::error(409, "Esta página es de antes de actualizar Adeorq: recárgala.")),
        Some(a) if a != casa.arranque() => {
            Err(Respuesta::error(410, "Esa terminal era de antes de reiniciar Adeorq: ese número ya es de otra o de ninguna."))
        }
        Some(_) => Ok(()),
    }
}

/// Un aviso que abre una terminal (`/#terminal=<panel>`) se manda con el
/// arranque detrás (`/#terminal=<panel>@<arranque>`), para que la página del
/// móvil sepa de cuál era aunque se toque al día siguiente. Se sella aquí, el
/// único sitio por donde salen, y no en cada campana de la ventana.
fn sellar_aviso(url: &str, arranque: u64) -> String {
    match url.strip_prefix("/#terminal=") {
        Some(panel) if !panel.is_empty() && panel.bytes().all(|b| b.is_ascii_digit()) => format!("{url}@{arranque}"),
        _ => url.to_string(),
    }
}

/// Lo que el servidor necesita de la casa. Con una casa de mentira se prueba
/// entero sin abrir la app.
pub trait Casa {
    fn lista(&self) -> Value;
    fn leer(&self, id: &str) -> Result<Value, String>;
    /// Pedirle algo a la ventana y esperar su respuesta.
    fn ventana(&self, clase: &str, datos: Value) -> Result<Value, String>;
    fn mejorar(&self, texto: &str) -> Result<String, String>;
    fn router(&self, id: &str, encendido: bool) -> Result<(), String>;
    /// Borrar una conversación con el conserje (mantenerla pulsada en el móvil).
    fn olvidar(&self, id: &str) -> Result<(), String>;
    /// Los encargos programados, tal como los ve la Agenda (`programados.rs`).
    fn programados(&self) -> Result<Value, String>;
    /// Con qué modelo piensa el conserje en esa conversación.
    fn cerebro(&self, id: &str, cerebro: &str) -> Result<(), String>;
    /// El modelo de las sesiones con el router apagado.
    fn fijo(&self, id: &str, modelo: &str) -> Result<(), String>;
    /// Con qué programa piensa el conserje en esa conversación.
    fn pensador(&self, id: &str, pensador: &str) -> Result<(), String>;
    /// Con qué programa se abren sus sesiones; vacío es el router.
    fn programa(&self, id: &str, programa: &str) -> Result<(), String>;
    /// Los programas con los que puede pensar, con sus tres escalones.
    fn pensadores(&self) -> Value;
    fn parar(&self, id: &str);
    fn sesion(&self, cwd: &str, sesion: &str) -> Result<Value, String>;
    /// Dónde se guardan los adjuntos que llegan del móvil.
    fn adjuntos(&self) -> Result<PathBuf, String>;
    /// Dónde viven las decisiones que piden los agentes (`decisiones.rs`).
    fn decisiones(&self) -> Result<PathBuf, String>;
    /// El arranque de Adeorq: los números de panel solo valen dentro de uno.
    fn arranque(&self) -> u64;
    /// Los paneles con terminal ahora mismo: una decisión cuya terminal se
    /// cerró ya no la espera nadie (`decisiones::vigencia`).
    fn paneles_abiertos(&self) -> Vec<u32> {
        Vec::new()
    }
    /// Que la pestaña «Decisiones» de la app se entere de que una cambió.
    fn decisiones_cambian(&self) {}
    /// Lo que el escudo tiene esperando su PIN (`escudo.rs`). Desde el móvil se
    /// ve y se dice que no; el sí lo firma Windows Hello, que está en el PC.
    fn escudo_pendientes(&self) -> Value {
        json!([])
    }
    fn escudo_no(&self, _id: u64) -> Result<(), String> {
        Err("Eso ya no está esperando.".into())
    }
    /// Una cosa de tu lista (`tareas.rs`), y contestarla o darla por hecha.
    fn tarea(&self, _clave: &str) -> Result<Option<Value>, String> {
        Ok(None)
    }
    fn tarea_contestar(&self, _clave: &str, _sel: &[u64], _texto: &str) -> Result<(), String> {
        Err("Aquí no hay ninguna lista apuntada.".into())
    }
    /// Un aparato emparejado sacó un código para emparejar otro: queda en el
    /// rastro QUIÉN lo pidió (nunca el código) y Ajustes > Móvil lo enseña.
    fn codigo_pedido(&self, _por: &str) {}
    /// Un aparato salió de la lista sin pasar por Ajustes del PC (otro lo quitó
    /// desde su página): la línea va al rastro y Ajustes > Móvil se pone al día.
    fn aparatos_cambian(&self, _linea: &str) {}
    /// El modo dormir de este PC (`dormir.rs`): cómo está, y ponerlo o quitarlo.
    fn dormir(&self) -> crate::dormir::Estado {
        crate::dormir::Estado::default()
    }
    fn dormir_poner(&self, _si: bool) -> Result<crate::dormir::Hecho, String> {
        Err("El modo dormir es solo de Windows por ahora.".into())
    }
    /// La foto (o el vídeo) que el PC lleva detrás de las terminales.
    fn fondo(&self) -> Option<PathBuf> {
        None
    }
    /// Lo que los agentes le enseñan en el móvil (`compartidos.rs`): dónde se
    /// guarda, de qué carpetas puede salir y cómo se captura una web. Sin
    /// esto no se comparte nada.
    fn compartidos(&self) -> Result<PathBuf, String> {
        Err("Aquí no se comparte nada.".into())
    }
    fn raices_compartibles(&self) -> Vec<PathBuf> {
        Vec::new()
    }
    fn capturar_web(&self, _puerto: u16, _camino: &str) -> Result<Vec<u8>, String> {
        Err("Aquí no se capturan webs.".into())
    }
    /// La foto de una cosa de «Para ver», recién hecha (`compartidos_foto.rs`).
    fn fabricar_foto(&self, _c: &crate::compartidos::Compartido) -> Result<Vec<u8>, String> {
        Err("Aquí no se hacen fotos.".into())
    }
    /// Un pase de un solo uso para abrir en vivo esa web compartida, y la
    /// dirección por la que entra (`vivo.rs`). `quien` dice de qué aparato es.
    fn vivo_pase(&self, _c: &crate::compartidos::Compartido, _quien: &str, _host: &str) -> Result<String, String> {
        Err("Aquí no hay webs en vivo.".into())
    }
    /// El historial de una sesión en orden, para la Pantalla (`historia.rs`).
    /// Lo de antes de un turno (`/api/sesion` con `antes`) o de una pieza
    /// (`/api/historia`), para subir por la conversación sin que se acabe.
    fn lo_de_antes(&self, _cual: LoDeAntes, _cwd: &str, _sesion: &str, _antes: u64) -> Result<Value, String> {
        Err("No hay nada de antes.".into())
    }
    fn historia(&self, _cwd: &str, _sesion: &str) -> Result<Value, String> {
        Err("Aquí no hay historial.".into())
    }
    /// Con qué se entiende lo que se dice (`voz.rs`), bajar el modelo, irlo
    /// cargando mientras se habla, y pasar un dictado a texto.
    fn voz(&self) -> Value {
        json!({ "lista": false })
    }
    fn voz_bajar(&self) {}
    fn voz_despierta(&self) {}
    fn voz_a_texto(&self, _muestras: &[i16]) -> Result<String, String> {
        Err("Se ha perdido un trozo del audio: vuelve a grabarlo.".into())
    }
    /// La carpeta madre de los proyectos: el móvil agrupa por lo que cuelga de ella.
    fn raiz(&self) -> Option<PathBuf> {
        None
    }
    /// Cuándo escribió por última vez esa sesión en su transcript, en ms.
    fn actividad(&self, _cwd: &str, _sesion: &str) -> Option<u64> {
        None
    }
}

/// El tipo de una foto por su extensión; un vídeo no tiene (`None`).
fn tipo_de_imagen(p: &std::path::Path) -> Option<&'static str> {
    let ext = p.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        _ => return None,
    })
}

/// Lo que el móvil necesita saber de la foto del PC sin bajarla: si es un
/// vídeo, y una versión que cambia cuando cambia la foto, para no bajarla
/// cada vez que se abre la página.
fn foto_del_pc(p: &std::path::Path) -> Value {
    let meta = std::fs::metadata(p).ok();
    let cuando = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let largo = meta.map(|m| m.len()).unwrap_or(0);
    json!({ "video": tipo_de_imagen(p).is_none(), "version": format!("{cuando}-{largo}") })
}

pub fn atender(
    p: &Peticion,
    guardia: &Mutex<Guardia>,
    casa: &dyn Casa,
    persistir: &dyn Fn(&Ajustes),
    reloj: (Instant, u64),
) -> Respuesta {
    let host = p.cabeceras.get("host").map(String::as_str).unwrap_or("");
    if !host_valido(host) {
        return Respuesta::error(421, "Esta dirección no es de este PC.");
    }
    if let Some(o) = p.cabeceras.get("origin") {
        if !origen_valido(o, host) {
            return Respuesta::error(403, "Esa página no es la de Adeo.");
        }
    }

    match (p.metodo.as_str(), p.ruta.as_str()) {
        ("GET", "/") | ("GET", "/index.html") => {
            let ingles = guardia.lock().unwrap().ajustes.ingles;
            return Respuesta::texto("text/html; charset=utf-8", &pagina_en(ingles));
        }
        ("GET", "/manifest.webmanifest") => return Respuesta::texto("application/manifest+json", MANIFIESTO),
        ("GET", "/icono.svg") => return Respuesta::texto("image/svg+xml", ICONO),
        ("GET", "/icono-180.png") => return Respuesta { estado: 200, tipo: "image/png", cuerpo: ICONO_APP.to_vec(), rango: None },
        ("GET", "/voz.js") => return Respuesta::texto("application/javascript; charset=utf-8", VOZ),
        ("GET", "/sw.js") => return Respuesta::texto("application/javascript; charset=utf-8", SERVICE_WORKER),
        // Un vídeo de «Para ver», a trozos: lo pide el `<video>` con su pase, no con la clave.
        ("GET", "/api/compartido/video") => return video_compartido(p, guardia, casa, reloj),
        ("POST", "/api/emparejar") => {
            let v: Value = serde_json::from_slice(&p.cuerpo).unwrap_or(Value::Null);
            let codigo = v["codigo"].as_str().unwrap_or("");
            let nombre = v["nombre"].as_str().unwrap_or("");
            let mut g = guardia.lock().unwrap();
            return match g.emparejar(codigo, nombre, reloj.0, reloj.1) {
                Ok(clave) => {
                    persistir(&g.ajustes);
                    Respuesta::json(200, json!({ "clave": clave, "nombre": limpiar_nombre(nombre) }))
                }
                Err(e) => Respuesta::error(403, &e),
            };
        }
        _ => {}
    }

    if !p.ruta.starts_with("/api/") {
        return Respuesta::error(404, "Aquí no hay nada.");
    }

    // A partir de aquí, solo un móvil emparejado.
    let clave = p
        .cabeceras
        .get("authorization")
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("")
        .trim();
    // Antes de mirar la clave, fuera los «por un rato» a los que se les acabó: su
    // llave da 401 y salen de la lista, también la de quien pregunta.
    let (idos, quien) = {
        let mut g = guardia.lock().unwrap();
        let idos = g.caducar(reloj.1);
        let quien = g.quien(clave, reloj.1);
        if !idos.is_empty() || quien.as_ref().is_some_and(|(_, apuntar)| *apuntar) {
            persistir(&g.ajustes);
        }
        (idos, quien)
    };
    for n in &idos {
        casa.aparatos_cambian(&format!("Móvil: «{n}» se olvidó solo: era por un rato"));
    }
    let Some((nombre, _)) = quien else {
        return Respuesta::error(401, "Este aparato no está emparejado.");
    };

    let cuerpo: Value = serde_json::from_slice(&p.cuerpo).unwrap_or(Value::Null);
    let id_de = |v: Option<&str>| -> Result<String, Respuesta> {
        let id = v.unwrap_or("");
        if id_valido(id) { Ok(id.to_string()) } else { Err(Respuesta::error(400, "Esa conversación no existe.")) }
    };

    match (p.metodo.as_str(), p.ruta.as_str()) {
        ("GET", "/api/yo") => {
            let avisos = guardia.lock().unwrap().avisos_de(clave).unwrap_or_default();
            // La versión va para el enlace de «Informar de un problema» de la página
            // (política 11.16 de la Microsoft Store): el informe tiene que decir de
            // qué Adeorq habla, y la página la sirve este mismo programa.
            Respuesta::json(200, json!({ "nombre": nombre, "avisos": avisos, "version": env!("CARGO_PKG_VERSION") }))
        }
        // Emparejar otro aparato sin ir al PC (Munir, 2026-11-13, desde clase):
        // el mismo código que el botón de Ajustes, que sustituye al que hubiera.
        // Quien lo pide ya escribe en las terminales, así que no gana poder.
        // Sin `"siempre": true`, «por un rato»: el aparato que entre con él se
        // olvida solo a las ocho horas (es para un PC que no es suyo).
        ("POST", "/api/emparejar/codigo") => {
            let por_un_rato = cuerpo["siempre"].as_bool() != Some(true);
            let valor = {
                let mut g = guardia.lock().unwrap();
                if !g.ajustes.encendido {
                    return Respuesta::error(409, "Adeo en el móvil está apagado en el PC.");
                }
                match g.codigo_para(reloj.0, por_un_rato) {
                    Ok(v) => v,
                    Err(e) => return Respuesta::error(500, &e),
                }
            };
            casa.codigo_pedido(&nombre);
            Respuesta::json(200, json!({ "valor": valor, "quedan": VIDA_CODIGO.as_secs(), "por_un_rato": por_un_rato }))
        }
        // Lo que el móvil elige en sus Ajustes y tiene que saber el PC: qué
        // avisos le manda, y olvidarse de él.
        ("POST", "/api/avisos") => {
            let Ok(avisos) = serde_json::from_value::<PrefsAvisos>(cuerpo.clone()) else {
                return Respuesta::error(400, "Eso no son avisos.");
            };
            let mut g = guardia.lock().unwrap();
            if g.poner_avisos(clave, avisos.clone()) {
                persistir(&g.ajustes);
            }
            Respuesta::json(200, json!({ "ok": true, "avisos": avisos }))
        }
        ("POST", "/api/olvidarme") => {
            let mut g = guardia.lock().unwrap();
            if g.olvidar_clave(clave) {
                persistir(&g.ajustes);
            }
            Respuesta::json(200, json!({ "ok": true }))
        }
        // «Tus aparatos»: los emparejados, con el de esta clave marcado, y quitar
        // a otro sin ir al PC ni al aparato (Munir, 2026-11-13).
        ("GET", "/api/aparatos") => {
            let aparatos = guardia.lock().unwrap().visibles(Some(clave));
            Respuesta::json(200, json!({ "aparatos": aparatos }))
        }
        ("POST", "/api/aparatos/quitar") => {
            let id = cuerpo["id"].as_str().unwrap_or("").trim();
            let quitado = {
                let mut g = guardia.lock().unwrap();
                match g.quitar_otro(clave, id) {
                    Ok(n) => {
                        persistir(&g.ajustes);
                        n
                    }
                    Err((estado, por)) => return Respuesta::error(estado, por),
                }
            };
            casa.aparatos_cambian(&format!("Móvil: «{nombre}» quitó a «{quitado}» desde Tus aparatos"));
            let aparatos = guardia.lock().unwrap().visibles(Some(clave));
            Respuesta::json(200, json!({ "aparatos": aparatos }))
        }
        // El modo dormir (Munir, 2026-12-23: «que en Adeorq en móvil pueda poner el modo
        // dormir»). Encender o apagar y nada más: lo único que se lee es un sí o un no, y
        // lo que se contesta es lo que ha pasado en el PC, no lo que se pidió.
        ("GET", "/api/dormir") => Respuesta::json(200, json!(casa.dormir())),
        ("POST", "/api/dormir") => match cuerpo["puesto"].as_bool() {
            None => Respuesta::error(400, "Falta si se pone o se quita."),
            Some(si) => match casa.dormir_poner(si) {
                Ok(h) => Respuesta::json(200, json!(h)),
                Err(e) => Respuesta::error(502, &e),
            },
        },
        // El aspecto del PC, para que el móvil arranque igual: el acento del
        // tema y cómo se ve su foto (eso lo sabe la ventana), y si hay foto.
        ("GET", "/api/apariencia") => {
            let pc = casa.ventana("apariencia", json!({})).unwrap_or(Value::Null);
            let fondo = casa.fondo().map(|p| foto_del_pc(&p));
            Respuesta::json(200, json!({
                "acento": pc["acento"],
                "opacidad": pc["opacidad"],
                "desenfoque": pc["desenfoque"],
                "fondo": fondo,
            }))
        }
        ("GET", "/api/fondo") => match casa.fondo() {
            None => Respuesta::error(404, "Tu PC no tiene foto de fondo."),
            Some(p) => match tipo_de_imagen(&p) {
                None => Respuesta::error(415, "El fondo de tu PC es un vídeo: aquí no se pone."),
                Some(tipo) => match std::fs::read(&p) {
                    Ok(cuerpo) => Respuesta { estado: 200, tipo, cuerpo, rango: None },
                    Err(e) => Respuesta::error(500, &e.to_string()),
                },
            },
        },
        // Los avisos (`push.rs`): la clave con la que se suscribe el navegador,
        // y guardar o quitar lo que devuelve. Van atados a ESTE móvil (su clave).
        ("GET", "/api/push/clave") => match crate::push::claves_vapid() {
            Ok(c) => Respuesta::json(200, json!({ "clave": c.publica })),
            Err(e) => Respuesta::error(500, &e),
        },
        ("POST", "/api/push/suscribir") => {
            let sub = crate::push::Suscripcion {
                endpoint: cuerpo["endpoint"].as_str().unwrap_or("").trim().to_string(),
                p256dh: cuerpo["p256dh"].as_str().unwrap_or("").trim().to_string(),
                auth: cuerpo["auth"].as_str().unwrap_or("").trim().to_string(),
            };
            if !sub.endpoint.starts_with("https://") || sub.p256dh.is_empty() || sub.auth.is_empty() {
                return Respuesta::error(400, "La suscripción no está completa.");
            }
            let mut g = guardia.lock().unwrap();
            if g.poner_push(clave, Some(sub)) {
                persistir(&g.ajustes);
            }
            Respuesta::json(200, json!({ "ok": true }))
        }
        ("POST", "/api/push/olvidar") => {
            let mut g = guardia.lock().unwrap();
            if g.poner_push(clave, None) {
                persistir(&g.ajustes);
            }
            Respuesta::json(200, json!({ "ok": true }))
        }
        ("GET", "/api/lista") => Respuesta::json(200, casa.lista()),
        ("GET", "/api/conversacion") => {
            let id = match id_de(p.consulta.get("id").map(String::as_str)) {
                Ok(id) => id,
                Err(r) => return r,
            };
            match casa.leer(&id) {
                Ok(conv) => {
                    // Si la ventana no contesta, la conversación se enseña igual:
                    // sin estados es peor, pero no mentira.
                    let vivo = casa.ventana("estados", json!({ "id": id })).unwrap_or_else(|e| json!({ "error": e }));
                    Respuesta::json(200, json!({ "conversacion": conv, "vivo": vivo }))
                }
                Err(e) => Respuesta::error(404, &e),
            }
        }
        ("POST", "/api/enviar") => {
            let id = match id_de(cuerpo["id"].as_str()) {
                Ok(id) => id,
                Err(r) => return r,
            };
            let texto = cuerpo["texto"].as_str().unwrap_or("").trim();
            if texto.is_empty() {
                return Respuesta::error(400, "No hay nada que mandar.");
            }
            if texto.chars().count() > TOPE_TEXTO {
                return Respuesta::error(413, "Es demasiado largo para mandarlo de una vez.");
            }
            match casa.ventana("enviar", json!({ "id": id, "texto": con_marca_del_movil(texto) })) {
                Ok(_) => Respuesta::json(202, json!({ "ok": true })),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        ("POST", "/api/mejorar") => {
            let texto = cuerpo["texto"].as_str().unwrap_or("").trim();
            if texto.is_empty() || texto.chars().count() > TOPE_TEXTO {
                return Respuesta::error(400, "No hay nada que mejorar.");
            }
            match casa.mejorar(texto) {
                Ok(t) => Respuesta::json(200, json!({ "texto": t })),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        ("POST", "/api/router") => {
            let id = match id_de(cuerpo["id"].as_str()) {
                Ok(id) => id,
                Err(r) => return r,
            };
            match casa.router(&id, cuerpo["encendido"].as_bool().unwrap_or(true)) {
                Ok(()) => Respuesta::json(200, json!({ "ok": true })),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        // Lo que se lanza solo y lo que le queda a cada cuenta, para el cajón
        // del móvil: solo se leen, se cambian en el PC.
        ("GET", "/api/programados") => match casa.programados() {
            Ok(v) => Respuesta::json(200, v),
            Err(e) => Respuesta::error(502, &e),
        },
        ("GET", "/api/uso") => match casa.ventana("uso", json!({})) {
            Ok(v) => Respuesta::json(200, v),
            Err(e) => Respuesta::error(502, &e),
        },
        // Las de prueba («hola») se acumulaban en la lista sin forma de
        // quitarlas desde el móvil (Munir, 2026-10-15).
        ("POST", "/api/olvidar") => {
            let id = match id_de(cuerpo["id"].as_str()) {
                Ok(id) => id,
                Err(r) => return r,
            };
            match casa.olvidar(&id) {
                Ok(()) => Respuesta::json(200, json!({ "ok": true })),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        ("POST", "/api/cerebro") => {
            let id = match id_de(cuerpo["id"].as_str()) {
                Ok(id) => id,
                Err(r) => return r,
            };
            match casa.cerebro(&id, cuerpo["cerebro"].as_str().unwrap_or("")) {
                Ok(()) => Respuesta::json(200, json!({ "ok": true })),
                Err(e) => Respuesta::error(400, &e),
            }
        }
        ("POST", "/api/fijo") => {
            let id = match id_de(cuerpo["id"].as_str()) {
                Ok(id) => id,
                Err(r) => return r,
            };
            match casa.fijo(&id, cuerpo["modelo"].as_str().unwrap_or("")) {
                Ok(()) => Respuesta::json(200, json!({ "ok": true })),
                Err(e) => Respuesta::error(400, &e),
            }
        }
        // Las dos pastillas del PC (2026-10-21): con qué programa piensa Adeo y
        // con cuál se abren sus sesiones. Las listas para elegir van juntas: los
        // pensadores los sabe Rust; los programas de las sesiones, la ventana
        // (salen de la tabla de proveedores y de tus cuentas). Si la ventana no
        // contesta, sin programas: el móvil enseña entonces solo «Router».
        ("GET", "/api/programas") => Respuesta::json(
            200,
            json!({
                "pensadores": casa.pensadores(),
                "programas": casa.ventana("programas", json!({})).ok().map(|v| v["programas"].clone()).unwrap_or(json!([])),
            }),
        ),
        ("POST", "/api/pensador") => {
            let id = match id_de(cuerpo["id"].as_str()) {
                Ok(id) => id,
                Err(r) => return r,
            };
            match casa.pensador(&id, cuerpo["pensador"].as_str().unwrap_or("")) {
                Ok(()) => Respuesta::json(200, json!({ "ok": true })),
                Err(e) => Respuesta::error(400, &e),
            }
        }
        ("POST", "/api/programa") => {
            let id = match id_de(cuerpo["id"].as_str()) {
                Ok(id) => id,
                Err(r) => return r,
            };
            match casa.programa(&id, cuerpo["programa"].as_str().unwrap_or("")) {
                Ok(()) => Respuesta::json(200, json!({ "ok": true })),
                Err(e) => Respuesta::error(400, &e),
            }
        }
        ("POST", "/api/parar") => {
            let id = match id_de(cuerpo["id"].as_str()) {
                Ok(id) => id,
                Err(r) => return r,
            };
            casa.parar(&id);
            Respuesta::json(200, json!({ "ok": true }))
        }
        // Abrir una sesión en el PC desde el móvil (Munir, 2026-10-21). Tus
        // proyectos los sabe la ventana (la carpeta madre y los que añadiste a
        // mano) y el panel lo monta ella; aquí solo se mira la forma. Que la
        // carpeta sea uno de tus proyectos lo comprueba ella con la lista de
        // verdad: desde el móvil no se abre una terminal en una ruta cualquiera.
        ("GET", "/api/proyectos") => match casa.ventana("proyectos", json!({})) {
            Ok(v) => Respuesta::json(200, v),
            Err(e) => Respuesta::error(502, &e),
        },
        ("POST", "/api/abrir") => {
            let carpeta = cuerpo["carpeta"].as_str().unwrap_or("").trim();
            if carpeta.is_empty() || carpeta.chars().count() > 1024 {
                return Respuesta::error(400, "Falta en qué proyecto.");
            }
            let cli = cuerpo["cli"].as_str().unwrap_or("");
            if cli.is_empty() || cli.len() > 32 || !cli.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
                return Respuesta::error(400, "Falta con qué programa.");
            }
            let texto = cuerpo["texto"].as_str().unwrap_or("").trim();
            if texto.chars().count() > TOPE_TEXTO {
                return Respuesta::error(413, "Es demasiado largo para mandarlo de una vez.");
            }
            match casa.ventana("abrir", json!({ "carpeta": carpeta, "cli": cli, "texto": con_marca_del_movil(texto) })) {
                // Con el arranque: es lo que el móvil necesita para entrar en ella.
                Ok(v) => Respuesta::json(200, json!({ "panel": v["panel"], "arranque": casa.arranque() })),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        // Y seguir una de las que ya hay, todas las que lista la barra del PC
        // (Munir, el mismo día: «y también todas las sesiones que hay en el
        // Adeorq de tu PC»). Cuál se puede seguir y con qué línea lo decide la
        // ventana, que es quien las lee; aquí, que el id sea un id.
        ("GET", "/api/sesiones") => match casa.ventana("sesiones", json!({})) {
            Ok(v) => Respuesta::json(200, v),
            Err(e) => Respuesta::error(502, &e),
        },
        ("POST", "/api/seguir") => {
            let id = cuerpo["id"].as_str().unwrap_or("");
            if id.is_empty() || id.len() > 128 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
                return Respuesta::error(400, "Falta qué sesión.");
            }
            match casa.ventana("seguir", json!({ "id": id })) {
                Ok(v) => Respuesta::json(200, json!({ "panel": v["panel"], "arranque": casa.arranque() })),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        // Las terminales, desde el móvil (decisión E3 de Munir, 2026-10-07):
        // la lista, la pantalla de una y escribirle texto o una tecla. Lo
        // contesta la ventana, que es quien tiene los paneles y el búfer de
        // xterm; aquí solo se mira que haya un móvil emparejado (arriba) y que
        // lo que llega tenga forma. Munir eligió texto libre a cualquier
        // terminal sabiendo que es lo más cómodo y lo más peligroso: la red que
        // queda es la de siempre (emparejado, por Tailscale) y ninguna más.
        ("GET", "/api/terminales") => match casa.ventana("terminales", json!({})) {
            Ok(mut v) => {
                if let Some(o) = v.as_object_mut() {
                    o.insert("arranque".into(), json!(casa.arranque()));
                    if let Some(r) = casa.raiz() {
                        o.insert("raiz".into(), json!(r.to_string_lossy()));
                    }
                    // Cuándo trabajó por última vez cada una, para que el cajón
                    // suba el proyecto que trabaja y lo deje arriba hasta que
                    // trabaje otro (Munir, 2026-10-16). Lo sabe el PC aunque el
                    // móvil estuviera apagado: es su transcript.
                    for t in o.get_mut("terminales").and_then(Value::as_array_mut).into_iter().flatten() {
                        let (Some(cwd), Some(id)) = (t["carpeta"].as_str().map(str::to_owned), t["sesion"].as_str().map(str::to_owned)) else {
                            continue;
                        };
                        if let Some(ms) = casa.actividad(&cwd, &id) {
                            t["activo"] = json!(ms);
                        }
                    }
                }
                Respuesta::json(200, v)
            }
            Err(e) => Respuesta::error(502, &e),
        },
        // Lo de antes de la pantalla de una terminal a pantalla completa, que
        // xterm no guarda (Munir, 2026-10-16). Con `si`, como `/api/sesion`.
        ("GET", "/api/historia") => {
            let cwd = p.consulta.get("cwd").map(String::as_str).unwrap_or("");
            let sesion = p.consulta.get("id").map(String::as_str).unwrap_or("");
            if cwd.is_empty() || sesion.is_empty() {
                return Respuesta::error(400, "Falta qué sesión.");
            }
            if let Some(antes) = p.consulta.get("antes").and_then(|a| a.parse().ok()) {
                return match casa.lo_de_antes(LoDeAntes::Pantalla, cwd, sesion, antes) {
                    Ok(v) => Respuesta::json(200, v),
                    Err(e) => Respuesta::error(404, &e),
                };
            }
            match casa.historia(cwd, sesion) {
                Ok(v) => Respuesta::json(200, lo_que_cambia(v, "piezas", "p", &p.consulta)),
                Err(e) => Respuesta::error(404, &e),
            }
        }
        // El logo de un proyecto, el mismo que en la barra del PC (`icons.rs`).
        // Solo de las carpetas que cuelgan de la madre: el nombre llega del
        // móvil y no puede apuntar a ningún otro sitio del disco.
        ("GET", "/api/logo") => {
            let nombre = p.consulta.get("proyecto").map(String::as_str).unwrap_or("");
            let valido = !nombre.is_empty() && nombre != "." && nombre != ".." && !nombre.contains(['/', '\\', ':']);
            let dir = casa.raiz().filter(|_| valido).map(|r| r.join(nombre)).filter(|d| d.is_dir());
            match dir.and_then(|d| crate::icons::best_icon(&d)) {
                Some((archivo, tipo)) => match std::fs::read(&archivo) {
                    Ok(cuerpo) => Respuesta { estado: 200, tipo, cuerpo, rango: None },
                    Err(e) => Respuesta::error(500, &e.to_string()),
                },
                None => Respuesta::error(404, "Ese proyecto no tiene logo."),
            }
        }
        ("GET", "/api/terminal") => {
            let Some(panel) = p.consulta.get("panel").and_then(|s| s.parse::<u64>().ok()) else {
                return Respuesta::error(400, "Falta qué terminal.");
            };
            if let Err(r) = mismo_arranque(p.consulta.get("arranque").and_then(|s| s.parse().ok()), casa) {
                return r;
            }
            match casa.ventana("pantalla", json!({ "panel": panel })) {
                Ok(v) => Respuesta::json(200, v),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        ("POST", "/api/terminal/escribir") => {
            let Some(panel) = cuerpo["panel"].as_u64() else {
                return Respuesta::error(400, "Falta qué terminal.");
            };
            let texto = cuerpo["texto"].as_str().unwrap_or("").trim();
            if texto.is_empty() {
                return Respuesta::error(400, "No hay nada que mandar.");
            }
            if texto.chars().count() > TOPE_TEXTO {
                return Respuesta::error(413, "Es demasiado largo para mandarlo de una vez.");
            }
            if let Err(r) = mismo_arranque(cuerpo["arranque"].as_u64(), casa) {
                return r;
            }
            // Lo que contesta a un menú del programa (su número, o «la tuya» en
            // «Type something.») va tal cual: es una respuesta al menú, no un
            // mensaje. Lo demás es un mensaje, también un número suelto escrito
            // en la caja: con la marca deja de parecer una tecla de menú y se
            // manda con su Intro (sin ella se quedaba escrito en su caja). Que
            // no haya un menú en pantalla al mandarlo lo mira la ventana.
            let menu = cuerpo["menu"].as_bool() == Some(true);
            let texto = if menu { texto.to_string() } else { con_marca_del_movil(texto) };
            // Cuál era la pregunta que se contesta: la ventana no toca otra.
            let mut pedido = json!({ "panel": panel, "texto": texto, "menu": menu });
            if let Some(firma) = cuerpo["firma"].as_str().filter(|f| menu && f.len() <= 32) {
                pedido["firma"] = json!(firma);
            }
            match casa.ventana("escribir", pedido) {
                Ok(_) => {
                    // Escribirle a una terminal es hablar con ella: lo que te
                    // hubiera preguntado deja de esperarte (`Vigencia::Hablada`).
                    // Un comentario a algo que te enseñó (`sobre`) no contesta a eso.
                    if let (Ok(dir), Ok(panel), false) = (casa.decisiones(), u32::try_from(panel), cuerpo["sobre"].is_string()) {
                        let ahora = reloj.1.saturating_mul(1000);
                        if !crate::decisiones::marcar_habladas(&dir, panel, casa.arranque(), ahora).is_empty() {
                            casa.decisiones_cambian();
                        }
                    }
                    // `hora`: cuándo llegó, con el reloj del PC. El móvil enseña el
                    // mensaje hasta que lo ve en la conversación con esa hora o
                    // una posterior, y el reloj del teléfono puede ir distinto.
                    Respuesta::json(202, json!({ "ok": true, "hora": reloj.1.saturating_mul(1000) }))
                }
                Err(e) => Respuesta::error(502, &e),
            }
        }
        ("POST", "/api/terminal/tecla") => {
            let Some(panel) = cuerpo["panel"].as_u64() else {
                return Respuesta::error(400, "Falta qué terminal.");
            };
            let tecla = cuerpo["tecla"].as_str().unwrap_or("");
            if !TECLAS_DEL_MOVIL.contains(&tecla) {
                return Respuesta::error(400, "Esa tecla no se manda desde el móvil.");
            }
            if let Err(r) = mismo_arranque(cuerpo["arranque"].as_u64(), casa) {
                return r;
            }
            match casa.ventana("tecla", json!({ "panel": panel, "tecla": tecla })) {
                Ok(_) => Respuesta::json(202, json!({ "ok": true })),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        // Cambiarle el modelo a una terminal en marcha (el botón «Modelo» del
        // móvil). Lo traduce la ventana al idioma de ESE programa
        // (`lineasEnVivo`), que es quien sabe qué corre en cada panel.
        ("POST", "/api/terminal/modelo") => {
            let Some(panel) = cuerpo["panel"].as_u64() else {
                return Respuesta::error(400, "Falta qué terminal.");
            };
            // El modelo o el esfuerzo, uno por petición: cada uno es una orden
            // de barra distinta, y lo que no está en su lista no se teclea.
            let pedido = match (cuerpo["modelo"].as_str(), cuerpo["esfuerzo"].as_str()) {
                (Some(m), None) if MODELOS_DEL_MOVIL.contains(&m) => json!({ "panel": panel, "modelo": m }),
                (None, Some(e)) if ESFUERZOS_DEL_MOVIL.contains(&e) => json!({ "panel": panel, "esfuerzo": e }),
                (_, Some(_)) => return Respuesta::error(400, "Ese esfuerzo no se pide desde el móvil."),
                _ => return Respuesta::error(400, "Ese modelo no se pide desde el móvil."),
            };
            if let Err(r) = mismo_arranque(cuerpo["arranque"].as_u64(), casa) {
                return r;
            }
            match casa.ventana("modelo", pedido) {
                Ok(v) if v["error"].is_string() => Respuesta::error(409, v["error"].as_str().unwrap_or("")),
                Ok(_) => Respuesta::json(202, json!({ "ok": true })),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        // «Compactar» o «Nueva con traspaso» desde el móvil: lo hace el panel del
        // PC con sus dos pasos (el traspaso, y al acabar el agente, lo demás).
        ("POST", "/api/terminal/traspaso") => {
            let Some(panel) = cuerpo["panel"].as_u64() else {
                return Respuesta::error(400, "Falta qué terminal.");
            };
            let que = cuerpo["que"].as_str().unwrap_or("");
            if !matches!(que, "compactar" | "nueva") {
                return Respuesta::error(400, "Eso no se le pide a una terminal.");
            }
            if let Err(r) = mismo_arranque(cuerpo["arranque"].as_u64(), casa) {
                return r;
            }
            match casa.ventana("traspaso", json!({ "panel": panel, "que": que })) {
                Ok(v) if v["error"].is_string() => Respuesta::error(409, v["error"].as_str().unwrap_or("")),
                Ok(_) => Respuesta::json(202, json!({ "ok": true })),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        ("GET", "/api/sesion") => {
            let cwd = p.consulta.get("cwd").map(String::as_str).unwrap_or("");
            let sesion = p.consulta.get("id").map(String::as_str).unwrap_or("");
            if cwd.is_empty() || sesion.is_empty() {
                return Respuesta::error(400, "Falta qué sesión.");
            }
            if let Some(antes) = p.consulta.get("antes").and_then(|a| a.parse().ok()) {
                return match casa.lo_de_antes(LoDeAntes::Chat, cwd, sesion, antes) {
                    Ok(v) => Respuesta::json(200, v),
                    Err(e) => Respuesta::error(404, &e),
                };
            }
            match casa.sesion(cwd, sesion) {
                Ok(v) if p.consulta.contains_key("si") => Respuesta::json(200, lo_que_cambia(v, "turnos", "pos", &p.consulta)),
                Ok(v) => Respuesta::json(200, v),
                Err(e) => Respuesta::error(404, &e),
            }
        }
        ("POST", "/api/adjuntar") => {
            let id = cuerpo["id"].as_str().unwrap_or("");
            let nombre = cuerpo["nombre"].as_str().unwrap_or("");
            let parte = cuerpo["parte"].as_u64().and_then(|n| u32::try_from(n).ok());
            let total = cuerpo["total"].as_u64().and_then(|n| u32::try_from(n).ok());
            let datos = base64::engine::general_purpose::STANDARD.decode(cuerpo["datos"].as_str().unwrap_or(""));
            let (Some(parte), Some(total), Ok(datos)) = (parte, total, datos) else {
                return Respuesta::error(400, "Ese trozo no tiene forma.");
            };
            let dir = match casa.adjuntos() {
                Ok(d) => d,
                Err(e) => return Respuesta::error(500, &e),
            };
            match guardar_trozo(&dir, id, nombre, parte, total, &datos, reloj.0) {
                Ok(Some(ruta)) => Respuesta::json(200, json!({ "ruta": ruta.to_string_lossy() })),
                Ok(None) => Respuesta::json(200, json!({ "ok": true })),
                Err(e) => Respuesta::error(400, &e),
            }
        }
        // Hablar en vez de escribir (`voz/movil.rs`). Solo pasa a texto: mandarlo
        // es otra petición, la de siempre (`escribir` o `enviar`), con su marca
        // y sin poder contestar a un menú ni al PIN.
        ("GET", "/api/voz") => Respuesta::json(200, casa.voz()),
        ("POST", "/api/voz") => {
            use crate::voz::movil;
            let id = cuerpo["id"].as_str().unwrap_or("");
            let parte = cuerpo["parte"].as_u64().and_then(|n| u32::try_from(n).ok());
            let accion = cuerpo["accion"].as_str().unwrap_or("");
            if accion == "bajar" {
                casa.voz_bajar();
                return Respuesta::json(202, casa.voz());
            }
            if !id_valido(id) {
                return Respuesta::error(400, "Ese dictado no tiene forma.");
            }
            let hecho = match (accion, parte) {
                ("trozo", Some(parte)) => {
                    let datos = base64::engine::general_purpose::STANDARD.decode(cuerpo["datos"].as_str().unwrap_or("")).unwrap_or_default();
                    casa.voz_despierta();
                    movil::trozo(id, parte, &datos, reloj.0).map(|()| json!({ "ok": true }))
                }
                ("fin", Some(partes)) => movil::fin(id, Some(partes), |m| casa.voz_a_texto(m)).map(|t| json!({ "texto": t })),
                // La página se cerró a mitad de un dictado: cuánto hay guardado, y a texto con lo que haya.
                ("queda", _) => Ok(json!({ "segundos": movil::queda(id, reloj.0) })),
                ("recuperar", _) => movil::fin(id, None, |m| casa.voz_a_texto(m)).map(|t| json!({ "texto": t })),
                ("cancelar", _) => {
                    movil::cancelar(id);
                    Ok(json!({ "ok": true }))
                }
                _ => return Respuesta::error(400, "Ese dictado no tiene forma."),
            };
            match hecho {
                Ok(v) => Respuesta::json(200, v),
                Err(e) => Respuesta::error(409, &e),
            }
        }
        // Las decisiones que piden los agentes (`decisiones.rs`): la lista, una
        // entera, contestarla y descartarla. La respuesta se teclea en la
        // terminal que preguntó solo si es del mismo arranque de Adeorq: en
        // otro, ese número de panel puede ser ya otra terminal. Cada una lleva
        // su `vigencia`: si alguien la espera todavía o su terminal ya no está.
        // Las dos dicen además si contestarla ahora se teclearía (`se_teclea`):
        // con eso la lista sigue enseñando arriba la hablada de una terminal abierta.
        ("GET", "/api/decisiones") => match casa.decisiones() {
            Ok(dir) => {
                let (arranque, abiertos) = (casa.arranque(), casa.paneles_abiertos());
                let lista: Vec<Value> = crate::decisiones::listar(&dir)
                    .iter()
                    .map(|d| {
                        json!({
                            "id": d.id, "titulo": d.titulo, "proyecto": d.proyecto, "panel": d.panel,
                            "creada": d.creada, "preguntas": d.preguntas.len(), "contestada": d.respuesta.is_some(),
                            "vigencia": crate::decisiones::vigencia(d, arranque, &abiertos),
                            "se_teclea": crate::decisiones::se_teclearia(d, arranque, &abiertos),
                            "cerrada": crate::decisiones::cuando_se_cerro(d),
                        })
                    })
                    .collect();
                // La hora del PC, en milisegundos: con ella la página saca de arriba lo
                // hablado a su hora (una hora después), aunque el reloj del móvil vaya mal.
                Respuesta::json(200, json!({ "decisiones": lista, "escudo": casa.escudo_pendientes(), "ahora": reloj.1 * 1000 }))
            }
            Err(e) => Respuesta::error(500, &e),
        },
        ("GET", "/api/decision") => {
            let id = p.consulta.get("id").map(String::as_str).unwrap_or("");
            match casa.decisiones().ok().and_then(|dir| crate::decisiones::leer(&dir, id)) {
                Some(d) => {
                    let (arranque, abiertos) = (casa.arranque(), casa.paneles_abiertos());
                    // Dónde caerá la respuesta lo dice quien la va a teclear
                    // (`se_teclea`, dentro de `con_vigencia`): la página lo
                    // deducía de la vigencia y a una hablada le decía que no
                    // se teclearía cuando sí.
                    let mut v = json!(crate::decisiones::con_vigencia(d, arranque, &abiertos));
                    // Con `si`, como `/api/sesion`: abierta en el móvil se vigila
                    // cada 6 s, y casi siempre está igual.
                    let firma = firma_de(&v);
                    if p.consulta.get("si") == Some(&firma) {
                        Respuesta::json(200, json!({ "firma": firma, "igual": true }))
                    } else {
                        v["firma"] = json!(firma);
                        Respuesta::json(200, v)
                    }
                }
                None => Respuesta::error(404, "Esa decisión ya no está."),
            }
        }
        // Una imagen de una decisión, por el id de la decisión y su número dentro
        // de ella: nunca una ruta. Lo que hay en el disco es la copia que se hizo
        // al crearla (`decisiones::preparar_imagenes`), con el tipo leído de sus bytes.
        ("GET", "/api/decision/imagen") => {
            let id = p.consulta.get("id").map(String::as_str).unwrap_or("");
            let n = p.consulta.get("n").and_then(|n| n.parse::<u32>().ok()).unwrap_or(0);
            match casa.decisiones().ok().and_then(|dir| crate::decisiones::imagen(&dir, id, n)) {
                Some((tipo, cuerpo)) => Respuesta { estado: 200, tipo, cuerpo, rango: None },
                None => Respuesta::error(404, "Esa imagen ya no está."),
            }
        }
        ("POST", "/api/escudo/no") => match cuerpo["id"].as_u64().ok_or("Falta cuál.".to_string()).and_then(|id| casa.escudo_no(id)) {
            Ok(()) => Respuesta::json(200, json!({ "ok": true })),
            Err(e) => Respuesta::error(409, &e),
        },
        ("GET", "/api/tarea") => match casa.tarea(p.consulta.get("clave").map(String::as_str).unwrap_or("")) {
            Ok(Some(t)) => Respuesta::json(200, t),
            Ok(None) => Respuesta::error(404, "Eso ya no está en tu lista."),
            Err(e) => Respuesta::error(502, &e),
        },
        ("POST", "/api/tarea/contestar") => {
            let sel: Vec<u64> = cuerpo["sel"].as_array().map(|s| s.iter().filter_map(Value::as_u64).collect()).unwrap_or_default();
            let texto: String = cuerpo["texto"].as_str().unwrap_or("").chars().take(4000).collect();
            match casa.tarea_contestar(cuerpo["clave"].as_str().unwrap_or(""), &sel, &texto) {
                Ok(()) => Respuesta::json(200, json!({ "ok": true })),
                Err(e) => Respuesta::error(502, &e),
            }
        }
        ("POST", "/api/decision/descartar") => {
            let id = cuerpo["id"].as_str().unwrap_or("");
            let dir = match casa.decisiones() {
                Ok(d) => d,
                Err(e) => return Respuesta::error(500, &e),
            };
            let Some(antes) = crate::decisiones::leer(&dir, id)
                .map(|d| crate::decisiones::vigencia(&d, casa.arranque(), &casa.paneles_abiertos()))
            else {
                return Respuesta::error(404, "Esa decisión ya no está.");
            };
            match crate::decisiones::descartar(&dir, id, reloj.1.saturating_mul(1000)) {
                Ok(d) => {
                    // A una terminal que seguía esperándola se le dice, o el
                    // agente se queda esperando una respuesta que no va a llegar.
                    let mut avisada = false;
                    if let Some((panel, texto)) = crate::decisiones::aviso_de_descarte(&d, antes) {
                        avisada = casa.ventana("escribir", json!({ "panel": panel, "texto": con_marca_del_movil(&texto) })).is_ok_and(|v| v.get("error").is_none());
                    }
                    casa.decisiones_cambian();
                    Respuesta::json(200, json!({ "ok": true, "avisada": avisada, "panel": d.panel }))
                }
                Err(e) => Respuesta::error(409, &e),
            }
        }
        ("POST", "/api/decision/responder") => {
            let id = cuerpo["id"].as_str().unwrap_or("");
            let Ok(elecciones) = serde_json::from_value::<std::collections::BTreeMap<String, crate::decisiones::Eleccion>>(
                cuerpo["elecciones"].clone(),
            ) else {
                return Respuesta::error(400, "Las respuestas no tienen forma.");
            };
            let dir = match casa.decisiones() {
                Ok(d) => d,
                Err(e) => return Respuesta::error(500, &e),
            };
            // Contestada ya (desde otro aparato): 409, y la página enseña cómo
            // quedó sin perder lo que escribió esta (RFC 9110, 409 Conflict).
            if crate::decisiones::leer(&dir, id).is_some_and(|d| d.respuesta.is_some()) {
                return Respuesta::error(409, "Esa decisión ya está contestada.");
            }
            // La cerró el agente mientras la tenías abierta: también es 409, y
            // la página la repinta como quedó.
            if crate::decisiones::leer(&dir, id).is_some_and(|d| d.resuelta.is_some()) {
                return Respuesta::error(409, "Esa decisión ya no espera respuesta: el agente la dio por resuelta.");
            }
            match crate::decisiones::responder(&dir, id, elecciones, &nombre, reloj.1.saturating_mul(1000)) {
                Ok(d) => {
                    let mut entregada = false;
                    if let Some((panel, texto)) = crate::decisiones::a_teclear(&d, casa.arranque()) {
                        // Contestada desde el móvil: como todo lo que se teclea desde aquí, con su marca.
                        entregada = casa.ventana("escribir", json!({ "panel": panel, "texto": con_marca_del_movil(&texto) })).is_ok_and(|v| v.get("error").is_none());
                        if entregada {
                            crate::decisiones::marcar_entregada(&dir, &d.id);
                        }
                    }
                    casa.decisiones_cambian();
                    Respuesta::json(200, json!({ "ok": true, "entregada": entregada, "panel": d.panel }))
                }
                Err(e) => Respuesta::error(400, &e),
            }
        }
        // Lo que los agentes le enseñan (`compartidos.rs`): la lista y cada uno
        // por su id. Nunca una ruta: no se puede pedir otra cosa que lo compartido.
        ("GET", "/api/compartidos") => match casa.compartidos() {
            Ok(dir) => {
                // `caduca` es cuándo se va de verdad: lo ya abierto, a la hora de mirarlo.
                let yo = huella(clave);
                let (arranque, abiertos) = (casa.arranque(), casa.paneles_abiertos());
                let lista: Vec<Value> = crate::compartidos::vigentes(&dir, reloj.1.saturating_mul(1000))
                    .iter()
                    .map(|c| {
                        let mut v = json!({ "id": c.id, "titulo": c.titulo, "tipo": c.tipo, "proyecto": c.proyecto, "creado": c.creado, "caduca": c.se_va(), "abierto": c.abierto, "foto": crate::compartidos::con_foto(&dir, &c.id) });
                        // Un vídeo, con la dirección por la que lo pide su `<video>`.
                        if c.tipo == crate::compartidos::Tipo::Video {
                            v["ver"] = json!(format!("/api/compartido/video?id={}&pase={}", c.id, pase_de_video(&yo, &c.id)));
                        }
                        // A qué terminal le contestas; `null` si la que lo enseñó ya no está.
                        if c.panel.is_some() {
                            v["contesta"] = c.contesta(arranque, &abiertos).map_or(Value::Null, |panel| json!({ "panel": panel, "arranque": arranque }));
                        }
                        v
                    })
                    .collect();
                Respuesta::json(200, json!({ "compartidos": lista }))
            }
            Err(e) => Respuesta::error(500, &e),
        },
        // Abrir en vivo una web compartida (`vivo.rs`): un pase de un solo uso
        // para entrar por OTRO origen, donde su JavaScript no ve la clave de aquí.
        ("POST", "/api/vivo/pase") => {
            let id = cuerpo["id"].as_str().unwrap_or("");
            let Some(c) = casa.compartidos().ok().and_then(|dir| crate::compartidos::buscar(&dir, id, reloj.1.saturating_mul(1000))) else {
                return Respuesta::error(404, "Eso ya no está compartido.");
            };
            if c.tipo != crate::compartidos::Tipo::Web {
                return Respuesta::error(400, "Eso no es una web de tu PC.");
            }
            match casa.vivo_pase(&c, &huella(clave)[..12], host) {
                Ok(url) => Respuesta::json(200, json!({ "url": url })),
                Err(e) => Respuesta::error(409, &e),
            }
        }
        // Lo abrió a pantalla entera: desde ahora le queda una hora (`compartidos::abrir`).
        ("POST", "/api/compartido/visto") => {
            let id = cuerpo["id"].as_str().unwrap_or("");
            match casa.compartidos().ok().and_then(|dir| crate::compartidos::abrir(&dir, id, reloj.1.saturating_mul(1000))) {
                Some(c) => Respuesta::json(200, json!({ "caduca": c.se_va(), "abierto": c.abierto })),
                None => Respuesta::error(404, "Eso ya no está compartido."),
            }
        }
        // «Quitar» uno y «Vaciar» todos, desde «Para ver». Lo que se quita deja
        // de verse al momento, también la web en vivo (`vivo.rs` lo mira en cada petición).
        ("POST", "/api/compartidos/quitar") => {
            let id = cuerpo["id"].as_str().unwrap_or("");
            match casa.compartidos().and_then(|dir| crate::compartidos::quitar(&dir, id, reloj.1.saturating_mul(1000))) {
                Ok(true) => Respuesta::json(200, json!({ "ok": true })),
                Ok(false) => Respuesta::error(404, "Eso ya no está compartido."),
                Err(e) => Respuesta::error(500, &e),
            }
        }
        ("POST", "/api/compartidos/vaciar") => match casa.compartidos().and_then(|dir| crate::compartidos::vaciar(&dir, reloj.1.saturating_mul(1000))) {
            Ok(n) => Respuesta::json(200, json!({ "quitados": n })),
            Err(e) => Respuesta::error(500, &e),
        },
        ("GET", "/api/compartido") => {
            let id = p.consulta.get("id").map(String::as_str).unwrap_or("");
            let ahora = reloj.1.saturating_mul(1000);
            let Some((dir, c)) = casa.compartidos().ok().and_then(|dir| crate::compartidos::buscar(&dir, id, ahora).map(|c| (dir, c))) else {
                return Respuesta::error(404, "Eso ya no está compartido.");
            };
            let nueva = p.consulta.get("nueva").is_some_and(|v| v == "1");
            match crate::compartidos::contenido(&dir, &c, &casa.raices_compartibles(), nueva, ahora, &|puerto, camino| casa.capturar_web(puerto, camino)) {
                Ok((tipo, cuerpo)) => Respuesta { estado: 200, tipo, cuerpo, rango: None },
                Err(e) => Respuesta::error(409, &e),
            }
        }
        // Su foto en la lista: la guardada, o recién hecha si falta. Sin foto, 409,
        // y el móvil pone la tarjeta baja con su icono.
        ("GET", "/api/compartido/foto") => {
            let id = p.consulta.get("id").map(String::as_str).unwrap_or("");
            let ahora = reloj.1.saturating_mul(1000);
            let Some((dir, c)) = casa.compartidos().ok().and_then(|dir| crate::compartidos::buscar(&dir, id, ahora).map(|c| (dir, c))) else {
                return Respuesta::error(404, "Eso ya no está compartido.");
            };
            match crate::compartidos_foto::foto(&dir, &c, &casa.raices_compartibles(), ahora, &|c| casa.fabricar_foto(c)) {
                Ok(cuerpo) => Respuesta { estado: 200, tipo: crate::compartidos_foto::MIME, cuerpo, rango: None },
                Err(e) => Respuesta::error(409, &e),
            }
        }
        (_, "/api/dormir" | "/api/escudo/no" | "/api/tarea" | "/api/tarea/contestar" | "/api/yo" | "/api/lista" | "/api/conversacion" | "/api/enviar" | "/api/mejorar" | "/api/router" | "/api/olvidar" | "/api/programados" | "/api/uso"
            | "/api/compartidos" | "/api/compartido" | "/api/compartido/foto" | "/api/compartido/visto" | "/api/compartidos/quitar" | "/api/compartidos/vaciar" | "/api/vivo/pase"
            | "/api/compartido/video" | "/api/cerebro" | "/api/fijo" | "/api/programas" | "/api/pensador" | "/api/programa"
            | "/api/parar" | "/api/sesion" | "/api/push/clave" | "/api/push/suscribir"
            | "/api/push/olvidar" | "/api/terminales" | "/api/terminal" | "/api/terminal/escribir"
            | "/api/terminal/tecla" | "/api/adjuntar" | "/api/voz" | "/api/decisiones" | "/api/decision"
            | "/api/decision/responder" | "/api/decision/descartar" | "/api/decision/imagen" | "/api/avisos" | "/api/olvidarme"
            | "/api/apariencia" | "/api/fondo" | "/api/terminal/modelo" | "/api/terminal/traspaso" | "/api/historia"
            | "/api/logo" | "/api/proyectos" | "/api/abrir" | "/api/sesiones" | "/api/seguir"
            | "/api/emparejar/codigo" | "/api/aparatos" | "/api/aparatos/quitar") => Respuesta::error(405, "Así no."),
        _ => Respuesta::error(404, "Aquí no hay nada."),
    }
}

/// Un socket que, antes de cada lectura, se pone de plazo lo que queda hasta
/// `hasta`, y pasado eso no lee más.
struct ConPlazo<'a> {
    s: &'a TcpStream,
    hasta: Instant,
}

impl Read for ConPlazo<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let queda = self.hasta.saturating_duration_since(Instant::now());
        if queda.is_zero() {
            return Err(std::io::ErrorKind::TimedOut.into());
        }
        self.s.set_read_timeout(Some(queda))?;
        let mut s = self.s;
        s.read(buf)
    }
}

/// Lleva la cuenta de las conexiones abiertas y la baja al acabar, pase lo que pase.
struct Abierta<'a>(&'a AtomicUsize);

impl Drop for Abierta<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

fn servir_conexion(
    mut s: TcpStream,
    guardia: &Mutex<Guardia>,
    casa: &dyn Casa,
    persistir: &dyn Fn(&Ajustes),
) {
    // Una conexión que viene de un escuchador sin bloqueo puede heredarlo.
    let _ = s.set_nonblocking(false);
    let _ = s.set_write_timeout(Some(LECTURA));
    let leida = leer_peticion(&mut ConPlazo { s: &s, hasta: Instant::now() + PLAZO_PETICION });
    let r = match leida {
        Ok(p) => atender(&p, guardia, casa, persistir, (Instant::now(), crate::conserje::ahora())),
        Err((estado, por)) => Respuesta::error(estado, por),
    };
    let _ = escribir(&mut s, &r);
}

// ─── La casa de verdad, el puente y el servidor ─────────────────────────────

#[derive(Default)]
pub struct Movil {
    guardia: Mutex<Guardia>,
    esperando: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    siguiente: AtomicU64,
    conexiones: AtomicUsize,
    sirviendo: AtomicBool,
    /// Que el sistema aceptó la petición de no dormirse (ver `no_dormir`).
    despierto: AtomicBool,
    apagar: AtomicBool,
}

struct CasaDeVerdad {
    app: tauri::AppHandle,
}

impl Casa for CasaDeVerdad {
    fn voz(&self) -> Value {
        json!(crate::voz::estado())
    }
    fn voz_bajar(&self) {
        crate::voz::bajar_de_fondo(&self.app);
    }
    fn voz_despierta(&self) {
        crate::voz::despertar();
    }
    fn voz_a_texto(&self, muestras: &[i16]) -> Result<String, String> {
        let ingles = self.app.state::<Movil>().guardia.lock().unwrap().ajustes.ingles;
        crate::voz::a_texto(muestras, if ingles { "en" } else { "es" })
    }
    fn lista(&self) -> Value {
        json!(crate::conserje::conserje_lista())
    }
    fn leer(&self, id: &str) -> Result<Value, String> {
        crate::conserje::leer(id).map(|c| json!(c))
    }
    fn ventana(&self, clase: &str, datos: Value) -> Result<Value, String> {
        pedir_a_la_ventana(&self.app, clase, datos)
    }
    fn mejorar(&self, texto: &str) -> Result<String, String> {
        tauri::async_runtime::block_on(crate::conserje::conserje_mejorar(texto.to_string()))
    }
    fn router(&self, id: &str, encendido: bool) -> Result<(), String> {
        crate::conserje::conserje_router(id.to_string(), encendido)
    }
    fn olvidar(&self, id: &str) -> Result<(), String> {
        crate::conserje::conserje_olvidar(id.to_string())
    }
    fn programados(&self) -> Result<Value, String> {
        serde_json::to_value(crate::programados::programados_listar()?).map_err(|e| e.to_string())
    }
    fn cerebro(&self, id: &str, cerebro: &str) -> Result<(), String> {
        crate::conserje::conserje_cerebro(id.to_string(), cerebro.to_string())
    }
    fn fijo(&self, id: &str, modelo: &str) -> Result<(), String> {
        crate::conserje::conserje_fijo(id.to_string(), modelo.to_string())
    }
    fn pensador(&self, id: &str, pensador: &str) -> Result<(), String> {
        crate::conserje::conserje_pensador(id.to_string(), pensador.to_string())
    }
    fn programa(&self, id: &str, programa: &str) -> Result<(), String> {
        crate::conserje::conserje_programa(id.to_string(), programa.to_string())
    }
    fn pensadores(&self) -> Value {
        json!(crate::conserje::conserje_pensadores())
    }
    fn parar(&self, id: &str) {
        crate::conserje::conserje_parar(id.to_string());
    }
    fn sesion(&self, cwd: &str, sesion: &str) -> Result<Value, String> {
        crate::sessions::session_messages(cwd.to_string(), Some(sesion.to_string()), Some(80))
            .map(|t| json!(t))
    }
    fn adjuntos(&self) -> Result<PathBuf, String> {
        let dir = crate::dir_datos()?.join("pastes");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir)
    }
    fn decisiones(&self) -> Result<PathBuf, String> {
        crate::decisiones::dir_de_verdad()
    }
    fn arranque(&self) -> u64 {
        crate::conserje::arranque()
    }
    fn paneles_abiertos(&self) -> Vec<u32> {
        crate::pty::paneles_abiertos(&self.app)
    }
    fn decisiones_cambian(&self) {
        crate::decisiones::avisar_cambio(&self.app);
    }
    fn escudo_pendientes(&self) -> Value {
        json!(crate::escudo::para_el_movil())
    }
    fn escudo_no(&self, id: u64) -> Result<(), String> {
        crate::escudo::escudo_descartar(self.app.clone(), id)
    }
    fn tarea(&self, clave: &str) -> Result<Option<Value>, String> {
        crate::tareas::una(clave)
    }
    fn tarea_contestar(&self, clave: &str, sel: &[u64], texto: &str) -> Result<(), String> {
        crate::tareas::contestar(clave, sel, texto)
    }
    fn codigo_pedido(&self, por: &str) {
        crate::anotar(&format!("Móvil: «{por}» pidió un código para emparejar otro aparato"));
        let _ = self.app.emit("movil:codigo", ());
    }
    fn aparatos_cambian(&self, linea: &str) {
        crate::anotar(linea);
        let _ = self.app.emit("movil:aparatos", ());
    }
    fn dormir(&self) -> crate::dormir::Estado {
        crate::dormir::estado()
    }
    fn dormir_poner(&self, si: bool) -> Result<crate::dormir::Hecho, String> {
        crate::dormir::poner(si)
    }
    fn fondo(&self) -> Option<PathBuf> {
        crate::manage::fondo_actual()
    }
    fn compartidos(&self) -> Result<PathBuf, String> {
        crate::compartidos::dir_de_verdad()
    }
    fn raices_compartibles(&self) -> Vec<PathBuf> {
        crate::compartidos::raices_de_verdad()
    }
    fn capturar_web(&self, puerto: u16, camino: &str) -> Result<Vec<u8>, String> {
        crate::compartidos::capturar_web(puerto, camino)
    }
    fn fabricar_foto(&self, c: &crate::compartidos::Compartido) -> Result<Vec<u8>, String> {
        crate::compartidos_foto::de_verdad(c, &self.raices_compartibles())
    }
    fn vivo_pase(&self, c: &crate::compartidos::Compartido, quien: &str, host: &str) -> Result<String, String> {
        crate::vivo::pase_de_verdad(c, quien, host)
    }
    fn historia(&self, cwd: &str, sesion: &str) -> Result<Value, String> {
        crate::historia::de_sesion(cwd, sesion, 250).map(|v| json!(v))
    }
    fn lo_de_antes(&self, cual: LoDeAntes, cwd: &str, sesion: &str, antes: u64) -> Result<Value, String> {
        Ok(match cual {
            LoDeAntes::Chat => {
                let (turnos, desde) = crate::sessions::session_messages_antes(cwd, sesion, antes, 40)?;
                json!({ "turnos": turnos, "desde": desde })
            }
            LoDeAntes::Pantalla => {
                let (piezas, desde) = crate::historia::de_antes(cwd, sesion, antes, 250)?;
                json!({ "piezas": piezas, "desde": desde })
            }
        })
    }
    fn raiz(&self) -> Option<PathBuf> {
        Some(crate::workspace::raiz_por_defecto()).filter(|r| r.is_dir())
    }
    fn actividad(&self, cwd: &str, sesion: &str) -> Option<u64> {
        if sesion.is_empty() || !sesion.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return None;
        }
        let cuando = std::fs::metadata(crate::sessions::transcript_de(cwd, Some(sesion))?).ok()?.modified().ok()?;
        cuando.duration_since(std::time::UNIX_EPOCH).ok().and_then(|d| u64::try_from(d.as_millis()).ok())
    }
}

fn pedir_a_la_ventana(app: &tauri::AppHandle, clase: &str, datos: Value) -> Result<Value, String> {
    let m = app.state::<Movil>();
    let peticion = m.siguiente.fetch_add(1, Ordering::Relaxed) + 1;
    let (tx, rx) = mpsc::channel::<Value>();
    m.esperando.lock().unwrap().insert(peticion, tx);
    let mut cuerpo = datos;
    cuerpo["peticion"] = json!(peticion);
    cuerpo["clase"] = json!(clase);
    if app.emit("movil:pedido", &cuerpo).is_err() {
        m.esperando.lock().unwrap().remove(&peticion);
        return Err("La ventana de Adeorq no responde.".into());
    }
    match rx.recv_timeout(ESPERA_VENTANA) {
        Ok(v) => match v.get("error").and_then(Value::as_str) {
            Some(e) => Err(e.to_string()),
            None => Ok(v),
        },
        Err(_) => {
            // Siempre, o el mapa crece con peticiones muertas.
            m.esperando.lock().unwrap().remove(&peticion);
            Err("La ventana de Adeorq no contestó a tiempo.".into())
        }
    }
}

/// La ventana ya hizo lo que se le pidió: suelta al hilo que espera.
#[tauri::command(async)]
pub fn movil_reply(state: tauri::State<'_, Movil>, peticion: u64, datos: Value) {
    if let Some(tx) = state.esperando.lock().unwrap().remove(&peticion) {
        let _ = tx.send(datos);
    }
}

/// Que «Adeo en el móvil» sigue encendido: la web en vivo (`vivo.rs`) se para con él.
pub fn sirve(app: &tauri::AppHandle) -> bool {
    !app.state::<Movil>().apagar.load(Ordering::SeqCst)
}

/// Que el aparato cuya huella empieza por `quien` (lo que lleva el pase de la
/// web en vivo) sigue emparejado y, si era por un rato, en su hora: olvidarlo
/// corta también lo que tenga abierto en vivo.
pub fn aparato_sigue(app: &tauri::AppHandle, quien: &str, cuando: u64) -> bool {
    !quien.is_empty()
        && app.state::<Movil>().guardia.lock().unwrap().ajustes.dispositivos.iter().any(|d| d.huella.starts_with(quien) && !d.hasta.is_some_and(|fin| cuando >= fin))
}

/// Si la app está en inglés: las páginas de la web en vivo hablan su idioma.
pub fn en_ingles(app: &tauri::AppHandle) -> bool {
    app.state::<Movil>().guardia.lock().unwrap().ajustes.ingles
}

fn persistir_de_verdad(a: &Ajustes) {
    if let Err(e) = guardar_ajustes(a) {
        crate::anotar(&format!("Móvil: no he podido guardar movil.json ({e})"));
    }
}

fn arrancar(app: &tauri::AppHandle) {
    let m = app.state::<Movil>();
    if m.sirviendo.swap(true, Ordering::SeqCst) {
        return;
    }
    m.apagar.store(false, Ordering::SeqCst);
    let app = app.clone();
    std::thread::spawn(move || {
        let m = app.state::<Movil>();
        let puerto = match puerto() {
            Ok(p) => p,
            Err(e) => {
                crate::anotar(&format!("Móvil: {e}"));
                m.sirviendo.store(false, Ordering::SeqCst);
                return;
            }
        };
        // Se insiste un rato, como el MCP: al reinstalar, el Adeorq viejo aún
        // suelta el puerto cuando el nuevo arranca.
        let mut escucha = None;
        for _ in 0..40 {
            match TcpListener::bind(("127.0.0.1", puerto)) {
                Ok(l) => {
                    escucha = Some(l);
                    break;
                }
                Err(_) if !m.apagar.load(Ordering::SeqCst) => std::thread::sleep(Duration::from_millis(500)),
                Err(_) => break,
            }
        }
        let Some(escucha) = escucha else {
            crate::anotar(&format!(
                "Móvil: el {puerto} ya lo sirve otro programa (¿otro Adeorq abierto?), así que Adeo no está en el móvil."
            ));
            m.sirviendo.store(false, Ordering::SeqCst);
            return;
        };
        // La web en vivo, en su propio puerto y origen (`vivo.rs`): se enciende y se apaga con esto.
        {
            let app = app.clone();
            std::thread::spawn(move || crate::vivo::servir(app));
        }
        // Sin bloqueo, para poder apagarlo desde Ajustes sin cerrar la app.
        let _ = escucha.set_nonblocking(true);
        m.despierto.store(no_dormir(true), Ordering::SeqCst);
        while !m.apagar.load(Ordering::SeqCst) {
            match escucha.accept() {
                Ok((mut s, _)) => {
                    if m.conexiones.fetch_add(1, Ordering::SeqCst) >= TOPE_CONEXIONES {
                        m.conexiones.fetch_sub(1, Ordering::SeqCst);
                        let _ = s.set_nonblocking(false);
                        let _ = s.set_write_timeout(Some(Duration::from_secs(1)));
                        let _ = escribir(&mut s, &Respuesta::error(503, "Hay demasiadas conexiones abiertas."));
                        continue;
                    }
                    let app = app.clone();
                    std::thread::spawn(move || {
                        let m = app.state::<Movil>();
                        let _abierta = Abierta(&m.conexiones);
                        let casa = CasaDeVerdad { app: app.clone() };
                        servir_conexion(s, &m.guardia, &casa, &persistir_de_verdad);
                    });
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(120)),
                Err(_) => std::thread::sleep(Duration::from_millis(500)),
            }
        }
        no_dormir(false);
        m.despierto.store(false, Ordering::SeqCst);
        m.sirviendo.store(false, Ordering::SeqCst);
    });
}

/// Mientras el conserje está en el móvil, el PC no se duerme solo: dormido, el
/// móvil no tiene a quién preguntar, y el de Munir se dormía a las 3 h sin
/// tocarlo (`powercfg`, 2026-10-06). La pantalla sí se apaga.
///
/// Es una petición del HILO que llama, así que la hace el del servidor y la
/// suelta al apagarlo; si la app se cierra, Windows la quita con el hilo. Con
/// el reposo moderno (el de su portátil) aguanta lo que dure enchufado y cinco
/// minutos con batería, y no frena la tapa ni el botón de encendido: eso lo
/// decide Microsoft, no Adeorq (learn.microsoft.com, «Prepare software for
/// modern standby» y `SetThreadExecutionState`). En Linux, ver la de abajo.
#[cfg(windows)]
fn no_dormir(si: bool) -> bool {
    use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
    let banderas = if si { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS };
    // Devuelve el estado de antes, o 0 si falla.
    let antes = unsafe { SetThreadExecutionState(banderas) };
    si && antes != 0
}

/// En Linux, un bloqueo de reposo de logind con `systemd-inhibit`, que dura lo
/// que dure el programa que lleva dentro: `tail --pid=<Adeorq>`. Así, si la app
/// muere de golpe, el bloqueo se va con ella y el PC vuelve a poder dormir;
/// medido en Fedora 44 (WSL) el 2026-10-15: con el padre vivo sale en
/// `systemd-inhibit --list`, y a los dos segundos de matarlo ya no está.
///
/// Va en su propio grupo de procesos para poder apagarlo entero (el
/// `systemd-inhibit` y su `tail`). Sin systemd, o si logind no da permiso,
/// `systemd-inhibit` sale enseguida y esto devuelve `false`, como en Windows
/// cuando falla.
///
/// Leído en las fuentes de systemd (v256, v257 y v262), gnome-settings-daemon
/// y PowerDevil el 2026-10-15 (`docs/contexto/movil.md`):
/// - Con systemd 257 o más nuevo frena el reposo por inactividad de GNOME (logind
///   ya no ignora el `block` del mismo usuario y rechaza el `Suspend` de gsd) y
///   el de KDE (PowerDevil ni lo intenta). La tapa duerme igual y la pantalla
///   sí se apaga, como en Windows.
/// - El peaje: mientras sirve, el reposo que pide el usuario desde el menú
///   pide contraseña de administrador en GNOME 50 o más nuevo.
/// - Con systemd 256 o más viejo y GNOME, no frenaba (en KDE sí).
/// - Descartados con su motivo: `block-weak` (logind lo ignora para el mismo
///   usuario y PowerDevil solo mira los `block`) y añadir `idle` (GNOME no lo
///   lee y en KDE no dejaría apagar la pantalla). Quitar el peaje y cubrir 256
///   pide `org.freedesktop.portal.Inhibit`, con una conexión de D-Bus viva.
/// NO PROBADO en un escritorio de verdad: un GNOME con el reposo a un minuto.
#[cfg(not(windows))]
fn no_dormir(si: bool) -> bool {
    use std::os::unix::process::CommandExt;
    use std::process::{Child, Command, Stdio};
    static BLOQUEO: std::sync::Mutex<Option<Child>> = std::sync::Mutex::new(None);

    let mut bloqueo = BLOQUEO.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(mut viejo) = bloqueo.take() {
        // El grupo entero: matar solo `systemd-inhibit` dejaría su `tail` vivo
        // hasta que se cierre la app.
        unsafe { libc::kill(-(viejo.id() as i32), libc::SIGTERM) };
        let _ = viejo.wait();
    }
    if !si {
        return false;
    }
    // En un Mac no hay logind: `caffeinate -i -w <pid>` frena el reposo por
    // inactividad mientras viva el proceso que se le dice, así que, igual que con
    // `tail --pid`, si Adeorq muere el bloqueo se va con ella. NO PROBADO en un Mac.
    #[cfg(target_os = "macos")]
    let mut orden = {
        let mut c = Command::new("caffeinate");
        c.args(["-i", "-w", &std::process::id().to_string()]);
        c
    };
    #[cfg(not(target_os = "macos"))]
    let mut orden = {
        let mut c = Command::new("systemd-inhibit");
        c.args(["--what=sleep", "--who=Adeorq", "--why=Sirve a Adeo en el móvil", "--mode=block", "tail"])
            .arg(format!("--pid={}", std::process::id()))
            .args(["-f", "/dev/null"]);
        c
    };
    let hijo = orden
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn();
    let Ok(mut hijo) = hijo else { return false };
    // Si no puede bloquear, sale en el acto: se le da un momento para saberlo.
    // Si no se puede ni preguntar, se mata el grupo igual, para no dejarlo vivo
    // hasta que se cierre la app.
    std::thread::sleep(Duration::from_millis(300));
    if !matches!(hijo.try_wait(), Ok(None)) {
        unsafe { libc::kill(-(hijo.id() as i32), libc::SIGTERM) };
        let _ = hijo.wait();
        return false;
    }
    *bloqueo = Some(hijo);
    true
}

/// Al abrir la app: lo que se guardó, y si estaba encendido, a servir.
pub fn cargar(app: &tauri::AppHandle) {
    let ajustes = leer_ajustes();
    let encendido = ajustes.encendido;
    *app.state::<Movil>().guardia.lock().unwrap() = Guardia::con(ajustes);
    if encendido {
        arrancar(app);
    }
}

// ─── Lo que ve Ajustes ──────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct DispositivoVisible {
    pub id: String,
    pub nombre: String,
    pub creado: u64,
    pub visto: u64,
    /// Si ese móvil pidió avisos.
    pub avisos: bool,
    /// Es el aparato que pregunta (en «Tus aparatos» de la página; en el PC, nunca).
    pub este: bool,
    /// Si es «por un rato», cuándo se olvida solo (segundos Unix).
    pub hasta: Option<u64>,
}

#[derive(Serialize)]
pub struct CodigoVisible {
    pub valor: String,
    pub quedan: u64,
}

#[derive(Serialize)]
pub struct EstadoMovil {
    pub encendido: bool,
    pub sirviendo: bool,
    /// Mientras sirve, el PC no se duerme solo (Windows, y Linux con systemd 257 o más nuevo).
    pub despierto: bool,
    /// Cuántos móviles pidieron avisos (ver `push.rs`).
    pub avisos: usize,
    pub puerto: u16,
    pub dispositivos: Vec<DispositivoVisible>,
    pub codigo: Option<CodigoVisible>,
}

fn estado(m: &Movil) -> EstadoMovil {
    let mut g = m.guardia.lock().unwrap();
    // Ajustes > Móvil tampoco enseña a los «por un rato» a los que se les acabó.
    let idos = g.caducar(crate::conserje::ahora());
    if !idos.is_empty() {
        persistir_de_verdad(&g.ajustes);
        for n in &idos {
            crate::anotar(&format!("Móvil: «{n}» se olvidó solo: era por un rato"));
        }
    }
    EstadoMovil {
        encendido: g.ajustes.encendido,
        sirviendo: m.sirviendo.load(Ordering::SeqCst),
        despierto: m.despierto.load(Ordering::SeqCst),
        avisos: g.ajustes.dispositivos.iter().filter(|d| d.push.is_some()).count(),
        puerto: puerto().unwrap_or(PUERTO),
        dispositivos: g.visibles(None),
        codigo: g.codigo_visible(Instant::now()).map(|(valor, quedan)| CodigoVisible { valor, quedan }),
    }
}

#[tauri::command(async)]
pub fn movil_estado(state: tauri::State<'_, Movil>) -> EstadoMovil {
    estado(&state)
}

#[tauri::command(async)]
pub fn movil_encender(app: tauri::AppHandle, encendido: bool) -> Result<EstadoMovil, String> {
    let m = app.state::<Movil>();
    {
        let mut g = m.guardia.lock().unwrap();
        g.ajustes.encendido = encendido;
        if !encendido {
            // Apagado, un código a medias no puede seguir valiendo.
            g.codigo = None;
        }
        guardar_ajustes(&g.ajustes)?;
    }
    if encendido {
        arrancar(&app);
    } else {
        m.apagar.store(true, Ordering::SeqCst);
    }
    // Un momento para que el hilo coja (o suelte) el puerto antes de contarlo.
    std::thread::sleep(Duration::from_millis(300));
    Ok(estado(&m))
}

/// El idioma de la app, que solo lo sabe la ventana: la página del móvil habla
/// el mismo. Se manda al abrir y cada vez que cambia en Ajustes, y solo se
/// escribe `movil.json` si cambió.
#[tauri::command(async)]
pub fn movil_idioma(state: tauri::State<'_, Movil>, idioma: String) {
    let mut g = state.guardia.lock().unwrap();
    let ingles = idioma == "en";
    if g.ajustes.ingles != ingles {
        g.ajustes.ingles = ingles;
        persistir_de_verdad(&g.ajustes);
    }
}

#[tauri::command(async)]
pub fn movil_emparejar(state: tauri::State<'_, Movil>) -> Result<CodigoVisible, String> {
    let mut g = state.guardia.lock().unwrap();
    if !g.ajustes.encendido {
        return Err("Enciende primero «Adeo en el móvil».".into());
    }
    let valor = g.nuevo_codigo(Instant::now())?;
    Ok(CodigoVisible { valor, quedan: VIDA_CODIGO.as_secs() })
}

/// El mismo aviso no se manda dos veces en un minuto, aunque la ventana lo pida.
static AVISADOS: Mutex<Vec<(String, Instant)>> = Mutex::new(Vec::new());

/// Un aviso a todos los móviles que los pidieron. Lo llama la ventana con las
/// mismas campanas que el escritorio (`lib/notify.ts`), y el botón de prueba
/// de Ajustes. Devuelve a cuántos se intentó mandar; el envío va aparte, que
/// el servicio de push puede tardar segundos. `tipo` («pregunta», «termino»,
/// «programado») es la clase que cada móvil elige si quiere (`PrefsAvisos`).
#[tauri::command(async)]
pub fn movil_avisar(app: tauri::AppHandle, titulo: String, cuerpo: String, url: Option<String>, tipo: Option<String>) -> usize {
    let subs = {
        let m = app.state::<Movil>();
        let g = m.guardia.lock().unwrap();
        g.suscripciones(tipo.as_deref())
    };
    if subs.is_empty() {
        return 0;
    }
    {
        let mut avisados = AVISADOS.lock().unwrap_or_else(|e| e.into_inner());
        let ahora = Instant::now();
        avisados.retain(|(_, cuando)| ahora.duration_since(*cuando) < Duration::from_secs(60));
        // Con su dirección: dos terminales pueden preguntar lo mismo a la vez.
        let marca = format!("{titulo}\n{cuerpo}\n{}", url.as_deref().unwrap_or("/"));
        if avisados.iter().any(|(m, _)| *m == marca) {
            return 0;
        }
        avisados.push((marca, ahora));
    }
    let url = sellar_aviso(&url.unwrap_or_else(|| "/".into()), crate::conserje::arranque());
    let n = subs.len();
    for (nombre, sub, silencio) in subs {
        let app = app.clone();
        let (titulo, cuerpo, url) = (titulo.clone(), cuerpo.clone(), url.clone());
        tauri::async_runtime::spawn(async move {
            match crate::push::enviar(&sub, &titulo, &cuerpo, &url, silencio).await {
                Ok(crate::push::Entregado::Si) => {}
                Ok(crate::push::Entregado::Caducada) => {
                    // Ese móvil ya no escucha: se le quita el aviso y lo dirá Ajustes.
                    let m = app.state::<Movil>();
                    let mut g = m.guardia.lock().unwrap();
                    if g.caduco_push(&sub.endpoint) {
                        persistir_de_verdad(&g.ajustes);
                    }
                    crate::anotar(&format!("Móvil: la suscripción de avisos de «{nombre}» caducó; que la vuelva a pedir"));
                }
                Ok(crate::push::Entregado::No(codigo)) => {
                    crate::anotar(&format!("Móvil: el servicio de push de «{nombre}» contestó {codigo}"));
                }
                Err(e) => crate::anotar(&format!("Móvil: no se pudo mandar el aviso a «{nombre}»: {e}")),
            }
        });
    }
    n
}

#[tauri::command(async)]
pub fn movil_olvidar(state: tauri::State<'_, Movil>, id: String) -> Result<EstadoMovil, String> {
    if id.trim().len() < 8 {
        return Err("Ese móvil no se reconoce.".into());
    }
    {
        let mut g = state.guardia.lock().unwrap();
        if g.olvidar(id.trim()) {
            guardar_ajustes(&g.ajustes)?;
        }
    }
    Ok(estado(&state))
}

// ─── Tailscale ──────────────────────────────────────────────────────────────

/// El puerto de Tailscale por el que entra el móvil. No el 443: ahí pudo poner
/// Munir (o un agente) otra cosa con `tailscale serve`, y lo que cuelga del
/// mismo host y puerto comparte origen con esta página, o sea que su JS podría
/// leer la clave del móvil del `localStorage`. Un puerto propio es un origen propio.
pub const PUERTO_TAILSCALE: u16 = 8443;

#[derive(Serialize, Default)]
pub struct Tailscale {
    pub instalado: bool,
    pub conectado: bool,
    /// Que `tailscale serve` de verdad lleva `PUERTO_TAILSCALE` hasta el conserje,
    /// leído de su configuración y no de lo que contestó al pedirlo: sin HTTPS
    /// activado en la cuenta, sale bien y no pone nada.
    pub llevado: bool,
    /// `https://tu-pc.xxxx.ts.net:8443`, si Tailscale dice su nombre.
    pub direccion: Option<String>,
    /// Lo que ya ocupa ese puerto de Tailscale, si no es el conserje: no se pisa.
    pub ajeno: Option<String>,
    /// En Linux, tu usuario no puede tocar `serve` sin ser el operador.
    pub denegado: bool,
    /// Lo que contestó `tailscale serve`, tal cual: si pide activar HTTPS en tu
    /// cuenta, trae el enlace.
    pub salida: String,
    /// Los móviles de tu red de Tailscale y si están conectados ahora. Un móvil
    /// con Tailscale apagado no llega a la dirección, y desde él no se ve por qué.
    pub moviles: Vec<MovilEnTailscale>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct MovilEnTailscale {
    pub nombre: String,
    pub en_linea: bool,
    /// La última vez que Tailscale lo vio, en segundos Unix; 0 si no lo dice.
    pub visto: u64,
}

pub(crate) fn tailscale_exe() -> Option<PathBuf> {
    let nombre = if cfg!(windows) { "tailscale.exe" } else { "tailscale" };
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            let p = dir.join(nombre);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    // Donde lo deja su instalador en Windows: el PATH de una app que ya estaba
    // abierta al instalarlo no se entera.
    if !cfg!(windows) {
        return None;
    }
    let programas = std::env::var_os("ProgramW6432")
        .or_else(|| std::env::var_os("ProgramFiles"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
    Some(programas.join("Tailscale").join("tailscale.exe")).filter(|p| p.is_file())
}

/// Lo que dijo un programa por cada salida, por separado: un aviso en la de
/// errores no tiene que estropear el JSON de la normal.
pub(crate) struct Dijo {
    bien: bool,
    pub(crate) normal: String,
    errores: String,
}

impl Dijo {
    pub(crate) fn todo(&self) -> String {
        format!("{}\n{}", self.normal, self.errores).trim().to_string()
    }
}

/// Lanza, espera con tope y devuelve lo que dijo.
pub(crate) fn correr(exe: &PathBuf, args: &[&str], tope: Duration) -> Result<Dijo, String> {
    let mut hijo = std::process::Command::new(exe)
        .args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .sin_ventana()
        .spawn()
        .map_err(|e| format!("no he podido lanzar Tailscale: {e}"))?;
    let mut out = hijo.stdout.take();
    let mut err = hijo.stderr.take();
    let lector_out = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(o) = out.as_mut() {
            let _ = o.read_to_string(&mut s);
        }
        s
    });
    let lector_err = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(e) = err.as_mut() {
            let _ = e.read_to_string(&mut s);
        }
        s
    });
    let inicio = Instant::now();
    let bien = loop {
        match hijo.try_wait() {
            Ok(Some(st)) => break st.success(),
            Ok(None) if inicio.elapsed() < tope => std::thread::sleep(Duration::from_millis(100)),
            _ => {
                let _ = hijo.kill();
                let _ = hijo.wait();
                break false;
            }
        }
    };
    Ok(Dijo { bien, normal: lector_out.join().unwrap_or_default(), errores: lector_err.join().unwrap_or_default() })
}

/// Si está conectado y el nombre de este PC en Tailscale, de `tailscale status --json`.
pub fn direccion_de_estado(json_estado: &str) -> (bool, Option<String>) {
    let v: Value = serde_json::from_str(json_estado).unwrap_or(Value::Null);
    let conectado = v["BackendState"].as_str() == Some("Running");
    let dns = v["Self"]["DNSName"].as_str().unwrap_or("").trim_end_matches('.').to_string();
    (conectado, (!dns.is_empty()).then_some(dns))
}

/// Los móviles (Android e iOS) de los aparatos de tu red en `tailscale status
/// --json`: su `Peer` va de clave del nodo a un `ipnstate.PeerStatus`, con su
/// `OS`, `Online` y `LastSeen`. Los conectados primero.
pub fn moviles_de_estado(json_estado: &str) -> Vec<MovilEnTailscale> {
    let v: Value = serde_json::from_str(json_estado).unwrap_or(Value::Null);
    let mut moviles: Vec<MovilEnTailscale> = v["Peer"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(_, p)| p)
        .filter(|p| matches!(p["OS"].as_str().map(str::to_ascii_lowercase).as_deref(), Some("android" | "ios")))
        .map(|p| MovilEnTailscale {
            nombre: p["HostName"].as_str().unwrap_or("").trim().to_string(),
            en_linea: p["Online"].as_bool().unwrap_or(false),
            visto: p["LastSeen"].as_str().and_then(crate::sessions::iso_a_segundos).unwrap_or(0),
        })
        .collect();
    moviles.sort_by(|a, b| b.en_linea.cmp(&a.en_linea).then(b.visto.cmp(&a.visto)));
    moviles
}

/// Lo que hay puesto en `PUERTO_TAILSCALE`.
#[derive(Debug, Default, PartialEq)]
pub struct Puesto {
    /// La raíz va al conserje.
    pub nuestro: bool,
    /// Lo primero que hay ahí y no es el conserje, como «/ruta → destino».
    pub ajeno: Option<String>,
}

/// Si ese `Proxy` de `tailscale serve` lleva a este PC, al puerto `local`.
fn lleva_a(proxy: &str, local: u16) -> bool {
    let p = proxy.trim().trim_end_matches('/');
    let p = p.strip_prefix("http://").unwrap_or(p);
    p == format!("127.0.0.1:{local}") || p == format!("localhost:{local}") || p == local.to_string()
}

/// De `tailscale serve status --json`, que es su `ipn.ServeConfig` tal cual:
/// `TCP` va de puerto a qué se hace con él, y `Web` de «nombre:puerto» a sus
/// rutas, cada una con su `Proxy`, `Path` o `Text`.
pub fn en_el_puerto(json_serve: &str) -> Puesto {
    en_el_puerto_de(json_serve, PUERTO_TAILSCALE, PUERTO)
}

/// Lo mismo para cualquier puerto de Tailscale y el puerto de este PC al que
/// tiene que llevar: la web en vivo va por el 8444 hasta su proxy (`vivo.rs`).
pub fn en_el_puerto_de(json_serve: &str, puerto_ts: u16, local: u16) -> Puesto {
    let v: Value = serde_json::from_str(json_serve).unwrap_or(Value::Null);
    let puerto = puerto_ts.to_string();
    let mut puesto = Puesto::default();
    if let Some(destino) = v["TCP"][&puerto]["TCPForward"].as_str().filter(|d| !d.is_empty()) {
        puesto.ajeno = Some(format!("tcp → {destino}"));
    }
    let sufijo = format!(":{puerto}");
    for (host, web) in v["Web"].as_object().into_iter().flatten() {
        if !host.ends_with(&sufijo) {
            continue;
        }
        for (ruta, h) in web["Handlers"].as_object().into_iter().flatten() {
            let proxy = h["Proxy"].as_str().unwrap_or("");
            if ruta == "/" && lleva_a(proxy, local) {
                puesto.nuestro = true;
            } else if puesto.ajeno.is_none() {
                let que = [proxy, h["Path"].as_str().unwrap_or("")].into_iter().find(|s| !s.is_empty()).unwrap_or("un texto");
                puesto.ajeno = Some(format!("{ruta} → {que}"));
            }
        }
    }
    puesto
}

/// Mira Tailscale y, si se pide, lleva el conserje a tu red con
/// `tailscale serve --bg`. Deja la configuración puesta en Tailscale, no en
/// Adeorq: sobrevive a reinicios y se quita con `tailscale serve --https=8443 off`.
#[tauri::command(async)]
pub fn movil_tailscale(conectar: bool) -> Tailscale {
    let Some(exe) = tailscale_exe() else { return Tailscale::default() };
    let mut t = Tailscale { instalado: true, ..Default::default() };
    let Ok(estado) = correr(&exe, &["status", "--json"], Duration::from_secs(8)) else { return t };
    let (conectado, nombre) = direccion_de_estado(&estado.normal);
    t.conectado = conectado;
    t.direccion = nombre.map(|n| format!("https://{n}:{PUERTO_TAILSCALE}"));
    t.moviles = moviles_de_estado(&estado.normal);
    if !conectado {
        return t;
    }
    let mirar = || {
        correr(&exe, &["serve", "status", "--json"], Duration::from_secs(8))
            .map(|d| en_el_puerto(&d.normal))
            .unwrap_or_default()
    };
    let mut puesto = mirar();
    // Lo que ya ocupa el puerto no se pisa: `serve` lo reemplazaría sin preguntar.
    if conectar && !puesto.nuestro && puesto.ajeno.is_none() {
        let https = format!("--https={PUERTO_TAILSCALE}");
        // Con un `ADEORQ_MOVIL_PUERTO` mal escrito no se le pone a Tailscale el 3013 de la de verdad.
        let destino = match puerto() {
            Ok(p) => format!("http://127.0.0.1:{p}"),
            Err(e) => {
                t.salida = e;
                return t;
            }
        };
        match correr(&exe, &["serve", "--bg", &https, &destino], Duration::from_secs(20)) {
            Ok(d) => {
                t.salida = d.todo();
                t.denegado = t.salida.to_ascii_lowercase().contains("denied");
                // Sin HTTPS en la cuenta, `serve` se puede quedar esperando a que
                // lo actives, y a los 20 s se le corta sin que haya puesto nada.
                if !d.bien && t.salida.is_empty() {
                    t.salida = "Tailscale no contestó en 20 s.".into();
                }
            }
            Err(e) => t.salida = e,
        }
        puesto = mirar();
    }
    t.llevado = puesto.nuestro;
    t.ajeno = puesto.ajeno;
    t
}

// ─── Pruebas ────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn el_puerto_del_movil_es_el_3013_salvo_que_se_diga_otro_y_uno_malo_no_cae_en_el_3013() {
        assert_eq!(puerto_de(None), Ok(3013));
        assert_eq!(puerto_de(Some("47813")), Ok(47813));
        assert_eq!(puerto_de(Some(" 47813 ")), Ok(47813));
        for mal in ["", "0", "abc", "70000", "-1", "3013x"] {
            assert!(puerto_de(Some(mal)).is_err(), "«{mal}» no es un puerto y no tenía que valer");
        }
    }

    #[test]
    fn solo_este_pc_o_un_nombre_de_tailscale() {
        for bien in ["127.0.0.1:3013", "localhost:3013", "localhost", "mi-pc.tail1234.ts.net", "Mi-PC.tail1234.TS.NET:443"] {
            assert!(host_valido(bien), "{bien} tenía que valer");
        }
        for mal in ["", "evil.com", "127.0.0.1.evil.com", "ts.net", ".ts.net", "evil.com:3013", "10.0.0.5:3013"] {
            assert!(!host_valido(mal), "{mal} no tenía que valer");
        }
    }

    #[test]
    fn el_origen_tiene_que_ser_el_mismo_sitio() {
        assert!(origen_valido("https://mi-pc.tail1234.ts.net", "mi-pc.tail1234.ts.net"));
        assert!(origen_valido("http://127.0.0.1:3013", "127.0.0.1:3013"));
        assert!(!origen_valido("https://evil.com", "127.0.0.1:3013"));
        assert!(!origen_valido("null", "127.0.0.1:3013"));
    }

    #[test]
    fn un_codigo_bueno_da_una_clave_y_la_clave_abre() {
        let mut g = Guardia::default();
        let t = Instant::now();
        let codigo = g.nuevo_codigo(t).unwrap();
        assert_eq!(codigo.len(), 6);
        let clave = g.emparejar(&codigo, "Mi Android", t, 100).unwrap();
        assert!(clave.len() >= 40, "32 bytes en base64 son 43 letras");
        assert_eq!(g.quien(&clave, 101).map(|(n, _)| n), Some("Mi Android".to_string()));
        assert_eq!(g.quien("otra-clave", 101), None);
        assert!(!g.ajustes.dispositivos[0].huella.contains(&clave), "en disco solo va la huella");
        assert!(g.emparejar(&codigo, "Otro", t, 100).is_err(), "un código sirve una vez");
    }

    #[test]
    fn cinco_fallos_queman_el_codigo_aunque_luego_se_acierte() {
        let mut g = Guardia::default();
        let t = Instant::now();
        let codigo = g.nuevo_codigo(t).unwrap();
        let malo = if codigo == "000000" { "111111" } else { "000000" };
        for _ in 0..INTENTOS {
            assert!(g.emparejar(malo, "x", t, 0).is_err());
        }
        assert!(g.emparejar(&codigo, "x", t, 0).is_err(), "seis cifras no aguantan que se prueben todas");
        assert!(g.ajustes.dispositivos.is_empty());
    }

    #[test]
    fn un_codigo_caducado_no_vale() {
        let mut g = Guardia::default();
        let t = Instant::now();
        let codigo = g.nuevo_codigo(t).unwrap();
        assert!(g.emparejar(&codigo, "x", t + VIDA_CODIGO, 0).is_err());
    }

    #[test]
    fn visto_se_apunta_cada_minuto_y_no_en_cada_peticion() {
        let mut g = Guardia::default();
        let t = Instant::now();
        let codigo = g.nuevo_codigo(t).unwrap();
        let clave = g.emparejar(&codigo, "x", t, 1000).unwrap();
        assert_eq!(g.quien(&clave, 1010).map(|(_, a)| a), Some(false));
        assert_eq!(g.quien(&clave, 1000 + APUNTAR_VISTO).map(|(_, a)| a), Some(true));
    }

    /// Una lectura que suelta los bytes de a poco, como un socket de verdad.
    struct AGotas(Vec<u8>, usize);
    impl Read for AGotas {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let n = (self.0.len() - self.1).min(7).min(buf.len());
            buf[..n].copy_from_slice(&self.0[self.1..self.1 + n]);
            self.1 += n;
            Ok(n)
        }
    }

    #[test]
    fn la_peticion_se_lee_aunque_llegue_a_trozos() {
        let crudo = b"POST /api/enviar?x=a%20b&y=c+d HTTP/1.1\r\nHost: 127.0.0.1:3013\r\nContent-Length: 11\r\n\r\n{\"id\":\"ab\"}";
        let p = leer_peticion(&mut AGotas(crudo.to_vec(), 0)).unwrap();
        assert_eq!(p.metodo, "POST");
        assert_eq!(p.ruta, "/api/enviar");
        assert_eq!(p.consulta.get("x").map(String::as_str), Some("a b"));
        assert_eq!(p.consulta.get("y").map(String::as_str), Some("c d"));
        assert_eq!(p.cabeceras.get("host").map(String::as_str), Some("127.0.0.1:3013"));
        assert_eq!(p.cuerpo, b"{\"id\":\"ab\"}");
    }

    #[test]
    fn un_por_ciento_raro_no_tumba_el_hilo() {
        assert_eq!(descodificar("a%C3%B1o", false), "año");
        assert_eq!(descodificar("%é", false), "%é");
        assert_eq!(descodificar("100%", false), "100%");
        assert_eq!(descodificar("%zz", false), "%zz");
    }

    #[test]
    fn lo_desmedido_se_corta_antes_de_leerlo() {
        let grande = format!("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n", TOPE_CUERPO + 1);
        assert_eq!(leer_peticion(&mut AGotas(grande.into_bytes(), 0)).unwrap_err().0, 413);
        let cabecera_eterna = format!("GET / HTTP/1.1\r\nX: {}", "a".repeat(TOPE_CABECERAS + 10));
        assert_eq!(leer_peticion(&mut AGotas(cabecera_eterna.into_bytes(), 0)).unwrap_err().0, 431);
        let troceado = b"POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n";
        assert_eq!(leer_peticion(&mut AGotas(troceado.to_vec(), 0)).unwrap_err().0, 411);
    }

    #[derive(Default)]
    struct CasaDeMentira {
        enviados: RefCell<Vec<Value>>,
        /// Los paneles que tienen terminal.
        abiertos: RefCell<Vec<u32>>,
        /// Para que dos pruebas de decisiones no compartan carpeta: corren a la vez.
        sitio: &'static str,
        /// La foto de fondo del PC, si la prueba le pone una.
        fondo: Option<PathBuf>,
        /// Lo que llega al rastro cuando un aparato pide un código: quién lo pidió.
        pedidos: RefCell<Vec<String>>,
        /// Lo que llega al rastro cuando un aparato sale de la lista sin el PC.
        cambios: RefCell<Vec<String>>,
        /// Lo que se le ha pedido al modo dormir, y cómo está.
        dormir: RefCell<Vec<bool>>,
        dormido: std::cell::Cell<bool>,
    }
    impl Casa for CasaDeMentira {
        fn voz_a_texto(&self, muestras: &[i16]) -> Result<String, String> {
            Ok(format!("/dicho {}", muestras.len()))
        }
        fn codigo_pedido(&self, por: &str) {
            self.pedidos.borrow_mut().push(por.to_string());
        }
        fn aparatos_cambian(&self, linea: &str) {
            self.cambios.borrow_mut().push(linea.to_string());
        }
        fn dormir(&self) -> crate::dormir::Estado {
            crate::dormir::Estado { disponible: true, puesto: self.dormido.get(), ..Default::default() }
        }
        fn dormir_poner(&self, si: bool) -> Result<crate::dormir::Hecho, String> {
            self.dormir.borrow_mut().push(si);
            if self.sitio == "dormir-falla" {
                return Err("No he podido poner las pantallas en negro.".into());
            }
            self.dormido.set(si);
            Ok(crate::dormir::Hecho { estado: self.dormir(), brillo: (!si).then_some(true) })
        }
        fn lista(&self) -> Value {
            json!([{ "id": "abc", "titulo": "Una" }])
        }
        fn leer(&self, id: &str) -> Result<Value, String> {
            if id == "abc" { Ok(json!({ "id": "abc", "turnos": [] })) } else { Err("no existe".into()) }
        }
        fn ventana(&self, clase: &str, datos: Value) -> Result<Value, String> {
            if clase == "enviar" || clase == "escribir" || clase == "tecla" || clase == "abrir" || clase == "seguir" {
                self.enviados.borrow_mut().push(datos.clone());
            }
            if clase == "seguir" {
                return if datos["id"] == "s-1" { Ok(json!({ "panel": 4 })) } else { Err("Esa sesión ya no está en tu PC.".into()) };
            }
            if clase == "sesiones" {
                return Ok(json!({ "sesiones": [{ "id": "s-1", "titulo": "Arreglar el lienzo", "carpeta": "C:\\p\\uno", "panel": null }] }));
            }
            if clase == "abrir" {
                return if datos["carpeta"] == "C:\\p\\uno" { Ok(json!({ "panel": 9 })) } else { Err("Esa carpeta no es uno de tus proyectos.".into()) };
            }
            if clase == "proyectos" {
                return Ok(json!({ "proyectos": [{ "nombre": "uno", "carpeta": "C:\\p\\uno", "cuando": 1_760_000_000 }] }));
            }
            if clase == "terminales" {
                return Ok(json!({ "terminales": [
                    { "panel": 1, "carpeta": "C:\\p\\uno", "sesion": "s-1" },
                    { "panel": 2, "carpeta": "C:\\p\\dos", "sesion": null },
                ] }));
            }
            if clase == "programas" {
                return Ok(json!({ "programas": [{ "id": "claude", "nombre": "Claude", "modelo": true }, { "id": "codex", "nombre": "Codex", "modelo": true }] }));
            }
            Ok(json!({ "estados": {} }))
        }
        fn actividad(&self, _: &str, sesion: &str) -> Option<u64> {
            (sesion == "s-1").then_some(1_760_000_000_000)
        }
        fn mejorar(&self, texto: &str) -> Result<String, String> {
            Ok(format!("{texto}, mejorado"))
        }
        fn router(&self, _: &str, _: bool) -> Result<(), String> {
            Ok(())
        }
        fn olvidar(&self, id: &str) -> Result<(), String> {
            self.enviados.borrow_mut().push(json!({ "olvidar": id }));
            Ok(())
        }
        fn programados(&self) -> Result<Value, String> {
            Ok(json!({ "puede": true, "reloj": true, "encargos": [{ "id": "p1", "nombre": "Repaso" }] }))
        }
        fn fondo(&self) -> Option<PathBuf> {
            self.fondo.clone()
        }
        fn cerebro(&self, _: &str, cerebro: &str) -> Result<(), String> {
            if cerebro == "opus" { Ok(()) } else { Err("no es de la lista".into()) }
        }
        fn fijo(&self, _: &str, modelo: &str) -> Result<(), String> {
            if modelo == "haiku" { Ok(()) } else { Err("no es de la lista".into()) }
        }
        fn pensador(&self, _: &str, pensador: &str) -> Result<(), String> {
            if pensador == "codex" { Ok(()) } else { Err("no es de la lista".into()) }
        }
        fn programa(&self, _: &str, programa: &str) -> Result<(), String> {
            if programa.is_empty() || programa == "codex" { Ok(()) } else { Err("no es un programa".into()) }
        }
        fn pensadores(&self) -> Value {
            json!([{ "id": "claude", "modelos": { "haiku": "haiku", "sonnet": "sonnet", "opus": "opus" }, "instalado": true }])
        }
        fn parar(&self, _: &str) {}
        fn sesion(&self, _: &str, _: &str) -> Result<Value, String> {
            Ok(json!([{ "rol": "tu", "texto": "hola", "hora": "", "herramientas": [], "pasos": [] }]))
        }
        fn lo_de_antes(&self, cual: LoDeAntes, _: &str, _: &str, antes: u64) -> Result<Value, String> {
            Ok(match cual {
                LoDeAntes::Chat => json!({ "turnos": [], "desde": antes }),
                LoDeAntes::Pantalla => json!({ "piezas": [], "desde": antes }),
            })
        }
        fn adjuntos(&self) -> Result<PathBuf, String> {
            let dir = std::env::temp_dir().join("adeorq-movil-adjuntos");
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            Ok(dir)
        }
        fn decisiones(&self) -> Result<PathBuf, String> {
            Ok(std::env::temp_dir().join(format!("adeorq-movil-decisiones-{}{}", std::process::id(), self.sitio)))
        }
        fn compartidos(&self) -> Result<PathBuf, String> {
            Ok(std::env::temp_dir().join(format!("adeorq-movil-compartidos-{}{}", std::process::id(), self.sitio)).join("almacen"))
        }
        fn raices_compartibles(&self) -> Vec<PathBuf> {
            self.compartidos().ok().and_then(|d| d.parent()?.canonicalize().ok()).into_iter().collect()
        }
        fn capturar_web(&self, puerto: u16, camino: &str) -> Result<Vec<u8>, String> {
            Ok(format!("PNG de {puerto}{camino}").into_bytes())
        }
        fn fabricar_foto(&self, c: &crate::compartidos::Compartido) -> Result<Vec<u8>, String> {
            if c.tipo == crate::compartidos::Tipo::Web { Err("está parada".into()) } else { Ok(format!("foto de {}", c.titulo).into_bytes()) }
        }
        fn arranque(&self) -> u64 {
            77
        }
        fn paneles_abiertos(&self) -> Vec<u32> {
            self.abiertos.borrow().clone()
        }
    }

    /// Una decisión de un agente se lista, se lee, se contesta una vez desde un
    /// móvil emparejado y su respuesta se teclea en la terminal que preguntó;
    /// de otro arranque, no se teclea en ninguna.
    #[test]
    fn el_chat_que_no_cambia_no_se_vuelve_a_mandar() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let leer = |ruta: &str| {
            let r = atender(&pedir("GET", ruta, c, ""), &g, &casa, &nada, reloj);
            assert_eq!(r.estado, 200);
            serde_json::from_slice::<Value>(&r.cuerpo).unwrap()
        };
        // Sin `si`, como siempre: la lista de turnos (la vista de solo leer).
        assert_eq!(leer("/api/sesion?cwd=C:%5Cp&id=s1")[0]["texto"], "hola");
        // Con `si` vacío, los turnos con su firma; con esa firma, solo «igual».
        let primera = leer("/api/sesion?cwd=C:%5Cp&id=s1&si=");
        let firma = primera["firma"].as_str().unwrap().to_owned();
        assert_eq!(primera["turnos"][0]["texto"], "hola");
        let segunda = leer(&format!("/api/sesion?cwd=C:%5Cp&id=s1&si={firma}"));
        assert_eq!(segunda, json!({ "firma": firma, "igual": true }));
        assert!(serde_json::to_vec(&segunda).unwrap().len() < 64, "lo que viaja cuando nada cambia");
        // Una firma vieja trae los turnos otra vez.
        assert!(leer("/api/sesion?cwd=C:%5Cp&id=s1&si=0000000000000000")["turnos"].is_array());
        // Y lo de antes va por su camino, con dónde sigue.
        assert_eq!(leer("/api/sesion?cwd=C:%5Cp&id=s1&antes=900"), json!({ "turnos": [], "desde": 900 }));
        assert_eq!(leer("/api/historia?cwd=C:%5Cp&id=s1&antes=900"), json!({ "piezas": [], "desde": 900 }));
    }

    /// Con el agente trabajando la conversación cambia en cada paso, y entera son
    /// 170 KB cada 3 s: viaja solo desde lo último que el móvil ya tiene.
    #[test]
    fn de_una_conversacion_que_crece_viaja_solo_lo_ultimo() {
        let turnos = |n: u64| Value::from_iter((1..=n).map(|i| json!({ "pos": i * 10, "texto": format!("t{i}") })));
        let pide = |v: Value, si: &str, tras: &str| lo_que_cambia(v, "turnos", "pos", &HashMap::from([("si".into(), si.into()), ("tras".into(), tras.into())]));
        let entera = pide(turnos(5), "", "");
        assert_eq!(entera["turnos"].as_array().unwrap().len(), 5);
        assert!(entera.get("tras").is_none());
        let firma = entera["firma"].as_str().unwrap();
        // El último puede haber crecido: va otra vez, con lo que venga detrás.
        let nueva = pide(turnos(7), firma, "50");
        assert_eq!((&nueva["tras"], nueva["turnos"].as_array().unwrap().iter().map(|t| t["pos"].as_u64().unwrap()).collect::<Vec<_>>()), (&json!(50), vec![50, 60, 70]));
        assert_eq!(pide(turnos(5), firma, "50")["igual"], true);
        // Uno que ya no está entre los que se leen: entera.
        assert!(pide(turnos(7), firma, "15").get("tras").is_none());
        assert_eq!(pide(turnos(7), firma, "0")["turnos"].as_array().unwrap().len(), 7);
    }

    /// El modo dormir pasa por la misma puerta que lo demás, y solo entiende un sí o un no.
    #[test]
    fn el_modo_dormir_solo_lo_toca_un_movil_emparejado_y_con_un_si_o_un_no() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let ir = |metodo: &str, c: Option<&str>, cuerpo: &str| {
            atender(&pedir(metodo, "/api/dormir", c, cuerpo), &g, &casa, &nada, (Instant::now(), 10))
        };
        let (c, si) = (Some(clave.as_str()), r#"{"puesto":true}"#);
        for fuera in [None, Some(""), Some("inventada")] {
            assert_eq!(ir("GET", fuera, "").estado, 401);
            assert_eq!(ir("POST", fuera, si).estado, 401);
        }
        // Otra web abierta en el PC, u otro dominio apuntado aquí, tampoco: ni con la clave.
        for (cabecera, valor, estado) in [("origin", "https://otra.web", 403), ("host", "otra.web", 421)] {
            let mut p = pedir("POST", "/api/dormir", c, si);
            p.cabeceras.insert(cabecera.into(), valor.into());
            assert_eq!(atender(&p, &g, &casa, &nada, (Instant::now(), 10)).estado, estado);
        }
        // Una petición rara no hace nada.
        for raro in ["", "{}", "puesto", "[true]", r#"{"puesto":"true"}"#, r#"{"puesto":1}"#, r#"{"puesto":null}"#, r#"{"orden":"shutdown"}"#] {
            assert_eq!(ir("POST", c, raro).estado, 400, "{raro}");
        }
        for metodo in ["PUT", "DELETE"] {
            assert_eq!(ir(metodo, c, si).estado, 405);
        }
        assert!(casa.dormir.borrow().is_empty(), "nada de lo anterior ha llegado al PC");

        assert_eq!(cuerpo_de(&ir("GET", c, ""))["puesto"], false);
        // Lo que venga de más no viaja: llega el sí, y nada más.
        assert_eq!(cuerpo_de(&ir("POST", c, r#"{"puesto":true,"orden":"calc.exe","ruta":"C:\\x"}"#))["puesto"], true);
        assert_eq!(cuerpo_de(&ir("GET", c, ""))["puesto"], true);
        let quitado = cuerpo_de(&ir("POST", c, r#"{"puesto":false}"#));
        assert_eq!((quitado["puesto"].clone(), quitado["brillo"].clone()), (json!(false), json!(true)));
        assert_eq!(*casa.dormir.borrow(), [true, false]);

        let falla = CasaDeMentira { sitio: "dormir-falla", ..Default::default() };
        let r = atender(&pedir("POST", "/api/dormir", c, si), &g, &falla, &nada, (Instant::now(), 10));
        assert_eq!(r.estado, 502, "si el PC no pudo, se dice");
        assert_eq!(cuerpo_de(&r)["error"], "No he podido poner las pantallas en negro.");
    }

    /// Tu lista (`tareas.rs`) solo la ve y la contesta un móvil emparejado.
    #[test]
    fn lo_tuyo_de_hoy_solo_lo_ve_un_movil_emparejado() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let ir = |metodo: &str, ruta: &str, c: Option<&str>| atender(&pedir(metodo, ruta, c, r#"{"clave":"c:uno"}"#), &g, &casa, &nada, (Instant::now(), 10)).estado;
        let c = Some(clave.as_str());
        for (metodo, ruta) in [("GET", "/api/tarea?clave=c:uno"), ("POST", "/api/tarea/contestar")] {
            assert_eq!(ir(metodo, ruta, None), 401);
            assert_eq!(ir(metodo, ruta, Some("inventada")), 401);
        }
        assert_eq!(ir("GET", "/api/tarea?clave=c:uno", c), 404, "la casa de mentira no tiene lista");
        assert_eq!(ir("POST", "/api/tarea/contestar", c), 502);
        assert_eq!(ir("DELETE", "/api/tarea", c), 405);
    }

    #[test]
    fn una_decision_se_contesta_desde_el_movil_y_vuelve_a_su_terminal() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let dir = casa.decisiones().unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let pedido: crate::decisiones::Pedido = serde_json::from_value(json!({
            "titulo": "Diseño", "panel": 4,
            "preguntas": [{ "titulo": "La barra", "opciones": [{ "texto": "Como está" }, { "texto": "La de la portada", "recomendada": true }] }]
        }))
        .unwrap();
        let d = crate::decisiones::crear(&dir, crate::decisiones::validar(&pedido, 5000, 77).unwrap()).unwrap();
        let mut viejo = pedido.clone();
        viejo.titulo = "De ayer".into();
        let ayer = crate::decisiones::crear(&dir, crate::decisiones::validar(&viejo, 4000, 12).unwrap()).unwrap();

        assert_eq!(atender(&pedir("GET", "/api/decisiones", None, ""), &g, &casa, &nada, reloj).estado, 401);
        let lista = cuerpo_de(&atender(&pedir("GET", "/api/decisiones", c, ""), &g, &casa, &nada, reloj));
        assert_eq!(lista["decisiones"].as_array().unwrap().len(), 2);
        let una = atender(&pedir("GET", &format!("/api/decision?id={}", d.id), c, ""), &g, &casa, &nada, reloj);
        assert_eq!(cuerpo_de(&una)["preguntas"][0]["opciones"][1]["recomendada"], true);
        assert_eq!(atender(&pedir("GET", "/api/decision?id=../movil", c, ""), &g, &casa, &nada, reloj).estado, 404);

        let responde = |id: &str, n: u64| {
            let cuerpo = json!({ "id": id, "elecciones": { "A": { "opcion": n } } }).to_string();
            atender(&pedir("POST", "/api/decision/responder", c, &cuerpo), &g, &casa, &nada, reloj)
        };
        assert_eq!(responde(&d.id, 9).estado, 400, "una opción que no existe");
        let r = responde(&d.id, 2);
        assert_eq!((r.estado, cuerpo_de(&r)["entregada"].clone()), (200, json!(true)));
        let escrito = casa.enviados.borrow().last().cloned().unwrap();
        assert_eq!(escrito["panel"], 4);
        assert!(escrito["texto"].as_str().unwrap().contains("opción 2, «La de la portada»"));
        assert!(escrito["texto"].as_str().unwrap().starts_with("[móvil] Munir ha contestado"), "contestada desde el móvil, con su marca: {escrito}");
        assert_eq!(responde(&d.id, 1).estado, 409, "contestada no se vuelve a contestar");
        // La de otro arranque se guarda, pero no se teclea en el panel 4 de hoy.
        let antes = casa.enviados.borrow().len();
        let r = responde(&ayer.id, 1);
        assert_eq!((r.estado, cuerpo_de(&r)["entregada"].clone()), (200, json!(false)));
        assert_eq!(casa.enviados.borrow().len(), antes);
        assert_eq!(atender(&pedir("GET", "/api/decision/responder", c, ""), &g, &casa, &nada, reloj).estado, 405);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Munir, 2026-11-19: «Tiene que haber una manera la cual se puedan ver las
    /// imagenes de las decisiones». El móvil las pide con su clave, por el id de
    /// la decisión y el número de la imagen; nunca una ruta.
    #[test]
    fn la_imagen_de_una_decision_solo_se_ve_emparejado_y_por_su_numero() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira { sitio: "-imagenes", ..Default::default() };
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let dir = casa.decisiones().unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let raiz = std::env::temp_dir().join(format!("adeorq-movil-imagenes-raiz-{}", std::process::id()));
        std::fs::create_dir_all(&raiz).unwrap();
        let mut foto = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        foto.extend(390u32.to_be_bytes());
        foto.extend(844u32.to_be_bytes());
        foto.extend([8, 6, 0, 0, 0, 0, 0, 0, 0]);
        std::fs::write(raiz.join("variante.png"), &foto).unwrap();
        let pedido: crate::decisiones::Pedido = serde_json::from_value(json!({
            "titulo": "Diseño", "panel": 4,
            "preguntas": [{ "titulo": "La barra", "opciones": [
                { "texto": "Como está" },
                { "texto": "La de la portada", "imagen": raiz.join("variante.png").display().to_string() }
            ] }]
        }))
        .unwrap();
        let mut d = crate::decisiones::validar(&pedido, 5000, 77).unwrap();
        let imagenes = crate::decisiones::preparar_imagenes(&pedido, &mut d, &[raiz.canonicalize().unwrap()]).unwrap();
        let d = crate::decisiones::crear_con_imagenes(&dir, d, imagenes).unwrap();

        // La decisión dice qué opción la lleva, su número y su tamaño.
        let una = cuerpo_de(&atender(&pedir("GET", &format!("/api/decision?id={}", d.id), c, ""), &g, &casa, &nada, reloj));
        assert_eq!(una["preguntas"][0]["opciones"][1]["imagen"], json!({ "n": 1, "tipo": "image/png", "ancho": 390, "alto": 844 }));
        assert!(una["preguntas"][0]["opciones"][0].get("imagen").is_none());

        let ver = |consulta: &str, c: Option<&str>| atender(&pedir("GET", &format!("/api/decision/imagen?{consulta}"), c, ""), &g, &casa, &nada, reloj);
        assert_eq!(ver(&format!("id={}&n=1", d.id), None).estado, 401);
        assert_eq!(ver(&format!("id={}&n=1", d.id), Some("inventada")).estado, 401);
        let r = ver(&format!("id={}&n=1", d.id), c);
        assert_eq!((r.estado, r.tipo, r.cuerpo.as_slice()), (200, "image/png", foto.as_slice()));
        for mala in [format!("id={}&n=2", d.id), format!("id={}&n=x", d.id), format!("id={}", d.id), "id=../movil&n=1".into(), "id=d1&n=1".into()] {
            assert_eq!(ver(&mala, c).estado, 404, "{mala}");
        }
        assert_eq!(cuerpo_de(&ver(&format!("id={}&n=2", d.id), c))["error"], "Esa imagen ya no está.");
        assert_eq!(atender(&pedir("POST", "/api/decision/imagen", c, "{}"), &g, &casa, &nada, reloj).estado, 405);
        // El original se puede borrar: el móvil ve la copia.
        std::fs::remove_file(raiz.join("variante.png")).unwrap();
        assert_eq!(ver(&format!("id={}&n=1", d.id), c).estado, 200);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// Cada decisión dice si alguien la espera todavía: la de una terminal
    /// abierta sí, la de una cerrada o de otro arranque no. Descartarla la
    /// quita de en medio, y solo a la que seguía esperando se le avisa.
    #[test]
    fn una_decision_dice_si_sigue_viva_y_se_puede_descartar() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira { sitio: "-vigencia", ..Default::default() };
        casa.abiertos.borrow_mut().push(4);
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let dir = casa.decisiones().unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let pedir_una = |titulo: &str, panel: u32, ahora: u64, arranque: u64| {
            let pedido: crate::decisiones::Pedido = serde_json::from_value(json!({
                "titulo": titulo, "panel": panel,
                "preguntas": [{ "titulo": "¿Cuál?", "opciones": [{ "texto": "Una" }, { "texto": "Otra" }] }]
            }))
            .unwrap();
            crate::decisiones::crear(&dir, crate::decisiones::validar(&pedido, ahora, arranque).unwrap()).unwrap()
        };
        let viva = pedir_una("Me espera", 4, 5000, 77);
        let cerrada = pedir_una("Su terminal se cerró", 9, 4000, 77);
        let de_ayer = pedir_una("De otro arranque", 4, 3000, 12);

        let vigencias = || {
            let lista = cuerpo_de(&atender(&pedir("GET", "/api/decisiones", c, ""), &g, &casa, &nada, reloj));
            lista["decisiones"]
                .as_array()
                .unwrap()
                .iter()
                .map(|d| format!("{}={}", d["titulo"].as_str().unwrap(), d["vigencia"].as_str().unwrap()))
                .collect::<Vec<_>>()
        };
        assert_eq!(vigencias(), ["Me espera=viva", "Su terminal se cerró=huerfana", "De otro arranque=huerfana"]);
        // Comentar algo que te enseñó su terminal no contesta a lo que te pregunta.
        let comenta = atender(&pedir("POST", "/api/terminal/escribir", c, r#"{"panel":4,"arranque":77,"sobre":"abc","texto":"me gusta"}"#), &g, &casa, &nada, reloj);
        assert_eq!((comenta.estado, vigencias()[0].as_str()), (202, "Me espera=viva"));
        casa.enviados.borrow_mut().clear();
        let una = cuerpo_de(&atender(&pedir("GET", &format!("/api/decision?id={}", cerrada.id), c, ""), &g, &casa, &nada, reloj));
        assert_eq!((una["vigencia"].clone(), una["titulo"].clone()), (json!("huerfana"), json!("Su terminal se cerró")));
        // Si su respuesta se teclearía lo dice el PC: la de una terminal abierta
        // de este arranque sí; la de una cerrada y la de otro arranque, no.
        let se_teclea = |id: &str| {
            cuerpo_de(&atender(&pedir("GET", &format!("/api/decision?id={id}"), c, ""), &g, &casa, &nada, reloj))["se_teclea"].clone()
        };
        assert_eq!((se_teclea(&viva.id), se_teclea(&cerrada.id), se_teclea(&de_ayer.id)), (json!(true), json!(false), json!(false)));
        // La lista lo dice igual, que es con lo que el móvil sigue enseñando arriba
        // la hablada de una terminal abierta.
        let en_lista = cuerpo_de(&atender(&pedir("GET", "/api/decisiones", c, ""), &g, &casa, &nada, reloj))["decisiones"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| d["se_teclea"].clone())
            .collect::<Vec<_>>();
        assert_eq!(en_lista, [json!(true), json!(false), json!(false)]);
        // Con `si`, solo «igual» mientras no cambie: abierta en el móvil se vigila cada 6 s.
        let firma = una["firma"].as_str().unwrap().to_owned();
        let con_firma = || cuerpo_de(&atender(&pedir("GET", &format!("/api/decision?id={}&si={firma}", cerrada.id), c, ""), &g, &casa, &nada, reloj));
        assert_eq!(con_firma(), json!({ "firma": firma.clone(), "igual": true }));

        let descarta = |id: &str| {
            atender(&pedir("POST", "/api/decision/descartar", c, &json!({ "id": id }).to_string()), &g, &casa, &nada, reloj)
        };
        assert_eq!(atender(&pedir("POST", "/api/decision/descartar", None, "{}"), &g, &casa, &nada, reloj).estado, 401);
        assert_eq!(descarta("d999").estado, 404);
        // La huérfana se va sin escribir en ninguna terminal: el panel 4 de hoy es otra.
        let r = descarta(&de_ayer.id);
        assert_eq!((r.estado, cuerpo_de(&r)["avisada"].clone()), (200, json!(false)));
        assert!(casa.enviados.borrow().is_empty());
        // A la que seguía esperando se le dice, para que el agente no se quede colgado.
        let r = descarta(&viva.id);
        assert_eq!((r.estado, cuerpo_de(&r)["avisada"].clone()), (200, json!(true)));
        let escrito = casa.enviados.borrow().last().cloned().unwrap();
        assert_eq!(escrito["panel"], 4);
        assert!(escrito["texto"].as_str().unwrap().contains("ha descartado la decisión «Me espera»"));
        assert_eq!(descarta(&viva.id).estado, 200, "descartar dos veces no es un error");
        assert_eq!(casa.enviados.borrow().len(), 1, "y no se le avisa otra vez");
        assert_eq!(vigencias(), ["Su terminal se cerró=huerfana", "Me espera=descartada", "De otro arranque=descartada"]);
        // Una descartada ya no se contesta, y una contestada ya no se descarta.
        let responde = |id: &str| {
            let cuerpo = json!({ "id": id, "elecciones": { "A": { "opcion": 1 } } }).to_string();
            atender(&pedir("POST", "/api/decision/responder", c, &cuerpo), &g, &casa, &nada, reloj)
        };
        assert_eq!(responde(&viva.id).estado, 400);
        assert_eq!(responde(&cerrada.id).estado, 200);
        let cambiada = con_firma();
        assert!(cambiada.get("igual").is_none() && cambiada["respuesta"].is_object() && cambiada["firma"] != json!(firma.clone()), "contestada, ya no es igual: {cambiada}");
        assert_eq!(descarta(&cerrada.id).estado, 409);
        assert_eq!(atender(&pedir("GET", "/api/decision/descartar", c, ""), &g, &casa, &nada, reloj).estado, 405);

        // La que el agente da por resuelta (le llegó la respuesta por otro lado)
        // deja de esperar, dice cuándo se cerró y contestarla después es 409:
        // la página la repinta como quedó (2026-11-07, las dos del escudo).
        let otra = pedir_una("Me la pegó la Suprema", 4, 6000, 77);
        assert_eq!(vigencias()[0], "Me la pegó la Suprema=viva");
        crate::decisiones::resolver(&dir, &otra.id, "Me la pegó la Suprema: A1.", 7000).unwrap();
        let lista = cuerpo_de(&atender(&pedir("GET", "/api/decisiones", c, ""), &g, &casa, &nada, reloj));
        let suya = lista["decisiones"].as_array().unwrap().iter().find(|d| d["id"] == json!(otra.id)).cloned().unwrap();
        assert_eq!((suya["vigencia"].clone(), suya["cerrada"].clone()), (json!("resuelta"), json!(7000)));
        let una = cuerpo_de(&atender(&pedir("GET", &format!("/api/decision?id={}", otra.id), c, ""), &g, &casa, &nada, reloj));
        assert_eq!(una["resuelta"]["como"], json!("Me la pegó la Suprema: A1."));
        assert_eq!(responde(&otra.id).estado, 409);
        assert_eq!(descarta(&otra.id).estado, 200, "descartar una resuelta no es un error ni la cambia");
        assert_eq!(crate::decisiones::leer(&dir, &otra.id).unwrap().descartada, None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Lo que comparte un agente se ve desde un móvil emparejado y solo por su
    /// id: la imagen tal cual, la página como texto (el móvil la pinta en un
    /// marco cerrado), la web como captura. Sin clave, nada; caducado, tampoco.
    #[test]
    fn lo_compartido_solo_se_ve_emparejado_y_por_su_id() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira { sitio: "-compartidos", ..Default::default() };
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let dir = casa.compartidos().unwrap();
        let raiz = dir.parent().unwrap().to_path_buf();
        let _ = std::fs::remove_dir_all(&raiz);
        std::fs::create_dir_all(&raiz).unwrap();
        std::fs::write(raiz.join("tarjeta.png"), b"\x89PNG tarjeta").unwrap();
        std::fs::write(raiz.join("plano.html"), "<script>alert(1)</script><p>plano</p>").unwrap();
        let raices = casa.raices_compartibles();
        let compartir = |p: crate::compartidos::Pedido| {
            let c = crate::compartidos::preparar(&p, 10_000, &raices, crate::compartidos::id_nuevo().unwrap()).unwrap();
            crate::compartidos::guardar(&dir, c, 10_000).unwrap()
        };
        let foto = compartir(crate::compartidos::Pedido { titulo: "La tarjeta".into(), ruta: Some(raiz.join("tarjeta.png").display().to_string()), ..Default::default() });
        let plano = compartir(crate::compartidos::Pedido { titulo: "El plano".into(), ruta: Some(raiz.join("plano.html").display().to_string()), ..Default::default() });
        let web = compartir(crate::compartidos::Pedido { titulo: "La web".into(), puerto: Some(8080), camino: Some("/guia".into()), ..Default::default() });

        assert_eq!(atender(&pedir("GET", "/api/compartidos", None, ""), &g, &casa, &nada, reloj).estado, 401);
        assert_eq!(atender(&pedir("GET", &format!("/api/compartido?id={}", foto.id), None, ""), &g, &casa, &nada, reloj).estado, 401);
        let lista = cuerpo_de(&atender(&pedir("GET", "/api/compartidos", c, ""), &g, &casa, &nada, reloj));
        let tipos: Vec<String> = lista["compartidos"].as_array().unwrap().iter().map(|x| format!("{}={}", x["titulo"].as_str().unwrap(), x["tipo"].as_str().unwrap())).collect();
        assert_eq!(tipos, ["La web=web", "El plano=pagina", "La tarjeta=imagen"]);
        assert!(lista["compartidos"][0].get("ruta").is_none() && lista["compartidos"][0].get("puerto").is_none(), "la lista no dice rutas ni puertos");

        let ver = |id: &str| atender(&pedir("GET", &format!("/api/compartido?id={id}"), c, ""), &g, &casa, &nada, reloj);
        let r = ver(&foto.id);
        assert_eq!((r.estado, r.tipo, r.cuerpo.as_slice()), (200, "image/png", b"\x89PNG tarjeta".as_slice()));
        let r = ver(&plano.id);
        assert_eq!((r.estado, r.tipo), (200, "text/plain; charset=utf-8"), "la página nunca como HTML del origen del móvil");
        let r = ver(&web.id);
        assert_eq!((r.estado, r.tipo, String::from_utf8_lossy(&r.cuerpo).into_owned()), (200, "image/png", "PNG de 8080/guia".to_string()));
        // Su foto en la lista (Munir, 2026-12-26: «el to look at se ve tan feo»):
        // también con la clave y por su id, la lista dice cuál la tiene ya, y sin
        // foto contesta que no en vez de dejar un hueco.
        let de = |id: &str, clave| atender(&pedir("GET", &format!("/api/compartido/foto?id={id}"), clave, ""), &g, &casa, &nada, reloj);
        let con_foto = || cuerpo_de(&atender(&pedir("GET", "/api/compartidos", c, ""), &g, &casa, &nada, reloj))["compartidos"].as_array().unwrap().iter().map(|x| x["foto"].as_bool().unwrap()).collect::<Vec<_>>();
        assert_eq!((de(&plano.id, None).estado, con_foto()), (401, vec![false; 3]));
        let r = de(&plano.id, c);
        assert_eq!((r.estado, r.tipo, r.cuerpo.as_slice()), (200, "image/webp", b"foto de El plano".as_slice()));
        assert_eq!((de(&web.id, c).estado, con_foto()), (409, vec![false, true, false]));
        assert_eq!(de(&"0".repeat(32), c).estado, 404);
        // Ni una ruta ni un id inventado llevan a nada.
        for raro in ["../almacen", "C:%5CWindows%5Cwin.ini", &"0".repeat(32)] {
            assert_eq!(ver(raro).estado, 404, "{raro}");
        }
        assert_eq!(atender(&pedir("POST", "/api/compartido", c, "{}"), &g, &casa, &nada, reloj).estado, 405);
        // Si el archivo desaparece, se dice, y lo caducado ya no está.
        std::fs::remove_file(raiz.join("tarjeta.png")).unwrap();
        assert_eq!(ver(&foto.id).estado, 409);
        let tarde = (Instant::now(), 10 + 25 * 3600);
        assert_eq!(atender(&pedir("GET", &format!("/api/compartido?id={}", plano.id), c, ""), &g, &casa, &nada, tarde).estado, 404);
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// Un vídeo de «Para ver». Munir, 2026-12-07, desde el móvil: «arregla lo
    /// de que no se vea el vídeo en mi móvil de una vez por todas». La lista da
    /// su dirección con un pase; el `<video>` la pide a trozos, sin clave; y el
    /// pase no abre otro vídeo, ni vale quitado el vídeo u olvidado el aparato.
    #[test]
    fn un_video_se_sirve_a_trozos_con_su_pase() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira { sitio: "-video", ..Default::default() };
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let dir = casa.compartidos().unwrap();
        let raiz = dir.parent().unwrap().to_path_buf();
        let _ = std::fs::remove_dir_all(&raiz);
        std::fs::create_dir_all(&raiz).unwrap();
        let datos: Vec<u8> = (0..10_000u32).map(|i| (i % 251) as u8).collect();
        std::fs::write(raiz.join("clip.mp4"), &datos).unwrap();
        std::fs::write(raiz.join("otro.webm"), b"otro").unwrap();
        let raices = casa.raices_compartibles();
        let compartir = |nombre: &str| {
            let p = crate::compartidos::Pedido { titulo: nombre.into(), ruta: Some(raiz.join(nombre).display().to_string()), ..Default::default() };
            let c = crate::compartidos::preparar(&p, 10_000, &raices, crate::compartidos::id_nuevo().unwrap()).unwrap();
            crate::compartidos::guardar(&dir, c, 10_000).unwrap()
        };
        let (clip, otro) = (compartir("clip.mp4"), compartir("otro.webm"));
        // Se contesta a la terminal que lo enseñó, solo si es la de este arranque y sigue abierta.
        casa.abiertos.borrow_mut().push(4);
        for (panel, arranque, va) in [(4, 77, json!({ "panel": 4, "arranque": 77 })), (4, 76, Value::Null), (5, 77, Value::Null)] {
            let p = crate::compartidos::Pedido { titulo: "De una terminal".into(), ruta: Some(raiz.join("clip.mp4").display().to_string()), panel: Some(panel), arranque: Some(arranque), ..Default::default() };
            let id = crate::compartidos::id_nuevo().unwrap();
            crate::compartidos::guardar(&dir, crate::compartidos::preparar(&p, 10_000, &raices, id.clone()).unwrap(), 10_000).unwrap();
            let lista = cuerpo_de(&atender(&pedir("GET", "/api/compartidos", c, ""), &g, &casa, &nada, reloj));
            assert_eq!(lista["compartidos"].as_array().unwrap().iter().find(|x| x["id"] == json!(id)).unwrap()["contesta"], va);
        }

        let lista = cuerpo_de(&atender(&pedir("GET", "/api/compartidos", c, ""), &g, &casa, &nada, reloj));
        let de_lista = |id: &str| lista["compartidos"].as_array().unwrap().iter().find(|x| x["id"] == json!(id)).cloned().unwrap();
        assert_eq!(de_lista(&clip.id)["tipo"], "video");
        let ver = de_lista(&clip.id)["ver"].as_str().unwrap().to_string();
        assert!(ver.starts_with(&format!("/api/compartido/video?id={}&pase=", clip.id)), "{ver}");
        let pide = |ruta: &str, rango: Option<&str>| {
            let mut p = pedir("GET", ruta, None, "");
            if let Some(r) = rango {
                p.cabeceras.insert("range".into(), r.into());
            }
            atender(&p, &g, &casa, &nada, reloj)
        };
        let r = pide(&ver, Some("bytes=1000-1999"));
        assert_eq!((r.estado, r.tipo, r.rango.as_deref()), (206, "video/mp4", Some("bytes 1000-1999/10000")));
        assert_eq!(r.cuerpo, datos[1000..2000]);
        let r = pide(&ver, Some("bytes=0-"));
        assert_eq!((r.estado, r.rango.as_deref(), r.cuerpo.len()), (206, Some("bytes 0-9999/10000"), 10_000));
        let r = pide(&ver, None);
        assert_eq!((r.estado, r.rango.as_deref(), &r.cuerpo), (200, None, &datos));
        let r = pide(&ver, Some("bytes=10000-"));
        assert_eq!((r.estado, r.rango.as_deref()), (416, Some("bytes */10000")));
        // Lo que sale por el socket: el 206 dice qué trozo es y que se pueden pedir más.
        let mut crudo = Vec::new();
        escribir(&mut crudo, &pide(&ver, Some("bytes=1000-1999"))).unwrap();
        let cabeza = String::from_utf8_lossy(&crudo[..crudo.len() - 1000]).into_owned();
        for debe in ["HTTP/1.1 206 Partial Content\r\n", "Content-Type: video/mp4\r\n", "Content-Length: 1000\r\n", "Accept-Ranges: bytes\r\n", "Content-Range: bytes 1000-1999/10000\r\n"] {
            assert!(cabeza.contains(debe), "falta {debe:?} en {cabeza}");
        }

        // Sin pase, con uno inventado, o con el de otro vídeo: nada. Y la clave
        // sola tampoco abre esta dirección.
        let pase = ver.rsplit_once("pase=").unwrap().1.to_string();
        for malo in [
            format!("/api/compartido/video?id={}", clip.id),
            format!("/api/compartido/video?id={}&pase={}", clip.id, "0".repeat(32)),
            format!("/api/compartido/video?id={}&pase={pase}", otro.id),
        ] {
            assert_eq!(pide(&malo, Some("bytes=0-")).estado, 401, "{malo}");
        }
        assert_eq!(atender(&pedir("GET", &format!("/api/compartido/video?id={}", clip.id), c, ""), &g, &casa, &nada, reloj).estado, 401);
        assert_eq!(atender(&pedir("POST", &ver, c, ""), &g, &casa, &nada, reloj).estado, 405);
        assert_eq!(atender(&pedir("GET", &format!("/api/compartido?id={}", clip.id), c, ""), &g, &casa, &nada, reloj).estado, 409, "entero, por la API de la clave, no");
        // Quitado de «Para ver», su pase ya no lleva a nada.
        let quita = atender(&pedir("POST", "/api/compartidos/quitar", c, &json!({ "id": clip.id }).to_string()), &g, &casa, &nada, reloj);
        assert_eq!(quita.estado, 200);
        assert_eq!(pide(&ver, Some("bytes=0-")).estado, 404);
        // Olvidado el aparato, su pase tampoco.
        let ver_otro = de_lista(&otro.id)["ver"].as_str().unwrap().to_string();
        let r = pide(&ver_otro, Some("bytes=0-"));
        assert_eq!((r.estado, r.tipo, r.cuerpo.as_slice()), (206, "video/webm", b"otro".as_slice()));
        g.lock().unwrap().ajustes.dispositivos.clear();
        assert_eq!(pide(&ver_otro, Some("bytes=0-")).estado, 401);
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// «Para ver» se limpia (Munir, 2026-11-14): lo abierto a pantalla entera
    /// se va a la hora, y desde el móvil se quita uno o se vacía todo. Sin
    /// clave, nada de eso.
    #[test]
    fn para_ver_se_quita_a_mano_y_lo_visto_se_va_a_la_hora() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira { sitio: "-limpia", ..Default::default() };
        let nada = |_: &Ajustes| {};
        let c = Some(clave.as_str());
        let dir = casa.compartidos().unwrap();
        let raiz = dir.parent().unwrap().to_path_buf();
        let _ = std::fs::remove_dir_all(&raiz);
        let web = |titulo: &str| {
            let p = crate::compartidos::Pedido { titulo: titulo.into(), puerto: Some(8080), ..Default::default() };
            let c = crate::compartidos::preparar(&p, 10_000, &[], crate::compartidos::id_nuevo().unwrap()).unwrap();
            crate::compartidos::guardar(&dir, c, 10_000).unwrap()
        };
        let (una, otra, tercera) = (web("Una"), web("Otra"), web("Tercera"));
        let a_las = |s: u64| (Instant::now(), s);
        let manda = |ruta: &str, cuerpo: Value, clave: Option<&str>, s: u64| atender(&pedir("POST", ruta, clave, &cuerpo.to_string()), &g, &casa, &nada, a_las(s));
        let titulos = |s: u64| {
            let l = cuerpo_de(&atender(&pedir("GET", "/api/compartidos", c, ""), &g, &casa, &nada, a_las(s)));
            l["compartidos"].as_array().unwrap().iter().map(|x| x["titulo"].as_str().unwrap().to_string()).collect::<Vec<_>>()
        };

        for ruta in ["/api/compartido/visto", "/api/compartidos/quitar", "/api/compartidos/vaciar"] {
            assert_eq!(manda(ruta, json!({ "id": una.id }), None, 20).estado, 401, "{ruta} sin clave");
            assert_eq!(atender(&pedir("GET", ruta, c, ""), &g, &casa, &nada, a_las(20)).estado, 405, "{ruta} por GET");
        }
        // Abierta a los 20 s: la lista dice que se va una hora después, no a las 12 h.
        let r = manda("/api/compartido/visto", json!({ "id": una.id }), c, 20);
        assert_eq!((r.estado, cuerpo_de(&r)["caduca"].clone()), (200, json!(20_000 + 3_600_000)));
        let lista = cuerpo_de(&atender(&pedir("GET", "/api/compartidos", c, ""), &g, &casa, &nada, a_las(30)));
        let suya = lista["compartidos"].as_array().unwrap().iter().find(|x| x["id"] == json!(una.id)).cloned().unwrap();
        assert_eq!((suya["caduca"].clone(), suya["abierto"].clone()), (json!(20_000 + 3_600_000), json!(20_000)));

        assert_eq!(manda("/api/compartidos/quitar", json!({ "id": otra.id }), c, 40).estado, 200);
        assert_eq!(manda("/api/compartidos/quitar", json!({ "id": otra.id }), c, 40).estado, 404, "lo quitado no está");
        assert_eq!(manda("/api/compartidos/quitar", json!({ "id": "../almacen" }), c, 40).estado, 404);
        assert_eq!(titulos(40), ["Tercera", "Una"]);

        assert_eq!(titulos(20 + 3600), ["Tercera"], "a la hora de abrirla ya no está");
        assert_eq!(manda("/api/compartido/visto", json!({ "id": una.id }), c, 20 + 3600).estado, 404);
        let r = manda("/api/compartidos/vaciar", json!({}), c, 3700);
        assert_eq!((r.estado, cuerpo_de(&r)["quitados"].clone()), (200, json!(1)));
        assert!(titulos(3700).is_empty());
        assert_eq!(atender(&pedir("GET", &format!("/api/compartido?id={}", tercera.id), c, ""), &g, &casa, &nada, a_las(3700)).estado, 404);
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// Una foto en tres trozos llega entera y con su nombre limpio; un trozo
    /// fuera de orden, sin clave o desmedido no cose nada.
    #[test]
    fn un_adjunto_llega_a_trozos_y_solo_emparejado() {
        use base64::Engine;
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let foto: Vec<u8> = (0..100_000u32).map(|i| (i % 251) as u8).collect();
        let trozos: Vec<&[u8]> = foto.chunks(TROZO_ADJUNTO).collect();
        let trozo = |i: usize, id: &str| {
            json!({
                "id": id, "nombre": "../Foto del móvil.JPG", "parte": i, "total": trozos.len(),
                "datos": base64::engine::general_purpose::STANDARD.encode(trozos[i]),
            })
            .to_string()
        };
        assert_eq!(atender(&pedir("POST", "/api/adjuntar", None, &trozo(0, "f1")), &g, &casa, &nada, reloj).estado, 401);
        assert_eq!(atender(&pedir("POST", "/api/adjuntar", c, &trozo(1, "f1")), &g, &casa, &nada, reloj).estado, 400, "sin empezar");
        let mut ruta = Value::Null;
        for i in 0..trozos.len() {
            let r = atender(&pedir("POST", "/api/adjuntar", c, &trozo(i, "f1")), &g, &casa, &nada, reloj);
            assert_eq!(r.estado, 200);
            ruta = cuerpo_de(&r)["ruta"].clone();
            assert_eq!(ruta.is_string(), i == trozos.len() - 1, "la ruta solo con el último");
        }
        let ruta = PathBuf::from(ruta.as_str().unwrap());
        assert_eq!(std::fs::read(&ruta).unwrap(), foto);
        let nombre = ruta.file_name().unwrap().to_string_lossy().into_owned();
        assert!(nombre.starts_with("movil-") && nombre.ends_with("-Foto_del_m_vil.JPG"), "{nombre}");
        assert_eq!(ruta.parent().unwrap(), casa.adjuntos().unwrap());
        std::fs::remove_file(&ruta).unwrap();

        // Fuera de orden: el 2 sin el 1.
        assert_eq!(atender(&pedir("POST", "/api/adjuntar", c, &trozo(0, "f2")), &g, &casa, &nada, reloj).estado, 200);
        assert_eq!(atender(&pedir("POST", "/api/adjuntar", c, &trozo(2, "f2")), &g, &casa, &nada, reloj).estado, 400);
        // Un trozo mayor que el tope no se acepta, ni un id con ruta dentro.
        let gordo = json!({ "id": "f3", "nombre": "x", "parte": 0, "total": 1,
            "datos": base64::engine::general_purpose::STANDARD.encode(vec![1u8; TROZO_ADJUNTO + 1]) }).to_string();
        assert_eq!(atender(&pedir("POST", "/api/adjuntar", c, &gordo), &g, &casa, &nada, reloj).estado, 400);
        assert_eq!(atender(&pedir("POST", "/api/adjuntar", c, &trozo(0, "../f4")), &g, &casa, &nada, reloj).estado, 400);
        assert_eq!(atender(&pedir("GET", "/api/adjuntar", c, ""), &g, &casa, &nada, reloj).estado, 405);
        // Y el JSON de un trozo cabe en el tope del cuerpo.
        assert!(trozo(0, "f5").len() < TOPE_CUERPO);
    }

    /// Un dictado llega a trozos, solo de un móvil emparejado, y lo que sale es
    /// texto: no teclea nada en ninguna terminal por su cuenta.
    #[test]
    fn un_dictado_solo_da_texto_y_solo_emparejado() {
        use base64::Engine;
        let _sola = crate::voz::movil::DE_UNA_EN_UNA.lock().unwrap_or_else(|e| e.into_inner());
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let ir = |clave: Option<&str>, v: Value| atender(&pedir("POST", "/api/voz", clave, &v.to_string()), &g, &casa, &nada, reloj);
        let lleno = base64::engine::general_purpose::STANDARD.encode(vec![1u8; crate::voz::movil::TROZO]);
        let trozo = |id: &str, n: u32| json!({ "accion": "trozo", "id": id, "parte": n, "datos": lleno });
        assert!(trozo("v1", 0).to_string().len() < TOPE_CUERPO, "un trozo cabe en una petición normal");
        assert_eq!(ir(None, trozo("v1", 0)).estado, 401);
        assert_eq!(atender(&pedir("GET", "/api/voz", None, ""), &g, &casa, &nada, reloj).estado, 401);
        assert_eq!(ir(c, trozo("../v1", 0)).estado, 400);
        assert_eq!(ir(c, trozo("v1", 0)).estado, 200);
        assert_eq!(ir(c, trozo("v1", 1)).estado, 200);
        assert_eq!(ir(c, json!({ "accion": "fin", "id": "v1", "parte": 3 })).estado, 409);
        let r = ir(c, json!({ "accion": "fin", "id": "v1", "parte": 2 }));
        assert_eq!((r.estado, cuerpo_de(&r)["texto"].clone()), (200, json!("/dicho 40000")));
        assert!(casa.enviados.borrow().is_empty(), "hablar no manda nada por sí solo");
        assert_eq!(ir(c, json!({ "accion": "cancelar", "id": "v1" })).estado, 200);
        assert_eq!(ir(c, json!({ "accion": "fin", "id": "v1", "parte": 2 })).estado, 409);
        // La página se cerró a medias: al volver se sabe cuánto hay y se escribe lo que llegó.
        assert_eq!(ir(c, trozo("v2", 0)).estado, 200);
        assert_eq!(ir(None, json!({ "accion": "recuperar", "id": "v2" })).estado, 401);
        assert_eq!(cuerpo_de(&ir(c, json!({ "accion": "queda", "id": "v2" })))["segundos"], json!(1));
        assert_eq!(cuerpo_de(&ir(c, json!({ "accion": "queda", "id": "v3" })))["segundos"], Value::Null);
        assert_eq!(cuerpo_de(&ir(c, json!({ "accion": "recuperar", "id": "v2" })))["texto"], json!("/dicho 20000"));
        assert_eq!(ir(c, json!({ "accion": "cancelar", "id": "v2" })).estado, 200);
        assert!(PAGINA.contains("addModule(\"/voz.js\")"));
    }

    /// La página y el servidor dicen lo mismo: el tamaño del trozo, y la única
    /// dirección con la que la página habla cuando va dentro del panel.
    #[test]
    fn la_pagina_y_el_servidor_dicen_lo_mismo() {
        assert!(PAGINA.contains(&format!("const TROZO = {TROZO_ADJUNTO};")));
        assert!(PAGINA.contains(&format!("const PANEL = \"{PANEL_DE_MUNIR}\";")));
    }

    /// La página sale en el idioma de la app, que es lo que diga la ventana, y
    /// lo recuerda en `movil.json` (uno de antes, sin el campo, sigue en español).
    /// Su diccionario lo vigila `scripts/movil-idioma-check.mjs`.
    #[test]
    fn la_pagina_habla_el_idioma_de_la_app() {
        let (g, _) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let html = |g: &Mutex<Guardia>| {
            let r = atender(&pedir("GET", "/", None, ""), g, &casa, &nada, reloj);
            assert_eq!(r.estado, 200);
            String::from_utf8(r.cuerpo).unwrap()
        };
        assert_eq!(PAGINA.matches("<html lang=\"es\">").count(), 1, "la marca que se cambia, una vez");
        assert!(PAGINA.contains("document.documentElement.lang === \"en\""), "y la página la lee");
        assert!(html(&g).contains("<html lang=\"es\">"));
        g.lock().unwrap().ajustes.ingles = true;
        let en = html(&g);
        assert!(en.contains("<html lang=\"en\">") && !en.contains("<html lang=\"es\">"));
        assert_eq!(en.len(), PAGINA.len(), "solo cambia la marca");
        let viejo: Ajustes = serde_json::from_str(r#"{"encendido":true,"dispositivos":[]}"#).unwrap();
        assert!(!viejo.ingles);
        let guardado = serde_json::to_string(&Ajustes { ingles: true, ..Ajustes::default() }).unwrap();
        assert!(serde_json::from_str::<Ajustes>(&guardado).unwrap().ingles);
    }

    /// Las tres listas de teclas dicen lo mismo: lo que deja pasar el servidor,
    /// lo que pone los bytes en la ventana (src/lib/movil.ts) y los botones de
    /// la página. Una tecla en una sola de ellas es un botón que da error.
    #[test]
    fn las_teclas_del_movil_estan_en_los_tres_sitios() {
        let ventana = include_str!("../../src/lib/movil.ts");
        for t in TECLAS_DEL_MOVIL {
            assert!(ventana.contains(&format!("\"{t}\":")) || ventana.contains(&format!(" {t}:")), "{t} en movil.ts");
            assert!(PAGINA.contains(&format!("data-tecla=\"{t}\"")), "{t} en la página");
        }
    }

    /// Instalada como app: el manifiesto apunta a un PNG que existe, sin clave,
    /// y la página lo enlaza también para el iPhone.
    #[test]
    fn se_instala_con_el_icono_de_adeorq() {
        let g = Mutex::new(Guardia::default());
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let m: Value = serde_json::from_str(MANIFIESTO).unwrap();
        assert_eq!(m["name"], "Adeorq");
        let ruta = m["icons"][0]["src"].as_str().unwrap();
        let r = atender(&pedir("GET", ruta, None, ""), &g, &casa, &nada, reloj);
        assert_eq!((r.estado, r.tipo), (200, "image/png"));
        assert!(r.cuerpo.starts_with(b"\x89PNG"));
        assert!(PAGINA.contains(&format!("rel=\"apple-touch-icon\" href=\"{ruta}\"")));
    }

    #[test]
    fn el_nombre_de_un_adjunto_no_lleva_rutas() {
        assert_eq!(nombre_de_adjunto("..\\..\\Windows\\win.ini"), "Windows_win.ini");
        assert_eq!(nombre_de_adjunto(".bashrc"), "bashrc");
        assert_eq!(nombre_de_adjunto(""), "adjunto");
        assert_eq!(nombre_de_adjunto("captura 2026-10-08.png"), "captura_2026-10-08.png");
        assert_eq!(nombre_de_adjunto(&format!("{}.pdf", "a".repeat(200))).len(), 48 + 4);
    }

    fn pedir(metodo: &str, ruta: &str, clave: Option<&str>, cuerpo: &str) -> Peticion {
        let (ruta, consulta) = ruta.split_once('?').unwrap_or((ruta, ""));
        let mut cabeceras = HashMap::new();
        cabeceras.insert("host".into(), "127.0.0.1:3013".into());
        if let Some(c) = clave {
            cabeceras.insert("authorization".into(), format!("Bearer {c}"));
        }
        Peticion {
            metodo: metodo.into(),
            ruta: ruta.into(),
            consulta: consulta_de(consulta),
            cabeceras,
            cuerpo: cuerpo.as_bytes().to_vec(),
        }
    }

    /// Una guardia con un móvil ya emparejado, y su clave.
    fn emparejada() -> (Mutex<Guardia>, String) {
        let mut g = Guardia::default();
        let t = Instant::now();
        let c = g.nuevo_codigo(t).unwrap();
        let clave = g.emparejar(&c, "Pixel", t, 0).unwrap();
        (Mutex::new(g), clave)
    }

    fn cuerpo_de(r: &Respuesta) -> Value {
        serde_json::from_slice(&r.cuerpo).unwrap_or(Value::Null)
    }

    /// Emparejar otro aparato desde uno que ya lo está: sin clave no hay
    /// código, y con ella sale el mismo de Ajustes (lo ve el PC), que empareja
    /// de verdad un segundo aparato por `/api/emparejar` y sirve una sola vez.
    /// El rastro dice quién lo pidió, nunca el código.
    #[test]
    fn un_aparato_emparejado_saca_un_codigo_que_empareja_otro() {
        let (g, clave) = emparejada();
        g.lock().unwrap().ajustes.encendido = true;
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let pedir_codigo = |c: Option<&str>| atender(&pedir("POST", "/api/emparejar/codigo", c, ""), &g, &casa, &nada, reloj);

        assert_eq!(pedir_codigo(None).estado, 401);
        assert_eq!(pedir_codigo(Some("una-clave-inventada-de-cuarenta-y-tres-letra")).estado, 401);
        assert!(g.lock().unwrap().codigo_visible(reloj.0).is_none(), "sin clave no nace ningún código");
        assert!(casa.pedidos.borrow().is_empty());

        let r = pedir_codigo(Some(&clave));
        assert_eq!(r.estado, 200);
        let v = cuerpo_de(&r);
        let codigo = v["valor"].as_str().unwrap().to_string();
        assert!(codigo.len() == 6 && codigo.chars().all(|c| c.is_ascii_digit()), "seis cifras: {codigo}");
        assert_eq!(v["quedan"], VIDA_CODIGO.as_secs());
        assert_eq!(g.lock().unwrap().codigo_visible(reloj.0).map(|(c, _)| c), Some(codigo.clone()), "Ajustes lo ve");
        assert_eq!(*casa.pedidos.borrow(), vec!["Pixel".to_string()], "el rastro, quién lo pidió");
        assert!(!casa.pedidos.borrow()[0].contains(&codigo));

        let cuerpo = json!({ "codigo": codigo, "nombre": "Windows · Edge" }).to_string();
        let r = atender(&pedir("POST", "/api/emparejar", None, &cuerpo), &g, &casa, &nada, reloj);
        assert_eq!(r.estado, 200);
        let otra = cuerpo_de(&r)["clave"].as_str().unwrap().to_string();
        assert_ne!(otra, clave);
        let yo = atender(&pedir("GET", "/api/yo", Some(&otra), ""), &g, &casa, &nada, reloj);
        assert_eq!((yo.estado, cuerpo_de(&yo)["nombre"].clone()), (200, json!("Windows · Edge")));
        assert_eq!(g.lock().unwrap().ajustes.dispositivos.len(), 2);
        assert!(g.lock().unwrap().codigo_visible(reloj.0).is_none(), "en Ajustes se apaga al emparejar");
        let otra_vez = json!({ "codigo": codigo, "nombre": "Tercero" }).to_string();
        assert_eq!(atender(&pedir("POST", "/api/emparejar", None, &otra_vez), &g, &casa, &nada, reloj).estado, 403, "una vez");
        assert_eq!(atender(&pedir("GET", "/api/emparejar/codigo", Some(&clave), ""), &g, &casa, &nada, reloj).estado, 405);
    }

    /// El código del móvil es el de Ajustes en todo: sustituye al que hubiera
    /// (también al del botón), caduca a los diez minutos, cinco fallos lo
    /// queman aunque luego se acierte, y con el móvil apagado no se saca.
    #[test]
    fn el_codigo_del_movil_sustituye_al_anterior_y_cinco_fallos_lo_queman() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let pedir_codigo = || atender(&pedir("POST", "/api/emparejar/codigo", c, ""), &g, &casa, &nada, reloj);
        let probar = |codigo: &str, ahora: Instant| {
            let cuerpo = json!({ "codigo": codigo, "nombre": "Intruso" }).to_string();
            atender(&pedir("POST", "/api/emparejar", None, &cuerpo), &g, &casa, &nada, (ahora, 10))
        };

        assert_eq!(pedir_codigo().estado, 409, "apagado, no");
        assert!(g.lock().unwrap().codigo_visible(reloj.0).is_none());
        g.lock().unwrap().ajustes.encendido = true;

        let del_boton = g.lock().unwrap().nuevo_codigo(reloj.0).unwrap();
        let del_movil = cuerpo_de(&pedir_codigo())["valor"].as_str().unwrap().to_string();
        if del_boton != del_movil {
            let r = probar(&del_boton, reloj.0);
            assert_eq!(r.estado, 403, "el del botón ya no vale");
        }

        let malo = if del_movil == "000000" { "111111" } else { "000000" };
        for _ in 0..INTENTOS - 1 {
            assert_eq!(probar(malo, reloj.0).estado, 403);
        }
        // El fallo del botón de arriba ya contó: el quinto lo quema.
        if del_boton == del_movil {
            assert_eq!(probar(malo, reloj.0).estado, 403);
        }
        assert_eq!(probar(&del_movil, reloj.0).estado, 403, "quemado aunque se acierte");
        assert_eq!(g.lock().unwrap().ajustes.dispositivos.len(), 1);

        let nuevo = cuerpo_de(&pedir_codigo())["valor"].as_str().unwrap().to_string();
        assert_eq!(probar(&nuevo, reloj.0 + VIDA_CODIGO).estado, 403, "caducado");
        assert_eq!(g.lock().unwrap().ajustes.dispositivos.len(), 1);
        assert_eq!(casa.pedidos.borrow().len(), 2);
    }

    /// Una guardia con dos aparatos: el móvil de `emparejada` y un PC de clase.
    fn con_dos() -> (Mutex<Guardia>, String, String) {
        let (g, clave) = emparejada();
        let t = Instant::now();
        let otra = {
            let mut gg = g.lock().unwrap();
            let c = gg.nuevo_codigo(t).unwrap();
            gg.emparejar(&c, "Windows · Chrome", t, 0).unwrap()
        };
        (g, clave, otra)
    }

    /// «Tus aparatos» (Munir, 2026-11-13, el PC de clase solo se quitaba desde
    /// él o desde el de casa): sin clave no se ve ni se quita nada; con ella sale
    /// la lista con el de esa clave marcado, sin huellas enteras; se quita a otro,
    /// que se queda fuera al momento, y el rastro dice quién quitó a quién. A sí
    /// mismo no se quita por aquí: se quedaría dentro con una clave muerta.
    #[test]
    fn tus_aparatos_se_ven_y_se_quitan_solo_emparejado() {
        let (g, clave, otra) = con_dos();
        let casa = CasaDeMentira::default();
        let guardados = RefCell::new(0);
        let persistir = |_: &Ajustes| *guardados.borrow_mut() += 1;
        let reloj = (Instant::now(), 10);
        let ir = |metodo: &str, ruta: &str, c: Option<&str>, cuerpo: &str| atender(&pedir(metodo, ruta, c, cuerpo), &g, &casa, &persistir, reloj);
        let quitar = |c: Option<&str>, id: &str| ir("POST", "/api/aparatos/quitar", c, &json!({ "id": id }).to_string());

        assert_eq!(ir("GET", "/api/aparatos", None, "").estado, 401);
        assert_eq!(ir("GET", "/api/aparatos", Some("una-clave-inventada-de-cuarenta-y-tres-letra"), "").estado, 401);
        let id_de = |nombre: &str| g.lock().unwrap().visibles(None).into_iter().find(|d| d.nombre == nombre).unwrap().id;
        let (id_pixel, id_clase) = (id_de("Pixel"), id_de("Windows · Chrome"));
        assert_eq!(quitar(None, &id_clase).estado, 401, "sin clave no se quita");
        assert_eq!(g.lock().unwrap().ajustes.dispositivos.len(), 2);

        let r = ir("GET", "/api/aparatos", Some(&clave), "");
        assert_eq!(r.estado, 200);
        let lista = cuerpo_de(&r)["aparatos"].as_array().unwrap().clone();
        let marcas: Vec<(String, bool)> = lista.iter().map(|d| (d["nombre"].as_str().unwrap().to_string(), d["este"].as_bool().unwrap())).collect();
        assert_eq!(marcas, vec![("Pixel".to_string(), true), ("Windows · Chrome".to_string(), false)]);
        assert!(lista.iter().all(|d| d["id"].as_str().unwrap().len() == 12), "el id es el principio de la huella");
        let texto = String::from_utf8_lossy(&r.cuerpo).to_string();
        assert!(!texto.contains(&huella(&clave)) && !texto.contains(&huella(&otra)) && !texto.contains(&clave), "ni huellas enteras ni claves");
        let desde_la_otra = cuerpo_de(&ir("GET", "/api/aparatos", Some(&otra), ""))["aparatos"][1]["este"].clone();
        assert_eq!(desde_la_otra, json!(true), "cada uno se ve marcado a sí mismo");

        assert_eq!(quitar(Some(&clave), &id_pixel).estado, 400, "a sí mismo, no por aquí");
        assert_eq!(quitar(Some(&clave), "abc").estado, 400, "un id corto no vale");
        assert_eq!(quitar(Some(&clave), "zzzzzzzzzzzz").estado, 400, "ni uno que no es una huella");
        assert_eq!(quitar(Some(&clave), "000000000000").estado, 404, "uno que no existe");
        assert_eq!((g.lock().unwrap().ajustes.dispositivos.len(), *guardados.borrow()), (2, 0), "nada de eso quitó ni guardó nada");
        assert!(casa.cambios.borrow().is_empty());

        let r = quitar(Some(&clave), &id_clase);
        assert_eq!(r.estado, 200);
        assert_eq!(cuerpo_de(&r)["aparatos"].as_array().map(Vec::len), Some(1), "devuelve la lista ya sin él");
        assert_eq!(*guardados.borrow(), 1, "se guarda en movil.json");
        assert_eq!(*casa.cambios.borrow(), vec!["Móvil: «Pixel» quitó a «Windows · Chrome» desde Tus aparatos".to_string()]);
        assert_eq!(ir("GET", "/api/yo", Some(&otra), "").estado, 401, "el quitado se queda fuera al momento");
        assert_eq!(quitar(Some(&clave), &id_clase).estado, 404);
        assert_eq!(ir("GET", "/api/aparatos/quitar", Some(&clave), "").estado, 405);
    }

    /// «Por un rato» (Munir, 2026-11-13: el PC de clase no es suyo). El código que
    /// saca un aparato sin `siempre` deja al que entra con él para ocho horas; a su
    /// hora (el reloj de mentira de `atender`) su llave da 401, sale de la lista,
    /// se guarda movil.json sin él y el rastro lo dice. Con `siempre`, y con el
    /// botón del PC, es para siempre. Y a un caducado no se le manda ningún aviso.
    #[test]
    fn un_aparato_por_un_rato_se_olvida_solo_a_las_ocho_horas() {
        let (g, clave) = emparejada();
        g.lock().unwrap().ajustes.encendido = true;
        let casa = CasaDeMentira::default();
        let guardados = RefCell::new(0);
        let persistir = |_: &Ajustes| *guardados.borrow_mut() += 1;
        let t = Instant::now();
        let ir = |metodo: &str, ruta: &str, c: Option<&str>, cuerpo: &str, s: u64| atender(&pedir(metodo, ruta, c, cuerpo), &g, &casa, &persistir, (t, s));
        let entrar = |codigo: &Value, nombre: &str, s: u64| {
            let cuerpo = json!({ "codigo": codigo, "nombre": nombre }).to_string();
            cuerpo_de(&ir("POST", "/api/emparejar", None, &cuerpo, s))["clave"].as_str().unwrap().to_string()
        };
        let hasta_de = |i: usize| g.lock().unwrap().ajustes.dispositivos[i].hasta;

        let r = cuerpo_de(&ir("POST", "/api/emparejar/codigo", Some(&clave), "", 1000));
        assert_eq!(r["por_un_rato"], json!(true), "de entrada, por un rato");
        let clase = entrar(&r["valor"], "Windows · Chrome", 1000);
        let fin = 1000 + VIDA_POR_UN_RATO;
        assert_eq!(hasta_de(1), Some(fin));
        let lista = cuerpo_de(&ir("GET", "/api/aparatos", Some(&clave), "", 1001))["aparatos"].clone();
        assert_eq!((lista[0]["hasta"].clone(), lista[1]["hasta"].clone()), (Value::Null, json!(fin)), "la lista dice cuándo se olvida");

        let r = cuerpo_de(&ir("POST", "/api/emparejar/codigo", Some(&clave), &json!({ "siempre": true }).to_string(), 1002));
        assert_eq!(r["por_un_rato"], json!(false));
        let suyo = entrar(&r["valor"], "Mac · Safari", 1002);
        assert_eq!(hasta_de(2), None, "con la casilla, para siempre");
        let del_boton = g.lock().unwrap().nuevo_codigo(t).unwrap();
        entrar(&json!(del_boton), "Android · Chrome", 1003);
        assert_eq!(hasta_de(3), None, "el código del botón del PC, para siempre");
        assert!(casa.cambios.borrow().is_empty());

        assert_eq!(ir("GET", "/api/yo", Some(&clase), "", fin - 1).estado, 200, "un segundo antes, todavía abre");
        let antes = *guardados.borrow();
        assert_eq!(ir("GET", "/api/yo", Some(&clase), "", fin).estado, 401, "a su hora, su llave ya no abre");
        assert!(*guardados.borrow() > antes, "y movil.json se guarda sin él");
        assert_eq!(*casa.cambios.borrow(), vec!["Móvil: «Windows · Chrome» se olvidó solo: era por un rato".to_string()]);
        let lista = cuerpo_de(&ir("GET", "/api/aparatos", Some(&clave), "", fin))["aparatos"].clone();
        let nombres: Vec<&str> = lista.as_array().unwrap().iter().map(|d| d["nombre"].as_str().unwrap()).collect();
        assert_eq!(nombres, vec!["Pixel", "Mac · Safari", "Android · Chrome"], "sale de la lista");
        assert_eq!(ir("GET", "/api/yo", Some(&suyo), "", fin + 10 * VIDA_POR_UN_RATO).estado, 200, "el de para siempre sigue");
        assert_eq!(casa.cambios.borrow().len(), 1, "se olvida una vez, no en cada petición");

        // Un «por un rato» que ya pasó, sin que nadie haya llamado todavía: no abre.
        let mut viejo = Guardia::default();
        let sub = crate::push::Suscripcion { endpoint: "https://push.example/x".into(), p256dh: "p".into(), auth: "a".into() };
        let caducado = clave_nueva().unwrap();
        viejo.ajustes.dispositivos.push(Dispositivo { nombre: "Caducado".into(), huella: huella(&caducado), hasta: Some(1), push: Some(sub.clone()), ..Default::default() });
        viejo.ajustes.dispositivos.push(Dispositivo { nombre: "Fijo".into(), huella: "cd".repeat(32), push: Some(sub), ..Default::default() });
        assert_eq!(viejo.quien(&caducado, 2), None, "su llave no abre aunque siga en la lista");
        let avisados: Vec<String> = viejo.suscripciones(None).into_iter().map(|(n, _, _)| n).collect();
        assert_eq!(avisados, vec!["Fijo".to_string()], "al caducado no se le manda ningún aviso");
        assert_eq!(viejo.caducar(2), vec!["Caducado".to_string()]);

        // El movil.json de antes, sin `hasta`, es para siempre; y para siempre no lo escribe.
        let de_antes: Dispositivo = serde_json::from_str(r#"{"nombre":"PC","huella":"x","creado":1}"#).unwrap();
        assert_eq!(de_antes.hasta, None);
        assert!(!serde_json::to_string(&de_antes).unwrap().contains("hasta"));
    }

    /// Las terminales desde el móvil (decisión E3): la lista y la pantalla van
    /// a la ventana; escribir exige texto y un panel; las teclas, solo las de
    /// la lista; y todo, solo con un móvil emparejado.
    #[test]
    fn las_terminales_se_escriben_solo_emparejado_y_con_forma() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        assert_eq!(atender(&pedir("GET", "/api/terminales", None, ""), &g, &casa, &nada, reloj).estado, 401);
        assert_eq!(atender(&pedir("POST", "/api/terminal/escribir", None, r#"{"panel":1,"texto":"hola"}"#), &g, &casa, &nada, reloj).estado, 401);
        assert_eq!(atender(&pedir("GET", "/api/terminales", c, ""), &g, &casa, &nada, reloj).estado, 200);
        assert_eq!(atender(&pedir("GET", "/api/terminal?panel=3&arranque=77", c, ""), &g, &casa, &nada, reloj).estado, 200);
        assert_eq!(atender(&pedir("GET", "/api/terminal?panel=x&arranque=77", c, ""), &g, &casa, &nada, reloj).estado, 400);
        assert_eq!(atender(&pedir("GET", "/api/terminal", c, ""), &g, &casa, &nada, reloj).estado, 400);
        assert_eq!(atender(&pedir("POST", "/api/terminal/escribir", c, r#"{"panel":1,"texto":"  ","arranque":77}"#), &g, &casa, &nada, reloj).estado, 400);
        assert_eq!(atender(&pedir("POST", "/api/terminal/escribir", c, r#"{"texto":"hola","arranque":77}"#), &g, &casa, &nada, reloj).estado, 400);
        let largo = format!(r#"{{"panel":1,"texto":"{}","arranque":77}}"#, "a".repeat(TOPE_TEXTO + 1));
        assert_eq!(atender(&pedir("POST", "/api/terminal/escribir", c, &largo), &g, &casa, &nada, reloj).estado, 413);
        assert_eq!(atender(&pedir("POST", "/api/terminal/escribir", c, r#"{"panel":1,"texto":"sí, adelante","arranque":77}"#), &g, &casa, &nada, reloj).estado, 202);
        // «Parar» (Esc), el cambio de modo y el «Listo» de una pregunta de
        // elegir varias (la flecha derecha), sí; lo que ya no tiene botón en el
        // móvil (2026-10-16), no.
        for t in ["esc", "shift+tab", "right"] {
            let cuerpo = format!(r#"{{"panel":1,"tecla":"{t}","arranque":77}}"#);
            assert_eq!(atender(&pedir("POST", "/api/terminal/tecla", c, &cuerpo), &g, &casa, &nada, reloj).estado, 202, "{t}");
        }
        for t in ["ctrl+c", "intro", "arriba", "abajo", "ctrl+z"] {
            let cuerpo = format!(r#"{{"panel":1,"tecla":"{t}","arranque":77}}"#);
            assert_eq!(atender(&pedir("POST", "/api/terminal/tecla", c, &cuerpo), &g, &casa, &nada, reloj).estado, 400, "{t}");
        }
        // El modelo: los de la casa, con su arranque; ni otro nombre ni por GET.
        assert_eq!(atender(&pedir("POST", "/api/terminal/modelo", c, r#"{"panel":1,"modelo":"sonnet","arranque":77}"#), &g, &casa, &nada, reloj).estado, 202);
        assert_eq!(atender(&pedir("POST", "/api/terminal/modelo", c, r#"{"panel":1,"modelo":"gpt-5","arranque":77}"#), &g, &casa, &nada, reloj).estado, 400);
        assert_eq!(atender(&pedir("POST", "/api/terminal/modelo", c, r#"{"modelo":"opus","arranque":77}"#), &g, &casa, &nada, reloj).estado, 400);
        assert_eq!(atender(&pedir("POST", "/api/terminal/modelo", None, r#"{"panel":1,"modelo":"opus","arranque":77}"#), &g, &casa, &nada, reloj).estado, 401);
        assert_eq!(atender(&pedir("GET", "/api/terminal/modelo", c, ""), &g, &casa, &nada, reloj).estado, 405);
        // Compactar o seguir en una nueva: solo esas dos cosas.
        for que in ["compactar", "nueva"] {
            let cuerpo = format!(r#"{{"panel":1,"que":"{que}","arranque":77}}"#);
            assert_eq!(atender(&pedir("POST", "/api/terminal/traspaso", c, &cuerpo), &g, &casa, &nada, reloj).estado, 202, "{que}");
        }
        assert_eq!(atender(&pedir("POST", "/api/terminal/traspaso", c, r#"{"panel":1,"que":"borrar","arranque":77}"#), &g, &casa, &nada, reloj).estado, 400);
        assert_eq!(atender(&pedir("POST", "/api/terminal/traspaso", c, r#"{"panel":1,"que":"compactar","arranque":76}"#), &g, &casa, &nada, reloj).estado, 410);
        assert_eq!(atender(&pedir("GET", "/api/terminal/traspaso", c, ""), &g, &casa, &nada, reloj).estado, 405);
        assert_eq!(atender(&pedir("GET", "/api/terminal/escribir", c, ""), &g, &casa, &nada, reloj).estado, 405, "con el método que no es, 405 y no 404");
    }

    /// De dónde escribe Munir (2026-11-10): lo que manda el móvil como mensaje,
    /// a una terminal o a Adeo, llega con la marca; lo que contesta a un menú y
    /// las teclas, tal cual, que con la marca un número dejaría de elegir.
    #[test]
    fn lo_que_escribe_el_movil_llega_con_su_marca_y_lo_de_un_menu_no() {
        assert_eq!(con_marca_del_movil("sigue con el radar"), "[móvil] sigue con el radar");
        assert_eq!(con_marca_del_movil("2"), "[móvil] 2", "un número escrito en la caja es un mensaje");
        assert_eq!(con_marca_del_movil("/compact el resumen"), "/compact el resumen", "una orden de barra sigue siendo una orden");
        assert_eq!(con_marca_del_movil("!git status"), "!git status", "y una de consola también");
        assert_eq!(con_marca_del_movil("[móvil] otra vez"), "[móvil] otra vez", "un reintento no la lleva dos veces");
        assert_eq!(con_marca_del_movil(""), "");

        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let manda = |ruta: &str, cuerpo: &str| {
            assert_eq!(atender(&pedir("POST", ruta, c, cuerpo), &g, &casa, &nada, reloj).estado, 202, "{cuerpo}");
            casa.enviados.borrow().last().cloned().unwrap()
        };
        // Con la hora del PC: hasta verlo en la conversación con esa o una posterior, el móvil lo enseña como enviado.
        let r = atender(&pedir("POST", "/api/terminal/escribir", c, r#"{"panel":1,"texto":"dale","arranque":77}"#), &g, &casa, &nada, reloj);
        let r: Value = serde_json::from_slice(&r.cuerpo).unwrap();
        assert_eq!(r["hora"], json!(reloj.1 * 1000));
        let m = manda("/api/terminal/escribir", r#"{"panel":1,"texto":"  dale  ","arranque":77}"#);
        assert_eq!((m["texto"].as_str(), m["menu"].as_bool()), (Some("[móvil] dale"), Some(false)));
        assert_eq!(manda("/api/terminal/escribir", r#"{"panel":1,"texto":"2","arranque":77}"#)["texto"], "[móvil] 2");
        // El número de un menú y «la tuya» en «Type something.», tal cual.
        let n = manda("/api/terminal/escribir", r#"{"panel":1,"texto":"2","arranque":77,"menu":true}"#);
        assert_eq!((n["texto"].as_str(), n["menu"].as_bool()), (Some("2"), Some(true)));
        assert_eq!(manda("/api/terminal/escribir", r#"{"panel":1,"texto":"Estela de lunes","arranque":77,"menu":true}"#)["texto"], "Estela de lunes");
        // Con cuál era la pregunta, para no contestar otra; un mensaje no la lleva.
        assert!(n.get("firma").is_none());
        assert_eq!(manda("/api/terminal/escribir", r#"{"panel":1,"texto":"2","arranque":77,"menu":true,"firma":"a1b2"}"#)["firma"], "a1b2");
        assert!(manda("/api/terminal/escribir", r#"{"panel":1,"texto":"2","arranque":77,"firma":"a1b2"}"#).get("firma").is_none());
        // Las teclas no llevan texto: a la ventana le llega la tecla sola.
        for t in TECLAS_DEL_MOVIL {
            let k = manda("/api/terminal/tecla", &format!(r#"{{"panel":1,"tecla":"{t}","arranque":77}}"#));
            assert_eq!(k, json!({ "panel": 1, "tecla": t }));
        }
        // A Adeo, también con la marca.
        assert_eq!(manda("/api/enviar", r#"{"id":"abc","texto":"abre una sesión en el radar"}"#)["texto"], "[móvil] abre una sesión en el radar");
    }

    /// El «panel 3» de anoche es hoy otra terminal: lo que el móvil pide con el
    /// arranque de otro día, o sin ninguno (una página de antes de actualizar),
    /// ni se lee ni se escribe, y a la ventana no le llega nada.
    #[test]
    fn una_terminal_de_otro_arranque_no_se_lee_ni_se_escribe() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let c = Some(clave.as_str());
        let lista = atender(&pedir("GET", "/api/terminales", c, ""), &g, &casa, &nada, reloj);
        assert_eq!(cuerpo_de(&lista)["arranque"], 77, "la lista dice en qué arranque está");
        // Cada una con cuándo trabajó por última vez, si tiene sesión; la consola, sin.
        assert_eq!(cuerpo_de(&lista)["terminales"][0]["activo"], 1_760_000_000_000_u64);
        assert!(cuerpo_de(&lista)["terminales"][1].get("activo").is_none());
        let estado = |metodo: &str, ruta: &str, cuerpo: &str| atender(&pedir(metodo, ruta, c, cuerpo), &g, &casa, &nada, reloj).estado;
        assert_eq!(estado("GET", "/api/terminal?panel=3&arranque=76", ""), 410);
        assert_eq!(estado("GET", "/api/terminal?panel=3", ""), 409);
        assert_eq!(estado("POST", "/api/terminal/escribir", r#"{"panel":3,"texto":"sí","arranque":76}"#), 410);
        assert_eq!(estado("POST", "/api/terminal/escribir", r#"{"panel":3,"texto":"sí"}"#), 409);
        assert_eq!(estado("POST", "/api/terminal/tecla", r#"{"panel":3,"tecla":"esc","arranque":76}"#), 410);
        assert_eq!(estado("POST", "/api/terminal/tecla", r#"{"panel":3,"tecla":"esc"}"#), 409);
        assert_eq!(estado("POST", "/api/terminal/modelo", r#"{"panel":3,"modelo":"opus","arranque":76}"#), 410);
        assert!(casa.enviados.borrow().is_empty(), "a la ventana no le llegó nada que escribir");
        assert_eq!(estado("POST", "/api/terminal/escribir", r#"{"panel":3,"texto":"sí","arranque":77}"#), 202);
        assert_eq!(casa.enviados.borrow().len(), 1);
    }

    /// El aviso que abre una terminal lleva su arranque; los demás salen igual.
    #[test]
    fn el_aviso_de_una_terminal_lleva_su_arranque() {
        assert_eq!(sellar_aviso("/#terminal=3", 1760500000000), "/#terminal=3@1760500000000");
        assert_eq!(sellar_aviso("/#terminal=3@12", 99), "/#terminal=3@12", "uno ya sellado no se vuelve a sellar");
        assert_eq!(sellar_aviso("/#terminal=", 99), "/#terminal=");
        assert_eq!(sellar_aviso("/#decision=d19a2b", 99), "/#decision=d19a2b");
        assert_eq!(sellar_aviso("/", 99), "/");
    }

    #[test]
    fn sin_clave_no_hay_conserje() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        assert_eq!(atender(&pedir("GET", "/", None, ""), &g, &casa, &nada, reloj).estado, 200, "la página sí");
        assert_eq!(atender(&pedir("GET", "/api/lista", None, ""), &g, &casa, &nada, reloj).estado, 401);
        assert_eq!(atender(&pedir("GET", "/api/lista", Some("inventada"), ""), &g, &casa, &nada, reloj).estado, 401);
        let r = atender(&pedir("GET", "/api/lista", Some(&clave), ""), &g, &casa, &nada, reloj);
        assert_eq!(r.estado, 200);
        assert_eq!(cuerpo_de(&r)[0]["id"], "abc");
    }

    /// Borrar una conversación desde el móvil: solo con la clave, solo por
    /// POST y solo con un id que sea de una conversación.
    #[test]
    fn una_conversacion_se_borra_desde_el_movil() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let estado = |metodo: &str, clave: Option<&str>, cuerpo: &str| atender(&pedir(metodo, "/api/olvidar", clave, cuerpo), &g, &casa, &nada, reloj).estado;
        assert_eq!(estado("POST", None, r#"{"id":"abc"}"#), 401);
        assert_eq!(estado("GET", Some(&clave), ""), 405);
        assert_ne!(estado("POST", Some(&clave), r#"{"id":"../fuera"}"#), 200, "un id que no es de conversación no llega a la casa");
        assert!(casa.enviados.borrow().is_empty());
        assert_eq!(estado("POST", Some(&clave), r#"{"id":"abc"}"#), 200);
        assert_eq!(casa.enviados.borrow().as_slice(), &[json!({ "olvidar": "abc" })]);
    }

    /// Un `movil.json` de antes de los Ajustes del móvil no trae `avisos`: sus
    /// móviles siguen recibiéndolo todo, con sonido.
    #[test]
    fn un_movil_de_antes_lo_quiere_todo() {
        let a: Ajustes = serde_json::from_str(r#"{"encendido":true,"dispositivos":[{"nombre":"Pixel","huella":"ab","creado":1}]}"#).unwrap();
        assert_eq!(a.dispositivos[0].avisos, PrefsAvisos::default());
        let a: Ajustes = serde_json::from_str(r#"{"dispositivos":[{"nombre":"P","huella":"ab","creado":1,"avisos":{"terminadas":false}}]}"#).unwrap();
        let p = &a.dispositivos[0].avisos;
        assert!(p.preguntas && !p.terminadas && p.programados && p.tareas && !p.silencio, "lo que no dice, de fábrica: {p:?}");
    }

    /// Cada móvil recibe solo las clases que quiere, y en silencio si lo pidió.
    /// Lo que no lleva clase (la prueba de Ajustes, un reloj) llega a todos.
    #[test]
    fn los_avisos_van_a_quien_los_quiere() {
        let (g, clave) = emparejada();
        let mut g = g.into_inner().unwrap();
        let t = Instant::now();
        let c = g.nuevo_codigo(t).unwrap();
        let otra = g.emparejar(&c, "Tablet", t, 0).unwrap();
        let sub = |e: &str| crate::push::Suscripcion { endpoint: format!("https://push.example/{e}"), p256dh: "k".into(), auth: "a".into() };
        assert!(g.poner_push(&clave, Some(sub("pixel"))));
        assert!(g.poner_push(&otra, Some(sub("tablet"))));
        assert!(g.poner_avisos(&otra, PrefsAvisos { terminadas: false, silencio: true, ..PrefsAvisos::default() }));
        assert!(!g.poner_avisos(&otra, PrefsAvisos { terminadas: false, silencio: true, ..PrefsAvisos::default() }), "lo mismo no cambia nada");
        let quien = |tipo: Option<&str>| g.suscripciones(tipo).into_iter().map(|(n, _, s)| (n, s)).collect::<Vec<_>>();
        assert_eq!(quien(Some("termino")), vec![("Pixel".to_string(), false)]);
        assert_eq!(quien(Some("pregunta")), vec![("Pixel".to_string(), false), ("Tablet".to_string(), true)]);
        assert_eq!(quien(None).len(), 2);
        assert_eq!(quien(Some("otra-cosa")).len(), 2);
    }

    /// Desde sus Ajustes, el móvil dice qué avisos quiere y puede olvidarse;
    /// todo con su clave, y el olvido solo se lo lleva a él.
    #[test]
    fn el_movil_elige_sus_avisos_y_se_olvida() {
        let (g, clave) = emparejada();
        let otra = {
            let mut g = g.lock().unwrap();
            let c = g.nuevo_codigo(Instant::now()).unwrap();
            g.emparejar(&c, "Tablet", Instant::now(), 0).unwrap()
        };
        let casa = CasaDeMentira::default();
        let guardados = RefCell::new(0);
        let persistir = |_: &Ajustes| *guardados.borrow_mut() += 1;
        let reloj = (Instant::now(), 10);
        let pide = |m: &str, ruta: &str, c: Option<&str>, cuerpo: &str| atender(&pedir(m, ruta, c, cuerpo), &g, &casa, &persistir, reloj);
        assert_eq!(cuerpo_de(&pide("GET", "/api/yo", Some(&clave), ""))["avisos"]["terminadas"], true);
        // La página arma con ella el enlace de informar de un problema.
        assert_eq!(cuerpo_de(&pide("GET", "/api/yo", Some(&clave), ""))["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(pide("POST", "/api/avisos", None, "{}").estado, 401);
        assert_eq!(pide("POST", "/api/avisos", Some(&clave), r#"{"terminadas":"no"}"#).estado, 400);
        assert_eq!(pide("GET", "/api/avisos", Some(&clave), "").estado, 405);
        let r = pide("POST", "/api/avisos", Some(&clave), r#"{"preguntas":true,"terminadas":false,"programados":true,"silencio":true}"#);
        assert_eq!(r.estado, 200);
        assert_eq!(*guardados.borrow(), 1, "se guarda en disco");
        let yo = cuerpo_de(&pide("GET", "/api/yo", Some(&clave), ""));
        assert_eq!((yo["avisos"]["terminadas"].clone(), yo["avisos"]["silencio"].clone()), (json!(false), json!(true)));
        assert_eq!(cuerpo_de(&pide("GET", "/api/yo", Some(&otra), ""))["avisos"]["terminadas"], true, "la otra no cambia");

        assert_eq!(pide("POST", "/api/olvidarme", Some(&clave), "").estado, 200);
        assert_eq!(pide("GET", "/api/yo", Some(&clave), "").estado, 401, "olvidado, ya no entra");
        assert_eq!(pide("GET", "/api/yo", Some(&otra), "").estado, 200, "la otra sigue");
    }

    /// La foto del PC: el móvil sabe si hay, si es un vídeo y su versión, y se
    /// baja con la clave. Un vídeo no se manda.
    #[test]
    fn la_foto_del_pc_se_baja_con_la_clave() {
        let (g, clave) = emparejada();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        let sin = CasaDeMentira::default();
        let r = atender(&pedir("GET", "/api/apariencia", Some(&clave), ""), &g, &sin, &nada, reloj);
        assert_eq!(cuerpo_de(&r)["fondo"], Value::Null);
        assert_eq!(atender(&pedir("GET", "/api/fondo", Some(&clave), ""), &g, &sin, &nada, reloj).estado, 404);

        let dir = std::env::temp_dir().join(format!("adeorq-fondo-movil-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let foto = dir.join("fondo.png");
        std::fs::write(&foto, b"\x89PNG de mentira").unwrap();
        let con = CasaDeMentira { fondo: Some(foto.clone()), ..Default::default() };
        assert_eq!(atender(&pedir("GET", "/api/fondo", None, ""), &g, &con, &nada, reloj).estado, 401);
        let r = atender(&pedir("GET", "/api/fondo", Some(&clave), ""), &g, &con, &nada, reloj);
        assert_eq!((r.estado, r.tipo, r.cuerpo.as_slice()), (200, "image/png", b"\x89PNG de mentira".as_slice()));
        let ap = cuerpo_de(&atender(&pedir("GET", "/api/apariencia", Some(&clave), ""), &g, &con, &nada, reloj));
        assert_eq!(ap["fondo"]["video"], false);
        assert!(ap["fondo"]["version"].as_str().unwrap().ends_with("-15"), "la versión lleva el tamaño: {}", ap["fondo"]["version"]);

        let video = dir.join("fondo.mp4");
        std::fs::write(&video, b"video").unwrap();
        let con_video = CasaDeMentira { fondo: Some(video), ..Default::default() };
        assert_eq!(atender(&pedir("GET", "/api/fondo", Some(&clave), ""), &g, &con_video, &nada, reloj).estado, 415);
        assert_eq!(cuerpo_de(&atender(&pedir("GET", "/api/apariencia", Some(&clave), ""), &g, &con_video, &nada, reloj))["fondo"]["video"], true);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Programados y Uso, para el cajón: solo se leen y solo con la clave.
    #[test]
    fn programados_y_uso_se_leen_desde_el_movil() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 10);
        for ruta in ["/api/programados", "/api/uso"] {
            assert_eq!(atender(&pedir("GET", ruta, None, ""), &g, &casa, &nada, reloj).estado, 401, "{ruta} sin clave");
            assert_eq!(atender(&pedir("POST", ruta, Some(&clave), "{}"), &g, &casa, &nada, reloj).estado, 405, "{ruta} no se cambia");
            assert_eq!(atender(&pedir("GET", ruta, Some(&clave), ""), &g, &casa, &nada, reloj).estado, 200, "{ruta} con clave");
        }
        let r = atender(&pedir("GET", "/api/programados", Some(&clave), ""), &g, &casa, &nada, reloj);
        assert_eq!(cuerpo_de(&r)["encargos"][0]["id"], "p1");
    }

    #[test]
    fn un_host_o_un_origen_ajeno_se_rechaza_antes_de_nada() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let mut p = pedir("POST", "/api/enviar", Some(&clave), r#"{"id":"abc","texto":"hola"}"#);
        p.cabeceras.insert("host".into(), "atacante.com".into());
        assert_eq!(atender(&p, &g, &casa, &nada, (Instant::now(), 0)).estado, 421);
        let mut p = pedir("POST", "/api/enviar", Some(&clave), r#"{"id":"abc","texto":"hola"}"#);
        p.cabeceras.insert("origin".into(), "https://atacante.com".into());
        assert_eq!(atender(&p, &g, &casa, &nada, (Instant::now(), 0)).estado, 403);
        assert!(casa.enviados.borrow().is_empty(), "no llegó nada a la ventana");
    }

    #[test]
    fn enviar_llega_a_la_ventana_con_lo_escrito() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 0);
        let r = atender(&pedir("POST", "/api/enviar", Some(&clave), r#"{"id":"abc","texto":"  abre el radar  "}"#), &g, &casa, &nada, reloj);
        assert_eq!(r.estado, 202);
        assert_eq!(casa.enviados.borrow()[0]["texto"], "[móvil] abre el radar", "a Adeo le llega con la marca del móvil");
        assert_eq!(atender(&pedir("POST", "/api/enviar", Some(&clave), r#"{"id":"abc","texto":"  "}"#), &g, &casa, &nada, reloj).estado, 400);
        assert_eq!(atender(&pedir("POST", "/api/enviar", Some(&clave), r#"{"id":"../x","texto":"hola"}"#), &g, &casa, &nada, reloj).estado, 400);
        assert_eq!(atender(&pedir("GET", "/api/enviar", Some(&clave), ""), &g, &casa, &nada, reloj).estado, 405);
        assert_eq!(atender(&pedir("GET", "/api/otra", Some(&clave), ""), &g, &casa, &nada, reloj).estado, 404);
    }

    #[test]
    fn el_modelo_del_conserje_se_elige_tambien_desde_el_movil() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 0);
        let bien = atender(&pedir("POST", "/api/cerebro", Some(&clave), r#"{"id":"abc","cerebro":"opus"}"#), &g, &casa, &nada, reloj);
        assert_eq!(bien.estado, 200);
        let mal = atender(&pedir("POST", "/api/cerebro", Some(&clave), r#"{"id":"abc","cerebro":"gpt"}"#), &g, &casa, &nada, reloj);
        assert_eq!(mal.estado, 400, "lo que no es de la lista se dice, no se calla");
        assert_eq!(atender(&pedir("POST", "/api/cerebro", None, r#"{"id":"abc","cerebro":"opus"}"#), &g, &casa, &nada, reloj).estado, 401);
    }

    /// Las dos pastillas del PC, también desde el móvil (2026-10-21): con qué
    /// programa piensa Adeo, con cuál abre las sesiones, y las listas de los dos.
    #[test]
    fn el_programa_de_adeo_y_el_de_sus_sesiones_se_eligen_desde_el_movil() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 0);
        let estado = |metodo: &str, ruta: &str, clave: Option<&str>, cuerpo: &str| atender(&pedir(metodo, ruta, clave, cuerpo), &g, &casa, &nada, reloj).estado;
        let listas = atender(&pedir("GET", "/api/programas", Some(&clave), ""), &g, &casa, &nada, reloj);
        assert_eq!(listas.estado, 200);
        let v: Value = serde_json::from_slice(&listas.cuerpo).unwrap();
        assert_eq!(v["pensadores"][0]["id"], "claude");
        assert_eq!(v["programas"][1]["id"], "codex", "los programas de las sesiones los da la ventana: {v}");
        assert_eq!(estado("POST", "/api/pensador", Some(&clave), r#"{"id":"abc","pensador":"codex"}"#), 200);
        assert_eq!(estado("POST", "/api/pensador", Some(&clave), r#"{"id":"abc","pensador":"rm -rf"}"#), 400);
        assert_eq!(estado("POST", "/api/programa", Some(&clave), r#"{"id":"abc","programa":""}"#), 200, "vacío vuelve al router");
        assert_eq!(estado("POST", "/api/programa", Some(&clave), r#"{"id":"../x","programa":"codex"}"#), 400);
        assert_eq!(estado("GET", "/api/pensador", Some(&clave), ""), 405);
        assert_eq!(estado("POST", "/api/programa", None, r#"{"id":"abc","programa":"codex"}"#), 401);
        assert_eq!(estado("GET", "/api/programas", None, ""), 401);
    }

    #[test]
    fn desde_el_movil_se_abre_una_sesion_en_uno_de_tus_proyectos() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 0);
        let pide = |metodo: &str, ruta: &str, clave: Option<&str>, cuerpo: &str| atender(&pedir(metodo, ruta, clave, cuerpo), &g, &casa, &nada, reloj);
        let lista = pide("GET", "/api/proyectos", Some(&clave), "");
        assert_eq!(lista.estado, 200);
        let v: Value = serde_json::from_slice(&lista.cuerpo).unwrap();
        assert_eq!(v["proyectos"][0]["carpeta"], "C:\\p\\uno", "los proyectos los da la ventana: {v}");

        let abierta = pide("POST", "/api/abrir", Some(&clave), r#"{"carpeta":"C:\\p\\uno","cli":"codex","texto":"  mira el radar  "}"#);
        assert_eq!(abierta.estado, 200);
        let v: Value = serde_json::from_slice(&abierta.cuerpo).unwrap();
        assert_eq!((v["panel"].as_u64(), v["arranque"].as_u64()), (Some(9), Some(77)), "con el arranque, para entrar en ella: {v}");
        let pedido = casa.enviados.borrow().last().cloned().unwrap();
        assert_eq!(pedido, json!({ "carpeta": "C:\\p\\uno", "cli": "codex", "texto": "[móvil] mira el radar" }), "el primer mensaje, con la marca del móvil");
        // Sin primer mensaje no se le inventa uno con la marca sola.
        assert_eq!(pide("POST", "/api/abrir", Some(&clave), r#"{"carpeta":"C:\\p\\uno","cli":"codex"}"#).estado, 200);
        assert_eq!(casa.enviados.borrow().last().cloned().unwrap()["texto"], "");

        // Lo que no es uno de tus proyectos lo dice la ventana, y el móvil lo lee.
        let fuera = pide("POST", "/api/abrir", Some(&clave), r#"{"carpeta":"C:\\Windows","cli":"codex"}"#);
        assert_eq!(fuera.estado, 502);
        assert!(String::from_utf8_lossy(&fuera.cuerpo).contains("no es uno de tus proyectos"));
        let n = casa.enviados.borrow().len();
        for malo in [r#"{"cli":"codex"}"#, r#"{"carpeta":"C:\\p\\uno","cli":"codex; rm"}"#, r#"{"carpeta":"C:\\p\\uno"}"#] {
            assert_eq!(pide("POST", "/api/abrir", Some(&clave), malo).estado, 400, "{malo}");
        }
        let largo = format!(r#"{{"carpeta":"C:\\p\\uno","cli":"codex","texto":"{}"}}"#, "a".repeat(TOPE_TEXTO + 1));
        assert_eq!(pide("POST", "/api/abrir", Some(&clave), &largo).estado, 413);
        assert_eq!(casa.enviados.borrow().len(), n, "lo que no tiene forma no llega a la ventana");
        assert_eq!(pide("GET", "/api/abrir", Some(&clave), "").estado, 405);
        assert_eq!(pide("POST", "/api/proyectos", Some(&clave), "{}").estado, 405);
        assert_eq!(pide("POST", "/api/abrir", None, r#"{"carpeta":"C:\\p\\uno","cli":"codex"}"#).estado, 401);
        assert_eq!(pide("GET", "/api/proyectos", None, "").estado, 401);
    }

    #[test]
    fn desde_el_movil_se_sigue_cualquier_sesion_del_pc() {
        let (g, clave) = emparejada();
        let casa = CasaDeMentira::default();
        let nada = |_: &Ajustes| {};
        let reloj = (Instant::now(), 0);
        let pide = |metodo: &str, ruta: &str, clave: Option<&str>, cuerpo: &str| atender(&pedir(metodo, ruta, clave, cuerpo), &g, &casa, &nada, reloj);
        let lista = pide("GET", "/api/sesiones", Some(&clave), "");
        assert_eq!(lista.estado, 200);
        let v: Value = serde_json::from_slice(&lista.cuerpo).unwrap();
        assert_eq!(v["sesiones"][0]["id"], "s-1", "las sesiones las da la ventana: {v}");

        let seguida = pide("POST", "/api/seguir", Some(&clave), r#"{"id":"s-1"}"#);
        assert_eq!(seguida.estado, 200);
        let v: Value = serde_json::from_slice(&seguida.cuerpo).unwrap();
        assert_eq!((v["panel"].as_u64(), v["arranque"].as_u64()), (Some(4), Some(77)), "{v}");
        assert_eq!(casa.enviados.borrow().last().cloned().unwrap(), json!({ "id": "s-1" }));
        let ida = pide("POST", "/api/seguir", Some(&clave), r#"{"id":"s-9"}"#);
        assert_eq!(ida.estado, 502);
        assert!(String::from_utf8_lossy(&ida.cuerpo).contains("ya no está"));

        let n = casa.enviados.borrow().len();
        for malo in [r#"{}"#, r#"{"id":""}"#, r#"{"id":"../../x"}"#, r#"{"id":"a b"}"#] {
            assert_eq!(pide("POST", "/api/seguir", Some(&clave), malo).estado, 400, "{malo}");
        }
        let largo = format!(r#"{{"id":"{}"}}"#, "a".repeat(129));
        assert_eq!(pide("POST", "/api/seguir", Some(&clave), &largo).estado, 400);
        assert_eq!(casa.enviados.borrow().len(), n, "un id sin forma de id no llega a la ventana");
        assert_eq!(pide("GET", "/api/seguir", Some(&clave), "").estado, 405);
        assert_eq!(pide("POST", "/api/sesiones", Some(&clave), "{}").estado, 405);
        assert_eq!(pide("POST", "/api/seguir", None, r#"{"id":"s-1"}"#).estado, 401);
        assert_eq!(pide("GET", "/api/sesiones", None, "").estado, 401);
    }

    #[test]
    fn emparejar_por_la_red_guarda_el_movil() {
        let g = Mutex::new(Guardia::default());
        let codigo = g.lock().unwrap().nuevo_codigo(Instant::now()).unwrap();
        let casa = CasaDeMentira::default();
        let guardados = RefCell::new(0);
        let contar = |_: &Ajustes| *guardados.borrow_mut() += 1;
        let r = atender(
            &pedir("POST", "/api/emparejar", None, &format!(r#"{{"codigo":"{codigo}","nombre":"Pixel"}}"#)),
            &g,
            &casa,
            &contar,
            (Instant::now(), 0),
        );
        assert_eq!(r.estado, 200);
        let clave = cuerpo_de(&r)["clave"].as_str().unwrap().to_string();
        assert_eq!(*guardados.borrow(), 1, "se guarda al emparejar");
        let yo = atender(&pedir("GET", "/api/yo", Some(&clave), ""), &g, &casa, &contar, (Instant::now(), 0));
        assert_eq!(cuerpo_de(&yo)["nombre"], "Pixel");
    }

    /// Con un socket de verdad: lo que ve `tailscale serve`.
    #[test]
    fn por_un_socket_de_verdad() {
        let escucha = TcpListener::bind("127.0.0.1:0").unwrap();
        let puerto = escucha.local_addr().unwrap().port();
        let (g, clave) = emparejada();
        let hilo = std::thread::spawn(move || {
            let casa = CasaDeMentira::default();
            for _ in 0..2 {
                let (s, _) = escucha.accept().unwrap();
                servir_conexion(s, &g, &casa, &|_| {});
            }
        });
        let pide = |crudo: String| {
            let mut s = TcpStream::connect(("127.0.0.1", puerto)).unwrap();
            s.write_all(crudo.as_bytes()).unwrap();
            let mut fuera = String::new();
            s.read_to_string(&mut fuera).unwrap();
            fuera
        };
        let pagina = pide(format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{puerto}\r\n\r\n"));
        assert!(pagina.starts_with("HTTP/1.1 200"), "{pagina:.80}");
        assert!(pagina.contains("Content-Security-Policy"));
        assert!(pagina.contains("<title>Adeorq</title>"), "sale la página del móvil");
        // En un marco, solo dentro del panel de Munir, y nada de X-Frame-Options,
        // que con DENY lo bloquearía también ahí.
        assert!(pagina.contains(&format!("frame-ancestors 'self' {PANEL_DE_MUNIR};")));
        assert!(!pagina.contains("X-Frame-Options"));
        // Un vídeo: el de «Para ver» (por su dirección), y el `data:` o `blob:`
        // de una página compartida, que con `srcdoc` hereda esta política.
        assert!(pagina.contains("media-src 'self' data: blob:;"), "sin media-src, el <video> cae en default-src 'self'");
        let lista = pide(format!(
            "GET /api/lista HTTP/1.1\r\nHost: 127.0.0.1:{puerto}\r\nAuthorization: Bearer {clave}\r\n\r\n"
        ));
        assert!(lista.starts_with("HTTP/1.1 200"), "{lista:.80}");
        assert!(lista.contains("X-Frame-Options: DENY"));
        assert!(lista.ends_with(r#"[{"id":"abc","titulo":"Una"}]"#));
        hilo.join().unwrap();
    }

    /// Quien manda la petición de byte en byte, sin acabarla nunca. Con el plazo
    /// solo por lectura (lo de antes) cada byte lo renueva y el hilo no se
    /// suelta; con el plazo de la petición entera se suelta a su hora.
    #[test]
    fn una_peticion_a_cuentagotas_suelta_el_hilo_a_su_hora() {
        let escucha = TcpListener::bind("127.0.0.1:0").unwrap();
        let puerto = escucha.local_addr().unwrap().port();
        let gotero = |dura: Duration| {
            std::thread::spawn(move || {
                let mut s = TcpStream::connect(("127.0.0.1", puerto)).unwrap();
                let inicio = Instant::now();
                while inicio.elapsed() < dura && s.write_all(b"G").is_ok() {
                    std::thread::sleep(Duration::from_millis(100));
                }
            })
        };

        // Lo de antes: plazo de 500 ms por lectura, y a los dos segundos sigue leyendo.
        let g = gotero(Duration::from_millis(2500));
        let (s, _) = escucha.accept().unwrap();
        s.set_read_timeout(Some(Duration::from_millis(500))).unwrap();
        let inicio = Instant::now();
        let _ = leer_peticion(&mut &s);
        assert!(inicio.elapsed() >= Duration::from_secs(2), "el plazo por lectura no lo corta");
        g.join().unwrap();

        // Lo de ahora: 500 ms para la petición entera.
        let g = gotero(Duration::from_millis(2500));
        let (s, _) = escucha.accept().unwrap();
        let inicio = Instant::now();
        let r = leer_peticion(&mut ConPlazo { s: &s, hasta: Instant::now() + Duration::from_millis(500) });
        assert!(inicio.elapsed() < Duration::from_millis(1200), "tardó {:?}", inicio.elapsed());
        assert_eq!(r.err().map(|(estado, _)| estado), Some(408));
        drop(s);
        g.join().unwrap();
    }

    #[test]
    fn la_direccion_sale_del_estado_de_tailscale() {
        let estado = r#"{"BackendState":"Running","Self":{"DNSName":"mi-pc.tail1234.ts.net.","HostName":"mi-pc"}}"#;
        assert_eq!(direccion_de_estado(estado), (true, Some("mi-pc.tail1234.ts.net".into())));
        assert_eq!(direccion_de_estado(r#"{"BackendState":"NeedsLogin","Self":{"DNSName":""}}"#), (false, None));
        assert_eq!(direccion_de_estado("no es json"), (false, None));
    }

    #[test]
    fn los_moviles_de_la_red_salen_con_si_estan_conectados() {
        // La forma de `tailscale status --json` de su PC el 2026-10-15: su
        // Android llevaba tres días fuera y la dirección no le abría nada.
        let estado = r#"{"BackendState":"Running","Self":{"HostName":"BBV2Munito","OS":"windows"},"Peer":{
            "nodekey:a":{"HostName":"A37 de Mun","OS":"android","Online":false,"LastSeen":"2026-10-12T14:34:01.1Z"},
            "nodekey:b":{"HostName":"portatil","OS":"linux","Online":true,"LastSeen":"0001-01-01T00:00:00Z"},
            "nodekey:c":{"HostName":"iPhone","OS":"iOS","Online":true,"LastSeen":"0001-01-01T00:00:00Z"}}}"#;
        let m = moviles_de_estado(estado);
        assert_eq!(m.len(), 2, "el portátil no es un móvil: {m:?}");
        assert_eq!(m[0], MovilEnTailscale { nombre: "iPhone".into(), en_linea: true, visto: 0 });
        assert_eq!(m[1].nombre, "A37 de Mun");
        assert!(!m[1].en_linea);
        assert_eq!(m[1].visto, 1_791_815_641);
        assert!(moviles_de_estado(r#"{"BackendState":"Running"}"#).is_empty());
        assert!(moviles_de_estado("no es json").is_empty());
    }

    /// Que Windows de verdad apunta la petición: se le pregunta su estado con
    /// `CallNtPowerInformation`, que es lo que mira para decidir si se duerme.
    #[cfg(windows)]
    #[test]
    fn con_el_movil_encendido_windows_sabe_que_no_debe_dormirse() {
        use windows_sys::Win32::System::Power::{CallNtPowerInformation, SystemExecutionState, ES_SYSTEM_REQUIRED};
        let estado = || {
            let mut e: u32 = 0;
            let r = unsafe {
                CallNtPowerInformation(SystemExecutionState, std::ptr::null(), 0, (&mut e as *mut u32).cast(), 4)
            };
            assert_eq!(r, 0, "CallNtPowerInformation falló");
            e
        };
        std::thread::spawn(move || {
            assert!(no_dormir(true), "Windows rechazó la petición");
            assert_ne!(estado() & ES_SYSTEM_REQUIRED, 0, "con la petición puesta, el sistema tiene que estar requerido");
            assert!(!no_dormir(false));
        })
        .join()
        .unwrap();
    }

    /// Con la forma de `ipn.ServeConfig` (tailscale/ipn/serve.go): lo que vale
    /// es lo que está PUESTO, no lo que contestó `serve` al pedírselo.
    #[test]
    fn se_sabe_si_el_conserje_esta_puesto_y_si_hay_otra_cosa_en_su_puerto() {
        let puesto = |web: &str| en_el_puerto(&format!(r#"{{"TCP":{{"8443":{{"HTTPS":true}}}},"Web":{web}}}"#));
        // Sin HTTPS activado en la cuenta, `serve` contesta y no pone nada.
        assert_eq!(en_el_puerto("null"), Puesto::default());
        assert_eq!(en_el_puerto("{}"), Puesto::default());
        assert_eq!(
            puesto(r#"{"mi-pc.tail1234.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3013"}}}}"#),
            Puesto { nuestro: true, ajeno: None }
        );
        // Lo que Munir tuviera en el 443 no es asunto del conserje.
        assert_eq!(
            puesto(r#"{"mi-pc.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:5173"}}},
                      "mi-pc.tail1234.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://localhost:3013/"}}}}"#),
            Puesto { nuestro: true, ajeno: None }
        );
        // Otra cosa en su puerto: no se pisa, y si comparte origen se avisa.
        assert_eq!(
            puesto(r#"{"mi-pc.tail1234.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:5173"}}}}"#),
            Puesto { nuestro: false, ajeno: Some("/ → http://127.0.0.1:5173".into()) }
        );
        assert_eq!(
            puesto(r#"{"mi-pc.tail1234.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3013"},"/docs":{"Path":"C:\\web"}}}}"#),
            Puesto { nuestro: true, ajeno: Some("/docs → C:\\web".into()) }
        );
        assert_eq!(
            en_el_puerto(r#"{"TCP":{"8443":{"TCPForward":"127.0.0.1:22"}}}"#),
            Puesto { nuestro: false, ajeno: Some("tcp → 127.0.0.1:22".into()) }
        );
    }
}
