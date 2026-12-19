//! `apuntar_fallo`: una fila nueva, arriba, en el registro de fallos de uso de
//! Adeorq (`<proyectos>\_docs\ADEORQ-FALLOS-DE-USO.md`).
//!
//! Munir, 2026-12-09: «si hay problemas con Adeorq, regístralo siempre, tú y
//! todos, y con cualquier cosa». Escrito como frase en las reglas se olvida;
//! como herramienta cuesta una llamada y la ve cualquier agente en su lista.
//!
//! Lo escriben a la vez varias sesiones (unas con esta herramienta, otras a
//! mano con su editor), así que la escritura:
//! 1. se pone en fila con un candado al lado (`.lock`, creado en exclusiva) para
//!    que dos llamadas de la herramienta no se pisen entre ellas;
//! 2. va a un temporal al lado y se renombra encima, para que nadie lea nunca
//!    medio archivo;
//! 3. antes de renombrar vuelve a leer el original y, si cambió desde que lo
//!    leyó (lo editó alguien a mano), empieza otra vez desde lo nuevo en vez
//!    de pisarlo.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const NOMBRE_DEL_REGISTRO: &str = "ADEORQ-FALLOS-DE-USO.md";

/// Topes por campo: una fila de tabla no es un informe.
const TOPE_CAMPO: usize = 1_500;

#[derive(Debug, Clone, PartialEq)]
pub struct Fallo {
    pub que_paso: String,
    pub que_costo: String,
    pub que_haria_mejor: String,
}

/// Lee los tres campos que pone el agente. La fecha y quién los pone Adeorq.
pub fn leer(args: &Value) -> Result<Fallo, String> {
    let campo = |k: &str| -> Result<String, String> {
        let t = args[k].as_str().map(str::trim).unwrap_or("");
        if t.chars().count() < 10 {
            return Err(format!("Falta «{k}» (al menos 10 caracteres): di qué pasó, qué costó y qué haría Adeorq mejor."));
        }
        if t.chars().count() > TOPE_CAMPO {
            return Err(format!("«{k}» pasa de {TOPE_CAMPO} caracteres: es una fila de tabla, resúmelo."));
        }
        Ok(t.to_string())
    };
    Ok(Fallo { que_paso: campo("que_paso")?, que_costo: campo("que_costo")?, que_haria_mejor: campo("que_haria_mejor")? })
}

/// Un texto cualquiera dentro de una celda de tabla Markdown: sin saltos de
/// línea (cortarían la fila) y con las barras escapadas (abrirían columnas).
pub fn celda(t: &str) -> String {
    let una_linea = t.split(['\r', '\n']).map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ");
    let mut s = String::with_capacity(una_linea.len());
    let mut previa = ' ';
    for c in una_linea.chars() {
        if c == '|' && previa != '\\' {
            s.push('\\');
        }
        s.push(c);
        previa = c;
    }
    s
}

pub fn fila(fecha: &str, quien: &str, f: &Fallo) -> String {
    format!(
        "| {} | {} | {} | {} | {} | Abierto |",
        celda(fecha),
        celda(quien),
        celda(&f.que_paso),
        celda(&f.que_costo),
        celda(&f.que_haria_mejor)
    )
}

/// Lo que lleva un registro que aún no existe (otra máquina, otra carpeta).
pub fn registro_nuevo() -> String {
    "# Adeorq: los fallos que vemos al usarlo\n\n\
     Cualquier agente que, al usar Adeorq, se tope con algo roto, lento, confuso o que le haga dar un rodeo, lo apunta aquí \
     con la herramienta `apuntar_fallo` del MCP de Adeorq, lo más nuevo arriba.\n\n\
     | Fecha | Quién | Qué pasó | Qué costó | Qué haría Adeorq mejor | Estado |\n\
     |---|---|---|---|---|---|\n"
        .to_string()
}

/// Mete la fila justo debajo de la línea separadora (`|---|...`) de la PRIMERA
/// tabla que tiene la columna «Qué pasó». Respeta el salto de línea que use el
/// archivo. Sin esa tabla, no toca nada: mejor un error que una fila suelta en
/// mitad de la prosa.
pub fn insertar(texto: &str, nueva: &str) -> Result<String, String> {
    let salto = if texto.contains("\r\n") { "\r\n" } else { "\n" };
    let lineas: Vec<&str> = texto.split(salto).collect();
    let es_cabecera = |l: &str| l.trim_start().starts_with('|') && l.contains("Qué pasó");
    let es_separador = |l: &str| {
        let t = l.trim();
        t.starts_with('|') && t.contains("---") && t.chars().all(|c| matches!(c, '|' | '-' | ':' | ' '))
    };
    let pos = lineas
        .windows(2)
        .position(|w| es_cabecera(w[0]) && es_separador(w[1]))
        .ok_or("El registro no tiene la tabla de fallos (una cabecera con «Qué pasó» y su línea |---|): no lo toco.")?;
    let mut out: Vec<&str> = Vec::with_capacity(lineas.len() + 1);
    out.extend_from_slice(&lineas[..pos + 2]);
    out.push(nueva);
    out.extend_from_slice(&lineas[pos + 2..]);
    Ok(out.join(salto))
}

/// El candado: un archivo creado en exclusiva. Uno de hace más de 30 s es de
/// una llamada que murió a medias y se quita.
struct Candado(PathBuf);

impl Candado {
    fn coger(ruta: &Path) -> Result<Candado, String> {
        let candado = ruta.with_extension("md.lock");
        let mut negado = None;
        for _ in 0..100 {
            match std::fs::OpenOptions::new().write(true).create_new(true).open(&candado) {
                Ok(_) => return Ok(Candado(candado)),
                // En Windows, crear el candado que otro está borrando da «acceso
                // denegado» y no «ya existe»: se espera igual (2026-12-19).
                Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                    negado = Some(e);
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    negado = None;
                    let viejo = std::fs::metadata(&candado)
                        .and_then(|m| m.modified())
                        .ok()
                        .and_then(|t| t.elapsed().ok())
                        .is_some_and(|d| d > Duration::from_secs(30));
                    if viejo {
                        let _ = std::fs::remove_file(&candado);
                        continue;
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(e) => return Err(format!("No pude coger el candado de {}: {e}", candado.display())),
            }
        }
        Err(match negado {
            Some(e) => format!("No pude coger el candado de {} en 5 s: {e}", candado.display()),
            None => format!("Otra sesión lleva más de 5 s escribiendo en {}; vuelve a intentarlo.", ruta.display()),
        })
    }
}

impl Drop for Candado {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Añade la fila al registro de `ruta` sin pisar a nadie. Crea el registro si
/// no existe.
pub fn apuntar(ruta: &Path, nueva: &str) -> Result<(), String> {
    if let Some(dir) = ruta.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("No pude crear {}: {e}", dir.display()))?;
    }
    let _candado = Candado::coger(ruta)?;
    for _ in 0..5 {
        let antes = match std::fs::read_to_string(ruta) {
            Ok(t) => Some(t),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(format!("No pude leer {}: {e}", ruta.display())),
        };
        let base = antes.clone().unwrap_or_else(registro_nuevo);
        let despues = insertar(&base, nueva)?;
        let temporal = ruta.with_extension(format!("md.{}.tmp", std::process::id()));
        std::fs::write(&temporal, despues.as_bytes()).map_err(|e| format!("No pude escribir {}: {e}", temporal.display()))?;
        // Lo que haya ahora: si alguien lo cambió a mano mientras, se repite.
        let ahora = std::fs::read_to_string(ruta).ok();
        if ahora != antes {
            let _ = std::fs::remove_file(&temporal);
            continue;
        }
        if let Err(e) = std::fs::rename(&temporal, ruta) {
            let _ = std::fs::remove_file(&temporal);
            return Err(format!("No pude guardar {}: {e}", ruta.display()));
        }
        return Ok(());
    }
    Err(format!("{} cambia sin parar mientras lo escribo; vuelve a intentarlo.", ruta.display()))
}

/// Quién lo apunta: el nombre de su terminal y el principio de su conversación,
/// lo que se sepa. Sin nada, lo dice.
pub fn quien(nombre: Option<&str>, sesion: Option<&str>, panel: Option<u32>, cliente: Option<&str>) -> String {
    let nombre = nombre.map(str::trim).filter(|n| !n.is_empty());
    let sesion = sesion.map(|s| s.chars().take(8).collect::<String>()).filter(|s| !s.is_empty());
    match (nombre, sesion, panel) {
        (Some(n), Some(s), _) => format!("{n} ({s})"),
        (Some(n), None, Some(p)) => format!("{n} (panel {p})"),
        (Some(n), None, None) => n.to_string(),
        (None, Some(s), Some(p)) => format!("Terminal {p} ({s})"),
        (None, Some(s), None) => format!("Sesión {s}"),
        (None, None, Some(p)) => format!("Terminal {p}"),
        (None, None, None) => match cliente.map(str::trim).filter(|c| !c.is_empty()) {
            Some(c) => format!("{c}, fuera de una terminal"),
            None => "Un agente fuera de una terminal".to_string(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const REGISTRO: &str = "# Fallos\n\nprosa | con barra\n\n| Fecha | Quién | Qué pasó | Qué costó | Qué haría Adeorq mejor | Estado |\n|---|---|---|---|---|---|\n| 2026-12-09 | A | vieja | x | y | Abierto |\n\nnota final\n";

    fn f() -> Fallo {
        Fallo { que_paso: "Se colgó | dos veces\ny más".into(), que_costo: "Diez minutos".into(), que_haria_mejor: "Avisar antes".into() }
    }

    #[test]
    fn la_fila_va_arriba_de_la_tabla_y_lo_demas_queda_igual() {
        let nueva = fila("2026-12-09 07:10", "Yo (abc)", &f());
        let out = insertar(REGISTRO, &nueva).unwrap();
        let lineas: Vec<&str> = out.lines().collect();
        assert_eq!(lineas[5], "|---|---|---|---|---|---|");
        assert_eq!(lineas[6], nueva);
        assert_eq!(lineas[7], "| 2026-12-09 | A | vieja | x | y | Abierto |");
        assert_eq!(out.replace(&format!("{nueva}\n"), ""), REGISTRO);
    }

    #[test]
    fn respeta_los_saltos_de_windows() {
        let crlf = REGISTRO.replace('\n', "\r\n");
        let out = insertar(&crlf, "| n |").unwrap();
        assert!(out.contains("|---|---|---|---|---|---|\r\n| n |\r\n| 2026-12-09 | A"));
        assert!(!out.replace("\r\n", "").contains('\n'));
    }

    #[test]
    fn sin_tabla_no_toca_nada() {
        assert!(insertar("# nada\n\nprosa\n", "| n |").is_err());
    }

    #[test]
    fn una_celda_no_rompe_la_fila() {
        assert_eq!(celda("a | b\nc\r\n\nd"), "a \\| b c d");
        assert_eq!(celda("ya \\| escapada"), "ya \\| escapada");
        let nueva = fila("hoy", "yo", &f());
        // Seis columnas: siete barras sin escapar.
        let sueltas = nueva.match_indices('|').filter(|(i, _)| *i == 0 || &nueva[i - 1..*i] != "\\").count();
        assert_eq!(sueltas, 7, "{nueva}");
        assert!(!nueva.contains('\n'));
    }

    #[test]
    fn pide_los_tres_campos() {
        let bien = json!({ "que_paso": "open_pane eligió una cuenta muerta", "que_costo": "Una terminal perdida", "que_haria_mejor": "Mirar la primera pantalla" });
        assert_eq!(leer(&bien).unwrap().que_costo, "Una terminal perdida");
        let mut falta = bien.clone();
        falta["que_costo"] = json!("  ");
        assert!(leer(&falta).unwrap_err().contains("que_costo"));
        let mut largo = bien.clone();
        largo["que_paso"] = json!("x".repeat(TOPE_CAMPO + 1));
        assert!(leer(&largo).is_err());
    }

    #[test]
    fn quien_dice_lo_que_se_sabe() {
        assert_eq!(quien(Some("Adeorq: arreglos"), Some("06ec8556-aaaa"), Some(4), None), "Adeorq: arreglos (06ec8556)");
        assert_eq!(quien(None, None, Some(4), None), "Terminal 4");
        assert_eq!(quien(Some(" "), None, None, Some("hermes")), "hermes, fuera de una terminal");
    }

    fn carpeta(nombre: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("adeorq-apuntar-fallo-{nombre}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn crea_el_registro_si_no_existe() {
        let d = carpeta("nuevo");
        let ruta = d.join("_docs").join(NOMBRE_DEL_REGISTRO);
        apuntar(&ruta, "| a | b | c | d | e | Abierto |").unwrap();
        let t = std::fs::read_to_string(&ruta).unwrap();
        assert!(t.contains("|---|---|---|---|---|---|\n| a | b | c | d | e | Abierto |\n"));
        assert!(!ruta.with_extension("md.lock").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Una carpeta donde de verdad no se puede escribir: espera lo suyo y lo dice.
    #[cfg(windows)]
    #[test]
    fn sin_permiso_se_rinde_a_los_cinco_segundos_y_dice_por_que() {
        let d = carpeta("sin-permiso");
        let permisos = |args: &[&str]| {
            let s = std::process::Command::new("icacls").arg(&d).args(args).output().unwrap();
            assert!(s.status.success(), "icacls {args:?}");
        };
        permisos(&["/deny", "*S-1-1-0:(WD)"]);
        let t0 = std::time::Instant::now();
        let r = Candado::coger(&d.join(NOMBRE_DEL_REGISTRO)).err();
        permisos(&["/remove:d", "*S-1-1-0"]);
        let r = r.expect("cogió el candado sin permiso");
        assert!(r.starts_with("No pude coger el candado de ") && r.contains(" en 5 s: ") && r.contains("os error 5"), "{r}");
        assert!(t0.elapsed() >= Duration::from_secs(5), "no esperó");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn veinte_a_la_vez_no_pierden_ninguna_fila() {
        let d = carpeta("carrera");
        let ruta = d.join(NOMBRE_DEL_REGISTRO);
        std::fs::write(&ruta, REGISTRO).unwrap();
        let hilos: Vec<_> = (0..20)
            .map(|i| {
                let ruta = ruta.clone();
                std::thread::spawn(move || apuntar(&ruta, &format!("| fila {i} | q | p | c | m | Abierto |")))
            })
            .collect();
        for h in hilos {
            h.join().unwrap().unwrap();
        }
        let t = std::fs::read_to_string(&ruta).unwrap();
        for i in 0..20 {
            assert_eq!(t.matches(&format!("| fila {i} |")).count(), 1, "falta o sobra la fila {i}");
        }
        assert!(t.starts_with("# Fallos\n") && t.ends_with("| 2026-12-09 | A | vieja | x | y | Abierto |\n\nnota final\n"));
        let restos: Vec<_> = std::fs::read_dir(&d).unwrap().filter_map(|e| e.ok()).map(|e| e.file_name()).collect();
        assert_eq!(restos.len(), 1, "quedan temporales o el candado: {restos:?}");
        let _ = std::fs::remove_dir_all(&d);
    }
}
