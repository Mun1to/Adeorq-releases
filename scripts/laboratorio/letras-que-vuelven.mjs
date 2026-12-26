// Las letras de todas las terminales desaparecen de golpe, y vuelven.
//
// Munir, 2026-12-25 a las 23:07: se levantó un momento y al volver sus 13 terminales
// estaban sin letras (los fondos, el cursor y las cabeceras sí). Su proceso de gráficos
// del WebView había nacido a las 23:06:35 y el resto de la ventana a las 02:13: se cayó
// y el WebView lo relanzó. Esto hace lo mismo en un Edge propio, sin ventana: 13 xterm con
// su pintor de WebGL, `Browser.crashGpuProcess` por el protocolo de depuración, y cuenta
// los píxeles de letra de cada terminal en una captura de verdad.
//
//   node scripts/laboratorio/letras-que-vuelven.mjs            el arreglo (`lib/letrasVivas.ts`)
//   node scripts/laboratorio/letras-que-vuelven.mjs remedios   sin arreglo: qué las devuelve a mano
//   APP=<carpeta> node scripts/laboratorio/letras-que-vuelven.mjs   además, en la interfaz de
//       Adeorq entera (compilada ahí con `vite build --outDir <carpeta>`), con un Tauri de mentira
//
// `TERMINALES=1` enseña por qué no se vio antes: con una sola, xterm se recupera solo.
// `GRAFICA=potente` usa la dedicada en un equipo con dos (la última línea dice cuál fue).
// `FOTOS=<carpeta>` guarda las capturas. Necesita una gráfica de verdad: por software los
// lienzos 2D viven en la memoria y no se vacían, y el laboratorio lo dice y sale en rojo.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { constants, setPriority, tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TERMINALES = Number(process.env.TERMINALES || 13);
const REMEDIOS = process.argv.includes("remedios");
const FOTOS = process.env.FOTOS || "";
const APP = process.env.APP || "";
const EDGE = [
  process.env.NAVEGADOR,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
].find((f) => f && existsSync(f));
if (!EDGE) {
  console.error("No encuentro Edge ni Chrome (NAVEGADOR=<ruta>).");
  process.exit(2);
}
if (FOTOS) mkdirSync(FOTOS, { recursive: true });
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

const modulo = (f) =>
  ts.transpileModule(readFileSync(join(RAIZ, "src", "lib", f), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;

/** Lo que se le cuelga a la página antes de que cargue nada. */
const ESPIA = `// Los lienzos 2D que crea el atlas de xterm, para poder vaciarlos desde fuera.
window.lienzos = [];
const deSiempre = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function (que, op) {
  const c = deSiempre.call(this, que, op);
  if (que === "2d" && op && !op.willReadFrequently && !this.isConnected && !window.lienzos.includes(this)) window.lienzos.push(this);
  return c;
};
// Lo que avisa el navegador al caerse la gráfica: el pintor (WebGL) y los lienzos del atlas (2D).
window.sucesos = [];
const apunta = (que) => window.sucesos.push([que, Math.round(performance.now())]);
for (const q of ["webglcontextlost", "webglcontextrestored"]) document.addEventListener(q, () => apunta(q), true);
// Vaciar el atlas sin que avise nadie. En la pantalla no se nota hasta que una letra nueva
// obliga a subirlo otra vez a la gráfica: lo que se vio en la suya, todo en blanco y una «H» suelta.
window.vaciar = async (escribir) => {
  for (const l of window.lienzos) deSiempre.call(l, "2d").clearRect(0, 0, l.width, l.height);
  escribir("\\x1b[31mH\\x1b[0m\\x1b[35mñ\\x1b[0m");
  await new Promise((r) => setTimeout(r, 400));
};
setInterval(() => {
  for (const l of window.lienzos) {
    if (l.__oido) continue;
    l.__oido = true;
    for (const q of ["contextlost", "contextrestored"]) l.addEventListener(q, () => apunta("2d " + q));
  }
}, 100);`;

const PAGINA = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/xterm.css">
<style>body{margin:0;background:#1a1d24;display:grid;grid-template-columns:repeat(4,1fr);gap:4px}
.t{height:200px;overflow:hidden}</style>
<script type="importmap">{"imports":{"@xterm/xterm":"/xterm.mjs","@xterm/addon-webgl":"/webgl.mjs"}}</script>
<script type="module">
${ESPIA}
const { Terminal } = await import("@xterm/xterm");
const { WebglAddon } = await import("@xterm/addon-webgl");
const de = new URLSearchParams(location.search);
const arreglo = de.has("arreglo") ? await import("/pintorWebgl") : null;
window.arreglo = arreglo;
window.rastro = [];
const TEMA = { background: "#1a1d24", foreground: "#e8e8e8" };
window.TEMA = TEMA;
window.perdidas = 0;
window.terms = [];
const lleno = de.has("lleno");
for (let i = 0; i < ${TERMINALES}; i++) {
  const el = document.createElement("div");
  el.className = "t";
  document.body.append(el);
  // Las mismas opciones que cuentan para el atlas en TerminalPane.tsx.
  const term = new Terminal({ fontSize: lleno ? 8 : 13, fontFamily: "Consolas, monospace", lineHeight: 1.2, cols: lleno ? 76 : 40, rows: lleno ? 17 : 10, theme: { ...TEMA }, allowProposedApi: true });
  term.open(el);
  const t = { term, el, webgl: null };
  if (arreglo) t.soltar = arreglo.ponerPintor(term);
  else {
    t.webgl = new WebglAddon();
    t.webgl.onContextLoss(() => { window.perdidas++; t.webgl.dispose(); });
    term.loadAddon(t.webgl);
  }
  if (lleno) {
    // Como una sesión de verdad: casi todas las letras, en una docena de colores, en negrita y sin ella.
    for (let k = 0; k < 40; k++) {
      let s = "";
      for (let x = 0; x < 76; x++) s += "\\x1b[" + (k % 3 ? 0 : 1) + ";38;5;" + (((k + (x >> 3)) % 12) * 7 + 20) + "m" + String.fromCharCode(33 + ((x * 7 + k * 13 + i) % 93));
      term.write(s + "\\x1b[0m\\r\\n");
    }
  } else {
    for (let k = 0; k < 9; k++) term.write("\\x1b[3" + (k % 7 + 1) + "mTerminal " + i + " renglon " + k + " abcdefghij\\x1b[0m\\r\\n");
    term.write("\\x1b[42m   fondo   \\x1b[0m");
  }
  window.terms.push(t);
}
window.escribir = (que) => window.terms.forEach(({ term }) => term.write(que));
window.pantallas = () => window.terms.map(({ el }) => el.querySelector(".xterm-screen"));
setTimeout(() => (window.lista = true), 1200);
</script>`;

const deLib = (f) => ["text/javascript", () => modulo(f).replaceAll('from "./letrasVivas"', 'from "/letrasVivas"').replaceAll('from "./pty"', 'from "/pty"')];
const dePaquete = (f) => ["text/javascript", () => readFileSync(join(RAIZ, "node_modules/@xterm", f))];
const ARCHIVOS = {
  "/": ["text/html", () => PAGINA],
  "/xterm.css": ["text/css", () => readFileSync(join(RAIZ, "node_modules/@xterm/xterm/css/xterm.css"))],
  "/xterm.mjs": dePaquete("xterm/lib/xterm.mjs"),
  "/webgl.mjs": dePaquete("addon-webgl/lib/addon-webgl.mjs"),
  "/letrasVivas": deLib("letrasVivas.ts"),
  "/pintorWebgl": deLib("pintorWebgl.ts"),
  "/pty": ["text/javascript", () => "export const anotarRastro = async (q) => void window.rastro.push(q);"],
};
/** Adeorq entera con un Tauri de mentira: trece consolas en la Cabina, y `escribir` les manda
 *  texto por el mismo aviso que usa Rust (`pty-data`). */
const DOBLE = `
localStorage.setItem("adeorq-lang", "es");
localStorage.setItem("adeorq-perfil", JSON.stringify({ hecho: true, clis: ["claude"] }));
localStorage.setItem("adeorq-layout", JSON.stringify({
  panes: Array.from({ length: ${TERMINALES} }, (_, i) => ({ name: "Consola " + i, cwd: "C:\\\\prueba" })),
  cols: Array.from({ length: Math.ceil(${TERMINALES} / 4) }, (_, c) => { const idx = [0, 1, 2, 3].map((k) => c * 4 + k).filter((k) => k < ${TERMINALES}); return { w: 1, hs: idx.map(() => 1), idx }; }),
}));
window.rastro = [];
window.nacidas = [];
const oyen = {};
window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
const contestar = (cmd, a) => {
  if (cmd === "plugin:event|listen") { (oyen[a.event] ??= []).push(a.handler); return a.handler; }
  if (cmd === "plugin:event|unlisten") return null;
  if (cmd === "pty_spawn") { window.nacidas.push(a.id); return null; }
  if (cmd === "anotar_rastro") { window.rastro.push(a.mensaje); return null; }
  if (cmd === "pty_write") return null;
  if (cmd === "list_projects") return [{ name: "prueba", path: "C:\\\\prueba", hasGit: true }];
  throw new Error("sin doble: " + cmd);
};
Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {
  invoke: (cmd, a) => Promise.resolve().then(() => contestar(cmd, a)),
  transformCallback: (cb) => { const id = Math.floor(Math.random() * 1e9); window["_" + id] = cb; return id; },
  convertFileSrc: (r) => r,
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
} });
window.escribir = (data) => window.nacidas.forEach((id) => (oyen["pty-data"] ?? []).forEach((h) => window["_" + h]?.({ event: "pty-data", id: h, payload: { id, data } })));
window.pantallas = () => [...document.querySelectorAll(".pane .xterm-screen")];`;

const TIPOS = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png" };
const servidor = createServer((q, r) => {
  const ruta = q.url.split("?")[0];
  if (APP && ruta === "/adeorq") return void r.writeHead(200, { "content-type": "text/html" }).end(readFileSync(join(APP, "index.html")));
  if (APP && /^\/assets\/[\w.-]+$/.test(ruta) && existsSync(join(APP, ruta)))
    return void r.writeHead(200, { "content-type": TIPOS[extname(ruta)] ?? "application/octet-stream" }).end(readFileSync(join(APP, ruta)));
  const a = ARCHIVOS[ruta];
  if (!a) return void r.writeHead(404).end();
  r.writeHead(200, { "content-type": a[0] }).end(a[1]());
});
await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
const URL_PAGINA = `http://127.0.0.1:${servidor.address().port}/`;

/** Un Edge propio, sin ventana y a prioridad baja, con la gráfica de verdad. */
async function navegador() {
  const perfil = mkdtempSync(join(tmpdir(), "adeorq-letras-"));
  const hijo = spawn(EDGE, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${perfil}`, "--no-first-run", "--mute-audio",
    "--disable-extensions", "--disable-sync", "--ignore-gpu-blocklist", "--window-size=1500,1000",
    ...(process.env.GRAFICA === "potente" ? ["--force_high_performance_gpu"] : []), "about:blank",
  ], { stdio: "ignore" });
  try { setPriority(hijo.pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* va a la normal */ }
  const puerto = await (async () => {
    for (let i = 0; i < 100; i++) {
      const f = join(perfil, "DevToolsActivePort");
      if (existsSync(f)) return readFileSync(f, "utf8").trim().split("\n");
      await dormir(200);
    }
    throw new Error("Edge no abrió su puerto de depuración");
  })();
  const ws = new WebSocket(`ws://127.0.0.1:${puerto[0]}${puerto[1]}`);
  await new Promise((ok, mal) => { ws.onopen = ok; ws.onerror = () => mal(new Error("no conecta con Edge")); });
  let n = 0;
  const esperan = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (!m.id) return;
    const e = esperan.get(m.id);
    esperan.delete(m.id);
    if (m.error) e.mal(new Error(m.error.message));
    else e.ok(m.result);
  };
  const enviar = (method, params = {}, sessionId) =>
    new Promise((ok, mal) => { esperan.set(++n, { ok, mal }); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });
  const cerrar = async () => {
    await Promise.race([enviar("Browser.close").catch(() => {}), dormir(3000)]);
    // Sus procesos sueltan el perfil un poco después de contestar: se insiste hasta borrarlo.
    for (let i = 0; i < 40 && existsSync(perfil); i++) {
      if (i === 15 && hijo.exitCode === null) hijo.kill();
      await dormir(300);
      try { rmSync(perfil, { recursive: true, force: true }); } catch { /* aún lo tiene cogido */ }
    }
    if (existsSync(perfil)) console.log(`(queda sin borrar ${perfil})`);
  };
  return { enviar, cerrar };
}

/** `con`: lo que se le pide a la página de xterm sueltos, o «adeorq», la interfaz entera. */
async function pagina(b, con = "") {
  const app = con === "adeorq";
  const { targetId } = await b.enviar("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await b.enviar("Target.attachToTarget", { targetId, flatten: true });
  await b.enviar("Page.enable", {}, sessionId);
  if (app) await b.enviar("Page.addScriptToEvaluateOnNewDocument", { source: `{${ESPIA}}${DOBLE}` }, sessionId);
  await b.enviar("Page.navigate", { url: URL_PAGINA + (app ? con : con && `?${con}`) }, sessionId);
  const js = async (expression) => {
    const r = await b.enviar("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  /** Una tecla de verdad, por la entrada del navegador. */
  const tecla = async (key, op = {}) => {
    for (const type of ["rawKeyDown", "keyUp"]) await b.enviar("Input.dispatchKeyEvent", { type, key, ...op }, sessionId);
  };
  const teclear = (text) => b.enviar("Input.insertText", { text }, sessionId);
  const pasado = async (que) => { for (let i = 0; i < 150; i++) { if (await js(que)) return true; await dormir(100); } return false; };
  if (app) {
    await pasado(`!!document.querySelector('[data-tab="cabina"]')`);
    await js(`document.querySelector('[data-tab="cabina"]').click()`);
    if (!(await pasado(`nacidas.length >= ${TERMINALES} && pantallas().length >= ${TERMINALES}`))) throw new Error(`la Cabina no abrió sus terminales (${await js("nacidas.length")})`);
    await dormir(1500);
    await js(`for (let k = 0; k < 9; k++) escribir("\\x1b[3" + (k % 7 + 1) + "mrenglon " + k + " abcdefghij\\x1b[0m\\r\\n")`);
    await dormir(700);
  } else await pasado("window.lista === true");
  await dormir(500);
  /** Píxeles de letra de cada terminal, contados en una captura de la página (lo que se
   *  ve, no lo que xterm cree): los que se apartan del color de fondo, que es el más
   *  repetido. El renglón del fondo verde, el décimo, no cuenta. */
  const letras = async (foto) => {
    const { data } = await b.enviar("Page.captureScreenshot", { format: "png" }, sessionId);
    if (FOTOS && foto) writeFileSync(join(FOTOS, `${foto}.png`), Buffer.from(data, "base64"));
    return js(`(async () => {
      const im = new Image(); im.src = "data:image/png;base64,${data}"; await im.decode();
      const c = document.createElement("canvas"); c.width = im.width; c.height = im.height;
      const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(im, 0, 0);
      const k = im.width / innerWidth;
      return window.pantallas().map((el) => {
        const r = el.getBoundingClientRect();
        const alto = window.terms ? r.height * 9 / window.terms[0].term.rows : r.height;
        const d = x.getImageData(r.x * k, r.y * k, Math.max(1, r.width * k), Math.max(1, alto * k)).data;
        const veces = new Map();
        for (let i = 0; i < d.length; i += 4) { const c = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; veces.set(c, (veces.get(c) ?? 0) + 1); }
        const fondo = [...veces].sort((p, q) => q[1] - p[1])[0][0];
        const f = [fondo >> 16, (fondo >> 8) & 255, fondo & 255];
        // Un lienzo que se queda de un solo color que no es el de la terminal también es estar sin letras.
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - f[0]) + Math.abs(d[i + 1] - f[1]) + Math.abs(d[i + 2] - f[2]) > 60) n++;
        return n;
      });
    })()`);
  };
  /** Cuántos píxeles pintados quedan en cada lienzo 2D del atlas: donde está el fallo. */
  const atlas = () => js(`window.lienzos.map((o) => { const c = document.createElement("canvas"); c.width = o.width; c.height = o.height;
    const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(o, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; })`);
  /** Tira el proceso de gráficos y espera a que cada terminal tenga otra vez su WebGL, o a
   *  los 3 s que xterm le da antes de pasarse a pintar sin él. Luego, uno más, por si acaso. */
  const caida = async () => {
    b.enviar("Browser.crashGpuProcess").catch(() => {});
    const listo = () => js(`(() => {
      const de = (q) => sucesos.filter((s) => s[0] === q);
      const caidas = de("webglcontextlost");
      if (!caidas.length) return false;
      return de("webglcontextrestored").length >= ${TERMINALES} || performance.now() - caidas[0][1] > 3500;
    })()`);
    for (let i = 0; i < 100 && !(await listo()); i++) await dormir(200);
    if (!(await listo())) throw new Error(`la gráfica no se ha caído: esto no vale (${resumen(await js("sucesos"))})`);
    await dormir(1200);
  };
  const cerrar = () => b.enviar("Target.closeTarget", { targetId });
  await b.enviar("Performance.enable", {}, sessionId);
  const trabajo = async () => (await b.enviar("Performance.getMetrics", {}, sessionId)).metrics.find((m) => m.name === "TaskDuration").value * 1000;
  return { js, letras, atlas, caida, cerrar, trabajo, tecla, teclear };
}

/** Los avisos juntos: cuántos de cada y cuándo, en ms desde el primero. */
const resumen = (l) => {
  const t0 = l[0]?.[1] ?? 0;
  const por = {};
  for (const [q, t] of l) (por[q] ??= []).push(t - t0);
  return Object.entries(por).map(([q, t]) => `${q} x${t.length} (+${Math.min(...t)}..${Math.max(...t)} ms)`).join(" · ") || "ninguno";
};
// Con sus nueve renglones pasan de 3.500; la letra nueva y el cursor solos, de 60 a 250.
const hayLetras = (n) => n > 1000;
const dice = (l) => `${l.filter(hayLetras).length}/${l.length} con letras (${Math.min(...l)} a ${Math.max(...l)} píxeles)`;
let b = await navegador();
let fallos = 0;
const comprobar = (bien, que) => { console.log(`${bien ? "OK   " : "FALLA"} ${que}`); if (!bien) fallos++; };
try {
  if (REMEDIOS) {
    const casos = {
      "nada": "0",
      "mismo tema otra vez": "terms.forEach(({term}) => term.options.theme = { ...TEMA })",
      "otro tema de letras y vuelta": "terms.forEach(({term}) => term.options.theme = { background: '#2a1d24', foreground: '#ffd0d0' }); await new Promise((r) => setTimeout(r, 500)); terms.forEach(({term}) => term.options.theme = { ...TEMA })",
      "otro tema y vuelta con la Cabina escondida (estás en Ajustes)": "const c = terms.map((t) => t.el); c.forEach((e) => e.style.display = 'none'); await new Promise((r) => setTimeout(r, 300)); terms.forEach(({term}) => term.options.theme = { background: '#2a1d24', foreground: '#ffd0d0' }); await new Promise((r) => setTimeout(r, 500)); terms.forEach(({term}) => term.options.theme = { ...TEMA }); await new Promise((r) => setTimeout(r, 300)); c.forEach((e) => e.style.display = '')",
      "tamaño de letra +1 y vuelta": "terms.forEach(({term}) => term.options.fontSize = 14); await new Promise((r) => setTimeout(r, 500)); terms.forEach(({term}) => term.options.fontSize = 13)",
      "una sola con otro tamaño y vuelta": "terms[0].term.options.fontSize = 14; await new Promise((r) => setTimeout(r, 500)); terms[0].term.options.fontSize = 13",
      "maximizar una (más columnas)": "terms[0].term.resize(60, 14)",
      "recargar la página": "location.reload()",
      "term.refresh en todas": "terms.forEach(({term}) => term.refresh(0, term.rows - 1))",
      "clearTextureAtlas en una": "terms[0].webgl.clearTextureAtlas(); terms.forEach(({term}) => term.refresh(0, term.rows - 1))",
    };
    for (const [nombre, codigo] of Object.entries(casos)) {
      if (process.env.SOLO && !nombre.includes(process.env.SOLO)) continue;
      // Un navegador por caso: con varias caídas seguidas, Chromium le cierra WebGL a la página.
      await b.cerrar();
      b = await navegador();
      const p = await pagina(b);
      const antes = await p.letras(nombre === "nada" ? "antes" : "");
      await p.caida();
      const caido = await p.letras(nombre === "nada" ? "caida" : "");
      const at = await p.atlas();
      await p.js(`(async () => { ${codigo}; })()`);
      await dormir(nombre.startsWith("recargar") ? 4000 : 1200);
      const despues = await p.letras("");
      console.log(`${nombre}\n   antes ${dice(antes)}\n   tras la caída ${dice(caido)}; atlas ${JSON.stringify(at)}; onContextLoss ${await p.js("perdidas")}\n   después ${dice(despues)}`);
      if (nombre === "nada") console.log(`   avisos: ${resumen(await p.js("sucesos"))}`);
      await p.cerrar();
    }
  } else {
    // 1. La caída de verdad, sin tocar nada después.
    let p = await pagina(b, "arreglo");
    const antes = await p.letras("arreglo-antes");
    comprobar(antes.every(hayLetras), `antes: ${dice(antes)}`);
    await p.caida();
    const tras = await p.letras("arreglo-tras-la-caida");
    comprobar(tras.every(hayLetras), `tras caerse la gráfica, solas: ${dice(tras)}`);
    comprobar(await p.js(`sucesos.some(([q]) => q === "2d contextlost")`), "y de verdad se cayó: el lienzo de las letras se perdió (si no, aquí no hay gráfica y la prueba no vale)");
    console.log(`      avisos: ${resumen(await p.js("sucesos"))}\n      rastro: ${(await p.js("rastro")).join(" | ")}`);
    await p.cerrar();

    // 2. Vacías sin que avise nadie (una causa que no conocemos): vuelven al volver tú.
    p = await pagina(b, "arreglo");
    await p.js("vaciar(escribir)");
    const vacias = await p.letras("vaciadas-sin-aviso");
    comprobar(!vacias.some(hayLetras), `vaciado sin aviso, en blanco como en su pantalla: ${dice(vacias)}`);
    await p.js("window.dispatchEvent(new Event('focus'))");
    await dormir(400);
    const foco = await p.letras("vuelve-el-foco");
    comprobar(foco.every(hayLetras), `al volver el foco: ${dice(foco)}`);

    // 3. Y a mano, desde la paleta.
    await p.js("vaciar(escribir)");
    await p.js("arreglo.volverAPintar()");
    await dormir(600);
    const mano = await p.letras("a-mano");
    comprobar(mano.every(hayLetras), `con «Volver a pintar las terminales»: ${dice(mano)}`);
    await p.cerrar();

    // 4. Lo que cuesta, con las terminales llenas.
    p = await pagina(b, "arreglo&lleno");
    const cuesta = async (que, codigo) => {
      const m = [];
      for (let i = 0; i < 7; i++) {
        // Todo el trabajo del hilo de la página en medio segundo, según el propio navegador, y el
        // fotograma más largo. La cita de este se pide ANTES, para que el dibujo caiga detrás.
        const t0 = await p.trabajo();
        const [llamada, hueco] = await p.js(`(async () => {
          const f = new Promise((r) => requestAnimationFrame(() => { const a = performance.now(); const c = new MessageChannel(); c.port1.onmessage = () => r(performance.now() - a); c.port2.postMessage(0); }));
          const t0 = performance.now(); ${codigo}; const llamada = performance.now() - t0;
          const hueco = await f;
          await new Promise((r) => setTimeout(r, 500));
          return [llamada, hueco];
        })()`);
        m.push([llamada, hueco, (await p.trabajo()) - t0]);
      }
      const mitad = (l) => l.sort((x, y) => x - y)[l.length >> 1].toFixed(1);
      console.log(`      ${que}: ${mitad(m.map((x) => x[0]))} ms la llamada, ${mitad(m.map((x) => x[1]))} ms el dibujo (peor ${Math.max(...m.map((x) => x[1])).toFixed(1)}), ${mitad(m.map((x) => x[2]))} ms de trabajo en total`);
    };
    console.log(`      coste con ${TERMINALES} terminales llenas, la mitad de siete pasadas:`);
    await cuesta("nada", "");
    await cuesta("volver el foco (mirar si faltan)", "window.dispatchEvent(new Event('focus'))");
    await cuesta("mil movimientos de ratón", "for (let i = 0; i < 1000; i++) window.dispatchEvent(new PointerEvent('pointermove'))");
    await cuesta("volver a dibujarlas todas", "arreglo.rehacerLetras('medida')");
    await cuesta("a mano (pintores nuevos)", "arreglo.volverAPintar()");
    await p.cerrar();

    // 5. Y en Adeorq entera: su Cabina, su `TerminalPane` y su paleta.
    if (APP) {
      await b.cerrar();
      b = await navegador();
      p = await pagina(b, "adeorq");
      const suyas = await p.letras("adeorq-antes");
      comprobar(suyas.length === TERMINALES && suyas.every(hayLetras), `Adeorq, antes: ${dice(suyas)}`);
      await p.caida();
      const solas = await p.letras("adeorq-tras-la-caida");
      comprobar(solas.every(hayLetras), `Adeorq, tras caerse la gráfica, solas: ${dice(solas)}`);
      console.log(`      rastro: ${(await p.js("rastro.filter((r) => /letras/.test(r))")).join(" | ")}`);
      await p.js("vaciar(escribir)");
      const blancas = await p.letras("adeorq-vaciadas");
      comprobar(!blancas.some(hayLetras), `Adeorq, vaciadas sin aviso: ${dice(blancas)}`);
      await p.tecla("k", { code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 2 });
      await dormir(400);
      await p.teclear("volver a pintar");
      await dormir(300);
      await p.letras("adeorq-paleta");
      const fila = await p.js(`[...document.querySelectorAll(".paleta-fila")].map((f) => f.firstElementChild?.textContent.trim()).join(" | ")`);
      const [, , aunNo] = await p.letras(""); // una que la caja de la paleta no tapa
      await p.tecla("Enter", { code: "Enter", windowsVirtualKeyCode: 13 });
      await dormir(1200);
      const paleta = await p.letras("adeorq-a-mano");
      comprobar(!hayLetras(aunNo) && paleta.every(hayLetras), `Adeorq, con «${fila}» de la paleta: ${dice(paleta)}`);
      await p.cerrar();
    }
  }
  const gpu = await (async () => { const p = await pagina(b); const g = await p.js(`(() => { const gl = document.createElement("canvas").getContext("webgl2"); const e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : "?"; })()`); await p.cerrar(); return g; })();
  console.log(`gráfica: ${gpu}`);
} finally {
  await b.cerrar();
  servidor.close();
}
process.exit(fallos ? 1 : 0);
