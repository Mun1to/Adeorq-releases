mod accounts;
mod archivos;
mod bots;
mod bots_conexion;
mod bots_yaml;
mod claude_conexion;
mod cuentas_web;
mod autostart;
mod cierre;
mod compactaciones;
mod crew;
mod cuota_historia;
mod discord;
mod editor;
mod encargos;
mod fondo_ligero;
mod fondos_tarjeta;
mod esquema;
mod foreman;
mod goals;
mod hilo;
mod icons;
mod mac;
mod orden_pendiente;
mod pulso;
// Cuántas terminales con agente caben todavía en la RAM del equipo.
mod cabida;
// Qué pantallas usas, apuntado solo en tu disco y solo con `uso-local.on`.
mod uso_local;
mod vigia_ventana;
mod inbox;
mod manage;
mod media;
mod navegador;
#[cfg(windows)]
mod rotulo_audio;
mod pedir_abrir;
pub mod pedir_secreto;
mod claves_caducan;
// El escudo: la ventana que pide tu verificación y el vigilante (`docs/contexto/escudo.md`).
pub mod escudo;

/// `adeorq.exe --voz`: el proceso que lleva el modelo de voz (`voz/oido.rs`).
#[cfg(windows)]
pub fn voz_principal(carpeta: &str) -> i32 {
    voz::principal(carpeta)
}

/// `adeorq preguntar`: una llamada al MCP de una sola vez (`mcp/preguntar.rs`).
pub fn preguntar_principal(args: &[String]) -> i32 {
    mcp::preguntar::principal(args)
}

mod memoria;
mod metas;
mod notes;
mod ollama;
mod apikeys;
mod chat;
mod gratis;
mod openrouter;
mod voz;
mod portapapeles;
// Las cajas: terminales que nacen en un contenedor aparte (`docs/contexto/cajas.md`).
mod caja;
// La valla del ratón, en Ajustes › Terminales (`valla.rs`).
mod valla;
// El modo dormir que se pone desde el móvil (`docs/contexto/movil.md`).
pub mod dormir;
mod pty;
/// El proceso de terminales (`adeorq.exe --terminales`), ver `docs/contexto/terminales-fuera.md`.
pub mod terminales;
mod modos_terminal;
mod memoria_casa;
mod vectores;
mod conserje;
mod decisiones;
// Lo que un agente le enseña a Munir en el móvil (`compartir_en_el_movil`).
mod compartidos;
mod compartidos_foto;
mod vivo;
mod programados;
mod historia;
mod movil;
mod push;
mod rastros;
mod secrets;
mod sessions;
mod suelta;
mod tareas;
mod temporales;
mod tocados;
mod skills;
mod usage;
mod uso_clientes;
mod workspace;
mod partes;
mod uso_historia;
mod mcp;
mod mcp_clientes;
mod mcp_estable;
mod mods;
/// Si esta copia corre desde el paquete de la Microsoft Store (`docs/contexto/tiendas.md`).
pub mod packaged;
mod git_shadow;

pub use mcp::run_mcp_bridge;

use pty::PtyState;
use sessions::SessionCache;

/// La hora local, sin dependencias ni conversiones a mano. Un rastro fechado
/// con «1785000000» no le sirve a nadie a las tres de la mañana.
#[cfg(windows)]
fn ahora() -> String {
    use windows_sys::Win32::System::SystemInformation::GetLocalTime;
    let mut t = unsafe { std::mem::zeroed() };
    unsafe { GetLocalTime(&mut t) };
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
        t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond
    )
}

/// Lo mismo donde no hay `GetLocalTime`. Los segundos desde 1970, convertidos a
/// mano: son cuatro divisiones y evitan arrastrar una librería de fechas entera
/// para escribir seis números, que es exactamente lo que se decidió en Windows.
#[cfg(not(windows))]
fn ahora() -> String {
    let s = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (dias, hora, min, seg) = (s / 86_400, (s / 3600) % 24, (s / 60) % 60, s % 60);
    // De días desde 1970 a fecha civil, con el algoritmo de Howard Hinnant:
    // cabe en diez líneas y acierta con los bisiestos, incluido el año 2100.
    let z = dias as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02} {hora:02}:{min:02}:{seg:02}")
}

/// La carpeta de datos de Adeorq: la ÚNICA fuente de esa ruta.
///
/// Era `std::env::var("LOCALAPPDATA")` repetido en veinte sitios de doce
/// archivos, así que la carpeta de la app estaba escrita veinte veces y nadie
/// podía cambiarla sin cazarlas todas. Y sobre todo: en Linux esa variable no
/// existe, así que cada uno de esos veinte sitios era un fallo distinto con el
/// mismo mensaje.
///
/// En Windows es `%LOCALAPPDATA%\Adeorq`, que es donde está lo de siempre. En
/// Linux, `$XDG_DATA_HOME/adeorq` o `~/.local/share/adeorq`, que es donde una
/// aplicación guarda SUS datos según la convención del escritorio. En un Mac,
/// `~/Library/Application Support/Adeorq` (`mac::datos_en`).
pub fn dir_datos() -> Result<std::path::PathBuf, String> {
    #[cfg(windows)]
    {
        // Dentro del paquete de la Tienda, lo que se crea en `%LOCALAPPDATA%` es
        // privado de la app y un agente de fuera no lo ve (`packaged::datos_de_la_tienda`).
        if packaged::is_packaged() {
            let casa = dir_casa().ok_or("no sé cuál es tu carpeta de usuario")?;
            return Ok(packaged::datos_de_la_tienda(&casa));
        }
        let local = std::env::var("LOCALAPPDATA").map_err(|e| e.to_string())?;
        Ok(std::path::Path::new(&local).join("Adeorq"))
    }
    #[cfg(target_os = "macos")]
    {
        let casa = std::env::var("HOME").map_err(|e| e.to_string())?;
        Ok(mac::datos_en(&casa))
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
            if !xdg.is_empty() {
                return Ok(std::path::Path::new(&xdg).join("adeorq"));
            }
        }
        let casa = std::env::var("HOME").map_err(|e| e.to_string())?;
        Ok(std::path::Path::new(&casa)
            .join(".local")
            .join("share")
            .join("adeorq"))
    }
}

/// Una copia de una conexión que NO se hereda.
///
/// En Windows, `TcpStream::try_clone` devuelve una copia HEREDABLE (el original
/// no lo es): cada proceso que se lanza después con herencia de identificadores
/// (cada terminal, cada `taskkill`) se lleva una. Así cada agente de una
/// terminal tenía en la mano las conexiones MCP de los demás, y al cerrarse esa
/// terminal la conexión ajena quedaba tocada: el puente MCP se apaga en cuanto
/// se le corta, y el agente perdía las herramientas de Adeorq sin motivo.
/// Medido el 2026-10-11 (`terminales::pruebas::los_sockets_no_se_heredan`): de
/// cuatro sockets, solo el copiado era heredable, y con terminales abriéndose al
/// lado la conexión del proceso de terminales se rompía sin que el otro lado se
/// enterase. Toda copia de un socket va por aquí.
///
/// Y una copia hecha justo después de `TcpStream::connect_timeout` puede salir
/// creyendo que no está conectada: escribe bien, pero su `shutdown` falla con
/// 10057 y no corta nada (una de cada cuarenta, medido el 2026-11-16; con
/// `connect` a secas o copiando 50 ms después, ninguna). Para cortar, el
/// original: si varios hilos lo necesitan, se comparte con un `Arc<TcpStream>`.
pub fn clon_sin_herencia(s: &std::net::TcpStream) -> std::io::Result<std::net::TcpStream> {
    let c = s.try_clone()?;
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawSocket;
        use windows_sys::Win32::Foundation::{SetHandleInformation, HANDLE_FLAG_INHERIT};
        // SAFETY: el identificador es del socket que acabamos de crear y sigue
        // vivo; solo se le quita el permiso de pasar a los hijos.
        if unsafe { SetHandleInformation(c.as_raw_socket() as _, HANDLE_FLAG_INHERIT, 0) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(c)
}

/// La misma carpeta, ya creada. La mayoría de los sitios que la piden es para
/// escribir dentro, y ese `create_dir_all` estaba también repetido.
pub fn dir_datos_creado() -> Result<std::path::PathBuf, String> {
    let d = dir_datos()?;
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// La carpeta del usuario, donde vive `~/.claude`.
///
/// Windows la llama `USERPROFILE` y el resto del mundo `HOME`. Estaba escrito
/// `USERPROFILE` en doce sitios, así que en Linux Adeorq no habría encontrado
/// NI UNA sesión: el lector de `~/.claude` es media aplicación.
pub fn dir_casa() -> Option<std::path::PathBuf> {
    let v = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var(v).ok().map(std::path::PathBuf::from)
}

/// Escribe un archivo de la app ENTERO o nada: al lado y renombrado encima, y
/// de uno en uno.
///
/// Con `fs::write` directo, dos guardados a la vez sobre el mismo archivo se
/// mezclaban (el corto escribía sobre el principio del largo: medido, 54 de 150
/// rondas ilegibles), y un corte a mitad lo dejaba a medias. Con el `.tmp`
/// compartido y sin turno, uno podía renombrar el temporal a medio escribir del
/// otro. El turno es uno para todos: son archivos pequeños.
pub fn escribir_entero(path: &std::path::Path, contenido: &[u8]) -> Result<(), String> {
    static EN_FILA: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _turno = EN_FILA.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = path.with_extension("adeorq-tmp");
    std::fs::write(&tmp, contenido).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

/// Lo que hay en un archivo de texto que se va a REESCRIBIR entero con algo
/// añadido. Que no exista es estar vacío; cualquier otro fallo es un error.
///
/// Con `unwrap_or_default` un archivo que no se podía leer (un `.gitignore`
/// guardado en ANSI por PowerShell 5.1, que no es UTF-8, o uno cogido por otro
/// programa) contaba como vacío, y la escritura de después dejaba en él SOLO
/// lo nuevo: un `.gitignore` sin el `.env`, una bandeja vacía.
pub fn leer_para_reescribir(path: &std::path::Path) -> Result<String, String> {
    match std::fs::read_to_string(path) {
        Ok(t) => Ok(t),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(format!("No he podido leer {} ({e}), así que no lo toco.", path.display())),
    }
}

/// Lanzar un programa SIN que parpadee una consola negra.
///
/// Adeorq llama a `git`, a `where`, a los CLI y al propio Windows unas cuantas
/// veces por minuto, y cada uno de esos lanzamientos abría una ventana de
/// consola durante una fracción de segundo si no se le decía que no. La bandera
/// estaba escrita en SEIS archivos, con su constante propia en cada uno y el
/// mismo `use std::os::windows::process::CommandExt` al lado; seis copias de un
/// número mágico que además no existe fuera de Windows.
///
/// Fuera de Windows no hay ventana que evitar, así que no hace nada y la cadena
/// de llamadas se queda igual de legible en los dos sitios.
pub trait SinVentana {
    fn sin_ventana(&mut self) -> &mut Self;
}

impl SinVentana for std::process::Command {
    #[cfg(windows)]
    fn sin_ventana(&mut self) -> &mut Self {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW, tal cual lo llama Windows.
        self.creation_flags(0x0800_0000)
    }

    #[cfg(not(windows))]
    fn sin_ventana(&mut self) -> &mut Self {
        self
    }
}

/// Lo que pesa un registro de la carpeta de datos (`rastro.log`, `avisos.log`)
/// antes de guardarse como `<nombre>.1.log` y empezar otro.
const TOPE_REGISTRO: u64 = 256 * 1024;

/// Deja constancia de algo que ha ido mal, con su hora.
///
/// Adeorq es una ventana SIN CONSOLA, así que todo lo que Rust imprimiría en la
/// salida de errores se lo traga el sistema y no queda en ningún sitio. Eso es
/// lo que convirtió un fallo de una línea en una noche entera de caza: el hilo
/// lector de un panel moría de un pánico, la terminal se quedaba muda para
/// siempre, y no había ni un indicio en ninguna parte (2026-07-31). Con esto,
/// la próxima vez el fallo está escrito con su hora y su sitio exacto.
///
/// Nunca falla hacia fuera: si no se puede escribir, no pasa nada. Un rastro
/// que tumbe a la app por no poder escribirse sería peor que no tenerlo.
pub fn anotar(mensaje: &str) {
    anotar_en("rastro.log", mensaje);
}

/// Deja constancia de algo que pasó y NO es un fallo: los cambios que ve el
/// escudo y lo que tira la papelera. Van a `avisos.log`, aparte del rastro: el
/// 25-nov el rastro de Munir tenía 1.531 líneas que cubrían solo nueve días, y
/// el 80 % eran estos avisos, que empujaban a los fallos fuera del archivo
/// (`_docs/METRICAS-DE-USO.md`). Los avisos del escudo, además, ya viven en su
/// lista de Ajustes › Escudo. Las entregas de claves se quedan en el rastro:
/// son el registro de quién se llevó qué.
pub fn anotar_aviso(mensaje: &str) {
    anotar_en("avisos.log", mensaje);
}

fn anotar_en(nombre: &str, mensaje: &str) {
    // Los tests NO escriben en el rastro de verdad. El simulacro del lector
    // («un descuido cualquiera dentro del lector», id 7) llevaba DÍAS
    // apareciendo en el rastro de Munir cada vez que una sesión pasaba la
    // suite, y se persiguió como si fuera una terminal suya rota (cazado el
    // 2026-08-15 por la hora exacta: las líneas salían clavadas al minuto de
    // cada `cargo test`). Un rastro con fallos de mentira es peor que ninguno.
    if cfg!(test) {
        return;
    }
    let Some(dir) = dir_datos_creado().ok() else { return };
    escribir_registro(&dir.join(nombre), &format!("[{}] {mensaje}\n", ahora()), TOPE_REGISTRO);
}

/// Añade `linea` a `ruta`. Al pasar de `tope`, lo que había se guarda como
/// `<nombre>.1.log` (pisando el anterior) y se empieza uno nuevo: antes se
/// BORRABA entero, y un fallo de hacía diez días ya no estaba al buscarlo.
fn escribir_registro(ruta: &std::path::Path, linea: &str, tope: u64) {
    use std::io::Write;
    if std::fs::metadata(ruta).map(|m| m.len() > tope).unwrap_or(false) {
        // Si otro proceso lo tiene cogido justo ahora, se vuelve a intentar
        // con la línea siguiente; mientras, el archivo crece un poco más.
        let _ = std::fs::rename(ruta, ruta.with_extension("1.log"));
    }
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(ruta)
    {
        // La línea ENTERA en una sola escritura. `writeln!` escribe por trozos,
        // y aquí escriben a la vez varios hilos Y varios procesos (la app y la
        // ventana de desarrollo comparten este archivo): el rastro de agosto
        // tenía líneas partidas por la mitad y pegadas unas dentro de otras,
        // que es justo lo que hace ilegible un rastro el día que hace falta.
        // En modo añadir, una escritura única no se mezcla.
        let _ = f.write_all(linea.as_bytes());
    }
}

#[cfg(test)]
mod pruebas_registro {
    use super::escribir_registro;

    #[test]
    fn al_pasar_del_tope_lo_viejo_se_guarda_y_no_se_borra() {
        let d = std::env::temp_dir().join(format!("adeorq-registro-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let ruta = d.join("rastro.log");
        let leer = |p: &std::path::Path| std::fs::read_to_string(p).unwrap_or_default();

        escribir_registro(&ruta, "uno\n", 8);
        escribir_registro(&ruta, "dos\n", 8);
        escribir_registro(&ruta, "tres\n", 8);
        assert_eq!(leer(&ruta), "uno\ndos\ntres\n", "por debajo del tope, todo en el mismo");

        escribir_registro(&ruta, "cuatro\n", 8);
        assert_eq!(leer(&d.join("rastro.1.log")), "uno\ndos\ntres\n", "lo de antes se guarda entero");
        assert_eq!(leer(&ruta), "cuatro\n", "y se empieza otro");

        escribir_registro(&ruta, "cinco\n", 8);
        escribir_registro(&ruta, "seis\n", 8);
        assert_eq!(leer(&d.join("rastro.1.log")), "cuatro\ncinco\n", "la segunda vez pisa al guardado, no crece sin fin");
        assert_eq!(leer(&ruta), "seis\n");
        let _ = std::fs::remove_dir_all(&d);
    }
}

/// Hace que TODO pánico quede escrito, venga del hilo que venga.
///
/// Se instala lo primero de todo, antes incluso de construir la ventana: un
/// pánico durante el arranque es justo el que menos rastro deja hoy.
fn registrar_panicos() {
    let anterior = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let hilo = std::thread::current();
        let nombre = hilo.name().unwrap_or("sin nombre").to_owned();
        let sitio = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_else(|| "sitio desconocido".to_owned());
        anotar(&format!("PÁNICO en el hilo «{nombre}» ({sitio}): {info}"));
        anterior(info);
    }));
}
// La release lo usa para levantar la ventana que ya existe (instancia única) y
// el desarrollo para ponerle a la suya el nombre que la distingue.
use tauri::Manager;

/// El AppImage de Linux trae su propio WebKitGTK dentro, y en Fedora eso se
/// cae.
///
/// Reportado por Izan (`Mun1to/Adeorq-releases`, issue 2, 2026-08-23) sobre
/// Fedora 44: la ventana sale TRANSPARENTE y sin nada, y al rato
/// `WebKitWebProcess` aborta. El rastro lo explica entero: el proceso que muere
/// vive en `/tmp/.mount_Adeorq.../usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/`,
/// que es la ruta multiarch de DEBIAN (Fedora usa `/usr/lib64`), mientras que
/// TODOS los modulos que carga a su lado son de Fedora: mesa 26.1.6, libglvnd,
/// libX11, harfbuzz 14. Un WebKit compilado contra Ubuntu 22.04 hablando con
/// los drivers graficos de Fedora 44.
///
/// Donde se rompe esa mezcla es en el renderizador DMA-BUF de WebKitGTK, que
/// es el que negocia buffers con el driver: si el ABI no coincide, el proceso
/// del render aborta y la ventana se queda transparente, que es literalmente
/// el sintoma descrito. Apagarlo hace que WebKit pinte por el camino de
/// siempre.
///
/// Tres decisiones, y las tres importan:
///
///  1. SOLO dentro del AppImage (`APPIMAGE` la pone su propio arrancador). Un
///     `.deb` o un `.rpm` usan el WebKit del sistema, que si coincide consigo
///     mismo, y ahi apagar la aceleracion seria pagar un precio por un
///     problema que no tienen.
///  2. SOLO si el usuario no ha dicho nada. Quien pone la variable a mano
///     manda, en el sentido que sea.
///  3. El arreglo de verdad es no empaquetar WebKit: por eso desde esta misma
///     version el CI publica tambien un `.rpm` (`.github/workflows/linux.yml`),
///     que instala Adeorq contra el WebKit de Fedora. Esto es la red para quien
///     use el AppImage.
///
/// ⚠ NO PROBADO en Fedora: aqui no hay ninguna. Lo que se sabe es el rastro y
/// que la mezcla de ABI es real; lo que falta es que alguien con Fedora abra el
/// AppImage y diga si la ventana pinta.
#[cfg(target_os = "linux")]
fn apanar_webkit_del_appimage() {
    if std::env::var_os("APPIMAGE").is_none() {
        return;
    }
    // UNA variable, no dos. La pareja de siempre en los foros es esta y
    // `WEBKIT_DISABLE_COMPOSITING_MODE`, y la segunda NO entra: apaga el
    // compositor acelerado, y con el se lleva por delante el WebGL. Adeorq
    // dibuja SUS TERMINALES con WebGL (xterm.js, `TerminalPane.tsx`), asi que
    // eso seria arreglarle la ventana a alguien dejandole la aplicacion lenta
    // en lo unico que hace todo el rato. La de DMA-BUF solo cambia como se
    // transportan los buffers hasta el compositor; la aceleracion sigue ahi.
    for var in ["WEBKIT_DISABLE_DMABUF_RENDERER"] {
        if std::env::var_os(var).is_none() {
            // Sin `unsafe`: este crate es edicion 2021, donde `set_var` todavia
            // es una funcion segura (en la 2024 pasa a ser insegura y habra que
            // envolverla). Lo que la 2024 exige de verdad se cumple igual: se
            // llama ANTES de que Tauri levante nada, asi que aqui no hay mas
            // hilos que este.
            std::env::set_var(var, "1");
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    registrar_panicos();
    #[cfg(target_os = "linux")]
    apanar_webkit_del_appimage();
    // Antes de que nazca ningún hilo (cambia el entorno): una app abierta desde
    // el Finder no trae el PATH del usuario, y sin él no se encuentra `claude`.
    #[cfg(target_os = "macos")]
    mac::heredar_path_del_usuario();
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());

    // One Adeorq, always: opening it again raises the window you already have.
    // Release only, so `pnpm tauri dev` can run alongside the installed app.
    #[cfg(not(debug_assertions))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // Y si estaba en segundo plano, vuelve de la bandeja (`cierre.rs`).
            cierre::volver(app);
        }));
    }

    // El actualizador baja un instalador de GitHub y lo ejecuta. Dentro del
    // paquete de la Tienda su política lo prohíbe (10.2.2) y la Tienda ya
    // actualiza sola, así que allí el plugin no existe: ningún código del front
    // puede llamarlo (`docs/contexto/tiendas.md`).
    if !packaged::is_packaged() {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            // Las terminales en su propio proceso, si el ajuste está puesto
            // (`terminales.rs`). Lo PRIMERO y sin hilo aparte: se decide antes
            // de que la ventana pida su primera terminal, o unas irían dentro de
            // la app y otras fuera.
            terminales::arrancar(app.handle());
            // Quien mira si la página deja de latir (`vigia_ventana.rs`).
            vigia_ventana::vigilar(app.handle().clone());
            // La carpeta de datos del paquete no es la de `$APPLOCALDATA`, que es
            // lo único que el protocolo `asset` sirve de fábrica (las capturas
            // pegadas, las imágenes de las notas).
            if packaged::is_packaged() {
                if let Ok(datos) = dir_datos() {
                    let _ = app.asset_protocol_scope().allow_directory(&datos, true);
                    // Para saber en qué mundo corre cuando alguien cuente un fallo.
                    anotar(&format!(
                        "corre desde el paquete de la Microsoft Store: sin actualizador propio, datos en {}",
                        datos.display()
                    ));
                }
            }
            // Que un Codex dentro de una terminal le diga al enlace del MCP de
            // cuál es (`mcp_estable.rs`). En un hilo: es disco.
            std::thread::spawn(mcp_estable::codex_con_su_entorno);
            // El nombre y el logo de Adeorq en el mezclador de volumen, en vez
            // del cuadrado azul del WebView2 (`rotulo_audio.rs`).
            #[cfg(windows)]
            rotulo_audio::vigilar();
            // Las carpetas que dejó el actualizador en la temporal las veces
            // anteriores (`temporales.rs`). En un hilo: es disco y no corre prisa.
            std::thread::spawn(|| {
                temporales::recoger_actualizador(&std::env::temp_dir(), std::time::SystemTime::now());
            });
            // ── AUTOPRUEBA de la ventana suelta (solo builds de desarrollo) ──
            //
            // La ventana suelta se rompió TRES veces sin que ningún test la
            // cubriera, porque nace de un clic y los agentes no pueden dar
            // clics en este escritorio. Con la variable ADEORQ_PRUEBA_SUELTA
            // puesta, la app abre una sola al arrancar y el agente comprueba
            // desde fuera (enumerando ventanas y leyendo el rastro) que sigue
            // viva. En release este bloque no existe.
            #[cfg(debug_assertions)]
            if std::env::var("ADEORQ_PRUEBA_SUELTA").is_ok() {
                let app_h = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    let r = crate::suelta::abrir_ventana(
                        &app_h,
                        9999,
                        Some("AUTOPRUEBA".into()),
                        None,
                        None,
                        None,
                        None,
                    );
                    crate::anotar(&format!("autoprueba de la ventana suelta: {r:?}"));
                });
            }

            mcp::start_mcp_server(app.handle().clone());
            // El conserje en el móvil, solo si lo encendiste en Ajustes. Escucha
            // en 127.0.0.1 y llega al móvil por Tailscale: ver `movil.rs`.
            movil::cargar(app.handle());
            // Si un modo dormir se cortó a medias, el brillo vuelve ahora (`dormir.rs`).
            dormir::al_arrancar();
            // El reloj de los encargos programados («cada lunes a las 9»). En
            // la ventana de desarrollo no arranca: ver `programados::arrancar`.
            programados::arrancar(app.handle().clone());
            // Si alguna clave de agente caduca o dejó de valer, una vez al día
            // (`claves_caducan.rs`). En la ventana de desarrollo no arranca.
            claves_caducan::arrancar(app.handle().clone());
            // El vigilante del escudo, si está instalado (`escudo.rs`).
            escudo::arrancar(app.handle().clone());
            // Las conversaciones de las terminales que abrió y cerró un agente,
            // a la papelera (`rastros/papelera.rs`). En la de desarrollo no arranca.
            rastros::papelera::arrancar(app.handle().clone());

            // El significado de las notas de memoria, calculado por detrás.
            //
            // En su propio hilo y con un respiro al empezar, porque la primera
            // vez son treinta segundos de GPU y eso no puede competir con el
            // arranque de la app. Luego, cada media hora, solo lo que haya
            // cambiado. Si Ollama no está abierto no pasa nada: la memoria se
            // busca por palabras, que es lo que hará la mitad de los días
            // (los modelos de esta máquina viven en un disco que se conecta y
            // se desconecta). Ver `memoria_casa.rs` y `vectores.rs`.
            std::thread::spawn(|| {
                std::thread::sleep(std::time::Duration::from_secs(20));
                loop {
                    // Con la Memoria apagada (`partes.rs`) no se calcula nada.
                    if !partes::apagada("memoria") {
                        memoria_casa::refrescar_significados();
                    }
                    std::thread::sleep(std::time::Duration::from_secs(1800));
                }
            });
            // La ventana de desarrollo dice que lo es.
            //
            // `pnpm tauri dev` abre una Adeorq al lado de la instalada, y las
            // dos se llaman igual, tienen el mismo icono y enseñan lo mismo:
            // no hay forma de saber cuál estás mirando. Munir cerró una de las
            // dos creyendo que era un duplicado y se quedó probando la de
            // siempre, sin ver ni uno de los cambios (2026-08-05). Con esto,
            // la barra de tareas y el propio marco lo dicen.
            #[cfg(debug_assertions)]
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_title("Adeorq · DESARROLLO");
            }
            Ok(())
        })
        .manage(PtyState::default())
        .manage(terminales::Conexion::default())
        .manage(cierre::Cierre::default())
        .manage(SessionCache::default())
        .manage(discord::DiscordState::default())
        .manage(memoria::MemoriaCache::default())
        // Las notas que TODAS las sesiones han ido dejando, en un índice que se
        // rehace solo. Lo consultan las herramientas del MCP, o sea cualquier
        // panel de cualquier proyecto.
        .manage(memoria_casa::MemoriaCasa::default())
        // El puente del MCP con la ventana: lo que un agente pide (abrir un
        // panel, unir dos) lo hace React, no Rust. Ver `docs/SUPREMA.md`.
        .manage(mcp::Puente::default())
        // El móvil: quién está emparejado y el puente con la ventana.
        .manage(movil::Movil::default())
        // La X de la ventana principal pregunta antes de cerrar (`cierre.rs`).
        // Las ventanas sueltas no pasan por aquí: cerrarlas no cierra nada más.
        .on_window_event(|ventana, evento| {
            if ventana.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = evento {
                if cierre::al_pedir_cierre(ventana.app_handle()) {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            mcp::mcp_reply,
            mcp::mcp_oyente_listo,
            cierre::cierre_acuse,
            cierre::cierre_puede_fondo,
            cierre::cierre_con_bandeja,
            cierre::cierre_salir,
            cierre::cierre_a_fondo,
            cierre::cierre_volver,
            movil::movil_reply,
            rastros::rastros_cerradas,
            rastros::rastro_de_la_x,
            rastros::rastro_de_relevo,
            mcp::delegadas_guardadas,
            mcp::madres_de_delegadas,
            mcp::conversacion_del_panel,
            mcp::entrega_avisada,
            compactaciones::session_compactions,
            decisiones::decisiones_listar,
            decisiones::decision_responder,
            decisiones::decision_entregada,
            decisiones::decision_imagen,
            decisiones::decision_descartar,
            decisiones::decisiones_habladas,
            terminales::terminales_aparte,
            terminales::terminales_aparte_poner,
            terminales::terminales_por_actualizar,
            programados::programados_listar,
            programados::programado_guardar,
            programados::programado_borrar,
            programados::programado_activar,
            programados::programado_rearmar,
            programados::programado_probar,
            programados::programados_cuota,
            mcp_clientes::mcp_clientes_leer,
            mcp_clientes::mcp_clientes_poner,
            movil::movil_estado,
            movil::movil_encender,
            movil::movil_idioma,
            movil::movil_emparejar,
            movil::movil_olvidar,
            movil::movil_avisar,
            tareas::tareas_de_hoy,
            tareas::buenos_dias,
            bots::bots_estado,
            bots_conexion::bots_conexiones,
            bots_conexion::bots_conectar_vista,
            bots_conexion::bots_conectar,
            bots_conexion::bots_nivel,
            bots_conexion::bots_desconectar,
            claude_conexion::claude_conexiones,
            claude_conexion::claude_conectar,
            claude_conexion::claude_desconectar,
            cuentas_web::cuentas_web_estado,
            cuentas_web::cuentas_web_anadir,
            cuentas_web::cuentas_web_quitar,
            bots::bots_guardar,
            bots::bots_clave_poner,
            bots::bots_clave_quitar,
            bots::bots_probar,
            bots::bot_avisar,
            movil::movil_tailscale,
            mcp::confiar_carpeta,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_send,
            pty::pty_resize,
            pty::pty_kill,
            caja::cajas_disponibles,
            valla::valla_estado,
            valla::valla_sitios,
            valla::valla_poner,
            valla::valla_quitar,
            pty::pty_historial,
            pty::pty_vivas,
            pty::pty_primer_libre,
            suelta::sacar_panel,
            suelta::raton_en_pantalla,
            suelta::devolver_panel,
            suelta::datos_panel,
            navegador::nav_disponible,
            navegador::nav_abrir,
            navegador::nav_colocar,
            navegador::nav_ir,
            navegador::nav_accion,
            navegador::nav_foco,
            navegador::nav_foco_interfaz,
            navegador::nav_a_la_pagina,
            navegador::nav_foto,
            navegador::nav_cerrar,
            navegador::puerto_escucha,
            editor::editor_escribir_estilo,
            editor::editor_escribir_texto,
            archivos::listar_carpeta,
            archivos::leer_archivo,
            archivos::estado_archivos,
            archivos::listar_nombres,
            archivos::guardar_archivo,
            archivos::cuando_archivo,
            archivos::leer_imagen,
            archivos::crear_archivo,
            archivos::crear_carpeta,
            archivos::renombrar,
            archivos::a_la_papelera,
            archivos::buscar_en_archivos,
            archivos::guardar_ficha,
            archivos::leer_pdf,
            esquema::escanear_arbol,
            esquema::resumen_taller,
            esquema::mapa_guardado,
            esquema::guardar_mapa,
            pty::list_projects,
            sessions::scan_sessions,
            sessions::open_in_antigravity,
            sessions::find_agy,
            sessions::session_context,
            sessions::session_agents,
            sessions::last_reply,
            sessions::transcript_exists,
            sessions::conversacion_a_tu_carpeta,
            sessions::codex_session_since,
            sessions::agy_session_since,
            sessions::codex_context,
            sessions::codex_last_reply,
            memoria_casa::memoria_reglas_router,
            sessions::session_messages,
            sessions::session_activity,
            orden_pendiente::orden_pendiente,
            tocados::session_files,
            skills::list_skills,
            skills::skill_text,
            icons::project_icons,
            icons::forget_project_icons,
            usage::plan_info,
            usage::usage_limits,
            usage::stats_historia,
            uso_clientes::usage_of,
            accounts::account_dir,
            accounts::account_ready,
            accounts::detect_clis,
            accounts::cli_effort,
            accounts::list_account_dirs,
            accounts::forget_account,
            accounts::logout_account,
            accounts::skills_estado,
            accounts::compartir_skills,
            accounts::dejar_de_compartir_skills,
            workspace::create_project,
            workspace::read_guide,
            workspace::guide_path,
            workspace::default_projects_root,
            workspace::set_projects_root,
            workspace::set_extra_projects,
            workspace::escribir_buzon,
            manage::rename_session,
            manage::delete_session,
            manage::save_pasted_image,
            manage::portapapeles_texto,
            partes::fijar_partes,
            uso_historia::uso_historia,
            uso_historia::uso_conversaciones,
            cuota_historia::cuota_historia,
            manage::list_pastes,
            manage::read_paste,
            manage::delete_paste,
            manage::save_canvas_file,
            manage::save_drawing,
            manage::guardar_tarjeta,
            fondos_tarjeta::tarjeta_fondos,
            fondos_tarjeta::tarjeta_fondo_importar,
            fondos_tarjeta::tarjeta_fondo_quitar,
            fondos_tarjeta::tarjeta_video_empezar,
            fondos_tarjeta::tarjeta_video_escribir,
            fondos_tarjeta::tarjeta_video_acabar,
            fondos_tarjeta::tarjeta_video_cancelar,
            fondos_tarjeta::tarjeta_copia_ruta,
            fondos_tarjeta::tarjeta_copiar_archivo,
            manage::read_canvas_file,
            manage::delete_project,
            manage::set_fondo,
            manage::get_fondo,
            manage::clear_fondo,
            fondo_ligero::fondo_ligero,
            fondo_ligero::fondo_ligero_hacer,
            mods::mods_leer,
            mods::mods_carpeta,
            mods::mods_escribir_guia,
            mods::mods_quitar,
            manage::save_board,
            manage::read_board,
            manage::anotar_rastro,
            apikeys::api_key_put,
            apikeys::api_key_forget,
            apikeys::api_keys_estado,
            chat::chat_modelos,
            chat::chat_promos,
            chat::chat_enviar,
            chat::gasto_leer,
            chat::chat_leer,
            chat::chat_guardar,
            chat::chat_olvidar,
            gratis::gratis_copia,
            gratis::opencode_con_cuenta,
            openrouter::openrouter_connect,
            openrouter::openrouter_info,
            openrouter::openrouter_forget,
            openrouter::tts_hablar,
            ollama::ollama_models,
            ollama::puede_empotrarse,
            ollama::ollama_line,
            encargos::save_encargo,
            encargos::read_encargos,
            crew::read_crew_inbox,
            manage::project_dirty,
            manage::load_ui_state,
            manage::save_ui_state,
            media::media_now,
            media::media_next,
            media::media_prev,
            media::media_playpause,
            media::media_set_volume,
            foreman::foreman_plan,
            foreman::foreman_prompt,
            foreman::foreman_lote,
            foreman::foreman_agente,
            foreman::foreman_mapa,
            foreman::parar_mapa,
            conserje::conserje_lista,
            conserje::conserje_cuenta,
            conserje::conserje_leer,
            conserje::conserje_router,
            conserje::conserje_cerebro,
            conserje::conserje_fijo,
            conserje::conserje_pensador,
            conserje::conserje_programa,
            conserje::conserje_pensadores,
            conserje::conserje_trabajo,
            conserje::conserje_soltar,
            conserje::conserje_arranque,
            conserje::conserje_sesion,
            conserje::conserje_olvidar,
            conserje::conserje_enviar,
            conserje::conserje_parar,
            conserje::conserje_mejorar,
            conserje::conserje_enjambre,
            conserje::conserje_miembros,
            conserje::conserje_dijo,
            dormir::dormir_puesto,
            voz::voz_estado,
            voz::voz_bajar,
            voz::voz_bajar_parar,
            voz::voz_borrar,
            voz::microfonos_disponibles,
            voz::micro_preparar,
            voz::micro_empezar,
            voz::micro_parar,
            voz::micro_cancelar,
            voz::transcribir,
            foreman::write_mission,
            discord::discord_set,
            discord::discord_clear,
            notes::note_write,
            notes::note_read,
            notes::note_list,
            notes::note_delete,
            pulso::pulso,
            pulso::pulso_panes,
            cabida::cabida,
            cabida::tope_agentes,
            cabida::fijar_tope_agentes,
            uso_local::uso_local_encendido,
            uso_local::uso_local_anotar,
            vigia_ventana::latido_ventana,
            memoria::memoria_scan,
            memoria::memoria_vaults,
            memoria::memoria_read,
            memoria::memoria_write,
            memoria::memoria_search,
            goals::goals_read,
            goals::goals_month,
            goals::goals_add,
            goals::goals_toggle,
            goals::goals_remove,
            goals::goals_pending_before,
            goals::goals_carry,
            inbox::read_inbox,
            inbox::drop_inbox,
            inbox::inbox_where,
            inbox::write_inbox,
            metas::read_metas,
            metas::add_parked,
            secrets::secret_put,
            secrets::secret_get,
            secrets::secret_forget,
            secrets::secretos_donde,
            pedir_abrir::abrir_contestar,
            pedir_secreto::secreto_responder,
            pedir_secreto::secreto_permitir,
            pedir_secreto::secretos_de_agente,
            pedir_secreto::secreto_de_agente_olvidar,
            escudo::escudo_firmar,
            escudo::escudo_comprobar,
            escudo::escudo_rechazar,
            escudo::escudo_estado,
            escudo::escudo_preparar,
            escudo::escudo_paso_pregunta,
            escudo::escudo_crear_llave,
            escudo::escudo_cambios,
            escudo::escudo_deshacer,
            escudo::escudo_lo_cambie_yo,
            escudo::escudo_pendientes,
            escudo::escudo_contestar,
            escudo::escudo_descartar,
            escudo::escudo_propuestas,
            escudo::escudo_poner_propuestas,
            escudo::escudo_descartar_propuestas,
            escudo::escudo_semana,
            autostart::autostart_get,
            autostart::autostart_set,
            packaged::esta_empaquetada,
            git_shadow::shadow_init,
            git_shadow::shadow_diff,
            git_shadow::shadow_status,
            git_shadow::shadow_accept,
            git_shadow::shadow_discard,
            git_shadow::shadow_disponible,
            git_shadow::shadow_pendiente
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // Cerrar Adeorq cierra sus terminales. Antes solo se iba la
            // ventana: los agentes seguían vivos por detrás, y al volver a
            // abrir aparecían «todavía activos» sin panel al que pertenecer.
            if matches!(event, tauri::RunEvent::Exit) {
                valla::al_salir();
                dormir::al_salir();
                pty::kill_all(app);
            }
        });
}
