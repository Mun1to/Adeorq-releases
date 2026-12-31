// Un panel que sigue en otra conversación sin cerrarse.
//
// La de un panel se lee de su comando (`sessionIdOf`), que es con la que NACIÓ.
// Tras un `/clear` o un `/resume` dentro, Claude Code sigue en otra con el mismo
// proceso, y Adeorq leía la vieja para siempre: la terminal de Orquio General salió
// «lista» once horas mientras trabajaba, con el historial del móvil parado a las
// 12:10 (Munir, 2026-12-31), y al reiniciar habría vuelto a la vieja. Rust sabe en
// cuál está (`conversacion_del_panel`: el registro de los Claude Code en marcha y de
// qué terminal cuelga cada uno), y aquí se le pone al comando del panel, que es de
// donde la lee todo lo demás: el estado, el contexto, el móvil, la barra y el tablero.
//
// Su banco es `scripts/seguir-sesion-check.tsx`.

import { invoke } from "@tauri-apps/api/core";
import { kindDeComando } from "../components/KindIcon";
import { apuntarTecleado, tecleadoDe } from "./claudeTecleado";
import { sessionIdOf, shellCommand } from "./comandos";
import { moverDelegada } from "./delegadas";
import { lineaDeRetomar } from "./providers";

/** El comando de un panel con la conversación `sessionId`: en el sitio de la que
 *  nombraba o, si no nombraba ninguna (un Codex recién aprendido), la línea que la
 *  retoma. */
export function comandoConSesion(command: string[] | undefined, sessionId: string): string[] | undefined {
  const vieja = sessionIdOf(command);
  if (vieja) return command?.map((t) => t.split(vieja).join(sessionId));
  const linea = lineaDeRetomar(kindDeComando(command?.join(" ") ?? ""), sessionId);
  return linea ? shellCommand(linea) : command;
}

/** La conversación `sabida` del panel ya no corre en ningún Claude Code: si el suyo
 *  sigue en otra, desde ahora es esa (`poner`, el `aprenderSesion` de App). */
export async function seguirSuSesion(panel: number, sabida: string, poner: ((id: number, sessionId: string) => void) | undefined): Promise<void> {
  const nueva = await invoke<string | null>("conversacion_del_panel", { panel, sabida }).catch(() => null);
  if (!nueva || nueva === sabida) return;
  moverDelegada(sabida, nueva);
  // Un `claude` tecleado en una consola lleva su línea aparte (`claudeTecleado.ts`).
  const tecleado = tecleadoDe(panel);
  if (tecleado) apuntarTecleado(panel, comandoConSesion(tecleado, nueva));
  poner?.(panel, nueva);
}
