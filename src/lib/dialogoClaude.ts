// El diálogo de Claude Code que espera respuesta (un permiso o una pregunta suya), leído
// de la pantalla aunque salga recortado, y cómo se contesta con su número.
//
// Nació el 2027-01-01 de un vídeo de Munir: con 9 filas, Claude Code 2.1.358 solo enseña
// «❯ 1. Yes» y «↑ 7 more lines». Todo lo que leía un menú pedía ver dos opciones, así que
// nadie lo reconocía: el panel decía «trabajando», el móvil no daba botones y su «1» iba a
// la cola como mensaje. Aquí se reconoce por lo que no se recorta nunca: su pie («esc to
// cancel») en la última fila, y encima la opción del cursor.
//
// Medido con el programa de verdad ese día (`scripts/claude-de-mentira.ts` lo imita):
//   - un número elige sin Intro, también las opciones que no se ven;
//   - con algo en su caja no deja contestar («Send or clear your message to answer ·
//     ctrl+s to stash») y el número se escribe detrás; Ctrl+S lo aparta sin perderlo;
//   - tras mandar o apartar algo, «You can answer in a moment» (unos 0,7 s): un número en
//     ese rato cae en la caja, y deja el permiso bloqueado;
//   - con la opción del cursor abierta (Tab) el número se escribe dentro: ahí, flechas;
//   - subido con la rueda, el diálogo ni se ve: «Waiting for your answer (ctrl+end) ↓».
//
// Esto solo lo reconoce, y va en el arranque (`reglasPantalla.ts`). Contestarlo está en
// `contestarDialogo.ts`, y leerlo entero de un panel, agrandándolo un instante, en
// `dialogoPanel.ts`: se cargan al usarlos. Banco: `scripts/permiso-movil-check.ts`.

import type { OpcionEnPantalla } from "./elegirEnMenu";

export interface DialogoClaude {
  clase: "permiso" | "pregunta";
  /** «abierto»: se puede contestar ya. «momento»: en un momento. «con-texto»: hay algo
   *  escrito en su caja. «subido»: está más abajo de lo que se ve. */
  estado: "abierto" | "momento" | "con-texto" | "subido";
  /** Las que se ven. Con el diálogo recortado puede ser solo la del cursor, o ninguna. */
  opciones: OpcionEnPantalla[];
  /** No se ve entero: faltan filas, opciones o las dos cosas. */
  recortado: boolean;
  /** Falta algo de lo que dice, aunque sus opciones se vean todas: recortado, el principio
   *  por encima de la pantalla, o un «… (+30 more lines)» dentro de la orden. */
  incompleto: boolean;
  /** Cuántas filas dice que tapa; 0 si no lo dice. */
  tapadas: number;
  /** La del cursor puede estar abierta como caja de texto: un número se escribiría dentro. */
  enCaja: boolean;
  /** Sus filas, de la raya de arriba a la última opción, sin el pie. */
  filas: string[];
  /** Lo que dice, para saber si es el mismo: ni el cursor, ni las casillas, ni el ancho. */
  firma: string;
}

const OPCION = /^\s*([❯>]|[↑↓])?\s*([1-9])\.(?:\s{1,2}(\S.*))?$/;
const RAYA = /^\s*[╭┌]?─{8,}/;
/** Un trozo de la orden que se calla: «… (+30 more lines)». */
const CALLADAS = /…\s*\(\+(\d+) more lines?\)/;
const PUNTOS = /^\s*╌{8,}\s*$/;
const NOTA = /^\s{12,}\S/;
/** «↑ 7 more lines», «+3 more options», o las dos en una. */
const TAPA = /^\s*(?:[↑↓]\s*(\d+) more lines?)?(?:\s*·\s*)?(?:\+(\d+) more options?)?\s*$/;
const HAY_TEXTO = /^\s*Send or clear your message to answer\b/i;
const EN_UN_MOMENTO = /^\s*You can answer in a moment\b/i;
const MAS_ABAJO = /Waiting for your answer \(ctrl\+end\)\s*↓?\s*$/i;
/** Los menús que abre quien está al teclado (`/model`, `/resume`) y los que se confirman
 *  con Intro: no son una pregunta que se conteste con un número. */
const DE_OTRO = /enter to (?!select\b|submit\b)\w+|this session only|type to search|esc to (?!cancel\b)\w+/i;
const DE_UN_PIE = /\b(?:esc|enter|tab|space) to |↑\/↓/i;
/** Su pie más largo, el de una pregunta, se parte en un panel estrecho. */
const FILAS_DEL_PIE = 3;
/** Lo que puede ocupar lo escrito en su caja, con sus dos rayas. */
const FILAS_DE_LA_CAJA = 16;

/** Un número de 53 bits de un texto (cyrb53), en base 36. */
function huella(texto: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const firmaDe = (filas: string[]): string =>
  huella(
    filas
      .filter((f) => !RAYA.test(f) && !PUNTOS.test(f) && !TAPA.test(f))
      .map((f) => f.replace(/^\s*[❯>↑↓]\s*(?=[1-9]\.)/, "").replace(/,? (and )?tell Claude what to do next/i, "").replace(/\[[ xX✔✓]\]|[│✔✓☐☑☒]/g, ""))
      .join("")
      .replace(/\s+/g, ""),
  );

/** El diálogo que espera respuesta ahora mismo, o `null` si no hay ninguno. */
export function dialogoDeClaude(pantalla: string[] | null): DialogoClaude | null {
  if (!pantalla?.length) return null;
  const filas = pantalla.map((f) => f.trimEnd());
  let fin = filas.length - 1;
  while (fin >= 0 && !filas[fin]) fin--;
  if (fin < 0) return null;
  if (MAS_ABAJO.test(filas[fin])) {
    return { clase: "permiso", estado: "subido", opciones: [], recortado: true, incompleto: true, tapadas: 0, enCaja: false, filas: [], firma: "" };
  }

  let estado: DialogoClaude["estado"] = "abierto";
  let corte = -1;
  let pie = "";
  for (let i = fin; i >= Math.max(0, fin - FILAS_DE_LA_CAJA); i--) {
    const texto = HAY_TEXTO.test(filas[i]);
    if (!texto && !EN_UN_MOMENTO.test(filas[i])) continue;
    // Debajo está su caja: citado en un mensaje, entre los dos hay más cosas. Lo único que
    // cabe es su nota a la derecha («draft stashed», al apartar lo escrito).
    let j = i + 1;
    while (j <= fin && (!filas[j] || NOTA.test(filas[j]))) j++;
    if (!RAYA.test(filas[j] ?? "") || !/^[❯>]/.test(filas[j + 1] ?? "")) return null;
    estado = texto ? "con-texto" : "momento";
    corte = i;
    break;
  }
  if (corte < 0) {
    corte = fin;
    while (corte > 0 && fin - corte < FILAS_DEL_PIE - 1 && DE_UN_PIE.test(filas[corte - 1]) && !OPCION.test(filas[corte - 1])) corte--;
    pie = filas.slice(corte, fin + 1).map((f) => f.trim()).join(" ");
    if (!/\besc to cancel\b/i.test(pie) || DE_OTRO.test(pie)) return null;
  }

  // Las opciones, de abajo arriba: entre dos solo caben sus filas de debajo, la raya de
  // la última de las versiones viejas y el botón sin número de las casillas.
  const opciones: OpcionEnPantalla[] = [];
  let tapadas = 0;
  let recortado = false;
  let marcada = false;
  let arriba = corte;
  for (let i = corte - 1; i >= 0; i--) {
    const f = filas[i];
    const tapa = f ? TAPA.exec(f) : null;
    if (tapa) {
      recortado = true;
      tapadas = Math.max(tapadas, Number(tapa[1] ?? 0) + Number(tapa[2] ?? 0) * 2);
      continue;
    }
    const m = OPCION.exec(f);
    const n = m ? Number(m[2]) : 0;
    if (m && (!opciones.length || n === opciones[0].n - 1)) {
      if (m[1] === "↑" || m[1] === "↓") marcada = true;
      opciones.unshift({ n, texto: (m[3] ?? "").trim(), cursor: m[1] === "❯" || m[1] === ">" });
      arriba = i;
      if (n === 1) break;
      continue;
    }
    const deOpcion = !f || /^\s{4,}\S/.test(f) || RAYA.test(f) || /^\s*[❯>]?\s*(Submit|Next)\s*$/.test(f);
    if (!deOpcion) break;
  }
  const clase = /\b(enter|space) to |↑\/↓/i.test(pie) || filas.slice(0, corte).some((f) => /^ {2}Ask\b/.test(f)) ? "pregunta" : "permiso";
  if (estado === "abierto" && !opciones.some((o) => o.cursor) && !(clase === "pregunta" && opciones.length > 1)) return null;
  if (estado !== "abierto" && !recortado && opciones.length < 2) return null;
  // «/theme» y compañía van bajo una raya de bloques (▔), no bajo la suya.
  let inicio = arriba;
  while (inicio > 0 && !RAYA.test(filas[inicio]) && !/^\s*▔{8,}/.test(filas[inicio])) inicio--;
  if (/^\s*▔{8,}/.test(filas[inicio])) return null;

  const suyas = filas.slice(inicio, corte);
  while (suyas.length && !suyas[suyas.length - 1]) suyas.pop();
  const calladas = suyas.reduce((n, f) => n + Number(CALLADAS.exec(f)?.[1] ?? 0), 0);
  recortado ||= marcada || (opciones[0]?.n ?? 0) !== 1 || opciones.length < 2;
  return {
    clase, estado, opciones, recortado, tapadas: tapadas + calladas, filas: suyas, firma: firmaDe(suyas),
    incompleto: recortado || calladas > 0 || !RAYA.test(filas[inicio]),
    enCaja: estado === "abierto" && (clase === "permiso" ? !/\btab to amend\b/i.test(pie) : /\benter to submit\b/i.test(pie)),
  };
}
