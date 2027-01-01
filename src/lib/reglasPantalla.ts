// Las reglas que leen la PANTALLA de una terminal: cuándo el programa de dentro
// te está preguntando algo y cuándo pide iniciar sesión. Y, con ellas, qué
// estado tiene un panel y POR QUÉ.
//
// Vivían dentro de `TerminalPane.tsx`, entre tres mil líneas, y lo que decidía
// el estado de un panel se tiraba nada más decidirlo: cuando la detección
// fallaba («dice que me espera y no me espera») no había forma de saber qué
// regla había saltado, y averiguarlo era una tarde leyendo el componente. Ahora
// son una tabla que se lee de un vistazo y cada estado viaja con su porqué
// (`PaneStatus.porque`), que lee cualquier agente con `get_active_panes`: se le
// pregunta «¿por qué dices que esa terminal me espera?» y lo sabe contestar. Va
// en español y sin pasar por `t()` porque ese es su único lector, y el MCP
// entero habla español; si un día se enseña en la interfaz, se traduce allí.
//
// Son frágiles por naturaleza: el día que Claude Code cambie el texto de su
// pantalla de permisos, la primera regla deja de casar. Tenerlas aquí, juntas y
// con su banco (`scripts/reglas-pantalla-check.ts`), es lo que hace que ese
// arreglo sea de una línea. Las de «terminó» o «trabajando» NO están aquí: esas
// no salen de la pantalla, salen del transcript (`last_message_state`, en Rust).

import { dialogoDeClaude, type DialogoClaude } from "./dialogoClaude";
import type { WorkState } from "./pty";

// The CLI's TUI dialogs are cryptic for someone who doesn't live in a
// terminal. Detect them in the stream and surface real buttons instead:
// the number key is written back to the PTY exactly as a keypress would be.
export interface AskOption {
  n: string;
  label: string;
  // Sin marcar: el rótulo salió de la PANTALLA de la terminal (lo que dijo el
  // CLI, que habla en su propio idioma y no se toca). Marcado: lo escribió
  // Adeorq mismo (el "[y/N]" sin texto no trae opciones que leer), así que sí
  // pasa por t().
  propio?: boolean;
}

export interface Ask {
  hint: string;
  options: AskOption[];
  /** Menus footed "Enter to confirm" need the digit followed by Enter. */
  enter: boolean;
  /** El texto de la regla que saltó, para poder decir por qué. */
  regla: string;
  /** Lo que dice el aviso del móvil, si la pista habla de lo que se ve en el PC. */
  enElMovil?: string;
}

/** El diálogo de Claude Code que no casa con ninguna regla: recortado, o con las palabras
 *  de la 2.1.358. Recortado va sin opciones, que pulsar la única que se ve sería decidir
 *  sin ver las demás; el móvil sí las lee todas (`dialogoPanel.ts`). */
export const DIALOGO_DE_CLAUDE: Record<DialogoClaude["clase"], { entero: string; recortado: string; enElMovil: string }> = {
  permiso: {
    entero: "Claude te pide permiso antes de ejecutar esto. Elige:",
    recortado: "Claude te pide permiso y aquí no cabe entero: contéstalo en la terminal, o agranda el panel.",
    enElMovil: "Claude te pide permiso antes de ejecutar esto.",
  },
  pregunta: {
    entero: "El agente te pregunta: elige una opción.",
    recortado: "El agente te pregunta y aquí no cabe entero: contéstalo en la terminal, o agranda el panel.",
    enElMovil: "El agente te pregunta: elige una opción.",
  },
};

export interface ReglaDePregunta {
  /** Lo que tiene que haber en pantalla, tal cual. */
  test: string;
  /** Lo que se le explica a quien mira, encima de las opciones. */
  hint: string;
  enter?: boolean;
  /** Hasta cuántas líneas por debajo de `test` puede seguir la pregunta;
   *  sin esto, `LINEAS_VIVAS`. Las de Codex pintan un renglón por archivo o
   *  por línea de comando entre el título y las opciones, así que doce se
   *  quedaban cortas con tres archivos. */
  lineas?: number;
  /** Las opciones van ENCIMA de `test`, no debajo: hasta cuántas líneas por
   *  arriba se buscan. Es el menú que pinta su pie debajo de las opciones. */
  antes?: number;
  /** Lo que tiene que haber además por debajo de `test`. Con él, la pregunta cuenta
   *  aunque no se lean sus opciones: se avisa, y se contesta en la terminal. */
  pie?: RegExp;
}

/** El tope de las preguntas de Codex. Su menú vive abajo y se borra al
 *  contestarlo (en la historia queda «You approved…», no la pregunta), así que
 *  un tope amplio no rescata preguntas viejas. Con una línea `Destination:` por
 *  archivo, doce líneas se acababan en el tercero (revisión del 2026-10-15). */
const CODEX_LINEAS = 40;

export const PREGUNTAS: ReglaDePregunta[] = [
  {
    test: "Do you want to proceed?",
    hint: "Claude te pide permiso antes de ejecutar esto. Elige:",
  },
  {
    test: "Do you trust",
    hint: "Pregunta si confías en esta carpeta. Es tuya, así que lo normal es la 1:",
  },
  {
    test: "Resume from summary",
    hint: "Cómo retomar la sesión: el resumen gasta menos cuota que la completa.",
  },
  {
    test: "Allow tool call?",
    hint: "Antigravity te pide permiso para ejecutar una herramienta:",
  },
  {
    test: "Do you want to run",
    hint: "Antigravity te pide confirmación para ejecutar el comando:",
  },
  {
    // Codex 0.147, visto en un panel de verdad el 2026-10-13. Sus menús hacen
    // caso al número tecleado, sin Intro (medido: el 1 ejecuta, el 3 no).
    test: "Would you like to run the following command?",
    hint: "Codex te pide permiso antes de ejecutar este comando. Elige:",
    lineas: CODEX_LINEAS,
  },
  {
    // Codex al editar archivos: el mismo menú que el de los comandos (los dos
    // salen de `approval_overlay.rs`), leído en su código y en su instantánea
    // `approval_modal_patch.snap` el 2026-10-15, sin un Codex vivo (su cuota
    // estaba agotada hasta el 16).
    test: "Would you like to make the following edits?",
    hint: "Codex te pide permiso antes de editar estos archivos. Elige:",
    lineas: CODEX_LINEAS,
  },
  {
    // La pregunta de un agente de Claude Code (AskUserQuestion), medida en la
    // 2.1.322 el 2026-11-11 (`scripts/laboratorio/movil-elegir-de-verdad.mjs`):
    // cada opción con su descripción debajo, «Type something.» y, tras una raya,
    // la última, «Chat about this», que solo lleva este menú (un pie como «Enter
    // to select» lo llevan también menús que abre quien está al teclado). Las
    // opciones van ENCIMA. Sin esta regla nadie sabía que la terminal preguntaba
    // hasta releer su transcript, cada 20 s: el móvil tardaba eso en dar los
    // botones. El número elige sin Intro, también en las de casillas (ahí marca).
    // Con su punto delante, como opción numerada: suelta, la frase puede salir
    // en un mensaje de un agente encima de una lista suya, y eso ya parecía una
    // pregunta (y el móvil no dejaba escribirle).
    test: ". Chat about this",
    hint: "El agente te pregunta: elige una opción.",
    antes: 30,
  },
  {
    // Y su repaso, tras la última de varias preguntas: «Submit answers» con su 1.
    test: "Ready to submit your answers?",
    hint: "El agente te pregunta: elige una opción.",
  },
  {
    // Copilot cuando su agente pregunta (y cuando pregunta un MCP: «GitHub needs
    // information.»). Leído en el código de la 1.0.105 a la 1.0.127: título, mensaje,
    // las opciones sin número y el pie «↑/↓ select · enter accept». Sin esto, una
    // terminal estuvo 47 minutos parada en él sin que nadie lo supiera (15-dic-2026).
    test: " needs information.",
    hint: "Copilot te pregunta: contesta en la terminal, con las flechas e Intro.",
    lineas: CODEX_LINEAS,
    pie: /\benter (accept|select|submit|confirm)\b/i,
  },
  {
    // Su permiso para salir de la carpeta. El de los comandos dice «Do you want to run
    // this command?», que ya casa con la regla de arriba.
    test: "Do you want to allow this?",
    hint: "Copilot te pide permiso. Elige:",
  },
  {
    // Generic numbered menus (first-run prompts, /model, etc.). Kept LAST so
    // the specific hints above win when both match.
    test: "Enter to confirm",
    hint: "La terminal te pregunta algo: elige una opción (Esc en el teclado cancela).",
    enter: true,
  },
];

/** Lo que escribe un CLI cuando se ha quedado sin sesión, y cuando la recupera. */
export const PIDE_LOGIN = ["Re-authenticate to continue", "OAuth access token has expired"];
export const LOGIN_HECHO = "Login successful";

/** Hasta cuántas líneas por encima del final puede estar la pregunta. Más
    arriba es historia: una pregunta ya contestada que sigue en pantalla. */
const LINEAS_VIVAS = 12;

const CAJA_VACIA_DEBAJO = /\n\s*─{8,}[^\n]*\n[❯>][^\S\n]*(?:Try "[^\n]*)?\n\s*─{8,}/;

// Parses the VISIBLE screen text (from xterm's buffer): if the dialog shows
// on screen the bar arms; the moment the CLI erases it, the bar drops. No
// stream heuristics: the screen is the single source of truth.
export function parseAsk(screen: string, reglas: ReglaDePregunta[] = PREGUNTAS): Ask | null {
  const dialogo = dialogoDeClaude(screen.split("\n"));
  if (dialogo?.recortado) {
    const d = DIALOGO_DE_CLAUDE[dialogo.clase];
    return { hint: d.recortado, options: [], enter: false, regla: "el diálogo de Claude Code, recortado", enElMovil: d.enElMovil };
  }
  for (const t of reglas) {
    const i = screen.lastIndexOf(t.test);
    if (i < 0) continue;
    const seg = screen.slice(i);
    // Ignore historical output where the trigger test occurred too many lines ago:
    if (seg.split("\n").length > (t.lineas ?? LINEAS_VIVAS)) continue;

    let opts: AskOption[] = [];
    // \s{1,2} (not 0): "Opus 4.7" must never parse as option 4.
    const re = /(?:❯\s*)?([1-9])\.\s{1,2}([^\n\r]{2,70})/g;
    const rotulo = (s: string) => s.split("│")[0].replace(/[─│┃└┘┌┐]+/g, " ").trim();
    if (t.antes) {
      // Encima del pie, renglón a renglón: se queda la ÚLTIMA tanda que empieza
      // en el 1, que más arriba puede haber una lista numerada de un mensaje.
      const arriba = screen.slice(0, i).split("\n").slice(-t.antes);
      for (const linea of arriba) {
        const m = /^\s*(?:[❯›>]\s*)?([1-9])\.\s{1,2}(\S.{1,69})$/.exec(linea.trimEnd());
        if (!m) continue;
        if (m[1] === "1") opts = [];
        if (Number(m[1]) === opts.length + 1 && rotulo(m[2])) opts.push({ n: m[1], label: rotulo(m[2]) });
      }
    } else {
      let m: RegExpExecArray | null;
      while ((m = re.exec(seg))) {
        const n = m[1];
        const label = rotulo(m[2]);
        if (label && !opts.some((o) => o.n === n)) opts.push({ n, label });
      }
    }
    if (opts.length < 2 && /\[[yY]\/[nN]\]|\([yY]\/[nN]\)/i.test(seg)) {
      opts.push({ n: "y", label: "Permitir (y)", propio: true });
      opts.push({ n: "n", label: "Denegar (n)", propio: true });
    }
    // Debajo está la caja de Claude Code, vacía: esto es un mensaje que cita un menú, no uno
    // abierto, que la tapa (12-dic-2026, «se paró a preguntar» de una que trabajaba).
    if (CAJA_VACIA_DEBAJO.test(seg)) continue;
    if (t.pie && !t.pie.test(seg)) continue;
    if (opts.length >= 2 || t.pie) {
      return { hint: t.hint, options: opts.slice(0, 4), enter: t.enter ?? false, regla: t.test };
    }
  }
  if (!dialogo) return null;
  return {
    hint: DIALOGO_DE_CLAUDE[dialogo.clase].entero, enter: false, regla: "el diálogo de Claude Code",
    options: dialogo.opciones.slice(0, 4).map((o) => ({ n: String(o.n), label: o.texto.replace(/^\[[ ✔]\]\s*/, "").slice(0, 70) })),
  };
}

/**
 * Las últimas filas con algo de lo que se VE, sin fiarse del cursor.
 *
 * El panel leía las quince filas de encima del cursor, que con Claude Code es
 * donde está la pregunta: su cursor vive abajo, en la caja. Codex lo deja
 * aparcado arriba mientras pregunta, así que de su pantalla se leía la primera
 * fila y nada más, y nunca salían los botones (medido el 2026-10-13 con un
 * Codex 0.147 de verdad: «Do you trust the contents of this directory?» en
 * pantalla y la barra vacía). Esto es lo que se mira cuando por el cursor no
 * se ha visto ninguna pregunta.
 */
export function pieDePantalla(fila: (y: number) => string, filas: number, cuantas = CODEX_LINEAS): string {
  let ultima = filas - 1;
  while (ultima > 0 && !fila(ultima).trim()) ultima--;
  const fuera: string[] = [];
  for (let y = Math.max(0, ultima - cuantas + 1); y <= ultima; y++) fuera.push(fila(y));
  return fuera.join("\n");
}

/** Lo que pregunta un panel: lo de encima del cursor (`screen`) o, si no, su pie. Recortado
 *  manda el pie: por el cursor puede casar con las dos opciones que se ven de cuatro, y de una
 *  pregunta larga que sí cabe solo llega el final. */
export function preguntaDelPanel(screen: string, pie: string): Ask | null {
  const abajo = parseAsk(pie);
  const arriba = abajo?.enElMovil ? null : parseAsk(screen);
  return arriba && !arriba.enElMovil ? arriba : abajo;
}

/** Qué le pasa a la sesión según lo que acaba de salir por la terminal:
 *  `true` pide iniciar sesión, `false` ya la tiene, `null` no dice nada. */
export function loginSegun(datos: string): boolean | null {
  if (PIDE_LOGIN.some((p) => datos.includes(p))) return true;
  if (datos.includes(LOGIN_HECHO)) return false;
  return null;
}

/** De dónde sale cada estado que dice el transcript, en palabras. */
const DEL_TRANSCRIPT: Record<Exclude<WorkState, "">, string> = {
  pregunta: "su último mensaje es una pregunta con opciones (AskUserQuestion)",
  ofrece: "su último mensaje acaba en una pregunta",
  lista: "su último mensaje es texto y no acaba en pregunta",
  a_medias: "lo último es una herramienta o su resultado, o sea que sigue trabajando",
  tuya: "lo último es un mensaje tuyo sin contestar: puede estar empezando a trabajar o haberse quedado parada, y ante la duda no se avisa",
};

/**
 * El estado de un panel y por qué. El orden importa y es una decisión:
 *   1. Si el proceso murió, murió.
 *   2. Si hay un menú en pantalla o pide login, te espera A TI. Va ANTES del
 *      transcript porque el menú es de ahora mismo y el transcript es de hace un
 *      momento.
 *   3. Si no, manda el transcript, que es quien sabe distinguir una pregunta en
 *      prosa («ofrece») de un trabajo entregado («lista»). La campana del
 *      terminal no las distingue: suena igual en las dos.
 *   4. Si nada de eso se puede leer, se queda en «» = desconocido, que no
 *      avisa de nada y que la reja del Capataz no toca.
 */
export function estadoDelPanel(m: {
  exited: boolean;
  ask: Ask | null;
  needsLogin: boolean;
  transcript: WorkState | undefined;
}): { state: WorkState; porque: string } {
  if (m.exited) return { state: "", porque: "el proceso de la terminal terminó" };
  if (m.ask) return { state: "pregunta", porque: `hay un menú en pantalla: casa la regla «${m.ask.regla}»` };
  if (m.needsLogin) return { state: "pregunta", porque: `la terminal pide iniciar sesión («${PIDE_LOGIN.join("» o «")}»)` };
  const state = m.transcript ?? "";
  if (state === "") return { state, porque: "ni la pantalla ni el transcript dicen nada (una terminal sin agente, o recién abierta)" };
  return { state, porque: `lo dice el transcript: ${DEL_TRANSCRIPT[state]}` };
}
