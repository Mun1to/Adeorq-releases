// Lo que decide la sesión suprema cuando pide abrir una terminal.
//
// Nada de esto se puede probar abriendo la app: hay que tener un agente dentro
// pidiéndolo. Aquí se prueba lo único que puede salir mal de verdad, que es
// interpretar lo que escribe un modelo.
//
//   npx tsc scripts/supremo-check.ts --module commonjs --target es2022 \
//     --lib es2022,dom --esModuleInterop --skipLibCheck --outDir <tmp>
//   node <tmp>/scripts/supremo-check.js

import {
  ARRANCAN_CON_ENCARGO,
  carpetaDe,
  cliPedido,
  esfuerzoPedido,
  nombreDe,
  parteDeApertura,
  tituloDeCabecera,
  type PedidoMcp,
} from "../src/lib/supremo";
import { comandoDe } from "../src/lib/lanzar";
import { apuntarTecleado, lineaQueCuenta, recogerTecleados, tecleadoDe } from "../src/lib/claudeTecleado";
import { kindDeComando } from "../src/components/KindIcon";
import { sessionIdOf } from "../src/lib/comandos";

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${detalle ? ` — ${detalle}` : ""}`);
}

const PROYECTOS = [
  { name: "Adeorq", path: "C:\\proyectos\\Adeorq" },
  { name: "VoCript", path: "C:\\proyectos\\VoCript" },
];
const pedido = (p: Partial<PedidoMcp>): PedidoMcp => ({ peticion: 1, clase: "open_pane", ...p });

// --- qué CLI ---------------------------------------------------------------
ok("sin decir nada, claude", "cli" in cliPedido(undefined) && (cliPedido(undefined) as any).cli === "claude");
ok("vacio tambien es claude", (cliPedido("  ") as any).cli === "claude");
ok("mayusculas y espacios se limpian", (cliPedido("  Codex ") as any).cli === "codex");
ok(
  "el sufijo del paquete no es el CLI",
  (cliPedido("claude-code") as any).cli === "claude" && (cliPedido("codex_cli") as any).cli === "codex",
  "un modelo escribe el nombre del paquete con la misma intencion",
);
ok("uno que no existe se rechaza CON la lista", (() => {
  const r = cliPedido("chatgpt") as any;
  return !!r.error && r.error.includes("gemini");
})());
ok("shell vale: no todo puesto necesita modelo", (cliPedido("shell") as any).cli === "shell");
// Desde el 2026-10-06 (`1e1880c`) Codex y Gemini también arrancan con el encargo; este caso
// seguía esperando lo de antes y estuvo rojo doce días sin que se viera (el banco no salía en rojo).
// Kimi tiene `-p`, pero imprime la respuesta y no abre su interfaz: ese no (ver `providers.ts`).
ok(
  "admiten encargo al arrancar los que lo declaran, y Kimi no",
  ["claude", "codex", "gemini", "opencode", "agy"].every((c) => ARRANCAN_CON_ENCARGO.has(c)) &&
    !ARRANCAN_CON_ENCARGO.has("kimi") &&
    !ARRANCAN_CON_ENCARGO.has("shell"),
);

// --- dónde -----------------------------------------------------------------
ok(
  "una ruta entera se respeta tal cual",
  (carpetaDe(pedido({ cwd: "D:\\otra\\cosa" }), PROYECTOS) as any).cwd === "D:\\otra\\cosa",
);
ok(
  "un nombre de proyecto se traduce a su ruta",
  (carpetaDe(pedido({ project: "VoCript" }), PROYECTOS) as any).cwd === "C:\\proyectos\\VoCript",
);
ok(
  "sin distinguir mayusculas, que cada uno lo escribe a su manera",
  (carpetaDe(pedido({ project: "adeorq" }), PROYECTOS) as any).cwd === "C:\\proyectos\\Adeorq",
);
ok(
  "el NOMBRE puesto en cwd por error se busca igual",
  (carpetaDe(pedido({ cwd: "VoCript" }), PROYECTOS) as any).cwd === "C:\\proyectos\\VoCript",
  "abrir en una carpeta inventada es abrir en cualquier sitio",
);
ok(
  "un proyecto que no existe se dice, no se inventa",
  !!(carpetaDe(pedido({ project: "Fantasma" }), PROYECTOS) as any).error,
);
ok("sin nada, se pide", !!(carpetaDe(pedido({}), PROYECTOS) as any).error);
ok(
  "una ruta relativa con barra cuenta como ruta",
  (carpetaDe(pedido({ cwd: "./web" }), PROYECTOS) as any).cwd === "./web",
);

// --- cómo se llama ---------------------------------------------------------
ok(
  "sin nombre propio, proyecto y CLI",
  nombreDe(pedido({}), "C:\\proyectos\\Adeorq", "codex") === "Adeorq · codex",
);
ok(
  "con nombre propio, proyecto y nombre",
  nombreDe(pedido({ name: "tests" }), "C:\\proyectos\\Adeorq", "codex") === "Adeorq · tests",
);
ok(
  "el que ya dice su proyecto no lo repite",
  nombreDe(pedido({ name: "Orquio web · Titular" }), "C:\\proyectos\\web", "claude") === "Orquio web · Titular" &&
    nombreDe(pedido({ name: "adeorq: avisos" }), "C:\\proyectos\\Adeorq", "claude") === "adeorq: avisos" &&
    nombreDe(pedido({ name: "Adeorquesta" }), "C:\\proyectos\\Adeorq", "claude") === "Adeorq · Adeorquesta",
);
ok(
  "una carpeta con guiones, puntos o paréntesis en el nombre también se abre",
  nombreDe(pedido({ name: "Muestras" }), "C:\\proyectos\\cartas-visitas", "claude") === "cartas-visitas · Muestras" &&
    nombreDe(pedido({ name: "orki-verdad: pruebas" }), "C:\\proyectos\\orki-verdad", "claude") === "orki-verdad: pruebas" &&
    nombreDe(pedido({ name: "x" }), "C:\\proyectos\\web (2).es", "claude") === "web (2).es · x",
);
ok(
  "un nombre kilometrico se corta: compite con la cabecera",
  nombreDe(pedido({ name: "x".repeat(80) }), "C:\\proyectos\\Adeorq", "claude").length <= 49,
);

// --- lo que se ve en su cabecera (y en el «de: …» de sus hijas) -------------
ok(
  "la cabecera quita el proyecto, que ya va al lado",
  tituloDeCabecera(nombreDe(pedido({ name: "Sesión madre" }), "C:\\proyectos\\demo", "shell"), "C:\\proyectos\\demo") ===
    "Sesión madre",
);
ok(
  "un nombre sin prefijo se queda entero (el título de una sesión de Claude Code)",
  tituloDeCabecera("Adeorq: sesiones y terminales", "C:\\proyectos\\Adeorq") === "Adeorq: sesiones y terminales",
);
ok(
  "el prefijo de OTRO proyecto no se quita",
  tituloDeCabecera("VoCript · tests", "C:\\proyectos\\Adeorq") === "VoCript · tests",
);

// --- lo que se le cuenta al agente -----------------------------------------
const conCodex = parteDeApertura({
  paneId: 7,
  cli: "codex",
  donde: "lienzo",
  conEncargo: false,
});
ok(
  "si el CLI no arranca con encargo, se le DICE que lo mande el",
  conCodex.includes("send_command(7") && conCodex.includes("no admite"),
  "si no, se queda esperando un trabajo que nadie encargo",
);
const enCabina = parteDeApertura({
  paneId: 3,
  cli: "claude",
  donde: "cabina",
  conEncargo: true,
});
ok(
  "en la cabina se avisa de que alli no hay flechas",
  enCabina.includes("cabina") && enCabina.includes("flechas"),
);
ok(
  "en el lienzo y con encargo, el parte no mete ruido",
  !parteDeApertura({ paneId: 3, cli: "claude", donde: "lienzo", conEncargo: true }).includes(
    "no admite",
  ),
);
ok(
  "una flecha que no se pudo dibujar se confiesa",
  parteDeApertura({
    paneId: 3,
    cli: "claude",
    donde: "cabina",
    conEncargo: true,
    flecha: "sin-lienzo",
  }).includes("NO se ha dibujado"),
);
ok(
  "el parte nunca lleva saltos de linea",
  !parteDeApertura({ paneId: 9, cli: "gemini", donde: "cabina", conEncargo: false }).includes("\n"),
  "va dentro de una respuesta de herramienta",
);

/* El aviso de mirar antes de dar la terminal por trabajando (2026-08-27).
   Sale SIEMPRE, y por eso se prueba en el caso mas limpio de todos: si solo
   apareciera cuando algo va mal, faltaria justo cuando el agente esta mas
   convencido de que todo fue bien. Medido ese dia abriendo tres terminales:
   las tres nacieron paradas en un dialogo, y desde fuera eso no se distingue
   de estar pensando. */
const limpio = parteDeApertura({ paneId: 4, cli: "claude", donde: "lienzo", conEncargo: true });
ok(
  "aun saliendo todo bien, se dice que hay que mirar la pantalla",
  limpio.includes("read_pane_screen(4)"),
  "una terminal parada en un dialogo parece una terminal pensando",
);
const conGratis = parteDeApertura({ paneId: 6, cli: "opencode", donde: "cabina", conEncargo: true, gratis: true });
ok("a la de un modelo gratis no se aconseja escribirle, que está cerrado", !conGratis.includes("send_command"), conGratis);
ok(
  "y se dice como desbloquearla, no solo que mire",
  limpio.includes("send_command(4"),
  "un aviso que no trae la salida es una tarea, no una decision",
);
ok(
  "el numero del aviso es el de SU panel",
  !parteDeApertura({ paneId: 12, cli: "claude", donde: "cabina", conEncargo: true }).includes(
    "read_pane_screen(4)",
  ),
  "mandar a leer el panel de otro es peor que no decir nada",
);

// A quien no puede escribir en una terminal (un programa de fuera, un bot, un cliente en
// «plan») no se le manda usar `send_command`: es una herramienta que no ve.
const sinManos = parteDeApertura({ paneId: 5, cli: "codex", donde: "lienzo", conEncargo: false, escribe: false });
ok("sin poder escribir, no se le manda send_command", !sinManos.includes("send_command"), sinManos);
ok(
  "y se le dice quien tiene que hacerlo, y que siga mirando",
  sinManos.includes("no puedes escribir") && sinManos.includes("quien usa Adeorq") && sinManos.includes("read_pane_screen(5)"),
  sinManos,
);

// --- cuánto piensa (Munir, 2026-11-17: un «Opus max» solo se abría tecleando
// `claude --effort max` en una consola, que Adeorq no reconoce como Claude) ----
ok("sin esfuerzo, nace con el suyo", JSON.stringify(esfuerzoPedido("claude", undefined)) === "{}");
ok("el esfuerzo se limpia", esfuerzoPedido("claude", " MAX ").esfuerzo === "max");
ok("las cinco palabras valen", ["low", "medium", "high", "xhigh", "max"].every((e) => esfuerzoPedido("claude", e).esfuerzo === e));
ok("uno que no existe no se pasa", esfuerzoPedido("claude", "ultra").esfuerzo === undefined);
ok("Codex lo lleva por su bandera", esfuerzoPedido("codex", "high").esfuerzo === "high");
const sinBandera = esfuerzoPedido("shell", "max");
ok("en una consola no hay esfuerzo, y se dice", sinBandera.esfuerzo === undefined && /max/.test(sinBandera.aviso ?? ""), JSON.stringify(sinBandera));
const conPedido = comandoDe({ cli: "claude", modelo: "opus", esfuerzo: esfuerzoPedido("claude", "max").esfuerzo, desatendida: true }) ?? [];
ok("y llega a la línea de Claude", /--model opus --effort max\b/.test(conPedido.join(" ")), conPedido.join(" "));

// --- un `claude` tecleado en una consola (`mcp/tecleado.rs`) -------------------
const LINEA = "claude --model opus --effort max --session-id 0006490e-5bba-4a1e-9a77-0c0ffee00001";
ok("un pedido sin panel no se apunta", !apuntarTecleado(undefined, [LINEA]) && !apuntarTecleado(7, "claude") && !apuntarTecleado(7, []));
ok("con panel y su línea, sí", apuntarTecleado(7, [LINEA]));
const enConsola = lineaQueCuenta("", [LINEA]);
ok("la consola pasa a ser Claude, con su conversación", kindDeComando(enConsola) === "claude" && sessionIdOf(enConsola) === "0006490e-5bba-4a1e-9a77-0c0ffee00001", enConsola);
const propia = "claude --session-id aaaa";
ok("una que nació Claude sigue con la suya", lineaQueCuenta(propia, [LINEA]) === propia);
ok("una consola sin nada tecleado sigue siendo consola", kindDeComando(lineaQueCuenta("", undefined)) === "shell");
// Tras reiniciar la ventana con las terminales vivas, lo apuntado llega con `pty_vivas`
// (la S45 de winshotx, 2026-11-19: el panel 57 volvió a ser consola tras actualizar).
const LINEA_57 = "claude --session-id 0006490e-5bba-4a1e-9a77-0c0ffee00057 --model fable";
const recogidas = recogerTecleados([
  { id: 57, tecleado: [LINEA_57] },
  { id: 58, tecleado: null },
  { id: 59 },
  { id: "60", tecleado: [LINEA_57] },
  { id: 61, tecleado: "claude" },
]);
const el57 = lineaQueCuenta("", tecleadoDe(57));
ok("al reiniciar, la consola 57 vuelve a ser Claude con su conversación", kindDeComando(el57) === "claude" && sessionIdOf(el57) === "0006490e-5bba-4a1e-9a77-0c0ffee00057", el57);
ok("y lo que no es una línea de un panel no se apunta", recogidas === 1 && [58, 59, 61].every((p) => tecleadoDe(p) === undefined), String(recogidas));

console.log(fallos === 0 ? "\nTODO BIEN" : `\n${fallos} FALLOS`);
// Sin esto `pnpm bancos` lo daba por bueno con fallos dentro: solo mira cómo sale (2026-10-18).
(globalThis as unknown as { process: { exitCode?: number } }).process.exitCode = fallos ? 1 : 0;
