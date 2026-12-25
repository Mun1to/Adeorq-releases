// Hablar en vez de escribir, entero y de verdad: la página del móvil a 390 px con
// un archivo de audio por micrófono, y el micrófono de una terminal en el PC, en
// una Adeorq aislada (`aislada.mjs`) hasta ver el texto en la terminal.
//
// No suena nada ni se abre el micrófono de esta máquina. El audio lo pones tú y
// NO entra en git: es la voz de una persona.
//
//   cargo build --manifest-path src-tauri/Cargo.toml   y   pnpm dev
//   node scripts/laboratorio/hablar-de-verdad.mjs <audio.wav 16 kHz mono> <carpeta de fotos> [vocript|whisper|nada] [exe]
//
// Con «nada» no hay modelo: se ve el aviso, se BAJA el de verdad (425 MB) a la
// casa falsa y se dicta con él. Sin móvil.
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EXE, abrirAislada, dormir, hasta } from "./aislada.mjs";

const WAV = resolve(process.argv[2] ?? "");
const FOTOS = resolve(process.argv[3] || tmpdir());
const MOTOR = process.argv[4] || "vocript";
const exe = process.argv[5] || EXE;
const PUERTO_MOVIL = 4397;
const B = `http://127.0.0.1:${PUERTO_MOVIL}`;
const BRAVE = "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe";
const SEGUNDOS = (statSync(WAV).size - 44) / 32000;
mkdirSync(FOTOS, { recursive: true });

const fallos = [];
const debe = (bien, que, detalle = "") => {
  console.log(`${bien ? "bien" : "MAL "}  ${que}${detalle ? `  (${String(detalle).slice(0, 260)})` : ""}`);
  if (!bien) fallos.push(que);
};
function playwrightCore() {
  const npx = join(process.env.LOCALAPPDATA ?? "", "npm-cache", "_npx");
  for (const d of existsSync(npx) ? readdirSync(npx) : []) {
    const p = join(npx, d, "node_modules", "playwright-core");
    if (existsSync(join(p, "package.json"))) return p;
  }
  throw new Error(`no encuentro playwright-core en ${npx}`);
}

const aparte = mkdtempSync(join(tmpdir(), "adeorq-hablar-"));
// Un programa que hace de agente: enseña lo que le llega y cuándo hay un Intro.
const caja = join(aparte, "caja.mjs");
writeFileSync(caja, `process.stdin.setRawMode(true); process.stdout.write("\\x1b[?2004hLISTA\\r\\n");
process.stdin.on("data", (d) => { const s = String(d).replace(/\\x1b\\[20[01]~/g, ""); if (!/^\\x1b/.test(s)) process.stdout.write(s.replace(/\\r/g, "<INTRO>\\r\\n")); });
`);
const entorno = { ADEORQ_MOVIL_PUERTO: String(PUERTO_MOVIL), ADEORQ_MICRO_WAV: WAV };
// Sin VoCript a la vista solo queda el whisper que ya haya en el PC.
if (MOTOR !== "vocript") entorno.APPDATA = join(aparte, "sin-vocript");

const a = await abrirAislada({ nombre: "hablar", puertoMcp: 3197, depurar: 9397, exe, entorno, fotos: FOTOS,
  // El whisper de este PC, enlazado y no copiado: al recoger la casa falsa se va
  // el enlace y el suyo sigue donde estaba.
  sembrar: (d) => {
    const suyo = join(process.env.LOCALAPPDATA, "Adeorq", "whisper");
    if (MOTOR !== "whisper") return;
    mkdirSync(join(d, "whisper"), { recursive: true });
    for (const f of readdirSync(suyo, { withFileTypes: true })) if (f.isFile()) linkSync(join(suyo, f.name), join(d, "whisper", f.name));
  },
});
/** Los procesos que cuelgan de la app: cuántos son de voz y cuánto ocupan, en MB. */
const deVoz = () => {
  const s = execFileSync("powershell", ["-NoProfile", "-Command",
    `Get-CimInstance Win32_Process | ? { $_.ParentProcessId -eq ${a.pid()} -and ($_.CommandLine -match '--voz' -or $_.Name -match 'whisper|parakeet') } | % { "$($_.Name)|$([math]::Round($_.WorkingSetSize/1MB))|$([math]::Round($_.PageFileUsage/1KB))" }`], { encoding: "utf8" });
  return s.trim().split(/\r?\n/).filter(Boolean);
};
let navegador;
try {
  const { v, demo } = a;
  const inv = (c, x = {}) => v.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(x)}).then((r) => JSON.stringify(r ?? null), (m) => "ERROR " + m)`);
  const voz = JSON.parse(await inv("voz_estado"));
  debe(voz.modelo === (MOTOR === "nada" ? "" : MOTOR), `el motor es ${MOTOR}`, JSON.stringify(voz));
  debe(deVoz().length === 0, "sin hablar no hay ningún proceso de voz", deVoz().join());

  const agente = a.puente(null);
  await agente.pedir("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "laboratorio", version: "1" } });
  const r = await agente.llamar("open_pane", { cli: "shell", cwd: demo, name: "Prueba de voz", brief: "" });
  const id = Number(/^Terminal (\d+) abierta/.exec(r.texto ?? "")?.[1]);
  if (!id) throw new Error(`no abrió el panel: ${r.texto ?? r.error}`);
  await hasta(() => v.js(`!!document.querySelector('[data-pane-id="${id}"] .xterm-helper-textarea')`), 30_000, 500);
  const pantalla = async () => (await agente.llamar("read_pane_screen", { paneId: id })).texto ?? "";
  await dormir(2500);
  await inv("pty_write", { id, data: `& '${process.execPath}' '${caja}'\r` });
  debe(await hasta(async () => /LISTA/.test(await pantalla()), 15_000, 400), "la terminal de prueba espera");

  // ── En el PC ──────────────────────────────────────────────────────────────
  const fotoPc = async (f) => a.foto(await v.js(`(() => { const r = document.documentElement.getBoundingClientRect(); return { x: 0, y: 0, width: r.width, height: r.height }; })()`), f);
  const boton = `document.querySelector('[data-pane-id="${id}"] .pane-micro')`;
  debe(await v.js(`!!${boton}`), "hay micrófono arriba de la terminal");
  const ir = (sel, que) => v.js(`[...document.querySelectorAll(${JSON.stringify(sel)})].find((b) => b.textContent.trim().startsWith(${JSON.stringify(que)}))?.click(), 1`);
  await ir("button", "Cabina");
  await dormir(900);
  await fotoPc(`pc-reposo-${MOTOR}.png`);
  if (MOTOR === "nada") {
    await v.js(`${boton}.click(), 1`);
    await hasta(() => v.js(`!!document.querySelector(".voz-tira .voz-hecho")`), 5000, 50);
    await dormir(400);
    await fotoPc("pc-falta.png");
    await v.js(`document.querySelector(".voz-tira .voz-hecho").click(), 1`);
    await dormir(4000);
    await fotoPc("pc-bajando.png");
    const desde = Date.now();
    const listo = await hasta(async () => JSON.parse(await inv("voz_estado")).modelo === "parakeet", 240_000, 1000);
    debe(Boolean(listo), `el modelo se baja y pasa su huella en ${Math.round((Date.now() - desde) / 1000)} s`, await inv("voz_estado"));
    await dormir(500);
    await fotoPc("pc-bajado.png");
    await v.js(`document.querySelector(".voz-tira .voz-fuera").click(), 1`);
  }
  await v.js(`${boton}.click(), 1`);
  await hasta(() => v.js(`!!document.querySelector('[data-pane-id="${id}"] .voz-hecho')`), 5000, 50);
  await dormir(1500);
  await fotoPc(`pc-grabando-${MOTOR}.png`);
  await dormir(Math.max(0, SEGUNDOS * 1000 - 1300));
  const t0 = Date.now();
  await v.js(`${boton}.click(), 1`);
  let maxima = 0;
  const texto = await hasta(async () => { const p = await pantalla(); return /LISTA\s+\S+/.test(p) ? p : null; }, 90_000, 60);
  const tardo = Date.now() - t0;
  const visto = (texto ?? "").split("LISTA").pop();
  debe(Boolean(texto) && !/<INTRO>/.test(visto), `dictado en el PC: ${(tardo / 1000).toFixed(2)} s desde soltar, sin Intro`, visto.replace(/\s+/g, " ").trim());
  console.log("      proceso|MB|MB reservados:", deVoz().join(" ; ") || "ninguno");
  await fotoPc(`pc-escrito-${MOTOR}.png`);

  await ir("button", "Ajustes");
  await dormir(900);
  await ir("button", "Atajos");
  await dormir(900);
  await fotoPc(`pc-ajustes-${MOTOR}.png`);
  await ir("button", "Cabina");
  await dormir(600);

  // Esc cancela, y no le llega al agente.
  const antes = await pantalla();
  await v.js(`${boton}.click(), 1`);
  await dormir(900);
  await v.js(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })), 1`);
  await dormir(1500);
  debe((await pantalla()) === antes && !(await v.js(`!!document.querySelector(".voz-tira")`)), "Esc cancela y no escribe nada");

  // En una terminal estrecha la tira cabe entera.
  await v.enviar("Emulation.setDeviceMetricsOverride", { width: 1000, height: 760, deviceScaleFactor: 1, mobile: false });
  await dormir(900);
  await v.js(`${boton}.click(), 1`);
  await dormir(1300);
  await fotoPc(`pc-estrecha-${MOTOR}.png`);
  debe(await v.js(`(() => { const t = document.querySelector(".voz-tira"); return !!t && t.scrollWidth <= t.clientWidth + 1; })()`), "en una terminal estrecha la tira no se sale");
  await v.js(`document.querySelector(".voz-tira .voz-fuera").click(), 1`);
  await v.enviar("Emulation.clearDeviceMetricsOverride");

  // ── En el móvil ───────────────────────────────────────────────────────────
  if (MOTOR !== "nada") {
    await inv("movil_encender", { encendido: true });
    const codigo = JSON.parse(await inv("movil_emparejar")).valor;
    const { clave } = await (await fetch(`${B}/api/emparejar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo, nombre: "Laboratorio" }) })).json();
    const { chromium } = createRequire(import.meta.url)(playwrightCore());
    navegador = await chromium.launch({ executablePath: BRAVE, headless: true, args: ["--mute-audio", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${WAV}`] });
    const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark", permissions: ["microphone"] });
    const movil = await ctx.newPage();
    const quejas = [];
    movil.on("pageerror", (e) => quejas.push(String(e)));
    movil.on("console", (m) => m.type() === "error" && quejas.push(m.text()));
    await movil.goto(`${B}/`);
    await movil.evaluate((c) => localStorage.setItem("adeorq-movil-clave", c), clave);
    await movil.goto(`${B}/?r=1`);
    await movil.waitForSelector("#decir");
    await movil.screenshot({ path: join(FOTOS, `movil-inicio-${MOTOR}.png`) });
    const arranque = (await (await fetch(`${B}/api/terminales`, { headers: { Authorization: `Bearer ${clave}` } })).json()).arranque;
    await movil.evaluate(([panel, arranque]) => ir({ vista: "terminal", panel, arranque, nombre: "Prueba de voz" }), [id, arranque]);
    await movil.waitForSelector("#caja .hablar");
    await dormir(1500);
    await movil.screenshot({ path: join(FOTOS, `movil-reposo-${MOTOR}.png`) });
    const linea = () => movil.$eval("#caja", (c) => c.getBoundingClientRect().height);
    const alto = await linea();
    await movil.click("#caja .hablar");
    await movil.waitForSelector('#caja .voz[data-fase="oyendo"]', { timeout: 10_000 });
    await dormir(2200);
    await movil.screenshot({ path: join(FOTOS, `movil-grabando-${MOTOR}.png`) });
    debe(Math.abs((await linea()) - alto) < 2, "la caja no cambia de alto al grabar", `${alto} y ${await linea()}`);
    await dormir(Math.max(0, SEGUNDOS * 1000 - 2000));
    const t1 = Date.now();
    await movil.click("#caja .voz .enviar");
    await dormir(250);
    await movil.screenshot({ path: join(FOTOS, `movil-escribiendo-${MOTOR}.png`) });
    const llegado = await hasta(async () => { const p = await pantalla(); return /\[m[óo]vil\].*<INTRO>/.test(p.replace(/\s+/g, "")) ? p : null; }, 90_000, 60);
    debe(Boolean(llegado), `dictado en el móvil: ${((Date.now() - t1) / 1000).toFixed(2)} s desde soltar, con [móvil] y su Intro`, (llegado ?? (await pantalla())).split("LISTA").pop().replace(/\s+/g, " ").trim().slice(-250));
    await dormir(1500);
    await movil.screenshot({ path: join(FOTOS, `movil-mandado-${MOTOR}.png`) });
    // En claro y en el inicio, donde la caja es de una sola fila.
    await movil.emulateMedia({ colorScheme: "light" });
    await movil.evaluate(() => ir({ vista: "lista" }));
    await movil.waitForSelector("#decir");
    await dormir(700);
    await movil.click("#nueva .hablar");
    await movil.waitForSelector('#nueva .voz[data-fase="oyendo"]');
    await dormir(1500);
    await movil.screenshot({ path: join(FOTOS, `movil-inicio-grabando-${MOTOR}.png`) });
    await movil.evaluate(([panel, arranque]) => ir({ vista: "terminal", panel, arranque }), [id, arranque]);
    await movil.waitForSelector("#caja .hablar");
    await dormir(1000);
    await movil.screenshot({ path: join(FOTOS, `movil-claro-${MOTOR}.png`) });
    // Cancelar no manda nada.
    const p1 = await pantalla();
    await movil.click("#caja .hablar");
    await movil.waitForSelector('#caja .voz[data-fase="oyendo"]');
    await dormir(1200);
    await movil.click("#caja .voz-fuera");
    await dormir(1500);
    debe((await pantalla()) === p1 && !(await movil.$("#caja .voz")), "cancelar en el móvil no manda nada");
    debe(!quejas.length, "la página del móvil no se queja", quejas.join(" · "));
  }
  const restos = readdirSync(join(a.base, "datos"), { recursive: true }).concat(readdirSync(tmpdir())).filter((f) => /adeorq.*voz.*\.wav$|dictado.*\.wav$/i.test(String(f)));
  debe(!restos.length, "no queda ningún audio en disco", restos.join());

  if (MOTOR === "vocript") {
    debe(deVoz().length === 1, "recién hablado el motor sigue cargado", deVoz().join());
    debe(await hasta(() => !deVoz().length, 80_000, 3000), "y al minuto se ha ido solo");
  }
  console.log("rastro:\n" + readFileSync(join(a.base, "datos", "Adeorq", "avisos.log"), "utf8").split("\n").filter((l) => /voz|dictado/i.test(l)).join("\n"));
} catch (e) {
  debe(false, "el laboratorio se cayó", e?.stack ?? e);
} finally {
  await navegador?.close().catch(() => {});
  await a.cerrar();
  rmSync(aparte, { recursive: true, force: true });
}
console.log(fallos.length ? `\n${fallos.length} fallos` : "\nTodo en verde.");
process.exit(fallos.length ? 1 : 0);
