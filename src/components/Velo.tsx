// El velo de una ventana de la app: lo oscuro de detrás y lo que lo centra.
//
// Es la ÚNICA forma de abrir una ventana (`.modal-overlay`), y `pnpm comprobar`
// falla si aparece otra (`scripts/velo-check.mjs`).
//
// Por qué cuelga de `document.body` y no de donde se abre: el velo es
// `position: fixed`, pero un antepasado con `backdrop-filter`, `filter` o
// `transform` se queda con él y el velo pasa a medir lo que mide esa caja. La
// barra de sesiones es de cristal (`backdrop-filter`), así que «Borrar la
// sesión» salía metida en sus 224 px, con el título partido en dos renglones
// (Munir, 2026-12-08: «haz una estructura general para que no vuelva a
// pasar»). Desde `document.body` no hay caja que la encierre, se abra donde se
// abra. Banco: `scripts/laboratorio/nada-se-pisa.js`.
//
// Lo que se pasa (`onMouseDown` y `onClick` de `propsDeVelo`, `role`,
// `data-sin-mods`, una clase más) va tal cual al velo. Ojo con `data-sin-mods`:
// una ventana que se abre dentro de una zona sin mods (Cuentas) ya no está
// dentro de ella al colgar de `body`, así que la marca la lleva su velo.

import type { HTMLAttributes } from "react";
import { createPortal } from "react-dom";

export default function Velo({ className, ...resto }: HTMLAttributes<HTMLDivElement>) {
  return createPortal(
    <div {...resto} className={className ? `modal-overlay ${className}` : "modal-overlay"} />,
    document.body,
  );
}
