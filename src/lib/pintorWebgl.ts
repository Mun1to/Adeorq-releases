// El pintor rápido (WebGL) de cada terminal, y las escuchas que hacen que sus letras vuelvan
// solas. Cuándo se rehacen y por qué, en `letrasVivas.ts`; aquí solo se habla con xterm y con
// la ventana.
//
// Este módulo se pide TARDE, siempre con `import()`: arrastra 249 kB de xterm que no hacen
// falta para enseñar la ventana. Hasta que llega (o si no llega), xterm pinta con su
// renderizador normal, el mismo camino de repuesto de cuando el sistema le quita el contexto.

import type { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { crearVigia, GOLPE } from "./letrasVivas";
import { anotarRastro } from "./pty";

const vigia = crearVigia({
  ahora: () => Date.now(),
  luego: (fn, ms) => void window.setTimeout(fn, ms),
  anotar: (que) => void anotarRastro(que),
});

/* Un juego de escuchas por ventana, no uno por terminal: van al cargar el módulo, que es
   cuando nace la primera. */
// No sube por el DOM, pero sí baja: una sola escucha en captura vale para todas.
document.addEventListener("webglcontextrestored", () => vigia.trasCaida(), true);
document.addEventListener("visibilitychange", () => void (document.hidden || vigia.alVolver()));
window.addEventListener("focus", () => vigia.alVolver());
for (const que of ["pointermove", "pointerdown", "wheel", "keydown"]) {
  window.addEventListener(que, () => vigia.gesto(), { capture: true, passive: true });
}
// La media query solo avisa al salir de ESTA escala: en cada cambio se pide la siguiente.
const alCambiarDeEscala = () =>
  window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener("change", () => {
    vigia.alVolver();
    alCambiarDeEscala();
  }, { once: true });
alCambiarDeEscala();
// Otra pantalla con la misma escala (Chromium; en los demás, no existe y no pasa nada).
(window.screen as unknown as Partial<EventTarget>).addEventListener?.("change", () => vigia.alVolver());
window.setInterval(() => vigia.golpe(), GOLPE);

/** Los lienzos del atlas ya escuchados: los comparten muchas terminales. */
const escuchados = new WeakSet<HTMLCanvasElement>();
function escucharLienzo(lienzo: HTMLCanvasElement | undefined): void {
  if (!lienzo || escuchados.has(lienzo)) return;
  escuchados.add(lienzo);
  lienzo.addEventListener("contextrestored", () => vigia.trasCaida());
}

/** Los que se acaban de vaciar a propósito y aún no tienen ninguna letra (todas sus
 *  terminales están escondidas): vacíos, pero no les falta nada. */
const limpios = new WeakSet<HTMLCanvasElement>();
let sonda: CanvasRenderingContext2D | null = null;
const ANCHO_SONDA = 32;

/** Si un lienzo del atlas ha perdido sus letras. La primera letra se dibuja pegada a su
 *  esquina, recortada al ras, y nunca se borra: si ahí no hay ni un punto, se ha vaciado. */
function estadoDe(lienzo: HTMLCanvasElement | undefined): "bien" | "vacio" | "perdido" {
  if (!lienzo) return "bien";
  if (lienzo.getContext("2d")?.isContextLost?.()) return "perdido";
  if (!sonda) {
    const c = document.createElement("canvas");
    c.width = ANCHO_SONDA;
    c.height = 2;
    sonda = c.getContext("2d", { willReadFrequently: true });
    if (!sonda) return "bien";
  }
  sonda.clearRect(0, 0, ANCHO_SONDA, 2);
  sonda.drawImage(lienzo, 0, 0, ANCHO_SONDA, 2, 0, 0, ANCHO_SONDA, 2);
  const conTinta = sonda.getImageData(0, 0, ANCHO_SONDA, 2).data.some((v, i) => i % 4 === 3 && v > 0);
  if (conTinta) limpios.delete(lienzo);
  return conTinta || limpios.has(lienzo) ? "bien" : "vacio";
}

/** Le pone a una terminal el pintor de WebGL y la apunta al vigía de las letras. Devuelve cómo
 *  desapuntarla, para llamarlo al cerrarla (el pintor lo tira la propia terminal). */
export function ponerPintor(term: Terminal): () => void {
  let webgl: WebglAddon | null = null;

  const soltar = () => {
    const w = webgl;
    webgl = null;
    w?.dispose();
  };
  const poner = () => {
    if (webgl) return;
    try {
      const w = new WebglAddon();
      // El navegador solo aguanta unos cuantos lienzos WebGL a la vez, y cada panel abre el
      // suyo: al abrir uno de más, el sistema le quita el contexto a otro. Sin esto, ese
      // panel se queda con lo último pintado y parpadea; soltando el pintor vuelve al normal,
      // que va algo más lento pero se ve.
      w.onContextLoss(() => void (webgl === w && soltar()));
      w.onChangeTextureAtlas(escucharLienzo);
      w.onAddTextureAtlasCanvas(escucharLienzo);
      term.loadAddon(w);
      webgl = w;
      escucharLienzo(w.textureAtlas);
    } catch {
      // Sin WebGL: xterm sigue con su renderizador normal.
    }
  };

  poner();
  return vigia.cuidar({
    dibujo: () => webgl?.textureAtlas,
    estado: () => estadoDe(webgl?.textureAtlas),
    limpiar: () => {
      if (webgl?.textureAtlas) limpios.add(webgl.textureAtlas);
      webgl?.clearTextureAtlas();
    },
    repintar: () => term.refresh(0, term.rows - 1),
    soltar,
    poner,
  });
}

/** «Volver a pintar las terminales», de la paleta. */
export const volverAPintar = (): number => vigia.aMano();

/** Para el laboratorio: rehacerlas sin esperar a que falten, y medir lo que cuesta. */
export const rehacerLetras = (motivo: string): void => vigia.rehacer(motivo);
