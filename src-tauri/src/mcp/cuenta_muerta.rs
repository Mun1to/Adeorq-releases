//! Una cuenta que no puede trabajar, vista en la primera pantalla de la
//! terminal que `open_pane` acaba de abrir en ella.
//!
//! El 9-dic-2026 `open_pane` mandó dos veces un encargo a «2da MAIN», que tiene
//! un pago pendiente: la terminal nacía y contestaba «Claude Code can't use your
//! Claude subscription, usually because a payment is past due», y quien la abrió
//! no se enteraba hasta leer su pantalla. Su cuota no se puede leer, así que
//! `get_usage` la contaba al 50 % y, con la principal pasada del tope, la
//! prefería. Ahora `open_pane` mira esa primera pantalla: si sale uno de estos
//! avisos, la cierra, la ventana aparta esa cuenta (`apuntarMuerta` en
//! `lib/relevoCuota.ts`, que `get_usage` enseña) y, si la cuenta la eligió
//! Adeorq, la abre otra vez en la siguiente.

use std::time::{Duration, Instant};

/// Cuánto se mira como mucho: lo que tarda Claude Code en arrancar y contestar
/// al encargo de su línea de arranque, que es cuando sale el aviso.
pub const MIRAR_COMO_MUCHO: Duration = Duration::from_secs(15);
pub const CADA: Duration = Duration::from_millis(500);

/// Cuánto tiene que seguir el «esc to interrupt» en pantalla para dar la cuenta
/// por buena. El aviso de pago es la RESPUESTA de la API (Claude Code lo pinta
/// con su «●», como un mensaje suyo), así que mientras esa petición va y vuelve
/// la terminal ya dice «esc to interrupt»: con el primer vistazo bastando, la
/// vigilancia se cortaba justo antes de que llegara el aviso. Un 401 o un pago
/// pendiente vuelven en uno o dos segundos; una cuenta que vale sigue trabajando.
pub const TRABAJANDO_SEGUIDO: Duration = Duration::from_secs(6);

/// Lo que se decide tras un vistazo a la pantalla.
#[derive(Debug, PartialEq)]
pub enum Veredicto {
    Muerta(&'static str),
    Vale,
    Sigue,
}

/// Quien mira la pantalla de una terminal recién nacida, vistazo a vistazo.
pub struct Vigia {
    /// El encargo con el que nació, en minúsculas: su eco en la pantalla no
    /// cuenta como aviso (un encargo que cita «Invalid API key» no mata la cuenta).
    encargo: String,
    trabaja_desde: Option<Instant>,
}

impl Vigia {
    pub fn new(encargo: &str) -> Self {
        Vigia { encargo: llano(encargo), trabaja_desde: None }
    }

    pub fn mirar(&mut self, filas: &[String], ahora: Instant) -> Veredicto {
        if let Some(porque) = motivo_sin(filas, &self.encargo) {
            return Veredicto::Muerta(porque);
        }
        if !trabajando(filas) {
            self.trabaja_desde = None;
            return Veredicto::Sigue;
        }
        let desde = *self.trabaja_desde.get_or_insert(ahora);
        if ahora.duration_since(desde) >= TRABAJANDO_SEGUIDO {
            Veredicto::Vale
        } else {
            Veredicto::Sigue
        }
    }
}

/// Minúsculas y los espacios juntos en uno: así casan un aviso partido en dos
/// filas y un encargo con saltos de línea.
fn llano(t: &str) -> String {
    t.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Lo que dice Claude Code cuando la cuenta no puede trabajar, en minúsculas,
/// y cómo se le cuenta a quien la abrió.
const AVISOS: [(&str, &str); 8] = [
    ("can't use your claude subscription", "Claude Code no puede usar su suscripción (normalmente, un pago pendiente)"),
    ("payment is past due", "tiene un pago pendiente"),
    ("oauth token has expired", "su sesión ha caducado (hay que volver a iniciar sesión con /login)"),
    ("session has expired", "su sesión ha caducado (hay que volver a iniciar sesión con /login)"),
    // «Login expired · Sign in again to continue» y la pantalla de entrar: así
    // nacieron las del 21 y el 22-dic-2026 en la «2da MAIN», y nadie lo vio.
    ("login expired", "su sesión ha caducado (hay que volver a iniciar sesión con /login)"),
    ("select login method", "no tiene la sesión iniciada (hay que entrar con /login)"),
    ("invalid api key", "su clave no vale (hay que volver a iniciar sesión con /login)"),
    ("please run /login", "pide volver a iniciar sesión (/login)"),
];

/// Por qué no puede trabajar esa cuenta, si su pantalla lo dice. Las filas
/// se juntan antes de buscar: un aviso largo puede venir partido en dos.
pub fn motivo(filas: &[String]) -> Option<&'static str> {
    motivo_sin(filas, "")
}

/// Igual, sin contar los avisos que ya trae el encargo (`encargo`, en `llano`).
fn motivo_sin(filas: &[String], encargo: &str) -> Option<&'static str> {
    let todo = llano(&filas.join(" "));
    AVISOS.iter().find(|(aviso, _)| todo.contains(aviso) && !encargo.contains(aviso)).map(|(_, porque)| *porque)
}

/// Si ya está trabajando en el encargo: entonces la cuenta vale y no hace falta
/// seguir mirando.
pub fn trabajando(filas: &[String]) -> bool {
    filas.iter().any(|f| f.to_lowercase().contains("esc to interrupt"))
}

/// Lo que se le dice a quien pidió la terminal cuando su cuenta no valía.
pub fn parte(panel: u32, cuenta: &str, porque: &str, otra_vez: bool, apartada: bool) -> String {
    if otra_vez {
        format!(
            "La terminal {panel} nació en la cuenta «{cuenta}», que no puede trabajar: {porque}. La he cerrado, he apartado esa cuenta (get_usage lo dice) y la he abierto de nuevo en otra: "
        )
    } else if !apartada {
        format!(
            "La terminal {panel} nació en la cuenta «{cuenta}», que no puede trabajar: {porque}. La he cerrado, pero no he podido apartar esa cuenta, así que abrirla otra vez caería en la misma: arregla la cuenta o pásale a open_pane otra de get_usage en `account`."
        )
    } else {
        format!(
            "La terminal {panel} nació en la cuenta «{cuenta}», que no puede trabajar: {porque}. La he cerrado y he apartado esa cuenta (get_usage lo dice). Ábrela sin `account` para que Adeorq elija otra, o en otra cuenta de get_usage."
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(filas: &[&str]) -> Vec<String> {
        filas.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn ve_el_pago_pendiente_de_la_2da_main() {
        // Lo que pintó la terminal del 9-dic, con su recuadro.
        let pantalla = p(&[
            "╭───────────────────────────────────────╮",
            "│ ✻ Welcome to Claude Code!              │",
            "╰───────────────────────────────────────╯",
            "> Lee el BUZON.md y haz el encargo",
            "  ⎿  Claude Code can't use your Claude subscription, usually because a",
            "     payment is past due. Update your payment details at claude.ai.",
        ]);
        assert!(motivo(&pantalla).unwrap().contains("suscripción"));
        assert!(!trabajando(&pantalla));
    }

    #[test]
    fn ve_un_aviso_partido_en_dos_filas() {
        let pantalla = p(&["  ⎿  Claude Code can't use your Claude", "     subscription, usually because ..."]);
        assert!(motivo(&pantalla).is_some());
    }

    #[test]
    fn ve_la_sesion_caducada() {
        assert!(motivo(&p(&["API Error: 401 OAuth token has expired. Please run /login"])).unwrap().contains("caducado"));
        assert!(motivo(&p(&["Invalid API key · Please run /login"])).is_some());
    }

    #[test]
    fn ve_el_login_expired_del_21_de_diciembre() {
        assert!(motivo(&p(&["Login expired · Sign in again to continue"])).unwrap().contains("caducado"));
        assert!(motivo(&p(&["Select login method:", "❯ 1. Claude account with subscription"])).unwrap().contains("/login"));
        // Citado en el encargo no cuenta.
        let mut v = Vigia::new("arregla lo de «Login expired»");
        assert_eq!(v.mirar(&p(&["> arregla lo de «Login expired»"]), Instant::now()), Veredicto::Sigue);
    }

    #[test]
    fn una_que_trabaja_no_es_muerta() {
        let pantalla = p(&["> haz el encargo", "✻ Pensando… (3s · esc to interrupt)"]);
        assert_eq!(motivo(&pantalla), None);
        assert!(trabajando(&pantalla));
        // Ni una pantalla vacía, que es la de una que aún arranca.
        assert_eq!(motivo(&[]), None);
    }

    #[test]
    fn el_parte_dice_que_hizo() {
        assert!(parte(7, "2da MAIN", "tiene un pago pendiente", true, true).contains("abierto de nuevo en otra"));
        assert!(parte(7, "2da MAIN", "tiene un pago pendiente", false, true).contains("sin `account`"));
        // Sin poder apartarla, no dice que la apartó.
        let sin = parte(7, "2da MAIN", "tiene un pago pendiente", false, false);
        assert!(sin.contains("no he podido apartar") && !sin.contains("he apartado"));
    }

    fn en(t0: Instant, ms: u64) -> Instant {
        t0 + Duration::from_millis(ms)
    }

    #[test]
    fn el_esc_to_interrupt_de_la_peticion_no_basta() {
        // Lo que pasa con «2da MAIN»: la petición sale (spinner) y vuelve con el
        // aviso de pago, pintado con «●» como un mensaje de Claude.
        let t0 = Instant::now();
        let mut v = Vigia::new("Lee el BUZON.md y haz el encargo");
        let pidiendo = p(&["> Lee el BUZON.md y haz el encargo", "✻ Pondering… (1s · esc to interrupt)"]);
        assert_eq!(v.mirar(&pidiendo, en(t0, 0)), Veredicto::Sigue);
        assert_eq!(v.mirar(&pidiendo, en(t0, 500)), Veredicto::Sigue);
        let muerta = p(&[
            "> Lee el BUZON.md y haz el encargo",
            "● Claude Code can't use your Claude subscription, usually because",
            "  a payment is past due · Pay or renew at",
        ]);
        assert!(matches!(v.mirar(&muerta, en(t0, 1000)), Veredicto::Muerta(_)));
    }

    #[test]
    fn una_que_sigue_trabajando_vale() {
        let t0 = Instant::now();
        let mut v = Vigia::new("haz el encargo");
        let trabaja = p(&["> haz el encargo", "✻ Pensando… (esc to interrupt)"]);
        assert_eq!(v.mirar(&trabaja, en(t0, 0)), Veredicto::Sigue);
        assert_eq!(v.mirar(&trabaja, en(t0, 5_000)), Veredicto::Sigue);
        assert_eq!(v.mirar(&trabaja, en(t0, 6_000)), Veredicto::Vale);
        // Y si el spinner se va entre medias, se vuelve a contar desde cero.
        let mut v = Vigia::new("haz el encargo");
        assert_eq!(v.mirar(&trabaja, en(t0, 0)), Veredicto::Sigue);
        assert_eq!(v.mirar(&p(&["❯ "]), en(t0, 3_000)), Veredicto::Sigue);
        assert_eq!(v.mirar(&trabaja, en(t0, 6_500)), Veredicto::Sigue);
    }

    #[test]
    fn el_eco_del_encargo_no_mata_la_cuenta() {
        // Un encargo que cita el aviso se ve en la pantalla como la primera fila.
        let encargo = "Arregla el aviso «Invalid API key · Please run /login»\nen la Cabina";
        let mut v = Vigia::new(encargo);
        let pantalla = p(&["> Arregla el aviso «Invalid API key · Please run /login»", "  en la Cabina"]);
        assert_eq!(v.mirar(&pantalla, Instant::now()), Veredicto::Sigue);
        // Pero otro aviso que el encargo no cita sí cuenta.
        let pantalla = p(&["> Arregla el aviso «Invalid API key · Please run /login»", "● API Error: 401 OAuth token has expired"]);
        assert!(matches!(v.mirar(&pantalla, Instant::now()), Veredicto::Muerta(_)));
    }
}
