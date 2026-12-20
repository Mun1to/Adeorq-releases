// Contestaste en la ventana del escudo cuando la terminal ya no esperaba: a ella
// se le teclea UNA línea, o no se enteraría nunca. Se teclea como el aviso de
// Salud (`saludAgentes.ts`): solo parada en su caja vacía (`puedeTeclear`).
//
// La línea es fija y no dice qué era: el gancho (`escudo/origen.mjs`,
// `ESCUDO_CONTESTADO`) la reconoce ENTERA, y por eso no la cuenta ni como algo
// de fuera ni como palabra tuya. Cambiarla aquí es cambiarla allí; lo vigila
// `escudo/pruebas/huecos.mjs`. Lo que abre la puerta es el permiso firmado, no
// esta línea.
//
// Puro, para probarlo sin ventana; enganchado, en `escudoVivo.ts`.

import { lineaDelEscudo } from "./escudoLinea";
import { puedeTeclear, type Madre } from "./vueltaArriba";

/** Cada cuánto se mira, mientras haya algo que decir. */
export const MIRAR_ESCUDO_MS = 3_000;
/** Pasado esto ya no se le dice: estará en otra cosa, y el sí caducó. */
export const CADUCA_MS = 12 * 60 * 60_000;
/** Los Intros de más para una línea que se quedó escrita sin mandar. */
export const MAX_INTROS = 3;

export interface DepsEscudo {
  ahora: () => number;
  /** Cómo está ahora esa terminal; `null` si no se sabe todavía. */
  terminal: (id: number) => Omit<Madre, "quietaAntes"> | null;
  /** Si sigue abierta. */
  existe: (id: number) => boolean;
  teclear: (id: number, linea: string) => void;
  /** Su caja tiene escrita esa línea, sin enviar. */
  atascada: (id: number, linea: string) => boolean;
  intro: (id: number) => void;
}

export function crearAvisoDelEscudo(d: DepsEscudo) {
  let cola: { id: number; linea: string; cuando: number }[] = [];
  let quietas = new Set<number>();
  const enviando = new Map<number, { linea: string; n: number }>();

  return {
    decir(id: number, si: boolean, pedido: number) {
      cola.push({ id, linea: lineaDelEscudo(si, pedido), cuando: d.ahora() });
    },
    /** Si queda algo por decir o por confirmar. */
    pendiente: () => cola.length > 0 || enviando.size > 0,
    /** Una mirada: a cada terminal que pueda recibirla, su línea más vieja. */
    mirar() {
      for (const [id, x] of [...enviando]) {
        if (x.n < MAX_INTROS && d.atascada(id, x.linea)) {
          x.n++;
          d.intro(id);
        } else enviando.delete(id);
      }
      cola = cola.filter((x) => d.existe(x.id) && d.ahora() - x.cuando < CADUCA_MS);
      const vistas = new Set<number>();
      for (const id of new Set(cola.map((x) => x.id))) {
        if (enviando.has(id)) continue;
        const t = d.terminal(id);
        if (!t) continue;
        if (t.enSuCaja && !t.trabajando) vistas.add(id);
        if (!puedeTeclear({ ...t, quietaAntes: quietas.has(id) })) continue;
        const i = cola.findIndex((x) => x.id === id);
        const [{ linea }] = cola.splice(i, 1);
        enviando.set(id, { linea, n: 0 });
        d.teclear(id, linea);
      }
      quietas = vistas;
    },
  };
}
