// Lo tuyo de hoy, al móvil: una cosa, la más fácil, tres al día como mucho, por la tarde
// (o desde que das los buenos días) y nunca de noche, durmiendo ni contigo delante. Lo
// que pide Instagram, X o TikTok, nunca.
//
//   node scripts/bancos.mjs tarea-movil
//
// Corre `src/lib/tareaMovil.ts` de verdad con un reloj y un Tauri de mentira, y cuenta
// los avisos que salen en días enteros. Leer la lista es de `tareas.rs`, con sus pruebas.

import type { Tarea } from "../src/lib/tareaMovil";

declare const process: { exit(codigo: number): never };
declare const require: (id: string) => unknown;
declare const setImmediate: (f: () => void) => void;

const g = globalThis as unknown as Record<string, unknown>;
let ahora = new Date(2026, 11, 25, 0, 0).getTime();
const RelojDeVerdad = Date;
class Reloj extends RelojDeVerdad {
  constructor(...a: unknown[]) {
    super(...((a.length ? a : [ahora]) as [number]));
  }
  static now() {
    return ahora;
  }
}
g.Date = Reloj;

let foco = false;
const oyentes: Record<string, ((e: unknown) => void)[]> = {};
let vuelta: () => void = () => {};
const guardado = new Map<string, string>();
const ventana = {
  addEventListener: (ev: string, f: (e: unknown) => void) => void (oyentes[ev] = [...(oyentes[ev] ?? []), f]),
  setInterval: (f: () => void) => ((vuelta = f), 1),
  clearInterval: () => {},
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === "tareas_de_hoy") {
        if (!leidas++) primeraLectura = new Date(ahora).toTimeString().slice(0, 5);
        return lista && { dormido, tareas: lista };
      }
      if (cmd === "buenos_dias") return buenosDias;
      if (cmd === "movil_avisar") return moviles && avisos.push({ hora: new Date(ahora).toTimeString().slice(0, 5), ...args } as Aviso), moviles;
      return null;
    },
  },
};
for (const [k, v] of Object.entries({
  window: ventana,
  document: { hasFocus: () => foco },
  localStorage: { getItem: (k: string) => guardado.get(k) ?? null, setItem: (k: string, v: string) => void guardado.set(k, v) },
})) Object.defineProperty(g, k, { value: v, configurable: true, writable: true });

type Aviso = { hora: string; titulo: string; cuerpo: string; url: string; tipo: string };
let avisos: Aviso[] = [];
let lista: Tarea[] | null = [];
let dormido = false;
let buenosDias: number | null = null;
let moviles = 1;
let leidas = 0;
let primeraLectura = "";

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle: unknown = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${cond ? "" : ` — ${JSON.stringify(detalle)}`}`);
}

const HOY = "2026-12-25";
let n = 0;
const una = (x: Partial<Tarea> = {}): Tarea => ({
  clave: `c:t${++n}`, tipo: "tarea", titulo: `Tarea ${n}`, pasos: [], botones: [{ texto: "Abrir", url: "https://ejemplo.com" }],
  proyecto: "Tienda", porque: "", enElPc: false, opciones: [], dime: "", dia: HOY, hora: "", desde: null, vence: null, bloqueado: false, ...x,
});

(async () => {
  const { conectarTareas, laMasFacil } = require("../src/lib/tareaMovil") as typeof import("../src/lib/tareaMovil");
  conectarTareas();
  /** Un día entero, de medianoche a medianoche, mirando cada cinco minutos. */
  const dia = async (d: number, tareas: Tarea[] | null, alMirar?: () => void) => {
    avisos = [];
    leidas = 0;
    lista = tareas;
    for (let m = 0; m < 24 * 60; m += 5) {
      ahora = new RelojDeVerdad(2026, 11, d, 0, m).getTime();
      alMirar?.();
      vuelta();
      await new Promise<void>((r) => setImmediate(r));
    }
  };

  const facil = una({ tipo: "decision", titulo: "¿Limpio el disco?", porque: "Por debajo de 5 GB se para.", opciones: [{}, {}], botones: [] });
  const media = una({ titulo: "Publica el vídeo", pasos: ["a", "b", "c"], hora: "09:00" });
  const sinBoton = una({ titulo: "Llama a la gestoría", botones: [] });
  const cuenta = una({ titulo: "Mira esto y dime", dime: "qué cambias" });
  const otroDia = una({ titulo: "De mañana", dia: "2026-12-26" });
  const parada = una({ titulo: "Parada", bloqueado: true });
  const delPc = una({ titulo: "Ábrelo en el PC", botones: [], enElPc: true });
  await dia(25, [delPc]);
  ok("lo que solo se puede hacer en el PC no te hace mirar el móvil", avisos.length === 0, avisos);
  guardado.clear();
  await dia(25, [sinBoton, cuenta, otroDia, media, parada, delPc, facil]);
  ok("tres al día como mucho", avisos.length === 3, avisos);
  ok("la primera es decir sí o no, y a las 16:30, no antes", avisos[0]?.titulo === "¿Limpio el disco?" && avisos[0].hora === "16:30", avisos[0]);
  ok("el título es la propia cosa, y debajo de quién es y por qué", avisos[0]?.cuerpo === "Tienda · Por debajo de 5 GB se para." && avisos[1]?.cuerpo === "Tienda · Te toca hoy.", avisos);
  ok("luego la que se hace con un botón, y la que pide contar algo", avisos[1]?.titulo === "Publica el vídeo" && avisos[2]?.titulo === "Mira esto y dime", avisos);
  ok("con tres horas entre una y otra", avisos[1]?.hora === "19:30" && avisos[2]?.hora === "22:30", avisos.map((a) => a.hora));
  ok("cada una abre la suya", avisos[0]?.url === `/#tarea=${facil.clave}` && avisos[0].tipo === "tarea", avisos[0]);
  ok("no se lee la lista cuando no toca", leidas <= 60, leidas);

  await dia(26, [una({ dia: "2026-12-26", titulo: "Sola" })]);
  ok("una cosa se avisa una vez, aunque siga sin hacer", avisos.length === 1, avisos);
  await dia(27, [otroDia, una({ dia: "" }), una({ dia: "semana" })]);
  ok("sin nada de hoy, nada", avisos.length === 0, avisos);
  await dia(28, [una({ dia: "", vence: "2026-12-28T20:00:00" })]);
  ok("lo que acaba hoy también es de hoy", avisos.length === 1, avisos);
  await dia(29, [una({ dia: "2026-12-29", hora: "18:00" })]);
  ok("la que tiene hora no sale antes de su hora", avisos[0]?.hora === "18:00", avisos);
  await dia(29, [una({ dia: "2026-12-29", hora: "23:15" })]);
  ok("y a partir de las 23:00 no sale ninguna", avisos.length === 0, avisos);
  const deHora: [string, Partial<Tarea>, string][] = [
    ["la hora sin cero delante también es una hora", { dia: "2026-12-29", hora: "9:00" }, "16:30"],
    ["lo que ya ha vencido no se avisa", { dia: "", vence: "2026-12-29T14:00" }, ""],
    ["lo que empieza más tarde espera", { dia: "2026-12-29", desde: "2026-12-29T20:00:00" }, "20:00"],
    ["lo que vence al acabar el día, sí", { dia: "", desde: "2026-12-29", vence: "2026-12-29T23:59" }, "16:30"],
    ["y lo que acaba hoy sin decir hora, también", { dia: "", vence: "2026-12-29" }, "16:30"],
  ];
  for (const [nombre, x, hora] of deHora) {
    guardado.clear();
    await dia(29, [una(x)]);
    ok(nombre, avisos.map((a) => a.hora).join() === hora, avisos);
  }
  guardado.clear();

  // Los buenos días: sin darlos, la mañana es tuya.
  const manana = async (h: number | null, d = 29) => {
    guardado.clear();
    buenosDias = h === null ? null : new RelojDeVerdad(2026, 11, d, 0, h * 60).getTime();
    await dia(29, [una({ dia: "2026-12-29", hora: "09:00" })]);
    buenosDias = null;
    return avisos.map((a) => a.hora).join();
  };
  ok("sin los buenos días, lo de las 9:00 espera a las 16:30", (await manana(null)) === "16:30", avisos);
  ok("y hasta entonces ni se lee la lista", primeraLectura === "16:30", primeraLectura);
  ok("dados a las 10:10, desde ese momento", (await manana(10 + 10 / 60)) === "10:10", avisos);
  ok("dados a las 18:00, la tarde sigue igual", (await manana(18)) === "16:30", avisos);
  ok("los de ayer no valen hoy", (await manana(10, 28)) === "16:30", avisos);
  ok("los de las 3 de la madrugada son de no haberse acostado", (await manana(3)) === "16:30", avisos);
  guardado.clear();

  // Instagram, X y TikTok. La primera es como vienen de verdad: solo los nombra en el porqué.
  const pasos = ["Abre tus vídeos en el móvil: sale el de hoy.", "Pulsa la red, pega el texto y activa la etiqueta de IA.", "Márcalo como publicado."];
  const deRedes: [string, Partial<Tarea>][] = [
    ["en el porqué", { titulo: "Publica «El horno nuevo»", pasos, porque: "«El horno nuevo» va en LinkedIn a las 8:00, TikTok a las 13:00 e Instagram y YouTube a las 20:00." }],
    ["en el título", { titulo: "Publica «El horno nuevo» en Instagram y TikTok", pasos }],
    ["en un paso", { titulo: "Pon un comentario con la guía", pasos: ["Abre el vídeo en TikTok.", "Pega el comentario."] }],
    ["la X suelta", { titulo: "Contesta en X a quien pide presupuesto" }],
    ["por su web", { titulo: "Contesta a este mensaje", botones: [{ texto: "Abrir su mensaje", url: "https://x.com/alguien/status/1" }] }],
    ["una decisión que hay que mirar allí", { tipo: "decision", titulo: "¿Te gusta este?", opciones: [{}, {}], botones: [{ texto: "Verlo", url: "https://www.instagram.com/p/abc" }] }],
    ["una decisión que manda abrirlos", { tipo: "decision", titulo: "¿Cuál te gusta más?", porque: "Ábrelos en TikTok y dime.", opciones: [{}, {}], botones: [] }],
    ["una opción que manda allí", { tipo: "decision", titulo: "¿Te gusta?", opciones: [{ texto: "Míralo en Instagram" }, {}], botones: [] }],
    ["en el proyecto", { titulo: "Publica el vídeo de hoy", proyecto: "Instagram de la tienda" }],
    ["un botón que abre su app", { titulo: "Publica el vídeo de hoy", apps: ["instagram"] }],
    // Como se dicen de verdad (revisión del 25-dic-2026: todas estas se colaban).
    ...["Sube el reel a Insta", "Sube la story", "Pásalo por IG", "Sube el vídeo a TT", "Sube el vídeo a Tik-Tok", "Sube el vídeo a Tic Toc", "Contesta en x a quien pregunta", "Contesta en equis a Pablo",
      "Publica el hilo en 𝕏", "Publica en LinkedIn y X", "Publica en LinkedIn, X y YouTube", "Fija el tuit de la versión", "Contesta al tweet de Pablo", "Publica el vídeo en tus redes", "Entra en x.com/adeorq"]
      .map((titulo): [string, Partial<Tarea>] => [`«${titulo}»`, { titulo }]),
    ...["https://instagr.am/p/abc", "https://ig.me/m/alguien", "https://t.co/abc", "https://vm.tiktok.com/abc", "https://mobile.x.com/a"]
      .map((url): [string, Partial<Tarea>] => [url, { titulo: "Contesta a este mensaje", botones: [{ texto: "Abrir", url }] }]),
  ];
  for (const [donde, x] of deRedes) {
    guardado.clear();
    await dia(30, [una({ dia: "2026-12-30", ...x })]);
    ok(`lo que pide Instagram, X o TikTok no se avisa: ${donde}`, avisos.length === 0, avisos);
  }
  const sinRedes: [string, Partial<Tarea>][] = [
    ["LinkedIn sí", { titulo: "Escribe a tus contactos de LinkedIn", porque: "Hoy toca a tres." }],
    ["una palabra con x", { titulo: "Mira el Excel de SpaceX", botones: [{ texto: "Abrir", url: "https://dropbox.com/x" }] }],
    ["decidir algo sobre ellas no es abrirlas", { tipo: "decision", titulo: "¿Dejamos TikTok para enero?", opciones: [{ texto: "TikTok" }, { texto: "LinkedIn" }], botones: [] }],
    // Una X que no es la red.
    ...["Marca con una X la casilla del contrato", "Pide cita para la radiografía de rayos X", "Mira la oferta del iPhone X", "Pulsa la X para cerrar el aviso", "Llama al colegio Alfonso X", "Compra la camiseta talla X", "Despeja la X del ejercicio 3", "Estudia el tema X"]
      .map((titulo): [string, Partial<Tarea>] => [`«${titulo}»`, { titulo }]),
    ...["https://youtube.com/watch?v=aB3-X_kd9Qw", "https://docs.google.com/document/d/1a-X-9bcd/edit", "https://tienda.com/tallas?t=X", "https://max-x.com/", "https://console.x.ai/"]
      .map((url): [string, Partial<Tarea>] => [url, { titulo: "Míralo", botones: [{ texto: "Abrir", url }] }]),
  ];
  for (const [cual, x] of sinRedes) {
    guardado.clear();
    await dia(30, [una({ dia: "2026-12-30", ...x })]);
    ok(`y lo demás sí: ${cual}`, avisos.length === 1, avisos);
  }
  guardado.clear();

  dormido = true;
  await dia(30, [una({ dia: "2026-12-30" })]);
  ok("con el modo dormir puesto, ninguna", avisos.length === 0, avisos);
  dormido = false;

  foco = true;
  await dia(31, [una({ dia: "2026-12-31" })], () => {
    // Trabajando en el PC hasta las seis.
    if (new Date().getHours() < 18) oyentes.keydown.forEach((f) => f({}));
  });
  ok("contigo delante espera a que te vayas", avisos.length === 1 && avisos[0].hora === "18:00", avisos);
  foco = false;

  moviles = 0;
  const pendiente = una({ dia: "2027-01-01" });
  lista = [pendiente];
  ahora = new RelojDeVerdad(2027, 0, 1, 17, 0).getTime();
  vuelta();
  await new Promise<void>((r) => setImmediate(r));
  ok("sin ningún móvil que lo reciba, no cuenta como avisada", !guardado.get("adeorq-tareas-avisadas")?.includes(pendiente.clave), guardado);
  moviles = 1;

  await dia(25, null);
  ok("sin lista apuntada no pasa nada", avisos.length === 0, avisos);
  ok("dos iguales de fáciles: la que tiene hora antes", laMasFacil([una({ hora: "10:00", titulo: "b" }), una({ hora: "09:00", titulo: "a" })], new RelojDeVerdad(2026, 11, 25, 11), [])?.titulo === "a");

  console.log(fallos === 0 ? "\nTODO BIEN" : `\n${fallos} FALLOS`);
  process.exit(fallos ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
