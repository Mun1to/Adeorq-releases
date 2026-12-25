// Si estabas escribiendo, y dónde.
//
// Existe por una cosa concreta: cuando un agente termina y el ajuste dice que
// hay que ponerlo delante, eso no puede pasar mientras tecleas en OTRA
// terminal. Robarte la pantalla a mitad de frase deja lo que escribías en un
// sitio que ya no ves.
//
// Lo obvio era mirar `document.activeElement`, y es justo lo que NO funciona:
// xterm tiene un <textarea> escondido que mantiene el foco siempre que miras
// una terminal, escribas o no. Con eso, "estoy tecleando" era verdad casi
// siempre y el salto no ocurría nunca (visto en la 0.9.2, 2026-07-28).
//
// Así que la señal es la de verdad: el `onData` de xterm, que solo salta
// cuando alguien pulsa una tecla, y sabe en qué pane fue.

let ultima: { at: number; pane: number } | null = null;

/** Alguien acaba de escribir en ese pane. */
export function apuntaTecla(pane: number): void {
  ultima = { at: Date.now(), pane };
}

/**
 * ¿Está escribiendo ahora mismo en otro sitio que no sea `id`?
 *
 * Cuatro segundos: lo bastante para cubrir una frase escrita a ratos, y lo
 * bastante poco para que dejar el teclado y esperar a que acabe el agente sí
 * te lleve a él, que es lo que uno pidió al encender el ajuste.
 */
export function tecleandoEnOtro(id: number, ms = 4000): boolean {
  return !!ultima && ultima.pane !== id && Date.now() - ultima.at < ms;
}

/** ¿Está escribiendo ahora mismo en esa? */
export const tecleandoEn = (id: number, ms = 4000): boolean => ultima?.pane === id && Date.now() - ultima.at < ms;

/**
 * ¿Tiene el teclado una caja de escribir que no está dentro de `aqui`? Otra
 * terminal (su <textarea> de xterm), el Chat, un buscador.
 *
 * Aquí `document.activeElement` SÍ es la señal buena, al revés que arriba: no se
 * pregunta si estás tecleando ahora, sino a dónde iría la siguiente tecla. Una
 * terminal que nace no se queda el foco si eso se lo quitaría a otra caja
 * (Munir, 2026-12-05: escribía en una terminal, un agente abrió otra y lo que
 * escribía acabó en la nueva). Banco: `scripts/laboratorio/no-roba-el-teclado.js`.
 */
export function otraCajaTieneElTeclado(aqui: Element | null): boolean {
  const a = document.activeElement as HTMLElement | null;
  if (!a || a === document.body || aqui?.contains(a)) return false;
  return a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
}

/**
 * Lo que decidió quien abrió la terminal sobre el teclado, para su primer
 * montaje: `true`, se lo lleva (la pediste tú: un botón, Ctrl+Mayús+T); `false`,
 * no (la abrió un agente o el relevo de cuota, `quieto` en `addPane`). Sin
 * decisión (una que vuelve al reiniciar, o que se monta otra vez), manda
 * `otraCajaTieneElTeclado`. Hace falta porque en el Lienzo toda terminal nace
 * sin enfocar: con solo esa regla, una que abrías tú mientras escribías en otra
 * del Lienzo se quedaba sin el teclado (revisión aparte, 2026-12-07).
 */
const alNacer = new Map<number, boolean>();

/** Quien abre la terminal `id` dice si se lleva el teclado al montarse. */
export function tecladoAlNacer(id: number, llevarselo: boolean): void {
  alNacer.set(id, llevarselo);
}

/**
 * El teclado de la terminal `id` que se acaba de montar en `el`: se lo lleva si
 * la pediste tú, nunca si la abrió un agente, y si nadie lo dijo, salvo que se
 * lo quite a otra caja donde escribes. La decisión se gasta en este montaje.
 *
 * En el Lienzo la tarjeta nueva aún no se puede enfocar al montarse: el
 * `focus()` no hace nada y el teclado se quedaba en la terminal de antes,
 * también con Ctrl+Mayús+T (medido el 2026-12-07; ya pasaba antes de la
 * 0.9.276). Si la pediste tú, se reintenta unos fotogramas mientras siga viva.
 */
export function tecladoAlMontar(id: number, el: HTMLElement, enfocada: boolean, enfocar: () => void, viva: () => boolean): void {
  const pedida = alNacer.get(id);
  alNacer.delete(id);
  if (pedida ?? (enfocada || !otraCajaTieneElTeclado(el))) enfocar();
  if (!pedida || el.contains(document.activeElement)) return;
  let intentos = 0;
  const antes = document.activeElement;
  const otraVez = () => {
    // Si mientras tanto pinchaste en otra caja, manda eso (revisión aparte).
    const ahora = document.activeElement;
    if (ahora !== antes && ahora !== document.body) return;
    if (!viva() || el.contains(ahora) || intentos++ > 20) return;
    enfocar();
    requestAnimationFrame(otraVez);
  };
  requestAnimationFrame(otraVez);
}
