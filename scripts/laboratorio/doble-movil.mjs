// La página del conserje en el móvil (`src-tauri/src/movil.html`) con un
// servidor de mentira que contesta como `movil.rs` y la ventana. Sirve para
// mirarla en un navegador a tamaño de móvil sin compilar Rust ni abrir la app.
//
//   node scripts/laboratorio/doble-movil.mjs [puerto]      (4390 por defecto)
//   IDIOMA=en node scripts/laboratorio/doble-movil.mjs 4392   (la app en inglés)
//
// El código de emparejar es 123456. Lo que se le escribe al conserje decide lo
// que contesta, como en `doble-conserje.js`:
//   · normal                abre dos sesiones (juicio y oficio)
//   · contiene «error»      la primera vez no contesta (sin cuota)
//   · contiene «pregunta»   contesta con una pregunta y no abre nada
// Una sesión pasa de «trabajando» a «te pregunta algo» a los veinte segundos.
// Y cinco terminales (decisión E3): lo que se les escribe o la tecla que se les
// manda aparece en su pantalla en la vuelta siguiente, y queda en la consola.
//
// Los bancos de esta carpeta se lanzan contra él sin volcar su código:
//   browser_run_code_unsafe(code = "async (page) => eval('(' + await (await
//     fetch('http://127.0.0.1:4390/laboratorio/movil-chat.js')).text() + ')')(page)")

import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { leerTranscript, piezasDe, turnosDe } from "./transcript-real.mjs";

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
// `PAGINA=<ruta>` sirve otra versión de la página, para mirar el antes y el después.
const PAGINA = process.env.PAGINA || path.join(RAIZ, "src-tauri", "src", "movil.html");
// `IDIOMA=en` la sirve como `movil.rs` con la app en inglés (`<html lang="en">`).
// Los datos de ejemplo siguen en español: son de los agentes, no de la página.
const INGLES = process.env.IDIOMA === "en";
const PUERTO = Number(process.argv[2]) || 4390;
const CLAVE = "clave-de-mentira";
const ARRANQUE = 111;

const ahora = () => Math.floor(Date.now() / 1000);
// «Para ver» (`compartidos.rs`): de todo un poco, con nombres del largo de los de
// verdad. `foto` es su foto y `lista` si el PC ya la tenía hecha; sin `foto`, el PC
// contesta que no hay. `VER=<json>` pone otras cosas, con sus fotos por ruta.
const pantallaDe = (n) => path.join(RAIZ, "web", "assets", "screens", "es", n);
const DE_FABRICA = [
  { titulo: "La web de la pastelería: encargos para Reyes y horario de fiestas", tipo: "web", proyecto: "Pasteleria", hace: 34, foto: pantallaDe("canvas-960.png"), lista: true },
  { titulo: "El vídeo de hoy: cómo se monta el escaparate", tipo: "video", proyecto: "Escaparates", hace: 180, foto: pantallaDe("cockpit-960.png"), lista: true, contesta: { panel: 2, arranque: 111 } },
  { titulo: "El plano del obrador, con las medidas del horno nuevo y la salida de humos", tipo: "pagina", proyecto: "Pasteleria", hace: 200 },
  { titulo: "Tu año en veinte fotos", tipo: "pagina", proyecto: "Webs", hace: 260, foto: pantallaDe("files-960.png") },
  { titulo: "Cartel de enero", tipo: "imagen", proyecto: "Escaparates", hace: 320, foto: pantallaDe("phone-concierge.png"), lista: true, contesta: null },
];
const compartir = (cosas) => cosas.map((c, i) => ({ ...c, id: String(i + 1).padStart(32, "0"), creado: Date.now() - c.hace * 60000, caduca: Date.now() + 9 * 3600000 }));
let compartidos = compartir(process.env.VER ? JSON.parse(fs.readFileSync(process.env.VER, "utf8")) : DE_FABRICA);
/** Nueve megas que no son un vídeo de verdad, para ver que llegan enteros. */
const VIDEO = Buffer.alloc(9_000_000, (() => { const b = Buffer.alloc(251); for (let i = 0; i < 251; i++) b[i] = i; return b; })());
const mimeDe = (f) => ({ ".png": "image/png", ".webp": "image/webp" })[path.extname(f)] || "image/jpeg";
const convs = new Map();
const nueva = (id) => {
  if (!convs.has(id)) convs.set(id, { id, titulo: "", turnos: [], trabajos: [], router: true, creada: ahora() });
  return convs.get(id);
};
const vieja = nueva("vieja1");
vieja.titulo = "Revisar el contraste de la web";
vieja.turnos = [
  { n: 1, rol: "tu", texto: "Revisa el contraste de la web", resumen: "", cuando: ahora() - 7200 },
  { n: 2, rol: "conserje", texto: "Hecho: abrí una sesión en **Webs** para eso.", resumen: "", cuando: ahora() - 7190 },
];
vieja.trabajos = [{ panel: 4, cli: "claude", modelo: "sonnet", carpeta: "C:\\proyectos\\Webs", encargo: "Revisar el contraste de la portada", eligio: "router", porque: "Es oficio del día a día.", turno: 2, sesion: "s-vieja", arranque: 0, abierto: 0 }];

const subidas = new Map();
const adjuntos = [];
// Lo último que se le escribió a cada terminal, para que el banco lo lea.
const escrito = new Map();
const enCurso = new Map();
// Lo que pidió el chat a `/api/sesion` con `si`: «entera» o «igual», para el banco.
const pedidasSesion = [];
const dormir = { disponible: true, puesto: false, pantallas: 3, desde: 0, cambiando: false, tarda: 1200, falla: "", brillo: true, pedidos: [] };
const abiertas = new Map(); // clave -> momento en que se abrió
let yaFallo = false;

// Los Ajustes del móvil. Qué avisos quiere este móvil (`PrefsAvisos` en
// movil.rs), si se olvidó a sí mismo, y cómo se ve el PC. De entrada el PC va
// sin foto y con el azul de fábrica, para no cambiarles la cara a los demás
// bancos ni a las fotos de la web; `/api/sembrar-aspecto` le pone una foto y
// otro acento. Con `FONDO=<ruta de una foto>` la foto es esa.
let avisosPrefs = { preguntas: true, terminadas: true, programados: true, tareas: true, silencio: false };
let olvidado = false;
// El código que saca un aparato ya emparejado para emparejar otro
// (`/api/emparejar/codigo`), como en movil.rs: seis cifras, una sola vez,
// cinco fallos y su vida, que el banco acorta con `/api/sembrar-vida` para ver
// cómo caduca. Cada aparato que entra con él lleva su propia clave.
let codigoOtro = null;
let vidaOtro = 600;
const otrasClaves = new Map(); // clave -> nombre
// «Tus aparatos», como movil.rs: el de CLAVE, los que entran con un código de
// otro aparato y los que siembra el banco (`/api/sembrar-aparatos`). El id es
// el principio de la huella de la clave, como allí.
const T0 = ahora();
const fichas = new Map([[CLAVE, { creado: T0 - 40 * 86400, visto: T0 }]]); // clave -> { creado, visto }
const idDe = (clave) => crypto.createHash("sha256").update(clave).digest("hex").slice(0, 12);
const aparatosPara = (llave) =>
  [...(olvidado ? [] : [CLAVE]), ...otrasClaves.keys()].map((c) => ({
    id: idDe(c),
    nombre: c === CLAVE ? "Android" : otrasClaves.get(c),
    creado: fichas.get(c)?.creado ?? T0,
    visto: fichas.get(c)?.visto ?? T0,
    avisos: false,
    este: c === llave,
    hasta: fichas.get(c)?.hasta ?? null,
  }));
/** Fuera los «por un rato» a los que se les acabó, como `caducar` en movil.rs. */
function caducar() {
  for (const [c, f] of fichas) {
    if (f.hasta && ahora() >= f.hasta && otrasClaves.has(c)) {
      console.log(`«${otrasClaves.get(c)}» se olvidó solo: era por un rato`);
      otrasClaves.delete(c);
    }
  }
}
const traspasos = [];
let aspecto = { acento: "#4d9fff", opacidad: 60, desenfoque: 0, foto: null };
if (process.env.FONDO) aspecto.foto = { tipo: /\.jpe?g$/i.test(process.env.FONDO) ? "image/jpeg" : "image/png", bytes: fs.readFileSync(process.env.FONDO), version: "fondo-de-fuera" };
// `OPACIDAD=100` es cuánto se ve la foto en el PC (su ajuste de Apariencia): con
// 100, «como en tu PC» deja la foto con el velo mínimo (0,62, `VELO_MINIMO` en
// movil.html), que es como la tiene Munir.
if (process.env.OPACIDAD) aspecto.opacidad = Number(process.env.OPACIDAD);

/** Un PNG de un degradado, hecho aquí: una foto de prueba sin depender de ningún archivo. */
function pngDegradado(ancho, alto) {
  const tabla = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = tabla[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const trozo = (tipo, datos) => {
    const largo = Buffer.alloc(4);
    largo.writeUInt32BE(datos.length);
    const cuerpo = Buffer.concat([Buffer.from(tipo, "ascii"), datos]);
    const suma = Buffer.alloc(4);
    suma.writeUInt32BE(crc(cuerpo));
    return Buffer.concat([largo, cuerpo, suma]);
  };
  const cab = Buffer.alloc(13);
  cab.writeUInt32BE(ancho, 0);
  cab.writeUInt32BE(alto, 4);
  cab[8] = 8; // 8 bits por canal
  cab[9] = 2; // RGB
  const filas = Buffer.alloc((ancho * 3 + 1) * alto);
  for (let y = 0; y < alto; y++) {
    const fila = y * (ancho * 3 + 1);
    for (let x = 0; x < ancho; x++) {
      const t = y / alto;
      const o = fila + 1 + x * 3;
      filas[o] = Math.round(40 + 200 * t);
      filas[o + 1] = Math.round(60 + 60 * (x / ancho));
      filas[o + 2] = Math.round(200 - 140 * t);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    trozo("IHDR", cab),
    trozo("IDAT", zlib.deflateSync(filas)),
    trozo("IEND", Buffer.alloc(0)),
  ]);
}

// Los últimos de cada familia, como `ULTIMOS` en `lib/models.ts`.
const ULTIMOS = {
  fable: "Fable 5.2",
  opus: "Opus 5.6",
  sonnet: "Sonnet 5.6",
  haiku: "Haiku 5.5",
};

// Las terminales de la Cabina, como las devuelve `atenderTerminal` de `lib/movil.ts`.
// El modelo con su versión, como lo lee el PC del transcript (`pretty_model`);
// la 4 es una sesión vieja, con un Sonnet que ya no es el último. `nivelCtx` es
// el nivel del aviso que el PC saca de los tokens (`nivelDeContexto`): 1 avisa,
// 2 compacta, 3 terminal nueva; las tres son de un millón de ventana.
const terminales = [
  { panel: 1, nombre: "claude", carpeta: "C:\\proyectos\\Adeorq", agente: true, modelo: "Opus 5.6", esfuerzo: "xhigh", estado: "a_medias", sesion: "s-1", contexto: 45, nivelCtx: 2 },
  { panel: 2, nombre: "codex", carpeta: "C:\\proyectos\\crypto\\radar-bot", agente: true, modelo: "gpt-5.6-terra", estado: "pregunta", sesion: "s-2" },
  { panel: 3, nombre: "consola", carpeta: "C:\\proyectos\\Vidorq", agente: false, modelo: null, estado: "", sesion: null },
  { panel: 4, nombre: "claude", carpeta: "C:\\proyectos\\Webs", agente: true, modelo: "Sonnet 5", estado: "pregunta", sesion: "s-4", contexto: 83, nivelCtx: 3 },
  // Una que ya terminó: en el chat, la mascota lo celebra.
  { panel: 5, nombre: "claude", carpeta: "C:\\proyectos\\VoCript", agente: true, modelo: "Sonnet 5.5", estado: "lista", sesion: "s-5", contexto: 30, nivelCtx: 1 },
];
// Los proyectos del PC, como la clase «proyectos» de la ventana: el que trabajó
// hace menos primero (`cuando`, en segundos), y los que nunca, detrás.
const PROYECTOS = [
  { nombre: "Adeorq", carpeta: "C:\\proyectos\\Adeorq", cuando: ahora() },
  { nombre: "crypto", carpeta: "C:\\proyectos\\crypto", cuando: ahora() - 600 },
  { nombre: "Orquio", carpeta: "C:\\proyectos\\Orquio", cuando: ahora() - 7200 },
  { nombre: "Webs", carpeta: "C:\\proyectos\\Webs", cuando: ahora() - 86400 },
  { nombre: "VoCript", carpeta: "C:\\proyectos\\VoCript", cuando: ahora() - 3 * 86400 },
  { nombre: "Vidorq", carpeta: "C:\\proyectos\\Vidorq", cuando: ahora() - 5 * 86400 },
  { nombre: "Layco", carpeta: "C:\\proyectos\\Layco", cuando: ahora() - 9 * 86400 },
  { nombre: "Skills", carpeta: "C:\\proyectos\\Skills", cuando: null },
  { nombre: "un proyecto con un nombre larguísimo de verdad", carpeta: "C:\\proyectos\\un proyecto con un nombre larguísimo de verdad", cuando: null },
];
const pedidasDesdeElMovil = [];
// Las sesiones del PC que se pueden seguir, como la clase «sesiones» de la
// ventana: la s-1 ya está en la terminal 1 (no sale dos veces), una está abierta
// fuera de Adeorq, y Layco tiene más de cinco para ver «Ver las N».
const SESIONES = [
  { id: "s-1", titulo: "Que el scroll no salte", cuando: ahora() - 60, carpeta: "C:\\proyectos\\Adeorq", programa: "Claude", viva: false, panel: 1 },
  { id: "a-1", titulo: "Arreglar las notas del lienzo", cuando: ahora() - 3600, carpeta: "C:\\proyectos\\Adeorq", programa: "Claude", viva: false, panel: null },
  { id: "a-2", titulo: "Publicar la 0.9.230", cuando: ahora() - 3 * 3600, carpeta: "C:\\proyectos\\Adeorq", programa: "Claude", viva: true, panel: null },
  { id: "c-1", titulo: "Por qué se cae el radar", cuando: ahora() - 5 * 3600, carpeta: "C:\\proyectos\\crypto\\radar-bot", programa: "Codex", viva: false, panel: null },
  { id: "o-1", titulo: "La bandeja del panel", cuando: ahora() - 7300, carpeta: "C:\\proyectos\\Orquio", programa: "Claude", viva: false, panel: null },
  ...Array.from({ length: 8 }, (_, i) => ({ id: `l-${i + 1}`, titulo: `Layco, encargo ${i + 1}`, cuando: ahora() - (10 + i) * 86400, carpeta: "C:\\proyectos\\Layco", programa: "Claude", viva: false, panel: null })),
];
// La raya de lado a lado de Claude Code mide lo que el panel del PC: 78 columnas.
const RAYA = "─".repeat(78);
const pantallas = new Map([
  // Como la pinta Claude Code trabajando (copiada de la de Munir del 2026-10-09):
  // el paso en marcha, su comando, el giro con el tiempo, y la barra de abajo.
  [1, [
    "❯ Reproduzco el fallo antes de tocar nada.", "", "● Read(src/App.tsx)", "  ⎿  120 líneas", "",
    "● Listing 1 directory, calling adeorq 2 times, running 1 shell command…",
    "  ⎿  $ curl -s -m 5 http://127.0.0.1:3013/ | grep -c -E \"pintarDecisiones|Decisiones\"",
    "", "· Gallivanting… (26s · ↓ 1.7k tokens)", "  ⎿  Tip: You have 2 plugins you haven't used lately.", "",
    `${"─".repeat(46)} Adeorq: sesiones y terminales ─`, "❯ ", RAYA,
  ]],
  // Un permiso de Claude Code esperando respuesta.
  [4, [
    "● Bash(pnpm publicar-version notas.md)", "", RAYA, " Bash command", "",
    "   pnpm publicar-version notas.md", "   Publish the release", "",
    " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again for pnpm publicar-version commands in C:\\proyectos\\Webs",
    "   3. No, and tell Claude what to do differently (esc)", "",
  ]],
  [2, ["Do you want to run `cargo check`?", "", "  1. Yes", "  2. No, and tell Codex what to do differently", "", "> "]],
  [5, ["● El dictado ya no se corta al cambiar de ventana.", "", RAYA, "❯ ", RAYA]],
  // Una consola con historial: 150 líneas de un `cargo build`, más anchas que el móvil.
  [3, [...Array.from({ length: 150 }, (_, i) => `   Compiling crate-numero-${i} v0.${i}.0 (C:\\Users\\Muni\\.cargo\\registry\\src\\index.crates.io-1949cf8c6b5b557f\\crate-${i})`), "PS C:\\proyectos\\Vidorq> "]],
]);
const terminalDe = (panel) => terminales.find((t) => t.panel === Number(panel));

/* Las preguntas de Claude Code tal como las pinta la v2.1.302, copiadas de un
   panel de verdad de 89 columnas el 2026-10-17 (dos turnos de Haiku): una
   AskUserQuestion de dos preguntas (la segunda de casillas), su repaso, y un
   permiso de Bash. Y cómo responden a lo que se teclea, medido allí mismo: el
   número elige y pasa a la siguiente; en las casillas solo marca, y la flecha
   derecha lleva al repaso, que se envía con su 1; en «Type something.» el
   número la deja escribiendo y el texto con Intro la contesta. Se siembran con
   `/api/sembrar-pregunta` y `/api/menu-hecho` dice qué recibió la terminal. */
const ANCHO = 89;
const LLENA = "─".repeat(ANCHO);
const PUNTOS = "╌".repeat(ANCHO);
const PRIMERA = {
  pregunta: ["│ ¿Dónde quieres que se elijan las partes de la aplicación cuando alguien la instala por", "│ primera vez en un ordenador nuevo?"],
  opciones: [
    ["Instalador", ["Una página con casillas antes de instalar"]],
    ["Primer arranque de la aplicación, en una bienvenida con casillas que se pueden", ["cambiar luego", "Igual en Windows y Linux"]],
    ["En los dos sitios", ["Instalador y bienvenida"]],
  ],
  respuestas: ["Instalador", "Primer arranque de la aplicación, en una bienvenida con casillas que se pueden cambiar luego", "En los dos sitios"],
};
const SEGUNDA = ["Cabina", "Lienzo", "Memoria"];
const menus = new Map();
const pestanas = (m) => `←  ${m.q1 != null ? "☒" : "☐"} Instalación  ${m.marcadas.size ? "☒" : "☐"} Partes  ✔ Submit  →`;
const PIE = "Enter to select · Tab/Arrow keys to navigate · Esc to cancel";
function pantallaDelMenu(m) {
  if (m.cual === "permiso") {
    return [
      "● Escribe texto de prueba en prueba-permiso.txt", "  ⎿  $ echo hola mundo desde la prueba de interfaz > prueba-permiso.txt", "",
      LLENA, " Bash command", ' Tip: auto mode handles these prompts for you — choose "switch to auto mode" below',
      " Escribe texto de prueba en prueba-permiso.txt", PUNTOS, " echo hola mundo desde la prueba de interfaz > prueba-permiso.txt", PUNTOS,
      " Do you want to proceed?", " ❯ 1. Yes",
      "   2. Yes, and always allow access to C:\\Users\\Muni\\AppData\\Local\\Temp\\claude\\C--proyecto",
      "      s-Adeorq\\572c3eb8-4cba-4c56-8923-bddd346e5626\\scratchpad from this project",
      "   3. Yes, and switch to auto mode · auto mode handles these prompts for you", "   4. No", "", " Esc to cancel · Tab to amend",
    ];
  }
  if (m.paso === "repaso") {
    const elegidas = [...m.marcadas].sort().map((n) => SEGUNDA[n - 1]).join(", ");
    return [
      LLENA, pestanas(m), "", "Review your answers", "",
      " │ ● ¿Dónde quieres que se elijan las partes de la aplicación cuando alguien la instala", " │   por primera vez en un ordenador nuevo?",
      ...(m.q1 === 2 ? ["   → Primer arranque de la aplicación, en una bienvenida con casillas que se pueden", "   cambiar luego"] : [`   → ${m.q1 > 3 ? m.escrito : PRIMERA.respuestas[m.q1 - 1]}`]),
      " ● ¿Qué partes se pueden apagar?", `   → ${elegidas}`, "", "Ready to submit your answers?", "", "❯ 1. Submit answers", "  2. Cancel",
    ];
  }
  if (m.paso === "q2") {
    const caja = (n) => (m.marcadas.has(n) ? "[✔]" : "[ ]");
    return [
      LLENA, pestanas(m), "", "¿Qué partes se pueden apagar?", "",
      ...SEGUNDA.flatMap((x, i) => [`${i ? " " : "❯"} ${i + 1}. ${caja(i + 1)} ${x}`, `         Se puede desactivar ${i === 2 ? "la memoria" : i ? "el lienzo" : "la cabina"}`]),
      `  4. ${caja(4)} Type something`, "     Submit", LLENA, "  5. Chat about this", "", PIE,
    ];
  }
  const cursor = (n) => (m.cursor === n ? "❯" : " ");
  return [
    LLENA, pestanas(m), "", ...PRIMERA.pregunta, "",
    ...PRIMERA.opciones.flatMap(([x, debajo], i) => [`${cursor(i + 1)} ${i + 1}. ${x}`, ...debajo.map((d) => `     ${d}`)]),
    `${cursor(4)} 4. Type something.`, LLENA, "  5. Chat about this", "", PIE,
  ];
}
/* Un diálogo de la 2.1.358 en una terminal de 9 filas, que es como grabó Munir el suyo
   el 2027-01-01. Lo pinta el Claude Code de mentira de `permiso-movil-check`, y a la
   página le llega como lo manda la ventana: recortado en `filas` y entero en `dialogo`. */
const recortados = new Map();
async function recortar(t, cual) {
  const { ClaudeDeMentira, PERMISO_DEL_VIDEO, PREGUNTA_DE_COLOR } = await import("../claude-de-mentira.ts");
  recortados.set(t.panel, new ClaudeDeMentira([cual === "color" ? PREGUNTA_DE_COLOR : PERMISO_DEL_VIDEO], 120, 9));
  t.estado = "pregunta";
}
async function dialogoEntero(c) {
  const { dialogoDeClaude } = await import("../../src/lib/dialogoClaude.ts");
  const visto = dialogoDeClaude(c.pintar());
  if (!visto) return undefined;
  // En su propia ventana no se puede agrandar: lo que se ve, y dicho.
  if (c.suelta) return { filas: visto.filas, firma: visto.firma, parcial: true, faltan: true };
  await c.tamano(120, 60);
  const d = dialogoDeClaude(c.pintar());
  await c.tamano(120, 9);
  // Lo contestó otra petición mientras se leía.
  if (!d) return undefined;
  return { filas: d.filas, firma: d.firma, parcial: false };
}
/** Lo que hace la ventana con lo que se escribe ahí (`lib/movil.ts`); su error, si lo hay. */
async function contestarRecortado(t, c, v) {
  const d = await dialogoEntero(c);
  if (v.menu !== true) return d ? "La terminal te está preguntando: contéstala primero. Tu mensaje sigue en la caja." : "";
  if (!d) return "Esa terminal ya no te está preguntando nada.";
  if (/^[1-9]$/.test(v.texto)) {
    if (v.firma !== d.firma) return "Ahora te pregunta otra cosa: léela antes de contestar.";
    c.escribir(v.texto);
    if (c.sordo) return "No ha entrado, prueba otra vez.";
  } else c.mandar(v.texto);
  if (c.elegidas.length) t.estado = "a_medias";
  return "";
}
function pintarMenu(t) {
  const m = menus.get(t.panel);
  pantallas.set(t.panel, m.hecho ? [`● User answered Claude's questions:`, `  ⎿  ${m.hecho}`, "", "❯ "] : pantallaDelMenu(m));
}
/** Como `con_marca_del_movil` (movil.rs): un mensaje del móvil lleva la marca;
    una orden de barra o de consola, o lo que ya la trae, no. */
const conMarca = (texto) => (!texto.trim() || /^\s*(\/|!|\[móvil\])/.test(texto) ? texto : `[móvil] ${texto}`);
/** Lo que una terminal con menú hace con lo que se le teclea; false si no tiene menú. */
function teclearEnMenu(t, texto, tecla) {
  const m = menus.get(t.panel);
  if (!m || m.hecho) return false;
  m.recibido.push(tecla ? `tecla:${tecla}` : texto);
  const n = /^\d$/.test(texto ?? "") ? Number(texto) : null;
  const acabar = (que) => { m.hecho = que; t.estado = "lista"; };
  if (m.cual === "permiso") {
    if (n >= 1 && n <= 4) acabar(n === 4 ? "No" : "Sí");
  } else if (m.paso === "q1") {
    if (m.cursor === 4 && n == null && texto) { m.q1 = 4; m.escrito = texto; m.paso = "q2"; }
    else if (n >= 1 && n <= 3) { m.q1 = n; m.paso = "q2"; }
    else if (n === 4) m.cursor = 4;
    else if (n === 5) acabar("Chat about this");
  } else if (m.paso === "q2") {
    if (n >= 1 && n <= 4) m.marcadas.has(n) ? m.marcadas.delete(n) : m.marcadas.add(n);
    else if (tecla === "right") m.paso = "repaso";
  } else if (m.paso === "repaso") {
    if (n === 1) acabar(`enviadas: ${m.q1 > 3 ? m.escrito : m.q1} · ${[...m.marcadas].sort().join(",")}`);
    else if (n === 2) acabar("Cancel");
  }
  pintarMenu(t);
  return true;
}
// Cuándo escribió cada una en su transcript por última vez, como `actividad`
// en movil.rs: las de agente, hace un rato cada una; la consola no tiene.
{
  const ahora = Date.now();
  for (const t of terminales) if (t.sesion) t.activo = ahora - 60_000 * t.panel;
}
// El programa de cada una, como lo saca la ventana de su orden de arranque.
const cliDe = (t) => (t.nombre === "consola" ? "shell" : t.nombre);
// Como `mismo_arranque` (movil.rs): sin arranque es una página de antes de
// actualizar, y con el de otro día, otra terminal con el mismo número.
const deOtroArranque = (a) => a == null || a === ""
  ? [409, "Esta página es de antes de actualizar Adeorq: recárgala."]
  : Number(a) !== ARRANQUE ? [410, "Esa terminal era de antes de reiniciar Adeorq: ese número ya es de otra o de ninguna."] : null;
// El modo de Claude Code del panel 1: Shift+Tab pasa al siguiente, y la línea
// de abajo lo dice como lo pinta Claude Code (nada en el normal).
const MODOS = ["", "⏵⏵ accept edits on (shift+tab to cycle)", "⏸ plan mode on (shift+tab to cycle)", "⏵⏵ auto mode on (shift+tab to cycle)"];
const modo = new Map([[1, 3]]);

// Las imágenes de las decisiones sembradas por un banco («id:n» → PNG), lo que
// la página ha pedido y cuánto tarda en servirlas.
const imagenesDec = new Map();
const pedidasImagen = [];
// Lo que el escudo tiene esperando el PIN, y a lo que se ha dicho que no desde aquí.
const esperanPin = [];
const noesEscudo = [];
const tareas = { de: [], falla: "", contestadas: [] };
let tardaImagenes = 0;

// Las decisiones que pide un agente con `ask_decision` (decisiones.rs): una
// que sigue viva (la pidió el panel 1 de este arranque, que sigue abierto),
// con dos preguntas y su recomendada; dos que ya no espera nadie (su terminal
// se cerró, o son de otro arranque de Adeorq) y otra ya contestada.
const decisiones = [
  {
    id: "d19a2b3c4c1", titulo: "Nombre del módulo", proyecto: "Vidorq", panel: 7, arranque: ARRANQUE, creada: Date.now() - 26 * 3600000,
    preguntas: [{ id: "A", titulo: "¿Cómo lo llamo?", opciones: [{ texto: "timeline" }, { texto: "linea-de-tiempo", recomendada: true }] }],
  },
  {
    id: "d19a2b3c4c0", titulo: "Color del botón de pagar", proyecto: "Webs", panel: 1, arranque: 1, creada: Date.now() - 5 * 24 * 3600000,
    preguntas: [{ id: "A", titulo: "¿Cuál?", opciones: [{ texto: "El azul de la casa", recomendada: true }, { texto: "Verde" }] }],
  },
  {
    id: "d19a2b3c4d5", titulo: "Diseño de la web", contexto: "Dos cosas que se ven en adeorq.com y en la guía.",
    proyecto: "Adeorq", panel: 1, arranque: ARRANQUE, creada: Date.now() - 6 * 60000,
    preguntas: [
      { id: "A", titulo: "La barra de la guía", contexto: "Hoy la guía tiene su propia barra, con otros enlaces.", opciones: [
        { texto: "Como está", recomendada: false },
        { texto: "La barra de la portada", detalle: "Una sola barra que mantener; la guía sigue el tema del sistema", recomendada: true },
        { texto: "Barra de la portada y guía siempre oscura", recomendada: false },
      ] },
      { id: "B", titulo: "El menú en el móvil", opciones: [
        { texto: "Como está", recomendada: false },
        { texto: "Un botón de menú", detalle: "Cerrado no ocupa nada", recomendada: true },
        { texto: "Una fila que se desliza", recomendada: false },
      ] },
    ],
  },
  {
    id: "d19a2b3c4d0", titulo: "Nombre de la rama", proyecto: "Vidorq", panel: 3, arranque: 1, creada: Date.now() - 3 * 3600000,
    preguntas: [{ id: "A", titulo: "¿Cómo la llamo?", opciones: [{ texto: "feat/timeline" }, { texto: "timeline-v2", recomendada: true }] }],
    respuesta: { cuando: Date.now() - 2 * 3600000, desde: "Android · Chrome", entregada: true, elecciones: { A: { opcion: 2 } } },
  },
];
// Como `vigencia` (decisiones.rs): viva si la terminal que preguntó sigue
// abierta en este arranque; si no, ya no la espera nadie.
const cerrada = (d) => Number(Boolean(d.respuesta || d.descartada || d.resuelta));
const vigenciaDe = (d) =>
  d.respuesta ? "contestada" : d.descartada ? "descartada" : d.resuelta ? "resuelta" : d.hablada ? "hablada"
    : d.arranque === ARRANQUE && terminales.some((t) => t.panel === d.panel) ? "viva" : "huerfana";
// Como `se_teclearia` (decisiones.rs): contestarla ahora la teclea en su
// terminal si es de este arranque y esa terminal sigue abierta. Una hablada
// también: lo que cambia es que ya no te espera, no dónde cae la respuesta.
const seTeclea = (d) => d.arranque === ARRANQUE && terminales.some((t) => t.panel === d.panel);
// Lo que pidió una decisión abierta a `/api/decision` con `si`: «entera» o «igual».
const pedidasDecision = [];
// Solo del banco: cómo contesta el próximo «responder» (`/api/sembrar-responder`).
let alResponder = null;
// La del panel 1 tiene historia larga y acaba en un cierre con su bloque de
// compactación, que es lo que Munir no podía leer entero desde el móvil.
const sesionLarga = [];
// Con una conversación de verdad, enseñarla como estaba en una línea (`SESION`, más abajo).
let ponerHasta = null;
/** Lo de antes de un sitio, de tanda en tanda (`session_messages_antes`, `de_antes`); lo inventado cabe entero. */
let loDeAntes = (campo) => ({ [campo]: [], desde: 0 });
/* Como `lo_que_cambia` en movil.rs: «igual» si nada cambió, y si no, solo desde lo último
   que el móvil ya tiene (`tras`). Lo inventado no trae en qué byte empieza: se le pone. */
const sitios = new WeakMap();
let nSitio = 0;
function loQueCambia(lista, campo, sitio, consulta) {
  const v = lista.map((x) => {
    if (x[sitio] !== undefined) return x;
    if (!sitios.has(x)) sitios.set(x, (nSitio += 100));
    return { ...x, [sitio]: sitios.get(x) };
  });
  const firma = crypto.createHash("sha1").update(JSON.stringify(v)).digest("hex").slice(0, 16);
  if (consulta.get("si") === firma) return { firma, igual: true };
  const tras = Number(consulta.get("tras"));
  const i = tras ? v.findIndex((x) => x[sitio] === tras) : -1;
  return i < 0 ? { firma, [campo]: v } : { firma, tras, [campo]: v.slice(i) };
}
for (let i = 1; i <= 30; i++) {
  sesionLarga.push({ rol: "tu", texto: `Paso ${i}: sigue con el scroll`, hora: "", herramientas: [] });
  sesionLarga.push({
    rol: "agente", texto: `Paso ${i} hecho. Medí la distancia al final con el panel a 180 columnas y bajándolo a 73: pasa de 0 a ${300 + i}.`,
    hora: `2026-10-09T10:${String(i).padStart(2, "0")}:00Z`, herramientas: ["Read", "Edit"],
    pasos: [{ clase: "herramienta", nombre: "Read", detalle: "scrollTerm.ts" }, { clase: "herramienta", nombre: "Edit", detalle: "scrollTerm.ts" }],
  });
}
// El historial de la Pantalla (`/api/historia`, `historia.rs`): lo de antes de
// la pantalla, en orden. El del panel 1 acaba en lo que su pantalla enseña
// arriba («Reproduzco el fallo…» y su Read), para ver que se corta ahí y no se
// pinta dos veces; el del 4 no tiene nada de lo que se ve.
const historias = {
  "s-1": [
    { t: "tu", x: "arregla lo de las decisiones del móvil" },
    ...Array.from({ length: 30 }, (_, i) => [
      { t: "dice", x: `HITO ${String(i + 1).padStart(2, "0")}: **medido** el salto con \`movil.html\` y el panel a ${180 - i} columnas.` },
      { t: "uso", n: "Bash", d: `node scripts/laboratorio/medir.mjs ${i + 1}` },
    ]).flat(),
    { t: "dice", x: "Ya sé dónde está. Reproduzco el fallo antes de tocar nada." },
    { t: "tu", x: "Reproduzco el fallo antes de tocar nada." },
    { t: "uso", n: "Read", d: "src/App.tsx" },
  ],
  "s-4": [
    { t: "tu", x: "publica la web" },
    { t: "dice", x: "Preparo las notas de la versión y lanzo la publicación." },
  ],
};
// Lo que traen las respuestas de un Claude Code de verdad: títulos, tablas,
// citas y cientos de herramientas en un turno.
sesionLarga.push({ rol: "tu", texto: "¿Cómo quedó?", hora: "", herramientas: [] });
sesionLarga.push({
  rol: "agente",
  texto: [
    "## Resumen de la sesión",
    "Quedó así:",
    "",
    "| Pieza | Antes | Ahora | Por qué |",
    "|---|---:|---:|---|",
    "| `scrollTerm.ts` | 0 | 301 | la distancia se guarda antes de cambiar el ancho |",
    "| `TerminalPane.tsx` | 12 | 0 | ya no repinta dos veces |",
    "",
    "> Medido con el panel a 180 columnas y a 73.",
    "",
    "### Lo que falta",
    "- Probarlo en el móvil",
  ].join("\n"),
  hora: "",
  herramientas: [...Array(90).fill("Read"), ...Array(40).fill("Bash"), ...Array(20).fill("mcp__playwright__browser_click"), "Edit"],
  pasos: [
    ...Array.from({ length: 29 }, (_, i) => ({ clase: "herramienta", nombre: "Bash", detalle: `Medir el scroll con el panel a ${180 - i * 3} columnas` })),
    { clase: "herramienta", nombre: "Edit", detalle: "scrollTerm.ts" },
  ],
});
sesionLarga.push({ rol: "tu", texto: "/fin", hora: "", herramientas: [] });
sesionLarga.push({
  rol: "agente",
  texto: [
    "**El scroll ya no salta al cambiar el ancho.**",
    "",
    "## Mensaje de compactación",
    "```",
    "# COMPACTACIÓN, Sesión Adeorq (2026-10-08)",
    "",
    "## Qué se hizo (en orden)",
    ...Array.from({ length: 24 }, (_, i) => `${i + 1}. src/lib/scrollTerm.ts: la distancia al final se guarda antes de cambiar el ancho y se repone después, paso ${i + 1} de una línea bastante larga para un móvil`),
    "",
    "## Pendiente",
    "- FIN-DEL-BLOQUE",
    "```",
  ].join("\n"),
  hora: "",
  herramientas: [],
});

// `SESION=<ruta .jsonl>` cambia la historia del panel 1, en sus dos caras, por la de un
// transcript de verdad leído entero (`transcript-real.mjs`, las reglas de Rust): una
// sesión real trae títulos, tablas y cientos de herramientas por turno, que el ejemplo
// no. `HASTA=<línea>` la enseña como estaba al escribirse esa línea, y
// `/api/sembrar-hasta` la mueve, que es verla crecer.
function ponerConversacion(real) {
  loDeAntes = (campo, antes) => {
    const lista = campo === "turnos" ? turnosDe(real, antes - 1, 40) : piezasDe(real, antes - 1, 250);
    return { [campo]: lista, desde: lista[0]?.[campo === "turnos" ? "pos" : "p"] ?? 0 };
  };
  ponerHasta = (hasta) => {
    sesionLarga.splice(0, sesionLarga.length, ...turnosDe(real, hasta));
    historias["s-1"] = piezasDe(real, hasta);
    return { hasta: Math.min(hasta, real.ultima), ultima: real.ultima };
  };
  return ponerHasta(Number(process.env.HASTA) || Infinity);
}
/** Una conversación larga inventada (`/api/sembrar-larga`): `n` mensajes tuyos, con lo que el
    agente dice y usa en cada uno, y un aviso cada siete que lo despierta. */
function conversacionInventada(n) {
  const lineas = [];
  const hora = (i) => new Date(Date.now() - (n - i) * 9 * 60_000).toISOString();
  let l = 0;
  for (let i = 1; i <= n; i++) {
    const usos = Array.from({ length: 6 }, (_, k) => ({ type: "tool_use", name: "Bash", input: { command: `node medir-${i}-${k}.mjs --con una-orden-bastante-larga --para que-ocupe-su-renglon` } }));
    lineas.push({ n: (l += 3), hora: hora(i), tuyo: `Pregunta ${i}: ¿cómo va la parte ${i} del invernadero?` });
    lineas.push({ n: (l += 2), hora: hora(i), dice: `Miro la parte ${i}.`, usos });
    lineas.push({ n: (l += 9), hora: hora(i), dice: `La parte ${i} está lista.\n\n- El riego ${i} abre a su hora.\n- El sensor ${i} marca lo que debe.`, usos: [] });
    if (i % 7 === 0) lineas.push({ n: (l += 1), corta: true }, { n: (l += 1), hora: hora(i), dice: `Ha terminado la tarea de fondo ${i}.`, usos: [] });
  }
  return { lineas, ultima: l };
}
if (process.env.SESION) {
  const real = await leerTranscript(process.env.SESION);
  ponerConversacion(real);
  console.log(`sesión de verdad: ${sesionLarga.length} turnos y ${historias["s-1"].length} piezas, de ${real.ultima} líneas`);
}

function estadosDe(conv) {
  const estados = {};
  const sesiones = {};
  for (const w of conv.trabajos) {
    const clave = `${w.arranque}:${w.panel}`;
    const desde = abiertas.get(clave);
    estados[clave] = w.arranque !== ARRANQUE || !desde ? "cerrada" : Date.now() - desde > 20000 ? "pregunta" : "trabajando";
    if (w.sesion) sesiones[clave] = w.sesion;
  }
  return estados;
}

function contestar(conv, texto) {
  const t = texto.toLowerCase();
  enCurso.set(conv.id, { pensando: true, paso: "Mirando tus proyectos", texto, aviso: null, error: null });
  setTimeout(() => {
    if (t.includes("error") && !yaFallo) {
      yaFallo = true;
      enCurso.set(conv.id, { pensando: false, paso: "", texto, aviso: null, error: "claude devolvió error: te has quedado sin cuota de esta semana" });
      return;
    }
    const n = conv.turnos.length + 1;
    if (t.includes("pregunta")) {
      conv.turnos.push({ n, rol: "conserje", texto: "¿Cuál de los dos radares? Tienes **radar-bot** y **launlab**. Dime cuál y lo abro.", resumen: "", cuando: ahora() });
    } else {
      conv.turnos.push({ n, rol: "conserje", texto: "Son dos trabajos distintos, así que abro dos sesiones:\n\n- una en **Adeorq** para el scroll\n- otra en **radar-bot** para las caídas\n\nTe aviso cuando alguna te pregunte algo.", resumen: "", cuando: ahora() });
      for (const [panel, carpeta, modelo, encargo, porque] of [
        [1, "C:\\proyectos\\Adeorq", "opus", "Que el scroll de las terminales no salte al cambiar el ancho", "Es de los de juicio: si sale mal y no se nota, sale caro."],
        [2, "C:\\proyectos\\crypto\\radar-bot", "sonnet", "Encontrar por qué el radar se cae cada dos horas, sin tocar el bot en marcha", "Es oficio del día a día."],
      ]) {
        conv.trabajos.push({ panel, cli: "claude", modelo, carpeta, encargo, eligio: conv.router ? "router" : "tu", porque, turno: n, sesion: `s-${panel}`, arranque: ARRANQUE, abierto: ahora() });
        abiertas.set(`${ARRANQUE}:${panel}`, Date.now());
      }
    }
    enCurso.set(conv.id, { pensando: false, paso: "", texto, aviso: null, error: null });
  }, 3000);
}

function json(res, estado, v) {
  res.writeHead(estado, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(v));
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    let cuerpo = "";
    req.on("data", (d) => (cuerpo += d));
    req.on("end", async () => {
      const v = cuerpo ? JSON.parse(cuerpo) : {};
      if (url.pathname === "/" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        const pagina = fs.readFileSync(PAGINA, "utf8");
        return res.end(INGLES ? pagina.replace('<html lang="es">', '<html lang="en">') : pagina);
      }
      if (url.pathname === "/voz.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        return res.end(fs.readFileSync(path.join(RAIZ, "src-tauri", "src", "voz", "voz.js"), "utf8"));
      }
      if (url.pathname === "/api/emparejar") {
        if (v.codigo === "123456") return json(res, 200, { clave: CLAVE, nombre: v.nombre });
        if (codigoOtro && Date.now() >= codigoOtro.hasta) {
          codigoOtro = null;
          return json(res, 403, { error: "El código ha caducado: pide otro en Ajustes > Móvil." });
        }
        if (codigoOtro && v.codigo === codigoOtro.valor) {
          const { porUnRato } = codigoOtro;
          codigoOtro = null;
          const clave = `otra-${crypto.randomBytes(12).toString("hex")}`;
          otrasClaves.set(clave, v.nombre);
          // «Por un rato», como movil.rs: se olvida solo a las ocho horas.
          fichas.set(clave, { creado: ahora(), visto: ahora(), ...(porUnRato ? { hasta: ahora() + 8 * 3600 } : {}) });
          console.log(`emparejado otro aparato: ${v.nombre}`);
          return json(res, 200, { clave, nombre: v.nombre });
        }
        if (codigoOtro && ++codigoOtro.fallos >= 5) {
          codigoOtro = null;
          return json(res, 403, { error: "Demasiados intentos: pide otro código en Ajustes > Móvil." });
        }
        return json(res, 403, { error: "Ese código no es." });
      }
      // El service worker de los avisos, en corto: lo de verdad está en `movil.rs`.
      if (url.pathname === "/sw.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        return res.end(`self.addEventListener("push", (e) => { const d = e.data ? e.data.json() : {}; e.waitUntil(self.registration.showNotification(d.titulo || "Adeo", { body: d.cuerpo || "" })); });`);
      }
      // Los bancos de esta carpeta, para lanzarlos sin volcarlos enteros en la
      // conversación de quien prueba: se piden aquí y se evalúan, en vez de
      // pasarlos por `filename`. Solo los `.js` de al lado, por su nombre.
      const banco = /^\/laboratorio\/([a-z-]+\.js)$/.exec(url.pathname);
      if (banco && req.method === "GET") {
        const ruta = path.join(RAIZ, "scripts", "laboratorio", banco[1]);
        if (!fs.existsSync(ruta)) return json(res, 404, { error: "Ese banco no existe." });
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(fs.readFileSync(ruta, "utf8"));
      }
      if (!url.pathname.startsWith("/api/")) return json(res, 404, { error: "Aquí no hay nada." });
      const llave = (req.headers.authorization || "").replace(/^Bearer /, "");
      caducar();
      // El vídeo no lleva la clave, lleva el pase que dio la lista (`video_compartido`).
      const conPase = url.pathname === "/api/compartido/video" && url.searchParams.get("pase") === "de-mentira";
      if (!((llave === CLAVE && !olvidado) || otrasClaves.has(llave) || conPase)) return json(res, 401, { error: "Este aparato no está emparejado." });
      const nombreDe = otrasClaves.get(llave) ?? "Android";
      if (fichas.has(llave)) fichas.get(llave).visto = ahora();
      const id = url.searchParams.get("id") || v.id;
      switch (url.pathname) {
        // El modo dormir: tarda como un PC de verdad con tres monitores. `/api/sembrar-dormir`
        // cambia lo que contesta (`{ disponible, puesto, pantallas, tarda, falla, brillo }`).
        case "/api/dormir": {
          const como = () => ({ disponible: dormir.disponible, puesto: dormir.puesto, pantallas: dormir.puesto ? dormir.pantallas : null, desde: dormir.puesto ? dormir.desde : null, cambiando: dormir.cambiando });
          if (req.method === "GET") return json(res, 200, como());
          if (typeof v.puesto !== "boolean") return json(res, 400, { error: "Falta si se pone o se quita." });
          dormir.pedidos.push(v.puesto);
          dormir.cambiando = true;
          return setTimeout(() => {
            dormir.cambiando = false;
            if (dormir.falla) return json(res, 502, { error: dormir.falla });
            Object.assign(dormir, { puesto: v.puesto, desde: ahora() });
            json(res, 200, { ...como(), brillo: v.puesto ? null : dormir.brillo });
          }, dormir.tarda);
        }
        case "/api/sembrar-dormir":
          Object.assign(dormir, v);
          return json(res, 200, dormir);
        case "/api/aparatos":
          if (req.method !== "GET") return json(res, 405, { error: "Así no." });
          return json(res, 200, { aparatos: aparatosPara(llave) });
        case "/api/aparatos/quitar": {
          if (req.method !== "POST") return json(res, 405, { error: "Así no." });
          const quien = String(v.id || "");
          if (quien.length < 8 || !/^[0-9a-f]+$/i.test(quien)) return json(res, 400, { error: "Ese aparato no se reconoce." });
          const cuales = aparatosPara(llave).filter((d) => d.id.startsWith(quien));
          if (cuales.length !== 1) return json(res, cuales.length ? 400 : 404, { error: cuales.length ? "Ese aparato no se reconoce." : "Ese aparato ya no está emparejado." });
          if (cuales[0].este) return json(res, 400, { error: "Para olvidar este aparato, usa el último botón de Ajustes." });
          const suya = [CLAVE, ...otrasClaves.keys()].find((c) => idDe(c) === cuales[0].id);
          if (suya === CLAVE) olvidado = true;
          else otrasClaves.delete(suya);
          console.log(`«${nombreDe}» quitó a «${cuales[0].nombre}» desde Tus aparatos`);
          return json(res, 200, { aparatos: aparatosPara(llave) });
        }
        // Solo del banco: aparatos de antes, como los tres de octubre de Munir.
        // `[{ nombre, dias }]`: emparejados y vistos por última vez hace tantos días.
        case "/api/sembrar-aparatos":
          for (const a of v.aparatos || []) {
            const clave = `vieja-${crypto.randomBytes(12).toString("hex")}`;
            otrasClaves.set(clave, a.nombre);
            fichas.set(clave, { creado: ahora() - (a.dias + 1) * 86400, visto: ahora() - a.dias * 86400 });
          }
          return json(res, 200, { aparatos: aparatosPara(llave) });
        case "/api/yo":
          // `version` como `movil.rs`: el enlace de «Informar de un problema» la lleva.
          return json(res, 200, { nombre: nombreDe, avisos: avisosPrefs, version: "0.9.243" });
        case "/api/emparejar/codigo": {
          if (req.method !== "POST") return json(res, 405, { error: "Así no." });
          let valor;
          do valor = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
          while (valor === "123456");
          codigoOtro = { valor, hasta: Date.now() + vidaOtro * 1000, fallos: 0, porUnRato: v.siempre !== true };
          console.log(`«${nombreDe}» pidió un código para emparejar otro aparato`);
          return json(res, 200, { valor, quedan: vidaOtro, por_un_rato: codigoOtro.porUnRato });
        }
        // Solo del banco: que el «por un rato» que se llama así se acabe dentro de tantos segundos.
        case "/api/sembrar-caduca":
          for (const [c, n] of otrasClaves) if (n === v.nombre && fichas.get(c)?.hasta) fichas.get(c).hasta = ahora() + (Number(v.segundos) || 0);
          return json(res, 200, { aparatos: aparatosPara(llave) });
        // Solo del banco: la vida del próximo código, para verlo caducar.
        case "/api/sembrar-vida":
          vidaOtro = Number(v.segundos) || 600;
          return json(res, 200, { ok: true });
        case "/api/avisos": {
          const claves = ["preguntas", "terminadas", "programados", "tareas", "silencio"];
          if (claves.some((k) => k in v && typeof v[k] !== "boolean")) return json(res, 400, { error: "Eso no son avisos." });
          avisosPrefs = { ...avisosPrefs, ...Object.fromEntries(claves.filter((k) => k in v).map((k) => [k, v[k]])) };
          console.log(`avisos: ${JSON.stringify(avisosPrefs)}`);
          return json(res, 200, { ok: true, avisos: avisosPrefs });
        }
        case "/api/olvidarme":
          olvidado = true;
          console.log("el móvil se olvidó a sí mismo");
          return json(res, 200, { ok: true });
        case "/api/apariencia":
          return json(res, 200, {
            acento: aspecto.acento, opacidad: aspecto.opacidad, desenfoque: aspecto.desenfoque,
            fondo: aspecto.foto ? { video: false, version: aspecto.foto.version } : null,
          });
        case "/api/compartidos":
          return json(res, 200, { compartidos: compartidos.map((c) => ({ id: c.id, titulo: c.titulo, tipo: c.tipo, proyecto: c.proyecto, creado: c.creado, caduca: c.caduca, abierto: null, foto: Boolean(c.lista), contesta: c.contesta, ver: c.tipo === "video" ? `/api/compartido/video?id=${c.id}&pase=de-mentira` : undefined })) });
        // Como `video` en compartidos.rs: a trozos de 4 MB, y sin `Range` no cabe.
        case "/api/compartido/video": {
          const m = /^bytes=(\d+)-$/.exec(req.headers.range || "");
          if (!m) return json(res, 409, { error: "Este vídeo pesa más de 4 MB y se pide a trozos." });
          const desde = Number(m[1]);
          const trozo = VIDEO.subarray(desde, desde + 4 * 1024 * 1024);
          res.writeHead(206, { "Content-Type": "video/mp4", "Content-Range": `bytes ${desde}-${desde + trozo.length - 1}/${VIDEO.length}`, "Cache-Control": "no-store" });
          return res.end(trozo);
        }
        case "/api/compartidos/quitar":
          compartidos = compartidos.filter((c) => c.id !== v.id);
          return json(res, 200, { ok: true });
        case "/api/compartidos/vaciar":
          compartidos = [];
          return json(res, 200, { quitados: 1 });
        case "/api/compartidos/sembrar":
          compartidos = compartir(DE_FABRICA);
          return json(res, 200, { ok: true });
        case "/api/compartido/visto":
          return json(res, 200, { caduca: Date.now() + 3600000, abierto: Date.now() });
        case "/api/compartido/foto":
        case "/api/compartido": {
          const c = compartidos.find((x) => x.id === url.searchParams.get("id"));
          const deLista = url.pathname.endsWith("/foto");
          if (!c?.foto) return json(res, c ? 409 : 404, { error: "Eso ya no está compartido." });
          // Lo que tarda el Edge del PC: la foto que aún no está hecha, y siempre la captura de una web.
          const tarda = deLista ? (c.lista ? 0 : 900) : c.tipo === "web" ? 6000 : 0;
          return void setTimeout(() => {
            c.lista = true;
            res.writeHead(200, { "Content-Type": mimeDe(c.foto), "Cache-Control": "no-store" });
            res.end(fs.readFileSync(c.foto));
          }, tarda);
        }
        case "/api/fondo":
          if (!aspecto.foto) return json(res, 404, { error: "Tu PC no tiene foto de fondo." });
          res.writeHead(200, { "Content-Type": aspecto.foto.tipo, "Cache-Control": "no-store" });
          return res.end(aspecto.foto.bytes);
        // Solo del banco: el PC con foto y otro acento, o como venía (`{}`).
        case "/api/sembrar-aspecto":
          aspecto = {
            acento: v.acento ?? "#4d9fff", opacidad: v.opacidad ?? 60, desenfoque: v.desenfoque ?? 0,
            foto: v.foto ? { tipo: "image/png", bytes: pngDegradado(120, 180), version: String(v.foto) } : null,
          };
          return json(res, 200, { ok: true });
        // Solo del banco: lo que el PC sabe de los avisos de este móvil.
        case "/api/avisos-guardados":
          return json(res, 200, { avisos: avisosPrefs, olvidado });
        case "/api/lista":
          return json(res, 200, [...convs.values()].filter((c) => c.turnos.length).map((c) => ({ id: c.id, titulo: c.titulo, cuando: c.turnos.at(-1).cuando, trabajos: c.trabajos.length, ...(c.trabajos.length ? { carpeta: c.trabajos.at(-1).carpeta } : {}) })));
        case "/api/conversacion": {
          const c = nueva(id);
          return json(res, 200, { conversacion: c, vivo: { estados: estadosDe(c), sesiones: {}, en_curso: enCurso.get(id) ?? null } });
        }
        case "/api/enviar": {
          const c = nueva(id);
          // Como movil.rs: a Adeo le llega con la marca del móvil; el título, sin ella.
          const texto = conMarca(v.texto);
          if (!(c.turnos.at(-1)?.rol === "tu" && c.turnos.at(-1)?.texto === texto)) {
            c.turnos.push({ n: c.turnos.length + 1, rol: "tu", texto, resumen: "", cuando: ahora() });
          }
          if (!c.titulo) c.titulo = v.texto.replace(/^\[móvil\] /, "").slice(0, 60);
          contestar(c, texto);
          return json(res, 202, { ok: true });
        }
        case "/api/mejorar":
          return setTimeout(() => json(res, 200, { texto: "Dos encargos, por orden:\n1. El radar se cae cada dos horas: busca la causa.\n2. El scroll de las terminales: mira qué pasa." }), 600);
        case "/api/router":
          nueva(id).router = v.encendido;
          return json(res, 200, { ok: true });
        // Como `conserje_olvidar`: el fichero de la conversación se borra.
        case "/api/olvidar":
          convs.delete(v.id);
          return json(res, 200, { ok: true });
        // Como `programados_listar`: uno que se lanza ahora, uno que salió bien,
        // uno apagado y uno que paró el freno.
        case "/api/programados":
          return json(res, 200, {
            puede: true,
            reloj: true,
            encargos: [
              { id: "p1", nombre: "Repaso de la mañana", cwd: "C:\\proyectos\\Adeorq", cli: "claude", cuando: { tipo: "semanal", dias: [1, 2, 3, 4, 5], hora: "09:00" }, activo: true, ultima: Date.now() - 3600000, ultimas: [{ cuando: Date.now() - 3600000, resultado: "hecho", detalle: "" }], corrida: null, cortado: null },
              { id: "p2", nombre: "Mirar la cuota", cwd: "C:\\proyectos", cli: "codex", cuando: { tipo: "cada", horas: 6 }, activo: true, ultima: Date.now() - 60000, ultimas: [], corrida: { inicio: Date.now() - 60000, panel: 1 }, cortado: null },
              { id: "p3", nombre: "Limpiar el scratchpad", cwd: "C:\\proyectos", cli: "claude", cuando: { tipo: "semanal", dias: [7], hora: "20:00" }, activo: false, ultima: 0, ultimas: [], corrida: null, cortado: null },
              { id: "p4", nombre: "Subir las fotos", cwd: "C:\\proyectos\\Webs", cli: "claude", cuando: { tipo: "semanal", dias: [1, 3, 5], hora: "18:30" }, activo: true, ultima: Date.now() - 86400000, ultimas: [{ cuando: Date.now() - 86400000, resultado: "fallo", detalle: "no contestó" }], corrida: null, cortado: { cuando: Date.now() - 86400000, motivo: "tres fallos seguidos" } },
            ],
          });
        // Como la ventana (`atenderPedido`, clase «uso»): una que dice su
        // gasto, una casi llena, una que no lo dice y una sin sesión.
        // Con las ventanas de cada cuenta, como `ventanasDe` (lib/movil.ts): la
        // de Principal se renueva en dos horas y su semana el próximo lunes.
        case "/api/uso": {
          const hora = 3_600_000;
          const lunes = (() => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0, 0, 0); return d.getTime(); })();
          return json(res, 200, {
            cuentas: [
              { nombre: "Principal", programa: "Claude Code", agente: true, instalada: true, conectada: true, gastado: 52, plan: "max",
                ventanas: [{ clave: "sesión", modelo: null, gastado: 37, renueva: Date.now() + 2 * hora + 60_000 }, { clave: "semana", modelo: null, gastado: 52, renueva: lunes }] },
              { nombre: "CCC", programa: "Claude Code", agente: true, instalada: true, conectada: true, gastado: 91, plan: "pro",
                ventanas: [{ clave: "sesión", modelo: null, gastado: 91, renueva: Date.now() + 40 * 60_000 }, { clave: "semana", modelo: "Fable", gastado: 64, renueva: lunes }] },
              { nombre: "Codex", programa: "Codex", agente: true, instalada: true, conectada: true, gastado: null, plan: null },
              { nombre: "Gemini", programa: "Gemini CLI", agente: true, instalada: true, conectada: false, gastado: null, plan: null },
            ],
          });
        }
        case "/api/cerebro":
          if (!["haiku", "sonnet", "opus"].includes(v.cerebro)) return json(res, 400, { error: "No es de la lista." });
          nueva(id).cerebro = v.cerebro;
          return json(res, 200, { ok: true });
        // Los avisos: la clave pública del ejemplo de la RFC 8291 (un punto
        // P-256 válido, que el navegador comprueba) y la suscripción guardada.
        case "/api/push/clave":
          return json(res, 200, { clave: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8" });
        case "/api/push/suscribir":
          if (!String(v.endpoint || "").startsWith("https://") || !v.p256dh || !v.auth) return json(res, 400, { error: "La suscripción no está completa." });
          console.log(`suscrito a avisos: ${v.endpoint.slice(0, 60)}…`);
          return json(res, 200, { ok: true });
        case "/api/push/olvidar":
          console.log("avisos quitados");
          return json(res, 200, { ok: true });
        case "/api/fijo":
          if (v.modelo && !["haiku", "sonnet", "opus"].includes(v.modelo)) return json(res, 400, { error: "No es de la lista." });
          nueva(id).fijo = v.modelo;
          return json(res, 200, { ok: true });
        // Las pastillas del PC (2026-10-21), como `conserje_pensadores` y la
        // clase «programas» de la ventana: Gemini sin instalar, para ver que no sale.
        case "/api/programas":
          return json(res, 200, {
            pensadores: [
              { id: "claude", modelos: { haiku: "haiku", sonnet: "sonnet", opus: "opus" }, instalado: true },
              { id: "codex", modelos: { haiku: "gpt-5.6-luna", sonnet: "gpt-5.6-terra", opus: "gpt-6-luna" }, instalado: true },
              { id: "gemini", modelos: { haiku: "flash-lite", sonnet: "flash", opus: "pro" }, instalado: false },
            ],
            programas: [
              { id: "claude", nombre: "Claude", modelo: true },
              { id: "codex", nombre: "Codex", modelo: true },
              { id: "agy", nombre: "Antigravity", modelo: false },
            ],
          });
        case "/api/pensador":
          if (!["claude", "codex", "gemini"].includes(v.pensador)) return json(res, 400, { error: "No es de la lista." });
          nueva(id).pensador = v.pensador === "claude" ? "" : v.pensador;
          console.log(`pensador: ${v.pensador}`);
          return json(res, 200, { ok: true });
        case "/api/programa":
          if (!/^[a-z0-9-]{0,24}$/.test(String(v.programa))) return json(res, 400, { error: "No es un programa." });
          nueva(id).programa = v.programa;
          console.log(`programa: ${v.programa || "router"}`);
          return json(res, 200, { ok: true });
        // Abrir una sesión en el PC (2026-10-21), como las clases «proyectos» y
        // «abrir» de la ventana: solo en uno de estos proyectos y con un programa
        // de la lista; la nueva sale en `terminales` como cualquier otra.
        case "/api/proyectos":
          return json(res, 200, { proyectos: PROYECTOS });
        case "/api/abrir": {
          if (!["claude", "codex", "agy"].includes(v.cli)) return json(res, 502, { error: "Ese programa no está instalado en el PC." });
          const p = PROYECTOS.find((x) => x.carpeta.toLowerCase() === String(v.carpeta || "").toLowerCase());
          if (!p) return json(res, 502, { error: "Esa carpeta no es uno de tus proyectos." });
          const panel = Math.max(...terminales.map((t) => t.panel)) + 1;
          const texto = String(v.texto || "").trim();
          terminales.push({ panel, nombre: v.cli, carpeta: p.carpeta, agente: true, modelo: v.cli === "claude" ? "Opus 5.5" : null, estado: texto ? "a_medias" : "", sesion: null });
          pantallas.set(panel, texto ? [`❯ ${texto}`, "", "● Mirando el proyecto…"] : ["❯ "]);
          pedidasDesdeElMovil.push({ panel, cli: v.cli, carpeta: p.carpeta, texto });
          console.log(`abrir: ${v.cli} en ${p.nombre}${texto ? ` con «${texto}»` : ""}`);
          return json(res, 200, { panel, arranque: ARRANQUE });
        }
        case "/api/sesiones":
          return json(res, 200, { sesiones: SESIONES });
        // Como la clase «seguir»: la que ya está abierta aquí se entra en ella,
        // la que está abierta fuera no se toca, y el resto nace en una terminal.
        case "/api/seguir": {
          const s = SESIONES.find((x) => x.id === v.id);
          if (!s) return json(res, 502, { error: "Esa sesión ya no está en tu PC." });
          if (s.panel) return json(res, 200, { panel: s.panel, arranque: ARRANQUE });
          if (s.viva) return json(res, 502, { error: "Esa sesión está abierta fuera de Adeorq: seguirla aquí la colgaría." });
          const panel = Math.max(...terminales.map((t) => t.panel)) + 1;
          const cli = s.programa.toLowerCase();
          terminales.push({ panel, nombre: s.titulo, carpeta: s.carpeta, agente: true, modelo: cli === "claude" ? "Opus 5.5" : null, estado: "", sesion: s.id });
          pantallas.set(panel, ["❯ "]);
          s.panel = panel;
          pedidasDesdeElMovil.push({ panel, seguida: s.id });
          console.log(`seguir: ${s.id} en la terminal ${panel}`);
          return json(res, 200, { panel, arranque: ARRANQUE });
        }
        // Solo del banco: lo que se abrió desde el móvil.
        case "/api/abiertas":
          return json(res, 200, { abiertas: pedidasDesdeElMovil });
        case "/api/parar":
          return json(res, 200, { ok: true });
        // Solo del banco: otro estado para una terminal, y con él la hora de su
        // transcript, que es lo que haría el PC al trabajar o al parar.
        case "/api/sembrar-estado": {
          const t = terminalDe(v.panel);
          if (!t) return json(res, 404, { error: "Esa terminal ya no está." });
          t.estado = String(v.estado);
          if (t.sesion) t.activo = Date.now();
          return json(res, 200, { ok: true });
        }
        // Solo del banco: una pregunta de Claude Code de verdad en esa terminal
        // («doble» o «permiso», ver `pantallaDelMenu`).
        case "/api/sembrar-pregunta": {
          const t = terminalDe(v.panel);
          if (!t) return json(res, 404, { error: "Esa terminal ya no está." });
          recortados.delete(t.panel);
          if (["recortado", "color"].includes(v.cual)) {
            await recortar(t, v.cual);
            Object.assign(recortados.get(t.panel), { sordo: v.sordo === true, suelta: v.suelta === true });
            return json(res, 200, { ok: true });
          }
          menus.set(t.panel, { cual: String(v.cual), paso: "q1", cursor: 1, q1: null, marcadas: new Set(), recibido: [], hecho: null });
          t.estado = "pregunta";
          pintarMenu(t);
          return json(res, 200, { ok: true });
        }
        // Solo del banco: la pantalla entera de una terminal y su estado, para lo
        // que no es un menú (una respuesta terminada con una lista).
        case "/api/sembrar-pantalla": {
          const t = terminalDe(v.panel);
          if (!t) return json(res, 404, { error: "Esa terminal ya no está." });
          menus.delete(t.panel);
          escrito.delete(t.panel);
          t.estado = String(v.estado);
          // «quieta»: cambia lo que se ve sin que su agente escriba nada.
          if (t.sesion && !v.quieta) t.activo = Date.now();
          pantallas.set(t.panel, v.filas.map(String));
          return json(res, 200, { ok: true });
        }
        // Solo del banco: lo que le llegó a la de 9 filas, y lo que acabó en su cola.
        case "/api/recortado-hecho": {
          const c = recortados.get(Number(url.searchParams.get("panel")));
          return json(res, 200, c ? { recibido: c.recibido, elegidas: c.elegidas.map((e) => e.texto || e.n), mensajes: c.mensajes } : {});
        }
        case "/api/menu-hecho": {
          const m = menus.get(Number(url.searchParams.get("panel")));
          return json(res, 200, m ? { recibido: m.recibido, hecho: m.hecho, paso: m.paso, marcadas: [...m.marcadas] } : { recibido: [], hecho: null });
        }
        case "/api/terminales":
          return json(res, 200, { terminales, arranque: ARRANQUE, raiz: "C:\\proyectos" });
        case "/api/historia": {
          const piezas = historias[url.searchParams.get("id")];
          if (!piezas) return json(res, 404, { error: "esa conversación no está en el disco" });
          if (url.searchParams.has("antes")) return json(res, 200, loDeAntes("piezas", Number(url.searchParams.get("antes"))));
          return json(res, 200, loQueCambia(piezas, "piezas", "p", url.searchParams));
        }
        // Como `/api/logo` en movil.rs: solo lo que cuelga de la carpeta madre, y
        // de los proyectos de mentira solo Adeorq tiene logo.
        case "/api/logo":
          if (url.searchParams.get("proyecto") !== "Adeorq") return json(res, 404, { error: "Ese proyecto no tiene logo." });
          res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
          return res.end(pngDegradado(32, 32));
        case "/api/terminal": {
          const t = terminalDe(url.searchParams.get("panel"));
          if (!t) return json(res, 404, { error: "Esa terminal ya no está." });
          const otro = deOtroArranque(url.searchParams.get("arranque"));
          if (otro) return json(res, otro[0], { error: otro[1] });
          const linea = MODOS[modo.get(t.panel) ?? 0];
          // Como la ventana (`lib/movil.ts`): qué programa es, a qué modelos se
          // cambia en marcha y si tiene modos. Codex no cambia de modelo en vivo.
          const cli = cliDe(t);
          const modelos = cli === "claude" ? ["haiku", "sonnet", "opus", "fable"].map((a) => ({ alias: a, nombre: ULTIMOS[a] })) : [];
          const recortado = recortados.get(t.panel);
          const dialogo = recortado && await dialogoEntero(recortado);
          const filas = recortado ? recortado.pintar() : [...(pantallas.get(t.panel) || []), ...(linea ? [linea] : [])];
          // Las de agente, con color como las manda la ventana (`historiaConColor`):
          // el «●» de cada paso en verde y su nombre en negrita, lo de debajo tenue,
          // el giro en ámbar y el «❯» en azul. Y en pantalla alternativa.
          const trozos = cli === "claude" ? filas.map((f) => {
            if (/^● /.test(f)) return [["●", "#4eba65", 0], [f.slice(1), "", 1]];
            if (/^\s+⎿/.test(f)) return [[f, "#999999", 2]];
            if (/^· /.test(f)) return [[f, "#ffc107", 0]];
            if (/^❯/.test(f)) return [["❯", "#b1b9f9", 0], [f.slice(1), "", 0]];
            return [[f, "", 0]];
          }) : undefined;
          const esfuerzos = cli === "claude" ? ["low", "medium", "high", "xhigh", "max"] : [];
          return json(res, 200, { ...t, cli, modelos, esfuerzos, modos: cli === "claude", alterna: t.agente, filas, ...(dialogo ? { dialogo } : {}), ...(trozos ? { trozos } : {}) });
        }
        // Como la ventana: lo hace el panel del PC; aquí se apunta para el banco.
        case "/api/terminal/traspaso": {
          if (!["compactar", "nueva"].includes(v.que)) return json(res, 400, { error: "Eso no se le pide a una terminal." });
          const otro = deOtroArranque(v.arranque);
          if (otro) return json(res, otro[0], { error: otro[1] });
          const t = terminalDe(v.panel);
          if (!t) return json(res, 404, { error: "Esa terminal ya no está." });
          traspasos.push(`${t.panel}:${v.que}`);
          return json(res, 202, { ok: true });
        }
        // Solo del banco: lo que se pidió compactar o rehacer.
        case "/api/traspasos":
          return json(res, 200, traspasos);
        case "/api/terminal/modelo": {
          // El modelo o el esfuerzo, uno por petición, como en movil.rs.
          const ESF = ["low", "medium", "high", "xhigh", "max"];
          if (v.esfuerzo !== undefined && (v.modelo !== undefined || !ESF.includes(v.esfuerzo))) return json(res, 400, { error: "Ese esfuerzo no se pide desde el móvil." });
          if (v.esfuerzo === undefined && !["haiku", "sonnet", "opus", "fable"].includes(v.modelo)) return json(res, 400, { error: "Ese modelo no se pide desde el móvil." });
          const otro = deOtroArranque(v.arranque);
          if (otro) return json(res, otro[0], { error: otro[1] });
          const t = terminalDe(v.panel);
          if (!t) return json(res, 404, { error: "Esa terminal ya no está." });
          if (cliDe(t) !== "claude") return json(res, 409, { error: "Esta terminal no cambia de modelo en marcha." });
          if (v.esfuerzo) {
            t.esfuerzo = v.esfuerzo;
            pantallas.get(t.panel)?.push(`❯ /effort ${v.esfuerzo}`, `  ⎿  Set effort level to ${v.esfuerzo}`);
            console.log(`esfuerzo en ${t.panel}: ${v.esfuerzo}`);
            return json(res, 202, { ok: true });
          }
          // Como Claude Code: el alias lleva al último de esa familia, y desde
          // ahí la terminal dice su nombre con la versión.
          t.modelo = ULTIMOS[v.modelo];
          pantallas.get(t.panel)?.push(`❯ /model ${v.modelo}`, `  ⎿  Set model to ${t.modelo}`);
          console.log(`modelo en ${t.panel}: ${v.modelo}`);
          return json(res, 202, { ok: true });
        }
        case "/api/terminal/escribir": {
          const t = terminalDe(v.panel);
          if (!t) return json(res, 404, { error: "Esa terminal ya no está." });
          const otro = deOtroArranque(v.arranque);
          if (otro) return json(res, otro[0], { error: otro[1] });
          // La respuesta a un menú (`menu`) va tal cual; un mensaje, con la marca
          // (movil.rs), y con un menú en pantalla no se manda (la ventana, lib/movil.ts).
          const menu = v.menu === true;
          const texto = menu ? v.texto : conMarca(v.texto);
          // La hora de este PC en segundos enteros, como movil.rs.
          const hora = Math.floor(Date.now() / 1000) * 1000;
          const recortado = recortados.get(t.panel);
          if (recortado) {
            const error = await contestarRecortado(t, recortado, v);
            if (error) return json(res, 502, { error });
            if (!menu) recortado.mandar(texto);
            return json(res, 202, { ok: true, hora });
          }
          if (!menu && menus.get(t.panel) && !menus.get(t.panel).hecho) {
            return json(res, 502, { error: "La terminal te está preguntando con un menú: elige una de sus opciones." });
          }
          if (teclearEnMenu(t, texto)) {
            escrito.set(t.panel, texto);
            return json(res, 202, { ok: true, hora });
          }
          const f = pantallas.get(t.panel);
          f[f.length - 1] += texto;
          f.push("", `● (el agente leyó: ${texto})`, "", "❯ ");
          escrito.set(t.panel, texto);
          console.log(`escrito en ${t.panel}: ${texto}`);
          // Como `marcar_habladas` (decisiones.rs): escribirle a una terminal
          // cierra lo que te hubiera preguntado.
          for (const d of decisiones) {
            if (d.panel === t.panel && d.arranque === ARRANQUE && !d.respuesta && !d.descartada && !d.resuelta && !d.hablada) d.hablada = Date.now();
          }
          return json(res, 202, { ok: true, hora });
        }
        case "/api/escrito":
          return json(res, 200, { texto: escrito.get(Number(url.searchParams.get("panel"))) ?? null });
        case "/api/terminal/tecla": {
          if (!["esc", "shift+tab", "right"].includes(v.tecla)) return json(res, 400, { error: "Esa tecla no se manda desde el móvil." });
          const otro = deOtroArranque(v.arranque);
          if (otro) return json(res, otro[0], { error: otro[1] });
          const f = pantallas.get(Number(v.panel));
          if (!f) return json(res, 404, { error: "Esa terminal ya no está." });
          if (teclearEnMenu(terminalDe(v.panel), null, v.tecla)) return json(res, 202, { ok: true });
          if (v.tecla === "shift+tab") {
            modo.set(Number(v.panel), ((modo.get(Number(v.panel)) ?? 0) + 1) % MODOS.length);
            return json(res, 202, { ok: true });
          }
          f.push(`(tecla: ${v.tecla})`, "❯ ");
          console.log(`tecla en ${v.panel}: ${v.tecla}`);
          return json(res, 202, { ok: true });
        }
        // Los adjuntos, a trozos como en `guardar_trozo`: se cuentan los bytes y
        // con el último se contesta la ruta donde quedaría en el PC.
        case "/api/adjuntar": {
          const s = subidas.get(v.id) || { siguiente: 0, bytes: 0 };
          if (v.parte === 0) Object.assign(s, { siguiente: 0, bytes: 0 });
          if (v.parte !== s.siguiente || !v.datos) return json(res, 400, { error: "Ese trozo no toca ahora: vuelve a adjuntarlo." });
          s.siguiente++;
          s.bytes += Buffer.from(v.datos, "base64").length;
          subidas.set(v.id, s);
          if (s.siguiente < v.total) return json(res, 200, { ok: true });
          subidas.delete(v.id);
          const ruta = `C:\\Users\\Muni\\AppData\\Local\\Adeorq\\pastes\\movil-${Date.now()}-${String(v.nombre).replace(/[^A-Za-z0-9._-]/g, "_")}`;
          adjuntos.push({ ruta, bytes: s.bytes });
          console.log(`adjunto: ${ruta} (${s.bytes} bytes)`);
          return json(res, 200, { ruta });
        }
        case "/api/adjuntos":
          return json(res, 200, adjuntos);
        case "/api/decisiones":
          return json(res, 200, { decisiones: decisiones
            .slice()
            .sort((a, b) => cerrada(a) - cerrada(b) || b.creada - a.creada)
            .map((d) => ({
              id: d.id, titulo: d.titulo, proyecto: d.proyecto, panel: d.panel, creada: d.creada, preguntas: d.preguntas.length,
              contestada: Boolean(d.respuesta), vigencia: vigenciaDe(d), se_teclea: seTeclea(d),
              cerrada: d.respuesta?.cuando ?? d.descartada ?? d.resuelta?.cuando ?? d.hablada ?? null,
            })), escudo: esperanPin, ahora: Date.now() });
        // Lo que el escudo tiene esperando el PIN (`escudo_pendientes`): desde aquí, solo el «no».
        case "/api/escudo/no": {
          const i = esperanPin.findIndex((p) => p.id === v.id);
          if (i < 0) return json(res, 409, { error: "Eso ya no está esperando." });
          esperanPin.splice(i, 1);
          noesEscudo.push(v.id);
          return json(res, 200, { ok: true });
        }
        // Lo tuyo de hoy (`tareas.rs`), lo que se contesta y lo que falla: del banco (`movil-tarea.js`).
        case "/api/sembrar-tareas":
          Object.assign(tareas, { de: v.tareas, falla: v.falla ?? "", contestadas: [] });
          return json(res, 200, { ok: true });
        case "/api/tareas-contestadas":
          return json(res, 200, tareas.contestadas);
        case "/api/tarea": {
          const t = tareas.de.find((x) => x.clave === url.searchParams.get("clave"));
          return t ? json(res, 200, t) : json(res, 404, { error: "Eso ya no está en tu lista." });
        }
        case "/api/tarea/contestar":
          if (tareas.falla) return json(res, 502, { error: tareas.falla });
          tareas.contestadas.push(v);
          return json(res, 200, { ok: true });
        // Solo del banco (`movil-escudo.js`).
        case "/api/sembrar-escudo":
          esperanPin.splice(0, esperanPin.length, ...v.escudo);
          return json(res, 200, { ok: true });
        case "/api/noes-escudo":
          return json(res, 200, noesEscudo);
        // Con `si`, como en movil.rs: «igual» si la firma es la de ahora, que la
        // página la vigila cada 6 s mientras la tiene abierta.
        case "/api/decision": {
          const d = decisiones.find((x) => x.id === url.searchParams.get("id"));
          if (!d) return json(res, 404, { error: "Esa decisión ya no está." });
          const entera = { ...d, vigencia: vigenciaDe(d), se_teclea: seTeclea(d) };
          const firma = crypto.createHash("sha1").update(JSON.stringify(entera)).digest("hex").slice(0, 16);
          if (!url.searchParams.has("si")) return json(res, 200, { ...entera, firma });
          const igual = url.searchParams.get("si") === firma;
          pedidasDecision.push(igual ? "igual" : "entera");
          return json(res, 200, igual ? { firma, igual: true } : { ...entera, firma });
        }
        case "/api/pedidas-decision":
          return json(res, 200, pedidasDecision);
        // Solo del banco: cómo contesta el próximo «responder». `espera` (ms)
        // apunta la respuesta y tarda en contestar, como movil.rs esperando a la
        // ventana para teclearla (`ESPERA_VENTANA`, hasta 20 s); `pierde` la
        // apunta y corta sin contestar, como una red que se cae a la vuelta;
        // `cuelga` ni la apunta ni contesta, como un PC que se queda a medias.
        case "/api/sembrar-responder":
          alResponder = { espera: Number(v.espera) || 0, pierde: v.pierde === true, cuelga: v.cuelga === true };
          return json(res, 200, { ok: true });
        // Solo del banco: se cierra una terminal, y lo que preguntó se queda sin nadie.
        case "/api/sembrar-cerrar-terminal": {
          const i = terminales.findIndex((t) => t.panel === Number(v.panel));
          if (i >= 0) terminales.splice(i, 1);
          return json(res, 200, { ok: i >= 0 });
        }
        // Como `/api/decision/imagen` de movil.rs: por el id de la decisión y su número, nunca una ruta.
        case "/api/decision/imagen": {
          const k = `${url.searchParams.get("id")}:${url.searchParams.get("n")}`;
          pedidasImagen.push(k);
          const foto = imagenesDec.get(k);
          if (!foto) return json(res, 404, { error: "Esa imagen ya no está." });
          const servir = () => {
            res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
            res.end(foto);
          };
          return tardaImagenes ? void setTimeout(servir, tardaImagenes) : servir();
        }
        case "/api/pedidas-imagen":
          return json(res, 200, pedidasImagen);
        // Solo del banco: una decisión recién pedida por una terminal abierta.
        // Con `imagenes` ([{ n, ancho, alto }]) el doble hace un PNG de ese tamaño
        // para cada una, y `tardaImagenes` (ms) las sirve con retraso, como un
        // móvil por datos: la pantalla tiene que guardarles el sitio.
        case "/api/sembrar-decision":
          for (const f of v.imagenes ?? []) imagenesDec.set(`${v.id}:${f.n}`, pngDegradado(f.ancho, f.alto));
          if ("tardaImagenes" in v) tardaImagenes = Number(v.tardaImagenes) || 0;
          decisiones.push({
            id: v.id, titulo: v.titulo, proyecto: v.proyecto, panel: v.panel, arranque: ARRANQUE, creada: Date.now(),
            contexto: v.contexto,
            preguntas: v.preguntas ?? [{ id: "A", titulo: "¿Sí o no?", opciones: [{ texto: "Sí" }, { texto: "No" }] }],
            // Le escribiste a su terminal a esa hora (ms): para ver cuándo se pliega.
            ...(v.hablada ? { hablada: v.hablada } : {}),
          });
          return json(res, 200, { ok: true });
        // Solo del banco: lo que hace `close_decision` (o `replaces`) del MCP.
        case "/api/resolver-decision": {
          const d = decisiones.find((x) => x.id === v.id);
          if (!d) return json(res, 404, { error: "Esa decisión ya no está." });
          if (!d.respuesta && !d.descartada) d.resuelta ??= { cuando: Date.now(), como: v.como || "", ...(v.sustituta ? { sustituta: v.sustituta } : {}) };
          return json(res, 200, { ok: true });
        }
        // Como `descartar` y `aviso_de_descarte` (decisiones.rs): a la terminal
        // que seguía esperándola se le escribe que no espere; a las demás, nada.
        case "/api/decision/descartar": {
          const d = decisiones.find((x) => x.id === v.id);
          if (!d) return json(res, 404, { error: "Esa decisión ya no está." });
          if (d.respuesta) return json(res, 409, { error: "Esa decisión ya está contestada." });
          const avisada = vigenciaDe(d) === "viva";
          if (!d.resuelta) d.descartada ??= Date.now();
          if (avisada) escrito.set(d.panel, conMarca(`Munir ha descartado la decisión «${d.titulo}» (${d.id}) sin contestarla: no esperes respuesta.`));
          console.log(`decisión ${d.id} descartada${avisada ? `, y se le dice al panel ${d.panel}` : ""}`);
          return json(res, 200, { ok: true, avisada, panel: d.panel });
        }
        case "/api/decision/responder": {
          const d = decisiones.find((x) => x.id === v.id);
          if (!d) return json(res, 400, { error: "Esa decisión ya no está." });
          if (d.respuesta) return json(res, 409, { error: "Esa decisión ya está contestada." });
          if (d.resuelta) return json(res, 409, { error: "Esa decisión ya no espera respuesta: el agente la dio por resuelta." });
          if (d.descartada) return json(res, 400, { error: "Esa decisión está descartada." });
          for (const q of d.preguntas) {
            const e = v.elecciones?.[q.id] || {};
            if (e.opcion && (e.opcion < 1 || e.opcion > q.opciones.length)) return json(res, 400, { error: `La pregunta ${q.id} no tiene opción ${e.opcion}.` });
            if (!e.opcion && !e.texto) return json(res, 400, { error: `Falta contestar la pregunta ${q.id}.` });
          }
          if (alResponder?.cuelga) {
            alResponder = null;
            return;
          }
          // Como `a_teclear` y la ventana: se teclea en su terminal si es de
          // este arranque y sigue abierta; si no, se guarda y nada más.
          const entregada = seTeclea(d);
          d.respuesta = { cuando: Date.now(), desde: "el banco", entregada, elecciones: v.elecciones };
          if (entregada) escrito.set(d.panel, conMarca(`Munir ha contestado a «${d.titulo}» (decisión ${d.id}): ${JSON.stringify(v.elecciones)}`));
          console.log(`decisión ${d.id} contestada: ${JSON.stringify(v.elecciones)}`);
          const como = alResponder;
          alResponder = null;
          if (como?.pierde) return void req.socket.destroy();
          const fin = () => json(res, 200, { ok: true, entregada, panel: d.panel });
          return como?.espera ? void setTimeout(fin, como.espera) : fin();
        }
        case "/api/sesion":
          // Codex no escribe en `~/.claude`: su sesión no está en el disco.
          if (url.searchParams.get("id") === "s-2") return json(res, 404, { error: "esa conversación no está en el disco" });
          // Con `si`, como `/api/sesion` en movil.rs: «igual» si la firma es la de ahora.
          if (url.searchParams.has("antes")) return json(res, 200, loDeAntes("turnos", Number(url.searchParams.get("antes"))));
          if (url.searchParams.has("si")) {
            const r = loQueCambia(sesionLarga, "turnos", "pos", url.searchParams);
            pedidasSesion.push(r.igual ? "igual" : "entera");
            return json(res, 200, r);
          }
          return json(res, 200, sesionLarga);
        // Solo del banco: una conversación larga inventada en el panel 1.
        case "/api/sembrar-larga": {
          const inventada = conversacionInventada(Number(v.mensajes) || 120);
          return json(res, 200, { ...ponerConversacion(inventada), turnos: turnosDe(inventada, Infinity, Infinity).map((t) => t.texto) });
        }
        // Solo del banco: la conversación de `SESION` como estaba en esa línea.
        case "/api/sembrar-hasta":
          return ponerHasta ? json(res, 200, ponerHasta(Number(v.linea) || Infinity)) : json(res, 409, { error: "Hace falta SESION." });
        // Solo del banco: un turno más en la conversación, como cuando el agente coge
        // de la cola lo que le mandaste o dice algo.
        case "/api/sembrar-turno":
          sesionLarga.push({ rol: v.rol, texto: v.texto, hora: v.hora ?? new Date().toISOString(), herramientas: [], pasos: [] });
          return json(res, 200, { ok: true });
        case "/api/pedidas-sesion":
          return json(res, 200, pedidasSesion);
        default:
          return json(res, 404, { error: "Aquí no hay nada." });
      }
    });
  })
  .listen(PUERTO, "127.0.0.1", () => console.log(`doble del móvil en http://127.0.0.1:${PUERTO}/`));
