//! El modo dormir: las pantallas en negro y con el brillo al mínimo mientras el PC sigue
//! trabajando. Se pone y se quita desde la página del móvil (Munir, 2026-12-23) y, delante
//! del PC, se quita con una tecla o un clic. El plano, en `docs/contexto/movil.md`.
//!
//! Lo lleva un proceso aparte, `adeorq --dormir`, y no un hilo de la app: el brillo de un
//! monitor externo se queda guardado DENTRO del monitor, así que si Adeorq se cae con el
//! modo puesto alguien tiene que seguir vivo para devolverlo. El hilo entre los dos es la
//! entrada estándar del proceso: cuando se cierra, porque la app lo pide o porque ha
//! muerto, el proceso quita el telón, devuelve el brillo y se va.
//!
//! Lo que hace que no se quede nadie a oscuras:
//!   1. El brillo bueno se escribe en disco ANTES de bajarlo. Si no se puede, no se baja.
//!   2. Al apagar el equipo se devuelve antes de contestarle a Windows.
//!   3. Tras un corte de luz lo devuelve Adeorq al arrancar, o Windows al entrar (`RunOnce`).
//!   4. Lo guardado solo se borra cuando el brillo ha vuelto de verdad.
//!
//! Los archivos (`%LOCALAPPDATA%\modo-dormir*`) llevan los nombres del script del que nació
//! esto. A propósito: quien ya lo use ve un solo modo dormir, lo ponga quien lo ponga.

// Fuera de Windows solo queda decir que no lo hay.
#![cfg_attr(not(windows), allow(dead_code))]

use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;
use serde_json::{json, Value};

#[cfg(windows)]
mod pantallas;

/// Con qué empieza el aviso que deja Adeorq, para distinguirlo del de otro programa.
const FIRMA: &str = "adeorq";
/// Lo que se le espera al proceso para poner el telón o quitarlo: hablar con un monitor por
/// su cable tarda, y hay quien tiene cuatro.
const PACIENCIA: Duration = Duration::from_secs(20);
/// Entre un intento y el siguiente con un monitor que no contestó.
const RESPIRO: Duration = Duration::from_millis(250);

// ─── Los archivos ───────────────────────────────────────────────────────────

/// La carpeta donde se avisa de que está puesto y se guarda el brillo bueno.
#[derive(Clone)]
pub struct Sitio(PathBuf);

/// Quién lo tiene puesto ahora mismo.
#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Quien {
    Nadie,
    Adeorq,
    /// Otro programa que usa los mismos avisos.
    Otro,
}

impl Sitio {
    fn aviso(&self) -> PathBuf {
        self.0.join("modo-dormir.on")
    }
    fn pide_salir(&self) -> PathBuf {
        self.0.join("modo-dormir.salir")
    }
    fn portatil(&self) -> PathBuf {
        self.0.join("modo-dormir-brillo.txt")
    }
    fn monitores(&self) -> PathBuf {
        self.0.join("modo-dormir-monitores.txt")
    }

    fn guardados(&self, archivo: PathBuf) -> Option<Vec<u32>> {
        let texto = std::fs::read_to_string(archivo).ok()?;
        let v: Vec<u32> = texto.split(',').filter_map(|t| t.trim().parse().ok()).collect();
        (!v.is_empty()).then_some(v)
    }

    /// Coge el aviso para este proceso. Se queda abierto sin dejar escribir a nadie más: si
    /// el proceso muere, Windows lo suelta, y así se sabe que se cortó a medias.
    fn coger(&self) -> std::io::Result<std::fs::File> {
        let mut o = std::fs::OpenOptions::new();
        o.write(true).create(true).truncate(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            const SOLO_LEER: u32 = 1; // FILE_SHARE_READ
            o.share_mode(SOLO_LEER);
        }
        let mut f = o.open(self.aviso())?;
        writeln!(f, "{FIRMA}")?;
        Ok(f)
    }

    fn cogido(&self) -> bool {
        self.aviso().is_file() && std::fs::OpenOptions::new().write(true).open(self.aviso()).is_err()
    }

    fn es_nuestro(&self) -> bool {
        std::fs::read_to_string(self.aviso()).is_ok_and(|t| t.starts_with(FIRMA))
    }

    /// `encendido` es cuándo arrancó el equipo: un aviso ajeno de antes es de un corte.
    fn quien(&self, encendido: SystemTime) -> Quien {
        let Ok(meta) = std::fs::metadata(self.aviso()) else { return Quien::Nadie };
        if self.cogido() {
            Quien::Adeorq
        } else if self.es_nuestro() || meta.modified().is_ok_and(|m| m < encendido) {
            Quien::Nadie
        } else {
            Quien::Otro
        }
    }
}

// ─── El brillo ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Nivel {
    pub ahora: u32,
    pub minimo: u32,
}

/// Los aparatos con brillo. Las pruebas ponen unos de mentira.
pub trait Aparatos {
    /// Los monitores que dejan cambiar su brillo, leídos ahora y siempre en el mismo orden.
    fn monitores(&mut self) -> Vec<Nivel>;
    fn poner_monitor(&mut self, i: usize, valor: u32) -> bool;
    /// La pantalla del portátil, si la hay.
    fn portatil(&mut self) -> Option<u32>;
    fn poner_portatil(&mut self, valor: u32) -> bool;
}

/// A cada monitor el suyo. Si hoy no hay los mismos que cuando se guardó, no se sabe cuál es
/// cuál: a todos el más alto, que de más se nota y se baja, y de menos es quedarse a oscuras.
fn repartir(guardados: &[u32], hay: usize) -> Vec<u32> {
    if guardados.len() == hay {
        return guardados.to_vec();
    }
    vec![guardados.iter().copied().max().unwrap_or(0); hay]
}

/// Guarda el brillo de cada pantalla y la baja al mínimo. Si ya había uno guardado, el bueno
/// es ese: el de ahora es el que dejó un corte a medias.
fn bajar(s: &Sitio, a: &mut dyn Aparatos) -> std::io::Result<()> {
    if let Some(ahora) = a.portatil() {
        let bueno = s.guardados(s.portatil()).map_or(ahora, |v| v[0]);
        std::fs::write(s.portatil(), bueno.to_string())?;
        a.poner_portatil(0);
    }
    let hay = a.monitores();
    if !hay.is_empty() {
        let buenos = match s.guardados(s.monitores()) {
            Some(v) => repartir(&v, hay.len()),
            None => hay.iter().map(|n| n.ahora).collect(),
        };
        let texto = buenos.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
        std::fs::write(s.monitores(), texto)?;
        for (i, n) in hay.iter().enumerate() {
            a.poner_monitor(i, n.minimo);
        }
    }
    Ok(())
}

/// Devuelve el brillo guardado y dice si ha vuelto. Lo que no vuelve se queda guardado, para
/// el siguiente intento.
fn subir(s: &Sitio, a: &mut dyn Aparatos) -> bool {
    let mut todo = true;
    if let Some(v) = s.guardados(s.portatil()) {
        if (0..3).any(|n| {
            if n > 0 {
                std::thread::sleep(RESPIRO);
            }
            a.poner_portatil(v[0])
        }) {
            let _ = std::fs::remove_file(s.portatil());
        } else {
            todo = false;
        }
    }
    if let Some(v) = s.guardados(s.monitores()) {
        if (0..4).any(|n| {
            if n > 0 {
                std::thread::sleep(RESPIRO);
            }
            // En la última vuelta ya no se espera a los que falten: los habrán desenchufado.
            subir_monitores(a, &v, n < 3)
        }) {
            let _ = std::fs::remove_file(s.monitores());
        } else {
            todo = false;
        }
    }
    todo
}

fn subir_monitores(a: &mut dyn Aparatos, guardados: &[u32], todos: bool) -> bool {
    let hay = a.monitores().len();
    if hay == 0 || (todos && hay < guardados.len()) {
        return false;
    }
    let buenos = repartir(guardados, hay);
    let puestos = buenos.iter().enumerate().fold(true, |bien, (i, &b)| a.poner_monitor(i, b) && bien);
    // Que contestara «hecho» no es que lo haya hecho: se vuelve a leer. Vale también uno que
    // no clava el número (los hay con brillo automático) mientras no siga a oscuras.
    let ahora = a.monitores();
    puestos && ahora.len() == hay && ahora.iter().zip(&buenos).all(|(n, &b)| n.ahora == b || n.ahora > n.minimo)
}

/// El brillo en su propio hilo. Un monitor tarda décimas en contestar, y mientras tanto las
/// ventanas tienen que seguir atendiendo; además, al apagarse el equipo, quien lo devuelve
/// es otro hilo que el que está dentro del mensaje de Windows.
#[derive(Clone)]
struct Luz(mpsc::Sender<(bool, mpsc::Sender<Result<bool, String>>)>);

impl Luz {
    fn nueva(s: Sitio, aparatos: Box<dyn FnOnce() -> Box<dyn Aparatos> + Send>) -> Luz {
        let (tx, rx) = mpsc::channel::<(bool, mpsc::Sender<Result<bool, String>>)>();
        std::thread::spawn(move || {
            let mut a = aparatos();
            for (arriba, contesta) in rx {
                let r = if arriba { Ok(subir(&s, &mut *a)) } else { bajar(&s, &mut *a).map(|()| true).map_err(|e| e.to_string()) };
                let _ = contesta.send(r);
            }
        });
        Luz(tx)
    }

    fn pedir(&self, arriba: bool) -> Result<bool, String> {
        let (tx, rx) = mpsc::channel();
        self.0.send((arriba, tx)).map_err(|e| e.to_string())?;
        rx.recv_timeout(PACIENCIA).map_err(|_| "el brillo no contesta".to_string())?
    }
}

// ─── El proceso que lo tiene puesto ─────────────────────────────────────────

/// Las ventanas negras. Las pruebas ponen unas de mentira.
pub trait Telon {
    /// Tapa todas las pantallas y dice cuántas se han tapado de verdad.
    fn echar(&mut self) -> Result<usize, String>;
    /// Para sacar a `esperar` de su espera desde otro hilo.
    fn despertador(&self) -> Box<dyn Fn() + Send>;
    /// Hasta una tecla, un clic o que `basta` diga que sí. `al_apagar` se llama si Windows se
    /// está apagando, y no se le contesta hasta que vuelva.
    fn esperar(&mut self, basta: &dyn Fn() -> bool, al_apagar: Box<dyn Fn()>);
    fn quitar(&mut self);
}

/// Una vida entera del modo dormir: echa el telón, baja el brillo, dice lo que hay, espera y
/// lo deja todo como estaba. `seguro` apunta (o borra) que Windows lo devuelva al entrar.
fn velar(
    s: &Sitio,
    luz: Luz,
    telon: &mut dyn Telon,
    orden: impl Read + Send + 'static,
    parte: &mut dyn Write,
    seguro: &dyn Fn(bool),
) {
    let mut decir = |v: Value| {
        let _ = writeln!(parte, "{v}");
        let _ = parte.flush();
    };
    let Ok(cogido) = s.coger() else {
        return decir(json!({ "error": "El modo dormir ya estaba puesto." }));
    };
    let _ = std::fs::remove_file(s.pide_salir());
    let tapadas = match telon.echar() {
        Ok(n) if n > 0 => n,
        otro => {
            telon.quitar();
            drop(cogido);
            let _ = std::fs::remove_file(s.aviso());
            let porque = otro.err().unwrap_or_else(|| "ninguna pantalla se dejó tapar".into());
            crate::anotar(&format!("modo dormir: no se pudo poner ({porque})"));
            return decir(json!({ "error": "No he podido poner las pantallas en negro." }));
        }
    };
    seguro(true);
    if let Err(e) = luz.pedir(false) {
        // Sin guardar el brillo no se baja: las pantallas se quedan en negro igual.
        crate::anotar(&format!("modo dormir: el brillo se queda como estaba ({e})"));
    }
    decir(json!({ "puesto": true, "pantallas": tapadas }));

    let basta = Arc::new(AtomicBool::new(false));
    {
        let (basta, despertar) = (basta.clone(), telon.despertador());
        std::thread::spawn(move || {
            // Una línea es que lo quiten; el final, que quien lo puso ya no está.
            let _ = BufReader::new(orden).read_line(&mut String::new());
            basta.store(true, Ordering::SeqCst);
            despertar();
        });
    }
    let al_apagar = luz.clone();
    telon.esperar(
        &|| basta.load(Ordering::SeqCst) || s.pide_salir().exists(),
        Box::new(move || {
            let _ = al_apagar.pedir(true);
        }),
    );

    telon.quitar();
    let volvio = luz.pedir(true).unwrap_or(false);
    drop(cogido);
    if volvio {
        // Con el brillo sin volver, el aviso se queda: es lo que hace que se reintente.
        let _ = std::fs::remove_file(s.aviso());
        seguro(false);
    } else {
        crate::anotar("modo dormir: el brillo de alguna pantalla no ha vuelto; se reintenta al abrir Adeorq");
    }
    let _ = std::fs::remove_file(s.pide_salir());
    decir(json!({ "puesto": false, "brillo": volvio }));
}

/// Devuelve lo que dejó un modo dormir cortado a medias. No toca nada si alguien lo tiene
/// puesto; el de otro programa, solo con `a_la_fuerza` (se le pidió salir y no contestó).
fn restaurar(s: &Sitio, a: &mut dyn Aparatos, encendido: SystemTime, a_la_fuerza: bool) -> bool {
    match s.quien(encendido) {
        Quien::Adeorq => return false,
        Quien::Otro if !a_la_fuerza => return false,
        _ => {}
    }
    // Cogido mientras dura: el arranque de la app y el de Windows pueden coincidir.
    let Ok(cogido) = s.coger() else { return false };
    let volvio = subir(s, a);
    drop(cogido);
    if volvio {
        let _ = std::fs::remove_file(s.aviso());
        let _ = std::fs::remove_file(s.pide_salir());
    }
    volvio
}

/// `adeorq --dormir` y `adeorq --dormir-restaurar`. No abren la app.
pub fn principal(args: &[String]) -> i32 {
    #[cfg(windows)]
    {
        let Some(s) = sitio() else { return 1 };
        if args.first().is_some_and(|a| a == "--dormir-restaurar") {
            let fuerza = args.get(1).is_some_and(|a| a == "a-la-fuerza");
            let volvio = restaurar(&s, &mut pantallas::Brillos::nuevos(), encendido(), fuerza);
            if volvio {
                pantallas::al_entrar(false);
            }
            println!("{}", json!({ "puesto": false, "brillo": volvio }));
            return i32::from(!volvio);
        }
        pantallas::preparar();
        let luz = Luz::nueva(s.clone(), Box::new(|| Box::new(pantallas::Brillos::nuevos())));
        let mut telon = pantallas::Negras::nuevas(pantallas::rectangulos);
        velar(&s, luz, &mut telon, std::io::stdin(), &mut std::io::stdout(), &pantallas::al_entrar);
        0
    }
    #[cfg(not(windows))]
    {
        let _ = args;
        eprintln!("El modo dormir es solo de Windows por ahora.");
        1
    }
}

// ─── Desde la app ───────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
pub struct Estado {
    pub disponible: bool,
    pub puesto: bool,
    /// Cuántas pantallas están en negro, si lo puso Adeorq.
    pub pantallas: Option<u64>,
    /// Desde cuándo, en segundos de Unix.
    pub desde: Option<u64>,
    /// Se está poniendo o quitando en este momento.
    pub cambiando: bool,
}

/// Lo que ha pasado de verdad al ponerlo o quitarlo.
#[derive(Debug, Clone, Serialize)]
pub struct Hecho {
    #[serde(flatten)]
    pub estado: Estado,
    /// Al quitarlo, si el brillo ha vuelto. Con `false`, alguna pantalla puede seguir a oscuras.
    pub brillo: Option<bool>,
}

struct Hijo {
    proceso: Child,
    /// Cerrarla es pedirle que lo quite.
    orden: Option<ChildStdin>,
    parte: mpsc::Receiver<Value>,
    pantallas: Option<u64>,
}

impl Hijo {
    fn nuevo(mut proceso: Child) -> Hijo {
        let (tx, parte) = mpsc::channel();
        if let Some(sale) = proceso.stdout.take() {
            std::thread::spawn(move || {
                for l in BufReader::new(sale).lines().map_while(Result::ok) {
                    if let Ok(v) = serde_json::from_str::<Value>(&l) {
                        if v.is_object() && tx.send(v).is_err() {
                            break;
                        }
                    }
                }
            });
        }
        Hijo { orden: proceso.stdin.take(), proceso, parte, pantallas: None }
    }

    fn vivo(&mut self) -> bool {
        matches!(self.proceso.try_wait(), Ok(None))
    }

    /// La siguiente línea suya, o `None` si no habla a tiempo o se ha ido.
    fn dice(&self, paciencia: Duration) -> Option<Value> {
        self.parte.recv_timeout(paciencia).ok()
    }

    fn rematar(mut self) {
        let _ = self.proceso.kill();
        let _ = self.proceso.wait();
    }
}

/// Quien lo pone y lo quita desde la app.
struct Mando {
    sitio: Sitio,
    encendido: SystemTime,
    paciencia: Duration,
    /// Cómo se lanza el proceso: con `--dormir` o con `--dormir-restaurar`.
    lanzar: fn(&Sitio, &[&str]) -> std::io::Result<Child>,
    hijo: Mutex<Option<Hijo>>,
}

impl Mando {
    fn estado(&self) -> Estado {
        let Ok(mut hijo) = self.hijo.try_lock() else {
            return Estado { disponible: true, cambiando: true, ..Estado::default() };
        };
        self.mirar(&mut hijo)
    }

    fn mirar(&self, hijo: &mut Option<Hijo>) -> Estado {
        // Uno que se quitó con una tecla ya no está: se recoge aquí.
        if hijo.as_mut().is_some_and(|h| !h.vivo()) {
            *hijo = None;
        }
        let puesto = hijo.is_some() || self.sitio.quien(self.encendido) != Quien::Nadie;
        let desde = std::fs::metadata(self.sitio.aviso())
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs());
        Estado {
            disponible: true,
            puesto,
            pantallas: hijo.as_ref().and_then(|h| h.pantallas),
            desde: desde.filter(|_| puesto),
            cambiando: false,
        }
    }

    fn poner(&self, si: bool) -> Result<Hecho, String> {
        let mut hijo = self.hijo.lock().unwrap_or_else(|e| e.into_inner());
        let antes = self.mirar(&mut hijo);
        if antes.puesto == si {
            return Ok(Hecho { estado: antes, brillo: None });
        }
        if si {
            self.encender(&mut hijo)?;
            return Ok(Hecho { estado: self.mirar(&mut hijo), brillo: None });
        }
        let brillo = match hijo.take() {
            Some(h) => self.apagar(h),
            None => self.pedir_que_salga()?,
        };
        Ok(Hecho { estado: self.mirar(&mut hijo), brillo: Some(brillo) })
    }

    fn encender(&self, sitio_del_hijo: &mut Option<Hijo>) -> Result<(), String> {
        let mut h = (self.lanzar)(&self.sitio, &["--dormir"]).map(Hijo::nuevo).map_err(|e| {
            crate::anotar(&format!("modo dormir: no arranca su proceso ({e})"));
            "No he podido poner el modo dormir.".to_string()
        })?;
        let dicho = h.dice(self.paciencia);
        match dicho {
            Some(v) if v["puesto"] == true => {
                h.pantallas = v["pantallas"].as_u64();
                *sitio_del_hijo = Some(h);
                Ok(())
            }
            otro => {
                h.rematar();
                self.devolver(false);
                let porque = otro.as_ref().and_then(|v| v["error"].as_str()).unwrap_or("El modo dormir no contestó, así que lo he quitado.");
                Err(porque.to_string())
            }
        }
    }

    /// Le cierra la entrada y espera a que diga que lo ha dejado todo como estaba. Si no lo
    /// dice, se le cierra a la fuerza y el brillo lo devuelve otro.
    fn apagar(&self, mut h: Hijo) -> bool {
        h.orden = None;
        let dicho = h.dice(self.paciencia);
        if let Some(b) = dicho.as_ref().and_then(|v| v["brillo"].as_bool()) {
            let _ = h.proceso.wait();
            return b;
        }
        h.rematar();
        self.devolver(false)
    }

    /// Lo puso otro (otra ventana de Adeorq, o un script): se le pide salir con un archivo.
    fn pedir_que_salga(&self) -> Result<bool, String> {
        std::fs::write(self.sitio.pide_salir(), "").map_err(|e| e.to_string())?;
        let desde = Instant::now();
        while self.sitio.quien(self.encendido) != Quien::Nadie {
            if desde.elapsed() > self.paciencia {
                let _ = std::fs::remove_file(self.sitio.pide_salir());
                if self.devolver(true) {
                    return Err("Lo puso otro programa y no contesta. El brillo ha vuelto, pero puede que las pantallas sigan en negro.".into());
                }
                return Err("Lo puso otro programa y no contesta: sigue puesto.".into());
            }
            std::thread::sleep(RESPIRO);
        }
        let _ = std::fs::remove_file(self.sitio.pide_salir());
        // Quien se va con el brillo devuelto no deja nada guardado.
        Ok(!self.sitio.monitores().exists() && !self.sitio.portatil().exists())
    }

    fn devolver(&self, a_la_fuerza: bool) -> bool {
        let args: &[&str] = if a_la_fuerza { &["--dormir-restaurar", "a-la-fuerza"] } else { &["--dormir-restaurar"] };
        let Ok(h) = (self.lanzar)(&self.sitio, args).map(Hijo::nuevo) else { return false };
        let volvio = h.dice(self.paciencia).is_some_and(|v| v["brillo"] == true);
        h.rematar();
        volvio
    }

    /// Si la última vez se cortó a medias, hay algo que devolver.
    fn a_medias(&self) -> bool {
        self.sitio.es_nuestro() && !self.sitio.cogido()
    }

    /// Al cerrar Adeorq: se le pide y no se le espera, que sabe acabar solo.
    fn soltar(&self) {
        if let Ok(mut h) = self.hijo.try_lock() {
            h.take();
        }
    }
}

fn sitio() -> Option<Sitio> {
    std::env::var_os("LOCALAPPDATA").map(|d| Sitio(PathBuf::from(d)))
}

/// Cuándo arrancó este equipo.
#[cfg(windows)]
fn encendido() -> SystemTime {
    let hace = unsafe { windows_sys::Win32::System::SystemInformation::GetTickCount64() };
    SystemTime::now().checked_sub(Duration::from_millis(hace)).unwrap_or(std::time::UNIX_EPOCH)
}

#[cfg(windows)]
fn mando() -> Option<&'static Mando> {
    static MANDO: std::sync::OnceLock<Option<Mando>> = std::sync::OnceLock::new();
    fn lanzar(_: &Sitio, args: &[&str]) -> std::io::Result<Child> {
        lanzar_con(|| {
            let mut c = Command::new(std::env::current_exe()?);
            c.args(args);
            Ok(c)
        })
    }
    MANDO
        .get_or_init(|| Some(Mando { sitio: sitio()?, encendido: encendido(), paciencia: PACIENCIA, lanzar, hijo: Mutex::new(None) }))
        .as_ref()
}

#[cfg(not(windows))]
fn mando() -> Option<&'static Mando> {
    None
}

/// Sin consola y fuera del corral de quien lanzó a Adeorq: si ese corral se cierra, el
/// proceso tiene que quedar para devolver el brillo. Si no deja salir, dentro.
fn lanzar_con(orden: impl Fn() -> std::io::Result<Command>) -> std::io::Result<Child> {
    let preparada = || {
        let mut c = orden()?;
        c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        Ok::<_, std::io::Error>(c)
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const SIN_CONSOLA: u32 = 0x0800_0000;
        const FUERA_DEL_CORRAL: u32 = 0x0100_0000;
        if let Ok(h) = preparada()?.creation_flags(SIN_CONSOLA | FUERA_DEL_CORRAL).spawn() {
            return Ok(h);
        }
        preparada()?.creation_flags(SIN_CONSOLA).spawn()
    }
    #[cfg(not(windows))]
    preparada()?.spawn()
}

pub fn estado() -> Estado {
    mando().map(Mando::estado).unwrap_or_default()
}

/// Para que la ventana no suene ni avise (`src/lib/silencio.ts`). Mientras se pone o se
/// quita cuenta como puesto: es cuando la persona se está acostando.
#[tauri::command(async)]
pub fn dormir_puesto() -> bool {
    let e = estado();
    e.puesto || e.cambiando
}

pub fn poner(si: bool) -> Result<Hecho, String> {
    let m = mando().ok_or("El modo dormir es solo de Windows por ahora.")?;
    let r = m.poner(si);
    crate::anotar(&match &r {
        Ok(h) => format!(
            "modo dormir desde el móvil: {}{}",
            if h.estado.puesto { "puesto" } else { "quitado" },
            if h.brillo == Some(false) { ", pero el brillo de alguna pantalla no ha vuelto" } else { "" }
        ),
        Err(e) => format!("modo dormir desde el móvil: {e}"),
    });
    r
}

/// Al abrir Adeorq: si la última vez se cortó a medias, se devuelve el brillo.
pub fn al_arrancar() {
    if let Some(m) = mando().filter(|m| m.a_medias()) {
        std::thread::spawn(move || {
            let volvio = m.devolver(false);
            crate::anotar(&format!("modo dormir: se cortó a medias; brillo devuelto: {volvio}"));
        });
    }
}

pub fn al_salir() {
    if let Some(m) = mando() {
        m.soltar();
    }
}

#[cfg(all(test, windows))]
#[path = "dormir/pruebas.rs"]
mod pruebas;
