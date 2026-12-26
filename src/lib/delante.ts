// Si estás delante del PC, para saber si un aviso tiene que ir al móvil.
//
// «Delante» es la ventana enfocada Y el teclado o el ratón tocados hace menos de
// dos minutos. El foco solo no vale: quien se levanta deja Adeorq abierto y con el
// foco puesto, y hasta el 2026-12-25 eso contaba como estar mirando, así que justo
// al irte dejaban de llegarte los avisos.
//
// Se mira lo que pasa por las ventanas de Adeorq y no lo que toques en todo Windows:
// con otro programa delante no tienen el foco, y ya con eso no estás delante. Así
// vale igual en Windows, Linux y Mac, y no hace falta preguntarle nada a Rust.
//
// Una terminal suelta en otra pantalla es otra ventana, con su propio módulo: la que
// tocas lo deja en el almacén, que comparten, y al perder el foco lo borra.

/** Lo que puedes estar sin tocar nada y seguir delante. */
export const QUIETO_MS = 2 * 60_000;
const CLAVE = "adeorq-delante";
/** Cada cuánto se lo cuenta a las demás ventanas, como mucho. */
const CONTAR_MS = 5000;

let ultimo = Number.NEGATIVE_INFINITY;
/** Lo mismo de las demás ventanas, y si la que lo dijo sigue con el foco. */
let deOtra = Number.NEGATIVE_INFINITY;
let otraConFoco = false;
let contado = 0;
/** Dónde estaba el ratón, o null si aún no se sabe. */
let raton: { x: number; y: number } | null = null;

const reciente = (cuando: number) => Date.now() - cuando < QUIETO_MS;

/** Cuándo tocaste algo por última vez en Adeorq. */
export const ultimoGesto = () => Math.max(ultimo, deOtra);
export const estasDelante = () => (document.hasFocus() && reciente(ultimo)) || (otraConFoco && reciente(deOtra));

const contar = (cuando: number) => {
  contado = cuando;
  try {
    localStorage.setItem(CLAVE, String(cuando));
  } catch {
    // Sin almacén, cada ventana cuenta solo lo suyo.
  }
};

const tocar = () => {
  ultimo = Date.now();
  if (ultimo - contado >= CONTAR_MS && document.hasFocus()) contar(ultimo);
};

/* Un ratón quieto también manda movimientos: cuando algo cambia debajo de él y
   cuando la ventana sale delante. Solo cuenta si ha cambiado de sitio. */
const mover = (e: PointerEvent) => {
  const movido = raton !== null && (raton.x !== e.screenX || raton.y !== e.screenY);
  raton = { x: e.screenX, y: e.screenY };
  if (movido) tocar();
};

if (typeof window !== "undefined") {
  const de = { capture: true, passive: true };
  window.addEventListener("pointermove", mover, de);
  for (const gesto of ["pointerdown", "keydown", "wheel"]) window.addEventListener(gesto, tocar, de);
  // Al volver el foco, el ratón pudo moverse fuera: su primer sitio no dice nada.
  window.addEventListener("focus", () => {
    raton = null;
  });
  window.addEventListener("blur", () => {
    if (contado) contar(0);
  });
  window.addEventListener("storage", (e) => {
    if (e.key !== CLAVE) return;
    const cuando = Number(e.newValue) || 0;
    otraConFoco = cuando > 0;
    if (cuando) deOtra = cuando;
  });
}
