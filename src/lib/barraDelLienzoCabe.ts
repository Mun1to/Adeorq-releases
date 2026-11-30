// La barra del Lienzo se aprieta sola cuando no cabe, en dos escalones:
//
//   data-apretada="1"  fuera los rótulos que repiten lo que ya dice el dibujo
//                      (`.cb-txt`; el globo `data-tip` sigue diciéndolo);
//   data-apretada="2"  y si aun así no cabe, una segunda fila.
//
// En su portátil (1229 px de ancho, con la barra de proyectos abierta) medía
// 1.380 px en un hueco de 930 y dejaba fuera de alcance «Añadir», «Contar el
// tablero», el menú «Lienzo» y la ayuda; a 1440, tres de ellos (barrido del
// 2026-11-30, `scripts/laboratorio/lienzo-barra-cabe.js`). Antes partida en
// dos que un botón fuera de alcance.
//
// Es la idea de la barra de arriba (`barraQueCabe.ts`): se mide de verdad y no
// con una media query, porque el hueco depende de la barra de proyectos, del
// panel de la derecha y del idioma, no del ancho de la ventana. Tampoco con
// `container-type`, que haría de la barra el bloque contenedor de lo fijo que
// lleva dentro (el velo del selector de proyecto) y lo encogería a ella.
//
// El alto que le queda se deja en `--alto-barra` de su padre, para lo que flota
// justo debajo (`.canvas-props`).

import { useLayoutEffect, type RefObject } from "react";

export function useBarraDelLienzoCabe(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const barra = ref.current;
    if (!barra) return;
    const ajustar = () => {
      // Desde el principio cada vez: al ensanchar la ventana, vuelve lo quitado.
      let nivel = 0;
      barra.dataset.apretada = "0";
      while (nivel < 2 && barra.scrollWidth > barra.clientWidth + 1) {
        nivel += 1;
        barra.dataset.apretada = String(nivel);
      }
      barra.parentElement?.style.setProperty("--alto-barra", `${barra.offsetHeight}px`);
    };
    // Cambia el hueco (la ventana, la barra de proyectos) o lo de dentro (el
    // modo «Terminales» quita las herramientas de dibujo; el nombre del
    // proyecto). Los atributos no se miran: `data-apretada` es uno, y se
    // llamaría a sí mismo sin fin.
    const tamano = new ResizeObserver(ajustar);
    tamano.observe(barra);
    const dentro = new MutationObserver(ajustar);
    dentro.observe(barra, { childList: true, subtree: true, characterData: true });
    ajustar();
    return () => {
      tamano.disconnect();
      dentro.disconnect();
    };
  }, [ref]);
}
