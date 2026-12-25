//! Las pantallas de verdad para el modo dormir (`dormir.rs`): las ventanas negras, el brillo
//! de cada monitor (por su cable, con `dxva2`) y el de la pantalla de un portátil (por WMI).
//!
//! Corre solo en el proceso `adeorq --dormir`, nunca en el de la app.

use std::cell::{Cell, RefCell};

use windows_sys::Win32::Devices::Display::{
    DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR, GetPhysicalMonitorsFromHMONITOR,
    SetMonitorBrightness, PHYSICAL_MONITOR,
};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetStockObject, BLACK_BRUSH, HDC, HMONITOR};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows_sys::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

use super::{Aparatos, Nivel, Telon};

/// Cada cuánto se vuelven a poner encima de lo que se haya abierto, se mira si han enchufado
/// otra pantalla y si alguien pide salir.
const CADA_MS: u32 = 2000;

type Rect = (i32, i32, i32, i32);

/// Antes de medir nada: sin esto, en una pantalla al 125 % Windows da medidas encogidas y la
/// ventana negra dejaría una franja encendida.
pub(super) fn preparar() {
    unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
}

fn cada_monitor() -> Vec<(HMONITOR, Rect)> {
    unsafe extern "system" fn uno(m: HMONITOR, _: HDC, r: *mut RECT, lista: LPARAM) -> i32 {
        let lista = &mut *(lista as *mut Vec<(HMONITOR, Rect)>);
        let r = &*r;
        lista.push((m, (r.left, r.top, r.right, r.bottom)));
        1
    }
    let mut v: Vec<(HMONITOR, Rect)> = Vec::new();
    unsafe { EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(uno), &mut v as *mut _ as LPARAM) };
    v
}

pub(super) fn rectangulos() -> Vec<Rect> {
    cada_monitor().into_iter().map(|(_, r)| r).collect()
}

// ─── Las ventanas negras ────────────────────────────────────────────────────

thread_local! {
    /// Que ya no hacen falta: una tecla, un clic o que alguien las cierra.
    static FUERA: Cell<bool> = const { Cell::new(false) };
    static AL_APAGAR: RefCell<Option<Box<dyn Fn()>>> = const { RefCell::new(None) };
}

unsafe extern "system" fn mensaje(v: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match m {
        // Mover el ratón no cuenta: un golpe a la mesa no puede encender tres pantallas.
        WM_KEYDOWN | WM_SYSKEYDOWN | WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_XBUTTONDOWN | WM_CLOSE => {
            FUERA.with(|f| f.set(true));
            0
        }
        WM_SETCURSOR => {
            SetCursor(std::ptr::null_mut());
            1
        }
        WM_ENDSESSION if w != 0 => {
            // En cuanto se le contesta, Windows puede cerrar el proceso: antes, el brillo.
            AL_APAGAR.with(|a| {
                if let Some(f) = a.borrow().as_ref() {
                    f();
                }
            });
            FUERA.with(|f| f.set(true));
            0
        }
        _ => DefWindowProcW(v, m, w, l),
    }
}

pub(super) struct Negras {
    donde: fn() -> Vec<Rect>,
    puestas: Vec<HWND>,
    rects: Vec<Rect>,
}

impl Negras {
    pub(super) fn nuevas(donde: fn() -> Vec<Rect>) -> Negras {
        Negras { donde, puestas: Vec::new(), rects: Vec::new() }
    }

    #[cfg(test)]
    pub(super) fn ventanas(&self) -> Vec<HWND> {
        self.puestas.clone()
    }

    fn tapar(&mut self) {
        let clase: Vec<u16> = "AdeorqModoDormir\0".encode_utf16().collect();
        self.rects = (self.donde)();
        unsafe {
            let modulo = GetModuleHandleW(std::ptr::null());
            let c = WNDCLASSW {
                lpfnWndProc: Some(mensaje),
                hInstance: modulo,
                hbrBackground: GetStockObject(BLACK_BRUSH),
                lpszClassName: clase.as_ptr(),
                ..std::mem::zeroed()
            };
            // La segunda vez dice que ya existe, y vale.
            RegisterClassW(&c);
            for &(x, y, der, abajo) in &self.rects {
                let v = CreateWindowExW(
                    WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                    clase.as_ptr(),
                    clase.as_ptr(),
                    WS_POPUP,
                    x,
                    y,
                    der - x,
                    abajo - y,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    modulo,
                    std::ptr::null(),
                );
                if !v.is_null() {
                    ShowWindow(v, SW_SHOWNOACTIVATE);
                    self.puestas.push(v);
                }
            }
        }
    }

    /// El foco, para que valga cualquier tecla. Windows no se lo da a un programa que no
    /// estaba delante, salvo que comparta la entrada con el que sí.
    fn al_frente(&self) {
        let Some(&v) = self.puestas.first() else { return };
        unsafe {
            if SetForegroundWindow(v) != 0 && GetForegroundWindow() == v {
                return;
            }
            let (yo, otro) = (GetCurrentThreadId(), GetWindowThreadProcessId(GetForegroundWindow(), std::ptr::null_mut()));
            if otro != 0 && otro != yo && AttachThreadInput(yo, otro, 1) != 0 {
                SetForegroundWindow(v);
                AttachThreadInput(yo, otro, 0);
            }
        }
    }

    fn encima(&mut self) {
        if (self.donde)() != self.rects {
            // Han enchufado o quitado una pantalla.
            self.destapar();
            self.tapar();
            return;
        }
        for &v in &self.puestas {
            unsafe { SetWindowPos(v, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) };
        }
    }

    fn destapar(&mut self) {
        for v in self.puestas.drain(..) {
            unsafe { DestroyWindow(v) };
        }
    }

    /// Las que están de verdad: a la vista, por encima de todo y del tamaño de su pantalla.
    fn tapadas(&self) -> usize {
        self.puestas
            .iter()
            .zip(&self.rects)
            .filter(|(&v, r)| unsafe {
                let mut m: RECT = std::mem::zeroed();
                IsWindowVisible(v) != 0
                    && GetWindowLongW(v, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST != 0
                    && GetWindowRect(v, &mut m) != 0
                    && (m.left, m.top, m.right, m.bottom) == **r
            })
            .count()
    }
}

impl Telon for Negras {
    fn echar(&mut self) -> Result<usize, String> {
        FUERA.with(|f| f.set(false));
        // El equipo no se duerme mientras esté puesto, aunque Adeorq se cierre.
        unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
        self.tapar();
        self.al_frente();
        let n = self.tapadas();
        if n < self.rects.len() || n == 0 {
            return Err(format!("{n} de {} pantallas tapadas", self.rects.len()));
        }
        Ok(n)
    }

    fn despertador(&self) -> Box<dyn Fn() + Send> {
        let hilo = unsafe { GetCurrentThreadId() };
        Box::new(move || {
            unsafe { PostThreadMessageW(hilo, WM_NULL, 0, 0) };
        })
    }

    fn esperar(&mut self, basta: &dyn Fn() -> bool, al_apagar: Box<dyn Fn()>) {
        AL_APAGAR.with(|a| *a.borrow_mut() = Some(al_apagar));
        let mut m: MSG = unsafe { std::mem::zeroed() };
        let reloj = unsafe { SetTimer(std::ptr::null_mut(), 0, CADA_MS, None) };
        while !FUERA.with(Cell::get) && !basta() {
            let r = unsafe { GetMessageW(&mut m, std::ptr::null_mut(), 0, 0) };
            if r == 0 || r == -1 {
                break;
            }
            if m.message == WM_TIMER && m.hwnd.is_null() {
                self.encima();
            } else {
                unsafe { DispatchMessageW(&m) };
            }
        }
        unsafe { KillTimer(std::ptr::null_mut(), reloj) };
        AL_APAGAR.with(|a| *a.borrow_mut() = None);
    }

    fn quitar(&mut self) {
        self.destapar();
        unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
    }
}

// ─── El brillo ──────────────────────────────────────────────────────────────

/// El brillo de verdad. Nace y vive en un solo hilo.
pub(super) struct Brillos {
    monitores: Vec<PHYSICAL_MONITOR>,
    portatil: Option<portatil::Pantalla>,
}

impl Brillos {
    pub(super) fn nuevos() -> Brillos {
        Brillos { monitores: Vec::new(), portatil: portatil::Pantalla::abrir().ok() }
    }

    fn soltar(&mut self) {
        for m in self.monitores.drain(..) {
            unsafe { DestroyPhysicalMonitors(1, &m) };
        }
    }
}

impl Drop for Brillos {
    fn drop(&mut self) {
        self.soltar();
    }
}

impl Aparatos for Brillos {
    fn monitores(&mut self) -> Vec<Nivel> {
        self.soltar();
        let mut niveles = Vec::new();
        for (m, _) in cada_monitor() {
            let mut n = 0;
            if unsafe { GetNumberOfPhysicalMonitorsFromHMONITOR(m, &mut n) } == 0 || n == 0 {
                continue;
            }
            let mut v: Vec<PHYSICAL_MONITOR> = vec![unsafe { std::mem::zeroed() }; n as usize];
            if unsafe { GetPhysicalMonitorsFromHMONITOR(m, n, v.as_mut_ptr()) } == 0 {
                continue;
            }
            for f in v {
                let (mut minimo, mut ahora, mut maximo) = (0, 0, 0);
                if unsafe { GetMonitorBrightness(f.hPhysicalMonitor, &mut minimo, &mut ahora, &mut maximo) } != 0 {
                    niveles.push(Nivel { ahora, minimo });
                    self.monitores.push(f);
                } else {
                    unsafe { DestroyPhysicalMonitors(1, &f) };
                }
            }
        }
        niveles
    }

    fn poner_monitor(&mut self, i: usize, valor: u32) -> bool {
        self.monitores.get(i).is_some_and(|m| unsafe { SetMonitorBrightness(m.hPhysicalMonitor, valor) } != 0)
    }

    fn portatil(&mut self) -> Option<u32> {
        self.portatil.as_ref()?.leer().ok()
    }

    fn poner_portatil(&mut self, valor: u32) -> bool {
        self.portatil.as_ref().is_some_and(|p| p.poner(valor.min(100) as u8).is_ok())
    }
}

/// La pantalla de un portátil no habla por el cable de los monitores: su brillo lo lleva
/// Windows, y se pide por WMI (`WmiMonitorBrightness` y `WmiMonitorBrightnessMethods`).
mod portatil {
    use windows::core::{w, Error, Result, BSTR, PCWSTR};
    use windows::Win32::Foundation::E_FAIL;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoSetProxyBlanket, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, EOAC_NONE,
        RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE,
    };
    use windows::Win32::System::Variant::VARIANT;
    use windows::Win32::System::Wmi::{
        IWbemClassObject, IWbemLocator, IWbemServices, WbemLocator, WBEM_FLAG_FORWARD_ONLY, WBEM_FLAG_RETURN_IMMEDIATELY,
        WBEM_FLAG_RETURN_WBEM_COMPLETE,
    };

    /// `RPC_C_AUTHN_WINNT` y `RPC_C_AUTHZ_NONE`, que el crate esconde tras otra función.
    const WINNT: u32 = 10;
    const SIN_AUTORIZACION: u32 = 0;
    /// Lo que se espera a que conteste la consulta.
    const PLAZO_MS: i32 = 5000;

    pub(super) struct Pantalla(IWbemServices);

    impl Pantalla {
        pub(super) fn abrir() -> Result<Pantalla> {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let l: IWbemLocator = CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER)?;
                let nada = BSTR::new();
                let s = l.ConnectServer(&BSTR::from("root\\WMI"), &nada, &nada, &nada, 0, &nada, None)?;
                CoSetProxyBlanket(
                    &s,
                    WINNT,
                    SIN_AUTORIZACION,
                    PCWSTR::null(),
                    RPC_C_AUTHN_LEVEL_CALL,
                    RPC_C_IMP_LEVEL_IMPERSONATE,
                    None,
                    EOAC_NONE,
                )?;
                Ok(Pantalla(s))
            }
        }

        fn primera(&self, clase: &str) -> Result<IWbemClassObject> {
            unsafe {
                let todas = self.0.ExecQuery(
                    &BSTR::from("WQL"),
                    &BSTR::from(format!("SELECT * FROM {clase}")),
                    WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                    None,
                )?;
                let (mut una, mut cuantas) = ([None], 0);
                todas.Next(PLAZO_MS, &mut una, &mut cuantas).ok()?;
                let [una] = una;
                una.ok_or_else(|| Error::from(E_FAIL))
            }
        }

        fn campo(o: &IWbemClassObject, nombre: PCWSTR) -> Result<VARIANT> {
            let mut v = VARIANT::default();
            unsafe { o.Get(nombre, 0, &mut v, None, None)? };
            Ok(v)
        }

        pub(super) fn leer(&self) -> Result<u32> {
            u32::try_from(&Self::campo(&self.primera("WmiMonitorBrightness")?, w!("CurrentBrightness"))?)
        }

        /// La plantilla de los datos de `WmiSetBrightness`, ya rellena.
        fn datos(&self, valor: u8) -> Result<IWbemClassObject> {
            unsafe {
                let mut clase = None;
                let nombre = BSTR::from("WmiMonitorBrightnessMethods");
                self.0.GetObject(&nombre, WBEM_FLAG_RETURN_WBEM_COMPLETE, None, Some(&mut clase), None)?;
                let (mut entra, mut sale) = (None, None);
                clase.ok_or_else(|| Error::from(E_FAIL))?.GetMethod(w!("WmiSetBrightness"), 0, &mut entra, &mut sale)?;
                let d = entra.ok_or_else(|| Error::from(E_FAIL))?.SpawnInstance(0)?;
                d.Put(w!("Timeout"), 0, &VARIANT::from(1i32), 0)?;
                d.Put(w!("Brightness"), 0, &VARIANT::from(valor), 0)?;
                Ok(d)
            }
        }

        pub(super) fn poner(&self, valor: u8) -> Result<()> {
            let donde = BSTR::try_from(&Self::campo(&self.primera("WmiMonitorBrightnessMethods")?, w!("__PATH"))?)?;
            let datos = self.datos(valor)?;
            unsafe {
                self.0.ExecMethod(&donde, &BSTR::from("WmiSetBrightness"), WBEM_FLAG_RETURN_WBEM_COMPLETE, None, &datos, None, None)
            }
        }
    }

    /// Solo lee: que esta máquina conteste (o diga que no tiene pantalla propia) y que la
    /// orden de cambiar el brillo se deje preparar. No cambia nada.
    #[cfg(test)]
    #[test]
    fn el_brillo_del_portatil_se_lee_y_su_orden_se_prepara() {
        let p = Pantalla::abrir().expect("WMI no contesta");
        match p.leer() {
            Ok(n) => {
                assert!(n <= 100, "{n}");
                let d = p.datos(37).unwrap();
                assert_eq!(u32::try_from(&Pantalla::campo(&d, w!("Brightness")).unwrap()).unwrap(), 37);
                assert_eq!(u32::try_from(&Pantalla::campo(&d, w!("Timeout")).unwrap()).unwrap(), 1);
                println!("la pantalla del portátil está al {n} %");
            }
            Err(e) => println!("este equipo no tiene pantalla de portátil: {e}"),
        }
    }
}

// ─── El seguro ──────────────────────────────────────────────────────────────

/// Que Windows devuelva el brillo la próxima vez que se entre (`RunOnce`, que se borra solo
/// al usarse). Es para un corte de luz: ahí no hay proceso que quede para devolverlo.
pub(super) fn al_entrar(si: bool) {
    use windows_sys::Win32::System::Registry::{RegDeleteKeyValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};
    let ancho = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let clave = ancho("Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce");
    let nombre = ancho("AdeorqModoDormir");
    unsafe {
        if !si {
            RegDeleteKeyValueW(HKEY_CURRENT_USER, clave.as_ptr(), nombre.as_ptr());
        } else if let Ok(exe) = std::env::current_exe() {
            let orden = ancho(&format!("\"{}\" --dormir-restaurar", exe.display()));
            RegSetKeyValueW(HKEY_CURRENT_USER, clave.as_ptr(), nombre.as_ptr(), REG_SZ, orden.as_ptr().cast(), (orden.len() * 2) as u32);
        }
    }
}
