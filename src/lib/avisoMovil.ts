// Lo que va al móvil cuando no estás delante del PC (`delante.ts`).
//
// Un aviso no se decide solo en el momento en que pasa: si estabas delante y te vas
// un minuto después sin contestar, también te tiene que llegar. Por eso espera aquí:
//
//   · no estás delante: sale ya;
//   · estás delante y es algo que te espera (una pregunta, un PIN): se queda hasta que
//     lo contestes o te vayas;
//   · estás delante y es solo una noticia (un «terminó»): se queda hasta que toques
//     algo, que es que lo has visto, o hasta que se vea que ya te habías ido.
//
// Cada cosa sale una vez. Lo usan `notify.ts`, `escudoMovil.ts` y las ventanas que
// esperan un sí tuyo (`PedirAbrir.tsx`, `PedirSecreto.tsx`).

import { invoke } from "@tauri-apps/api/core";
import { estasDelante, ultimoGesto } from "./delante";

export interface ParaElMovil {
  /** Qué cosa es: otra con el mismo la sustituye. */
  tag: string;
  /** Te espera hasta que contestes, y no es solo una noticia. */
  espera: boolean;
  /** Lo que se aguarda antes de mirar, por si estás y lo contestas. */
  gracia?: number;
  /** Si sigue haciendo falta. */
  sigueIgual: () => boolean;
  mandar: () => void;
}

/** Cada cuánto se vuelve a mirar mientras haya algo esperando. */
const CADA_MS = 10_000;
/** Dos seguidos de lo mismo: el segundo aguarda, que puede que ya lo estés contestando. */
const SEGUIDOS_MS = 20_000;

const esperando = new Map<string, ParaElMovil & { desde: number }>();
const mandados = new Map<string, number>();
let reloj: ReturnType<typeof setTimeout> | undefined;

function mirar(): void {
  clearTimeout(reloj);
  const delante = estasDelante();
  const ahora = Date.now();
  for (const [tag, a] of [...esperando]) {
    if (!a.sigueIgual()) esperando.delete(tag);
    else if (ahora < Math.max(a.desde + (a.gracia ?? 0), (mandados.get(tag) ?? 0) + SEGUIDOS_MS)) continue;
    else if (!delante) {
      esperando.delete(tag);
      mandados.set(tag, ahora);
      a.mandar();
    } else if (!a.espera && ultimoGesto() > a.desde) esperando.delete(tag);
  }
  if (esperando.size) reloj = setTimeout(mirar, CADA_MS);
}

export function alMovil(a: ParaElMovil): void {
  esperando.set(a.tag, { ...a, desde: Date.now() });
  mirar();
}

/** Una ventana que ha salido delante de todo: si estás en el PC, en esto ya la has tocado. */
const GRACIA_MS = 20_000;

/** Una ventana del PC que espera un sí tuyo. `url`: lo que abre el aviso en el móvil. */
export function ventanaAlMovil(v: { tag: string; titulo: string; cuerpo: string; url?: string; sigueIgual?: () => boolean; alMandar?: () => void }): void {
  alMovil({
    tag: v.tag,
    espera: true,
    gracia: GRACIA_MS,
    sigueIgual: v.sigueIgual ?? (() => true),
    mandar: () => {
      v.alMandar?.();
      void invoke("movil_avisar", { titulo: v.titulo, cuerpo: v.cuerpo, url: v.url ?? "/", tipo: "pregunta" }).catch(() => {});
    },
  });
}

export const esperaAlMovil = (tag: string) => esperando.has(tag);

/** Lo de un panel cerrado, o lo que ya no viene a cuento. */
export function olvidarDelMovil(prefijo: string): void {
  for (const m of [esperando, mandados]) for (const tag of [...m.keys()]) if (tag.startsWith(prefijo)) m.delete(tag);
}
