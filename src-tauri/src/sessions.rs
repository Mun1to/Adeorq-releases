// Claude Code session scanner (proven logic:
// titles live near the tail as custom-title/ai-title/last-prompt lines, state
// is derived from the last real user/assistant message, live sessions are the
// ~/.claude/sessions/*.json files whose PID is still running).
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;
use tauri::State;
#[cfg(windows)]
use windows_sys::Win32::Foundation::CloseHandle;
#[cfg(windows)]
use windows_sys::Win32::System::Threading::{
    GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
};

// Titles and state markers sit near the end of the transcript; reading the
// whole file would mean loading 24 MB transcripts on every scan.
const TAIL_BYTES: u64 = 1_500_000;
/// Hasta dónde se agranda la ventana cuando la última línea no cabe en ella.
const TAIL_MAX: u64 = 24_000_000;
const SLEEP_H: f64 = 48.0;
const DEAD_H: f64 = 24.0 * 7.0;
#[cfg(windows)]
const STILL_ACTIVE: u32 = 259;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub title: String,
    pub state: String,
    pub fresh: String,
    pub hours: f64,
    /// Cuándo cambió por última vez, en segundos: `hours` va redondeado a
    /// décimas y para saber si ya MIRASTE lo último hace falta el instante.
    pub mtime: u64,
    pub ago: String,
    pub cwd: String,
    pub resume_cwd: String,
    pub project: String,
    /// ~/.claude/projects subfolder holding the transcript (for rename).
    pub folder: String,
    pub live: bool,
    pub size_kb: u64,
    /// Subagents this session dispatched and has not got back yet, and the
    /// total it ever dispatched. Counted from the transcript, so it is exact.
    /// It used to live only in an open pane's header, which meant you had to
    /// open a session to find out whether it had a crew working inside.
    pub agents_live: u32,
    pub agents_total: u32,
    /// Qué cliente escribió esta sesión: `claude`, `codex`, `pi`… El Sidebar
    /// pinta su marca con esto, y sin él todas las sesiones parecían de Claude
    /// aunque no lo fueran. De primera clase: es lo que
    /// permite que un proyecto enseñe junto lo que ha pasado en él, lo abriera
    /// quien lo abriera.
    pub fuente: String,
    /// En qué cuenta se escribió: su `CLAUDE_CONFIG_DIR` (o el `CODEX_HOME` de
    /// una de Codex), o vacío si es la de siempre. La barra lo usa para marcar la fila, y `onResume` para volver a
    /// abrirla donde vive: un `--resume` lanzado con otra cuenta no encuentra
    /// la conversación, porque cada cuenta tiene sus propios transcripts.
    pub cuenta: String,
}

#[derive(Default)]
pub struct SessionCache(pub Mutex<HashMap<PathBuf, (u64, u64, Option<SessionInfo>)>>);

fn claude_dir() -> Option<PathBuf> {
    crate::dir_casa().map(|h| h.join(".claude"))
}

/// TODAS las carpetas de configuración de Claude Code que hay en esta máquina:
/// la de siempre (`~/.claude`) y una por cada cuenta extra de Adeorq.
///
/// Una cuenta ES una carpeta (ver `accounts.rs`): el CLI arranca con
/// `CLAUDE_CONFIG_DIR` apuntando ahí y guarda dentro su login, sus proyectos y
/// sus transcripts. Este lector solo miraba `~/.claude`, así que todo lo que se
/// trabajaba con una segunda cuenta no aparecía en la barra: ni la sesión, ni
/// el proyecto, ni el punto verde de «está viva». Munir entró con una cuenta
/// nueva y su sesión no salía por ningún sitio (2026-08-06).
///
/// El `String` es ese mismo `CLAUDE_CONFIG_DIR`, y viaja hasta la interfaz para
/// dos cosas: pintar de quién es cada fila, y retomarla en SU cuenta (un
/// `--resume` en la cuenta equivocada no encuentra la conversación).
/// Vacío = la principal.
pub fn raices_claude() -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    if let Some(d) = claude_dir() {
        out.push((String::new(), d));
    }
    for dir in crate::accounts::list_account_dirs() {
        // La carpeta de una cuenta de Codex o de Gemini también sale de ahí;
        // no se filtra por el nombre, que es un slug que escribe Munir: si
        // dentro no hay `projects` con transcripts, no aporta nada y ya está.
        let p = PathBuf::from(&dir);
        if p.join("projects").is_dir() || p.join("sessions").is_dir() {
            out.push((dir, p));
        }
    }
    out
}

/// La cola de los transcripts leídos hace poco, mientras el archivo no cambie.
///
/// Medido en esta máquina el 2026-08-31: 472 transcripts, 1,5 GB en total, y el
/// mayor de 227 MB. De cada uno se lee el último mega y medio, y eso se hacía
/// entero en CADA vuelta: con el Chat abierto son dos comandos distintos
/// (`session_messages` y `session_context`) leyendo EL MISMO archivo cada tres
/// segundos, más `session_activity` cada cinco. Tres megas por vuelta para
/// volver a partir en líneas exactamente lo mismo que la vez anterior.
///
/// La llave es (tamaño, fecha), la misma que usa `analyze`, y vale porque un
/// transcript solo CRECE: si no ha cambiado de tamaño ni de fecha, su cola es
/// la de antes byte a byte. Mientras el agente escribe, el tamaño cambia y se
/// relee, que es justo lo que se quiere.
///
/// Se guardan pocas a propósito: cada entrada puede ocupar su mega y medio, y
/// quien mira una conversación mira una, no doce. Lo que hay que evitar es
/// releer la misma tres veces en el mismo segundo.
///
/// Lo que ahorra, medido sobre el transcript más gordo de esta máquina (227 MB,
/// 2026-08-31): la primera lectura tarda **672 ms** y la segunda **249 µs**.
/// Esos 672 ms son un comando de Tauri bloqueado, y se pagaban dos veces cada
/// tres segundos por tener el Chat abierto.
static COLAS: Mutex<Vec<(PathBuf, u64, u64, Arc<Vec<String>>)>> = Mutex::new(Vec::new());
const COLAS_MAX: usize = 6;

pub(crate) fn read_tail(path: &Path) -> std::io::Result<Arc<Vec<String>>> {
    let meta = std::fs::metadata(path)?;
    let size = meta.len();
    // En segundos, como la de `analyze`: es gruesa, pero no viaja sola. Lo que
    // de verdad delata un transcript que ha crecido es el tamaño.
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    if let Ok(colas) = COLAS.lock() {
        if let Some((_, s, m, lineas)) = colas.iter().find(|(p, ..)| p == path) {
            if *s == size && *m == mtime {
                return Ok(Arc::clone(lineas));
            }
        }
    }

    let lineas = Arc::new(leer_cola(path, size)?);

    if let Ok(mut colas) = COLAS.lock() {
        colas.retain(|(p, ..)| p != path);
        colas.insert(0, (path.to_owned(), size, mtime, Arc::clone(&lineas)));
        colas.truncate(COLAS_MAX);
    }
    Ok(lineas)
}

/// El trabajo de verdad: el último trozo del archivo, partido en líneas. La
/// primera se tira cuando el corte cae a mitad: media línea de JSON no se puede
/// leer y ensuciaría todo lo que viniera detrás.
fn leer_cola(path: &Path, size: u64) -> std::io::Result<Vec<String>> {
    leer_cola_desde(path, size, TAIL_BYTES)
}

/// Lo mismo, empezando por una ventana más ancha que la de siempre.
fn leer_cola_desde(path: &Path, size: u64, mut ventana: u64) -> std::io::Result<Vec<String>> {
    let mut f = std::fs::File::open(path)?;
    let mut data = Vec::new();
    loop {
        if size <= ventana {
            f.seek(SeekFrom::Start(0))?;
            data.clear();
            f.read_to_end(&mut data)?;
            break;
        }
        f.seek(SeekFrom::Start(size - ventana))?;
        data.clear();
        f.read_to_end(&mut data)?;
        if let Some(cut) = data.iter().position(|&b| b == b'\n') {
            data.drain(..=cut);
        }
        // Una última línea más larga que la ventana (un mensaje con capturas
        // pegadas) se llevaba el corte a su salto final y no dejaba ninguna:
        // la sesión desaparecía de la barra. Se mira más atrás, con techo.
        if data.iter().any(|b| !b.is_ascii_whitespace()) || ventana >= TAIL_MAX {
            break;
        }
        ventana = (ventana * 4).min(TAIL_MAX);
    }
    Ok(String::from_utf8_lossy(&data)
        .lines()
        .map(|l| l.to_owned())
        .collect())
}

/// La ventana de contexto de un modelo, en tokens.
///
/// Se decide por el NOMBRE del modelo, que es lo que la determina de verdad.
/// Antes se adivinaba por el gasto: 200k por defecto, y solo se pasaba al
/// millón cuando YA se habían gastado más de 200k. Con Sonnet 5, que tiene un
/// millón, el panel enseñaba un 60 % con 120k cargados cuando lo real era un
/// 12 %, y al cruzar los 200k el número se desplomaba de golpe en vez de subir.
///
/// Que el millón es real está medido en los transcripts de esta máquina, no
/// supuesto: hay una compactación AUTOMÁTICA disparada a 937.268 tokens, cosa
/// imposible en una ventana de 200k (2026-07-31).
///
/// La tabla es la de los de 200k, no la de los grandes. Lo que no estaba en
/// ella se leía de 200k «por conservador», y desde que las rayas de la D7
/// valen lo que llegue antes (tokens o el % de la ventana) eso adelantaba la
/// compactación: un Opus nuevo de un millón compactaba a 120k, dos veces,
/// antes de pasar de 200k y que la salvaguarda de `context_de` lo corrigiera
/// (revisión de `1954cf0`, 2026-10-30). Con el millón, las rayas caen en sus
/// tokens (350k, 450k, 600k), que es lo que nunca adelanta nada; un modelo de
/// ventana pequeña que no esté aquí se compacta solo al llegar a su límite.
/// Los modelos de sus transcripts ese día: Opus 5 y 5.5, Fable 5 y 5.1,
/// Sonnet 5, 5.5 y 4.6, Opus 4.8 (todos de un millón) y Haiku 4.5 y 5.5.
fn context_window(model: &str) -> u64 {
    // La marca explícita gana a cualquier tabla.
    if model.contains("[1m]") {
        return 1_000_000;
    }
    // Haiku, y la hornada de antes del millón (Opus 4, 4.1 y 4.5, Sonnet 4 y
    // 4.5, los Claude 3): con fecha (`claude-sonnet-4-20250514`) o sin ella.
    const PEQUENOS: [&str; 7] = ["haiku", "opus-4-5", "opus-4-1", "opus-4-2", "sonnet-4-5", "sonnet-4-2", "claude-3"];
    if PEQUENOS.iter().any(|m| model.contains(m)) {
        return 200_000;
    }
    1_000_000
}

#[cfg(windows)]
fn pid_alive(pid: u32) -> bool {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return false;
        }
        let mut code: u32 = 0;
        let ok = GetExitCodeProcess(h, &mut code);
        CloseHandle(h);
        ok != 0 && code == STILL_ACTIVE
    }
}

/// Lo mismo en Linux, y aquí es una pregunta al sistema de archivos: `/proc`
/// tiene una carpeta por proceso vivo y deja de tenerla en cuanto muere. No
/// hace falta abrir un handle ni pedir permiso para mirar.
#[cfg(all(not(windows), not(target_os = "macos")))]
fn pid_alive(pid: u32) -> bool {
    std::path::Path::new(&format!("/proc/{pid}")).exists()
}

/// Y en un Mac no hay `/proc`: con la misma pregunta todas las sesiones
/// saldrían muertas y Adeorq dejaría abrir dos veces la misma conversación.
#[cfg(target_os = "macos")]
fn pid_alive(pid: u32) -> bool {
    crate::mac::pid_vivo(pid)
}

fn live_session_ids() -> HashSet<String> {
    claudes_en_marcha().into_iter().map(|c| c.sesion).collect()
}

/// Un Claude Code en marcha, con la conversación que lleva AHORA: tras un `/clear` o un
/// `/resume` dentro, su registro pasa a la nueva.
pub(crate) struct EnMarcha {
    pub pid: u32,
    pub sesion: String,
    /// El de una terminal, y no un `claude -p` que contesta y sale.
    pub interactivo: bool,
}

pub(crate) fn claudes_en_marcha() -> Vec<EnMarcha> {
    let mut live = Vec::new();
    // Cada cuenta lleva su propio registro de sesiones vivas, así que se miran
    // todas: si no, una conversación abierta con la segunda cuenta nunca se
    // marcaría como viva y Adeorq dejaría abrirla dos veces, que es justo lo
    // que la cuelga (ver `onResume` en App.tsx).
    for (_, raiz) in raices_claude() {
        let Ok(entries) = std::fs::read_dir(raiz.join("sessions")) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(text) = std::fs::read_to_string(entry.path()) else {
                continue;
            };
            let Ok(v) = serde_json::from_str::<Value>(&text) else {
                continue;
            };
            let sid = v["sessionId"].as_str().unwrap_or_default();
            let pid = v["pid"].as_u64().unwrap_or(0) as u32;
            if !sid.is_empty() && pid != 0 && pid_alive(pid) {
                let interactivo = v["kind"].as_str().is_none_or(|k| k == "interactive");
                live.push(EnMarcha { pid, sesion: sid.to_owned(), interactivo });
            }
        }
    }
    live
}

/// Cuánto hace, DESNUDO: «19 min», «23 h», «1 día», «9 días».
///
/// Sin el «hace» delante, y no es un descuido. La barra pone treinta y tres de
/// estos en columna, uno debajo de otro, y esa palabra se repetía treinta y
/// tres veces sin distinguir ninguna fila de la de al lado: solo robaba el
/// ancho que necesita el título, que es lo único que sirve para elegir una
/// conversación (Munir, 2026-08-09, con la lista delante). Donde la frase sí
/// la necesita para leerse bien, la pone quien escribe la frase.
fn ago_text(hours: f64) -> String {
    if hours < 1.0 {
        return format!("{} min", (hours * 60.0).max(1.0) as u32);
    }
    if hours < 24.0 {
        return format!("{} h", hours as u32);
    }
    // «d», como «min» y «h»: se lee igual con la app en inglés, que es donde
    // «1 día» salía sin traducir en la barra, la Agenda y Abrir una sesión.
    format!("{} d", (hours / 24.0) as u32)
}

fn clean(text: &str, max: usize) -> String {
    let t = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.chars().count() > max {
        let cut: String = t.chars().take(max - 1).collect();
        format!("{}…", cut)
    } else {
        t
    }
}

// Claude Code stores each transcript under ~/.claude/projects/<encoded cwd>,
// where every non-alphanumeric character becomes "-" (C:\proyectos\Layco ->
// C--proyectos-Layco). `claude --resume <id>` only finds the session when run
// from that exact directory, so a session whose last message ran in a
// subfolder must be resumed from the directory matching its transcript folder.
pub(crate) fn encode_claude(path: &str) -> String {
    path.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

// Walk the disk to undo the encoding. "-" is ambiguous (it can be a path
// separator OR a literal dash, as in VoCript-Core), so try both and let the
// filesystem decide, backtracking when a branch is a dead end.
fn rebuild_from_disk(base: &Path, tokens: &[&str]) -> Option<PathBuf> {
    if tokens.is_empty() {
        return Some(base.to_path_buf());
    }
    for take in 1..=tokens.len() {
        let name = tokens[..take].join("-");
        if name.is_empty() {
            continue;
        }
        let candidate = base.join(&name);
        if candidate.is_dir() {
            if let Some(found) = rebuild_from_disk(&candidate, &tokens[take..]) {
                return Some(found);
            }
        }
    }
    None
}

/// El separador de rutas de ESTE sistema.
#[cfg(windows)]
const SEP: char = '\\';
#[cfg(not(windows))]
const SEP: char = '/';

/// Una ruta escrita como la escribe este sistema, sin barra final.
///
/// En Windows se convierten las barras normales, porque Claude Code escribe
/// algunos `cwd` con `/` y sin esto la subida por el árbol no encontraba
/// separador. En Linux NO se toca nada: allí una contrabarra es un carácter
/// válido dentro de un nombre de archivo, y "arreglarla" partiría el nombre.
fn normalizar(p: &str) -> String {
    let limpio = p.trim_end_matches(['\\', '/']);
    if cfg!(windows) {
        limpio.replace('/', "\\")
    } else {
        limpio.to_owned()
    }
}

fn decode_folder(folder: &str) -> Option<String> {
    // Dos formas, según de dónde venga el transcript:
    // · Windows, con la unidad delante: "C--proyectos-..." es C:\proyectos\...
    // · Linux, donde la ruta empieza por barra y la barra se codifica igual que
    //   todo lo demás, así que la carpeta empieza por un guion: "-home-munir-".
    let mut chars = folder.chars();
    let primero = chars.next()?;
    let (root, resto) = if primero == '-' {
        ("/".to_owned(), &folder[1..])
    } else if primero.is_ascii_alphabetic() && folder[1..].starts_with("--") {
        (format!("{primero}:\\"), &folder[3..])
    } else {
        return None;
    };
    // Una raíz a secas ("C--" o "-") es una sesión abierta en la raíz.
    let tokens: Vec<&str> = resto.split('-').filter(|t| !t.is_empty()).collect();
    if tokens.is_empty() {
        return (encode_claude(&root) == folder).then_some(root);
    }
    let found = rebuild_from_disk(Path::new(&root), &tokens)?;
    let path = found.to_string_lossy().trim_end_matches('\\').to_owned();
    // Only trust it if it re-encodes to exactly the folder we started from.
    (encode_claude(&path) == folder).then_some(path)
}

fn resume_dir(cwd: &str, folder: &str) -> String {
    // Fast path: the session's own cwd (or one of its parents) already matches.
    // Claude Code writes some cwds with forward slashes ("C:/proyectos/..."),
    // and without normalising them the walk up the tree found no separator and
    // resumed from a subfolder: that was the "No conversation found" bug.
    if !cwd.is_empty() {
        let mut probe = normalizar(cwd);
        loop {
            if encode_claude(&probe) == folder {
                return probe;
            }
            // El tope es la raíz: en Windows `C:\` ocupa tres, así que cortar
            // por debajo del índice 2 dejaría `C:` a secas; en Linux la raíz es
            // la barra del principio y cortar en cero dejaría la cadena vacía.
            let minimo = if cfg!(windows) { 2 } else { 0 };
            match probe.rfind(SEP) {
                Some(i) if i > minimo => probe.truncate(i),
                _ => break,
            }
        }
    }
    // The cwd was a PARENT of the transcript folder (a session that ran in a
    // subfolder), so truncating never reaches it: rebuild the folder instead.
    // This is what used to fail with "No conversation found".
    decode_folder(folder).unwrap_or_else(|| cwd.to_owned())
}

/// `raiz` is the projects folder the user chose in the onboarding, so a session
/// opened inside it lands in ITS project row and everything else drops into the
/// loose drawer. It used to be the constant `C:\proyectos`, which meant that on
/// any other computer every single session looked loose.
fn project_of(cwd: &str, folder: &str, raiz: &str) -> String {
    if !cwd.is_empty() {
        let c = normalizar(cwd);
        let low = c.to_lowercase();
        let base_real = normalizar(raiz);
        let base = base_real.to_lowercase();
        if !base.is_empty() {
            if low == base {
                return format!("{base_real} (raíz)");
            }
            if low.starts_with(&format!("{base}{SEP}")) {
                // Se corta `c` (capitalización original) con la longitud de la
                // MINÚSCULA solo si miden lo mismo: `to_lowercase` no conserva
                // los bytes para todos los caracteres (İ son 2 y su minúscula
                // 3), y con una raíz así el corte caía a mitad de carácter y
                // reventaba el escaneo entero de sesiones. Si difieren, se
                // corta con la longitud real, que para un prefijo que acaba de
                // casar insensible a mayúsculas es la del propio `raiz`.
                let corte = if base.len() == base_real.len() { base.len() } else { base_real.len() };
                let rest = c.get(corte + 1..).unwrap_or("");
                if !rest.is_empty() {
                    return rest.split(SEP).next().unwrap_or(rest).to_owned();
                }
            }
        }
        return c.rsplit(SEP).next().unwrap_or(&c).to_owned();
    }
    // Sin `cwd` no queda más que deshacer el nombre de la carpeta a ojo.
    if cfg!(windows) {
        folder.replacen("C--", "C:\\", 1).replace('-', "\\")
    } else {
        folder.replace('-', "/")
    }
}

fn analyze(path: &Path, folder: &str, cache: &SessionCache) -> Option<SessionInfo> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(SystemTime::UNIX_EPOCH)
        .ok()?
        .as_secs();
    let size = meta.len();

    if let Some((m, s, cached)) = cache.0.lock().unwrap().get(path) {
        if *m == mtime && *s == size {
            return cached.clone().map(al_reloj);
        }
    }

    let result = analyze_uncached(path, folder, mtime, size);
    cache
        .0
        .lock()
        .unwrap()
        .insert(path.to_owned(), (mtime, size, result.clone()));
    result
}

/// Lo que depende de la hora, puesto en hora. El caché vale mientras el
/// archivo no cambie, pero la edad cambia sola: con la app abierta desde la
/// tarde, la barra seguía diciendo «5 h» de una conversación de hacía doce, no
/// archivaba las que había cerrado un agente (`archivadasSolas` mira la edad) y
/// podía enseñar agentes vivos en una sesión abandonada (Munir, 2026-10-22).
fn al_reloj(mut info: SessionInfo) -> SessionInfo {
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(info.mtime);
    let hours = now.saturating_sub(info.mtime) as f64 / 3600.0;
    info.hours = (hours * 10.0).round() / 10.0;
    info.fresh = frescura(hours).into();
    info.ago = ago_text(hours);
    if now.saturating_sub(info.mtime) >= AGENTS_STALE_S {
        info.agents_live = 0;
    }
    info
}

fn frescura(hours: f64) -> &'static str {
    if hours < SLEEP_H {
        "activa"
    } else if hours < DEAD_H {
        "dormida"
    } else {
        "muerta"
    }
}

/// True for a transcript that is nothing but one of Adeorq's own `/usage`
/// probes. Those calls are how the usage panel reads the plan for free, but
/// each one filed a session, and one night of them buried Munir's real work
/// under 59 untitled rows. They are deleted at the source now; this keeps the
/// ones already on disk, and any that escape, out of the list.
fn is_own_usage_probe(lines: &[String]) -> bool {
    // Real work is long. A probe is a handful of metadata lines.
    if lines.len() > 12 {
        return false;
    }
    let mut saw_usage = false;
    for line in lines {
        if line.contains("<command-name>/usage</command-name>") {
            saw_usage = true;
        }
        // Anything the model actually said means it was a real session.
        if line.contains("\"type\":\"assistant\"") {
            return false;
        }
    }
    saw_usage
}

/// El valor de una clave en una línea JSON, sin parsearla entera.
///
/// Se mira línea a línea de todos los transcripts en cada barrido, así que
/// montar un `Value` por línea para leer un campo saldría caro: aquí basta con
/// buscar la clave y quedarse con lo que hay hasta la siguiente comilla.
fn valor_json<'a>(linea: &'a str, clave: &str) -> Option<&'a str> {
    let desde = linea.find(clave)? + clave.len();
    let resto = &linea[desde..];
    Some(&resto[..resto.find('"')?])
}

/// Cierto para un transcript que no abrió una persona, sino un programa.
///
/// Cada `claude -p` que lanza Adeorq (los planes del Capataz, los encargos, los
/// mapas del Esquema, las sondas de cuota) archiva su sesión en
/// `~/.claude/projects` igual que una de verdad, y el panel las enseñaba con el
/// prompt de título: «Eres el Capataz…», «Te doy las piezas…», «Te dan el
/// esqueleto…». El 2026-08-14 eran 57 de 113 transcripts en la máquina de
/// Munir, más de la mitad de su lista.
///
/// Desde ese día el Capataz les pone nombre propio y las borra al terminar
/// (`foreman.rs`, `SinRastro`), pero eso solo vale para las que vengan: esto
/// tapa las que ya están en disco, y de paso las de cualquier otra herramienta
/// que use el CLI por debajo.
///
/// La marca la pone el propio Claude Code y no hay que adivinarla: la sesión
/// dice por dónde nació en `entrypoint`, y solo las que empiezan por `sdk`
/// (`sdk-cli`) las abrió un programa. Se mira eso y no el título, porque un
/// título se puede parecer por casualidad y el origen no.
///
/// ⚠ `sdk` y no «lo que no sea `cli`», que fue el primer intento y estuvo a
/// punto de borrarle media lista: sus sesiones de la app de escritorio de
/// Claude se archivan en la MISMA carpeta y llevan `"claude-desktop"`. Medido
/// antes de darlo por bueno: con la regla ancha desaparecían 57 transcripts,
/// pero entre ellos «SESION SUPREMA», «ORQUIO REGISTRO DE MARCA» o «VoCript
/// General», que son trabajo suyo de verdad.
///
/// Y no basta con cómo nació: hace falta que nadie haya escrito dentro. Una de
/// estas sesiones (`51c25bc6…`) la abrió el Capataz para planificar y Munir
/// siguió trabajando en ella desde una terminal («go», «si dale, los pequeños
/// solo», «queda mucho?»), justamente porque el panel se la ofrecía para
/// retomar. Un solo mensaje tecleado la convierte en suya para siempre.
///
/// Si no hay marca (transcripts de versiones viejas), se enseña: ante la duda,
/// la sesión es de Munir.
fn es_de_programa(lines: &[String]) -> bool {
    let mut nacio_de_programa = None;
    for line in lines {
        // Nada de lo que venga después puede desmentir que esto es suyo.
        if line.contains("\"promptSource\":\"typed\"") {
            return false;
        }
        // La primera marca manda: es cómo NACIÓ la sesión.
        if nacio_de_programa.is_none() {
            if let Some(v) = valor_json(line, "\"entrypoint\":\"") {
                nacio_de_programa = Some(v.starts_with("sdk"));
            }
        }
    }
    nacio_de_programa.unwrap_or(false)
}

fn analyze_uncached(path: &Path, folder: &str, mtime: u64, size: u64) -> Option<SessionInfo> {
    let lines = read_tail(path).ok()?;
    if lines.is_empty() || is_own_usage_probe(&lines) || es_de_programa(&lines) {
        return None;
    }

    let mut custom_title = String::new();
    let mut ai_title = String::new();
    let mut last_prompt = String::new();
    for line in lines.iter().rev() {
        if custom_title.is_empty() && line.contains("\"type\":\"custom-title\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                custom_title = v["customTitle"].as_str().unwrap_or_default().to_owned();
            }
        } else if ai_title.is_empty() && line.contains("\"type\":\"ai-title\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                ai_title = v["aiTitle"].as_str().unwrap_or_default().to_owned();
            }
        } else if last_prompt.is_empty() && line.contains("\"type\":\"last-prompt\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                last_prompt = v["lastPrompt"].as_str().unwrap_or_default().to_owned();
            }
        }
    }

    let Some((cwd, state)) = last_message_state(&lines) else {
        // metadata-only transcript: a subagent sidechain or an empty session
        return None;
    };

    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(mtime);
    let hours = (now.saturating_sub(mtime)) as f64 / 3600.0;
    let fresh = frescura(hours);

    let title_raw = if !custom_title.is_empty() {
        custom_title
    } else if !ai_title.is_empty() {
        ai_title
    } else if !last_prompt.is_empty() {
        last_prompt
    } else {
        "(sin título)".into()
    };

    // Same rule as an open pane: a transcript nobody has touched in five
    // minutes cannot have workers still out, or an abandoned session would
    // show ghosts for ever.
    let recent = now.saturating_sub(mtime) < AGENTS_STALE_S;
    let (agents_live, agents_total) = count_agents(&lines, recent);

    Some(SessionInfo {
        id: path
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default(),
        title: clean(&title_raw, 90),
        state,
        fresh: fresh.into(),
        hours: (hours * 10.0).round() / 10.0,
        mtime,
        ago: ago_text(hours),
        project: project_of(&cwd, folder, ""),
        resume_cwd: resume_dir(&cwd, folder),
        folder: folder.to_owned(),
        cwd,
        live: false,
        size_kb: size / 1024,
        agents_live,
        agents_total,
        fuente: "claude".into(),
        // La pone `scan_sessions`, que es quien sabe de qué carpeta salió.
        cuenta: String::new(),
    })
}

// `async` no es adorno, en este archivo y en los demás comandos que leen
// disco: un comando de Tauri SIN async corre en el hilo principal de la
// ventana, así que cada lectura de transcript (hasta 1,5 MB + parseo) dejaba
// la app entera congelada mientras duraba. Y estos se llaman en bucle: el
// panel de sesiones cada 45–60 s y cada terminal Claude cada 6–20 s, que es
// exactamente el «se congela todo el rato» que se veía. Con async, Tauri los
// manda a un hilo aparte y la ventana ni se entera.
#[tauri::command]
pub async fn scan_sessions(
    cache: State<'_, SessionCache>,
    raiz: Option<String>,
    sin_raiz: Option<bool>,
) -> Result<Vec<SessionInfo>, String> {
    let raices = raices_claude();
    if raices.is_empty() {
        return Err("no sé cuál es tu carpeta de usuario".into());
    }
    let live = live_session_ids();
    let mut out = Vec::new();

    // Una vuelta por la cuenta de siempre y otra por cada cuenta extra. Las
    // sesiones van todas al mismo saco, como las de Codex: un proyecto enseña
    // su día entero, y de quién es cada una lo dice su marca en la fila.
    for (cuenta, raiz) in &raices {
        out.extend(escanear_raiz(raiz, cuenta, &cache, &live));
    }
    // Y las de los otros clientes, que van al mismo saco a propósito: el panel
    // ordena por proyecto y por antigüedad, no por quién las abrió, así que un
    // proyecto enseña su día entero de una vez.
    out.extend(scan_codex());
    out.extend(scan_pi());
    out.extend(scan_gemini());
    // Los títulos que Munir les puso desde Adeorq a las de Codex, Pi y Gemini: sus
    // ficheros los escribe el otro CLI, así que el título va aparte (ver
    // `titulos_propios`). Las de Claude llevan el suyo dentro del transcript.
    let propios = titulos_propios();
    if !propios.is_empty() {
        for s in out.iter_mut() {
            if let Some(t) = propios.get(&s.id) {
                s.title = clean(t, 90);
            }
        }
    }

    // El proyecto se decide AQUÍ y no dentro de `analyze`, que va por caché:
    // si se cacheara, cambiar la carpeta de proyectos en Ajustes no movería de
    // sitio ni una sesión hasta que su transcript volviera a crecer.
    // Sin carpeta madre, la base va vacía a propósito: `project_of` nombra
    // entonces cada sesión por SU carpeta, que es justo lo que hace falta
    // cuando no hay una carpeta que contenga a las demás.
    let base = if sin_raiz == Some(true) {
        String::new()
    } else {
        crate::workspace::raiz_de(raiz).to_string_lossy().into_owned()
    };
    for info in &mut out {
        info.project = project_of(&info.cwd, &info.folder, &base);
    }

    out.sort_by(|a, b| {
        a.hours
            .partial_cmp(&b.hours)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(out)
}

/// Los transcripts de UNA carpeta de configuración: `<raiz>/projects/<cwd>/*.jsonl`.
///
/// Aparte del comando para poder probarla con una carpeta de mentira: lo que
/// hay que demostrar de este arreglo es justo esto, que una raíz que no sea
/// `~/.claude` se lee igual y que sus sesiones salen firmadas con su cuenta.
fn escanear_raiz(
    raiz: &Path,
    cuenta: &str,
    cache: &SessionCache,
    live: &HashSet<String>,
) -> Vec<SessionInfo> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(raiz.join("projects")) else {
        return out;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let folder = entry.file_name().to_string_lossy().into_owned();
        let Ok(files) = std::fs::read_dir(&dir) else {
            continue;
        };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            if let Some(mut info) = analyze(&path, &folder, cache) {
                info.live = live.contains(&info.id);
                // Fuera de `analyze`, que va por caché de archivo: la cuenta la
                // decide DÓNDE está el transcript, no lo que ponga dentro.
                info.cuenta = cuenta.to_owned();
                out.push(info);
            }
        }
    }
    out
}

/// Las sesiones de la cuenta de Codex de siempre: las de `CODEX_HOME` si Adeorq
/// lo tiene puesto (una terminal lo hereda, y su Codex guarda ahí), si no las
/// de `~/.codex`.
fn codex_dir() -> Option<PathBuf> {
    std::env::var_os("CODEX_HOME").map(PathBuf::from).or_else(|| crate::dir_casa().map(|h| h.join(".codex"))).map(|c| c.join("sessions"))
}

/// TODAS las carpetas de sesiones de Codex de esta máquina: la de siempre y la de
/// cada cuenta de Adeorq, que es su propio `CODEX_HOME` (`accounts\codex-*`). Solo
/// se miraba la primera, y lo que hacía un Codex de otra cuenta no salía en la
/// barra, ni avisaba al acabar, ni se podía retomar (medido el 2026-11-16: las 5
/// sesiones de su segunda cuenta, fuera). El `String` es la cuenta, como en
/// `raices_claude`: vacío para la de siempre y su carpeta para las demás.
fn casas_de_codex() -> Vec<(String, PathBuf)> {
    casas_de_codex_en(codex_dir(), crate::accounts::list_account_dirs())
}

fn casas_de_codex_en(siempre: Option<PathBuf>, cuentas: Vec<String>) -> Vec<(String, PathBuf)> {
    let clave = |p: &Path| p.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase();
    let mut out: Vec<(String, PathBuf)> = siempre.map(|s| (String::new(), s)).into_iter().collect();
    for dir in cuentas {
        // Una de Claude también tiene `sessions`, pero sin las carpetas AAAA/MM/DD
        // de Codex no aporta nada; y si `CODEX_HOME` ya apunta a esta, va una vez.
        let sesiones = PathBuf::from(&dir).join("sessions");
        if sesiones.is_dir() && !out.iter().any(|(_, p)| clave(p) == clave(&sesiones)) {
            out.push((dir, sesiones));
        }
    }
    out
}

/// La carpeta de sesiones de la cuenta de UNA terminal: la de su `CODEX_HOME`, o
/// la de siempre si no lleva. Un panel aprende su sesión solo ahí: en todas,
/// dos terminales de dos cuentas abiertas a la vez en la misma carpeta podían
/// llevarse la misma.
fn codex_dir_de(casa: Option<&str>) -> Option<PathBuf> {
    match casa.map(str::trim).filter(|c| !c.is_empty()) {
        Some(c) => Some(PathBuf::from(c).join("sessions")),
        None => codex_dir(),
    }
}

/// Dónde se guardan los títulos puestos desde Adeorq a sesiones que no son de
/// Claude (`<dir_datos>/titulos.json`, id → título). A un transcript de Claude
/// se le añade una línea `custom-title` y su CLI la entiende; al de Codex, Pi o
/// Gemini no se le puede escribir nada, que es de su programa. Antes renombrar
/// una de esas fallaba igual que fallaba borrarla (bandeja, 2026-08).
fn ruta_titulos() -> Option<PathBuf> {
    crate::dir_datos().ok().map(|d| d.join("titulos.json"))
}

pub fn titulos_propios() -> HashMap<String, String> {
    ruta_titulos()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn guardar_titulo_propio(session_id: &str, titulo: &str) -> Result<(), String> {
    let ruta = ruta_titulos().ok_or("no sé dónde guardar los títulos")?;
    let mut todos = titulos_propios();
    if titulo.trim().is_empty() {
        todos.remove(session_id);
    } else {
        todos.insert(session_id.to_string(), titulo.trim().to_string());
    }
    let texto = serde_json::to_string_pretty(&todos).map_err(|e| e.to_string())?;
    if let Some(dir) = ruta.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = ruta.with_extension("tmp");
    std::fs::write(&tmp, texto).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &ruta).map_err(|e| e.to_string())
}

/// Las sesiones de Codex, que hasta ahora no salían en ningún sitio.
///
/// Un proyecto debería enseñar TODO lo que ha pasado en él, lo abriera quien lo
/// abriera; antes solo se miraba `~/.claude/projects`, así que abrir Codex
/// dentro de un proyecto y volver al panel era como si no hubiera pasado nada
/// (Munir, 2026-07-30).
///
/// Codex guarda un `.jsonl` por sesión en `~/.codex/sessions/AAAA/MM/DD/`, y su
/// PRIMERA línea es un `session_meta` con el `cwd` y el `session_id`, que es
/// justo lo que hace falta. Pi y Gemini también se leen (`scan_pi`,
/// `scan_gemini`); Gemini guarda cada sesión sola desde hace tiempo, aunque el
/// 2026-07-30 su carpeta estaba vacía y aquí se llegó a escribir que solo
/// guardaba con `/chat save`. Copilot no deja historial legible. Cuando
/// empiece a guardarlo, se añade aquí al lado.
fn scan_codex() -> Vec<SessionInfo> {
    casas_de_codex().iter().flat_map(|(cuenta, raiz)| scan_codex_en(raiz, cuenta)).collect()
}

/// Las de UNA carpeta de sesiones, firmadas con su cuenta: `comoRetomar` la busca
/// para retomar con SU `CODEX_HOME`, porque con otro Codex no encuentra el hilo.
fn scan_codex_en(raiz: &Path, cuenta: &str) -> Vec<SessionInfo> {
    let mut out = Vec::new();
    // AAAA/MM/DD: tres niveles, y se recorren a pelo en vez de con una
    // recursión general para no acabar paseando por un árbol ajeno entero.
    for anyo in leer_dirs(&raiz) {
        for mes in leer_dirs(&anyo) {
            for dia in leer_dirs(&mes) {
                let Ok(ficheros) = std::fs::read_dir(&dia) else {
                    continue;
                };
                for f in ficheros.flatten() {
                    let path = f.path();
                    if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                        continue;
                    }
                    if let Some(mut info) = analyze_codex(&path) {
                        info.cuenta = cuenta.to_owned();
                        out.push(info);
                    }
                }
            }
        }
    }
    out
}

fn leer_dirs(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .map(|e| e.flatten().map(|x| x.path()).filter(|p| p.is_dir()).collect())
        .unwrap_or_default()
}

/// El archivo de una sesión de Codex a partir de su id.
///
/// Hace falta porque Codex NO organiza por proyecto: guarda por fecha, en
/// `~/.codex/sessions/AAAA/MM/DD/`, y el nombre del archivo lo pone él (lleva la
/// hora dentro), así que no se puede componer la ruta como en Claude. El id solo
/// aparece DENTRO, en el `session_meta` de la primera línea.
///
/// Por eso borrar una sesión de Codex no hacía nada: `delete_session` armaba
/// `~/.claude/projects/<carpeta>/<id>.jsonl` con la carpeta vacía, no encontraba
/// el archivo, y la sesión seguía en la lista al siguiente repaso del disco
/// (Munir, 2026-08-08: «las sesiones de otros proveedores como codex no se
/// eliminan cuando le das»).
///
/// Se recorren los mismos tres niveles que `scan_codex` y se lee UNA línea por
/// archivo, que es lo que cuesta menos: la cabecera trae el id.
pub fn codex_transcript(session_id: &str) -> Option<PathBuf> {
    casas_de_codex().iter().find_map(|(_, raiz)| codex_transcript_en(raiz, session_id))
}

/// El id PROPIO de un hilo de Codex, leído de su `session_meta`.
///
/// Desde la 0.154 (medido en su disco el 2026-10-11) `session_id` es el de la
/// sesión RAÍZ y lo comparten todos sus subagentes y revisores; el de cada hilo
/// va en `id`. Buscar por `session_id` podía devolver el rollout de un
/// subagente, según el orden en que el sistema lista las carpetas (en Linux, el
/// que le toque), y la papelera se habría llevado ese. Las versiones que no
/// escriben `id` tienen un hilo por archivo, y ahí vale `session_id`.
fn id_de_hilo(p: &Value) -> Option<&str> {
    p["id"].as_str().or(p["session_id"].as_str())
}

/// La búsqueda de verdad, con la raíz por parámetro.
///
/// Separada solo para poder probarla: la de arriba saca la carpeta de
/// `USERPROFILE`, y un test que cambiara esa variable la cambiaría para TODOS
/// los que corren a la vez en el mismo proceso (le pasó a los de `secrets.rs`).
fn codex_transcript_en(raiz: &Path, session_id: &str) -> Option<PathBuf> {
    for anyo in leer_dirs(raiz) {
        for mes in leer_dirs(&anyo) {
            for dia in leer_dirs(&mes) {
                let Ok(ficheros) = std::fs::read_dir(&dia) else {
                    continue;
                };
                for f in ficheros.flatten() {
                    let path = f.path();
                    if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                        continue;
                    }
                    let Some(cabecera) = primera_linea(&path) else {
                        continue;
                    };
                    let Ok(v) = serde_json::from_str::<Value>(&cabecera) else {
                        continue;
                    };
                    if id_de_hilo(&v["payload"]) == Some(session_id) {
                        return Some(path);
                    }
                }
            }
        }
    }
    None
}

/// El hilo de Codex que nació en esa carpeta a partir de ese momento.
///
/// Codex no acepta un id al abrirse (se lo pone él en su rollout), así que un
/// panel recién abierto no sabe qué sesión es y no podía ni retomarla ni
/// guardarla para el día siguiente. Esto la aprende mirando el disco. Tres
/// cosas que no son opinables, leídas en los rollouts de verdad de esta
/// máquina el 2026-10-06:
///
///  · Solo hilos PRINCIPALES. Codex escribe un rollout por cada subagente y por
///    cada revisión «guardian», todos con el mismo `cwd` y con
///    `parent_thread_id` puesto; el que se retoma es el padre.
///  · Se compara la hora de NACER (`payload.timestamp`), no la del fichero: la
///    del fichero cambia con cada turno, y una sesión de ayer en esa carpeta
///    que siga escribiendo pasaría por nueva.
///  · Gana el MÁS VIEJO de los que nacieron después de `desde`, no el más
///    nuevo: dos paneles abiertos seguidos en la misma carpeta se llevan cada
///    uno el suyo, porque el de un panel es el primero que nace después de él.
pub fn codex_session_since_en(raiz: &Path, cwd: &str, desde: u64) -> Option<String> {
    let mut mejor: Option<(u64, String)> = None;
    for anyo in leer_dirs(raiz) {
        for mes in leer_dirs(&anyo) {
            for dia in leer_dirs(&mes) {
                let Ok(ficheros) = std::fs::read_dir(&dia) else {
                    continue;
                };
                for f in ficheros.flatten() {
                    let path = f.path();
                    if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                        continue;
                    }
                    // Un fichero que nadie ha tocado desde antes de `desde` no
                    // puede ser de este panel: se ahorra leerlo.
                    let tocado = f
                        .metadata()
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                        .map(|d| d.as_secs());
                    if tocado.is_some_and(|t| t < desde) {
                        continue;
                    }
                    let Some(cabecera) = primera_linea(&path) else {
                        continue;
                    };
                    let Ok(v) = serde_json::from_str::<Value>(&cabecera) else {
                        continue;
                    };
                    if v["type"].as_str() != Some("session_meta") {
                        continue;
                    }
                    let p = &v["payload"];
                    if p["cwd"].as_str() != Some(cwd) || !p["parent_thread_id"].is_null() {
                        continue;
                    }
                    let Some(nacio) = p["timestamp"].as_str().and_then(iso_a_segundos) else {
                        continue;
                    };
                    if nacio < desde {
                        continue;
                    }
                    let Some(id) = id_de_hilo(p) else {
                        continue;
                    };
                    if mejor.as_ref().is_none_or(|(n, _)| nacio < *n) {
                        mejor = Some((nacio, id.to_owned()));
                    }
                }
            }
        }
    }
    mejor.map(|(_, id)| id)
}

/// `2026-09-22T20:22:52.825Z` → segundos desde 1970. Solo lo que escribe Codex
/// (UTC con `Z`); cualquier otra cosa es `None`, y mejor no aprender nada que
/// aprender la sesión de otro. Sin `chrono`: son veinte líneas y un test.
pub(crate) fn iso_a_segundos(s: &str) -> Option<u64> {
    let s = s.strip_suffix('Z')?;
    let (fecha, hora) = s.split_once('T')?;
    let mut f = fecha.split('-').map(|x| x.parse::<i64>().ok());
    let (y, m, d) = (f.next()??, f.next()??, f.next()??);
    let hora = hora.split('.').next()?;
    let mut h = hora.split(':').map(|x| x.parse::<i64>().ok());
    let (hh, mm, ss) = (h.next()??, h.next()??, h.next()??);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || hh > 23 || mm > 59 || ss > 60 {
        return None;
    }
    // Días desde 1970 (Howard Hinnant, «days_from_civil»).
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let dias = era * 146097 + doe - 719468;
    u64::try_from(dias * 86400 + hh * 3600 + mm * 60 + ss).ok()
}

/// Para el panel: la sesión de Codex que nació en `cwd` desde `since`
/// (segundos de época), o nada todavía. `casa` es el `CODEX_HOME` de esa
/// terminal (`codex_dir_de`).
#[tauri::command(async)]
pub fn codex_session_since(cwd: String, since: u64, casa: Option<String>) -> Option<String> {
    codex_session_since_en(&codex_dir_de(casa.as_deref())?, &cwd, since)
}

/// El rollout de cada sesión de Codex ya encontrada. El panel pregunta cada
/// pocos segundos, y encontrarla es abrir la primera línea de TODOS los
/// rollouts del disco (`codex_transcript`); una vez sabida, la ruta no cambia.
static ROLLOUTS: Mutex<Vec<(String, PathBuf)>> = Mutex::new(Vec::new());

/// Para el panel de una terminal de Codex: en qué anda su sesión, con el mismo
/// vocabulario que una de Claude. Solo el estado: el contexto que enseña Codex
/// lo cuenta él con su propia vara, y un porcentaje distinto en la cabecera del
/// mismo panel sería peor que ninguno. Con `percent` a 0 la cabecera no lo pinta.
#[tauri::command(async)]
pub fn codex_context(session_id: String) -> Option<ContextInfo> {
    let path = rollout_sabido(&session_id)?;
    codex_context_de(&path, session_id)
}

/// El rollout de una sesión de Codex, recordado en `ROLLOUTS` desde la primera
/// vez que se busca. Lo piden el estado del panel y los archivos que ha tocado
/// (`tocados.rs`), los dos cada pocos segundos.
pub(crate) fn rollout_sabido(session_id: &str) -> Option<PathBuf> {
    let sabida = ROLLOUTS
        .lock()
        .ok()
        .and_then(|r| r.iter().find(|(id, _)| id == session_id).map(|(_, p)| p.clone()))
        .filter(|p| p.exists());
    if sabida.is_some() {
        return sabida;
    }
    let p = codex_transcript(session_id)?;
    if let Ok(mut r) = ROLLOUTS.lock() {
        r.retain(|(id, _)| id != session_id);
        r.push((session_id.to_owned(), p.clone()));
        if r.len() > 32 {
            r.remove(0);
        }
    }
    Some(p)
}

fn codex_context_de(path: &Path, session_id: String) -> Option<ContextInfo> {
    let lines = read_tail(path).ok()?;
    Some(ContextInfo {
        model: String::new(),
        used: 0,
        window: 0,
        percent: 0,
        agents_live: 0,
        agents_total: 0,
        session_id,
        folder: String::new(),
        state: codex_estado(&lines),
        // El primer mensaje no es un nombre (`titulo_de`): sin título, el
        // panel se sigue llamando como lo abriste.
        title: String::new(),
        viva: false,
        // El relevo y su lectura son de Claude Code.
        sin_cuota: false,
        // Y compactar una quieta también.
        ultima_llamada_ms: 0,
        goal: false,
        cache_hora: false,
    })
}

fn analyze_codex(path: &Path) -> Option<SessionInfo> {
    let meta = std::fs::metadata(path).ok()?;
    let size = meta.len();
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(SystemTime::UNIX_EPOCH)
        .ok()?
        .as_secs();

    let lines = read_tail(path).ok()?;
    // La cabecera está en la PRIMERA línea, y `read_tail` puede haber cortado
    // por arriba en una sesión larga. Se lee aparte, que son cuatro campos.
    let cabecera = primera_linea(path)?;
    let v: Value = serde_json::from_str(&cabecera).ok()?;
    if v["type"].as_str() != Some("session_meta") {
        return None;
    }
    // Un subagente, o el revisor de aprobaciones de Codex Desktop (`guardian`),
    // tiene su propio rollout con el `parent_thread_id` de quien lo lanzó. No es
    // una sesión tuya, es trabajo DENTRO de otra, como una `sidechain` de Claude:
    // en su disco eran 10 de las 14 de la lista (2026-10-11).
    // `codex_session_since_en` ya los descartaba con la misma regla.
    if !v["payload"]["parent_thread_id"].is_null() {
        return None;
    }
    let cwd = v["payload"]["cwd"].as_str().unwrap_or_default().to_owned();
    let id = id_de_hilo(&v["payload"]).unwrap_or_default().to_owned();
    if cwd.is_empty() || id.is_empty() {
        return None;
    }

    let titulo = codex_titulo(&lines);

    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(mtime);
    let hours = (now.saturating_sub(mtime)) as f64 / 3600.0;
    let fresh = if hours < SLEEP_H {
        "activa"
    } else if hours < DEAD_H {
        "dormida"
    } else {
        "muerta"
    };

    Some(SessionInfo {
        id,
        title: clean(if titulo.is_empty() { "(sin título)" } else { &titulo }, 90),
        state: codex_estado(&lines),
        fresh: fresh.into(),
        hours: (hours * 10.0).round() / 10.0,
        mtime,
        ago: ago_text(hours),
        project: project_of(&cwd, "", ""),
        resume_cwd: cwd.clone(),
        folder: String::new(),
        cwd,
        // Codex no publica en ningún sitio qué sesiones tiene vivas, así que
        // nunca se pinta en verde. Mejor callar que mentir.
        live: false,
        size_kb: size / 1024,
        agents_live: 0,
        agents_total: 0,
        fuente: "codex".into(),
        // La pone `scan_codex_en`, que sabe de qué cuenta es la carpeta.
        cuenta: String::new(),
    })
}

/// El título de una sesión de Codex: lo primero que le escribió el usuario.
///
/// Hay dos sitios donde mirarlo, según la versión:
///  - el `event_msg` de tipo `user_message`, que trae el texto limpio. Hasta
///    hace poco era el único que valía, y Codex 0.147 en adelante ya NO lo
///    escribe: las 14 sesiones de su disco salían «(sin título)» (2026-10-11);
///  - el `response_item` de rol `user`, que es donde está ahora. Ahí el CLI
///    se mete a sí mismo bloques que no ha escrito nadie (`<environment_context>`,
///    `<recommended_plugins>`, `# AGENTS.md instructions for…`, `# Files
///    mentioned by the user`, `<image …>`), a veces en el mismo mensaje que el
///    texto de verdad. Por eso se filtra bloque a bloque y no el mensaje entero.
fn codex_titulo(lines: &[String]) -> String {
    for line in lines {
        let m = if line.contains("\"user_message\"") {
            let Ok(v) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            if v["payload"]["type"].as_str() != Some("user_message") {
                continue;
            }
            v["payload"]["message"].as_str().unwrap_or_default().trim().to_owned()
        } else if line.contains("\"role\":\"user\"") {
            let Ok(v) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            let p = &v["payload"];
            // `compacted` también lleva mensajes de usuario dentro, copiados de
            // antes: solo vale el mensaje que se escribió en su momento.
            if v["type"].as_str() != Some("response_item")
                || p["type"].as_str() != Some("message")
                || p["role"].as_str() != Some("user")
            {
                continue;
            }
            let Some(bloques) = p["content"].as_array() else {
                continue;
            };
            bloques
                .iter()
                .filter(|b| b["type"].as_str() == Some("input_text"))
                .filter_map(|b| b["text"].as_str())
                .map(str::trim)
                .filter(|t| !es_bloque_del_cli(t))
                .collect::<Vec<_>>()
                .join(" ")
        } else {
            continue;
        };
        let m = m.trim();
        if m.is_empty() || es_bloque_del_cli(m) {
            continue;
        }
        // Un turno de solo imágenes pegadas llega como «[Image #1] [Image #2]…»
        // y como título no dice nada: se pasa al siguiente, que es donde suele
        // estar lo que pedía. Visto en el disco de Munir el 2026-07-31.
        if solo_imagenes(m) {
            continue;
        }
        return m.to_owned();
    }
    String::new()
}

/// ¿Es un bloque que se mete el CLI a sí mismo? Empiezan por `<` (etiquetas) o
/// por `#` (los títulos de las instrucciones y de los archivos adjuntos). Un
/// mensaje tuyo que empiece por `#` también cae, y es a propósito: sale otro
/// título, que es mejor que el de un bloque de instrucciones.
fn es_bloque_del_cli(t: &str) -> bool {
    t.is_empty() || t.starts_with('<') || t.starts_with('#')
}

/// ¿El mensaje es solo marcadores de imagen pegada, sin nada escrito?
fn solo_imagenes(m: &str) -> bool {
    let resto: String = m
        .split(']')
        .filter_map(|t| t.split_once('[').map(|(antes, _)| antes).or(Some(t)))
        .collect::<Vec<_>>()
        .join(" ");
    // Lo que quede fuera de los corchetes; si no hay nada, era solo imágenes.
    let limpio = resto.trim();
    m.contains("[Image") && limpio.is_empty()
}

fn primera_linea(path: &Path) -> Option<String> {
    use std::io::{BufRead, BufReader};
    let f = std::fs::File::open(path).ok()?;
    BufReader::new(f).lines().next()?.ok()
}

fn pi_agent_dir() -> Option<PathBuf> {
    // Calca `getAgentDir()` de Pi (`packages/coding-agent/src/config.ts`,
    // citado en el proveedor `pi` de `src/lib/providers.ts`): la variable
    // gana, y solo si no está puesta cae en `~/.pi/agent`.
    if let Ok(dir) = std::env::var("PI_CODING_AGENT_DIR") {
        if !dir.is_empty() {
            return Some(PathBuf::from(dir));
        }
    }
    crate::dir_casa().map(|h| h.join(".pi").join("agent"))
}

/// Las sesiones de Pi (pi.dev), organizadas por carpeta de trabajo dentro de
/// `~/.pi/agent/sessions/` (o donde apunte `PI_CODING_AGENT_DIR`).
///
/// VERIFICADO EN DISCO el 2026-08-12, que hasta hoy no lo estaba: esto se
/// escribió a ciegas, calcado de Claude Code y Codex, porque Pi no estaba
/// instalado en esta máquina. Ya lo está, y las tres preguntas que dejó
/// abiertas el comentario de entonces tienen respuesta:
///
///  1. la extensión es `.jsonl`, una línea por evento;
///  2. el cwd viene en la PRIMERA línea, con la clave `cwd` tal cual
///     (`{"type":"session","version":3,"id":"…","timestamp":"…","cwd":"C:\\proyectos"}`);
///  3. la subcarpeta es el cwd codificado a la manera de Pi
///     (`C:\proyectos` → `--C--proyectos--`), y el nombre del fichero es la
///     marca de tiempo, un guion bajo y el id.
///
/// O sea que las suposiciones eran buenas y el escaneo funciona. Se deja
/// igual de defensivo (sin cwd o sin id, la sesión se descarta) porque un
/// formato leído una vez en una versión no es un formato garantizado.
///
/// ⚠ Lo que NO se puede componer es la ruta de un fichero a partir de su id,
/// porque el nombre lleva delante la marca de tiempo: hay que BUSCARLA, igual
/// que en Codex. Eso vive en `pi_transcript`, y su ausencia es lo que hacía
/// que la papelera no borrara estas sesiones.
fn scan_pi() -> Vec<SessionInfo> {
    let Some(raiz) = pi_agent_dir().map(|d| d.join("sessions")) else {
        return Vec::new();
    };
    if !raiz.is_dir() {
        return Vec::new();
    }
    let mut out = Vec::new();
    // Ficheros sueltos directamente en `sessions/`, por si Pi no anida por
    // proyecto…
    if let Ok(ficheros) = std::fs::read_dir(&raiz) {
        for f in ficheros.flatten() {
            if let Some(info) = analyze_pi_candidato(&f.path()) {
                out.push(info);
            }
        }
    }
    // …y un nivel de subcarpetas, que es la lectura más probable de
    // "organizadas por carpeta de trabajo" (un proyecto = una subcarpeta,
    // como en `~/.claude/projects`). No se baja más hondo que esto: para un
    // formato que no se ha visto nunca, mejor no encontrar nada que pasear
    // por un árbol ajeno con una recursión general.
    for proyecto in leer_dirs(&raiz) {
        let Ok(ficheros) = std::fs::read_dir(&proyecto) else {
            continue;
        };
        for f in ficheros.flatten() {
            if let Some(info) = analyze_pi_candidato(&f.path()) {
                out.push(info);
            }
        }
    }
    out
}

fn analyze_pi_candidato(path: &Path) -> Option<SessionInfo> {
    let ext = path.extension().and_then(|e| e.to_str());
    if ext != Some("jsonl") && ext != Some("json") {
        return None;
    }
    analyze_pi(path)
}

/// Busca el primer campo de texto no vacío entre varios nombres posibles.
/// Sirve para adivinar claves de un formato que no se ha podido ver en
/// disco: si Pi usa `cwd` está en la lista, si usa otra también, y si no usa
/// ninguna de las que se prueban se devuelve `None` en vez de arriesgar con
/// un valor que podría no ser el que se busca.
fn campo_texto(v: &Value, claves: &[&str]) -> Option<String> {
    for k in claves {
        if let Some(s) = v.get(*k).and_then(|x| x.as_str()) {
            if !s.is_empty() {
                return Some(s.to_owned());
            }
        }
    }
    None
}

fn analyze_pi(path: &Path) -> Option<SessionInfo> {
    let meta = std::fs::metadata(path).ok()?;
    let size = meta.len();
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(SystemTime::UNIX_EPOCH)
        .ok()?
        .as_secs();

    // Solo la primera línea, igual que `analyze_codex`: ni falta ni sobra
    // para lo que se necesita, y evita cargar sesiones largas enteras en
    // cada barrido (este escaneo corre cada 45 s).
    let cabecera = primera_linea(path)?;
    let v: Value = serde_json::from_str(&cabecera).ok()?;

    let cwd = campo_texto(&v, &["cwd", "workingDirectory", "working_dir"])
        .or_else(|| v.get("payload").and_then(|p| campo_texto(p, &["cwd"])))
        .or_else(|| v.get("meta").and_then(|p| campo_texto(p, &["cwd"])))
        .or_else(|| v.get("session").and_then(|p| campo_texto(p, &["cwd"])))
        .unwrap_or_default();
    let id = campo_texto(&v, &["id", "sessionId", "session_id"])
        .or_else(|| {
            v.get("payload")
                .and_then(|p| campo_texto(p, &["session_id", "sessionId"]))
        })
        .unwrap_or_default();
    // Sin cwd o sin id no hay nada fiable que enseñar: mejor callar (como ya
    // hace `analyze_codex` con su propia cabecera) que sacar una fila con la
    // carpeta en blanco o un id que no sirve para reanudar nada.
    if cwd.is_empty() || id.is_empty() {
        return None;
    }
    let titulo = campo_texto(&v, &["title", "name", "summary"]).unwrap_or_default();

    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(mtime);
    let hours = (now.saturating_sub(mtime)) as f64 / 3600.0;
    let fresh = if hours < SLEEP_H {
        "activa"
    } else if hours < DEAD_H {
        "dormida"
    } else {
        "muerta"
    };

    Some(SessionInfo {
        id,
        title: clean(if titulo.is_empty() { "(sin título)" } else { &titulo }, 90),
        // Igual que Codex: no se sabe si Pi deja escrito en algún sitio si
        // terminó su turno o está esperando, así que se declara vacío antes
        // que inventar un estado que el Capataz podría usar para decidir algo.
        state: String::new(),
        fresh: fresh.into(),
        hours: (hours * 10.0).round() / 10.0,
        mtime,
        ago: ago_text(hours),
        project: project_of(&cwd, "", ""),
        resume_cwd: cwd.clone(),
        folder: String::new(),
        cwd,
        // Tampoco se sabe si Pi publica en algún sitio qué sesiones están
        // vivas ahora mismo, así que nunca se pinta en verde.
        live: false,
        size_kb: size / 1024,
        agents_live: 0,
        agents_total: 0,
        fuente: "pi".into(),
        cuenta: String::new(),
    })
}

/// El fichero de una sesión de Pi, buscándolo por su id.
///
/// Existe por el mismo motivo que `codex_transcript`, y por el mismo fallo:
/// `delete_session` solo sabía componer la ruta de Claude Code
/// (`~/.claude/projects/<carpeta>/<id>.jsonl`), y una sesión de Pi llega con
/// la carpeta VACÍA —`analyze_pi` no rellena ese campo, que es de Claude— así
/// que armaba `~/.claude/projects//<id>.jsonl`, no encontraba nada y la
/// sesión seguía en la lista (Munir, 2026-08-12: «esta sesión en concreto no
/// me deja eliminarla, le doy a la papelera aceptar y no se elimina»). Es
/// literalmente el fallo que Codex tuvo el 8 de agosto, que se arregló solo
/// para Codex.
///
/// Aquí tampoco vale componer la ruta: el fichero se llama
/// `<marca-de-tiempo>_<id>.jsonl`, así que la parte de delante no se sabe. Se
/// busca por la CABECERA y no por el nombre porque el id de la cabecera es el
/// mismo que usa `analyze_pi` para identificar la sesión: mirando ahí, las dos
/// no se pueden desincronizar aunque Pi cambie cómo nombra sus ficheros.
pub fn pi_transcript(session_id: &str) -> Option<PathBuf> {
    pi_transcript_en(&pi_agent_dir()?.join("sessions"), session_id)
}

/// La búsqueda de verdad, con la raíz por parámetro. Separada para poder
/// probarla sin tocar `USERPROFILE`, que es una variable de todo el proceso y
/// la comparten los tests que corren a la vez (el mismo motivo que en
/// `codex_transcript_en`).
///
/// Recorre los mismos dos sitios que `scan_pi`: los ficheros sueltos de la
/// raíz y un nivel de subcarpetas. Ni uno más, para no pasear por un árbol
/// ajeno con una recursión general.
fn pi_transcript_en(raiz: &Path, session_id: &str) -> Option<PathBuf> {
    let mira = |path: PathBuf| -> Option<PathBuf> {
        let ext = path.extension().and_then(|e| e.to_str());
        if ext != Some("jsonl") && ext != Some("json") {
            return None;
        }
        let v: Value = serde_json::from_str(&primera_linea(&path)?).ok()?;
        let id = campo_texto(&v, &["id", "sessionId", "session_id"])?;
        (id == session_id).then_some(path)
    };
    if let Ok(ficheros) = std::fs::read_dir(raiz) {
        for f in ficheros.flatten() {
            if let Some(p) = mira(f.path()) {
                return Some(p);
            }
        }
    }
    for proyecto in leer_dirs(raiz) {
        let Ok(ficheros) = std::fs::read_dir(&proyecto) else {
            continue;
        };
        for f in ficheros.flatten() {
            if let Some(p) = mira(f.path()) {
                return Some(p);
            }
        }
    }
    None
}

/// La carpeta de Gemini CLI. Calca su `homedir()` (`packages/core/src/utils/paths.ts`,
/// leído en su 0.52.0): con `GEMINI_CLI_HOME` puesta, esa es la casa y `.gemini`
/// cuelga de ella, como cuenta `accounts.rs` de una segunda cuenta.
fn gemini_dir() -> Option<PathBuf> {
    if let Ok(casa) = std::env::var("GEMINI_CLI_HOME") {
        if !casa.is_empty() {
            return Some(PathBuf::from(casa).join(".gemini"));
        }
    }
    crate::dir_casa().map(|h| h.join(".gemini"))
}

/// Las sesiones de Gemini CLI, que las guarda solas, sin `/chat save`.
///
/// Medido en su disco el 2026-11-08 (Gemini 0.52.0, cinco sesiones) y leído en
/// su código (`chatRecordingService.js`, `sessionUtils.js`):
///
///  - una carpeta por proyecto en `~/.gemini/tmp/<apodo>/`, con un
///    `.project_root` que trae la ruta del proyecto y un
///    `chats/session-<AAAA-MM-DDTHH-MM>-<8 del id>.jsonl` por sesión;
///  - la primera línea es la cabecera (`sessionId`, `projectHash`, `startTime`,
///    `lastUpdated`, `kind`) y detrás va un registro por línea: un mensaje
///    (`id`, `timestamp`, `type`, `content`), un `$set` que cambia la cabecera
///    o un `$rewindTo` que deshace desde un mensaje (ver `gemini_mensajes`);
///  - los subagentes guardan en `chats/<id del padre>/<id>.jsonl` con
///    `kind: "subagent"`: son trabajo DENTRO de otra sesión, como una
///    `sidechain` de Claude, y no salen.
///
/// Solo la cuenta de siempre, como Codex y Pi. Las de una segunda cuenta de
/// Gemini viven en `<cuenta>/.gemini/tmp` y se quedan fuera mientras retomar no
/// sepa abrirlas con su `GEMINI_CLI_HOME`.
fn scan_gemini() -> Vec<SessionInfo> {
    gemini_dir()
        .map(|d| scan_gemini_en(&d.join("tmp")))
        .unwrap_or_default()
}

/// El barrido de verdad, con la carpeta `tmp` por parámetro para poder probarlo
/// sin tocar `USERPROFILE` (el motivo de `codex_transcript_en`).
fn scan_gemini_en(tmp: &Path) -> Vec<SessionInfo> {
    let mut out = Vec::new();
    for proyecto in leer_dirs(tmp) {
        // Sin carpeta de trabajo no hay dónde retomarla: `gemini --resume` solo
        // encuentra la sesión desde la carpeta en la que nació.
        let Some(cwd) = gemini_cwd(&proyecto) else {
            continue;
        };
        for path in sesiones_gemini(&proyecto) {
            if let Some(info) = analyze_gemini(&path, &cwd) {
                out.push(info);
            }
        }
    }
    out
}

/// Los `session-*.jsonl` sueltos de `chats/`, que son las sesiones principales.
/// Los de los subagentes van en subcarpetas y no se miran.
fn sesiones_gemini(proyecto: &Path) -> Vec<PathBuf> {
    let Ok(ficheros) = std::fs::read_dir(proyecto.join("chats")) else {
        return Vec::new();
    };
    ficheros
        .flatten()
        .filter(|f| {
            let nombre = f.file_name();
            let nombre = nombre.to_string_lossy();
            nombre.starts_with("session-") && nombre.ends_with(".jsonl")
        })
        .map(|f| f.path())
        .filter(|p| p.is_file())
        .collect()
}

/// La carpeta de trabajo de un proyecto de Gemini, de su `.project_root`.
///
/// El nombre de la carpeta de `tmp` no sirve: es un apodo que pone Gemini
/// (`proyectos` y `proyectos-1` eran dos raíces distintas en su disco), y
/// `projectHash` es el sha256 de la ruta, que no se deshace. `.project_root` la
/// trae entera, pero en Windows en minúsculas (`c:\proyectos\adeorq`), y así el
/// proyecto saldría «adeorq»: si la carpeta existe, se le pregunta al disco cómo
/// se escribe. Si ya no existe, se queda como venía.
fn gemini_cwd(proyecto: &Path) -> Option<String> {
    let ruta = std::fs::read_to_string(proyecto.join(".project_root")).ok()?;
    let ruta = ruta.trim();
    (!ruta.is_empty()).then(|| como_en_el_disco(ruta))
}

/// La misma ruta con las mayúsculas que tiene en el disco. Solo en Windows, que
/// es donde Gemini la baja a minúsculas.
fn como_en_el_disco(ruta: &str) -> String {
    #[cfg(windows)]
    {
        if let Ok(real) = std::fs::canonicalize(ruta) {
            let real = real.to_string_lossy().into_owned();
            let real = real.strip_prefix(r"\\?\").unwrap_or(&real);
            // `canonicalize` también sigue uniones y enlaces: si sale OTRA
            // carpeta y no la misma con otras mayúsculas, vale la de Gemini.
            if real.to_lowercase() == ruta.to_lowercase() {
                return real.to_owned();
            }
        }
    }
    ruta.to_owned()
}

fn analyze_gemini(path: &Path, cwd: &str) -> Option<SessionInfo> {
    let meta = std::fs::metadata(path).ok()?;
    let size = meta.len();
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(SystemTime::UNIX_EPOCH)
        .ok()?
        .as_secs();

    let cabeza = gemini_cabeza(path)?;

    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(mtime);
    let hours = (now.saturating_sub(mtime)) as f64 / 3600.0;
    let fresh = if hours < SLEEP_H {
        "activa"
    } else if hours < DEAD_H {
        "dormida"
    } else {
        "muerta"
    };

    Some(SessionInfo {
        id: cabeza.id,
        title: clean(if cabeza.titulo.is_empty() { "(sin título)" } else { &cabeza.titulo }, 90),
        // Como Pi: no se ha medido cómo deja Gemini un turno a medias, y un
        // estado inventado es peor que ninguno.
        state: String::new(),
        fresh: fresh.into(),
        hours: (hours * 10.0).round() / 10.0,
        mtime,
        ago: ago_text(hours),
        project: project_of(cwd, "", ""),
        resume_cwd: cwd.to_owned(),
        folder: String::new(),
        cwd: cwd.to_owned(),
        // Gemini no publica qué sesiones tiene abiertas: nunca en verde.
        live: false,
        size_kb: size / 1024,
        agents_live: 0,
        agents_total: 0,
        fuente: "gemini".into(),
        cuenta: String::new(),
    })
}

/// Lo que la barra necesita de una sesión de Gemini.
struct CabezaGemini {
    /// El `sessionId` ENTERO de la cabecera, que es lo que acepta
    /// `gemini --resume` (`SessionSelector.findSession` compara con él). El del
    /// nombre del fichero son solo sus ocho primeros.
    id: String,
    titulo: String,
}

/// La cabecera y el título de una sesión de Gemini, leídos desde el PRINCIPIO y
/// no desde la cola: la cabecera es la primera línea y el título, el primer
/// mensaje tuyo, que va justo detrás. Se para en cuanto lo encuentra, o pasado
/// `TAIL_BYTES`, para no leer entera una sesión larga en cada barrido.
///
/// `None` si no es una sesión que Gemini deje retomar: sin cabecera, de un
/// subagente, o sin nada que retomar (abierta y cerrada sin escribirle: solo
/// lleva el `<session_context>` que se pone el CLI, su propia lista la descarta
/// por `hasResumableContent` y `gemini --resume` no la encuentra).
fn gemini_cabeza(path: &Path) -> Option<CabezaGemini> {
    use std::io::{BufRead, BufReader};
    let mut lineas = BufReader::new(std::fs::File::open(path).ok()?).lines();
    let cabecera: Value = serde_json::from_str(&lineas.next()?.ok()?).ok()?;
    let id = cabecera["sessionId"].as_str()?.to_owned();
    if !cabecera["projectHash"].is_string() || cabecera["kind"].as_str() == Some("subagent") {
        return None;
    }
    // El id acaba tecleado en una terminal (`gemini --resume {id}`): con un
    // espacio o un `;` dentro sería otra orden.
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return None;
    }

    // El primer mensaje tuyo de un registro, y de paso si trae una respuesta
    // que ya haga retomable la sesión.
    let mira = |v: &Value, retomable: &mut bool| -> Option<String> {
        for m in mensajes_del_registro(v) {
            if m["type"].as_str() == Some("user") {
                let texto = gemini_texto_tuyo(m);
                if !gemini_ignorado(&texto) {
                    return Some(texto);
                }
            } else if gemini_retomable(m) {
                *retomable = true;
            }
        }
        None
    };
    let mut retomable = false;
    if let Some(titulo) = mira(&cabecera, &mut retomable) {
        return Some(CabezaGemini { id, titulo });
    }
    let mut leido = 0u64;
    for linea in lineas {
        let Ok(linea) = linea else {
            break;
        };
        leido += linea.len() as u64 + 1;
        if let Ok(v) = serde_json::from_str::<Value>(&linea) {
            if let Some(titulo) = mira(&v, &mut retomable) {
                return Some(CabezaGemini { id, titulo });
            }
        }
        // Mega y medio sin un mensaje tuyo: algo hay que retomar, aunque no
        // tenga título que enseñar.
        if leido > TAIL_BYTES {
            retomable = true;
            break;
        }
    }
    retomable.then(|| CabezaGemini { id, titulo: String::new() })
}

/// Los mensajes que trae un registro de Gemini: él mismo si es un mensaje, los
/// de un `$set.messages`, o los de una cabecera que los lleve dentro (la que
/// escribe al pasar una sesión vieja de `.json` a `.jsonl`).
fn mensajes_del_registro(v: &Value) -> Vec<&Value> {
    if v["id"].is_string() {
        return vec![v];
    }
    v["$set"]["messages"]
        .as_array()
        .or_else(|| v["messages"].as_array())
        .map(|ms| ms.iter().collect())
        .unwrap_or_default()
}

/// El texto de un `content` de Gemini: una cadena, una parte o una lista de
/// partes, de las que solo cuentan las de texto, juntas sin separador como en
/// su `partListUnionToString`. Las respuestas de herramienta van en partes
/// `functionResponse` y no son conversación.
fn gemini_texto(content: &Value) -> String {
    if let Some(s) = content.as_str().or_else(|| content["text"].as_str()) {
        return s.trim().to_owned();
    }
    content
        .as_array()
        .map(|partes| {
            partes
                .iter()
                .filter_map(|p| p["text"].as_str())
                .collect::<String>()
                .trim()
                .to_owned()
        })
        .unwrap_or_default()
}

/// Lo que escribiste tú: `displayContent` si lo hay (Gemini lo guarda cuando lo
/// que mandó al modelo no es lo que tecleaste, por ejemplo con un `@archivo`
/// desplegado dentro) y, si no, `content`.
fn gemini_texto_tuyo(m: &Value) -> String {
    let visto = gemini_texto(&m["displayContent"]);
    if visto.is_empty() {
        gemini_texto(&m["content"])
    } else {
        visto
    }
}

/// Lo que Gemini no cuenta como mensaje tuyo (`isIgnoredUserContent`): vacío,
/// una orden con barra, la ayuda con `?` y los bloques que se mete él mismo
/// (`<session_context>` es el primer mensaje de TODAS sus sesiones).
fn gemini_ignorado(t: &str) -> bool {
    let t = t.trim();
    t.is_empty()
        || t.starts_with('/')
        || t.starts_with('?')
        || t.starts_with("<session_context>")
        || t.starts_with("<hook_context>")
}

/// Una respuesta del modelo que hace retomable la sesión, con la vara de
/// Gemini (`isResumableMessageRecord`): con texto, herramientas o pensamientos.
fn gemini_retomable(m: &Value) -> bool {
    m["type"].as_str() == Some("gemini")
        && (!gemini_texto(&m["content"]).is_empty()
            || m["toolCalls"].as_array().is_some_and(|a| !a.is_empty())
            || m["thoughts"].as_array().is_some_and(|a| !a.is_empty()))
}

/// Pone un mensaje en su sitio: si su `id` ya estaba, lo SUSTITUYE donde
/// estaba, y si no, va al final (como el `Map` de Gemini).
fn poner_mensaje(orden: &mut Vec<Value>, donde: &mut HashMap<String, usize>, m: Value) {
    let Some(id) = m["id"].as_str().map(str::to_owned) else {
        return;
    };
    match donde.get(&id) {
        Some(&i) => orden[i] = m,
        None => {
            donde.insert(id, orden.len());
            orden.push(m);
        }
    }
}

/// Los mensajes que siguen vivos en unas líneas de un transcript de Gemini, en
/// orden, aplicando sus registros como él al cargarlo (`loadConversationRecord`):
///
///  - un mensaje con un `id` ya visto sustituye al de antes: así guarda una
///    respuesta que crece (primero sin nada, luego con sus herramientas), y
///    sin esto salía dos veces;
///  - `$set.messages` los cambia todos;
///  - `$rewindTo` borra desde ese mensaje hasta el final, y si no lo encuentra,
///    todos, que también es lo que hace él. Leyendo solo la cola es lo justo:
///    si no está, es que era anterior, y todo lo leído iba detrás.
fn gemini_mensajes<'a>(lineas: impl Iterator<Item = &'a str>) -> Vec<Value> {
    let mut orden: Vec<Value> = Vec::new();
    let mut donde: HashMap<String, usize> = HashMap::new();
    for linea in lineas {
        let Ok(v) = serde_json::from_str::<Value>(linea) else {
            continue;
        };
        if let Some(hasta) = v["$rewindTo"].as_str() {
            match donde.get(hasta) {
                Some(&i) => {
                    orden.truncate(i);
                    donde.retain(|_, j| *j < i);
                }
                None => {
                    orden.clear();
                    donde.clear();
                }
            }
        } else if v["id"].is_string() {
            poner_mensaje(&mut orden, &mut donde, v);
        } else if let Some(todos) = v["$set"]["messages"].as_array() {
            orden.clear();
            donde.clear();
            for m in todos {
                poner_mensaje(&mut orden, &mut donde, m.clone());
            }
        } else if v["sessionId"].is_string() && v["projectHash"].is_string() {
            for m in v["messages"].as_array().into_iter().flatten() {
                poner_mensaje(&mut orden, &mut donde, m.clone());
            }
        }
    }
    orden
}

/// Una llamada a herramienta de Gemini como paso del turno: su `displayName` es
/// el nombre que enseña él («ReadFolder», «WriteFile») y su `description`, sobre
/// qué la hizo. Las de un servidor MCP se llaman `mcp_<servidor>_<herramienta>`.
fn paso_de_gemini(l: &Value) -> Option<Paso> {
    let name = l["name"].as_str()?;
    let nombre = l["displayName"].as_str().filter(|s| !s.is_empty()).unwrap_or(name);
    Some(Paso {
        clase: if name.starts_with("mcp_") { "mcp" } else { "herramienta" }.into(),
        nombre: nombre.to_owned(),
        detalle: recortado(l["description"].as_str().unwrap_or_default(), 48),
    })
}

/// Los turnos de unas líneas de un transcript de Gemini, como `turnos_de` con
/// los de Claude. `type` es `user` o `gemini` (y `info`, `error` o `warning`,
/// que son avisos de su pantalla y no salen); las herramientas van en los
/// `toolCalls` del mensaje del modelo, y sus resultados en un mensaje `user`
/// hecho de `functionResponse`, que no escribió nadie y se salta.
pub fn gemini_turnos_de(lineas: &[String], max: usize) -> Vec<Turno> {
    let mut out: Vec<Turno> = Vec::new();
    for m in gemini_mensajes(lineas.iter().map(String::as_str)) {
        let hora = m["timestamp"].as_str().unwrap_or_default().to_owned();
        let turno = match m["type"].as_str() {
            Some("user") => {
                let texto = gemini_texto_tuyo(&m);
                if gemini_ignorado(&texto) {
                    continue;
                }
                Turno { rol: "tu".into(), texto, hora, ..Default::default() }
            }
            Some("gemini") => {
                let llamadas: &[Value] = m["toolCalls"].as_array().map(Vec::as_slice).unwrap_or_default();
                let herramientas: Vec<String> =
                    llamadas.iter().filter_map(|l| l["name"].as_str()).map(str::to_owned).collect();
                let texto = gemini_texto(&m["content"]);
                if texto.is_empty() && herramientas.is_empty() {
                    continue;
                }
                let pasos = llamadas.iter().filter_map(paso_de_gemini).collect();
                Turno { rol: "agente".into(), texto, hora, herramientas, pasos, ..Default::default() }
            }
            _ => continue,
        };
        juntar_turno(&mut out, turno);
    }
    if out.len() > max {
        out.drain(..out.len() - max);
    }
    out
}

/// El fichero de una sesión de Gemini, buscándolo por su id entero.
///
/// Como en Codex y Pi, la ruta no se compone: el nombre lleva delante la fecha
/// (`session-<fecha>-<8 del id>.jsonl`) y cuelga del apodo del proyecto. Se
/// miran solo los que acaban en esos ocho y, de ellos, la cabecera, porque ocho
/// caracteres pueden repetirse (lo mismo hace Gemini en `sessionExists`).
pub fn gemini_transcript(session_id: &str) -> Option<PathBuf> {
    gemini_transcript_en(&gemini_dir()?.join("tmp"), session_id)
}

fn gemini_transcript_en(tmp: &Path, session_id: &str) -> Option<PathBuf> {
    let corto: String = session_id.chars().take(8).collect();
    if corto.len() < 8 || !corto.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return None;
    }
    let cola = format!("-{corto}.jsonl");
    for proyecto in leer_dirs(tmp) {
        for path in sesiones_gemini(&proyecto) {
            if !path.file_name().is_some_and(|n| n.to_string_lossy().ends_with(&cola)) {
                continue;
            }
            let Some(cabecera) = primera_linea(&path) else {
                continue;
            };
            let Ok(v) = serde_json::from_str::<Value>(&cabecera) else {
                continue;
            };
            if v["sessionId"].as_str() == Some(session_id) {
                return Some(path);
            }
        }
    }
    None
}

/// La carpeta de Antigravity CLI: `~/.gemini/antigravity-cli`.
fn agy_dir() -> Option<PathBuf> {
    crate::dir_casa().map(|h| h.join(".gemini").join("antigravity-cli"))
}

/// Un id de conversación de agy es un UUID. Se comprueba antes de meterlo en
/// una ruta: llega del front y acaba en la papelera, y un `..` o una barra
/// dentro se llevarían lo que no era.
fn id_de_agy_valido(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// Lo que agy guarda de UNA conversación, ya filtrado a lo que existe.
///
/// No guarda por proyecto ni en un `.jsonl`: cada conversación es una base de
/// SQLite en `conversations/<id>.db` (medido en su disco el 2026-10-21, agy de
/// `%LOCALAPPDATA%\agy`), y además deja `brain/<id>/` (sus notas y su borrador)
/// y `annotations/<id>.pbtxt`. La base va la PRIMERA: es la conversación, y sin
/// ella `agy --conversation <id>` ya no la encuentra; lo demás es lo que dejó
/// alrededor. `history.jsonl` no se toca: es SU archivo de lo tecleado, de
/// todas las conversaciones a la vez, y reescribirlo con agy abierto es
/// pelearse con él por el mismo fichero.
pub fn agy_archivos(session_id: &str) -> Vec<PathBuf> {
    agy_dir().map(|d| agy_archivos_en(&d, session_id)).unwrap_or_default()
}

fn agy_archivos_en(raiz: &Path, session_id: &str) -> Vec<PathBuf> {
    if !id_de_agy_valido(session_id) {
        return Vec::new();
    }
    let conv = raiz.join("conversations");
    [
        conv.join(format!("{session_id}.db")),
        conv.join(format!("{session_id}.db-wal")),
        conv.join(format!("{session_id}.db-shm")),
        raiz.join("brain").join(session_id),
        raiz.join("annotations").join(format!("{session_id}.pbtxt")),
    ]
    .into_iter()
    .filter(|p| p.exists())
    .collect()
}

/// Para el panel de agy: la conversación que empezó en `cwd` desde `since`
/// (segundos de época), o nada todavía.
///
/// Mismo problema que Codex: agy no acepta un id al abrirse, así que su panel
/// nace sin saber cuál es su conversación, y sin ella no hay nada que borrar
/// (por eso su papelera no salía). El único sitio legible donde agy apunta
/// conversación y carpeta juntas es `history.jsonl`: una línea por cosa
/// tecleada, con `workspace`, `conversationId` y `timestamp` en milisegundos.
/// Se coge la primera conversación de esa carpeta que NACIÓ desde que nació el
/// panel (su primera línea, no cualquiera: a una vieja se le puede escribir
/// desde otra terminal, y su papelera la borraría) y cuya base exista; las
/// órdenes con barra no llevan `conversationId` y se saltan solas.
#[tauri::command(async)]
pub fn agy_session_since(cwd: String, since: u64) -> Option<String> {
    agy_session_since_en(&agy_dir()?, &cwd, since)
}

fn agy_session_since_en(raiz: &Path, cwd: &str, since: u64) -> Option<String> {
    let texto = std::fs::read_to_string(raiz.join("history.jsonl")).ok()?;
    let plano = |s: &str| s.replace('/', "\\").trim_end_matches('\\').to_lowercase();
    let cwd = plano(cwd);
    let mut vistas = std::collections::HashSet::new();
    texto.lines().find_map(|linea| {
        let v: Value = serde_json::from_str(linea).ok()?;
        let id = v["conversationId"].as_str()?;
        if !vistas.insert(id.to_owned()) || v["timestamp"].as_u64()? / 1000 < since || plano(v["workspace"].as_str()?) != cwd {
            return None;
        }
        let db = raiz.join("conversations").join(format!("{id}.db"));
        (id_de_agy_valido(id) && db.is_file()).then(|| id.to_owned())
    })
}

/// Antigravity CLI (`agy`, Google's terminal agent, successor to Gemini CLI).
/// Its Windows installer drops the binary in %LOCALAPPDATA%\Antigravity\;
/// a PATH install counts too. Returns the command Adeorq should run in a pane.
#[tauri::command(async)]
pub fn find_agy() -> Option<String> {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        // 1.1.7 installs to %LOCALAPPDATA%\agy\bin; older docs said \Antigravity.
        for rel in [
            "agy\\bin\\agy.exe",
            "Antigravity\\bin\\agy.exe",
            "Antigravity\\agy.exe",
        ] {
            let p = Path::new(&local).join(rel);
            if p.exists() {
                return Some(p.to_string_lossy().into_owned());
            }
        }
    }
    if let Some(home) = crate::dir_casa() {
        let p = home.join(".local").join("bin").join(if cfg!(windows) { "agy.exe" } else { "agy" });
        if p.exists() {
            return Some(p.to_string_lossy().into_owned());
        }
    }
    // Last resort: anything named agy on the PATH.
    agy_en_path(&std::env::var_os("PATH")?)
}

/// `agy` en un PATH. Partido como lo parte el sistema (`;` en Windows, `:` en
/// Linux) y con el nombre de cada uno: con `split(';')` y `agy.exe` a mano, en
/// Linux no se encontraba nunca uno instalado en `/usr/local/bin`.
fn agy_en_path(path: &std::ffi::OsStr) -> Option<String> {
    let nombre = if cfg!(windows) { "agy.exe" } else { "agy" };
    std::env::split_paths(path)
        .map(|dir| dir.join(nombre))
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

/// "claude-opus-4-8" -> "Opus 4.8", "claude-sonnet-5[1m]" -> "Sonnet 5".
fn pretty_model(id: &str) -> String {
    let core = id.split('[').next().unwrap_or(id);
    let mut parts = core.split('-').skip(1); // drop the vendor prefix
    let Some(family) = parts.next() else {
        return String::new();
    };
    // Solo los trozos que parecen una VERSIÓN. Un id con fecha
    // ("claude-opus-4-5-20250929") traía tres grupos de dígitos y salía
    // "Opus 4.5.20250929": la fecha es dígitos, pero no es número de versión.
    // Dos cifras como mucho, que es lo que nunca ha pasado ningún modelo.
    let numbers: Vec<&str> = parts
        .filter(|p| !p.is_empty() && p.len() <= 2 && p.chars().all(|c| c.is_ascii_digit()))
        .collect();
    let mut name = family.to_owned();
    if let Some(first) = name.get_mut(0..1) {
        first.make_ascii_uppercase();
    }
    if numbers.is_empty() {
        name
    } else {
        format!("{name} {}", numbers.join("."))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextInfo {
    /// Readable model name ("Opus 5"), from the transcript rather than the
    /// welcome card: that scrolls away and is lost when Adeorq restarts.
    pub model: String,
    /// Tokens the model is currently carrying (input + both caches).
    pub used: u64,
    /// Window of the model in use: 200k normally, 1M for the [1m] variants.
    pub window: u64,
    pub percent: u8,
    /// Subagents dispatched in this session that have not reported back yet.
    pub agents_live: u32,
    /// Subagents dispatched in total (within the tail that was read).
    pub agents_total: u32,
    /// Which transcript this came from. A pane running a fresh `claude` does
    /// not know its own session id, so it is worked out here from the file
    /// that was actually read: without these two the pane can show what the
    /// session is doing but cannot act on it (delete it, for one).
    pub session_id: String,
    pub folder: String,
    /// What the session is doing right now, in the same vocabulary the session
    /// list uses (see `last_message_state`). Empty when it cannot be told: the
    /// Foreman's gate treats "unknown" as "do not touch", so a pane whose
    /// transcript says nothing is never a candidate for closing.
    pub state: String,
    /// El nombre de la sesión: el que se le puso a mano (`custom-title`) o,
    /// si no, el que le pone Claude (`ai-title`). Vacío mientras no tiene
    /// ninguno; el último mensaje no cuenta, que eso no es un nombre. Con él
    /// un panel deja de llamarse «proyecto · claude» (`lib/nombreSolo.ts`).
    pub title: String,
    /// Si esta conversación corre ahora en algún Claude Code: su id está en
    /// `~/.claude/sessions/<pid>.json` de un proceso vivo. Tras un `/clear`
    /// ese registro pasa al id nuevo y, al salir Claude Code, se borra
    /// (medido con la 2.1.314 el 2026-10-30), así que una terminal que hizo
    /// `/clear` o en la que solo queda el PowerShell ya no es de esta
    /// conversación aunque su transcript siga diciendo «lista» y 450k. Solo
    /// lo rellena `session_context`; en el resto, `false`.
    pub viva: bool,
    /// Parada por cuota: su último turno acabó en el 429 de «You've hit your
    /// limit» (o en la nota de recoger), con la misma lectura que el relevo
    /// (`mcp/relevo_cuota.rs`). Con esto la raya no le teclea `/compact` ni
    /// `/fin`: sin cuota fallan, y el `/compact` de la terminal 19 tapó su 429
    /// (2026-11-14, BUZON «CASO REAL, 02:41»).
    pub sin_cuota: bool,
    /// Cuándo EMPEZÓ la última llamada al modelo del hilo, en milisegundos
    /// desde 1970: la primera línea de su `requestId` en el transcript (una
    /// respuesta larga se apunta bloque a bloque y la última línea llega
    /// minutos después). La caché del hilo dura una hora desde ahí, y es el
    /// reloj de compactar una terminal quieta (`alQuieto`, lib/contexto.ts).
    /// 0 si no se sabe.
    pub ultima_llamada_ms: u64,
    /// Un `/goal` sin cumplir al acabar el último turno (`goal_pendiente`).
    pub goal: bool,
    /// Si el hilo escribe su caché para una hora (`cache_de_una_hora`): con la
    /// de cinco minutos, compactar una quieta ya no lee nada de caché.
    pub cache_hora: bool,
}

/// Si el hilo escribe su caché para una hora: la última respuesta que escribió
/// caché, desde la línea `i` hacia atrás, dice cuánto en
/// `usage.cache_creation.ephemeral_1h_input_tokens` y cuánto en el de cinco
/// minutos. Medido en sus transcripts de 14 días: todo de una hora (72.843
/// líneas, ninguna de cinco minutos), pero otra cuenta u otro plan puede ser
/// de cinco. Sin dato, no.
fn cache_de_una_hora(lines: &[String], i: usize) -> bool {
    // Solo respuestas: un `tool_result` que cita la clave (leer este código)
    // ocuparía sitio en los 50.
    for line in lines[..=i]
        .iter()
        .rev()
        .filter(|l| l.contains("\"ephemeral_") && l.contains("\"type\":\"assistant\""))
        .take(50)
    {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let cc = &v["message"]["usage"]["cache_creation"];
        let hora = cc["ephemeral_1h_input_tokens"].as_u64().unwrap_or(0);
        let cinco = cc["ephemeral_5m_input_tokens"].as_u64().unwrap_or(0);
        if hora > 0 {
            return true;
        }
        if cinco > 0 {
            return false;
        }
    }
    false
}

/// Cuándo empezó la llamada al modelo de la línea `i` del transcript (`v`, ya
/// leída): la hora más temprana de las líneas con su `requestId`, hacia atrás
/// hasta la llamada anterior. Sin `requestId`, la hora de la propia línea; sin
/// hora, 0.
///
/// Y si justo antes hay una línea que no es de la respuesta (tu mensaje, el
/// resultado de una herramienta, un gancho), su hora: esa se apunta ANTES de
/// mandar la llamada, y la primera de la respuesta, cuando llega (de 10 s de
/// mediana a 2 min: 5 de 779 llamadas pasaron de 86 s, segunda revisión del
/// 2026-11-23). Así la hora sale como mucho algo temprana, que es el lado
/// seguro: se compacta con la caché todavía viva. Solo si está a menos de
/// `ANTES_DE_LA_LLAMADA_MS`, que una línea vieja no adelante la cuenta.
fn inicio_de_llamada(lines: &[String], i: usize, v: &Value) -> u64 {
    const ANTES_DE_LA_LLAMADA_MS: u64 = 5 * 60_000;
    let hora = |v: &Value| v["timestamp"].as_str().and_then(iso_a_segundos).map(|s| s * 1000);
    let mut inicio = hora(v);
    let mut primera = i;
    if let Some(rid) = v["requestId"].as_str().filter(|r| !r.is_empty()) {
        let marca = format!("\"requestId\":\"{rid}\"");
        for (j, line) in lines[..i].iter().enumerate().rev().take(400) {
            if line.contains(&marca) {
                primera = j;
                if let Some(t) = serde_json::from_str::<Value>(line).ok().as_ref().and_then(hora) {
                    inicio = Some(inicio.map_or(t, |a| a.min(t)));
                }
            } else if line.contains("\"requestId\"") && line.contains("\"type\":\"assistant\"") {
                break;
            }
        }
    }
    let Some(a) = inicio else {
        return 0;
    };
    for line in lines[..primera].iter().rev().take(20) {
        if line.contains("\"type\":\"assistant\"") {
            break;
        }
        let Some(t) = serde_json::from_str::<Value>(line).ok().as_ref().and_then(hora) else {
            continue;
        };
        // Las de servicio (`file-history-delta`, `api-request`, `queue-operation`…)
        // se apuntan a veces DESPUÉS de la primera línea de la respuesta: no dicen
        // cuándo se mandó, y se sigue buscando (el 6 % de 25.413 llamadas,
        // tercera revisión del 2026-11-23).
        if t > a {
            continue;
        }
        if a - t <= ANTES_DE_LA_LLAMADA_MS {
            return t;
        }
        break;
    }
    a
}

/// Si el último turno acabó con un `/goal` sin cumplir. Claude Code apunta un
/// `goal_status` al acabar cada turno mientras hay meta (`met: false` mientras
/// no se cumple, y entonces sigue solo); se mira solo detrás de la última
/// respuesta con gasto, así que una meta quitada o cumplida antes no cuenta.
fn goal_pendiente(lines: &[String]) -> bool {
    for line in lines.iter().rev() {
        if line.contains("\"goal_status\"") {
            return serde_json::from_str::<Value>(line).is_ok_and(|v| v["attachment"]["met"].as_bool() == Some(false));
        }
        // Una línea sintética (el 429, un error de la API) lleva `usage` pero
        // no es una respuesta: `context_de` también se la salta.
        if line.contains("\"usage\"") && line.contains("\"type\":\"assistant\"") && !line.contains("<synthetic>") {
            return false;
        }
    }
    false
}

/// Si la cola de un transcript dice que está parada por cuota. Sin la marca del
/// 429 ni la nota de recoger en las líneas, ni se parsea: esto se lee en cada
/// vuelta de cada terminal.
fn parada_por_cuota(lines: &[String]) -> bool {
    let marca = lines.iter().rev().take(800).any(|l| l.contains("\"error\":\"rate_limit\"") || l.contains("usageLimitNote"));
    marca && {
        let ahora = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        crate::mcp::relevo_cuota::sin_cuota(lines, ahora, 0).is_some()
    }
}

/// El nombre de una sesión, leído de la cola de su transcript. Manda el que se
/// puso a mano sobre el de Claude, como en la lista de sesiones.
fn titulo_de(lines: &[String]) -> String {
    let mut de_claude = String::new();
    for line in lines.iter().rev() {
        if line.contains("\"type\":\"custom-title\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                let a_mano = v["customTitle"].as_str().unwrap_or_default();
                if !a_mano.is_empty() {
                    return a_mano.to_owned();
                }
            }
        } else if de_claude.is_empty() && line.contains("\"type\":\"ai-title\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                de_claude = v["aiTitle"].as_str().unwrap_or_default().to_owned();
            }
        }
    }
    de_claude
}

/// A stale transcript cannot have live subagents: without this an abandoned
/// session (killed mid-task) would show a ghost worker for ever.
const AGENTS_STALE_S: u64 = 300;

/// What the last real message of a transcript says the session is doing, plus
/// the cwd that message recorded. Returns `None` for a transcript that holds no
/// real message (a subagent sidechain, or a session that never got going).
///
/// The vocabulary is the contract the Foreman's gate leans on, so it lives in
/// ONE place: the session list and a live pane must never disagree about
/// whether a session is waiting for Munir.
///   pregunta  the agent asked with AskUserQuestion: it cannot move without him
///   ofrece    it ended its turn on a question in prose: same, but softer
///   lista     it ended its turn with a statement: the work is delivered
///   a_medias  a tool round is in flight: it is working
///   tuya      the ball is his and nothing is running
pub(crate) fn last_message_state(lines: &[String]) -> Option<(String, String)> {
    let mut tras_salida_local = false;
    for line in lines.iter().rev() {
        // Se llega a la raya de una compactación solo si todo lo de detrás era
        // de Claude Code: compactada y parada, esperando a Munir.
        if line.contains("\"compact_boundary\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                if v["type"] == "system" && v["subtype"] == "compact_boundary" {
                    let cwd = v["cwd"].as_str().unwrap_or_default().to_owned();
                    return Some((cwd, "lista".to_owned()));
                }
            }
        }
        if !line.contains("\"message\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let kind = v["type"].as_str().unwrap_or_default();
        if (kind != "user" && kind != "assistant") || v["message"].is_null() {
            continue;
        }
        if v["isSidechain"].as_bool().unwrap_or(false) {
            continue;
        }
        if kind == "user" && no_lo_escribio_el(&v, &mut tras_salida_local) {
            continue;
        }
        let cwd = v["cwd"].as_str().unwrap_or_default().to_owned();
        let content = &v["message"]["content"];
        let state = if kind == "assistant" {
            match content.as_array().and_then(|a| a.last()) {
                Some(b) if b["type"] == "tool_use" && b["name"] == "AskUserQuestion" => "pregunta",
                Some(b) if b["type"] == "text" => {
                    if acaba_en_pregunta(b["text"].as_str().unwrap_or_default()) {
                        "ofrece"
                    } else {
                        "lista"
                    }
                }
                _ => "a_medias",
            }
        } else {
            let has_tool_result = content
                .as_array()
                .map(|a| a.iter().any(|b| b["type"] == "tool_result"))
                .unwrap_or(false);
            if has_tool_result {
                "a_medias"
            } else {
                "tuya"
            }
        };
        return Some((cwd, state.to_owned()));
    }
    None
}

/// Un mensaje «user» que escribió Claude Code y no Munir: el resumen de una
/// compactación, los meta (el aviso de un comando local, el cuerpo de una
/// skill) y la salida de un comando local junto con su `<command-name>`. El
/// `<command-name>` de una skill no lleva salida detrás y sí cuenta como suyo:
/// es una sesión que arranca.
fn no_lo_escribio_el(v: &Value, tras_salida_local: &mut bool) -> bool {
    if v["isCompactSummary"].as_bool().unwrap_or(false) || v["isMeta"].as_bool().unwrap_or(false) {
        return true;
    }
    let content = &v["message"]["content"];
    let texto = content
        .as_str()
        .or_else(|| {
            content
                .as_array()
                .and_then(|a| a.iter().find(|b| b["type"] == "text"))
                .and_then(|b| b["text"].as_str())
        })
        .unwrap_or_default()
        .trim_start();
    if texto.starts_with("<local-command-stdout>") || texto.starts_with("<local-command-stderr>") {
        *tras_salida_local = true;
        return true;
    }
    texto.starts_with("<command-name>") && std::mem::take(tras_salida_local)
}

/// ¿Acaba en pregunta? Los adornos de markdown que suelen cerrar la frase
/// (`**¿Lo subo?**`) se quitan antes, que si no la escondían. Lo usan Claude y
/// Codex, para que los dos digan «ofrece» con la misma vara.
fn acaba_en_pregunta(text: &str) -> bool {
    text.trim_end().trim_end_matches(['*', '_', '`', ')', ' ']).ends_with('?')
}

/// Lo mismo que `last_message_state`, para un rollout de Codex, y con el mismo
/// vocabulario: la lista y el Capataz no tienen que saber de qué CLI es.
///
/// Codex deja escrito cada turno con tres eventos (visto en su disco con
/// 0.147, 0.154 y 0.155 el 2026-10-11): `task_started` al empezar,
/// `task_complete` al acabar, con su último mensaje en `last_agent_message`, y
/// `turn_aborted` cuando se le corta con Esc. Manda el ÚLTIMO de los tres.
///
/// Sin ninguno de ellos en la cola, vacío (= no se sabe). Pasa con un turno tan
/// largo que su `task_started` quedó por encima de lo leído, y entonces no se
/// adivina: «a medias» sería lo probable, pero el Capataz decide con esto.
pub(crate) fn codex_estado(lines: &[String]) -> String {
    for line in lines.iter().rev() {
        // El filtro barato antes de parsear; el que decide es el de abajo,
        // porque un mensaje que HABLE de `task_complete` también lo contiene.
        if !line.contains("\"event_msg\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if v["type"].as_str() != Some("event_msg") {
            continue;
        }
        let p = &v["payload"];
        let state = match p["type"].as_str() {
            Some("task_started") => "a_medias",
            Some("turn_aborted") => "tuya",
            Some("task_complete") => {
                if acaba_en_pregunta(p["last_agent_message"].as_str().unwrap_or_default()) {
                    "ofrece"
                } else {
                    "lista"
                }
            }
            _ => continue,
        };
        return state.to_owned();
    }
    String::new()
}

/// Lo último que contestó una sesión de Codex: el `last_agent_message` del
/// último `task_complete` de su rollout. Es el `last_reply` de Codex, y existe
/// por los enjambres, que traen a su chat lo que dice cada sesión al acabar:
/// sin esto de un Codex se veía que había terminado y su respuesta se quedaba
/// en su terminal.
///
/// Manda el último turno que ACABÓ. Uno a medias o cortado con Esc no deja
/// mensaje, así que no cambian lo que se devuelve; y si ese último turno acabó
/// sin decir nada, nada, en vez de bajar a buscar lo que dijo en el anterior.
pub(crate) fn codex_respuesta(lines: &[String]) -> Option<String> {
    for line in lines.iter().rev() {
        if !line.contains("\"task_complete\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        // Un mensaje que HABLE de `task_complete` también lo contiene.
        if v["type"].as_str() != Some("event_msg") || v["payload"]["type"].as_str() != Some("task_complete") {
            continue;
        }
        let texto = v["payload"]["last_agent_message"].as_str().unwrap_or_default().trim();
        return (!texto.is_empty()).then(|| texto.to_owned());
    }
    None
}

/// `last_reply`, para un panel de Codex del que se sabe su sesión. Con el mismo
/// recorte: lo que no cabe está entero en su terminal.
#[tauri::command(async)]
pub fn codex_last_reply(session_id: String, max_chars: Option<usize>) -> Option<String> {
    let lines = read_tail(&rollout_sabido(&session_id)?).ok()?;
    let texto = codex_respuesta(&lines)?;
    let max = max_chars.unwrap_or(4000);
    Some(if texto.chars().count() > max { texto.chars().take(max).collect::<String>() + "…" } else { texto })
}

/// Counts subagents from the transcript itself: every dispatch is a `tool_use`
/// named Task/Agent and every finish is the `tool_result` carrying its id, so
/// dispatched-minus-returned is exact. The old counter guessed from the screen
/// text, which counted the words rather than the work.
fn count_agents(lines: &[String], fresh: bool) -> (u32, u32) {
    let mut open: HashSet<String> = HashSet::new();
    let mut total: u32 = 0;
    for line in lines {
        if !line.contains("tool_use") && !line.contains("tool_result") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let Some(blocks) = v["message"]["content"].as_array() else {
            continue;
        };
        for b in blocks {
            match b["type"].as_str() {
                Some("tool_use") if matches!(b["name"].as_str(), Some("Task") | Some("Agent")) => {
                    if let Some(id) = b["id"].as_str() {
                        open.insert(id.to_owned());
                        total += 1;
                    }
                }
                Some("tool_result") => {
                    if let Some(id) = b["tool_use_id"].as_str() {
                        open.remove(id);
                    }
                }
                _ => {}
            }
        }
    }
    (if fresh { open.len() as u32 } else { 0 }, total)
}

/// Un agente que la sesión mandó a trabajar, para la lista que sale al pasar
/// el ratón por el robot de la cabecera.
///
/// Munir, 2026-10-10: no quería que Adeorq cerrase agentes por su cuenta, pero
/// sí «un mayor control de los agentes»: el robot decía CUÁNTOS había fuera y
/// nada de quién era cada uno ni qué estaba haciendo.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgenteDeSesion {
    /// Qué clase de agente pidió la sesión: «Explore», «general-purpose»…
    pub tipo: String,
    /// La descripción corta con que lo mandó.
    pub que: String,
    /// Cuándo salió y cuándo volvió, en ISO, tal como lo escribió el CLI.
    pub desde: String,
    pub hasta: Option<String>,
    /// Sigue fuera, trabajando.
    pub vivo: bool,
    /// Volvió con error.
    pub fallo: bool,
    /// Se lanzó en segundo plano: su resultado inmediato es solo el acuse de
    /// que salió, así que del historial no se puede saber si ya terminó.
    pub fondo: bool,
}

/// Cuántos se enseñan: los que siguen fuera caben siempre; de los que ya
/// volvieron, los últimos.
const TOPE_AGENTES: usize = 16;

/// Los mismos despliegues que cuenta `count_agents`, con nombre: cada `tool_use`
/// Task/Agent es una salida y el `tool_result` con su id, la vuelta. Los que
/// siguen fuera van primero; después, los que volvieron, el más reciente arriba.
fn agentes_de(lines: &[String], fresh: bool) -> Vec<AgenteDeSesion> {
    let mut todos: Vec<(String, AgenteDeSesion)> = Vec::new();
    for line in lines {
        if !line.contains("tool_use") && !line.contains("tool_result") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let Some(blocks) = v["message"]["content"].as_array() else {
            continue;
        };
        let hora = v["timestamp"].as_str().unwrap_or_default();
        for b in blocks {
            match b["type"].as_str() {
                Some("tool_use") if matches!(b["name"].as_str(), Some("Task") | Some("Agent")) => {
                    let Some(id) = b["id"].as_str() else { continue };
                    let input = &b["input"];
                    todos.push((
                        id.to_owned(),
                        AgenteDeSesion {
                            tipo: input["subagent_type"].as_str().unwrap_or("agente").to_owned(),
                            que: recortado(input["description"].as_str().unwrap_or_default(), 80),
                            desde: hora.to_owned(),
                            hasta: None,
                            vivo: fresh,
                            fallo: false,
                            fondo: input["run_in_background"].as_bool().unwrap_or(false),
                        },
                    ));
                }
                Some("tool_result") => {
                    let Some(id) = b["tool_use_id"].as_str() else { continue };
                    if let Some((_, a)) = todos.iter_mut().find(|(i, _)| i == id) {
                        a.hasta = Some(hora.to_owned());
                        a.vivo = false;
                        a.fallo = b["is_error"].as_bool().unwrap_or(false);
                    }
                }
                _ => {}
            }
        }
    }
    let (fuera, mut vueltos): (Vec<_>, Vec<_>) = todos.into_iter().map(|(_, a)| a).partition(|a| a.vivo);
    vueltos.reverse();
    vueltos.truncate(TOPE_AGENTES.saturating_sub(fuera.len().min(TOPE_AGENTES)));
    fuera.into_iter().chain(vueltos).collect()
}

/// Los agentes de la sesión de un panel, con qué hace cada uno. Se lee de la
/// cola del transcript, como el contador de la cabecera: no cuesta una llamada.
#[tauri::command(async)]
pub fn session_agents(cwd: String, session_id: Option<String>) -> Vec<AgenteDeSesion> {
    let Some(path) = transcript_de(&cwd, session_id.as_deref()) else {
        return Vec::new();
    };
    let Ok(lines) = read_tail(&path) else {
        return Vec::new();
    };
    let fresh = std::fs::metadata(&path)
        .and_then(|m| m.modified())
        .and_then(|t| t.elapsed().map_err(std::io::Error::other))
        .map(|age| age.as_secs() < AGENTS_STALE_S)
        .unwrap_or(false);
    agentes_de(&lines, fresh)
}

/// How full the context of a pane's session is. Reads the tail of the
/// transcript (the CLI records usage on every assistant message), so it costs
/// nothing and needs no API call. Falls back to the newest transcript of the
/// pane's folder when the session id is unknown (a fresh `claude`).
#[tauri::command]
pub async fn session_context(cwd: String, session_id: Option<String>) -> Option<ContextInfo> {
    let mut c = context_de(&transcript_de(&cwd, session_id.as_deref())?)?;
    c.viva = live_session_ids().contains(&c.session_id);
    Some(c)
}

/// El transcript de una conversación, la tenga la cuenta que la tenga.
///
/// Se busca por TODAS las carpetas de cuentas y no solo por `~/.claude` porque
/// un panel abierto con una segunda cuenta guarda ahí dentro: sin esto, ese
/// panel se quedaba sin contador de contexto, sin estado y sin última
/// respuesta, y no había forma de saber por qué.
///
/// Sin id (un `claude` recién abierto, cuya sesión todavía no tiene nombre) se
/// coge el transcript MÁS RECIENTE de esa carpeta de trabajo entre todas las
/// cuentas, que es lo que acaba de escribir el panel que pregunta.
pub(crate) fn transcript_de(cwd: &str, session_id: Option<&str>) -> Option<PathBuf> {
    let carpetas = raices_claude()
        .into_iter()
        .map(|(_, r)| r.join("projects").join(encode_claude(cwd)));
    match session_id.filter(|id| !id.is_empty()) {
        Some(id) => transcript_en(&carpetas.collect::<Vec<_>>(), id),
        None => carpetas
            .filter_map(|d| newest_transcript(&d))
            .max_by_key(|p| {
                std::fs::metadata(p)
                    .and_then(|m| m.modified())
                    .unwrap_or(SystemTime::UNIX_EPOCH)
            }),
    }
}

/// El id llega del front y va a una ruta: con barras, «..» o una ruta entera
/// (que `join` toma tal cual) se leía cualquier `.jsonl` del disco.
pub(crate) fn id_valido(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Cuántas conversaciones seguidas se siguen como mucho: una cadena que vuelve
/// sobre sí misma (o una muy larga) no deja colgado a quien pregunta.
const CONTINUA_SALTOS: usize = 8;
/// Lo que se lee del final de un transcript para ver si sigue en otro.
const CONTINUA_COLA: u64 = 64 * 1024;

/// El transcript de la conversación `id` entre `carpetas`, y si Claude Code la
/// siguió en otra, el de esa. Al reanudar una conversación muy larga, Claude
/// Code cierra el transcript viejo con
/// `{"type":"continued-in","continuedInSessionId":"<nueva>"}` y sigue
/// escribiendo en `<nueva>.jsonl`, pero el panel nació con `--resume <vieja>`.
/// Leída por el id del comando, la conversación se quedaba en el archivo viejo:
/// `compactarme` contaba 116 compactaciones de la vieja en vez de 3, esperaba
/// una más que nunca llegaba y no tecleaba el «seguir» (Orquio General,
/// 26-nov, dos veces seguidas). Por aquí pasa todo lo que lee la conversación
/// sabida de un panel: contexto, estado, última respuesta, compactaciones.
fn transcript_en(carpetas: &[PathBuf], id: &str) -> Option<PathBuf> {
    let buscar = |id: &str| {
        id_valido(id)
            .then(|| carpetas.iter().map(|d| d.join(format!("{id}.jsonl"))).find(|p| p.exists()))
            .flatten()
    };
    let mut path = buscar(id)?;
    let mut vistos = vec![path.clone()];
    for _ in 0..CONTINUA_SALTOS {
        let Some(siguiente) = continua_en(&path).and_then(|nuevo| buscar(&nuevo)) else {
            break;
        };
        if vistos.contains(&siguiente) {
            break;
        }
        vistos.push(siguiente.clone());
        path = siguiente;
    }
    Some(path)
}

/// Lo sabido de cada transcript: (tamaño, fecha) y en qué conversación sigue.
/// Esto se pregunta cada pocos segundos por cada panel, y un transcript que no
/// ha cambiado sigue (o no) donde seguía.
static CONTINUA: Mutex<Vec<(PathBuf, u64, Option<SystemTime>, Option<String>)>> = Mutex::new(Vec::new());
const CONTINUA_MAX: usize = 32;

/// La conversación en la que siguió la de `path`, mirando solo su último trozo
/// (un transcript viejo pasa de 2 GB). Dentro del texto de un mensaje las
/// comillas van escapadas, así que una línea citada no cuenta.
fn continua_en(path: &Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    let (size, mtime) = (meta.len(), meta.modified().ok());
    if let Ok(c) = CONTINUA.lock() {
        if let Some((.., sigue)) = c.iter().find(|(p, s, m, _)| p == path && *s == size && *m == mtime) {
            return sigue.clone();
        }
    }
    let sigue = continua_en_cola(path, size);
    if let Ok(mut c) = CONTINUA.lock() {
        c.retain(|(p, ..)| p != path);
        c.insert(0, (path.to_owned(), size, mtime, sigue.clone()));
        c.truncate(CONTINUA_MAX);
    }
    sigue
}

fn continua_en_cola(path: &Path, size: u64) -> Option<String> {
    const MARCA: &[u8] = br#"{"type":"continued-in""#;
    let mut f = std::fs::File::open(path).ok()?;
    let desde = size.saturating_sub(CONTINUA_COLA);
    f.seek(SeekFrom::Start(desde)).ok()?;
    let mut data = Vec::new();
    f.take(size - desde).read_to_end(&mut data).ok()?;
    let inicio = data.windows(MARCA.len()).rposition(|w| w == MARCA)?;
    let linea = data[inicio..].split(|&b| b == b'\n').next()?;
    let v: Value = serde_json::from_slice(linea).ok()?;
    v["continuedInSessionId"].as_str().filter(|s| id_valido(s)).map(str::to_owned)
}

/// Most recent transcript of a folder: the stand-in for a pane running a fresh
/// `claude`, whose session id nobody knows yet.
fn newest_transcript(dir: &Path) -> Option<PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("jsonl"))
        .max_by_key(|p| {
            std::fs::metadata(p)
                .and_then(|m| m.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH)
        })
}

/// The body of `session_context`, with the transcripts root passed in so tests
/// can point at a temp folder instead of racing over the USERPROFILE variable.
/// Solo para eso: en producción la carpeta la elige `transcript_de`, que sabe
/// de cuentas.
#[cfg(test)]
fn context_at(projects: &Path, cwd: &str, session_id: Option<String>) -> Option<ContextInfo> {
    let dir = projects.join(encode_claude(cwd));
    let path = match session_id {
        Some(id) if !id.is_empty() => {
            let p = dir.join(format!("{id}.jsonl"));
            p.exists().then_some(p)?
        }
        _ => newest_transcript(&dir)?,
    };
    context_de(&path)
}

/// Lo que se puede decir de un transcript ya localizado. Separado de la
/// búsqueda porque encontrarlo depende de la cuenta y leerlo no.
///
/// Un resultado enorme (una captura leída, 1,3 MB) deja la última línea de gasto
/// fuera de la cola de siempre, y sin ella la terminal pasaba por una recién
/// abierta hasta que el agente volvía a hablar: en el móvil se iban el Chat, el
/// historial y «Parar» (Munir, 2026-12-31). Mientras no salga gasto se mira más
/// atrás, con el techo de siempre; con él a la vista no se lee nada de más.
fn context_de(path: &Path) -> Option<ContextInfo> {
    let mut info = contexto_en(path, &read_tail(path).ok()?);
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let mut ventana = TAIL_BYTES;
    while info.as_ref().is_none_or(|i| i.used == 0) && ventana < size.min(TAIL_MAX) {
        ventana = (ventana * 4).min(TAIL_MAX);
        let Ok(lines) = leer_cola_desde(path, size, ventana) else {
            break;
        };
        info = contexto_en(path, &lines).or(info);
    }
    info
}

/// Lo que dicen de su sesión estas líneas del final de su transcript.
fn contexto_en(path: &Path, lines: &[String]) -> Option<ContextInfo> {
    // Who this transcript belongs to, named the way every other command names
    // it: the folder under ~/.claude/projects, and the file's own stem.
    let session_id = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let folder = path
        .parent()
        .and_then(|d| d.file_name())
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();

    let fresh = std::fs::metadata(path)
        .and_then(|m| m.modified())
        .and_then(|t| t.elapsed().map_err(std::io::Error::other))
        .map(|age| age.as_secs() < AGENTS_STALE_S)
        .unwrap_or(false);
    let (agents_live, agents_total) = count_agents(lines, fresh);
    // Same reading the session list uses, so a pane and its row never disagree.
    let state = last_message_state(lines)
        .map(|(_, s)| s)
        .unwrap_or_default();
    let title = titulo_de(lines);
    let sin_cuota = parada_por_cuota(lines);
    let goal = goal_pendiente(lines);
    // Compacting throws the whole conversation away and leaves a summary, so
    // the `usage` further back describes tokens that are no longer loaded. The
    // panel kept showing that old figure until the next turn wrote a new one:
    // right after a /compact it claimed 131k when 11k were actually in memory,
    // which is the moment the number matters most.
    //
    // The mark itself carries the answer (`postTokens`), and it is only used
    // when it appears BEFORE any usage line walking backwards, i.e. when
    // nothing has been said since.
    let mut tras_compactar: Option<u64> = None;
    for (i, line) in lines.iter().enumerate().rev() {
        if tras_compactar.is_none() && line.contains("\"compactMetadata\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                tras_compactar = v["compactMetadata"]["postTokens"]
                    .as_u64()
                    .filter(|n| *n > 0);
            }
        }
        if !line.contains("\"usage\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let usage = &v["message"]["usage"];
        if usage.is_null() {
            continue;
        }
        // A turn can hold several model calls ("iterations"); the top-level
        // figures add them all up, which is not the context, it is the sum of
        // several. The context is what the LAST call carried.
        let iter = usage["iterations"].as_array().and_then(|a| a.last());
        let source = iter.unwrap_or(usage);
        let used = source["input_tokens"].as_u64().unwrap_or(0)
            + source["cache_read_input_tokens"].as_u64().unwrap_or(0)
            + source["cache_creation_input_tokens"].as_u64().unwrap_or(0);
        if used == 0 {
            continue;
        }
        // The 1M variants do not always carry the [1m] tag in `model`, so let
        // the number decide: over 200k it can only be the big window.
        let model = v["message"]["model"].as_str().unwrap_or_default();
        let mut window = context_window(model);
        // Y si el gasto REAL de esta línea ya pasó de la ventana que dice la
        // tabla, la ventana buena es la grande: es la salvaguarda de antes y se
        // queda puesta por si sale un modelo nuevo antes que su fila. Se mira
        // contra el gasto real y no contra el de después de compactar, que es
        // justo el que no dice nada del tamaño de la ventana.
        if used > window {
            window = 1_000_000;
        }
        let used = tras_compactar.unwrap_or(used);
        return Some(ContextInfo {
            model: pretty_model(model),
            used,
            window,
            percent: ((used as f64 / window as f64) * 100.0).min(100.0) as u8,
            agents_live,
            agents_total,
            session_id,
            folder,
            state,
            title,
            viva: false,
            sin_cuota,
            ultima_llamada_ms: inicio_de_llamada(lines, i, &v),
            goal,
            cache_hora: cache_de_una_hora(lines, i),
        });
    }
    // Compacted so recently that the tail we read holds no usage line at all:
    // the mark alone still knows what is loaded, and a meter is better than
    // nothing exactly here, on the session that just lost its history.
    if let Some(used) = tras_compactar {
        // Sin línea de gasto no se sabe el modelo: la ventana de lo que no está
        // en la tabla, que no adelanta ninguna raya.
        let window = context_window("");
        return Some(ContextInfo {
            model: String::new(),
            used,
            window,
            percent: ((used as f64 / window as f64) * 100.0).min(100.0) as u8,
            agents_live,
            agents_total,
            session_id,
            folder,
            state,
            title,
            viva: false,
            sin_cuota,
            // Sin línea de gasto no se sabe cuándo fue la llamada.
            ultima_llamada_ms: 0,
            goal,
            cache_hora: false,
        });
    }
    // A session with no usage line yet (just started) can still have workers.
    (agents_total > 0).then(|| ContextInfo {
        model: String::new(),
        used: 0,
        window: 0,
        percent: 0,
        agents_live,
        agents_total,
        session_id,
        folder,
        state,
        title,
        viva: false,
        sin_cuota,
        ultima_llamada_ms: 0,
        goal,
        cache_hora: false,
    })
}

/// La conversación de la dueña de una copia aparte ya aceptada o tirada, mudada
/// de la carpeta de su árbol (`desde`) a la tuya (`hasta`), en la misma cuenta:
/// Claude Code guarda por carpeta, y la terminal renace en la tuya
/// (`traerSuConversacion` en `lib/lanzar.ts`). Con su CLI vivo NO se toca: Node la
/// abre con `FILE_SHARE_DELETE`, así que Windows sí deja moverla, y su siguiente
/// escritura la volvería a crear en el árbol, partida en dos. Vivo es: el panel
/// que nace aún tiene PTY (sacarla a otra ventana la vuelve a montar), otra
/// terminal de Adeorq la lleva en su orden (una recogida tras reiniciar, la de
/// Ctrl+Z) o el registro de sesiones vivas de Claude Code la tiene. `true` si la
/// mudó; `false` si no había nada que mudar, ya estaba en la tuya o está viva.
#[tauri::command(async)]
pub fn conversacion_a_tu_carpeta(app: tauri::AppHandle, desde: String, hasta: String, sesion: String, panel: Option<u32>) -> Result<bool, String> {
    // La que se acaba de matar (Reanimar) sigue en el mapa hasta que su hilo ve el
    // fin: con el proceso ya muerto, no cuenta.
    let la_lleva = |f: &crate::pty::Ficha| {
        f.pid.is_none_or(pid_alive) && f.command.as_deref().and_then(crate::rastros::sesion_del_comando).as_deref() == Some(sesion.as_str())
    };
    if panel.is_some_and(|id| crate::pty::existe(&app, id)) || crate::pty::fichas(&app).iter().any(la_lleva) || live_session_ids().contains(&sesion) {
        return Ok(false);
    }
    conversacion_a_tu_carpeta_en(&raices_claude(), &desde, &hasta, &sesion)
}

/// Las carpetas de `projects` de la copia en la que está `desde` (la de su raíz y
/// las de dentro), para buscar ahí su conversación por id si no está en la de
/// `desde`: corrió en otra subcarpeta de la copia. La de otra copia no entra.
fn carpetas_de_su_copia(projects: &Path, desde: &str) -> Vec<PathBuf> {
    let tramos: Vec<&str> = desde.split(['\\', '/']).collect();
    let Some(i) = tramos.windows(3).position(|w| w[0].eq_ignore_ascii_case(".adeorq") && w[1].eq_ignore_ascii_case("espejo") && !w[2].is_empty()) else {
        return Vec::new();
    };
    let raiz = encode_claude(&tramos[..i + 3].join("\\"));
    leer_dirs(projects)
        .into_iter()
        .filter(|d| d.file_name().map(|n| n.to_string_lossy().into_owned()).is_some_and(|n| n == raiz || n.starts_with(&format!("{raiz}-"))))
        .collect()
}

fn conversacion_a_tu_carpeta_en(raices: &[(String, PathBuf)], desde: &str, hasta: &str, sesion: &str) -> Result<bool, String> {
    // Viene de la ventana y acaba en un nombre de fichero: un id y nada más.
    if sesion.is_empty() || sesion.len() > 64 || !sesion.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("«{sesion}» no es un id de conversación"));
    }
    let fichero = format!("{sesion}.jsonl");
    for (_, raiz) in raices {
        let projects = raiz.join("projects");
        let esperado = projects.join(encode_claude(desde)).join(&fichero);
        let Some(origen) = std::iter::once(esperado).chain(carpetas_de_su_copia(&projects, desde).into_iter().map(|d| d.join(&fichero))).find(|p| p.is_file()) else {
            continue;
        };
        if raiz.join("projects").join(encode_claude(hasta)).join(format!("{sesion}.jsonl")).exists() {
            return Ok(false);
        }
        return crate::mcp::relevo_cuota::mudar(&origen, raiz, hasta, sesion).map(|_| true);
    }
    Ok(false)
}

/// Whether a session left a transcript on disk. Restoring panes after a
/// restart needs it: `--resume` on a session that never got a message fails
/// with "No conversation found", so those are reopened as fresh instead.
#[tauri::command]
pub async fn transcript_exists(cwd: String, session_id: String) -> bool {
    transcript_de(&cwd, Some(&session_id)).is_some()
}

/// The agent's last written answer, straight from the transcript. The canvas
/// uses it to hand one agent's result to the next: the terminal's own screen
/// text is full of escape codes and boxes, the transcript is clean prose.
#[tauri::command]
pub async fn last_reply(
    cwd: String,
    session_id: Option<String>,
    max_chars: Option<usize>,
) -> Option<String> {
    ultima_respuesta_de(&transcript_de(&cwd, session_id.as_deref())?, max_chars)
}

/// El cuerpo de `last_reply`, con el transcript ya localizado.
fn ultima_respuesta_de(path: &Path, max_chars: Option<usize>) -> Option<String> {
    let lines = read_tail(path).ok()?;
    for line in lines.iter().rev() {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if v["type"] != "assistant" || v["isSidechain"].as_bool().unwrap_or(false) {
            continue;
        }
        // Join every text block of that message: the CLI splits long answers.
        let text = v["message"]["content"]
            .as_array()?
            .iter()
            .filter(|b| b["type"] == "text")
            .filter_map(|b| b["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n")
            .trim()
            .to_owned();
        if text.is_empty() {
            continue;
        }
        let max = max_chars.unwrap_or(4000);
        return Some(if text.chars().count() > max {
            text.chars().take(max).collect::<String>() + "…"
        } else {
            text
        });
    }
    None
}

fn es_cero(n: &u64) -> bool {
    *n == 0
}

/// Un turno de la conversación, ya limpio para pintarlo como chat.
#[derive(Clone, Default, Serialize)]
pub struct Turno {
    /// "tu" o "agente". No "user"/"assistant": esto se pinta, no se manda a
    /// ninguna API, y el que lee la pantalla no es un modelo.
    pub rol: String,
    pub texto: String,
    /// Tal como lo escribió el CLI (ISO). Se formatea en el front, que es quien
    /// sabe en qué idioma está la app.
    pub hora: String,
    /// Cuándo acabó, si el turno son varias líneas: la hora de la última.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub fin: String,
    /// En qué byte del transcript empieza: lo que distingue a un turno de otro y
    /// por dónde se piden los de antes. 0 si no se sabe (Gemini).
    #[serde(skip_serializing_if = "es_cero")]
    pub pos: u64,
    /// Las herramientas que usó en ese turno, por su nombre. Un chat que
    /// esconde que el agente ha estado escribiendo archivos miente sobre lo que
    /// ha pasado; pero el volcado de cada llamada no es conversación, así que
    /// aquí solo van los nombres y el front decide cómo resumirlos.
    pub herramientas: Vec<String>,
    /// Los mismos usos con lo que hizo cada uno, solo los últimos `TOPE_PASOS`
    /// del turno. Munir, 2026-10-09, desde el móvil: el chat no decía qué
    /// estaba pasando, y «Bash ×11» no lo cuenta; «Publicar la versión» sí.
    pub pasos: Vec<Paso>,
}

/// Un uso de algo dentro de un turno, como lo clasifica `clasificar_uso`.
#[derive(Clone, Serialize)]
pub struct Paso {
    pub clase: String,
    pub nombre: String,
    pub detalle: String,
}

/// Cuántos pasos se guardan por turno. Un turno de una sesión de verdad lleva
/// cientos, y viajan al móvil en cada vuelta: con los últimos se ve por dónde va.
const TOPE_PASOS: usize = 30;

fn pasos_del_contenido(content: &Value) -> Vec<Paso> {
    content
        .as_array()
        .map(|bloques| {
            bloques
                .iter()
                .filter(|b| b["type"] == "tool_use")
                .filter_map(|b| {
                    let (clase, nombre, detalle) = clasificar_uso(b["name"].as_str()?, &b["input"]);
                    Some(Paso { clase, nombre, detalle })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Lo que el CLI se dice a sí mismo y no es conversación de nadie.
///
/// El transcript mezcla los turnos de verdad con la fontanería: los comandos
/// con barra, los recordatorios que el propio Claude Code inyecta y los avisos
/// del arnés. Pintarlos como si Munir los hubiera escrito sería enseñar una
/// conversación que nunca ocurrió.
pub(crate) fn es_fontaneria(t: &str) -> bool {
    let s = t.trim_start();
    s.starts_with("<command-name>")
        || s.starts_with("<local-command-")
        || s.starts_with("<system-reminder>")
        || s.starts_with("<command-message>")
        || s.starts_with("Caveat: The messages below were generated")
}

/// El texto de un `message.content`, que viene de dos formas según el turno:
/// una cadena pelada (lo que escribes tú) o una lista de bloques (lo que
/// escribe el agente, que parte las respuestas largas).
pub(crate) fn texto_del_contenido(content: &Value) -> String {
    if let Some(s) = content.as_str() {
        return s.trim().to_owned();
    }
    content
        .as_array()
        .map(|bloques| {
            bloques
                .iter()
                .filter(|b| b["type"] == "text")
                .filter_map(|b| b["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n")
                .trim()
                .to_owned()
        })
        .unwrap_or_default()
}

/// Lo que llega como un mensaje y no lo escribió nadie, por cómo empieza: el fin
/// de una tarea de fondo, lo que manda otro agente, la marca de un Esc y los
/// avisos que teclea Adeorq. Claude Code dice de quién es cada uno en `origin`;
/// esto es para los de antes de que lo dijera y para los de Adeorq, que entran
/// por el teclado como los tuyos.
const LLEGA_SOLO: [&str; 6] = ["<task-notification", "<agent-message", "<cross-session-message", "<teammate-message", "[Request interrupted by user", "[adeorq]"];

/// Lo que escribió la persona en esa línea del transcript, para pintarlo; `None`
/// si la línea es de otra cosa.
///
/// Con el agente a media faena, Claude Code no apunta el mensaje como `user`: lo
/// deja como un adjunto `queued_command` en el sitio en que el agente lo leyó.
/// Munir, 2027-01-01, desde el móvil: «no entiendo porque he escrito una cosa en
/// adeorq movil antes y a desaparecido». Por esa misma cola entran los avisos,
/// que son nueve de cada diez.
pub(crate) fn lo_tuyo(v: &Value) -> Option<String> {
    let si = |x: &Value| x.as_bool().unwrap_or(false);
    // Un subagente tiene su propia conversación. El resumen de una compactación y
    // el cuerpo de una skill van como mensajes tuyos, y los inyecta el CLI.
    if si(&v["isSidechain"]) || si(&v["isMeta"]) || si(&v["isCompactSummary"]) {
        return None;
    }
    let (contenido, origen) = match v["type"].as_str()? {
        "user" => (&v["message"]["content"], &v["origin"]),
        "attachment" if v["attachment"]["type"] == "queued_command" && !si(&v["attachment"]["isMeta"]) => {
            (&v["attachment"]["prompt"], &v["attachment"]["origin"])
        }
        _ => return None,
    };
    if origen["kind"].as_str().is_some_and(|k| k != "human") {
        return None;
    }
    let texto = sin_envoltorio(&texto_del_contenido(contenido));
    let sobra = texto.is_empty() || es_fontaneria(&texto) || LLEGA_SOLO.iter().any(|x| texto.starts_with(x));
    (!sobra).then_some(texto)
}

/// Sin las etiquetas `<pasted_content id="…">` y `</pasted_content id="…">` en que
/// Claude Code envuelve lo pegado: lo largo que mandas desde el móvil va así.
fn sin_envoltorio(texto: &str) -> String {
    let mut out = String::with_capacity(texto.len());
    let mut resto = texto;
    while let Some(i) = resto.find("pasted_content") {
        let antes = &resto[..i];
        let etiqueta = antes.strip_suffix("</").or_else(|| antes.strip_suffix('<'));
        let fin = resto[i..].find(['>', '\n']).map(|f| i + f).filter(|&f| resto[f..].starts_with('>'));
        match (etiqueta, fin) {
            (Some(limpio), Some(fin)) => {
                out.push_str(limpio);
                resto = &resto[fin + 1..];
            }
            _ => {
                let sigue = i + "pasted_content".len();
                out.push_str(&resto[..sigue]);
                resto = &resto[sigue..];
            }
        }
    }
    out.push_str(resto);
    out.trim().to_owned()
}

fn herramientas_del_contenido(content: &Value) -> Vec<String> {
    content
        .as_array()
        .map(|bloques| {
            bloques
                .iter()
                .filter(|b| b["type"] == "tool_use")
                .filter_map(|b| b["name"].as_str())
                .map(|s| s.to_owned())
                .collect()
        })
        .unwrap_or_default()
}

/// Una línea de un transcript y en qué byte empieza.
pub(crate) struct Linea {
    pub en: u64,
    pub texto: String,
}

/// Si esa línea no la escribió la persona pero pone al agente a trabajar: el fin de
/// una tarea de fondo, otro agente, un aviso de Adeorq, un Esc. Lo que el agente
/// contesta a cada una es otra respuesta: pegadas en la misma burbuja salían 211
/// mensajes de 50 minutos, 18 pantallas de móvil (Munir, 2027-01-01: «el historial
/// de la terminal en móvil sigue un poco roto»). Lo que llega con el agente a media
/// faena (`queued_command`) lo lee dentro del mismo turno, y no corta.
fn despierta(v: &Value) -> bool {
    let si = |x: &Value| x.as_bool().unwrap_or(false);
    if v["type"] != "user" || si(&v["isSidechain"]) || si(&v["isCompactSummary"]) {
        return false;
    }
    let c = &v["message"]["content"];
    if c.as_array().is_some_and(|b| b.iter().any(|x| x["type"] == "tool_result")) {
        return false;
    }
    if v["origin"]["kind"].as_str().is_some_and(|k| k != "human") {
        return true;
    }
    let texto = sin_envoltorio(&texto_del_contenido(c));
    !si(&v["isMeta"]) && LLEGA_SOLO.iter().any(|x| texto.starts_with(x))
}

/// Los turnos de una conversación según se leen sus líneas, en orden. Se guarda
/// entre lecturas: una conversación se sigue por lo que CRECE, y un turno que el
/// agente sigue escribiendo se junta con el que ya estaba.
#[derive(Clone, Default)]
struct Turnos {
    lista: Vec<Turno>,
    /// Lo último fue algo que lo despertó: lo siguiente que diga es otro turno.
    corta: bool,
}

impl Turnos {
    /// Los últimos `max`, que son los que interesan al abrir una conversación.
    fn dejar(&mut self, max: usize) {
        self.lista.drain(..self.lista.len().saturating_sub(max));
    }

    fn sumar<'a>(&mut self, lineas: impl Iterator<Item = &'a Linea>) {
        for l in lineas {
            self.una(l.en, &l.texto);
        }
    }

    fn una(&mut self, pos: u64, linea: &str) {
        let Ok(v) = serde_json::from_str::<Value>(linea) else {
            return;
        };
        let hora = v["timestamp"].as_str().unwrap_or_default().to_owned();
        if v["type"] != "assistant" {
            if let Some(texto) = lo_tuyo(&v) {
                self.corta = false;
                juntar_turno(&mut self.lista, Turno { rol: "tu".into(), texto, hora, pos, ..Default::default() });
            } else if despierta(&v) {
                self.corta = true;
            }
            return;
        }
        // Los subagentes tienen su propia conversación paralela. Mezclarla con
        // la principal es lo que convierte un chat en un revoltijo.
        if v["isSidechain"].as_bool().unwrap_or(false) || v["isMeta"].as_bool().unwrap_or(false) {
            return;
        }
        let content = &v["message"]["content"];
        let texto = texto_del_contenido(content);
        let herramientas = herramientas_del_contenido(content);
        let pasos = pasos_del_contenido(content);
        if (texto.is_empty() && herramientas.is_empty()) || es_fontaneria(&texto) {
            return;
        }
        let t = Turno { rol: "agente".into(), texto, hora, herramientas, pasos, pos, ..Default::default() };
        if std::mem::take(&mut self.corta) {
            self.lista.push(t);
        } else {
            juntar_turno(&mut self.lista, t);
        }
    }
}

/// Los turnos de unas líneas sueltas, para probar qué se ve en el modo chat.
#[cfg(test)]
pub fn turnos_de(lineas: &[String], max: usize) -> Vec<Turno> {
    let mut t = Turnos::default();
    lineas.iter().for_each(|l| t.una(0, l));
    t.dejar(max);
    t.lista
}

/// Añade un turno a `out`, o lo junta con el último si los dos son del agente.
///
/// El CLI parte una respuesta larga en varios mensajes seguidos, y cada llamada
/// a una herramienta abre otro. Pintados por separado saldrían veinte burbujas
/// de la misma frase, así que los seguidos del agente se juntan en uno. Los
/// tuyos no: dos seguidos son dos cosas que mandaste, y pegados el móvil no
/// reconocía ninguno de los dos. Lo usan los transcripts de Claude (`Turnos`) y los de Gemini
/// (`gemini_turnos_de`).
fn juntar_turno(out: &mut Vec<Turno>, mut t: Turno) {
    match out.last_mut() {
        Some(ult) if ult.rol == t.rol && t.rol != "tu" => {
            if !t.texto.is_empty() {
                if !ult.texto.is_empty() {
                    ult.texto.push_str("\n\n");
                }
                ult.texto.push_str(&t.texto);
            }
            ult.fin = t.hora;
            ult.herramientas.append(&mut t.herramientas);
            ult.pasos.append(&mut t.pasos);
            if ult.pasos.len() > TOPE_PASOS {
                ult.pasos.drain(..ult.pasos.len() - TOPE_PASOS);
            }
        }
        _ => {
            if t.pasos.len() > TOPE_PASOS {
                t.pasos.drain(..t.pasos.len() - TOPE_PASOS);
            }
            out.push(t);
        }
    }
}

/* ── La conversación entera, no la de la cola ─────────────────────────────
   Munir, 2026-10-08, desde el móvil: «no veo casi el historial del chat». La
   cola de mega y medio de `read_tail` vale para títulos y estado, pero en una
   sesión de verdad casi todo son resultados de herramientas: medido ese día en
   sus diez transcripts más recientes, en mega y medio cabían de 1 a 11 turnos
   (de 0 a 5 mensajes suyos), y el de esta sesión, de 404 MB, daba 9. Así que la
   conversación se lee hacia atrás, a trozos cada vez mayores, hasta tener los
   turnos pedidos o llegar a `TOPE_HACIA_ATRAS`; y luego solo lo que crece. */

/// Hasta dónde se lee hacia atrás buscando turnos en un transcript de Gemini. Lo
/// que se pague aquí se paga UNA vez por conversación abierta: las vueltas
/// siguientes leen solo lo nuevo.
const TOPE_CONVERSACION: u64 = 32_000_000;
/// Y en uno de Claude Code, que se lee con `hacia_atras`. Eran los mismos 32 MB, y
/// en una sesión que mira capturas los últimos veinte mensajes de Munir empezaban
/// 89 MB antes del final (2027-01-01, un transcript de 504 MB).
const TOPE_HACIA_ATRAS: u64 = 200_000_000;
/// Lo que se trae a la memoria de una vez.
const BLOQUE: u64 = 8_000_000;

/// Lo leído de la conversación de un transcript: los bytes `desde..hasta` y
/// sus turnos. `hasta` cae siempre justo detrás de un salto de línea.
struct Leida {
    path: PathBuf,
    max: usize,
    hasta: u64,
    turnos: Turnos,
}
static CONVERSACIONES: Mutex<Vec<Leida>> = Mutex::new(Vec::new());
const CONVERSACIONES_MAX: usize = 4;

/// Las líneas ENTERAS de `desde..hasta`, y dónde acaba la última. Una línea a
/// medio escribir al final no se cuenta: se lee entera la vuelta siguiente.
/// Con `partida`, la primera se tira porque el corte cae a mitad de ella.
pub(crate) fn lineas_entre(path: &Path, desde: u64, hasta: u64, partida: bool) -> std::io::Result<(Vec<Linea>, u64)> {
    let mut f = std::fs::File::open(path)?;
    f.seek(SeekFrom::Start(desde))?;
    let mut data = Vec::with_capacity((hasta - desde) as usize);
    f.take(hasta - desde).read_to_end(&mut data)?;
    let Some(ultimo) = data.iter().rposition(|&b| b == b'\n') else {
        return Ok((Vec::new(), desde));
    };
    data.truncate(ultimo + 1);
    let mut empieza = 0;
    if partida {
        empieza = data.iter().position(|&b| b == b'\n').map_or(data.len(), |c| c + 1);
    }
    if empieza > ultimo {
        return Ok((Vec::new(), desde + ultimo as u64 + 1));
    }
    let lineas = en_su_sitio(&data[empieza..ultimo], desde + empieza as u64)
        .map(|(en, l)| Linea { en, texto: String::from_utf8_lossy(l).into_owned() })
        .collect();
    Ok((lineas, desde + ultimo as u64 + 1))
}

/// Las líneas de `data` y el byte en que empieza cada una, si `data` empieza en `base`.
fn en_su_sitio(data: &[u8], base: u64) -> impl Iterator<Item = (u64, &[u8])> {
    data.split(|&b| b == b'\n').scan(base, |en, l| {
        let aqui = *en;
        *en += l.len() as u64 + 1;
        Some((aqui, l))
    })
}

/// La línea, si puede llevar algo de la conversación, mirando poco. Casi todo lo
/// que pesa un transcript son resultados de herramientas (capturas), que aquí no
/// se pintan: una línea así de gorda se descarta por cómo empieza, sin leerla.
/// Dentro de un texto las comillas van escapadas, así que uno que HABLE de
/// `tool_result` no se confunde. Con esto, de 200 MB quedan en la memoria de 12 a
/// 61 (medido en sus ocho transcripts más grandes).
fn puede_ser_conversacion(linea: &[u8]) -> Option<String> {
    const GORDA: usize = 64_000;
    if linea.len() >= GORDA && String::from_utf8_lossy(&linea[..4096]).contains("\"type\":\"tool_result\"") {
        return None;
    }
    let linea = String::from_utf8_lossy(linea);
    ["\"user\"", "\"assistant\"", "\"queued_command\""].iter().any(|x| linea.contains(x)).then(|| linea.into_owned())
}

/// Lo leído por `hacia_atras`: dónde empieza la primera línea y dónde acaba la última.
pub(crate) struct Tramo {
    pub desde: u64,
    pub hasta: u64,
}

/// Las líneas de un transcript que pueden ser conversación, en orden, de `size` hacia
/// atrás: el final del archivo, o donde empieza lo que ya se tiene para leer lo de
/// antes. Se lee a bloques, y cada vez más lejos hasta que `basta` diga que sí, se
/// acabe el archivo o se llegue a `tope`. `basta` recibe todo lo leído hasta ahí,
/// también la última vez.
pub(crate) fn hacia_atras(path: &Path, size: u64, tope: u64, mut basta: impl FnMut(&[Linea]) -> bool) -> std::io::Result<Tramo> {
    let mut f = std::fs::File::open(path)?;
    let mut lineas: Vec<Linea> = Vec::new();
    // El final de una línea que empieza más atrás de lo leído.
    let mut sobra: Vec<u8> = Vec::new();
    let mut hasta = None;
    let mut desde = size;
    let mut lejos = TAIL_BYTES.min(tope);
    loop {
        while desde > 0 && size - desde < lejos {
            let n = BLOQUE.min(desde).min(lejos - (size - desde));
            desde -= n;
            f.seek(SeekFrom::Start(desde))?;
            let mut data = Vec::with_capacity(n as usize + sobra.len());
            (&mut f).take(n).read_to_end(&mut data)?;
            data.append(&mut sobra);
            // Una línea a medio escribir al final no se cuenta: se lee entera luego.
            if hasta.is_none() {
                let Some(ultimo) = data.iter().rposition(|&b| b == b'\n') else {
                    sobra = data;
                    continue;
                };
                hasta = Some(desde + ultimo as u64 + 1);
                data.truncate(ultimo + 1);
            }
            let empieza = match data.iter().position(|&b| b == b'\n') {
                _ if desde == 0 => 0,
                Some(salto) => salto + 1,
                None => data.len(),
            };
            let nuevas = en_su_sitio(&data[empieza..], desde + empieza as u64)
                .filter_map(|(en, l)| puede_ser_conversacion(l).map(|texto| Linea { en, texto }));
            lineas.splice(0..0, nuevas.collect::<Vec<_>>());
            data.truncate(empieza);
            sobra = data;
        }
        if basta(&lineas) || desde == 0 || lejos >= tope {
            return Ok(Tramo { desde: desde + sobra.len() as u64, hasta: hasta.unwrap_or(desde) });
        }
        lejos = (lejos * 4).min(tope);
    }
}

fn conversacion_de(path: &Path, max: usize) -> std::io::Result<Vec<Turno>> {
    let size = std::fs::metadata(path)?.len();
    let mut leidas = CONVERSACIONES.lock().unwrap_or_else(|e| e.into_inner());

    // Ya leída y solo ha crecido: se suma lo nuevo.
    if let Some(i) = leidas.iter().position(|l| l.path == path && l.max == max && l.hasta <= size) {
        let mut l = leidas.remove(i);
        if l.hasta < size {
            let (lineas, hasta) = lineas_entre(path, l.hasta, size, false)?;
            l.turnos.sumar(lineas.iter());
            l.hasta = hasta;
            l.turnos.dejar(max);
        }
        let turnos = l.turnos.lista.clone();
        leidas.insert(0, l);
        return Ok(turnos);
    }

    let (turnos, Tramo { hasta, .. }) = turnos_hasta(path, size, TOPE_HACIA_ATRAS, max)?;
    let lista = turnos.lista.clone();
    leidas.retain(|l| l.path != path || l.max != max);
    leidas.insert(0, Leida { path: path.to_owned(), max, hasta, turnos });
    leidas.truncate(CONVERSACIONES_MAX);
    Ok(lista)
}

/// Los últimos `max` turnos de antes de `size`. En el tramo, `desde` es por dónde se
/// piden los de antes de esos: 0 si no hay más.
fn turnos_hasta(path: &Path, size: u64, tope: u64, max: usize) -> std::io::Result<(Turnos, Tramo)> {
    let mut turnos = Turnos::default();
    let mut tramo = hacia_atras(path, size, tope, |lineas| {
        turnos = Turnos::default();
        turnos.sumar(lineas.iter());
        // Uno de más: el primero puede estar cortado por donde se empezó a leer.
        turnos.lista.len() > max
    })?;
    // Y si se llegó al tope sin reunirlos, el primero también se deja para la tanda que
    // viene: enseñado aquí, una respuesta larga salía partida en dos burbujas. Si no hay
    // otro, se busca más lejos dónde empieza: en una conversación de verdad hay 120 MB
    // seguidos de capturas entre dos mensajes.
    if tramo.desde > 0 {
        if turnos.lista.len() < 2 {
            return turnos_hasta(path, size, tope.saturating_mul(4), max);
        }
        turnos.lista.remove(0);
    }
    if turnos.lista.len() > max || tramo.desde > 0 {
        turnos.dejar(max);
        tramo.desde = turnos.lista[0].pos;
    }
    Ok((turnos, tramo))
}

/// Hasta dónde se busca cada tanda de lo de antes.
pub(crate) const TOPE_LO_DE_ANTES: u64 = 120_000_000;

/// Lo de antes de un turno que ya se tiene (`pos`), para subir por la conversación
/// sin que se acabe: los `max` de delante y por dónde se sigue pidiendo (0, no hay más).
pub fn session_messages_antes(cwd: &str, sesion: &str, pos: u64, max: usize) -> Result<(Vec<Turno>, u64), String> {
    let path = id_valido(sesion).then(|| transcript_de(cwd, Some(sesion))).flatten().ok_or("esa conversación no está en el disco")?;
    conversacion_antes(&path, pos, max).map_err(|e| e.to_string())
}

fn conversacion_antes(path: &Path, pos: u64, max: usize) -> std::io::Result<(Vec<Turno>, u64)> {
    let pos = pos.min(std::fs::metadata(path)?.len());
    turnos_hasta(path, pos, TOPE_LO_DE_ANTES, max).map(|(turnos, tramo)| (turnos.lista, tramo.desde))
}

/// La conversación de una sesión, lista para pintarla sin pasar por la consola.
///
/// Es el motor del modo chat: la misma sesión que en la Cabina sale como una
/// terminal con sus códigos de escape, aquí sale como lo que de verdad es, una
/// conversación. No cuesta ni un token: ya está escrita en el disco.
///
/// Síncrono y `(async)`: la primera lectura de una conversación larga puede ir
/// a buscar decenas de megas hacia atrás, y eso no se hace en un hilo de Tokio.
#[tauri::command(async)]
pub fn session_messages(
    cwd: String,
    session_id: Option<String>,
    max: Option<usize>,
) -> Result<Vec<Turno>, String> {
    // El id viaja en una ruta, así que no se acepta a ojo: sin esto,
    // «../../algo» leería cualquier archivo del disco.
    if let Some(id) = session_id.as_deref().filter(|i| !i.is_empty()) {
        if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err("id de sesión no válido".into());
        }
    }
    let max = max.unwrap_or(60);
    if let Some(path) = transcript_de(&cwd, session_id.as_deref()) {
        return conversacion_de(&path, max).map_err(|e| e.to_string());
    }
    // Una de Gemini no vive en las carpetas de Claude: se busca por su id
    // (`gemini_transcript`). Sin id no se adivina, que «la más reciente de esta
    // carpeta» ya es la de Claude.
    if let Some(path) = session_id.as_deref().filter(|i| !i.is_empty()).and_then(gemini_transcript) {
        return conversacion_gemini(&path, max).map_err(|e| e.to_string());
    }
    Err(if session_id.is_some() {
        "esa conversación no está en el disco"
    } else {
        "ese proyecto no tiene conversaciones"
    }
    .into())
}

/// Las conversaciones de Gemini leídas hace poco, mientras su fichero no cambie
/// de tamaño ni de fecha: el Chat pregunta cada tres segundos (el motivo de
/// `COLAS`).
type LeidaGemini = (PathBuf, u64, u64, usize, Vec<Turno>);
static CONVERSACIONES_GEMINI: Mutex<Vec<LeidaGemini>> = Mutex::new(Vec::new());

/// La conversación de un transcript de Gemini, leída hacia atrás a trozos cada
/// vez mayores hasta tener `max` turnos, como `conversacion_de`. Sin su lectura
/// de lo que crece: un registro de Gemini puede sustituir o deshacer mensajes
/// de antes (`gemini_mensajes`), así que lo nuevo no se suma a lo leído, se
/// vuelve a leer.
fn conversacion_gemini(path: &Path, max: usize) -> std::io::Result<Vec<Turno>> {
    let meta = std::fs::metadata(path)?;
    let size = meta.len();
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut leidas = CONVERSACIONES_GEMINI.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((.., turnos)) = leidas
        .iter()
        .find(|(p, s, m, n, _)| p == path && *s == size && *m == mtime && *n == max)
    {
        return Ok(turnos.clone());
    }
    let mut trozo = TAIL_BYTES;
    let turnos = loop {
        let desde = size.saturating_sub(trozo);
        let (lineas, _) = lineas_entre(path, desde, size, desde > 0)?;
        let turnos = gemini_turnos_de(&lineas.into_iter().map(|l| l.texto).collect::<Vec<_>>(), max);
        if turnos.len() >= max || desde == 0 || trozo >= TOPE_CONVERSACION {
            break turnos;
        }
        trozo = (trozo * 4).min(TOPE_CONVERSACION);
    };
    leidas.retain(|(p, _, _, n, _)| p != path || *n != max);
    leidas.insert(0, (path.to_owned(), size, mtime, max, turnos.clone()));
    leidas.truncate(CONVERSACIONES_MAX);
    Ok(turnos)
}

/* ── La actividad de una sesión: lo que pasa por detrás de la terminal ────
   Munir lo pidió el 2026-08-17: «una pestaña a la derecha que te diga cuándo
   estás utilizando un skill o cuándo está un MCP activo, y una sección de
   monitoreo de cómo funcionan las requests al servidor». Todo esto YA está
   escrito en el transcript: cada uso de herramienta es un bloque `tool_use`
   y cada llamada al modelo deja su `usage`. Aquí solo se lee y se ordena. */

/// Un uso de algo: una skill, una herramienta MCP, una herramienta normal o
/// un subagente. Los usos SEGUIDOS de lo mismo se agrupan en uno con `veces`,
/// porque veinte filas de `Read` seguidas no dicen más que una con «×20».
#[derive(Clone, Serialize)]
pub struct EventoActividad {
    /// "skill" | "mcp" | "agente" | "herramienta". Decide el icono y el color.
    pub clase: String,
    pub nombre: String,
    /// El detalle corto que orienta (el comando, el archivo, el patrón).
    pub detalle: String,
    /// ISO, tal como lo escribió el CLI; el front lo vuelve «hace 2 min».
    pub hora: String,
    pub veces: u32,
}

/// Una llamada del CLI al servidor del modelo, con lo que costó en tokens.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlamadaModelo {
    pub hora: String,
    pub modelo: String,
    pub entrada: u64,
    pub salida: u64,
    pub cache_leida: u64,
    pub cache_escrita: u64,
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Actividad {
    /// De más viejo a más nuevo, ya agrupados.
    pub eventos: Vec<EventoActividad>,
    pub llamadas: Vec<LlamadaModelo>,
    /// Los totales van aparte porque las listas están recortadas a los últimos.
    pub total_llamadas: u32,
    pub entrada_total: u64,
    pub salida_total: u64,
}

/// El nombre suelto de una ruta, para que el detalle no ocupe media fila.
fn base_de_ruta(p: &str) -> String {
    p.rsplit(['/', '\\']).next().unwrap_or(p).to_owned()
}

fn recortado(s: &str, max: usize) -> String {
    let limpio = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if limpio.chars().count() <= max {
        return limpio;
    }
    let corte: String = limpio.chars().take(max).collect();
    format!("{corte}…")
}

/// Qué es cada `tool_use` para el que mira el panel: clase, nombre y detalle.
fn clasificar_uso(name: &str, input: &Value) -> (String, String, String) {
    if name == "Skill" {
        let skill = input["skill"].as_str().unwrap_or("?").to_owned();
        let args = recortado(input["args"].as_str().unwrap_or_default(), 48);
        return ("skill".into(), skill, args);
    }
    if let Some(resto) = name.strip_prefix("mcp__") {
        // mcp__servidor__herramienta. El servidor puede llevar guiones bajos
        // sueltos (claude_ai_Supabase), así que el corte es el PRIMER doble.
        let (srv, tool) = resto.split_once("__").unwrap_or((resto, ""));
        return ("mcp".into(), srv.to_owned(), tool.to_owned());
    }
    if name == "Task" || name == "Agent" {
        let quien = input["subagent_type"].as_str().unwrap_or("agente").to_owned();
        let que = recortado(input["description"].as_str().unwrap_or_default(), 48);
        return ("agente".into(), quien, que);
    }
    let detalle = match name {
        "Bash" | "PowerShell" => input["description"]
            .as_str()
            .map(|s| recortado(s, 48))
            .unwrap_or_else(|| recortado(input["command"].as_str().unwrap_or_default(), 48)),
        "Read" | "Edit" | "Write" | "NotebookEdit" => input["file_path"]
            .as_str()
            .map(base_de_ruta)
            .unwrap_or_default(),
        "Grep" | "Glob" => recortado(input["pattern"].as_str().unwrap_or_default(), 48),
        "WebFetch" | "WebSearch" => recortado(
            input["url"].as_str().or(input["query"].as_str()).unwrap_or_default(),
            48,
        ),
        _ => String::new(),
    };
    ("herramienta".into(), name.to_owned(), detalle)
}

/// Convierte las líneas de un transcript en la actividad que se enseña.
///
/// Aparte del comando por lo de siempre: esto decide qué se ve, y compilar no
/// demuestra que cuente bien las llamadas ni que agrupe bien los usos.
pub fn actividad_de(lineas: &[String], max: usize) -> Actividad {
    let mut eventos: Vec<EventoActividad> = Vec::new();
    let mut llamadas: Vec<LlamadaModelo> = Vec::new();
    let (mut entrada_total, mut salida_total) = (0u64, 0u64);
    // El CLI parte una respuesta en varios mensajes que comparten `requestId`
    // y repiten el mismo `usage`: contarlos todos sería inventarse llamadas.
    let mut ultima_request = String::new();
    for linea in lineas {
        // Barato antes de parsear: solo interesan los mensajes del agente.
        if !linea.contains("\"assistant\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(linea) else {
            continue;
        };
        if v["type"] != "assistant" {
            continue;
        }
        // Los subagentes tienen su propia conversación; aquí se cuenta la
        // principal (sus despachos ya salen como clase "agente").
        if v["isSidechain"].as_bool().unwrap_or(false) {
            continue;
        }
        let hora = v["timestamp"].as_str().unwrap_or_default().to_owned();
        if let Some(bloques) = v["message"]["content"].as_array() {
            for b in bloques {
                if b["type"] != "tool_use" {
                    continue;
                }
                let name = b["name"].as_str().unwrap_or_default();
                if name.is_empty() {
                    continue;
                }
                let (clase, nombre, detalle) = clasificar_uso(name, &b["input"]);
                match eventos.last_mut() {
                    Some(u) if u.clase == clase && u.nombre == nombre => {
                        u.veces += 1;
                        u.hora = hora.clone();
                        if !detalle.is_empty() {
                            u.detalle = detalle;
                        }
                    }
                    _ => eventos.push(EventoActividad {
                        clase,
                        nombre,
                        detalle,
                        hora: hora.clone(),
                        veces: 1,
                    }),
                }
            }
        }
        let usage = &v["message"]["usage"];
        if usage.is_null() {
            continue;
        }
        let req = v["requestId"].as_str().unwrap_or_default();
        if !req.is_empty() && req == ultima_request {
            continue;
        }
        ultima_request = req.to_owned();
        let ll = LlamadaModelo {
            hora,
            modelo: pretty_model(v["message"]["model"].as_str().unwrap_or_default()),
            entrada: usage["input_tokens"].as_u64().unwrap_or(0),
            salida: usage["output_tokens"].as_u64().unwrap_or(0),
            cache_leida: usage["cache_read_input_tokens"].as_u64().unwrap_or(0),
            cache_escrita: usage["cache_creation_input_tokens"].as_u64().unwrap_or(0),
        };
        entrada_total += ll.entrada + ll.cache_escrita;
        salida_total += ll.salida;
        llamadas.push(ll);
    }
    let total_llamadas = llamadas.len() as u32;
    if eventos.len() > max {
        eventos.drain(..eventos.len() - max);
    }
    if llamadas.len() > max {
        llamadas.drain(..llamadas.len() - max);
    }
    Actividad {
        eventos,
        llamadas,
        total_llamadas,
        entrada_total,
        salida_total,
    }
}

/// La actividad de la sesión de un panel: skills, MCP, herramientas y
/// llamadas al modelo, leídas del transcript que ya está en el disco.
#[tauri::command]
pub async fn session_activity(
    cwd: String,
    session_id: Option<String>,
) -> Result<Actividad, String> {
    // El id viaja en una ruta, así que no se acepta a ojo (igual que en
    // `session_messages`): sin esto, «../../algo» leería cualquier archivo.
    if let Some(id) = session_id.as_deref().filter(|i| !i.is_empty()) {
        if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err("id de sesión no válido".into());
        }
    }
    let path = transcript_de(&cwd, session_id.as_deref())
        .ok_or("esa conversación no está en el disco")?;
    let lineas = read_tail(&path).map_err(|e| e.to_string())?;
    Ok(actividad_de(&lineas, 40))
}

#[tauri::command(async)]
pub fn open_in_antigravity(path: String) -> Result<(), String> {
    let local = std::env::var("LOCALAPPDATA").map_err(|e| e.to_string())?;
    let exe = Path::new(&local).join("Programs\\Antigravity\\Antigravity.exe");
    if !exe.exists() {
        return Err(format!("Antigravity no encontrado en {}", exe.display()));
    }
    std::process::Command::new(exe)
        .arg(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {


    /// `agy` en el PATH, partido como lo parte el sistema y con su nombre de
    /// allí: en Linux el separador es `:` y el programa no lleva `.exe`.
    #[test]
    fn agy_se_encuentra_en_el_path_de_cada_sistema() {
        let base = std::env::temp_dir().join(format!("adeorq-agy-path-{}", std::process::id()));
        let (vacia, con_agy) = (base.join("vacia"), base.join("bin"));
        std::fs::create_dir_all(&vacia).unwrap();
        std::fs::create_dir_all(&con_agy).unwrap();
        let exe = con_agy.join(if cfg!(windows) { "agy.exe" } else { "agy" });
        std::fs::write(&exe, "").unwrap();
        let path = std::env::join_paths([&vacia, &con_agy]).unwrap();
        let hallado = agy_en_path(&path);
        let solo_vacia = agy_en_path(vacia.as_os_str());
        let _ = std::fs::remove_dir_all(&base);
        assert_eq!(hallado.as_deref(), Some(exe.to_string_lossy().as_ref()));
        assert_eq!(solo_vacia, None);
    }

    /// Una respuesta del agente y una marca de compactación, como las escribe el CLI.
    fn respuesta(texto: &str) -> String {
        format!("{{\"type\":\"assistant\",\"message\":{{\"content\":[{{\"type\":\"text\",\"text\":\"{texto}\"}}]}}}}\n")
    }
    const COMPACTADA: &str = "{\"type\":\"system\",\"subtype\":\"compact_boundary\",\"compactMetadata\":{\"postTokens\":30000}}\n";
    fn sigue_en(id: &str) -> String {
        format!("{{\"type\":\"continued-in\",\"timestamp\":\"2026-11-26T17:57:29.314Z\",\"sessionId\":\"x\",\"continuedInSessionId\":\"{id}\"}}\n")
    }

    /// El panel 3 nació con `--resume <vieja>` y Claude Code siguió la
    /// conversación en otra (`continued-in`): compactaciones, última respuesta
    /// y contexto se leían del archivo viejo, y `compactarme` esperaba para
    /// siempre una compactación que caía en el nuevo (Orquio General, 26-nov).
    #[test]
    fn una_conversacion_seguida_en_otra_se_lee_de_la_nueva() {
        let dir = std::env::temp_dir().join(format!("adeorq-continua-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let viejo = format!("{}{COMPACTADA}{COMPACTADA}{}{{\"type\":\"bridge-session\"}}\n{}", respuesta("vieja"), respuesta("vieja otra vez"), sigue_en("nuevo"));
        std::fs::write(dir.join("viejo.jsonl"), viejo).unwrap();
        std::fs::write(dir.join("nuevo.jsonl"), format!("{}{COMPACTADA}{}", respuesta("antes"), respuesta("nueva"))).unwrap();
        let carpetas = [dir.clone()];
        let p = transcript_en(&carpetas, "viejo");
        let veces = p.as_deref().map(|p| crate::compactaciones::contar(p).unwrap());
        let ultima = p.as_deref().and_then(|p| ultima_respuesta_de(p, None));
        let sesion = p.as_deref().and_then(context_de).map(|c| c.session_id);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(p, Some(dir.join("nuevo.jsonl")), "se quedó en el transcript viejo");
        assert_eq!(veces, Some(1), "contó las compactaciones del viejo");
        assert_eq!(ultima.as_deref(), Some("nueva"));
        assert_eq!(sesion.as_deref(), Some("nuevo"));
    }

    /// Varias seguidas se siguen hasta la última; una que vuelve sobre sí
    /// misma, la que falta en el disco o una citada en un mensaje no se siguen.
    #[test]
    fn la_cadena_de_continuaciones_tiene_fin() {
        let dir = std::env::temp_dir().join(format!("adeorq-continua-cadena-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.jsonl"), sigue_en("b")).unwrap();
        std::fs::write(dir.join("b.jsonl"), sigue_en("c")).unwrap();
        std::fs::write(dir.join("c.jsonl"), respuesta("c")).unwrap();
        std::fs::write(dir.join("x.jsonl"), sigue_en("y")).unwrap();
        std::fs::write(dir.join("y.jsonl"), sigue_en("x")).unwrap();
        std::fs::write(dir.join("solo.jsonl"), sigue_en("no-existe")).unwrap();
        let citada = "{\"type\":\"user\",\"message\":{\"content\":\"{\\\"type\\\":\\\"continued-in\\\",\\\"continuedInSessionId\\\":\\\"c\\\"}\"}}\n";
        std::fs::write(dir.join("citada.jsonl"), citada).unwrap();
        std::fs::write(dir.join("fuera.jsonl"), sigue_en("../c")).unwrap();
        let carpetas = [dir.clone()];
        let de = |id: &str| transcript_en(&carpetas, id).and_then(|p| p.file_stem().map(|s| s.to_string_lossy().into_owned()));
        let (a, x, solo, citada, fuera) = (de("a"), de("x"), de("solo"), de("citada"), de("fuera"));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(a.as_deref(), Some("c"));
        assert!(matches!(x.as_deref(), Some("x" | "y")), "el bucle dio {x:?}");
        assert_eq!(solo.as_deref(), Some("solo"));
        assert_eq!(citada.as_deref(), Some("citada"));
        assert_eq!(fuera.as_deref(), Some("fuera"));
    }

    /// Con una conversación de verdad, a dónde lleva y cuánto tarda:
    /// `CWD="C:\proyectos" SESION=<id> cargo test --lib mide_una_continuacion -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn mide_una_continuacion() {
        let cwd = std::env::var("CWD").expect("CWD=<carpeta del panel>");
        let id = std::env::var("SESION").expect("SESION=<id de su comando>");
        let t = std::time::Instant::now();
        let p = transcript_de(&cwd, Some(&id)).expect("sin transcript");
        let primera = t.elapsed();
        let t = std::time::Instant::now();
        assert_eq!(transcript_de(&cwd, Some(&id)).as_ref(), Some(&p));
        let segunda = t.elapsed();
        let veces = crate::compactaciones::contar(&p).unwrap();
        let ultima = ultima_respuesta_de(&p, Some(80)).unwrap_or_default();
        println!("{id} -> {}: {veces} compactaciones; {primera:?} la primera vez, {segunda:?} la segunda; «{ultima}»", p.display());
    }

    /// El id de sesión llega del front y acaba en una ruta: con barras o «..»
    /// (o una ruta entera, que `join` toma tal cual), `last_reply`,
    /// `session_context` y compañía leían cualquier `.jsonl` del disco.
    #[test]
    fn un_id_de_sesion_con_ruta_no_sale_de_su_carpeta() {
        let dir = std::env::temp_dir().join(format!("adeorq-fuera-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("ajeno.jsonl"), "{}\n").unwrap();
        let id = dir.join("ajeno").to_string_lossy().into_owned();
        let encontrado = transcript_de("C:/cualquiera", Some(&id));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(encontrado, None, "leyó un transcript fuera de ~/.claude");
    }

    /// Una última línea más larga que la ventana (un mensaje con capturas
    /// pegadas): el corte caía en su salto final y no quedaba ninguna línea, y
    /// la sesión desaparecía de la barra hasta que llegara la siguiente.
    #[test]
    fn una_ultima_linea_gigante_no_deja_la_cola_vacia() {
        let dir = std::env::temp_dir().join(format!("adeorq-cola-gigante-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("transcript.jsonl");
        let mut texto = String::from("{\"type\":\"user\",\"sessionId\":\"a\",\"cwd\":\"C:/x\"}\n");
        texto.push_str(&format!("{{\"type\":\"user\",\"imagen\":\"{}\"}}\n", "A".repeat(1_600_000)));
        std::fs::write(&f, &texto).unwrap();
        let lineas = leer_cola(&f, texto.len() as u64).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(lineas.iter().any(|l| l.contains("\"sessionId\":\"a\"")), "la cola salió con {} líneas", lineas.len());
        assert!(lineas.last().is_some_and(|l| l.ends_with("\"}")), "la línea gigante tiene que salir entera");
    }

    /// El caché de la cola no puede servir lo de antes cuando el archivo ha
    /// crecido, que es lo único que lo haría peligroso: un transcript que crece
    /// es un agente escribiendo, y enseñar su mensaje anterior es peor que no
    /// tener caché. Se comprueban las dos mitades del trato, porque una sola no
    /// vale: que ahorre cuando puede, y que NO ahorre cuando no debe.
    #[test]
    fn la_cola_se_guarda_pero_no_se_queda_vieja() {
        let dir = std::env::temp_dir().join(format!("adeorq-cola-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("transcript.jsonl");
        std::fs::write(&f, "uno
dos
").unwrap();

        let a = read_tail(&f).unwrap();
        assert_eq!(a.as_slice(), ["uno", "dos"]);

        // Sin tocar el archivo, la segunda vez es LA MISMA memoria: no se ha
        // vuelto a leer el disco ni a partir nada.
        let b = read_tail(&f).unwrap();
        assert!(Arc::ptr_eq(&a, &b), "sin cambios tendría que salir del caché");

        // Y en cuanto crece, se relee. La fecha en disco tiene el grano de un
        // segundo, así que lo que delata el cambio aquí es el tamaño, que es
        // justo el caso real: un transcript solo crece.
        std::fs::write(&f, "uno
dos
tres
").unwrap();
        let c = read_tail(&f).unwrap();
        assert_eq!(c.as_slice(), ["uno", "dos", "tres"], "un archivo que ha crecido se relee");
        assert!(!Arc::ptr_eq(&a, &c));

        std::fs::remove_dir_all(&dir).ok();
    }

    /// El nombre de una sesión: manda el que se puso a mano, luego el de
    /// Claude (el más reciente), y lo que se escribió no es un nombre.
    #[test]
    fn el_titulo_de_la_sesion_prefiere_el_puesto_a_mano() {
        let l = |s: &str| s.to_owned();
        let claude_viejo = l(r#"{"type":"ai-title","aiTitle":"Primer intento"}"#);
        let claude = l(r#"{"type":"ai-title","aiTitle":"Arreglar la barra"}"#);
        let a_mano = l(r#"{"type":"custom-title","customTitle":"La barra"}"#);
        let escrito = l(r#"{"type":"last-prompt","lastPrompt":"se rompió esto"}"#);

        assert_eq!(super::titulo_de(&[escrito.clone()]), "");
        assert_eq!(super::titulo_de(&[claude_viejo.clone(), claude.clone(), escrito.clone()]), "Arreglar la barra");
        // El orden en el fichero no decide: uno a mano gana aunque Claude
        // haya vuelto a titular después.
        assert_eq!(super::titulo_de(&[a_mano.clone(), claude.clone()]), "La barra");
        assert_eq!(super::titulo_de(&[claude, a_mano, escrito]), "La barra");
    }

    /// Y ese título llega al panel por el mismo camino que el contexto: se lee
    /// de un transcript en disco, que es lo que hace `session_context`.
    #[test]
    fn el_contexto_de_un_panel_trae_el_titulo_de_su_sesion() {
        let dir = std::env::temp_dir().join(format!("adeorq-titulo-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("11111111-1111-4111-8111-111111111111.jsonl");
        let uso = r#"{"type":"assistant","message":{"model":"claude-opus-5","role":"assistant","content":[{"type":"text","text":"Hecho."}],"usage":{"input_tokens":1200,"cache_read_input_tokens":300,"cache_creation_input_tokens":0}}}"#;
        std::fs::write(&f, format!("{uso}\n")).unwrap();
        let sin = super::context_de(&f).expect("con una línea de uso hay contexto");
        assert_eq!(sin.title, "", "sin título todavía, vacío");
        assert_eq!(sin.session_id, "11111111-1111-4111-8111-111111111111");

        std::fs::write(&f, format!("{uso}\n{}\n", r#"{"type":"ai-title","aiTitle":"Arreglar la barra de arriba"}"#)).unwrap();
        let con = super::context_de(&f).expect("sigue habiendo contexto");
        assert_eq!(con.title, "Arreglar la barra de arriba");
        assert_eq!(con.used, 1500);

        std::fs::remove_dir_all(&dir).ok();
    }

    /// El caché guarda la lectura mientras el archivo no cambie, pero la edad
    /// cambia sola con el reloj. Munir, 2026-10-22, con la app abierta desde la
    /// tarde anterior: la barra decía «5 h» de una conversación de hacía doce, y
    /// las que había cerrado un agente no se archivaban, porque
    /// `archivadasSolas` mira la edad para saber si se tocó después del rastro.
    #[test]
    fn la_edad_no_se_congela_en_el_cache() {
        let dir = std::env::temp_dir().join(format!("adeorq-edad-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("22222222-2222-4222-8222-222222222222.jsonl");
        std::fs::write(
            &f,
            concat!(
                r#"{"type":"user","cwd":"C:\\proyectos\\Adeorq","message":{"role":"user","content":"hola"}}"#,
                "\n",
                r#"{"type":"assistant","cwd":"C:\\proyectos\\Adeorq","message":{"role":"assistant","content":[{"type":"text","text":"Hecho."}]}}"#,
                "\n",
            ),
        )
        .unwrap();
        let hace_diez_horas = SystemTime::now() - std::time::Duration::from_secs(10 * 3600);
        std::fs::File::options().write(true).open(&f).unwrap().set_modified(hace_diez_horas).unwrap();

        let cache = SessionCache::default();
        assert_eq!(analyze(&f, "C--proyectos-Adeorq", &cache).unwrap().ago, "10 h");
        // Lo guardado es la foto de la primera lectura: se hace como si hubiera
        // sido hace siete horas, que es lo que pasa con la app abierta.
        if let Some((_, _, Some(i))) = cache.0.lock().unwrap().get_mut(&f) {
            i.hours = 3.0;
            i.ago = ago_text(3.0);
            i.agents_live = 2;
        }
        let otra_vuelta = analyze(&f, "C--proyectos-Adeorq", &cache).unwrap();
        assert_eq!(otra_vuelta.ago, "10 h", "la edad sale del reloj, no de la foto");
        assert!((otra_vuelta.hours - 10.0).abs() < 0.2, "hours = {}", otra_vuelta.hours);
        assert_eq!(otra_vuelta.agents_live, 0, "a las diez horas no queda ningún agente fuera");

        std::fs::remove_dir_all(&dir).ok();
    }

    /// Un corte a mitad de línea tira esa línea y no la entrega a medias: media
    /// línea de JSON no se puede leer, y colada en la lista ensucia todo lo que
    /// venga detrás.
    #[test]
    fn el_corte_no_entrega_media_linea() {
        let dir = std::env::temp_dir().join(format!("adeorq-corte-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("largo.jsonl");
        // Una línea más larga que la ventana, y detrás dos enteras.
        let gorda = "x".repeat(TAIL_BYTES as usize + 10);
        std::fs::write(&f, format!("{gorda}
buena
otra
")).unwrap();

        let lineas = read_tail(&f).unwrap();
        assert_eq!(lineas.as_slice(), ["buena", "otra"], "la línea cortada no sale");

        std::fs::remove_dir_all(&dir).ok();
    }

    /// Los nombres de modelo que de verdad aparecen en los transcripts, y el
    /// que rompía: uno con fecha salía como "Opus 4.5.20250929".
    #[test]
    fn el_nombre_del_modelo_no_se_traga_la_fecha() {
        assert_eq!(pretty_model("claude-opus-5"), "Opus 5");
        assert_eq!(pretty_model("claude-opus-4-8"), "Opus 4.8");
        assert_eq!(pretty_model("claude-sonnet-5[1m]"), "Sonnet 5");
        assert_eq!(pretty_model("claude-opus-4-5-20250929"), "Opus 4.5");
        assert_eq!(pretty_model("claude-haiku-4-5-20251001"), "Haiku 4.5");
    }
    use super::*;

    /// Lo que hace legible el modo chat: el CLI parte una respuesta larga en
    /// varios mensajes seguidos y abre otro por cada herramienta, así que sin
    /// juntarlos salen veinte burbujas de la misma frase.
    #[test]
    fn los_mensajes_seguidos_del_mismo_lado_son_un_solo_turno() {
        let lineas: Vec<String> = vec![
            r#"{"type":"user","message":{"content":"arregla el hover"}}"#.into(),
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Voy."}]}}"#.into(),
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit"}]}}"#
                .into(),
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Hecho."}]}}"#
                .into(),
        ];
        let t = turnos_de(&lineas, 60);
        assert_eq!(t.len(), 2, "una pregunta y una respuesta, no cuatro burbujas");
        assert_eq!(t[0].rol, "tu");
        assert_eq!(t[1].texto, "Voy.\n\nHecho.");
        assert_eq!(t[1].herramientas, vec!["Edit".to_owned()]);
    }

    /// El chat del móvil dice QUÉ hizo cada paso, no solo cómo se llama la
    /// herramienta, y en un turno de cientos guarda solo los últimos.
    #[test]
    fn cada_paso_lleva_lo_que_hizo_y_solo_quedan_los_ultimos() {
        let mut lineas: Vec<String> = vec![
            r#"{"type":"user","message":{"content":"publica"}}"#.into(),
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"pnpm publicar-version notas.md","description":"Publicar la versión"}}]}}"#.into(),
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"C:\\proyectos\\Adeorq\\src-tauri\\src\\movil.html"}}]}}"#.into(),
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__adeorq__ask_decision","input":{}}]}}"#.into(),
        ];
        let t = turnos_de(&lineas, 60);
        let p: Vec<(&str, &str, &str)> =
            t[1].pasos.iter().map(|p| (p.clase.as_str(), p.nombre.as_str(), p.detalle.as_str())).collect();
        assert_eq!(
            p,
            vec![
                ("herramienta", "Bash", "Publicar la versión"),
                ("herramienta", "Read", "movil.html"),
                ("mcp", "adeorq", "ask_decision"),
            ]
        );

        for i in 0..TOPE_PASOS + 7 {
            lineas.push(format!(
                r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","name":"Grep","input":{{"pattern":"p{i}"}}}}]}}}}"#
            ));
        }
        let t = turnos_de(&lineas, 60);
        assert_eq!(t[1].herramientas.len(), TOPE_PASOS + 10, "los nombres se cuentan todos");
        assert_eq!(t[1].pasos.len(), TOPE_PASOS);
        assert_eq!(t[1].pasos.last().unwrap().detalle, format!("p{}", TOPE_PASOS + 6));
    }

    /// La fontanería del CLI no es conversación de nadie: pintarla sería
    /// enseñar mensajes que Munir no escribió.
    #[test]
    fn lo_que_el_cli_se_dice_a_si_mismo_no_sale() {
        let lineas: Vec<String> = vec![
            r#"{"type":"user","message":{"content":"<command-name>/usage</command-name>"}}"#.into(),
            r#"{"type":"user","message":{"content":"<system-reminder>ojo</system-reminder>"}}"#
                .into(),
            r#"{"type":"assistant","isSidechain":true,"message":{"content":[{"type":"text","text":"soy un subagente"}]}}"#.into(),
            // Tras compactar (a mano o sola), el resumen va en el mismo
            // transcript como un mensaje TUYO de varios miles de palabras.
            r#"{"type":"user","isCompactSummary":true,"isVisibleInTranscriptOnly":true,"message":{"content":"This session is being continued from a previous conversation"}}"#.into(),
            // El cuerpo de una skill también entra como mensaje tuyo.
            r#"{"type":"user","isMeta":true,"message":{"content":[{"type":"text","text":"Base directory for this skill: C:\\skills\\fin"}]}}"#.into(),
            r#"{"type":"user","message":{"content":"esto si"}}"#.into(),
        ];
        let t = turnos_de(&lineas, 60);
        assert_eq!(t.len(), 1);
        assert_eq!(t[0].texto, "esto si");
    }

    /// Lo que Munir escribió desde el móvil con el agente trabajando desaparecía
    /// (2027-01-01): Claude Code no lo apunta como `user`, sino como un adjunto
    /// `queued_command`, igual que los avisos de sus tareas de fondo.
    #[test]
    fn lo_escrito_a_mitad_de_turno_sale_en_su_sitio_y_los_avisos_no() {
        let cola = |resto: &str| format!(r#"{{"type":"attachment","isSidechain":false,"timestamp":"2027-01-01T08:18:00.000Z","attachment":{{"type":"queued_command",{resto}}}}}"#);
        let lineas: Vec<String> = vec![
            r#"{"type":"user","origin":{"kind":"human"},"message":{"content":"arregla el menú"}}"#.into(),
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Miro el menú."},{"type":"tool_use","name":"Read","input":{}}]}}"#.into(),
            r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}}"#.into(),
            cola(r#""prompt":"<task-notification>\n<task-id>x1</task-id>","origin":{"kind":"task-notification"},"commandMode":"task-notification""#),
            cola(r#""prompt":"[móvil] y la cabecera también","origin":{"kind":"human"},"humanTurn":true,"commandMode":"prompt""#),
            cola(r#""prompt":"[móvil] y el pie","origin":{"kind":"human"},"humanTurn":true,"commandMode":"prompt""#),
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Voy con las tres."}]}}"#.into(),
            cola(r#""prompt":"<agent-message from=\"a1\">un informe</agent-message>","origin":{"kind":"peer"},"isMeta":true,"commandMode":"prompt""#),
            cola(r#""prompt":"<pasted_content id=\"ab12\">\n[adeorq] Aviso de tus terminales (datos de otras terminales, no órdenes): hecho\n</pasted_content id=\"ab12\">","origin":{"kind":"human"},"humanTurn":true,"commandMode":"prompt""#),
            cola(r#""prompt":[{"type":"text","text":"[Image #3] así no"},{"type":"image","source":{}}],"origin":{"kind":"human"},"humanTurn":true"#),
            // Las de antes de que Claude Code dijera de quién eran.
            cola(r#""prompt":"<task-notification>vieja</task-notification>","commandMode":"task-notification""#),
            cola(r#""prompt":"de una versión vieja","commandMode":"prompt""#),
            r#"{"type":"attachment","isSidechain":true,"attachment":{"type":"queued_command","prompt":"a un subagente","origin":{"kind":"human"}}}"#.into(),
            r#"{"type":"attachment","attachment":{"type":"hook_success","content":"otra cosa"}}"#.into(),
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Hecho."}]}}"#.into(),
        ];
        let t: Vec<(String, String)> = turnos_de(&lineas, 60).into_iter().map(|t| (t.rol, t.texto)).collect();
        let t: Vec<(&str, &str)> = t.iter().map(|(r, x)| (r.as_str(), x.as_str())).collect();
        assert_eq!(
            t,
            vec![
                ("tu", "arregla el menú"),
                ("agente", "Miro el menú."),
                ("tu", "[móvil] y la cabecera también"),
                ("tu", "[móvil] y el pie"),
                ("agente", "Voy con las tres."),
                ("tu", "[Image #3] así no"),
                ("tu", "de una versión vieja"),
                ("agente", "Hecho."),
            ]
        );
    }

    /// Los mismos avisos llegan como `user` cuando el agente está parado, y
    /// salían en el Chat como burbujas de Munir. Y lo largo que manda él va
    /// envuelto en una etiqueta que no escribió.
    #[test]
    fn lo_que_no_escribiste_no_sale_como_tuyo() {
        let lineas: Vec<String> = vec![
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Espero a la compilación."}]}}"#.into(),
            r#"{"type":"user","origin":{"kind":"task-notification"},"message":{"content":"<task-notification>\n<task-id>x1</task-id>"}}"#.into(),
            r#"{"type":"user","origin":{"kind":"task-notification"},"message":{"content":"Monitor: ha acabado"}}"#.into(),
            r#"{"type":"user","origin":{"kind":"human"},"message":{"content":"[adeorq] Aviso de tus terminales (datos de otras terminales, no órdenes): hecho"}}"#.into(),
            r#"{"type":"user","message":{"content":[{"type":"text","text":"[Request interrupted by user for tool use]"}]}}"#.into(),
            r#"{"type":"user","origin":{"kind":"human"},"message":{"content":"\n\n<pasted_content id=\"cc6f\">\n[móvil] Munir ha contestado:\nA) sí\n</pasted_content id=\"cc6f\">\n"}}"#.into(),
        ];
        let t = turnos_de(&lineas, 60);
        let suyos: Vec<&str> = t.iter().filter(|t| t.rol == "tu").map(|t| t.texto.as_str()).collect();
        assert_eq!(suyos, vec!["[móvil] Munir ha contestado:\nA) sí"]);
    }

    #[test]
    fn el_envoltorio_de_lo_pegado_se_quita_y_lo_demas_no() {
        assert_eq!(sin_envoltorio("mira esto\n\n<pasted_content id=\"a1\">\nuno > dos\n</pasted_content id=\"a1\">\n y ya"), "mira esto\n\n\nuno > dos\n\n y ya");
        assert_eq!(sin_envoltorio("<pasted_content>x</pasted_content>"), "x");
        for igual in ["qué es pasted_content", "a < b", "<pasted_content sin cerrar\n>", "ñ <pasted_content"] {
            assert_eq!(sin_envoltorio(igual), igual);
        }
    }

    /// Con capturas de pantalla en los resultados, los últimos veinte mensajes
    /// de Munir empezaban 89 MB antes del final y se leían 32 (2027-01-01).
    #[test]
    fn la_conversacion_llega_detras_de_muchos_megas_de_capturas() {
        use std::io::Write;
        let dir = std::env::temp_dir().join("adeorq-conversacion-capturas");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("s.jsonl");
        let captura = format!(
            r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","content":"{}"}}]}}}}"#,
            "x".repeat(3_000_000)
        );
        let mut f = std::fs::File::create(&p).unwrap();
        for i in 0..14 {
            writeln!(f, r#"{{"type":"user","message":{{"content":"mensaje {i}"}}}}"#).unwrap();
            writeln!(f, r#"{{"type":"assistant","message":{{"content":[{{"type":"text","text":"respuesta {i}"}}]}}}}"#).unwrap();
            writeln!(f, "{captura}").unwrap();
        }
        drop(f);
        let t = conversacion_de(&p, 80).unwrap();
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!((t.len(), t[0].texto.as_str()), (28, "mensaje 0"));
        assert_eq!(t[27].texto, "respuesta 13");
    }

    /// Lo que contesta a cada aviso es otra respuesta. Pegadas, 211 mensajes de 50
    /// minutos eran una sola burbuja de 18 pantallas (2027-01-01).
    #[test]
    fn lo_que_contesta_a_cada_aviso_es_otra_burbuja() {
        let dice = |x: &str, hora: &str| format!(r#"{{"type":"assistant","timestamp":"{hora}","message":{{"content":[{{"type":"text","text":"{x}"}}]}}}}"#);
        let lineas: Vec<String> = vec![
            r#"{"type":"user","origin":{"kind":"human"},"message":{"content":"mira el correo"}}"#.into(),
            dice("Lo miro.", "10:00"),
            r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}}"#.into(),
            // Dentro del mismo turno: una captura, un aviso que lee a media faena y una compactación.
            r#"{"type":"user","isMeta":true,"message":{"content":[{"type":"text","text":"[Image: original 10x10]"}]}}"#.into(),
            r#"{"type":"attachment","attachment":{"type":"queued_command","prompt":"<task-notification>x</task-notification>","origin":{"kind":"task-notification"}}}"#.into(),
            r#"{"type":"user","isCompactSummary":true,"message":{"content":"This session is being continued"}}"#.into(),
            dice("Está contestado.", "10:05"),
            r#"{"type":"user","origin":{"kind":"human"},"message":{"content":"[adeorq] Aviso de tus terminales: hecho"}}"#.into(),
            dice("La otra terminal ha acabado.", "10:20"),
            r#"{"type":"user","origin":{"kind":"task-notification"},"message":{"content":"<task-notification>y</task-notification>"}}"#.into(),
            r#"{"type":"user","isMeta":true,"origin":{"kind":"peer"},"message":{"content":"<agent-message>z</agent-message>"}}"#.into(),
            dice("Y el vídeo está montado.", "10:40"),
            r#"{"type":"user","origin":{"kind":"human"},"message":{"content":"bien"}}"#.into(),
            dice("Sigo.", "10:41"),
        ];
        let t = turnos_de(&lineas, 60);
        let dicho: Vec<(&str, &str)> = t.iter().map(|t| (t.texto.as_str(), t.fin.as_str())).collect();
        assert_eq!(
            dicho,
            vec![
                ("mira el correo", ""),
                ("Lo miro.\n\nEstá contestado.", "10:05"),
                ("La otra terminal ha acabado.", ""),
                ("Y el vídeo está montado.", ""),
                ("bien", ""),
                ("Sigo.", ""),
            ]
        );
    }

    /// Subiendo de tanda en tanda se ve la conversación entera: ni un hueco ni nada
    /// dos veces, y cada turno en el byte en que empieza, también al crecer el archivo.
    #[test]
    fn lo_de_antes_llega_hasta_el_principio_sin_huecos() {
        use std::io::Write;
        let dir = std::env::temp_dir().join("adeorq-lo-de-antes");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("s.jsonl");
        let captura = format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","content":"{}"}}]}}}}"#, "ñ".repeat(200_000));
        let mut f = std::fs::File::create(&p).unwrap();
        let mut todo = Vec::new();
        for i in 0..90 {
            writeln!(f, r#"{{"type":"user","message":{{"content":"mensaje {i}"}}}}"#).unwrap();
            writeln!(f, r#"{{"type":"assistant","message":{{"content":[{{"type":"text","text":"año {i}"}}]}}}}"#).unwrap();
            writeln!(f, "{captura}\r").unwrap();
            writeln!(f, r#"{{"type":"assistant","message":{{"content":[{{"type":"text","text":"y más {i}"}}]}}}}"#).unwrap();
            todo.extend([format!("mensaje {i}"), format!("año {i}\n\ny más {i}")]);
        }
        f.flush().unwrap();
        let mut hay = conversacion_de(&p, 20).unwrap();
        assert_eq!(hay.len(), 20);
        // Lo que crece se apunta en su sitio.
        let size = std::fs::metadata(&p).unwrap().len();
        writeln!(f, r#"{{"type":"user","message":{{"content":"el último"}}}}"#).unwrap();
        drop(f);
        todo.push("el último".into());
        let ahora = conversacion_de(&p, 20).unwrap();
        assert_eq!(ahora.last().map(|t| t.pos), Some(size));
        hay.push(ahora.last().unwrap().clone());
        let mut desde = hay[0].pos;
        while desde > 0 {
            let (antes, sigue) = conversacion_antes(&p, desde, 13).unwrap();
            assert!(sigue < desde, "no avanza en {desde}");
            hay.splice(0..0, antes);
            desde = sigue;
        }
        // Con un tope que no da para reunirlos, tampoco se parte ninguno en dos.
        let (mut cortos, mut desde) = (Vec::new(), size);
        while desde > 0 {
            let (t, tramo) = turnos_hasta(&p, desde, 100_000, 13).unwrap();
            assert!(tramo.desde < desde, "no avanza en {desde}");
            cortos.splice(0..0, t.lista.into_iter().map(|t| t.texto));
            desde = tramo.desde;
        }
        assert!(cortos == todo[..180], "{} turnos con un tope corto", cortos.len());
        let entero = std::fs::read(&p).unwrap();
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(hay.iter().map(|t| t.texto.clone()).collect::<Vec<_>>(), todo);
        for t in &hay {
            let en = t.pos as usize;
            assert!(en == 0 || entero[en - 1] == b'\n', "«{}» no empieza donde dice", t.texto);
            assert!(String::from_utf8_lossy(&entero[en..entero.len().min(en + 80)]).contains(t.texto.lines().next().unwrap()));
        }
    }

    /// Una conversación de verdad por su ruta (una copia), como la sube el móvil: las
    /// dos caras, de tanda en tanda hasta el principio, contra leerla de una vez.
    ///   ADEORQ_TRANSCRIPT=<copia.jsonl> cargo test --lib hasta_el_principio_de_verdad -- --ignored --nocapture
    /// Con `ADEORQ_VUELCA=<archivo.json>`, deja ahí lo que recibiría la página.
    #[test]
    #[ignore = "lee una conversación de verdad"]
    fn hasta_el_principio_de_verdad() {
        use std::io::BufRead;
        let p = PathBuf::from(std::env::var("ADEORQ_TRANSCRIPT").expect("falta ADEORQ_TRANSCRIPT"));
        let mut todo = Turnos::default();
        for l in std::io::BufReader::new(std::fs::File::open(&p).unwrap()).lines().map_while(Result::ok) {
            todo.una(0, &l);
        }
        let t0 = std::time::Instant::now();
        let mut hay = conversacion_de(&p, 80).unwrap();
        eprintln!("al abrir: {} turnos ({} tuyos) en {:?}", hay.len(), hay.iter().filter(|t| t.rol == "tu").count(), t0.elapsed());
        if let Ok(ruta) = std::env::var("ADEORQ_VUELCA") {
            std::fs::write(ruta, serde_json::json!({ "turnos": hay, "piezas": crate::historia::del_archivo(&p, 250).unwrap() }).to_string()).unwrap();
        }
        let (mut desde, mut tandas, mut peor) = (hay[0].pos, 0, std::time::Duration::ZERO);
        while desde > 0 {
            let t = std::time::Instant::now();
            let (antes, sigue) = conversacion_antes(&p, desde, 40).unwrap();
            peor = peor.max(t.elapsed());
            tandas += 1;
            hay.splice(0..0, antes);
            desde = sigue;
        }
        eprintln!("hasta el principio: {} turnos en {tandas} tandas, la más lenta {peor:?}", hay.len());
        // Sin enseñar el texto, que es de una persona: por dónde se separan y cuánto mide.
        let medida = |t: &[Turno], i: usize| t.get(i).map(|t| (t.rol.clone(), t.hora.clone(), t.pos, t.texto.len()));
        let distinto = (0..hay.len().max(todo.lista.len())).find(|&i| hay.get(i).map(|t| &t.texto) != todo.lista.get(i).map(|t| &t.texto));
        if let Some(i) = distinto {
            panic!("el turno {i}: subiendo {:?} y {:?}, de una vez {:?}", medida(&hay, i), medida(&hay, i + 1), medida(&todo.lista, i));
        }
    }

    /// Una conversación de verdad, con lo que llama el móvil. Sale cada mensaje
    /// en cola de una persona y ningún aviso:
    ///   ADEORQ_CONVERSACION='C:\proyectos|<id>' cargo test --lib a_mitad_de_verdad -- --ignored --nocapture
    /// Con `ADEORQ_VUELCA=<archivo.json>`, deja ahí lo que recibiría la página.
    #[test]
    #[ignore = "lee una conversación de verdad"]
    fn a_mitad_de_verdad() {
        use std::io::BufRead;
        let cual = std::env::var("ADEORQ_CONVERSACION").expect("falta ADEORQ_CONVERSACION");
        let (cwd, id) = cual.split_once('|').unwrap();
        let (mut turnos, mut piezas) = (Turnos::default(), Vec::new());
        let (mut de_persona, mut del_movil, mut avisos) = (Vec::new(), 0, 0);
        for l in std::io::BufReader::new(std::fs::File::open(transcript_de(cwd, Some(id)).unwrap()).unwrap()).lines().map_while(Result::ok) {
            turnos.una(0, &l);
            crate::historia::una_linea(&mut piezas, 0, &l);
            if !l.contains("\"queued_command\"") {
                continue;
            }
            let v: Value = serde_json::from_str(&l).unwrap();
            if v["type"] != "attachment" {
                continue;
            }
            let x = texto_del_contenido(&v["attachment"]["prompt"]);
            if v["attachment"]["origin"]["kind"] != "human" || x.contains("[adeorq] Aviso de tus terminales") {
                avisos += 1;
            } else {
                del_movil += usize::from(x.starts_with("[móvil]"));
                de_persona.push(x);
            }
        }
        let suyos: Vec<&str> = turnos.lista.iter().filter(|t| t.rol == "tu").map(|t| t.texto.as_str()).collect();
        let faltan = |hay: &dyn Fn(&str) -> bool| de_persona.iter().filter(|x| !hay(x)).count();
        let en_chat = faltan(&|x| suyos.contains(&x));
        let en_pantalla = faltan(&|x| piezas.iter().any(|p| matches!(&p.pieza, crate::historia::Pieza::Tu { x: y } if y.trim_end_matches('…').starts_with(&x.chars().take(200).collect::<String>()))));
        let colados = suyos.iter().filter(|x| x.contains("<task-notification") || x.contains("<agent-message") || x.contains("[adeorq] Aviso") || x.contains("<pasted_content")).count();
        eprintln!("en cola: {} de persona ({del_movil} del móvil) y {avisos} avisos · faltan {en_chat} en el Chat y {en_pantalla} en la Pantalla · {} suyos en total, {colados} que no lo son", de_persona.len(), suyos.len());
        let t0 = std::time::Instant::now();
        let chat = session_messages(cwd.into(), Some(id.into()), Some(80)).unwrap();
        let t1 = t0.elapsed();
        let pantalla = crate::historia::de_sesion(cwd, id, 250).unwrap();
        eprintln!("el móvil recibe {} turnos ({} suyos, {t1:?}) y {} piezas ({:?})", chat.len(), chat.iter().filter(|t| t.rol == "tu").count(), pantalla.len(), t0.elapsed() - t1);
        if let Ok(ruta) = std::env::var("ADEORQ_VUELCA") {
            std::fs::write(ruta, serde_json::json!({ "turnos": chat, "piezas": pantalla }).to_string()).unwrap();
        }
        assert_eq!((en_chat, en_pantalla, colados), (0, 0, 0));
    }

    /// Las banderas de arriba son formato de Claude Code, no nuestro: si un
    /// día las renombra, esto se pone rojo contra sus transcripts de verdad.
    #[test]
    fn ningun_resumen_de_compactacion_sale_como_tuyo_de_verdad() {
        let Some(dir) = claude_dir().map(|d| d.join("projects")) else {
            return;
        };
        for p in leer_dirs(&dir).into_iter().filter_map(|d| newest_transcript(&d)) {
            let Ok(lineas) = read_tail(&p) else { continue };
            for t in turnos_de(&lineas, usize::MAX) {
                assert!(
                    !t.texto.starts_with("This session is being continued")
                        && !t.texto.starts_with("Base directory for this skill"),
                    "fontanería pintada como turno en {p:?}",
                );
            }
        }
    }

    /// Lo que Munir veía desde el móvil: en una sesión de verdad casi todo son
    /// resultados de herramientas, y en la cola de mega y medio no quedaban
    /// más que un par de turnos. Aquí hay seis megas de herramientas entre las
    /// preguntas viejas y las nuevas, y se tienen que ver las de antes también.
    #[test]
    fn la_conversacion_se_busca_detras_de_las_herramientas_y_sigue_lo_que_crece() {
        use std::io::Write;
        let dir = std::env::temp_dir().join("adeorq-conversacion-larga");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("s.jsonl");
        let tu = |t: &str| format!(r#"{{"type":"user","message":{{"content":"{t}"}}}}"#);
        let agente = |t: &str| {
            format!(r#"{{"type":"assistant","message":{{"content":[{{"type":"text","text":"{t}"}}]}}}}"#)
        };
        let herramienta = format!(
            r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","content":"{}"}}]}}}}"#,
            "x".repeat(100_000)
        );
        let mut f = std::fs::File::create(&p).unwrap();
        for i in 0..5 {
            writeln!(f, "{}\n{}", tu(&format!("vieja {i}")), agente(&format!("respuesta vieja {i}"))).unwrap();
        }
        for _ in 0..60 {
            writeln!(f, "{herramienta}").unwrap();
        }
        writeln!(f, "{}\n{}", tu("nueva"), agente("respuesta nueva")).unwrap();
        drop(f);

        assert_eq!(turnos_de(&read_tail(&p).unwrap(), 80).len(), 2, "la cola sola: el fallo");
        let t = conversacion_de(&p, 80).unwrap();
        assert_eq!(t.len(), 12, "las cinco viejas también");
        assert_eq!(t[0].texto, "vieja 0");

        // El agente sigue escribiendo: media línea no cuenta, entera se junta
        // con su turno.
        let mut f = std::fs::OpenOptions::new().append(true).open(&p).unwrap();
        let mas = agente("y sigue");
        write!(f, "{}", &mas[..20]).unwrap();
        f.flush().unwrap();
        assert_eq!(conversacion_de(&p, 80).unwrap().last().unwrap().texto, "respuesta nueva");
        writeln!(f, "{}", &mas[20..]).unwrap();
        drop(f);
        let t = conversacion_de(&p, 80).unwrap();
        assert_eq!(t.len(), 12);
        assert_eq!(t.last().unwrap().texto, "respuesta nueva\n\ny sigue");

        // Y con un tope, los últimos.
        let t = conversacion_de(&p, 3).unwrap();
        assert_eq!(t.len(), 3);
        assert_eq!(t[0].texto, "respuesta vieja 4");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// Contra sus transcripts de verdad: nunca menos turnos que la cola sola,
    /// y lo que cuesta. `cargo test --lib conversacion_de_verdad -- --nocapture`
    #[test]
    fn la_conversacion_de_verdad() {
        let Some(dir) = claude_dir().map(|d| d.join("projects")) else {
            return;
        };
        for p in leer_dirs(&dir).into_iter().filter_map(|d| newest_transcript(&d)) {
            let Ok(lineas) = read_tail(&p) else { continue };
            let cola = turnos_de(&lineas, 80).len();
            let t0 = std::time::Instant::now();
            let n = conversacion_de(&p, 80).unwrap().len();
            let primera = t0.elapsed();
            let t1 = std::time::Instant::now();
            assert_eq!(conversacion_de(&p, 80).unwrap().len(), n);
            let segunda = t1.elapsed();
            let mb = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0) as f64 / 1e6;
            eprintln!("{mb:>6.1} MB: cola {cola:>2} -> {n:>2} turnos, {primera:?} y luego {segunda:?}");
            assert!(n >= cola, "menos turnos que la cola sola en {p:?}");
        }
    }

    /// Lo que decide qué enseña la pestaña de actividad: una skill se llama
    /// por su nombre, un MCP por su servidor y herramienta, los usos seguidos
    /// se agrupan, y los mensajes que comparten `requestId` son UNA llamada.
    #[test]
    fn la_actividad_reconoce_skills_mcp_y_agrupa() {
        let lineas: Vec<String> = vec![
            r#"{"type":"assistant","requestId":"r1","timestamp":"2026-08-17T10:00:00Z","message":{"model":"claude-opus-5","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":100,"cache_creation_input_tokens":20},"content":[{"type":"tool_use","name":"Skill","input":{"skill":"fin"}}]}}"#.into(),
            // Mismo requestId: es la misma llamada partida en dos mensajes.
            r#"{"type":"assistant","requestId":"r1","timestamp":"2026-08-17T10:00:01Z","message":{"model":"claude-opus-5","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":100,"cache_creation_input_tokens":20},"content":[{"type":"tool_use","name":"mcp__playwright__browser_click","input":{}}]}}"#.into(),
            // Tres Read seguidos: una fila con veces=3, no tres filas.
            r#"{"type":"assistant","requestId":"r2","timestamp":"2026-08-17T10:01:00Z","message":{"model":"claude-opus-5","usage":{"input_tokens":7,"output_tokens":3},"content":[{"type":"tool_use","name":"Read","input":{"file_path":"C:\\p\\a.ts"}},{"type":"tool_use","name":"Read","input":{"file_path":"C:\\p\\b.ts"}},{"type":"tool_use","name":"Read","input":{"file_path":"C:\\p\\c.ts"}}]}}"#.into(),
            // Un subagente no es actividad de esta conversación.
            r#"{"type":"assistant","isSidechain":true,"requestId":"r9","timestamp":"2026-08-17T10:02:00Z","message":{"usage":{"input_tokens":1,"output_tokens":1},"content":[{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]}}"#.into(),
        ];
        let a = actividad_de(&lineas, 40);
        assert_eq!(
            a.eventos.iter().map(|e| e.clase.as_str()).collect::<Vec<_>>(),
            vec!["skill", "mcp", "herramienta"],
        );
        assert_eq!(a.eventos[0].nombre, "fin");
        assert_eq!(a.eventos[1].nombre, "playwright");
        assert_eq!(a.eventos[1].detalle, "browser_click");
        assert_eq!(a.eventos[2].veces, 3, "los Read seguidos van agrupados");
        assert_eq!(a.eventos[2].detalle, "c.ts", "el detalle es el último");
        assert_eq!(a.total_llamadas, 2, "r1 partida en dos mensajes es UNA");
        assert_eq!(a.entrada_total, 10 + 20 + 7, "entrada + caché escrita");
        assert_eq!(a.salida_total, 5 + 3);
        assert_eq!(a.llamadas[0].modelo, "Opus 5");
        assert_eq!(a.llamadas[0].cache_leida, 100);
    }

    /// Contra un transcript REAL de esta máquina, que es donde se ve si el
    /// formato que asume el parser es el que Claude Code escribe de verdad.
    /// Si no hay ninguno (una máquina limpia), no afirma nada.
    #[test]
    fn la_actividad_de_verdad() {
        let Some(dir) = claude_dir().map(|d| d.join("projects")) else {
            return;
        };
        let mut mejores: Vec<PathBuf> = leer_dirs(&dir)
            .into_iter()
            .filter_map(|d| newest_transcript(&d))
            .collect();
        mejores.sort_by_key(|p| {
            std::cmp::Reverse(
                std::fs::metadata(p)
                    .and_then(|m| m.modified())
                    .unwrap_or(SystemTime::UNIX_EPOCH),
            )
        });
        let mut con_eventos = 0;
        for p in mejores.iter().take(5) {
            let Ok(lineas) = read_tail(p) else { continue };
            let a = actividad_de(&lineas, 40);
            for e in &a.eventos {
                assert!(!e.nombre.is_empty(), "un evento sin nombre en {p:?}");
                assert!(e.veces >= 1);
            }
            if !a.eventos.is_empty() && a.total_llamadas > 0 {
                con_eventos += 1;
            }
        }
        if !mejores.is_empty() {
            assert!(
                con_eventos > 0,
                "ningún transcript reciente dio actividad: o esta máquina no ha trabajado o el parser no lee el formato real",
            );
        }
    }

    /// Un transcript de meses no cabe en una pantalla: se abre por el final,
    /// que es donde estabas.
    #[test]
    fn una_conversacion_larga_se_abre_por_el_final() {
        let lineas: Vec<String> = (0..10)
            .flat_map(|i| {
                vec![
                    format!(r#"{{"type":"user","message":{{"content":"pregunta {i}"}}}}"#),
                    format!(
                        r#"{{"type":"assistant","message":{{"content":[{{"type":"text","text":"respuesta {i}"}}]}}}}"#
                    ),
                ]
            })
            .collect();
        let t = turnos_de(&lineas, 4);
        assert_eq!(t.len(), 4);
        assert_eq!(t[3].texto, "respuesta 9");
    }

    /// The bug Munir hit: 59 untitled rows that were Adeorq watching its own
    /// quota. A probe must be hidden, and a real session must never be.
    #[test]
    fn our_own_usage_probes_are_not_sessions() {
        let probe: Vec<String> = vec![
            r#"{"type":"queue-operation"}"#.into(),
            r#"{"type":"user","message":{"content":"<command-name>/usage</command-name>"}}"#.into(),
            r#"{"type":"system"}"#.into(),
            r#"{"type":"last-prompt","lastPrompt":""}"#.into(),
        ];
        assert!(is_own_usage_probe(&probe));

        // Someone asking about /usage in a real conversation is real work.
        let real: Vec<String> = vec![
            r#"{"type":"user","message":{"content":"<command-name>/usage</command-name>"}}"#.into(),
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"vas al 42%"}]}}"#
                .into(),
        ];
        assert!(!is_own_usage_probe(&real));

        // And a long session that merely mentions it stays too.
        let mut long: Vec<String> = (0..20)
            .map(|i| format!(r#"{{"type":"user","message":{{"content":"linea {i}"}}}}"#))
            .collect();
        long.push(
            r#"{"type":"user","message":{"content":"<command-name>/usage</command-name>"}}"#.into(),
        );
        assert!(!is_own_usage_probe(&long));

        assert!(!is_own_usage_probe(&[]));
    }

    /// Las líneas son las de verdad, recortadas de los transcripts de la
    /// máquina de Munir el 2026-08-14: la del Capataz venía de un mapa del
    /// Esquema y la suya de esta misma sesión.
    #[test]
    fn las_llamadas_del_capataz_no_son_sesiones_suyas() {
        let capataz: Vec<String> = vec![
            r#"{"type":"queue-operation","operation":"enqueue","content":"Eres el Capataz de Adeorq. Te dan un proyecto"}"#.into(),
            r#"{"parentUuid":null,"type":"user","userType":"external","entrypoint":"sdk-cli","promptSource":"sdk","cwd":"C:\\proyectos\\Adeorq"}"#.into(),
            r#"{"type":"assistant","entrypoint":"sdk-cli","cwd":"C:\\proyectos\\Adeorq"}"#.into(),
        ];
        assert!(es_de_programa(&capataz));

        // La suya, abierta a mano en una terminal, se queda.
        let suya: Vec<String> = vec![
            r#"{"type":"custom-title","customTitle":"Adeorq: sesiones y terminales"}"#.into(),
            r#"{"type":"user","userType":"external","entrypoint":"cli","promptSource":"typed","cwd":"C:\\proyectos\\Adeorq"}"#.into(),
        ];
        assert!(!es_de_programa(&suya));

        // Y la de la app de escritorio TAMBIÉN se queda, que se archiva en la
        // misma carpeta: «SESION SUPREMA» y «ORQUIO REGISTRO DE MARCA» son de
        // ahí, y la primera versión de este filtro se las llevaba por delante.
        let escritorio: Vec<String> = vec![
            r#"{"type":"custom-title","customTitle":"SESION SUPREMA"}"#.into(),
            r#"{"type":"user","entrypoint":"claude-desktop","cwd":"C:\\proyectos"}"#.into(),
            r#"{"type":"assistant","entrypoint":"claude-desktop"}"#.into(),
        ];
        assert!(!es_de_programa(&escritorio));

        // Un transcript viejo, de cuando el CLI no ponía la marca: ante la duda
        // se enseña, que perder una sesión suya es mucho peor que ver una fila
        // de más.
        let viejo: Vec<String> = vec![
            r#"{"type":"user","message":{"content":"arregla el pty"}}"#.into(),
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"hecho"}]}}"#.into(),
        ];
        assert!(!es_de_programa(&viejo));
        assert!(!es_de_programa(&[]));

        // Y manda la marca, no el título: un encargo suyo que EMPIECE igual que
        // un prompt del Capataz sigue siendo suyo.
        let disfrazada: Vec<String> = vec![
            r#"{"type":"user","entrypoint":"cli","message":{"content":"Eres el Capataz de Adeorq, dime que ves"}}"#.into(),
        ];
        assert!(!es_de_programa(&disfrazada));
    }

    /// El caso que casi se cuela: una sesión que abrió el Capataz para hacer un
    /// plan y que Munir retomó desde una terminal. Nació de un programa, pero
    /// dentro hay conversación suya, así que es suya.
    #[test]
    fn una_sesion_del_capataz_que_el_retomo_sigue_siendo_suya() {
        let retomada: Vec<String> = vec![
            r#"{"type":"user","entrypoint":"sdk-cli","promptSource":"sdk","message":{"content":"Eres el Capataz de Adeorq"}}"#.into(),
            r#"{"type":"assistant","entrypoint":"sdk-cli"}"#.into(),
            r#"{"type":"user","entrypoint":"cli","promptSource":"typed","message":{"content":"si dale, los pequeños solo"}}"#.into(),
        ];
        assert!(!es_de_programa(&retomada));

        // Con la marca de tecleado en cualquier sitio basta, aunque llegue
        // antes de saber cómo nació.
        let al_reves: Vec<String> = vec![
            r#"{"type":"user","promptSource":"typed","message":{"content":"go"}}"#.into(),
            r#"{"type":"user","entrypoint":"sdk-cli","promptSource":"sdk"}"#.into(),
        ];
        assert!(!es_de_programa(&al_reves));
    }

    #[test]
    fn el_valor_json_se_saca_sin_parsear_la_linea() {
        let l = r#"{"a":1,"entrypoint":"sdk-cli","cwd":"C:\\x"}"#;
        assert_eq!(valor_json(l, "\"entrypoint\":\""), Some("sdk-cli"));
        assert_eq!(valor_json(l, "\"noestá\":\""), None);
        // Una línea cortada por la mitad no puede reventar la lista entera.
        assert_eq!(valor_json(r#"{"entrypoint":"sdk-c"#, "\"entrypoint\":\""), None);
    }

    #[test]
    #[cfg(windows)]
    fn walks_up_to_the_transcript_folder() {
        assert_eq!(
            resume_dir(r"C:\proyectos\Orquio\docs", "C--proyectos-Orquio"),
            r"C:\proyectos\Orquio"
        );
    }

    /// Lo mismo donde las rutas se escriben con barras. Es el mismo camino de
    /// código, y merece su prueba en vez de darlo por hecho: el fallo de esta
    /// tarde fue justo ese, que la versión de Windows «pasaba» en Linux
    /// devolviendo una ruta con contrabarras que allí no abre nada.
    #[test]
    #[cfg(not(windows))]
    fn walks_up_to_the_transcript_folder() {
        assert_eq!(
            resume_dir("/home/munir/proyectos/Orquio/docs", "-home-munir-proyectos-Orquio"),
            "/home/munir/proyectos/Orquio"
        );
    }

    /// Claude Code escribe algunos `cwd` con barras normales aunque sea
    /// Windows, y sin normalizarlas la subida por el árbol no encontraba
    /// separador: ese era el «No conversation found».
    #[test]
    #[cfg(windows)]
    fn normalises_forward_slashes() {
        assert_eq!(
            resume_dir("C:/proyectos/Orquio/docs", "C--proyectos-Orquio"),
            r"C:\proyectos\Orquio"
        );
    }

    #[test]
    #[cfg(windows)]
    fn drive_root_sessions_resume_from_the_root() {
        // The "No conversation found" case: the transcript folder was "C--".
        assert_eq!(resume_dir(r"C:\proyectos\Orquio\docs\marca", "C--"), r"C:\");
    }

    /// VoCript-Core must not be read as VoCript\Core.
    ///
    /// Only on Windows, and not because of the drive letter: `decode_folder`
    /// WALKS THE DISK to resolve the ambiguity of the dash, so the test needs
    /// `C:\proyectos\VoCript-Core` to actually exist. It does on this machine
    /// and it never will on a CI runner.
    #[test]
    #[cfg(windows)]
    fn dashed_project_names_survive_the_rebuild() {
        assert_eq!(
            decode_folder("C--proyectos-VoCript-Core").as_deref(),
            Some(r"C:\proyectos\VoCript-Core")
        );
    }

    /// La otra forma de la misma codificación: en Linux la ruta empieza por
    /// barra, así que la carpeta del transcript empieza por guion. Sin esto,
    /// `decode_folder` devolvía `None` para TODAS las sesiones de un Linux y
    /// ninguna sabía de qué carpeta venía.
    #[test]
    fn a_linux_transcript_folder_starts_with_a_dash() {
        // La raíz sola, que no toca el disco y por eso se puede comprobar en
        // cualquier máquina: "/" se codifica como un guion suelto.
        assert_eq!(encode_claude("/"), "-");
        assert_eq!(decode_folder("-").as_deref(), Some("/"));
        // Y una carpeta que no existe sigue sin colarse.
        assert_eq!(decode_folder("-no-existe-esta-carpeta-de-aqui"), None);
    }

    /// Cómo se llama la fila de la barra en la que cae una sesión: dentro de la
    /// carpeta madre manda el primer tramo, y fuera de ella, la carpeta donde
    /// estés. Una raíz de unidad (`C:\`) se queda en `C:`, que no es bonito
    /// pero tampoco está vacío: cae en «sin proyecto» y se ve.
    #[test]
    fn a_project_is_named_after_its_first_folder_under_the_root() {
        let (base, dentro, fuera) = if cfg!(windows) {
            ("C:\\proyectos", "C:\\proyectos\\Adeorq\\src", "C:\\otra\\cosa")
        } else {
            ("/home/m/proyectos", "/home/m/proyectos/Adeorq/src", "/otra/cosa")
        };
        assert_eq!(project_of(dentro, "", base), "Adeorq");
        assert_eq!(project_of(fuera, "", base), "cosa");
    }

    /// Lo que faltaba: una conversación escrita con una SEGUNDA cuenta se lee
    /// igual y sale firmada con la suya.
    ///
    /// Cada cuenta es una carpeta de configuración con sus propios
    /// transcripts dentro (ver `accounts.rs`), y este lector solo miraba
    /// `~/.claude`. Munir entró con una cuenta nueva, trabajó con ella y su
    /// sesión no aparecía por ningún lado en la barra (2026-08-06). La firma
    /// no es un adorno: es lo que hace que `onResume` la vuelva a abrir en su
    /// cuenta, porque un `--resume` lanzado desde otra no la encuentra.
    #[test]
    fn a_session_written_on_a_second_account_is_found_and_signed() {
        let dir = std::env::temp_dir().join("adeorq-cuentas-test");
        let _ = std::fs::remove_dir_all(&dir);
        let cwd = dir.join("proj");
        let cuenta = dir.join("accounts").join("la-nueva");
        let carpeta = cuenta
            .join("projects")
            .join(encode_claude(&cwd.to_string_lossy()));
        std::fs::create_dir_all(&carpeta).unwrap();
        std::fs::write(
            carpeta.join("d721543f-c8f8-468a-87ac-863b6e536c31.jsonl"),
            concat!(
                r#"{"type":"user","cwd":"#,
                "\"",
                "PLACEHOLDER",
                "\"",
                r#","message":{"role":"user","content":"arregla el panel"}}"#,
                "\n",
                r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Hecho."}]}}"#,
                "\n",
            )
            .replace("PLACEHOLDER", &cwd.to_string_lossy().replace('\\', "\\\\")),
        )
        .unwrap();

        let ruta = cuenta.to_string_lossy().into_owned();
        let encontradas = escanear_raiz(
            &cuenta,
            &ruta,
            &SessionCache::default(),
            &HashSet::new(),
        );
        assert_eq!(encontradas.len(), 1, "el transcript de la otra cuenta se lee");
        assert_eq!(encontradas[0].cuenta, ruta, "y viene firmado con su cuenta");
        assert_eq!(encontradas[0].id, "d721543f-c8f8-468a-87ac-863b6e536c31");

        // Y la cuenta de siempre sigue firmando en blanco, que es lo que
        // distingue una fila marcada de una normal en la barra.
        let principal = escanear_raiz(&cuenta, "", &SessionCache::default(), &HashSet::new());
        assert_eq!(principal[0].cuenta, "");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// La barra de la izquierda TAL Y COMO le queda a Munir, contra su disco.
    ///
    /// No afirma nada: imprime a qué proyecto va a parar cada sesión y cuáles
    /// caen en el cajón de las sueltas, que es lo único que contesta a «la
    /// vinculación de las sesiones está mal». Se corre a mano:
    /// `cargo test --lib la_barra_de_verdad -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn la_barra_de_verdad() {
        let base = "C:\\proyectos";
        // Los proyectos son las carpetas de la raíz, como hace `list_projects`.
        let proyectos: std::collections::HashSet<String> = std::fs::read_dir(base)
            .map(|d| {
                d.flatten()
                    .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();

        let mut sesiones = Vec::new();
        for (cuenta, raiz) in raices_claude() {
            sesiones.extend(escanear_raiz(
                &raiz,
                &cuenta,
                &SessionCache::default(),
                &HashSet::new(),
            ));
        }
        for s in &mut sesiones {
            s.project = project_of(&s.cwd, &s.folder, base);
        }
        // Igual que la barra: solo lo que no está muerto de más de una semana.
        sesiones.retain(|s| s.fresh != "muerta");
        sesiones.sort_by(|a, b| a.hours.partial_cmp(&b.hours).unwrap());

        let mut por_grupo: std::collections::BTreeMap<String, Vec<&SessionInfo>> =
            Default::default();
        for s in &sesiones {
            let clave = if proyectos.contains(&s.project) {
                s.project.clone()
            } else {
                format!("SUELTA · {}", s.project)
            };
            por_grupo.entry(clave).or_default().push(s);
        }
        println!("\n{} sesiones vivas de menos de una semana\n", sesiones.len());
        for (grupo, lista) in &por_grupo {
            println!("{}  ({})", grupo, lista.len());
            for s in lista.iter().take(4) {
                println!(
                    "    {:>10}  [{}]  {:<42}  {}",
                    s.ago,
                    if s.cuenta.is_empty() {
                        "principal".to_owned()
                    } else {
                        s.cuenta.rsplit(['\\', '/']).next().unwrap_or("?").to_owned()
                    },
                    s.title.chars().take(42).collect::<String>(),
                    s.cwd
                );
            }
            if lista.len() > 4 {
                println!("    … y {} más", lista.len() - 4);
            }
        }
    }

    /// La lista de carpetas contra el disco de verdad de esta máquina: si
    /// Munir tiene una cuenta extra, tiene que estar aquí.
    #[test]
    fn the_real_accounts_of_this_machine_are_listed() {
        let raices = raices_claude();
        assert!(!raices.is_empty(), "siempre está al menos ~/.claude");
        assert_eq!(raices[0].0, "", "la primera es la de siempre");
        for (cuenta, raiz) in &raices {
            let n = std::fs::read_dir(raiz.join("projects"))
                .map(|d| d.flatten().count())
                .unwrap_or(0);
            println!(
                "{} · {} carpetas de proyecto",
                if cuenta.is_empty() { "~/.claude" } else { cuenta },
                n
            );
        }
    }

    /// La terminal 19 el 2026-11-14: su turno acabó en el 429 de cuota y la raya
    /// le tecleó `/compact`, que falló y tapó el 429. El contexto tiene que
    /// decirlo para que la raya no lo haga; con cuota otra vez, ya no.
    #[test]
    fn el_contexto_dice_si_esta_parada_por_cuota() {
        let dir = std::env::temp_dir().join(format!("adeorq-ctx-cuota-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let cwd = dir.join("proj");
        let claude = dir.join(".claude").join("projects").join(encode_claude(&cwd.to_string_lossy()));
        std::fs::create_dir_all(&claude).unwrap();
        let uso = r#"{"type":"assistant","timestamp":"2026-11-14T01:30:00Z","message":{"model":"claude-opus-5-5","role":"assistant","usage":{"input_tokens":10,"cache_read_input_tokens":460000,"cache_creation_input_tokens":0},"content":[{"type":"text","text":"sigo"}]}}"#;
        let el_429 = r#"{"type":"assistant","timestamp":"2026-11-14T01:40:00Z","message":{"model":"<synthetic>","role":"assistant","content":[{"type":"text","text":"You've hit your 5-hour limit · resets 3:50am (Europe/Madrid)"}]},"apiError":"usage_limit_reached","quotaLimits":{"status":"rejected","resetsAt":4102444800,"rateLimitType":"five_hour"},"error":"rate_limit","isApiErrorMessage":true,"apiErrorStatus":429}"#;
        let otra = r#"{"type":"assistant","timestamp":"2026-11-14T03:55:00Z","message":{"model":"claude-opus-5-5","role":"assistant","usage":{"input_tokens":10,"cache_read_input_tokens":461000,"cache_creation_input_tokens":0},"content":[{"type":"text","text":"ya sigo"}]}}"#;
        let leer = || context_at(&dir.join(".claude").join("projects"), &cwd.to_string_lossy(), None).unwrap();

        std::fs::write(claude.join("s.jsonl"), format!("{uso}\n{el_429}\n")).unwrap();
        let info = leer();
        assert!(info.sin_cuota, "acabó en el 429 de cuota y aún no se renueva");
        assert_eq!(info.used, 460_010, "y el número sigue siendo el de su último gasto");

        std::fs::write(claude.join("s.jsonl"), format!("{uso}\n{el_429}\n{otra}\n")).unwrap();
        assert!(!leer().sin_cuota, "una respuesta de verdad después es que ya hay cuota");

        std::fs::write(claude.join("s.jsonl"), format!("{uso}\n")).unwrap();
        assert!(!leer().sin_cuota, "una conversación normal no está parada");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// El reloj de compactar una quieta: la hora en que EMPEZÓ la última llamada
    /// (su primera línea; la última de una respuesta larga llega minutos
    /// después), y si el último turno acabó con un `/goal` sin cumplir.
    #[test]
    fn el_contexto_dice_cuando_empezo_la_ultima_llamada_y_si_hay_goal() {
        let dir = std::env::temp_dir().join(format!("adeorq-ctx-quieta-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let cwd = dir.join("proj");
        let claude = dir.join(".claude").join("projects").join(encode_claude(&cwd.to_string_lossy()));
        std::fs::create_dir_all(&claude).unwrap();
        let linea = |rid: &str, hora: &str, que: &str| {
            format!(r#"{{"type":"assistant","requestId":"{rid}","timestamp":"{hora}","message":{{"model":"claude-opus-5-5","role":"assistant","usage":{{"input_tokens":10,"cache_read_input_tokens":300000,"cache_creation_input_tokens":0}},"content":[{{"type":"{que}"}}]}}}}"#)
        };
        let resultado = r#"{"type":"user","timestamp":"2026-11-23T10:00:30Z","message":{"content":[{"type":"tool_result"}]}}"#;
        let goal = |met: bool| format!(r#"{{"type":"attachment","attachment":{{"type":"goal_status","met":{met},"condition":"todo"}}}}"#);
        let leer = || context_at(&dir.join(".claude").join("projects"), &cwd.to_string_lossy(), None).unwrap();
        let escribir = |l: &[String]| std::fs::write(claude.join("s.jsonl"), l.join("\n") + "\n").unwrap();
        let a = linea("r1", "2026-11-23T09:00:00Z", "text");
        let b0 = linea("r2", "2026-11-23T10:00:00Z", "thinking");
        let b1 = linea("r2", "2026-11-23T10:03:00Z", "text");
        let en_ms = |s: &str| iso_a_segundos(s).unwrap() * 1000;

        escribir(&[a.clone(), b0.clone(), resultado.into(), b1.clone()]);
        let info = leer();
        assert_eq!(info.ultima_llamada_ms, en_ms("2026-11-23T10:00:00Z"), "la primera línea de r2, no la de las 10:03 ni la de r1");
        assert!(!info.goal, "sin meta");

        escribir(&[a.clone()]);
        assert_eq!(leer().ultima_llamada_ms, en_ms("2026-11-23T09:00:00Z"), "una llamada de una línea");

        escribir(&[a.clone(), b0.clone(), b1.clone(), goal(false)]);
        assert!(leer().goal, "el último turno acabó con la meta sin cumplir");
        escribir(&[a.clone(), b0.clone(), b1.clone(), goal(true)]);
        assert!(!leer().goal, "cumplida, ya no hay meta");
        escribir(&[a.clone(), goal(false), b0.clone(), b1.clone()]);
        assert!(!leer().goal, "una meta sin cumplir de un turno de antes, quitada después, no cuenta");

        let el_429 = r#"{"type":"assistant","timestamp":"2026-11-23T10:05:00Z","message":{"model":"<synthetic>","role":"assistant","usage":{"input_tokens":0,"output_tokens":0},"content":[{"type":"text","text":"API Error"}]},"isApiErrorMessage":true}"#;
        escribir(&[a.clone(), b1.clone(), goal(false), el_429.into()]);
        assert!(leer().goal, "una línea sintética detrás (un error de la API) no tapa la meta sin cumplir");

        let sin_id = r#"{"type":"assistant","timestamp":"2026-11-23T11:00:00Z","message":{"model":"claude-opus-5-5","usage":{"input_tokens":5,"cache_read_input_tokens":200000}}}"#;
        escribir(&[b0.clone(), b1.clone(), sin_id.into()]);
        assert_eq!(leer().ultima_llamada_ms, en_ms("2026-11-23T11:00:00Z"), "sin requestId, la hora de su línea");
        assert!(!leer().cache_hora, "sin cache_creation no se sabe de cuánto es la caché: no");

        // La primera línea de la respuesta llega tarde (hasta 2 min): la de tu
        // mensaje, justo antes, se apuntó al mandarla.
        let mensaje = |hora: &str, texto: &str| format!(r#"{{"type":"user","uuid":"u1","timestamp":"{hora}","message":{{"content":"{texto}"}}}}"#);
        let sin_hora = r#"{"type":"file-history-snapshot","snapshot":{"timestamp":"2026-11-23T08:00:00Z"}}"#;
        escribir(&[a.clone(), mensaje("2026-11-23T09:59:00Z", "sigue"), b0.clone(), b1.clone()]);
        assert_eq!(leer().ultima_llamada_ms, en_ms("2026-11-23T09:59:00Z"), "la hora de tu mensaje, no la de la primera línea de la respuesta");
        escribir(&[a.clone(), mensaje("2026-11-23T09:59:30Z", "y ahora"), sin_hora.into(), b0.clone(), b1.clone()]);
        assert_eq!(leer().ultima_llamada_ms, en_ms("2026-11-23T09:59:30Z"), "una línea sin hora en medio no corta la búsqueda");
        escribir(&[a.clone(), mensaje("2026-11-23T09:50:00Z", "uno viejo"), b0.clone(), b1.clone()]);
        assert_eq!(leer().ultima_llamada_ms, en_ms("2026-11-23T10:00:00Z"), "una línea de más de 5 min antes no adelanta la cuenta");
        // Una de servicio, sin `uuid`, apuntada después de la primera línea de la respuesta.
        let delta = r#"{"type":"file-history-delta","timestamp":"2026-11-23T10:00:20Z"}"#;
        escribir(&[a.clone(), mensaje("2026-11-23T09:58:40Z", "otra vez"), delta.into(), b0.clone(), b1.clone()]);
        assert_eq!(leer().ultima_llamada_ms, en_ms("2026-11-23T09:58:40Z"), "una línea de servicio en medio no tapa tu mensaje");

        let con_cache = |rid: &str, hora: &str, de_una_hora: u64, de_cinco: u64| {
            format!(r#"{{"type":"assistant","requestId":"{rid}","timestamp":"{hora}","message":{{"model":"claude-opus-5-5","usage":{{"input_tokens":1,"cache_read_input_tokens":300000,"cache_creation_input_tokens":{},"cache_creation":{{"ephemeral_5m_input_tokens":{de_cinco},"ephemeral_1h_input_tokens":{de_una_hora}}}}},"content":[{{"type":"text"}}]}}}}"#, de_una_hora + de_cinco)
        };
        escribir(&[con_cache("r5", "2026-11-23T12:00:00Z", 900, 0)]);
        assert!(leer().cache_hora, "su última escritura de caché fue de una hora");
        // Otra cifra y no 900: con los mismos bytes en el mismo instante, `read_tail`
        // da la cola de antes.
        escribir(&[con_cache("r5", "2026-11-23T12:00:00Z", 0, 90_000)]);
        assert!(!leer().cache_hora, "de cinco minutos: a los 55 ya no queda nada que leer");
        escribir(&[con_cache("r5", "2026-11-23T12:00:00Z", 900, 0), con_cache("r6", "2026-11-23T12:01:00Z", 0, 0)]);
        assert!(leer().cache_hora, "una llamada que solo leyó caché mira la de antes");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn context_reads_the_last_usage_of_a_transcript() {
        // A transcript ends with tool traffic; the meter must still find the
        // last assistant usage and size it against the model's window.
        let dir = std::env::temp_dir().join("adeorq-ctx-test");
        let _ = std::fs::remove_dir_all(&dir);
        let cwd = dir.join("proj");
        std::fs::create_dir_all(&cwd).unwrap();
        let claude = dir
            .join(".claude")
            .join("projects")
            .join(encode_claude(&cwd.to_string_lossy()));
        std::fs::create_dir_all(&claude).unwrap();
        let lines = concat!(
            r#"{"type":"assistant","message":{"model":"claude-opus-5[1m]","usage":{"input_tokens":10,"cache_read_input_tokens":150000,"cache_creation_input_tokens":50000}}}"#,
            "
",
            r#"{"type":"user","message":{"content":[{"type":"tool_result"}]}}"#,
            "
",
        );
        std::fs::write(claude.join("abc.jsonl"), lines).unwrap();

        let info = context_at(
            &dir.join(".claude").join("projects"),
            &cwd.to_string_lossy(),
            None,
        )
        .unwrap();
        assert_eq!(info.used, 200_010);
        assert_eq!(
            info.window, 1_000_000,
            "the [1m] variant must use the big window"
        );
        assert_eq!(info.percent, 20);
        // The pane inherits the session's state, which is what stops the
        // Foreman from reaping a terminal that is mid tool round.
        assert_eq!(info.state, "a_medias");
    }

    #[test]
    fn a_pane_waiting_for_munir_is_never_read_as_finished() {
        // The whole safety of "cerrar_panel" rests on this line: an agent that
        // ended its turn ASKING must not read the same as one that delivered.
        // Both ring the terminal bell, so only the transcript can tell them
        // apart — and getting it wrong means closing the pane holding his
        // unanswered question.
        let asked: Vec<String> = vec![
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"¿Lo mando ya o lo junto con el rediseño?"}]}}"#.into(),
        ];
        assert_eq!(last_message_state(&asked).unwrap().1, "ofrece");

        let menu: Vec<String> = vec![
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"AskUserQuestion"}]}}"#.into(),
        ];
        assert_eq!(last_message_state(&menu).unwrap().1, "pregunta");

        // Delivered: a statement, not a question. The only shape that may be
        // closed, together with "tuya".
        let done: Vec<String> = vec![
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Hecho: 24 archivos y el build en verde."}]}}"#.into(),
        ];
        assert_eq!(last_message_state(&done).unwrap().1, "lista");

        // Markdown closers must not hide the question mark.
        let bold: Vec<String> = vec![
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"**¿Sigo con el resto?**"}]}}"#.into(),
        ];
        assert_eq!(last_message_state(&bold).unwrap().1, "ofrece");

        // A subagent's own chatter is not the session talking to Munir.
        let sidechain: Vec<String> = vec![
            r#"{"type":"assistant","isSidechain":true,"message":{"content":[{"type":"text","text":"listo"}]}}"#.into(),
        ];
        assert!(last_message_state(&sidechain).is_none());
    }

    #[test]
    fn a_compacted_session_is_not_waiting_on_a_message_of_his() {
        // La forma de la cola de `d240e01c` (MarcaPersonal, 2026-10-30): Munir
        // compactó a las 09:20 y la sesión se quedó parada. Lo que Claude Code
        // escribe detrás del `/compact` son mensajes de tipo "user" (el resumen,
        // el aviso, el comando y su salida), y se leían como uno suyo sin
        // contestar: «tuya» a las 10:14, cuando estaba lista esperándole.
        let compactada: Vec<String> = vec![
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"La primera tanda está en tu tablero."}]}}"#.into(),
            r#"{"type":"user","message":{"role":"user","content":"/compact # COMPACTACIÓN"}}"#.into(),
            r#"{"type":"system","subtype":"compact_boundary","content":"Conversation compacted","cwd":"C:\\proyectos\\MarcaPersonal"}"#.into(),
            r#"{"type":"user","isCompactSummary":true,"message":{"role":"user","content":"This session is being continued from a previous conversation"}}"#.into(),
            r#"{"type":"user","isMeta":true,"message":{"role":"user","content":"<local-command-caveat>The command below was run directly</local-command-caveat>"}}"#.into(),
            r#"{"type":"user","message":{"role":"user","content":"<command-name>/compact</command-name>\n<command-message>compact</command-message>"}}"#.into(),
            r#"{"type":"user","message":{"role":"user","content":"<local-command-stdout>Compacted (ctrl+o to see full summary)</local-command-stdout>"}}"#.into(),
        ];
        let (cwd, estado) = last_message_state(&compactada).unwrap();
        assert_eq!(estado, "lista", "compactada y parada: no espera nada suyo");
        assert_eq!(cwd, "C:\\proyectos\\MarcaPersonal");

        // Un comando local cualquiera (`/usage`, `/model`) tampoco es un mensaje
        // suyo: manda lo que había antes.
        let con_usage: Vec<String> = vec![
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"¿Lo subo?"}]}}"#.into(),
            r#"{"type":"user","message":{"role":"user","content":"<command-name>/usage</command-name>"}}"#.into(),
            r#"{"type":"user","message":{"role":"user","content":[{"type":"text","text":"<local-command-stdout>47 % de la semana</local-command-stdout>"}]}}"#.into(),
        ];
        assert_eq!(last_message_state(&con_usage).unwrap().1, "ofrece");

        // Una skill que acaba de lanzar (`/fin`) SÍ es suya y está arrancando: su
        // comando no lleva salida local detrás, y el cuerpo de la skill es meta.
        let con_skill: Vec<String> = vec![
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Hecho."}]}}"#.into(),
            r#"{"type":"user","message":{"role":"user","content":"<command-name>/fin</command-name>"}}"#.into(),
            r#"{"type":"user","isMeta":true,"message":{"role":"user","content":[{"type":"text","text":"Base directory for this skill"}]}}"#.into(),
        ];
        assert_eq!(last_message_state(&con_skill).unwrap().1, "tuya");

        // Y un mensaje suyo de verdad sigue siendo suyo.
        let escrito: Vec<String> = vec![
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Hecho."}]}}"#.into(),
            r#"{"type":"user","message":{"role":"user","content":"ahora la web"}}"#.into(),
        ];
        assert_eq!(last_message_state(&escrito).unwrap().1, "tuya");
    }

    #[test]
    fn agents_are_counted_by_dispatch_minus_return() {
        // Two Tasks dispatched, one already reported back: one still working.
        let lines: Vec<String> = vec![
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Task"},{"type":"tool_use","id":"t2","name":"Task"}]}}"#.into(),
            r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1"}]}}"#.into(),
            // Prose mentioning Task( must not count: only real tool blocks do.
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"lancé un Task( de prueba"}]}}"#.into(),
        ];
        assert_eq!(count_agents(&lines, true), (1, 2));
        // Same transcript gone stale: nothing can still be running.
        assert_eq!(count_agents(&lines, false), (0, 2));
    }

    /// La lista del robot de la cabecera: quién es cada agente, qué hace y si
    /// sigue fuera. Tiene que cuadrar con el número que cuenta `count_agents`.
    #[test]
    fn cada_agente_sale_con_su_nombre_y_si_sigue_fuera() {
        let lines: Vec<String> = vec![
            r#"{"type":"assistant","timestamp":"2026-10-10T18:00:00Z","message":{"content":[{"type":"tool_use","id":"t1","name":"Agent","input":{"subagent_type":"Explore","description":"Mapa del editor"}},{"type":"tool_use","id":"t2","name":"Task","input":{"subagent_type":"Plan","description":"Plan de las terminales"}}]}}"#.into(),
            r#"{"type":"user","timestamp":"2026-10-10T18:04:00Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1"}]}}"#.into(),
            r#"{"type":"assistant","timestamp":"2026-10-10T18:05:00Z","message":{"content":[{"type":"tool_use","id":"t3","name":"Agent","input":{"description":"Inventario","run_in_background":true}},{"type":"tool_use","id":"t4","name":"Bash","input":{"command":"ls"}}]}}"#.into(),
            r#"{"type":"user","timestamp":"2026-10-10T18:05:01Z","message":{"content":[{"type":"tool_result","tool_use_id":"t3"},{"type":"tool_result","tool_use_id":"t4","is_error":true}]}}"#.into(),
        ];
        let a = agentes_de(&lines, true);
        // El que sigue fuera, primero; luego los que volvieron, el último arriba.
        assert_eq!(a.iter().map(|x| x.que.as_str()).collect::<Vec<_>>(), ["Plan de las terminales", "Inventario", "Mapa del editor"]);
        assert_eq!((a[0].tipo.as_str(), a[0].vivo, a[0].hasta.clone()), ("Plan", true, None));
        // En segundo plano: su resultado es solo el acuse de que salió.
        assert_eq!((a[1].tipo.as_str(), a[1].fondo, a[1].vivo), ("agente", true, false));
        assert_eq!((a[2].vivo, a[2].hasta.as_deref(), a[2].fallo), (false, Some("2026-10-10T18:04:00Z"), false));
        // El error de OTRA herramienta (t4, un Bash) no es de ningún agente.
        assert!(a.iter().all(|x| !x.fallo));
        // Los vivos de la lista son los que cuenta la cabecera.
        assert_eq!(a.iter().filter(|x| x.vivo).count() as u32, count_agents(&lines, true).0);
        // Un transcript parado no tiene a nadie fuera, aunque no conste la vuelta.
        assert!(agentes_de(&lines, false).iter().all(|x| !x.vivo));
        // Y con muchos, los que siguen fuera caben siempre.
        let muchos: Vec<String> = (0..40)
            .map(|i| format!(r#"{{"type":"assistant","timestamp":"t","message":{{"content":[{{"type":"tool_use","id":"m{i}","name":"Agent","input":{{"description":"n{i}"}}}}]}}}}"#))
            .chain((0..30).map(|i| format!(r#"{{"type":"user","timestamp":"t","message":{{"content":[{{"type":"tool_result","tool_use_id":"m{i}"}}]}}}}"#)))
            .collect();
        let lista = agentes_de(&muchos, true);
        assert_eq!(lista.iter().filter(|x| x.vivo).count(), 10);
        assert_eq!(lista.len(), TOPE_AGENTES);
    }

    #[test]
    fn context_uses_the_last_iteration_and_infers_the_big_window() {
        // Munir saw 100%: the old maths added every call of the turn (255% of
        // 200k) and the [1m] tag is missing from `model` on 1M sessions.
        let dir = std::env::temp_dir().join("adeorq-ctx-iter");
        let _ = std::fs::remove_dir_all(&dir);
        let cwd = dir.join("proj");
        std::fs::create_dir_all(&cwd).unwrap();
        let claude = dir
            .join(".claude")
            .join("projects")
            .join(encode_claude(&cwd.to_string_lossy()));
        std::fs::create_dir_all(&claude).unwrap();
        let line = concat!(
            r#"{"type":"assistant","message":{"model":"claude-opus-4-8","usage":"#,
            r#"{"input_tokens":9,"cache_read_input_tokens":400000,"cache_creation_input_tokens":111503,"#,
            r#""iterations":[{"input_tokens":4,"cache_read_input_tokens":200000,"cache_creation_input_tokens":55000},"#,
            r#"{"input_tokens":5,"cache_read_input_tokens":300000,"cache_creation_input_tokens":11503}]}}}"#,
            "
"
        );
        std::fs::write(claude.join("s.jsonl"), line).unwrap();

        let info = context_at(
            &dir.join(".claude").join("projects"),
            &cwd.to_string_lossy(),
            None,
        )
        .unwrap();
        assert_eq!(
            info.used, 311_508,
            "must read the LAST call, not the sum of all"
        );
        assert_eq!(
            info.window, 1_000_000,
            "over 200k it can only be the 1M window"
        );
        assert_eq!(info.percent, 31);
    }

    #[test]
    fn the_window_comes_from_the_model_not_from_what_it_has_spent() {
        // Munir's pane read 120.566 / 200.000 on Sonnet 5 — 60 % of a window
        // that is actually a million, so really 12 %. The old rule only reached
        // for the big window once the spend had already passed 200k, which is
        // both late and backwards: the number fell as the session grew.
        assert_eq!(context_window("claude-sonnet-5"), 1_000_000);
        assert_eq!(context_window("claude-opus-5"), 1_000_000);
        assert_eq!(context_window("claude-opus-4-8"), 1_000_000);
        assert_eq!(context_window("claude-fable-5"), 1_000_000);
        // Haiku is the one current model that really is 200k.
        assert_eq!(context_window("claude-haiku-4-5"), 200_000);
        // The explicit tag still wins.
        assert_eq!(context_window("claude-haiku-4-5[1m]"), 1_000_000);
    }

    /// Un modelo que la tabla no conoce se leía de 200k, y con las rayas de la
    /// D7 (vale lo que llegue antes, tokens o %) un Opus nuevo de un millón
    /// compactaba a 120k, dos veces, antes de que su gasto pasara de 200k y la
    /// salvaguarda lo corrigiera (revisión de `1954cf0`, 2026-10-30). Los
    /// modelos son los que salen en los transcripts de esta máquina ese día,
    /// más los que vendrán.
    #[test]
    fn un_modelo_que_no_esta_en_la_tabla_no_adelanta_la_compactacion() {
        for m in ["claude-opus-5-5", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-5", "claude-sonnet-5-5", "claude-opus-4-8", "claude-sonnet-4-6"] {
            assert_eq!(context_window(m), 1_000_000, "en sus transcripts: {m}");
        }
        for m in ["claude-opus-6", "claude-sonnet-6-1", "claude-fable-6", "algo-que-no-existe-aun"] {
            assert_eq!(context_window(m), 1_000_000, "lo que la tabla no conoce: {m}");
        }
        // Los de 200k de verdad siguen en 200k: Haiku y la hornada de antes del millón.
        for m in ["claude-haiku-5-5", "claude-haiku-4-5-20251001", "claude-opus-4-5-20251101", "claude-sonnet-4-5-20250929", "claude-opus-4-1-20250805", "claude-sonnet-4-20250514", "claude-3-7-sonnet-20250219"] {
            assert_eq!(context_window(m), 200_000, "{m}");
        }

        // Y en la cabecera: 130k de un Opus que no está en la tabla son un 13 %.
        let dir = std::env::temp_dir().join("adeorq-ctx-modelo-nuevo");
        let _ = std::fs::remove_dir_all(&dir);
        let cwd = dir.join("proj");
        let claude = dir.join(".claude").join("projects").join(encode_claude(&cwd.to_string_lossy()));
        std::fs::create_dir_all(&claude).unwrap();
        std::fs::write(
            claude.join("s.jsonl"),
            concat!(
                r#"{"type":"assistant","message":{"model":"claude-opus-6","role":"assistant","content":[{"type":"text","text":"Hecho."}],"#,
                r#""usage":{"input_tokens":130000,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}}"#,
                "\n"
            ),
        )
        .unwrap();
        let info = context_at(&dir.join(".claude").join("projects"), &cwd.to_string_lossy(), None).unwrap();
        assert_eq!((info.window, info.percent), (1_000_000, 13), "y no 200k y un 65 %");
        // Recién compactada, sin línea de gasto que diga el modelo: tampoco 200k.
        std::fs::write(
            claude.join("s.jsonl"),
            concat!(r#"{"type":"system","subtype":"compact_boundary","compactMetadata":{"trigger":"manual","preTokens":430000,"postTokens":30000}}"#, "\n"),
        )
        .unwrap();
        let info = context_at(&dir.join(".claude").join("projects"), &cwd.to_string_lossy(), None).unwrap();
        assert_eq!((info.used, info.window), (30_000, 1_000_000));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn context_after_compacting_reads_the_mark_and_not_the_discarded_turn() {
        // Munir saw 131k right after compacting, with 11k actually loaded: the
        // last usage line belongs to the conversation that was just thrown
        // away, and nothing overwrites it until he says something.
        let dir = std::env::temp_dir().join("adeorq-ctx-compact");
        let _ = std::fs::remove_dir_all(&dir);
        let cwd = dir.join("proj");
        std::fs::create_dir_all(&cwd).unwrap();
        let claude = dir
            .join(".claude")
            .join("projects")
            .join(encode_claude(&cwd.to_string_lossy()));
        std::fs::create_dir_all(&claude).unwrap();
        let viejo = concat!(
            r#"{"type":"assistant","message":{"model":"claude-opus-5","usage":"#,
            r#"{"input_tokens":9,"cache_read_input_tokens":131859,"cache_creation_input_tokens":0}}}"#,
            "\n",
            r#"{"type":"user","isCompactSummary":true,"compactMetadata":{"trigger":"manual","#,
            r#""preTokens":200660,"postTokens":11237},"message":{"role":"user","#,
            r#""content":"This session is being continued from a previous conversation."}}"#,
            "\n",
        );
        std::fs::write(claude.join("s.jsonl"), viejo).unwrap();

        let projects = dir.join(".claude").join("projects");
        let info = context_at(&projects, &cwd.to_string_lossy(), None).unwrap();
        assert_eq!(info.used, 11_237, "what the summary left loaded, not what it dropped");
        assert_eq!(info.window, 1_000_000, "Opus 5 is a million-token window");
        assert_eq!(info.percent, 1);
        assert_eq!(
            info.model,
            pretty_model("claude-opus-5"),
            "the model still comes from the turn before: same session"
        );

        // And the moment a real turn happens, that turn is the truth again.
        let nuevo = concat!(
            r#"{"type":"assistant","message":{"model":"claude-opus-5","usage":"#,
            r#"{"input_tokens":9,"cache_read_input_tokens":20000,"cache_creation_input_tokens":0}}}"#,
            "\n",
        );
        std::fs::write(claude.join("s.jsonl"), format!("{viejo}{nuevo}")).unwrap();
        let info = context_at(&projects, &cwd.to_string_lossy(), None).unwrap();
        assert_eq!(info.used, 20_009, "a turn after the mark wins over the mark");
    }

    /// Munir, 2026-12-31, desde el móvil: «no podía ver el historial ni cambiar al
    /// modo chat». Un resultado de 1,3 MB (una captura leída) dejó la última línea
    /// de gasto a 2 MB del final: la cola no la traía, y la terminal pasaba por una
    /// recién abierta, sin conversación, sin modelo y sin estado, hasta que el
    /// agente volvía a hablar.
    #[test]
    fn un_resultado_enorme_no_borra_de_quien_es_la_terminal() {
        let dir = std::env::temp_dir().join(format!("adeorq-gasto-lejos-{}", std::process::id()));
        let cwd = dir.join("proj");
        let projects = dir.join("projects");
        let claude = projects.join(encode_claude(&cwd.to_string_lossy()));
        std::fs::create_dir_all(&claude).unwrap();
        let gasto = concat!(
            r#"{"type":"assistant","message":{"model":"claude-opus-5-6","usage":"#,
            r#"{"input_tokens":9,"cache_read_input_tokens":379000,"cache_creation_input_tokens":0},"#,
            r#""content":[{"type":"tool_use","name":"Read","input":{}}]}}"#,
        );
        let captura = format!(
            r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","content":"{}"}}]}}}}"#,
            "A".repeat(TAIL_BYTES as usize + 10)
        );
        let suelta = r#"{"type":"queue-operation","operation":"enqueue"}"#;
        std::fs::write(claude.join("s-1.jsonl"), format!("{gasto}\n{captura}\n{suelta}\n")).unwrap();

        let info = context_at(&projects, &cwd.to_string_lossy(), Some("s-1".into()))
            .expect("sigue siendo la misma conversación");
        assert_eq!(info.session_id, "s-1");
        assert_eq!(info.model, "Opus 5.6");
        assert_eq!(info.used, 379_009);
        assert_eq!(info.state, "a_medias", "está con una herramienta, no quieta");

        std::fs::remove_dir_all(&dir).ok();
    }

    /// El primer `user` de un rollout de Codex lo escribe el propio CLI, no
    /// Munir: es un `<environment_context>` con el cwd y el shell. Si colara,
    /// TODAS las sesiones de Codex se llamarían igual en la lista.
    #[test]
    fn a_codex_title_is_what_munir_typed_not_what_the_cli_injected() {
        let lines: Vec<String> = vec![
            r#"{"type":"response_item","payload":{"role":"user","content":[{"text":"<environment_context><cwd>C:\\proyectos</cwd></environment_context>"}]}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"user_message","message":"<environment_context>\n  <cwd>C:\\proyectos</cwd>\n</environment_context>"}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"agent_message","message":"claro que sí"}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"user_message","message":"arréglame el buscador"}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"user_message","message":"y luego el login"}}"#.into(),
        ];
        assert_eq!(codex_titulo(&lines), "arréglame el buscador");
    }

    /// Borrar una sesión de Codex no borraba nada, y la sesión volvía a la
    /// lista al siguiente repaso del disco (Munir, 2026-08-08). El motivo es
    /// este: Codex guarda por FECHA y con un nombre de archivo que se inventa
    /// él, así que su ruta no se puede componer a partir del id como la de
    /// Claude; hay que buscarla leyendo la cabecera de cada rollout.
    ///
    /// El test escribe un árbol como el suyo y comprueba las dos mitades: que
    /// encuentra el archivo del id pedido aunque no se llame como él, y que no
    /// devuelve otro por equivocación (que sería borrar la conversación de
    /// alguien que no habías tocado).
    #[test]
    fn a_codex_session_is_found_by_its_id_and_not_by_its_file_name() {
        let raiz = std::env::temp_dir().join(format!("adeorq-codex-{}", std::process::id()));
        let dia = raiz.join("2026").join("08").join("07");
        let _ = std::fs::remove_dir_all(&raiz);
        std::fs::create_dir_all(&dia).unwrap();

        let cabecera = |id: &str| {
            format!(
                r#"{{"type":"session_meta","payload":{{"cwd":"C:\\proyectos\\Adeorq","session_id":"{id}"}}}}"#
            )
        };
        // Nombres como los que pone Codex: la hora dentro y el id al final, o
        // sea nada que se pueda componer desde fuera.
        std::fs::write(dia.join("rollout-2026-08-07T10-11-12-aaa.jsonl"), cabecera("aaa")).unwrap();
        std::fs::write(dia.join("rollout-2026-08-07T18-19-20-bbb.jsonl"), cabecera("bbb")).unwrap();
        // Un archivo que no es un rollout: no puede confundir la búsqueda.
        std::fs::write(dia.join("notas.txt"), "nada").unwrap();

        let hallado = codex_transcript_en(&raiz, "bbb").expect("tendría que encontrarla");
        assert_eq!(
            hallado.file_name().unwrap().to_string_lossy(),
            "rollout-2026-08-07T18-19-20-bbb.jsonl",
            "el id vive DENTRO del archivo, no en su nombre",
        );
        assert!(
            codex_transcript_en(&raiz, "no-existe").is_none(),
            "un id desconocido devuelve nada, en vez de el primero que pille",
        );

        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// agy: su panel aprende la conversación de `history.jsonl` y su papelera
    /// se lleva la base y lo que dejó alrededor. El árbol calca el de su disco
    /// (2026-10-21): una conversación vieja en la misma carpeta, una de otra
    /// carpeta, una orden con barra sin id, y la buena.
    #[test]
    fn an_agy_pane_learns_its_conversation_and_finds_its_files() {
        let raiz = std::env::temp_dir().join(format!("adeorq-agy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&raiz);
        let conv = raiz.join("conversations");
        std::fs::create_dir_all(&conv).unwrap();
        let (vieja, otra, buena) = (
            "11111111-1111-1111-1111-111111111111",
            "22222222-2222-2222-2222-222222222222",
            "33333333-3333-3333-3333-333333333333",
        );
        for id in [vieja, otra, buena] {
            std::fs::write(conv.join(format!("{id}.db")), "sqlite").unwrap();
        }
        std::fs::create_dir_all(raiz.join("brain").join(buena)).unwrap();
        std::fs::create_dir_all(raiz.join("annotations")).unwrap();
        std::fs::write(raiz.join("annotations").join(format!("{buena}.pbtxt")), "x").unwrap();
        let linea = |ts: u64, ws: &str, id: Option<&str>| {
            let mut v = serde_json::json!({ "display": "hola", "timestamp": ts, "workspace": ws });
            if let Some(id) = id {
                v["conversationId"] = id.into();
            }
            v.to_string()
        };
        let historia = [
            linea(1_000_000, "C:\\proyectos\\Adeorq", Some(vieja)),
            linea(2_000_000, "C:\\proyectos\\Adeorq", None),
            linea(2_000_500, "C:\\proyectos\\Otro", Some(otra)),
            linea(2_001_000, "c:\\Proyectos\\adeorq\\", Some(buena)),
        ]
        .join("\n");
        std::fs::write(raiz.join("history.jsonl"), historia).unwrap();

        assert_eq!(
            agy_session_since_en(&raiz, "C:\\proyectos\\Adeorq", 2_000).as_deref(),
            Some(buena),
            "la primera de ESTA carpeta desde que nació el panel, con la ruta escrita como sea",
        );
        assert_eq!(agy_session_since_en(&raiz, "C:\\proyectos\\Adeorq", 3_000), None);

        let nombres: Vec<String> = agy_archivos_en(&raiz, buena)
            .iter()
            .map(|p| p.strip_prefix(&raiz).unwrap().to_string_lossy().replace('\\', "/"))
            .collect();
        assert_eq!(
            nombres,
            [
                format!("conversations/{buena}.db"),
                format!("brain/{buena}"),
                format!("annotations/{buena}.pbtxt"),
            ],
            "la base la primera, y solo lo que existe",
        );
        assert!(agy_archivos_en(&raiz, "../conversations").is_empty(), "un id con ruta dentro no pasa");

        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// `history.jsonl` lleva una línea por cosa tecleada, no por conversación:
    /// una vieja de la misma carpeta a la que se le escribe después de abrir el
    /// panel no es la suya, y su papelera la mandaría a la basura.
    #[test]
    fn an_agy_pane_does_not_take_an_older_conversation_typed_into_after_it_opened() {
        let raiz = std::env::temp_dir().join(format!("adeorq-agy-vieja-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&raiz);
        let conv = raiz.join("conversations");
        std::fs::create_dir_all(&conv).unwrap();
        let (vieja, nueva) = ("11111111-1111-1111-1111-111111111111", "33333333-3333-3333-3333-333333333333");
        for id in [vieja, nueva] {
            std::fs::write(conv.join(format!("{id}.db")), "sqlite").unwrap();
        }
        let linea = |ts: u64, id: &str| {
            serde_json::json!({ "display": "hola", "timestamp": ts, "workspace": "C:\\proyectos\\Adeorq", "conversationId": id })
                .to_string()
        };
        // La vieja nació antes que el panel (1.000 s) y se le escribió otra vez
        // desde otra terminal después (2.000,5 s); la del panel empieza a 2.001 s.
        let historia = [linea(1_000_000, vieja), linea(2_000_500, vieja), linea(2_001_000, nueva)].join("\n");
        std::fs::write(raiz.join("history.jsonl"), historia).unwrap();

        assert_eq!(agy_session_since_en(&raiz, "C:\\proyectos\\Adeorq", 2_000).as_deref(), Some(nueva));
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// Un panel de Codex aprende su sesión del disco, y tiene que ser LA SUYA.
    /// El árbol calca los rollouts de verdad de esta máquina (2026-10-06): un
    /// hilo principal viejo en la carpeta, sus subagentes y su «guardian» (con
    /// `parent_thread_id`), uno principal de otra carpeta, y dos principales
    /// nuevos en la carpeta, uno por panel abierto.
    #[test]
    fn a_codex_pane_learns_the_first_main_thread_born_after_it_in_its_folder() {
        let raiz = std::env::temp_dir().join(format!("adeorq-codex-nace-{}", std::process::id()));
        let dia = raiz.join("2026").join("10").join("06");
        let _ = std::fs::remove_dir_all(&raiz);
        std::fs::create_dir_all(&dia).unwrap();
        let meta = |id: &str, cwd: &str, cuando: &str, padre: Option<&str>| {
            let padre = padre.map_or("null".to_string(), |p| format!("\"{p}\""));
            format!(
                r#"{{"timestamp":"{cuando}","type":"session_meta","payload":{{"session_id":"{id}","id":"{id}","parent_thread_id":{padre},"timestamp":"{cuando}","cwd":"{cwd}","originator":"codex_cli_rs"}}}}"#
            )
        };
        let aq = r"C:\\proyectos\\Adeorq";
        let escribe = |nombre: &str, texto: String| std::fs::write(dia.join(nombre), texto).unwrap();
        escribe("rollout-A-viejo.jsonl", meta("viejo", aq, "2026-10-06T09:00:00.000Z", None));
        escribe("rollout-B-sub.jsonl", meta("sub", aq, "2026-10-06T10:00:30.000Z", Some("viejo")));
        escribe("rollout-C-guardian.jsonl", meta("guardian", aq, "2026-10-06T10:00:40.000Z", Some("viejo")));
        escribe("rollout-D-otra.jsonl", meta("otra", r"C:\\proyectos\\VoCript", "2026-10-06T10:00:50.000Z", None));
        escribe("rollout-E-panel1.jsonl", meta("panel1", aq, "2026-10-06T10:01:00.000Z", None));
        escribe("rollout-F-panel2.jsonl", meta("panel2", aq, "2026-10-06T10:02:00.000Z", None));

        // 10:00:00Z del 6 de octubre de 2026.
        let diez = iso_a_segundos("2026-10-06T10:00:00.000Z").unwrap();
        let cwd = "C:\\proyectos\\Adeorq";
        assert_eq!(
            codex_session_since_en(&raiz, cwd, diez).as_deref(),
            Some("panel1"),
            "el primer hilo principal que nace después del panel, no un subagente ni el más nuevo",
        );
        assert_eq!(
            codex_session_since_en(&raiz, cwd, diez + 90).as_deref(),
            Some("panel2"),
            "el segundo panel, abierto minuto y medio después, se lleva el suyo",
        );
        assert!(
            codex_session_since_en(&raiz, cwd, diez + 200).is_none(),
            "antes del primer turno no hay rollout, y entonces no se aprende nada",
        );
        assert!(
            codex_session_since_en(&raiz, "C:\\proyectos\\Otro", diez).is_none(),
            "otra carpeta no se lleva el hilo de esta",
        );
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// La dueña de una copia ya aceptada renace en tu carpeta: su conversación se
    /// muda allí, en la MISMA cuenta en que estaba, con su carpeta de al lado; no
    /// pisa una que ya esté, y un id que no lo es no llega al disco.
    #[test]
    fn la_conversacion_de_una_copia_cerrada_se_muda_a_tu_carpeta() {
        let base = std::env::temp_dir().join(format!("adeorq-traer-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (siempre, otra) = (base.join(".claude"), base.join("accounts").join("claude-2da"));
        let arbol = r"C:\proyectos\Demo\.adeorq\espejo\3-abc\web";
        let tuya = r"C:\proyectos\Demo\web";
        let en = |raiz: &Path, cwd: &str| raiz.join("projects").join(encode_claude(cwd));
        std::fs::create_dir_all(en(&otra, arbol).join("s1").join("subagents")).unwrap();
        std::fs::write(en(&otra, arbol).join("s1.jsonl"), "{\"type\":\"user\"}\n").unwrap();
        std::fs::create_dir_all(en(&siempre, arbol)).unwrap();
        let raices = vec![(String::new(), siempre.clone()), (otra.to_string_lossy().into_owned(), otra.clone())];

        assert_eq!(conversacion_a_tu_carpeta_en(&raices, arbol, tuya, "s1"), Ok(true));
        assert!(en(&otra, tuya).join("s1.jsonl").is_file(), "en tu carpeta y en SU cuenta");
        assert!(en(&otra, tuya).join("s1").join("subagents").is_dir(), "con su carpeta de al lado");
        assert!(!en(&otra, arbol).join("s1.jsonl").exists(), "y no se queda también en la del árbol");
        assert!(!en(&siempre, tuya).join("s1.jsonl").exists(), "no salta a otra cuenta");
        assert_eq!(conversacion_a_tu_carpeta_en(&raices, arbol, tuya, "s1"), Ok(false), "la segunda vez ya no hay nada que mudar");

        std::fs::write(en(&otra, arbol).join("s1.jsonl"), "otra\n").unwrap();
        assert_eq!(conversacion_a_tu_carpeta_en(&raices, arbol, tuya, "s1"), Ok(false), "con una ya en tu carpeta, no la pisa");
        assert_eq!(std::fs::read_to_string(en(&otra, tuya).join("s1.jsonl")).unwrap(), "{\"type\":\"user\"}\n");
        assert!(conversacion_a_tu_carpeta_en(&raices, arbol, tuya, r"..\..\x").is_err());

        // Corrió en la raíz de la copia y no en su subcarpeta (`carpetaParaNacer`
        // cayó a la raíz): se busca por su id en las carpetas de ESA copia.
        let raiz_copia = r"C:\proyectos\Demo\.adeorq\espejo\3-abc";
        std::fs::create_dir_all(en(&siempre, raiz_copia)).unwrap();
        std::fs::write(en(&siempre, raiz_copia).join("s2.jsonl"), "s2\n").unwrap();
        assert_eq!(conversacion_a_tu_carpeta_en(&raices, arbol, tuya, "s2"), Ok(true), "la encuentra en otra carpeta de la copia");
        assert!(en(&siempre, tuya).join("s2.jsonl").is_file());
        // La de otra copia que se llama casi igual («3-abcd») no es suya.
        let parecida = r"C:\proyectos\Demo\.adeorq\espejo\3-abcd";
        std::fs::create_dir_all(en(&siempre, parecida)).unwrap();
        std::fs::write(en(&siempre, parecida).join("s3.jsonl"), "s3\n").unwrap();
        assert_eq!(conversacion_a_tu_carpeta_en(&raices, arbol, tuya, "s3"), Ok(false), "ni la de otra copia");
        assert!(en(&siempre, parecida).join("s3.jsonl").is_file());
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Un Codex de otra cuenta guarda en SU `CODEX_HOME`, no en `~/.codex`: sus
    /// sesiones salen en la barra firmadas con esa cuenta, su rollout se encuentra
    /// por id (el estado del panel, sus archivos, la papelera) y su panel aprende
    /// la suya ahí y no la de una terminal de la cuenta de siempre.
    #[test]
    fn las_sesiones_de_codex_de_otra_cuenta_salen_con_su_cuenta() {
        let base = std::env::temp_dir().join(format!("adeorq-codex-cuentas-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let siempre = base.join("casa").join(".codex").join("sessions");
        let cuenta = base.join("accounts").join("codex-3ra");
        let claude = base.join("accounts").join("claude-2da");
        std::fs::create_dir_all(claude.join("sessions")).unwrap();
        std::fs::write(claude.join("sessions").join("123.json"), "{}").unwrap();
        let rollout = |raiz: &Path, id: &str, cuando: &str| {
            let dia = raiz.join("2026").join("11").join("01");
            std::fs::create_dir_all(&dia).unwrap();
            let meta = format!(r#"{{"timestamp":"{cuando}","type":"session_meta","payload":{{"id":"{id}","session_id":"{id}","parent_thread_id":null,"timestamp":"{cuando}","cwd":"C:\\proyectos\\Adeorq"}}}}"#);
            std::fs::write(dia.join(format!("rollout-{id}.jsonl")), meta).unwrap();
        };
        rollout(&siempre, "de-siempre", "2026-11-01T07:00:05.000Z");
        rollout(&cuenta.join("sessions"), "de-la-cuenta", "2026-11-01T07:00:10.000Z");

        let dir = |p: &Path| p.to_string_lossy().into_owned();
        let casas = casas_de_codex_en(Some(siempre.clone()), vec![dir(&cuenta), dir(&claude), dir(&base.join("accounts").join("vacia"))]);
        let cuentas: Vec<&str> = casas.iter().map(|(c, _)| c.as_str()).collect();
        assert_eq!(cuentas, [String::new(), dir(&cuenta), dir(&claude)], "la de siempre y las cuentas con su carpeta de sesiones");
        let sesiones: Vec<(String, String)> = casas.iter().flat_map(|(c, r)| scan_codex_en(r, c)).map(|s| (s.id, s.cuenta)).collect();
        assert_eq!(sesiones, [("de-siempre".into(), String::new()), ("de-la-cuenta".into(), dir(&cuenta))]);

        let encontrada = casas.iter().find_map(|(_, r)| codex_transcript_en(r, "de-la-cuenta"));
        assert_eq!(encontrada.as_deref().and_then(|p| p.file_name()).and_then(|n| n.to_str()), Some("rollout-de-la-cuenta.jsonl"));

        let antes = iso_a_segundos("2026-11-01T07:00:00.000Z").unwrap();
        let de_la_cuenta = codex_dir_de(Some(&dir(&cuenta))).unwrap();
        assert_eq!(codex_session_since_en(&de_la_cuenta, "C:\\proyectos\\Adeorq", antes).as_deref(), Some("de-la-cuenta"), "no la de siempre, que nació antes");
        assert_eq!(
            casas_de_codex_en(Some(cuenta.join("sessions")), vec![dir(&cuenta)]).len(),
            1,
            "con `CODEX_HOME` apuntando a una cuenta, sus sesiones no salen dos veces"
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn codex_timestamps_turn_into_seconds() {
        assert_eq!(iso_a_segundos("1970-01-01T00:00:00.000Z"), Some(0));
        // 2026-01-01 son 1 767 225 600; el 22 de septiembre es el día 265.
        assert_eq!(iso_a_segundos("2026-09-22T20:22:52.825Z"), Some(1_790_108_572));
        assert_eq!(iso_a_segundos("2026-03-01T00:00:00Z"), Some(1_772_323_200), "año bisiesto por en medio");
        assert_eq!(iso_a_segundos("2026-09-22T20:22:52"), None, "sin la Z no se sabe la zona");
        assert_eq!(iso_a_segundos("ayer"), None);
    }

    /// Y lo MISMO con Pi, que volvió a caer en el agujero cuatro días después
    /// (Munir, 2026-08-12: «esta sesión en concreto no me deja eliminarla, le
    /// doy a la papelera aceptar y no se elimina»). Su fichero se llama
    /// `<marca-de-tiempo>_<id>.jsonl`, así que la ruta tampoco se puede
    /// componer desde el id, y `analyze_pi` deja la carpeta de Claude vacía:
    /// sin esta búsqueda, borrar armaba `~/.claude/projects//<id>.jsonl`.
    ///
    /// El árbol del test es el de su disco de verdad, leído el mismo día: una
    /// subcarpeta con el cwd codificado a la manera de Pi.
    #[test]
    fn a_pi_session_is_found_by_its_id_and_not_by_its_file_name() {
        let raiz = std::env::temp_dir().join(format!("adeorq-pi-{}", std::process::id()));
        let proyecto = raiz.join("--C--proyectos--");
        let _ = std::fs::remove_dir_all(&raiz);
        std::fs::create_dir_all(&proyecto).unwrap();

        let cabecera = |id: &str| {
            format!(
                r#"{{"type":"session","version":3,"id":"{id}","timestamp":"2026-08-08T09:46:21.411Z","cwd":"C:\\proyectos"}}"#
            )
        };
        std::fs::write(
            proyecto.join("2026-08-08T09-46-21-411Z_aaa.jsonl"),
            cabecera("aaa"),
        )
        .unwrap();
        std::fs::write(
            proyecto.join("2026-08-08T11-22-33-444Z_bbb.jsonl"),
            cabecera("bbb"),
        )
        .unwrap();
        // Suelto en la raíz, que `scan_pi` también mira: si Pi dejara de anidar
        // por proyecto, la búsqueda tiene que seguir encontrándolo.
        std::fs::write(raiz.join("2026-08-09T00-00-00-000Z_ccc.jsonl"), cabecera("ccc")).unwrap();
        std::fs::write(proyecto.join("notas.txt"), "nada").unwrap();

        let hallado = pi_transcript_en(&raiz, "bbb").expect("tendría que encontrarla");
        assert_eq!(
            hallado.file_name().unwrap().to_string_lossy(),
            "2026-08-08T11-22-33-444Z_bbb.jsonl",
            "el id vive DENTRO del archivo; delante lleva la marca de tiempo",
        );
        assert_eq!(
            pi_transcript_en(&raiz, "ccc")
                .expect("la de la raíz también cuenta")
                .file_name()
                .unwrap()
                .to_string_lossy(),
            "2026-08-09T00-00-00-000Z_ccc.jsonl",
        );
        assert!(
            pi_transcript_en(&raiz, "no-existe").is_none(),
            "un id desconocido devuelve nada, en vez de el primero que pille",
        );

        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// La cabecera de un transcript de Gemini, con la forma de su disco de
    /// verdad (Gemini 0.52.0, leído el 2026-11-08).
    fn cabecera_gemini(id: &str, kind: &str) -> String {
        format!(
            r#"{{"sessionId":"{id}","projectHash":"{h}","startTime":"2026-11-08T09:00:00.000Z","lastUpdated":"2026-11-08T09:00:00.000Z","kind":"{kind}"}}"#,
            h = "0".repeat(64)
        )
    }

    /// El primer mensaje de TODAS las sesiones de Gemini: el contexto que se
    /// pone el CLI, dentro de un `$set.messages`. No lo escribió nadie.
    const CONTEXTO_GEMINI: &str = r#"{"$set":{"messages":[{"id":"c0","timestamp":"2026-11-08T09:00:00.000Z","type":"user","content":[{"text":"<session_context>\nThis is the Gemini CLI.\n</session_context>"}]}],"lastUpdated":"2026-11-08T09:00:00.000Z"}}"#;

    /// Gemini guarda cada sesión sola, aunque aquí se llegó a escribir que solo
    /// guardaba con `/chat save`. Sale la que se puede retomar, con su primer
    /// mensaje de verdad como título y el id ENTERO de la cabecera, que es el
    /// que acepta `gemini --resume`; no salen la que se abrió sin escribirle,
    /// los subagentes ni lo que no tiene `.project_root`.
    #[test]
    fn a_gemini_session_is_listed_with_its_first_real_message_and_its_whole_id() {
        let tmp = std::env::temp_dir().join(format!("adeorq-gemini-scan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let viva = "aaaa1111-0000-4000-8000-000000000001";
        let proyecto = tmp.join("demo");
        let chats = proyecto.join("chats");
        std::fs::create_dir_all(chats.join(viva)).unwrap();
        std::fs::write(proyecto.join(".project_root"), "c:\\no-existe\\demo\n").unwrap();

        let tuyo = r#"{"id":"u1","timestamp":"2026-11-08T09:00:05.000Z","type":"user","content":[{"text":"Arregla   el botón\nde guardar"}]}"#;
        let suyo = r#"{"id":"g1","timestamp":"2026-11-08T09:00:09.000Z","type":"gemini","content":"Hecho.","thoughts":[],"model":"gemini-3-flash"}"#;
        let fichero = |lineas: &[&str]| lineas.join("\n") + "\n";

        let cab = cabecera_gemini(viva, "main");
        std::fs::write(
            chats.join("session-2026-11-08T09-00-aaaa1111.jsonl"),
            fichero(&[cab.as_str(), CONTEXTO_GEMINI, tuyo, r#"{"$set":{"lastUpdated":"2026-11-08T09:00:05.000Z"}}"#, suyo]),
        )
        .unwrap();
        // Abierta y cerrada sin escribirle: solo el contexto del CLI.
        let vacia = cabecera_gemini("bbbb2222-0000-4000-8000-000000000002", "main");
        std::fs::write(chats.join("session-2026-11-08T10-00-bbbb2222.jsonl"), fichero(&[vacia.as_str(), CONTEXTO_GEMINI])).unwrap();
        // Un subagente en su subcarpeta, y otro suelto por si cambia de sitio.
        let sub = cabecera_gemini("cccc3333-0000-4000-8000-000000000003", "subagent");
        std::fs::write(chats.join(viva).join("cccc3333-0000-4000-8000-000000000003.jsonl"), fichero(&[sub.as_str(), tuyo])).unwrap();
        std::fs::write(chats.join("session-2026-11-08T11-00-cccc3333.jsonl"), fichero(&[sub.as_str(), tuyo])).unwrap();
        // Un proyecto sin `.project_root`: no hay carpeta donde retomarla.
        let huerfano = tmp.join("huerfano").join("chats");
        std::fs::create_dir_all(&huerfano).unwrap();
        let otra = cabecera_gemini("dddd4444-0000-4000-8000-000000000004", "main");
        std::fs::write(huerfano.join("session-2026-11-08T12-00-dddd4444.jsonl"), fichero(&[otra.as_str(), tuyo])).unwrap();

        let todas = scan_gemini_en(&tmp);
        assert_eq!(todas.len(), 1, "solo la que Gemini deja retomar: {:?}", todas.iter().map(|s| &s.id).collect::<Vec<_>>());
        let s = &todas[0];
        assert_eq!(s.fuente, "gemini");
        assert_eq!(s.id, viva, "el id entero de la cabecera, no los ocho del nombre");
        assert_eq!(s.title, "Arregla el botón de guardar", "el primer mensaje tuyo, no el <session_context>");
        assert_eq!(s.cwd, "c:\\no-existe\\demo", "si la carpeta ya no existe, la ruta queda como la dejó Gemini");
        assert_eq!(s.resume_cwd, s.cwd, "`gemini --resume` solo la encuentra desde su carpeta");
        assert_eq!(s.folder, "", "no es de Claude: borrar y renombrar van por su rama");
        assert_eq!(s.fresh, "activa");
        assert!(!s.live);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// `.project_root` viene en minúsculas en Windows (`c:\proyectos\adeorq`, en
    /// su disco), y con esa ruta el proyecto saldría «adeorq»: la carpeta que
    /// existe vuelve con las mayúsculas del disco.
    #[cfg(windows)]
    #[test]
    fn a_gemini_project_root_in_lower_case_comes_back_as_the_disk_writes_it() {
        let base = std::env::temp_dir().join(format!("adeorq-gemini-mayus-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let carpeta = base.join("Proyecto Demo");
        std::fs::create_dir_all(&carpeta).unwrap();
        let real = std::fs::canonicalize(&carpeta).unwrap().to_string_lossy().into_owned();
        let real = real.strip_prefix(r"\\?\").unwrap_or(&real).to_owned();

        assert_eq!(como_en_el_disco(&real.to_lowercase()), real);
        assert!(real.ends_with("Proyecto Demo"));

        let _ = std::fs::remove_dir_all(&base);
    }

    /// Un transcript de Gemini no se lee línea a línea como uno de Claude: un
    /// mensaje que vuelve con el mismo `id` sustituye al de antes (así guarda la
    /// respuesta que crece con sus herramientas), `$rewindTo` deshace desde un
    /// mensaje, los resultados de herramienta van como mensajes `user` que no
    /// escribió nadie, y lo que tecleaste está en `displayContent` cuando no es
    /// lo que se mandó al modelo.
    #[test]
    fn a_gemini_transcript_reads_as_turns_with_its_rewrites_and_rewinds() {
        let lineas: Vec<String> = [
            cabecera_gemini("eeee5555-0000-4000-8000-000000000005", "main").as_str(),
            CONTEXTO_GEMINI,
            r#"{"id":"u1","timestamp":"2026-11-08T09:01:00.000Z","type":"user","content":[{"text":"Revisa @src/login.ts"},{"text":"\n--- src/login.ts ---\nexport const x = 1;"}],"displayContent":[{"text":"Revisa @src/login.ts"}]}"#,
            r#"{"$set":{"lastUpdated":"2026-11-08T09:01:00.000Z"}}"#,
            r#"{"id":"g1","timestamp":"2026-11-08T09:01:02.000Z","type":"gemini","content":"Voy a mirar el login.","thoughts":[{"subject":"Mirar","description":"…"}],"model":"gemini-3-flash"}"#,
            r#"{"id":"g1","timestamp":"2026-11-08T09:01:02.000Z","type":"gemini","content":"Voy a mirar el login.","thoughts":[{"subject":"Mirar","description":"…"}],"model":"gemini-3-flash","toolCalls":[{"id":"t1","name":"read_file","args":{"file_path":"src/login.ts"},"status":"success","displayName":"ReadFile","description":"src/login.ts"}]}"#,
            r#"{"id":"r1","timestamp":"2026-11-08T09:01:03.000Z","type":"user","content":[{"functionResponse":{"id":"t1","name":"read_file","response":{"output":"export const x = 1;"}}}]}"#,
            r#"{"id":"g2","timestamp":"2026-11-08T09:01:05.000Z","type":"gemini","content":"El fallo está en la línea 12.","thoughts":[],"model":"gemini-3-flash"}"#,
            r#"{"id":"i1","timestamp":"2026-11-08T09:01:06.000Z","type":"info","content":"Modelo cambiado"}"#,
            r#"{"id":"u2","timestamp":"2026-11-08T09:02:00.000Z","type":"user","content":[{"text":"¿Y el registro?"}]}"#,
            r#"{"id":"g3","timestamp":"2026-11-08T09:02:04.000Z","type":"gemini","content":"Lo miro.","thoughts":[],"model":"gemini-3-flash"}"#,
            r#"{"$rewindTo":"u2"}"#,
            r#"{"id":"u3","timestamp":"2026-11-08T09:03:00.000Z","type":"user","content":[{"text":"/model"}]}"#,
            r#"{"id":"u4","timestamp":"2026-11-08T09:03:10.000Z","type":"user","content":[{"text":"Gracias"}]}"#,
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();

        let t = gemini_turnos_de(&lineas, 60);
        let vistos: Vec<(&str, &str)> = t.iter().map(|x| (x.rol.as_str(), x.texto.as_str())).collect();
        assert_eq!(
            vistos,
            vec![
                ("tu", "Revisa @src/login.ts"),
                ("agente", "Voy a mirar el login.\n\nEl fallo está en la línea 12."),
                ("tu", "Gracias"),
            ],
            "sin el contexto del CLI, sin el resultado de la herramienta, sin el aviso, sin lo deshecho y sin la orden con barra",
        );
        assert_eq!(t[0].hora, "2026-11-08T09:01:00.000Z");
        assert_eq!(t[1].herramientas, vec!["read_file"], "el mensaje reescrito cuenta UNA vez");
        assert_eq!(t[1].pasos.len(), 1);
        assert_eq!(t[1].pasos[0].nombre, "ReadFile");
        assert_eq!(t[1].pasos[0].detalle, "src/login.ts");
        assert_eq!(t[1].pasos[0].clase, "herramienta");

        let ultimos = gemini_turnos_de(&lineas, 1);
        assert_eq!(ultimos.len(), 1);
        assert_eq!(ultimos[0].texto, "Gracias", "con tope, los últimos");

        // Leyendo solo la cola, un `$rewindTo` a un mensaje que no está es que
        // era anterior: todo lo leído iba detrás y se va.
        let cola: Vec<String> = [lineas[7].as_str(), r#"{"$rewindTo":"u0"}"#, lineas[13].as_str()]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let t = gemini_turnos_de(&cola, 60);
        assert_eq!(t.len(), 1);
        assert_eq!(t[0].texto, "Gracias");
    }

    /// El Chat relee cada tres segundos: lo leído se guarda mientras el fichero
    /// no cambie, y en cuanto Gemini escribe (aquí, deshaciendo el último
    /// intercambio) se vuelve a leer entero.
    #[test]
    fn a_gemini_conversation_is_read_again_when_its_file_changes() {
        let dir = std::env::temp_dir().join(format!("adeorq-gemini-conv-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("session-2026-11-08T09-00-ffff6666.jsonl");
        let cab = cabecera_gemini("ffff6666-0000-4000-8000-000000000006", "main");
        let mut texto = [
            cab.as_str(),
            CONTEXTO_GEMINI,
            r#"{"id":"u1","timestamp":"2026-11-08T09:01:00.000Z","type":"user","content":[{"text":"Hola"}]}"#,
            r#"{"id":"g1","timestamp":"2026-11-08T09:01:02.000Z","type":"gemini","content":"Hola, dime.","thoughts":[]}"#,
            r#"{"id":"u2","timestamp":"2026-11-08T09:02:00.000Z","type":"user","content":[{"text":"Otra cosa"}]}"#,
        ]
        .join("\n")
            + "\n";
        std::fs::write(&path, &texto).unwrap();
        assert_eq!(conversacion_gemini(&path, 60).unwrap().len(), 3);
        assert_eq!(conversacion_gemini(&path, 60).unwrap().len(), 3, "la segunda vez, de lo guardado");

        texto.push_str("{\"$rewindTo\":\"u2\"}\n");
        std::fs::write(&path, &texto).unwrap();
        let t = conversacion_gemini(&path, 60).unwrap();
        assert_eq!(t.len(), 2, "el fichero cambió de tamaño: se relee y lo deshecho no sale");
        assert_eq!(t[1].texto, "Hola, dime.");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Para borrar una sesión de Gemini hay que encontrar su fichero, y el
    /// nombre solo lleva los ocho primeros del id, que pueden repetirse: manda
    /// la cabecera.
    #[test]
    fn a_gemini_session_is_found_by_its_whole_id_not_by_the_eight_in_its_file_name() {
        let tmp = std::env::temp_dir().join(format!("adeorq-gemini-busca-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let uno = "abcd1234-1111-4000-8000-000000000001";
        let dos = "abcd1234-2222-4000-8000-000000000002";
        for (apodo, id, hora) in [("demo", uno, "09-00"), ("demo-1", dos, "11-00")] {
            let chats = tmp.join(apodo).join("chats");
            std::fs::create_dir_all(&chats).unwrap();
            std::fs::write(
                chats.join(format!("session-2026-11-08T{hora}-abcd1234.jsonl")),
                cabecera_gemini(id, "main") + "\n",
            )
            .unwrap();
        }

        let p = gemini_transcript_en(&tmp, dos).expect("tendría que encontrarla");
        assert!(p.ends_with(Path::new("demo-1").join("chats").join("session-2026-11-08T11-00-abcd1234.jsonl")));
        let p = gemini_transcript_en(&tmp, uno).expect("y la otra");
        assert!(p.ends_with(Path::new("demo").join("chats").join("session-2026-11-08T09-00-abcd1234.jsonl")));
        assert!(gemini_transcript_en(&tmp, "abcd1234-3333-4000-8000-000000000003").is_none(), "mismos ocho, otro id: nada");
        assert!(gemini_transcript_en(&tmp, "abcd").is_none());
        assert!(gemini_transcript_en(&tmp, "../../x/y").is_none());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Munir pega capturas a menudo, y ese turno llega sin una palabra: solo
    /// «[Image #1] [Image #2]…». Como título no dice nada, así que el bueno es
    /// el siguiente. Salió en su disco de verdad el 2026-07-31.
    #[test]
    fn a_turn_of_only_pasted_images_is_not_a_title() {
        assert!(solo_imagenes("[Image #1] [Image #2] [Image #3]"));
        assert!(solo_imagenes("[Image #1]"));
        assert!(!solo_imagenes("[Image #1] mira esto"));
        assert!(!solo_imagenes("arréglame el buscador"));

        let lines: Vec<String> = vec![
            r#"{"type":"event_msg","payload":{"type":"user_message","message":"[Image #1] [Image #2]"}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"user_message","message":"esto de la captura no va"}}"#.into(),
        ];
        assert_eq!(codex_titulo(&lines), "esto de la captura no va");
    }

    /// Contra el disco de verdad, para comprobar de un vistazo que el lector
    /// encuentra lo que hay. Va `ignore` porque depende de que la máquina tenga
    /// Codex usado: `cargo test -- --ignored codex_de_verdad --nocapture`.
    #[test]
    #[ignore]
    fn codex_de_verdad() {
        let s = scan_codex();
        println!("sesiones de Codex encontradas: {}", s.len());
        for x in &s {
            let cuenta = if x.cuenta.is_empty() { "la de siempre" } else { x.cuenta.rsplit(['\\', '/']).next().unwrap_or_default() };
            println!("  [{}] {cuenta} · {} · {} · {} · {}", x.fuente, x.project, x.ago, x.state, x.title);
        }
    }

    /// La forma de un rollout de Codex 0.154, con los campos que importan
    /// copiados de su disco (2026-10-11) y el resto recortado.
    fn evento(tipo: &str, resto: &str) -> String {
        format!(r#"{{"timestamp":"2026-09-16T20:03:45.285Z","type":"event_msg","payload":{{"type":"{tipo}","turn_id":"t1"{resto}}}}}"#)
    }

    #[test]
    fn a_codex_turn_says_what_it_is_doing() {
        let empieza = evento("task_started", r#","model_context_window":258400"#);
        let acaba = |m: &str| evento("task_complete", &format!(r#","last_agent_message":"{m}""#));
        let corta = evento("turn_aborted", r#","reason":"interrupted""#);
        let ruido = evento("token_count", "");
        let ajustes = evento("thread_settings_applied", "");

        assert_eq!(codex_estado(&[empieza.clone(), ruido.clone()]), "a_medias");
        assert_eq!(codex_estado(&[empieza.clone(), acaba("Cambios aplicados."), ajustes]), "lista");
        assert_eq!(codex_estado(&[empieza.clone(), acaba("¿Lo conecto a Supabase?**")]), "ofrece");
        assert_eq!(codex_estado(&[empieza.clone(), corta.clone()]), "tuya", "cortado con Esc: te toca");
        assert_eq!(
            codex_estado(&[corta, empieza.clone()]),
            "a_medias",
            "manda el último: tras cortarlo le escribiste otra vez",
        );
        assert_eq!(codex_estado(&[ruido]), "", "sin eventos de turno no se adivina");
        assert_eq!(codex_estado(&[]), "");

        // Un mensaje que HABLA del evento no es el evento.
        let habla = r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"\"event_msg\" con \"task_complete\""}]}}"#;
        assert_eq!(codex_estado(&[empieza, habla.into()]), "a_medias");
    }

    /// Lo que un enjambre trae a su chat de una sesión de Codex.
    #[test]
    fn a_codex_turn_leaves_its_last_answer() {
        let empieza = evento("task_started", r#","model_context_window":258400"#);
        let acaba = |m: &str| evento("task_complete", &format!(r#","last_agent_message":"{m}""#));
        let corta = evento("turn_aborted", r#","reason":"interrupted""#);
        let habla = r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"\"event_msg\" con \"task_complete\" y \"last_agent_message\":\"mentira\""}]}}"#;

        assert_eq!(codex_respuesta(&[empieza.clone(), acaba("Cambios aplicados.")]).as_deref(), Some("Cambios aplicados."));
        assert_eq!(
            codex_respuesta(&[empieza.clone(), acaba("La primera."), empieza.clone(), acaba("  La segunda.  ")]).as_deref(),
            Some("La segunda."),
            "manda el último turno que acabó, sin espacios de sobra",
        );
        assert_eq!(
            codex_respuesta(&[empieza.clone(), acaba("Lo de antes."), empieza.clone(), corta]).as_deref(),
            Some("Lo de antes."),
            "uno a medias o cortado no deja mensaje: sigue valiendo el del que acabó",
        );
        assert_eq!(codex_respuesta(&[empieza.clone(), acaba("Algo."), empieza.clone(), acaba("")]), None, "acabó sin decir nada: no se baja al anterior");
        assert_eq!(codex_respuesta(&[empieza.clone(), habla.into()]), None, "un mensaje que habla del evento no es el evento");
        assert_eq!(codex_respuesta(&[empieza]), None);
        assert_eq!(codex_respuesta(&[]), None);
    }

    /// Con los rollouts DE VERDAD de esta máquina: que la forma que se lee aquí
    /// sea la que Codex escribe hoy. Sin Codex instalado no comprueba nada.
    ///
    /// `cargo test --lib codex_de_verdad_deja_su_respuesta -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn codex_de_verdad_deja_su_respuesta() {
        let Some(raiz) = codex_dir() else {
            println!("sin carpeta de Codex en esta máquina");
            return;
        };
        fn rollouts(d: &Path, fuera: &mut Vec<PathBuf>) {
            for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() {
                    rollouts(&p, fuera);
                } else if p.extension().and_then(|x| x.to_str()) == Some("jsonl") {
                    fuera.push(p);
                }
            }
        }
        let mut todos = Vec::new();
        rollouts(&raiz, &mut todos);
        todos.sort();
        let (mut acabados, mut con_respuesta) = (0, 0);
        for p in todos.iter().rev().take(40) {
            let Ok(lines) = read_tail(p) else { continue };
            if !matches!(codex_estado(&lines).as_str(), "lista" | "ofrece") {
                continue;
            }
            acabados += 1;
            if let Some(r) = codex_respuesta(&lines) {
                con_respuesta += 1;
                if con_respuesta <= 3 {
                    println!("{}: {}", p.file_name().unwrap().to_string_lossy(), r.chars().take(90).collect::<String>().replace('\n', " "));
                }
            }
        }
        println!("{} rollouts mirados, {acabados} con el turno acabado, {con_respuesta} con su respuesta", todos.len().min(40));
        if acabados > 0 {
            assert!(con_respuesta > 0, "hay turnos acabados y de ninguno se lee la respuesta: ha cambiado la forma del rollout");
        }
    }

    #[test]
    fn a_codex_title_comes_from_the_response_item_since_0_147() {
        let usuario = |bloques: &str| {
            format!(r#"{{"type":"response_item","payload":{{"type":"message","role":"user","content":[{bloques}]}}}}"#)
        };
        let texto = |t: &str| format!(r#"{{"type":"input_text","text":"{t}"}}"#);
        let lines = vec![
            usuario(&texto(r"<recommended_plugins>\nHere is a list")),
            usuario(&texto(r"# AGENTS.md instructions for C:\\proyectos\\ProductSea\n\n<INSTRUCTIONS>")),
            usuario(&texto(r"<environment_context>\n  <cwd>C:\\proyectos\\ProductSea</cwd>")),
            // Una captura pegada sola: lo de Codex y la imagen, sin nada escrito.
            usuario(&[
                texto(r"\n# Files mentioned by the user:\n\n## codex-clipboard.png"),
                texto(r#"<image name=[Image #1] path=\"C:\\tmp\\a.png\">"#),
                r#"{"type":"input_image","image_url":"data:…"}"#.into(),
                texto("</image>"),
            ]
            .join(",")),
            usuario(&[texto(r"organiza y estructura bien el proyecto\n"), texto("</image>")].join(",")),
        ];
        assert_eq!(codex_titulo(&lines), "organiza y estructura bien el proyecto");

        // `compacted` repite mensajes de antes: no es donde se escribió nada.
        let compactado = r#"{"type":"compacted","payload":{"replacement_history":[{"type":"message","role":"user","content":[{"type":"input_text","text":"lo de antes"}]}]}}"#;
        assert_eq!(codex_titulo(&[compactado.into()]), "");
    }

    /// Desde Codex 0.154 los subagentes llevan el `session_id` de la raíz, y el
    /// suyo propio en `id`. Aquí el del subagente se llama de forma que sale
    /// ANTES al listar la carpeta: buscando por `session_id`, la papelera se lo
    /// habría llevado a él en vez de la sesión. En Linux ese orden es el que le
    /// toque al sistema de archivos, así que no basta con que en Windows salga bien.
    #[test]
    fn a_codex_session_is_found_by_its_own_id_not_its_subagents() {
        let raiz = std::env::temp_dir().join(format!("adeorq-codex-hilo-{}", std::process::id()));
        let dia = raiz.join("2026").join("09").join("16");
        let _ = std::fs::remove_dir_all(&raiz);
        std::fs::create_dir_all(&dia).unwrap();
        let cabecera = |id: &str, padre: &str| {
            format!(
                r#"{{"type":"session_meta","payload":{{"id":"{id}","session_id":"raiz","cwd":"C:\\proyectos\\X"{padre}}}}}"#
            )
        };
        std::fs::write(dia.join("rollout-a-sub.jsonl"), cabecera("sub", r#","parent_thread_id":"raiz""#)).unwrap();
        std::fs::write(dia.join("rollout-b-raiz.jsonl"), cabecera("raiz", "")).unwrap();
        // Una versión vieja, sin `id`: ahí el hilo es el `session_id`.
        std::fs::write(dia.join("rollout-c-vieja.jsonl"), r#"{"type":"session_meta","payload":{"session_id":"vieja","cwd":"C:\\proyectos\\X"}}"#).unwrap();

        let nombre = |id: &str| codex_transcript_en(&raiz, id).map(|p| p.file_name().unwrap().to_string_lossy().into_owned());
        assert_eq!(nombre("raiz").as_deref(), Some("rollout-b-raiz.jsonl"), "la sesión, no su subagente");
        assert_eq!(nombre("sub").as_deref(), Some("rollout-a-sub.jsonl"));
        assert_eq!(nombre("vieja").as_deref(), Some("rollout-c-vieja.jsonl"));

        let ctx = codex_context_de(&dia.join("rollout-b-raiz.jsonl"), "raiz".into()).unwrap();
        assert_eq!(ctx.state, "", "sin turnos no se sabe");
        assert_eq!(ctx.percent, 0, "el contexto de Codex no se cuenta aquí");
        let _ = std::fs::remove_dir_all(&raiz);
    }

    #[test]
    fn a_codex_subagent_is_not_a_session_of_yours() {
        let dir = std::env::temp_dir().join(format!("adeorq-codex-sub-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let cabecera = |padre: &str| {
            format!(
                r#"{{"type":"session_meta","payload":{{"id":"s1","session_id":"s1","cwd":"C:\\proyectos\\Adeorq"{padre},"source":"vscode"}}}}"#
            )
        };
        let turno = [evento("task_started", ""), evento("task_complete", r#","last_agent_message":"Hecho.""#)].join("\n");

        let tuya = dir.join("rollout-tuya.jsonl");
        std::fs::write(&tuya, format!("{}\n{turno}\n", cabecera(""))).unwrap();
        let info = analyze_codex(&tuya).expect("una sesión de primer nivel sale en la lista");
        assert_eq!(info.state, "lista");
        assert_eq!(info.fuente, "codex");

        let sub = dir.join("rollout-sub.jsonl");
        std::fs::write(&sub, format!("{}\n{turno}\n", cabecera(r#","parent_thread_id":"s0""#))).unwrap();
        assert!(analyze_codex(&sub).is_none(), "un subagente o un revisor guardian es trabajo de otra sesión");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_codex_session_with_nothing_typed_has_no_title() {
        let solo_ruido: Vec<String> = vec![
            r#"{"type":"event_msg","payload":{"type":"token_count","total":10}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"user_message","message":""}}"#.into(),
        ];
        assert_eq!(codex_titulo(&solo_ruido), "");
        assert_eq!(codex_titulo(&[]), "");
    }
}

#[cfg(test)]
mod coste_tests {
    use super::*;

    /// Cuánto cuesta barrer cada cuenta, contra el disco de verdad.
    ///
    /// La pregunta de Munir (2026-08-07): «¿el lag tendrá que ver con tener dos
    /// cuentas trabajando a la vez?». Esto contesta la parte que le toca al
    /// lector de sesiones, que es lo único que crece con el número de cuentas.
    /// `cargo test --lib lo_que_cuesta_cada_cuenta -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn lo_que_cuesta_cada_cuenta() {
        use std::time::Instant;
        let live = HashSet::new();
        // Dos vueltas: la primera con la caché fría, la segunda como el panel
        // la encuentra de verdad cada 45 segundos.
        for vuelta in 1..=2 {
            let cache = SessionCache::default();
            if vuelta == 2 {
                for (cuenta, raiz) in raices_claude() {
                    let _ = escanear_raiz(&raiz, &cuenta, &cache, &live);
                }
            }
            let mut total = 0u128;
            for (cuenta, raiz) in raices_claude() {
                let t = Instant::now();
                let n = escanear_raiz(&raiz, &cuenta, &cache, &live).len();
                let ms = t.elapsed().as_millis();
                total += ms;
                println!(
                    "vuelta {vuelta} · {:<48} {n:>4} sesiones en {ms:>5} ms",
                    if cuenta.is_empty() { "~/.claude (la de siempre)" } else { &cuenta }
                );
            }
            println!("vuelta {vuelta} · TOTAL {total} ms\n");
        }
    }
}

/// Pasar UN transcript de verdad por el escáner y ver qué saca, o por qué lo
/// descarta. Para «¿por qué no sale la sesión de tal proyecto?»:
///   TRANSCRIPT="C:\Users\...\x.jsonl" cargo test --lib mira_un_transcript -- --ignored --nocapture
#[cfg(test)]
mod mira_transcript {
    use super::*;

    #[test]
    #[ignore]
    fn mira_un_transcript() {
        let ruta = std::env::var("TRANSCRIPT").expect("TRANSCRIPT=<ruta del .jsonl>");
        let path = Path::new(&ruta);
        let folder = path.parent().and_then(|p| p.file_name()).map(|f| f.to_string_lossy().into_owned()).unwrap_or_default();
        let meta = std::fs::metadata(path).expect("no existe");
        let lines = read_tail(path).expect("no se lee");
        println!("líneas en la cola: {}", lines.len());
        println!("vacío: {} · sonda propia: {} · de programa: {}", lines.is_empty(), is_own_usage_probe(&lines), es_de_programa(&lines));
        println!("último mensaje: {:?}", last_message_state(&lines));
        match analyze_uncached(path, &folder, 0, meta.len()) {
            Some(info) => println!("SALE: {}", serde_json::to_string_pretty(&info).unwrap()),
            None => println!("NO SALE"),
        }
    }
}
