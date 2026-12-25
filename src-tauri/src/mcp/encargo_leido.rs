//! El encargo de verdad de una terminal nueva, cuando el que se le escribe solo
//! dice dónde está.
//!
//! El modelo con que nace una terminal lo decide el router leyendo su encargo
//! (`lib/encargo.ts`). Pero de los 887 que se abrieron hasta el 23-dic-2026, 496
//! eran «tu encargo entero está en C:\…\encargo.md»: con esa frase no se sabe si
//! es ejecutar o pensar. Aquí se lee ese archivo, solo para decidir el modelo:
//! no se le enseña a nadie ni se guarda.
//!
//! De un `BUZON.md`, que lleva las entradas de todos, se coge solo la suya: la que
//! nombra el encargo entre comillas, o la primera si dice que es la de arriba.

use std::io::Read;
use std::path::{Path, PathBuf};

/// Lo que se lee de cada archivo: el título y el principio dicen de qué va.
const TOPE_BYTES: u64 = 24 * 1024;
/// Un buzón se lee entero para encontrar la entrada; de ahí no se pasa.
const TOPE_BUZON: u64 = 2 * 1024 * 1024;
const TOPE_ARCHIVOS: usize = 3;
/// Los que nombra cualquier encargo y no son el encargo.
const NO_SON: &[&str] = &["agents.md", "claude.md", "gemini.md", "readme.md", "memory.md"];

/// Dónde acaba una ruta escrita en mitad de una frase.
fn corta(c: char) -> bool {
    c.is_whitespace() || matches!(c, '`' | '"' | '\'' | '«' | '»' | '(' | ')' | '[' | ']' | '<' | '>' | '*' | '|' | ',' | ';')
}

/// Los archivos de texto que nombra un encargo, en su orden y sin repetir. Uno
/// sin carpeta se busca donde nace la terminal. Los de red no se tocan: mirar si
/// existe uno ya es llamar a ese servidor.
fn nombrados(brief: &str, cwd: &str) -> Vec<PathBuf> {
    let mut salida: Vec<PathBuf> = Vec::new();
    for trozo in brief.split(corta) {
        let t = trozo.trim_end_matches(['.', ':', '!', '?']);
        let bajo = t.to_lowercase();
        if !(bajo.ends_with(".md") || bajo.ends_with(".txt")) || t.starts_with("\\\\") || t.starts_with("//") || t.contains("://") {
            continue;
        }
        let ruta = Path::new(t);
        let ruta = if ruta.is_absolute() {
            ruta.to_path_buf()
        } else if cwd.is_empty() || cwd.starts_with("\\\\") {
            continue;
        } else {
            Path::new(cwd).join(ruta)
        };
        let nombre = ruta.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
        if !NO_SON.contains(&nombre.as_str()) && !salida.contains(&ruta) {
            salida.push(ruta);
        }
    }
    salida
}

fn leer(ruta: &Path, tope: u64) -> Option<String> {
    let f = std::fs::File::open(ruta).ok()?;
    if !f.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    f.take(tope).read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// Lo que el encargo escribe entre comillas: «…», "…" o `…`.
fn entrecomillados(brief: &str) -> Vec<String> {
    let mut salida = Vec::new();
    for (abre, cierra) in [('«', '»'), ('"', '"'), ('`', '`')] {
        let mut resto = brief;
        while let Some(i) = resto.find(abre) {
            let dentro = &resto[i + abre.len_utf8()..];
            let Some(j) = dentro.find(cierra) else { break };
            let t = dentro[..j].trim();
            if t.chars().count() >= 4 {
                salida.push(t.to_string());
            }
            resto = &dentro[j + cierra.len_utf8()..];
        }
    }
    salida
}

/// La entrada de un buzón a la que manda el encargo, desde su «## » hasta la
/// siguiente. `None` si no se sabe cuál es: mejor nada que la de otro.
fn entrada_del_buzon(buzon: &str, brief: &str) -> Option<String> {
    let mut entradas: Vec<String> = Vec::new();
    for l in buzon.lines() {
        if l.starts_with("## ") {
            entradas.push(String::new());
        }
        if let Some(e) = entradas.last_mut() {
            e.push_str(l);
            e.push('\n');
        }
    }
    let titulo = |e: &str| e.lines().next().unwrap_or_default().to_lowercase();
    for q in entrecomillados(brief) {
        let q = q.to_lowercase();
        if let Some(e) = entradas.iter().find(|e| titulo(e).contains(&q)) {
            return Some(e.clone());
        }
    }
    let b = brief.to_lowercase();
    let la_de_arriba = ["arriba del todo", "primera entrada", "entrada de arriba", "la de arriba", "first entry"].iter().any(|f| b.contains(f));
    if la_de_arriba { entradas.into_iter().next() } else { None }
}

/// El texto de los archivos a los que manda un encargo, o vacío si no manda a
/// ninguno que se pueda leer.
pub(super) fn leido(brief: &str, cwd: &str) -> String {
    let mut salida = String::new();
    let mut van = 0;
    for ruta in nombrados(brief, cwd) {
        if van == TOPE_ARCHIVOS {
            break;
        }
        let es_buzon = ruta.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase().starts_with("buzon"));
        let texto = if es_buzon {
            leer(&ruta, TOPE_BUZON).and_then(|t| entrada_del_buzon(&t, brief)).map(|t| t.chars().take(TOPE_BYTES as usize).collect())
        } else {
            leer(&ruta, TOPE_BYTES)
        };
        if let Some(t) = texto {
            salida.push_str(&t);
            salida.push('\n');
            van += 1;
        }
    }
    salida
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn carpeta(nombre: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("adeorq-encargo-{nombre}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn se_lee_el_archivo_al_que_manda_el_encargo() {
        let d = carpeta("archivo");
        std::fs::write(d.join("juntar.md"), "# Juntar las ramas\n\nFusiona las tres.").unwrap();
        std::fs::write(d.join("AGENTS.md"), "# Reglas de la casa").unwrap();
        let cwd = d.to_string_lossy().into_owned();
        // La ruta entera, con el punto y seguido pegado, como la escriben de verdad.
        let brief = format!("Tu encargo entero está en {}. Léelo antes de nada, con el AGENTS.md de esta carpeta.", d.join("juntar.md").display());
        assert_eq!(leido(&brief, ""), "# Juntar las ramas\n\nFusiona las tres.\n");
        // Suelto, el de la carpeta donde nace; y entre comillas de código.
        assert!(leido("Haz lo de `juntar.md`.", &cwd).starts_with("# Juntar"));
        assert_eq!(leido("Haz lo de `juntar.md`.", ""), "");
        // Lo que no existe, lo de red y lo que no es un encargo, nada.
        assert_eq!(leido("Lee no-esta.md y AGENTS.md", &cwd), "");
        assert!(nombrados("Lee \\\\servidor\\cosa\\a.md y https://x.dev/b.md", &cwd).is_empty());
        std::fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn de_un_buzon_solo_su_entrada() {
        let buzon = "# Buzón\n\n## ENCARGO · Aplicar los textos\n\nAplica la tabla.\n\n## ENCARGO T2-B · Diseñar la portada\n\nTres propuestas.\n";
        let e = |brief: &str| entrada_del_buzon(buzon, brief);
        assert!(e("Está en BUZON.md, en la primera entrada.").unwrap().contains("Aplica la tabla"));
        assert!(!e("Está en BUZON.md, en la primera entrada.").unwrap().contains("Tres propuestas"));
        assert!(e("Búscalo con `grep -n \"ENCARGO T2-B\"` y léelo.").unwrap().contains("Tres propuestas"));
        assert!(e("La entrada «Diseñar la portada».").unwrap().contains("Tres propuestas"));
        // Sin decir cuál, ninguna: la de arriba puede ser de otra terminal.
        assert_eq!(e("Lee el BUZON.md de esta carpeta."), None);
    }

    #[test]
    fn un_archivo_enorme_no_se_lee_entero() {
        let d = carpeta("grande");
        std::fs::write(d.join("g.txt"), "a".repeat(200_000)).unwrap();
        let t = leido("Mira g.txt", &d.to_string_lossy());
        assert_eq!(t.len(), TOPE_BYTES as usize + 1);
        std::fs::remove_dir_all(&d).ok();
    }
}
