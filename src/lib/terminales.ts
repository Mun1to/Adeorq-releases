// Las xterm vivas, por número de panel, para quien tiene que LEER una pantalla
// desde fuera de su componente: el MCP (`read_pane_screen`) y el propio
// `send_command`, que mira si el texto se quedó en la caja de Claude Code.
//
// En la pantalla alternativa el historial de bytes no sirve (es el título
// girando y repintados), y lo único que dice qué hay escrito es el búfer que
// xterm tiene pintado. Vive aquí, aparte, para que `App.tsx` no tenga que
// atravesar un árbol de componentes para llegar a una terminal.

import type { Terminal } from "@xterm/xterm";
import { sinSugerencia, type FilaXterm } from "./cajaClaude";
import type { ColaDeTamanos } from "./tamanoPty";

const vivas = new Map<number, Terminal>();
/** Lo que se ve en las terminales sacadas a su propia ventana, contado por ella
 *  (`lib/sueltas.ts`): su xterm vive en el otro WebView. */
const fotos = new Map<number, string[]>();

export function ponerFoto(id: number, filas: string[] | null): void {
  if (filas) fotos.set(id, filas);
  else fotos.delete(id);
}

/** Lo justo de una xterm para leer su pantalla con `enPantalla`. */
export interface PantallaLegible {
  rows: number;
  buffer: { active: { baseY: number; getLine(y: number): FilaXterm | undefined } };
}
const comoXterm = (filas: string[]): PantallaLegible => ({
  rows: filas.length,
  buffer: { active: { baseY: 0, getLine: (y) => (y in filas ? { translateToString: () => filas[y] } : undefined) } },
});

/** La caja de Claude Code con mensajes en cola: el mismo letrero que busca
 *  `LETRERO_DE_COLA` en `src-tauri/src/mcp.rs`. */
const LETRERO_DE_COLA = /^[❯>]\s*Press up to edit/;

export function registrarTerminal(id: number, term: Terminal): void {
  vivas.set(id, term);
}

export function olvidarTerminal(id: number, term?: Terminal): void {
  // Solo si sigue siendo la misma: un panel que renace registra la nueva antes
  // de que la vieja termine de limpiarse.
  if (term && vivas.get(id) !== term) return;
  vivas.delete(id);
  tamanos.delete(id);
  estiradas.delete(id);
  callados.add(id);
}

const tamanos = new Map<number, { cola: ColaDeTamanos; ajustar: () => void }>();
const estiradas = new Set<number>();

/** Cómo se le cambia el tamaño al programa de un panel, y cómo vuelve al suyo. */
export function registrarTamano(id: number, cola: ColaDeTamanos, ajustar: () => void = () => {}): void {
  tamanos.set(id, { cola, ajustar });
}

/** Si ahora mismo está agrandada para leerla: lo que se ve no es lo suyo, y nadie
 *  tiene que ajustarle el tamaño ni sacar conclusiones de su pantalla. */
export const estaEstirada = (id: number): boolean => estiradas.has(id);

/** La xterm de un panel y su tamaño, para agrandarla (`leerEstirada`, en `dialogoPanel.ts`,
 *  aparte porque no hace falta al arrancar). */
export function paraEstirar(id: number): { term: Terminal; cola: ColaDeTamanos; ajustar: () => void } | null {
  const term = vivas.get(id);
  const t = tamanos.get(id);
  return term && t && !estiradas.has(id) ? { term, ...t } : null;
}
export const marcarEstirada = (id: number, si: boolean): void => void (si ? estiradas.add(id) : estiradas.delete(id));

/** Ya no pregunta nada: su próximo diálogo, aunque recortado se vea igual, es otro. */
const callados = new Set<number>();
export const olvidarDialogo = (id: number): void => void callados.add(id);
export const calloDesdeEntonces = (id: number): boolean => callados.delete(id);

/** La xterm viva de un panel, para mirar su pantalla con las llaves de
 *  `contexto.ts` (`enPantalla`), que necesitan las celdas y no solo el texto. */
export function xtermDe(id: number): PantallaLegible | null {
  const foto = fotos.get(id);
  return vivas.get(id) ?? (foto ? comoXterm(foto) : null);
}

/** Las filas de la pantalla tal como se ven, de arriba abajo, sin el espacio
 *  sobrante a la derecha ni las filas vacías del final. En la caja de entrada,
 *  sin la sugerencia gris (`sinSugerencia`): la leen `read_pane_screen`, la
 *  comprobación de `send_command` y el selector de modelo, y con ella dentro la
 *  caja parecía tener texto escrito (2026-11-19: «/compact» en gris en el panel
 *  57 de winshotx, tomado por algo tecleado; un Intro no lo manda). El letrero
 *  de la cola («❯ Press up to edit queued messages») va igual de atenuado y sí
 *  se deja: es lo que mira `quedo_en_cola` (`mcp.rs`) para que `send_command`
 *  diga que el texto quedó en su cola y no se mande otra vez. */
export function pantallaDe(id: number): string[] | null {
  const term = vivas.get(id);
  if (!term) return fotos.get(id)?.slice() ?? null;
  const buf = term.buffer.active;
  const filas: string[] = [];
  for (let y = 0; y < term.rows; y++) {
    const linea = buf.getLine(buf.baseY + y);
    const cruda = linea?.translateToString(true) ?? "";
    filas.push((LETRERO_DE_COLA.test(cruda) ? cruda : sinSugerencia(linea)).trimEnd());
  }
  while (filas.length && !filas[filas.length - 1]) filas.pop();
  return filas;
}

/** Un trozo de línea con su aspecto: el texto, el color de la letra
 *  («#rrggbb», o "" para el de siempre) y si va en negrita (1) o tenue (2). */
export type Trozo = [string, string, number];

const ANSI = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;
const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
/** Los 240 colores de después de los 16 del tema: el cubo de 6×6×6 y los grises. */
function color256(n: number): string {
  if (n >= 232) return hex(((8 + (n - 232) * 10) * 0x010101) & 0xffffff);
  const i = n - 16;
  const v = (c: number) => (c ? c * 40 + 55 : 0);
  return hex((v(Math.floor(i / 36)) << 16) | (v(Math.floor(i / 6) % 6) << 8) | v(i % 6));
}

/**
 * Lo mismo que `historiaDe`, con el color de cada trozo: el móvil enseña la
 * terminal con los colores que tiene en el PC (Munir, 2026-10-16: «se ve muy
 * encogida y no se ve claro y estructurado»). Los 16 primeros salen del tema
 * de la terminal, que es el que pinta el PC. `alterna`: está en la pantalla
 * alternativa (Claude Code a pantalla completa), donde no hay más historial
 * que lo que se ve.
 */
export function historiaConColor(id: number, max: number): { trozos: Trozo[][]; alterna: boolean } | null {
  const term = vivas.get(id);
  if (!term) return null;
  const tema = (term.options.theme ?? {}) as Record<string, string | undefined>;
  const paleta = (n: number) => (n < 16 ? tema[ANSI[n]] ?? "" : color256(n));
  const buf = term.buffer.active;
  const celda = buf.getNullCell();
  const alterna = buf.type === "alternate";
  const lineas: Trozo[][] = [];
  for (let y = Math.max(0, buf.length - max); y < buf.length; y++) {
    const linea = buf.getLine(y);
    if (!linea) continue;
    // Las que xterm partió por el ancho, vueltas a juntar (el móvil las envuelve
    // al suyo). En la alterna no: ahí el programa coloca cada fila, y Claude Code
    // pinta sus rayas a todo el ancho y sigue sin salto, así que la fila de
    // debajo sale como «continuación» y se pegaba a la raya (2026-10-16).
    const sigue = !alterna && linea.isWrapped && lineas.length > 0;
    const trozos: Trozo[] = sigue ? lineas[lineas.length - 1] : [];
    for (let x = 0; x < linea.length; x++) {
      const c = linea.getCell(x, celda);
      if (!c || c.getWidth() === 0) continue;
      const letra = c.getChars() || " ";
      const color = c.isFgRGB() ? hex(c.getFgColor()) : c.isFgPalette() ? paleta(c.getFgColor()) : "";
      const marca = (c.isBold() ? 1 : 0) | (c.isDim() ? 2 : 0);
      const ultimo = trozos[trozos.length - 1];
      if (ultimo && ultimo[1] === color && ultimo[2] === marca) ultimo[0] += letra;
      else trozos.push([letra, color, marca]);
    }
    if (!sigue) lineas.push(trozos);
  }
  // Sin el espacio sobrante a la derecha de cada línea ni las vacías del final.
  for (const t of lineas) {
    while (t.length && !t[t.length - 1][0].trimEnd()) t.pop();
    if (t.length) t[t.length - 1][0] = t[t.length - 1][0].trimEnd();
  }
  while (lineas.length && !lineas[lineas.length - 1].some((t) => t[0].trim())) lineas.pop();
  return { trozos: lineas, alterna };
}

/** Las últimas `max` líneas del búfer, el historial incluido, con las que
 *  xterm partió por el ancho vueltas a juntar (el móvil las envuelve al suyo).
 *  En la pantalla alternativa no hay historial y sale la pantalla. */
export function historiaDe(id: number, max: number): string[] | null {
  const term = vivas.get(id);
  if (!term) return null;
  const buf = term.buffer.active;
  // En la alterna cada fila es la suya (ver `historiaConColor`).
  const juntar = buf.type !== "alternate";
  const filas: string[] = [];
  for (let y = Math.max(0, buf.length - max); y < buf.length; y++) {
    const linea = buf.getLine(y);
    if (!linea) continue;
    const sigue = juntar && (buf.getLine(y + 1)?.isWrapped ?? false);
    const texto = linea.translateToString(!sigue);
    if (juntar && linea.isWrapped && filas.length) filas[filas.length - 1] += texto;
    else filas.push(texto);
  }
  while (filas.length && !filas[filas.length - 1].trim()) filas.pop();
  return filas;
}
