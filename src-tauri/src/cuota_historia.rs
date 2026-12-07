//! La historia del porcentaje de cada cuenta: cada lectura de su cuota se apunta
//! aquí, y con ellas se pinta cómo subió la ventana de 5 horas y la semana.
//!
//! Hasta el 2026-12-07 solo se guardaba la última lectura (`lib/cuota.ts`, en el
//! `localStorage`), así que «¿en qué se me fue la semana?» no tenía respuesta:
//! se sabía dónde estaba, no cuándo había subido.
//!
//! Se apunta en Rust, en los dos únicos sitios por donde entra una lectura
//! (`usage::usage_limits` para Claude y `uso_clientes::usage_of` para los
//! demás), así que da igual quién preguntara: el aviso de cuota, el panel de
//! uso, el router o `get_usage`.
//!
//! Una línea JSON por lectura en `<datos>\cuota-historia.jsonl`. La que repite
//! la anterior de su cuenta no se apunta hasta que pasa una hora: el aviso
//! pregunta cada veinte minutos, y una cuenta quieta daría 72 líneas iguales al
//! día. Al pasar de 4 MB se queda la mitad más nueva, que son años de lecturas.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Una línea de la tarjeta de cuota, tal cual la dio el cliente.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Linea {
    /// «Current session», «Current week (all models)»…
    pub label: String,
    pub percent: u8,
    /// Cuándo vuelve a cero, como lo escribe el cliente. Con él se sabe a qué
    /// ventana pertenece la lectura: dentro de una ventana no cambia.
    pub resets: String,
    /// Lo mismo en milisegundos, si el cliente lo da como número (Codex).
    pub resets_at: i64,
}

/// Una lectura de una cuenta.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lectura {
    /// Cuándo, en milisegundos.
    pub at: i64,
    /// `cliente|carpeta`, la clave de `claveDe` en `lib/cuota.ts`.
    pub cuenta: String,
    pub lineas: Vec<Linea>,
}

/// Lo último apuntado de cada cuenta, para no repetirlo.
static ULTIMAS: Mutex<Option<HashMap<String, Lectura>>> = Mutex::new(None);

const REPETIDA_CADA_MS: i64 = 60 * 60 * 1000;
const TOPE_BYTES: u64 = 4 << 20;

fn archivo() -> Option<PathBuf> {
    crate::dir_datos().ok().map(|d| d.join("cuota-historia.jsonl"))
}

fn ahora_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Las lecturas de un archivo, saltando las líneas que no se entienden.
fn leer(ruta: &Path) -> Vec<Lectura> {
    std::fs::read_to_string(ruta).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
}

/// Apunta una lectura de la cuota de una cuenta. No falla nunca: si no se puede
/// escribir, se anota en el rastro y la lectura sigue su camino.
pub fn apuntar(provider: &str, dir: Option<&str>, limits: &crate::usage::Limits) {
    let Some(ruta) = archivo() else { return };
    let lectura = Lectura {
        at: ahora_ms(),
        cuenta: format!("{provider}|{}", dir.unwrap_or("")),
        lineas: limits
            .lines
            .iter()
            .map(|l| Linea { label: l.label.clone(), percent: l.percent, resets: l.resets.clone(), resets_at: l.resets_at })
            .collect(),
    };
    if let Err(e) = apuntar_en(&ruta, lectura) {
        crate::anotar(&format!("historia de la cuota: no pude apuntar en {}: {e}", ruta.display()));
    }
}

fn apuntar_en(ruta: &Path, lectura: Lectura) -> std::io::Result<()> {
    let mut guardia = ULTIMAS.lock().unwrap_or_else(|e| e.into_inner());
    let ultimas = guardia.get_or_insert_with(|| {
        let mut m = HashMap::new();
        for l in leer(ruta) {
            m.insert(l.cuenta.clone(), l);
        }
        m
    });
    if let Some(antes) = ultimas.get(&lectura.cuenta) {
        if antes.lineas == lectura.lineas && lectura.at - antes.at < REPETIDA_CADA_MS {
            return Ok(());
        }
    }
    if let Some(d) = ruta.parent() {
        std::fs::create_dir_all(d)?;
    }
    if std::fs::metadata(ruta).map(|m| m.len()).unwrap_or(0) > TOPE_BYTES {
        recortar(ruta)?;
    }
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(ruta)?;
    writeln!(f, "{}", serde_json::to_string(&lectura).map_err(std::io::Error::other)?)?;
    ultimas.insert(lectura.cuenta.clone(), lectura);
    Ok(())
}

/// Se queda con la mitad más nueva del archivo, cortando por una línea entera.
fn recortar(ruta: &Path) -> std::io::Result<()> {
    let texto = std::fs::read_to_string(ruta)?;
    let mitad = texto.len() / 2;
    // Sobre los bytes: la mitad puede caer dentro de una letra de varios (la «ñ»
    // de una carpeta de usuario), y el salto de línea nunca está dentro de una.
    let desde = texto.as_bytes()[mitad..].iter().position(|b| *b == b'\n').map(|i| mitad + i + 1).unwrap_or(texto.len());
    let tmp = ruta.with_extension("jsonl.tmp");
    std::fs::write(&tmp, &texto[desde..])?;
    std::fs::rename(&tmp, ruta)
}

/// Las lecturas de todas las cuentas desde `desde` (en milisegundos; sin él,
/// todas), en el orden en que se hicieron.
#[tauri::command(async)]
pub fn cuota_historia(desde: Option<i64>) -> Vec<Lectura> {
    let Some(ruta) = archivo() else { return Vec::new() };
    // Que no se lea a medio escribir: el mismo cerrojo que al apuntar.
    let _guardia = ULTIMAS.lock().unwrap_or_else(|e| e.into_inner());
    let desde = desde.unwrap_or(0);
    leer(&ruta).into_iter().filter(|l| l.at >= desde).collect()
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn lectura(at: i64, cuenta: &str, sesion: u8) -> Lectura {
        Lectura {
            at,
            cuenta: cuenta.into(),
            lineas: vec![
                Linea { label: "Current session".into(), percent: sesion, resets: "Dec 7, 11pm (Europe/Madrid)".into(), resets_at: 0 },
                Linea { label: "Current week (all models)".into(), percent: 40, resets: "Dec 8, 8am (Europe/Madrid)".into(), resets_at: 0 },
            ],
        }
    }

    /// Una lectura igual a la anterior de su cuenta no se apunta hasta que pasa
    /// una hora; una distinta, o de otra cuenta, sí. Y lo apuntado se lee igual.
    #[test]
    fn se_apunta_lo_que_cambia_y_una_vez_por_hora_lo_quieto() {
        let d = std::env::temp_dir().join(format!("adeorq-cuota-historia-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let ruta = d.join("cuota-historia.jsonl");
        *ULTIMAS.lock().unwrap() = None;
        let t = 1_800_000_000_000;
        apuntar_en(&ruta, lectura(t, "claude|", 10)).unwrap();
        apuntar_en(&ruta, lectura(t + 20 * 60_000, "claude|", 10)).unwrap();
        apuntar_en(&ruta, lectura(t + 40 * 60_000, "claude|", 12)).unwrap();
        apuntar_en(&ruta, lectura(t + 41 * 60_000, "codex|", 12)).unwrap();
        apuntar_en(&ruta, lectura(t + 100 * 60_000, "claude|", 12)).unwrap();
        apuntar_en(&ruta, lectura(t + 101 * 60_000, "claude|", 12)).unwrap();
        let leidas = leer(&ruta);
        let resumen: Vec<(i64, &str, u8)> = leidas.iter().map(|l| ((l.at - t) / 60_000, l.cuenta.as_str(), l.lineas[0].percent)).collect();
        assert_eq!(resumen, [(0, "claude|", 10), (40, "claude|", 12), (41, "codex|", 12), (100, "claude|", 12)]);
        // Lo que se carga de disco al arrancar también cuenta como lo último.
        *ULTIMAS.lock().unwrap() = None;
        apuntar_en(&ruta, lectura(t + 102 * 60_000, "claude|", 12)).unwrap();
        assert_eq!(leer(&ruta).len(), 4);
        std::fs::remove_dir_all(&d).ok();
    }

    /// Al recortar se queda la mitad más nueva, sin una línea partida.
    #[test]
    fn recortar_deja_lineas_enteras() {
        let d = std::env::temp_dir().join(format!("adeorq-cuota-recorte-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let ruta = d.join("cuota-historia.jsonl");
        let lineas: Vec<String> = (0..10).map(|i| serde_json::to_string(&lectura(i, "claude|", i as u8)).unwrap()).collect();
        std::fs::write(&ruta, lineas.join("\n") + "\n").unwrap();
        recortar(&ruta).unwrap();
        let quedan = leer(&ruta);
        assert!(quedan.len() < 10 && quedan.len() >= 4, "quedan {}", quedan.len());
        assert_eq!(quedan.last().unwrap().at, 9);
        assert_eq!(std::fs::read_to_string(&ruta).unwrap().lines().count(), quedan.len());
        // Con la mitad cayendo dentro de una «ñ» (dos bytes), en cada posición posible.
        for relleno in 0..2 {
            let texto = format!("{}{}\n{}\n", "a".repeat(relleno), "ñ".repeat(8), "b".repeat(4));
            std::fs::write(&ruta, &texto).unwrap();
            recortar(&ruta).unwrap();
            assert_eq!(std::fs::read_to_string(&ruta).unwrap(), "bbbb\n", "relleno {relleno}");
        }
        std::fs::remove_dir_all(&d).ok();
    }
}
