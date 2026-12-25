//! Las pruebas del modo dormir. Ninguna toca una pantalla de verdad: el brillo es un archivo,
//! y las ventanas negras de verdad se abren en un escritorio de Windows que nadie enseña.

use super::*;
use std::cell::RefCell;

/// Una carpeta propia, que se borra al acabar.
struct Carpeta(PathBuf);

impl Carpeta {
    fn nueva(nombre: &str) -> Carpeta {
        let d = std::env::temp_dir().join(format!("adeorq-dormir-{}-{nombre}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        Carpeta(d)
    }
    fn sitio(&self) -> Sitio {
        Sitio(self.0.clone())
    }
    /// Los archivos que quedan, sin el de las pantallas de mentira.
    fn quedan(&self) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(&self.0)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter(|n| n.starts_with("modo-dormir"))
            .collect();
        v.sort();
        v
    }
}

impl Drop for Carpeta {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Pantallas de mentira guardadas en un archivo, para que las vea también otro proceso:
/// `80|60,30` es un portátil al 80 y dos monitores.
struct DeArchivo {
    donde: PathBuf,
    /// Cuántas órdenes se pierden antes de que una llegue.
    sorda: u32,
}

impl DeArchivo {
    fn con(c: &Carpeta, niveles: &str) -> DeArchivo {
        std::fs::write(c.0.join("pantallas"), niveles).unwrap();
        DeArchivo::de(&c.sitio())
    }
    fn de(s: &Sitio) -> DeArchivo {
        DeArchivo { donde: s.0.join("pantallas"), sorda: 0 }
    }
    fn leer(&self) -> (Option<u32>, Vec<u32>) {
        let t = std::fs::read_to_string(&self.donde).unwrap();
        let (p, m) = t.split_once('|').unwrap();
        (p.parse().ok(), m.split(',').filter_map(|n| n.parse().ok()).collect())
    }
    fn escribir(&self, p: Option<u32>, m: &[u32]) {
        let m = m.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
        // De una vez: quien lee puede ser otro proceso, y a medio escribir veía el archivo vacío.
        let a_medias = self.donde.with_extension(std::process::id().to_string());
        std::fs::write(&a_medias, format!("{}|{m}", p.map_or(String::new(), |p| p.to_string()))).unwrap();
        std::fs::rename(&a_medias, &self.donde).unwrap();
    }
    fn se_pierde(&mut self) -> bool {
        let si = self.sorda > 0;
        self.sorda = self.sorda.saturating_sub(1);
        si
    }
}

impl Aparatos for DeArchivo {
    fn monitores(&mut self) -> Vec<Nivel> {
        self.leer().1.into_iter().map(|ahora| Nivel { ahora, minimo: 0 }).collect()
    }
    fn poner_monitor(&mut self, i: usize, valor: u32) -> bool {
        if self.se_pierde() {
            return false;
        }
        let (p, mut m) = self.leer();
        m[i] = valor;
        self.escribir(p, &m);
        true
    }
    fn portatil(&mut self) -> Option<u32> {
        self.leer().0
    }
    fn poner_portatil(&mut self, valor: u32) -> bool {
        if self.se_pierde() || self.leer().0.is_none() {
            return false;
        }
        let m = self.leer().1;
        self.escribir(Some(valor), &m);
        true
    }
}

/// Un telón de mentira: tapa las que se le digan y espera como el de verdad.
struct DeMentira {
    tapa: Result<usize, String>,
    tx: mpsc::Sender<()>,
    rx: mpsc::Receiver<()>,
    /// Hace como si Windows se apagara al empezar a esperar.
    se_apaga: bool,
    pasos: Arc<Mutex<Vec<&'static str>>>,
}

impl DeMentira {
    fn que_tapa(tapa: Result<usize, String>) -> DeMentira {
        let (tx, rx) = mpsc::channel();
        DeMentira { tapa, tx, rx, se_apaga: false, pasos: Arc::default() }
    }
}

impl Telon for DeMentira {
    fn echar(&mut self) -> Result<usize, String> {
        self.pasos.lock().unwrap().push("echar");
        self.tapa.clone()
    }
    fn despertador(&self) -> Box<dyn Fn() + Send> {
        let tx = self.tx.clone();
        Box::new(move || {
            let _ = tx.send(());
        })
    }
    fn esperar(&mut self, basta: &dyn Fn() -> bool, al_apagar: Box<dyn Fn()>) {
        if self.se_apaga {
            al_apagar();
            self.pasos.lock().unwrap().push("apagado");
            return;
        }
        while !basta() {
            let _ = self.rx.recv_timeout(Duration::from_millis(50));
        }
    }
    fn quitar(&mut self) {
        self.pasos.lock().unwrap().push("quitar");
    }
}

/// Una entrada que se queda callada hasta que se suelta su otro extremo.
fn entrada() -> (std::io::PipeWriter, std::io::PipeReader) {
    let (r, w) = std::io::pipe().unwrap();
    (w, r)
}

fn luz_de(c: &Carpeta) -> Luz {
    let s = c.sitio();
    Luz::nueva(c.sitio(), Box::new(move || Box::new(DeArchivo::de(&s))))
}

fn lineas(parte: &[u8]) -> Vec<Value> {
    String::from_utf8_lossy(parte).lines().map(|l| serde_json::from_str(l).unwrap()).collect()
}

fn hasta(que: &str, mut f: impl FnMut() -> bool) {
    let desde = Instant::now();
    while !f() {
        assert!(desde.elapsed() < Duration::from_secs(20), "no llegó a tiempo: {que}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

const HACE_MUCHO: SystemTime = std::time::UNIX_EPOCH;

// ─── El brillo ──────────────────────────────────────────────────────────────

#[test]
fn baja_guardando_antes_y_vuelve_cada_una_al_suyo() {
    let c = Carpeta::nueva("ida-y-vuelta");
    let (s, mut a) = (c.sitio(), DeArchivo::con(&c, "80|60,30"));
    bajar(&s, &mut a).unwrap();
    assert_eq!(a.leer(), (Some(0), vec![0, 0]));
    assert_eq!(c.quedan(), ["modo-dormir-brillo.txt", "modo-dormir-monitores.txt"]);
    // Otra vez a medias: el bueno es el guardado, no el cero de ahora.
    bajar(&s, &mut a).unwrap();
    assert!(subir(&s, &mut a));
    assert_eq!(a.leer(), (Some(80), vec![60, 30]));
    assert!(c.quedan().is_empty());
    // Sin nada guardado no se toca nada.
    assert!(subir(&s, &mut a));
    assert_eq!(a.leer(), (Some(80), vec![60, 30]));
}

#[test]
fn si_no_se_puede_guardar_el_brillo_no_se_baja() {
    let c = Carpeta::nueva("sin-disco");
    let mut a = DeArchivo::con(&c, "80|60");
    assert!(bajar(&Sitio(c.0.join("no-existe")), &mut a).is_err());
    assert_eq!(a.leer(), (Some(80), vec![60]));
}

#[test]
fn lo_que_no_vuelve_se_queda_guardado_y_no_se_da_por_hecho() {
    let c = Carpeta::nueva("sorda");
    let (s, mut a) = (c.sitio(), DeArchivo::con(&c, "80|60"));
    bajar(&s, &mut a).unwrap();
    // Dos órdenes perdidas las salva el reintento.
    a.sorda = 2;
    assert!(subir(&s, &mut a));
    assert_eq!(a.leer(), (Some(80), vec![60]));
    // Sin contestar nunca: se dice que no, y lo guardado sigue ahí para la próxima.
    bajar(&s, &mut a).unwrap();
    a.sorda = 1000;
    assert!(!subir(&s, &mut a));
    assert_eq!(c.quedan(), ["modo-dormir-brillo.txt", "modo-dormir-monitores.txt"]);
    a.sorda = 0;
    assert!(subir(&s, &mut a));
    assert_eq!(a.leer(), (Some(80), vec![60]));
}

#[test]
fn con_otra_cuenta_de_monitores_ninguno_se_queda_a_oscuras() {
    assert_eq!(repartir(&[60, 30], 2), [60, 30]);
    assert_eq!(repartir(&[60, 30], 1), [60]);
    assert_eq!(repartir(&[60, 30], 3), [60, 60, 60]);
    let c = Carpeta::nueva("desenchufado");
    let (s, mut a) = (c.sitio(), DeArchivo::con(&c, "|20,70"));
    bajar(&s, &mut a).unwrap();
    a.escribir(None, &[0]);
    assert!(subir(&s, &mut a));
    assert_eq!(a.leer().1, [70]);
}

// ─── El proceso ─────────────────────────────────────────────────────────────

#[test]
fn una_vida_entera_deja_todo_como_estaba_y_dice_lo_que_ha_pasado() {
    let c = Carpeta::nueva("vida");
    let a = DeArchivo::con(&c, "80|60,30");
    let (orden, lee) = entrada();
    let (s, luz) = (c.sitio(), luz_de(&c));
    let vida = std::thread::spawn(move || {
        let (mut t, mut parte, seguros) = (DeMentira::que_tapa(Ok(3)), Vec::new(), RefCell::new(vec![]));
        let pasos = t.pasos.clone();
        velar(&s, luz, &mut t, lee, &mut parte, &|si| seguros.borrow_mut().push(si));
        let pasos = pasos.lock().unwrap().clone();
        (parte, pasos, seguros.into_inner())
    });
    hasta("que baje el brillo", || a.leer() == (Some(0), vec![0, 0]));
    assert_eq!(c.sitio().quien(HACE_MUCHO), Quien::Adeorq);
    // Mientras está puesto no entra otro, ni se restaura encima.
    let mut otro = Vec::new();
    velar(&c.sitio(), luz_de(&c), &mut DeMentira::que_tapa(Ok(1)), std::io::empty(), &mut otro, &|_| panic!("no debe apuntar nada"));
    assert_eq!(lineas(&otro), [json!({ "error": "El modo dormir ya estaba puesto." })]);
    assert!(!restaurar(&c.sitio(), &mut DeArchivo::de(&c.sitio()), HACE_MUCHO, true));
    assert_eq!(a.leer(), (Some(0), vec![0, 0]));

    drop(orden);
    let (parte, pasos, seguros) = vida.join().unwrap();
    assert_eq!(lineas(&parte), [json!({ "puesto": true, "pantallas": 3 }), json!({ "puesto": false, "brillo": true })]);
    assert_eq!(pasos, ["echar", "quitar"]);
    assert_eq!(seguros, [true, false], "el aviso para Windows se pone y se quita");
    assert_eq!(a.leer(), (Some(80), vec![60, 30]));
    assert!(c.quedan().is_empty(), "{:?}", c.quedan());
}

#[test]
fn si_las_pantallas_no_se_tapan_no_se_toca_el_brillo_ni_se_dice_que_si() {
    let c = Carpeta::nueva("sin-telon");
    let a = DeArchivo::con(&c, "80|60");
    for tapa in [Ok(0), Err("0 de 2".to_string())] {
        let mut parte = Vec::new();
        velar(&c.sitio(), luz_de(&c), &mut DeMentira::que_tapa(tapa), std::io::empty(), &mut parte, &|_| panic!("nada que apuntar"));
        assert_eq!(lineas(&parte), [json!({ "error": "No he podido poner las pantallas en negro." })]);
        assert_eq!(a.leer(), (Some(80), vec![60]));
        assert!(c.quedan().is_empty());
    }
}

#[test]
fn otro_programa_lo_quita_con_un_archivo() {
    let c = Carpeta::nueva("archivo");
    let a = DeArchivo::con(&c, "|60");
    let (_viva, lee) = entrada();
    let (s, luz) = (c.sitio(), luz_de(&c));
    let vida = std::thread::spawn(move || velar(&s, luz, &mut DeMentira::que_tapa(Ok(1)), lee, &mut Vec::new(), &|_| {}));
    hasta("que baje el brillo", || a.leer().1 == [0]);
    std::fs::write(c.sitio().pide_salir(), "").unwrap();
    vida.join().unwrap();
    assert_eq!(a.leer().1, [60]);
    assert!(c.quedan().is_empty());
}

#[test]
fn al_apagarse_el_equipo_el_brillo_vuelve_antes_de_contestar() {
    let c = Carpeta::nueva("apagar");
    let a = DeArchivo::con(&c, "80|60");
    let (_viva, lee) = entrada();
    let mut t = DeMentira::que_tapa(Ok(1));
    t.se_apaga = true;
    velar(&c.sitio(), luz_de(&c), &mut t, lee, &mut Vec::new(), &|_| {});
    assert_eq!(*t.pasos.lock().unwrap(), ["echar", "apagado", "quitar"]);
    assert_eq!(a.leer(), (Some(80), vec![60]));
}

#[test]
fn tras_un_corte_se_devuelve_lo_nuestro_y_no_se_toca_lo_de_otro_programa() {
    let c = Carpeta::nueva("corte");
    let (s, mut a) = (c.sitio(), DeArchivo::con(&c, "80|60"));
    // Un corte de luz: el aviso de Adeorq sigue ahí y nadie lo tiene cogido.
    drop(s.coger().unwrap());
    bajar(&s, &mut a).unwrap();
    assert_eq!(s.quien(HACE_MUCHO), Quien::Nadie, "cortado no es puesto");
    assert!(restaurar(&s, &mut a, HACE_MUCHO, false));
    assert_eq!(a.leer(), (Some(80), vec![60]));
    assert!(c.quedan().is_empty());

    // El de otro programa, puesto ahora: ni se toca ni se da por cortado.
    std::fs::write(s.aviso(), "2026-12-23T02:49:38").unwrap();
    bajar(&s, &mut a).unwrap();
    assert_eq!(s.quien(HACE_MUCHO), Quien::Otro);
    assert!(!restaurar(&s, &mut a, HACE_MUCHO, false));
    assert_eq!(a.leer(), (Some(0), vec![0]));
    // De antes de encender el equipo, es de un corte.
    assert_eq!(s.quien(SystemTime::now() + Duration::from_secs(60)), Quien::Nadie);
    assert!(restaurar(&s, &mut a, HACE_MUCHO, true));
    assert_eq!(a.leer(), (Some(80), vec![60]));
}

// ─── Desde la app, con un proceso de verdad ─────────────────────────────────

const CARPETA: &str = "ADEORQ_DORMIR_PRUEBA";
const PAPEL: &str = "ADEORQ_DORMIR_PAPEL";

/// Lanza este mismo ejecutable de pruebas haciendo de `adeorq --dormir`.
fn lanzar(s: &Sitio, args: &[&str]) -> std::io::Result<Child> {
    let (dir, papel) = (s.0.clone(), args.join(" "));
    lanzar_con(|| {
        let mut c = Command::new(std::env::current_exe()?);
        c.args(["dormir::pruebas::hace_de_proceso", "--exact", "--nocapture", "--test-threads=1"]);
        c.env(CARPETA, &dir).env(PAPEL, &papel);
        Ok(c)
    })
}

fn mando_de(c: &Carpeta) -> Mando {
    Mando { sitio: c.sitio(), encendido: HACE_MUCHO, paciencia: Duration::from_secs(10), lanzar, hijo: Mutex::new(None) }
}

/// No prueba nada por sí sola: es el proceso que lanzan las de abajo.
#[test]
fn hace_de_proceso() {
    let (Ok(dir), Ok(papel)) = (std::env::var(CARPETA), std::env::var(PAPEL)) else { return };
    let s = Sitio(dir.into());
    println!();
    match papel.as_str() {
        "--dormir" => {
            let de = s.clone();
            let luz = Luz::nueva(s.clone(), Box::new(move || Box::new(DeArchivo::de(&de))));
            velar(&s, luz, &mut DeMentira::que_tapa(Ok(2)), std::io::stdin(), &mut std::io::stdout(), &|_| {});
        }
        "adeorq" => {
            // Un Adeorq que pone el modo dormir y al que luego matan.
            let m = Mando { sitio: s.clone(), encendido: HACE_MUCHO, paciencia: Duration::from_secs(10), lanzar, hijo: Mutex::new(None) };
            m.poner(true).unwrap();
            std::fs::write(s.0.join("listo"), "").unwrap();
            std::thread::sleep(Duration::from_secs(60));
        }
        otro => {
            let volvio = restaurar(&s, &mut DeArchivo::de(&s), HACE_MUCHO, otro.ends_with("a-la-fuerza"));
            println!("{}", json!({ "puesto": false, "brillo": volvio }));
        }
    }
}

#[test]
fn la_app_lo_pone_lo_ve_puesto_y_lo_quita() {
    let c = Carpeta::nueva("mando");
    let (m, a) = (mando_de(&c), DeArchivo::con(&c, "80|60,30"));
    assert_eq!(m.estado(), Estado { disponible: true, ..Estado::default() });
    let h = m.poner(true).unwrap();
    assert!(h.estado.puesto && h.estado.desde.is_some());
    assert_eq!(h.estado.pantallas, Some(2));
    assert_eq!(a.leer(), (Some(0), vec![0, 0]));
    // Dos toques seguidos no lo ponen dos veces.
    assert!(m.poner(true).unwrap().estado.puesto);
    let h = m.poner(false).unwrap();
    assert_eq!((h.estado.puesto, h.brillo), (false, Some(true)));
    assert_eq!(a.leer(), (Some(80), vec![60, 30]));
    assert_eq!(m.poner(false).unwrap().brillo, None, "quitar lo que no está no toca nada");
    assert!(c.quedan().is_empty());
}

#[test]
fn si_matan_a_adeorq_el_brillo_vuelve_solo() {
    let c = Carpeta::nueva("matada");
    let a = DeArchivo::con(&c, "80|60");
    let mut adeorq = lanzar(&c.sitio(), &["adeorq"]).unwrap();
    hasta("que lo ponga", || c.0.join("listo").exists());
    assert_eq!(a.leer(), (Some(0), vec![0]));
    adeorq.kill().unwrap();
    adeorq.wait().unwrap();
    hasta("que vuelva el brillo", || a.leer() == (Some(80), vec![60]) && c.quedan().is_empty());
}

#[test]
fn si_cae_el_proceso_la_app_lo_nota_y_al_arrancar_se_devuelve() {
    let c = Carpeta::nueva("proceso-caido");
    let (m, a) = (mando_de(&c), DeArchivo::con(&c, "80|60"));
    m.poner(true).unwrap();
    m.hijo.lock().unwrap().as_mut().unwrap().proceso.kill().unwrap();
    hasta("que se vea quitado", || !m.estado().puesto);
    assert_eq!(a.leer(), (Some(0), vec![0]), "aquí nadie lo ha devuelto todavía");
    assert!(m.a_medias());
    assert!(m.devolver(false));
    assert_eq!(a.leer(), (Some(80), vec![60]));
    assert!(!m.a_medias());
}

#[test]
fn el_de_otro_programa_se_ve_puesto_y_se_quita_pidiendoselo() {
    let c = Carpeta::nueva("ajeno");
    let (mut m, mut a) = (mando_de(&c), DeArchivo::con(&c, "80|60"));
    let s = c.sitio();
    std::fs::write(s.aviso(), "2026-12-23T02:49:38").unwrap();
    bajar(&s, &mut a).unwrap();
    assert!(m.estado().puesto);
    assert!(m.poner(true).unwrap().estado.puesto);
    assert_eq!(a.leer(), (Some(0), vec![0]), "encima de otro no se pone nada");
    // Uno que hace caso.
    let atiende = std::thread::spawn({
        let s = c.sitio();
        move || {
            hasta("que se lo pidan", || s.pide_salir().exists());
            subir(&s, &mut DeArchivo::de(&s));
            std::fs::remove_file(s.aviso()).unwrap();
        }
    });
    let h = m.poner(false).unwrap();
    atiende.join().unwrap();
    assert_eq!((h.estado.puesto, h.brillo), (false, Some(true)));
    assert!(c.quedan().is_empty());

    // Uno que no contesta: vuelve el brillo, pero no se dice que las pantallas estén bien.
    std::fs::write(s.aviso(), "2026-12-23T02:49:38").unwrap();
    bajar(&s, &mut a).unwrap();
    m.paciencia = Duration::from_secs(3);
    let e = m.poner(false).unwrap_err();
    assert!(e.contains("puede que las pantallas sigan en negro"), "{e}");
    assert_eq!(a.leer(), (Some(80), vec![60]));
}

// ─── Las ventanas de verdad, donde nadie las ve ─────────────────────────────

/// Corre `f` en un hilo de un escritorio de Windows recién hecho que nunca se enseña.
///
/// Sin teclado de entrada (IME) en ese hilo: un escritorio así no tiene `ctfmon`, Windows
/// monta uno propio dentro del proceso y, al soltarlo, `DestroyWindow` se quedaba esperando
/// para siempre (`MsCtfMonitor!UninitLocalMsCtfMonitor`, visto con la pila el 23-dic-2026;
/// cuatro de cada cuatro tandas en paralelo). En el escritorio de verdad no pasa por ahí.
fn en_escritorio_oculto<T: Send + 'static>(nombre: &str, f: impl FnOnce() -> T + Send + 'static) -> std::thread::JoinHandle<T> {
    use windows_sys::Win32::System::StationsAndDesktops::{CreateDesktopW, SetThreadDesktop};
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::Input::Ime::ImmDisableIME;
    let nombre: Vec<u16> = format!("adeorq-{}-{nombre}\0", std::process::id()).encode_utf16().collect();
    std::thread::spawn(move || {
        const TODO_EL_ACCESO: u32 = 0x1000_0000;
        unsafe {
            ImmDisableIME(GetCurrentThreadId());
            let d = CreateDesktopW(nombre.as_ptr(), std::ptr::null(), std::ptr::null(), 0, TODO_EL_ACCESO, std::ptr::null());
            // Sin escritorio aparte no se sigue: estas ventanas taparían las de verdad.
            assert!(!d.is_null() && SetThreadDesktop(d) != 0, "no hay escritorio aparte");
        }
        f()
    })
}

fn dos_pantallas() -> Vec<(i32, i32, i32, i32)> {
    vec![(0, 0, 640, 360), (640, 0, 1280, 720)]
}

/// Echa el telón de verdad en el escritorio oculto, le manda `mensaje` a su primera ventana
/// y devuelve cuántas tapó y si `al_apagar` había corrido ya al volver del mensaje.
fn con_el_mensaje(nombre: &'static str, mensaje: u32, w: usize) -> (usize, bool, bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{IsWindow, SendMessageW};
    let (dice, oye) = mpsc::channel::<(usize, Vec<isize>)>();
    let apagado = Arc::new(AtomicBool::new(false));
    let visto = apagado.clone();
    let telon = en_escritorio_oculto(nombre, move || {
        let mut t = pantallas::Negras::nuevas(dos_pantallas);
        let n = t.echar().unwrap();
        dice.send((n, t.ventanas().iter().map(|&v| v as isize).collect())).unwrap();
        t.esperar(
            &|| false,
            Box::new(move || {
                std::thread::sleep(Duration::from_millis(100));
                apagado.store(true, Ordering::SeqCst);
            }),
        );
        t.quitar();
    });
    let (n, ventanas) = oye.recv_timeout(Duration::from_secs(10)).unwrap();
    let primera = ventanas[0];
    let al_volver = en_escritorio_oculto(nombre, move || {
        unsafe { SendMessageW(primera as _, mensaje, w, 0) };
        visto.load(Ordering::SeqCst)
    })
    .join()
    .unwrap();
    telon.join().unwrap();
    let siguen = ventanas.iter().any(|&v| unsafe { IsWindow(v as _) } != 0);
    (n, al_volver, siguen)
}

#[test]
fn las_ventanas_negras_tapan_cada_pantalla_y_se_van_con_una_tecla_o_un_clic() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{WM_KEYDOWN, WM_LBUTTONDOWN};
    assert_eq!(con_el_mensaje("tecla", WM_KEYDOWN, 0x20), (2, false, false));
    assert_eq!(con_el_mensaje("clic", WM_LBUTTONDOWN, 1), (2, false, false));
}

#[test]
fn las_ventanas_no_le_contestan_a_windows_hasta_que_el_brillo_ha_vuelto() {
    use windows_sys::Win32::UI::WindowsAndMessaging::WM_ENDSESSION;
    assert_eq!(con_el_mensaje("apagar", WM_ENDSESSION, 1), (2, true, false));
}

#[test]
fn mover_el_raton_no_las_quita_y_el_despertador_si() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SendMessageW, WM_MOUSEMOVE};
    en_escritorio_oculto("raton", || {
        let mut t = pantallas::Negras::nuevas(dos_pantallas);
        assert_eq!(t.echar().unwrap(), 2);
        let (basta, despertar) = (Arc::new(AtomicBool::new(false)), t.despertador());
        for v in t.ventanas() {
            unsafe { SendMessageW(v, WM_MOUSEMOVE, 0, 0) };
        }
        let suelta = basta.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(400));
            suelta.store(true, Ordering::SeqCst);
            despertar();
        });
        let desde = Instant::now();
        t.esperar(&|| basta.load(Ordering::SeqCst), Box::new(|| {}));
        assert!(desde.elapsed() >= Duration::from_millis(390), "el ratón las quitó");
        assert!(desde.elapsed() < Duration::from_millis(1500), "esperó a su reloj de dos segundos");
        t.quitar();
        assert!(t.ventanas().is_empty());
    })
    .join()
    .unwrap();
}
