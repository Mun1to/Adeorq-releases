// Banco de `src/lib/enQueSeVa.ts`: desde cuándo cuenta la ventana de una
// cuenta, sus conversaciones como filas, los repartos y la curva del %.
//
//     pnpm bancos enQueSeVa
process.env.TZ = "Europe/Madrid";

import { curvaDe, filasDe, horaUTC, repartir, ventanaDe, type Conversacion, type Gasto, type LecturaCuota } from "../src/lib/enQueSeVa";
import type { Cubo } from "../src/lib/usoDelPerfil";

let fallos = 0;
function es(que: string, sale: unknown, debe: unknown) {
  const a = JSON.stringify(sale);
  const b = JSON.stringify(debe);
  if (a === b) console.log(`  ok    ${que}`);
  else {
    fallos++;
    console.log(`  MAL   ${que}\n        sale ${a}\n        debe ${b}`);
  }
}

const ahora = Date.parse("2026-12-07T22:00:00+01:00");
const lineas = (pct: number, resets: string, resetsAt = 0, label = "Current week (all models)") => [
  { label: "Current session", percent: 3, resets: "11pm (Europe/Madrid)", resetsAt: 0 },
  { label, percent: pct, resets, resetsAt },
];

console.log("La ventana de cada cuenta");
{
  const s = ventanaDe({ lines: lineas(82, "Dec 9, 8am (Europe/Madrid)"), note: "", plan: "" }, "", ahora);
  es("una semana: siete días antes de renovarse, con su %", s && [new Date(s.desde).toString().slice(0, 21), s.pct, s.periodo], ["Wed Dec 02 2026 08:00", 82, "semana"]);
  const m = ventanaDe({ lines: [{ label: "Monthly", percent: 100, resets: "", resetsAt: Date.parse("2026-12-30T18:05:00+01:00") }], note: "", plan: "" }, "", ahora);
  es("un mes: un mes antes, y lo dice", m && [new Date(m.desde).toString().slice(0, 21), m.periodo], ["Mon Nov 30 2026 18:05", "mes"]);
  es("sin fecha de renovación no se sabe desde cuándo", ventanaDe({ lines: [{ label: "Current week (all models)", percent: 5, resets: "", resetsAt: 0 }], note: "", plan: "" }, "", ahora), null);
  const con = (label: string, iso: string) => ({ lines: [{ label, percent: 50, resets: "", resetsAt: Date.parse(iso) }], note: "", plan: "" });
  const iso = (w: { desde: number } | null) => (w ? new Date(w.desde).toISOString() : null);
  const primavera = Date.parse("2027-03-27T12:00:00+01:00");
  const dst = ventanaDe(con("Current week (all models)", "2027-04-01T08:00:00+02:00"), "claude", primavera);
  es("una semana que cruza el cambio de hora dura 168 horas", dst && (Date.parse("2027-04-01T08:00:00+02:00") - dst.desde) / 3_600_000, 168);
  es("el mes de Copilot empieza el día 1 del anterior, en UTC", iso(ventanaDe(con("Monthly", "2027-04-01T00:00:00Z"), "copilot", primavera)), "2027-03-01T00:00:00.000Z");
  es("un mes que se renueva un 31 empieza el último día del anterior", iso(ventanaDe(con("Monthly", "2027-03-31T10:00:00Z"), "copilot", primavera)), "2027-02-28T10:00:00.000Z");
  es("el mes de Codex son 30 días justos", iso(ventanaDe(con("Current month", "2026-12-30T17:05:00Z"), "codex", ahora)), "2026-11-30T17:05:00.000Z");
  es("una lectura de antes de renovarse no dice desde cuándo", ventanaDe(con("Current week (all models)", "2026-12-07T08:00:00+01:00"), "claude", ahora), null);
  es("la hora como la escriben los cubos, en UTC", horaUTC(Date.parse("2026-12-02T08:00:00+01:00")), "2026-12-02T07");
}

const gasto = (modelo: string, n: number, subagentes = false): Gasto => ({ modelo, subagentes, entrada: n, salida: 0, cacheLeida: 0, cacheEscrita: 0, respuestas: 1 });
const conv = (id: string, clase: Conversacion["clase"], proyecto: string, gastos: Gasto[], extra: Partial<Conversacion> = {}): Conversacion => ({
  id,
  cli: "claude",
  cuenta: "claude|",
  proyecto,
  titulo: "",
  clase,
  abiertaPor: "",
  nombre: "",
  desde: "2026-12-03T10",
  hasta: "2026-12-03T12",
  gastos,
  ...extra,
});

console.log("Las conversaciones como filas");
const convs = [
  conv("a", "propia", "C:\\proyectos\\Adeorq", [gasto("claude-opus-5-5", 60), gasto("claude-sonnet-5-5", 10, true)], { titulo: "  Sesiones y terminales " }),
  conv("b", "delegada", "C:\\proyectos\\Orquio", [gasto("claude-opus-5-5", 25)], { abiertaPor: "Orquio General" }),
  conv("c", "programa", "C:\\proyectos\\Adeorq", [gasto("claude-haiku-5-5", 5)]),
  conv("d", "propia", "C:\\proyectos\\web", [gasto("claude-opus-5-5", 0)]),
];
const filas = filasDe(convs);
es("de la que más gastó a la que menos, y sin las que no gastaron", filas.map((f) => f.id), ["a", "b", "c"]);
es("cada una con su parte, su proyecto y su título limpio", [filas[0].parte, filas[0].proyecto, filas[0].titulo], [0.7, "Adeorq", "Sesiones y terminales"]);
es("el modelo es el que más se llevó, subagentes incluidos", filas.map((f) => f.modelo), ["Opus 5.5", "Opus 5.5", "Haiku 5.5"]);
es("quién la abrió viaja con ella", [filas[1].clase, filas[1].abiertaPor], ["delegada", "Orquio General"]);

console.log("Los repartos");
es("por quién", repartir(filas, "quien").map((x) => [x.clave, x.tokens]), [["propia", 70], ["delegada", 25], ["programa", 5]]);
es("por proyecto, juntando las del mismo", repartir(filas, "proyecto").map((x) => [x.clave, x.tokens]), [["Adeorq", 75], ["Orquio", 25]]);
es("por modelo, con su parte", repartir(filas, "modelo").map((x) => [x.clave, x.parte]), [["Opus 5.5", 0.95], ["Haiku 5.5", 0.05]]);

console.log("La curva del %");
{
  const v = ventanaDe({ lines: lineas(80, "Dec 9, 8am (Europe/Madrid)"), note: "", plan: "" }, "", ahora)!;
  const cubo = (hora: string, n: number, cuenta = "claude|"): Cubo => ({ hora, cli: "claude", modelo: "claude-opus-5-5", carpeta: "", cuenta, entrada: n, salida: 0, cacheLeida: 0, cacheEscrita: 0, respuestas: 1 });
  const cubos = [cubo("2026-12-01T10", 999), cubo("2026-12-03T10", 25), cubo("2026-12-07T10", 75), cubo("2026-12-07T11", 500, "codex|")];
  const est = curvaDe([], cubos, "claude|", v, ahora);
  es("sin lecturas se estima: de 0 a lo de ahora, al ritmo de lo gastado", [est.estimada, est.puntos.map((p) => Math.round(p.pct))], [true, [0, 20, 80, 80]]);
  es("lo de antes de renovarse y lo de otra cuenta no entra", est.puntos.length, 4);
  const lectura = (at: string, pct: number, cuenta = "claude|"): LecturaCuota => ({ at: Date.parse(at), cuenta, lineas: lineas(pct, "Dec 9, 8am (Europe/Madrid)") });
  const reales = curvaDe([lectura("2026-12-07T09:00:00+01:00", 60), lectura("2026-12-01T09:00:00+01:00", 90), lectura("2026-12-05T09:00:00+01:00", 30), lectura("2026-12-06T09:00:00+01:00", 50, "codex|")], cubos, "claude|", v, ahora);
  es("con dos lecturas o más, son ellas, en orden y solo las de su ventana", [reales.estimada, reales.puntos.map((p) => p.pct)], [false, [30, 60]]);
}

console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
process.exit(fallos ? 1 : 0);
