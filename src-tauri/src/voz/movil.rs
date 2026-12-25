//! Un dictado que llega del móvil, trozo a trozo.
//!
//! La página manda las muestras MIENTRAS se habla (PCM de 16 kHz, un segundo
//! por petición), no un archivo al final. Así da igual que el iPhone grabe en
//! mp4 y Android en webm, no hace falta ffmpeg, y al soltar el botón ya está
//! casi todo aquí. Se guarda en memoria, nunca en disco, y se suelta al acabar.

use super::motor::{HZ, TOPE_SEGUNDOS};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Bytes de un trozo: caben en base64 en los 64 KB de una petición normal.
pub const TROZO: usize = 40_000;
const TOPE: usize = (TOPE_SEGUNDOS + 2) * HZ * 2;
const A_LA_VEZ: usize = 3;
/// Sin noticias del móvil en este rato (se quedó sin cobertura), se tira.
const VIDA: Duration = Duration::from_secs(3 * 60);

struct Dictado {
    id: String,
    siguiente: u32,
    datos: Vec<u8>,
    visto: Instant,
    /// Ya escrito: por si la respuesta se perdió y el móvil la vuelve a pedir.
    texto: Option<String>,
}

static DICTADOS: Mutex<Vec<Dictado>> = Mutex::new(Vec::new());

fn con<T>(ahora: Instant, f: impl FnOnce(&mut Vec<Dictado>) -> T) -> T {
    let mut d = DICTADOS.lock().unwrap_or_else(|e| e.into_inner());
    d.retain(|d| ahora.saturating_duration_since(d.visto) < VIDA);
    f(&mut d)
}

/// Un trozo más. Repetir el último no hace nada: es el móvil reintentando.
pub fn trozo(id: &str, parte: u32, datos: &[u8], ahora: Instant) -> Result<(), String> {
    if datos.is_empty() || datos.len() > TROZO || datos.len() % 2 != 0 {
        return Err("Ese trozo no tiene forma.".into());
    }
    con(ahora, |todos| {
        if parte == 0 && !todos.iter().any(|d| d.id == id) {
            if todos.len() >= A_LA_VEZ {
                return Err("Hay demasiados dictados a la vez; espera a que acabe uno.".to_string());
            }
            todos.push(Dictado { id: id.into(), siguiente: 0, datos: Vec::new(), visto: ahora, texto: None });
        }
        let Some(d) = todos.iter_mut().find(|d| d.id == id && d.texto.is_none()) else {
            return Err("Ese dictado ya no está: vuelve a grabarlo.".into());
        };
        d.visto = ahora;
        if parte + 1 == d.siguiente {
            return Ok(());
        }
        if parte != d.siguiente {
            return Err("Se ha perdido un trozo del audio: vuelve a grabarlo.".into());
        }
        if d.datos.len() + datos.len() > TOPE {
            return Err("Es demasiado largo: como mucho cinco minutos.".into());
        }
        d.datos.extend_from_slice(datos);
        d.siguiente += 1;
        Ok(())
    })
}

/// Se acabó de hablar: a texto. El audio se suelta al tener el texto; si falla,
/// aguanta unos minutos por si el móvil lo vuelve a pedir.
pub fn fin(id: &str, partes: u32, escribir: impl FnOnce(&[i16]) -> Result<String, String>) -> Result<String, String> {
    let ahora = Instant::now();
    let datos = con(ahora, |todos| {
        let d = todos.iter_mut().find(|d| d.id == id).ok_or("Ese dictado ya no está: vuelve a grabarlo.")?;
        d.visto = ahora;
        if let Some(t) = &d.texto {
            return Ok(Err(t.clone()));
        }
        if d.siguiente != partes {
            return Err("Se ha perdido un trozo del audio: vuelve a grabarlo.".to_string());
        }
        Ok(Ok(super::motor::de_bytes(&d.datos)))
    })?;
    let muestras = match datos {
        Ok(m) => m,
        Err(ya) => return Ok(ya),
    };
    let texto = escribir(&muestras)?;
    con(Instant::now(), |todos| {
        if let Some(d) = todos.iter_mut().find(|d| d.id == id) {
            d.datos = Vec::new();
            d.texto = Some(texto.clone());
        }
    });
    Ok(texto)
}

pub fn cancelar(id: &str) {
    con(Instant::now(), |todos| todos.retain(|d| d.id != id));
}

/// La lista es de todo el proceso: las pruebas que la tocan van de una en una.
#[cfg(test)]
pub static DE_UNA_EN_UNA: Mutex<()> = Mutex::new(());

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn los_trozos_se_juntan_en_orden_y_se_sueltan_al_acabar() {
        let _sola = DE_UNA_EN_UNA.lock().unwrap_or_else(|e| e.into_inner());
        let t = Instant::now();
        let par = |a: i16| a.to_le_bytes().repeat(100);
        assert!(trozo("a1", 1, &par(1), t).is_err(), "sin empezar");
        trozo("a1", 0, &par(1), t).unwrap();
        trozo("a1", 1, &par(2), t).unwrap();
        trozo("a1", 1, &par(2), t).unwrap(); // repetido
        assert!(trozo("a1", 3, &par(4), t).is_err(), "falta el 2");
        assert!(fin("a1", 3, |_| Ok("no".into())).is_err(), "el móvil dice que mandó más");
        assert!(fin("a1", 2, |_| Err("se cayó".into())).is_err());
        let dicho = fin("a1", 2, |m| {
            assert_eq!(m.len(), 200);
            assert_eq!((m[0], m[199]), (1, 2));
            Ok("hola".into())
        });
        assert_eq!(dicho.unwrap(), "hola");
        // Pedido otra vez, el mismo texto sin volver a transcribir, y el audio ya no está.
        assert_eq!(fin("a1", 2, |_| panic!("no se repite")).unwrap(), "hola");
        assert!(con(t, |d| d.iter().find(|d| d.id == "a1").unwrap().datos.is_empty()));
        cancelar("a1");
        assert!(fin("a1", 2, |_| Ok("no".into())).is_err());
        // Tope de tamaño del trozo y de duración, y lo abandonado se tira solo.
        assert!(trozo("a2", 0, &vec![0; TROZO + 2], t).is_err());
        assert!(trozo("a2", 0, &[1], t).is_err());
        let mut n = 0;
        while trozo("a2", n, &vec![1; TROZO], t).is_ok() {
            n += 1;
        }
        assert_eq!(n as usize, TOPE / TROZO);
        let luego = t + VIDA + Duration::from_secs(1);
        assert_eq!(con(luego, |d| d.len()), 0);
    }
}
