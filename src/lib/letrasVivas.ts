// Las letras de las terminales, que vuelvan solas si la gráfica las pierde.
//
// Munir, 2026-12-25 a las 23:07: se levantó un momento y al volver sus 13 terminales
// estaban sin letras; los fondos, el cursor y las cabeceras, sí. El proceso de gráficos de
// su ventana se había caído a las 23:06:35 y el WebView lo había relanzado.
//
// El pintor de WebGL de xterm guarda cada letra ya dibujada en un lienzo 2D (el «atlas»)
// que comparten todas las terminales con el mismo aspecto. Al caerse la gráfica ese lienzo
// se vacía. xterm rehace lo suyo cuando vuelve su WebGL y suelta el atlas esperando estrenar
// otro, pero las demás aún lo tienen cogido, así que se reengancha al vacío: con una sola
// terminal se recupera y con dos o más, nunca. Tampoco salta `onContextLoss`, que solo avisa
// si el WebGL NO vuelve. Se ve en `scripts/laboratorio/letras-que-vuelven.mjs`.
//
// Rehacerlas todas cuesta un fotograma de unos 130 ms con 13 terminales llenas, y mirar si
// faltan, 5: por eso al volver a la ventana solo se mira.
//
// Aquí se decide cuándo rehacerlas y en qué orden, sin navegador, para poder probarlo
// (`scripts/letras-vivas-check.ts`). Quien toca xterm y la ventana es `pintorWebgl.ts`.

/** Las letras de UNA terminal que pinta con WebGL. */
export interface Letras {
  /** El lienzo donde guarda sus letras. Las que comparten lienzo son un grupo. Sin él, pinta
   *  el xterm normal, que no pierde nada. */
  dibujo(): object | undefined;
  /** `vacio`: le faltan letras que ya dibujó. `perdido`: aún no se puede dibujar en él. */
  estado(): "bien" | "vacio" | "perdido";
  /** Vacía el lienzo del grupo y se repinta: vuelve a dibujar cada letra. */
  limpiar(): void;
  repintar(): void;
  /** Tira su pintor (pasa a pintar el xterm normal) y pone uno nuevo. */
  soltar(): void;
  poner(): void;
}

export interface Mundo {
  ahora(): number;
  luego(fn: () => void, ms: number): void;
  anotar(que: string): void;
}

/** Sin tocar nada este rato, el primer gesto cuenta como que has vuelto. */
export const RATO_FUERA = 60_000;
/** Los avisos de una caída llegan repartidos en medio segundo, uno por terminal: se junta. */
export const JUNTAR = 300;
/** Cada cuánto se mira si ya se puede dibujar, y cuántas veces antes de estrenar pintor. */
export const REINTENTO = 500;
export const INTENTOS = 12;
/** El reloj de la suspensión: un salto así entre dos golpes es que el equipo durmió. Holgado,
 *  porque con la ventana tapada el navegador da los relojes de minuto en minuto. */
export const GOLPE = 30_000;
export const SALTO = 120_000;

/** Pintores nuevos. Primero se sueltan todos: con uno solo aún cogido al lienzo viejo, el
 *  primero que naciera se engancharía otra vez a él. */
function renacer(l: Iterable<Letras>): void {
  const todas = [...l];
  todas.forEach((x) => x.soltar());
  todas.forEach((x) => x.poner());
}

export function crearVigia(m: Mundo) {
  const vivas = new Set<Letras>();
  let ultimoGesto = m.ahora();
  let ultimoGolpe = m.ahora();
  let citado = 0;
  let intentos = 0;

  const grupos = (): Letras[][] => {
    const por = new Map<object, Letras[]>();
    for (const l of vivas) {
      const d = l.dibujo();
      if (d) por.set(d, [...(por.get(d) ?? []), l]);
    }
    return [...por.values()];
  };

  /** Una sola cita viva: la última que se pide anula a las de antes. */
  const citar = (motivo: string, ms: number) => {
    const mia = ++citado;
    m.luego(() => mia === citado && rehacer(motivo), ms);
  };

  /** Vuelve a dibujar todas las letras. Dibujar en un lienzo que aún no ha vuelto sería peor
   *  que nada (xterm daría por buenas letras en blanco), así que se le espera. */
  function rehacer(motivo: string): void {
    citado++;
    const todos = grupos();
    const perdidos = todos.filter(([una]) => una.estado() === "perdido");
    if (perdidos.length && ++intentos < INTENTOS) return citar(motivo, REINTENTO);
    intentos = 0;
    for (const grupo of todos) {
      if (perdidos.includes(grupo)) renacer(grupo);
      else grupo.forEach((l, i) => (i ? l.repintar() : l.limpiar()));
    }
    if (todos.length) m.anotar(`letras de ${todos.flat().length} terminales vueltas a dibujar: ${motivo}`);
  }

  /** Solo si de verdad faltan: es lo que se puede mirar cada vez que vuelve el foco. */
  const mirar = (motivo: string) => {
    if (grupos().some(([una]) => una.estado() !== "bien")) rehacer(motivo);
  };

  return {
    cuidar(l: Letras): () => void {
      vivas.add(l);
      return () => void vivas.delete(l);
    },
    /** El navegador avisa de que la gráfica se cayó y ha vuelto. */
    trasCaida: () => citar("la gráfica se cayó y ha vuelto", JUNTAR),
    /** Cada `GOLPE`. Tras dormir se rehacen sin mirar: hay gráficas que devuelven la letra
     *  estropeada en vez de borrada, y eso no se ve mirando. Nadie nota 130 ms al despertar. */
    golpe(): void {
      const antes = ultimoGolpe;
      ultimoGolpe = m.ahora();
      if (ultimoGolpe - antes >= SALTO) citar("el equipo ha estado dormido", JUNTAR);
    },
    /** La ventana vuelve a tener el foco o a verse, o cambia de pantalla o de escala. */
    alVolver: () => mirar("faltaban al volver a la ventana"),
    /** Cualquier gesto. Barato a propósito: llega en cada movimiento del ratón. */
    gesto(): void {
      const antes = ultimoGesto;
      ultimoGesto = m.ahora();
      if (ultimoGesto - antes >= RATO_FUERA) mirar("faltaban al volver a tocar");
    },
    /** La orden a mano: pintores nuevos para todas, sea lo que sea lo que pasa. */
    aMano(): number {
      citado++;
      intentos = 0;
      renacer(vivas);
      return vivas.size;
    },
    rehacer,
  };
}
