// Las reglas que leen la pantalla de una terminal, y el estado de un panel con
// su porqué (`lib/reglasPantalla.ts`).
//
// Las pantallas de abajo imitan lo que pintan los CLI. Si un día Claude Code
// cambia el texto de su pantalla de permisos, el arreglo es cambiar la regla Y
// la pantalla de aquí, las dos a la vez: este banco no caza ese cambio (no ve
// al CLI de verdad), lo que fija es que las reglas sigan leyendo lo que leen.
//
//   pnpm bancos reglas-pantalla

import { estadoDelPanel, loginSegun, parseAsk, pieDePantalla, PREGUNTAS } from "../src/lib/reglasPantalla";
import { makeT } from "../src/lib/i18n";

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${detalle ? ` — ${detalle}` : ""}`);
}
const es = (nombre: string, obtenido: unknown, esperado: unknown) =>
  ok(nombre, JSON.stringify(obtenido) === JSON.stringify(esperado), `sale ${JSON.stringify(obtenido)}, se esperaba ${JSON.stringify(esperado)}`);

// --- las preguntas ------------------------------------------------------------------
const permiso = [
  "│ Bash command                                   │",
  "│   rm -rf dist                                  │",
  "│ Do you want to proceed?                        │",
  "│ ❯ 1. Yes                                       │",
  "│   2. Yes, and don't ask again for rm commands  │",
  "│   3. No, and tell Claude what to do differently │",
  "╰────────────────────────────────────────────────╯",
].join("\n");
const p = parseAsk(permiso);
es("el permiso de Claude: sus tres opciones", p?.options.map((o) => `${o.n}:${o.label}`), [
  "1:Yes",
  "2:Yes, and don't ask again for rm commands",
  "3:No, and tell Claude what to do differently",
]);
es("y dice qué regla saltó", p?.regla, "Do you want to proceed?");
es("sin Enter: basta el número", p?.enter, false);

// Copilot, como la pintó el 15-dic-2026 la terminal que estuvo 47 minutos parada.
const copilot = ["─".repeat(40), " Copilot needs information.", " ¿Qué importe pongo en la ronda?", "", " ❯ 150.000 €", "   300.000 €", "   Otro", "", " ↑/↓ select · enter accept · esc cancel", "─".repeat(40)];
es("la pregunta de Copilot cuenta aunque no numere sus opciones", [parseAsk(copilot.join("\n"))?.regla, parseAsk(copilot.join("\n"))?.options], [" needs information.", []]);
es("y su estado es «pregunta»", estadoDelPanel({ exited: false, ask: parseAsk(copilot.join("\n")), needsLogin: false, transcript: undefined }).state, "pregunta");
es("un mensaje que la cita, sin su pie, no es una pregunta", parseAsk("● Se quedó en «Copilot needs information.» un rato\n\n❯"), null);
es("su permiso de carpetas, con sus opciones", parseAsk(["Allow path access", "Do you want to allow this?", "❯ 1. Yes", "  2. No (Esc)"].join("\n"))?.options.length, 2);

// 12-dic-2026: un mensaje que cita un permiso, con la caja vacía debajo, no es un menú.
const citado = ["● Salió «Do you want to proceed?» con", "  1. Yes", "  2. No", "", "─".repeat(40), "❯", "─".repeat(40), "  ⏵⏵ auto mode on"];
es("un menú citado con la caja vacía debajo no es una pregunta", parseAsk(citado.join("\n")), null);
es("con algo escrito en la caja, el diálogo sí sigue abierto", parseAsk(citado.map((l) => (l === "❯" ? "❯ 111" : l)).join("\n"))?.options.length, 2);

const generico = ["Select model", "Enter to confirm · Esc to exit", "❯ 1. Opus 4.7", "  2. Sonnet 5"].join("\n");
const g = parseAsk(generico);
es("un menú con «Enter to confirm» encima de sus opciones pide número y Enter", [g?.enter, g?.regla, g?.options.length], [true, "Enter to confirm", 2]);
ok("«Opus 4.7» no se lee como la opción 4", !g?.options.some((o) => o.n === "4"));
// OJO, y es lo que hace hoy, no lo que debería: las opciones se buscan de la
// regla HACIA ABAJO. Con el pie «Enter to confirm» DEBAJO de las opciones no se
// lee ninguna. Está fijado aquí para que cambiarlo sea una decisión con una
// pantalla de verdad delante, no un efecto de mover código (2026-10-10).
const conPieAbajo = ["Select model", "❯ 1. Opus 4.7", "  2. Sonnet 5", "  3. Haiku 4.5", "Enter to confirm · Esc to exit"].join("\n");
es("con el pie debajo de las opciones, hoy no lee nada", parseAsk(conPieAbajo), null);

// El menú `/model` DE VERDAD, leído con read_pane_screen de un Claude Code
// 2.1.300 en Adeorq el 2026-10-15. Su pie no dice «Enter to confirm» y va
// debajo, así que no es una pregunta: ni botones ni «te pregunta». Y así tiene
// que ser: ese menú lo abre quien está al teclado, no es el agente parado
// esperando, y marcarlo como pregunta haría que el conserje y el enjambre se
// saltaran esa sesión creyendo que le pregunta algo a Munir.
const menuModelo = [
  "❯ /model",
  "",
  "────────────────────────────────────────────────────────────────────────────",
  "  Select model",
  "  Switch between Claude models. Your pick becomes the default for new",
  "  sessions. For other/previous model names, specify with --model.",
  "",
  "    1.  Default (recommended)  Opus 5.5 · Best for everyday, complex tasks",
  "  ❯ 2.  Opus 5.5 ✔             For complex work and everyday tasks",
  "    3.  Fable 5.1              For your toughest challenges",
  "    4.  Sonnet 5.5             Most efficient for simpler tasks",
  "    5.  Haiku 5.5              Fastest for quick answers",
  "    6.  Haiku 4.5              Fastest for quick answers",
  "    7.  Sonnet 5               Efficient for routine tasks",
  "    8.  Opus 5                 Best for everyday, complex tasks",
  "    9.  Fable 5                Most capable for your hardest and",
  "                               longest-running tasks",
  "  ↓ 10. Opus 4.8               Best for everyday, complex tasks",
  "     … +3 models",
  "",
  "  ◉ xHigh effort ←/→ to adjust",
  "",
  "  Enter to set as default · s to use this session only · Esc to cancel",
].join("\n");
es("el menú /model de verdad no es una pregunta: sin botones", parseAsk(menuModelo), null);

const sino = "Allow tool call? [y/N]";
es("un sí o no sin opciones escritas", parseAsk(sino)?.options.map((o) => [o.n, o.propio]), [["y", true], ["n", true]]);

const vieja = `${permiso}\n${Array.from({ length: 14 }, (_, i) => `línea ${i}`).join("\n")}`;
es("una pregunta que quedó doce líneas arriba ya es historia", parseAsk(vieja), null);
es("una pantalla sin pregunta, nada", parseAsk("> escribiendo código…\n  esc to interrupt"), null);
es("un texto que casa pero sin dos opciones, nada", parseAsk("Do you want to proceed?\n  1. Yes"), null);
ok(
  "la regla genérica va la última, para que ganen las que explican más",
  PREGUNTAS[PREGUNTAS.length - 1].test === "Enter to confirm",
);
es(
  "con las dos en pantalla gana la específica",
  parseAsk(`${permiso}\nEnter to confirm`)?.regla,
  "Do you want to proceed?",
);
es("con otra tabla de reglas, lee con esa", parseAsk("¿Sigo?\n 1. Sí\n 2. No", [{ test: "¿Sigo?", hint: "x" }])?.regla, "¿Sigo?");

// La pregunta de un agente (AskUserQuestion), copiada de un Claude Code 2.1.322
// de verdad el 2026-11-11 (`scripts/laboratorio/movil-elegir-de-verdad.mjs`).
// Sin regla, la terminal no «preguntaba» hasta releer su transcript (20 s), y el
// móvil tardaba eso en dar los botones. Encima, una lista de un mensaje de antes.
const delAgente = [
  "● Te dejo dos cosas de antes:",
  "  1. Algo de antes",
  "  2. Otra cosa de antes",
  "",
  "❯ lab-varias",
  "───────────────────────────────────────────────────────────────────────────────",
  "←  ☐ Día  ☐ Partes  ☐ Hora  ✔ Submit  →",
  "",
  "¿Qué día lo publicamos?",
  "",
  "❯ 1. Lunes",
  "     Antes de clase",
  "  2. Martes",
  "     Por la tarde",
  "  3. Miércoles",
  "     Con calma",
  "  4. Type something.",
  "───────────────────────────────────────────────────────────────────────────────",
  "  5. Chat about this",
  "",
  "Enter to select · Tab/Arrow keys to navigate · Esc to cancel",
].join("\n");
const pa = parseAsk(delAgente);
es("la pregunta de un agente: sus opciones van ENCIMA, y no se cogen las de un mensaje de antes", pa?.options.map((o) => `${o.n}:${o.label}`), [
  "1:Lunes",
  "2:Martes",
  "3:Miércoles",
  "4:Type something.",
]);
es("la nombra su regla, y el número elige sin Intro", [pa?.regla, pa?.enter], [". Chat about this", false]);
const deUnMensaje = [
  "Te dejo dos caminos:",
  "",
  "1. Publicar la 245 y mandar la 251 detrás",
  "2. Cancelar y reenviar con la 251",
  "",
  "Si dudas, dale a «Chat about this» y lo hablamos.",
  "",
  "───────────────────────────────────────────────────────────────────────────────",
  "❯ ",
  "───────────────────────────────────────────────────────────────────────────────",
].join("\n");
es("la frase suelta en un mensaje, encima de una lista suya, no es una pregunta", parseAsk(deUnMensaje), null);
const deCasillas = [
  "¿Qué partes enseñamos en el vídeo?",
  "",
  "❯ 1. [✔] Cabina",
  "         Las terminales",
  "  2. [ ] Lienzo",
  "         Todo junto",
  "  3. [✔] Memoria",
  "         Lo que recuerda",
  "  4. [ ] Chat",
  "         Hablar con Adeo",
  "  5. [ ] Type something",
  "     Next",
  "───────────────────────────────────────────────────────────────────────────────",
  "  6. Chat about this",
  "",
  "Enter to select · Tab/Arrow keys to navigate · Esc to cancel",
].join("\n");
es("la de casillas, con cada casilla como está", parseAsk(deCasillas)?.options.map((o) => o.label), ["[✔] Cabina", "[ ] Lienzo", "[✔] Memoria", "[ ] Chat"]);
const repaso = [
  "←  ☒ Día  ☒ Partes  ☒ Hora  ✔ Submit  →",
  "",
  "Review your answers",
  "",
  " ● ¿Qué día lo publicamos?",
  "   → Martes",
  "",
  "Ready to submit your answers?",
  "",
  "❯ 1. Submit answers",
  "  2. Cancel",
].join("\n");
es("y su repaso, con «Submit answers» en el 1", parseAsk(repaso)?.options.map((o) => `${o.n}:${o.label}`), ["1:Submit answers", "2:Cancel"]);
const contestada = ["❯ lab-una", "", "● User answered Claude's questions:", "  ⎿  · ¿Qué color le ponemos al botón de enviar? → Verde", "", "● Recibido."].join("\n");
es("contestada, ya no es una pregunta", parseAsk(contestada), null);

// --- el login -----------------------------------------------------------------------
es("pide iniciar sesión", loginSegun("…OAuth access token has expired…"), true);
es("ya la tiene", loginSegun("Login successful. Welcome back"), false);
es("no dice nada", loginSegun("compilando"), null);
es("si dice las dos cosas, manda la que pide", loginSegun("Login successful\nRe-authenticate to continue"), true);

// --- el estado y su porqué ------------------------------------------------------------
const base = { exited: false, ask: null, needsLogin: false, transcript: "a_medias" as const };
es("muerto, aunque el transcript diga que trabaja", estadoDelPanel({ ...base, exited: true }).state, "");
const conMenu = estadoDelPanel({ ...base, ask: p });
es("un menú en pantalla manda sobre el transcript", conMenu.state, "pregunta");
ok("y el porqué nombra la regla", conMenu.porque.includes("«Do you want to proceed?»"), conMenu.porque);
const sinSesion = estadoDelPanel({ ...base, needsLogin: true });
ok("pedir login también es esperarte", sinSesion.state === "pregunta" && sinSesion.porque.includes("iniciar sesión"));
const delTranscript = estadoDelPanel({ ...base, transcript: "ofrece" });
ok("sin nada en pantalla, lo que diga el transcript", delTranscript.state === "ofrece" && delTranscript.porque.startsWith("lo dice el transcript"));
const nada = estadoDelPanel({ ...base, transcript: undefined });
ok("y sin transcript, desconocido y dicho así", nada.state === "" && nada.porque.startsWith("ni la pantalla ni el transcript"), nada.porque);
ok(
  "ningún estado se queda sin porqué",
  (["pregunta", "ofrece", "lista", "a_medias", "tuya", ""] as const).every((s) => estadoDelPanel({ ...base, transcript: s }).porque.length > 20),
);

// La respuesta terminada que en el móvil salió como pregunta (2026-12-18, con
// «Qué falta» y tres botones). Aquí nunca lo fue: sin el texto de un diálogo no
// hay botones ni aviso «espera tu OK», y la terminal dice lo que es, que su
// último mensaje acaba en una pregunta. Lo del móvil, en `movil-menu-check.mjs`.
const conUnaLista = [
  "  Qué falta",
  "  1. El folleto de la tienda de bicis, con tus colores.",
  "  2. El dibujo de los cascos: una terminal prepara uno de muestra.",
  "  3. El resto está apuntado sin empezar.",
  "",
  "  ¿Te cambio el pedido así?",
  "",
  "✻ Cogitated for 5m 19s · done 12:48",
  "",
  "──────────────────────────────────────────",
  "❯ ",
  "──────────────────────────────────────────",
].join("\n");
es("una lista en una respuesta terminada no da botones ni aviso en el PC", parseAsk(conUnaLista), null);
es("y la terminal te espera por lo que es, una pregunta en prosa", estadoDelPanel({ exited: false, ask: parseAsk(conUnaLista), needsLogin: false, transcript: "ofrece" }).state, "ofrece");
// --- Codex: la pregunta está en pantalla y el cursor, arriba --------------------------
// Las dos pantallas son las de un Codex 0.147 de verdad dentro de un panel
// (2026-10-13). Con el cursor aparcado en la primera fila, de las quince filas
// «de encima del cursor» solo se leía esa: la barra de botones no salía nunca.
const codexPermiso = [
  "• Running node C:\\proyectos\\tienda\\hecho.js",
  "",
  "  Would you like to run the following command?",
  "",
  "  Environment: local",
  "",
  "  $ node C:\\proyectos\\tienda\\hecho.js",
  "",
  "› 1. Yes, proceed (y)",
  '  2. Yes, and don\'t ask again for commands that start with `node "C:\\\\proyectos\\\\tienda\\',
  '     \\\\hecho.js"` (p)',
  "  3. No, and tell Codex what to do differently (esc)",
  "",
  "  Press enter to confirm or esc to cancel",
];
const codexConfianza = [
  "> You are in C:\\proyectos\\tienda",
  "",
  "  Do you trust the contents of this directory? Working with untrusted contents comes with higher risk of",
  "  prompt injection. Trusting the directory allows project-local config, hooks, and exec policies to load.",
  "",
  "› 1. Yes, continue",
  "  2. No, quit",
  "",
  "  Press enter to continue",
];
/** Una pantalla de `filas` filas con esas líneas arriba, como la deja Codex. */
const pie = (lineas: string[], filas = 30) => pieDePantalla((y) => lineas[y] ?? "", filas);
const delCursor = (lineas: string[]) => lineas.slice(0, 1).join("\n");
ok("Codex pide permiso: por el cursor no se ve nada", parseAsk(delCursor(codexPermiso)) === null);
const pc = parseAsk(pie(codexPermiso));
es("Codex pide permiso: por el pie de la pantalla salen sus tres opciones", pc?.options.map((o) => o.n), ["1", "2", "3"]);
ok("y son las suyas, tecleadas sin Intro", pc?.options[0].label === "Yes, proceed (y)" && pc.options[2].label.startsWith("No, and tell Codex") && pc.enter === false && pc.regla.startsWith("Would you like to run"));
// Codex al editar: la instantánea `approval_modal_patch.snap` de su propio
// repositorio (codex-rs/tui), leída el 2026-10-15. No es un panel de verdad: la
// cuota de Codex estaba agotada. Va con la ruta de un Windows, como la vería aquí.
const codexEdita = [
  "",
  "  Would you like to make the following edits?",
  "",
  "  Description: The model wants to apply changes",
  "  Destination: C:\\proyectos\\tienda\\README.md",
  "",
  "",
  "› 1. Yes, proceed (y)",
  "  2. Yes, and don't ask again for these files (a)",
  "  3. No, and tell Codex what to do differently (esc)",
  "",
  "  Press enter to confirm or esc to cancel",
];
// Con varios archivos pinta un `Destination:` por cada uno (su
// `apply_patch_header.rs`), y con varios agentes un `Thread:` encima. Con tres
// archivos la pregunta pasaba de doce líneas y se perdía, y un reparto del
// enjambre le habría dado Intro a «Yes, proceed» (revisión del 2026-10-15).
const codexEditaVarios = (n: number, hilo = false) => [
  "",
  "  Would you like to make the following edits?",
  "",
  ...(hilo ? ["  Thread: worker-2"] : []),
  "  Description: The model wants to apply changes",
  ...Array.from({ length: n }, (_, i) => `  Destination: C:\\proyectos\\tienda\\src\\pieza-${i + 1}.ts`),
  "",
  "",
  "› 1. Yes, proceed (y)",
  "  2. Yes, and don't ask again for these files (a)",
  "  3. No, and tell Codex what to do differently (esc)",
  "",
  "  Press enter to confirm or esc to cancel",
];
for (const [n, hilo] of [[3, false], [6, true], [12, true]] as const) {
  es(`Codex pide editar ${n} archivos${hilo ? " con su Thread" : ""}: salen sus tres opciones`, parseAsk(pie(codexEditaVarios(n, hilo)))?.options.map((o) => o.n), ["1", "2", "3"]);
}
const ce = parseAsk(pie(codexEdita));
es("Codex pide editar: sus tres opciones", ce?.options.map((o) => o.label), ["Yes, proceed (y)", "Yes, and don't ask again for these files (a)", "No, and tell Codex what to do differently (esc)"]);
ok("con su propia pista y sin Intro", ce?.regla === "Would you like to make the following edits?" && ce.hint.includes("editar") && ce.enter === false);
const cc = parseAsk(pie(codexConfianza));
es("Codex pregunta si confías en la carpeta: sus dos opciones", cc?.options.map((o) => `${o.n} ${o.label}`), ["1 Yes, continue", "2 No, quit"]);
ok("una pantalla vacía no tiene pie que leer", pie([]) === "" && parseAsk(pie([])) === null);
es("el pie son las últimas filas con algo, no las últimas de la pantalla", pieDePantalla((y) => ["a", "b", "c", "", ""][y] ?? "", 5, 2), "b\nc");

// Las pistas se pintan con `t(ask.hint)`, que el comprobador de traducciones no
// puede seguir: una sin su inglés salía en español con la app en inglés (le pasó
// a la de los comandos de Codex hasta el 2026-10-15).
const enIngles = makeT("en");
for (const r of PREGUNTAS) ok(`la pista de «${r.test}» tiene su inglés`, enIngles(r.hint) !== r.hint);

console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
process.exit(fallos ? 1 : 0);
