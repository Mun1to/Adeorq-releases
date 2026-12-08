// El orden de «En qué se fue»: por lo que más gastó o por lo último que gastó.
//
//   pnpm bancos gasto-orden
//
// ── QUÉ PERSIGUE ─────────────────────────────────────────────────────────────
//
// Munir, 2026-12-08, con una captura de la pestaña Uso: «haz que se puedan
// ordenar estas cosas por la que consumió cuota por último». Aquí se montan
// DOS resúmenes de verdad (los de dos baterías de la pestaña Uso) con React
// sobre jsdom y un Tauri de mentira que da cuatro conversaciones:
//
//  1. De entrada, por lo que más gastó, como antes.
//  2. «Lo último» las pone por su última respuesta AL MINUTO: dos en la misma
//     hora no empatan, y la de sus subagentes cuenta (lo da `uso_historia.rs`).
//  3. Una leída antes de apuntar el minuto va por su hora, sin saltar delante.
//  4. Cada fila dice cuánto hace que gastó.
//  5. Elegir en un resumen cambia también el otro, y se recuerda al volver.

import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

declare const process: { exit(codigo: number): never };

const dom = new JSDOM("<!doctype html><html><body><div id='raiz'></div></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});

const ahora = Date.now();
const iso = (minutosAntes: number) => new Date(ahora - minutosAntes * 60_000).toISOString();
const hora = (minutosAntes: number) => iso(minutosAntes).slice(0, 13);
const gasto = (n: number) => ({ modelo: "claude-opus-5-5", subagentes: false, entrada: n, salida: 0, cacheLeida: 0, cacheEscrita: 0, respuestas: 1 });
const conv = (id: string, titulo: string, n: number, minutosAntes: number, alMinuto = true) => ({
  id,
  cli: "claude",
  cuenta: "claude|",
  proyecto: "C:\\proyectos\\Adeorq",
  titulo,
  clase: "propia",
  abiertaPor: "",
  nombre: "",
  desde: hora(minutosAntes + 300),
  hasta: hora(minutosAntes),
  ultima: alMinuto ? iso(minutosAntes) : "",
  gastos: [gasto(n)],
});
// Más gasto: Grande, Mediana, Vieja, Reciente. Lo último: Reciente (hace 4 min),
// Mediana (hace 40), Grande (hace 3 h) y Vieja (de hace 9 h, sin minuto).
const CONVS = [
  conv("g", "Grande", 900, 180),
  conv("m", "Mediana", 500, 40),
  conv("v", "Vieja", 300, 540, false),
  conv("r", "Reciente", 100, 4),
];

const tauri = {
  invoke: (cmd: string) => {
    if (cmd === "uso_conversaciones") return Promise.resolve(JSON.parse(JSON.stringify(CONVS)));
    if (cmd === "uso_historia") return Promise.resolve({ archivos: 0, cubos: [] });
    if (cmd === "cuota_historia" || cmd === "list_projects") return Promise.resolve([]);
    return Promise.resolve(null);
  },
  transformCallback: () => 0,
};
(dom.window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = tauri;

const g = globalThis as unknown as Record<string, unknown>;
for (const [nombre, valor] of [
  ["window", dom.window],
  ["document", dom.window.document],
  ["navigator", dom.window.navigator],
  ["HTMLElement", dom.window.HTMLElement],
  ["Element", dom.window.Element],
  ["Node", dom.window.Node],
  ["CustomEvent", dom.window.CustomEvent],
  ["localStorage", dom.window.localStorage],
  ["IS_REACT_ACT_ENVIRONMENT", true],
] as const) {
  Object.defineProperty(g, nombre, { value: valor, writable: true, configurable: true });
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ResumenGasto } = require("../src/components/EnQueSeVa") as typeof import("../src/components/EnQueSeVa");
type Account = import("../src/lib/pty").Account;
type Limits = import("../src/lib/pty").Limits;

let fallos = 0;
function es(que: string, sale: unknown, debe: unknown) {
  const a = JSON.stringify(sale);
  const b = JSON.stringify(debe);
  if (a === b) console.log(`ok    ${que}`);
  else {
    fallos++;
    console.log(`FALLA ${que}\n      sale ${a}\n      debe ${b}`);
  }
}

const cuenta = (id: string): Account => ({ id, label: id, dir: id === "a" ? "" : `C:\\cuentas\\${id}`, provider: "claude" });
const limites: Limits = {
  lines: [{ label: "Current week (all models)", percent: 60, resets: "", resetsAt: ahora + 3 * 86_400_000 }],
  note: "",
  plan: "",
};
const doc = dom.window.document;
const resumenes = () => [...doc.querySelectorAll(".gasto-resumen")];
const nombres = (r: Element) => [...r.querySelectorAll(".gasto-fila-nom")].map((x) => x.textContent);
const metas = (r: Element) => [...r.querySelectorAll(".gasto-fila-meta")].map((x) => x.textContent);
const elegido = (r: Element) => r.querySelector('.gasto-orden [aria-pressed="true"]')?.textContent;

const raiz = createRoot(doc.getElementById("raiz")!);
async function pintar() {
  await act(async () => {
    raiz.render(
      <>
        <ResumenGasto cuenta={cuenta("a")} limits={limites} />
        <ResumenGasto cuenta={cuenta("b")} limits={limites} />
      </>,
    );
    await new Promise((r) => setTimeout(r, 20));
  });
}

async function main() {
  await pintar();
  const [a, b] = resumenes();
  es("se pintan los dos resúmenes", resumenes().length, 2);
  es("1. de entrada, por lo que más gastó (las tres primeras)", nombres(a), ["Grande", "Mediana", "Vieja"]);
  es("1. y dice que es por gasto", elegido(a), "Más gasto");

  await act(async () => {
    (a.querySelectorAll(".gasto-orden button")[1] as HTMLElement).click();
  });
  es("2. «Lo último» las pone por su última respuesta", nombres(a), ["Reciente", "Mediana", "Grande"]);
  es("2. y el título lo dice", a.querySelector(".gasto-tit")?.textContent, "Lo último que gastó");
  es("4. cada fila dice cuánto hace", metas(a).map((m) => m?.split(" · ")[0]), ["hace 4 min", "hace 40 min", "hace 3 h"]);
  es("5. el otro resumen cambia a la vez", [elegido(b), nombres(b)], ["Lo último", ["Reciente", "Mediana", "Grande"]]);

  // 3. La que solo sabe su hora va detrás de las que gastaron después, no delante.
  await act(async () => {
    CONVS.splice(0, CONVS.length, conv("v", "Vieja", 300, 540, false), conv("r", "Reciente", 100, 4));
    raiz.render(<></>);
  });
  // Lo leído vale un minuto: otra cuenta para que se vuelva a pedir.
  await act(async () => {
    raiz.render(<ResumenGasto cuenta={cuenta("c")} limits={limites} />);
    await new Promise((r) => setTimeout(r, 20));
  });
  const [c] = resumenes();
  es("3. una sin minuto va por su hora, detrás de la reciente", nombres(c), ["Reciente", "Vieja"]);
  es("5. y se recordó al volver a montar", elegido(c), "Lo último");

  await act(async () => {
    (c.querySelectorAll(".gasto-orden button")[0] as HTMLElement).click();
  });
  es("volver a «Más gasto» las devuelve por gasto", nombres(c), ["Vieja", "Reciente"]);
  es("y el pie no cambia de texto", metas(c).every((m) => !m?.startsWith("hace")), true);

  raiz.unmount();
  console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
  process.exit(fallos ? 1 : 0);
}

main().catch((e) => {
  console.log("FALLA el banco se cayó:", e);
  process.exit(1);
});
