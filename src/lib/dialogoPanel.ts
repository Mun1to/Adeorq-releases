// El diálogo de Claude Code de un panel de verdad: leerlo entero aunque en su pantalla
// salga recortado, y contestarlo. Lo que sabe del diálogo está en `dialogoClaude.ts` y
// `contestarDialogo.ts`, sin Tauri; esto pone el PTY y la xterm. Banco: `scripts/permiso-movil-check.ts`.

import { contestarDialogo, type Contestado, type DialogoEntero } from "./contestarDialogo";
import { dialogoDeClaude, type DialogoClaude } from "./dialogoClaude";
import { dormir } from "./dormir";
import { writePty } from "./pty";
import { calloDesdeEntonces, marcarEstirada, pantallaDe, paraEstirar, xtermDe } from "./terminales";
import { repararBufer } from "./xtermReparar";

/** Lo último leído entero de cada panel, y con qué pinta recortada: el móvil mira cada
 *  tres segundos, y agrandar la terminal en cada vuelta parpadearía en el PC. */
const leidos = new Map<number, { recorte: string; entero: DialogoEntero; caduca: number }>();
/** Una lectura o una respuesta a la vez por panel. */
const enFila = new Map<number, Promise<unknown>>();

/** Si no se pudo leer entero, cuándo se vuelve a probar. */
const OTRA_VEZ_MS = 6_000;
/** Subido con la rueda, alguien lo está leyendo en el PC: no se le mueve cada poco. */
const SUBIDO_MS = 60_000;
const FILAS_MIN = 60;
const FILAS_MAX = 250;

function alaVez<T>(id: number, hacer: () => Promise<T>): Promise<T> {
  const mio = (enFila.get(id) ?? Promise.resolve()).then(hacer, hacer);
  const fin = mio.then(() => undefined, () => undefined);
  enFila.set(id, fin);
  void fin.then(() => { if (enFila.get(id) === fin) enFila.delete(id); });
  return mio;
}

/**
 * La pantalla de un programa a pantalla completa con `alto` filas: se agranda un
 * instante, se lee en cuanto `vale`, y vuelve a su tamaño. Es como se lee entero un
 * permiso de Claude Code que con nueve filas solo enseña «1. Yes»: no se teclea nada,
 * y al volver lo pinta como estaba (medido el 2027-01-01 con la 2.1.358). `null` si no
 * se puede (en su propia ventana, sin pantalla alternativa) o no llegó a valer.
 */
async function leerEstirada(id: number, alto: number, vale: (filas: string[]) => "si" | "pasable" | "no", ms = 2500): Promise<string[] | null> {
  const t = paraEstirar(id);
  if (!t || t.term.buffer.active.type !== "alternate") return null;
  const { term } = t;
  const sigue = () => xtermDe(id) === term;
  const { cols, rows } = term;
  const poner = (filas: number) => {
    term.resize(cols, filas);
    repararBufer(term);
    t.cola.pedir({ cols, rows: filas });
  };
  const leer = () => (sigue() ? pantallaDe(id) ?? [] : []);
  const espera = async (hecho: () => boolean) => {
    // Por el reloj y no por vueltas: una vuelta puede tardar lo que quiera.
    for (const fin = Date.now() + ms; !hecho() && Date.now() < fin && sigue(); ) await dormir(30);
  };
  const suya = leer().join("\n");
  marcarEstirada(id, true);
  try {
    poner(alto);
    // Dos lecturas iguales: a medio pintar puede parecer que ya vale.
    let antes = "";
    let buena: string[] | null = null;
    let pasable: string[] | null = null;
    await espera(() => {
      const filas = leer();
      const texto = filas.join("\n");
      const como = texto === antes ? vale(filas) : "no";
      if (como === "si") buena = filas;
      if (como === "pasable") pasable = filas;
      antes = texto;
      return buena !== null;
    });
    return buena ?? pasable;
  } finally {
    if (sigue()) {
      poner(rows);
      await Promise.race([t.cola.quieta(), dormir(ms)]);
      await espera(() => leer().join("\n") === suya);
    }
    marcarEstirada(id, false);
    // Por si el panel cambió de tamaño mientras tanto.
    if (sigue()) t.ajustar();
  }
}

const comoEntero = (d: DialogoClaude, faltan: boolean): DialogoEntero => ({
  filas: d.filas, firma: d.firma, opciones: d.opciones, parcial: d.incompleto, faltan: faltan || d.opciones.length < 2 || d.opciones[0].n !== 1,
});

/** Sin pantalla alternativa, lo que no cabe está en el historial de la terminal. */
function conSuHistorial(id: number): DialogoClaude | null {
  const term = paraEstirar(id)?.term;
  const buf = term?.buffer.active;
  if (!term || buf?.type !== "normal") return null;
  const fin = buf.baseY + term.rows;
  const filas: string[] = [];
  for (let y = Math.max(0, fin - 400); y < fin; y++) filas.push(buf.getLine(y)?.translateToString(true) ?? "");
  const d = dialogoDeClaude(filas);
  return d && !d.incompleto ? d : null;
}

/** `fresco`: sin fiarse de lo leído antes. Recortados, dos permisos se ven iguales. */
async function leer(id: number, fresco: boolean): Promise<DialogoEntero | null> {
  const pantalla = pantallaDe(id);
  const d = dialogoDeClaude(pantalla);
  if (calloDesdeEntonces(id)) leidos.delete(id);
  if (!d) {
    leidos.delete(id);
    return null;
  }
  const suyo = d.incompleto ? conSuHistorial(id) : d;
  if (suyo) return comoEntero(suyo, false);
  const subido = d.estado === "subido";
  const recorte = subido ? "subido" : (pantalla ?? []).join("\n");
  const sabido = leidos.get(id);
  if (!fresco && sabido?.recorte === recorte && Date.now() < sabido.caduca) return sabido.entero;
  const alto = Math.min(FILAS_MAX, Math.max(FILAS_MIN, (pantalla?.length ?? 0) + d.tapadas + 15));
  const filas = await leerEstirada(id, alto, (f) => {
    const x = dialogoDeClaude(f);
    if (!x || (x.recortado && (alto < FILAS_MAX || x.opciones.length < 2))) return "no";
    return x.incompleto ? "pasable" : "si";
  });
  const todo = filas && dialogoDeClaude(filas);
  const entero = comoEntero(todo || d, !todo);
  leidos.set(id, { recorte, entero, caduca: todo ? Infinity : Date.now() + (subido ? SUBIDO_MS : OTRA_VEZ_MS) });
  return entero;
}

/** El diálogo que espera respuesta en un panel, entero; `null` si no hay ninguno. */
export const dialogoDelPanel = (id: number): Promise<DialogoEntero | null> => alaVez(id, () => leer(id, false));

/** Contesta con el número de la opción. Con `firma`, solo si sigue siendo lo que se vio. */
export function contestarEnPanel(id: number, n: number, firma?: string): Promise<Contestado> {
  // Desde que se pide, con la cola dentro: quien lo pidió se rinde a los 20 s.
  const limite = Date.now() + 13_000;
  return alaVez(id, async () => {
    const r = await contestarDialogo(
      {
        escribir: (x) => writePty(id, x),
        pantalla: () => pantallaDe(id),
        esperar: dormir,
        entero: () => leer(id, true),
      },
      n,
      firma,
      limite,
    );
    if (r === "elegida") leidos.delete(id);
    return r;
  });
}
