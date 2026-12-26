//! Dónde trabaja un modelo gratis: en una copia recién bajada de GitHub, sin claves.
//!
//! Por un modelo gratis no pasa nunca código privado (Munir, 24-dic-2026), y eso no
//! puede depender de que alguien se acuerde. Que el repositorio sea público no basta:
//! ese día, los nueve de su equipo tenían en la carpeta de siempre entre 9 y 59 cosas
//! sin publicar (`AGENTS.md`, `BUZON.md`, `.claude`…), y un agente las lee igual que
//! el código.
//!
//! Así que no se mira qué hay en la carpeta: se baja otra vez, sin ninguna credencial.
//! Si GitHub no la da, no era pública; si la da, dentro solo está lo publicado. La
//! decisión de mandar algo aquí es de la ventana (`lib/ahorro.ts`).
//!
//! Y toda terminal que nazca dentro de una copia nace con OpenCode cerrado (`cerrar`,
//! desde `pty_spawn`), la abra quien la abra: al reanimarla, al partirla en dos o al
//! volver tras un reinicio, el entorno que le pusiera la ventana ya no está.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime};

use crate::SinVentana;
use serde::Serialize;

/// Lo que duran las copias: quien abrió la terminal ya se ha traído el cambio.
const CADUCA: Duration = Duration::from_secs(14 * 24 * 3600);
/// Con lo que se cierra OpenCode está medido en la 1.x; la 2 cambia los nombres de
/// sus ajustes, y unos que no entienda la dejarían abierta.
const VERSION_MEDIDA: &str = "1.";

/// Los modelos gratis que se pueden usar: los que dicen por escrito que no guardan lo
/// que se les manda ni entrenan con ello (https://opencode.ai/docs/zen/#privacy, leído el
/// 2026-12-24). Los demás gratis de OpenCode sí lo hacen, empezando por el que trae
/// puesto. Añadir uno pide leer esa página otra vez. Nace el primero: DeepSeek es más
/// rápido, pero falló un arreglo y sus propias pruebas no lo vieron.
const MODELOS: [(&str, &str); 2] = [("hy4-flash-free", "Hy4.1 flash"), ("deepseek-v4.1-flash-free", "DeepSeek V4.1 Flash")];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Copia {
    /// La carpeta de la copia.
    dir: String,
    /// `dueño/repo`, para decirlo.
    repo: String,
    /// El modelo que trabaja en ella, para decirlo.
    modelo: &'static str,
}

/// Si esa carpeta está dentro de una copia de las de aquí.
pub fn es_copia(cwd: &str) -> bool {
    raiz().is_ok_and(|r| dentro_de(&r, Path::new(cwd)))
}

fn dentro_de(raiz: &Path, cwd: &Path) -> bool {
    // Como la escriban: otra caja, barras del revés, un nombre corto de Windows o un `..`.
    let llana = |p: &Path| p.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase() + "\\";
    let real = |p: &Path| std::fs::canonicalize(p).ok().map(|p| llana(&p));
    llana(cwd).starts_with(&llana(raiz)) || matches!((real(cwd), real(raiz)), (Some(c), Some(r)) if c.starts_with(&r))
}

/// El entorno de una terminal que nace en `cwd`: en una copia, con OpenCode cerrado.
pub fn cerrar(cwd: &str, env: Option<HashMap<String, String>>) -> Option<HashMap<String, String>> {
    if !es_copia(cwd) {
        return env;
    }
    let mut env = env.unwrap_or_default();
    env.extend(entorno(cwd));
    Some(env)
}

/// OpenCode cerrado. Medido el 2026-12-24 con un servidor falso que apuntaba lo que
/// mandaba (la 1.18.21): de fábrica le daba al modelo las 23 herramientas de Adeorq (la
/// memoria, la agenda, las otras terminales), las skills de Claude y el `AGENTS.md`;
/// así, solo sus archivos y `entregar`.
///
/// Los permisos son una lista de lo que sí, y nada de ejecutar: con `node --test` abierto
/// podía escribir una prueba que leyera cualquier carpeta del equipo (revisión del mismo
/// día). Así tampoco le llega otro MCP que la persona tenga puesto en OpenCode.
///
/// `enabled_providers` además deja fuera las claves que hubiera en el entorno, que
/// gastarían dinero, y `whitelist`, los gratis que sí entrenan. `PWD` es lo que decide
/// dónde trabaja: OpenCode le hace caso antes que a la carpeta en la que nace. Sin
/// ponerla, una prueba lanzada desde la consola de un proyecto privado trabajó en él y
/// no en la copia, y mandó trozos suyos al modelo (24-dic-2026).
fn entorno(cwd: &str) -> [(String, String); 7] {
    let modelo = format!("opencode/{}", MODELOS[0].0);
    // El orden cuenta: en OpenCode manda la última regla que casa.
    let ajustes = format!(
        r#"{{"model":"{modelo}","small_model":"{modelo}","enabled_providers":["opencode"],"provider":{{"opencode":{{"whitelist":["{}","{}"]}}}},"share":"disabled","autoupdate":false,"permission":{{"*":"deny","read":"allow","grep":"allow","glob":"allow","edit":"allow","todowrite":"allow","adeorq_entregar":"allow","external_directory":"deny"}}}}"#,
        MODELOS[0].0, MODELOS[1].0
    );
    [
        ("PWD".into(), cwd.into()),
        ("OPENCODE_DISABLE_CLAUDE_CODE".into(), "1".into()),
        ("OPENCODE_DISABLE_PROJECT_CONFIG".into(), "1".into()),
        // Lo que heredara de otra configuración, vacío: es como si no estuviera.
        ("OPENCODE_CONFIG".into(), String::new()),
        ("OPENCODE_CONFIG_DIR".into(), String::new()),
        ("OPENCODE_PERMISSION".into(), String::new()),
        ("OPENCODE_CONFIG_CONTENT".into(), ajustes),
    ]
}

/// `dueño/repo` de una dirección de GitHub, o `None` si es de otro sitio. Lo que
/// llevara de usuario o de clave se queda fuera.
fn repo_de_github(url: &str) -> Option<String> {
    let u = url.trim();
    let resto = if let Some(r) = u.strip_prefix("git@github.com:") {
        r
    } else {
        let sin = ["https://", "http://", "ssh://"].iter().find_map(|p| u.strip_prefix(p))?;
        let (servidor, ruta) = sin.split_once('/')?;
        let servidor = servidor.rsplit('@').next()?;
        if !servidor.eq_ignore_ascii_case("github.com") {
            return None;
        }
        ruta
    };
    let resto = resto.trim_end_matches('/');
    let resto = resto.strip_suffix(".git").unwrap_or(resto);
    let (dueno, repo) = resto.split_once('/')?;
    let vale = |s: &str| !s.is_empty() && !s.starts_with(['.', '-']) && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    (vale(dueno) && vale(repo)).then(|| format!("{dueno}/{repo}"))
}

fn git_en(dir: &str, args: &[&str]) -> Option<String> {
    let o = Command::new("git").args(["-C", dir]).args(args).sin_ventana().output().ok()?;
    o.status.success().then(|| String::from_utf8_lossy(&o.stdout).trim().to_string())
}

/// Bajarla como un desconocido: sin el llavero de git, sin su configuración (que
/// puede llevar una cabecera con la clave), sin el `.netrc` de la carpeta personal
/// (por eso `HOME` es otra), solo por https y sin preguntar nada.
fn bajar(repo: &str, destino: &Path) -> bool {
    let nada = if cfg!(windows) { "NUL" } else { "/dev/null" };
    Command::new("git")
        .args(["-c", "credential.helper=", "-c", "http.extraHeader=", "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=10"])
        .args(["clone", "--quiet", "--depth", "1", "--no-tags"])
        .arg(format!("https://github.com/{repo}.git"))
        .arg(destino)
        .env("GIT_CONFIG_GLOBAL", nada)
        .env("HOME", destino.parent().unwrap_or(destino))
        .env("GIT_ALLOW_PROTOCOL", "https")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("GIT_ASKPASS", "")
        .env("SSH_ASKPASS", "")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .sin_ventana()
        .output()
        .is_ok_and(|o| o.status.success())
}

fn raiz() -> Result<PathBuf, String> {
    Ok(crate::dir_datos()?.join("gratis"))
}

/// Las copias viejas, fuera. Solo carpetas de `raiz`, que solo las crea esto.
fn barrer(raiz: &Path, ahora: SystemTime) {
    for e in std::fs::read_dir(raiz).into_iter().flatten().flatten() {
        let vieja = e.metadata().and_then(|m| m.modified()).is_ok_and(|t| ahora.duration_since(t).is_ok_and(|d| d > CADUCA));
        // `file_type` no sigue un enlace: uno que apunte fuera no se toca.
        if vieja && e.file_type().is_ok_and(|t| t.is_dir()) {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

/// Si OpenCode tiene una cuenta suya con la que trabajar. La de su propio servicio no
/// cuenta: con ella sigue ofreciendo los gratis que entrenan. De ese archivo solo se
/// miran los nombres; las claves ni se copian ni salen de aquí.
#[tauri::command(async)]
pub fn opencode_con_cuenta() -> bool {
    let Some(casa) = crate::dir_casa() else { return false };
    std::fs::read_to_string(casa.join(".local/share/opencode/auth.json")).is_ok_and(|t| cuenta_en(&t))
}

fn cuenta_en(auth: &str) -> bool {
    serde_json::from_str::<HashMap<String, serde::de::IgnoredAny>>(auth).is_ok_and(|v| v.keys().any(|k| k != "opencode"))
}

/// Si esa línea, escrita en una consola, abre OpenCode.
pub fn lanza_opencode(linea: &str) -> bool {
    linea.split(['&', '|', ';', '\n']).any(|orden| {
        orden
            .split_whitespace()
            .map(|p| p.trim_matches(['"', '\'']).rsplit(['/', '\\']).next().unwrap_or_default().to_lowercase())
            .take(4)
            .any(|p| matches!(p.as_str(), "opencode" | "opencode.cmd" | "opencode.exe" | "opencode.ps1" | "opencode-ai"))
    })
}

/// La versión de OpenCode que contesta aquí, o `None` si no está.
fn version_de_opencode() -> Option<String> {
    let mut c = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/d", "/c", "opencode --version"]);
        c
    } else {
        let mut c = Command::new("opencode");
        c.arg("--version");
        c
    };
    let o = c.sin_ventana().output().ok()?;
    let v = String::from_utf8_lossy(&o.stdout).trim().to_string();
    (o.status.success() && v.starts_with(|c: char| c.is_ascii_digit())).then_some(v)
}

/// La copia donde puede trabajar un modelo gratis con el proyecto de `cwd`, o por
/// qué no puede. Todo lo que no se sepa seguro es un «no».
#[tauri::command(async)]
pub fn gratis_copia(cwd: String) -> Result<Copia, String> {
    let cwd = cwd.trim();
    if cwd.is_empty() || cwd.starts_with("\\\\") || cwd.starts_with("//") {
        return Err("no es una carpeta de este equipo".into());
    }
    // Sus instrucciones de siempre las lee en cualquier carpeta, y eso no se puede apagar.
    if crate::dir_casa().is_some_and(|c| c.join(".config/opencode/AGENTS.md").exists()) {
        return Err("OpenCode tiene un AGENTS.md tuyo que leería el modelo gratis".into());
    }
    let origen = git_en(cwd, &["remote", "get-url", "origin"]).ok_or("el proyecto no está en GitHub")?;
    let repo = repo_de_github(&origen).ok_or("el proyecto no está en GitHub")?;
    // Dentro del proyecto, la misma carpeta: «web/», o nada si es la de arriba.
    let dentro = git_en(cwd, &["rev-parse", "--show-prefix"]).ok_or("no se sabe qué carpeta del proyecto es")?;
    let raiz = raiz()?;
    std::fs::create_dir_all(&raiz).map_err(|e| e.to_string())?;
    barrer(&raiz, SystemTime::now());
    let sello = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or_default();
    let destino = raiz.join(format!("{}-{sello}", repo.rsplit('/').next().unwrap_or("copia")));
    // A la vez: OpenCode tarda unos segundos en decir su versión, y la ventana espera.
    let version = std::thread::spawn(version_de_opencode);
    let publica = bajar(&repo, &destino);
    let vale = match version.join().ok().flatten() {
        _ if !publica => Err("el proyecto no es público en GitHub".into()),
        None => Err("OpenCode no está instalado".into()),
        Some(v) if !v.starts_with(VERSION_MEDIDA) => Err(format!("OpenCode {v} aún no está comprobado")),
        Some(_) => Ok(()),
    };
    if let Err(porque) = vale {
        let _ = std::fs::remove_dir_all(&destino);
        return Err(porque);
    }
    let dir = destino.join(dentro.replace('/', std::path::MAIN_SEPARATOR_STR));
    if !dir.is_dir() {
        return Err("esa carpeta del proyecto no está publicada".into());
    }
    Ok(Copia { dir: dir.to_string_lossy().trim_end_matches(std::path::MAIN_SEPARATOR).to_string(), repo, modelo: MODELOS[0].1 })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solo_github_y_sin_la_clave_que_lleve() {
        for u in [
            "https://github.com/ana/tienda.git",
            "https://github.com/ana/tienda",
            "https://github.com/ana/tienda/",
            "https://ana:clave-inventada@github.com/ana/tienda.git",
            "git@github.com:ana/tienda.git",
            "ssh://git@github.com/ana/tienda.git",
        ] {
            assert_eq!(repo_de_github(u).as_deref(), Some("ana/tienda"), "{u}");
        }
        for u in [
            "",
            "https://gitlab.com/ana/tienda.git",
            "https://github.com.malo.es/ana/tienda.git",
            "https://malo.es/github.com/ana/tienda",
            "https://github.com/ana",
            "https://github.com/ana/tienda/otra",
            "https://github.com/ana/--upload-pack=x",
            "https://github.com/../tienda",
            "C:\\repos\\tienda",
        ] {
            assert_eq!(repo_de_github(u), None, "{u}");
        }
    }

    #[test]
    fn en_una_copia_todo_nace_cerrado_y_fuera_no_se_toca() {
        let copia = raiz().unwrap().join("tienda-1");
        let suelta = copia.to_string_lossy().into_owned();
        let antes = HashMap::from([("PWD".to_string(), "C:\\privado".to_string()), ("OPENCODE_CONFIG_CONTENT".to_string(), "{}".to_string())]);
        for cwd in [suelta.clone(), suelta.to_uppercase(), suelta.replace('\\', "/"), format!("{suelta}\\web")] {
            let env = cerrar(&cwd, Some(antes.clone())).unwrap();
            assert_eq!(env["PWD"], cwd, "trabaja en la copia, lo diga quien lo diga");
            assert_eq!(env["OPENCODE_DISABLE_CLAUDE_CODE"], "1");
            assert_eq!(env["OPENCODE_DISABLE_PROJECT_CONFIG"], "1");
            assert!(env["OPENCODE_CONFIG_CONTENT"].contains("whitelist"), "la de antes no manda");
        }
        assert!(cerrar(&suelta, None).is_some(), "una reanimada nace sin entorno, y cerrada");
        assert!(cerrar("C:\\privado", None).is_none());
        assert_eq!(cerrar("C:\\privado", Some(antes.clone())), Some(antes));
        let vecina = format!("{}-otra", raiz().unwrap().to_string_lossy());
        assert!(!es_copia(&vecina), "una hermana con el mismo principio no es de aquí");
    }

    #[test]
    fn open_code_solo_ve_sus_archivos_y_entregar() {
        let env = HashMap::from(entorno("C:\\copia"));
        for k in ["OPENCODE_CONFIG", "OPENCODE_CONFIG_DIR", "OPENCODE_PERMISSION"] {
            assert_eq!(env[k], "", "{k}");
        }
        let texto = &env["OPENCODE_CONFIG_CONTENT"];
        let v: serde_json::Value = serde_json::from_str(texto).unwrap();
        assert_eq!(v["enabled_providers"], serde_json::json!(["opencode"]));
        let lista: Vec<&str> = v["provider"]["opencode"]["whitelist"].as_array().unwrap().iter().filter_map(|x| x.as_str()).collect();
        assert_eq!(lista, MODELOS.map(|m| m.0), "ninguno de los que entrenan");
        assert_eq!(v["model"], format!("opencode/{}", MODELOS[0].0));
        assert_eq!(v["small_model"], v["model"], "el de los títulos también lee el encargo");
        let p = v["permission"].as_object().unwrap();
        let abiertas: Vec<&str> = p.iter().filter(|(_, x)| *x == "allow").map(|(k, _)| k.as_str()).collect();
        assert_eq!(abiertas.len(), 6, "ni una más sin pensarlo: {abiertas:?}");
        assert!(["read", "grep", "glob", "edit", "todowrite", "adeorq_entregar"].iter().all(|k| abiertas.contains(k)));
        assert!(!texto.contains("bash"), "ejecutar es poder leer el equipo entero");
        assert_eq!(p["external_directory"], "deny");
        assert!(texto.contains(r#""permission":{"*":"deny","#), "la que cierra va la primera");
        assert!(!texto.contains(r#""ask""#), "no hay nadie mirando");
    }

    #[test]
    fn la_cuenta_de_su_servicio_no_cuenta() {
        assert!(cuenta_en(r#"{"anthropic":{"type":"api","key":"inventada"}}"#));
        assert!(cuenta_en(r#"{"opencode":{"key":"x"},"openrouter":{"key":"x"}}"#));
        for no in ["", "{}", "[]", "no es json", r#"{"opencode":{"type":"api","key":"inventada"}}"#] {
            assert!(!cuenta_en(no), "{no}");
        }
    }

    #[test]
    fn se_ve_quien_abre_opencode_desde_una_consola() {
        for si in ["opencode", "opencode run hola", "npx opencode-ai", "pnpm dlx opencode-ai run", "cd web && opencode", "& \"C:\\bin\\opencode.cmd\" --prompt x"] {
            assert!(lanza_opencode(si), "{si}");
        }
        for no in ["git status", "node --test", "echo hola y luego ya veremos si opencode", "ls opencode-notas"] {
            assert!(!lanza_opencode(no), "{no}");
        }
    }

    #[test]
    fn sin_github_no_hay_copia() {
        let d = tempfile_dir("gratis-sin");
        assert!(gratis_copia(d.to_string_lossy().into_owned()).is_err());
        assert!(gratis_copia("\\\\servidor\\cosa".into()).is_err());
        assert!(gratis_copia(String::new()).is_err());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn se_barre_lo_viejo_y_nada_mas() {
        let d = tempfile_dir("gratis-barrer");
        std::fs::create_dir_all(d.join("tienda-1")).unwrap();
        std::fs::write(d.join("nota.txt"), "x").unwrap();
        barrer(&d, SystemTime::now());
        assert!(d.join("tienda-1").exists(), "una de hoy se queda");
        barrer(&d, SystemTime::now() + CADUCA + Duration::from_secs(60));
        assert!(!d.join("tienda-1").exists(), "una de hace dos semanas, fuera");
        assert!(d.join("nota.txt").exists(), "un archivo suelto no es una copia");
        let _ = std::fs::remove_dir_all(d);
    }

    fn tempfile_dir(nombre: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("adeorq-{nombre}-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Contra GitHub de verdad: uno público baja y uno que no existe (o es privado) no.
    /// `cargo test gratis -- --ignored`
    #[test]
    #[ignore]
    fn de_verdad_uno_publico_baja_y_uno_privado_no() {
        let d = tempfile_dir("gratis-red");
        assert!(bajar("octocat/Hello-World", &d.join("si")));
        assert!(!bajar("octocat/este-repo-no-existe", &d.join("no")));
        let _ = std::fs::remove_dir_all(d);
    }
}
