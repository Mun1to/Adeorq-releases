// Que el móvil se entere de que un agente espera tu PIN cuando lo pide, y no a los
// cinco minutos, cuando la terminal ya se ha ido a otra cosa (hasta el 2026-12-25 lo
// mandaba `escudo.rs` al caducar). Una vez por cosa: la misma terminal pidiendo lo
// mismo otra vez mientras te espera no vuelve a avisar.

import { esperaAlMovil, ventanaAlMovil } from "./avisoMovil";
import { quienPide, useEscudo, type PendienteEscudo } from "./escudoVivo";
import { makeT } from "./i18n";

/** Contestada, lo mismo otra vez pasado este rato ya es otra cosa: lo que vale un PIN. */
const OTRA_VEZ_MS = 10 * 60_000;
/** Lo que entra en la lista ahora mismo. Lo de antes ya se avisó antes de recargar la ventana. */
const NUEVA_MS = 60_000;

const mandadas = new Map<string, number>();
const tagDe = (p: { panel: number | null; titulo: string }) => `escudo:${p.panel ?? "fuera"}:${p.titulo}`;

/** `abierta`: si su ventana sigue en la pantalla, o aguardando su turno detrás de otra. */
export function escudoAlMovil(p: { panel: number | null; titulo: string }, abierta: () => boolean): void {
  const tag = tagDe(p);
  const enLista = () => useEscudo.getState().pendientes.some((x) => tagDe(x) === tag);
  const mandada = mandadas.get(tag);
  if (mandada !== undefined && (enLista() || Date.now() - mandada < OTRA_VEZ_MS)) return;
  ventanaAlMovil({
    tag,
    // En español, como todos los avisos que van al móvil.
    titulo: `${quienPide(makeT("es"), p.panel, useEscudo.getState().nombres)} espera tu PIN en el PC`,
    cuerpo: p.titulo,
    url: "/#decisiones",
    sigueIgual: () => abierta() || enLista(),
    alMandar: () => mandadas.set(tag, Date.now()),
  });
}

/** Lo que cae en la lista sin que su ventana llegara a salir, o que caducó antes de avisarte. */
export function listaAlMovil(pendientes: PendienteEscudo[]): void {
  for (const p of pendientes) {
    if (Date.now() - p.cuando < NUEVA_MS && !esperaAlMovil(tagDe(p))) escudoAlMovil(p, () => false);
  }
}
