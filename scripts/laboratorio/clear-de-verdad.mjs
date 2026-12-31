// Un `/clear` dentro de una terminal, con la app de verdad y un Claude de mentira.
//
// Munir, 2026-12-31: «Orquio General» salía «finished» en el móvil con la terminal
// trabajando. Había hecho un `/clear` once horas antes, y Adeorq seguía leyendo la
// conversación con la que nació el panel. Lo que se mira:
//   1. tras el `/clear`, el estado, los tokens y la conversación son los de la nueva;
//   2. el tablero guarda la nueva;
//   3. al actualizar Adeorq (la terminal sobrevive) sigue en la nueva;
//   4. al cerrarla y abrirla, se retoma la nueva y no la de antes.
//
// El Claude de mentira se apunta en `~/.claude/sessions/<pid>.json`, como el de verdad,
// y con el fichero `clear` pasa ese registro a otra conversación sin cambiar de proceso.
//
//   cargo build --manifest-path src-tauri/Cargo.toml   (deja C:\ct\debug\adeorq.exe)
//   pnpm dev
//   node scripts/laboratorio/clear-de-verdad.mjs       (o con `en-oculto.ps1`)
//
// Sale con 1 si algo falla.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXE, abrirAislada, dormir, hasta } from "./aislada.mjs";

let fallos = 0;
const dice = (bien, texto, detalle = "") => {
  if (!bien) fallos++;
  console.log(`${bien ? "OK   " : "FALLO"} ${texto}${!bien && detalle ? `  (${String(detalle).slice(0, 500)})` : ""}`);
};

const VIEJA = "0006490e-5bba-4a1e-9a77-0c0ffee00288";
const NUEVA = "0006490e-5bba-4a1e-9a77-0c0ffee00289";
const CLAUDE_FALSO = `import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const aqui = dirname(fileURLToPath(import.meta.url));
const a = process.argv.slice(2);
const i = a.findIndex((x) => x === "--session-id" || x === "--resume");
appendFileSync(join(aqui, "argumentos.log"), JSON.stringify(a) + "\\n");
const registro = join(process.env.USERPROFILE ?? "", ".claude", "sessions", process.pid + ".json");
const apuntar = (id) => {
  mkdirSync(dirname(registro), { recursive: true });
  writeFileSync(registro, JSON.stringify({ pid: process.pid, sessionId: id, cwd: process.cwd(), kind: "interactive" }));
};
apuntar(i >= 0 ? a[i + 1] : "sin");
process.stdout.write("Claude de mentira");
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on("data", () => {});
setInterval(() => {
  if (!existsSync(join(aqui, "clear"))) return;
  rmSync(join(aqui, "clear"), { force: true });
  apuntar("${NUEVA}");
}, 150);
`;

const clavePath = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
const falso = join(tmpdir(), `adeorq-clear-${process.pid}`, "falso");
const a = await abrirAislada({
  nombre: "clear",
  puertoMcp: 47_000 + (process.pid % 900),
  depurar: 9750 + (process.pid % 100),
  exe: EXE,
  aparte: true,
  entorno: { [clavePath]: `${falso};${process.env[clavePath] ?? ""}` },
});
try {
  mkdirSync(falso, { recursive: true });
  writeFileSync(join(falso, "claude-falso.mjs"), CLAUDE_FALSO);
  writeFileSync(join(falso, "claude.cmd"), `@echo off\r\nnode "%~dp0claude-falso.mjs" %*\r\n`);
  const dirT = join(a.base, "casa", ".claude", "projects", a.demo.replace(/[^A-Za-z0-9]/g, "-"));
  mkdirSync(dirT, { recursive: true });
  const escribir = (sid, k, trabajando) =>
    appendFileSync(
      join(dirT, `${sid}.jsonl`),
      JSON.stringify({
        type: "assistant",
        cwd: a.demo,
        sessionId: sid,
        message: {
          model: "claude-opus-5-5",
          role: "assistant",
          content: [trabajando ? { type: "tool_use", id: "t1", name: "Bash", input: { command: "pnpm build" } } : { type: "text", text: "Hecho." }],
          usage: { input_tokens: k * 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
      }) + "\n",
    );
  const arranques = () => (existsSync(join(falso, "argumentos.log")) ? readFileSync(join(falso, "argumentos.log"), "utf8").trim().split("\n") : []);
  const cabina = () =>
    hasta(() => a.v.js(`(() => { const t = [...document.querySelectorAll(".tab")].find((x) => /Cabina/.test(x.textContent ?? "")); t?.click(); return !!document.querySelector("[data-pane-id]"); })()`), 30_000, 500);
  /** La línea de la terminal en `get_active_panes`, de un puente nuevo cada vez: el de antes se va al reiniciar. */
  const linea = async () => {
    const yo = a.puente(null);
    try {
      await yo.pedir("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "laboratorio", version: "1" } });
      const t = (await yo.llamar("get_active_panes", {})).texto ?? "";
      return t.split("\n").find((l) => /^ID: /.test(l)) ?? "";
    } finally {
      yo.cerrar();
    }
  };
  const esLaNueva = (l) => l.includes(NUEVA) && !l.includes(VIEJA) && /Estado: a_medias/.test(l) && /Contexto: 30\.000/.test(l);

  escribir(VIEJA, 200, false);
  await a.v.js(`localStorage.setItem("adeorq-layout", ${JSON.stringify(
    JSON.stringify({ panes: [{ name: "Orquio General", cwd: a.demo, command: ["cmd.exe", "/k", `claude --resume ${VIEJA}`] }], cols: [{ w: 1, hs: [1], idx: [0] }], ocultos: [] }),
  )}); "ok"`);
  await a.v.enviar("Page.reload");
  await dormir(1500);
  await cabina();
  // Con los tokens, que solo salen cuando su Claude ya se apuntó en el registro.
  let l = await hasta(async () => ((l) => /Estado: lista/.test(l) && /Contexto: 200\.000/.test(l) && l.includes(VIEJA) && l)(await linea()), 40_000, 1000);
  dice(!!l, "nace en su conversación: lista y con 200.000 tokens", l || (await linea()));

  // El `/clear`: el mismo proceso, otra conversación, y en ella está trabajando.
  escribir(NUEVA, 30, true);
  writeFileSync(join(falso, "clear"), "");
  const t0 = Date.now();
  l = await hasta(async () => ((l) => esLaNueva(l) && l)(await linea()), 45_000, 1000);
  dice(!!l, "tras el /clear, la terminal es la de la conversación nueva: trabajando y con 30.000 tokens", await linea());
  if (l) console.log(`      a los ${Math.round((Date.now() - t0) / 1000)} s`);
  const tablero = await hasta(async () => ((t) => t.includes(NUEVA) && t)(await a.v.js(`localStorage.getItem("adeorq-layout") ?? ""`)), 10_000, 500);
  dice(!!tablero && !tablero.includes(VIEJA), "el tablero guarda la nueva", await a.v.js(`localStorage.getItem("adeorq-layout") ?? ""`));

  const antes = arranques().length;
  await a.reiniciar({ actualizando: true });
  await cabina();
  l = await hasta(async () => ((l) => esLaNueva(l) && l)(await linea()), 45_000, 1000);
  dice(!!l, "al actualizar Adeorq, la terminal que sobrevive sigue en la nueva", await linea());
  dice(arranques().length === antes, "y sin arrancar otro Claude", arranques().join(" | "));

  await a.reiniciar();
  await cabina();
  await hasta(() => arranques().length > antes, 40_000, 500);
  const ultimo = arranques().at(-1) ?? "";
  dice(arranques().length > antes && ultimo.includes(`"--resume","${NUEVA}"`), "al cerrar Adeorq y abrirla, retoma la nueva", ultimo);
} catch (e) {
  dice(false, "el laboratorio no acabó", e?.stack ?? e);
} finally {
  await a.cerrar();
}
console.log(fallos ? `\n${fallos} FALLAN` : "\nTodo en verde.");
process.exit(fallos ? 1 : 0);
