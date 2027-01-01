// Un transcript de Claude Code de verdad, leído con las mismas reglas que
// `sessions.rs` (Chat) e `historia.rs` (Pantalla), para que el doble del móvil lo
// enseñe entero o «como estaba» en un momento cualquiera: `hasta` es una línea del
// archivo, y moverla es ver crecer la conversación como la ve el teléfono. El sitio de
// cada cosa (`pos`, `p`) es aquí su línea; en el PC, su byte.
//
// Solo lee la ruta que se le da. Lo que hay dentro es privado: no se guarda aquí.
import fs from "node:fs";
import readline from "node:readline";

const FONTANERIA = /^\s*(<command-name>|<local-command-|<system-reminder>|<command-message>|Caveat: The messages below were generated)/;
// `LLEGA_SOLO` en sessions.rs.
const LLEGA_SOLO = /^(<task-notification|<agent-message|<cross-session-message|<teammate-message|\[Request interrupted by user|\[adeorq\])/;
const TOPE_PASOS = 30;

const textoDe = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "").trim();
const unaLinea = (s, max) => { const x = String(s ?? "").replace(/\s+/g, " ").trim(); return x.length > max ? `${x.slice(0, max)}…` : x; };
const cola = (r) => String(r ?? "").split(/[\\/]/).filter(Boolean);

/** `lo_tuyo`: lo que escribió la persona en esa línea, o `null`. */
export function loTuyo(v) {
  if (v.isSidechain || v.isMeta || v.isCompactSummary) return null;
  const enCola = v.type === "attachment" && v.attachment?.type === "queued_command" && !v.attachment.isMeta ? v.attachment : null;
  if (v.type !== "user" && !enCola) return null;
  const origen = (enCola ?? v).origin?.kind;
  if (origen && origen !== "human") return null;
  const t = textoDe(enCola ? enCola.prompt : v.message?.content).replace(/<\/?pasted_content\b[^>\n]*>/g, "").trim();
  return !t || FONTANERIA.test(t) || LLEGA_SOLO.test(t) ? null : t;
}

/** `despierta`: no lo escribió la persona, pero lo que el agente conteste es otro turno. */
function despierta(v) {
  if (v.type !== "user" || v.isSidechain || v.isCompactSummary) return false;
  const c = v.message?.content;
  if (Array.isArray(c) && c.some((b) => b.type === "tool_result")) return false;
  if (v.origin?.kind && v.origin.kind !== "human") return true;
  return !v.isMeta && LLEGA_SOLO.test(textoDe(c).replace(/<\/?pasted_content\b[^>\n]*>/g, "").trim());
}

/** Como `clasificar_uso` (sessions.rs), lo justo para ver los pasos. */
function pasoDe(b) {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(b.name);
  if (mcp) return { clase: "mcp", nombre: mcp[1], detalle: mcp[2] };
  const i = b.input || {};
  return { clase: "herramienta", nombre: b.name, detalle: unaLinea(i.description || (i.file_path ? cola(i.file_path).at(-1) : "") || i.pattern || i.command, 48) };
}
/** Como `uso_en_terminal` (historia.rs). */
function usoDe(b) {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(b.name);
  if (mcp) return { t: "uso", n: `${mcp[1]} · ${mcp[2]}`, d: "" };
  const i = b.input || {};
  const d = /^(Bash|PowerShell)$/.test(b.name) ? unaLinea(String(i.command ?? "").split("\n")[0], 100)
    : /^(Read|Edit|Write|NotebookEdit)$/.test(b.name) ? cola(i.file_path).slice(-3).join("/")
      : unaLinea(i.pattern ?? i.url ?? i.query ?? (/^(Task|Agent)$/.test(b.name) ? i.description : "") ?? i.skill ?? "", 80);
  return { t: "uso", n: b.name, d };
}

/** Lee el transcript y deja, de cada línea que cuenta, lo justo para rehacer las dos caras. */
export async function leerTranscript(ruta) {
  const lineas = [];
  let n = 0;
  for await (const l of readline.createInterface({ input: fs.createReadStream(ruta), crlfDelay: Infinity })) {
    n++;
    if (!/"(user|assistant|queued_command)"/.test(l)) continue;
    let v;
    try { v = JSON.parse(l); } catch { continue; }
    const hora = v.timestamp || "";
    if (v.type !== "assistant") {
      const texto = loTuyo(v);
      if (texto) lineas.push({ n, hora, tuyo: texto });
      else if (despierta(v)) lineas.push({ n, corta: true });
      continue;
    }
    if (v.isSidechain || v.isMeta) continue;
    const c = v.message?.content;
    const usos = Array.isArray(c) ? c.filter((b) => b.type === "tool_use") : [];
    const texto = textoDe(c);
    if ((!texto && !usos.length) || FONTANERIA.test(texto)) continue;
    lineas.push({ n, hora, dice: texto, usos });
  }
  return { lineas, ultima: n };
}

/** `turnos_de`: los últimos `max` turnos del Chat hasta la línea `hasta`. */
export function turnosDe({ lineas }, hasta = Infinity, max = 80) {
  const out = [];
  let corta = false;
  for (const l of lineas) {
    if (l.n > hasta) break;
    if (l.corta) { corta = true; continue; }
    if (l.tuyo) { corta = false; out.push({ rol: "tu", texto: l.tuyo, hora: l.hora, pos: l.n, herramientas: [], pasos: [] }); continue; }
    const pasos = l.usos.map(pasoDe);
    const ult = corta ? null : out.at(-1);
    corta = false;
    if (ult?.rol === "agente") {
      ult.fin = l.hora;
      if (l.dice) ult.texto += (ult.texto ? "\n\n" : "") + l.dice;
      ult.herramientas.push(...l.usos.map((b) => b.name));
      ult.pasos = [...ult.pasos, ...pasos].slice(-TOPE_PASOS);
    } else out.push({ rol: "agente", texto: l.dice, hora: l.hora, pos: l.n, herramientas: l.usos.map((b) => b.name), pasos: pasos.slice(-TOPE_PASOS) });
  }
  return out.slice(-max);
}

/** `sumar_piezas`: las últimas `max` piezas de la Pantalla hasta la línea `hasta`. */
export function piezasDe({ lineas }, hasta = Infinity, max = 250) {
  const out = [];
  for (const l of lineas) {
    if (l.n > hasta) break;
    if (l.corta) continue;
    if (l.tuyo) { out.push({ t: "tu", x: l.tuyo, p: l.n }); continue; }
    if (l.dice) out.push({ t: "dice", x: l.dice.length > 6000 ? `${l.dice.slice(0, 6000)}…` : l.dice, p: l.n });
    for (const b of l.usos) out.push({ ...usoDe(b), p: l.n });
  }
  // Sin partir las de una línea (`dejar`, historia.rs).
  let i = Math.max(0, out.length - max);
  while (i > 0 && out[i].p === out[i - 1].p) i--;
  return out.slice(i);
}
