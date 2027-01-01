// Banco: elegir una opción de un menú de Claude Code con flechas e Intro.
//
//   pnpm bancos elegir-menu
//
// El 2026-11-30 Munir pulsó «Modo» en el móvil (Shift+Tab) con un permiso en
// pantalla: Claude Code 2.1.332 abrió la caja para enmendar la opción 1 y cada
// número que mandó después se escribió dentro («Yes, 11111111122221221112312212»)
// en vez de elegir. Las pantallas de abajo están copiadas de un panel de verdad
// de ese día. El menú falso hace lo que se midió: con la caja abierta, un número
// se escribe en ella; las flechas mueven el cursor igual; Ctrl+U vacía la caja; e
// Intro elige la opción del cursor.
import { elegirEnMenu, menuEnPantalla } from "../src/lib/elegirEnMenu";
import type { EntradaSelector } from "../src/lib/selectorDeModelo";

declare const process: { exit(codigo: number): never };

let fallos = 0;
function comprueba(titulo: string, cond: boolean, visto?: unknown) {
  if (!cond) {
    fallos++;
    console.log(`FALLA  ${titulo}${visto === undefined ? "" : `\n       visto: ${JSON.stringify(visto)}`}`);
  } else {
    console.log(`ok     ${titulo}`);
  }
}

// ── 1. Las pantallas de verdad ──────────────────────────────────────────────
const CABEZA = [
  "────────────────────────────────────────────────────────────────────────────────",
  " Tool use",
  " Context7 — Resolve-Library-Id Tool: (MCP)",
  "╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌",
  ' libraryName: "vue"',
  "╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌",
  " Do you want to proceed?",
];
const CERRADA = [...CABEZA, " ❯ 1. Yes", "   2. No", "", " Esc to cancel · Tab to amend"];
const ABIERTA = [...CABEZA, " ❯ 1. Yes, tell Claude what to do next", "   2. No", "", " Esc to cancel"];
const ORQUIO = [
  " Do you want to proceed?",
  " ❯ 1. Yes, 11111111122221221112312212",
  "   2. Yes, and don't ask again for playwright — Evaluate JavaScript commands in C:\\proyectos",
  "   3. No",
  "",
  " Esc to cancel",
];
const BASH = [
  " Bash command",
  " touch prueba-permiso.txt && echo creado",
  " Do you want to proceed?",
  " ❯ 1. Yes",
  "   2. Yes, and always allow access to",
  "      C:\\Users\\Muni\\AppData\\Local\\Temp\\claude\\3d9065261b024dea\\572c3eb8-4cba-4c",
  "      56-8923-bddd346e5626\\scratchpad\\permiso-real from this project",
  "   3. Yes, and switch to auto mode · auto mode handles these prompts for you",
  "   4. No",
  "",
  " Esc to cancel · Tab to amend",
];

const cerrada = menuEnPantalla(CERRADA);
comprueba("el permiso cerrado se lee: dos opciones, cursor en la 1, sin caja abierta", cerrada?.opciones.length === 2 && cerrada.opciones[0].cursor && !cerrada.enmienda, cerrada);
comprueba("con la caja abierta se nota (por su pie y por su texto)", menuEnPantalla(ABIERTA)?.enmienda === true, menuEnPantalla(ABIERTA));
comprueba("el de Orquio, con los números dentro, también", menuEnPantalla(ORQUIO)?.enmienda === true && menuEnPantalla(ORQUIO)?.opciones.length === 3, menuEnPantalla(ORQUIO));
comprueba("el de Bash: cuatro opciones aunque la 2 ocupe tres filas", menuEnPantalla(BASH)?.opciones.map((o) => o.n).join("") === "1234", menuEnPantalla(BASH));
comprueba("Codex (cursor «›») no se lleva así: sigue con su número", menuEnPantalla([" › 1. Yes, proceed", "   2. No, and tell Codex what to do differently"]) === null);
comprueba("una lista numerada de un mensaje, sin cursor, no es un menú", menuEnPantalla(["● Tres pasos:", "  1. Uno", "  2. Dos", "  3. Tres", "", "❯ "]) === null);
comprueba("un menú ya contestado, muy arriba, no cuenta", menuEnPantalla([...CERRADA, ...Array.from({ length: 12 }, (_, i) => `● línea ${i}`)]) === null);
comprueba(
  "uno de casillas se marca: se deja al número",
  menuEnPantalla([" ❯ 1. [ ] Rojo", "   2. [✔] Verde", "   3. Type something.", "", " Enter to select · ↑/↓ to navigate · Esc to cancel"])?.casillas === true,
);
comprueba("sin pantalla, nada", menuEnPantalla(null) === null);

// ── 2. El conductor, contra un menú falso ───────────────────────────────────
interface Falso {
  io: EntradaSelector;
  teclas: string[];
  elegida: () => { n: number; texto: string } | null;
  caja: () => string;
}
function menuFalso(etiquetas: string[], o: { cursor?: number; caja?: string | null; pierde?: number } = {}): Falso {
  let cursor = o.cursor ?? 1;
  let caja: string | null = o.caja ?? null;
  let notas = "";
  let elegida: { n: number; texto: string } | null = null;
  let pierde = o.pierde ?? 0;
  const teclas: string[] = [];
  const pantalla = () => {
    if (elegida) return ["● Hecho", "", "❯ "];
    const filas = etiquetas.map((e, i) => {
      const n = i + 1;
      // «Type something.» con el cursor encima es una caja vacía: su texto va en
      // gris, y la pantalla que se lee no trae lo gris.
      if (n === cursor && /^Type something/.test(e)) return ` ❯ ${n}.`;
      const texto = n === cursor && caja !== null ? `${e}, ${caja || "tell Claude what to do next"}` : n !== cursor && n === 1 && notas ? `${e}, ${notas}` : e;
      return `${n === cursor ? " ❯ " : "   "}${n}. ${texto}`;
    });
    return [...CABEZA, ...filas, "", caja !== null ? " Esc to cancel" : " Esc to cancel · Tab to amend"];
  };
  const escribir = async (x: string) => {
    teclas.push(x);
    if (elegida) return;
    if (x === "\x1b[B" || x === "\x1b[A") {
      if (pierde > 0) { pierde--; return; }
      if (caja !== null && cursor === 1) { notas = caja; }
      caja = null;
      cursor = Math.min(etiquetas.length, Math.max(1, cursor + (x === "\x1b[B" ? 1 : -1)));
    } else if (x === "\x15") {
      if (caja !== null) caja = "";
    } else if (x === "\r") {
      elegida = { n: cursor, texto: cursor === 1 ? caja ?? notas : "" };
    } else if (x === "\t" || x === "\x1b[Z") {
      caja = caja ?? "";
    } else if (/^[1-9]$/.test(x)) {
      if (caja !== null) caja += x;
      else elegida = { n: Number(x), texto: "" };
    }
  };
  return { io: { escribir, pantalla, esperar: async () => {} }, teclas, elegida: () => elegida, caja: () => caja ?? notas };
}
const SI_NO = ["Yes", "No"];
const TRES = ["Yes", "Yes, and don't ask again for playwright — Evaluate JavaScript commands in C:\\proyectos", "No"];
const rapido = { entreTeclas: 0, cursor: 5, cada: 1 };

void (async () => {
{
  // Lo de antes, para ver el fallo: el número con la caja abierta.
  const f = menuFalso(TRES, { caja: "" });
  await f.io.escribir("1");
  comprueba("ANTES: con la caja abierta, el «1» tecleado no elige y se escribe dentro", f.elegida() === null && f.caja() === "1", { elegida: f.elegida(), caja: f.caja() });
}
{
  const f = menuFalso(TRES, { caja: "11111111122221221112312212" });
  const r = await elegirEnMenu(f.io, "1", rapido);
  comprueba("el «1» de Orquio: vacía la caja y elige «Yes» sin llevarse los números", r === "elegida" && f.elegida()?.n === 1 && f.elegida()?.texto === "", { r, elegida: f.elegida(), teclas: f.teclas });
}
{
  const f = menuFalso(TRES, { caja: "1111" });
  const r = await elegirEnMenu(f.io, "3", rapido);
  comprueba("el «3» con la caja abierta llega a «No»", r === "elegida" && f.elegida()?.n === 3, { r, elegida: f.elegida(), teclas: f.teclas });
  comprueba("y sin teclear ningún número", !f.teclas.some((x) => /^[1-9]$/.test(x)), f.teclas);
}
{
  const f = menuFalso(SI_NO);
  const r = await elegirEnMenu(f.io, "2", rapido);
  comprueba("cerrado: una flecha abajo e Intro, ni más ni menos", r === "elegida" && f.elegida()?.n === 2 && f.teclas.join("|") === "\x1b[B|\r", { r, teclas: f.teclas });
}
{
  const f = menuFalso(SI_NO);
  const r = await elegirEnMenu(f.io, "1", rapido);
  comprueba("el cursor ya en la 1: solo Intro", r === "elegida" && f.teclas.join("|") === "\r", f.teclas);
}
{
  const f = menuFalso(["Uno", "Dos", "Tres", "Cuatro"], { cursor: 4 });
  const r = await elegirEnMenu(f.io, "2", rapido);
  comprueba("desde abajo, sube", r === "elegida" && f.elegida()?.n === 2, { r, teclas: f.teclas });
}
{
  const f = menuFalso(["Uno", "Dos", "Tres"], { pierde: 1 });
  const r = await elegirEnMenu(f.io, "3", rapido);
  comprueba("una flecha que se pierde se repite: llega a la 3", r === "elegida" && f.elegida()?.n === 3, { r, teclas: f.teclas });
}
{
  const f = menuFalso(["Uno", "Dos"], { pierde: 99 });
  const r = await elegirEnMenu(f.io, "2", rapido);
  comprueba("si el cursor no se mueve nunca: «atascada» y ningún Intro", r === "atascada" && !f.teclas.includes("\r"), { r, teclas: f.teclas });
}
{
  const f = menuFalso(["Rojo", "Verde", "Type something."]);
  const r = await elegirEnMenu(f.io, "3", rapido);
  comprueba("«Type something.»: se queda en ella, sin Intro (el texto lo manda quien llama)", r === "elegida" && !f.teclas.includes("\r") && f.elegida() === null, { r, teclas: f.teclas });
}
{
  const f = menuFalso(["Rojo", "Verde", "Type something."], { cursor: 3 });
  const r = await elegirEnMenu(f.io, "3", rapido);
  comprueba("y si el cursor ya estaba en ella (caja vacía en pantalla): tampoco Intro", r === "elegida" && f.teclas.length === 0, { r, teclas: f.teclas });
  const g = menuFalso(["Rojo", "Verde", "Type something."], { cursor: 3 });
  const r2 = await elegirEnMenu(g.io, "1", rapido);
  comprueba("desde la caja vacía se sube a la 1 y se elige", r2 === "elegida" && g.elegida()?.n === 1, { r2, teclas: g.teclas });
}
{
  // Desde la 2.1.358 se llama «Type something else».
  const f = menuFalso(["Rojo", "Verde", "Type something else"]);
  const r = await elegirEnMenu(f.io, "3", rapido);
  comprueba("«Type something else»: tampoco Intro, que mandaría la respuesta vacía", r === "elegida" && !f.teclas.includes("\r") && f.elegida() === null, { r, teclas: f.teclas });
}
{
  const f = menuFalso(SI_NO);
  comprueba("un número que no está en el menú no se toca", (await elegirEnMenu(f.io, "7", rapido)) === "no-es-menu" && f.teclas.length === 0, f.teclas);
  comprueba("ni una «y»", (await elegirEnMenu(f.io, "y", rapido)) === "no-es-menu" && f.teclas.length === 0, f.teclas);
}
{
  // 14-dic-2026: con «111» en la caja, el permiso no admite respuesta hasta apartarlo.
  const f = menuFalso(SI_NO);
  let apartado = false;
  const teclas: string[] = [];
  const io: EntradaSelector = {
    escribir: async (x) => {
      teclas.push(x);
      if (x === "\x13") apartado = true;
      else await f.io.escribir(x);
    },
    pantalla: () => (apartado ? f.io.pantalla() : [" Do you want to proceed?", "   1. Yes", "   2. No", "❯ 111", " Send or clear your message to answer · ctrl+s to stash"]),
    esperar: async () => {},
  };
  comprueba("con algo escrito en la caja, se aparta y se elige", (await elegirEnMenu(io, "1", rapido)) === "elegida" && teclas[0] === "\x13" && teclas.at(-1) === "\r" && !teclas.includes("1"), teclas);
}
{
  const io: EntradaSelector = { escribir: async () => {}, pantalla: () => null, esperar: async () => {} };
  comprueba("sin pantalla: «no-es-menu», y quien llama teclea el número", (await elegirEnMenu(io, "1", rapido)) === "no-es-menu");
}

console.log(fallos ? `\n${fallos} FALLAN` : "\nTodo bien.");
process.exit(fallos ? 1 : 0);
})();
