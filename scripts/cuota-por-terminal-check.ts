// Lo que suma `cuota-por-terminal.mjs`: precios, conversaciones ya cerradas y qué
// despertó cada turno.
//
//     node scripts/bancos.mjs cuota-por-terminal
//
// Las frases de los avisos salen de `trozoDe` y no copiadas: si cambian en la app, el
// guion dejaría de reconocerlas sin que nadie se enterara.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lineaPara, type AvisoArriba } from "../src/lib/vueltaArriba";

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle: unknown = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${detalle === "" ? "" : ` — ${JSON.stringify(detalle)}`}`);
}
const cerca = (a: number, b: number) => Math.abs(a - b) < 1e-9;
setTimeout(() => {
  console.log("FALLA el banco no acabó en 20 s");
  process.exit(1);
}, 20_000).unref();

/** Un `import()` de verdad: `tsc` a CommonJS lo cambiaría por un `require`, y son `.mjs`. */
const traer = new Function("r", "return import(r)") as (r: string) => Promise<any>;
const deAqui = (f: string) => traer(`file:///${join(process.cwd(), "scripts", "cuota", f).replace(/\\/g, "/")}`);

void (async () => {
  const { costeDe, preciosDe, PRECIOS } = await deAqui("precios.mjs");
  const { ahorros, conversacionesDe, deRuta, repartoDe } = await deAqui("historia.mjs");
  const { claseDeEntrada, despertaresDe } = await deAqui("despertares.mjs");

  // --- precios ---
  const M = 1_000_000;
  ok("la caché de una hora vale el doble que la entrada y la de cinco minutos 1,25", cerca(costeDe("claude-opus-5-6", { msgs: 1, in: 0, cw: 2 * M, cw1h: M, cr: 0, out: 0 }).usdCw, 4 * 2 + 4 * 1.25));
  ok("un modelo que no está en la lista se pesa como el último de su familia", preciosDe("claude-opus-9-9") === preciosDe("claude-opus-9-1") && preciosDe("claude-sonnet-9")[1] === PRECIOS["claude-sonnet-5-6"][1]);
  const haiku = (n: number) => costeDe("claude-haiku-5-5", { msgs: 1, in: n, cw: 0, cr: 0, out: 0 }).usdIn / n;
  ok("Haiku con más de 100.000 tokens de entrada, cinco veces más", cerca(haiku(200_000) / haiku(50_000), 5));

  // --- las conversaciones, también las cerradas ---
  const A = "\\\\?\\C:\\u\\.claude\\projects\\C--x\\aaa.jsonl";
  const SUB = "C:\\u\\.claude\\projects\\C--x\\aaa\\subagents\\agent-1.jsonl";
  ok("de la ruta, su conversación y si es de un subagente", deRuta(A)?.id === "aaa" && !deRuta(A)?.sub && deRuta(SUB)?.id === "aaa" && deRuta(SUB)?.sub === true && deRuta("C:\\otra\\cosa.jsonl") === null);
  const cubo = (hora: string, modelo: string, x: object = {}) => ({ cli: "claude", hora, modelo, entrada: 0, salida: M, cacheLeida: 0, cacheEscrita: 0, respuestas: 10, ...x });
  const historia = {
    [A]: { titulo: "La que orquesta", cubos: [cubo("2026-01-05T07", "claude-opus-5-6"), cubo("2026-01-05T08", "claude-opus-5-6"), cubo("2026-01-06T09", "claude-opus-5-6", { cli: "codex" })] },
    [SUB]: { cubos: [cubo("2026-01-05T09", "claude-opus-5-6")] },
    "C:\\u\\.claude\\projects\\C--y\\bbb.jsonl": { titulo_ia: "Otra", cubos: [cubo("2026-01-06T09", "claude-opus-5-6"), cubo("2026-01-06T10", "claude-sonnet-5-6")] },
  };
  const convs = conversacionesDe(historia, "2026-01-05T08", "2026-01-12T08");
  ok("solo Claude y solo entre las dos horas, de más gasto a menos", convs.map((c: any) => [c.titulo, c.total.usd]).join() === "La que orquesta,40,Otra,30", convs.map((c: any) => [c.titulo, c.total.usd]));
  const r = repartoDe(convs);
  ok("el hilo y los subagentes suman el total", r.total.usd === 70 && r.hilo.usd === 50 && r.subagentes.usd === 20 && r.porModelo.opus.usd === 60 && r.porDia["2026-01-06"].usd === 30);
  const x = ahorros(convs, { madre: "aaa" });
  ok("con Sonnet a mitad de precio: la mitad de lo de las terminales, y todo lo de los subagentes", cerca(x.mitadConSonnet, 5) && cerca(x.subagentesConSonnet, 10), x);

  // --- qué despierta ---
  const aviso = (que: AvisoArriba["que"], extra: Partial<AvisoArriba> = {}) => lineaPara([{ hija: 7, nombre: "Web", que, cuando: 0, texto: "Lo que sea", ...extra }]);
  const de = (content: string, extra: object = {}) => claseDeEntrada({ type: "user", message: { content }, ...extra });
  for (const estado of ["hecho", "bloqueada", "falla", "necesito_a_munir"] as const) ok(`una entrega «${estado}»`, de(aviso("entrega", { estado })) === "aviso: entrega");
  ok("una pregunta", de(aviso("pregunta")) === "aviso: pregunta");
  ok("paró sin entregar", de(aviso("sin_entregar")) === "aviso: paró sin entregar");
  ok("sigue de fondo, como se dice ahora y como se decía", de(aviso("con_fondo", { desde: 0 })) === "aviso: sigue de fondo" && de("[adeorq] Aviso de tus terminales: «Web» (panel 7) sigue con trabajo de fondo desde hace 20 min") === "aviso: sigue de fondo");
  ok("con el recordatorio del sistema delante, también", de(`<system-reminder>\nalgo\n</system-reminder>\n${aviso("pregunta")}`) === "aviso: pregunta");
  ok("lo que escribe la persona", de("sigue con lo otro") === "persona");
  ok("un resultado de herramienta no despierta a nadie", claseDeEntrada({ type: "user", message: { content: [{ type: "tool_result", content: "x" }] } }) === "" && de("x", { isMeta: true }) === "");

  const dir = mkdtempSync(join(tmpdir(), "adeorq-cuota-"));
  try {
    const t = Date.UTC(2026, 0, 5, 8);
    const usa = (id: string, min: number, cw: number, cr: number) => JSON.stringify({ type: "assistant", timestamp: new Date(t + min * 60_000).toISOString(), message: { id, model: "claude-opus-5-6", usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: cw, cache_creation: { ephemeral_1h_input_tokens: cw }, cache_read_input_tokens: cr } } });
    const dice = (min: number, content: string) => JSON.stringify({ type: "user", timestamp: new Date(t + min * 60_000).toISOString(), message: { content } });
    writeFileSync(join(dir, "c.jsonl"), [dice(0, "hola"), usa("a", 1, 200_000, 0), usa("a", 1, 200_000, 0), dice(50, aviso("pregunta")), usa("b", 51, 1_000, 200_000), dice(130, "vuelvo"), usa("c", 131, 201_000, 0)].join("\n"));
    const d = await despertaresDe(join(dir, "c.jsonl"), t, t + 86_400_000);
    ok("cada respuesta se apunta a quien la despertó, y la repetida no cuenta dos veces", d.clases.persona.respuestas === 2 && d.clases["aviso: pregunta"].respuestas === 1, d.clases);
    ok("volver a los 80 minutos reescribe la caché: una vez, y se cuenta lo que costó de más", d.frias.veces === 1 && cerca(d.frias.usd, (201_000 * (8 - 0.2)) / M), d.frias);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
  process.exit(fallos ? 1 : 0);
})();
