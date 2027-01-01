// Contestar el diálogo de Claude Code con el número de la opción y mirar si ha entrado.
// Reconocerlo, y lo que se midió, en `dialogoClaude.ts`. Sin Tauri ni xterm: recibe cómo
// escribir y cómo leer (`dialogoPanel.ts` pone el panel de verdad).

import { dialogoDeClaude, type DialogoClaude } from "./dialogoClaude";
import type { OpcionEnPantalla } from "./elegirEnMenu";
import type { EntradaSelector } from "./selectorDeModelo";

/** Lo que hay en su caja mientras espera respuesta (la fila del «❯», sin el glifo). */
const enSuCaja = (pantalla: string[] | null): string =>
  /^[❯>]\s?(.*)$/.exec([...(pantalla ?? [])].reverse().find((f) => /^[❯>]/.test(f)) ?? "")?.[1].trim() ?? "";

/** El diálogo entero de un panel, para enseñarlo y para saber si sigue siendo el mismo. */
export interface DialogoEntero {
  filas: string[];
  firma: string;
  opciones: OpcionEnPantalla[];
  /** No se ha podido ver entero: falta algo de lo que dice, o alguna opción. */
  parcial: boolean;
  /** Ni siquiera sus opciones: desde el móvil no se contesta, que sería elegir sin ver el «No». */
  faltan: boolean;
}

export interface IoDialogo extends EntradaSelector {
  /** Leído entero, ahora (`dialogoPanel.ts`). */
  entero(): Promise<DialogoEntero | null>;
}

/** «elegida»; «no-entra»: sigue ahí, y no se ha dejado nada escrito; «otra»: lo que hay
 *  delante no es lo que se contestó, y no se ha tecleado nada; «no-hay»: no pregunta. */
export type Contestado = "elegida" | "no-entra" | "otra" | "no-hay";

export const TIEMPOS_DIALOGO = { cada: 50, seVa: 300, listo: 6000, otraVez: 3000, entra: 1500, tecla: 1000 };

const APARTAR = "\x13";
const BORRAR = "\x7f";
const VACIAR = "\x15";
const AL_FINAL = "\x1b[1;5F";

/**
 * Contesta el diálogo con la opción `n`: espera a que se pueda, manda la tecla suelta y
 * mira si ha entrado. Con `firma` solo contesta si delante sigue estando lo que se vio:
 * recortados, dos permisos distintos se ven iguales.
 *
 * Se repite una vez, y solo cuando se SABE que no entró (el número cayó en su caja, o
 * sigue en «You can answer in a moment»): repetirla a ciegas podría contestar el permiso
 * siguiente, que quizá nadie ha leído. Pasado `limite` ya no se pulsa nada: quien lo pidió
 * habrá dicho que no.
 */
export async function contestarDialogo(io: IoDialogo, n: number, firma?: string, limite = Infinity, t = TIEMPOS_DIALOGO): Promise<Contestado> {
  const leer = () => dialogoDeClaude(io.pantalla());
  /** Espera mientras `sigue`, como mucho `ms`. */
  const mientras = async (sigue: () => boolean, ms: number) => {
    for (const fin = Date.now() + ms; sigue() && Date.now() < fin; ) await io.esperar(t.cada);
  };

  /** Hasta que se pueda contestar; `null` si no hay nada que contestar. */
  const cuandoSePueda = async (ms: number): Promise<DialogoClaude | null> => {
    let apartado = 0;
    for (const fin = Math.min(limite, Date.now() + ms); ; ) {
      let d = leer();
      // A medio pintar no se ve: que falte un rato, no un instante.
      if (!d) await mientras(() => !(d = leer()), t.seVa);
      if (!d || d.estado === "abierto" || Date.now() >= fin) return d;
      if ((d.estado === "con-texto" && apartado < 2) || (d.estado === "subido" && apartado < 2)) {
        apartado++;
        const antes = d.estado;
        await io.escribir(antes === "subido" ? AL_FINAL : APARTAR);
        await mientras(() => leer()?.estado === antes, t.tecla);
      }
      await io.esperar(t.cada);
    }
  };

  /** Si lo que hay delante es lo que se contestó, leído entero y ahora. */
  const esLaMisma = async (): Promise<Contestado | null> => {
    if (!firma) return null;
    const entero = await io.entero();
    if (!entero) return "no-hay";
    if (entero.faltan) return "no-entra";
    return entero.firma === firma && (entero.parcial || entero.opciones.some((o) => o.n === n)) ? null : "otra";
  };

  /** Con la opción del cursor abierta para escribir: se vacía, flechas y su Intro. */
  const conFlechas = async (): Promise<boolean> => {
    const cursor = () => leer()?.opciones.find((o) => o.cursor)?.n ?? 0;
    await io.escribir(VACIAR);
    await io.esperar(t.cada);
    for (let i = 0; i < 10 && cursor() !== n; i++) {
      const desde = cursor();
      if (!desde) return false;
      await io.escribir(desde < n ? "\x1b[B" : "\x1b[A");
      await mientras(() => cursor() === desde, t.tecla);
      if (cursor() === desde) return false;
    }
    if (cursor() !== n) return false;
    // La de escribir la tuya se queda abierta: el texto y su Intro vienen detrás.
    if (!/\benter to submit\b/i.test((io.pantalla() ?? []).slice(-3).join(" "))) await io.escribir("\r");
    return true;
  };

  for (let vez = 0; vez < 2; vez++) {
    if (!(await cuandoSePueda(vez ? t.otraVez : t.listo))) return "no-hay";
    if (Date.now() > limite) return "no-entra";
    const pega = await esLaMisma();
    if (pega) return pega;
    // Leerlo entero lo repinta: otra vez a que se pueda.
    const d = await cuandoSePueda(t.otraVez);
    if (!d) return "no-hay";
    if (d.estado !== "abierto" || Date.now() > limite) return "no-entra";
    if (!d.recortado && !d.opciones.some((o) => o.n === n)) return "otra";

    const rostro = (x: DialogoClaude) => `${x.filas.join("\n")}${x.enCaja}`;
    const antes = rostro(d);
    if (d.enCaja) {
      // La tuya, ya abierta: solo falta el texto, que viene detrás.
      if (d.clase === "pregunta" && d.opciones.find((o) => o.cursor)?.n === n) {
        await io.escribir(VACIAR);
        return "elegida";
      }
      if (!(await conFlechas())) return "no-entra";
    } else await io.escribir(String(n));

    const mira = (): "fuera" | "otra" | "igual" | "momento" | "caja" => {
      const x = leer();
      if (!x) return "fuera";
      if (x.estado === "abierto") return rostro(x) === antes ? "igual" : "otra";
      return x.estado === "momento" ? "momento" : "caja";
    };
    let que: ReturnType<typeof mira> = "igual";
    for (const fin = Date.now() + t.entra; Date.now() < fin && (que === "igual" || que === "momento"); ) {
      await io.esperar(t.cada);
      que = mira();
      if (que !== "fuera") continue;
      // Dos veces, que a medio pintar tampoco se ve.
      await io.esperar(t.cada);
      que = mira();
    }
    if (que === "fuera" || que === "otra") return "elegida";
    if (que === "caja" && enSuCaja(io.pantalla()).endsWith(String(n))) {
      // Cayó en su caja: se borra, que ahí bloquea el permiso, y se repite.
      await io.escribir(BORRAR);
      await mientras(() => leer()?.estado === "con-texto", t.tecla);
      continue;
    }
    if (que === "momento") continue;
    // Idéntica a la vista: puede ser la siguiente, que recortada se ve igual.
    return firma && (await io.entero())?.firma !== firma ? "elegida" : "no-entra";
  }
  return "no-entra";
}
