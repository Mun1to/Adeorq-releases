// Elegir una opción de un menú de Claude Code como lo haría una persona: con las
// flechas hasta ella e Intro, mirando la pantalla en cada paso.
//
// Antes se tecleaba su número, que en un menú de Claude Code elige sin Intro. Pero
// Claude Code 2.1.332 (medido el 2026-11-30 en un panel de verdad) deja enmendar
// la opción del cursor de un permiso («Do you want to proceed?»): Tab, y también
// Shift+Tab, la abren como caja de texto («❯ 1. Yes, tell Claude what to do
// next», y el pie pasa de «Esc to cancel · Tab to amend» a «Esc to cancel»). Con
// la caja abierta, cada número se ESCRIBE dentro en vez de elegir. Munir, desde el
// móvil, el 30-nov: pulsó «Modo» (que es Shift+Tab) con un permiso de Orquio en
// pantalla, y sus «1», «2» y «3» acabaron como «Yes, 11111111122221221112312212»,
// con el permiso sin contestar. Las flechas sí mueven con la caja abierta, y
// Ctrl+U la vacía: así que se vacía si está abierta, se baja hasta la opción y,
// con el cursor en ella, Intro.
//
// Solo con el cursor `❯` de Claude Code a la vista. Si no se ve (Codex pinta `›`,
// un menú de casillas, una pregunta s/n, la pantalla sin leer), quien llama sigue
// tecleando el número como siempre.
//
// No sabe de terminales: recibe `escribir`, `pantalla` y `esperar`, como el
// selector de modelo, para probarlo con un menú falso (`scripts/elegir-menu-check.ts`).

import type { EntradaSelector } from "./selectorDeModelo";

export interface OpcionEnPantalla {
  n: number;
  texto: string;
  cursor: boolean;
}

export interface MenuEnPantalla {
  opciones: OpcionEnPantalla[];
  /** La opción del cursor está abierta como caja de texto (Tab o Shift+Tab). */
  enmienda: boolean;
  /** De casillas (`[ ]`, `[✔]`): ahí el número solo marca, y no hay Intro que valga. */
  casillas: boolean;
}

export type Eleccion = "elegida" | "no-es-menu" | "atascada";

// La del cursor puede quedarse sin texto: «Type something.» con el cursor encima
// es una caja vacía, y su «Type something.» en gris no llega (`pantallaDe` quita
// lo gris).
const FILA = /^\s*(❯)?\s*([1-9])\.(?:\s{1,2}(\S.*))?$/;
/** Cuántas filas del final se miran: un permiso con su comando largo cabe. */
const ABAJO = 40;
/** Detrás de la última opción solo puede quedar su pie: más, y es un menú viejo. */
const PIE = 8;
const CASILLA = /^(\[[ xX✔✓]\]|[☐☑☒])/;
const ESCRIBIR = /^Type something( else)?\.?$/i;
const ABAJO_TECLA = "\x1b[B";
const ARRIBA_TECLA = "\x1b[A";
const VACIAR = "\x15";

export const TIEMPOS_MENU = { entreTeclas: 90, cursor: 1500, cada: 60 };

/** El menú que está pidiendo ahora mismo, o `null` si no se ve uno con su cursor. */
export function menuEnPantalla(filas: string[] | null): MenuEnPantalla | null {
  if (!filas?.length) return null;
  const vistas = filas.slice(-ABAJO);
  let opciones: OpcionEnPantalla[] = [];
  let ultima = -1;
  vistas.forEach((linea, i) => {
    const m = FILA.exec(linea.trimEnd());
    if (!m) return;
    const texto = (m[3] ?? "").trim();
    if (!texto && !m[1]) return;
    const n = Number(m[2]);
    // La última tanda que empieza en el 1: más arriba puede haber una lista
    // numerada de un mensaje.
    if (n === 1) opciones = [];
    if (n !== opciones.length + 1) return;
    opciones.push({ n, texto, cursor: Boolean(m[1]) });
    ultima = i;
  });
  if (opciones.length < 2 || ultima < vistas.length - 1 - PIE) return null;
  if (opciones.filter((o) => o.cursor).length !== 1) return null;
  const pie = vistas.slice(ultima + 1).map((l) => l.trim());
  const cursor = opciones.find((o) => o.cursor);
  const enmienda =
    /tell Claude what to do/i.test(cursor?.texto ?? "") ||
    (pie.some((l) => /^(ctrl\+x r to report unwanted prompt · )?esc to cancel$/i.test(l)) && !pie.some((l) => /tab to amend/i.test(l)));
  return { opciones, enmienda, casillas: opciones.some((o) => CASILLA.test(o.texto)) };
}

const PIDE_APARTAR = /clear your message to answer\b.{0,20}ctrl\+s to stash/i;

/** Elige la opción `n` del menú de la pantalla. «no-es-menu»: no se ve un menú
    que se pueda llevar así, y quien llama teclea el número como antes.
    «atascada»: el cursor no llegó a ella, y no se ha pulsado ningún Intro. */
export async function elegirEnMenu(io: EntradaSelector, n: string, t = TIEMPOS_MENU): Promise<Eleccion> {
  if (!/^[1-9]$/.test(n)) return "no-es-menu";
  const meta = Number(n);
  // Con algo escrito en la caja, Claude Code no deja contestar: «Send or clear your message
  // to answer · ctrl+s to stash». El número iba detrás de lo escrito (Munir, 14-dic-2026,
  // tres veces «1» desde el móvil). Se aparta con su Ctrl+S, que lo guarda sin perderlo.
  if (PIDE_APARTAR.test((io.pantalla() ?? []).join(" ").replace(/\s+/g, " "))) {
    await io.escribir("\x13");
    for (let e = 0; e < t.cursor && !menuEnPantalla(io.pantalla()); e += t.cada) await io.esperar(t.cada);
  }
  const menu = menuEnPantalla(io.pantalla());
  const objetivo = menu?.opciones.find((o) => o.n === meta);
  if (!menu || menu.casillas || !objetivo) return "no-es-menu";
  const leer = () => menuEnPantalla(io.pantalla());
  const cursorEn = () => leer()?.opciones.find((o) => o.cursor)?.n ?? -1;
  const pulsar = async (tecla: string) => {
    const desde = cursorEn();
    await io.escribir(tecla);
    for (let espera = 0; espera < t.cursor && cursorEn() === desde; espera += t.cada) await io.esperar(t.cada);
    await io.esperar(t.entreTeclas);
  };
  if (menu.enmienda) {
    // Lo escrito en la caja se iría con el «sí» como instrucción para Claude.
    await io.escribir(VACIAR);
    await io.esperar(t.entreTeclas);
  }
  for (let i = 0; i < 2 * menu.opciones.length; i++) {
    const ahora = cursorEn();
    if (ahora === meta) break;
    if (ahora < 0) return "atascada";
    await pulsar(ahora < meta ? ABAJO_TECLA : ARRIBA_TECLA);
  }
  const final = leer();
  const elegida = final?.opciones.find((o) => o.n === meta);
  if (!elegida?.cursor) return "atascada";
  // «Type something.» se queda escribiendo: el texto y su Intro los manda quien
  // llama. Se mira su nombre de ANTES de llegar, que con el cursor encima es una
  // caja vacía (y vacía ya desde el principio, si el cursor estaba en ella).
  if (!ESCRIBIR.test(objetivo.texto) && objetivo.texto !== "") await io.escribir("\r");
  return "elegida";
}
