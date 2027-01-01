// El historial de la «Pantalla» del móvil cuando el agente pinta a pantalla
// completa.
//
// Munir, 2026-10-16, desde el móvil: «el modo pantalla se sigue sin ver nada
// del historial, casi nada del historial de la terminal». Su Claude Code va con
// el renderizador de pantalla completa (`tui: fullscreen`), que dibuja en la
// pantalla alternativa: ahí xterm no guarda nada por encima de lo que se ve, y
// lo de antes solo existe dentro de Claude Code, que lo vuelve a pintar desde
// su transcript cuando subes con la rueda. Así que el historial se saca de ese
// mismo transcript, en el orden en que pasó: lo que escribiste, lo que dijo y
// cada herramienta que usó entre medias. El móvil lo pinta encima de la
// pantalla viva y lo corta donde esta empieza.
//
// Aparte del modo chat (`sessions::conversacion_de`) porque aquí importa el
// ORDEN, que allí se pierde al juntar un turno entero en una burbuja.

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::sessions::{es_fontaneria, hacia_atras, id_valido, lineas_entre, lo_tuyo, transcript_de, Linea, Tramo, TOPE_LO_DE_ANTES};

/// Una pieza del historial, en el orden del transcript.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum Pieza {
    /// Lo que escribiste tú.
    Tu { x: String },
    /// Lo que dijo el agente.
    Dice { x: String },
    /// Una herramienta: su nombre y lo que se le pasó, como lo pinta la
    /// terminal («Bash(git status)»). Sin el resultado: a pantalla completa
    /// Claude Code también los pliega, y es lo que más pesaría por datos.
    Uso { n: String, d: String },
}

/// Una pieza y el byte del transcript en que empieza su línea: por ahí se piden las
/// de antes, y se sabe cuáles ya se tienen. Las de una misma línea lo comparten.
#[derive(Clone, Debug, Serialize)]
pub struct EnSuSitio {
    #[serde(flatten)]
    pub pieza: Pieza,
    pub p: u64,
}

/// Hasta dónde se insiste hacia atrás si no cabían las piezas pedidas (casi todo
/// un transcript son resultados).
const TOPE: u64 = 48_000_000;
/// Un mensaje muy largo del agente se corta: es la pantalla, no el archivo.
const TOPE_TEXTO: usize = 6_000;

/// Las piezas de una línea de transcript, sumadas a `out`.
pub(crate) fn una_linea(out: &mut Vec<EnSuSitio>, p: u64, linea: &str) {
    let Ok(v) = serde_json::from_str::<Value>(linea) else { return };
    let mut poner = |pieza| out.push(EnSuSitio { pieza, p });
    if let Some(texto) = lo_tuyo(&v) {
        return poner(Pieza::Tu { x: recortar(&texto) });
    }
    // Lo de los subagentes no es de esta terminal.
    if v["type"] != "assistant" || v["isSidechain"].as_bool().unwrap_or(false) || v["isMeta"].as_bool().unwrap_or(false) {
        return;
    }
    for b in v["message"]["content"].as_array().into_iter().flatten() {
        match b["type"].as_str() {
            Some("text") => {
                let texto = b["text"].as_str().unwrap_or_default().trim();
                if !texto.is_empty() && !es_fontaneria(texto) {
                    poner(Pieza::Dice { x: recortar(texto) });
                }
            }
            Some("tool_use") => {
                let (n, d) = uso_en_terminal(b["name"].as_str().unwrap_or("?"), &b["input"]);
                poner(Pieza::Uso { n, d });
            }
            _ => {}
        }
    }
}

fn sumar(out: &mut Vec<EnSuSitio>, lineas: &[Linea]) {
    lineas.iter().for_each(|l| una_linea(out, l.en, &l.texto));
}

/// Las últimas `max`, sin partir las de una línea: a las que se fueran ya no se
/// llegaría pidiendo las de antes.
fn dejar(piezas: &mut Vec<EnSuSitio>, max: usize) {
    let mut sobran = piezas.len().saturating_sub(max);
    while sobran > 0 && piezas[sobran].p == piezas[sobran - 1].p {
        sobran -= 1;
    }
    piezas.drain(..sobran);
}

fn recortar(s: &str) -> String {
    if s.chars().count() <= TOPE_TEXTO {
        return s.to_owned();
    }
    let corte: String = s.chars().take(TOPE_TEXTO).collect();
    format!("{corte}…")
}

/// En una línea y sin saltos, con su tope.
fn en_una_linea(s: &str, max: usize) -> String {
    let limpio = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if limpio.chars().count() <= max {
        return limpio;
    }
    let corte: String = limpio.chars().take(max).collect();
    format!("{corte}…")
}

/// Las tres últimas partes de una ruta: la carpeta da el contexto que el
/// nombre suelto no da, y la ruta entera de Windows no cabe en un móvil.
fn cola_de_ruta(p: &str) -> String {
    let partes: Vec<&str> = p.split(['/', '\\']).filter(|s| !s.is_empty()).collect();
    partes[partes.len().saturating_sub(3)..].join("/")
}

/// Cómo pinta la terminal una herramienta: el nombre y, entre paréntesis, lo
/// que la distingue de las demás llamadas a la misma.
pub fn uso_en_terminal(name: &str, input: &Value) -> (String, String) {
    let cadena = |k: &str| input[k].as_str().unwrap_or_default();
    if let Some(resto) = name.strip_prefix("mcp__") {
        let (srv, tool) = resto.split_once("__").unwrap_or((resto, ""));
        return (format!("{srv} · {tool}"), String::new());
    }
    let d = match name {
        // El comando, no su descripción: es lo que se ve en la terminal.
        "Bash" | "PowerShell" => en_una_linea(cadena("command").lines().next().unwrap_or_default(), 100),
        "Read" | "Edit" | "Write" | "NotebookEdit" => cola_de_ruta(cadena("file_path")),
        "Grep" | "Glob" => en_una_linea(cadena("pattern"), 80),
        "WebFetch" => en_una_linea(cadena("url"), 80),
        "WebSearch" => en_una_linea(cadena("query"), 80),
        "Task" | "Agent" => en_una_linea(cadena("description"), 80),
        "Skill" => en_una_linea(cadena("skill"), 60),
        _ => String::new(),
    };
    (name.to_owned(), d)
}

/// Lo leído de un transcript, para no volver a leerlo entero cada 3 s.
struct Leida {
    path: PathBuf,
    hasta: u64,
    piezas: Vec<EnSuSitio>,
}
static LEIDAS: Mutex<Vec<Leida>> = Mutex::new(Vec::new());
const LEIDAS_MAX: usize = 3;

/// Las de un archivo, para el banco de la conversación de verdad.
#[cfg(test)]
pub(crate) fn del_archivo(path: &Path, max: usize) -> std::io::Result<Vec<EnSuSitio>> {
    piezas_de(path, max)
}

fn piezas_de(path: &Path, max: usize) -> std::io::Result<Vec<EnSuSitio>> {
    let size = std::fs::metadata(path)?.len();
    let mut leidas = LEIDAS.lock().unwrap_or_else(|e| e.into_inner());
    // Ya leído y solo ha crecido: se suma lo nuevo.
    if let Some(i) = leidas.iter().position(|l| l.path == path && l.hasta <= size) {
        let mut l = leidas.remove(i);
        if l.hasta < size {
            let (lineas, hasta) = lineas_entre(path, l.hasta, size, false)?;
            sumar(&mut l.piezas, &lineas);
            l.hasta = hasta;
            dejar(&mut l.piezas, max);
        }
        let piezas = l.piezas.clone();
        leidas.insert(0, l);
        return Ok(piezas);
    }
    let (piezas, Tramo { hasta, .. }) = piezas_hasta(path, size, TOPE, max)?;
    leidas.retain(|l| l.path != path);
    leidas.insert(0, Leida { path: path.to_owned(), hasta, piezas: piezas.clone() });
    leidas.truncate(LEIDAS_MAX);
    Ok(piezas)
}

/// Las últimas `max` piezas de antes de `size`, y lo que se ha leído para tenerlas.
fn piezas_hasta(path: &Path, size: u64, tope: u64, max: usize) -> std::io::Result<(Vec<EnSuSitio>, Tramo)> {
    let mut piezas = Vec::new();
    let tramo = hacia_atras(path, size, tope, |lineas| {
        piezas.clear();
        sumar(&mut piezas, lineas);
        piezas.len() >= max
    })?;
    dejar(&mut piezas, max);
    Ok((piezas, tramo))
}

fn el_transcript(cwd: &str, sesion: &str) -> Result<PathBuf, String> {
    // El id viaja en una ruta: sin esto, «../../algo» leería cualquier archivo.
    if !id_valido(sesion) {
        return Err("id de sesión no válido".into());
    }
    transcript_de(cwd, Some(sesion)).ok_or_else(|| "esa conversación no está en el disco".into())
}

/// El historial de una sesión de Claude Code: sus últimas `max` piezas.
pub fn de_sesion(cwd: &str, sesion: &str, max: usize) -> Result<Vec<EnSuSitio>, String> {
    piezas_de(&el_transcript(cwd, sesion)?, max).map_err(|e| e.to_string())
}

/// Las de antes de una que ya se tiene (`p`), para subir sin que se acabe: las `max`
/// de delante y por dónde se sigue pidiendo (0, no hay más).
pub fn de_antes(cwd: &str, sesion: &str, p: u64, max: usize) -> Result<(Vec<EnSuSitio>, u64), String> {
    antes_de(&el_transcript(cwd, sesion)?, p, max).map_err(|e| e.to_string())
}

fn antes_de(path: &Path, p: u64, max: usize) -> std::io::Result<(Vec<EnSuSitio>, u64)> {
    let (piezas, tramo) = piezas_hasta(path, p.min(std::fs::metadata(path)?.len()), TOPE_LO_DE_ANTES, max)?;
    let desde = if piezas.len() < max { tramo.desde } else { piezas[0].p };
    Ok((piezas, desde))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn piezas(lineas: &[&str]) -> Vec<Pieza> {
        let mut out = Vec::new();
        lineas.iter().for_each(|l| una_linea(&mut out, 0, l));
        out.into_iter().map(|x| x.pieza).collect()
    }

    #[test]
    fn guarda_el_orden_de_texto_y_herramientas() {
        let p = piezas(&[
            r#"{"type":"user","message":{"content":"arregla el menú"}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Miro el código."}]}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"git status\ngit log","description":"Ver el estado"}}]}}"#,
            r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"M a.ts"}]}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"C:\\proyectos\\Adeorq\\src\\lib\\movil.ts"}}]}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Ya está."}]}}"#,
        ]);
        assert_eq!(
            p,
            vec![
                Pieza::Tu { x: "arregla el menú".into() },
                Pieza::Dice { x: "Miro el código.".into() },
                Pieza::Uso { n: "Bash".into(), d: "git status".into() },
                Pieza::Uso { n: "Read".into(), d: "src/lib/movil.ts".into() },
                Pieza::Dice { x: "Ya está.".into() },
            ]
        );
    }

    #[test]
    fn deja_fuera_lo_que_no_escribio_nadie() {
        let p = piezas(&[
            r#"{"type":"user","message":{"content":"<system-reminder>x</system-reminder>"}}"#,
            r#"{"type":"user","isMeta":true,"message":{"content":"cuerpo de una skill"}}"#,
            r#"{"type":"user","isCompactSummary":true,"message":{"content":"resumen"}}"#,
            r#"{"type":"assistant","isSidechain":true,"message":{"content":[{"type":"text","text":"de un subagente"}]}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"pienso"}]}}"#,
            r#"no es json"#,
        ]);
        assert!(p.is_empty(), "{p:?}");
    }

    /// Lo escrito con el agente a media faena (`queued_command`) va en su sitio,
    /// y los avisos que llegan por la misma cola no los escribió nadie.
    #[test]
    fn lo_escrito_a_mitad_de_turno_va_en_orden() {
        let p = piezas(&[
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"a.ts"}}]}}"#,
            r#"{"type":"attachment","attachment":{"type":"queued_command","prompt":"[móvil] para, así no","origin":{"kind":"human"},"humanTurn":true}}"#,
            r#"{"type":"attachment","attachment":{"type":"queued_command","prompt":[{"type":"text","text":"[Image #1] mira"},{"type":"image","source":{}}],"origin":{"kind":"human"},"humanTurn":true}}"#,
            r#"{"type":"attachment","attachment":{"type":"queued_command","prompt":"<task-notification>x</task-notification>","origin":{"kind":"task-notification"}}}"#,
            r#"{"type":"attachment","attachment":{"type":"queued_command","prompt":"[adeorq] Aviso de tus terminales: hecho","origin":{"kind":"human"},"humanTurn":true}}"#,
            r#"{"type":"user","origin":{"kind":"task-notification"},"message":{"content":"<task-notification>y</task-notification>"}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Paro."}]}}"#,
        ]);
        assert_eq!(
            p,
            vec![
                Pieza::Uso { n: "Read".into(), d: "a.ts".into() },
                Pieza::Tu { x: "[móvil] para, así no".into() },
                Pieza::Tu { x: "[Image #1] mira".into() },
                Pieza::Dice { x: "Paro.".into() },
            ]
        );
    }

    /// Subiendo de tanda en tanda no se pierde ni se repite nada, aunque una línea
    /// traiga varias piezas y la tanda acabe en medio de ella.
    #[test]
    fn lo_de_antes_llega_hasta_el_principio_sin_partir_una_linea() {
        use std::io::Write;
        let dir = std::env::temp_dir().join("adeorq-historia-antes");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("s.jsonl");
        let mut f = std::fs::File::create(&p).unwrap();
        let mut todo = Vec::new();
        for i in 0..60 {
            writeln!(f, r#"{{"type":"assistant","message":{{"content":[{{"type":"text","text":"a{i}"}},{{"type":"tool_use","name":"Read","input":{{"file_path":"b{i}"}}}},{{"type":"text","text":"c{i}"}}]}}}}"#).unwrap();
            todo.extend([format!("a{i}"), format!("b{i}"), format!("c{i}")]);
        }
        drop(f);
        let dice = |x: &EnSuSitio| match &x.pieza {
            Pieza::Tu { x } | Pieza::Dice { x } => x.clone(),
            Pieza::Uso { d, .. } => d.clone(),
        };
        let mut hay = piezas_de(&p, 10).unwrap();
        assert_eq!(hay.len(), 12, "la línea entera");
        while hay[0].p > 0 {
            let (antes, _) = antes_de(&p, hay[0].p, 10).unwrap();
            hay.splice(0..0, antes);
        }
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(hay.iter().map(dice).collect::<Vec<_>>(), todo);
    }

    #[test]
    fn una_herramienta_mcp_se_lee_por_servidor() {
        let (n, d) = uso_en_terminal("mcp__adeorq__ask_decision", &serde_json::json!({}));
        assert_eq!((n.as_str(), d.as_str()), ("adeorq · ask_decision", ""));
    }

    #[test]
    fn un_id_raro_no_lee_nada() {
        assert!(de_sesion("C:\\proyectos", "../../secreto", 10).is_err());
    }
}
