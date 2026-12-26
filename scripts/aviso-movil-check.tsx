// Que el aviso llegue al móvil siempre que no estés delante del PC.
//
//   node scripts/bancos.mjs aviso-movil
//
// ── QUÉ PERSIGUE ─────────────────────────────────────────────────────────────
//
// Munir, 2026-12-25: «no puedes ponerme notificaciones en mi móvil de lo que tengo
// que hacer, aprobar, etc., en Adeorq, porque sigo teniendo que levantarme al PC».
// Los avisos estaban, y no salían por dos sitios:
//
//   1. Solo iban al móvil con la ventana SIN foco. Quien se levanta del PC deja
//      Adeorq delante, así que justo entonces no llegaba nada.
//   2. El del escudo salía cuando la espera ya había caducado, a los cinco minutos.
//
// «Delante» es la ventana enfocada y el teclado o el ratón tocados hace menos de
// dos minutos. Aquí corre el código de verdad (`lib/notify.ts`, `lib/delante.ts`,
// `lib/avisoMovil.ts` y `EscudoVentana.tsx`) sobre jsdom, con un reloj de mentira y
// un Tauri que solo apunta lo que se le pide. Que Google lo entregue no se mira aquí.

import { JSDOM } from "jsdom";
import React, { act } from "react";

declare const process: { exit(codigo: number): never };
declare const require: (id: string) => unknown;

const dom = new JSDOM("<!doctype html><html><body><div id='raiz'></div></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
const g = globalThis as unknown as Record<string, unknown>;

// ── Un Tauri que apunta lo que sale ─────────────────────────────────────────
type Aviso = { titulo: string; cuerpo: string; url: string; tipo: string | null };
let movil: Aviso[] = [];
let bot = 0;
let escritorio = 0;
let sonidos: string[] = [];
let pendientes: unknown[] = [];
const oyentes = new Map<number, (e: unknown) => void>();
const porEvento = new Map<string, number[]>();
(dom.window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
  transformCallback: (cb: (e: unknown) => void) => {
    oyentes.set(oyentes.size + 1, cb);
    return oyentes.size;
  },
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    if (cmd === "movil_avisar") movil.push(args as unknown as Aviso);
    else if (cmd === "bot_avisar") bot++;
    else if (cmd === "escudo_pendientes") return pendientes;
    else if (cmd === "plugin:event|listen") {
      const ev = String(args.event);
      porEvento.set(ev, [...(porEvento.get(ev) ?? []), Number(args.handler)]);
      return 1;
    }
    return null;
  },
};
(dom.window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
class Notificacion {
  static permission = "granted";
  constructor() {
    escritorio++;
  }
}
Object.defineProperty(dom.window, "Notification", { value: Notificacion, configurable: true });
for (const nombre of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "localStorage", "CustomEvent", "Event"]) {
  Object.defineProperty(g, nombre, { value: nombre === "window" ? dom.window : (dom.window as unknown as Record<string, unknown>)[nombre], writable: true, configurable: true });
}
g.IS_REACT_ACT_ENVIRONMENT = true;
let foco = true;
dom.window.document.hasFocus = () => foco;

// React y su reloj, con los de verdad; los nuestros van después.
const { createRoot } = require("react-dom/client") as typeof import("react-dom/client");
const deVerdad = { setImmediate: g.setImmediate as (f: () => void) => void };

const Module = require("module") as { _load: (id: string, ...r: unknown[]) => unknown };
const cargaOriginal = Module._load;
Module._load = function (id: string, ...resto: unknown[]) {
  // El sonido no pinta nada aquí, y lo que enseña la ventana tampoco.
  if (/(^|\/)sonidos$/.test(id)) return { sonar: (q: string) => void sonidos.push(q), sonarSiSeCayo: () => {} };
  if (/(^|\/)EscudoPedido$/.test(id)) return { __esModule: true, default: () => null };
  return cargaOriginal.call(this, id, ...resto);
};

// ── El reloj ────────────────────────────────────────────────────────────────
let ahora = 1_800_000_000_000;
let siguiente = 1;
const relojes = new Map<number, { cuando: number; cada: number | null; f: () => void }>();
Date.now = () => ahora;
const poner = (cada: boolean) => (f: () => void, ms = 0) => {
  relojes.set(siguiente, { cuando: ahora + Math.max(1, ms), cada: cada ? Math.max(1, ms) : null, f });
  return siguiente++;
};
const quitar = (id: number) => void relojes.delete(id);
for (const o of [g, dom.window as unknown as Record<string, unknown>]) Object.assign(o, { setTimeout: poner(false), setInterval: poner(true), clearTimeout: quitar, clearInterval: quitar });
const respirar = async () => {
  for (let i = 0; i < 4; i++) await new Promise<void>((r) => deVerdad.setImmediate(r));
};
/** Deja pasar `s` segundos, disparando lo que toque por el camino. */
async function pasan(s: number) {
  const fin = ahora + s * 1000;
  for (;;) {
    const toca = [...relojes.entries()].filter(([, r]) => r.cuando <= fin).sort((a, b) => a[1].cuando - b[1].cuando)[0];
    if (!toca) break;
    const [id, r] = toca;
    ahora = Math.max(ahora, r.cuando);
    if (r.cada) r.cuando = ahora + r.cada;
    else relojes.delete(id);
    await act(async () => r.f());
    await respirar();
  }
  ahora = fin;
}

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle: unknown = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${cond ? "" : ` — ${JSON.stringify(detalle)}`}`);
}

let raton = 0;
/** Mueves el ratón un poco: dos sitios distintos, como siempre que se mueve de verdad. */
function tocas() {
  for (let i = 0; i < 2; i++) dom.window.dispatchEvent(new dom.window.MouseEvent("pointermove", { screenX: ++raton, screenY: 5 }));
}
const teclea = () => dom.window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "a" }));
const emitir = (ev: string, payload: unknown) => act(async () => (porEvento.get(ev) ?? []).forEach((n) => oyentes.get(n)?.({ event: ev, id: 1, payload })));

(async () => {
  const { avisar, notify, forgetPane } = require("../src/lib/notify") as typeof import("../src/lib/notify");
  let n = 0;
  /** Una terminal que pregunta o termina, como la avisa `TerminalPane`. */
  const terminal = (clase: "ask" | "done", { enfocada = false } = {}) => {
    const id = 100 + ++n;
    const st = { id, viva: true };
    avisar({
      sonido: clase, mode: "fondo", tag: `${id}:${clase}`, title: `Proyecto ${id}`, body: "1. Sí", looking: enfocada,
      aLaVista: enfocada && foco, url: `/#terminal=${id}`, bot: { terminal: "t", proyecto: "p" }, sigueIgual: () => st.viva,
    } as Parameters<typeof avisar>[0]);
    return st;
  };
  /** Todo a cero, con el ratón quieto desde hace una hora. */
  const limpio = async (conFoco: boolean) => {
    await pasan(3600);
    movil = []; bot = 0; escritorio = 0; sonidos = [];
    foco = conFoco;
    dom.window.dispatchEvent(new dom.window.Event(conFoco ? "focus" : "blur"));
  };

  // ── Fallo 1: se fue y dejó Adeorq delante ─────────────────────────────────
  await limpio(true);
  terminal("ask");
  await pasan(5);
  ok("te fuiste con Adeorq delante y una terminal te pregunta: llega al móvil", movil.length === 1, movil);
  ok("y a tu bot, por la misma campana", bot === 1, bot);
  ok("con su clase y su terminal", movil[0]?.tipo === "pregunta" && movil[0]?.url === `/#terminal=${100 + n}`, movil[0]);
  ok("en el PC no sale el cartel de Windows, como siempre con la ventana delante", escritorio === 0, escritorio);
  await pasan(600);
  ok("y no se repite aunque siga sin contestar", movil.length === 1, movil.length);

  await limpio(true);
  terminal("ask", { enfocada: true });
  await pasan(5);
  ok("también si la que pregunta es justo la que dejaste abierta", movil.length === 1, movil.length);
  ok("que no suena en el PC, como hasta ahora", sonidos.length === 0, sonidos);

  await limpio(true);
  terminal("done", { enfocada: true });
  await pasan(5);
  ok("y si termina", movil.length === 1 && movil[0].tipo === "termino", movil);

  // ── Delante de verdad ─────────────────────────────────────────────────────
  await limpio(true);
  tocas();
  terminal("ask");
  await pasan(5);
  ok("con el ratón recién movido no va al móvil", movil.length === 0, movil);
  for (let i = 0; i < 6; i++) {
    await pasan(60);
    teclea();
  }
  ok("ni mientras sigues tecleando", movil.length === 0, movil);
  await pasan(135);
  ok("pero si te vas sin contestarla, llega a los dos minutos", movil.length === 1, movil);

  await limpio(true);
  tocas();
  const contestada = terminal("ask");
  await pasan(60);
  contestada.viva = false;
  await pasan(600);
  ok("contestada antes de irte, no llega nada", movil.length === 0, movil);

  await limpio(true);
  tocas();
  terminal("done");
  await pasan(30);
  teclea();
  await pasan(600);
  ok("un «terminó» con el que ya estabas delante no te persigue", movil.length === 0, movil);

  await limpio(true);
  tocas();
  await pasan(60);
  terminal("done");
  await pasan(130);
  ok("pero si no tocaste nada desde que terminó, es que ya te habías ido: llega", movil.length === 1, movil);

  // ── Lo que no es una mano ─────────────────────────────────────────────────
  await limpio(true);
  for (let i = 0; i < 5; i++) dom.window.dispatchEvent(new dom.window.MouseEvent("pointermove", { screenX: 900, screenY: 400 }));
  terminal("ask");
  await pasan(5);
  ok("el ratón parado con cosas moviéndose debajo no es estar delante", movil.length === 1, movil.length);

  // ── Otra ventana delante, lo de siempre ───────────────────────────────────
  await limpio(false);
  terminal("ask");
  await pasan(5);
  ok("con otra ventana delante, al móvil y al PC como siempre", movil.length === 1 && escritorio === 1 && sonidos.length === 1, { movil, escritorio, sonidos });

  await limpio(true);
  terminal("ask");
  foco = false;
  await pasan(5);
  ok("la ventana pierde el foco durante la espera: un aviso, no dos", movil.length === 1, movil.length);

  await limpio(true);
  void notify({ mode: "nunca", tag: "x:ask", title: "a", body: "b" });
  await pasan(300);
  ok("con los avisos apagados no sale nada", movil.length === 0, movil);

  await limpio(true);
  tocas();
  const cerrada = terminal("ask");
  await pasan(5);
  forgetPane(cerrada.id);
  await pasan(600);
  ok("una terminal cerrada no avisa después", movil.length === 0, movil);

  // ── Fallo 2: el escudo avisa al pedirlo ───────────────────────────────────
  const { default: EscudoVentana } = require("../src/components/EscudoVentana") as typeof import("../src/components/EscudoVentana");
  const { useEscudo } = require("../src/lib/escudoVivo") as typeof import("../src/lib/escudoVivo");
  const raiz = createRoot(dom.window.document.getElementById("raiz")!);
  await act(async () => raiz.render(React.createElement(EscudoVentana, { panes: [] })));
  await respirar();
  let id = 0;
  const pide = async (titulo: string, extra: Record<string, unknown> = {}) => {
    const p = { id: ++id, tipo: "pin", panel: 7, titulo, explicacion: ["x"], diff: "", hasta: "", detras: 0, tarde: false, ...extra };
    await emitir("escudo-pedido", p);
    return p;
  };
  const cierra = (p: { id: number }) => emitir("escudo-cerrado", { id: p.id });
  /** Lo que nadie contestó, como lo deja Rust en su lista. */
  const caduca = async (p: { id: number; titulo: string; panel: number | null }) => {
    await cierra(p);
    await act(async () => useEscudo.setState({ pendientes: [{ id: ++id, cuando: ahora, panel: p.panel, cli: "", titulo: p.titulo, explicacion: ["x"], veces: 1 }] }));
  };

  await limpio(false);
  // Trae Adeorq delante al pedir, como hace `traer_delante`.
  foco = true;
  dom.window.dispatchEvent(new dom.window.Event("focus"));
  let p = await pide("Va a publicar la web de tienda");
  // Al salir debajo del ratón quieto, Windows manda un movimiento que no hizo nadie.
  dom.window.dispatchEvent(new dom.window.MouseEvent("pointermove", { screenX: 333, screenY: 444 }));
  await pasan(30);
  ok("te piden el PIN y no estás: llega antes de medio minuto, no a los cinco", movil.length === 1, movil);
  ok("dice qué es y abre Decisiones", movil[0]?.cuerpo === "Va a publicar la web de tienda" && movil[0]?.url === "/#decisiones" && movil[0]?.tipo === "pregunta", movil[0]);
  await pasan(270);
  await caduca(p);
  await pasan(1200);
  ok("al caducar no te lo repite", movil.length === 1, movil.length);
  p = await pide("Va a publicar la web de tienda");
  await pasan(300);
  await caduca(p);
  ok("ni si la misma terminal vuelve a pedir lo mismo mientras te espera", movil.length === 1, movil.length);
  await act(async () => useEscudo.setState({ pendientes: [] }));

  await limpio(true);
  tocas();
  p = await pide("Va a borrar una tabla");
  await pasan(5);
  tocas();
  await pasan(40);
  await cierra(p);
  await pasan(600);
  ok("delante y lo contestas tú: nada al móvil", movil.length === 0, movil);

  await limpio(true);
  tocas();
  p = await pide("Va a gastar dinero");
  await pasan(5);
  tocas();
  await pasan(290);
  ok("estabas al pedirlo y te vas sin contestar: llega", movil.length === 1, movil);
  await cierra(p);

  await limpio(true);
  await pide("Lo abres tú de tu lista", { tarde: true });
  await pasan(300);
  ok("lo que abres tú de la lista no te avisa", movil.length === 0, movil);
  await cierra({ id });

  // Con dos sin contestar, la siguiente va a la lista sin abrir ventana.
  await limpio(true);
  await act(async () => useEscudo.setState({ pendientes: [{ id: ++id, cuando: ahora, panel: 9, cli: "", titulo: "Va a sacar una clave", explicacion: ["x"], veces: 0 }] }));
  await pasan(30);
  ok("lo que va directo a la lista también avisa", movil.length === 1 && movil[0].cuerpo === "Va a sacar una clave", movil);

  await limpio(true);
  await act(async () => useEscudo.setState({ pendientes: [{ id: ++id, cuando: ahora - 3_600_000, panel: 11, cli: "", titulo: "De antes de recargar", explicacion: ["x"], veces: 1 }] }));
  await pasan(300);
  ok("recargar la ventana no vuelve a avisar de lo viejo", movil.length === 0, movil);
  await act(async () => useEscudo.setState({ pendientes: [] }));

  // ── Lo que encontró la segunda mirada (2026-12-25) ────────────────────────
  await limpio(true);
  await act(async () => useEscudo.setState({ nombres: { 7: "web", 8: "tienda" } }));
  p = await pide("Va a publicar la web");
  await emitir("escudo-espera", { id: ++id, panel: 8, titulo: "Va a subir la 1.4.0" });
  const segunda = id;
  await pasan(30);
  ok("con dos PIN a la vez avisan los dos, aunque el segundo aguarde su turno", movil.length === 2, movil);
  ok("y cada uno dice qué terminal lo pide", /«web»/.test(movil[0]?.titulo) && /«tienda»/.test(movil[1]?.titulo), movil);
  await cierra(p);
  await emitir("escudo-pedido", { id: segunda, tipo: "pin", panel: 8, titulo: "Va a subir la 1.4.0", explicacion: ["x"], diff: "", hasta: "", detras: 0, tarde: false });
  await pasan(60);
  ok("al llegarle el turno a la segunda no se repite", movil.length === 2, movil.length);
  await cierra({ id: segunda });

  await limpio(true);
  tocas();
  await emitir("escudo-espera", { id: ++id, panel: 8, titulo: "Va a mover el dominio" });
  await cierra({ id });
  await pasan(600);
  ok("si dice que no a la que aguardaba, ya no avisa", movil.length === 0, movil);

  // Una terminal suelta en otra pantalla es otra ventana de la misma Adeorq.
  await limpio(false);
  const otra = (v: string) => {
    dom.window.localStorage.setItem("adeorq-delante", v);
    dom.window.dispatchEvent(new dom.window.StorageEvent("storage", { key: "adeorq-delante", newValue: v }));
  };
  otra(String(ahora));
  const enLaOtra = terminal("ask");
  await pasan(5);
  ok("escribiendo en otra ventana de Adeorq estás delante", movil.length === 0, movil);
  await pasan(135);
  ok("y si te vas de esa también, llega", movil.length === 1, movil);
  enLaOtra.viva = false;
  await limpio(true);
  dom.window.localStorage.removeItem("adeorq-delante");
  tocas();
  ok("la que tocas lo cuenta a las demás", Number(dom.window.localStorage.getItem("adeorq-delante")) === ahora, dom.window.localStorage.getItem("adeorq-delante"));
  foco = false;
  dom.window.dispatchEvent(new dom.window.Event("blur"));
  ok("y al perder el foco, que ya no", !Number(dom.window.localStorage.getItem("adeorq-delante")), dom.window.localStorage.getItem("adeorq-delante"));

  // Las otras dos ventanas que esperan un sí tuyo.
  const { default: PedirAbrir } = require("../src/components/PedirAbrir") as typeof import("../src/components/PedirAbrir");
  const { default: PedirSecreto } = require("../src/components/PedirSecreto") as typeof import("../src/components/PedirSecreto");
  await act(async () => raiz.render(React.createElement(React.Fragment, null, React.createElement(PedirAbrir), React.createElement(PedirSecreto))));
  await respirar();
  await limpio(true);
  await emitir("abrir-pedido", { peticion: 4, quien: "Hermes", bot: true, cli: "claude", carpeta: "C:\\proyectos\\tienda", encargo: "arregla la portada" });
  await pasan(30);
  ok("un bot que quiere abrir una terminal también avisa", movil.length === 1 && /Hermes/.test(movil[0].titulo) && /tienda/.test(movil[0].cuerpo), movil);
  await emitir("abrir-pedido-fin", 4);
  await limpio(true);
  await emitir("secreto-pedido", { nombre: "stripe", motivo: "cobrar en la tienda", deFuera: false, panel: 7, guardada: false });
  await pasan(30);
  ok("y una clave que te piden, sin que se escape nada más que su nombre", movil.length === 1 && /stripe/.test(movil[0].cuerpo), movil);
  await limpio(true);
  tocas();
  await emitir("abrir-pedido", { peticion: 5, quien: "Hermes", bot: true, cli: "claude", carpeta: "C:\\proyectos\\tienda", encargo: "x" });
  await pasan(5);
  await emitir("abrir-pedido-fin", 5);
  await pasan(600);
  ok("contestada, no", movil.length === 0, movil);

  // Lo que hace el móvil con cada aviso: el service worker de verdad, el que va en movil.rs.
  const rust = (require("node:fs") as { readFileSync(r: string, c: string): string }).readFileSync("src-tauri/src/movil.rs", "utf8");
  const sw = /const SERVICE_WORKER: &str = r##"([\s\S]*?)"##;/.exec(rust)![1];
  const alLlegar: Record<string, (e: unknown) => void> = {};
  let enseñadas: { titulo: string; o: { tag: string; renotify?: boolean } }[] = [];
  new Function("self", sw)({ addEventListener: (ev: string, f: (e: unknown) => void) => (alLlegar[ev] = f), registration: { showNotification: (titulo: string, o: { tag: string }) => enseñadas.push({ titulo, o }) }, location: { origin: "http://localhost" } });
  const llegan = (...ds: { titulo: string; cuerpo: string; url: string }[]) => {
    enseñadas = [];
    for (const d of ds) alLlegar.push({ data: { json: () => d }, waitUntil: () => {} });
    return new Set(enseñadas.map((x) => x.o.tag)).size;
  };
  const pin = { titulo: "Un agente espera tu PIN en el PC", url: "/#decisiones" };
  ok("en el móvil, un PIN no tapa al otro", llegan({ ...pin, cuerpo: "Va a publicar" }, { ...pin, cuerpo: "Va a borrar" }) === 2, enseñadas);
  const ask = { titulo: "tienda · espera tu OK", cuerpo: "1. Sí · 2. No" };
  ok("ni una terminal a otra del mismo proyecto", llegan({ ...ask, url: "/#terminal=3@9" }, { ...ask, url: "/#terminal=4@9" }) === 2, enseñadas);
  ok("la misma terminal sí se queda con lo último, y vuelve a sonar", llegan({ ...ask, url: "/#terminal=3@9" }, { titulo: "tienda · terminó", cuerpo: "web", url: "/#terminal=3@9" }) === 1 && enseñadas.every((x) => x.o.renotify === true), enseñadas);

  console.log(fallos === 0 ? "\nTODO BIEN" : `\n${fallos} FALLOS`);
  process.exit(fallos ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
