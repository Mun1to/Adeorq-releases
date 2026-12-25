// El ritmo de gasto de una cuenta y a qué hora se acaba (`lib/ritmoCuota.ts`,
// `parteDelEquipo`), y que recién renovada se vuelve a leer (`lib/cuota.ts`).
//
//     node scripts/bancos.mjs ritmoCuota

const respuestas: Array<{ pct: number; renueva: number }> = [];
let preguntas = 0;
const g = globalThis as unknown as Record<string, unknown>;
g.window = {
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string) => {
      if (cmd === "detect_clis") return [{ id: "claude", exe: "claude", path: "claude" }];
      if (cmd === "account_ready") return true;
      if (cmd === "plan_info") return { subscription: "max", tier: "" };
      preguntas++;
      const r = respuestas[Math.min(preguntas, respuestas.length) - 1];
      return { note: "", plan: "", lines: [{ label: "Current week (all models)", percent: r.pct, resets: "", resetsAt: r.renueva }] };
    },
    transformCallback: () => 0,
  },
};
let ahora = Date.UTC(2026, 11, 23, 7, 0);
Date.now = () => ahora;

const { ritmoDe, seAcaba } = require("../src/lib/ritmoCuota") as typeof import("../src/lib/ritmoCuota");
const { parteDelEquipo, mirarMundo } = require("../src/lib/mundo") as typeof import("../src/lib/mundo");
const { limitesDe, leidaAntesDeRenovarse } = require("../src/lib/cuota") as typeof import("../src/lib/cuota");
const { mainAccount } = require("../src/lib/pty") as typeof import("../src/lib/pty");
import type { LecturaCuota } from "../src/lib/enQueSeVa";

setTimeout(() => {
  console.log("FALLA el banco no acabó en 20 s");
  process.exit(1);
}, 20_000).unref();

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle: unknown = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${detalle === "" ? "" : ` — ${typeof detalle === "string" ? detalle : JSON.stringify(detalle)}`}`);
}
const H = 3_600_000;
const T = Date.UTC(2026, 11, 22, 12, 0);
const RENUEVA = T + 60 * H;
const lee = (horasAtras: number, pct: number, renueva = RENUEVA, cuenta = "claude|"): LecturaCuota => ({
  at: T - horasAtras * H,
  cuenta,
  lineas: [{ label: "Current week (all models)", percent: pct, resets: "", resetsAt: renueva }] as LecturaCuota["lineas"],
});
const viva = (gastado: number, renueva = RENUEVA) => ({ cuenta: mainAccount("claude"), instalado: true, conectada: true, gastado, renueva, periodo: "semana" as const });
const linea = (gastado: number, ls: LecturaCuota[], renueva = RENUEVA) => parteDelEquipo([viva(gastado, renueva)], T, undefined, ls).split("\n").find((l) => l.startsWith("- Claude")) ?? "";

void (async () => {
  // --- el ritmo ---
  const dia = [lee(30, 38), lee(24, 40), lee(12, 52), lee(3, 58), lee(0, 60)];
  const r = ritmoDe(dia, "claude|", T);
  ok("de 40 a 60 en 24 h son 20 puntos", r?.gastado === 20 && r.horas === 24, r);
  ok("al 60 % y a ese ritmo se acaba en 48 h", seAcaba(r!, 60, T) === T + 48 * H, seAcaba(r!, 60, T)! - T);
  ok("la última lectura de antes del tramo dice por dónde iba", ritmoDe([lee(26, 40), lee(2, 60)], "claude|", T)?.gastado === 20);
  ok("lo de otra cuenta no cuenta", ritmoDe([...dia, lee(5, 99, RENUEVA, "claude|C:\\otra")], "claude|", T)?.gastado === 20);
  ok("con tres horas de lecturas no se dice nada", ritmoDe([lee(3, 10), lee(0, 20)], "claude|", T) === null);
  ok("con una sola, tampoco", ritmoDe([lee(10, 10)], "claude|", T) === null && ritmoDe([], "claude|", T) === null);
  // Cruza una renovación hace 4 h: de 90 a 98 antes, y 3 desde entonces.
  const cruza = [lee(24, 90, T - 4 * H), lee(5, 98, T - 4 * H), lee(3, 1), lee(0, 3)];
  ok("cruzar una renovación suma lo de antes y lo de después", ritmoDe(cruza, "claude|", T)?.gastado === 11, ritmoDe(cruza, "claude|", T));

  // --- lo que lee el agente ---
  const seVa = linea(60, dia);
  ok("dice a qué hora se acaba y cuánto antes de renovarse", /⚠ al ritmo de las últimas 24 h \(20 %\) se acaba en 2 días, el jueves a las \d+:\d\d, 12 h antes de renovarse/.test(seVa), seVa);
  const sobra = linea(20, [lee(24, 15), lee(12, 18), lee(0, 20)]);
  ok("si no se acaba, con cuánto llega y que se le puede dar más", /llega a renovarse con el 33 % gastado: puedes darle más trabajo, que el 67 % se perdería/.test(sobra), sobra);
  const justa = linea(60, [lee(24, 48), lee(12, 55), lee(0, 60)]);
  ok("justa, sin invitar a más", /llega a renovarse con el 90 % gastado: va justa y no se acaba/.test(justa), justa);
  ok("parada todo el día, lo dice", /no se ha movido/.test(linea(20, [lee(24, 20), lee(0, 20)])));
  ok("sin lecturas, la línea de siempre", !/ritmo/.test(linea(60, [])), linea(60, []));
  ok("en el 100 %, nada que calcular", !/ritmo/.test(linea(100, dia)));
  ok("leída antes de renovarse, tampoco", !/ritmo/.test(linea(98, dia, T - H)));

  // --- recién renovada se vuelve a leer ---
  // Las 7:58 y se renueva a las 8:00: el 98 % de la semana vieja, y a las 8:07 el 0.
  const ocho = Date.UTC(2026, 11, 23, 7, 0);
  respuestas.push({ pct: 98, renueva: ocho }, { pct: 0, renueva: ocho + 168 * H });
  ahora = ocho - 2 * 60_000;
  const cuentas = [mainAccount("claude")];
  ok("a las 7:58, el 98 %", (await mirarMundo(cuentas))[0].gastado === 98);
  ahora = ocho - 60_000;
  ok("un minuto después vale la misma lectura", (await mirarMundo(cuentas))[0].gastado === 98 && preguntas === 1, preguntas);
  ahora = ocho + 7 * 60_000;
  const tras = (await mirarMundo(cuentas))[0].gastado;
  ok("a las 8:07 se vuelve a leer, aunque la otra tenga nueve minutos", tras === 0 && preguntas === 2, { tras, preguntas });
  ahora += 60_000;
  await mirarMundo(cuentas);
  await limitesDe({ provider: "claude", dir: "" });
  ok("y después, lo de siempre", preguntas === 2, preguntas);
  // Un cliente que tras renovarse siga dando la fecha vieja no se pregunta sin parar.
  ok("leída después de la hora, no se da por vieja", !leidaAntesDeRenovarse({ renueva: ocho }, ocho + 1, ocho + 60_000) && leidaAntesDeRenovarse({ renueva: ocho }, ocho - 1, ocho));
  ok("el tope de 5 horas cuenta igual", leidaAntesDeRenovarse({ renueva: ocho + H, sesionRenueva: ocho }, ocho - 1, ocho));

  console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
  process.exit(fallos ? 1 : 0);
})();
