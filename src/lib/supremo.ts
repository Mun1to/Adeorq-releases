// Las decisiones de la sesión suprema, sin React ni Tauri delante.
//
// Una sesión con el MCP de Adeorq puesto puede pedir que se abran otras y que
// se unan con flechas (`open_pane` y `link_panes` en `mcp.rs`). Rust no sabe
// montar un panel del lienzo, así que emite el pedido y la ventana lo atiende;
// lo que decide QUÉ abrir y CÓMO contestarle está aquí, aparte, porque es la
// parte que se puede equivocar y la única que se puede comprobar sin abrir la
// app (ver `scripts/supremo-check.ts`).
//
// El plano entero está en `docs/SUPREMA.md`.

import { IDS, PROVIDERS, proveedorDe } from "./providers";
import { ESFUERZOS, type Esfuerzo } from "./router";

/** Lo que llega por el evento `mcp:pedido`. Todo opcional menos lo primero:
 *  viene de un modelo, así que se valida aquí y no se da nada por hecho. */
export interface PedidoMcp {
  peticion: number;
  clase: string;
  cli?: string;
  cwd?: string;
  project?: string;
  brief?: string;
  name?: string;
  /** La cuenta (su id) y el modelo («haiku», «sonnet», «opus», «fable») con
   *  que nace: los manda un encargo programado que los eligió. */
  account?: string;
  /** Sin `account`, que la elija la ventana (`elegirCuenta`). Lo pone el
   *  `open_pane` de un agente; un encargo programado no, y sigue en la
   *  predeterminada que mide su freno. */
  elegir?: boolean;
  model?: string;
  /** Sin `model`, que lo decida el router leyendo el encargo (`lib/encargo.ts`).
   *  Lo pone Rust en el `open_pane` de un agente que abre un Claude. */
  decidir?: boolean;
  /** Si el agente escribió `cli`: entonces no se le cambia por otro (`lib/ahorro.ts`). */
  cliDicho?: boolean;
  /** El archivo al que manda el encargo, leído por Rust solo para eso (`mcp/encargo_leido.rs`). */
  encargoLeido?: string;
  /** Cuánto piensa: una de las cinco palabras de la casa (`ESFUERZOS`). La
   *  valida Rust (`esfuerzo_para_agente`), y aquí `esfuerzoPedido` otra vez. */
  effort?: string;
  /** De qué panel colgar el nuevo, cuando el agente quiere el árbol hecho. */
  from?: number | null;
  /** El panel del agente que lo pide, si su puente lo presentó: lo pone Rust,
   *  no el agente, y es lo que dice la cabecera de la nueva («de: …»). */
  quien?: number | null;
  /** La pide algo de fuera de Adeorq (`pedir_abrir.rs`): nace en el modo de
   *  Ajustes y sin marcar la carpeta de confianza. Lo pone Rust, nunca quien pide. */
  conSuModo?: boolean;
  /** Si quien la pide puede escribir en una terminal: lo que se le cuenta depende de eso. Lo pone Rust. */
  escribe?: boolean;
  /** El nombre del bot conectado que la abre (`bots_conexion.rs`). Lo pone Rust. */
  deBot?: string | null;
  /** La caja aparte donde nace la terminal de `open_pane` (`docker:ubuntu`,
      `docker:fedora` o `docker:debian`). La valida Rust (`caja.rs`). */
  caja?: string | null;
  to?: number | null;
  auto?: boolean;
  /** La terminal sobre la que va el pedido, cuando no se abre una nueva
   *  (`close_pane`). Rust ya comprobó que existe, pero llega de un modelo
   *  igual que el resto: aquí tampoco se da por bueno sin mirar. */
  paneId?: number;
  /** `claude_tecleado`: la línea de Claude Code que se le tecleó a esa consola,
   *  ya con su `--session-id` (`mcp/tecleado.rs`). Lo pone Rust. */
  command?: unknown;
  /** `close_pane` de un relevo por cuota (`lib/relevoCuota.ts`): su conversación
   *  sigue en la nueva, así que no se olvida que es delegada. Lo pone Rust. */
  relevo?: boolean;
  /** `open_pane` de un encargo programado: que nazca en una copia aparte (el
   *  Modo Espejo) si su carpeta es un repo de git (`lib/copiaAparte.ts`). Lo
   *  pone `programados.rs`, nunca un agente. */
  espejo?: boolean;
  /** `compactarme`: lo que se pega detrás de `/compact` (Rust ya lo limpió
   *  de teclas) y lo que se le escribe al acabar (`null`, el de la casa). */
  mensaje?: string;
  seguir?: string | null;
  /** `cuenta_muerta`: la carpeta de la cuenta (vacía, la principal) y por qué
   *  no puede trabajar, visto en su pantalla (`mcp/cuenta_muerta.rs`). Lo pone Rust. */
  dir?: string;
  porque?: string;
  /** `uso`: cuántas terminales más caben ahora (memoria y tope de la hora). Lo pone Rust. */
  caben?: number;
  /** `entrega`: lo que entregó la hija `paneId` a su madre (`entregar`, ya
   *  validado en `mcp/entregar.rs`). */
  madre?: number;
  estado?: string;
  resumen?: string;
  /** `entrega`: cuándo la guardó Rust. */
  ms?: number;
  /** `elegir`: el número de la opción que `send_command` quiere elegir en el
   *  menú del panel `paneId` (`lib/elegirEnMenu.ts`). Rust ya comprobó que es
   *  una sola cifra. */
  opcion?: string;
}

/**
 * Lo que va al final del encargo de una terminal que abre un agente, para que
 * diga cómo acabó (`entregar`) y su madre no tenga que mirar su pantalla. Va en
 * el encargo y no en las instrucciones del MCP porque así le llega a cualquier
 * CLI, y las instrucciones ya rozan el tope viejo de 2.048 caracteres. Con el
 * `[adeorq]` delante, como lo que Adeorq le teclea a la madre, para que no se
 * lea como parte de lo que pidió quien la abrió.
 */
export const COLA_DE_ENTREGA =
  "\n\n[adeorq] Te abrió esta terminal otro agente. Cuando acabes, te bloquees, falle o necesites a Munir, " +
  "deja tu traspaso donde lo guarde el proyecto y llama a la herramienta `entregar` del MCP de Adeorq con cómo acabó: " +
  "así se entera sin mirar tu pantalla.";

/** Lo que se le devuelve a Rust, que se lo devuelve al agente. */
export interface RespuestaMcp {
  pane_id?: number;
  donde?: "lienzo" | "cabina";
  error?: string;
  /** El parte para el agente. Lo redacta la ventana porque es la única que sabe
   *  con qué CLI acabó abriendo y si ese acepta encargo al arrancar. */
  parte?: string;
  /** Con forma: la pantalla pintada de un panel (`pantalla`) o el nombre,
   *  modelo y estado de cada uno (`paneles`). */
  datos?: unknown;
}

/**
 * Los CLIs que aceptan el encargo en la línea de arranque.
 *
 * El resto nacen vacíos y hay que hablarles después. No es un descuido nuestro:
 * cada CLI decide si su primer argumento es un prompt o un subcomando, y meterle
 * texto suelto a uno que no lo espera es abrirle una terminal con un error
 * dentro. Al agente se le DICE, para que mande el encargo él con `send_command`
 * en vez de suponer que llegó.
 */
export const ARRANCAN_CON_ENCARGO = new Set(
  PROVIDERS.filter((p) => p.encargoEnLinea).map((p) => p.id),
);

/** Los que Adeorq sabe abrir. `shell` no es un agente: es una consola pelada,
 *  y vale como pieza del árbol para tareas que no necesitan modelo.
 *
 *  Sale de la tabla de proveedores en vez de repetir sus nombres: esta lista
 *  estuvo escrita a mano hasta el 2026-08-13 y era una de las que había que
 *  acordarse de tocar al añadir un cliente. Ahora añadir la fila basta. */
export const CLIS_CONOCIDOS = new Set([...IDS, "shell"]);

/** El CLI pedido, o el motivo por el que no vale. Un modelo escribe «Claude» y
 *  «claude-code» con la misma intención, así que se limpia antes de juzgar. */
export function cliPedido(bruto?: string): { cli: string } | { error: string } {
  const v = (bruto ?? "claude").trim().toLowerCase();
  if (!v) return { cli: "claude" };
  // «claude-code», «codex-cli»: el sufijo es cómo se llama el paquete, no el CLI.
  const limpio = v.replace(/[-_](code|cli)$/, "");
  if (CLIS_CONOCIDOS.has(limpio)) return { cli: limpio };
  return {
    error: `No conozco el CLI «${bruto}». Los que hay son: ${[...CLIS_CONOCIDOS].join(", ")}.`,
  };
}

/**
 * Con cuánto esfuerzo nace, si lo pidió: solo si la tabla le conoce la bandera
 * (`banderaEsfuerzo`), y si no nace con el suyo y `aviso` lo dice. Hasta el 2026-11-17 `open_pane` no lo
 * aceptaba, y un «Opus max» se abría tecleando `claude --effort max` en una
 * consola, que Adeorq no reconoce como Claude: no se compactaba sola.
 */
export function esfuerzoPedido(cli: string, bruto?: string): { esfuerzo?: Esfuerzo; aviso?: string } {
  const v = (bruto ?? "").trim().toLowerCase();
  if (!v || !(ESFUERZOS as readonly string[]).includes(v)) return {};
  if (proveedorDe(cli)?.banderaEsfuerzo) return { esfuerzo: v as Esfuerzo };
  return { aviso: `Ese CLI no admite el esfuerzo al arrancar, así que «${v}» no se le ha pasado: nace con el suyo.` };
}

/**
 * En qué carpeta nace.
 *
 * `cwd` gana sobre `project` porque es más concreto, pero solo si de verdad
 * parece una ruta: un modelo que confunde los dos campos escribe el NOMBRE del
 * proyecto en `cwd`, y abrir una terminal en una carpeta inventada es abrirla
 * en cualquier sitio. Si no cuadra, se busca por nombre antes de rendirse.
 */
export function carpetaDe(
  pedido: PedidoMcp,
  proyectos: Array<{ name: string; path: string }>,
): { cwd: string } | { error: string } {
  const cwd = (pedido.cwd ?? "").trim();
  const nombre = (pedido.project ?? "").trim();

  const esRuta = /[\\/]/.test(cwd) || /^[a-zA-Z]:/.test(cwd);
  if (cwd && esRuta) return { cwd };

  // Lo que venga suelto (en `project`, o en `cwd` mal puesto) se busca por
  // nombre, sin distinguir mayúsculas: los proyectos de la casa se escriben de
  // las dos formas según quién los nombre.
  const busca = (nombre || cwd).toLowerCase();
  if (busca) {
    const p = proyectos.find((x) => x.name.toLowerCase() === busca);
    if (p) return { cwd: p.path };
    return {
      error: `No hay ningún proyecto que se llame «${nombre || cwd}». Mira get_projects, o pasa una ruta entera en cwd.`,
    };
  }
  return { error: "Falta dónde abrirla: pasa `project` o `cwd`." };
}

/** Cómo se llamará el panel en su cabecera. Corto, porque ahí compite con el
 *  resto de la cabecera; y con el proyecto delante, como el resto de la app. */
export function nombreDe(pedido: PedidoMcp, cwd: string, cli: string): string {
  const propio = (pedido.name ?? "").trim();
  const proyecto = cwd.split(/[\\/]/).filter(Boolean).pop() ?? cli;
  // El que ya dice de qué proyecto es se queda como está: salían «web · Orquio web · Titular»
  // y «costes-dic-core · Orquio · Costes» (9-dic-2026).
  // Con la «u» solo se escapan los signos de las expresiones regulares: «\-» da error, y una carpeta con guion no se podía abrir (23-dic-2026).
  const yaLoDice = propio.includes(" · ") || new RegExp(`^${proyecto.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(propio);
  if (propio) return yaLoDice ? propio.slice(0, 60) : `${proyecto} · ${propio.slice(0, 40)}`;
  return `${proyecto} · ${cli}`;
}

/**
 * Lo contrario: el título que enseña la cabecera de un panel, su nombre sin el
 * prefijo de su proyecto, que ya va al lado («demo · Hija» se ve «Hija»). Lo
 * usan la cabecera y el «de: …» de una terminal abierta por otra, que tiene que
 * decir lo mismo que se ve en la cabecera de esa otra.
 */
export function proyectoDeLaCarpeta(cwd: string): string {
  return cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;
}

export function tituloDeCabecera(name: string, cwd: string): string {
  const proyecto = proyectoDeLaCarpeta(cwd);
  return name.startsWith(`${proyecto} · `) ? name.slice(proyecto.length + 3) : name;
}

/**
 * Lo que se le cuenta al agente cuando su terminal ya está abierta.
 *
 * Importa más de lo que parece: es lo único que sabrá de lo que acaba de pasar,
 * y de aquí sale si va a esperar en balde. Dice el número, dónde cayó, si las
 * flechas existen allí y si su encargo llegó o tiene que mandarlo él.
 */
export function parteDeApertura(a: {
  paneId: number;
  cli: string;
  donde: "lienzo" | "cabina";
  conEncargo: boolean;
  flecha?: "hecha" | "sin-lienzo";
  /** `false`: quien la abre no puede usar `send_command` (su escalón, `mcp_clientes.rs`). */
  escribe?: boolean;
  /** Trabaja con un modelo gratis: no se le escribe, y eso ya lo cuenta `parteDelGratis`. */
  gratis?: boolean;
}): string {
  const escribe = a.escribe !== false;
  const lineas = [
    `Terminal ${a.paneId} abierta con «${a.cli}» en ${a.donde === "lienzo" ? "el lienzo" : "la cabina"}.`,
  ];
  if (!a.conEncargo) {
    lineas.push(
      escribe
        ? `«${a.cli}» no admite el encargo al arrancar, así que ha nacido vacía: mándaselo tú con send_command(${a.paneId}, "...") en cuanto veas por read_pane_screen que ya está lista, y pídele en él que al acabar llame a entregar.`
        : `«${a.cli}» no admite el encargo al arrancar, así que ha nacido vacía, y tú no puedes escribir en ella: tendrá que dárselo quien usa Adeorq.`,
    );
  }
  if (a.donde === "cabina") {
    lineas.push(
      "En la cabina no hay flechas: para encadenarla con otras, el humano tiene que estar en el Lienzo cuando la abras.",
    );
  }
  if (a.flecha === "hecha") lineas.push("Y le he dibujado la flecha que pediste.");
  if (a.flecha === "sin-lienzo")
    lineas.push("La flecha NO se ha dibujado: esa terminal no está en el lienzo.");
  // Siempre, y esto no sobra. Un CLI recién abierto puede pararse a preguntar
  // algo (confiar en la carpeta, permitir una lectura, elegir un número) y desde
  // fuera eso no se distingue de estar pensando: el agente se queda esperando un
  // trabajo que no ha empezado. Adeorq le quita de en medio el diálogo de la
  // carpeta antes de abrir, pero no todos, y quien abrió tiene que saber que
  // mirar la pantalla es parte de abrir.
  if (!a.gratis) lineas.push(
    escribe
      ? `Míralo con read_pane_screen(${a.paneId}) antes de darla por trabajando: si se ha parado a preguntarte algo, está esperando, no pensando, y se le contesta con send_command(${a.paneId}, "1").`
      : `Míralo con read_pane_screen(${a.paneId}) antes de darla por trabajando: si se ha parado a preguntar algo, está esperando, no pensando, y tiene que contestarle quien usa Adeorq.`,
  );
  return lineas.join(" ");
}
