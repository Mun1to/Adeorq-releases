// El buscador del panel de Archivos con el PROGRAMA de verdad: el binario de
// desarrollo, un repositorio de git de verdad con tantos archivos como el
// proyecto más grande de C:\proyectos, y `listar_nombres` por el puente de Tauri.
//
// `cargo test --lib archivos::tests::los_nombres` mira el listado, `pnpm bancos
// abrir-por-nombre` el orden y lo que tarda el filtro, y `archivos-buscar.js` la
// cara con un doble. Esto junta las mitades y lo mide de punta a punta.
//
//   1. cargo build --manifest-path src-tauri/Cargo.toml   (deja C:\ct\debug\adeorq.exe)
//   2. pnpm dev                                            (el binario de desarrollo carga de :1420)
//   3. node scripts/laboratorio/archivos-buscar-de-verdad.mjs [ruta del .exe]
//
// El proyecto copia los NOMBRES de los archivos de este repositorio (no su
// contenido) en una carpeta temporal, con un `node_modules` y un `dist` que el
// `.gitignore` deja fuera. La ventana «Adeorq · DESARROLLO» se abre al fondo y
// sin foco, se maneja por su puerto de depuración (ni ratón ni teclado) y se
// cierra al acabar. La casa, los datos y el perfil del navegador son de usar y
// tirar, como en `archivos-agente-de-verdad.mjs`, del que sale el andamiaje.
// Solo en Windows.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const EXE = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? join(process.env.CARGO_TARGET_DIR ?? "C:\\ct", "debug", "adeorq.exe");
const PUERTO = 9600 + (process.pid % 100);
const BASE = join(tmpdir(), `adeorq-buscar-${process.pid}`);
const DATOS = join(BASE, "datos", "Adeorq");
const CASA = join(BASE, "casa");
const PROYECTO = join(BASE, "proyectos", "proyecto-grande");
const FOTO = "C:/proyectos/Adeorq/.playwright-mcp/archivos-buscar-de-verdad.png";

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const vivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const hasta = async (que, ms, cada = 300) => {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve(que()).catch(() => null);
    if (v) return v;
    if (Date.now() > fin) return null;
    await dormir(cada);
  }
};

let fallos = 0;
const dice = (bien, texto) => {
  if (!bien) fallos++;
  console.log(`${bien ? "OK   " : "FALLO"} ${texto}`);
};

/** Git en el proyecto de pruebas, sin la identidad ni los hooks de quien lanza esto. */
function git(...args) {
  const r = spawnSync("git", ["-C", PROYECTO, "-c", "user.name=Prueba", "-c", "user.email=prueba@adeorq.invalid", "-c", "core.hooksPath=.sin-hooks", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

function abrirApp() {
  const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "path"));
  const hijo = spawn(EXE, [], {
    cwd: PROYECTO,
    detached: true,
    stdio: "ignore",
    env: {
      ...entorno,
      Path: process.env.PATH ?? "",
      LOCALAPPDATA: join(BASE, "datos"),
      USERPROFILE: CASA,
      WEBVIEW2_USER_DATA_FOLDER: join(BASE, "navegador"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PUERTO} --remote-allow-origins=* --disable-features=CalculateNativeWinOcclusion`,
    },
  });
  hijo.unref();
  return hijo.pid;
}

/** La ventana de MI proceso, al fondo y sin foco. Comprueba antes que es la mía. */
function alFondo(pid) {
  const guion = `
    $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
    if (-not $p -or $p.Path -ne '${EXE.replace(/'/g, "''")}' -or $p.MainWindowHandle -eq 0) { exit 1 }
    Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);'
    [void][W.U]::SetWindowPos($p.MainWindowHandle, [IntPtr]1, 0, 0, 0, 0, 0x0013)
  `;
  return spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", guion], { stdio: "ignore" }).status === 0;
}

/** Lo que la casa de pruebas no aísla, tapado en la página antes de que cargue. */
const GUARDA = `(() => {
  const real = window.fetch.bind(window);
  const responde = (valor) => Promise.resolve(new Response(JSON.stringify(valor), { status: 200, headers: { "content-type": "application/json", "Tauri-Response": "ok" } }));
  window.fetch = (a, b) => {
    const url = typeof a === "string" ? a : (a && a.url) || "";
    if (/supabase\\.co|openrouter\\.ai/.test(url)) return Promise.reject(new TypeError("Failed to fetch"));
    const plugin = decodeURIComponent(url).match(/^https?:\\/\\/ipc\\.localhost\\/plugin:([a-z-]+)\\|([a-z_]+)$/);
    if (plugin && plugin[1] === "updater" && plugin[2] === "check") return responde(null);
    const m = url.match(/^https?:\\/\\/ipc\\.localhost\\/([a-z_]+)$/);
    if (m && ["media_now", "secret_get", "secret_put", "secret_forget", "openrouter_info", "save_ui_state"].includes(m[1])) return responde(null);
    if (m && m[1] === "load_ui_state") return responde("{}");
    return real(a, b);
  };
})()`;

/** La ventana, por el protocolo de depuración: evaluar y llamar a Tauri. */
async function ventana() {
  const destino = await hasta(async () => {
    const lista = await (await fetch(`http://127.0.0.1:${PUERTO}/json/list`)).json();
    return lista.find((t) => t.type === "page" && t.url.includes("localhost:1420"));
  }, 30_000);
  if (!destino) throw new Error("la ventana no abrió su puerto de depuración");
  const ws = new WebSocket(destino.webSocketDebuggerUrl);
  await new Promise((ok, mal) => {
    ws.onopen = ok;
    ws.onerror = () => mal(new Error("no conecta con la ventana"));
  });
  let n = 0;
  const pendientes = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    const p = m.id && pendientes.get(m.id);
    if (!p) return;
    pendientes.delete(m.id);
    if (m.error) p.mal(new Error(m.error.message));
    else p.ok(m.result);
  };
  const enviar = (method, params = {}) =>
    new Promise((ok, mal) => {
      const id = ++n;
      pendientes.set(id, { ok, mal });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const js = async (expr) => {
    const r = await enviar("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await hasta(() => js("!!window.__TAURI_INTERNALS__"), 20_000);
  return { enviar, js, cerrar: () => ws.close() };
}

/** Escribe en la caja como una tecla (el valor y su evento) y espera a que la lista enseñe eso. */
const ESCRIBIR = `async (q) => {
  const el = document.querySelector(".arch-buscar-campo");
  const poner = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  const t0 = performance.now();
  poner.call(el, q);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  const caja = performance.now() - t0;
  while (document.querySelector(".arch-hallados")?.getAttribute("data-q") !== q && performance.now() - t0 < 3000) {
    await new Promise((r) => setTimeout(r, 0));
  }
  return { caja, lista: performance.now() - t0 };
}`;
const TECLA = `(tecla) => document.querySelector(".arch-buscar-campo").dispatchEvent(new KeyboardEvent("keydown", { key: tecla, bubbles: true, cancelable: true }))`;
const NOMBRES = `[...document.querySelectorAll(".arch-hallados .arch-fila")].map((b) => b.querySelector(".arch-nom").textContent + "|" + (b.querySelector(".arch-donde")?.textContent ?? ""))`;

let app = 0;
try {
  if (!existsSync(EXE)) throw new Error(`no está ${EXE}: compila antes con cargo build`);
  if (!(await fetch("http://localhost:1420").catch(() => null))) throw new Error("nadie sirve en :1420: lanza antes `pnpm dev`");

  // El proyecto: los nombres de este repositorio, con lo pesado que git ignora.
  const nombres = spawnSync("git", ["-C", "C:/proyectos/Adeorq", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 64 << 20 })
    .stdout.split("\0")
    .filter(Boolean);
  for (const r of [...nombres, "node_modules/react/index.js", "node_modules/react/package.json", "dist/bundle-gordo.js"]) {
    const f = join(PROYECTO, r);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, "x");
  }
  writeFileSync(join(PROYECTO, ".gitignore"), "node_modules/\ndist/\n");
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  writeFileSync(join(PROYECTO, "src", "BuscadorRecienNacido.tsx"), "x"); // nuevo, sin commit: también sale
  mkdirSync(join(CASA, "AppData", "Local"), { recursive: true });
  mkdirSync(DATOS, { recursive: true });
  writeFileSync(join(DATOS, "raiz.txt"), join(BASE, "proyectos"));
  console.log(`proyecto de pruebas: ${nombres.length + 1} archivos en git, más node_modules y dist ignorados`);

  app = abrirApp();
  dice(await hasta(() => alFondo(app), 12_000, 200), "la ventana de pruebas va al fondo, sin foco");
  let v = await ventana();
  await v.enviar("Page.enable");
  await v.enviar("Page.addScriptToEvaluateOnNewDocument", { source: GUARDA });
  await v.js(`(() => {
    localStorage.setItem("adeorq-lang", "es");
    localStorage.setItem("adeorq-lateral", "archivos");
    localStorage.setItem("adeorq-perfil", ${JSON.stringify(
      JSON.stringify({ nombre: "Prueba", raiz: join(BASE, "proyectos"), sinRaiz: false, extras: [], leerSesiones: false, clis: [], hecho: true, tour: true }),
    )});
    localStorage.setItem("adeorq-layout", ${JSON.stringify(
      JSON.stringify({ panes: [{ name: "proyecto-grande · consola", cwd: PROYECTO }], cols: [{ w: 1, hs: [1], idx: [0] }], ocultos: [] }),
    )});
  })()`);
  await v.enviar("Page.reload");
  await dormir(1500);
  v.cerrar();
  v = await ventana();
  await v.enviar("Page.enable");
  await v.enviar("Page.addScriptToEvaluateOnNewDocument", { source: GUARDA });
  await hasta(() => v.js(`!!document.querySelector('[data-tab="cabina"]')`), 20_000);
  await v.js(`document.querySelector('[data-tab="cabina"]').click()`);
  await dormir(800);
  await v.js(`document.querySelector("[data-pane-id]")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))`);
  dice(await hasta(() => v.js(`document.querySelector(".arch-raiz")?.textContent?.trim() === "proyecto-grande"`), 10_000), "el panel de Archivos enseña el proyecto de la terminal");
  dice(await v.js(`document.querySelector(".arch-buscar-campo")?.placeholder === "Buscar un archivo"`), "la caja está arriba del árbol");

  // 1. El primer listado, por el puente de Tauri de verdad (tres vueltas).
  const listados = [];
  for (let i = 0; i < 3; i++) {
    listados.push(
      await v.js(`(async () => {
        const t = performance.now();
        const n = await window.__TAURI_INTERNALS__.invoke("listar_nombres", { raiz: ${JSON.stringify(PROYECTO)} });
        return { ms: Math.round((performance.now() - t) * 10) / 10, n: n.length, ignorados: n.filter((r) => /^(node_modules|dist)\\//.test(r)).length };
      })()`),
    );
  }
  console.log(`medida  el listado por el puente: ${listados.map((l) => `${l.ms} ms`).join(", ")} (${listados[0].n} archivos)`);
  // Los que deben salir: los de git (el `.gitignore` de Adeorq es el de prueba, y
  // lo que cuelgue de un `dist/` a cualquier altura lo ignora) y el nuevo.
  const esperados = new Set([...nombres.filter((r) => !/(^|\/)(node_modules|dist)\//.test(r)), ".gitignore", "src/BuscadorRecienNacido.tsx"]).size;
  dice(listados[0].n === esperados && listados[0].ignorados === 0, `lista lo de git y lo nuevo, sin node_modules ni dist (${listados[0].n} de ${esperados}, ${listados[0].ignorados} ignorados)`);

  // 2. Al entrar en la caja se pide; y escribir trozos sueltos lo encuentra.
  await v.js(`document.querySelector(".arch-buscar-campo").focus()`);
  await dormir(1200);
  const tpTsx = await v.js(`(${ESCRIBIR})("tp tsx")`);
  const filas = await v.js(NOMBRES);
  dice(filas[0] === "TerminalPane.tsx|src/components", `«tp tsx» da TerminalPane.tsx primero (${filas.slice(0, 3).join(" · ")})`);
  await v.js(`(${ESCRIBIR})("recien")`);
  dice((await v.js(NOMBRES))[0] === "BuscadorRecienNacido.tsx|src", "lo nuevo sin commit también sale");
  await v.js(`(${ESCRIBIR})("bundle-gordo")`);
  dice(await v.js(`document.querySelector(".arch-hallados p.arch-vacio")?.textContent === "Ningún archivo encaja con lo escrito."`), "lo que git ignora (dist) no sale, y lo dice");

  // 3. Lo que tarda cada letra en la app (React de desarrollo: la publicada va más ligera).
  await v.js(`(${ESCRIBIR})("")`);
  const teclas = [];
  for (const q of ["t", "te", "ter", "term", "termi", "termin", "termina", "terminal", "terminalp", "terminalpa"]) teclas.push(await v.js(`(${ESCRIBIR})(${JSON.stringify(q)})`));
  const peor = (k) => Math.round(Math.max(...teclas.map((t) => t[k])) * 10) / 10;
  console.log(`medida  cada letra: en la caja ${peor("caja")} ms como mucho; la lista al día en ${peor("lista")} ms como mucho («tp tsx»: ${Math.round(tpTsx.lista)} ms)`);
  dice(peor("caja") < 16, "la letra entra en la caja en menos de un fotograma");

  // 4. Flecha abajo y Enter abren el segundo, como un clic en el árbol.
  await v.js(`(${ESCRIBIR})("pty")`);
  const pty = await v.js(NOMBRES);
  await v.js(`(${TECLA})("ArrowDown")`);
  await dormir(150);
  await v.js(`(${TECLA})("Enter")`);
  const abierta = await hasta(() => v.js(`document.querySelector('.arch-hallados .arch-fila[data-on="true"]')?.title ?? null`), 8000);
  dice(abierta === pty[1]?.split("|").reverse().filter(Boolean).join("/"), `Enter abre el segundo (${pty.slice(0, 2).join(" · ")} → ${abierta})`);
  await dormir(600);
  const foto = await v.enviar("Page.captureScreenshot", { format: "png" });
  mkdirSync(dirname(FOTO), { recursive: true });
  writeFileSync(FOTO, Buffer.from(foto.data, "base64"));

  // 5. Escape vuelve al árbol, con sus filas.
  await v.js(`document.querySelector(".arch-buscar-campo").focus()`);
  await v.js(`(${TECLA})("Escape")`);
  dice(
    await hasta(() => v.js(`!document.querySelector(".arch-hallados") && getComputedStyle(document.querySelector(".arch-arbol")).visibility === "visible" && document.querySelectorAll(".arch-arbol .arch-fila").length > 0`), 3000),
    "Escape vuelve al árbol",
  );
  v.cerrar();
} catch (e) {
  dice(false, e.message);
} finally {
  if (app && vivo(app)) spawnSync("taskkill", ["/PID", String(app), "/T", "/F"], { stdio: "ignore" });
  await dormir(1500);
  for (let i = 0; i < 5 && existsSync(BASE); i++) {
    try {
      rmSync(BASE, { recursive: true, force: true });
    } catch {
      await dormir(1000);
    }
  }
}

console.log(fallos ? `\n${fallos} en rojo.` : "\nTodo en verde.");
process.exit(fallos ? 1 : 0);
