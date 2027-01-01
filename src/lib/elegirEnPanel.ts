// `elegirEnMenu` sobre un panel de verdad: escribe en su PTY y lee la pantalla
// que tiene pintada xterm. Aparte para que `elegirEnMenu.ts` no sepa de Tauri y
// se pueda probar con un menú falso (`scripts/elegir-menu-check.ts`). Lo usan la
// barra de preguntas de cada terminal, el móvil y `send_command`.

import { dialogoDeClaude } from "./dialogoClaude";
import { contestarEnPanel } from "./dialogoPanel";
import { elegirEnMenu, type Eleccion } from "./elegirEnMenu";
import { writePty } from "./pty";
import { pantallaDe } from "./terminales";

export async function elegirEnPanel(id: number, opcion: string): Promise<Eleccion> {
  // Recortado, o sin poder contestarse todavía, a las flechas les falta la mitad del menú.
  const d = /^[1-9]$/.test(opcion.trim()) ? dialogoDeClaude(pantallaDe(id)) : null;
  if (d && (d.recortado || d.estado !== "abierto")) {
    const r = await contestarEnPanel(id, Number(opcion));
    return r === "elegida" ? "elegida" : r === "no-entra" ? "atascada" : "no-es-menu";
  }
  return elegirEnMenu(
    {
      escribir: (x) => writePty(id, x),
      pantalla: () => pantallaDe(id),
      esperar: (ms) => new Promise<void>((listo) => window.setTimeout(listo, ms)),
    },
    opcion,
  );
}
