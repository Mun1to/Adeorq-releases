// Un aviso que Adeorq teclea solo («[adeorq] …») no se queda en la caja de una terminal: o
// entra, o se borra. Lo teclean la vuelta hacia arriba (`vueltaArribaVivo.ts`), la hora de
// Salud (`saludAgentesVivo.ts`) y el escudo (`escudoVivo.ts`), los tres por `teclearAviso`.
//
// El 2026-12-23 un gancho de Claude Code (`UserPromptSubmit`) rechazaba el aviso y Claude Code
// lo devolvía a la caja. Lo que Munir mandaba desde el móvil se pegaba detrás, el gancho
// rechazaba las dos cosas juntas y su mensaje se perdía con el móvil diciendo que sí. Lo que
// había mandaba un Ctrl+U y se olvidaba a los 45 s, y en Claude Code 2.1.357 un Ctrl+U borra
// UNA fila de las que se ven. Medido en `scripts/laboratorio/aviso-rechazado-de-verdad.mjs`.
//
// Lo de la persona no se borra nunca: se quita solo si lo escrito es un trozo seguido de un
// aviso y nada más. Una letra suya, delante, detrás o en medio, y se deja como está.

import { invoke } from "@tauri-apps/api/core";
import { useCabina } from "./cabina";
import { lectorDeCaja, soloLetras } from "./cajaDeEntrada";
import { enPantalla } from "./contexto";
import { anotarRastro, ponerCuidador } from "./pty";
import { esDelRaton, esRespuestaDelTerminal } from "./scrollTerm";
import { estaSuelta } from "./sueltas";
import { tecleandoEn } from "./tecleando";
import { xtermDe } from "./terminales";

export const MIRAR_CAJAS_MS = 3_000;
/** Lo que tarda en llegar su propio Intro: antes no se toca. */
const RECIEN_MS = 5_000;
/** Mientras tanto se prueba a mandarlo con Intro; después, solo se borra. */
const REINTENTAR_MS = 45_000;
const MAX_INTROS = 3;

/** Lo último que Adeorq tecleó en una terminal. `intacta`: nadie ha escrito nada en ella desde entonces. */
interface Tecleado {
  cli: string;
  lineas: string[];
  en: number;
  intacta: boolean;
  intros: number;
}

/** Guardado: las terminales siguen vivas aunque Adeorq se cierre o se actualice. */
const CLAVE = "adeorq-avisos-tecleados";
const tecleados = new Map<number, Tecleado>();
try {
  for (const [id, t] of JSON.parse(localStorage.getItem(CLAVE) ?? "[]") as [number, Tecleado][]) tecleados.set(id, t);
} catch {
  /* sin almacén, o estropeado: se empieza de cero */
}
function guardar(): void {
  try {
    localStorage.setItem(CLAVE, JSON.stringify([...tecleados]));
  } catch {
    /* sin almacén, vale lo de memoria */
  }
}

/** Le teclea a esa terminal un aviso de Adeorq, y responde de que no se quede en su caja. */
export function teclearAviso(id: number, cli: string, linea: string): Promise<void> {
  const antes = tecleados.get(id)?.lineas ?? [];
  tecleados.delete(id);
  tecleados.set(id, { cli, lineas: [linea, ...antes].slice(0, 4), en: Date.now(), intacta: true, intros: 0 });
  for (const viejo of tecleados.keys()) if (tecleados.size > 20) tecleados.delete(viejo);
  guardar();
  const envio = invoke<void>("pty_send", { id, texto: linea, enviar: true });
  const suyo = envio.catch(() => {}).finally(() => tecleando.get(id) === suyo && tecleando.delete(id));
  tecleando.set(id, suyo);
  return envio;
}
/** Las que lo están recibiendo ahora mismo: entre el texto y su Intro no se toca su caja. */
const tecleando = new Map<number, Promise<unknown>>();

/** Un pegado largo, plegado: «[Pasted text #1]» (Claude Code), «[Pasted Text: 1384 chars]»
    (Gemini), «[Pasted Content 1384 chars]» (Codex). */
const PLEGADO = /^\[Pasted (?:text|content)[^\]]*\]$/i;

/** `parte` es `todo` con trozos de menos, y nada que no estuviera. */
function esResta(parte: string, todo: string): boolean {
  const p = [...parte.replace(/\s+/g, "")];
  let i = 0;
  for (const c of todo) if (i < p.length && c === p[i]) i++;
  return i === p.length;
}

/**
 * Lo escrito en una caja es uno de esos avisos y nada más, aunque le falten letras o la
 * pantalla lo enseñe cortado. Si alguien ha escrito ahí desde que se tecleó (`intacta`
 * a falso), hacen falta un par de filas del aviso, y un pegado plegado solo vale si dice su largo.
 */
export function esAviso(escrito: string, lineas: string[], intacta: boolean): boolean {
  if (PLEGADO.test(escrito.trim())) {
    const largo = Number(/(\d+) chars/i.exec(escrito)?.[1]);
    // Codex se come las «» al pegar, y no las cuenta.
    return largo ? lineas.some((l) => l.length === largo || l.replace(/[«»]/g, "").length === largo) : intacta;
  }
  const a = soloLetras(escrito);
  return lineas.some((l) => {
    const b = soloLetras(l);
    return b.includes(a) && a.length >= (intacta ? 24 : Math.min(120, b.length / 2)) && esResta(escrito, l);
  });
}

export interface CajaViva {
  /** Lo escrito, con un salto entre fila y fila; `null` si no se ve la caja. */
  escrito: () => string | null;
  escribir: (teclas: string) => Promise<unknown>;
  esperar: (ms: number) => Promise<unknown>;
}

/**
 * Vacía una caja que solo tiene un aviso. Con Ctrl+U y Ctrl+K a ráfagas, uno por fila,
 * porque en Claude Code cada uno borra una fila de las que se ven; y mirando entre ráfagas:
 * si sale algo que no es del aviso, lo está escribiendo alguien y ahí se para. Con el aviso
 * a medias a la vista (`entero` a falso) va de poco en poco, que puede haber algo tapado.
 */
export async function vaciar(caja: CajaViva, lineas: string[], entero: boolean): Promise<boolean> {
  let antes = caja.escrito();
  for (let v = 0; v < 20 && antes; v++) {
    const filas = antes.split("\n").length;
    await caja.escribir("\x15\x0b".repeat(entero ? Math.min(12, filas + 2) : Math.max(1, filas >> 1)));
    let ahora: string | null = antes;
    for (let i = 0; i < 10 && ahora === antes; i++) {
      await caja.esperar(60);
      ahora = caja.escrito();
    }
    const queda = ahora;
    if (queda && queda !== antes && !lineas.some((l) => esResta(queda, l))) return false;
    antes = queda;
  }
  return antes === "";
}

function escritoEn(id: number, cli: string): string | null {
  const lector = lectorDeCaja(cli);
  let e: string | null = null;
  if (lector) enPantalla(xtermDe(id), (linea, filas) => ((e = lector.escrito(linea, filas)), true));
  return e;
}

const vaciando = new Map<number, Promise<unknown>>();

/** Si en la caja de esa terminal solo hay un aviso de Adeorq, lo quita. */
function despejar(id: number): Promise<unknown> | undefined {
  const t = tecleados.get(id);
  const ya = vaciando.get(id);
  if (ya || !t) return ya;
  const llegando = tecleando.get(id);
  if (llegando) return llegando.then(() => despejar(id));
  const escrito = escritoEn(id, t.cli);
  // En una terminal sacada a su ventana se teclea desde la otra, y aquí no se sabe.
  if (!escrito || !esAviso(escrito, t.lineas, t.intacta && !estaSuelta(id))) return;
  const caja: CajaViva = {
    escrito: () => escritoEn(id, t.cli),
    escribir: (data) => invoke("pty_write", { id, data }),
    esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
  const p = vaciar(caja, t.lineas, esElUltimo(escrito, t))
    .then((si) => anotarRastro(si ? `un aviso de Adeorq se quedó en la caja de la terminal ${id} (¿lo rechaza un gancho?) y se ha borrado` : `un aviso de Adeorq se quedó en la caja de la terminal ${id} y no se ha podido borrar`))
    .catch(() => {})
    .finally(() => vaciando.delete(id));
  vaciando.set(id, p);
  return p;
}

/** Entero, o plegado, que también es entero. */
const esElUltimo = (escrito: string, t: Tecleado) => PLEGADO.test(escrito.trim()) || soloLetras(escrito) === soloLetras(t.lineas[0]);

/** El gancho deja escrito en pantalla que lo ha rechazado («operation blocked by hook»). */
const rechazado = (id: number) =>
  enPantalla(xtermDe(id), (linea, filas) => {
    let todo = "";
    for (let i = 0; i < filas; i++) todo += soloLetras(linea(i));
    return todo.includes("blockedbyhook");
  });

const trabaja = (id: number, cli: string) =>
  useCabina.getState().estados[id]?.state === "a_medias" || enPantalla(xtermDe(id), lectorDeCaja(cli)?.trabaja ?? (() => false));

/** Cada `MIRAR_CAJAS_MS`: lo que siga en una caja se manda con Intro, y si no entra, se borra. */
function mirar(): void {
  for (const [id, t] of tecleados) {
    const escrito = vaciando.has(id) ? null : escritoEn(id, t.cli);
    if (!escrito || !esAviso(escrito, t.lineas, t.intacta && !estaSuelta(id))) continue;
    // Codex toma por salto de línea el Intro que llega pegado al texto: se pulsa otra vez.
    // Si lo rechaza un gancho, una sola más, por si el rechazo que se ve era de otra cosa.
    const hace = Date.now() - t.en;
    if (t.intacta && t.intros < (rechazado(id) ? 1 : MAX_INTROS) && hace < REINTENTAR_MS && esElUltimo(escrito, t)) {
      if (trabaja(id, t.cli)) continue;
      t.intros++;
      void invoke("pty_send", { id, texto: "", enviar: true }).catch(() => {});
    } else if (hace >= RECIEN_MS && !tecleandoEn(id)) void despejar(id);
  }
}

/** Se monta una vez, desde la campana. Devuelve cómo soltarlo. */
export function conectarAvisosEnCaja(): () => void {
  ponerCuidador({
    antesDeTeclear: despejar,
    // Un clic, el foco o un Intro solo no escriben nada.
    escrito: (id, data) => {
      const t = tecleados.get(id);
      if (!t?.intacta || data === "\r" || esDelRaton(data) || esRespuestaDelTerminal(data)) return;
      t.intacta = false;
      guardar();
    },
  });
  const reloj = window.setInterval(mirar, MIRAR_CAJAS_MS);
  return () => {
    window.clearInterval(reloj);
    ponerCuidador(null);
  };
}
