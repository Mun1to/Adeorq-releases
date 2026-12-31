// Tras un `/clear` dentro de un panel, el panel sigue en la conversación nueva.
//
//   pnpm bancos seguir-sesion
//
// Munir, 2026-12-31: la terminal «Orquio General» salía «finished» en el móvil, y la
// portada decía «all quiet», con la terminal trabajando. Había hecho un `/clear` once
// horas antes: el panel seguía leyendo la conversación con la que nació. Aquí corre el
// lector de verdad (`useContextoDeSesion`) sobre jsdom, con Rust de mentira.

import { JSDOM } from "jsdom";
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";

declare const process: { exit(codigo: number): never };

const VIEJA = "0006490e-5bba-4a1e-9a77-0c0ffee00288";
const NUEVA = "0006490e-5bba-4a1e-9a77-0c0ffee00289";

const dom = new JSDOM("<!doctype html><html><body><div id='raiz'></div></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
/** Lo que contesta Rust: qué conversación corre ahora en el panel (`null`, ninguna). */
let corre: string | null = NUEVA;
const pedidas: string[] = [];
const estado = (sid: string) => ({ sessionId: sid, state: sid === NUEVA ? "a_medias" : "lista", viva: sid === corre, used: 1000, window: 1_000_000, percent: 1, agentsLive: 0, agentsTotal: 0, model: "Opus 5.6", folder: "C--proyectos", title: "" });
(dom.window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
  invoke: async (orden: string, a: Record<string, unknown>) => {
    pedidas.push(orden);
    if (orden === "session_context") return estado(a.sessionId as string);
    if (orden === "conversacion_del_panel") return corre && corre !== a.sabida ? corre : null;
    if (orden === "delegadas_guardadas") return [{ sesion: VIEJA, abiertaPor: "Suprema", modo: "auto" }];
    return null;
  },
};
const g = globalThis as unknown as Record<string, unknown>;
for (const [nombre, valor] of [
  ["window", dom.window],
  ["document", dom.window.document],
  ["navigator", dom.window.navigator],
  ["localStorage", dom.window.localStorage],
  ["CustomEvent", dom.window.CustomEvent],
  ["HTMLElement", dom.window.HTMLElement],
  ["Element", dom.window.Element],
  ["Node", dom.window.Node],
  ["IS_REACT_ACT_ENVIRONMENT", true],
] as const) {
  Object.defineProperty(g, nombre, { value: valor, writable: true, configurable: true });
}

let fallos = 0;
function es(nombre: string, sale: unknown, esperado: unknown) {
  const bien = JSON.stringify(sale) === JSON.stringify(esperado);
  if (!bien) fallos++;
  console.log(`${bien ? "ok  " : "FALLA"} ${nombre}${bien ? "" : ` — sale ${JSON.stringify(sale)}, se esperaba ${JSON.stringify(esperado)}`}`);
}

async function main() {
  const { useContextoDeSesion } = await import("../src/lib/contexto");
  const { comandoConSesion, seguirSuSesion } = await import("../src/lib/seguirSesion");
  const { sessionIdOf } = await import("../src/lib/comandos");
  const { apuntarTecleado, tecleadoDe } = await import("../src/lib/claudeTecleado");
  const { cargarDelegadas, delegadaDe } = await import("../src/lib/delegadas");
  await cargarDelegadas();

  // El panel como en la app: su comando, el lector y `aprenderSesion`.
  let visto: { comando?: string[]; state?: string; sesion?: string } = {};
  function Panel({ inicial }: { inicial: string[] }) {
    const [comando, setComando] = useState<string[] | undefined>(inicial);
    const joined = comando?.join(" ") ?? "";
    const ctx = useContextoDeSesion("claude", "C:\\proyectos", joined, undefined, (sid) => void seguirSuSesion(1, sid, (_id, s) => setComando((c) => comandoConSesion(c, s))));
    visto = { comando, state: ctx?.state, sesion: ctx?.sessionId };
    return null;
  }
  const montar = async (inicial: string[]) => {
    visto = {};
    pedidas.length = 0;
    const raiz = createRoot(dom.window.document.getElementById("raiz")!);
    await act(async () => raiz.render(<Panel inicial={inicial} />));
    for (let i = 0; i < 10; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
    const foto = { ...visto };
    await act(async () => raiz.unmount());
    return foto;
  };
  const nacio = ["cmd.exe", "/k", `chcp 65001 >nul && claude --permission-mode auto --resume ${VIEJA} --effort max`];

  corre = NUEVA;
  const tras = await montar(nacio);
  es("tras un /clear el estado es el de la conversación nueva", tras.state, "a_medias");
  es("y la que se le dice al móvil también", tras.sesion, NUEVA);
  es("su comando retoma la nueva, con lo demás igual", tras.comando, ["cmd.exe", "/k", `chcp 65001 >nul && claude --permission-mode auto --resume ${NUEVA} --effort max`]);
  es("una delegada vuelve como delegada por la nueva", [delegadaDe(tras.comando)?.abiertaPor, delegadaDe(nacio)?.abiertaPor], ["Suprema", undefined]);

  corre = VIEJA;
  const igual = await montar(nacio);
  es("si la suya sigue corriendo, no cambia nada", [igual.sesion, igual.comando], [VIEJA, nacio]);
  es("y no se pregunta por otra", pedidas.includes("conversacion_del_panel"), false);

  corre = null;
  const cerrado = await montar(nacio);
  es("con su Claude Code cerrado se queda la suya, la que se reanima", [cerrado.sesion, cerrado.comando], [VIEJA, nacio]);

  // Un `claude` tecleado en una consola lleva su línea aparte.
  corre = NUEVA;
  apuntarTecleado(7, [`claude --session-id ${VIEJA} --model opus`]);
  await seguirSuSesion(7, VIEJA, undefined);
  es("lo tecleado en una consola también sigue", sessionIdOf(tecleadoDe(7)), NUEVA);
  es("un Codex recién aprendido, como siempre", sessionIdOf(comandoConSesion(["cmd.exe", "/k", "codex"], NUEVA)), NUEVA);

  console.log(fallos ? `\n${fallos} FALLAN` : "\nTodo en verde.");
  process.exit(fallos ? 1 : 0);
}

void main();
