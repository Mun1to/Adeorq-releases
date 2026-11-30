// El probador de diseños: la app compilada, con datos de muestra (el taller de
// Sam de `doble-muestra.js`, sobre el doble del conserje) y su foto de
// fondo, y un cambiador 0..N encima que pone la hoja de cada dirección de diseño.
// Es como se le enseña a Munir un rediseño: su app de verdad, navegable, y no
// fotos con un parámetro tocado (GUSTOS-DE-DISENO.md §12, 2026-11-16: «sigen mal
// todo mal el diseño la manera de preguntarme las cosas»).
//
//   node scripts/laboratorio/probador/probador.mjs [carpeta] [--construir] [--puerto 5240]
//
// - carpeta: las direcciones, un `nombre.css` por cada una y su `nombre.json` al
//   lado: { "nombre", "frase", "letra": { "suelo", "suma", "tope" } }. Se numeran
//   de 1 a 9 por orden alfabético (la 0 es la app tal cual). Por defecto,
//   docs/propuestas/rediseno-app.
// - --construir: vuelve a compilar la app aunque ya haya una, que es lo que hace
//   falta tras tocar src/. Compila con el candado del laboratorio puesto.
//
// - demo.js (opcional, en la carpeta): corre en todas las opciones, la 0 incluida,
//   para poner la app en el estado que hay que juzgar.
//
// La app compilada y el doble viven en %TEMP%\adeorq-probador, fuera del repo, o
// en PROBADOR_CASA si otra terminal ya tiene el suyo en marcha (con otro --puerto).
// Las fotos de cada dirección las hace fotos.js, de esta misma carpeta.
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(AQUI, "../../..");
// PROBADOR_CASA deja compilar y servir otra copia a la vez que la de otra
// terminal (cada una con su puerto), sin pisarle la app que está enseñando.
const CASA = process.env.PROBADOR_CASA ? resolve(process.env.PROBADOR_CASA) : join(tmpdir(), "adeorq-probador");
const APP = join(CASA, "app");
const DOBLE = join(CASA, "doble.js");
const CANDADO = join(REPO, ".adeorq", "laboratorio.lock");

const args = process.argv.slice(2);
const opcion = (n) => {
  const i = args.indexOf(n);
  return i < 0 ? null : args.splice(i, 2)[1];
};
const PUERTO = Number(opcion("--puerto") || process.env.PUERTO || 5240);
const construir = args.includes("--construir");
const CARPETA = resolve(REPO, args.find((a) => !a.startsWith("--")) || "docs/propuestas/rediseno-app");

// Su fondo de verdad (el que Adeorq copia al elegirlo), para juzgar el cristal
// sobre lo que él ve cada día; si no está, la foto del banco.
const SUYO = join(process.env.LOCALAPPDATA || "", "Adeorq", "fondo.png");
const FONDO = [SUYO, join(REPO, ".playwright-mcp", "fondo.png")].find((f) => existsSync(f));

const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".wasm": "application/wasm",
  ".ico": "image/x-icon", ".webp": "image/webp", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".mp4": "video/mp4",
};

function compilar() {
  if (existsSync(CANDADO)) {
    console.error(`el laboratorio está cogido, espera a que acabe sin tocar nada:\n  ${readFileSync(CANDADO, "utf8").trim()}`);
    process.exit(1);
  }
  mkdirSync(dirname(CANDADO), { recursive: true });
  writeFileSync(CANDADO, `probador: vite build, ${new Date().toISOString()}\n`);
  // Con un Ctrl+C a mitad, Node saldría sin pasar por el `finally` y el candado
  // se quedaría huérfano: las demás sesiones no guardarían en src/. Con el
  // manejador puesto, el Ctrl+C mata a vite, spawnSync vuelve y el `finally` lo
  // borra; el aviso de salida va detrás.
  let cortado = false;
  const alCortar = () => (cortado = true);
  process.on("SIGINT", alCortar);
  process.on("SIGTERM", alCortar);
  try {
    console.log(`compilando la app en ${APP}…`);
    const vite = join(REPO, "node_modules", "vite", "bin", "vite.js");
    const r = spawnSync(process.execPath, [vite, "build", "--outDir", APP, "--emptyOutDir", "--logLevel", "warn"], {
      cwd: REPO,
      stdio: "inherit",
    });
    if (r.status !== 0) throw new Error(`vite build salió con ${r.status ?? r.signal}`);
  } finally {
    rmSync(CANDADO, { force: true });
    process.off("SIGINT", alCortar);
    process.off("SIGTERM", alCortar);
  }
  if (cortado) process.exit(130);
}

// Los guiones de arranque de doble-conserje.js y, detrás, doble-muestra.js (lo
// que el banco mete con page.addInitScript) pasados a un doble.js normal, para
// que la app compilada arranque con los datos de muestra (el taller de Sam) en un
// navegador cualquiera, sin Playwright.
async function hacerDoble() {
  const trozos = [];
  const locator = () => {
    const l = { count: async () => 0, click: async () => {}, waitFor: async () => {} };
    l.first = () => l;
    return l;
  };
  for (const archivo of ["doble-conserje.js", "doble-muestra.js"]) {
    const guion = (0, eval)(readFileSync(join(REPO, "scripts", "laboratorio", archivo), "utf8"));
    await guion({
      setViewportSize: async () => {},
      route: async () => {},
      addInitScript: async (fn, arg) => trozos.push(`(${fn.toString()})(${arg === undefined ? "" : JSON.stringify(arg)});`),
      goto: async () => {},
      waitForTimeout: async () => {},
      locator,
      title: async () => "",
      evaluate: async () => {},
    });
  }
  let js = trozos.join("\n").replaceAll("http://localhost:1420", "");

  // La Cabina con tres terminales y algo escrito en cada una: las tres sesiones
  // abiertas del taller de Sam (doble-muestra.js), con sus mismos ids.
  const cmd = (id) => ["cmd.exe", "/k", `chcp 65001 >nul && claude --permission-mode acceptEdits --session-id ${id}`];
  const sembrado = JSON.stringify({
    panes: [
      { name: "storefront-api · descuento", cwd: "C:\\proyectos\\storefront-api", command: cmd("5a1f0c2e-7b3d-4e91-a6c4-2d8e9f013b71") },
      { name: "landing-web · modo oscuro", cwd: "C:\\proyectos\\landing-web", command: cmd("8c3e1d47-2f6a-4b08-9d15-7e4a2c6b90f3") },
      { name: "mobile-app · pedidos", cwd: "C:\\proyectos\\mobile-app", command: cmd("b27d9e14-5c80-4f3a-8e62-1a9f4d7c3e05") },
    ],
    cols: [{ w: 0.5, hs: [1, 1], idx: [0, 1] }, { w: 0.5, hs: [1], idx: [2] }],
    ocultos: [],
  });
  const texto =
    "\x1b[38;5;75m●\x1b[0m He cambiado \x1b[1msrc/cart/total.ts\x1b[0m\r\n  y el descuento se redondea una sola vez.\r\n\r\n" +
    "\x1b[38;5;75m●\x1b[0m Bash(pnpm test discount)\r\n  \x1b[38;5;244m⎿  Todo en verde: 4 pruebas.\x1b[0m\r\n\r\n" +
    "\x1b[38;5;215m✻\x1b[0m Pensando… \x1b[38;5;244m(12s · ↓ 1.2k tokens)\x1b[0m\r\n";
  const landing =
    "\x1b[38;5;75m●\x1b[0m He cambiado \x1b[1msrc/components/Header.astro\x1b[0m\r\n  y el botón sigue al sistema mientras no eliges.\r\n\r\n" +
    "\x1b[38;5;75m●\x1b[0m Bash(pnpm build)\r\n  \x1b[38;5;244m⎿  Listo: 14 páginas en 3,2 s.\x1b[0m\r\n\r\n" +
    "\x1b[38;5;215m✻\x1b[0m Pensando… \x1b[38;5;244m(8s · ↓ 0.9k tokens)\x1b[0m\r\n";
  // La de mobile-app, una consola corriente: git, una lista y unas pruebas con los
  // dieciséis colores de siempre, que son los que cambia un tema. Las de Claude
  // van casi todas en colores fijos (256 y RGB, como Claude Code), y con ellas
  // solas dos temas de terminal se veían iguales.
  const e = (n, s) => `\x1b[${n}m${s}\x1b[0m`;
  const ps = `${e(32, "PS")} ${e(34, "C:\\proyectos\\mobile-app")}> `;
  const consola =
    `${ps}git status -sb\r\n${e(32, "## main")}...${e(31, "origin/main")} [${e(33, "ahead 2")}]\r\n` +
    ` ${e(31, "M")} src/orders/List.tsx\r\n ${e(32, "A")} src/orders/Empty.tsx\r\n${e(31, "??")} notas.md\r\n\r\n` +
    `${ps}git diff --stat\r\n src/orders/List.tsx | 14 ${e(32, "+++++++++")}${e(31, "-----")}\r\n\r\n` +
    `${ps}ls\r\n${e("1;34", "src")}  ${e("1;34", "docs")}  ${e("1;32", "app.apk")}  ${e(36, "enlace")}  ${e(35, "icono.png")}  README.md\r\n\r\n` +
    `${ps}pnpm test\r\n ${e(32, "✓")} pedidos ${e(90, "(8)")}\r\n ${e(31, "✗")} pedidos/vacío\r\n   ${e(31, "esperaba 3 y llegó 4")}\r\n` +
    ` ${e(33, "aviso")}: la API de pruebas tarda 2,1 s\r\n\r\n ${e(1, "Pruebas")}  ${e(31, "1 fallo")} ${e(90, "|")} ${e(32, "8 bien")}\r\n\r\n` +
    ps;
  js += `
(function () {
  try { localStorage.setItem("adeorq-layout", ${JSON.stringify(sembrado)}); } catch (e) {}
  window.__estadoPanel = "a_medias";
  var hechos = new Set();
  setInterval(function () {
    (window.__llamadas || []).forEach(function (l) {
      var a = l[1];
      if (l[0] !== "pty_spawn" || !a || hechos.has(a.id)) return;
      hechos.add(a.id);
      var donde = a.cwd ? String(a.cwd) : "";
      var esConsola = donde ? donde.indexOf("mobile-app") >= 0 : hechos.size === 3;
      var dato = esConsola ? ${JSON.stringify(consola)} : donde.indexOf("landing-web") >= 0 ? ${JSON.stringify(landing)} : ${JSON.stringify(texto)};
      setTimeout(function () { window.__emitir && window.__emitir("pty-data", { id: a.id, data: dato }); }, 600);
    });
  }, 400);
})();
`;
  mkdirSync(CASA, { recursive: true });
  writeFileSync(DOBLE, js);
}

function variantes() {
  if (!existsSync(CARPETA)) return [];
  return readdirSync(CARPETA)
    .filter((f) => f.endsWith(".css"))
    .sort()
    .slice(0, 9)
    .map((f, i) => {
      const json = join(CARPETA, `${basename(f, ".css")}.json`);
      let datos = {};
      try {
        if (existsSync(json)) datos = JSON.parse(readFileSync(json, "utf8"));
      } catch (e) {
        console.error(`${json} no es JSON válido: ${e.message}`);
      }
      return { n: i + 1, css: join(CARPETA, f), nombre: datos.nombre || basename(f, ".css"), frase: datos.frase || "", letra: datos.letra || null };
    });
}

function dentro(base, ruta) {
  const p = resolve(base, `.${ruta.startsWith("/") ? ruta : `/${ruta}`}`);
  const rel = relative(base, p);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? p : null;
}

function enviar(res, ruta, sinCache) {
  res.writeHead(200, {
    "Content-Type": TIPOS[extname(ruta).toLowerCase()] || "application/octet-stream",
    "Cache-Control": sinCache ? "no-store" : "max-age=3600",
  });
  res.end(readFileSync(ruta));
}

// Un `demo.js` en la carpeta de las direcciones corre en todas, también en la 0:
// pone la app en el estado que hay que juzgar (una terminal que te pide algo,
// otra que terminó…), que la hoja sola no puede fabricar.
const DEMO = join(CARPETA, "demo.js");

function portada(res) {
  const demo = existsSync(DEMO) ? '<script src="/__probador/demo.js"></script>' : "";
  const cabeza = `<script src="/__probador/doble.js"></script><script src="/__probador/cambiador.js"></script>${demo}`;
  const html = readFileSync(join(APP, "index.html"), "utf8").replace("<head>", `<head>${cabeza}`);
  res.writeHead(200, { "Content-Type": TIPOS[".html"], "Cache-Control": "no-store" });
  res.end(html);
}

if (construir || !existsSync(join(APP, "index.html"))) compilar();
await hacerDoble();
const lista = variantes();

createServer((req, res) => {
  try {
    const ruta = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (ruta.startsWith("/__fondo/")) return FONDO ? enviar(res, FONDO, false) : res.writeHead(404).end();
    if (ruta === "/__probador/doble.js") return enviar(res, DOBLE, true);
    if (ruta === "/__probador/cambiador.js") return enviar(res, join(AQUI, "cambiador.js"), true);
    if (ruta === "/__probador/demo.js") return existsSync(DEMO) ? enviar(res, DEMO, true) : res.writeHead(404).end();
    if (ruta === "/__probador/variantes.json") {
      // Se relee en cada petición: un diseñador que retoca su hoja solo tiene que recargar.
      const v = variantes().map(({ css, ...resto }) => resto);
      res.writeHead(200, { "Content-Type": TIPOS[".json"], "Cache-Control": "no-store" });
      return res.end(JSON.stringify(v));
    }
    const m = /^\/__probador\/variante\/(\d)\.css$/.exec(ruta);
    if (m) {
      const v = variantes().find((x) => x.n === Number(m[1]));
      return v ? enviar(res, v.css, true) : res.writeHead(404).end();
    }
    if (ruta === "/" || ruta === "/index.html") return portada(res);
    // La app no tiene favicon fuera de Tauri: sin esto, cada foto lleva un 404 en sus errores.
    if (ruta === "/favicon.ico") return res.writeHead(204).end();
    const p = dentro(APP, ruta);
    if (p && existsSync(p) && statSync(p).isFile()) return enviar(res, p, false);
    if (!extname(ruta)) return portada(res);
    res.writeHead(404).end();
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
}).listen(PUERTO, "127.0.0.1", () => {
  console.log(`probador en http://127.0.0.1:${PUERTO}/?opcion=1`);
  console.log(`  0  Como hoy`);
  for (const v of lista) console.log(`  ${v.n}  ${v.nombre}  (${relative(REPO, v.css)})`);
  if (!lista.length) console.log(`  (no hay ninguna .css en ${CARPETA})`);
});
