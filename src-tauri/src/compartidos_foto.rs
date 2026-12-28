//! La foto de cada cosa de «Para ver»: el primer fotograma útil del vídeo, la
//! primera pantalla de la página o de la web, o la imagen encogida.
//!
//! Munir, 2026-12-26, con una captura de la lista: «y porque el to look at se ve
//! tan feo». Las páginas y los vídeos no tenían foto ninguna, y la de una web se
//! capturaba al abrir la lista: varios segundos con un `<img>` vacío, una detrás
//! de otra, y nada si la web ya estaba parada. Ahora la foto se hace UNA vez, al
//! compartirla, y se guarda junto a la lista (`<id>.webp`); si falta (algo
//! compartido antes, o el PC se apagó a medias), se hace la primera vez que se pide.
//!
//! Todas salen del Edge del sistema sin ventana (`compartidos::con_el_edge`). Un
//! archivo no se le abre por su ruta: se le sirve desde un puerto de usar y tirar
//! (`Taller`) que solo conoce ese archivo. Así la página corre como en el móvil,
//! con la misma política, y no puede meter en su foto otro archivo del disco
//! (`file:///…`), que se saltaría las carpetas prohibidas.

use crate::compartidos::{self, Compartido, Tipo, Video};
use crate::movil::{escribir, leer_peticion, Peticion, Respuesta};
use std::collections::HashMap;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

pub const MIME: &str = "image/webp";
/// La tarjeta enseña los 720 x 450 de arriba. Lo que sobra por abajo es lo que
/// el Edge le quita a la página por su barra, que no pinta (93 px).
const ANCHO: u32 = 720;
const ALTO: u32 = 545;
/// Tras un fallo no se abre otro Edge por lo mismo hasta pasado este rato.
const FALLO_VALE: Duration = Duration::from_secs(600);
/// Lo que se espera a que el vídeo o la imagen estén pintados.
const PINTAR: Duration = Duration::from_secs(20);

/// Un Edge cada vez: quince cosas por enseñar no abren quince navegadores.
static UNA: Mutex<()> = Mutex::new(());
static FALLIDAS: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);

fn fallo_hace_poco(id: &str) -> bool {
    let mut f = FALLIDAS.lock().unwrap_or_else(|e| e.into_inner());
    let f = f.get_or_insert_with(HashMap::new);
    f.retain(|_, cuando| cuando.elapsed() < FALLO_VALE);
    f.contains_key(id)
}

/// La foto de `c`: la guardada, o la que haga `fabricar`, que se guarda. El
/// archivo se vuelve a comprobar cada vez, como en `compartidos::contenido`.
pub fn foto(
    dir: &Path,
    c: &Compartido,
    raices: &[PathBuf],
    ahora: u64,
    fabricar: &dyn Fn(&Compartido) -> Result<Vec<u8>, String>,
) -> Result<Vec<u8>, String> {
    if let Some(ruta) = c.ruta.as_deref() {
        if compartidos::archivo_valido(ruta, raices)?.1 != c.tipo {
            return Err("el archivo ya no es lo que se compartió".into());
        }
    }
    let guardada = compartidos::foto_de(dir, &c.id).ok_or("ese id no es de este almacén")?;
    if let Ok(b) = std::fs::read(&guardada) {
        return Ok(b);
    }
    let _una = UNA.lock().unwrap_or_else(|e| e.into_inner());
    // La pudo hacer otro mientras se esperaba.
    if let Ok(b) = std::fs::read(&guardada) {
        return Ok(b);
    }
    if fallo_hace_poco(&c.id) {
        return Err("no salió hace un rato".into());
    }
    match fabricar(c) {
        Ok(b) => {
            compartidos::guardar_foto(dir, &c.id, &b, ahora)?;
            Ok(b)
        }
        Err(e) => {
            FALLIDAS.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).insert(c.id.clone(), Instant::now());
            Err(e)
        }
    }
}

/// Recién compartido: su foto se hace ya, aparte, para que esté cuando la mire.
pub fn al_compartir(c: Compartido) {
    std::thread::spawn(move || {
        let Ok(dir) = compartidos::dir_de_verdad() else { return };
        let raices = compartidos::raices_de_verdad();
        if let Err(e) = foto(&dir, &c, &raices, c.creado, &|c| de_verdad(c, &raices)) {
            crate::anotar(&format!("para ver: sin foto de «{}»: {e}", c.titulo));
        }
    });
}

/// La foto de verdad, con el Edge del sistema.
pub fn de_verdad(c: &Compartido, raices: &[PathBuf]) -> Result<Vec<u8>, String> {
    let webp = if c.tipo == Tipo::Web {
        let url = compartidos::url_de_la_web(c.puerto.unwrap_or(0), c.camino.as_deref().unwrap_or("/"))?;
        compartidos::con_el_edge(&url, (ANCHO, ALTO), "1", "webp", Some(4000))?
    } else {
        let taller = Taller::abrir(c, raices)?;
        // La página, como la web: cuatro segundos de los suyos, que pasan deprisa.
        // Un vídeo no sabe correr con ese reloj: ahí manda la propia página.
        let reloj = (c.tipo == Tipo::Pagina).then_some(4000);
        let foto = compartidos::con_el_edge(&taller.url, (ANCHO, ALTO), "1", "webp", reloj)?;
        if taller.fallo.load(Ordering::SeqCst) {
            return Err("el Edge no sabe leer ese archivo".into());
        }
        foto
    };
    if webp.len() > 12 && webp.starts_with(b"RIFF") && &webp[8..12] == b"WEBP" {
        Ok(webp)
    } else {
        Err("la foto no salió bien".into())
    }
}

/// Un puerto de este PC que solo sirve UN archivo compartido, por una dirección
/// al azar, mientras dura su foto.
struct Taller {
    url: String,
    /// La página avisó de que no pudo pintarlo.
    fallo: Arc<AtomicBool>,
    cerrar: Arc<AtomicBool>,
    puerto: u16,
}

impl Drop for Taller {
    fn drop(&mut self) {
        self.cerrar.store(true, Ordering::SeqCst);
        // Un toque al puerto, que si no el hilo seguiría esperando a alguien.
        let _ = TcpStream::connect_timeout(&([127, 0, 0, 1], self.puerto).into(), Duration::from_millis(500));
    }
}

/// Cuándo está pintado lo que se fotografía: la página lo dice, y hasta entonces
/// una imagen que nunca acaba de llegar retiene la foto.
#[derive(Default)]
struct Pintado(Mutex<bool>, Condvar);

impl Taller {
    fn abrir(c: &Compartido, raices: &[PathBuf]) -> Result<Self, String> {
        let escucha = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
        let puerto = escucha.local_addr().map_err(|e| e.to_string())?.port();
        let base = format!("/{}/", compartidos::id_nuevo()?);
        let (fallo, cerrar) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)));
        let taller = Taller { url: format!("http://127.0.0.1:{puerto}{base}"), fallo: fallo.clone(), cerrar: cerrar.clone(), puerto };
        let (c, raices, pintado) = (c.clone(), raices.to_vec(), Arc::new(Pintado::default()));
        std::thread::spawn(move || {
            for s in escucha.incoming() {
                if cerrar.load(Ordering::SeqCst) {
                    return;
                }
                let Ok(mut s) = s else { continue };
                let (c, raices, base) = (c.clone(), raices.clone(), base.clone());
                let (fallo, pintado) = (fallo.clone(), pintado.clone());
                std::thread::spawn(move || {
                    let _ = s.set_read_timeout(Some(Duration::from_secs(10)));
                    let _ = s.set_write_timeout(Some(Duration::from_secs(20)));
                    let Ok(p) = leer_peticion(&mut s) else { return };
                    let _ = escribir(&mut s, &atender(&p, &base, &c, &raices, &fallo, &pintado));
                });
            }
        });
        Ok(taller)
    }
}

fn respuesta(estado: u16, tipo: &'static str, cuerpo: Vec<u8>) -> Respuesta {
    Respuesta { estado, tipo, cuerpo, rango: None }
}

fn atender(p: &Peticion, base: &str, c: &Compartido, raices: &[PathBuf], fallo: &AtomicBool, pintado: &Pintado) -> Respuesta {
    const TEXTO: &str = "text/plain; charset=utf-8";
    const HTML: &str = "text/html; charset=utf-8";
    let nada = || respuesta(404, TEXTO, Vec::new());
    let Some(que) = p.ruta.strip_prefix(base).filter(|_| p.metodo == "GET") else { return nada() };
    match que {
        "" if c.tipo == Tipo::Pagina => {
            leer(c, raices).map_or_else(|_| nada(), |b| respuesta(200, HTML, b))
        }
        "" => respuesta(200, HTML, MARCO.replace("TIPO", if c.tipo == Tipo::Video { "video" } else { "img" }).into_bytes()),
        "archivo" if c.tipo == Tipo::Imagen => {
            leer(c, raices).map_or_else(|_| nada(), |b| respuesta(200, compartidos::mime_de_imagen(Path::new(c.ruta.as_deref().unwrap_or(""))), b))
        }
        "archivo" if c.tipo == Tipo::Video => match compartidos::video(c, raices, Some(p.cabeceras.get("range").map_or("bytes=0-", String::as_str))) {
            Ok(Video::Entero { tipo, bytes }) => respuesta(200, tipo, bytes),
            Ok(Video::Parte { tipo, desde, total, bytes }) => {
                let hasta = desde + bytes.len() as u64 - 1;
                Respuesta { estado: 206, tipo, cuerpo: bytes, rango: Some(format!("bytes {desde}-{hasta}/{total}")) }
            }
            Ok(Video::Fuera { total }) => Respuesta { rango: Some(format!("bytes */{total}")), ..respuesta(416, TEXTO, Vec::new()) },
            Err(_) => nada(),
        },
        // La que retiene la foto hasta que la página diga que ya está.
        "espera" => {
            let listo = pintado.0.lock().unwrap_or_else(|e| e.into_inner());
            let _ = pintado.1.wait_timeout_while(listo, PINTAR, |listo| !*listo);
            nada()
        }
        "listo" | "fallo" => {
            if que == "fallo" {
                fallo.store(true, Ordering::SeqCst);
            }
            *pintado.0.lock().unwrap_or_else(|e| e.into_inner()) = true;
            pintado.1.notify_all();
            respuesta(200, TEXTO, Vec::new())
        }
        _ => nada(),
    }
}

fn leer(c: &Compartido, raices: &[PathBuf]) -> Result<Vec<u8>, String> {
    let (real, _) = compartidos::archivo_valido(c.ruta.as_deref().unwrap_or(""), raices)?;
    std::fs::read(real).map_err(|e| e.to_string())
}

/// Donde se fotografían una imagen y un vídeo, llenando los 720 x 450 de arriba.
/// Del vídeo se prueban varios momentos y vale el primero con algo dentro: el de
/// 0 s suele ser negro, blanco o un fundido. «Con algo dentro» es que sus grises
/// se separen (desviación de 24 sobre 255); si ninguno llega, el que más. Uno
/// vertical sale casi entero, con él mismo desenfocado a los lados: llenando la
/// tarjeta se quedaba en su tercio de en medio, con el rótulo cortado.
const MARCO: &str = r##"<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:#0b111d;overflow:hidden}
#que{display:block;width:100vw;height:62.5vw;object-fit:cover;object-position:50% 0}
#fondo{position:absolute;left:0;top:0;width:100vw;height:62.5vw;overflow:hidden}
#fondo canvas{width:100%;height:100%;filter:blur(34px) brightness(.62);transform:scale(1.25)}
video#que{position:relative}
#fondo+video#que{width:46vw;margin:0 auto;object-position:50% 40%}
#espera{position:absolute;width:1px;height:1px;opacity:0}
</style><TIPO id="que"></TIPO><img id="espera" src="espera" alt=""><script>
const que = document.getElementById("que");
const decir = (x) => requestAnimationFrame(() => requestAnimationFrame(() => fetch(x)));
const suceso = (n) => new Promise((si, no) => { que.addEventListener(n, si, { once: true }); que.addEventListener("error", no, { once: true }); });
const grises = () => {
  const c = document.createElement("canvas"); c.width = c.height = 48;
  const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(que, 0, 0, 48, 48);
  const d = x.getImageData(0, 0, 48, 48).data; let s = 0, s2 = 0;
  for (let i = 0; i < d.length; i += 4) { const g = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; s += g; s2 += g * g; }
  const n = d.length / 4; return Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
};
const entero = () => {
  if (que.videoHeight <= que.videoWidth) return;
  const f = document.createElement("div"); f.id = "fondo"; const c = document.createElement("canvas"); c.width = 160; c.height = 100;
  const alto = 160 * que.videoHeight / que.videoWidth; c.getContext("2d").drawImage(que, 0, (100 - alto) / 2, 160, alto);
  f.append(c); que.before(f);
};
(async () => {
  if (que.tagName === "IMG") { const ya = suceso("load"); que.src = "archivo"; await ya; await que.decode(); return; }
  que.muted = true; que.preload = "auto";
  const datos = suceso("loadeddata"); que.src = "archivo"; await datos;
  const d = Number.isFinite(que.duration) ? que.duration : 0;
  const ir = async (t) => { const ya = suceso("seeked"); que.currentTime = t; await ya; };
  let mejor = [-1, 0];
  for (const t of [1, 2, 3.5, 6, d * 0.25, d * 0.5, 0].filter((t) => t === 0 || t < d - 0.1)) {
    await ir(t); const g = grises();
    if (g > mejor[0]) mejor = [g, t];
    if (g >= 24) return entero();
  }
  await ir(mejor[1]);
  entero();
})().then(() => decir("listo"), () => decir("fallo"));
</script>"##;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compartidos::Pedido;
    use std::cell::Cell;

    fn sitio(nombre: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("adeorq-foto-{nombre}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    fn compartir(raiz: &Path, nombre: &str) -> Compartido {
        let p = Pedido { titulo: nombre.into(), ruta: Some(raiz.join(nombre).display().to_string()), ..Default::default() };
        let c = compartidos::preparar(&p, 1_000, &[raiz.to_path_buf()], compartidos::id_nuevo().unwrap()).unwrap();
        compartidos::guardar(&raiz.join("almacen"), c, 1_000).unwrap()
    }

    /// Se hace una vez y se guarda; se va con lo suyo; un fallo no abre un Edge
    /// cada vez que se mira la lista; y si se quitó mientras se hacía, no queda nada.
    #[test]
    fn la_foto_se_hace_una_vez_y_se_va_con_lo_compartido() {
        let raiz = sitio("una-vez");
        let dir = raiz.join("almacen");
        let raices = [raiz.clone()];
        std::fs::write(raiz.join("a.html"), "<p>a</p>").unwrap();
        std::fs::write(raiz.join("b.mp4"), b"b").unwrap();
        let (a, b) = (compartir(&raiz, "a.html"), compartir(&raiz, "b.mp4"));
        let veces = Cell::new(0);
        let bien = |_: &Compartido| { veces.set(veces.get() + 1); Ok(b"foto".to_vec()) };
        assert_eq!(foto(&dir, &a, &raices, 1_000, &bien).unwrap(), b"foto");
        assert_eq!(foto(&dir, &a, &raices, 1_000, &bien).unwrap(), b"foto");
        assert_eq!(veces.get(), 1, "la segunda sale del disco");
        assert!(compartidos::con_foto(&dir, &a.id) && !compartidos::con_foto(&dir, &b.id));

        let mal = |_: &Compartido| { veces.set(veces.get() + 1); Err::<Vec<u8>, _>("no".to_string()) };
        assert!(foto(&dir, &b, &raices, 1_000, &mal).is_err() && foto(&dir, &b, &raices, 1_000, &mal).is_err());
        assert_eq!(veces.get(), 2, "tras un fallo no se intenta otra vez enseguida");

        // El archivo que ya no vale no se enseña ni con la foto hecha.
        assert!(foto(&dir, &a, &[raiz.join("almacen")], 1_000, &bien).is_err());

        assert!(compartidos::quitar(&dir, &a.id, 1_000).unwrap());
        assert!(!compartidos::con_foto(&dir, &a.id), "se va con lo suyo");
        assert!(foto(&dir, &a, &raices, 1_000, &bien).is_ok() && !compartidos::con_foto(&dir, &a.id), "quitado a medias, no deja un archivo suelto");
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// El taller solo da lo compartido, y solo por su dirección al azar.
    #[test]
    fn el_taller_solo_conoce_su_archivo() {
        let raiz = sitio("taller");
        std::fs::write(raiz.join("a.png"), b"\x89PNG a").unwrap();
        let c = compartir(&raiz, "a.png");
        let raices = [raiz.clone()];
        let pide = |ruta: &str| {
            let p = Peticion { metodo: "GET".into(), ruta: ruta.into(), ..Default::default() };
            atender(&p, "/azar/", &c, &raices, &AtomicBool::new(false), &Pintado::default())
        };
        assert_eq!(pide("/azar/archivo").cuerpo, b"\x89PNG a");
        assert!(String::from_utf8(pide("/azar/").cuerpo).unwrap().contains("<img id=\"que\">"));
        for no in ["/", "/archivo", "/azar/../a.png", "/azar/C:/Windows/win.ini", "/otra/archivo"] {
            assert_eq!(pide(no).estado, 404, "{no}");
        }
        let _ = std::fs::remove_dir_all(&raiz);
    }

    /// De verdad, con el Edge: `cargo test --lib compartidos_foto -- --ignored`.
    /// `FOTOS=<carpeta>` guarda las fotos, y `VER=<ruta>;<ruta>` hace las de esos
    /// archivos además de una página, una imagen y una página que mira a otra.
    #[test]
    #[ignore]
    fn cada_cosa_sale_con_su_foto_de_verdad() {
        let raiz = sitio("de-verdad");
        std::fs::write(raiz.join("pagina.html"), "<body style=\"margin:0;background:#0b5\"><h1 style=\"font:80px sans-serif;color:#fff\">Una página</h1>").unwrap();
        std::fs::write(raiz.join("foto.png"), include_bytes!("../icons/icon.png")).unwrap();
        let mut cosas: Vec<(Compartido, Vec<PathBuf>)> = ["pagina.html", "foto.png"].iter().map(|n| (compartir(&raiz, n), vec![raiz.clone()])).collect();
        for ruta in std::env::var("VER").unwrap_or_default().split(';').filter(|r| !r.is_empty()) {
            let carpeta = Path::new(ruta).parent().unwrap().canonicalize().unwrap();
            let p = Pedido { titulo: "suyo".into(), ruta: Some(ruta.into()), ..Default::default() };
            let c = compartidos::preparar(&p, 1_000, std::slice::from_ref(&carpeta), compartidos::id_nuevo().unwrap()).unwrap();
            cosas.push((c, vec![carpeta]));
        }
        for (i, (c, raices)) in cosas.iter().enumerate() {
            let antes = Instant::now();
            let f = de_verdad(c, raices).unwrap_or_else(|e| panic!("{:?}: {e}", c.ruta));
            println!("{:?} {} bytes en {:?}", c.ruta, f.len(), antes.elapsed());
            assert!(f.len() > 800 && f.len() < 400_000, "{:?}: {} bytes", c.ruta, f.len());
            if let Ok(d) = std::env::var("FOTOS") {
                std::fs::write(Path::new(&d).join(format!("foto-{i}.webp")), &f).unwrap();
            }
        }
        // Un vídeo que no se puede leer lo dice, en vez de dar una foto vacía.
        std::fs::write(raiz.join("roto.mp4"), b"esto no es un video").unwrap();
        assert!(de_verdad(&compartir(&raiz, "roto.mp4"), std::slice::from_ref(&raiz)).unwrap_err().contains("no sabe leer"));
        let _ = std::fs::remove_dir_all(&raiz);
    }
}
