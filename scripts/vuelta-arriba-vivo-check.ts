// El cable de la vuelta hacia arriba (`lib/vueltaArribaVivo.ts`): lo puro lo mide
// `vuelta-arriba-check`; aquí se mide que `mirar` le pasa de verdad al reloj lo que
// dice la pantalla de cada hija y sus subagentes, y que la línea que se teclea sabe
// quién sigue trabajando.
//
// Corre el módulo de verdad, con su almacén y su registro de terminales. De mentira
// solo hay el reloj, las xterm (filas de texto) y Tauri, que apunta lo que se teclea.
//
//   pnpm bancos vuelta-arriba

declare const require: (m: string) => unknown;
declare const process: { exit(codigo: number): never };

import type { PaneStatus, WorkState } from "../src/lib/pty";
import { CajaDeMentira } from "./caja-de-mentira";

/** Las terminales con una caja que recibe de verdad lo que se le teclea. */
const cajas = new Map<number, CajaDeMentira>();
let fallos = 0;
const rojos: string[] = [];
function ok(nombre: string, cond: boolean, detalle = "") {
  if (!cond) {
    fallos++;
    rojos.push(nombre);
  }
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${cond || !detalle ? "" : ` — ${detalle}`}`);
}

let ahora = 1_800_000_000_000;
Date.now = () => ahora;

/** Lo que contesta Rust a `madres_de_delegadas`, lo que la ventana le dice que ya
    avisó, lo que apunta en el rastro y si la terminal se niega a recibir. */
let deRust: unknown[] = [];
const avisadas: string[] = [];
const rastro: string[] = [];
let ptyFalla = false;
/** Mientras se teclea: la promesa que `pty_send` espera para acabar. */
let tecleandose: Promise<void> | null = null;
const tecleado: Array<{ id: number; texto: string }> = [];
const relojes: Array<{ fn: () => void; ms: number }> = [];
const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = { getItem: () => null, setItem: () => {} };
g.window = {
  setInterval: (fn: () => void, ms: number) => relojes.push({ fn, ms }),
  clearInterval: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string, a: { id?: number; texto?: string; data?: string; enviar?: boolean; hija?: number; ms?: number; mensaje?: string } = {}) => {
      // Al abrirla, la terminal todavía no ha nacido: así contesta Rust de verdad.
      if (cmd === "datos_panel" && sinNacer.delete(Number(a.id))) throw new Error("ese panel no existe");
      if (cmd === "datos_panel") return { cwd: "C:\\x", command: ["claude"] };
      if (cmd === "madres_de_delegadas") return deRust;
      if (cmd === "orden_pendiente") return { herramienta: "Bash", que: "gh release view v1 --json assets", motivo: "Mira qué se ha subido" };
      if (cmd === "entrega_avisada") avisadas.push(`${a.hija}:${a.ms}`);
      if (cmd === "anotar_rastro") rastro.push(a.mensaje ?? "");
      const suya = cajas.get(Number(a.id));
      if (cmd === "pty_write") suya?.recibir(String(a.data));
      if (cmd === "pty_send" && suya && !ptyFalla) {
        if (a.texto) suya.pegar(a.texto);
        if (a.enviar) suya.intro();
      }
      if (cmd === "pty_send" && a.texto) {
        if (ptyFalla) throw new Error("la terminal no contesta");
        tecleado.push({ id: a.id ?? -1, texto: a.texto });
        if (tecleandose) await tecleandose;
      }
      return null;
    },
    transformCallback: () => 0,
  },
};

const { useCabina } = require("../src/lib/cabina") as typeof import("../src/lib/cabina");
const { registrarTerminal } = require("../src/lib/terminales") as typeof import("../src/lib/terminales");
const vivo = require("../src/lib/vueltaArribaVivo") as typeof import("../src/lib/vueltaArribaVivo");
const { conectarAvisosEnCaja } = require("../src/lib/avisoEnCaja") as typeof import("../src/lib/avisoEnCaja");
const { MIRAR_MS, PARADA_MS } = require("../src/lib/vueltaArriba") as typeof import("../src/lib/vueltaArriba");

const MIN = 60_000;
const raya = "─".repeat(78);
const CAJA = [raya, "❯", raya];
const QUIETA = ["✻ Worked for 4s · done 7:58", ...CAJA, "  ⏵⏵ auto mode on (shift+tab to cycle) · ← 5 agents"];
const CON_SHELL = ["✻ Baked for 8m 40s · done 7:32 · 1 shell still running", ...CAJA, "  ⏵⏵ auto mode on · 1 shell · ← 5 agents · ↓ to manage"];

function pantalla(id: number, filas: string[]) {
  const term = {
    rows: filas.length,
    buffer: { active: { baseY: 0, getLine: (y: number) => ({ translateToString: () => filas[y] ?? "" }) } },
  };
  registrarTerminal(id, term as unknown as Parameters<typeof registrarTerminal>[1]);
}
const RAYA_CAJA = "─".repeat(60);
const TRABAJANDO = ["* Hatching… (12s)", ...CAJA, "  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt · ← 5 agents"];
/** Las madres que nacieron ocupadas: al salir de «a_medias», su pantalla se queda quieta. */
const ocupadas = new Set<number>();
function estado(id: number, state: WorkState, extra: Partial<PaneStatus> = {}) {
  if (state !== "a_medias" && ocupadas.delete(id)) pantalla(id, QUIETA);
  useCabina.getState().apuntarEstado({ id, name: `p${id}`, cwd: "C:\\x", agent: true, agentsLive: 0, state, porque: "", ...extra });
}
const respira = () => new Promise<void>((r) => setTimeout(r, 0));
function pasar(ms: number) {
  const miran = relojes.filter((r) => r.ms === MIRAR_MS);
  for (const fin = ahora + ms; ahora < fin; ) {
    ahora += MIRAR_MS;
    for (const r of miran) r.fn();
  }
}
const lineasA = (madre: number) => tecleado.filter((t) => t.id === madre).map((t) => t.texto);

/** Una madre parada en su caja vacía (u ocupada) y una hija suya que acaba de parar. */
const sinNacer = new Set<number>();
async function pareja(madre: number, hija: number, filas: string[] | null, ocupada = false) {
  pantalla(madre, ocupada ? TRABAJANDO : QUIETA);
  estado(madre, ocupada ? "a_medias" : "lista");
  if (ocupada) ocupadas.add(madre);
  vivo.apuntarHija(hija, madre);
  await respira();
  if (filas) pantalla(hija, filas);
  estado(hija, "a_medias");
  estado(hija, "lista");
}

async function main() {
  vivo.conectarVueltaArriba();
  conectarAvisosEnCaja();
  ok("se engancha al reloj de las miradas", relojes.some((r) => r.ms === MIRAR_MS));

  await pareja(101, 102, CON_SHELL);
  pasar(10 * MIN);
  ok("con un shell vivo en su pantalla, diez minutos sin avisar", lineasA(101).length === 0, lineasA(101).join(" | "));
  pantalla(102, QUIETA);
  pasar(PARADA_MS - MIRAR_MS);
  ok("acabado el shell, el minuto cuenta desde entonces", lineasA(101).length === 0, lineasA(101).join(" | "));
  pasar(MIRAR_MS);
  ok("y pasado ese minuto se teclea una línea", lineasA(101).length === 1 && lineasA(101)[0].includes("paró sin entregar"), lineasA(101).join(" | "));
  ok("que manda a read_pane_screen y no ofrece cerrarla", /read_pane_screen/.test(lineasA(101)[0] ?? "") && !/close_pane/.test(lineasA(101)[0] ?? ""), lineasA(101)[0]);

  await pareja(111, 112, QUIETA);
  estado(112, "lista", { agentsLive: 1 });
  pasar(5 * MIN);
  ok("con subagentes fuera (agentsLive) tampoco", lineasA(111).length === 0, lineasA(111).join(" | "));
  estado(112, "lista", { agentsLive: 0 });
  pasar(PARADA_MS);
  ok("y al volver, sí", lineasA(111).length === 1, lineasA(111).join(" | "));

  // La pantalla de una compactación de verdad (35 de 35 miradas de `read_pane_screen`
  // la traían con «to interrupt»): su transcript no cambia y sigue en «lista».
  await pareja(901, 902, ["✽ Compacting conversation… (1m 42s · ↓ 3.2k tokens)", ...CAJA, "  esc to interrupt"]);
  pasar(5 * MIN);
  ok("compactándose no ha parado: cinco minutos sin avisar a su madre", lineasA(901).length === 0, lineasA(901).join(" | "));
  pantalla(902, QUIETA);
  pasar(PARADA_MS - MIRAR_MS);
  ok("acabada la compactación, el minuto cuenta desde entonces", lineasA(901).length === 0, lineasA(901).join(" | "));
  pasar(MIRAR_MS);
  ok("y si de verdad se queda parada, se avisa", lineasA(901).length === 1 && lineasA(901)[0].includes("paró sin entregar"), lineasA(901).join(" | "));

  await pareja(911, 912, ["● El pie dice esc to interrupt mientras trabaja.", "  ● Compacting conversation… es lo que sale al compactar.", ...QUIETA]);
  pasar(PARADA_MS + MIRAR_MS);
  ok("parada citando esas frases en su mensaje, se avisa al minuto", lineasA(911).length === 1 && lineasA(911)[0].includes("paró sin entregar"), lineasA(911).join(" | "));

  await pareja(121, 122, QUIETA, true);
  pasar(PARADA_MS + MIRAR_MS);
  pantalla(122, CON_SHELL);
  pasar(MIRAR_MS);
  estado(121, "lista");
  pasar(3 * MIRAR_MS);
  ok("el aviso que esperaba a la madre se retira si la hija lanza algo de fondo", lineasA(121).length === 0, lineasA(121).join(" | "));

  await pareja(131, 132, QUIETA, true);
  vivo.alEntregar({ hija: 132, madre: 131, estado: "hecho", resumen: "Hero nuevo, con su banco en verde." });
  estado(132, "a_medias");
  estado(131, "lista");
  pasar(2 * MIRAR_MS);
  ok("«hecho» que volvió a trabajar: no se ofrece cerrarla", lineasA(131).length === 1 && !lineasA(131)[0].includes("close_pane"), lineasA(131).join(" | "));

  await pareja(141, 142, CON_SHELL, true);
  vivo.alEntregar({ hija: 142, madre: 141, estado: "hecho", resumen: "Hero nuevo, con su banco en verde." });
  estado(141, "lista");
  pasar(2 * MIRAR_MS);
  ok("«hecho» con un shell vivo: tampoco", lineasA(141).length === 1 && !lineasA(141)[0].includes("close_pane"), lineasA(141).join(" | "));

  await pareja(151, 152, QUIETA, true);
  vivo.alEntregar({ hija: 152, madre: 151, estado: "hecho", resumen: "Hero nuevo, con su banco en verde." });
  estado(151, "lista");
  pasar(2 * MIRAR_MS);
  ok("«hecho» y parada de verdad: sí", lineasA(151).length === 1 && lineasA(151)[0].includes("ciérrala con close_pane"), lineasA(151).join(" | "));

  await pareja(161, 162, CON_SHELL);
  pasar(20 * MIN - MIRAR_MS);
  ok("un servidor que no acaba: a los veinte minutos aún no", lineasA(161).length === 0, lineasA(161).join(" | "));
  pasar(2 * MIRAR_MS);
  ok("y pasados, se apunta pero no se la despierta: no es novedad", lineasA(161).length === 0 && /no traen novedad/.test(vivo.pendientesDe(161)?.porque ?? ""), JSON.stringify(vivo.pendientesDe(161)));
  pasar(69 * MIN);
  ok("ni a los ochenta y nueve minutos, ni queda en el rastro como si algo fallara", lineasA(161).length === 0 && !rastro.some((l) => l.includes("161")), lineasA(161).join(" | "));
  pasar(2 * MIN);
  ok("a la hora y media sí, con una línea que lo dice", lineasA(161).length === 1 && /espera a algo suyo que sigue en marcha \(1 shell[^)]*\) desde hace 90 min; aún no ha entregado/.test(lineasA(161)[0]), lineasA(161).join(" | "));
  ok("sin ofrecer cerrarla", !(lineasA(161)[0] ?? "").includes("close_pane"), lineasA(161)[0]);
  pasar(120 * MIN);
  ok("y no se repite", lineasA(161).length === 1, `${lineasA(161).length}`);

  await pareja(181, 182, CON_SHELL, true);
  pasar(200 * MIN);
  estado(181, "lista");
  pasar(MIRAR_MS);
  ok("con la madre ocupada 200 minutos, la línea dice los minutos de ahora", lineasA(181).length === 1 && lineasA(181)[0].includes("desde hace 200 min"), lineasA(181).join(" | "));

  await pareja(191, 192, QUIETA, true);
  vivo.alEntregar({ hija: 192, madre: 191, estado: "hecho", resumen: "Hero nuevo, con su banco en verde." });
  pantalla(192, ["* Hatching… (12s)", ...CAJA, "  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt · ← 5 agents"]);
  estado(191, "lista");
  pasar(2 * MIRAR_MS);
  ok("«hecho» con «esc to interrupt» en pantalla, aunque el transcript vaya por detrás: no se ofrece cerrarla", lineasA(191).length === 1 && !lineasA(191)[0].includes("close_pane"), lineasA(191).join(" | "));

  await pareja(201, 202, CON_SHELL, true);
  pasar(20 * MIN + MIRAR_MS);
  for (let i = 0; i < 3; i++) {
    estado(202, "a_medias");
    pasar(MIRAR_MS);
    estado(202, "lista");
    pasar(15 * MIN);
  }
  estado(201, "lista");
  pasar(2 * MIRAR_MS);
  ok("a los 65 minutos de fondo la madre, libre, sigue sin despertarse", lineasA(201).length === 0, lineasA(201).join(" | "));
  pasar(26 * MIN);
  ok("el aviso que un turno breve retiró de la cola vuelve con el tope total", lineasA(201).length === 1 && lineasA(201)[0].includes("espera a algo suyo que sigue en marcha"), lineasA(201).join(" | "));

  await pareja(211, 212, CON_SHELL, true);
  await pareja(211, 213, CON_SHELL, true);
  pasar(20 * MIN + MIRAR_MS);
  estado(212, "a_medias");
  pasar(MIRAR_MS);
  estado(211, "lista");
  pasar(2 * MIRAR_MS);
  estado(213, "a_medias");
  pasar(MIRAR_MS);
  estado(213, "lista");
  pasar(90 * MIN);
  ok("de dos en la cola, retirar una no rearma a la otra", lineasA(211).length === 1 && lineasA(211)[0].includes("(panel 213)"), lineasA(211).join(" | "));

  await pareja(171, 172, null);
  pasar(PARADA_MS + MIRAR_MS);
  ok("sin pantalla que leer (sacada a su ventana) se avisa como siempre", lineasA(171).length === 1, lineasA(171).join(" | "));

  // --- juntos: tres hijas de la misma madre (2026-12-23) -------------------------------
  await pareja(411, 412, QUIETA);
  for (const id of [413, 414]) {
    vivo.apuntarHija(id, 411);
    pantalla(id, TRABAJANDO);
    estado(id, "a_medias");
  }
  vivo.alEntregar({ hija: 412, madre: 411, estado: "hecho", resumen: "La primera, con su banco en verde.", ms: 21 });
  pasar(2 * MIN);
  ok("un «hecho» con otras trabajando espera, y se dice", lineasA(411).length === 0 && /quedan otras trabajando/.test(vivo.pendientesDe(411)?.porque ?? ""), JSON.stringify(vivo.pendientesDe(411)));
  vivo.alEntregar({ hija: 413, madre: 411, estado: "hecho", resumen: "La segunda, con su banco en verde.", ms: 22 });
  estado(413, "lista");
  pasar(4 * MIN);
  ok("a los cinco minutos llegan las dos en una línea", lineasA(411).length === 1 && /La primera.*La segunda/.test(lineasA(411)[0]), lineasA(411).join(" | "));
  vivo.alEntregar({ hija: 414, madre: 411, estado: "bloqueada", resumen: "Falta una clave que solo tiene Munir.", ms: 23 });
  pasar(MIN);
  ok("una bloqueada no espera a nadie", lineasA(411).length === 2 && lineasA(411)[1].includes("bloqueada"), lineasA(411).join(" | "));

  // --- lo que le pasa a una hija y ella no puede contar (2026-12-23) --------------------
  await pareja(421, 422, null);
  // Recién nacida, la ventana aún no sabe su conversación: se pide igual, por su panel.
  estado(422, "a_medias");
  estado(422, "pregunta", { porque: "hay un menú en pantalla" });
  await respira();
  pasar(2 * MIRAR_MS);
  ok("al pedir permiso, la madre recibe la orden entera", lineasA(421).length === 1 && lineasA(421)[0].includes("`gh release view v1 --json assets`"), lineasA(421).join(" | "));

  await pareja(431, 432, QUIETA);
  estado(432, "a_medias");
  pasar(MIN);
  ok("con el turno a medias y su caja vacía: al minuto aún no", lineasA(431).length === 0, lineasA(431).join(" | "));
  pasar(MIN + 2 * MIRAR_MS);
  ok("a los dos, se cuenta que se quedó cortada", lineasA(431).length === 1 && lineasA(431)[0].includes("cortada a mitad de su turno"), lineasA(431).join(" | "));
  sinNacer.add(436);
  await pareja(435, 436, QUIETA);
  estado(436, "tuya");
  pasar(MIRAR_MS);
  await respira();
  pasar(2 * MIN + 2 * MIRAR_MS);
  ok("cortada con Esc o al reiniciar consta como «tuya», y se cuenta igual", lineasA(435).length === 1 && lineasA(435)[0].includes("cortada a mitad de su turno"), lineasA(435).join(" | "));
  await pareja(441, 442, TRABAJANDO);
  estado(442, "a_medias");
  pasar(10 * MIN);
  ok("trabajando de verdad, nunca", lineasA(441).length === 0, lineasA(441).join(" | "));

  // --- con 9 filas, Claude Code no pinta el pie ni, con él, «esc to interrupt» (2027-01-01) ----
  // Leída de una 2.1.358 de verdad. Ese día llegaron nueve avisos de «cortada» sobre una
  // terminal que trabajaba, uno cada cuatro minutos.
  const BAJITA = (fila: string) => ["  ⎿  $ cargo test --lib", "", fila, "", "─".repeat(60), "❯ ", "─".repeat(60)];
  const reloj = (k: number) => `* Galloping… (${k >= 20 ? `${Math.floor(k / 20)}m ` : ""}${(k % 20) * 3}s · ↓ 2.6k tokens)`;
  await pareja(461, 462, BAJITA(reloj(1)));
  estado(462, "a_medias");
  for (let k = 2; k < 400; k++) {
    pantalla(462, BAJITA(reloj(k)));
    pasar(MIRAR_MS);
  }
  ok("sin sitio para el pie, su contador dice que trabaja: veinte minutos sin un aviso", lineasA(461).length === 0, lineasA(461).join(" | "));
  // Una herramienta larga sin contador a la vista: la pantalla se mueve igual.
  for (let k = 0; k < 100; k++) {
    pantalla(462, BAJITA(`  compilando ${k}`));
    pasar(MIRAR_MS);
  }
  ok("ni con la salida de una orden moviéndose", lineasA(461).length === 0, lineasA(461).join(" | "));
  pantalla(462, BAJITA("  ⎿  Interrupted · What should Claude do instead?"));
  pasar(2 * MIN - MIRAR_MS);
  ok("se corta de verdad: antes de dos minutos, no", lineasA(461).length === 0);
  pasar(3 * MIRAR_MS);
  ok("y a los dos, se avisa", lineasA(461).length === 1 && lineasA(461)[0].includes("cortada a mitad de su turno"), lineasA(461).join(" | "));
  // Estirar la ventana cambia lo que se ve, y no es noticia.
  pantalla(462, [...BAJITA("  ⎿  Interrupted · What should Claude do instead?"), "", "  ? for shortcuts"]);
  pasar(5 * MIN);
  ok("una vez: cambiar de tamaño no la cuenta otra vez", lineasA(461).length === 1, lineasA(461).join(" | "));
  // Le dicen que siga, trabaja y se vuelve a cortar: eso sí.
  for (let k = 0; k < 20; k++) {
    pantalla(462, BAJITA(reloj(k)));
    pasar(MIRAR_MS);
  }
  pantalla(462, BAJITA("  ⎿  API Error: 500"));
  pasar(2 * MIN + 3 * MIRAR_MS);
  ok("si vuelve a trabajar y se corta otra vez, se cuenta otra vez", lineasA(461).length === 2, lineasA(461).join(" | "));
  // El contador parado no es trabajar: el programa se ha quedado colgado.
  await pareja(471, 472, BAJITA(reloj(7)));
  estado(472, "a_medias");
  pasar(3 * MIN);
  ok("con el contador clavado, se avisa", lineasA(471).length === 1, lineasA(471).join(" | "));

  await pareja(451, 452, QUIETA);
  vivo.alEntregar({ hija: 452, madre: 451, estado: "hecho", resumen: "Hero nuevo, con su banco en verde.", ms: 31 });
  pasar(10 * MIN);
  ok("acabó hace diez minutos: todavía no es una tirada", vivo.quietaDesde(452) === null);
  pasar(15 * MIN);
  ok("a los veinticinco sí, y no se despierta a la madre para eso", vivo.quietaDesde(452) !== null && lineasA(451).length === 1, `${vivo.quietaDesde(452)} ${lineasA(451).length}`);
  vivo.apuntarHija(453, 451);
  pantalla(453, QUIETA);
  estado(453, "a_medias");
  vivo.alEntregar({ hija: 453, madre: 451, estado: "falla", resumen: "No compila y no es cosa mía.", ms: 32 });
  pasar(2 * MIRAR_MS);
  ok("va con el aviso siguiente", lineasA(451).length === 2 && /Sigue abierta sin trabajar la del panel 452 \(2\d min\)/.test(lineasA(451)[1]), lineasA(451)[1]);
  estado(452, "a_medias");
  ok("y si vuelve a trabajar, deja de contar", vivo.quietaDesde(452) === null);

  // --- las entregas llegan siempre, o se ve por qué no (2026-12-23) ---------------------
  await pareja(301, 302, QUIETA, true);
  vivo.alEntregar({ hija: 302, madre: 301, estado: "hecho", resumen: "Cinco webs hechas, en su rama.", ms: 11 });
  pasar(6 * MIN);
  const espera = vivo.pendientesDe(301);
  ok("una entrega que espera se cuenta con su porqué", espera?.n === 1 && /trabajando|acabado/.test(espera.porque), JSON.stringify(espera));
  ok("y a los cinco minutos queda en el rastro, una vez", rastro.filter((l) => l.includes("301")).length === 1, rastro.join(" | "));
  estado(301, "ofrece");
  pasar(2 * MIRAR_MS);
  ok("la madre que acabó preguntando recibe la entrega", lineasA(301).length === 1 && lineasA(301)[0].includes("Cinco webs hechas"), lineasA(301).join(" | "));
  ok("diciéndole que no es la respuesta a su pregunta", /no contesta a lo que preguntaste/.test(lineasA(301)[0] ?? ""), lineasA(301)[0]);
  await respira();
  ok("y Rust sabe que esa entrega ya se avisó", avisadas.includes("302:11"), avisadas.join(","));
  ok("sin nada pendiente", vivo.pendientesDe(301) === null, JSON.stringify(vivo.pendientesDe(301)));

  await pareja(311, 312, QUIETA, true);
  pantalla(311, QUIETA);
  vivo.alEntregar({ hija: 312, madre: 311, estado: "hecho", resumen: "Hecho todo lo del encargo.", ms: 12 });
  pasar(MIRAR_MS);
  ok("cortada con Esc (el disco dice que sigue): no a la primera", lineasA(311).length === 0);
  pasar(3 * MIN);
  ok("pero a los dos minutos con la pantalla igual, sí", lineasA(311).length === 1, lineasA(311).join(" | "));

  await pareja(321, 322, QUIETA, true);
  vivo.alEntregar({ hija: 322, madre: 321, estado: "hecho", resumen: "Hecho todo lo del encargo.", ms: 13 });
  ptyFalla = true;
  estado(321, "lista");
  pasar(MIRAR_MS);
  await respira();
  ptyFalla = false;
  ok("si teclear falla, la entrega no se pierde", (vivo.pendientesDe(321)?.n ?? 0) === 1 && !avisadas.includes("322:13"), JSON.stringify(vivo.pendientesDe(321)));
  pasar(MIN);
  await respira();
  ok("y se reintenta sola", lineasA(321).length === 1 && avisadas.includes("322:13"), lineasA(321).join(" | "));

  // Pasado el tope por hora se tiraba la cola entera, entregas incluidas.
  await pareja(331, 332, QUIETA);
  for (let i = 0; i < 25; i++) {
    vivo.alEntregar({ hija: 332, madre: 331, estado: "hecho", resumen: `Entrega ${i} de la prueba del tope.`, ms: 100 + i });
    pasar(MIN);
  }
  ok("con más de veinte avisos en una hora, el resto espera y se dice", lineasA(331).length === 20 && /hora/.test(vivo.pendientesDe(331)?.porque ?? ""), `${lineasA(331).length} ${JSON.stringify(vivo.pendientesDe(331))}`);
  pasar(60 * MIN);
  ok("y llega cuando vuelve a caber", lineasA(331).length === 21 && lineasA(331)[20].includes("Entrega 24"), `${lineasA(331).length}: ${lineasA(331).at(-1)}`);

  // Tras reiniciar Adeorq la cola de la ventana está vacía: lo que Rust guardó sin avisar vuelve.
  pantalla(341, QUIETA);
  estado(341, "ofrece");
  pantalla(342, QUIETA);
  estado(342, "lista");
  deRust = [{ hija: 342, madre: 341, entrego: true, ultima: { estado: "hecho", ms: 14 }, pendiente: { estado: "hecho", resumen: "Entregada antes de reiniciar.", ms: 14 } }];
  const sincronizar = relojes.find((r) => r.ms === 30_000)!.fn;
  sincronizar();
  await respira();
  pasar(2 * MIRAR_MS);
  await respira();
  ok("una entrega guardada sin avisar llega tras reiniciar", lineasA(341).length === 1 && lineasA(341)[0].includes("Entregada antes de reiniciar"), lineasA(341).join(" | "));
  sincronizar();
  await respira();
  pasar(2 * MIN);
  ok("y no se repite aunque Rust tarde en enterarse", lineasA(341).length === 1, `${lineasA(341).length}`);
  // La resincronización cae mientras se teclea (vista en el laboratorio el 2026-12-23: la madre
  // recibió la misma entrega dos veces).
  {
    let suelta = () => {};
    tecleandose = new Promise<void>((r) => (suelta = r));
    deRust = [{ hija: 342, madre: 341, entrego: true, ultima: { estado: "hecho", ms: 15 }, pendiente: { estado: "hecho", resumen: "La segunda entrega.", ms: 15 } }];
    const antes = lineasA(341).length;
    estado(341, "a_medias");
    estado(341, "lista");
    sincronizar();
    await respira();
    pasar(20 * MIRAR_MS);
    sincronizar();
    await respira();
    suelta();
    tecleandose = null;
    await respira();
    estado(341, "a_medias");
    estado(341, "lista");
    pasar(20 * MIRAR_MS);
    await respira();
    ok("una entrega que se está tecleando no se encola otra vez", lineasA(341).length === antes + 1, lineasA(341).slice(antes).join(" | "));
  }
  deRust = [];

  // La entregada «hecho» que despierta un proceso suyo, y la que recibe otro encargo.
  await pareja(351, 352, QUIETA);
  vivo.alEntregar({ hija: 352, madre: 351, estado: "hecho", resumen: "Anillo hecho, con su vídeo.", ms: ahora });
  pasar(MIN);
  estado(352, "a_medias");
  pasar(MIRAR_MS);
  estado(352, "lista");
  pasar(3 * MIN);
  ok("entregó y la despertó algo suyo: ni «paró sin entregar» ni «no ha entregado»", lineasA(351).length === 1, lineasA(351).join(" | "));
  deRust = [{ hija: 352, madre: 351, entrego: false, encargadaMs: ahora }];
  sincronizar();
  await respira();
  deRust = [];
  estado(352, "a_medias");
  pasar(MIRAR_MS);
  estado(352, "lista");
  pasar(2 * MIN);
  ok("con otro encargo por medio, vuelve a deber su entrega", lineasA(351).length === 2 && lineasA(351)[1].includes("paró sin entregar"), lineasA(351).join(" | "));

  await pareja(361, 362, QUIETA, true);
  vivo.alEntregar({ hija: 362, madre: 361, estado: "bloqueada", resumen: "Sin empezar: falta la copia.", ms: ahora });
  pasar(2 * MIN);
  estado(362, "a_medias");
  estado(361, "lista");
  pasar(2 * MIRAR_MS);
  ok("la entrega de una que ya ha retomado el trabajo dice que es de antes", lineasA(361).length === 1 && /después ha seguido trabajando/.test(lineasA(361)[0]), lineasA(361).join(" | "));

  // 21 y 23-dic: un gancho de la madre rechaza la línea y Claude Code la devuelve a su caja.
  // Allí un Ctrl+U borra una fila, no la caja: con una caja que solo apuntaba el Ctrl+U este
  // caso estaba en verde y el aviso seguía escrito.
  const conCaja = async (madre: number, resumen: string) => {
    await pareja(madre, madre + 1, QUIETA);
    const caja = new CajaDeMentira((t) => t.includes("[adeorq]"));
    cajas.set(madre, caja);
    registrarTerminal(madre, caja.xterm() as unknown as Parameters<typeof registrarTerminal>[1]);
    vivo.alEntregar({ hija: madre + 1, madre, estado: "hecho", resumen, ms: ahora });
    pasar(2 * MIRAR_MS);
    await respira();
    return caja;
  };
  const rato = async (caja: CajaDeMentira, miradas: number) => {
    for (let i = 0; i < miradas; i++) {
      pasar(MIRAR_MS);
      await new Promise<void>((r) => setTimeout(r, 0));
    }
    for (let i = 0; i < 40 && caja.texto; i++) await new Promise<void>((r) => setTimeout(r, 30));
  };
  const rechazada = await conCaja(371, "Hecho lo del gancho, con su prueba, y cuatro cosas más que ocupan otra fila entera de la caja de la madre.");
  ok("rechazada por un gancho, la línea vuelve a la caja de la madre", rechazada.texto.includes("[adeorq]") && rechazada.rechazados.length > 0, rechazada.texto);
  await rato(rechazada, 6);
  ok("y no se queda ahí: la caja acaba vacía", rechazada.texto === "", rechazada.texto);
  ok("sin insistirle al gancho", rechazada.intros <= 2, String(rechazada.intros));
  const mezclada = await conCaja(381, "Hecho lo otro, con su prueba.");
  mezclada.texto += " y esto lo escribo yo";
  const loSuyo = mezclada.texto;
  await rato(mezclada, 20);
  ok("con algo de la persona detrás no se toca", mezclada.texto === loSuyo && !mezclada.teclas.length, mezclada.texto);

  console.log(fallos ? `\n${fallos} FALLOS: ${rojos.join("; ")}` : "\nTODO BIEN");
  process.exit(fallos ? 1 : 0);
}
void main();
