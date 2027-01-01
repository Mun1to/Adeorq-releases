// Contestar desde el móvil a un permiso de Claude Code, de punta a punta: lo que la
// ventana le cuenta al móvil, lo que la página pinta con eso y lo que le llega a la
// terminal cuando pulsas. Se corre con `node scripts/bancos.mjs permiso-movil`.
//
// Nació el 2027-01-01 de un vídeo de Munir: un permiso en una terminal de 9 filas solo
// enseña «❯ 1. Yes». Nadie lo reconocía como pregunta (hacían falta dos opciones), así que
// el móvil no daba botones, y su «1» salió como mensaje, «[móvil] 1», a la cola: «Press up
// to edit queued messages», y el permiso sin contestar.
//
// Son de verdad `lib/movil.ts` y las funciones de `movil.html`. De mentira, el Tauri y el
// Claude Code (`claude-de-mentira.ts`, que hace lo medido en el de verdad).

import fs from "node:fs";
import path from "node:path";
import { ClaudeDeMentira, PERMISO_DEL_VIDEO, PERMISO_DE_CUATRO, PREGUNTA_DE_COLOR, type DialogoFalso } from "./claude-de-mentira";

let fallos = 0;
function ok(nombre: string, real: boolean, visto?: unknown) {
  if (!real) fallos++;
  console.log(`${real ? "ok  " : "FALLA"} ${nombre}${!real && visto !== undefined ? `\n        visto: ${JSON.stringify(visto)}` : ""}`);
}

const PANEL = 7;
let claude = new ClaudeDeMentira([]);
const g = globalThis as unknown as Record<string, unknown>;
const guardado = new Map<string, string>();
g.localStorage = {
  getItem: (k: string) => guardado.get(k) ?? null,
  setItem: (k: string, v: string) => void guardado.set(k, v),
  removeItem: (k: string) => void guardado.delete(k),
};
g.window = {
  setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
  clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
  dispatchEvent: () => true,
  addEventListener: () => undefined,
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string, a: Record<string, unknown>) => {
      if (cmd === "pty_write") claude.escribir(String(a.data));
      else if (cmd === "pty_send") claude.mandar(String(a.texto));
      else if (cmd === "pty_resize") await claude.tamano(Number(a.cols), Number(a.rows));
      return null;
    },
    transformCallback: () => 0,
  },
};

// El reloj sin freno de `lib/dormir.ts` vive en un `Worker`.
const relojDeFuera = globalThis.setTimeout;
g.Worker = class {
  onmessage: ((e: { data: number }) => void) | null = null;
  postMessage([id, ms]: [number, number]) { relojDeFuera(() => this.onmessage?.({ data: id }), ms); }
};

/* eslint-disable @typescript-eslint/no-require-imports */
const movil = require("../src/lib/movil") as typeof import("../src/lib/movil");
const terminales = require("../src/lib/terminales") as typeof import("../src/lib/terminales");
const { elegirEnPanel } = require("../src/lib/elegirEnPanel") as typeof import("../src/lib/elegirEnPanel");
const { colaDeTamanos } = require("../src/lib/tamanoPty") as typeof import("../src/lib/tamanoPty");
const { resizePty } = require("../src/lib/pty") as typeof import("../src/lib/pty");

// ── La página, tal cual ──
const pagina = fs.readFileSync(path.join("src-tauri", "src", "movil.html"), "utf8").replace(/\r\n/g, "\n");
function trozo(desde: string, hasta: string): string {
  const ini = pagina.indexOf(desde);
  const fin = pagina.indexOf("\n}\n", pagina.indexOf(hasta, ini));
  if (ini < 0 || fin < 0) throw new Error(`no encuentro «${desde}» … «${hasta}» en movil.html`);
  return pagina.slice(ini, fin + 3);
}
const TONO: Record<string, string> = { pregunta: "pregunta", ofrece: "pregunta", a_medias: "trabajando", lista: "termino" };
interface Ahora {
  tipo: string; firma?: string; comando?: string; donde?: string; pregunta?: string; parcial?: boolean;
  contexto?: string[]; opciones?: { n: number; texto: string; escribir?: boolean }[];
}
const { ahoraDe } = new Function("tr", "estadoTerminal", "localStorage", `
  const hoja =${pagina.split("const hoja =")[1].split("\n")[0]}
  const loDeEncima =${pagina.split("const loDeEncima =")[1].split("\n")[0]}
  ${trozo("function loUltimoQuePregunta(", "function ahoraDe(")}
  ${trozo("const RAYA_LLENA =", "function menuDe(")}
  return { ahoraDe };
`)((x: string) => x, (t: { estado: string }) => ["te espera", TONO[t.estado] ?? "cerrada"], g.localStorage) as { ahoraDe: (v: unknown) => Ahora };

/** Lo que dice el estado de un panel cuya pantalla no reconoce nadie: trabajando. */
const exec = {
  panes: () => [{ id: PANEL, title: "claude", project: "Adeorq", cwd: "C:\\proyectos\\Adeorq", state: "a_medias", agent: true }],
  cliDe: () => "claude",
} as unknown as Parameters<typeof movil.atenderPedido>[1];
let peticion = 0;
const pedir = (p: Record<string, unknown>) => movil.atenderPedido({ peticion: ++peticion, panel: PANEL, ...p } as never, exec) as Promise<Record<string, unknown>>;

function montar(cola: DialogoFalso[], cols = 120, filas = 9): ClaudeDeMentira {
  claude = new ClaudeDeMentira(cola, cols, filas);
  terminales.registrarTerminal(PANEL, claude as never);
  terminales.olvidarDialogo(PANEL);
  const cola2 = colaDeTamanos((t) => resizePty(PANEL, t.cols, t.rows));
  (terminales as unknown as { registrarTamano?: (id: number, c: unknown) => void }).registrarTamano?.(PANEL, cola2);
  return claude;
}
/** Abre el móvil en esa terminal: lo que le llega y lo que pinta. */
async function mirar(): Promise<Ahora> {
  const v = await pedir({ clase: "pantalla" });
  if (!v.filas && Array.isArray(v.trozos)) v.filas = (v.trozos as [string][][]).map((l) => l.map((x) => x[0]).join(""));
  return ahoraDe(v);
}
/** Pulsar el botón de una opción, o escribir su número con la pregunta delante. */
const pulsar = (a: Ahora, n: number) => pedir({ clase: "escribir", texto: String(n), menu: true, ...(a.firma ? { firma: a.firma } : {}) });
const textos = (a: Ahora) => a.opciones?.map((o) => o.texto);
const teclas = (c: ClaudeDeMentira) => c.recibido.join("");
const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  // ── 1. El vídeo: 9 filas, una sola opción a la vista ─────────────────────
  let c = montar([PERMISO_DEL_VIDEO]);
  ok("(la pantalla es la del vídeo: «❯ 1. Yes» y «↑ n more lines»)", c.pintar().some((f) => /^ ❯ 1\. Yes$/.test(f)) && !c.pintar().some((f) => /2\. No/.test(f)) && /↑ \d+ more lines/.test(c.pintar()[7]), c.pintar());
  let a = await mirar();
  ok("el permiso recortado sale con sus dos botones", a.tipo === "pregunta" && igual(textos(a), ["Yes", "No"]), a);
  ok("y con la orden entera que va a ejecutar", /^cd \.\/panel-privado && git status .*git push origin HEAD:refs\/heads\/feat\/el-boton-nuevo-del-panel 2>&1 .*nuevo"$/.test(a.comando ?? ""), a.comando);
  ok("y dónde: la carpeta a la que entra", a.donde === "./panel-privado", a.donde);
  ok("sin teclear nada, y la terminal acaba con su tamaño", teclas(c) === "" && c.tamanoPty === "120x9" && c.rows === 9, [c.recibido, c.tamanoPty, c.rows]);
  const antes = c.tamanos.length;
  a = await mirar();
  ok("mirarlo otra vez no la vuelve a agrandar", c.tamanos.length === antes && textos(a)?.length === 2, c.tamanos);

  let r = await pulsar(a, 1);
  ok("el 1 llega como tecla suelta: sin marca, sin pegado y sin Intro", r.ok === true && igual(c.recibido, ["1"]), [r, c.recibido]);
  ok("y contesta el permiso, con la cola vacía", igual(c.elegidas.map((e) => e.n), [1]) && c.mensajes.length === 0, [c.elegidas.length, c.mensajes]);

  c = montar([PERMISO_DEL_VIDEO]);
  r = await pulsar(await mirar(), 2);
  ok("el 2, que en el PC ni se ve, dice que no", r.ok === true && igual(c.elegidas.map((e) => e.n), [2]) && igual(c.recibido, ["2"]), [r, c.recibido]);

  // ── 2. «You can answer in a moment» ──────────────────────────────────────
  c = montar([PERMISO_DEL_VIDEO]);
  c.mandar("[móvil] sigue con eso"); // lo que pasó en el vídeo antes del «1»
  c.recibido = [];
  a = await mirar();
  ok("en ese momento los botones están igual", a.tipo === "pregunta" && textos(a)?.length === 2, a);
  r = await pulsar(a, 1);
  ok("espera a que se pueda y entonces manda la tecla, una vez", r.ok === true && igual(c.recibido, ["1"]) && igual(c.elegidas.map((e) => e.n), [1]), [r, c.recibido, c.caja]);

  c = montar([PERMISO_DEL_VIDEO]);
  a = await mirar();
  c.cae = true; // «en un momento» empieza justo al llegar la tecla
  r = await pulsar(a, 1);
  ok("si el número cae en su caja, lo borra y lo repite una vez", r.ok === true && igual(c.recibido, ["1", "\x7f", "1"]) && c.elegidas.length === 1 && c.caja === "", [r, c.recibido, c.caja]);
  ok("y nunca acaba en la cola", c.mensajes.length === 0, c.mensajes);

  c = montar([PERMISO_DEL_VIDEO]);
  c.sordo = true;
  a = await mirar();
  r = await pulsar(a, 1);
  ok("si no entra, lo dice y no insiste", r.error === "No ha entrado, prueba otra vez." && igual(c.recibido, ["1"]) && c.mensajes.length === 0, [r, c.recibido]);

  // ── 3. Con algo escrito en su caja (su tercer «1» del 14-dic) ─────────────
  c = montar([PERMISO_DEL_VIDEO]);
  c.escribir("borrador a medias");
  c.recibido = [];
  a = await mirar();
  ok("con un borrador en su caja, también salen los botones", textos(a)?.length === 2, a);
  r = await pulsar(a, 2);
  ok("aparta el borrador con Ctrl+S, sin perderlo, y contesta", r.ok === true && igual(c.recibido, ["\x13", "2"]) && c.apartado === "borrador a medias" && c.elegidas[0]?.n === 2, [r, c.recibido, c.apartado]);

  // ── 4. Solo se contesta lo que se ha visto ───────────────────────────────
  const otro: DialogoFalso = { ...PERMISO_DEL_VIDEO, encima: PERMISO_DEL_VIDEO.encima.map((f) => f.replace("git log --oneline -3", "git push --force   ")) };
  c = montar([PERMISO_DEL_VIDEO, otro]);
  a = await mirar();
  const igualDeLejos = c.pintar().join("\n");
  c.cola.shift(); // lo contestan en el PC y sale otro, que recortado se ve idéntico
  ok("(recortados, los dos se ven iguales)", c.pintar().join("\n") === igualDeLejos);
  r = await pulsar(a, 1);
  ok("si detrás hay otro permiso, no lo contesta: lo dice", typeof r.error === "string" && /otra cosa/.test(String(r.error)) && teclas(c) === "" && c.elegidas.length === 0, [r, c.recibido]);
  a = await mirar();
  ok("y el móvil enseña el nuevo", /--force/.test(a.comando ?? ""), a.comando);
  c = montar([PERMISO_DEL_VIDEO]);
  a = await mirar();
  c.cola = [];
  r = await pulsar(a, 1);
  ok("si ya no pregunta nada, no teclea: un «1» suelto sería un mensaje", typeof r.error === "string" && /ya no/.test(String(r.error)) && teclas(c) === "", [r, c.recibido]);
  c = montar([PERMISO_DEL_VIDEO, PERMISO_DEL_VIDEO]);
  r = await pulsar(await mirar(), 1);
  ok("con dos permisos seguidos, un toque contesta uno", c.elegidas.length === 1 && igual(c.recibido, ["1"]), [r, c.recibido]);

  // ── 5. Un mensaje normal ni se pierde ni contesta ─────────────────────────
  for (const [nombre, dialogo] of [["un permiso", PERMISO_DEL_VIDEO], ["una pregunta suya", PREGUNTA_DE_COLOR]] as const) {
    for (const filas of [9, 37]) {
      c = montar([dialogo], 120, filas);
      r = await pedir({ clase: "escribir", texto: "[móvil] sigue con eso" });
      ok(`«sigue con eso» con ${nombre} delante (${filas} filas) no se manda, y se dice`, typeof r.error === "string" && teclas(c) === "" && c.elegidas.length === 0, [r, c.recibido]);
    }
  }
  c = montar([PERMISO_DEL_VIDEO]);
  r = await pedir({ clase: "escribir", texto: "[móvil] 1" });
  ok("ni un «1» con la marca, que es lo que mandaba el móvil", typeof r.error === "string" && c.mensajes.length === 0 && teclas(c) === "", [r, c.recibido]);
  c = montar([]);
  r = await pedir({ clase: "escribir", texto: "[móvil] sigue con eso" });
  ok("sin nada delante, el mensaje llega como siempre", r.ok === true && igual(c.mensajes, ["[móvil] sigue con eso"]), [r, c.mensajes]);

  // ── 6. Otros tamaños y otros diálogos ────────────────────────────────────
  for (const [cols, filas] of [[76, 37], [76, 12], [100, 6], [42, 9]]) {
    c = montar([PERMISO_DEL_VIDEO], cols, filas);
    a = await mirar();
    r = await pulsar(a, 2);
    ok(`a ${cols}x${filas}: dos botones, la orden entera y el 2 contesta`, igual(textos(a), ["Yes", "No"]) && a.comando === PERMISO_DEL_VIDEO.encima[3].slice(2) && r.ok === true && c.elegidas[0]?.n === 2, [a, r, c.recibido]);
  }
  for (const filas of [37, 10, 9]) {
    c = montar([PERMISO_DE_CUATRO], 100, filas);
    a = await mirar();
    r = await pulsar(a, 4);
    ok(`un permiso de cuatro opciones a ${filas} filas: las cuatro, y la 4 dice que no`, a.opciones?.length === 4 && a.opciones[1].texto === "Yes, and always allow access to C:\\proyectos\\una-carpeta-de-nombre-largo\\con-otra-dentro-también-larga\\la-demo-nueva from this project" && c.elegidas[0]?.n === 4, [a.opciones, r, c.recibido]);
  }
  for (const filas of [37, 9]) {
    c = montar([PREGUNTA_DE_COLOR], 100, filas);
    a = await mirar();
    ok(`una pregunta suya a ${filas} filas sale entera`, a.pregunta === "¿Qué color le ponemos al botón de enviar?" && a.opciones?.length === 4 && a.opciones[3].escribir === true, a);
    r = await pulsar(a, 2);
    ok("  y se contesta con su número", r.ok === true && c.elegidas[0]?.n === 2, [r, c.recibido]);
    c = montar([PREGUNTA_DE_COLOR], 100, filas);
    a = await mirar();
    r = await pulsar(a, 4);
    const r2 = await pedir({ clase: "escribir", texto: "Turquesa", menu: true });
    ok("  y con la tuya: su número y el texto", r.ok === true && r2.ok === true && c.elegidas[0]?.texto === "Turquesa" && c.mensajes.length === 0, [r, r2, c.recibido]);
  }

  // ── 7. Con la opción abierta para enmendar (Orquio, 30-nov) ───────────────
  c = montar([PERMISO_DEL_VIDEO]);
  a = await mirar();
  c.escribir("\t1");
  c.recibido = [];
  r = await pulsar(await mirar(), 2);
  ok("con la enmienda abierta a 9 filas, el 2 dice que no y no se escribe dentro", r.ok === true && c.elegidas[0]?.n === 2 && c.elegidas[0]?.texto === "", [r, c.recibido, c.elegidas]);

  // ── 7b. Sin poder agrandarla (en su propia ventana): se dice, y no se contesta a ciegas ─
  c = montar([PERMISO_DEL_VIDEO]);
  terminales.olvidarTerminal(PANEL);
  terminales.ponerFoto(PANEL, c.pintar());
  const suelta = await pedir({ clase: "pantalla" }) as { estado?: string; dialogo?: { faltan?: boolean; firma?: string } };
  r = await pedir({ clase: "escribir", texto: "1", menu: true, firma: suelta.dialogo?.firma });
  ok("en su propia ventana dice que faltan opciones, y un «1» no contesta", suelta.estado === "pregunta" && suelta.dialogo?.faltan === true && typeof r.error === "string" && teclas(c) === "", [suelta.dialogo, r, c.recibido]);
  terminales.ponerFoto(PANEL, null);

  // ── 7c. Lo que encontró la revisión del 2027-01-01 ───────────────────────
  const LARGA = " && echo una-cola-igual-en-las-dos".repeat(14);
  const conOrden = (orden: string): DialogoFalso => ({ ...PERMISO_DEL_VIDEO, encima: PERMISO_DEL_VIDEO.encima.map((f) => (f.startsWith("$ ") ? `$ ${orden}${LARGA}` : f)) });
  c = montar([conOrden("rm -rf ./cache")], 120, 13);
  c.clasico = true;
  a = await mirar();
  ok("sin pantalla alternativa, la orden se lee entera de su historial", /^rm -rf \.\/cache && /.test(a.comando ?? "") && a.parcial === false && textos(a)?.length === 2, a);
  const vista = a;
  const otra = montar([conOrden("rm -rf C:/otra-cosa")], 120, 13);
  otra.clasico = true;
  r = await pulsar(vista, 1);
  ok("y el «sí» a una no vale para otra que acaba igual", /otra cosa/.test(String(r.error)) && teclas(otra) === "", [r, otra.recibido]);

  c = montar([PERMISO_DEL_VIDEO], 76, 37);
  r = await pedir({ clase: "escribir", texto: "1", menu: true });
  ok("un número sin decir a qué contesta no toca un permiso que no se ha visto", /otra cosa/.test(String(r.error)) && teclas(c) === "", [r, c.recibido]);

  c = montar([PREGUNTA_DE_COLOR], 100, 37);
  a = await mirar();
  await pulsar(a, 4);
  r = await pulsar(a, 4);
  const texto2 = await pedir({ clase: "escribir", texto: "Turquesa", menu: true });
  ok("«Escribir otra respuesta» ya abierta: repetirlo no se atasca", r.ok === true && texto2.ok === true && c.elegidas[0]?.texto === "Turquesa", [r, texto2, c.recibido]);

  c = montar([PERMISO_DEL_VIDEO]);
  c.subido = true;
  a = await mirar();
  ok("subido en el PC y sin poder leerlo, se dice, sin botones", a.tipo === "pregunta" && a.opciones?.length === 0, a);
  const vueltas = c.tamanos.length;
  await mirar();
  ok("  y no se agranda en cada vuelta a quien está leyendo", c.tamanos.length === vueltas, c.tamanos);

  // Con la ventana tapada, que es cuando se usa el móvil, el navegador frena sus relojes.
  const libre = globalThis.setTimeout;
  const frenado = ((f: () => void, ms = 0) => libre(f, Math.max(4000, ms))) as unknown as typeof setTimeout;
  (g.window as { setTimeout: unknown }).setTimeout = frenado;
  globalThis.setTimeout = frenado;
  c = montar([PERMISO_DEL_VIDEO]);
  let desde = Date.now();
  a = await mirar();
  r = await pulsar(a, 2);
  ok("con los relojes de la ventana frenados, se lee y se contesta igual", textos(a)?.length === 2 && r.ok === true && c.rows === 9 && Date.now() - desde < 4000, [Date.now() - desde, r]);
  globalThis.setTimeout = libre;
  (g.window as { setTimeout: unknown }).setTimeout = (f: () => void, ms: number) => libre(f, ms);

  // ── 8. El mismo permiso, contestado desde la barra del PC o por otro agente ─
  c = montar([PERMISO_DEL_VIDEO]);
  let e = await elegirEnPanel(PANEL, "2");
  ok("elegirEnPanel con el permiso a 9 filas: elige la que no se ve", e === "elegida" && c.elegidas[0]?.n === 2, [e, c.recibido]);
  c = montar([PERMISO_DEL_VIDEO], 76, 37);
  e = await elegirEnPanel(PANEL, "2");
  ok("y entero, con las flechas e Intro de siempre", e === "elegida" && c.elegidas[0]?.n === 2 && c.recibido.at(-1) === "\r", [e, c.recibido]);

  console.log(fallos === 0 ? "\nTODO BIEN" : `\n${fallos} FALLOS`);
  (globalThis as unknown as { process: { exit: (n: number) => never } }).process.exit(fallos ? 1 : 0);
}

void main();
