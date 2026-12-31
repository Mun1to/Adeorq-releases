import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { detectLang } from "./i18n";
import { leerSeleccionMicrofono } from "./microfono";

// Grabar lo que dices y tener de vuelta el texto.
//
// En Windows el micrófono lo abre Adeorq por su cuenta (`voz/micro.rs`), que es
// lo único que llega a tiempo de oír la primera palabra: por la ventana se
// tardaba medio segundo. En Mac y Linux se graba con el navegador (`vozVentana.ts`).

/** Un dictado en marcha. `parar()` devuelve lo dicho, ya escrito. */
export interface Dictado {
  /** Nombre real del dispositivo abierto. */
  microfono: string;
  /** Se informa cuando el elegido no estaba conectado y se usó Windows. */
  aviso: string;
  parar: () => Promise<string>;
  cancelar: () => void;
}

/** Lo que se va sabiendo mientras se graba. El primero llega con la primera
 *  muestra: hasta entonces todavía no se oye nada. */
export interface Pulso {
  /** Cuánto se oye, de 0 a 1. */
  nivel: number;
  ms: number;
  /** Ya no se graba más: se llegó al tope de cinco minutos o se fue el micrófono. */
  fin: boolean;
}

/** Si se puede dictar y con qué (`voz.rs`). */
export interface EstadoVoz {
  lista: boolean;
  modelo: "vocript" | "parakeet" | "whisper" | "";
  /** Lo que pesaría bajar el bueno, en bytes; 0 si ya lo hay. */
  falta: number;
  bajando: [number, number] | null;
  fallo: string | null;
  nativo: boolean;
}

export const estadoVoz = () => invoke<EstadoVoz>("voz_estado");

/** El estado, al día mientras se baja el modelo. */
export function useEstadoVoz(): [EstadoVoz | null, () => void] {
  const [voz, setVoz] = useState<EstadoVoz | null>(null);
  const mirar = useCallback(() => void estadoVoz().then(setVoz, () => {}), []);
  useEffect(() => {
    mirar();
    const suelta = listen("voz-bajada", () => mirar());
    return () => void suelta.then((f) => f());
  }, [mirar]);
  return [voz, mirar];
}

export const megas = (b: number) => Math.round(b / 1_000_000);

/** Lo que dice `voz.rs` cuando no hay con qué escribirlo. */
export const FALTA = "falta bajar el modelo de voz: Ajustes › Atajos";

/** Empieza a grabar. `alPulso` se llama unas doce veces por segundo. */
export async function dictar(alPulso?: (p: Pulso) => void): Promise<Dictado> {
  const e = await estadoVoz();
  const microfono = leerSeleccionMicrofono();
  // Antes de abrir el micrófono: al revés, hablas diez segundos para que al
  // soltar te diga que no hay con qué escribirlo.
  if (!e.lista) throw new Error(FALTA);
  if (!e.nativo) return (await import("./vozVentana")).dictarPorLaVentana(alPulso, microfono);
  const canal = new Channel<Pulso>();
  canal.onmessage = (p) => alPulso?.(p);
  const usado = await invoke<{ nombre: string; aviso: string | null }>("micro_empezar", {
    pulso: canal,
    microfono: microfono.id || null,
  });
  return {
    microfono: usado.nombre,
    aviso: usado.aviso ?? "",
    parar: () => invoke<string>("micro_parar", { idioma: detectLang() }),
    cancelar: () => void invoke("micro_cancelar").catch(() => {}),
  };
}

/** Que el micrófono esté a punto: preparado no escucha, y empezar es instantáneo. */
export const prepararMicro = () => {
  const microfono = leerSeleccionMicrofono();
  void invoke("micro_preparar", { microfono: microfono.id || null }).catch(() => {});
};
