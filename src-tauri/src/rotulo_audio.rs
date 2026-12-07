//! El nombre y el icono de Adeorq en el mezclador de volumen de Windows.
//!
//! Lo que suena en Adeorq (el aviso de fin de turno, la voz, un vídeo en el
//! navegador) no lo reproduce `adeorq.exe`: lo reproduce el proceso de audio
//! del WebView2, un `msedgewebview2.exe` nieto de la app. El mezclador rotula
//! cada sesión de audio con el nombre y el icono que la sesión declara y, si no
//! declara nada, con los del ejecutable que la abrió: salía el cuadrado azul
//! del WebView2 en vez del logo (Munir, 2026-12-07, con la captura del
//! mezclador: «¿por qué no aparece el logo de adeorq?»).
//!
//! WebView2 no tiene una opción para eso, pero cualquier proceso del usuario
//! puede rotular una sesión ajena (`SetDisplayName` y `SetIconPath`), y el
//! rótulo se queda en la sesión aunque quien lo puso termine: medido con un
//! PowerShell que lo puso y salió. Así que un hilo mira cada poco las sesiones
//! de audio de todos los altavoces y rotula las de los descendientes de la app.
//! La pasada normal son unas pocas llamadas COM; la foto de procesos solo se
//! saca cuando hay una sesión de un `msedgewebview2.exe` sin rotular, y eso
//! incluye la de otra app con WebView2 (Teams, el Outlook nuevo), que nunca se
//! rotula: entonces es una foto cada diez segundos, unos milisegundos.

use std::collections::HashMap;
use std::time::Duration;
use windows::core::{Interface, HSTRING, PWSTR};
use windows::Win32::Media::Audio::{
    eRender, IAudioSessionControl2, IAudioSessionManager2,
    IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED,
};

const NOMBRE: &str = "Adeorq";
/// Cada cuánto se mira. El proceso de audio del WebView2 nace con el primer
/// sonido y su sesión sale en el mezclador en ese momento: diez segundos es lo
/// que tarda, como mucho, en llevar el logo.
const CADA: Duration = Duration::from_secs(10);

/// Arranca el hilo que rotula. Una vez, en el `setup` de la app.
pub fn vigilar() {
    let Ok(exe) = std::env::current_exe() else { return };
    // `ruta,0`: el primer icono del ejecutable, que es el de la app.
    let icono = format!("{},0", exe.display());
    let raiz = std::process::id();
    let _ = std::thread::Builder::new().name("rotulo-audio".into()).spawn(move || {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        loop {
            rotular(&icono, raiz);
            std::thread::sleep(CADA);
        }
    });
}

/// Una pasada: rotula las sesiones de audio de los descendientes de `raiz` que
/// aún no llevan el nombre.
fn rotular(icono: &str, raiz: u32) {
    let mut padres: Option<HashMap<u32, u32>> = None;
    unsafe {
        let Ok(enumerador) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) else {
            return;
        };
        let Ok(altavoces) = enumerador.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) else {
            return;
        };
        for d in 0..altavoces.GetCount().unwrap_or(0) {
            let Ok(altavoz) = altavoces.Item(d) else { continue };
            let Ok(gestor) = altavoz.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { continue };
            let Ok(sesiones) = gestor.GetSessionEnumerator() else { continue };
            for i in 0..sesiones.GetCount().unwrap_or(0) {
                let Ok(sesion) = sesiones.GetSession(i) else { continue };
                if leer(sesion.GetDisplayName()) == NOMBRE {
                    continue;
                }
                let Ok(sesion2) = sesion.cast::<IAudioSessionControl2>() else { continue };
                // El identificador lleva la ruta del ejecutable: así se descartan
                // las sesiones de otras apps sin abrir sus procesos.
                let id = leer(sesion2.GetSessionIdentifier()).to_ascii_lowercase();
                if !id.contains("msedgewebview2.exe") && !id.contains("adeorq") {
                    continue;
                }
                let Ok(pid) = sesion2.GetProcessId() else { continue };
                let padres = padres.get_or_insert_with(|| {
                    crate::pulso::foto_procesos().into_iter().map(|(p, m, _)| (p, m)).collect()
                });
                if desciende_de(pid, raiz, padres) {
                    let _ = sesion.SetDisplayName(&HSTRING::from(NOMBRE), std::ptr::null());
                    let _ = sesion.SetIconPath(&HSTRING::from(icono), std::ptr::null());
                }
            }
        }
    }
}

/// El texto de una cadena que Windows reserva para quien la pide, y la libera.
unsafe fn leer(r: windows::core::Result<PWSTR>) -> String {
    let Ok(p) = r else { return String::new() };
    if p.is_null() {
        return String::new();
    }
    let s = p.to_string().unwrap_or_default();
    CoTaskMemFree(Some(p.0 as *const _));
    s
}

/// Si `pid` es `raiz` o cuelga de ella. Con tope de pasos: un pid reciclado
/// puede cerrar un ciclo en la foto (el padre muerto y su número reusado).
fn desciende_de(pid: u32, raiz: u32, padres: &HashMap<u32, u32>) -> bool {
    let mut p = pid;
    for _ in 0..32 {
        if p == raiz {
            return true;
        }
        match padres.get(&p) {
            Some(&m) if m != 0 && m != p => p = m,
            _ => return false,
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::desciende_de;
    use std::collections::HashMap;

    #[test]
    fn el_audio_del_webview2_es_de_la_app_y_el_de_otra_no() {
        // adeorq (10) <- navegador del WebView2 (20) <- su proceso de audio (30);
        // otra app (40) <- su WebView2 (50) <- su audio (60).
        let padres = HashMap::from([(20, 10), (30, 20), (50, 40), (60, 50), (10, 1)]);
        assert!(desciende_de(30, 10, &padres));
        assert!(desciende_de(10, 10, &padres));
        assert!(!desciende_de(60, 10, &padres));
        // Un ciclo por un pid reciclado no cuelga la pasada.
        let ciclo = HashMap::from([(7, 8), (8, 7)]);
        assert!(!desciende_de(7, 10, &ciclo));
    }
}
