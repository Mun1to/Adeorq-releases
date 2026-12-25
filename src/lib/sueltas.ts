// Las terminales sacadas a su propia ventana, vistas desde la principal.
//
// Al sacar una terminal, su xterm y su panel pasan a otro WebView, y la ventana
// principal, que es la que contesta al MCP y la que avisa a las madres, se quedaba
// sin su pantalla y con su estado parado en el último que vio. La noche del
// 2026-12-22, con la terminal 1 en su ventana, `compactarme` contestó «No tengo
// pintada la terminal 1», la lista salía sin su nombre ni su estado y ninguna
// entrega le podía llegar. Se tomó por el modo dormir, que se puso a la vez.
//
// Dos cosas viajan entre las ventanas, por los eventos de Tauri:
//   - la foto: lo que se ve y su estado, de la suelta a la principal, cuando cambia;
//   - el pedido de traspaso (compactar), de la principal a la suelta, que es donde
//     está el panel que lo hace, y su respuesta.
//
// Se prueba con `pnpm bancos sueltas`.

import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useCabina } from "./cabina";
import type { DetalleTraspaso } from "./contexto";
import type { PaneStatus } from "./pty";
import { pantallaDe, ponerFoto } from "./terminales";

const FOTO = "suelta:foto";
const PEDIDO = "suelta:traspaso";
const RESPUESTA = "suelta:traspaso-hecho";
/** Cada cuánto mira la ventana suelta si lo que enseña ha cambiado. */
export const FOTO_CADA_MS = 700;
/** Lo que se espera a que la ventana suelta conteste a un pedido. */
const ESPERA_MS = 3000;

interface Foto {
  id: number;
  filas: string[];
  estado: PaneStatus | null;
}
interface Pedido {
  n: number;
  detalle: DetalleTraspaso;
}

const escuchar = <T,>(que: string, fn: (v: T) => void): (() => void) => {
  let soltada = false;
  let soltar: UnlistenFn | undefined;
  void listen<T>(que, (e) => fn(e.payload))
    .then((un) => {
      if (soltada) un();
      else soltar = un;
    })
    .catch(() => {});
  return () => {
    soltada = true;
    soltar?.();
  };
};

/** En la ventana suelta: cuenta lo que se ve y su estado, y atiende el traspaso. */
export function publicarSuelta(id: number, estado: () => PaneStatus | null): () => void {
  let ultima = "";
  const contar = () => {
    const filas = pantallaDe(id);
    if (!filas) return;
    const foto: Foto = { id, filas, estado: estado() };
    const firma = JSON.stringify(foto);
    if (firma === ultima) return;
    ultima = firma;
    void emit(FOTO, foto).catch(() => {
      ultima = "";
    });
  };
  const reloj = window.setInterval(contar, FOTO_CADA_MS);
  const soltar = escuchar<Pedido>(PEDIDO, ({ n, detalle }) => {
    if (detalle.id !== id) return;
    window.dispatchEvent(new CustomEvent("adeorq:traspaso", { detail: detalle }));
    void emit(RESPUESTA, { n, detalle }).catch(() => {});
  });
  return () => {
    window.clearInterval(reloj);
    soltar();
  };
}

/** Las que están ahora mismo en su ventana. */
const fuera = new Set<number>();
export const estaSuelta = (id: number): boolean => fuera.has(id);

/** Su estado, para la lista de terminales: la principal ya no las tiene. */
export function estadosDeSueltas(): PaneStatus[] {
  const estados = useCabina.getState().estados;
  return [...fuera].map((id) => estados[id]).filter((e): e is PaneStatus => !!e);
}

/** En la principal: recoge las fotos, y las tira cuando la terminal vuelve. */
export function conectarSueltas(): () => void {
  const sueltas = [
    escuchar<Foto>(FOTO, (f) => {
      fuera.add(f.id);
      ponerFoto(f.id, f.filas);
      if (f.estado) useCabina.getState().apuntarEstado(f.estado);
    }),
    escuchar<number>("suelta:vuelve", (id) => {
      fuera.delete(id);
      ponerFoto(id, null);
    }),
  ];
  return () => sueltas.forEach((s) => s());
}

let siguiente = 0;
/**
 * El evento `adeorq:traspaso` para un panel que puede estar en su ventana: primero
 * aquí, como siempre, y si nadie lo oye y está fuera, se le pide a su ventana. Lo
 * que conteste queda en el mismo `detalle`.
 */
export async function pedirTraspaso(detalle: DetalleTraspaso): Promise<DetalleTraspaso> {
  window.dispatchEvent(new CustomEvent("adeorq:traspaso", { detail: detalle }));
  if (detalle.hecho || !estaSuelta(detalle.id)) return detalle;
  const n = ++siguiente;
  return new Promise((listo) => {
    const acabar = (d: DetalleTraspaso) => {
      window.clearTimeout(plazo);
      soltar();
      listo(d);
    };
    const plazo = window.setTimeout(() => acabar(detalle), ESPERA_MS);
    const soltar = escuchar<Pedido>(RESPUESTA, (r) => {
      if (r.n === n) acabar(r.detalle);
    });
    void emit(PEDIDO, { n, detalle }).catch(() => acabar(detalle));
  });
}
