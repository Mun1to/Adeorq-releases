// Que `COPILOT_ALLOW_ALL` (y cualquier `entornoDesatendido` de `providers.ts`)
// la vea solo el programa que arranca la terminal, y no la consola que se queda
// abierta cuando sale (`soltarAlSalir`, en `src/lib/arranque.ts`).
//
// La revisión aparte de la 0.9.276 (2026-12-07): la variable iba al entorno de
// la terminal entera, así que al salir Copilot seguía puesta, y un `copilot`
// tecleado después en esa misma terminal nacía con permiso total.
//
// Lanza las tres formas en que Adeorq arranca un CLI, con la variable puesta
// como la pone el panel y un «programa» que apunta lo que recibe:
//   · cmd (`shellCommand`), la de sin encargo en Windows;
//   · PowerShell con encargo (`lineaConEncargo` + `powershellCommand`), donde
//     el `--%` se come el resto de la línea;
//   · bash con encargo, la de Linux y Mac.
// En cada una mira tres cosas: que el programa VE la variable, que le llega el
// encargo entero, y que la consola de después ya no la tiene. Y con la línea
// de antes, que la consola SÍ la tiene: así se sabe que la prueba mide algo.
//
//   node scripts/laboratorio/variable-solo-para-el-programa.mjs
//
// Solo en Windows (bash es el de Git). No toca nada de fuera de su carpeta temporal.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const BASE = join(tmpdir(), `adeorq-variable-${process.pid}`);
mkdirSync(BASE, { recursive: true });
const APUNTE = join(BASE, "recibido.json");
const ECO = join(BASE, "eco.js");
writeFileSync(ECO, `require("fs").writeFileSync(${JSON.stringify(APUNTE)}, JSON.stringify({ argv: process.argv.slice(2), variable: process.env.COPILOT_ALLOW_ALL ?? null }));\n`);

// Las funciones de la app, compiladas al vuelo (lo que usan no importa nada).
const fuente = readFileSync(new URL("../../src/lib/arranque.ts", import.meta.url), "utf8");
const ts = createRequire(import.meta.url)("typescript");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const modulo = join(BASE, "arranque.mjs");
writeFileSync(modulo, js.replace(/^import .*$/gm, ""));
const { lineaConEncargo, soltarAlSalir } = await import(`file:///${modulo.replace(/\\/g, "/")}`);

const VARIABLE = "COPILOT_ALLOW_ALL";
const ENCARGO = 'dile "hola & adiós" | y 100% %PATH%; it’s fine';
const entorno = { ...process.env, [VARIABLE]: "true" };
let fallos = 0;
const dice = (bien, texto, detalle = "") => {
  if (!bien) fallos++;
  console.log(`${bien ? "OK   " : "FALLO"} ${texto}${!bien && detalle ? `  (${detalle})` : ""}`);
};

/** Corre la última pieza del comando como la correría su shell, y luego mira
 *  la variable en esa misma shell. Devuelve lo que recibió el programa y si
 *  la variable seguía puesta después. */
const correr = (forma, linea) => {
  rmSync(APUNTE, { force: true });
  let r;
  if (forma === "cmd") {
    // `/s /c "…"`: cmd quita las comillas de fuera y corre el resto tal cual.
    r = spawnSync("cmd.exe", ["/d", "/s", "/c", `"${linea} & set ${VARIABLE}"`], { env: entorno, encoding: "utf8", windowsVerbatimArguments: true, timeout: 20_000 });
    return { recibido: leer(), despues: new RegExp(`^${VARIABLE}=true`, "m").test(r.stdout), salida: r };
  }
  if (forma === "powershell") {
    r = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-Command", `${linea}\nWrite-Output "despues=[$env:${VARIABLE}]"`], { env: entorno, encoding: "utf8", timeout: 30_000 });
    return { recibido: leer(), despues: /despues=\[true\]/.test(r.stdout), salida: r };
  }
  // bash: en vez de quedarse con `exec bash -i`, dice qué tiene.
  const sinShell = linea.replace(/exec (\S+) -i$/, `echo "despues=[$${VARIABLE}]"`);
  r = spawnSync("bash", ["-lc", sinShell], { env: entorno, encoding: "utf8", timeout: 30_000 });
  return { recibido: leer(), despues: /despues=\[true\]/.test(r.stdout), salida: r };
};
const leer = () => (existsSync(APUNTE) ? JSON.parse(readFileSync(APUNTE, "utf8")) : null);

const ecoBash = ECO.replace(/\\/g, "/");
const FORMAS = [
  // Como `shellCommand(inner)` en Windows, sin encargo.
  { forma: "cmd", comando: ["cmd.exe", "/k", `chcp 65001 >nul && node ${ECO}`], encargo: undefined },
  // Como `powershellCommand(lineaConEncargo(...))` en Windows, con encargo.
  { forma: "powershell", comando: ["powershell.exe", "-NoLogo", "-NoExit", "-Command", lineaConEncargo(`node ${ECO}`, ENCARGO, "powershell")], encargo: ENCARGO },
  // Como `powershellCommand(lineaConEncargo(...))` en Linux, con encargo.
  { forma: "bash", comando: ["bash", "-lc", `${lineaConEncargo(`node ${ecoBash}`, ENCARGO, "bash")}; exec bash -i`], encargo: ENCARGO },
];

for (const { forma, comando, encargo } of FORMAS) {
  const antes = correr(forma, comando.at(-1));
  dice(antes.despues, `${forma}, con la línea de antes: la consola se queda con ${VARIABLE} (la prueba mide algo)`, (antes.salida.stderr || "").trim().slice(0, 160));
  const nuevo = soltarAlSalir(comando, [VARIABLE]);
  dice(nuevo.at(-1) !== comando.at(-1), `${forma}: soltarAlSalir cambia la línea`);
  const ahora = correr(forma, nuevo.at(-1));
  dice(ahora.recibido?.variable === "true", `${forma}: el programa ve ${VARIABLE}=true`, JSON.stringify(ahora.recibido));
  if (encargo) dice(JSON.stringify(ahora.recibido?.argv) === JSON.stringify([encargo]), `${forma}: el encargo llega entero`, JSON.stringify(ahora.recibido?.argv));
  dice(!ahora.despues, `${forma}: al salir el programa, la consola ya no tiene ${VARIABLE}`, `${ahora.salida.stdout}${ahora.salida.stderr}`.trim().slice(0, 200));
}
// Sin nombres, o con un comando que no es de una shell, no se toca.
dice(soltarAlSalir(["cmd.exe", "/k", "x"], []).at(-1) === "x", "sin variables, el comando no cambia");
dice(soltarAlSalir(["claude.exe", "--resume", "x"], [VARIABLE]).at(-1) === "x", "un programa sin shell delante no cambia");

rmSync(BASE, { recursive: true, force: true });
console.log(fallos ? `\n${fallos} en rojo.` : "\nTodo en verde.");
process.exit(fallos ? 1 : 0);
