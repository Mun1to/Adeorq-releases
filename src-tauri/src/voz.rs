// Hablarle a Adeorq.
//
// Un toque y hablas, otro y lo dicho aparece escrito. Codex y Claude Code
// transcriben con Wispr, que es de pago y de nube; aquí se hace en esta máquina
// y no se le cuenta a nadie lo que dices en tu propio despacho.
//
// Cada parte, en su archivo: `micro` graba en el PC, `movil` junta lo que llega
// del teléfono, `motor` elige con qué se pasa a texto, `oido` es el modelo de
// VoCript, `texto` lo limpia y `bajar` trae uno si se pide. El porqué de cada
// decisión y los números, en `docs/contexto/voz.md`.

mod bajar;
#[cfg(windows)]
mod micro;
mod motor;
pub mod movil;
#[cfg(windows)]
mod oido;
mod texto;

use std::sync::atomic::{AtomicU64, Ordering};
use tauri::Emitter;

#[cfg(windows)]
pub use oido::principal;

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Microfono {
    pub id: String,
    pub nombre: String,
    pub predeterminado: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MicrofonoEnUso {
    pub nombre: String,
    pub aviso: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Estado {
    /// Se puede dictar ahora mismo.
    pub lista: bool,
    /// Con qué: `vocript`, `parakeet`, `whisper` o nada.
    pub modelo: &'static str,
    /// Lo que pesaría bajar el bueno, en bytes; 0 si ya lo hay.
    pub falta: u64,
    /// Lo bajado y el total, mientras baja.
    pub bajando: Option<(u64, u64)>,
    /// Por qué falló la última bajada.
    pub fallo: Option<String>,
    /// Aquí el micrófono lo abre Adeorq (Windows) o la ventana (los demás).
    pub nativo: bool,
}

pub fn estado() -> Estado {
    let modelo = motor::los_que_hay().first().map_or("", motor::Motor::nombre);
    Estado {
        lista: !modelo.is_empty(),
        modelo,
        falta: if matches!(modelo, "" | "whisper") { bajar::falta() } else { 0 },
        bajando: bajar::como_va(),
        fallo: bajar::fallo(),
        nativo: cfg!(windows),
    }
}

/// Alguien ha empezado a hablar: el modelo se va cargando mientras.
pub fn despertar() {
    motor::despertar();
}

/// Para el móvil: las muestras a texto, sin nadie que cancele.
pub fn a_texto(muestras: &[i16], idioma: &str) -> Result<String, String> {
    motor::transcribir(muestras, idioma, &|| true)
}

/// Se baja en segundo plano y se cuenta por el evento `voz-bajada`.
pub fn bajar_de_fondo(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = bajar::bajar(|| {
            let _ = app.emit("voz-bajada", ());
        })
        .await;
        let _ = app.emit("voz-bajada", ());
    });
}

#[tauri::command(async)]
pub fn voz_estado() -> Estado {
    estado()
}

#[tauri::command(async)]
pub fn voz_bajar(app: tauri::AppHandle) {
    bajar_de_fondo(&app);
}

#[tauri::command(async)]
pub fn voz_bajar_parar() {
    bajar::parar();
}

/// Borra lo que bajó Adeorq. Lo de VoCript no es suyo y no lo toca.
#[tauri::command(async)]
pub fn voz_borrar() -> Result<Estado, String> {
    bajar::borrar()?;
    Ok(estado())
}

/// Cada dictado del PC lleva su número: cancelar lo cambia, y el que estuviera
/// transcribiendo se da por aludido.
static DICTADO: AtomicU64 = AtomicU64::new(0);

#[tauri::command(async)]
pub fn microfonos_disponibles() -> Result<Vec<Microfono>, String> {
    #[cfg(windows)]
    {
        return micro::listar();
    }
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command(async)]
pub fn micro_preparar(microfono: Option<String>) {
    #[cfg(windows)]
    micro::preparar(microfono);
    #[cfg(not(windows))]
    let _ = microfono;
}

#[tauri::command(async)]
pub fn micro_empezar(
    pulso: tauri::ipc::Channel<serde_json::Value>,
    microfono: Option<String>,
) -> Result<MicrofonoEnUso, String> {
    // Antes de abrir nada: al revés, hablas diez segundos para que al soltar te
    // diga que no hay con qué transcribirlo.
    if motor::los_que_hay().is_empty() {
        return Err(motor::FALTA.into());
    }
    #[cfg(windows)]
    {
        let microfono = micro::empezar(Box::new(move |p| {
            oido::tocar();
            let _ = pulso.send(serde_json::json!(p));
        }), microfono)?;
        // Después del micrófono, que es lo que no puede esperar.
        despertar();
        Ok(microfono)
    }
    #[cfg(not(windows))]
    {
        let _ = (pulso, microfono);
        Err("aquí el micrófono lo abre la ventana".into())
    }
}

/// Se acabó de hablar: a texto.
#[tauri::command(async)]
pub fn micro_parar(idioma: String) -> Result<String, String> {
    #[cfg(windows)]
    {
        let mio = DICTADO.load(Ordering::SeqCst);
        let muestras = micro::parar()?;
        motor::transcribir(&muestras, &idioma, &|| DICTADO.load(Ordering::SeqCst) == mio)
    }
    #[cfg(not(windows))]
    {
        let _ = idioma;
        Err("aquí el micrófono lo abre la ventana".into())
    }
}

#[tauri::command(async)]
pub fn micro_cancelar() {
    DICTADO.fetch_add(1, Ordering::SeqCst);
    #[cfg(windows)]
    micro::cancelar();
}

/// Transcribe un WAV de 16 kHz mono que grabó la ventana (Mac y Linux).
#[tauri::command(async)]
pub fn transcribir(wav: Vec<u8>, idioma: String) -> Result<String, String> {
    let mio = DICTADO.load(Ordering::SeqCst);
    motor::transcribir(&motor::de_wav(&wav)?, &idioma, &|| DICTADO.load(Ordering::SeqCst) == mio)
}
