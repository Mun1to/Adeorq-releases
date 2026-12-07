// Un `claude -p` lanzado desde el Claude Code de una terminal no compacta esa
// terminal: `compactarme` y `entregar` se le niegan.
//
// Orquio General, 2026-11-29 (BUZON): lanzó un agente sin pantalla con
// `claude -p`; al acabar hizo su /fin, llamó a `compactarme` y Adeorq compactó
// SU terminal con el bloque del hijo y le tecleó su «Retomar». El hijo hereda el
// entorno de la terminal, contraseña incluida, y se presentaba como ella. Ahora
// el servidor sube por los padres del proceso que conecta y cuenta los Claude
// Code hasta la terminal (`quien_conecta::claude_dentro_de_claude`).
//
// Con procesos de verdad y sin gastar nada: en una Adeorq aislada, una terminal
// de «Claude» (un `claude.cmd` de mentira que la deja en una consola) y, dentro,
// un `claude.exe` que es una copia de node. Ese `claude.exe` lanza el puente
// `--mcp` de verdad y pide `compactarme`:
//   1. el hijo, un `claude.exe` dentro de otro: se le niega, con el porqué;
//   2. la madre, uno solo: pasa el freno (lo que conteste después es otra cosa).
//
//   cargo build --manifest-path src-tauri/Cargo.toml   (deja C:\ct\debug\adeorq.exe)
//   pnpm dev
//   node scripts/laboratorio/hijo-no-compacta-a-su-madre.mjs [exe]
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXE, abrirAislada, hasta } from "./aislada.mjs";

const exe = process.argv[2] ?? EXE;
let fallos = 0;
const dice = (bien, texto, detalle = "") => {
  if (!bien) fallos++;
  console.log(`${bien ? "OK   " : "FALLO"} ${texto}${!bien && detalle ? `  (${detalle})` : ""}`);
};

const base = join(tmpdir(), `adeorq-hijo-madre-${process.pid}`);
const enPath = join(base, "path");
const aparte = join(base, "bin");
mkdirSync(enPath, { recursive: true });
mkdirSync(aparte, { recursive: true });
// La terminal de «Claude»: contesta a `--version` y se queda como consola.
writeFileSync(join(enPath, "claude.cmd"), ["@echo off", 'if "%~1"=="--version" (echo 2.1.999 ^(Claude Code^) & exit /b 0)', "cmd /q /k", ""].join("\r\n"));
// El `claude.exe` que corre dentro: node con ese nombre, fuera del PATH (si no,
// le ganaría al `.cmd` al abrir la terminal).
const claudeExe = join(aparte, "claude.exe");
copyFileSync(process.execPath, claudeExe);
const hablar = join(base, "hablar.cjs");
writeFileSync(
  hablar,
  `const { spawn } = require("node:child_process");
const [, yo, papel, adeorq, salida] = process.argv;
if (papel === "hijo") {
  // Un claude dentro de otro: el de dentro es quien habla.
  spawn(process.execPath, [yo, "puente", adeorq, salida], { stdio: "inherit" }).on("exit", (c) => process.exit(c ?? 0));
} else {
  const p = spawn(adeorq, ["--mcp"], { env: process.env });
  let buf = "";
  const fin = (texto) => { require("node:fs").writeFileSync(salida, texto); p.kill(); process.exit(0); };
  p.stdout.on("data", (d) => {
    buf += d;
    for (const l of buf.split("\\n").slice(0, -1)) {
      try { const m = JSON.parse(l); if (m.id === 2) fin(m.error ? "ERROR " + m.error.message : (m.result?.content?.[0]?.text ?? "")); } catch {}
    }
    buf = buf.slice(buf.lastIndexOf("\\n") + 1);
  });
  p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "1" } } }) + "\\n");
  setTimeout(() => p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "compactarme", arguments: { mensaje: "prueba del laboratorio", seguir: "" } } }) + "\\n"), 800);
  setTimeout(() => fin("sin respuesta en 15 s"), 15000);
}
`,
);
const clavePath = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";

const a = await abrirAislada({
  nombre: "hijo-madre",
  puertoMcp: 47_000 + (process.pid % 900),
  depurar: 9850 + (process.pid % 100),
  exe,
  entorno: { [clavePath]: `${enPath};${process.env[clavePath] ?? ""}` },
});
try {
  await hasta(() => a.v.js(`(() => { const t = [...document.querySelectorAll(".tab")].find((x) => /Cabina/.test(x.textContent ?? "")); t?.click(); return !!t; })()`), 15_000);
  const agente = a.puente(null);
  await agente.pedir("initialize", { clientInfo: { name: "claude-code" } });
  const r = await agente.llamar("open_pane", { cli: "claude", cwd: a.demo, name: "Madre", brief: "" });
  const madre = Number(/(?:Terminal|terminal|panel)\s+(\d+)/.exec(r.texto || "")?.[1]);
  dice(Number.isFinite(madre), "se abre la terminal de «Claude»", r.texto?.slice(0, 160) || r.error);
  await hasta(async () => />\s*$/.test((await agente.llamar("read_pane_screen", { paneId: madre })).texto ?? ""), 20_000, 500);

  /** Lanza ese papel dentro de la terminal y devuelve lo que contestó el puerto. */
  const pide = async (papel) => {
    const salida = join(base, `respuesta-${papel}.txt`);
    await agente.llamar("send_command", { paneId: madre, command: `"${claudeExe}" "${hablar}" ${papel} "${exe}" "${salida}"` });
    const t = await hasta(() => (existsSync(salida) ? readFileSync(salida, "utf8") : null), 30_000, 500);
    return t ?? "no contestó";
  };

  const hijo = await pide("hijo");
  dice(/corre DENTRO del de esta terminal/.test(hijo), "el hijo (claude dentro de claude) no puede compactar a su madre", hijo.slice(0, 200));
  const deLaMadre = await pide("madre");
  dice(!/corre DENTRO/.test(deLaMadre) && deLaMadre !== "no contestó", "la madre (un solo claude) pasa el freno", deLaMadre.slice(0, 200));
  console.log(`      la madre recibió: ${deLaMadre.slice(0, 160)}`);
  agente.cerrar();
} finally {
  await a.cerrar();
  rmSync(base, { recursive: true, force: true });
}
console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
process.exitCode = fallos ? 1 : 0;
