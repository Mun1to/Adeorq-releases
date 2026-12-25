// Qué despertó cada turno de una conversación, y cuánto costó lo que vino detrás.
//
// La historia por horas (`historia.mjs`) dice cuánto gasta quien orquesta, pero no
// por qué. Aquí se lee su transcript: cada respuesta se apunta al último mensaje
// que entró (lo escribió la persona, un aviso de Adeorq de una terminal que abrió,
// el fin de un trabajo de fondo) y aparte se cuentan las cachés caducadas: con más
// de una hora parada, el contexto entero se vuelve a escribir a 2 veces la entrada
// en vez de releerse a una veinteava parte.

import { createReadStream } from "node:fs";
import readline from "node:readline";
import { costeDe } from "./precios.mjs";

/** De qué clase es un mensaje que entra, o vacío si no despierta a nadie (el
    resultado de una herramienta, un aviso interno del CLI). */
export function claseDeEntrada(o) {
  if (o.type !== "user" || o.isMeta || o.isSidechain) return "";
  const c = o.message?.content;
  const partes = typeof c === "string" ? [c] : Array.isArray(c) ? c.filter((x) => x.type === "text").map((x) => x.text) : [];
  if (Array.isArray(c) && c.some((x) => x.type === "tool_result")) return "";
  const t = partes.join("\n").trim();
  if (!t) return "";
  if (/<task-notification>/.test(t)) return "trabajo de fondo";
  if (/^(<system-reminder>[\s\S]*?<\/system-reminder>\s*)*\[adeorq\]/.test(t)) {
    if (/\(panel \d+\) (hecho|bloqueada|falla|necesita a [^:]+):/.test(t)) return "aviso: entrega";
    if (/se paró a preguntar/.test(t)) return "aviso: pregunta";
    if (/sigue con trabajo de fondo|espera a algo suyo que sigue/.test(t)) return "aviso: sigue de fondo";
    if (/paró sin entregar/.test(t)) return "aviso: paró sin entregar";
    return "aviso: otro";
  }
  if (/^<(command-name|local-command)/.test(t)) return "";
  return "persona";
}

const FRIA_MS = 60 * 60_000;

/** Lee un transcript y devuelve lo gastado por clase de despertar y en cachés caducadas. */
export async function despertaresDe(ruta, desdeMs, hastaMs, alVerAviso = () => {}) {
  const clases = {};
  const frias = { veces: 0, usd: 0, tokens: 0, porClase: {} };
  let clase = "persona";
  let ultima = 0;
  const vistos = new Map();
  for await (const l of readline.createInterface({ input: createReadStream(ruta) })) {
    if (!l.startsWith('{"') || l.startsWith('{"type":"api-request')) continue;
    const esUser = l.includes('"type":"user"');
    if (!esUser && !l.includes('"type":"assistant"')) continue;
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    const at = Date.parse(o.timestamp);
    if (o.type === "user") {
      const k = claseDeEntrada(o);
      if (!k) continue;
      clase = k;
      if (at >= desdeMs && at < hastaMs) {
        (clases[k] ??= { entradas: 0, respuestas: 0, usd: 0 }).entradas++;
        if (k.startsWith("aviso")) alVerAviso(k, o);
      }
      continue;
    }
    const m = o.message;
    if (o.type !== "assistant" || o.isSidechain || !m?.usage || !m.id || m.model === "<synthetic>") continue;
    if (vistos.has(m.id)) { ultima = at; continue; }
    vistos.set(m.id, 1);
    const hueco = ultima ? at - ultima : 0;
    ultima = at;
    if (at < desdeMs || at >= hastaMs) continue;
    const u = m.usage;
    const c = { msgs: 1, in: u.input_tokens || 0, cw: u.cache_creation_input_tokens || 0, cw1h: u.cache_creation?.ephemeral_1h_input_tokens || 0, cr: u.cache_read_input_tokens || 0, out: u.output_tokens || 0 };
    const usd = costeDe(m.model, c).usd;
    const b = (clases[clase] ??= { entradas: 0, respuestas: 0, usd: 0 });
    b.respuestas++;
    b.usd += usd;
    const ctx = c.in + c.cw + c.cr;
    if (hueco > FRIA_MS && ctx > 50_000 && c.cw > ctx * 0.5) {
      const deMas = costeDe(m.model, { ...c, out: 0, in: 0, cr: 0 }).usd - costeDe(m.model, { msgs: 1, in: 0, cw: 0, cr: c.cw, out: 0 }).usd;
      frias.veces++;
      frias.usd += deMas;
      frias.tokens += c.cw;
      (frias.porClase[clase] ??= { veces: 0, usd: 0 }).veces++;
      frias.porClase[clase].usd += deMas;
    }
  }
  return { clases, frias };
}
