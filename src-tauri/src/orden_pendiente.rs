//! La orden por la que una terminal se ha parado a pedir permiso, entera.
//!
//! El aviso a quien la abrió decía «hay un menú en pantalla» y nada más, y la
//! pantalla corta una orden larga por arriba («↑ 13 more lines»): el 19-dic-2026
//! hicieron falta ocho llamadas para contestar un permiso. Claude Code apunta la
//! herramienta en el transcript antes de preguntar, así que está ahí entera: es
//! la última sin resultado.

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Orden {
    herramienta: String,
    /// La orden, el archivo, la dirección o lo que lleve dentro.
    que: String,
    /// Para qué dice que la quiere, si lo dice.
    motivo: String,
}

/// Lo que se manda a la ventana de cada orden: ella recorta para el aviso.
const TOPE: usize = 4_000;

fn orden_de(lineas: &[String]) -> Option<Orden> {
    let mut contestadas: Vec<String> = Vec::new();
    for l in lineas.iter().rev() {
        if !l.contains("\"message\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(l) else { continue };
        if v["isSidechain"].as_bool().unwrap_or(false) {
            continue;
        }
        let Some(bloques) = v["message"]["content"].as_array() else {
            // Un mensaje de la persona: lo de antes ya no está pendiente.
            if v["type"] == "user" && !v["isMeta"].as_bool().unwrap_or(false) {
                return None;
            }
            continue;
        };
        for b in bloques.iter().rev() {
            match b["type"].as_str() {
                Some("tool_result") => contestadas.extend(b["tool_use_id"].as_str().map(str::to_owned)),
                Some("tool_use") => {
                    if b["id"].as_str().is_some_and(|id| contestadas.iter().any(|c| c == id)) {
                        // Lo pendiente va siempre detrás de lo contestado.
                        return None;
                    }
                    return Some(retrato(b["name"].as_str().unwrap_or_default(), &b["input"]));
                }
                _ => {}
            }
        }
    }
    None
}

fn retrato(nombre: &str, entrada: &Value) -> Orden {
    let de = |k: &str| entrada[k].as_str().map(str::to_owned);
    let que = de("command").or_else(|| de("file_path")).or_else(|| de("url")).or_else(|| de("query")).unwrap_or_else(|| {
        // Una pregunta con sus opciones, o las de una herramienta cualquiera.
        match entrada["questions"].as_array() {
            Some(ps) => ps
                .iter()
                .map(|p| {
                    let ops: Vec<&str> = p["options"].as_array().into_iter().flatten().filter_map(|o| o["label"].as_str()).collect();
                    format!("{} [{}]", p["question"].as_str().unwrap_or_default(), ops.join(" / "))
                })
                .collect::<Vec<_>>()
                .join(" "),
            None if entrada.is_object() => entrada.to_string(),
            None => String::new(),
        }
    });
    Orden { herramienta: nombre.to_owned(), que: que.chars().take(TOPE).collect(), motivo: de("description").unwrap_or_default() }
}

/// La de ese panel. `session_id` es lo que sabe la ventana, que en una terminal
/// recién nacida aún no es nada (lee la conversación cada veinte segundos): entonces
/// la dice su comando. Sin saberla no se mira la última de la carpeta, que es de otra.
#[tauri::command(async)]
pub fn orden_pendiente(app: tauri::AppHandle, panel: u32, cwd: String, session_id: Option<String>) -> Option<Orden> {
    let sesion = session_id
        .filter(|s| !s.is_empty())
        .or_else(|| crate::rastros::sesion_del_comando(&crate::mcp::la_ficha(&app, panel)?.command?))?;
    let ruta = crate::sessions::transcript_de(&cwd, Some(&sesion))?;
    orden_de(&crate::sessions::read_tail(&ruta).ok()?)
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn usa(id: &str, nombre: &str, entrada: &str) -> String {
        format!(r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"{id}","name":"{nombre}","input":{entrada}}}]}}}}"#)
    }
    fn contesta(id: &str) -> String {
        format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"{id}","content":"ok"}}]}}}}"#)
    }

    #[test]
    fn la_ultima_sin_resultado_entera_y_con_su_motivo() {
        let larga = format!("gh release view v1 --json assets \\n {}", "grep setup.exe | ".repeat(40));
        let l = [
            usa("a", "Read", r#"{"file_path":"C:\\x\\a.ts"}"#),
            contesta("a"),
            usa("b", "Bash", &format!(r#"{{"command":"{larga}","description":"Mira qué se ha subido"}}"#)),
            r#"{"type":"api-request-route","sessionId":"x"}"#.into(),
        ];
        let o = orden_de(&l).unwrap();
        assert_eq!((o.herramienta.as_str(), o.motivo.as_str()), ("Bash", "Mira qué se ha subido"));
        assert!(o.que.starts_with("gh release view") && o.que.len() > 600, "{}", o.que);
    }

    #[test]
    fn si_todo_tiene_resultado_no_hay_nada_pendiente() {
        assert_eq!(orden_de(&[usa("a", "Bash", r#"{"command":"ls"}"#), contesta("a")]), None);
        // Contestó la persona y aún no ha pedido nada nuevo.
        assert_eq!(orden_de(&[usa("a", "Bash", r#"{"command":"ls"}"#), r#"{"type":"user","message":{"content":"déjalo"}}"#.into()]), None);
        assert_eq!(orden_de(&[]), None);
    }

    #[test]
    fn la_de_un_subagente_no_es_la_suya_y_cada_herramienta_dice_lo_suyo() {
        let sub = r#"{"type":"assistant","isSidechain":true,"message":{"content":[{"type":"tool_use","id":"z","name":"Bash","input":{"command":"rm x"}}]}}"#;
        let o = orden_de(&[usa("a", "Edit", r#"{"file_path":"C:\\x\\a.ts","old_string":"a"}"#), sub.into()]).unwrap();
        assert_eq!((o.herramienta.as_str(), o.que.as_str()), ("Edit", "C:\\x\\a.ts"));
        let p = orden_de(&[usa("a", "AskUserQuestion", r#"{"questions":[{"question":"¿Cuál?","options":[{"label":"A"},{"label":"B"}]}]}"#)]).unwrap();
        assert_eq!(p.que, "¿Cuál? [A / B]");
        assert!(orden_de(&[usa("a", "mcp__x__y", r#"{"n":3}"#)]).unwrap().que.contains("\"n\":3"));
    }
}
