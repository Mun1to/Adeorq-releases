// Dictarle a una terminal: cómo se parte lo dicho y qué teclas valen.
//
// `lib/dictado.ts`. Un pegado de más de 800 letras Claude Code lo enseña como
// «[Pasted text]» y lo dicho no se podría leer antes de mandarlo; y la tecla de
// dictar no puede ser una que ya use Adeorq (`atajosGlobales.ts`) ni una suelta,
// que es del programa que corre en la terminal.
//
//   pnpm bancos dictado

import { readFileSync } from "node:fs";

declare const require: (ruta: string) => unknown;
const casa = new Map<string, string>();
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), {}),
  localStorage: {
    getItem: (k: string) => casa.get(k) ?? null,
    setItem: (k: string, v: string) => void casa.set(k, v),
    removeItem: (k: string) => void casa.delete(k),
  },
});
const { ATAJO_DE_FABRICA, atajoDictar, ponerAtajoDictar, porQueNoVale, trozosParaPegar } = require("../src/lib/dictado") as typeof import("../src/lib/dictado");

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${detalle ? ` — ${detalle}` : ""}`);
}

const largo = "palabra ".repeat(400).trim();
const trozos = trozosParaPegar(largo);
ok("lo largo va en trozos que Claude Code no pliega", trozos.length > 1 && trozos.every((x) => x.length <= 601), trozos.map((x) => x.length).join());
ok("y no se pierde ni una palabra", trozos.join("").trim() === largo);
ok("lo corto va entero y sin salto de línea", trozosParaPegar(" hola\nqué tal ").join("|") === "hola qué tal ");
ok("sin nada que decir, nada que pegar", trozosParaPegar("  ").length === 0);

ok("la tecla de fábrica vale", porQueNoVale(ATAJO_DE_FABRICA) === "" && atajoDictar() === ATAJO_DE_FABRICA);
ok("una suelta o con Ctrl solo, no", ["H", "Ctrl+H", "Ctrl+C", "Escape"].every((a) => porQueNoVale(a) !== ""));
ok("una tecla F suelta sí", porQueNoVale("F9") === "");
const usadas = [...readFileSync("src/lib/atajosGlobales.ts", "utf8").matchAll(/k === "([a-z])"/g)].map((m) => m[1].toUpperCase());
ok("ninguna de las que usa Adeorq", usadas.length > 3 && !usadas.includes("H") && usadas.every((l) => porQueNoVale(`Ctrl+Shift+${l}`) !== ""), usadas.join());
ponerAtajoDictar("");
ok("quitarla es quitarla", atajoDictar() === "");

process.exit(fallos ? 1 : 0);
