// `elegirEnMenu` sobre un panel de verdad: escribe en su PTY y lee la pantalla
// que tiene pintada xterm. Aparte para que `elegirEnMenu.ts` no sepa de Tauri y
// se pueda probar con un menú falso (`scripts/elegir-menu-check.ts`). Lo usan la
// barra de preguntas de cada terminal, el móvil y `send_command`.

import { elegirEnMenu, type Eleccion } from "./elegirEnMenu";
import { writePty } from "./pty";
import { pantallaDe } from "./terminales";

export function elegirEnPanel(id: number, opcion: string): Promise<Eleccion> {
  return elegirEnMenu(
    {
      escribir: (x) => writePty(id, x),
      pantalla: () => pantallaDe(id),
      esperar: (ms) => new Promise<void>((listo) => window.setTimeout(listo, ms)),
    },
    opcion,
  );
}
