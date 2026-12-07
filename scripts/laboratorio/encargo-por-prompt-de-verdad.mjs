// `open_pane` con `prompt` en vez de `brief` arranca con el encargo.
//
// Orquio General, 2026-12-02, 3 de 3: con `prompt`, «Terminal N abierta» y la
// terminal con la caja vacía, parada pero con pinta de trabajar. Rust solo leía
// `brief` (`mcp/campos_open_pane.rs`). Reproducido en la Adeorq de Munir el
// 2026-12-05 con Claude Code 2.1.337: caja vacía a los 12 s.
//
// En una Adeorq aislada, con un `claude` de mentira delante en el PATH que
// imprime los argumentos con los que lo lanzaron y se queda como consola (no
// llega a ningún modelo, no gasta):
//   1. `prompt` con una marca: la marca sale en su pantalla y la respuesta no
//      avisa de nada ignorado;
//   2. `brief` sigue igual;
//   3. un campo que no existe (`task`) sale en la respuesta como no leído.
//
//   cargo build --manifest-path src-tauri/Cargo.toml   (deja C:\ct\debug\adeorq.exe)
//   pnpm dev
//   node scripts/laboratorio/encargo-por-prompt-de-verdad.mjs [exe]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXE, abrirAislada, dormir, hasta } from "./aislada.mjs";

const exe = process.argv[2] ?? EXE;
let fallos = 0;
const dice = (bien, texto, detalle = "") => {
  if (!bien) fallos++;
  console.log(`${bien ? "OK   " : "FALLO"} ${texto}${!bien && detalle ? `  (${detalle})` : ""}`);
};

// El `claude` de mentira: contesta a `--version` (así lo detecta Adeorq) y, si
// no, imprime sus argumentos y se queda como consola.
const doble = join(tmpdir(), `adeorq-claude-de-mentira-${process.pid}`);
mkdirSync(doble, { recursive: true });
writeFileSync(
  join(doble, "claude.cmd"),
  ["@echo off", 'if "%~1"=="--version" (echo 2.1.999 ^(Claude Code^) & exit /b 0)', "echo ARGUMENTOS: %*", "cmd /q /k", ""].join("\r\n"),
);
const clavePath = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";

const puertoMcp = 47_000 + (process.pid % 900);
const a = await abrirAislada({
  nombre: "encargo-prompt",
  puertoMcp,
  depurar: 9850 + (process.pid % 100),
  exe,
  entorno: { [clavePath]: `${doble};${process.env[clavePath] ?? ""}` },
});
try {
  await hasta(() => a.v.js(`(() => { const t = [...document.querySelectorAll(".tab")].find((x) => /Cabina/.test(x.textContent ?? "")); t?.click(); return !!t; })()`), 15_000);
  const agente = a.puente(null);
  await agente.pedir("initialize", { clientInfo: { name: "claude-code" } });
  const idDe = (r) => Number(/(?:Terminal|terminal|panel)\s+(\d+)/.exec(r.texto || "")?.[1]);
  /** Lo que enseña su pantalla, cuando ya salió la línea de argumentos. */
  const pantalla = async (id) => {
    const r = await hasta(async () => {
      const t = (await agente.llamar("read_pane_screen", { paneId: id })).texto ?? "";
      return /ARGUMENTOS:/.test(t) ? t : null;
    }, 20_000, 500);
    return (r ?? "").replace(/\s+/g, " ");
  };

  // 1. Con `prompt`.
  const r1 = await agente.llamar("open_pane", { cli: "claude", cwd: a.demo, name: "Con prompt", prompt: "MARCA-PROMPT-7 lee el encargo y hazlo" });
  const p1 = idDe(r1);
  dice(Number.isFinite(p1), "open_pane con `prompt` abre la terminal", r1.texto?.slice(0, 160) || r1.error);
  const s1 = Number.isFinite(p1) ? await pantalla(p1) : "";
  dice(/MARCA-PROMPT-7/.test(s1), "y arranca con el encargo de `prompt`", s1.slice(0, 200));
  dice(!/No he leído/.test(r1.texto ?? ""), "sin avisar de nada ignorado", r1.texto?.slice(-200));

  // 2. Con `brief`, como siempre.
  const r2 = await agente.llamar("open_pane", { cli: "claude", cwd: a.demo, name: "Con brief", brief: "MARCA-BRIEF-8 lee el encargo y hazlo" });
  const p2 = idDe(r2);
  const s2 = Number.isFinite(p2) ? await pantalla(p2) : "";
  dice(/MARCA-BRIEF-8/.test(s2), "con `brief` arranca con su encargo, como siempre", s2.slice(0, 200));

  // 3. Un campo que no existe se dice.
  const r3 = await agente.llamar("open_pane", { cli: "shell", cwd: a.demo, name: "Con task", task: "esto no se lee" });
  dice(/No he leído `task`/.test(r3.texto ?? ""), "un campo que no existe sale en la respuesta", r3.texto?.slice(-240) || r3.error);

  await dormir(300);
  agente.cerrar();
} finally {
  await a.cerrar();
  rmSync(doble, { recursive: true, force: true });
}
console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
process.exitCode = fallos ? 1 : 0;
