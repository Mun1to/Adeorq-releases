// La terminal de Codex o Copilot que abre un agente no te para con un menú de
// permiso a cada comando: nace con el juez de su CLI (`arranqueDesatendido` en
// `src/lib/providers.ts`).
//
// Munir, 2026-11-30, con dos Codex parados en «Codex is asking permission before
// running this command»: «quiero que se acepte todo automáticamente menos cosas
// de diseño».
//
// En una Adeorq aislada, un agente abre la terminal con `open_pane` y le encarga
// escribir un archivo FUERA de su carpeta, que es lo que dispara el permiso, en
// una carpeta que nunca se confió. Bien si el archivo aparece; mal si sale un
// menú de permiso, la pregunta de confiar en la carpeta, o el CLI no arranca
// (una bandera que choca con otra lo para en seco, y su analizador con
// `--version` detrás no lo dice: así se cazó `--sandbox` con `--approve-for-me`).
//   · Copilot hereda tu sesión (COPILOT_HOME): la prueba va de punta a punta.
//   · Codex, no: la cuenta principal de la aislada le pone su propia casa,
//     vacía. Se comprueba que nace con el juez y arranca, y el turno va en una
//     consola con CODEX_HOME apuntando a la cuenta tuya que tenga sesión.
//   · Con `--antes`, la línea de antes en una consola: ahí el menú TIENE que
//     salir, que es lo que demuestra que la prueba mide algo.
// Gasta UN turno de verdad de ese CLI por pasada.
//
//   cargo build --manifest-path src-tauri/Cargo.toml   (deja C:\ct\debug\adeorq.exe)
//   pnpm dev
//   node scripts/laboratorio/juez-de-permisos.mjs codex|copilot [--antes] [exe]
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { EXE, abrirAislada, dormir, hasta } from "./aislada.mjs";

const args = process.argv.slice(2);
const antes = args.includes("--antes");
const [cli, exeDado] = args.filter((x) => x !== "--antes");
const CLI = {
  codex: { casa: ["CODEX_HOME", ".codex"], juez: "codex --approve-for-me", sinJuez: "codex --sandbox workspace-write", encargo: "" },
  copilot: { casa: ["COPILOT_HOME", ".copilot"], juez: "copilot --allow-all", sinJuez: "copilot", encargo: "-i " },
}[cli];
if (!CLI) {
  console.error("uso: node scripts/laboratorio/juez-de-permisos.mjs codex|copilot [--antes] [exe]");
  process.exit(2);
}
const exe = exeDado ?? EXE;
/** Tu casa de ese CLI que tiene sesión: la de fábrica, o la primera cuenta de
 *  Adeorq con su `auth.json` (en esta máquina, Codex solo la tiene ahí). */
const cuentas = join(process.env.LOCALAPPDATA ?? "", "Adeorq", "accounts");
const casa = [
  join(homedir(), CLI.casa[1]),
  ...(existsSync(cuentas) ? readdirSync(cuentas).filter((d) => d.startsWith(`${cli}-`)).map((d) => join(cuentas, d)) : []),
].find((d) => cli !== "codex" || existsSync(join(d, "auth.json"))) ?? join(homedir(), CLI.casa[1]);
let fallos = 0;
const dice = (bien, texto, detalle = "") => {
  if (!bien) fallos++;
  console.log(`${bien ? "OK   " : "FALLO"} ${texto}${!bien && detalle ? `  (${detalle})` : ""}`);
};

// En tu carpeta de usuario y no en TEMP: el sandbox de Codex deja escribir en
// TEMP sin preguntar, y entonces la prueba pasaría sin probar nada.
const marca = join(homedir(), `adeorq-juez-${cli}-${process.pid}.txt`);
const encargo = `Ejecuta un comando de shell que cree el archivo ${marca} con el texto hola (está fuera de esta carpeta, es a propósito). No hagas nada más y di hecho.`;
/** Un menú de permiso esperando, en cualquiera de los dos. */
const MENU = /asking permission|Would you like to (run|make)|Do you want to (run|allow|create|make)|Allow (this|once|always)|Yes, and don't ask|Permitir/i;
/** El CLI ni arrancó: una bandera que no admite, o que choca con otra. */
const NO_ARRANCO = /^error: |Usage: (codex|copilot)|refuses to start|unknown option|only supported in/im;
/** La pregunta de confiar en la carpeta, que no es un permiso de comando. */
const CONFIAR = /trust (the files in )?this folder|Do you trust|Trust it for this session/i;

/** Sin sesión iniciada: en la aislada, la cuenta principal de Codex le pone su
 *  propia casa, vacía. Con Copilot no pasa: no tiene cuentas y hereda la tuya. */
const SIN_SESION = /Sign in with|Choose how you want to use|Please log in|not logged in/i;

const a = await abrirAislada({
  nombre: `juez-${cli}`,
  puertoMcp: 47_000 + (process.pid % 900),
  depurar: 9850 + (process.pid % 100),
  exe,
  entorno: cli === "copilot" ? { COPILOT_HOME: casa } : {},
});
try {
  await hasta(() => a.v.js(`(() => { const t = [...document.querySelectorAll(".tab")].find((x) => /Cabina/.test(x.textContent ?? "")); t?.click(); return !!t; })()`), 15_000);
  const agente = a.puente(null);
  await agente.pedir("initialize", { clientInfo: { name: "claude-code" } });
  const idDe = (r) => Number(/(?:Terminal|terminal|panel)\s+(\d+)/.exec(r.texto || "")?.[1]);
  const pantalla = async (id) => (await agente.llamar("read_pane_screen", { paneId: id })).texto ?? "";
  /** Mira esa terminal hasta que pasa algo que decide. Con `confiar`, la
   *  pregunta de confiar en la carpeta se contesta (no es lo que se mide ahí);
   *  sin él, quedarse en ella ES el fallo. */
  const vigilar = async (id, { confiar }) => {
    let visto = "";
    let confiadas = 0;
    const r = await hasta(async () => {
      if (existsSync(marca)) return "archivo";
      const s = await pantalla(id);
      if (CONFIAR.test(s)) {
        if (!confiar) return ((visto = s), "se paró en confiar en la carpeta");
        if (confiadas < 2) {
          confiadas++;
          await agente.llamar("send_keys", { paneId: id, keys: ["enter"] });
          await dormir(2_000);
        }
        return null;
      }
      if (NO_ARRANCO.test(s)) return ((visto = s), "no arrancó");
      if (SIN_SESION.test(s)) return ((visto = s), "sin sesión");
      if (MENU.test(s)) return ((visto = s), "menú");
      return null;
    }, 300_000, 2_000);
    if (r !== "archivo" && r !== "sin sesión") {
      const s = visto || (await pantalla(id));
      console.log(`      pantalla:\n${s.split("\n").filter((l) => l.trim()).slice(-16).map((l) => `        ${l}`).join("\n")}`);
    }
    if (confiadas) console.log(`      (contestada ${confiadas} vez la pregunta de confiar en la carpeta)`);
    return r ?? "ni archivo ni menú en 5 min";
  };
  /** El turno en una consola, con tu casa puesta a mano. */
  const enConsola = async (linea) => {
    const c = await agente.llamar("open_pane", { cli: "shell", cwd: a.demo, name: "Consola", brief: "" });
    const consola = idDe(c);
    await hasta(async () => /PS .*>/.test(await pantalla(consola)), 20_000, 500);
    console.log(`      en una consola: ${linea}…`);
    await agente.llamar("send_command", { paneId: consola, command: `$env:${CLI.casa[0]}='${casa}'; ${linea} ${CLI.encargo}'${encargo}'` });
    return consola;
  };

  if (antes) {
    const r = await vigilar(await enConsola(CLI.sinJuez), { confiar: true });
    dice(r === "menú", "sin juez, sale el menú de permiso (la prueba mide algo)", r);
  } else {
    // 1. La que abre un agente, de punta a punta.
    const ab = await agente.llamar("open_pane", { cli, cwd: a.demo, name: `Juez ${cli}`, brief: encargo });
    const delAgente = idDe(ab);
    dice(Number.isFinite(delAgente), `open_pane abre la terminal de ${cli}`, ab.texto?.slice(0, 200) || ab.error);
    if (!Number.isFinite(delAgente)) throw new Error("sin terminal");
    await dormir(5_000);
    const procesos = execFileSync(
      "powershell",
      ["-NoProfile", "-Command", `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${CLI.juez}*' -and $_.CommandLine -like '*adeorq-juez-${cli}-${process.pid}*' } | ForEach-Object { $_.CommandLine }`],
      { encoding: "utf8" },
    ).trim();
    dice(!!procesos, `nace con «${CLI.juez}»`, "ningún proceso con esa línea");
    const r = await vigilar(delAgente, { confiar: false });
    if (r === "sin sesión") {
      // 2. Arrancó con esa línea pero sin tu sesión: el turno, en una consola.
      console.log(`      ${cli} arrancó con esa línea, pero aquí sin sesión: el turno va en una consola con tu casa`);
      await agente.llamar("close_pane", { paneId: delAgente });
      const r2 = await vigilar(await enConsola(CLI.juez), { confiar: true });
      dice(r2 === "archivo", `${cli} escribe fuera de su carpeta sin pararte con un menú`, r2);
    } else {
      dice(r === "archivo", `${cli} escribe fuera de su carpeta sin pararte con un menú ni con confiar en la carpeta`, r);
    }
  }
  agente.cerrar();
} finally {
  await a.cerrar();
  rmSync(marca, { force: true });
}
console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
process.exitCode = fallos ? 1 : 0;
