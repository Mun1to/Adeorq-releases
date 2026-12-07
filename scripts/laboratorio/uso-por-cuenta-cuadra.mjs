// Que los tokens por cuenta de `uso_historia.rs` cuadren con los transcripts de
// verdad: en la cuenta principal de Claude tienen que dar lo mismo que
// `scripts/cuota-por-terminal.mjs`, que los suma por su cuenta y con otro código.
// Y que «en qué se fue» (`uso_conversaciones`) reparta lo mismo por conversación.
//
//   node scripts/laboratorio/uso-por-cuenta-cuadra.mjs [AAAA-MM-DD] [AAAA-MM-DD]
//
// Desde y hasta, días de la hora de esta máquina e inclusivos; sin fechas, los
// siete días antes de hoy (hoy no, que se sigue escribiendo mientras se lee).
// Lanza `cargo test` (la prueba ignorada `por_cuenta_de_verdad`), así que la
// primera vez compila. Saca lo de cada cuenta y sale con 1 si la principal no
// cuadra. Solo LEE: ni la prueba ni el script escriben en las carpetas de las
// cuentas, y la prueba no guarda lo leído.
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const raiz = join(import.meta.dirname, "..", "..");
const pad = (n) => String(n).padStart(2, "0");
const dia = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fechas = process.argv.slice(2).filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const ayer = new Date(Date.now() - 86_400_000);
const hasta = fechas[1] ?? fechas[0] ?? dia(ayer);
const desde = fechas[0] ?? dia(new Date(ayer.getTime() - 6 * 86_400_000));

// La hora UTC de cada borde: los cubos de Rust son horas en UTC y la zona de
// aquí se mueve en horas enteras, así que un día local son horas UTC enteras.
const horaUtc = (d) => d.toISOString().slice(0, 13);
const desdeUtc = horaUtc(new Date(`${desde}T00:00:00`));
const hastaUtc = horaUtc(new Date(`${hasta}T23:59:59`));

const json = join(tmpdir(), `uso-por-cuenta-cuadra-${process.pid}.json`);
execFileSync(process.execPath, [join(raiz, "scripts", "cuota-por-terminal.mjs"), desde, hasta, "--json", json], { stdio: ["ignore", "ignore", "inherit"] });
const medido = JSON.parse(readFileSync(json, "utf8"));
const script = medido.resumen.total;
const clasesScript = medido.resumen.porClase;
const convsScript = {};
for (const c of medido.conversaciones) convsScript[c.clase] = (convsScript[c.clase] ?? 0) + 1;
rmSync(json, { force: true });

const salida = execFileSync("cargo", ["test", "--lib", "uso_historia::pruebas::por_cuenta_de_verdad", "--", "--ignored", "--nocapture"], {
  cwd: join(raiz, "src-tauri"),
  env: { ...process.env, CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR || "C:\\ct", ADEORQ_USO_DESDE: desdeUtc, ADEORQ_USO_HASTA: hastaUtc },
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
  maxBuffer: 64 << 20,
});
const cuentas = salida.split("\n").filter((l) => l.startsWith("CUADRA ")).map((l) => JSON.parse(l.slice(7)));
const clases = salida.split("\n").filter((l) => l.startsWith("CLASE ")).map((l) => JSON.parse(l.slice(6)));
const leidos = /(\d+ archivos en [\d.]+ s)/.exec(salida)?.[1] ?? "";

console.log(`Del ${desde} al ${hasta} (UTC ${desdeUtc} a ${hastaUtc}); Rust: ${leidos}`);
const M = (n) => `${(n / 1e6).toFixed(2)} M`;
for (const c of cuentas) {
  console.log(`  ${(c.cuenta || "(sin cuenta)").padEnd(70)} ${String(c.respuestas).padStart(7)} respuestas · nuevos ${M(c.entrada + c.salida + c.cacheEscrita).padStart(10)} · caché leída ${M(c.cacheLeida).padStart(11)}`);
}

const principal = cuentas.find((c) => c.cuenta === "claude|");
const pares = [
  ["respuestas", script.msgs, principal?.respuestas ?? 0],
  ["entrada", script.in, principal?.entrada ?? 0],
  ["caché escrita", script.cw, principal?.cacheEscrita ?? 0],
  ["caché leída", script.cr, principal?.cacheLeida ?? 0],
  ["salida", script.out, principal?.salida ?? 0],
];
console.log("\nLa principal de Claude, script frente a uso_historia:");
let mal = false;
for (const [nombre, a, b] of pares) {
  const dif = b - a;
  const rel = a ? Math.abs(dif) / a : b ? 1 : 0;
  // Las respuestas, exactas. Los tokens, con una diezmilésima: el script se
  // queda con el mayor uso de los trozos de una respuesta y la app con el
  // primero, que el 7-dic eran iguales en toda la semana. Lo que el script
  // descarta por salir en dos archivos (la copia con que nace un subagente
  // «fork») la app ya no lo lee: medido el 7-dic, 3 de 7.485, 9.080 de salida.
  const ok = nombre === "respuestas" ? dif === 0 : rel <= 0.0001;
  if (!ok) mal = true;
  console.log(`  ${ok ? "ok " : "MAL"} ${nombre.padEnd(14)} ${String(a).padStart(14)} ${String(b).padStart(14)}  (${dif >= 0 ? "+" : ""}${dif}, ${(rel * 100).toFixed(3)} %)`);
}

// «En qué se fue» (`uso_conversaciones`), por clase. No tiene que dar igual: el
// script mira quién la abrió solo en los rastros y su origen por lo gastado, y
// la app además en `delegadas.json` y su origen por la primera línea. Se avisa
// de lo que se separe más de un 1 % del total, para mirarlo.
const nuevos = (b) => b.entrada + b.salida + b.cacheEscrita;
const todo = nuevos({ entrada: script.in, salida: script.out, cacheEscrita: script.cw }) || 1;
console.log("\nPor clase, conversaciones y tokens nuevos (script frente a la app):");
const nombres = new Set([...Object.keys(clasesScript), ...clases.map((c) => c.clase)]);
let suma = 0;
for (const n of [...nombres].sort()) {
  const s = clasesScript[n] ?? { in: 0, out: 0, cw: 0, msgs: 0 };
  const a = clases.find((c) => c.clase === n) ?? { entrada: 0, salida: 0, cacheEscrita: 0, conversaciones: 0, respuestas: 0 };
  const ns = nuevos({ entrada: s.in, salida: s.out, cacheEscrita: s.cw });
  const dif = nuevos(a) - ns;
  suma += a.respuestas;
  const ojo = Math.abs(dif) / todo > 0.01 ? "ojo" : "   ";
  console.log(`  ${ojo} ${n.padEnd(11)} ${String(convsScript[n] ?? 0).padStart(4)} ${String(a.conversaciones).padStart(4)}   ${M(ns).padStart(10)} ${M(nuevos(a)).padStart(10)}  (${(dif / todo >= 0 ? "+" : "") + ((dif / todo) * 100).toFixed(2)} % del total)`);
}
// Lo que sí tiene que cuadrar: entre todas las clases, cada respuesta una vez.
const okConv = suma === (principal?.respuestas ?? 0);
if (!okConv) mal = true;
console.log(`  ${okConv ? "ok " : "MAL"} respuestas por conversación ${suma}, por hora ${principal?.respuestas ?? 0}`);
process.exit(mal ? 1 : 0);
