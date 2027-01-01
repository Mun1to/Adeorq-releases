//! Lo que un agente le enseña a Munir en el móvil: una imagen, una página HTML
//! de un solo archivo o una web que corre en este PC (`127.0.0.1:<puerto>`).
//!
//! Munir, 2026-11-07, de madrugada: «que en adeorq movil se puedan ver
//! imagenes o webs temporales locales de lo que vas haciendo». Hasta hoy, lo
//! que un agente le enseñaba (una captura, el PNG de una tarjeta, la página de
//! opciones de la regla AC) se abría en el navegador del PC, y estando fuera
//! no le llegaba.
//!
//! Lo que no se negocia, y cómo se cumple:
//! - **Solo lo compartido a propósito.** El agente nombra UN archivo o UN
//!   puerto con `compartir_en_el_movil`; el móvil pide lo compartido por su id,
//!   nunca una ruta. No hay forma de listar una carpeta.
//! - **No cualquier ruta.** El archivo tiene que estar en la carpeta de
//!   proyectos, en la temporal (la de las sesiones de los agentes) o en una que
//!   la persona haya escrito en `compartir_carpetas.txt` (`CARPETAS_DE_MAS`), ser una
//!   imagen o un HTML, y no pasar por ninguna carpeta de `PROHIBIDOS` (las
//!   bóvedas BUNKER y PERSONAL, `copias-mama`, las claves). Se vuelve a mirar
//!   cada vez que se sirve, ya resuelto por el sistema: un enlace que apunte
//!   fuera no cuela.
//! - **El mismo emparejado y Tailscale de siempre**: se sirve por `/api/`, con
//!   la clave del móvil (`movil.rs`).
//! - **Caduca solo**: a las `HORAS_DE_FABRICA`, o a las que diga el agente sin
//!   pasar de `HORAS_TOPE`; y lo que ya abrió en el móvil, una hora después de
//!   la última vez que lo miró (`VIDA_TRAS_ABRIR_MS`). Munir, 2026-11-14: «haz
//!   que se vaya limpiando lo de que ver en el movil». Tenía 26 en la lista,
//!   de cinco sesiones, alguna con 63 h por delante. Y se quita a mano: uno
//!   («Quitar») o todos («Vaciar»).
//! - **Una web del PC viaja como captura**, no como página: solo salen sus
//!   píxeles, a ancho de móvil (`capturar_web`, con el Edge del sistema y un
//!   perfil de usar y tirar). Servirla entera por el mismo origen que la página
//!   del móvil le daría a su JavaScript la clave del emparejado.
//! - **Una página HTML** sí va entera, pero el móvil la pinta en un marco
//!   `sandbox` sin `allow-same-origin`: su JavaScript corre en un origen opaco
//!   y no llega a la clave ni a la API.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Los que se guardan a la vez; el más viejo se va primero. Una sesión que
/// enseña una tanda manda seis de golpe: con quince caben dos tandas y algo.
pub const TOPE: usize = 15;
pub const HORAS_DE_FABRICA: u64 = 12;
pub const HORAS_TOPE: u64 = 24;
/// Lo que le queda a algo desde la última vez que se abrió en el móvil (la
/// vista entera o la web en vivo), sin pasar nunca de su `caduca`.
pub const VIDA_TRAS_ABRIR_MS: u64 = 3_600_000;
/// Abrirlo otra vez antes de esto no vuelve a escribir la lista: la web en
/// vivo lo apunta en cada petición.
const APUNTAR_ABIERTO_MS: u64 = 60_000;
/// Leer, cambiar y guardar la lista va de uno en uno: el MCP comparte desde un
/// hilo, el móvil quita desde otro y la web en vivo apunta que se abrió.
static CERROJO: Mutex<()> = Mutex::new(());

fn cerrojo() -> std::sync::MutexGuard<'static, ()> {
    CERROJO.lock().unwrap_or_else(|e| e.into_inner())
}
/// Lo que pesa como mucho un archivo compartido.
pub const TOPE_BYTES: u64 = 25 * 1024 * 1024;
/// Un vídeo puede pesar más: viaja a trozos, nunca entero en la memoria.
pub const TOPE_BYTES_VIDEO: u64 = 200 * 1024 * 1024;
/// Lo que se manda como mucho por cada rango que pide el navegador. Un
/// `bytes=0-` de un vídeo grande se contesta con su primer trozo, y el
/// navegador pide el siguiente cuando le hace falta.
pub const TROZO_VIDEO: u64 = 4 * 1024 * 1024;
const TOPE_TITULO: usize = 200;
/// Una captura se repite como mucho cada tanto: la lista y la vista la piden a la vez.
const CAPTURA_VALE_MS: u64 = 60_000;

/// Trozos de ruta que nunca se enseñan, se escriban como se escriban. Las dos
/// bóvedas de Obsidian de Munir (`BUNKER\BUNKER` y `BUNKER\PERSONAL`), las
/// copias de su madre en Moneorq, y lo que guarda claves.
pub const PROHIBIDOS: [&str; 12] = [
    "bunker",
    "personal",
    "copias-mama",
    ".ssh",
    ".gnupg",
    ".git",
    ".adeorq-apple",
    ".vocript-apple",
    "secretos",
    ".claude",
    ".codex",
    ".gemini",
];

/// Los puertos de este PC que no se enseñan: el MCP de Adeorq, la propia
/// página del móvil y la web en vivo, los de fábrica y los que diga el entorno
/// de una Adeorq aislada de pruebas.
fn puertos_de_adeorq() -> Vec<u16> {
    let mut p = vec![3012, crate::movil::PUERTO, crate::vivo::PUERTO];
    p.extend(crate::mcp::puerto().ok());
    p.extend(crate::movil::puerto().ok());
    p.extend(crate::vivo::puerto().ok());
    p
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Tipo {
    Imagen,
    Pagina,
    Web,
    /// Un mp4 o un webm. Munir, 2026-12-07, desde el móvil: «arregla lo de que
    /// no se vea el vídeo en mi móvil de una vez por todas». Se sirve a trozos
    /// (`video`), porque Chrome en Android pide rangos para buscar dentro.
    Video,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Compartido {
    pub id: String,
    pub titulo: String,
    pub tipo: Tipo,
    /// El archivo, ya resuelto por el sistema (imagen o página).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ruta: Option<String>,
    /// La web de este PC (`Tipo::Web`): su puerto y la ruta dentro.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub puerto: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub camino: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proyecto: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub panel: Option<u32>,
    /// El arranque de Adeorq en que se compartió: `panel` solo vale dentro de él.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arranque: Option<u64>,
    /// Milisegundos.
    pub creado: u64,
    pub caduca: u64,
    /// La última vez que se abrió en el móvil, en ms. Desde entonces le queda
    /// `VIDA_TRAS_ABRIR_MS` (ver `se_va`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub abierto: Option<u64>,
}

impl Compartido {
    /// La terminal que lo compartió, si sigue abierta: a ella va lo que contestes debajo.
    pub fn contesta(&self, arranque: u64, abiertos: &[u32]) -> Option<u32> {
        self.panel.filter(|p| self.arranque == Some(arranque) && abiertos.contains(p))
    }

    /// Cuándo se va de verdad: a su `caduca`, o una hora después de abrirlo si
    /// eso llega antes.
    pub fn se_va(&self) -> u64 {
        self.abierto.map_or(self.caduca, |a| self.caduca.min(a.saturating_add(VIDA_TRAS_ABRIR_MS)))
    }
}

/// Lo que pide el agente.
#[derive(Clone, Debug, Default)]
pub struct Pedido {
    pub titulo: String,
    pub ruta: Option<String>,
    pub puerto: Option<u16>,
    pub camino: Option<String>,
    pub horas: Option<u64>,
    pub proyecto: Option<String>,
    pub panel: Option<u32>,
    pub arranque: Option<u64>,
}

/// Una carpeta más, elegida por la persona: una ruta por línea en
/// `compartir_carpetas.txt`, en los datos de Adeorq. Vacía de fábrica.
const CARPETAS_DE_MAS: &str = "compartir_carpetas.txt";

/// Las de `CARPETAS_DE_MAS`, sin las que abrirían de par en par: la raíz de un disco,
/// la carpeta de usuario o algo que la contenga, y las que pasan por una protegida.
fn carpetas_de_mas(texto: &str, casa: Option<&Path>) -> Vec<PathBuf> {
    texto
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(PathBuf::from)
        .filter(|p| p.is_absolute() && prohibido_en(p).is_none())
        .filter_map(|p| p.canonicalize().ok())
        .filter(|p| p.is_dir() && p.parent().is_some() && prohibido_en(p).is_none())
        .filter(|p| casa.and_then(|c| c.canonicalize().ok()).is_some_and(|c| !c.starts_with(p)))
        .collect()
}

/// Dónde puede estar lo que se comparte: la carpeta de proyectos, la temporal y las que
/// haya añadido la persona, resueltas por el sistema.
pub fn raices_de_verdad() -> Vec<PathBuf> {
    let de_mas = crate::dir_datos()
        .ok()
        .and_then(|d| std::fs::read_to_string(d.join(CARPETAS_DE_MAS)).ok())
        .map(|t| carpetas_de_mas(&t, crate::dir_casa().as_deref()))
        .unwrap_or_default();
    [crate::workspace::raiz_por_defecto(), std::env::temp_dir()]
        .into_iter()
        .chain(de_mas)
        .filter_map(|r| r.canonicalize().ok())
        .collect()
}

pub fn dir_de_verdad() -> Result<PathBuf, String> {
    Ok(crate::dir_datos_creado()?.join("compartidos"))
}

fn limpio(s: &str, tope: usize) -> String {
    s.chars().filter(|c| !c.is_control()).take(tope).collect::<String>().trim().to_string()
}

fn tipo_por_extension(p: &Path) -> Option<Tipo> {
    match p.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" => Some(Tipo::Imagen),
        "html" | "htm" => Some(Tipo::Pagina),
        "mp4" | "webm" => Some(Tipo::Video),
        _ => None,
    }
}

/// El tipo de contenido de un vídeo compartido, por su extensión.
fn mime_de_video(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
        Some("webm") => "video/webm",
        _ => "video/mp4",
    }
}

/// El tipo de contenido de una imagen compartida, por su extensión.
pub fn mime_de_imagen(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
        Some("png") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        _ => "image/jpeg",
    }
}

/// La carpeta protegida por la que pasa esa ruta, si pasa por alguna.
fn prohibido_en(p: &Path) -> Option<String> {
    p.components().find_map(|c| {
        let trozo = c.as_os_str().to_string_lossy().to_lowercase();
        PROHIBIDOS.contains(&trozo.as_str()).then_some(trozo)
    })
}

/// Comprueba un archivo para compartirlo, o para servirlo otra vez: el que se
/// resuelve AHORA, no el de cuando se compartió.
pub fn archivo_valido(ruta: &str, raices: &[PathBuf]) -> Result<(PathBuf, Tipo), String> {
    let (real, meta) = ruta_valida(ruta, raices)?;
    let tipo = tipo_por_extension(&real)
        .ok_or("Solo se comparte una imagen (png, jpg, gif, webp), un vídeo (mp4, webm) o una página HTML de un solo archivo.")?;
    let tope = if tipo == Tipo::Video { TOPE_BYTES_VIDEO } else { TOPE_BYTES };
    if meta.len() > tope {
        return Err(format!("Pesa demasiado: como mucho {} MB.", tope / 1024 / 1024));
    }
    Ok((real, tipo))
}

/// Lo de la ruta, sin mirar qué archivo es: entera, por ninguna carpeta
/// protegida, un archivo y dentro de `raices`. Lo usan también las imágenes de
/// las decisiones, que dicen sus propios tipos y su propio tope.
pub fn ruta_valida(ruta: &str, raices: &[PathBuf]) -> Result<(PathBuf, std::fs::Metadata), String> {
    let pedida = Path::new(ruta.trim());
    if !pedida.is_absolute() {
        return Err(format!("«{ruta}» no es una ruta entera: pásala desde la unidad (C:\\…)."));
    }
    if let Some(c) = prohibido_en(pedida) {
        return Err(format!("Eso no se enseña nunca en el móvil: pasa por «{c}», que es una carpeta protegida."));
    }
    let real = pedida.canonicalize().map_err(|_| format!("No encuentro «{ruta}»."))?;
    if let Some(c) = prohibido_en(&real) {
        return Err(format!("Eso no se enseña nunca en el móvil: pasa por «{c}», que es una carpeta protegida."));
    }
    let meta = std::fs::metadata(&real).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Solo se comparte un archivo, nunca una carpeta.".into());
    }
    // Por trozos de ruta, no por texto (`C:\proyectos-copia` no está dentro).
    if !raices.iter().any(|r| real.starts_with(r)) {
        // Sin el `\\?\` que pone Windows al resolverla: el agente no lo escribió.
        let donde = raices.iter().map(|r| r.display().to_string().trim_start_matches(r"\\?\").to_string()).collect::<Vec<_>>().join(" o ");
        return Err(format!("Solo se comparte lo que está en {donde}."));
    }
    Ok((real, meta))
}

/// La ruta dentro de la web: empieza por `/` y no lleva nada que cambie de
/// sitio (`\`, espacios, `@`).
fn camino_valido(camino: Option<&str>) -> Result<String, String> {
    let c = camino.map(str::trim).filter(|c| !c.is_empty()).unwrap_or("/");
    if !c.starts_with('/') || c.starts_with("//") || c.len() > 500 || c.chars().any(|x| x.is_whitespace() || x.is_control() || x == '\\' || x == '@') {
        return Err(format!("`urlPath` tiene que ser una ruta como «/» o «/guia.html», y «{c}» no lo es."));
    }
    Ok(c.to_string())
}

pub fn puerto_valido(puerto: u16) -> Result<(), String> {
    if puerto < 1024 {
        return Err("Solo se capturan webs de puertos de 1024 para arriba.".into());
    }
    if puertos_de_adeorq().contains(&puerto) {
        return Err(format!("El {puerto} es de Adeorq: ese no se enseña."));
    }
    Ok(())
}

/// Lo comprueba y lo deja listo, sin guardarlo todavía.
pub fn preparar(p: &Pedido, ahora: u64, raices: &[PathBuf], id: String) -> Result<Compartido, String> {
    let titulo = limpio(&p.titulo, TOPE_TITULO);
    if titulo.is_empty() {
        return Err("Ponle un título (title): es lo que lee Munir en la lista.".into());
    }
    let horas = p.horas.unwrap_or(HORAS_DE_FABRICA).clamp(1, HORAS_TOPE);
    let (tipo, ruta, puerto, camino) = match (&p.ruta, p.puerto) {
        (Some(_), Some(_)) => return Err("O un archivo (path) o una web (port), las dos cosas a la vez no.".into()),
        (None, None) => return Err("Falta qué enseñar: un archivo (path) o el puerto de una web de este PC (port).".into()),
        (Some(r), None) => {
            let (real, tipo) = archivo_valido(r, raices)?;
            (tipo, Some(real.to_string_lossy().into_owned()), None, None)
        }
        (None, Some(n)) => {
            puerto_valido(n)?;
            (Tipo::Web, None, Some(n), Some(camino_valido(p.camino.as_deref())?))
        }
    };
    Ok(Compartido {
        id,
        titulo,
        tipo,
        ruta,
        puerto,
        camino,
        proyecto: p.proyecto.as_deref().map(|t| limpio(t, TOPE_TITULO)).filter(|t| !t.is_empty()),
        panel: p.panel,
        arranque: p.arranque,
        creado: ahora,
        caduca: ahora + horas * 3_600_000,
        abierto: None,
    })
}

fn archivo_lista(dir: &Path) -> PathBuf {
    dir.join("compartidos.json")
}

fn leer_lista(dir: &Path) -> Vec<Compartido> {
    std::fs::read(archivo_lista(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn guardar_lista(dir: &Path, lista: &[Compartido]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let destino = archivo_lista(dir);
    let temporal = destino.with_extension("json.tmp");
    std::fs::write(&temporal, serde_json::to_vec_pretty(lista).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&temporal, &destino).map_err(|e| {
        let _ = std::fs::remove_file(&temporal);
        e.to_string()
    })
}

/// Un id que no es de este almacén no lleva a ningún archivo.
pub fn id_valido(id: &str) -> bool {
    id.len() == 32 && id.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn captura_de(dir: &Path, id: &str) -> Option<PathBuf> {
    id_valido(id).then(|| dir.join(format!("{id}.png")))
}

/// Su foto en la lista de «Para ver» (`compartidos_foto.rs`).
pub fn foto_de(dir: &Path, id: &str) -> Option<PathBuf> {
    id_valido(id).then(|| dir.join(format!("{id}.webp")))
}

pub fn con_foto(dir: &Path, id: &str) -> bool {
    foto_de(dir, id).is_some_and(|f| f.is_file())
}

/// Guarda su foto si sigue compartido: hacerla tarda, y pudo quitarse mientras.
pub fn guardar_foto(dir: &Path, id: &str, foto: &[u8], ahora: u64) -> Result<(), String> {
    let _c = cerrojo();
    match foto_de(dir, id) {
        Some(f) if vivos_de(dir, ahora).iter().any(|c| c.id == id) => std::fs::write(f, foto).map_err(|e| e.to_string()),
        _ => Ok(()),
    }
}

/// Lo que se guardó de uno al enseñarlo: su captura y su foto.
fn borrar_captura(dir: &Path, id: &str) {
    for f in [captura_de(dir, id), foto_de(dir, id)].into_iter().flatten() {
        let _ = std::fs::remove_file(f);
    }
}

/// Lo vivo, sin el cerrojo: quien llama ya lo tiene.
fn vivos_de(dir: &Path, ahora: u64) -> Vec<Compartido> {
    let todos = leer_lista(dir);
    let (vivos, idos): (Vec<_>, Vec<_>) = todos.into_iter().partition(|c| c.se_va() > ahora);
    if !idos.is_empty() {
        for c in &idos {
            borrar_captura(dir, &c.id);
        }
        let _ = guardar_lista(dir, &vivos);
    }
    let mut vivos = vivos;
    vivos.sort_by(|a, b| b.creado.cmp(&a.creado));
    vivos
}

/// Lo que sigue vivo, el más nuevo primero. Lo caducado se borra al pasar.
pub fn vigentes(dir: &Path, ahora: u64) -> Vec<Compartido> {
    let _c = cerrojo();
    vivos_de(dir, ahora)
}

/// Lo guarda. Si ya había `TOPE`, se va el más viejo.
pub fn guardar(dir: &Path, c: Compartido, ahora: u64) -> Result<Compartido, String> {
    let _c = cerrojo();
    let mut lista = vivos_de(dir, ahora);
    lista.insert(0, c.clone());
    for viejo in lista.split_off(TOPE.min(lista.len())) {
        borrar_captura(dir, &viejo.id);
    }
    guardar_lista(dir, &lista)?;
    Ok(c)
}

pub fn buscar(dir: &Path, id: &str, ahora: u64) -> Option<Compartido> {
    if !id_valido(id) {
        return None;
    }
    vigentes(dir, ahora).into_iter().find(|c| c.id == id)
}

/// Lo apunta como abierto ahora (la vista entera del móvil, o la web en vivo):
/// desde aquí le queda una hora, sin pasar de su `caduca`. Devuelve cómo
/// queda, o `None` si ya no está. Dentro del mismo minuto no se reescribe.
pub fn abrir(dir: &Path, id: &str, ahora: u64) -> Option<Compartido> {
    if !id_valido(id) {
        return None;
    }
    let _c = cerrojo();
    let mut lista = vivos_de(dir, ahora);
    let c = lista.iter_mut().find(|c| c.id == id)?;
    if c.abierto.is_none_or(|a| ahora.saturating_sub(a) >= APUNTAR_ABIERTO_MS) {
        c.abierto = Some(ahora);
        let hecho = c.clone();
        let _ = guardar_lista(dir, &lista);
        return Some(hecho);
    }
    Some(c.clone())
}

/// Quita uno («Quitar» en el móvil), con su captura. Si estaba, `true`.
pub fn quitar(dir: &Path, id: &str, ahora: u64) -> Result<bool, String> {
    if !id_valido(id) {
        return Ok(false);
    }
    let _c = cerrojo();
    let mut lista = vivos_de(dir, ahora);
    let antes = lista.len();
    lista.retain(|c| c.id != id);
    if lista.len() == antes {
        return Ok(false);
    }
    borrar_captura(dir, id);
    guardar_lista(dir, &lista)?;
    Ok(true)
}

/// Quita todos («Vaciar» en el móvil). Devuelve cuántos había.
pub fn vaciar(dir: &Path, ahora: u64) -> Result<usize, String> {
    let _c = cerrojo();
    let lista = vivos_de(dir, ahora);
    for c in &lista {
        borrar_captura(dir, &c.id);
    }
    if !lista.is_empty() {
        guardar_lista(dir, &[])?;
    }
    Ok(lista.len())
}

/// Un id nuevo: 16 bytes del sistema, en hexadecimal.
pub fn id_nuevo() -> Result<String, String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| format!("sin aleatoriedad del sistema: {e}"))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// Lo que se le manda al móvil de uno compartido: su tipo de contenido y sus
/// bytes. El archivo se vuelve a comprobar ahora; una web se captura (o se
/// reutiliza la captura de hace menos de un minuto, salvo `nueva`).
pub fn contenido(
    dir: &Path,
    c: &Compartido,
    raices: &[PathBuf],
    nueva: bool,
    ahora: u64,
    capturar: &dyn Fn(u16, &str) -> Result<Vec<u8>, String>,
) -> Result<(&'static str, Vec<u8>), String> {
    match c.tipo {
        Tipo::Imagen | Tipo::Pagina => {
            let (real, tipo) = archivo_valido(c.ruta.as_deref().unwrap_or(""), raices)?;
            if tipo != c.tipo {
                return Err("Ese archivo ya no es lo que se compartió.".into());
            }
            let bytes = std::fs::read(&real).map_err(|e| e.to_string())?;
            // La página viaja como texto: el móvil la pinta en un marco cerrado,
            // y abierta sola en el navegador no se ejecutaría como página.
            Ok((if tipo == Tipo::Imagen { mime_de_imagen(&real) } else { "text/plain; charset=utf-8" }, bytes))
        }
        // Un vídeo no viaja entero ni con la clave en la cabecera: el `<video>`
        // lo pide por su dirección y a trozos (`video`).
        Tipo::Video => Err("Un vídeo se pide por /api/compartido/video, a trozos.".into()),
        Tipo::Web => {
            let destino = captura_de(dir, &c.id).ok_or("Ese id no es de este almacén.")?;
            let reciente = std::fs::metadata(&destino)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .is_some_and(|t| ahora.saturating_sub(t.as_millis() as u64) < CAPTURA_VALE_MS);
            if reciente && !nueva {
                if let Ok(b) = std::fs::read(&destino) {
                    return Ok(("image/png", b));
                }
            }
            let png = capturar(c.puerto.unwrap_or(0), c.camino.as_deref().unwrap_or("/"))?;
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            let _ = std::fs::write(&destino, &png);
            Ok(("image/png", png))
        }
    }
}

/// Qué parte de un vídeo de `total` bytes se manda, según la cabecera `Range`.
#[derive(Debug, PartialEq, Eq)]
pub enum Tramo {
    /// Sin `Range`, o con uno que no se entiende (varios rangos, otra unidad):
    /// entero, con un 200, como deja RFC 9110.
    Entero,
    /// Del byte `.0` al `.1`, los dos dentro: un 206.
    Parte(u64, u64),
    /// Empieza pasado el final: un 416.
    Fuera,
}

/// `bytes=a-b`, `bytes=a-` y `bytes=-n` (los últimos `n`). Cada parte, como
/// mucho de `TROZO_VIDEO`: el navegador mira `Content-Range` y pide lo que falta.
pub fn tramo(range: Option<&str>, total: u64) -> Tramo {
    let Some((unidad, pedido)) = range.and_then(|r| r.trim().split_once('=')) else {
        return Tramo::Entero;
    };
    if !unidad.trim().eq_ignore_ascii_case("bytes") || pedido.contains(',') {
        return Tramo::Entero;
    }
    let Some((a, b)) = pedido.trim().split_once('-') else {
        return Tramo::Entero;
    };
    let cifra = |s: &str| if !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit()) { s.parse::<u64>().ok() } else { None };
    let (desde, hasta) = match (cifra(a.trim()), cifra(b.trim()), a.trim().is_empty(), b.trim().is_empty()) {
        // Los últimos `n` bytes.
        (None, Some(n), true, false) => {
            if n == 0 || total == 0 {
                return Tramo::Fuera;
            }
            (total.saturating_sub(n), total - 1)
        }
        (Some(desde), None, false, true) => (desde, u64::MAX),
        (Some(desde), Some(hasta), false, false) if hasta >= desde => (desde, hasta),
        _ => return Tramo::Entero,
    };
    if desde >= total {
        return Tramo::Fuera;
    }
    Tramo::Parte(desde, hasta.min(total - 1).min(desde + TROZO_VIDEO - 1))
}

/// Lo que se manda de un vídeo compartido.
#[derive(Debug, PartialEq, Eq)]
pub enum Video {
    Entero { tipo: &'static str, bytes: Vec<u8> },
    Parte { tipo: &'static str, desde: u64, total: u64, bytes: Vec<u8> },
    Fuera { total: u64 },
}

/// Un vídeo compartido, entero o el trozo que pide `range`. El archivo se
/// vuelve a comprobar ahora, como en `contenido`, y del disco se lee solo el trozo.
pub fn video(c: &Compartido, raices: &[PathBuf], range: Option<&str>) -> Result<Video, String> {
    use std::io::{Read, Seek, SeekFrom};
    if c.tipo != Tipo::Video {
        return Err("Eso no es un vídeo.".into());
    }
    let (real, tipo) = archivo_valido(c.ruta.as_deref().unwrap_or(""), raices)?;
    if tipo != Tipo::Video {
        return Err("Ese archivo ya no es lo que se compartió.".into());
    }
    let mut f = std::fs::File::open(&real).map_err(|e| e.to_string())?;
    let total = f.metadata().map_err(|e| e.to_string())?.len();
    let tipo = mime_de_video(&real);
    match tramo(range, total) {
        Tramo::Fuera => Ok(Video::Fuera { total }),
        // Entero solo si cabe en un trozo: sin `Range` (o con uno de varios
        // tramos), un vídeo de 200 MB acababa entero en la memoria, y con 32
        // conexiones a la vez, 6,4 GB (revisión aparte, 2026-12-07). El
        // `<video>` siempre pide con `Range`; lo que no, se queda fuera.
        Tramo::Entero if total > TROZO_VIDEO => {
            Err("Este vídeo pesa más de 4 MB y se pide a trozos (con la cabecera Range), como lo pide el reproductor.".into())
        }
        Tramo::Entero => {
            let mut bytes = Vec::new();
            f.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            Ok(Video::Entero { tipo, bytes })
        }
        Tramo::Parte(desde, hasta) => {
            let mut bytes = vec![0; usize::try_from(hasta - desde + 1).map_err(|e| e.to_string())?];
            f.seek(SeekFrom::Start(desde)).map_err(|e| e.to_string())?;
            f.read_exact(&mut bytes).map_err(|e| e.to_string())?;
            Ok(Video::Parte { tipo, desde, total, bytes })
        }
    }
}

/// Si hay algo escuchando en ese puerto de este PC. Con tope de tiempo: en
/// Windows, conectar a un puerto cerrado tarda dos segundos en decir que no.
pub fn alguien_escucha(puerto: u16) -> bool {
    donde_escucha(puerto).is_some()
}

/// En qué dirección de ESTE PC contesta ese puerto.
pub fn donde_escucha(puerto: u16) -> Option<std::net::SocketAddr> {
    conectar(puerto)?.peer_addr().ok()
}

/// Conecta con ese puerto de este PC: por `127.0.0.1` y, si ahí no hay nadie, por `::1`.
/// Vite escucha en `localhost`, que en Windows puede ser solo la segunda, y se le decía a
/// quien compartía que no había nada (2026-12-21). Nunca otra dirección. La que contestó
/// va primero la vez siguiente: en Windows, un «no» tarda dos segundos, y la web en vivo
/// conecta una vez por petición.
pub fn conectar(puerto: u16) -> Option<std::net::TcpStream> {
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
    static POR_SEIS: Mutex<Vec<u16>> = Mutex::new(Vec::new());
    let mut sitios = [IpAddr::V4(Ipv4Addr::LOCALHOST), IpAddr::V6(Ipv6Addr::LOCALHOST)];
    if POR_SEIS.lock().unwrap_or_else(|e| e.into_inner()).contains(&puerto) {
        sitios.reverse();
    }
    let (ip, tcp) = sitios.into_iter().find_map(|ip| {
        let a = SocketAddr::from((ip, puerto));
        std::net::TcpStream::connect_timeout(&a, std::time::Duration::from_millis(2500)).ok().map(|t| (ip, t))
    })?;
    let mut seis = POR_SEIS.lock().unwrap_or_else(|e| e.into_inner());
    seis.retain(|p| *p != puerto);
    if ip.is_ipv6() {
        seis.push(puerto);
    }
    Some(tcp)
}

#[cfg(windows)]
fn edge() -> Option<PathBuf> {
    let mut sitios = Vec::new();
    for var in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
        if let Some(base) = std::env::var_os(var) {
            sitios.push(PathBuf::from(base).join("Microsoft").join("Edge").join("Application").join("msedge.exe"));
        }
    }
    sitios.into_iter().find(|p| p.is_file())
}

#[cfg(not(windows))]
fn edge() -> Option<PathBuf> {
    None
}

/// Lo que mide de ancho la captura, en píxeles CSS. El Edge sin ventana no pinta
/// una página a menos de 486: con los 412 de un móvil la pintaba a 486 y recortaba
/// la captura, y a toda web le faltaba su lado derecho (medido el 2026-12-26). A
/// 500 sigue saliendo con su forma de móvil, y entera.
pub const ANCHO_CAPTURA: u32 = 500;
const ALTO_CAPTURA: u32 = 1800;

/// Una captura de `http://127.0.0.1:<puerto><camino>` a ancho de móvil, con el
/// Edge del sistema sin ventana y un perfil de usar y tirar (no toca el suyo).
/// Al doble de densidad, para que la letra se lea en la pantalla del móvil.
pub fn capturar_web(puerto: u16, camino: &str) -> Result<Vec<u8>, String> {
    con_el_edge(&url_de_la_web(puerto, camino)?, (ANCHO_CAPTURA, ALTO_CAPTURA), "2", "png", Some(4000))
}

/// La dirección de una web de este PC, si es de las que se enseñan y contesta.
pub fn url_de_la_web(puerto: u16, camino: &str) -> Result<String, String> {
    puerto_valido(puerto)?;
    let camino = camino_valido(Some(camino))?;
    let sitio_web = donde_escucha(puerto).ok_or_else(|| format!("No hay nada escuchando en el puerto {puerto} de este PC: arranca la web antes de mirarla."))?;
    Ok(format!("http://{sitio_web}{camino}"))
}

/// Una foto de `url` con el Edge del sistema: `(ancho, alto)` en píxeles CSS, a
/// esa `escala`, en `formato` (png o webp). Con `reloj`, los milisegundos que le
/// corren a la página, deprisa, antes de la foto; sin él, sale en cuanto carga.
pub fn con_el_edge(url: &str, (ancho, alto): (u32, u32), escala: &str, formato: &str, reloj: Option<u32>) -> Result<Vec<u8>, String> {
    use crate::SinVentana;
    let navegador = edge().ok_or("En este equipo no encuentro el Edge con el que se capturan las webs: comparte una captura (path) en su lugar.")?;
    let mut sitio = [0u8; 8];
    getrandom::fill(&mut sitio).map_err(|e| e.to_string())?;
    let tmp = std::env::temp_dir().join(format!("adeorq-captura-{}", sitio.iter().map(|x| format!("{x:02x}")).collect::<String>()));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let salida = tmp.join(format!("captura.{formato}"));
    let resultado = (|| {
        let mut hijo = std::process::Command::new(&navegador)
            .args([
                "--headless=new",
                "--disable-gpu",
                "--hide-scrollbars",
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-extensions",
                "--mute-audio",
            ])
            .arg(format!("--force-device-scale-factor={escala}"))
            .args(reloj.map(|ms| format!("--virtual-time-budget={ms}")))
            .arg(format!("--user-data-dir={}", tmp.join("perfil").display()))
            .arg(format!("--window-size={ancho},{alto}"))
            .arg(format!("--screenshot={}", salida.display()))
            .arg(url)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .sin_ventana()
            .spawn()
            .map_err(|e| format!("No se pudo abrir el Edge para la captura: {e}"))?;
        let limite = std::time::Instant::now() + std::time::Duration::from_secs(40);
        loop {
            match hijo.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if std::time::Instant::now() < limite => std::thread::sleep(std::time::Duration::from_millis(150)),
                _ => {
                    let _ = hijo.kill();
                    let _ = hijo.wait();
                    return Err("La captura tardó demasiado: la web no terminó de cargar.".to_string());
                }
            }
        }
        // El Edge que se lanza puede salir antes de que la foto esté escrita (la
        // hace otro proceso suyo): se espera al archivo, hasta que deje de crecer.
        let mut antes = 0;
        loop {
            let pesa = std::fs::metadata(&salida).map(|m| m.len()).unwrap_or(0);
            if (pesa > 0 && pesa == antes) || std::time::Instant::now() >= limite {
                break;
            }
            antes = pesa;
            std::thread::sleep(std::time::Duration::from_millis(150));
        }
        let foto = std::fs::read(&salida).map_err(|_| "El Edge no dejó la captura.".to_string())?;
        if formato == "png" && !foto.starts_with(b"\x89PNG") {
            return Err("La captura no salió bien.".into());
        }
        Ok(foto)
    })();
    // El perfil de usar y tirar se borra siempre; el Edge tarda un poco en soltarlo.
    for _ in 0..20 {
        if std::fs::remove_dir_all(&tmp).is_ok() || !tmp.exists() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    resultado
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sitio(nombre: &str) -> PathBuf {
        let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let d = std::env::temp_dir().join(format!("adeorq-compartidos-{nombre}-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    fn pedido_de(ruta: &Path) -> Pedido {
        Pedido { titulo: "La tarjeta".into(), ruta: Some(ruta.display().to_string()), ..Default::default() }
    }

    /// Un mp4 o un webm se comparten como vídeo, con su propio tope; otro
    /// formato de vídeo, no. Y nunca viajan enteros por `contenido`.
    #[test]
    fn un_video_se_comparte_con_su_tope_y_no_viaja_entero() {
        let raiz = sitio("video");
        let raices = vec![raiz.clone()];
        let pesa = |nombre: &str, bytes: u64| {
            let f = std::fs::File::create(raiz.join(nombre)).unwrap();
            f.set_len(bytes).unwrap();
            raiz.join(nombre)
        };
        let mp4 = pesa("prueba.mp4", 30 * 1024 * 1024);
        let webm = pesa("prueba.WEBM", 1000);
        let c = preparar(&pedido_de(&mp4), 1000, &raices, "a".repeat(32)).unwrap();
        assert_eq!(c.tipo, Tipo::Video, "30 MB de vídeo caben: el tope de 25 es el de las imágenes");
        assert_eq!(preparar(&pedido_de(&webm), 1, &raices, "b".repeat(32)).unwrap().tipo, Tipo::Video);
        let error = |p: &Path| preparar(&pedido_de(p), 1, &raices, "c".repeat(32)).unwrap_err();
        assert!(error(&pesa("grande.mp4", TOPE_BYTES_VIDEO + 1)).contains("como mucho 200 MB"));
        assert!(error(&pesa("grande.png", TOPE_BYTES + 1)).contains("como mucho 25 MB"));
        assert!(error(&pesa("clip.mov", 1000)).contains("un vídeo (mp4, webm)"));
        let e = contenido(&raiz, &c, &raices, false, 1, &|_, _| Ok(vec![])).unwrap_err();
        assert!(e.contains("a trozos"), "{e}");
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// Lo que Chrome en Android pide al buscar dentro de un vídeo, y lo raro.
    #[test]
    fn el_rango_de_un_video_sale_de_su_cabecera() {
        let t = 10_000;
        assert_eq!(tramo(None, t), Tramo::Entero);
        assert_eq!(tramo(Some("bytes=0-"), t), Tramo::Parte(0, t - 1));
        assert_eq!(tramo(Some("bytes=100-199"), t), Tramo::Parte(100, 199));
        assert_eq!(tramo(Some(" Bytes = 9000 - "), t), Tramo::Parte(9000, t - 1));
        assert_eq!(tramo(Some("bytes=9990-20000"), t), Tramo::Parte(9990, t - 1), "pasado el final, hasta el final");
        assert_eq!(tramo(Some("bytes=-500"), t), Tramo::Parte(9500, t - 1));
        assert_eq!(tramo(Some("bytes=-50000"), t), Tramo::Parte(0, t - 1));
        assert_eq!(tramo(Some("bytes=10000-"), t), Tramo::Fuera);
        assert_eq!(tramo(Some("bytes=-0"), t), Tramo::Fuera);
        assert_eq!(tramo(Some("bytes=0-"), 0), Tramo::Fuera);
        for raro in ["bytes=0-1,5-6", "items=0-1", "bytes=5-1", "bytes=-", "bytes=a-b", "bytes", "bytes=1-2-3", "bytes=99999999999999999999-"] {
            assert_eq!(tramo(Some(raro), t), Tramo::Entero, "{raro}");
        }
        // Un trozo nunca pasa de `TROZO_VIDEO`, pida lo que pida.
        let grande = 50 * TROZO_VIDEO;
        assert_eq!(tramo(Some("bytes=0-"), grande), Tramo::Parte(0, TROZO_VIDEO - 1));
        assert_eq!(tramo(Some(&format!("bytes={}-", grande - 10)), grande), Tramo::Parte(grande - 10, grande - 1));
        assert_eq!(tramo(Some("bytes=-1"), grande), Tramo::Parte(grande - 1, grande - 1));
    }

    /// Del disco sale justo el trozo pedido, comprobado otra vez al servirlo.
    #[test]
    fn un_video_se_lee_a_trozos_del_disco() {
        let raiz = sitio("trozos");
        let raices = vec![raiz.clone()];
        let datos: Vec<u8> = (0..5000u32).map(|i| (i % 251) as u8).collect();
        std::fs::write(raiz.join("clip.webm"), &datos).unwrap();
        let c = preparar(&pedido_de(&raiz.join("clip.webm")), 1, &raices, "d".repeat(32)).unwrap();
        assert_eq!(
            video(&c, &raices, Some("bytes=1000-1999")).unwrap(),
            Video::Parte { tipo: "video/webm", desde: 1000, total: 5000, bytes: datos[1000..2000].to_vec() }
        );
        assert_eq!(video(&c, &raices, None).unwrap(), Video::Entero { tipo: "video/webm", bytes: datos.clone() });
        assert_eq!(video(&c, &raices, Some("bytes=5000-")).unwrap(), Video::Fuera { total: 5000 });
        // Uno que no cabe en un trozo nunca se lee entero: sin `Range`, o con
        // varios tramos, se niega; con `Range`, sale su trozo.
        let grande = vec![7u8; (TROZO_VIDEO + 1) as usize];
        std::fs::write(raiz.join("grande.webm"), &grande).unwrap();
        let g = preparar(&pedido_de(&raiz.join("grande.webm")), 1, &raices, "e".repeat(32)).unwrap();
        assert!(video(&g, &raices, None).unwrap_err().contains("se pide a trozos"));
        assert!(video(&g, &raices, Some("bytes=0-1,5-6")).unwrap_err().contains("se pide a trozos"));
        assert!(matches!(video(&g, &raices, Some("bytes=0-")).unwrap(), Video::Parte { desde: 0, ref bytes, .. } if bytes.len() as u64 == TROZO_VIDEO));
        std::fs::remove_file(raiz.join("grande.webm")).unwrap();
        // Si el archivo se cambia por otra cosa con el mismo nombre que ya no está
        // en sus carpetas, o desaparece, no se sirve.
        assert!(video(&c, &[], Some("bytes=0-")).unwrap_err().contains("Solo se comparte lo que está en"));
        std::fs::remove_file(raiz.join("clip.webm")).unwrap();
        assert!(video(&c, &raices, Some("bytes=0-")).unwrap_err().contains("No encuentro"));
        let imagen = Compartido { tipo: Tipo::Imagen, ..c };
        assert_eq!(video(&imagen, &raices, None).unwrap_err(), "Eso no es un vídeo.");
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// Lo que Munir dejó escrito como «no opinable»: solo lo de las carpetas de
    /// trabajo, nunca una carpeta, nunca sus bóvedas ni las copias de su madre.
    #[test]
    fn solo_se_comparte_un_archivo_de_trabajo_y_nunca_lo_protegido() {
        let raiz = sitio("raiz");
        let fuera = sitio("fuera");
        let raices = vec![raiz.clone()];
        std::fs::write(raiz.join("tarjeta.png"), b"\x89PNG\r\n\x1a\nimagen").unwrap();
        std::fs::write(raiz.join("plano.html"), "<p>hola</p>").unwrap();
        std::fs::write(raiz.join("notas.md"), "# no").unwrap();
        std::fs::write(fuera.join("otra.png"), b"\x89PNG").unwrap();
        for prohibida in ["BUNKER", "PERSONAL", "copias-mama", ".ssh", "secretos"] {
            std::fs::create_dir_all(raiz.join(prohibida)).unwrap();
            std::fs::write(raiz.join(prohibida).join("foto.png"), b"\x89PNG").unwrap();
        }

        let c = preparar(&pedido_de(&raiz.join("tarjeta.png")), 1000, &raices, "a".repeat(32)).unwrap();
        assert_eq!((c.tipo, c.caduca), (Tipo::Imagen, 1000 + 12 * 3_600_000));
        assert_eq!(preparar(&pedido_de(&raiz.join("plano.html")), 1, &raices, "b".repeat(32)).unwrap().tipo, Tipo::Pagina);

        let error = |p: &Path| preparar(&pedido_de(p), 1, &raices, "c".repeat(32)).unwrap_err();
        assert!(error(&raiz).contains("nunca una carpeta"), "{}", error(&raiz));
        assert!(error(&raiz.join("notas.md")).contains("Solo se comparte una imagen"));
        assert!(error(&fuera.join("otra.png")).contains("Solo se comparte lo que está en"));
        assert!(error(&raiz.join("no-existe.png")).contains("No encuentro"));
        for prohibida in ["BUNKER", "PERSONAL", "copias-mama", ".ssh", "secretos"] {
            let e = error(&raiz.join(prohibida).join("foto.png"));
            assert!(e.contains("carpeta protegida"), "{prohibida}: {e}");
        }
        // Las de Munir, escritas como en su disco, aunque no existan aquí. Fuera
        // de Windows `C:\…` no es una ruta entera, y allí se escriben con `/`.
        #[cfg(windows)]
        let suyas = [r"C:\Apps\Random APPS\obsidian\BUNKER\PERSONAL\foto.png", r"C:\proyectos\Moneorq\copias-mama\recibo.png"];
        #[cfg(not(windows))]
        let suyas = ["/home/munir/obsidian/BUNKER/PERSONAL/foto.png", "/home/munir/proyectos/Moneorq/copias-mama/recibo.png"];
        for suya in suyas {
            assert!(archivo_valido(suya, &raices).unwrap_err().contains("carpeta protegida"), "{suya}");
        }
        assert!(archivo_valido("tarjeta.png", &raices).unwrap_err().contains("ruta entera"));
        let _ = std::fs::remove_dir_all(&raiz);
        let _ = std::fs::remove_dir_all(&fuera);
    }

    #[test]
    fn una_web_es_un_puerto_de_este_pc_y_una_ruta_limpia() {
        let raices: Vec<PathBuf> = vec![];
        let web = |puerto: u16, camino: Option<&str>| {
            preparar(&Pedido { titulo: "La web".into(), puerto: Some(puerto), camino: camino.map(str::to_string), ..Default::default() }, 1, &raices, "d".repeat(32))
        };
        assert_eq!(web(8080, None).unwrap().camino.as_deref(), Some("/"));
        assert_eq!(web(5173, Some("/guia.html?x=1")).unwrap().camino.as_deref(), Some("/guia.html?x=1"));
        assert!(web(80, None).unwrap_err().contains("1024"));
        assert!(web(3012, None).unwrap_err().contains("es de Adeorq"));
        assert!(web(crate::movil::PUERTO, None).unwrap_err().contains("es de Adeorq"));
        assert!(web(crate::vivo::PUERTO, None).unwrap_err().contains("es de Adeorq"), "la web en vivo no se enseña a sí misma");
        for malo in ["guia.html", "//otro.sitio/x", "/a b", "/x@otro", "/a\\b"] {
            assert!(web(8080, Some(malo)).unwrap_err().contains("urlPath"), "{malo}");
        }
        assert!(preparar(&Pedido { titulo: "x".into(), ..Default::default() }, 1, &raices, "e".repeat(32)).unwrap_err().contains("Falta qué enseñar"));
        let mut las_dos = Pedido { titulo: "x".into(), puerto: Some(8080), ..Default::default() };
        las_dos.ruta = Some("C:\\x.png".into());
        assert!(preparar(&las_dos, 1, &raices, "f".repeat(32)).unwrap_err().contains("a la vez no"));
        assert!(preparar(&Pedido { titulo: "  ".into(), puerto: Some(8080), ..Default::default() }, 1, &raices, "f".repeat(32)).unwrap_err().contains("título"));
        // Las horas, entre 1 y el tope.
        let mut largo = Pedido { titulo: "x".into(), puerto: Some(8080), horas: Some(999), ..Default::default() };
        assert_eq!(preparar(&largo, 0, &raices, "f".repeat(32)).unwrap().caduca, HORAS_TOPE * 3_600_000);
        largo.horas = Some(0);
        assert_eq!(preparar(&largo, 0, &raices, "f".repeat(32)).unwrap().caduca, 3_600_000);
    }

    #[test]
    fn caduca_solo_se_sirve_otra_vez_comprobado_y_el_id_no_sale_del_almacen() {
        let raiz = sitio("vivos");
        let dir = raiz.join("almacen");
        let raices = vec![raiz.clone()];
        std::fs::write(raiz.join("uno.png"), b"\x89PNG uno").unwrap();
        let uno = guardar(&dir, preparar(&pedido_de(&raiz.join("uno.png")), 1000, &raices, id_nuevo().unwrap()).unwrap(), 1000).unwrap();
        let mut web = Pedido { titulo: "La web".into(), puerto: Some(8080), horas: Some(1), ..Default::default() };
        web.proyecto = Some("Adeorq".into());
        let dos = guardar(&dir, preparar(&web, 2000, &raices, id_nuevo().unwrap()).unwrap(), 2000).unwrap();
        assert_eq!(vigentes(&dir, 3000).iter().map(|c| c.id.clone()).collect::<Vec<_>>(), [dos.id.clone(), uno.id.clone()]);

        let nada = |_: u16, _: &str| -> Result<Vec<u8>, String> { Err("no se captura en este banco".into()) };
        let (tipo, bytes) = contenido(&dir, &uno, &raices, false, 3000, &nada).unwrap();
        assert_eq!((tipo, bytes.as_slice()), ("image/png", b"\x89PNG uno".as_slice()));
        // La captura de una web se guarda y se reutiliza un minuto, salvo «nueva».
        let veces = std::cell::Cell::new(0);
        let foto = |puerto: u16, camino: &str| -> Result<Vec<u8>, String> {
            veces.set(veces.get() + 1);
            Ok(format!("\u{89}PNG {puerto}{camino}").into_bytes())
        };
        let ahora = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        contenido(&dir, &dos, &raices, false, ahora, &foto).unwrap();
        contenido(&dir, &dos, &raices, false, ahora, &foto).unwrap();
        assert_eq!(veces.get(), 1, "la segunda, de la guardada");
        contenido(&dir, &dos, &raices, true, ahora, &foto).unwrap();
        assert_eq!(veces.get(), 2, "con «nueva», otra");

        // Si el archivo se cambia por otra cosa, ya no se sirve.
        std::fs::remove_file(raiz.join("uno.png")).unwrap();
        assert!(contenido(&dir, &uno, &raices, false, 3000, &nada).unwrap_err().contains("No encuentro"));

        // La de una hora caduca, y con ella su captura.
        assert!(buscar(&dir, &dos.id, 2000 + 3_600_000).is_none());
        assert!(!dir.join(format!("{}.png", dos.id)).exists());
        assert!(buscar(&dir, &uno.id, 2000 + 3_600_000).is_some());
        for raro in ["../compartidos", "ABC", &"g".repeat(32)] {
            assert!(buscar(&dir, raro, 0).is_none(), "{raro}");
        }
        // El tope: el más viejo se va.
        for i in 0..TOPE as u64 {
            guardar(&dir, preparar(&web, 4000 + i, &raices, id_nuevo().unwrap()).unwrap(), 4000 + i).unwrap();
        }
        assert_eq!(vigentes(&dir, 5000).len(), TOPE);
        assert!(buscar(&dir, &uno.id, 5000).is_none());
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// Munir, 2026-11-14: «haz que se vaya limpiando lo de que ver en el
    /// movil». Doce horas de fábrica y veinticuatro de tope; lo abierto se va
    /// una hora después de la última vez que se miró; y se quita a mano.
    #[test]
    fn una_web_que_solo_escucha_en_ipv6_se_encuentra() {
        let Ok(l) = std::net::TcpListener::bind("[::1]:0") else { return };
        let puerto = l.local_addr().unwrap().port();
        assert!(std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], puerto).into(), std::time::Duration::from_millis(2500)).is_err());
        assert_eq!(donde_escucha(puerto).map(|a| a.to_string()), Some(format!("[::1]:{puerto}")));
        // La segunda ya va directa, sin los dos segundos del «no» de 127.0.0.1.
        let t = std::time::Instant::now();
        assert!(alguien_escucha(puerto));
        assert!(t.elapsed() < std::time::Duration::from_millis(400), "{:?}", t.elapsed());
        drop(l);
        assert!(!alguien_escucha(puerto));
    }

    #[test]
    fn las_carpetas_de_mas_no_abren_la_casa_ni_lo_protegido() {
        let base = std::env::temp_dir().join(format!("adeorq-de-mas-{}", std::process::id()));
        let casa = base.join("casa");
        for d in ["Para ver", "personal", "Para ver/secretos", "Documentos"] {
            std::fs::create_dir_all(casa.join(d)).unwrap();
        }
        std::fs::write(casa.join("Para ver").join("plan.html"), "<p>x</p>").unwrap();
        std::fs::write(casa.join("Para ver").join("secretos").join("clave.html"), "x").unwrap();
        std::fs::write(casa.join("Documentos").join("otra.html"), "x").unwrap();
        let ruta = |d: &str| casa.join(d).display().to_string();
        let texto = format!("# mis carpetas\n{}\n{}\n{}\n{}\nrelativa\nC:\\\n{}\n", ruta("Para ver"), ruta("personal"), casa.display(), base.display(), ruta("no-existe"));
        let raices = carpetas_de_mas(&texto, Some(&casa));
        assert_eq!(raices, vec![casa.join("Para ver").canonicalize().unwrap()], "solo la que se pidió");
        assert!(archivo_valido(&ruta("Para ver/plan.html"), &raices).is_ok());
        assert!(archivo_valido(&ruta("Para ver/secretos/clave.html"), &raices).unwrap_err().contains("carpeta protegida"));
        assert!(archivo_valido(&ruta("Documentos/otra.html"), &raices).unwrap_err().contains("Solo se comparte lo que está en"));
        assert!(carpetas_de_mas(&texto, None).is_empty(), "sin saber cuál es la casa, ninguna");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn se_limpia_solo_lo_abierto_se_va_a_la_hora_y_se_quita_a_mano() {
        let raiz = sitio("limpia");
        let dir = raiz.join("almacen");
        let raices = vec![raiz.clone()];
        let web = |horas: Option<u64>| Pedido { titulo: "La web".into(), puerto: Some(8080), horas, ..Default::default() };
        let hora = 3_600_000u64;
        assert_eq!(preparar(&web(None), 0, &raices, "a".repeat(32)).unwrap().caduca, 12 * hora);
        assert_eq!(preparar(&web(Some(72)), 0, &raices, "a".repeat(32)).unwrap().caduca, 24 * hora, "el tope es 24 h");

        let uno = guardar(&dir, preparar(&web(None), 0, &raices, id_nuevo().unwrap()).unwrap(), 0).unwrap();
        let dos = guardar(&dir, preparar(&web(None), 10, &raices, id_nuevo().unwrap()).unwrap(), 10).unwrap();
        std::fs::write(dir.join(format!("{}.png", uno.id)), b"\x89PNG captura").unwrap();

        // Abierto a las 2 h: se va a las 3 h, no a las 12.
        let abierto = abrir(&dir, &uno.id, 2 * hora).unwrap();
        assert_eq!((abierto.abierto, abierto.se_va()), (Some(2 * hora), 3 * hora));
        assert!(buscar(&dir, &uno.id, 3 * hora - 1).is_some());
        // Mirarlo otra vez le da otra hora desde ahí; dentro del mismo minuto no reescribe.
        assert_eq!(abrir(&dir, &uno.id, 2 * hora + 30_000).unwrap().abierto, Some(2 * hora));
        assert_eq!(abrir(&dir, &uno.id, 2 * hora + 30 * 60_000).unwrap().se_va(), 3 * hora + 30 * 60_000);
        assert!(buscar(&dir, &uno.id, 3 * hora + 30 * 60_000).is_none(), "a la hora de mirarlo, fuera");
        assert!(!dir.join(format!("{}.png", uno.id)).exists(), "y su captura con él");
        assert!(buscar(&dir, &dos.id, 3 * hora + 30 * 60_000).is_some(), "lo que no se abrió sigue");
        // Una hora después de abrirlo nunca alarga lo que ya caducaba antes.
        let corto = guardar(&dir, preparar(&web(Some(1)), 4 * hora, &raices, id_nuevo().unwrap()).unwrap(), 4 * hora).unwrap();
        assert_eq!(abrir(&dir, &corto.id, 4 * hora + 50 * 60_000).unwrap().se_va(), 5 * hora);
        assert!(abrir(&dir, "../compartidos", 0).is_none());

        // «Quitar» uno y «Vaciar» todos.
        assert!(quitar(&dir, &dos.id, 4 * hora).unwrap());
        assert!(!quitar(&dir, &dos.id, 4 * hora).unwrap(), "lo que ya no está no se quita dos veces");
        assert!(!quitar(&dir, "ABC", 4 * hora).unwrap());
        assert!(buscar(&dir, &dos.id, 4 * hora).is_none());
        let tres = guardar(&dir, preparar(&web(None), 4 * hora, &raices, id_nuevo().unwrap()).unwrap(), 4 * hora).unwrap();
        std::fs::write(dir.join(format!("{}.png", tres.id)), b"\x89PNG").unwrap();
        assert_eq!(vaciar(&dir, 4 * hora).unwrap(), 2);
        assert!(vigentes(&dir, 4 * hora).is_empty());
        assert!(!dir.join(format!("{}.png", tres.id)).exists());
        assert_eq!(vaciar(&dir, 4 * hora).unwrap(), 0);

        // Caben quince: el decimosexto echa al más viejo.
        for i in 0..=TOPE as u64 {
            guardar(&dir, preparar(&web(None), 5 * hora + i, &raices, id_nuevo().unwrap()).unwrap(), 5 * hora + i).unwrap();
        }
        assert_eq!((TOPE, vigentes(&dir, 5 * hora + 100).len()), (15, 15));
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// De verdad: una web que corre en este PC se captura con el Edge del
    /// sistema, a ancho de móvil. Lanza un navegador sin ventana unos segundos:
    /// `cargo test --lib compartidos -- --ignored`.
    #[test]
    #[ignore]
    fn una_web_de_este_pc_se_captura_de_verdad() {
        use std::io::{Read, Write};
        let escucha = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let puerto = escucha.local_addr().unwrap().port();
        let (dice, anchos) = std::sync::mpsc::channel::<u32>();
        std::thread::spawn(move || {
            for s in escucha.incoming().flatten() {
                let mut s = s;
                let mut b = [0u8; 2048];
                let n = s.read(&mut b).unwrap_or(0);
                if let Some(a) = String::from_utf8_lossy(&b[..n]).strip_prefix("GET /ancho/").and_then(|r| r.split(' ').next()?.parse().ok()) {
                    let _ = dice.send(a);
                }
                let html = "<!doctype html><html><body style=\"margin:0;background:#0b5\"><h1 style=\"font:48px sans-serif;color:#fff\">Hola desde el PC</h1><script>new Image().src = '/ancho/' + innerWidth</script></body></html>";
                let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}", html.len());
            }
        });
        let png = capturar_web(puerto, "/").unwrap();
        assert!(png.starts_with(b"\x89PNG"));
        let ancho = u32::from_be_bytes([png[16], png[17], png[18], png[19]]);
        assert_eq!(ancho, ANCHO_CAPTURA * 2, "a ancho de móvil y al doble de densidad");
        // Lo que la página creyó medir cabe en la captura: a 412 medía 486 y salía
        // cortada por la derecha.
        let creyo = anchos.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
        assert!(creyo <= ANCHO_CAPTURA, "la página se pintó a {creyo} y la captura es de {ANCHO_CAPTURA}: le falta su lado derecho");
        // Un puerto donde no hay nada lo dice, sin abrir el Edge.
        let libre = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert!(capturar_web(libre, "/").unwrap_err().contains("No hay nada escuchando"));
    }
}
