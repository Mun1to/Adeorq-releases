// Lanza los guiones del banco de la interfaz (los `async (page) => {}` de esta
// carpeta) con un Brave propio y un perfil de usar y tirar, sin el MCP de
// Playwright.
//
// Para cuando el Brave del MCP lo tiene cogido otra sesión («Browser is already
// in use for …playwright-brave»): aquí trabajan varias a la vez y ese Brave no
// se cierra, porque es suyo (regla AM). Este no comparte nada con aquel.
//
//   node scripts/laboratorio/banco-sin-mcp.mjs <guion> [<guion>...]
//
// Los guiones se ejecutan en orden sobre la MISMA página, como con el MCP: el
// doble primero (`doble-conserje.js`) y después el banco. Sale con 1 si alguno
// devuelve `fallos` con algo dentro o revienta. Usa el `playwright-core` que el
// MCP ya se descargó en la caché de npx: no instala nada.
//
// Dos cosas que antes se hacían a mano en cada sesión (2026-12-08):
//  · Si un guion abre `:1420` y ahí no contesta nadie, arranca Vite él mismo
//    (en 127.0.0.1, que «localhost» aquí es solo IPv6) y lo apaga al acabar,
//    por su PID. Si ya había uno, lo usa y no lo toca.
//  · Si un banco falla o revienta, dice qué se veía en ese momento: la pestaña
//    activa, el árbol de lo visible y una foto (en `FOTOS`, o en la carpeta
//    temporal). Un localizador que no aparece costaba vueltas a ciegas: la
//    Cabina no es la pestaña de arranque, y medio botón solo sale al pasar
//    el ratón.
//
// Los del móvil hablan con el doble del 4390 (o el 4392, en inglés). Con `DOBLE_MAS=10`
// lo buscan diez puertos más allá: así `bancos-movil.mjs` lleva varios a la vez.
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BRAVE = "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe";
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const VITE = "http://127.0.0.1:1420/";

async function contesta(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}

/** Arranca Vite si los guiones lo piden y no está; devuelve el proceso o null. */
async function viteSiHaceFalta(guiones) {
  if (!guiones.some((g) => readFileSync(g, "utf8").includes(":1420"))) return null;
  if (await contesta(VITE)) return null;
  const vite = spawn(
    process.execPath,
    [join(RAIZ, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", "1420", "--strictPort"],
    { cwd: RAIZ, stdio: "ignore", windowsHide: true },
  );
  const hasta = Date.now() + 60_000;
  while (!(await contesta(VITE))) {
    if (vite.exitCode !== null || Date.now() > hasta) {
      apagar(vite);
      throw new Error(`Vite no arrancó en ${VITE} (¿otro programa tiene el puerto 1420?)`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log(`(no había Vite en ${VITE}: lo arranco para el banco y lo apago al acabar)`);
  return vite;
}

function apagar(vite) {
  if (!vite || vite.exitCode !== null) return;
  // Por su PID y con sus hijos (esbuild): nada de matar por nombre, que en
  // esta máquina hay otros Vite de otras sesiones.
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(vite.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      /* ya se había ido */
    }
  } else {
    vite.kill();
  }
}

/** Lo que se veía al fallar: la pestaña, el árbol de lo visible y una foto. */
async function contarLoQueSeVe(page, motivo) {
  try {
    const foto = join(process.env.FOTOS || tmpdir(), `banco-fallo-${Date.now()}.png`);
    await page.screenshot({ path: foto });
    const pestana = await page.evaluate(
      () => document.querySelector('[data-tab][data-active="true"]')?.getAttribute("data-tab") ?? "ninguna",
    );
    const arbol = (await page.locator("body").ariaSnapshot({ timeout: 5000 })).split("\n");
    console.error(`── lo que se veía al fallar (${motivo}) · pestaña «${pestana}» · foto: ${foto}`);
    console.error(arbol.slice(0, 80).join("\n") + (arbol.length > 80 ? `\n… y ${arbol.length - 80} líneas más` : ""));
  } catch (e) {
    console.error(`(no pude sacar lo que se veía: ${e.message})`);
  }
}

function playwrightCore() {
  const npx = join(process.env.LOCALAPPDATA ?? "", "npm-cache", "_npx");
  for (const d of existsSync(npx) ? readdirSync(npx) : []) {
    const p = join(npx, d, "node_modules", "playwright-core");
    if (existsSync(join(p, "package.json"))) return p;
  }
  throw new Error(`no encuentro playwright-core en ${npx}: abre una vez el MCP de Playwright para que se lo descargue`);
}

const guiones = process.argv.slice(2);
if (!guiones.length) {
  console.error("uso: node scripts/laboratorio/banco-sin-mcp.mjs <guion> [<guion>...]");
  process.exit(2);
}
const { chromium } = createRequire(import.meta.url)(playwrightCore());
const vite = await viteSiHaceFalta(guiones);
const perfil = mkdtempSync(join(tmpdir(), "banco-brave-"));
const ctx = await chromium.launchPersistentContext(perfil, { executablePath: BRAVE, headless: true, viewport: { width: 1440, height: 900 } });
const page = ctx.pages()[0] ?? (await ctx.newPage());
let salida = 0;
try {
  for (const guion of guiones) {
    const mas = Number(process.env.DOBLE_MAS) || 0;
    const texto = readFileSync(guion, "utf8").replace(/127\.0\.0\.1:(439[0-2])/g, (_, p) => `127.0.0.1:${Number(p) + mas}`);
    const fn = (0, eval)(`(${texto})`);
    const r = await fn(page);
    console.log(`── ${guion}`);
    console.log(JSON.stringify(r, null, 1));
    if (r && Array.isArray(r.fallos) && r.fallos.length) {
      salida = 1;
      await contarLoQueSeVe(page, `${guion}: ${r.fallos.length} fallo(s)`);
    }
  }
} catch (e) {
  console.error(e);
  salida = 1;
  await contarLoQueSeVe(page, e.message.split("\n")[0]);
} finally {
  await ctx.close();
  rmSync(perfil, { recursive: true, force: true });
  apagar(vite);
}
process.exit(salida);
