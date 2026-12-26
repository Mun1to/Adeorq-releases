//! Lo tuyo de hoy, sacado de la lista que ya llevas en otro programa.
//!
//! Adeorq no guarda otra lista: le pregunta a la tuya por una dirección de ESTE
//! equipo, apuntada en `mi-lista.json`, en su carpeta de datos. Sin ese archivo
//! no hay nada de esto.
//!
//! ```json
//! { "leer": "http://127.0.0.1:8793/todo/datos",
//!   "contestar": "http://127.0.0.1:8793/todo/responder",
//!   "llave": "C:\\ruta\\a\\la\\llave.txt" }
//! ```
//!
//! `leer` se pide con `?k=<llave>` y devuelve `{"loTuyo": [...]}`; `contestar`
//! recibe `{"k", "clave", "sel", "texto", "desde"}`. La forma de cada cosa, en
//! `docs/contexto/movil.md`. Cuál se avisa y cuándo lo decide la ventana
//! (`src/lib/tareaMovil.ts`); en el móvil se ve y se contesta (`/api/tarea`).
//!
//! Lo que llega es de otro programa: solo se habla con este equipo, y de cada
//! cosa pasa lo que se enseña, recortado, con los botones que valen en un móvil.

use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

const ARCHIVO: &str = "mi-lista.json";
const BUENOS_DIAS: &str = "buenos-dias.txt";
const PLAZO: Duration = Duration::from_secs(10);

#[derive(Deserialize)]
struct Lista {
    leer: String,
    contestar: String,
    /// El archivo donde está su llave: aquí nunca se copia.
    #[serde(default)]
    llave: Option<PathBuf>,
}

fn lista_en(dir: &Path) -> Result<Option<Lista>, String> {
    let Ok(texto) = std::fs::read_to_string(dir.join(ARCHIVO)) else { return Ok(None) };
    let l: Lista = serde_json::from_str(texto.trim_start_matches('\u{feff}')).map_err(|e| format!("{ARCHIVO} no se entiende: {e}"))?;
    de_este_equipo(&l.leer)?;
    de_este_equipo(&l.contestar)?;
    Ok(Some(l))
}

/// Tu lista y su llave no salen de este equipo.
fn de_este_equipo(url: &str) -> Result<reqwest::Url, String> {
    let u = reqwest::Url::parse(url).map_err(|_| format!("{ARCHIVO}: esa dirección no se entiende"))?;
    let local = matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if u.scheme() != "http" || !local || !u.username().is_empty() || u.password().is_some() {
        return Err(format!("{ARCHIVO}: la dirección tiene que ser de este equipo (http://127.0.0.1)"));
    }
    Ok(u)
}

fn llave_de(l: &Lista) -> Result<String, String> {
    let Some(ruta) = &l.llave else { return Ok(String::new()) };
    std::fs::read_to_string(ruta).map(|k| k.trim().to_string()).map_err(|_| "No puedo leer la llave de tu lista.".into())
}

async fn hablar(url: reqwest::Url, cuerpo: Option<Value>) -> Result<Value, String> {
    let cliente = reqwest::Client::builder()
        .timeout(PLAZO)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.without_url().to_string())?;
    let pide = match &cuerpo {
        Some(c) => cliente.post(url).json(c),
        None => cliente.get(url),
    };
    // Sin la dirección en los errores: al leer, lleva la llave.
    let r = pide.send().await.map_err(|_| "La lista de tu PC no responde. Prueba otra vez en un minuto.".to_string())?;
    let bien = r.status().is_success();
    let v: Value = r.json().await.map_err(|_| "Tu lista ha contestado algo que no entiendo.".to_string())?;
    if bien {
        Ok(v)
    } else {
        Err(v["error"].as_str().unwrap_or("Tu lista no ha querido.").chars().take(200).collect())
    }
}

fn texto(v: &Value, max: usize) -> String {
    v.as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(max).collect()
}

fn clave_vale(c: &str) -> bool {
    !c.is_empty() && c.len() <= 120 && c.bytes().all(|b| b.is_ascii_alphanumeric() || b"_:.-".contains(&b))
}

/// De una cosa de la lista, lo que se enseña. `None`: no es algo que hacer.
fn limpia(v: &Value) -> Option<Value> {
    let clave = v["clave"].as_str().filter(|c| clave_vale(c))?;
    let tipo = v["tipo"].as_str().filter(|t| matches!(*t, "tarea" | "decision"))?;
    let titulo = texto(&v["titulo"], 200);
    if titulo.is_empty() {
        return None;
    }
    // «¿Limpio el disco? Quedan 22 libres»: la pregunta es el título, y el dato va con el porqué.
    let (titulo, porque) = match titulo.split_once("? ") {
        Some((pregunta, dato)) if !dato.trim().is_empty() => {
            let dato = dato.trim();
            let punto = if dato.ends_with(['.', '!', '?', '…']) { "" } else { "." };
            (format!("{pregunta}?"), format!("{dato}{punto} {}", texto(&v["porque"], 600)).trim().to_string())
        }
        _ => (titulo, texto(&v["porque"], 600)),
    };
    let varios = |campo: &str| v[campo].as_array().cloned().unwrap_or_default();
    let botones: Vec<Value> = varios("botones")
        .iter()
        .filter_map(|b| {
            let t = texto(&b["texto"], 60);
            let url = b["url"].as_str().filter(|u| u.len() <= 2000 && reqwest::Url::parse(u).is_ok_and(|x| matches!(x.scheme(), "https" | "http")));
            match (url, b["copiar"].as_str()) {
                _ if t.is_empty() => None,
                (Some(u), _) => Some(json!({ "texto": t, "url": u })),
                (None, Some(c)) => Some(json!({ "texto": t, "copiar": c.chars().take(4000).collect::<String>() })),
                _ => None,
            }
        })
        .take(6)
        .collect();
    let opciones: Vec<Value> = varios("opciones")
        .iter()
        .take(12)
        .map(|o| json!({ "texto": texto(&o["texto"], 200), "detalle": texto(&o["detalle"], 600), "recomendada": o["recomendada"] == true }))
        .collect();
    let fecha = |campo: &str| Some(texto(&v[campo], 30)).filter(|s| !s.is_empty());
    Some(json!({
        "clave": clave,
        "tipo": tipo,
        "titulo": titulo,
        "proyecto": texto(&v["proyecto_nombre"], 60),
        "porque": porque,
        "pasos": varios("pasos").iter().map(|p| texto(p, 300)).filter(|p| !p.is_empty()).take(12).collect::<Vec<_>>(),
        // Los que abren un archivo de este PC no valen fuera: se dice, y no se enseñan.
        "enElPc": botones.is_empty() && !varios("botones").is_empty(),
        // Los que abren una app («instagram://») tampoco se enseñan, pero de cuál son decide si se avisa.
        "apps": varios("botones").iter().filter_map(|b| Some(texto(&json!(reqwest::Url::parse(b["url"].as_str()?).ok()?.scheme()), 20))).filter(|s| !matches!(s.as_str(), "http" | "https" | "file")).take(6).collect::<Vec<_>>(),
        "botones": botones,
        "opciones": opciones,
        "varias": v["varias"] == true,
        "dime": texto(&v["dime"], 300),
        "dia": texto(&v["dia"], 10),
        "hora": texto(&v["hora"], 5),
        "desde": fecha("desde"),
        "vence": fecha("vence"),
        "bloqueado": v["bloqueado"] == true,
    }))
}

async fn leer_en(dir: &Path) -> Result<Option<Vec<Value>>, String> {
    let Some(l) = lista_en(dir)? else { return Ok(None) };
    let mut url = de_este_equipo(&l.leer)?;
    url.query_pairs_mut().append_pair("k", &llave_de(&l)?);
    let v = hablar(url, None).await?;
    Ok(Some(v["loTuyo"].as_array().map(|t| t.iter().filter_map(limpia).collect()).unwrap_or_default()))
}

async fn contestar_en(dir: &Path, clave: &str, sel: &[u64], dicho: &str) -> Result<(), String> {
    if !clave_vale(clave) {
        return Err("Eso ya no está en tu lista.".into());
    }
    let l = lista_en(dir)?.ok_or("Aquí no hay ninguna lista apuntada.")?;
    let cuerpo = json!({ "k": llave_de(&l)?, "clave": clave, "sel": sel, "texto": dicho, "desde": "el móvil" });
    hablar(de_este_equipo(&l.contestar)?, Some(cuerpo)).await.map(|_| ())
}

/// Lo de la lista para la ventana, que elige cuál se avisa. `None`: no hay lista.
#[tauri::command]
pub async fn tareas_de_hoy() -> Result<Option<Value>, String> {
    let tareas = leer_en(&crate::dir_datos()?).await?;
    Ok(tareas.map(|t| json!({ "dormido": crate::dormir::estado().puesto, "tareas": t })))
}

/// Cuándo diste los buenos días, en milisegundos. Lo tuyo avisa por la tarde, y antes
/// solo si ya los has dado hoy: se lo dices al agente que sea y él escribe este archivo.
/// Vale cuándo se escribió, no lo que pone.
#[tauri::command(async)]
pub fn buenos_dias() -> Option<u64> {
    buenos_dias_en(&crate::dir_datos().ok()?)
}

fn buenos_dias_en(dir: &Path) -> Option<u64> {
    let escrito = std::fs::metadata(dir.join(BUENOS_DIAS)).ok()?.modified().ok()?;
    Some(escrito.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64)
}

/// Una, para el móvil. `None`: ya no está en la lista.
pub fn una(clave: &str) -> Result<Option<Value>, String> {
    let dir = crate::dir_datos()?;
    let todas = aparte(async move { leer_en(&dir).await })?;
    Ok(todas.unwrap_or_default().into_iter().find(|t| t["clave"] == clave))
}

pub fn contestar(clave: &str, sel: &[u64], dicho: &str) -> Result<(), String> {
    let dir = crate::dir_datos()?;
    let (clave, sel, dicho) = (clave.to_string(), sel.to_vec(), dicho.to_string());
    aparte(async move { contestar_en(&dir, &clave, &sel, &dicho).await })
}

/// En su hilo: `block_on` dentro de otro que ya espera entra en pánico (`bots.rs`).
fn aparte<T: Send + 'static>(que: impl std::future::Future<Output = Result<T, String>> + Send + 'static) -> Result<T, String> {
    std::thread::spawn(move || tauri::async_runtime::block_on(que)).join().map_err(|_| "La lista de tu PC no responde. Prueba otra vez en un minuto.".to_string())?
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use std::io::{Read, Write};

    /// Una lista de mentira: contesta lo mismo a todo y guarda lo que le piden.
    fn lista_de_mentira(nombre: &str, estado: &str, respuesta: &str, veces: usize) -> (PathBuf, std::thread::JoinHandle<Vec<String>>) {
        let s = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let puerto = s.local_addr().unwrap().port();
        let dir = std::env::temp_dir().join(format!("adeorq-tareas-{nombre}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("llave.txt"), "llave-de-mentira\n").unwrap();
        let base = format!("http://127.0.0.1:{puerto}/todo");
        std::fs::write(dir.join(ARCHIVO), json!({ "leer": format!("{base}/datos"), "contestar": format!("{base}/responder"), "llave": dir.join("llave.txt") }).to_string()).unwrap();
        let todo = format!("HTTP/1.1 {estado}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{respuesta}", respuesta.len());
        let h = std::thread::spawn(move || {
            (0..veces)
                .map(|_| {
                    let (mut c, _) = s.accept().unwrap();
                    c.set_read_timeout(Some(Duration::from_millis(400))).unwrap();
                    let (mut pedido, mut b) = (Vec::new(), [0u8; 4096]);
                    while let Ok(n) = c.read(&mut b) {
                        pedido.extend_from_slice(&b[..n]);
                        if n == 0 || (pedido.starts_with(b"GET") && pedido.ends_with(b"\r\n\r\n")) {
                            break;
                        }
                    }
                    c.write_all(todo.as_bytes()).unwrap();
                    String::from_utf8_lossy(&pedido).into_owned()
                })
                .collect()
        });
        (dir, h)
    }

    #[test]
    fn tu_lista_solo_puede_estar_en_este_equipo() {
        for bien in ["http://127.0.0.1:8793/todo/datos", "http://localhost:9/x", "http://[::1]:9/x"] {
            assert!(de_este_equipo(bien).is_ok(), "{bien}");
        }
        for mal in ["https://otra.web/x", "http://127.0.0.1.otra.web/x", "http://otra.web@127.0.0.1/x", "file:///C:/x", "http://192.168.1.4/x", ""] {
            assert!(de_este_equipo(mal).is_err(), "{mal}");
        }
    }

    #[test]
    fn los_buenos_dias_son_de_cuando_se_escriben() {
        let dir = std::env::temp_dir().join(format!("adeorq-buenos-dias-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(buenos_dias_en(&dir), None, "sin archivo, no los has dado");
        std::fs::write(dir.join(BUENOS_DIAS), "ya\n").unwrap();
        let ahora = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        let dados = buenos_dias_en(&dir).unwrap();
        assert!(dados.abs_diff(ahora) < 60_000, "{dados} y son las {ahora}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn de_cada_cosa_pasa_solo_lo_que_se_ensena() {
        let v = limpia(&json!({
            "clave": "g:0011223344556677:t4", "tipo": "tarea", "titulo": "Publica\u{0} el vídeo", "proyecto_nombre": "Tienda", "dia": "2026-12-25",
            "botones": [
                { "texto": "Abrir mis vídeos", "url": "https://ejemplo.com/videos" },
                { "texto": "El guion", "url": "file:///C:/guion.txt" },
                { "texto": "Abrir Instagram", "url": "instagram://camera" },
                { "texto": "Raro", "url": "javascript:alert(1)" },
                { "texto": "Copiar el texto", "copiar": "hola" }
            ],
            "ruta": "C:\\secreto"
        }))
        .unwrap();
        assert_eq!(v["titulo"], "Publica el vídeo");
        assert_eq!(v["botones"], json!([{ "texto": "Abrir mis vídeos", "url": "https://ejemplo.com/videos" }, { "texto": "Copiar el texto", "copiar": "hola" }]));
        assert!(v.get("ruta").is_none() && v["enElPc"] == false);
        assert_eq!(v["apps"], json!(["instagram", "javascript"]));
        assert_eq!(limpia(&json!({ "clave": "c:a", "tipo": "tarea", "titulo": "Mira", "botones": [{ "texto": "Ver", "ver": "file:///C:/x.html" }] })).unwrap()["enElPc"], true);
        let d = limpia(&json!({ "clave": "c:a", "tipo": "decision", "titulo": "¿Limpio el disco? Quedan 22 libres", "porque": "Si se llena, se para." })).unwrap();
        assert_eq!((&d["titulo"], &d["porque"]), (&json!("¿Limpio el disco?"), &json!("Quedan 22 libres. Si se llena, se para.")));
        for mal in [json!({ "clave": "c:a", "tipo": "aviso", "titulo": "x" }), json!({ "clave": "../x", "tipo": "tarea", "titulo": "x" }), json!({ "clave": "c:a", "tipo": "tarea" }), json!(null)] {
            assert!(limpia(&mal).is_none(), "{mal}");
        }
    }

    #[test]
    fn se_lee_y_se_contesta_con_su_llave() {
        let (dir, h) = lista_de_mentira("bien", "200 OK", r#"{"ok":true,"loTuyo":[{"clave":"c:uno","tipo":"tarea","titulo":"Uno"},{"clave":"c:dos","tipo":"ver","titulo":"Dos"}]}"#, 2);
        let d = dir.clone();
        let v = aparte(async move { leer_en(&d).await }).unwrap().unwrap();
        assert_eq!(v.iter().map(|t| t["clave"].as_str().unwrap()).collect::<Vec<_>>(), ["c:uno"]);
        let d = dir.clone();
        aparte(async move { contestar_en(&d, "c:uno", &[1], "vale").await }).unwrap();
        let pedidos = h.join().unwrap();
        assert!(pedidos[0].starts_with("GET /todo/datos?k=llave-de-mentira "), "{}", pedidos[0]);
        let cuerpo: Value = serde_json::from_str(pedidos[1].split("\r\n\r\n").nth(1).unwrap()).unwrap();
        assert_eq!(cuerpo, json!({ "k": "llave-de-mentira", "clave": "c:uno", "sel": [1], "texto": "vale", "desde": "el móvil" }));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn si_la_lista_dice_que_no_se_dice_por_que() {
        let (dir, h) = lista_de_mentira("mal", "409 Conflict", r#"{"ok":false,"error":"ya no está en lo tuyo"}"#, 1);
        let d = dir.clone();
        assert_eq!(aparte(async move { contestar_en(&d, "c:uno", &[], "").await }).unwrap_err(), "ya no está en lo tuyo");
        h.join().unwrap();
        // Y sin archivo no hay lista, que no es un fallo.
        std::fs::remove_file(dir.join(ARCHIVO)).unwrap();
        let d = dir.clone();
        assert!(aparte(async move { leer_en(&d).await }).unwrap().is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
