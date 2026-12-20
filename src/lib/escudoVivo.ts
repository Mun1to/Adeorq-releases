// Lo que el escudo tiene esperando a que contestes, para la campana y Ajustes ›
// Escudo, y la línea que se le teclea a la terminal cuando contestas tarde. Qué
// se teclea y cuándo lo decide `escudoContestado.ts`, puro; aquí se engancha.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { useCabina } from "./cabina";
import { crearAvisoDelEscudo, MIRAR_ESCUDO_MS } from "./escudoContestado";
import type { Translate } from "./i18n";
import { atascadaEn, terminalSalud } from "./saludAgentesVivo";
import { sendPty } from "./pty";

/** Lo que pidió una terminal y nadie contestó (`Pendiente`, en `escudo.rs`). */
export interface PendienteEscudo {
  id: number;
  cuando: number;
  panel: number | null;
  cli: string;
  titulo: string;
  explicacion: string[];
  veces: number;
}

/** `nombres`: el de cada terminal abierta, que pone `EscudoVentana`. */
export const useEscudo = create<{ pendientes: PendienteEscudo[]; nombres: Record<number, string> }>(() => ({ pendientes: [], nombres: {} }));

/** Quién lo pide. Vale para lo de esta sesión de Adeorq: al reiniciar, los números vuelven a empezar. */
export function quienPide(t: Translate, panel: number | null, nombres: Record<number, string>): string {
  if (panel == null) return t("Un agente");
  return nombres[panel] ? t("La terminal «{n}»", { n: nombres[panel] }) : t("La terminal {n}", { n: panel });
}

const leer = () =>
  invoke<PendienteEscudo[]>("escudo_pendientes")
    .then((pendientes) => useEscudo.setState({ pendientes }))
    .catch(() => {});

/** Vuelve su ventana, con el PIN. Acaba cuando se cierra. */
export const contestarPendiente = (id: number) => invoke<void>("escudo_contestar", { id }).finally(leer);
/** Que no. No pide PIN. */
export const descartarPendiente = (id: number) => invoke<void>("escudo_descartar", { id }).finally(leer);

/** Se monta una vez, desde la campana. Devuelve cómo soltarlo. */
export function conectarEscudo(): () => void {
  const aviso = crearAvisoDelEscudo({
    ahora: Date.now,
    terminal: terminalSalud,
    existe: (id) => id in useCabina.getState().estados,
    teclear: (id, linea) => void sendPty(id, linea).catch(() => {}),
    atascada: atascadaEn,
    intro: (id) => void sendPty(id, "", true).catch(() => {}),
  });
  void leer();
  const cambia = listen("escudo-pendientes", () => void leer());
  const contesta = listen<{ panel: number | null; si: boolean; pedido: number | null }>("escudo-contestado", ({ payload: p }) => {
    if (p.panel != null) aviso.decir(p.panel, p.si, p.pedido ?? Date.now());
  });
  const reloj = window.setInterval(() => {
    if (aviso.pendiente()) aviso.mirar();
  }, MIRAR_ESCUDO_MS);
  return () => {
    window.clearInterval(reloj);
    void cambia.then((f) => f());
    void contesta.then((f) => f());
  };
}
