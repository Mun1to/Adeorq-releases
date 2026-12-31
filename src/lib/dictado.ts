// Dictarle a una terminal: el icono del micrófono de su barra y el atajo.
//
// Munir, 2026-12-24: mandar lo que dices «sin VoCript abierto, y que pese muy
// poco, con unas teclas activarlo o dando click a un icono de arriba de la
// terminal». Un toque empieza, otro acaba, y lo dicho aparece ESCRITO en la caja
// de esa terminal, sin pulsar Intro: se lee, se corrige y lo manda él.
//
// Hay un dictado a la vez en toda la ventana, y vive aquí y no en la terminal:
// así solo se repinta la tira de la que está grabando (doce veces por segundo),
// y no la terminal entera. El micrófono es cosa de `voz.ts`.

import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { comoAtajo, comoTexto } from "./atajos";
import { sendPty } from "./pty";
import { FALTA, dictar, prepararMicro, type Dictado } from "./voz";

export interface Dictando {
  panel: number;
  fase: "abriendo" | "oyendo" | "escribiendo" | "fallo";
  ms: number;
  nivel: number;
  microfono?: string;
  aviso?: string;
  fallo?: string;
}

let ahora: Dictando | null = null;
let enMarcha: Dictado | null = null;
/** Cambia con cada dictado y con cada cancelar: lo que llegue de uno viejo no pinta nada. */
let turno = 0;
const oyentes = new Set<() => void>();

function poner(d: Dictando | null): void {
  ahora = d;
  oyentes.forEach((f) => f());
}

/** El dictado de esta terminal, o nada si no es ella la que graba. */
export function useDictado(panel: number): Dictando | null {
  return useSyncExternalStore(
    (f) => {
      oyentes.add(f);
      return () => oyentes.delete(f);
    },
    () => (ahora?.panel === panel ? ahora : null),
  );
}

const motivo = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function empezar(panel: number): Promise<void> {
  const mio = ++turno;
  poner({ panel, fase: "abriendo", ms: 0, nivel: 0 });
  try {
    const d = await dictar((p) => {
      if (mio !== turno || !ahora || ahora.fase === "escribiendo") return;
      poner({ panel, fase: "oyendo", ms: p.ms, nivel: p.nivel });
      // Se llegó al tope, o se desconectó el micrófono: lo dicho no se tira.
      if (p.fin) void acabar();
    });
    // Cancelado mientras se abría: se suelta ya, que nadie más lo va a hacer.
    if (mio !== turno) return d.cancelar();
    enMarcha = d;
    poner({
      panel,
      fase: "oyendo",
      ms: ahora?.panel === panel ? ahora.ms : 0,
      nivel: ahora?.panel === panel ? ahora.nivel : 0,
      microfono: d.microfono,
      aviso: d.aviso,
    });
    localStorage.setItem(USADO, "1");
  } catch (e) {
    if (mio === turno) fallar(panel, motivo(e));
  }
}

function fallar(panel: number, fallo: string): void {
  const mio = ++turno;
  enMarcha = null;
  poner({ panel, fase: "fallo", ms: 0, nivel: 0, fallo });
  // Sin modelo, el aviso lleva el botón de bajarlo y se queda hasta que se cierre.
  if (fallo === FALTA) return;
  window.setTimeout(() => {
    if (mio === turno) poner(null);
  }, 15_000);
}

async function acabar(): Promise<void> {
  const d = enMarcha;
  if (!d || !ahora) return;
  const mio = turno;
  const { panel, ms } = ahora;
  enMarcha = null;
  poner({ panel, fase: "escribiendo", ms, nivel: 0 });
  try {
    const dicho = await d.parar();
    if (mio !== turno) return;
    if (!dicho) return fallar(panel, "No he entendido nada: prueba otra vez.");
    await escribirEn(panel, dicho);
    if (mio === turno) poner(null);
  } catch (e) {
    if (mio === turno) fallar(panel, motivo(e));
  }
}

/**
 * Los trozos en que se pega un dictado. Claude Code enseña un pegado de más de
 * 800 letras como «[Pasted text]», y lo dicho hay que poder leerlo antes de
 * mandarlo. Se parte entre palabras.
 */
export function trozosParaPegar(texto: string, tope = 600): string[] {
  const t = texto.trim();
  const trozos: string[] = [];
  let va = "";
  for (const p of t.split(/\s+/)) {
    if (va && va.length + p.length + 1 > tope) {
      trozos.push(va);
      va = "";
    }
    va += `${p} `;
  }
  return va.trim() ? [...trozos, va] : trozos;
}

async function escribirEn(panel: number, dicho: string): Promise<void> {
  for (const [i, trozo] of trozosParaPegar(dicho).entries()) {
    // Seguidos, el programa los junta y vuelve a verlos como un pegado grande.
    if (i) await new Promise((r) => setTimeout(r, 150));
    await sendPty(panel, trozo, false);
  }
  // Para que lo siguiente que pulse sea Intro, sin buscar el ratón.
  const suyo = document.querySelector<HTMLElement>(`[data-pane-id="${panel}"] .xterm-helper-textarea`);
  const foco = document.activeElement;
  if (suyo && (!foco || foco === document.body || suyo.closest("[data-pane-id]")?.contains(foco))) suyo.focus();
}

export function cancelarDictado(): void {
  if (!ahora) return;
  turno++;
  // Transcribiendo ya no hay grabador que soltar, pero sí un cálculo que parar.
  enMarcha?.cancelar();
  if (!enMarcha && ahora.fase === "escribiendo") void invoke("micro_cancelar").catch(() => {});
  enMarcha = null;
  poner(null);
}

/** El mismo gesto para empezar y para acabar. */
export function alternarDictado(panel: number): void {
  if (!ahora || ahora.fase === "fallo") return void empezar(panel);
  if (ahora.fase === "oyendo") return void acabar();
  // Abriendo o escribiendo: el segundo toque no hace nada, que llega solo.
}

export const prepararDictado = prepararMicro;

// ─── El atajo ───────────────────────────────────────────────────────────────

const CLAVE = "adeorq-atajo-dictar";
const EVENTO = "adeorq-atajo-dictar";
/** Que ya ha dictado alguna vez: a quien no lo usa no se le prepara nada. */
const USADO = "adeorq-dictado-usado";
/** La H de hablar. Libre en Adeorq, en Claude Code, en Codex y en VoCript. */
export const ATAJO_DE_FABRICA = "Ctrl+Shift+H";

/** Los que ya hacen otra cosa: los de la app, copiar y pegar, y los de VoCript. */
const OCUPADOS = new Set([
  ..."DFAMBPETVC".split("").map((l) => `Ctrl+Shift+${l}`),
  "Ctrl+Shift+ArrowDown",
  "Ctrl+Shift+ArrowRight",
  "Ctrl+ ",
  "Ctrl+Alt+ ",
  "Ctrl+Shift+ ",
]);

/** Por qué una combinación no vale para dictar, o nada si vale. */
export function porQueNoVale(atajo: string): string {
  if (OCUPADOS.has(atajo)) return "Esa ya hace otra cosa.";
  // Con Ctrl solo, o sin nada, es una tecla del programa que corre en la terminal.
  const [tecla] = atajo.split("+").slice(-1);
  if (/^F\d+$/.test(tecla)) return "";
  if (!/^Ctrl\+(Alt|Shift)\+/.test(atajo)) return "Tiene que llevar Ctrl y además Mayús o Alt, o ser una tecla F.";
  return "";
}

/** El atajo puesto; vacío si lo ha quitado. */
export function atajoDictar(): string {
  try {
    return localStorage.getItem(CLAVE) ?? ATAJO_DE_FABRICA;
  } catch {
    return ATAJO_DE_FABRICA;
  }
}

export function ponerAtajoDictar(a: string): void {
  if (a === ATAJO_DE_FABRICA) localStorage.removeItem(CLAVE);
  else localStorage.setItem(CLAVE, a);
  window.dispatchEvent(new Event(EVENTO));
}

export function useAtajoDictar(): string {
  return useSyncExternalStore((f) => {
    window.addEventListener(EVENTO, f);
    window.addEventListener("storage", f);
    return () => {
      window.removeEventListener(EVENTO, f);
      window.removeEventListener("storage", f);
    };
  }, atajoDictar);
}

/** Como se lee: `Ctrl+Mayús+H`. */
export const atajoEscrito = (a: string) => comoTexto(a);

/** La terminal a la que va lo dicho: donde está el cursor, o la elegida si no
 *  está en ningún sitio. Con el cursor en otra caja de Adeorq, ninguna. */
function laTerminal(): number | null {
  const foco = document.activeElement;
  const el =
    foco?.closest("[data-pane-id]") ??
    (!foco || foco === document.body ? document.querySelector('.pane[data-focused="true"][data-pane-id]') : null);
  const n = Number(el?.getAttribute("data-pane-id"));
  return el && Number.isFinite(n) ? n : null;
}

/* En `window` y en captura: la tecla se coge antes que xterm, o llegaría además
   al agente. Se engancha una vez por ventana, al cargar la primera terminal. */
window.addEventListener(
  "keydown",
  (e) => {
    if (ahora && ahora.fase !== "fallo" && e.key === "Escape") {
      // Esc mientras grabas tira el dictado y no interrumpe al agente.
      e.preventDefault();
      e.stopImmediatePropagation();
      return cancelarDictado();
    }
    const puesto = atajoDictar();
    if (!puesto) return;
    if (e.key === "Shift" || e.key === "Control" || e.key === "Alt") {
      if (e.ctrlKey && (e.shiftKey || e.altKey) && !e.repeat && localStorage.getItem(USADO)) prepararMicro();
      return;
    }
    if (comoAtajo(e) !== puesto) return;
    const panel = ahora && ahora.fase !== "fallo" ? ahora.panel : laTerminal();
    if (panel == null) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) alternarDictado(panel);
  },
  true,
);
