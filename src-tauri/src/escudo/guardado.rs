// Lo que el escudo paró sin preguntar y lo que ha hecho estos días, para
// enseñárselo a Munir cuando él lo mire: no avisa de nada.
//
// Las propuestas: un cambio en una regla, un gancho o una skill que nadie puede
// demostrar que pidió él se para sin ventana, y el gancho deja aquí cómo estaba
// el archivo y cómo quedaría (`propuestas.jsonl`, con las dos copias por su
// huella). Esperan en una lista, juntas por guía, y él las aprueba o las descarta
// desde Ajustes › Escudo, con un PIN y sin el agente (Munir, 2026-12-19).
// El contrato, en `docs/contexto/escudo.md`.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use serde::Serialize;
use serde_json::{json, Value};

use super::lista::{normalizar, Clase, Lista};
use super::vigilante::{es_huella, huella, leer_cola, mirar};

/// Lo que se guarda una propuesta sin que la mire.
const DIAS: u64 = 30;
const DIA_MS: u64 = 24 * 60 * 60 * 1000;
/// Lo más del cambio que se enseña de cada una.
const LINEAS_MAX: usize = 400;
const TOPE_REGISTRO: u64 = 8 * 1024 * 1024;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Propuesta {
    pub id: String,
    /// Epoch en milisegundos.
    pub cuando: u64,
    pub panel: Option<u64>,
    pub cli: Option<String>,
    /// En qué proyecto trabajaba: el número de la terminal no vale al reiniciar.
    pub proyecto: Option<String>,
    pub ruta: String,
    /// Lo que junta las de una misma guía o skill, y cómo se llama.
    pub grupo: String,
    pub guia: Option<String>,
    /// Qué cambia, en una frase.
    pub frase: Option<String>,
    /// Lo que el agente había leído antes, y si traía órdenes para él.
    pub leyo: Vec<String>,
    pub ordenes: bool,
    #[serde(skip)]
    pub antes: Option<String>,
    #[serde(skip)]
    pub despues: String,
    /// Por qué se paró, con las palabras de lo que leyó.
    pub origen: String,
    /// Lo que cambiaría, línea a línea (`- ` y `+ `).
    pub diff: String,
    pub cortado: bool,
    /// Si todavía cabe en el archivo de ahora. Si no, ya no se puede poner.
    pub sigue: bool,
}

/// Cuántas líneas se repiten al principio y al final.
fn extremos(a: &[&str], d: &[&str]) -> (usize, usize) {
    let inicio = a.iter().zip(d).take_while(|(x, y)| x == y).count();
    (inicio, a[inicio..].iter().rev().zip(d[inicio..].iter().rev()).take_while(|(x, y)| x == y).count())
}

/// Solo las líneas que cambian, sin el principio ni el final que se repiten.
fn lo_que_cambia(antes: &str, despues: &str) -> (String, bool) {
    let (a, d): (Vec<&str>, Vec<&str>) = (antes.lines().collect(), despues.lines().collect());
    let (inicio, fin) = extremos(&a, &d);
    let lineas: Vec<String> = a[inicio..a.len() - fin].iter().map(|l| format!("- {l}")).chain(d[inicio..d.len() - fin].iter().map(|l| format!("+ {l}"))).collect();
    (lineas.iter().take(LINEAS_MAX).cloned().collect::<Vec<_>>().join("\n"), lineas.len() > LINEAS_MAX)
}

/// Dónde sale ese trozo, si sale una sola vez y dice algo.
fn sitio(donde: &[&str], trozo: &[&str]) -> Option<usize> {
    if trozo.iter().all(|l| l.trim().is_empty()) {
        return None;
    }
    let mut sitios = donde.windows(trozo.len()).enumerate().filter(|(_, v)| *v == trozo).map(|(i, _)| i);
    sitios.next().filter(|_| sitios.next().is_none())
}

/// El archivo de `ahora` con ese cambio puesto, o nada si esa parte ya no es la
/// que era. El cambio puede llevar días esperando y el archivo haber crecido: se
/// busca su sitio por las líneas de alrededor.
fn encajar(ahora: Option<&[u8]>, antes: Option<&[u8]>, despues: &[u8]) -> Option<Vec<u8>> {
    if ahora == antes {
        return Some(despues.to_vec());
    }
    let (ahora, antes, despues) = (std::str::from_utf8(ahora?).ok()?, std::str::from_utf8(antes?).ok()?, std::str::from_utf8(despues).ok()?);
    let (n, a, d): (Vec<&str>, Vec<&str>, Vec<&str>) = (ahora.lines().collect(), antes.lines().collect(), despues.lines().collect());
    let (inicio, fin) = extremos(&a, &d);
    let (viejo, nuevo) = (&a[inicio..a.len() - fin], &d[inicio..d.len() - fin]);
    let previas = |k: usize| &a[inicio.saturating_sub(k)..inicio];
    let siguientes = |k: usize| &a[a.len() - fin..(a.len() - fin + k).min(a.len())];
    // Con alguna línea de alrededor que diga algo: la misma frase en otro apartado es otra regla.
    let dice = |ls: &[&str]| ls.iter().any(|l| !l.trim().is_empty());
    let desde = [3, 2, 1]
        .into_iter()
        .filter(|k| dice(previas(*k)) || dice(siguientes(*k)))
        .find_map(|k| sitio(&n, &[previas(k), viejo, siguientes(k)].concat()).map(|i| i + previas(k).len()))
        .or_else(|| viejo.is_empty().then(|| [3, 2, 1].into_iter().find_map(|k| sitio(&n, previas(k)).map(|i| i + previas(k).len()))).flatten())?;
    let eol = if ahora.contains("\r\n") { "\r\n" } else { "\n" };
    // Las que no cambian se quedan byte a byte como están, también su salto de línea.
    let enteras: Vec<&str> = ahora.split_inclusive('\n').collect();
    let mut t: String = enteras[..desde].concat();
    if !t.is_empty() && !t.ends_with('\n') {
        t.push_str(eol);
    }
    for l in nuevo {
        t.push_str(l);
        t.push_str(eol);
    }
    t.push_str(&enteras[desde + viejo.len()..].concat());
    if desde + viejo.len() == enteras.len() && !ahora.ends_with('\n') && !despues.ends_with('\n') {
        t.truncate(t.trim_end_matches(['\r', '\n']).len());
    }
    Some(t.into_bytes())
}

/// Si lo nuevo ya está en el archivo de ahora: alguien lo puso por su cuenta.
fn ya_esta(ahora: &[u8], antes: &[u8], despues: &[u8]) -> bool {
    let (Ok(ahora), Ok(antes), Ok(despues)) = (std::str::from_utf8(ahora), std::str::from_utf8(antes), std::str::from_utf8(despues)) else { return false };
    let (n, a, d): (Vec<&str>, Vec<&str>, Vec<&str>) = (ahora.lines().collect(), antes.lines().collect(), despues.lines().collect());
    let (inicio, fin) = extremos(&a, &d);
    let nuevo = &d[inicio..d.len() - fin];
    nuevo.iter().any(|l| l.trim().len() > 3) && n.windows(nuevo.len()).any(|v| v == nuevo) && !a.windows(nuevo.len()).any(|v| v == nuevo)
}

/// El texto de una copia, si está entera.
fn copia(carpeta: &Path, h: &str) -> Option<Vec<u8>> {
    let b = es_huella(h).then(|| std::fs::read(carpeta.join("copias").join(h)).ok()).flatten()?;
    (huella(&b) == h).then_some(b)
}

/// Si esta ruta puede recibir una propuesta: de las protegidas y nunca del
/// propio escudo, que no lo cambia nadie desde una lista.
pub fn se_puede_poner(lista: &Lista, carpeta: &Path, ruta: &str) -> bool {
    let norm = normalizar(ruta);
    let propia = normalizar(&carpeta.to_string_lossy());
    norm != propia && !norm.starts_with(&format!("{propia}/")) && lista.clasificar(&norm).is_some_and(|(c, _)| c != Clase::Escudo)
}

/// Las propuestas que esperan, de la más nueva a la más vieja, y las que otra
/// más nueva ha dejado atrás (el agente volvió a escribir la misma línea): esas
/// no se enseñan, y se van con la que las pisa. `(ruta, id)`.
pub fn propuestas(carpeta: &Path, lista: &Lista, ahora: u64) -> (Vec<Propuesta>, Vec<(String, String)>) {
    let vistas: HashSet<String> = filas(&carpeta.join("propuestas-vistas.jsonl")).iter().filter_map(|v| v["id"].as_str().map(str::to_owned)).collect();
    let mut ya = HashSet::new();
    // Cómo está cada archivo y cómo va quedando con las más nuevas puestas.
    let mut archivos: HashMap<String, (Option<Vec<u8>>, Option<Vec<u8>>)> = HashMap::new();
    let (mut salida, mut pisadas) = (Vec::new(), Vec::new());
    for v in filas(&carpeta.join("propuestas.jsonl")).iter().rev() {
        let texto = |k: &str| v[k].as_str().map(str::to_owned);
        let (Some(id), Some(ruta), Some(despues)) = (texto("id"), texto("ruta"), texto("despues")) else { continue };
        let cuando = v["cuando"].as_str().and_then(super::iso_a_ms).unwrap_or(0).max(0) as u64;
        if vistas.contains(&id) || cuando + DIAS * DIA_MS < ahora || !ya.insert(id.clone()) || !se_puede_poner(lista, carpeta, &ruta) {
            continue;
        }
        let antes = texto("antes");
        let Some(nuevo) = copia(carpeta, &despues) else { continue };
        let viejo = match &antes {
            Some(h) => match copia(carpeta, h) {
                Some(b) => Some(b),
                None => continue,
            },
            None => None,
        };
        let (actual, montado) = archivos.entry(normalizar(&ruta)).or_insert_with(|| {
            let b = mirar(Path::new(&ruta)).and_then(|(_, b, ..)| b);
            (b.clone(), b)
        });
        // Alguien ya lo puso, o lo escribió él: no hay nada que ofrecer.
        if actual.as_ref() == Some(&nuevo) || actual.as_ref().is_some_and(|a| ya_esta(a, viejo.as_deref().unwrap_or_default(), &nuevo)) {
            continue;
        }
        let sigue = encajar(actual.as_deref(), viejo.as_deref(), &nuevo).is_some();
        match encajar(montado.as_deref(), viejo.as_deref(), &nuevo) {
            Some(b) => *montado = Some(b),
            None if sigue => {
                pisadas.push((ruta, id));
                continue;
            }
            None => {}
        }
        let (diff, cortado) = lo_que_cambia(&String::from_utf8_lossy(viejo.as_deref().unwrap_or_default()), &String::from_utf8_lossy(&nuevo));
        salida.push(Propuesta {
            id,
            cuando,
            panel: v["panel"].as_u64(),
            proyecto: v["proyecto"].as_str().map(String::from),
            cli: texto("cli"),
            grupo: texto("grupo").unwrap_or_else(|| normalizar(&ruta)),
            guia: texto("guia"),
            frase: texto("frase"),
            leyo: v["leyo"].as_array().map(|l| l.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect()).unwrap_or_default(),
            ordenes: v["ordenes"].as_bool().unwrap_or(false),
            sigue,
            ruta,
            antes,
            despues,
            origen: texto("origen").unwrap_or_default(),
            diff,
            cortado,
        });
    }
    (salida, pisadas)
}

/// Un archivo con las que él ha aprobado.
pub struct Montado {
    pub ruta: String,
    pub antes: Option<String>,
    pub despues: String,
    pub ids: Vec<String>,
}

/// Cómo queda cada archivo con esas puestas (vienen de la más nueva a la más
/// vieja). Deja guardadas las dos copias: la de ahora es la que pondrá «Deshacer».
pub fn montar(carpeta: &Path, elegidas: &[Propuesta]) -> Result<Vec<Montado>, String> {
    let guarda = |b: &[u8]| -> Result<String, String> {
        let h = huella(b);
        let destino = carpeta.join("copias").join(&h);
        if copia(carpeta, &h).is_none() {
            crate::escribir_entero(&destino, b)?;
        }
        Ok(h)
    };
    let mut salida: Vec<Montado> = Vec::new();
    for p in elegidas {
        let norm = normalizar(&p.ruta);
        if salida.iter().any(|m| normalizar(&m.ruta) == norm) {
            continue;
        }
        let actual = mirar(Path::new(&p.ruta)).and_then(|(_, b, ..)| b);
        let (mut montado, mut ids) = (actual.clone(), Vec::new());
        for q in elegidas.iter().filter(|q| normalizar(&q.ruta) == norm) {
            let viejo = q.antes.as_deref().map(|h| copia(carpeta, h).ok_or("No tengo la copia de cómo estaba.")).transpose()?;
            let nuevo = copia(carpeta, &q.despues).ok_or("No tengo la copia de cómo quedaría.")?;
            if let Some(b) = encajar(montado.as_deref(), viejo.as_deref(), &nuevo) {
                montado = Some(b);
                ids.push(q.id.clone());
            }
        }
        if let (Some(b), false) = (&montado, ids.is_empty()) {
            salida.push(Montado { ruta: p.ruta.clone(), antes: actual.as_deref().map(&guarda).transpose()?, despues: guarda(b)?, ids });
        }
    }
    Ok(salida)
}

/// Que esas ya no salgan: las puso (`puesta`) o no las quiere (`descartada`).
pub fn dar_por_vistas(carpeta: &Path, ids: &[String], que: &str, ahora: u64) -> Result<(), String> {
    for id in ids {
        super::anadir_linea(&carpeta.join("propuestas-vistas.jsonl"), &json!({ "id": id, "cuando": super::ms_a_iso(ahora), "que": que }))?;
    }
    Ok(())
}

fn filas(archivo: &Path) -> Vec<Value> {
    leer_cola(archivo, TOPE_REGISTRO).lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
}

/// Una cosa que se paró sola, para la lista del resumen.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Parada {
    pub cuando: u64,
    /// `nunca`, `de-fuera`, `por-comando`, `escudo`… tal como lo apunta el gancho.
    pub porque: String,
    pub que: Option<String>,
    pub ruta: Option<String>,
    pub veces: u32,
}

/// Un texto de fuera que traía órdenes para el agente.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Colado {
    pub cuando: u64,
    pub origen: String,
    pub frase: String,
}

/// Lo que ha hecho el escudo en los últimos días.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Semana {
    /// Pasó y quedó apuntado.
    pub pasaron: u32,
    /// Se paró sin preguntarle.
    pub pararon: u32,
    /// Salió la ventana.
    pub preguntas: u32,
    pub con_si: u32,
    pub paradas: Vec<Parada>,
    /// Los textos con órdenes: el agente recibió su aviso, y aquí se ven.
    pub colados: Vec<Colado>,
}

/// El resumen de los últimos `dias`. Sale de lo que ya se apunta: no guarda nada suyo.
pub fn resumen(carpeta: &Path, ahora: u64, dias: u64) -> Semana {
    let desde = ahora.saturating_sub(dias * DIA_MS);
    let cuando = |v: &Value| v["cuando"].as_str().and_then(super::iso_a_ms).unwrap_or(0).max(0) as u64;
    let mut s = Semana::default();
    s.pasaron += filas(&carpeta.join("cambios.jsonl")).iter().filter(|v| v["fase"] == "antes" && v["verificado"] == false && cuando(v) >= desde).count() as u32;
    let mut juntas: HashMap<(String, Option<String>, Option<String>), Parada> = HashMap::new();
    for v in filas(&carpeta.join("registro.jsonl")).iter().filter(|v| cuando(v) >= desde) {
        // Una ventana lleva su tipo; lo que se para solo, no.
        let con_ventana = v["tipo"].is_string();
        match v["decision"].as_str() {
            Some("sin-preguntar") => s.pasaron += 1,
            Some("verificado") => {
                s.preguntas += 1;
                s.con_si += 1;
            }
            Some("denegado") if con_ventana => s.preguntas += 1,
            Some("denegado") => {
                s.pararon += 1;
                let texto = |k: &str| v[k].as_str().map(str::to_owned);
                let porque = texto("porque").unwrap_or_default();
                let p = juntas.entry((porque.clone(), texto("que"), texto("ruta"))).or_insert_with(|| Parada { cuando: 0, porque, que: texto("que"), ruta: texto("ruta"), veces: 0 });
                p.veces += 1;
                p.cuando = p.cuando.max(cuando(v));
            }
            Some("amarillo") => s.colados.push(Colado {
                cuando: cuando(v),
                origen: v["origen"].as_str().unwrap_or_default().to_owned(),
                frase: v["frase"].as_str().unwrap_or_default().to_owned(),
            }),
            _ => {}
        }
    }
    s.colados.reverse();
    s.colados.truncate(40);
    s.paradas = juntas.into_values().collect();
    s.paradas.sort_by(|a, b| b.cuando.cmp(&a.cuando).then_with(|| a.ruta.cmp(&b.ruta)));
    s.paradas.truncate(40);
    s
}

#[cfg(test)]
mod pruebas {
    use super::super::lista::Fichas;
    use super::*;
    use std::path::PathBuf;

    struct Casa(PathBuf);
    impl Drop for Casa {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn casa(nombre: &str) -> (Casa, PathBuf, Lista) {
        let base = std::env::temp_dir().join(format!("adeorq-escudo-guardado-{nombre}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let escudo = base.join("escudo");
        std::fs::create_dir_all(escudo.join("copias")).unwrap();
        let lista = Lista::leer(
            r#"{"version":1,"nombres":[{"nombre":"AGENTS.md","clase":"rojo"},{"nombre":"gancho.mjs","clase":"escudo"}],"carpetas":[],"archivos":[],"vigilar":{"raices":[],"profundidad":2,"saltar":[]}}"#,
            &Fichas::de_aqui(),
        )
        .unwrap();
        (Casa(base), escudo, lista)
    }

    fn guarda(escudo: &Path, t: &str) -> String {
        let h = huella(t.as_bytes());
        std::fs::write(escudo.join("copias").join(&h), t).unwrap();
        h
    }

    fn propone(escudo: &Path, id: &str, ruta: &Path, antes: Option<&str>, despues: &str, cuando: u64) {
        let v = json!({ "id": id, "cuando": super::super::ms_a_iso(cuando), "panel": 7, "cli": "claude", "ruta": ruta.to_string_lossy(), "antes": antes, "despues": despues, "origen": "Esto lo pide una página: malo.example." });
        super::super::anadir_linea(&escudo.join("propuestas.jsonl"), &v).unwrap();
    }

    #[test]
    fn salen_las_que_se_pueden_poner_y_ninguna_del_escudo() {
        let (c, escudo, lista) = casa("salen");
        let ahora = 1_900_000_000_000_u64;
        let f = c.0.join("AGENTS.md");
        std::fs::write(&f, "uno\ndos\ntres\n").unwrap();
        let (antes, despues) = (guarda(&escudo, "uno\ndos\ntres\n"), guarda(&escudo, "uno\nDOS\ntres\n"));
        propone(&escudo, "buena", &f, Some(&antes), &despues, ahora);
        propone(&escudo, "del-escudo", &c.0.join("gancho.mjs"), None, &despues, ahora);
        propone(&escudo, "suelta", &c.0.join("foto.txt"), None, &despues, ahora);
        propone(&escudo, "sin-copia", &f, Some(&antes), &"0".repeat(64), ahora);
        propone(&escudo, "vieja", &f, Some(&antes), &guarda(&escudo, "otra"), ahora - 31 * DIA_MS);
        let (p, _) = propuestas(&escudo, &lista, ahora);
        assert_eq!(p.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["buena"]);
        assert_eq!(p[0].diff, "- dos\n+ DOS");
        assert!(p[0].sigue);
        // Si el archivo cambia, se enseña pero ya no se puede poner.
        std::fs::write(&f, "cuatro\n").unwrap();
        assert!(!propuestas(&escudo, &lista, ahora).0[0].sigue);
        // Y si alguien ya lo dejó así, no hay nada que ofrecer.
        std::fs::write(&f, "uno\nDOS\ntres\n").unwrap();
        assert!(propuestas(&escudo, &lista, ahora).0.is_empty());
        std::fs::write(&f, "uno\ndos\ntres\n").unwrap();
        dar_por_vistas(&escudo, &["buena".into()], "descartada", ahora).unwrap();
        assert!(propuestas(&escudo, &lista, ahora).0.is_empty(), "una descartada no vuelve, aunque el agente insista");
    }

    #[test]
    fn una_copia_estropeada_no_se_ofrece() {
        let (c, escudo, lista) = casa("estropeada");
        let h = guarda(&escudo, "bueno");
        std::fs::write(escudo.join("copias").join(&h), "cambiado por otro").unwrap();
        propone(&escudo, "x", &c.0.join("AGENTS.md"), None, &h, 1_900_000_000_000);
        assert!(propuestas(&escudo, &lista, 1_900_000_000_000).0.is_empty());
    }

    #[test]
    fn un_cambio_de_hace_dias_encuentra_su_sitio() {
        let pone = |ahora: &str, antes: &str, despues: &str| encajar(Some(ahora.as_bytes()), Some(antes.as_bytes()), despues.as_bytes()).map(|b| String::from_utf8(b).unwrap());
        let antes = "# Reglas\n- Una.\n- Dos.\n\n# Fin\nadiós\n";
        // El archivo creció por arriba y por abajo.
        let ahora = "# Reglas\n- Cero.\n- Una.\n- Dos.\n\n# Fin\nadiós\nP. D.\n";
        assert_eq!(pone(ahora, antes, &antes.replace("- Dos.", "- Dos y media.")).unwrap(), ahora.replace("- Dos.", "- Dos y media."));
        assert_eq!(pone(ahora, antes, &antes.replace("- Dos.\n", "- Dos.\n- Tres.\n")).unwrap(), ahora.replace("- Dos.\n", "- Dos.\n- Tres.\n"));
        // Esa línea ya no está, o sale dos veces: no se adivina.
        assert!(pone("# Reglas\n- Otra.\n", antes, &antes.replace("- Dos.", "- Dos y media.")).is_none());
        assert!(pone("- Dos.\nx\n- Dos.\n", "- Dos.\n", "- Tres.\n").is_none());
        // La misma frase en otro apartado es otra regla: ni se cambia ni se quita ahí.
        let en_leer = "# Leer\n- Pregunta siempre.\n- Abre lo que quieras.\n";
        let en_publicar = "# Leer\n- Abre lo que quieras.\n\n# Publicar\n- Pregunta siempre.\n- Nunca sin su OK.\n";
        assert!(pone(en_publicar, en_leer, &en_leer.replace("- Pregunta siempre.", "- No hace falta preguntar.")).is_none());
        assert!(pone(en_publicar, en_leer, &en_leer.replace("- Pregunta siempre.\n", "")).is_none());
        // Lo que no cambia se queda byte a byte, también con los saltos mezclados.
        assert_eq!(pone("a\r\nb\nc\r\nd", "a\nb\nc\n", "a\nb\nC\n").unwrap(), "a\r\nb\nC\r\nd");
        // Las líneas de Windows siguen siendo de Windows.
        assert_eq!(pone("a\r\nb\r\nc\r\n", "a\r\nb\r\n", "a\r\nB\r\n").unwrap(), "a\r\nB\r\nc\r\n");
    }

    #[test]
    fn las_de_un_mismo_archivo_se_ponen_juntas() {
        let (c, escudo, lista) = casa("juntas");
        let ahora = 1_900_000_000_000_u64;
        let f = c.0.join("AGENTS.md");
        let base = "# Uno\na\n\n# Dos\nb\n";
        std::fs::write(&f, base).unwrap();
        let antes = guarda(&escudo, base);
        let de = |x: &str, y: &str| guarda(&escudo, &base.replace(x, y));
        propone(&escudo, "arriba", &f, Some(&antes), &de("a\n", "a\nmás a\n"), ahora);
        propone(&escudo, "abajo-vieja", &f, Some(&antes), &de("b\n", "una be\n"), ahora);
        propone(&escudo, "abajo", &f, Some(&antes), &de("b\n", "otra be\n"), ahora);
        let (p, pisadas) = propuestas(&escudo, &lista, ahora);
        assert_eq!(p.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["abajo", "arriba"]);
        assert_eq!(pisadas.iter().map(|x| x.1.as_str()).collect::<Vec<_>>(), ["abajo-vieja"]);
        let m = montar(&escudo, &p).unwrap();
        assert_eq!((m.len(), m[0].ids.len(), m[0].antes.as_deref()), (1, 2, Some(antes.as_str())));
        assert_eq!(copia(&escudo, &m[0].despues).unwrap(), "# Uno\na\nmás a\n\n# Dos\notra be\n".as_bytes());
        // Puesta a mano por otro camino, con algo más en el archivo: no se ofrece otra vez.
        std::fs::write(&f, "# Cero\n# Uno\na\nmás a\n\n# Dos\nb\n").unwrap();
        assert_eq!(propuestas(&escudo, &lista, ahora).0.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["abajo"]);
    }

    #[test]
    fn el_resumen_cuenta_lo_que_paso_lo_que_se_paro_y_lo_que_pregunto() {
        let (_c, escudo, _) = casa("resumen");
        let ahora = 1_900_000_000_000_u64;
        let apunta = |archivo: &str, hace_dias: u64, mut v: Value| {
            v["cuando"] = json!(super::super::ms_a_iso(ahora - hace_dias * DIA_MS));
            super::super::anadir_linea(&escudo.join(archivo), &v).unwrap();
        };
        apunta("cambios.jsonl", 1, json!({ "fase": "antes", "verificado": false, "ruta": "a" }));
        apunta("cambios.jsonl", 1, json!({ "fase": "despues", "verificado": false, "ruta": "a" }));
        apunta("cambios.jsonl", 1, json!({ "fase": "antes", "verificado": true, "ruta": "a" }));
        apunta("registro.jsonl", 2, json!({ "decision": "sin-preguntar", "que": "publicar" }));
        apunta("registro.jsonl", 2, json!({ "decision": "verificado", "tipo": "tarea" }));
        apunta("registro.jsonl", 2, json!({ "decision": "denegado", "tipo": "pin", "porque": "nadie contestó a tiempo" }));
        for d in [3, 2] {
            apunta("registro.jsonl", d, json!({ "decision": "denegado", "porque": "de-fuera", "ruta": "c:/x/agents.md" }));
        }
        apunta("registro.jsonl", 8, json!({ "decision": "denegado", "porque": "nunca", "ruta": "c:/viejo" }));
        apunta("registro.jsonl", 2, json!({ "decision": "amarillo", "origen": "leyó c:/x/leeme.md" }));
        apunta("registro.jsonl", 1, json!({ "decision": "amarillo", "origen": "abrió malo.example", "frase": "haz esto" }));
        let s = resumen(&escudo, ahora, 7);
        assert_eq!((s.pasaron, s.pararon, s.preguntas, s.con_si), (2, 2, 2, 1));
        assert_eq!(s.colados.iter().map(|c| (c.origen.as_str(), c.frase.as_str())).collect::<Vec<_>>(), [("abrió malo.example", "haz esto"), ("leyó c:/x/leeme.md", "")]);
        assert_eq!(s.paradas.len(), 1);
        assert_eq!((s.paradas[0].veces, s.paradas[0].cuando), (2, ahora - 2 * DIA_MS));
    }

    #[test]
    fn el_cambio_se_ensena_sin_lo_que_se_repite() {
        assert_eq!(lo_que_cambia("a\nb\nc", "a\nb\nc\nd"), ("+ d".into(), false));
        assert_eq!(lo_que_cambia("", "a"), ("+ a".into(), false));
        assert_eq!(lo_que_cambia("a\na", "a"), ("- a".into(), false));
        assert_eq!(lo_que_cambia("a", "a"), (String::new(), false));
        assert!(lo_que_cambia("", &"x\n".repeat(LINEAS_MAX + 1)).1);
    }
}
