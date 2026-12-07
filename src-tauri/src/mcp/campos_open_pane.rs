//! Los campos de `open_pane`: el encargo aunque venga con otro nombre, y un aviso
//! de lo que se ignora.
//!
//! Orquio General, 2026-12-02, 3 de 3: `open_pane` con `prompt` contestaba
//! «Terminal N abierta» y la terminal se quedaba con la caja vacía, parada pero
//! con pinta de estar trabajando. El campo se llama `brief`; `prompt` es como
//! se llama en otras herramientas (la de subagentes de Claude Code), y un agente
//! lo pone sin mirar el esquema. Rust leía solo `brief`, así que el encargo se
//! perdía sin que nadie lo dijera.
//!
//! Ahora `prompt` vale como `brief`, y cualquier otro campo que no existe sale
//! en la respuesta: un campo ignorado en silencio es justo lo que costó tres
//! terminales paradas.

use serde_json::Value;

/// Los campos que lee `open_pane` (los de su esquema, en `mcp.rs`).
const CONOCIDOS: &[&str] = &["cli", "project", "cwd", "brief", "model", "effort", "account", "name", "from", "caja"];

/// Otros nombres con los que llega el encargo. `brief` manda si vienen los dos.
const OTROS_NOMBRES_DEL_ENCARGO: &[&str] = &["prompt"];

/// El encargo, por `brief` o, si no viene, por uno de sus otros nombres.
pub(super) fn encargo(args: &Value) -> String {
    std::iter::once("brief")
        .chain(OTROS_NOMBRES_DEL_ENCARGO.iter().copied())
        .filter_map(|k| args[k].as_str().map(str::trim))
        .find(|t| !t.is_empty())
        .unwrap_or_default()
        .to_string()
}

/// Lo que se le añade a la respuesta si vino algún campo que `open_pane` no lee.
/// Vacío si no hay ninguno.
pub(super) fn aviso_de_ignorados(args: &Value) -> String {
    let Some(campos) = args.as_object() else {
        return String::new();
    };
    let ignorados: Vec<String> = campos
        .keys()
        .filter(|k| !CONOCIDOS.contains(&k.as_str()) && !OTROS_NOMBRES_DEL_ENCARGO.contains(&k.as_str()))
        .map(|k| format!("`{k}`"))
        .collect();
    if ignorados.is_empty() {
        return String::new();
    }
    format!(
        "\n\nNo he leído {}: open_pane no tiene ese campo. Sus campos son {}, y el encargo va en `brief`.",
        ignorados.join(", "),
        CONOCIDOS.iter().map(|k| format!("`{k}`")).collect::<Vec<_>>().join(", "),
    )
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use serde_json::json;

    #[test]
    fn el_encargo_llega_por_prompt_si_no_viene_brief() {
        // El caso del 2-dic: solo `prompt`.
        assert_eq!(encargo(&json!({ "cwd": "C:\\proyectos\\Orquio", "prompt": "  Lee el encargo y hazlo.  " })), "Lee el encargo y hazlo.");
    }

    #[test]
    fn brief_manda_sobre_prompt() {
        assert_eq!(encargo(&json!({ "brief": "este", "prompt": "otro" })), "este");
        // Un `brief` vacío no tapa un `prompt` con texto.
        assert_eq!(encargo(&json!({ "brief": "  ", "prompt": "otro" })), "otro");
        assert_eq!(encargo(&json!({ "cwd": "C:\\x" })), "");
    }

    #[test]
    fn avisa_de_lo_que_ignora_y_no_de_prompt() {
        assert_eq!(aviso_de_ignorados(&json!({ "cwd": "C:\\x", "brief": "a", "name": "n", "caja": "none" })), "");
        assert_eq!(aviso_de_ignorados(&json!({ "cwd": "C:\\x", "prompt": "a" })), "");
        let aviso = aviso_de_ignorados(&json!({ "cwd": "C:\\x", "task": "a", "modelo": "opus" }));
        assert!(aviso.contains("`task`") && aviso.contains("`modelo`"), "{aviso}");
        assert!(aviso.contains("el encargo va en `brief`"), "{aviso}");
    }
}
