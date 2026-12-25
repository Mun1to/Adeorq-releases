// A qué hora se acaba la cuota de una cuenta si se sigue gastando como en las
// últimas 24 horas. Lo dice `get_usage`, para que quien reparte sepa si tiene que
// frenar o si le va a sobrar: «lleva el 60 %» no dice ninguna de las dos cosas.
//
// Sale de las lecturas que `cuota_historia` va apuntando (cada subida, y una por
// hora si no se mueve). Se suman las subidas entre lectura y lectura, así que
// cruzar una renovación no resta: la semana vuelve a cero y lo gastado sigue
// contando. Puro, para su banco: `node scripts/bancos.mjs ritmoCuota`.

import { invoke } from "@tauri-apps/api/core";
import { partesDe } from "./cuota";
import type { LecturaCuota } from "./enQueSeVa";

const HORA_MS = 3_600_000;
export const VENTANA_RITMO_MS = 24 * HORA_MS;
/** Con menos horas de lecturas que estas no se dice nada: media mañana de trabajo
    fuerte no es el ritmo de un día. */
const MINIMO_MS = 6 * HORA_MS;

export interface Ritmo {
  /** Los puntos de su % que se fueron en las últimas `horas`. */
  gastado: number;
  horas: number;
}

/** Lo que gastó una cuenta (`cliente|carpeta`) en las últimas 24 horas, o `null`
    si no hay lecturas bastantes para decirlo. */
export function ritmoDe(lecturas: readonly LecturaCuota[], clave: string, ahora: number): Ritmo | null {
  const suyas = lecturas
    .filter((l) => l.cuenta === clave && l.at <= ahora)
    .map((l) => ({ at: l.at, ...partesDe({ lines: l.lineas, note: "", plan: "" }, l.at) }))
    .filter((l) => l.semanal != null)
    .sort((a, b) => a.at - b.at);
  const inicio = ahora - VENTANA_RITMO_MS;
  // La última de antes del tramo dice por dónde iba al empezarlo: una lectura que
  // repite la anterior no se apunta hasta pasada una hora.
  const primera = suyas.reduce((n, l, i) => (l.at <= inicio ? i : n), 0);
  const tramo = suyas.slice(primera);
  if (tramo.length < 2) return null;
  const desde = Math.max(tramo[0].at, inicio);
  if (ahora - desde < MINIMO_MS) return null;
  let gastado = 0;
  for (let i = 1; i < tramo.length; i++) {
    const [a, b] = [tramo[i - 1], tramo[i]];
    // Otra renovación: lo que lleva la semana nueva se gastó todo desde entonces.
    const otra = a.renueva != null && b.at >= a.renueva;
    gastado += Math.max(0, otra ? b.semanal! : b.semanal! - a.semanal!);
  }
  return { gastado, horas: (ahora - desde) / HORA_MS };
}

/** Cuándo llega al 100 % a ese ritmo, o `null` si no se mueve. */
export function seAcaba(r: Ritmo, gastado: number, ahora: number): number | null {
  if (r.gastado <= 0) return null;
  return ahora + ((100 - gastado) / (r.gastado / r.horas)) * HORA_MS;
}

/** Las lecturas de los dos últimos días, de todas las cuentas. */
export function lecturasRecientes(): Promise<LecturaCuota[]> {
  return invoke<LecturaCuota[]>("cuota_historia", { desde: Date.now() - 2 * VENTANA_RITMO_MS }).catch(() => []);
}
