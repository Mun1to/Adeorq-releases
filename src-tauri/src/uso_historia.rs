//! Lo que has trabajado con cada IA, hora a hora: los tokens de cada respuesta,
//! con su modelo, leídos de los archivos que los propios CLI ya escriben.
//!
//! Para la tarjeta de compartir tu uso y el calendario (Munir, 2026-10-17). El
//! `stats-cache.json` de Claude Code (`usage::stats_historia`) no vale para eso:
//! en su máquina lleva calculado desde el 18 de agosto, y no separa la caché.
//! Los transcripts sí van al día, y cada respuesta apunta su `usage` entero.
//!
//! Tres cosas medidas en su disco que deciden cómo se lee:
//!
//!  · Claude Code escribe UNA línea por trozo de la respuesta (lo que piensa,
//!    lo que dice, cada herramienta), todas con el mismo `message.id` y el
//!    mismo `usage`: 600 líneas eran 266 mensajes. Sin quitar los repetidos se
//!    contaba más del doble.
//!  · Un transcript puede pesar más de un gigabyte (el de esta sesión, 1,1 GB),
//!    y entre todos 4,7 GB. Se lee línea a línea, sin cargar el archivo, y se
//!    recuerda hasta dónde se llegó en cada uno: la segunda vez solo se lee lo
//!    nuevo. Lo recordado se guarda en `<datos>\uso-historia.json`.
//!  · Codex apunta en cada turno el TOTAL acumulado de la sesión
//!    (`total_token_usage`) y a veces repite el mismo evento: se suma lo que
//!    crece, no cada evento. Su `input_tokens` ya incluye lo leído de caché.
//!
//! Y el proyecto, para la tarjeta («en qué proyecto has gastado tokens», Munir,
//! el mismo día): cada línea de Claude lleva su `cwd` y Codex lo apunta en el
//! `session_meta`. Se guarda tal cual y se convierte en la raíz del proyecto al
//! devolverlo, mirando el disco: una subcarpeta cuenta para su repositorio, un
//! worktree para el repositorio del que sale, y el scratchpad de una sesión de
//! Claude Code (`Temp\claude\C--proyectos-Adeorq\<sesión>\scratchpad`) para el
//! proyecto de esa sesión. En su máquina, octubre: el 63 % en Adeorq.
//!
//! La hora va en UTC (`AAAA-MM-DDTHH`) y el día lo pone la ventana con su zona
//! horaria, que es la única que la conoce bien (los cambios de hora incluidos).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, TryLockError};

/// Lo trabajado en una hora con un modelo en una carpeta.
#[derive(Clone, Default, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cubo {
    /// En UTC, `AAAA-MM-DDTHH`.
    pub hora: String,
    /// El CLI: `claude` o `codex`.
    pub cli: String,
    /// El id del modelo tal cual (`claude-opus-5-5`, `gpt-5.6-terra`).
    pub modelo: String,
    /// Dónde se trabajó. En lo leído, la carpeta tal cual la apunta el CLI; en
    /// lo que devuelve `uso_historia`, la raíz de su proyecto. Vacía si la
    /// respuesta no lo dice.
    #[serde(default)]
    pub carpeta: String,
    /// Entrada nueva, sin lo leído de caché.
    pub entrada: u64,
    pub salida: u64,
    pub cache_leida: u64,
    pub cache_escrita: u64,
    pub respuestas: u64,
    /// De qué cuenta salió: `cliente|carpeta`, la misma clave que `claveDe` en
    /// `lib/cuota.ts`. Solo en lo que devuelve `uso_historia`; lo leído de cada
    /// archivo no la guarda porque un archivo es de la cuenta en cuya carpeta vive.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub cuenta: String,
}

/// Una sesión: de qué CLI es y entre qué horas trabajó.
#[derive(Clone, Default, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sesion {
    pub cli: String,
    pub desde: String,
    pub hasta: String,
    /// De qué cuenta, como `Cubo::cuenta`: la pone `historia_con` al juntarlas,
    /// no se guarda (el archivo puede cambiar de cuenta, el relevo).
    #[serde(default, skip_deserializing, skip_serializing_if = "String::is_empty")]
    pub cuenta: String,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Historia {
    pub cubos: Vec<Cubo>,
    pub sesiones: Vec<Sesion>,
    /// Cuántos archivos se han leído, para decir de dónde sale.
    pub archivos: usize,
}

/// Lo que se recuerda de un archivo entre una lectura y la siguiente.
#[derive(Clone, Default, Serialize, Deserialize)]
struct Leido {
    /// Hasta qué byte se leyó.
    hasta: u64,
    /// Claude: los últimos mensajes contados, para no contar dos veces los
    /// trozos de una misma respuesta.
    ids: Vec<String>,
    /// Codex: el último total visto (entrada, de caché, salida, caché escrita).
    total: [u64; 4],
    /// Codex: el modelo del último `turn_context`.
    modelo: String,
    /// Codex: la carpeta de la sesión, de su `session_meta` o su `turn_context`.
    #[serde(default)]
    carpeta: String,
    cubos: Vec<Cubo>,
    sesion: Option<Sesion>,
    /// Claude: el nombre que le puso alguien (`custom-title`) y el que le puso
    /// Claude (`ai-title`), los últimos vistos.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    titulo: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    titulo_ia: String,
    /// Claude: por dónde se habla con ella ahora (`entrypoint` de la última línea que lo dice).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    origen: String,
    /// Claude: alguien escribió dentro a mano (`promptSource: typed`).
    #[serde(default)]
    escrita: bool,
    /// Lo de arriba se ha mirado: o se leyó el archivo desde el principio, o se
    /// completó después (`completar_meta`). Lo leído antes del 2026-12-07 no lo
    /// tenía.
    #[serde(default)]
    meta: bool,
    /// Es lo que se quedó en la cuenta vieja al mudarse la conversación
    /// (`mudar_claves`): no se vuelve a leer, ni aunque su ruta reaparezca
    /// porque la conversación vuelve, hasta que esa mudanza de vuelta lo recoja.
    #[serde(default)]
    mudada: bool,
    /// Codex y Copilot: ya se buscó su título (`titulo_de_otro`), al leerla desde
    /// el principio o al completarla. Lo leído antes del 2026-12-08 no lo tenía.
    #[serde(default)]
    titulo_mirado: bool,
    /// La hora exacta de la última respuesta contada, tal cual la escribe el CLI
    /// (`2026-12-08T01:27:44.123Z`): `hasta` solo dice la hora, y en una hora
    /// caben muchas conversaciones. Lo leído antes del 2026-12-08 no lo tenía.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    ultima: String,
}

static LEIDOS: Mutex<Option<HashMap<String, Leido>>> = Mutex::new(None);

/// Las mudanzas avisadas mientras otro tenía `LEIDOS`: las aplica él al soltarlo
/// (`con_leidos`, `recoger_mudanzas`), para que el relevo no espere a una lectura larga.
static MUDANZAS: Mutex<Vec<(PathBuf, PathBuf)>> = Mutex::new(Vec::new());

/// Una cuenta de la que leer: su CLI y su carpeta (vacía = la de siempre).
#[derive(Deserialize)]
pub struct CuentaUso {
    pub provider: String,
    #[serde(default)]
    pub dir: String,
}

impl CuentaUso {
    /// `cliente|carpeta`, como `claveDe` en `lib/cuota.ts`: con ella la ventana
    /// junta los tokens de una cuenta con su porcentaje.
    fn clave(&self) -> String {
        format!("{}|{}", self.provider, self.dir)
    }
}

/// Una carpeta que leer: su CLI, la carpeta y la clave de su cuenta.
struct Raiz {
    cli: String,
    dir: PathBuf,
    cuenta: String,
}

fn casa() -> Option<PathBuf> {
    std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).ok().map(PathBuf::from)
}

/// Dónde guarda cada CLI lo que hay que leer, para una cuenta.
fn raiz_de(cuenta: &CuentaUso) -> Option<(String, PathBuf)> {
    let propia = (!cuenta.dir.trim().is_empty()).then(|| PathBuf::from(&cuenta.dir));
    match cuenta.provider.as_str() {
        "claude" => Some(("claude".into(), propia.or_else(|| casa().map(|c| c.join(".claude")))?.join("projects"))),
        "codex" => Some(("codex".into(), propia.or_else(|| casa().map(|c| c.join(".codex")))?.join("sessions"))),
        // Una carpeta por sesión con su `events.jsonl` (`linea_copilot`).
        "copilot" => Some(("copilot".into(), propia.or_else(|| casa().map(|c| c.join(".copilot")))?.join("session-state"))),
        _ => None,
    }
}

/// Los archivos que leer de todas esas cuentas, cada uno UNA vez. Dos cuentas
/// pueden apuntar a la misma carpeta escrita distinto (una con `dir` vacío, que
/// es la de siempre, y otra con `C:\Users\Muni\.claude`), y sin juntarlas se
/// sumaba dos veces todo lo que hay dentro (lo cazó la sesión del Perfil el
/// 2026-10-17). Se junta por la ruta canónica de la carpeta.
fn raices_de(cuentas: &[CuentaUso]) -> Vec<Raiz> {
    let mut vistas = std::collections::HashSet::new();
    let mut fuera = Vec::new();
    for cuenta in cuentas {
        let Some((cli, raiz)) = raiz_de(cuenta) else { continue };
        let raiz = std::fs::canonicalize(&raiz).unwrap_or(raiz);
        if vistas.insert(raiz.clone()) {
            fuera.push(Raiz { cli, dir: raiz, cuenta: cuenta.clave() });
        }
    }
    fuera
}

/// Cada archivo con su CLI y la clave de su cuenta.
fn archivos_de(raices: &[Raiz]) -> Vec<(String, PathBuf, String)> {
    let mut fuera = Vec::new();
    for r in raices {
        let mut archivos = Vec::new();
        jsonl_dentro(&r.dir, &mut archivos);
        // De una sesión de Copilot, solo su diario (`<id>/events.jsonl`): lo demás
        // que guarde no lleva tokens, y la copia de un diario que un agente deje
        // en sus `files/` contaría lo mismo dos veces.
        archivos.retain(|p| r.cli != "copilot" || (p.file_name().is_some_and(|n| n == "events.jsonl") && p.parent().and_then(Path::parent) == Some(r.dir.as_path())));
        fuera.extend(archivos.into_iter().map(|p| (r.cli.clone(), p, r.cuenta.clone())));
    }
    fuera
}

fn jsonl_dentro(dir: &Path, salida: &mut Vec<PathBuf>) {
    let Ok(entradas) = std::fs::read_dir(dir) else { return };
    for e in entradas.flatten() {
        let p = e.path();
        // Sin seguir enlaces: una carpeta enlazada fuera de la casa no es suya.
        let Ok(tipo) = e.file_type() else { continue };
        if tipo.is_dir() {
            jsonl_dentro(&p, salida);
        } else if tipo.is_file() && p.extension().is_some_and(|x| x == "jsonl") {
            salida.push(p);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn sumar(cubos: &mut Vec<Cubo>, hora: &str, cli: &str, modelo: &str, carpeta: &str, e: u64, s: u64, cl: u64, ce: u64) {
    if let Some(c) = cubos.iter_mut().find(|c| c.hora == hora && c.modelo == modelo && c.carpeta == carpeta) {
        c.entrada += e;
        c.salida += s;
        c.cache_leida += cl;
        c.cache_escrita += ce;
        c.respuestas += 1;
    } else {
        cubos.push(Cubo {
            hora: hora.into(),
            cli: cli.into(),
            modelo: modelo.into(),
            carpeta: carpeta.into(),
            entrada: e,
            salida: s,
            cache_leida: cl,
            cache_escrita: ce,
            respuestas: 1,
            cuenta: String::new(),
        });
    }
}

fn apuntar_ultima(l: &mut Leido, ts: &str) {
    if hora_de(ts).is_some() && ts > l.ultima.as_str() {
        l.ultima = ts.into();
    }
}

fn apuntar_sesion(l: &mut Leido, cli: &str, ts: &str) {
    let Some(hora) = hora_de(ts) else { return };
    apuntar_ultima(l, ts);
    match &mut l.sesion {
        Some(s) => {
            if hora < s.desde.as_str() {
                s.desde = hora.into();
            }
            if hora > s.hasta.as_str() {
                s.hasta = hora.into();
            }
        }
        None => l.sesion = Some(Sesion { cli: cli.into(), desde: hora.into(), hasta: hora.into(), ..Sesion::default() }),
    }
}

/// `AAAA-MM-DDTHH` de una marca ISO, o nada si no lo parece.
fn hora_de(ts: &str) -> Option<&str> {
    let h = ts.get(..13)?;
    (h.as_bytes().get(10) == Some(&b'T')).then_some(h)
}

fn u(v: &Value) -> u64 {
    v.as_u64().unwrap_or(0)
}

/// Lo que una línea de Claude Code dice de su conversación: su nombre, por
/// dónde se le habla y si alguien escribió dentro (la regla de
/// `sessions::es_de_programa`). Las líneas pueden pesar megas (lo que devuelve
/// una herramienta), así que el nombre solo se busca en las cortas.
fn meta_claude(l: &mut Leido, linea: &str) {
    if linea.len() < 8192 && (linea.contains("\"custom-title\"") || linea.contains("\"ai-title\"")) {
        if let Ok(v) = serde_json::from_str::<Value>(linea) {
            match (v["type"].as_str(), v["customTitle"].as_str(), v["aiTitle"].as_str()) {
                (Some("custom-title"), Some(t), _) => l.titulo = t.into(),
                (Some("ai-title"), _, Some(t)) => l.titulo_ia = t.into(),
                _ => {}
            }
        }
        return;
    }
    // El último, no el primero: una conversación que nació en la app de
    // escritorio y se retomó en una terminal gasta desde la terminal (medido el
    // 2026-12-07: tres así en una semana, que el script cuenta como «propia»).
    if let Some(i) = linea.find("\"entrypoint\":\"") {
        let resto = &linea[i + 14..];
        if let Some(fin) = resto.find('"').filter(|f| *f <= 40) {
            if l.origen != resto[..fin] {
                l.origen = resto[..fin].into();
            }
        }
    }
    if !l.escrita && linea.contains("\"promptSource\":\"typed\"") {
        l.escrita = true;
    }
}

/// Una línea de un transcript de Claude Code.
fn linea_claude(l: &mut Leido, linea: &str, es_sesion: bool) {
    if !linea.contains("\"usage\"") || !linea.contains("\"assistant\"") {
        return;
    }
    let Ok(v) = serde_json::from_str::<Value>(linea) else { return };
    if v["type"] != "assistant" {
        return;
    }
    // Un subagente «fork» empieza su archivo con la última respuesta de su
    // madre copiada, sin padre (`parentUuid: null`, tras su `fork-context-ref`):
    // esa ya cuenta en el archivo de la madre. Medido el 2026-12-07: eran las 3
    // de 7.485 respuestas que salían dos veces en la semana del 30-nov.
    if !es_sesion && v.get("parentUuid") == Some(&Value::Null) {
        return;
    }
    let m = &v["message"];
    let (Some(id), Some(modelo), Some(hora)) = (m["id"].as_str(), m["model"].as_str(), v["timestamp"].as_str().and_then(hora_de)) else {
        return;
    };
    // Las respuestas que no son de un modelo (los avisos del propio CLI) llevan
    // `<synthetic>` y ceros.
    if modelo.starts_with('<') || l.ids.iter().any(|x| x == id) {
        return;
    }
    l.ids.push(id.into());
    if l.ids.len() > 16 {
        l.ids.remove(0);
    }
    let us = &m["usage"];
    sumar(
        &mut l.cubos,
        hora,
        "claude",
        modelo,
        v["cwd"].as_str().unwrap_or(""),
        u(&us["input_tokens"]),
        u(&us["output_tokens"]),
        u(&us["cache_read_input_tokens"]),
        u(&us["cache_creation_input_tokens"]),
    );
    // La de sus subagentes también cuenta: es la conversación la que gastó.
    if es_sesion {
        apuntar_sesion(l, "claude", v["timestamp"].as_str().unwrap_or_default());
    } else {
        apuntar_ultima(l, v["timestamp"].as_str().unwrap_or_default());
    }
}

/// Una línea de un rollout de Codex.
/// Codex y Copilot no le ponen nombre a una conversación: se la llama por la
/// primera frase de quien escribió en ella (en `titulo_ia`, que es el nombre
/// que no le puso nadie). Codex escribe antes su contexto (`<environment_context>`,
/// las instrucciones), que no cuenta.
fn titulo_de_otro(l: &mut Leido, cli: &str, linea: &str) {
    let de_quien_escribe = match cli {
        "codex" => linea.contains("\"role\":\"user\"") && linea.contains("\"response_item\""),
        _ => linea.contains("\"user.message\""),
    };
    if !l.titulo_ia.is_empty() || !de_quien_escribe {
        return;
    }
    let Ok(v) = serde_json::from_str::<Value>(linea) else { return };
    let textos: Vec<&str> = match cli {
        "codex" => v["payload"]["content"].as_array().into_iter().flatten().filter_map(|c| c["text"].as_str()).collect(),
        _ => v["data"]["content"].as_str().into_iter().collect(),
    };
    if let Some(t) = textos.into_iter().find_map(primera_frase) {
        l.titulo_ia = t;
    }
}

/// La primera línea de un mensaje, si es de una persona: corta, sin el contexto
/// que mete el propio CLI.
fn primera_frase(texto: &str) -> Option<String> {
    let t = texto.trim_start();
    if t.starts_with('<') || t.starts_with("# AGENTS.md") {
        return None;
    }
    let linea = t.lines().map(str::trim).find(|l| !l.is_empty())?;
    const MAX: usize = 90;
    Some(match linea.char_indices().nth(MAX) {
        Some((i, _)) => format!("{}…", linea[..i].trim_end()),
        None => linea.to_string(),
    })
}

fn linea_codex(l: &mut Leido, linea: &str) {
    let turno = linea.contains("\"turn_context\"");
    let meta = linea.contains("\"session_meta\"");
    if !turno && !meta && !linea.contains("\"token_count\"") {
        return;
    }
    let Ok(v) = serde_json::from_str::<Value>(linea) else { return };
    let p = &v["payload"];
    if turno || meta {
        if let Some(m) = p["model"].as_str() {
            l.modelo = m.into();
        }
        if let Some(c) = p["cwd"].as_str() {
            l.carpeta = c.into();
        }
        return;
    }
    let t = &p["info"]["total_token_usage"];
    if t.is_null() {
        return;
    }
    let ahora = [u(&t["input_tokens"]), u(&t["cached_input_tokens"]), u(&t["output_tokens"]), u(&t["cache_write_input_tokens"])];
    let d: Vec<u64> = ahora.iter().zip(l.total.iter()).map(|(a, b)| a.saturating_sub(*b)).collect();
    // Un total que BAJA es otra sesión dentro del mismo archivo: cuenta entero.
    let reinicio = ahora[0] < l.total[0];
    let d = if reinicio { ahora.to_vec() } else { d };
    l.total = ahora;
    if d.iter().all(|x| *x == 0) {
        return;
    }
    let Some(hora) = v["timestamp"].as_str().and_then(hora_de) else { return };
    let modelo = if l.modelo.is_empty() { "codex".to_string() } else { l.modelo.clone() };
    // `input_tokens` ya incluye lo leído de caché: la entrada nueva es la resta.
    let carpeta = l.carpeta.clone();
    sumar(&mut l.cubos, hora, "codex", &modelo, &carpeta, d[0].saturating_sub(d[1]), d[2], d[1], d[3]);
    apuntar_sesion(l, "codex", v["timestamp"].as_str().unwrap_or_default());
}

/// Una línea del `events.jsonl` de una sesión de Copilot. Cada llamada al
/// modelo deja un `session.usage_record` con sus tokens, y el `session.start`
/// dice en qué carpeta se trabajó. Medido en su disco el 2026-12-07: sus
/// `inputTokens` ya incluyen la caché leída y la escrita (48.620 = 3 nuevos +
/// 11.234 leídos + 37.383 escritos), así que lo nuevo es la resta.
fn linea_copilot(l: &mut Leido, linea: &str) {
    let inicio = linea.contains("\"session.start\"");
    if !inicio && !linea.contains("\"session.usage_record\"") {
        return;
    }
    let Ok(v) = serde_json::from_str::<Value>(linea) else { return };
    let d = &v["data"];
    if v["type"] == "session.start" {
        if let Some(c) = d["context"]["cwd"].as_str() {
            l.carpeta = c.into();
        }
        return;
    }
    if v["type"] != "session.usage_record" {
        return;
    }
    let us = &d["usage"];
    let Some(hora) = v["timestamp"].as_str().and_then(hora_de) else { return };
    let modelo = us["model"].as_str().filter(|m| !m.is_empty()).unwrap_or("copilot").to_string();
    let (entrada, cl, ce) = (u(&us["inputTokens"]), u(&us["cacheReadTokens"]), u(&us["cacheWriteTokens"]));
    let carpeta = l.carpeta.clone();
    sumar(&mut l.cubos, hora, "copilot", &modelo, &carpeta, entrada.saturating_sub(cl + ce), u(&us["outputTokens"]), cl, ce);
    apuntar_sesion(l, "copilot", v["timestamp"].as_str().unwrap_or_default());
}

/// Lee lo nuevo de un archivo desde donde se quedó.
fn leer_lo_nuevo(path: &Path, cli: &str, l: &mut Leido) -> std::io::Result<()> {
    let largo = std::fs::metadata(path)?.len();
    if largo < l.hasta {
        // Más corto que lo leído: es otro archivo con el mismo nombre.
        *l = Leido::default();
    }
    if largo == l.hasta {
        return Ok(());
    }
    let mut f = std::fs::File::open(path)?;
    f.seek(SeekFrom::Start(l.hasta))?;
    // Leído desde el principio, lo que dice de sí misma se ve entero.
    if l.hasta == 0 {
        l.meta = true;
        l.titulo_mirado = true;
    }
    let mut r = BufReader::with_capacity(1 << 20, f);
    let es_sesion = cli == "claude" && !path.components().any(|c| c.as_os_str() == "subagents");
    let mut buf = Vec::new();
    loop {
        buf.clear();
        let n = r.read_until(b'\n', &mut buf)?;
        // Una última línea sin salto es una que se está escribiendo: se deja
        // para la próxima vuelta.
        if n == 0 || buf.last() != Some(&b'\n') {
            break;
        }
        l.hasta += n as u64;
        let linea = String::from_utf8_lossy(&buf);
        match cli {
            "claude" => {
                meta_claude(l, &linea);
                linea_claude(l, &linea, es_sesion)
            }
            "copilot" => {
                titulo_de_otro(l, "copilot", &linea);
                linea_copilot(l, &linea)
            }
            _ => {
                titulo_de_otro(l, "codex", &linea);
                linea_codex(l, &linea)
            }
        }
    }
    Ok(())
}

/// Cómo nombra Claude Code la carpeta de una sesión: todo lo que no es letra o
/// cifra pasa a `-` (`C:\proyectos\Adeorq` → `C--proyectos-Adeorq`).
fn codificar(nombre: &str) -> String {
    nombre.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

/// Lo contrario, mirando el disco. A ciegas no se puede (`taskbar-groups-fluent`
/// lleva sus propios guiones), así que en cada nivel se busca la carpeta que,
/// codificada, encaja con el principio de lo que queda. Si ya no hay ninguna
/// (un proyecto borrado), lo que queda va entero como último nombre.
fn decodificar(cod: &str) -> Option<PathBuf> {
    let b = cod.as_bytes();
    let (mut dir, mut resto) = if b.len() >= 3 && b[0].is_ascii_alphabetic() && &b[1..3] == b"--" {
        (PathBuf::from(format!("{}:\\", b[0] as char)), &cod[3..])
    } else if let Some(r) = cod.strip_prefix('-') {
        (PathBuf::from("/"), r)
    } else {
        return None;
    };
    while !resto.is_empty() {
        let mut mejor: Option<(usize, PathBuf)> = None;
        for h in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            // Un enlace a una carpeta cuenta como carpeta: en un Mac `/var`, `/tmp` y
            // `/etc` son enlaces a `/private/…`, y sin seguirlos el scratchpad de una
            // sesión que cuelga de ellos no encontraba su proyecto (la prueba
            // `la_carpeta_se_convierte_en_su_proyecto` salió en rojo en macOS).
            let es_carpeta = match h.file_type() {
                Ok(t) if t.is_dir() => true,
                Ok(t) if t.is_symlink() => std::fs::metadata(h.path()).is_ok_and(|m| m.is_dir()),
                _ => false,
            };
            if !es_carpeta {
                continue;
            }
            let n = codificar(&h.file_name().to_string_lossy());
            let encaja = resto == n || (resto.starts_with(&n) && resto.as_bytes().get(n.len()) == Some(&b'-'));
            if encaja && mejor.as_ref().is_none_or(|(largo, _)| n.len() > *largo) {
                mejor = Some((n.len(), h.path()));
            }
        }
        let Some((largo, p)) = mejor else {
            dir.push(resto);
            break;
        };
        dir = p;
        resto = resto.get(largo + 1..).unwrap_or("");
    }
    Some(dir)
}

/// El repositorio principal de un worktree, de su `.git`, que es un archivo:
/// `gitdir: C:/proyectos/Adeorq/.git/worktrees/<nombre>`.
fn principal_de_worktree(texto: &str) -> Option<PathBuf> {
    let dir = texto.trim().strip_prefix("gitdir:")?.trim().replace('\\', "/");
    let i = dir.find("/.git/worktrees/")?;
    Some(PathBuf::from(&dir[..i]).components().collect())
}

/// La raíz del proyecto de una carpeta de trabajo: el repositorio que la
/// contiene, subiendo por el disco. Sin repositorio, la carpeta misma.
fn raiz_del_proyecto(cwd: &str, temp: &Path, casa: Option<&Path>) -> PathBuf {
    let mut p: PathBuf = PathBuf::from(cwd).components().collect();
    // El scratchpad de una sesión de Claude Code es del proyecto de esa sesión.
    let cod = p.strip_prefix(temp.join("claude")).ok().and_then(|d| d.components().next()).map(|c| c.as_os_str().to_string_lossy().into_owned());
    if let Some(d) = cod.as_deref().and_then(decodificar) {
        p = d;
    }
    let mut actual = Some(p.as_path());
    while let Some(a) = actual {
        // Un `.git` en la carpeta personal o en la raíz del disco no convierte
        // todo lo que cuelga de ellas en un solo proyecto.
        let tope = Some(a) == casa || a.parent().is_none();
        if tope && a != p {
            break;
        }
        let git = a.join(".git");
        if git.is_dir() {
            return a.to_path_buf();
        }
        if git.is_file() {
            return std::fs::read_to_string(&git).ok().and_then(|t| principal_de_worktree(&t)).unwrap_or_else(|| a.to_path_buf());
        }
        if tope {
            break;
        }
        actual = a.parent();
    }
    p
}

/// El proyecto del panel de Adeorq que contiene esa raíz, si alguno lo hace.
/// Hace falta porque un repositorio puede vivir dentro de otro proyecto
/// (`C:\proyectos\Orquio\web` tiene su propio `.git`, y para él es Orquio) y
/// porque la carpeta madre puede ser también un repositorio (en su máquina,
/// `C:\proyectos` lo es): ni el de dentro ni el de fuera es «el proyecto».
fn al_proyecto<'a>(raiz: &str, proyectos: &'a [String]) -> Option<&'a str> {
    let norm = |s: &str| {
        let s = s.replace('\\', "/").trim_end_matches('/').to_string();
        if cfg!(windows) {
            s.to_lowercase()
        } else {
            s
        }
    };
    let r = norm(raiz);
    proyectos
        .iter()
        .filter(|p| {
            let p = norm(p);
            !p.is_empty() && (r == p || r.starts_with(&format!("{p}/")))
        })
        .max_by_key(|p| p.len())
        .map(String::as_str)
}

/// Lo recordado lleva la carpeta de cada respuesta desde el 2026-10-17: el
/// archivo de antes no la tenía y se lee todo otra vez, una sola vez.
/// Los archivos ya contados que se fueron del disco, de estas cuentas: lo que
/// trabajaron sigue contando. Las conversaciones de las terminales de un agente
/// van a la papelera al cerrarse (`rastros::papelera`, 2026-11-08), y tu uso no
/// puede bajar por eso.
fn idos_de<'a>(vistos: &[String], leidos: impl Iterator<Item = &'a String>, raices: &[Raiz]) -> Vec<String> {
    let presentes: std::collections::HashSet<&String> = vistos.iter().collect();
    leidos
        .filter(|k| {
            let p = Path::new(k.as_str());
            !presentes.contains(k) && raices.iter().any(|r| p.starts_with(&r.dir)) && !p.exists()
        })
        .cloned()
        .collect()
}

fn guardado() -> Option<PathBuf> {
    crate::dir_datos().ok().map(|d| d.join("uso-historia-2.json"))
}

/// Lo recordado en disco (y el archivo de antes, que ya no vale, fuera).
fn cargar() -> HashMap<String, Leido> {
    if let Ok(d) = crate::dir_datos() {
        let _ = std::fs::remove_file(d.join("uso-historia.json"));
    }
    guardado()
        .and_then(|r| std::fs::read_to_string(r).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn guardar(leidos: &HashMap<String, Leido>) {
    if let (Some(r), Ok(texto)) = (guardado(), serde_json::to_string(leidos)) {
        let tmp = r.with_extension("json.tmp");
        if std::fs::write(&tmp, texto).is_ok() {
            let _ = std::fs::rename(&tmp, &r);
        }
    }
}

/// Una conversación (o su carpeta de al lado) que se mudó de cuenta: el relevo
/// por cuota (`mcp/relevo_cuota.rs`) la mueve a la cuenta que sigue con ella,
/// con su terminal ya cerrada. Las rutas, canónicas, como las guarda esto.
///
/// Lo gastado hasta aquí se gastó en la cuenta VIEJA y ahí se queda: lo que
/// faltaba por leer se lee ya en su sitio nuevo, pero a cuenta de la vieja, y
/// lo contado se queda con la ruta vieja, que desde ahora es un archivo ido
/// (`idos_de`) de esa cuenta. La ruta nueva sigue leyendo desde donde se quedó,
/// sin nada contado: si se leyera entera, todo lo de antes saldría dos veces.
///
/// No espera a nadie: el relevo la llama antes de abrir la terminal que sigue,
/// y la primera lectura de `uso_historia` tarda un minuto. Si alguien está
/// leyendo, la aplica él al terminar.
pub fn mudada(viejo: &Path, nuevo: &Path) {
    MUDANZAS.lock().unwrap_or_else(|e| e.into_inner()).push((viejo.to_path_buf(), nuevo.to_path_buf()));
    recoger_mudanzas();
}

/// Aplica y guarda las mudanzas pendientes si lo leído está libre; si lo tiene
/// otro, las aplicará él al soltarlo.
fn recoger_mudanzas() {
    while !MUDANZAS.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
        let mut guardia = match LEIDOS.try_lock() {
            Ok(g) => g,
            Err(TryLockError::Poisoned(e)) => e.into_inner(),
            Err(TryLockError::WouldBlock) => return,
        };
        let leidos = guardia.get_or_insert_with(cargar);
        aplicar_mudanzas(leidos);
        guardar(leidos);
    }
}

/// Lo que hace todo el que usa lo leído: aplica las mudanzas pendientes antes y
/// después, lo guarda y, ya suelto, recoge las que llegaron sin encontrarlo libre.
fn con_leidos<T>(f: impl FnOnce(&mut HashMap<String, Leido>) -> T) -> T {
    let mut guardia = LEIDOS.lock().unwrap_or_else(|e| e.into_inner());
    let leidos = guardia.get_or_insert_with(cargar);
    aplicar_mudanzas(leidos);
    let fuera = f(leidos);
    aplicar_mudanzas(leidos);
    guardar(leidos);
    drop(guardia);
    // Una mudanza avisada justo antes de soltar no lo encontró libre.
    recoger_mudanzas();
    fuera
}

fn aplicar_mudanzas(leidos: &mut HashMap<String, Leido>) {
    let pendientes = std::mem::take(&mut *MUDANZAS.lock().unwrap_or_else(|e| e.into_inner()));
    for (viejo, nuevo) in pendientes {
        mudar_claves(leidos, &viejo, &nuevo);
    }
}

/// Lo de `mudada` para cada archivo que hay ahora en `nuevo` (la conversación, o
/// su carpeta de al lado con los subagentes). Solo se mudan conversaciones de
/// Claude, así que se leen como tales.
fn mudar_claves(leidos: &mut HashMap<String, Leido>, viejo: &Path, nuevo: &Path) -> bool {
    let (v, n) = (viejo.to_string_lossy().into_owned(), nuevo.to_string_lossy().into_owned());
    let mut rutas = Vec::new();
    if nuevo.is_dir() {
        jsonl_dentro(nuevo, &mut rutas);
    } else if nuevo.is_file() {
        rutas.push(nuevo.to_path_buf());
    }
    for ruta in &rutas {
        let ruta_nueva = ruta.to_string_lossy().into_owned();
        let Some(resto) = ruta_nueva.strip_prefix(n.as_str()) else { continue };
        // Lo que ya hubiera en la ruta nueva solo vale si lo dejó ahí otra
        // mudanza: la conversación vuelve a una cuenta en la que ya estuvo, y lo
        // de aquella vez sigue siendo de esa cuenta. Si no, se leyó entre el
        // `rename` y este aviso, desde el principio y a cuenta de la nueva.
        let de_antes = leidos.remove(&ruta_nueva).filter(|l| l.mudada);
        // Lo que falta por leer (todo, si nadie la había leído) se gastó en la vieja.
        let l = leidos.entry(format!("{v}{resto}")).or_default();
        let _ = leer_lo_nuevo(ruta, "claude", l);
        l.mudada = true;
        // Es la misma conversación: una sesión, no dos.
        let sesion = l.sesion.take();
        let mut sigue = Leido { cubos: Vec::new(), sesion, mudada: false, ..l.clone() };
        if let Some(antes) = de_antes {
            sigue.cubos = antes.cubos;
        }
        leidos.insert(ruta_nueva, sigue);
    }
    !rutas.is_empty()
}

/// Lo trabajado con todas esas cuentas. La primera vez lee todo (en su equipo,
/// unos 4,7 GB); las siguientes, solo lo que ha crecido. `proyectos` son las
/// carpetas de los proyectos del panel (`list_projects`): la carpeta de cada
/// cubo sale como la del proyecto que la contiene, o como la raíz de su
/// repositorio si no está en ninguno.
#[tauri::command(async)]
pub fn uso_historia(cuentas: Vec<CuentaUso>, proyectos: Option<Vec<String>>) -> Result<Historia, String> {
    let proyectos = proyectos.unwrap_or_default();
    Ok(con_leidos(|leidos| historia_con(leidos, &cuentas, &proyectos)))
}

/// Un archivo que cuenta: su clave en lo leído, su cuenta y su CLI.
struct Visto {
    clave: String,
    cuenta: String,
    cli: String,
}

/// Lee lo nuevo de cada archivo de esas cuentas y devuelve los que cuentan: los
/// que están en disco y los ya contados que se fueron (`idos_de`). El número de
/// los que están en disco va aparte, para decir de dónde sale.
fn al_dia(leidos: &mut HashMap<String, Leido>, raices: &[Raiz]) -> (Vec<Visto>, usize) {
    let mut vistos = Vec::new();
    for (cli, path, cuenta) in archivos_de(raices) {
        let clave = path.to_string_lossy().into_owned();
        let l = leidos.entry(clave.clone()).or_default();
        // Un archivo que no se deja leer se queda con lo que ya tenía, y lo que
        // dejó una mudanza en la cuenta vieja no se lee (`Leido::mudada`).
        if !l.mudada {
            let _ = leer_lo_nuevo(&path, &cli, l);
        }
        vistos.push(Visto { clave, cuenta, cli });
    }
    let en_disco = vistos.len();
    let nombres: Vec<String> = vistos.iter().map(|v| v.clave.clone()).collect();
    for ido in idos_de(&nombres, leidos.keys(), raices) {
        let r = raices.iter().find(|r| Path::new(&ido).starts_with(&r.dir));
        let (cuenta, cli) = r.map(|r| (r.cuenta.clone(), r.cli.clone())).unwrap_or_default();
        vistos.push(Visto { clave: ido, cuenta, cli });
    }
    (vistos, en_disco)
}

/// Convierte la carpeta de trabajo de un cubo en la de su proyecto, recordando
/// las ya vistas: cada carpeta se mira en el disco una sola vez por llamada.
struct Proyectos<'a> {
    lista: &'a [String],
    vistas: HashMap<String, String>,
    temp: PathBuf,
    casa: Option<PathBuf>,
}

impl<'a> Proyectos<'a> {
    fn new(lista: &'a [String]) -> Self {
        Proyectos { lista, vistas: HashMap::new(), temp: std::env::temp_dir(), casa: casa() }
    }

    fn de(&mut self, cwd: &str) -> String {
        if cwd.is_empty() {
            return String::new();
        }
        let (lista, temp, casa) = (self.lista, &self.temp, self.casa.as_deref());
        self.vistas
            .entry(cwd.to_string())
            .or_insert_with(|| {
                let r = raiz_del_proyecto(cwd, temp, casa).to_string_lossy().into_owned();
                al_proyecto(&r, lista).map(str::to_string).unwrap_or(r)
            })
            .clone()
    }
}

/// Lo de `uso_historia` sin disco propio: lee lo nuevo de cada archivo sobre
/// `leidos` y lo junta por hora, modelo, proyecto y cuenta.
fn historia_con(leidos: &mut HashMap<String, Leido>, cuentas: &[CuentaUso], proyectos: &[String]) -> Historia {
    let (vistos, archivos) = al_dia(leidos, &raices_de(cuentas));
    let mut raices = Proyectos::new(proyectos);
    let mut todos: HashMap<(String, String, String, String), Cubo> = HashMap::new();
    let mut sesiones = Vec::new();
    for Visto { clave, cuenta, .. } in &vistos {
        let Some(l) = leidos.get(clave) else { continue };
        for c in &l.cubos {
            let raiz = raices.de(&c.carpeta);
            // En Windows `C:\proyectos\adeorq` y `C:\proyectos\Adeorq` son la misma.
            let junta = if cfg!(windows) { raiz.to_lowercase() } else { raiz.clone() };
            let t = todos.entry((c.hora.clone(), c.modelo.clone(), junta, cuenta.clone())).or_insert_with(|| Cubo {
                hora: c.hora.clone(),
                cli: c.cli.clone(),
                modelo: c.modelo.clone(),
                carpeta: raiz,
                cuenta: cuenta.clone(),
                ..Cubo::default()
            });
            t.entrada += c.entrada;
            t.salida += c.salida;
            t.cache_leida += c.cache_leida;
            t.cache_escrita += c.cache_escrita;
            t.respuestas += c.respuestas;
        }
        if let Some(s) = &l.sesion {
            sesiones.push(Sesion { cuenta: cuenta.clone(), ..s.clone() });
        }
    }
    let mut cubos: Vec<Cubo> = todos.into_values().collect();
    cubos.sort_by(|a, b| a.hora.cmp(&b.hora).then(a.modelo.cmp(&b.modelo)).then(a.carpeta.cmp(&b.carpeta)).then(a.cuenta.cmp(&b.cuenta)));
    Historia { cubos, sesiones, archivos }
}

// ── En qué se fue: por conversación ─────────────────────────────────────────

/// Lo que gastó una conversación con un modelo, en su hilo o en sus subagentes.
#[derive(Serialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Gasto {
    pub modelo: String,
    pub subagentes: bool,
    pub entrada: u64,
    pub salida: u64,
    pub cache_leida: u64,
    pub cache_escrita: u64,
    pub respuestas: u64,
}

/// Una conversación con lo que gastó en el tramo pedido. Si se mudó de cuenta
/// (el relevo por cuota), sale una vez por cuenta, cada una con lo suyo.
#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Conversacion {
    pub id: String,
    pub cli: String,
    /// «cliente|carpeta», como `Cubo::cuenta`.
    pub cuenta: String,
    pub proyecto: String,
    /// El nombre que le pusieron, o si no el que le puso Claude.
    pub titulo: String,
    /// `delegada` (la abrió otra sesión, un bot o un encargo), `programa` (la
    /// lanzó un programa y nadie escribió dentro), `escritorio` (la app de
    /// escritorio de Claude) o `propia`. La misma regla que `scripts/cuota-por-terminal.mjs`.
    pub clase: String,
    /// Quién la abrió, si fue otro: la sesión madre, el bot o el encargo.
    pub abierta_por: String,
    /// El nombre de su terminal, si la abrió un agente.
    pub nombre: String,
    /// La primera y la última hora con gasto dentro del tramo (UTC, como `Cubo::hora`).
    pub desde: String,
    pub hasta: String,
    /// La hora exacta de su última respuesta, si cae dentro del tramo (UTC, como
    /// la escribe el CLI); vacía si se leyó antes de apuntarla, y entonces vale `hasta`.
    pub ultima: String,
    pub gastos: Vec<Gasto>,
}

/// Quién abrió una conversación, sacado de `delegadas.json` y de los rastros.
#[derive(Clone, Default, Debug)]
pub struct Abierta {
    pub por: String,
    pub nombre: String,
}

/// De qué conversación es un archivo: Claude la nombra en su archivo o en la
/// carpeta de sus subagentes, Codex al final del nombre del suyo y Copilot en
/// la carpeta de su sesión.
fn conversacion_de(raiz: &Raiz, ruta: &Path) -> String {
    let partes: Vec<String> = ruta.strip_prefix(&raiz.dir).map(|r| r.iter().map(|c| c.to_string_lossy().into_owned()).collect()).unwrap_or_default();
    let tallo = ruta.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    match raiz.cli.as_str() {
        "claude" => partes.get(1).map(|p| p.trim_end_matches(".jsonl").to_string()).unwrap_or(tallo),
        "copilot" => partes.first().cloned().unwrap_or(tallo),
        // `rollout-2026-12-01T10-00-00-<uuid>`: el uuid, que es lo que la retoma.
        _ => tallo.get(tallo.len().saturating_sub(36)..).filter(|_| tallo.len() > 36).map(str::to_string).unwrap_or(tallo),
    }
}

/// Lo que dice de sí misma una conversación de Claude leída antes de que esto
/// lo apuntara: el principio (si alguien escribió) y el final (por dónde se le
/// habla, su último nombre). No es todo el archivo, pero sí donde está eso casi siempre.
fn completar_meta(ruta: &Path, cli: &str, l: &mut Leido) {
    use std::io::{Read, Seek, SeekFrom};
    const TROZO: u64 = 512 * 1024;
    let Ok(mut f) = std::fs::File::open(ruta) else { return };
    let largo = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mut leer_tramo = |desde: u64, l: &mut Leido| {
        let mut buf = Vec::new();
        if f.seek(SeekFrom::Start(desde)).is_ok() && (&mut f).take(TROZO).read_to_end(&mut buf).is_ok() {
            // El primer trozo de un tramo del medio y el último pueden ser líneas a medias: no parsean y no cuentan.
            for linea in String::from_utf8_lossy(&buf).lines() {
                if cli == "claude" {
                    meta_claude(l, linea);
                } else {
                    titulo_de_otro(l, cli, linea);
                }
            }
        }
    };
    leer_tramo(0, l);
    if largo > TROZO {
        leer_tramo(largo.saturating_sub(TROZO).max(TROZO), l);
    }
    l.meta = true;
    l.titulo_mirado = true;
}

/// Quién abrió cada conversación: lo que guarda Adeorq de cada terminal que
/// abrió un agente (`delegadas.json`, una o dos semanas) y los rastros que
/// dejaron al cerrarlas (para siempre), que dicen «La abrió …».
pub fn abiertas_de(datos: &Path) -> HashMap<String, Abierta> {
    let mut fuera: HashMap<String, Abierta> = HashMap::new();
    for e in std::fs::read_dir(datos.join("rastros")).into_iter().flatten().flatten() {
        let Ok(md) = std::fs::read_to_string(e.path()) else { continue };
        let id = md.lines().find_map(|l| l.strip_prefix("- Conversación: `")).and_then(|r| r.split('`').next());
        let abre = md.lines().find_map(|l| l.strip_prefix("- La abrió ")).map(|r| r.split(" y la cerró").next().unwrap_or(r).trim());
        let (Some(id), Some(abre)) = (id, abre) else { continue };
        // «la sesión «Orquio General»» se queda en su nombre; «el panel 3» es un
        // número de aquel arranque, que ya no dice nada.
        let por = abre.split_once('«').and_then(|(_, r)| r.split_once('»')).map_or("otra sesión", |(n, _)| n);
        let nombre = md.lines().find_map(|l| l.strip_prefix("# Rastro de «")).and_then(|r| r.rsplit_once('»')).map_or("", |(n, _)| n);
        fuera.insert(id.to_string(), Abierta { por: por.to_string(), nombre: nombre.to_string() });
    }
    let libro: HashMap<String, Value> =
        std::fs::read_to_string(datos.join("delegadas.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    for (id, d) in libro {
        let campo = |k: &str| d[k].as_str().filter(|s| !s.is_empty()).map(str::to_string);
        let por = campo("madre_nombre").or_else(|| campo("madre_bot")).or_else(|| campo("programado").map(|p| format!("el encargo programado {p}")));
        let a = fuera.entry(id).or_default();
        if let Some(p) = por {
            a.por = p;
        }
        if let Some(n) = campo("nombre") {
            a.nombre = n;
        }
        if a.por.is_empty() {
            a.por = "otra sesión".into();
        }
    }
    fuera
}

/// Lo de `uso_conversaciones` sin disco propio. `desde` y `hasta` son horas
/// UTC como las de `Cubo::hora`, las dos dentro.
fn conversaciones_con(
    leidos: &mut HashMap<String, Leido>,
    cuentas: &[CuentaUso],
    proyectos: &[String],
    desde: &str,
    hasta: &str,
    abiertas: &HashMap<String, Abierta>,
) -> Vec<Conversacion> {
    let raices = raices_de(cuentas);
    let (vistos, _) = al_dia(leidos, &raices);
    let mut proy = Proyectos::new(proyectos);
    let mut por_conv: HashMap<(String, String, String), Conversacion> = HashMap::new();
    let dentro = |h: &str| h >= desde && (hasta.is_empty() || h <= hasta);
    for Visto { clave, cuenta, cli } in &vistos {
        let ruta = Path::new(clave);
        let Some(raiz) = raices.iter().find(|r| ruta.starts_with(&r.dir)) else { continue };
        let Some(l) = leidos.get_mut(clave) else { continue };
        if !l.cubos.iter().any(|c| dentro(&c.hora)) {
            continue;
        }
        let id = conversacion_de(raiz, ruta);
        let de_sub = cli == "claude" && ruta.components().any(|c| c.as_os_str() == "subagents");
        let falta = if cli == "claude" { !de_sub && !l.meta } else { l.titulo_ia.is_empty() && !l.titulo_mirado };
        if falta && ruta.exists() {
            completar_meta(ruta, cli, l);
        }
        let c = por_conv.entry((cuenta.clone(), cli.clone(), id.clone())).or_insert_with(|| Conversacion {
            id: id.clone(),
            cli: cli.clone(),
            cuenta: cuenta.clone(),
            ..Conversacion::default()
        });
        // El proyecto es el de la conversación, no el de sus subagentes: estos
        // solo lo ponen si ella no lo dice.
        let carpeta = l.cubos.iter().rev().map(|c| c.carpeta.as_str()).find(|c| !c.is_empty()).unwrap_or(&l.carpeta);
        if !carpeta.is_empty() && (!de_sub || c.proyecto.is_empty()) {
            c.proyecto = proy.de(carpeta);
        }
        if !de_sub {
            c.titulo = if l.titulo.is_empty() { l.titulo_ia.clone() } else { l.titulo.clone() };
            c.clase = match (l.origen.as_str(), l.escrita) {
                ("sdk-cli", false) => "programa",
                ("claude-desktop", _) => "escritorio",
                _ => "propia",
            }
            .into();
        }
        if hora_de(&l.ultima).is_some_and(dentro) && l.ultima > c.ultima {
            c.ultima = l.ultima.clone();
        }
        for cubo in l.cubos.iter().filter(|c| dentro(&c.hora)) {
            if c.desde.is_empty() || cubo.hora < c.desde {
                c.desde = cubo.hora.clone();
            }
            if cubo.hora > c.hasta {
                c.hasta = cubo.hora.clone();
            }
            let g = match c.gastos.iter_mut().position(|g| g.modelo == cubo.modelo && g.subagentes == de_sub) {
                Some(i) => &mut c.gastos[i],
                None => {
                    c.gastos.push(Gasto { modelo: cubo.modelo.clone(), subagentes: de_sub, ..Gasto::default() });
                    c.gastos.last_mut().expect("recién añadido")
                }
            };
            g.entrada += cubo.entrada;
            g.salida += cubo.salida;
            g.cache_leida += cubo.cache_leida;
            g.cache_escrita += cubo.cache_escrita;
            g.respuestas += cubo.respuestas;
        }
    }
    let mut fuera: Vec<Conversacion> = por_conv.into_values().collect();
    for c in &mut fuera {
        if c.clase.is_empty() {
            c.clase = "propia".into();
        }
        if let Some(a) = abiertas.get(&c.id) {
            c.clase = "delegada".into();
            c.abierta_por = a.por.clone();
            c.nombre = a.nombre.clone();
        }
        c.gastos.sort_by(|a, b| a.subagentes.cmp(&b.subagentes).then(a.modelo.cmp(&b.modelo)));
    }
    fuera.sort_by(|a, b| b.hasta.cmp(&a.hasta).then(a.id.cmp(&b.id)).then(a.cuenta.cmp(&b.cuenta)));
    fuera
}

/// En qué se fue el uso de esas cuentas entre `desde` y `hasta` (horas UTC,
/// `2026-12-07T09`; sin `hasta`, hasta ahora): una fila por conversación y
/// cuenta, con quién la abrió, su proyecto y lo gastado por modelo, separando
/// el hilo de sus subagentes. Lee lo mismo que `uso_historia` y lo deja leído
/// para la siguiente.
#[tauri::command(async)]
pub fn uso_conversaciones(cuentas: Vec<CuentaUso>, proyectos: Option<Vec<String>>, desde: String, hasta: Option<String>) -> Result<Vec<Conversacion>, String> {
    let abiertas = crate::dir_datos().map(|d| abiertas_de(&d)).unwrap_or_default();
    let proyectos = proyectos.unwrap_or_default();
    Ok(con_leidos(|leidos| conversaciones_con(leidos, &cuentas, &proyectos, &desde, hasta.as_deref().unwrap_or(""), &abiertas)))
}

#[cfg(test)]
mod pruebas {
    use super::*;

    /// Las dos carreras de una mudanza, con la carpeta de subagentes al lado: lo
    /// que nadie leyó antes de mudarse sigue siendo de la vieja, y una lectura que
    /// cae entre el `rename` y el aviso no lo cuenta dos veces.
    #[test]
    fn una_mudanza_a_medias_ni_se_cuenta_dos_veces_ni_se_va_a_la_nueva() {
        let base = carpeta("mudanza-carrera");
        let (a, b) = (base.join("a"), base.join("b"));
        let dir = |r: &Path| r.join("projects").join("C--demo");
        let cuentas = [CuentaUso { provider: "claude".into(), dir: a.to_string_lossy().into_owned() }, CuentaUso { provider: "claude".into(), dir: b.to_string_lossy().into_owned() }];
        let anadir = |f: &Path, id: &str, e: u64| {
            use std::io::Write;
            let mut f = std::fs::OpenOptions::new().create(true).append(true).open(f).unwrap();
            writeln!(f, "{}", respuesta(id, "claude-opus-5-5", "2026-12-07T20:00:00.000Z", e, 0, 0, 0)).unwrap();
        };
        let canon = |p: &Path| std::fs::canonicalize(p).unwrap();
        for (n, lectura_en_medio) in [("s1", false), ("s2", true)] {
            std::fs::create_dir_all(dir(&a).join(n).join("subagents")).unwrap();
            std::fs::create_dir_all(dir(&b)).unwrap();
            let mut leidos = HashMap::new();
            // Gastada en A y nunca leída: nadie abrió el Perfil ni la pestaña Uso.
            anadir(&dir(&a).join(format!("{n}.jsonl")), "m1", 1);
            anadir(&dir(&a).join(n).join("subagents").join("agent-1.jsonl"), "x1", 10);
            let (viejo, lado_viejo) = (canon(&dir(&a).join(format!("{n}.jsonl"))), canon(&dir(&a).join(n)));
            std::fs::rename(dir(&a).join(format!("{n}.jsonl")), dir(&b).join(format!("{n}.jsonl"))).unwrap();
            std::fs::rename(dir(&a).join(n), dir(&b).join(n)).unwrap();
            if lectura_en_medio {
                historia_con(&mut leidos, &cuentas, &[]);
            }
            assert!(mudar_claves(&mut leidos, &viejo, &canon(&dir(&b).join(format!("{n}.jsonl")))));
            assert!(mudar_claves(&mut leidos, &lado_viejo, &canon(&dir(&b).join(n))));
            anadir(&dir(&b).join(format!("{n}.jsonl")), "m2", 100);
            let h = historia_con(&mut leidos, &cuentas, &[]);
            assert_eq!((de_la_cuenta(&h, &a), de_la_cuenta(&h, &b)), ((11, 2), (100, 1)), "{n}");
            std::fs::remove_dir_all(dir(&b)).unwrap();
        }
        assert!(!mudar_claves(&mut HashMap::new(), &base.join("nada.jsonl"), &base.join("otra.jsonl")));
    }

    /// Lo que suma cada cuenta en una historia: (entrada, respuestas).
    fn de_la_cuenta(h: &Historia, dir: &Path) -> (u64, u64) {
        let clave = format!("claude|{}", dir.to_string_lossy());
        h.cubos.iter().filter(|c| c.cuenta == clave).fold((0, 0), |(e, r), c| (e + c.entrada, r + c.respuestas))
    }

    /// Cada cuenta lleva lo suyo, y lo gastado antes de mudarse de cuenta (lo que
    /// aún no se había leído también) se queda en la vieja: ni se pierde ni sale
    /// dos veces. Y si vuelve a la primera, lo de entonces sigue siendo de ella.
    #[test]
    fn lo_gastado_antes_de_mudarse_se_queda_en_la_cuenta_vieja() {
        let base = carpeta("mudada");
        let (a, b) = (base.join("a"), base.join("b"));
        for r in [&a, &b] {
            std::fs::create_dir_all(r.join("projects").join("C--demo")).unwrap();
        }
        let cuentas = [CuentaUso { provider: "claude".into(), dir: a.to_string_lossy().into_owned() }, CuentaUso { provider: "claude".into(), dir: b.to_string_lossy().into_owned() }];
        let en_a = a.join("projects").join("C--demo").join("s1.jsonl");
        let en_b = b.join("projects").join("C--demo").join("s1.jsonl");
        let anadir = |f: &Path, id: &str, e: u64| {
            use std::io::Write;
            let mut f = std::fs::OpenOptions::new().create(true).append(true).open(f).unwrap();
            writeln!(f, "{}", respuesta(id, "claude-opus-5-5", "2026-12-07T20:00:00.000Z", e, 0, 0, 0)).unwrap();
        };
        let canon = |p: &Path| std::fs::canonicalize(p).unwrap();
        let mut leidos = HashMap::new();

        anadir(&en_a, "m1", 1);
        historia_con(&mut leidos, &cuentas, &[]);
        // Lo último antes de cerrarse la terminal, sin leer todavía.
        anadir(&en_a, "m2", 10);
        let viejo = canon(&en_a);
        std::fs::rename(&en_a, &en_b).unwrap();
        assert!(mudar_claves(&mut leidos, &viejo, &canon(&en_b)));
        anadir(&en_b, "m3", 100);
        let h = historia_con(&mut leidos, &cuentas, &[]);
        assert_eq!((de_la_cuenta(&h, &a), de_la_cuenta(&h, &b)), ((11, 2), (100, 1)));
        assert_eq!(h.sesiones.len(), 1, "es una conversación, no dos");

        let viejo = canon(&en_b);
        std::fs::rename(&en_b, &en_a).unwrap();
        assert!(mudar_claves(&mut leidos, &viejo, &canon(&en_a)));
        anadir(&en_a, "m4", 1000);
        let h = historia_con(&mut leidos, &cuentas, &[]);
        assert_eq!((de_la_cuenta(&h, &a), de_la_cuenta(&h, &b)), ((1011, 3), (100, 1)));

        // Y en «en qué se fue», la misma conversación sale una vez por cuenta, con lo suyo.
        let convs = conversaciones_con(&mut leidos, &cuentas, &[], "2026-12-07T00", "", &HashMap::new());
        let por_cuenta: Vec<(bool, u64)> = convs.iter().map(|c| (c.cuenta.ends_with(&*b.to_string_lossy()), c.gastos.iter().map(|g| g.entrada).sum())).collect();
        assert_eq!(convs.len(), 2);
        assert!(convs.iter().all(|c| c.id == "s1"));
        assert!(por_cuenta.contains(&(false, 1011)) && por_cuenta.contains(&(true, 100)));
        std::fs::remove_dir_all(&base).ok();
    }

    /// Una fila por conversación: su nombre, por dónde nació, su proyecto, el
    /// hilo aparte de sus subagentes, quién la abrió si fue otro, y solo lo
    /// gastado dentro del tramo.
    #[test]
    fn en_que_se_fue_cada_conversacion() {
        let base = carpeta("conversaciones");
        let proy = base.join("projects").join("C--demo");
        std::fs::create_dir_all(proy.join("s1").join("subagents")).unwrap();
        let cuentas = [CuentaUso { provider: "claude".into(), dir: base.to_string_lossy().into_owned() }];
        let escribir = |ruta: PathBuf, lineas: &[String]| std::fs::write(ruta, lineas.join("\n") + "\n").unwrap();
        // Un repositorio de verdad: una carpeta inventada colgaría del de quien la lance.
        std::fs::create_dir_all(base.join("Demo").join(".git")).unwrap();
        let cwd = serde_json::to_string(&base.join("Demo").join("src")).unwrap();
        let typed = r#"{"type":"user","entrypoint":"sdk-cli","promptSource":"typed","cwd":"C:\\proyectos\\Demo","timestamp":"2026-12-07T09:00:00.000Z"}"#;
        let titulo = r#"{"type":"ai-title","aiTitle":"Arreglar el lienzo","sessionId":"s1"}"#;
        let sdk = r#"{"type":"user","entrypoint":"sdk-cli","promptSource":"sdk","cwd":"C:\\proyectos\\Demo","timestamp":"2026-12-07T09:00:00.000Z"}"#;
        escribir(
            proy.join("s1.jsonl"),
            &[
                typed.into(),
                respuesta("a0", "claude-opus-5-5", "2026-12-06T23:00:00.000Z", 9999, 0, 0, 0),
                respuesta("a1", "claude-opus-5-5", "2026-12-07T09:10:00.000Z", 5, 50, 500, 5000).replacen(r#""type":"assistant""#, &format!(r#""type":"assistant","cwd":{cwd}"#), 1),
                titulo.into(),
            ],
        );
        escribir(proy.join("s1").join("subagents").join("agent-x.jsonl"), &[respuesta("b1", "claude-sonnet-5-5", "2026-12-07T10:00:00.000Z", 7, 70, 0, 0)]);
        escribir(proy.join("s2.jsonl"), &[sdk.into(), respuesta("c1", "claude-opus-5-5", "2026-12-07T11:00:00.000Z", 1, 1, 0, 0)]);
        escribir(proy.join("s3.jsonl"), &[sdk.into(), respuesta("d1", "claude-opus-5-5", "2026-12-07T12:00:00.000Z", 2, 2, 0, 0)]);
        let abiertas: HashMap<String, Abierta> = [("s3".to_string(), Abierta { por: "Adeorq General".into(), nombre: "lienzo · medir".into() })].into_iter().collect();

        let convs = conversaciones_con(&mut HashMap::new(), &cuentas, &[], "2026-12-07T00", "2026-12-07T23", &abiertas);
        let de = |id: &str| convs.iter().find(|c| c.id == id).unwrap();
        let s1 = de("s1");
        assert_eq!((s1.titulo.as_str(), s1.clase.as_str(), s1.desde.as_str(), s1.hasta.as_str()), ("Arreglar el lienzo", "propia", "2026-12-07T09", "2026-12-07T10"));
        assert_eq!(s1.ultima, "2026-12-07T10:00:00.000Z", "la última respuesta es la de su subagente, al minuto");
        assert_eq!(de("s3").ultima, "2026-12-07T12:00:00.000Z");
        assert!(s1.proyecto.ends_with("Demo"), "{}", s1.proyecto);
        let hilo = Gasto { modelo: "claude-opus-5-5".into(), subagentes: false, entrada: 5, salida: 50, cache_leida: 500, cache_escrita: 5000, respuestas: 1 };
        let sub = Gasto { modelo: "claude-sonnet-5-5".into(), subagentes: true, entrada: 7, salida: 70, respuestas: 1, ..Gasto::default() };
        assert_eq!(s1.gastos, vec![hilo, sub], "lo de antes del tramo (a0) no entra");
        assert_eq!(de("s2").clase, "programa", "nació por el SDK y nadie escribió dentro");
        let s3 = de("s3");
        assert_eq!((s3.clase.as_str(), s3.abierta_por.as_str(), s3.nombre.as_str()), ("delegada", "Adeorq General", "lienzo · medir"));

        // Leída antes de que esto apuntara su nombre: se completa al pedirla.
        let mut leidos = HashMap::new();
        historia_con(&mut leidos, &cuentas, &[]);
        let clave = std::fs::canonicalize(proy.join("s1.jsonl")).unwrap().to_string_lossy().into_owned();
        let l = leidos.get_mut(&clave).unwrap();
        (l.titulo_ia, l.origen, l.escrita, l.meta) = (String::new(), String::new(), false, false);
        let convs = conversaciones_con(&mut leidos, &cuentas, &[], "2026-12-07T00", "", &abiertas);
        assert_eq!(convs.iter().find(|c| c.id == "s1").unwrap().titulo, "Arreglar el lienzo");
        std::fs::remove_dir_all(&base).ok();
    }

    /// Los rastros de las terminales que cerró un agente dicen quién las abrió;
    /// `delegadas.json`, además, el nombre de su madre mientras lo recuerda.
    #[test]
    fn quien_abrio_cada_conversacion() {
        let base = carpeta("abiertas");
        std::fs::create_dir_all(base.join("rastros")).unwrap();
        let rastro = |n: &str, md: &str| std::fs::write(base.join("rastros").join(n), md).unwrap();
        rastro("a.md", "# Rastro de «web · medir»\n\n- Conversación: `aaaa-1` (se retoma…)\n- La abrió el panel 3 y la cerró el panel 1 (números de ese arranque de Adeorq)\n");
        rastro("b.md", "# Rastro de «b»\n\n- Conversación: `bbbb-2` (se retoma…)\n- La abrió la sesión «Orquio General» y la cerró Munir con la X\n");
        rastro("c.md", "# Rastro de «c»\n\n- Conversación: `cccc-3` (se retoma…)\n- Siguió en una terminal nueva\n");
        std::fs::write(base.join("delegadas.json"), r#"{"aaaa-1":{"nombre":"web · medir","madre_nombre":"Adeorq General","panel":3,"arranque":1,"abierta_ms":1},"dddd-4":{"nombre":"x","panel":1,"arranque":1,"abierta_ms":1}}"#).unwrap();
        let a = abiertas_de(&base);
        assert_eq!((a["aaaa-1"].por.as_str(), a["aaaa-1"].nombre.as_str()), ("Adeorq General", "web · medir"));
        assert_eq!(a["bbbb-2"].por, "Orquio General");
        assert!(!a.contains_key("cccc-3"), "un relevo no es una delegada");
        assert_eq!(a["dddd-4"].por, "otra sesión");
        std::fs::remove_dir_all(&base).ok();
    }

    /// La prueba contra los transcripts de verdad de quien la lanza: lo que suma
    /// cada cuenta entre dos horas UTC, leyendo todo desde cero y sin guardar
    /// nada. La lanza y la compara con `scripts/cuota-por-terminal.mjs`
    /// `node scripts/laboratorio/uso-por-cuenta-cuadra.mjs`.
    #[test]
    #[ignore]
    fn por_cuenta_de_verdad() {
        let desde = std::env::var("ADEORQ_USO_DESDE").unwrap_or_default();
        let hasta = std::env::var("ADEORQ_USO_HASTA").unwrap_or_else(|_| "9999".into());
        let mut cuentas: Vec<CuentaUso> = ["claude", "codex", "copilot"].into_iter().map(|p| CuentaUso { provider: p.into(), dir: String::new() }).collect();
        // Las que añadió Adeorq: una carpeta con `projects` es de Claude, con `sessions`, de Codex.
        for e in std::fs::read_dir(crate::dir_datos().unwrap().join("accounts")).into_iter().flatten().flatten() {
            let d = e.path();
            let provider = if d.join("projects").is_dir() { "claude" } else if d.join("sessions").is_dir() { "codex" } else { continue };
            cuentas.push(CuentaUso { provider: provider.into(), dir: d.to_string_lossy().into_owned() });
        }
        let reloj = std::time::Instant::now();
        let mut leidos = HashMap::new();
        let h = historia_con(&mut leidos, &cuentas, &[]);
        let mut por_cuenta: std::collections::BTreeMap<&str, [u64; 5]> = Default::default();
        for c in h.cubos.iter().filter(|c| c.hora.as_str() >= desde.as_str() && c.hora.as_str() <= hasta.as_str()) {
            let t = por_cuenta.entry(&c.cuenta).or_default();
            for (i, v) in [c.entrada, c.salida, c.cache_leida, c.cache_escrita, c.respuestas].into_iter().enumerate() {
                t[i] += v;
            }
        }
        for (cuenta, t) in por_cuenta {
            println!(
                "CUADRA {}",
                serde_json::json!({ "cuenta": cuenta, "entrada": t[0], "salida": t[1], "cacheLeida": t[2], "cacheEscrita": t[3], "respuestas": t[4] })
            );
        }
        println!("{} archivos en {:.1} s", h.archivos, reloj.elapsed().as_secs_f64());

        // «En qué se fue», de la cuenta principal de Claude y por clase: lo que
        // la cuadra compara con el reparto del script.
        let abiertas = abiertas_de(&crate::dir_datos().unwrap());
        let convs = conversaciones_con(&mut leidos, &cuentas, &[], &desde, &hasta, &abiertas);
        // Con `ADEORQ_USO_VOLCAR=<ruta>`, lo que recibe la ventana tal cual: las
        // horas del tramo y las conversaciones desde cada hora de
        // `ADEORQ_USO_VOLCAR_DESDES` (separadas por comas), o desde `desde`.
        if let Ok(ruta) = std::env::var("ADEORQ_USO_VOLCAR") {
            let desdes = std::env::var("ADEORQ_USO_VOLCAR_DESDES").unwrap_or_else(|_| desde.clone());
            let por_desde: serde_json::Map<String, Value> = desdes
                .split(',')
                .map(|d| (d.to_string(), serde_json::to_value(conversaciones_con(&mut leidos, &cuentas, &[], d, &hasta, &abiertas)).unwrap()))
                .collect();
            let cubos: Vec<&Cubo> = h.cubos.iter().filter(|c| c.hora.as_str() >= desde.as_str() && c.hora.as_str() <= hasta.as_str()).collect();
            let todo = serde_json::json!({ "cubos": cubos, "sesiones": h.sesiones, "conversaciones": por_desde });
            std::fs::write(&ruta, todo.to_string()).unwrap();
            println!("volcado en {ruta}");
        }
        let mut por_clase: std::collections::BTreeMap<&str, [u64; 6]> = Default::default();
        for c in convs.iter().filter(|c| c.cuenta == "claude|") {
            let t = por_clase.entry(&c.clase).or_default();
            t[5] += 1;
            for g in &c.gastos {
                for (i, v) in [g.entrada, g.salida, g.cache_leida, g.cache_escrita, g.respuestas].into_iter().enumerate() {
                    t[i] += v;
                }
            }
        }
        for (clase, t) in por_clase {
            println!(
                "CLASE {}",
                serde_json::json!({ "clase": clase, "entrada": t[0], "salida": t[1], "cacheLeida": t[2], "cacheEscrita": t[3], "respuestas": t[4], "conversaciones": t[5] })
            );
        }
    }

    /// Codex y Copilot se llaman por la primera frase de quien escribió, sin el
    /// contexto que mete Codex delante ni lo que va después del primer renglón.
    #[test]
    fn codex_y_copilot_se_llaman_por_su_primera_frase() {
        let mut l = Leido::default();
        titulo_de_otro(&mut l, "codex", r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>\n  <cwd>C:\\demo</cwd>\n</environment_context>"}]}}"#);
        assert_eq!(l.titulo_ia, "", "el contexto de Codex no es un título");
        titulo_de_otro(&mut l, "codex", r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"  Arregla el login\ny luego los tests"}]}}"#);
        titulo_de_otro(&mut l, "codex", r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Otra cosa"}]}}"#);
        assert_eq!(l.titulo_ia, "Arregla el login", "la primera, y solo su primer renglón");

        let mut l = Leido::default();
        let largo = "ñ".repeat(120);
        titulo_de_otro(&mut l, "copilot", &format!(r#"{{"type":"user.message","data":{{"content":"{largo}\n\n[adeorq] Te abrió esta terminal otro agente."}}}}"#));
        assert_eq!(l.titulo_ia, format!("{}…", "ñ".repeat(90)), "corto, y cortado por una letra entera");
    }

    fn respuesta(id: &str, modelo: &str, ts: &str, e: u64, s: u64, cl: u64, ce: u64) -> String {
        format!(
            r#"{{"type":"assistant","timestamp":"{ts}","message":{{"id":"{id}","model":"{modelo}","usage":{{"input_tokens":{e},"output_tokens":{s},"cache_read_input_tokens":{cl},"cache_creation_input_tokens":{ce}}}}}}}"#
        )
    }

    fn carpeta(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("adeorq-uso-{n}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Lo que un subagente «fork» copia de su madre al nacer no se cuenta otra vez
    /// en él; lo suyo, sí.
    #[test]
    fn la_copia_de_un_fork_no_cuenta_en_el_subagente() {
        let copia = respuesta("msg_madre", "claude-opus-5-5", "2026-11-30T02:14:09.000Z", 1, 900, 0, 0).replacen('{', r#"{"parentUuid":null,"isSidechain":true,"#, 1);
        let suya = respuesta("msg_hijo", "claude-opus-5-5", "2026-11-30T02:14:11.000Z", 2, 30, 0, 0).replacen('{', r#"{"parentUuid":"e6123e82","isSidechain":true,"#, 1);
        let mut l = Leido::default();
        linea_claude(&mut l, &copia, false);
        linea_claude(&mut l, &suya, false);
        assert_eq!((l.cubos.len(), l.cubos[0].salida), (1, 30));
        // En el archivo de una conversación, una respuesta sin padre sí cuenta.
        let mut l = Leido::default();
        linea_claude(&mut l, &copia, true);
        assert_eq!(l.cubos[0].salida, 900);
    }

    /// Los trozos de una respuesta llevan el mismo id y el mismo uso: una vez.
    #[test]
    fn una_respuesta_partida_en_lineas_cuenta_una_vez() {
        let mut l = Leido::default();
        for _ in 0..3 {
            linea_claude(&mut l, &respuesta("msg_1", "claude-opus-5-5", "2026-10-17T05:12:00.000Z", 10, 20, 300, 4), true);
        }
        linea_claude(&mut l, &respuesta("msg_2", "claude-opus-5-5", "2026-10-17T05:40:00.000Z", 1, 2, 3, 0), true);
        linea_claude(&mut l, &respuesta("msg_3", "<synthetic>", "2026-10-17T05:41:00.000Z", 0, 0, 0, 0), true);
        assert_eq!(l.cubos.len(), 1);
        let c = &l.cubos[0];
        assert_eq!((c.hora.as_str(), c.entrada, c.salida, c.cache_leida, c.cache_escrita, c.respuestas), ("2026-10-17T05", 11, 22, 303, 4, 2));
        assert_eq!(l.sesion, Some(Sesion { cli: "claude".into(), desde: "2026-10-17T05".into(), hasta: "2026-10-17T05".into(), ..Sesion::default() }));
    }

    /// La misma hora y el mismo modelo en dos carpetas son dos cubos, y Codex
    /// toma la carpeta de su `session_meta`.
    #[test]
    fn cada_respuesta_apunta_su_carpeta() {
        let mut l = Leido::default();
        let con_cwd = |id: &str, cwd: &str| respuesta(id, "claude-opus-5-5", "2026-10-17T05:12:00.000Z", 1, 1, 1, 1).replacen('{', &format!(r#"{{"cwd":{},"#, serde_json::to_string(cwd).unwrap()), 1);
        linea_claude(&mut l, &con_cwd("a", r"C:\proyectos\Adeorq"), true);
        linea_claude(&mut l, &con_cwd("b", r"C:\proyectos\Adeorq"), true);
        linea_claude(&mut l, &con_cwd("c", r"C:\proyectos\Orquio"), true);
        let carpetas: Vec<(&str, u64)> = l.cubos.iter().map(|c| (c.carpeta.as_str(), c.respuestas)).collect();
        assert_eq!(carpetas, [(r"C:\proyectos\Adeorq", 2), (r"C:\proyectos\Orquio", 1)]);

        let mut l = Leido::default();
        linea_codex(&mut l, r#"{"timestamp":"2026-10-16T21:00:00.000Z","type":"session_meta","payload":{"cwd":"C:\\proyectos\\ProductSea"}}"#);
        linea_codex(&mut l, r#"{"timestamp":"2026-10-16T21:01:00.000Z","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":10,"cached_input_tokens":0,"output_tokens":5,"cache_write_input_tokens":0}}}}"#);
        assert_eq!(l.cubos[0].carpeta, r"C:\proyectos\ProductSea");
    }

    /// Una subcarpeta cuenta para su repositorio, un worktree para el
    /// principal, el scratchpad de una sesión para el proyecto de la sesión
    /// (con espacios y guiones en el nombre) y lo que no está en ningún
    /// repositorio, para sí mismo. También un proyecto que ya no existe.
    #[test]
    fn la_carpeta_se_convierte_en_su_proyecto() {
        let base = carpeta("raiz");
        let repo = base.join("mi proyecto-x");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::create_dir_all(repo.join("src")).unwrap();
        let wt = repo.join(".claude").join("worktrees").join("rama");
        std::fs::create_dir_all(wt.join("src")).unwrap();
        std::fs::write(wt.join(".git"), format!("gitdir: {}/.git/worktrees/rama\n", repo.to_string_lossy().replace('\\', "/"))).unwrap();
        std::fs::create_dir_all(base.join("suelta").join("sub")).unwrap();
        let temp = base.join("tmp");
        let scratch = |p: &Path| temp.join("claude").join(codificar(&p.to_string_lossy())).join("sesion").join("scratchpad");
        let raiz = |p: &Path| raiz_del_proyecto(&p.to_string_lossy(), &temp, Some(&base));

        assert_eq!(raiz(&repo.join("src")), repo);
        assert_eq!(raiz(&wt.join("src")), repo);
        assert_eq!(raiz(&scratch(&repo)), repo);
        assert_eq!(raiz(&base.join("suelta").join("sub")), base.join("suelta").join("sub"));
        assert_eq!(raiz(&scratch(&base.join("borrado"))), base.join("borrado"));
        std::fs::remove_dir_all(&base).ok();
    }

    /// Un enlace a una carpeta se atraviesa: en un Mac `/var` y `/tmp` lo son, y
    /// el scratchpad de una sesión cuelga de ahí.
    #[cfg(unix)]
    #[test]
    fn decodificar_atraviesa_los_enlaces_a_carpetas() {
        let base = carpeta("enlace");
        let real = base.join("real-x");
        std::fs::create_dir_all(real.join("dentro-y")).unwrap();
        std::os::unix::fs::symlink(&real, base.join("atajo")).unwrap();
        let esperado = base.join("atajo").join("dentro-y");
        assert_eq!(decodificar(&codificar(&esperado.to_string_lossy())), Some(esperado));
        std::fs::remove_dir_all(&base).ok();
    }

    /// La misma carpeta escrita de tres formas es una sola: sus archivos salen
    /// una vez, no tres.
    #[test]
    fn dos_cuentas_con_la_misma_carpeta_no_suman_dos_veces() {
        let base = carpeta("dobles");
        let claude = base.join(".claude");
        std::fs::create_dir_all(claude.join("projects").join("p")).unwrap();
        std::fs::write(claude.join("projects").join("p").join("s.jsonl"), "").unwrap();
        let cuenta = |dir: String| CuentaUso { provider: "claude".into(), dir };
        let tal_cual = claude.to_string_lossy().into_owned();
        let cuentas = [cuenta(tal_cual.clone()), cuenta(format!("{tal_cual}{}", std::path::MAIN_SEPARATOR)), cuenta(base.join(".").join(".claude").to_string_lossy().into_owned())];
        assert_eq!(archivos_de(&raices_de(&cuentas)).len(), 1);
        std::fs::remove_dir_all(&base).ok();
    }

    /// Una conversación que se va a la papelera sigue contando; una de otra
    /// cuenta, no.
    #[test]
    fn lo_contado_de_un_archivo_que_se_fue_sigue_contando() {
        let base = carpeta("idos");
        let claude = base.join(".claude");
        let p = claude.join("projects").join("p");
        std::fs::create_dir_all(&p).unwrap();
        std::fs::write(p.join("sigue.jsonl"), "").unwrap();
        let cuentas = [CuentaUso { provider: "claude".into(), dir: claude.to_string_lossy().into_owned() }];
        let raices = raices_de(&cuentas);
        let vistos: Vec<String> = archivos_de(&raices).into_iter().map(|(_, f, _)| f.to_string_lossy().into_owned()).collect();
        let raiz = &raices[0].dir;
        let ida = raiz.join("p").join("a-la-papelera.jsonl").to_string_lossy().into_owned();
        let de_otra = base.join("otra").join("projects").join("x.jsonl").to_string_lossy().into_owned();
        let leidos = [vistos[0].clone(), ida.clone(), de_otra];
        assert_eq!(idos_de(&vistos, leidos.iter(), &raices), vec![ida]);
        std::fs::remove_dir_all(&base).ok();
    }

    /// Un repositorio dentro de un proyecto cuenta para el proyecto, y la
    /// carpeta madre (aunque sea un repositorio) no es ninguno.
    #[test]
    fn un_repositorio_dentro_cuenta_para_su_proyecto() {
        let proyectos = [r"C:\proyectos\Orquio".to_string(), r"C:\proyectos\Orquio-Core".to_string(), r"C:\proyectos\Adeorq\".to_string()];
        assert_eq!(al_proyecto(r"C:\proyectos\Orquio\web", &proyectos), Some(r"C:\proyectos\Orquio"));
        assert_eq!(al_proyecto(r"C:\proyectos\Orquio-Core", &proyectos), Some(r"C:\proyectos\Orquio-Core"));
        assert_eq!(al_proyecto(r"C:\proyectos\Adeorq", &proyectos), Some(r"C:\proyectos\Adeorq\"));
        assert_eq!(al_proyecto(r"C:\proyectos", &proyectos), None);
        assert_eq!(al_proyecto(r"C:\proyectos\OrquioWeb", &proyectos), None);
    }

    /// Copilot: cada `session.usage_record` cuenta una vez, con la entrada nueva
    /// sin las cachés, y la carpeta sale de su `session.start`. Las líneas, con la
    /// forma de las de su disco del 2026-12-07.
    #[test]
    fn copilot_cuenta_cada_llamada_con_su_carpeta() {
        let mut l = Leido::default();
        linea_copilot(&mut l, r#"{"type":"session.start","data":{"sessionId":"s","context":{"cwd":"C:\\proyectos\\Orquio"}},"timestamp":"2026-11-24T21:32:07.185Z"}"#);
        let llamada = |ts: &str, e: u64, s: u64, cl: u64, ce: u64| {
            format!(r#"{{"type":"session.usage_record","data":{{"usage":{{"model":"gpt-6-luna","inputTokens":{e},"outputTokens":{s},"cacheReadTokens":{cl},"cacheWriteTokens":{ce}}}}},"timestamp":"{ts}"}}"#)
        };
        linea_copilot(&mut l, &llamada("2026-11-24T21:35:11.449Z", 48_620, 79, 11_234, 37_383));
        linea_copilot(&mut l, &llamada("2026-11-24T21:40:00.000Z", 50_000, 100, 49_000, 900));
        linea_copilot(&mut l, r#"{"type":"assistant.message","data":{"content":"inputTokens"},"timestamp":"2026-11-24T21:41:00.000Z"}"#);
        assert_eq!(l.cubos.len(), 1);
        let c = &l.cubos[0];
        assert_eq!(
            (c.cli.as_str(), c.modelo.as_str(), c.carpeta.as_str(), c.entrada, c.salida, c.cache_leida, c.cache_escrita, c.respuestas),
            ("copilot", "gpt-6-luna", r"C:\proyectos\Orquio", 103, 179, 60_234, 38_283, 2)
        );
    }

    /// Codex: se suma lo que crece el total, y un evento repetido no suma.
    #[test]
    fn codex_suma_lo_que_crece_el_total() {
        let mut l = Leido::default();
        let ctx = r#"{"timestamp":"2026-10-16T21:00:00.000Z","type":"turn_context","payload":{"model":"gpt-5.6-terra"}}"#;
        let tc = |ts: &str, e: u64, c: u64, s: u64| format!(r#"{{"timestamp":"{ts}","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":{e},"cached_input_tokens":{c},"output_tokens":{s},"cache_write_input_tokens":0}}}}}}}}"#);
        linea_codex(&mut l, ctx);
        linea_codex(&mut l, &tc("2026-10-16T21:01:00.000Z", 1000, 800, 50));
        linea_codex(&mut l, &tc("2026-10-16T21:02:00.000Z", 1000, 800, 50));
        linea_codex(&mut l, &tc("2026-10-16T22:05:00.000Z", 1500, 1100, 70));
        assert_eq!(l.cubos.len(), 2);
        let c = &l.cubos[0];
        assert_eq!((c.modelo.as_str(), c.entrada, c.cache_leida, c.salida, c.respuestas), ("gpt-5.6-terra", 200, 800, 50, 1));
        let c = &l.cubos[1];
        assert_eq!((c.hora.as_str(), c.entrada, c.cache_leida, c.salida), ("2026-10-16T22", 200, 300, 20));
    }

    /// Contra los archivos de verdad de quien lo lanza, sin guardar nada:
    /// cuánto tarda la primera lectura y qué sale por CLI y modelo.
    ///   cargo test --lib uso_historia::pruebas::con_los_datos_de_verdad -- --ignored --nocapture
    #[test]
    #[ignore]
    fn con_los_datos_de_verdad() {
        let reloj = std::time::Instant::now();
        let mut por_modelo: HashMap<String, [u64; 5]> = HashMap::new();
        let mut por_proyecto_octubre: HashMap<String, u64> = HashMap::new();
        let (temp, casa) = (std::env::temp_dir(), casa());
        let proyectos: Vec<String> = std::fs::read_dir(crate::workspace::raiz_de(None)).into_iter().flatten().flatten().filter(|e| e.path().is_dir()).map(|e| e.path().to_string_lossy().into_owned()).collect();
        let mut archivos = 0;
        for cuenta in [CuentaUso { provider: "claude".into(), dir: String::new() }, CuentaUso { provider: "codex".into(), dir: String::new() }] {
            let Some((cli, raiz)) = raiz_de(&cuenta) else { continue };
            let mut lista = Vec::new();
            jsonl_dentro(&raiz, &mut lista);
            for p in lista {
                let mut l = Leido::default();
                let _ = leer_lo_nuevo(&p, &cli, &mut l);
                archivos += 1;
                for c in l.cubos {
                    if c.hora.starts_with("2026-10") {
                        let r = if c.carpeta.is_empty() {
                            "(sin carpeta)".into()
                        } else {
                            let r = raiz_del_proyecto(&c.carpeta, &temp, casa.as_deref()).to_string_lossy().into_owned();
                            al_proyecto(&r, &proyectos).map(str::to_string).unwrap_or(r)
                        };
                        *por_proyecto_octubre.entry(r).or_default() += c.entrada + c.salida + c.cache_leida + c.cache_escrita;
                    }
                    let t = por_modelo.entry(c.modelo).or_default();
                    t[0] += c.entrada;
                    t[1] += c.salida;
                    t[2] += c.cache_leida;
                    t[3] += c.cache_escrita;
                    t[4] += c.respuestas;
                }
            }
        }
        println!("{archivos} archivos en {:.1} s", reloj.elapsed().as_secs_f64());
        let mut filas: Vec<_> = por_modelo.into_iter().collect();
        filas.sort_by_key(|(_, t)| std::cmp::Reverse(t[0] + t[1] + t[2] + t[3]));
        for (m, t) in filas {
            println!("{m}: entrada {} · salida {} · caché leída {} · caché escrita {} · {} respuestas", t[0], t[1], t[2], t[3], t[4]);
        }
        let mut proyectos: Vec<_> = por_proyecto_octubre.into_iter().collect();
        proyectos.sort_by_key(|(_, t)| std::cmp::Reverse(*t));
        for (p, t) in proyectos.iter().take(8) {
            println!("octubre, {p}: {} M", t / 1_000_000);
        }
    }

    /// Lo que se añade a un archivo se lee la vez siguiente, sin contar dos
    /// veces lo de antes, y una línea a medio escribir espera.
    #[test]
    fn se_lee_solo_lo_nuevo() {
        let d = carpeta("nuevo");
        let f = d.join("s.jsonl");
        std::fs::write(&f, format!("{}\n", respuesta("a", "claude-sonnet-5-5", "2026-10-17T01:00:00.000Z", 1, 1, 1, 1))).unwrap();
        let mut l = Leido::default();
        leer_lo_nuevo(&f, "claude", &mut l).unwrap();
        let mut texto = std::fs::read_to_string(&f).unwrap();
        texto.push_str(&format!("{}\n", respuesta("b", "claude-sonnet-5-5", "2026-10-17T01:30:00.000Z", 2, 2, 2, 2)));
        texto.push_str(r#"{"type":"assistant","timestamp":"2026-10-17T01:31"#);
        std::fs::write(&f, &texto).unwrap();
        leer_lo_nuevo(&f, "claude", &mut l).unwrap();
        assert_eq!(l.cubos[0].entrada, 3);
        assert_eq!(l.cubos[0].respuestas, 2);
        assert!(l.hasta < texto.len() as u64, "la línea a medio escribir no se da por leída");
        std::fs::remove_dir_all(&d).ok();
    }
}
