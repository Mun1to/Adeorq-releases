// La tarjeta «Te pregunta» del móvil sale con una pregunta de verdad, y solo con eso.
//
//     node scripts/movil-menu-check.mjs      (va en `pnpm comprobar`)
//
// Nació el 2026-12-18. Munir, desde el móvil y con su captura: «no lo puedo
// cerrar». La tarjeta decía «Qué falta» y daba tres botones: era una lista
// numerada en mitad de una respuesta ya terminada, que acababa después con una
// pregunta de sí o no. `menuDe` daba por pregunta cualquier lista numerada si
// el mensaje acababa en «?». Y un toque mandaba «1. El folleto…» al agente.
//
// Lo que mira, con las funciones de la página tal cual (se sacan de
// `movil.html`, que va dentro del binario y no puede importar nada):
//
//  1. Una respuesta terminada con una lista no da tarjeta.
//  2. Los diálogos de los programas siguen saliendo: permisos, AskUserQuestion,
//     sus casillas y su repaso, Codex. Las pantallas son las de paneles de
//     verdad que ya estaban en `reglas-pantalla-check.ts`, `elegir-menu-check.ts`
//     y el doble del móvil.
//  3. La pregunta con opciones escrita en un mensaje («1. … 2. … ¿Cuál
//     prefieres?») también, que es como preguntan cuando él está en el móvil.
//  4. Cerrarla con la X dura lo que dura ESA pregunta.
//
// Lo que se toca y se ve lo prueba el navegador:
// `scripts/laboratorio/movil-tarjeta-cerrar.js`.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pagina = fs.readFileSync(process.env.PAGINA || path.join(RAIZ, "src-tauri", "src", "movil.html"), "utf8").replace(/\r\n/g, "\n");

let fallos = 0;
const ok = (nombre, cond, visto) => {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${!cond && visto !== undefined ? `\n        visto: ${JSON.stringify(visto)}` : ""}`);
};

/** Un trozo de la página, de `desde` al primer cierre en la columna 0 tras `hasta`. */
function trozo(desde, hasta) {
  const ini = pagina.indexOf(desde);
  const fin = pagina.indexOf("\n}\n", pagina.indexOf(hasta, ini));
  if (ini < 0 || fin < 0) throw new Error(`no encuentro «${desde}» … «${hasta}» en movil.html`);
  return pagina.slice(ini, fin + 3);
}

// Un `localStorage` de mentira: el cierre se guarda ahí para aguantar que
// Chrome descargue la pestaña. Abrir otra página es volver a evaluar el trozo.
const guardado = new Map();
const localStorage = {
  getItem: (k) => guardado.get(k) ?? null,
  setItem: (k, v) => void guardado.set(k, String(v)),
  removeItem: (k) => void guardado.delete(k),
};
const codigo = `
  ${pagina.includes("const loDeEncima =") ? pagina.slice(pagina.indexOf("const loDeEncima ="), pagina.indexOf("\n", pagina.indexOf("const loDeEncima ="))) : ""}
  ${trozo(pagina.includes("function loUltimoQuePregunta(") ? "function loUltimoQuePregunta(" : "const GIRO =", "function ahoraDe(")}
  ${trozo("const RAYA_LLENA =", "function menuDe(")}
  ${pagina.includes("const CERRADAS =") ? trozo("const CERRADAS =", "function cerradaDe(") : "const cerrarPregunta = null, cerradaDe = null, sigueCerrada = null;"}
  return { menuDe, ahoraDe, cerrarPregunta, cerradaDe, sigueCerrada };
`;
const TONO = { pregunta: "pregunta", ofrece: "pregunta", a_medias: "trabajando", lista: "termino" };
const abrir = () => new Function("tr", "estadoTerminal", "localStorage", codigo)((x) => x, (t) => ["te espera", TONO[t.estado] ?? "cerrada"], localStorage);
const { menuDe, ahoraDe, cerrarPregunta, cerradaDe, sigueCerrada } = abrir();

const RAYA = "─".repeat(78);
const CAJA = [RAYA, "❯ ", RAYA, "  ⏵⏵ auto mode on (shift+tab to cycle)"];
const FIN = ["", "✻ Cogitated for 5m 19s · done 12:48", "", ...CAJA];
const textos = (m) => m?.opciones.map((o) => o.texto);

// ── 1. Una respuesta terminada no es una pregunta ──────────────────────────
// La forma exacta de la captura: dos listas con su título, un párrafo, y una
// pregunta de sí o no al final. La caja lleva la sugerencia en gris de Claude. Las
// frases son inventadas: este archivo sale en el código público.
const CAPTURA = [
  "● Cuando puedas", "  1. Pon los precios en el cartel, ya escrito en tu carpeta.", "",
  "  Qué falta",
  "  1. El folleto de la tienda de bicis, con tus colores: lo hago en cuanto vea el",
  "     tuyo.",
  "  2. El dibujo de los cascos: una terminal prepara uno de muestra.",
  "  3. El resto está apuntado sin empezar: los candados, el plano y la luz de los",
  "     escaparates.", "",
  "  Hoy ya te he quitado los timbres del pedido.", "",
  "  ¿Te cambio el pedido así: las ruedas antes del verano, y los sillines después de",
  "  agosto?",
];
const sugerencia = [RAYA, "❯ si, cambiame el pedido así", RAYA, "  ⏵⏵ auto mode on (shift+tab to cycle)"];
ok("la captura: «Qué falta» y sus tres puntos no son una pregunta", menuDe([...CAPTURA, "", "✻ Cogitated for 5m 19s · done 12:48", "", ...sugerencia]) === null, menuDe([...CAPTURA, ...FIN]));
ok("y el chat dice que es tu turno, sin botones", ahoraDe({ estado: "ofrece", filas: [...CAPTURA, ...FIN] }).tipo === "espera", ahoraDe({ estado: "ofrece", filas: [...CAPTURA, ...FIN] }));
const nada = (nombre, filas) => ok(nombre, menuDe(filas) === null, menuDe(filas));
nada("la lista pegada a una pregunta de sí o no tampoco", ["● Qué falta", "  1. El folleto.", "  2. El dibujo de los cascos.", "", "  ¿Sigo con las dos?", ...FIN]);
nada("ni con la caja vacía y sin el resumen del turno", ["● Pasos:", "  1. Parar el servidor", "  2. Borrar la caché", "", "  ¿Lo hago ya?", "", ...CAJA]);
nada("en inglés, igual", ["● What's left", "  1. The shop leaflet.", "  2. The helmet drawing.", "", "  Shall I change the order?", ...FIN]);
nada("una pregunta de elegir que va de otra cosa, lejos de la lista", [
  "● Qué falta", "  1. El folleto.", "  2. El dibujo de los cascos.", "", "  Lo demás está cerrado.", "", "  Y otra cosa, de la portada.", "",
  "  ¿Cuál de las dos fotos te gusta más?", ...FIN,
]);
nada("«¿Cuál es el siguiente paso?» no pide elegir entre lo hecho", ["● Hecho:", "  1. La tarjeta", "  2. La X", "", "  ¿Cuál es el siguiente paso?", ...FIN]);
nada("ni «¿cuál es el problema?»", ["● Pasa una de estas:", "  1. La red", "  2. El disco", "", "  ¿Cuál es el problema que ves tú?", ...FIN]);
ok("«¿Qué falta?» con su lista al final no deja a la terminal esperándote", ahoraDe({ estado: "lista", filas: ["● ¿Qué falta?", "  1. El folleto.", "  2. Los cascos.", ...FIN] }).tipo === "termino");
nada("ni un «¿qué ha cambiado?» encima de una lista que acaba en otra pregunta", ["● ¿Qué ha cambiado?", "  1. La tarjeta", "  2. La X", "     ¿la publico?", ...FIN]);
nada("«¿cuál?» en medio y la lista sin nada que elegir al final", ["● 1. Uno", "  2. Dos", "", "  Ya sabes cuál prefiero.", "", "  ¿Sigo?", ...FIN]);
// Su propio mensaje también sale con «❯» delante: si era una lista, parecía el
// cursor de un menú, y el botón mandaba la tecla «1» a una caja vacía.
nada("tu mensaje con una lista, ya contestado, no es un menú", ["❯ 1. Arregla la tarjeta", "  2. Ponle una X", "", "● Hecho lo primero.", "", "  ¿Sigo con la X?", ...FIN]);
nada("en Codex, tampoco", ["› 1. Arregla la tarjeta", "  2. Ponle una X", "", "• Hecho lo primero. ¿Sigo con la X?", "", "› Ask Codex to do anything", "", "  gpt-5.6 default · ? for shortcuts"]);

// ── 2. Los diálogos de los programas, como siempre ─────────────────────────
const ABAJO = " Esc to cancel · Tab to amend";
const sale = (nombre, filas, opciones, extra = () => true) => {
  const m = menuDe(filas);
  ok(nombre, JSON.stringify(textos(m)) === JSON.stringify(opciones) && !m.prosa && extra(m), m);
};
sale("un permiso de Claude Code", [RAYA, " Bash command", "╌".repeat(78), " touch prueba.txt", "╌".repeat(78), " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", ABAJO], ["Yes", "No"], (m) => m.pregunta === "Do you want to proceed?" && m.comando === "touch prueba.txt");
sale("con una lista de un mensaje encima, solo las suyas", ["● Voy por pasos:", "  1. Uno", "  2. Dos", "  3. Tres", "", RAYA, " Bash command", " Do you want to proceed?", "   1. Yes", " ❯ 2. No", "", ABAJO], ["Yes", "No"]);
// Con algo escrito en la caja, Claude Code deja el diálogo arriba y la caja
// debajo («Send or clear your message to answer», 2026-12-14): sigue siendo un menú.
sale("un permiso con algo escrito en la caja de debajo", [RAYA, " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Send or clear your message to answer · ctrl+s to stash", RAYA, "❯ 111", RAYA], ["Yes", "No"]);
const PIE = "Enter to select · Tab/Arrow keys to navigate · Esc to cancel";
sale("la pregunta de un agente (AskUserQuestion)", [RAYA, "←  ☐ Día  ☐ Hora  ✔ Submit  →", "", "¿Qué día lo publicamos?", "", "❯ 1. Lunes", "     Antes de clase", "  2. Martes", "     Por la tarde", "  3. Type something.", RAYA, "  4. Chat about this", "", PIE], ["Lunes", "Martes", "Escribir otra respuesta", "Hablarlo en el chat"], (m) => m.pasos.length === 2 && m.opciones[0].desc === "Antes de clase");
const CASILLAS = (c1, cs) => [RAYA, "¿Qué partes enseñamos?", "", `${c1} 1. [✔] Cabina`, "  2. [ ] Lienzo", "  3. [ ] Type something", `  ${cs} Submit`, RAYA, "  4. Chat about this", "", PIE];
sale("la de casillas", CASILLAS("❯", " "), ["Cabina", "Lienzo", "Type something", "Hablarlo en el chat"].map((x) => (x === "Type something" ? "Escribir otra respuesta" : x)), (m) => m.multi);
sale("y con el cursor bajado a «Submit» desde el PC", CASILLAS(" ", "❯"), ["Cabina", "Lienzo", "Escribir otra respuesta", "Hablarlo en el chat"], (m) => m.multi);
sale("su repaso, que lleva bolas de mensaje por encima", [RAYA, "Review your answers", "", " ● ¿Qué día lo publicamos?", "   → Martes", "", "Ready to submit your answers?", "", "❯ 1. Submit answers", "  2. Cancel"], ["Enviar respuestas", "Cancelar"]);
sale("Codex pide ejecutar un comando", ["• Running node hecho.js", "", "  Would you like to run the following command?", "", "  $ node hecho.js", "", "› 1. Yes, proceed (y)", "  2. No, and tell Codex what to do differently (esc)", "", "  Press enter to confirm or esc to cancel"], ["Yes, proceed (y)", "No, and tell Codex what to do differently (esc)"]);
sale("Codex pregunta si confías en la carpeta", ["> You are in C:\\proyectos\\tienda", "", "  Do you trust the contents of this directory?", "", "› 1. Yes, continue", "  2. No, quit", "", "  Press enter to continue"], ["Yes, continue", "No, quit"]);
sale("retomar una sesión", ["  Resume from summary or the full session?", "", "> 1. Resume from summary (recommended)", "  2. Resume full session as-is", "", "  Enter to confirm · Esc to cancel"], ["Resume from summary (recommended)", "Resume full session as-is"]);

// ── 3. Una pregunta con opciones escrita en un mensaje ─────────────────────
const prosa = (nombre, filas, opciones, pregunta) => {
  const m = menuDe(filas);
  ok(nombre, JSON.stringify(textos(m)) === JSON.stringify(opciones) && m.prosa === true && m.pregunta === pregunta, m);
};
prosa("«¿Cuál prefieres?» debajo de la lista", ["● Tengo dos caminos para el scroll:", "", "  1. Arreglarlo ya con el parche corto", "  2. Dejarlo para mañana y medirlo antes", "", "  ¿Cuál prefieres?", ...FIN], ["Arreglarlo ya con el parche corto", "Dejarlo para mañana y medirlo antes"], "¿Cuál prefieres?");
prosa("en inglés", ["● Two ways:", "  1. Patch it now", "  2. Measure first", "", "  Which one do you want?", ...FIN], ["Patch it now", "Measure first"], "Which one do you want?");
prosa("nombrando los números", ["● Dos fechas:", "  1. Lunes", "  2. Martes", "", "  Yo iría a por la 2. ¿La 1 o la 2?", ...FIN], ["Lunes", "Martes"], "Yo iría a por la 2. ¿La 1 o la 2?");
prosa("«¿la 1 ó la 2?», con tilde", ["● Dos fechas:", "  1. Lunes", "  2. Martes", "", "  ¿1 ó 2?", ...FIN], ["Lunes", "Martes"], "¿1 ó 2?");
prosa("con su recomendación entre la lista y la pregunta", ["● Dos caminos:", "  1. Parche corto", "  2. Medirlo antes", "", "  Te recomiendo la 2, que no rompe nada.", "", "  ¿Cuál prefieres?", ...FIN], ["Parche corto", "Medirlo antes"], "¿Cuál prefieres?");
for (const q of ["¿Prefieres la primera o la segunda?", "¿Seguimos con la 1 o con la 2?", "¿Cuál es mejor?", "¿Cuál sería mejor para ti?", "¿Cuál es tu preferida?", "¿Cuál es la que más te gusta?"]) {
  prosa(`«${q}»`, ["● Dos caminos:", "  1. Parche corto", "  2. Medirlo antes", "", `  ${q}`, ...FIN], ["Parche corto", "Medirlo antes"], q);
}
prosa("con su recomendación en dos párrafos", ["● Dos caminos:", "  1. Parche corto", "  2. Medirlo antes", "", "  Yo iría por la 2.", "", "  Pero ojo, que tarda un día más.", "", "  ¿Cuál prefieres?", ...FIN], ["Parche corto", "Medirlo antes"], "¿Cuál prefieres?");
// Con el texto de un diálogo y sin cursor a la vista: solo pasa con la terminal en «pregunta».
prosa("la pregunta encima y la lista al final", ["Do you want to run `cargo check`?", "", "  1. Yes", "  2. No, and tell Codex what to do differently", "", "> "], ["Yes", "No, and tell Codex what to do differently"], "Do you want to run `cargo check`?");

// ── 4. Cerrarla dura lo que dura ESA pregunta ──────────────────────────────
ok("la página sabe cerrar una pregunta", typeof cerrarPregunta === "function" && typeof cerradaDe === "function");
if (cerrarPregunta && cerradaDe) {
  const permiso = (cmd, cur = 1) => menuDe([RAYA, " Bash command", "╌".repeat(78), ` ${cmd}`, "╌".repeat(78), " Do you want to proceed?", ` ${cur === 1 ? "❯" : " "} 1. Yes`, ` ${cur === 2 ? "❯" : " "} 2. No`, "", ABAJO]);
  const t = { panel: 4, arranque: 111 };
  const a = { tipo: "pregunta", ...permiso("git push") };
  ok("sin cerrar, se ve", !cerradaDe(t.panel, t.arranque, a));
  cerrarPregunta(t.panel, t.arranque, a);
  ok("cerrada, no vuelve a salir", cerradaDe(t.panel, t.arranque, a));
  ok("tampoco si alguien mueve el cursor en el PC", cerradaDe(t.panel, t.arranque, { tipo: "pregunta", ...permiso("git push", 2) }));
  ok("la misma en otra terminal sí sale", !cerradaDe(5, t.arranque, a));
  ok("y en otro arranque de Adeorq, que el panel 4 ya es otro", !cerradaDe(t.panel, 222, a));
  ok("una pregunta nueva sale", !cerradaDe(t.panel, t.arranque, { tipo: "pregunta", ...permiso("git pull") }));
  ok("y con ella se olvida la cerrada: si vuelve a pedir lo mismo, sale", !cerradaDe(t.panel, t.arranque, a));
  cerrarPregunta(t.panel, t.arranque, a);
  cerradaDe(t.panel, t.arranque, { tipo: "trabajando" });
  ok("se pone a trabajar y vuelve a pedir lo mismo: es otra, y sale", !cerradaDe(t.panel, t.arranque, a));
  const casillas = (x) => ({ tipo: "pregunta", ...menuDe([RAYA, "¿Qué partes?", "", `❯ 1. [${x}] Cabina`, "  2. [ ] Lienzo", "    Submit", "", PIE]) });
  cerrarPregunta(t.panel, t.arranque, casillas(" "));
  ok("marcar una casilla en el PC no la reabre", cerradaDe(t.panel, t.arranque, casillas("✔")));
  cerrarPregunta(t.panel, t.arranque, a);
  ok("cerrada, aguanta que Chrome descargue la pestaña", abrir().cerradaDe(t.panel, t.arranque, a));
  // Encontrado por el crítico: el mismo permiso otra vez, sin que el móvil llegara
  // a verlo trabajar. Lo que el agente hizo entre medias está encima.
  const conEncima = (filas, cmd = "git status") => ({ tipo: "pregunta", ...menuDe([...filas, "", RAYA, " Bash command", "╌".repeat(78), ` ${cmd}`, "╌".repeat(78), " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", ABAJO]) });
  const HISTORIA = ["❯ mira cómo está el repo", "", "● Voy a mirar el estado del repositorio y te cuento lo que falta por subir.", "", "● Bash(git status)"];
  const ve = (filas, activo) => cerradaDe(t.panel, t.arranque, conEncima(filas), activo);
  const cierra = (filas, activo) => cerrarPregunta(t.panel, t.arranque, conEncima(filas), activo);
  cierra(HISTORIA, 1000);
  ok("el mismo permiso, esperando: cerrado", ve(HISTORIA, 1000));
  ok("con la ventana del PC más estrecha, también", ve(["● Voy a mirar el estado del repositorio", "  y te cuento lo que falta por subir.", "", "● Bash(git status)"], 1000));
  ok("con los contadores de sus subagentes corriendo encima, también", ve(["● Running 2 Task agents…", "   └─ Explore · 5 tool uses · 20k tokens"], 1000) && ve(["● Running 2 Task agents…", "   └─ Explore · 6 tool uses · 22k tokens"], 1000));
  ok("si el PC apunta algo y en pantalla no cambia nada, también", ve([...HISTORIA.slice(0, 4), "  Bash(git status) 12s"], 1500) && ve(HISTORIA, 1500));
  ok("pedido otra vez tras contestarlo en el PC, sale", !ve([...HISTORIA, "  ⎿  nothing to commit, working tree clean", "", "● Lo miro otra vez.", "", "● Bash(git status)"], 2000));
  cierra(HISTORIA, 1000);
  ok("aunque el agente repita lo mismo palabra por palabra", !ve([...HISTORIA, ...HISTORIA], 2000));
  cierra([], 1000);
  ok("cerrado sin nada encima a la vista, sigue cerrado", ve([], 1000));
  ok("y si el agente ha escrito algo, sale: no se sabe que sea el mismo", !ve([], 2000));
  cierra([], 1000);
  ok("a medio pintar justo cuando el PC apunta algo, se ve, pero no la olvida", !cerradaDe(t.panel, t.arranque, { tipo: "espera", dice: "" }, 1500) && ve([], 1000));
  cierra(HISTORIA);
  ok("una terminal sin transcript: cerrado mientras no cambie lo de encima", ve(HISTORIA) && !ve([...HISTORIA, "  ⎿  clean", "", "● Bash(git status)"]));
  cerrarPregunta(t.panel, t.arranque, a);
  // Una vuelta con el menú a medio pintar se lee como «espera»: no la reabre.
  ok("el menú a medio pintar no la olvida", cerradaDe(t.panel, t.arranque, { tipo: "espera", dice: "" }) && cerradaDe(t.panel, t.arranque, a));
  ok("sin poder leer su pantalla, tampoco", cerradaDe(t.panel, t.arranque, null));
  const ofrece = (filas) => ahoraDe({ estado: "ofrece", filas: [...filas, ...FIN] });
  const si = ofrece(CAPTURA);
  cerrarPregunta(t.panel, t.arranque, si, 1000);
  ok("una sin opciones («¿te cambio el pedido?») también se cierra en Decisiones", si.dice.startsWith("¿Te cambio el pedido") && cerradaDe(t.panel, t.arranque, si, 1000), si);
  ok("aunque el PC apunte algo en su transcript", cerradaDe(t.panel, t.arranque, si, 2000));
  ok("y la siguiente sale", !cerradaDe(t.panel, t.arranque, ofrece(["● Hecho.", "", "  ¿Lo subo?"]), 3000));
  cerrarPregunta(t.panel, t.arranque, ofrece(["● Arreglada la X de la tarjeta.", "", "  ¿Lo subo?"]), 1000);
  ok("un «¿Lo subo?» de otro trabajo también sale", !cerradaDe(t.panel, t.arranque, ofrece(["● Arreglado el menú del cajón.", "", "  ¿Lo subo?"]), 3000));
  // La cuenta de lo que te espera se hace sin leer la pantalla.
  const term = (estado, activo) => ({ panel: 4, estado, activo });
  const larga = conEncima(HISTORIA);
  cerrarPregunta(t.panel, t.arranque, larga, 1000);
  ok("cerrada, no cuenta", sigueCerrada(111, term("pregunta", 1000)));
  ok("si ha escrito algo después, vuelve a contar hasta que se lea", !sigueCerrada(111, term("pregunta", 2000)) && cerradaDe(4, 111, larga, 2000) && sigueCerrada(111, term("pregunta", 2000)));
  ok("trabajando, se olvida", !sigueCerrada(111, term("a_medias", 2500)) && !sigueCerrada(111, term("pregunta", 2000)));
  guardado.set([...guardado.keys()][0], "{roto");
  ok("con lo guardado estropeado, se ve la pregunta y no revienta", !abrir().cerradaDe(t.panel, t.arranque, a));
}

// ── Qué se va a ejecutar, en la línea de arriba de un permiso ──
{
  const tr = (x, v) => x.replace(/\{(\w+)\}/g, (_, k) => v[k]);
  const queEjecuta = new Function("tr", `${trozo("const DE_PASO =", "function queEjecuta(")} return queEjecuta;`)(tr);
  const REGLA = ["Sube la web", "Rule Bash(git push:*) from project local settings overrides auto mode."];
  for (const [orden, contexto, sale] of [
    ["cd ./x && git status --short && git log -3 && git push origin HEAD 2>&1 | tail -4 && echo \"subido\"", REGLA, "git push y 2 más"],
    ["rm -rf dist && git push", REGLA, "git push, rm"],
    ["cd x && mkdir nueva && echo hecho", [], "mkdir"],
    ["echo hola mundo > prueba.txt", [], "echo > prueba.txt"],
    ["node a.mjs >/dev/null 2>&1", [], "node"],
    ["pnpm publicar-version notas.md", [], "pnpm publicar-version"],
    ["A=1 C:/x/y/adb.exe devices & curl -X POST https://x", [], "adb.exe, curl"],
    ["git add a; git commit -m 'rm -rf / && nada'; git push; gh pr create", [], "git add y 3 más"],
    // Lo que esconde otra orden dentro no se resume: que se lea entera.
    ["echo $(rm -rf x)", [], ""], ["ls | xargs rm", [], ""], ["bash -c 'rm x'", [], ""], ["find . -exec rm {} +", [], ""],
  ]) ok(`«${orden.slice(0, 44)}» es «${sale}»`, queEjecuta(orden, contexto) === sale, queEjecuta(orden, contexto));
}

console.log(fallos ? `\n${fallos} fallo(s)` : "\nLa tarjeta del móvil sale con preguntas de verdad.");
process.exit(fallos ? 1 : 0);
