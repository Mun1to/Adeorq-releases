// Encajar en la pantalla todo lo del lienzo: las piezas y también lo dibujado.
//
// El `fitView` de React Flow solo cuenta sus piezas: en un tablero de solo dibujos
// no hacía nada, y con las dos cosas dejaba fuera los dibujos.

import type { ReactFlowInstance } from "@xyflow/react";
import { cajaDeVarios, type Trazo } from "./trazos";

const VISTA = { duration: 400, padding: 0.15 };

export function encajarTodo(flow: ReactFlowInstance, trazos: Trazo[]): void {
  const dibujo = cajaDeVarios(trazos);
  if (!dibujo) {
    void flow.fitView(VISTA);
    return;
  }
  const piezas = flow.getNodes().filter((n) => !n.hidden);
  const p = piezas.length ? flow.getNodesBounds(piezas) : { x: dibujo.x, y: dibujo.y, width: 0, height: 0 };
  const x = Math.min(dibujo.x, p.x);
  const y = Math.min(dibujo.y, p.y);
  const width = Math.max(dibujo.x + dibujo.w, p.x + p.width) - x;
  const height = Math.max(dibujo.y + dibujo.h, p.y + p.height) - y;
  void flow.fitBounds({ x, y, width, height }, VISTA);
}
