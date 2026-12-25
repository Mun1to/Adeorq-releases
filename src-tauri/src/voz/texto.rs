//! Lo que sale del modelo, dejado como se lo quiere encontrar quien lo dictó.

/// Lo que whisper se inventa cuando le das silencio.
///
/// No es un fallo de la instalación: los modelos de whisper se entrenaron con
/// subtítulos de vídeo, así que ante audio vacío devuelven las frases que más
/// veces aparecían al final de aquellos archivos. Sale entera, con puntuación y
/// sin corchetes, así que el filtro de [BLANK_AUDIO] no la ve pasar, y de ahí
/// iría derecha al prompt de una terminal.
///
/// Se compara la línea COMPLETA y no por trozos, salvo el dominio de los
/// subtítulos, que nadie va a dictar: si de verdad has dicho algo, tu frase no
/// va a ser exactamente una de estas.
fn es_alucinacion(linea: &str) -> bool {
    let l: String = llano(linea)
        .chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace() || *c == '.')
        .collect();
    let l = l.trim();
    if l.contains("amara.org") {
        return true;
    }
    const INVENTADAS: [&str; 8] = [
        "gracias por ver el video",
        "gracias por ver el video.",
        "suscribete al canal",
        "suscribete a mi canal",
        "gracias por su atencion",
        "thanks for watching",
        "thank you for watching",
        "please subscribe to my channel",
    ];
    INVENTADAS.contains(&l)
}

/// En minúsculas y sin tildes, para comparar.
fn llano(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .map(|c| match c {
            'á' => 'a',
            'é' => 'e',
            'í' => 'i',
            'ó' => 'o',
            'ú' | 'ü' => 'u',
            _ => c,
        })
        .collect()
}

/// Los nombres de la casa, para dárselos de pista a whisper (`--prompt`).
/// Parakeet no admite pistas: a él se le corrige después (`NOMBRES`).
pub const PISTA: &str = "Orquio, Orki, Adeorq, Claude, Vidorq, VoCript.";

/// Lo que los modelos escriben cuando oyen un nombre que no conocen, y el
/// nombre. Solo entran palabras que no existen en español ni en inglés:
/// «orquídea» o «nube» no se tocan.
const NOMBRES: &[(&str, &str)] = &[
    ("a de orku", "Adeorq"),
    ("a de orq", "Adeorq"),
    ("a de orc", "Adeorq"),
    ("deor q", "Adeorq"),
    ("adeor q", "Adeorq"),
    ("bidor q", "Vidorq"),
    ("vidor q", "Vidorq"),
    ("haz pus", "haz push"),
    ("hacer pus", "hacer push"),
    ("cloud code", "Claude Code"),
    ("orkio", "Orquio"),
    ("orkyo", "Orquio"),
    ("orkeo", "Orquio"),
    ("orqueo", "Orquio"),
    ("orcheo", "Orquio"),
    ("orchio", "Orquio"),
    ("orquio", "Orquio"),
    ("orquideo", "Orquio"),
    ("orky", "Orki"),
    ("orqui", "Orki"),
    ("orki", "Orki"),
    ("adeorq", "Adeorq"),
    ("adeork", "Adeorq"),
    ("adeorku", "Adeorq"),
    ("adeorc", "Adeorq"),
    ("adeorcu", "Adeorq"),
    ("adehorcu", "Adeorq"),
    ("adeorque", "Adeorq"),
    ("deorq", "Adeorq"),
    ("deorku", "Adeorq"),
    ("deorque", "Adeorq"),
    ("vidorq", "Vidorq"),
    ("vidorcu", "Vidorq"),
    ("vidorc", "Vidorq"),
    ("bidorq", "Vidorq"),
    ("claud", "Claude"),
    ("supabeis", "Supabase"),
    ("supabais", "Supabase"),
];

/// «Cloud» es casi siempre Claude, menos cuando lo rodea esto.
const CLOUD_DE_VERDAD: &[&str] = &[
    "google", "oracle", "ibm", "adobe", "creative", "alibaba", "sound", "private", "computing", "storage", "run",
    "functions", "native", "the",
];

/// Una palabra partida en lo que lleva delante, ella y lo que lleva detrás.
fn partes(p: &str) -> (&str, &str, &str) {
    let ini = p.find(char::is_alphanumeric).unwrap_or(p.len());
    let fin = p.rfind(char::is_alphanumeric).map_or(ini, |i| i + p[i..].chars().next().map_or(0, char::len_utf8));
    (&p[..ini], &p[ini..fin], &p[fin..])
}

fn con_nombres(texto: &str) -> String {
    let palabras: Vec<&str> = texto.split_whitespace().collect();
    let llanas: Vec<String> = palabras.iter().map(|p| llano(partes(p).1)).collect();
    let mut sale: Vec<String> = Vec::with_capacity(palabras.len());
    let mut i = 0;
    'palabra: while i < palabras.len() {
        for (mal, bien) in NOMBRES {
            let n = mal.split(' ').count();
            // De varias palabras, solo si van seguidas y sin signos en medio.
            if i + n <= palabras.len()
                && mal.split(' ').eq(llanas[i..i + n].iter().map(String::as_str))
                && palabras[i..i + n - 1].iter().all(|p| partes(p).2.is_empty())
            {
                let (antes, tras) = (partes(palabras[i]).0, partes(palabras[i + n - 1]).2);
                sale.push(format!("{antes}{bien}{tras}"));
                i += n;
                continue 'palabra;
            }
        }
        if llanas[i] == "cloud" {
            let al_lado = |j: Option<usize>| j.and_then(|j| llanas.get(j)).is_some_and(|v| CLOUD_DE_VERDAD.contains(&v.as_str()));
            if !al_lado(i.checked_sub(1)) && !al_lado(Some(i + 1)) {
                let (antes, _, tras) = partes(palabras[i]);
                sale.push(format!("{antes}Claude{tras}"));
                i += 1;
                continue;
            }
        }
        sale.push(palabras[i].to_string());
        i += 1;
    }
    sale.join(" ")
}

/// El texto pelado, en una línea: sin las marcas de silencio, sin lo que
/// whisper se inventa y con los nombres de la casa bien escritos.
///
/// Nunca empieza por `/`, `!`, `#` ni `@`: en la caja de un agente eso es una
/// orden, y hablar no da órdenes de barra ni de consola.
pub fn limpiar(salida: &str) -> String {
    let junto = salida
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('[') && !l.starts_with('('))
        .filter(|l| !es_alucinacion(l))
        .collect::<Vec<_>>()
        .join(" ");
    let junto: String = junto.chars().filter(|c| !c.is_control()).collect();
    let texto = con_nombres(junto.trim_start_matches(|c: char| c.is_whitespace() || matches!(c, '/' | '!' | '#' | '@')));
    // Una cifra sola va con letras: con un menú abierto, un «2» no se escribe, se elige.
    match texto.trim_end_matches('.').parse::<usize>() {
        Ok(n) if n < 10 => CIFRAS[n].to_string(),
        _ => texto,
    }
}

const CIFRAS: [&str; 10] = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve"];

/// Qué parte del texto son palabras de relleno del inglés, de 0 a 1.
///
/// Parakeet entiende 25 idiomas y no se le puede decir cuál: con alguien
/// hablando deprisa, a veces se pasa al inglés a mitad de una frase en español
/// y la traduce mal. En español estas palabras no salen, ni con jerga técnica.
pub fn cuanto_ingles(texto: &str) -> f32 {
    const DEL_INGLES: [&str; 18] = [
        "the", "and", "of", "is", "to", "we", "you", "have", "which", "that", "with", "for", "your", "our", "it's", "this",
        "are", "what",
    ];
    let palabras: Vec<String> = texto.split_whitespace().map(|p| llano(partes(p).1)).filter(|p| !p.is_empty()).collect();
    let n = palabras.iter().filter(|p| DEL_INGLES.contains(&p.as_str())).count();
    if n < 2 {
        return 0.0;
    }
    n as f32 / palabras.len() as f32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn los_nombres_de_la_casa_salen_bien_escritos() {
        for (oido, bien) in [
            ("Abre una terminal en Orky y dile a Cloud que revise.", "Abre una terminal en Orki y dile a Claude que revise."),
            ("En Adeorku falla el lienzo, y en Vidorcu no.", "En Adeorq falla el lienzo, y en Vidorq no."),
            ("La web de Orchio, y a de Orku abre", "La web de Orquio, y Adeorq abre"),
            ("abre Deor Q, que falta uno", "abre Adeorq, que falta uno"),
            ("luego haz pus de la rama", "luego haz push de la rama"),
            ("una nota de orquídeo, y otra más", "una nota de Orquio, y otra más"),
        ] {
            assert_eq!(limpiar(oido), bien);
        }
    }

    #[test]
    fn lo_que_existe_de_verdad_no_se_toca() {
        for igual in [
            "Regálale una orquídea a mi madre.",
            "Lo tengo en Google Cloud y en la nube.",
            "Eso es cloud computing.",
            "La herida tiene pus.",
            "Quiero ver a Deor, Q no.",
            "¿Qué tal? (bien)",
        ] {
            assert_eq!(limpiar(igual), igual);
        }
    }

    #[test]
    fn el_silencio_y_lo_inventado_no_llegan() {
        assert_eq!(limpiar("[BLANK_AUDIO]\n(música)\n"), "");
        assert_eq!(limpiar(" Gracias por ver el vídeo.\n"), "");
        assert_eq!(limpiar("¡Suscríbete al canal!"), "");
        assert_eq!(limpiar("Hola.\n\n Sigue.\n"), "Hola. Sigue.");
    }

    #[test]
    fn hablar_no_da_ordenes() {
        assert_eq!(limpiar("/clear"), "clear");
        assert_eq!(limpiar(" !rm -rf"), "rm -rf");
        assert_eq!(limpiar("# apunta esto"), "apunta esto");
        assert_eq!(limpiar("\u{1b}[31mhola\u{7}"), "[31mhola");
        assert_eq!(limpiar("¡Hazlo ya!"), "¡Hazlo ya!");
        assert_eq!((limpiar("2."), limpiar(" 1"), limpiar("12")), ("dos".into(), "uno".into(), "12".into()));
    }

    #[test]
    fn se_nota_cuando_se_pasa_al_ingles() {
        assert!(cuanto_ingles("we have the receta and mezclamos. Then you put it to the horno for veinte minutos.") > 0.3);
        assert!(cuanto_ingles("It's the lista of the compra with pan and queso for this tarde") > 0.3);
        assert_eq!(cuanto_ingles("Sube el branch a main y mira el deploy, que to no carga"), 0.0);
        assert_eq!(cuanto_ingles("Riega las plantas y apaga la luz del pasillo."), 0.0);
    }
}
