// Las letras de las terminales, en la app compilada y tirando SU proceso de gráficos.
//
// `letras-que-vuelven.mjs` lo hace en un Edge con un Tauri de mentira. Aquí es Adeorq de
// verdad (aislada, ver `aislada.mjs`): terminales de verdad, su WebView y el proceso de
// gráficos de ese WebView, que se busca por la carpeta de esta pasada y se mata por su pid.
// Nunca el de otra Adeorq: si no sale exactamente uno, no se mata nada.
//
//   cargo build --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
//   node scripts/laboratorio/letras-en-la-app.mjs [exe] [carpeta de fotos]
//
// `GRAFICA=potente` pide la dedicada en un equipo con dos; `TERMINALES=6`, cuántas. Con la
// app de una versión sin el arreglo se ve el fallo: no vuelven.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EXE, abrirAislada, dormir, hasta } from "./aislada.mjs";

const exe = process.argv[2] ?? EXE;
const FOTOS = resolve(process.argv[3] ?? tmpdir());
const CUANTAS = Number(process.env.TERMINALES || 6);
const depurar = 9800 + (process.pid % 100);
mkdirSync(FOTOS, { recursive: true });

let fallos = 0;
const comprobar = (bien, que, detalle = "") => {
  console.log(`${bien ? "OK   " : "FALLA"} ${que}${!bien && detalle ? `\n      ${detalle}` : ""}`);
  if (!bien) fallos++;
};
const potente = process.env.GRAFICA === "potente" ? " --force_high_performance_gpu" : "";
const a = await abrirAislada({
  nombre: "letras-app", puertoMcp: 38_000 + (process.pid % 900), depurar, exe, fotos: FOTOS, aparte: true,
  entorno: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${depurar} --remote-allow-origins=* --disable-features=CalculateNativeWinOcclusion${potente}` },
});

/** El proceso de gráficos del WebView de ESTA pasada. */
const grafico = () => {
  const suya = join(a.base, "navegador").replace(/'/g, "''");
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*--type=gpu-process*' -and $_.CommandLine -like '*${suya}*' } | ForEach-Object { $_.ProcessId }`], { encoding: "utf8" });
  return r.stdout.trim().split(/\s+/).filter(Boolean).map(Number);
};

/** Píxeles de letra de cada terminal en una captura: los que se apartan de su color de fondo. */
const letras = async (foto) => {
  const { data } = await a.v.enviar("Page.captureScreenshot", { format: "png" });
  if (foto) await a.foto(null, foto);
  return a.v.js(`(async () => {
    const im = new Image(); im.src = "data:image/png;base64,${data}"; await im.decode();
    const c = document.createElement("canvas"); c.width = im.width; c.height = im.height;
    const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(im, 0, 0);
    const k = im.width / innerWidth;
    return [...document.querySelectorAll(".pane .xterm-screen")].map((el) => {
      const r = el.getBoundingClientRect();
      const d = x.getImageData(r.x * k, r.y * k, Math.max(1, r.width * k), Math.max(1, r.height * k)).data;
      const veces = new Map();
      for (let i = 0; i < d.length; i += 4) { const p = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; veces.set(p, (veces.get(p) ?? 0) + 1); }
      const f = [...veces].sort((p, q) => q[1] - p[1])[0][0];
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - (f >> 16)) + Math.abs(d[i + 1] - ((f >> 8) & 255)) + Math.abs(d[i + 2] - (f & 255)) > 60) n++;
      return n;
    });
  })()`);
};
const dice = (l) => `${l.filter((n) => n > 3000).length}/${l.length} con letras (${l.join(", ")} píxeles)`;
const todas = (l) => l.length === CUANTAS && l.every((n) => n > 3000);
const rastro = () => ["rastro.log", "avisos.log"].map((f) => join(a.base, "datos", "Adeorq", f)).filter(existsSync).map((f) => readFileSync(f, "utf8")).join("\n").split("\n").filter((l) => /letras de \d+ terminal/.test(l));

try {
  // Sin fingir tamaño ni escala: con `setDeviceMetricsOverride` la escala fingida y la de verdad no
  // casan, y xterm borra el lienzo que acaba de pintar (visto el 2026-12-26: en blanco sin caerse nada).
  await hasta(() => a.v.js(`(() => { const t = document.querySelector('[data-tab="cabina"]'); t?.click(); return !!t; })()`), 15_000);
  const agente = a.puente(null, undefined, 40_000);
  await agente.pedir("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "laboratorio", version: "1" } });
  const ids = [];
  for (let i = 1; i <= CUANTAS; i++) {
    const r = await agente.llamar("open_pane", { cli: "shell", cwd: a.demo, name: `Consola ${i}`, brief: "" });
    const id = Number(/Terminal\s+(\d+)/.exec(r.texto ?? "")?.[1]);
    if (!id) throw new Error(`no abrió la ${i}: ${r.texto ?? r.error}`);
    ids.push(id);
  }
  await hasta(() => a.v.js(`document.querySelectorAll(".pane .xterm-screen").length >= ${CUANTAS}`), 30_000);
  await dormir(2500);
  const COSAS = ["carrito", "horarios", "catálogo", "reservas", "avisos", "portada", "precios", "fotos", "idiomas"];
  // Desde un archivo: con la orden entera en la terminal, su línea larga encoge la letra al principio.
  writeFileSync(join(a.demo, "p.txt"), "\ufefffunction prompt { '> ' }; cls; " + COSAS.map((c, i) => `Write-Host -NoNewline -ForegroundColor Green '  bien  '; Write-Host '${c}, ${i + 3} pruebas en ${i * 7 + 12} ms'`).join("; "));
  for (const id of ids) await agente.llamar("send_command", { paneId: id, command: "iex (gc -raw p.txt)" });
  await hasta(async () => todas(await letras()), 20_000, 700);
  await dormir(2000);
  console.log(`gráfica: ${await a.v.js(`(() => { const g = document.createElement("canvas").getContext("webgl2"); const e = g?.getExtension("WEBGL_debug_renderer_info"); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : "sin WebGL"; })()`)}`);
  console.log(`terminales en su proceso aparte: ${a.motor().terminales}`);

  const antes = await letras("app-1-antes.png");
  comprobar(todas(antes), `antes: ${dice(antes)}`);

  for (let vez = 1; vez <= 2; vez++) {
    await a.v.js(`window.__caidas = 0; window.__vueltas = 0; if (!window.__oye) { window.__oye = 1; document.addEventListener("webglcontextlost", () => window.__caidas++, true); document.addEventListener("webglcontextrestored", () => window.__vueltas++, true); } 1`);
    const de = grafico();
    if (de.length !== 1) throw new Error(`no sale un proceso de gráficos y solo uno para esta pasada (${de.join() || "ninguno"}): no se mata nada`);
    const dichas = rastro().length;
    process.kill(de[0]);
    const t0 = Date.now();
    await hasta(() => a.v.js("window.__caidas > 0"), 15_000, 20);
    // Lo que se ve justo después, y desde ahí hasta que están todas.
    const caido = await letras(`app-${vez + 1}a-caida.png`);
    const bien = await hasta(async () => todas(await letras()), 15_000, 100);
    const tardo = Date.now() - t0;
    await dormir(4000);
    const tras = await letras(`app-${vez + 1}b-tras-la-caida.png`);
    const cuenta = JSON.parse(await a.v.js(`JSON.stringify({ caidas: window.__caidas, vueltas: window.__vueltas, normal: document.querySelectorAll(".pane .xterm-rows").length })`));
    comprobar(cuenta.caidas > 0, `caída ${vez}: se cayó de verdad el pintor de ${cuenta.caidas} terminales`);
    console.log(`      justo después: ${dice(caido)}; vuelve el WebGL de ${cuenta.vueltas}, y ${cuenta.normal} pasan a pintar sin él`);
    comprobar(!!bien && todas(tras), `caída ${vez}: vuelven solas en ${(tardo / 1000).toFixed(1)} s como mucho: ${dice(tras)}`);
    const ahora = grafico();
    comprobar(ahora.length === 1 && ahora[0] !== de[0], `caída ${vez}: el WebView lanzó otro proceso de gráficos`, `${de} → ${ahora}`);
    comprobar(rastro().length > dichas, `caída ${vez}: y queda en el registro`, rastro().join("\n"));
  }
  comprobar(a.motor().terminales === CUANTAS, "ninguna terminal se cerró", JSON.stringify(a.motor()));

  // A mano, con la paleta.
  await a.v.enviar("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 2 });
  await a.v.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 2 });
  await dormir(500);
  await a.v.enviar("Input.insertText", { text: "volver a pintar" });
  await dormir(400);
  await a.foto(null, "app-4-paleta.png");
  const fila = await a.v.js(`document.querySelector(".paleta-fila")?.firstElementChild?.textContent.trim() ?? ""`);
  for (const type of ["rawKeyDown", "keyUp"]) await a.v.enviar("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await dormir(1500);
  const mano = await letras();
  comprobar(fila === "Volver a pintar las terminales" && todas(mano), `a mano, con «${fila}»: ${dice(mano)}`);
  console.log(`      después, ${await a.v.js(`document.querySelectorAll(".pane .xterm-rows").length`)} siguen pintando sin WebGL`);
  console.log(rastro().map((l) => `      ${l}`).join("\n"));
} catch (e) {
  comprobar(false, "el laboratorio se cayó", e?.stack ?? e);
} finally {
  await a.cerrar();
}
console.log(fallos ? `\n${fallos} FALLOS` : "\nTodo bien.");
process.exit(fallos ? 1 : 0);
