// «Encajar todo en la pantalla» cuenta también lo dibujado.  `pnpm bancos encajar-todo`
//
// Un tablero con solo dibujos no se movía: el `fitView` de React Flow solo mira sus
// piezas. Aquí se mira qué rectángulo se le pide enseñar, con un React Flow de mentira.

import { encajarTodo } from "../src/lib/encajarTodo";

declare const process: { exitCode?: number };

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle = ""): void {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${detalle ? ` (${detalle})` : ""}`);
}

type Rect = { x: number; y: number; width: number; height: number };
type Pieza = Rect & { hidden?: boolean };
function pide(piezas: Pieza[], trazos: object[]): Rect | "fitView" | null {
  let sale: Rect | "fitView" | null = null;
  const flow = {
    getNodes: () => piezas,
    getNodesBounds: (n: Pieza[]) => {
      const x = Math.min(...n.map((p) => p.x));
      const y = Math.min(...n.map((p) => p.y));
      return { x, y, width: Math.max(...n.map((p) => p.x + p.width)) - x, height: Math.max(...n.map((p) => p.y + p.height)) - y };
    },
    fitView: () => { sale = "fitView"; },
    fitBounds: (r: Rect) => { sale = r; },
  };
  encajarTodo(flow as never, trazos as never);
  return sale;
}
const caja = (x: number, y: number, x2: number, y2: number) => ({ id: "a", t: "caja", color: "#fff", w: 2, p: [x, y, x2, y2] });
const igual = (r: ReturnType<typeof pide>, x: number, y: number, width: number, height: number) =>
  JSON.stringify(r) === JSON.stringify({ x, y, width, height });

const solo = pide([], [caja(5000, 3000, 5200, 3100)]);
ok("con solo dibujos va a ellos", igual(solo, 4998, 2998, 204, 104), JSON.stringify(solo));
const dos = pide([{ x: 0, y: 0, width: 600, height: 400 }], [caja(1000, -200, 1200, -100)]);
ok("con piezas y dibujos salen los dos", igual(dos, 0, -202, 1202, 602), JSON.stringify(dos));
const oculta = pide([{ x: -9000, y: 0, width: 600, height: 400, hidden: true }], [caja(0, 0, 100, 100)]);
ok("una pieza oculta no aleja la vista", igual(oculta, -2, -2, 104, 104), JSON.stringify(oculta));
ok("sin dibujos, lo de siempre", pide([{ x: 0, y: 0, width: 600, height: 400 }], []) === "fitView");

process.exitCode = fallos ? 1 : 0;
