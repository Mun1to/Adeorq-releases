// Una terminal en su propia ventana, vista desde la principal (`lib/sueltas.ts`).
//
// Las dos ventanas son dos WebView; aquí son el mismo proceso, con los eventos de
// Tauri de mentira y el módulo de verdad a cada lado. Lo que no puede pasar: que la
// principal conteste «no tengo pintada la terminal 1», que la lista salga sin su
// nombre, o que una entrega no le llegue por estar fuera (2026-12-22, 1:31).
//
//   pnpm bancos sueltas

declare const require: (m: string) => unknown;
declare const process: { exit(codigo: number): never };

import type { PaneStatus } from "../src/lib/pty";

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${cond || !detalle ? "" : ` — ${detalle}`}`);
}

let ahora = 1_800_000_000_000;
Date.now = () => ahora;
const relojes: Array<{ fn: () => void; ms: number }> = [];
const plazos: Array<() => void> = [];
const tecleado: Array<{ id: number; texto: string }> = [];
const oyentes = new Map<string, Set<number>>();
const vueltas = new Map<number, (e: { payload: unknown }) => void>();
let sig = 0;
const ventana = new EventTarget();
const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = { getItem: () => null, setItem: () => {} };
g.window = Object.assign(ventana, {
  setInterval: (fn: () => void, ms: number) => relojes.push({ fn, ms }),
  clearInterval: () => {},
  setTimeout: (fn: () => void) => plazos.push(fn),
  clearTimeout: () => {},
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    transformCallback: (fn: (e: { payload: unknown }) => void) => (vueltas.set(++sig, fn), sig),
    invoke: async (cmd: string, a: Record<string, unknown> = {}) => {
      if (cmd === "plugin:event|listen") {
        const que = String(a.event);
        if (!oyentes.has(que)) oyentes.set(que, new Set());
        oyentes.get(que)!.add(a.handler as number);
        return a.handler;
      }
      // Por JSON, como cruza de verdad de una ventana a otra: nada se comparte.
      if (cmd === "plugin:event|emit") {
        for (const h of oyentes.get(String(a.event)) ?? []) vueltas.get(h)?.({ payload: JSON.parse(JSON.stringify(a.payload)) });
        return null;
      }
      if (cmd === "datos_panel") return { cwd: "C:\\x", command: ["claude"] };
      if (cmd === "madres_de_delegadas") return [];
      if (cmd === "pty_send" && a.texto) tecleado.push({ id: Number(a.id), texto: String(a.texto) });
      return null;
    },
  },
});

const term = require("../src/lib/terminales") as typeof import("../src/lib/terminales");
const { useCabina } = require("../src/lib/cabina") as typeof import("../src/lib/cabina");
const sueltas = require("../src/lib/sueltas") as typeof import("../src/lib/sueltas");
const vivo = require("../src/lib/vueltaArribaVivo") as typeof import("../src/lib/vueltaArribaVivo");
const { MIRAR_MS } = require("../src/lib/vueltaArriba") as typeof import("../src/lib/vueltaArriba");

const respira = () => new Promise<void>((r) => setTimeout(r, 0));
const raya = "─".repeat(60);
const estado = (id: number, extra: Partial<PaneStatus> = {}): PaneStatus => ({ id, name: `p${id}`, cwd: "C:\\x", agent: true, agentsLive: 0, state: "lista", porque: "", ...extra });

async function main() {
  vivo.conectarVueltaArriba();
  await respira();
  vivo.apuntarHija(2, 1);
  await respira();
  // Antes de sacarla estaba trabajando: ese estado se quedaba parado para siempre.
  useCabina.getState().apuntarEstado(estado(1, { state: "a_medias" }));
  ok("sin foto ni xterm, no hay pantalla", term.pantallaDe(1) === null && term.xtermDe(1) === null);

  // La ventana suelta: su xterm, su estado y su panel.
  let filas = ["✻ Worked for 4s · done 7:58", raya, "❯", raya, "  ⏵⏵ auto mode on"];
  const enOtra = { rows: 5, buffer: { active: { baseY: 0, getLine: (y: number) => ({ translateToString: () => filas[y] ?? "" }) } } };
  let suyo = estado(1, { name: "Orquio General", model: "Opus 5.6" });
  term.registrarTerminal(1, enOtra as unknown as Parameters<typeof term.registrarTerminal>[1]);
  sueltas.publicarSuelta(1, () => suyo);
  const contar = relojes.find((r) => r.ms === sueltas.FOTO_CADA_MS)!.fn;
  contar();
  await respira();
  term.olvidarTerminal(1);

  ok("la principal ve su pantalla", term.pantallaDe(1)?.[2] === "❯", JSON.stringify(term.pantallaDe(1)));
  ok("y la da por suelta, con su nombre y su estado", sueltas.estadosDeSueltas()[0]?.name === "Orquio General" && sueltas.estadosDeSueltas()[0].state === "lista", JSON.stringify(sueltas.estadosDeSueltas()));

  vivo.alEntregar({ hija: 2, madre: 1, estado: "hecho", resumen: "Hecho todo lo del encargo.", ms: 5 });
  for (let i = 0; i < 2; i++) {
    ahora += MIRAR_MS;
    relojes.find((r) => r.ms === MIRAR_MS)!.fn();
  }
  ok("una madre en su ventana recibe la entrega", tecleado.length === 1 && tecleado[0].id === 1 && tecleado[0].texto.includes("Hecho todo lo del encargo"), JSON.stringify(tecleado));

  // `compactarme`: el panel que lo hace está en la otra ventana.
  let oido = 0;
  let deLaPrincipal = true;
  ventana.addEventListener("adeorq:traspaso", (ev) => {
    if (deLaPrincipal) return void (deLaPrincipal = false);
    const d = (ev as CustomEvent<{ id: number; hecho: boolean; parte?: string }>).detail;
    oido++;
    d.hecho = true;
    d.parte = "aceptado";
  });
  const r = await sueltas.pedirTraspaso({ id: 1, que: "propia", hecho: false, propia: { mensaje: "guarda esto", seguir: null } });
  ok("compactarme llega a su ventana y vuelve con su respuesta", oido === 1 && r.hecho && r.parte === "aceptado", JSON.stringify({ oido, r }));
  deLaPrincipal = true;
  const otra = await sueltas.pedirTraspaso({ id: 77, que: "propia", hecho: false });
  ok("de una que no está en ningún sitio se sigue diciendo que no", !otra.hecho);

  filas = ["PS C:\\x>"];
  suyo = { ...suyo };
  for (const h of oyentes.get("suelta:vuelve") ?? []) vueltas.get(h)?.({ payload: 1 });
  ok("al volver al tablero, su foto se tira", term.pantallaDe(1) === null && !sueltas.estaSuelta(1));

  console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
  process.exit(fallos ? 1 : 0);
}
void main();
