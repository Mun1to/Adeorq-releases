// El modo ahorro aplicado a lo que un agente pide abrir con `open_pane`. Lo que decide
// es puro y está en `ahorro.ts`; aquí se pregunta lo que hace falta: el plan de las
// cuentas, las notas «router:» y si el proyecto se puede bajar sin claves.
//
// La puerta de OpenCode va haya ahorro o no: sin cuenta suya, abre solo con un modelo
// gratis, y el que trae de fábrica guarda lo que se le manda. Una que pide un agente
// nace en la copia pública y cerrada (`gratis.rs`), o no nace. La que abre la persona no pasa por aquí.

import { A_LA_VEZ, destinoDe, enAhorro, enLaCopia, leerModoAhorro, parteDelGratis, PIDE_EJECUTAR, porQueNoSale, queRecado } from "./ahorro";
import { entornoDe } from "./apikeys";
import { cuentasDe } from "./frenoCuota";
import type { ModelAlias } from "./models";
import { conReloj, reglasDeLaMemoria } from "./mundo";
import { accountReady, gratisCopia, opencodeConCuenta, planInfo, type Account } from "./pty";
import { reglaQueManda } from "./reglasRouter";
import { providerOf, sabe } from "./providers";
import type { PedidoMcp } from "./supremo";

export { noCabeOtra } from "./ahorro";

/** Lo que se espera a GitHub: `open_pane` contesta en 25 s como mucho (`ESPERA` en `mcp.rs`). */
const ESPERA_COPIA_MS = 13_000;

/** El CLI que trae modelos gratis sin cuenta. */
const CLI_GRATIS = "opencode";

/** En qué y dónde nace la que hace un modelo gratis. */
export interface EnGratis {
  cli: string;
  cwd: string;
  brief: string;
}

export interface Ahorrando {
  /** No se abre, y por qué. */
  error?: string;
  modelo?: ModelAlias;
  porque?: string;
  gratis?: EnGratis;
  /** Cuántas de Claude abiertas por agentes caben a la vez. */
  tope?: number;
}

/** El plan de cada cuenta con la sesión iniciada. De su archivo y no de `fotoRapida`, que
    espera a la cuota: recién abierta Adeorq tarda diez segundos, y la primera nacía con Opus. */
async function planesDe(cuentas: Account[]): Promise<string[]> {
  const planes = await Promise.all(
    cuentas.map(async (c) => {
      const p = providerOf(c.provider);
      if (!(await accountReady(c.dir, p.creds, p.homeDir, p.envEsCasa).catch(() => false))) return undefined;
      const info = await planInfo(c.dir || undefined).catch(() => null);
      return info?.subscription || info?.tier || "";
    }),
  );
  return planes.filter((p) => p !== undefined);
}

/** Bajar la copia y dejar el encargo listo, o por qué no puede ir a un modelo gratis.
    `porque`: el principio de lo que se le cuenta a quien la abre. */
async function enGratis(brief: string, cwd: string, porque: string): Promise<{ gratis: EnGratis; porque: string } | string> {
  const encargo = enLaCopia(brief, cwd);
  const no = porQueNoSale(encargo);
  if (no) return no;
  const copia = await conReloj(gratisCopia(cwd).catch((e: unknown) => String(e)), ESPERA_COPIA_MS);
  if (!copia) return "GitHub tarda demasiado en dar la copia";
  if (typeof copia === "string") return copia;
  return { gratis: { cli: CLI_GRATIS, cwd: copia.dir, brief: encargo }, porque: parteDelGratis(porque, copia) };
}

/** Lo que el modo ahorro cambia en ese pedido, o nada. `cwd` es la carpeta que pidió. */
export async function abrirAhorrando(p: PedidoMcp, cli: string, cwd: string, brief: string, cuentas: Account[]): Promise<Ahorrando | undefined> {
  // Lo que no es de un agente (un encargo programado, que eligió la persona) no se toca:
  // `decidir` lo pone Rust en todos los `open_pane` y en nada más.
  if (typeof p.decidir !== "boolean") return undefined;
  // En una caja, en una copia aparte o en el modo de quien usa Adeorq desde fuera, no
  // es la terminal que se midió.
  const aparte = p.caja || p.espejo || p.conSuModo ? "la terminal nace en otro sitio" : undefined;

  if (cli === CLI_GRATIS) {
    if (entornoDe(cli) || (await opencodeConCuenta().catch(() => false))) return undefined;
    const g = aparte ?? (await enGratis(brief, cwd, "OpenCode no tiene cuenta puesta"));
    if (typeof g !== "string") return g;
    return { error: `No la abro: OpenCode sin cuenta usa modelos gratis, y por ellos no pasa nada privado (${g}). Ábrela con \`cli: claude\` y \`model: haiku\`, que gasta muy poco.` };
  }

  if (!sabe(cli, "estadisticas") || !enAhorro(leerModoAhorro(), await planesDe(cuentasDe(cli, cuentas)))) return undefined;
  if (!p.decidir) return { tope: A_LA_VEZ };
  // Una nota «router:» de la persona manda más que esto: lo aplica `modeloDelEncargo`.
  const proyecto = cwd.split(/[\\/]/).pop();
  if (reglaQueManda(await reglasDeLaMemoria(), { proyecto, encargo: `${p.name ?? ""} ${brief}` })?.modelo) return { tope: A_LA_VEZ };

  const recado = queRecado({ nombre: p.name, brief, archivo: p.encargoLeido });
  if (!recado) return { ...destinoDe(undefined), tope: A_LA_VEZ };
  const g = p.cliDicho || p.account
    ? "pediste Claude"
    : p.encargoLeido
      ? "el encargo está en un archivo"
      : PIDE_EJECUTAR.has(recado)
      ? "hay que pasar las pruebas, y al gratis no se le deja ejecutar nada"
      : aparte ?? (await enGratis(brief, cwd, `Modo ahorro: es un recado (${recado}) de un proyecto público`));
  return typeof g === "string" ? { ...destinoDe(recado, g), tope: A_LA_VEZ } : g;
}
