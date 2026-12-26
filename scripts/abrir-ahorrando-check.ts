// Banco: lo que el modo ahorro hace con un `open_pane` de verdad, con Rust fingido.
//
//     node scripts/bancos.mjs abrir-ahorrando
//
// `ahorro-check` prueba las piezas sueltas; esto, que juntas no dejan salir nada
// privado: qué se le llega a pedir a Rust, y con qué nace la terminal.
import type { Account } from "../src/lib/pty";
import type { PedidoMcp } from "../src/lib/supremo";

const PUBLICO = "C:\\trabajo\\publico";
const PRIVADO = "C:\\trabajo\\privado";
const COPIA = "C:\\datos\\gratis\\publico-1";
const SIN_SESION = "C:\\cuentas\\sin-sesion";
let plan = "pro";
let otras: Account[] = [];
let opencodeConCuenta = false;
let reglas: Array<{ linea: string; nota: string; proyecto: string }> = [];
let bajadas: string[] = [];
/** Recién abierta Adeorq, la cuota de cada cuenta tarda unos diez segundos. */
let frio = false;

const guardado = new Map<string, string>();
const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = { getItem: (k: string) => guardado.get(k) ?? null, setItem: (k: string, v: string) => void guardado.set(k, v), removeItem: (k: string) => void guardado.delete(k) };
g.window = {
  localStorage: g.localStorage,
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string, args: { cwd?: string; configDir?: string | null } = {}) => {
      if (frio && /^(usage_|detect_clis)/.test(cmd)) return new Promise(() => {});
      if (cmd === "detect_clis") return ["claude", "opencode"].map((id) => ({ id, exe: id, path: id }));
      if (cmd === "account_ready") return args.configDir !== SIN_SESION;
      if (cmd === "opencode_con_cuenta") return opencodeConCuenta;
      if (cmd === "plan_info") return { subscription: args.configDir ? "ultra" : plan, tier: "" };
      if (cmd === "memoria_reglas_router") return reglas;
      if (cmd === "gratis_copia") {
        bajadas.push(args.cwd ?? "");
        if (args.cwd === PUBLICO) return { dir: COPIA, repo: "ana/publico", modelo: "Hy4.1 flash" };
        throw "el proyecto no es público en GitHub";
      }
      return { note: "", plan: "", lines: [] };
    },
    transformCallback: () => 0,
  },
};

let fallos = 0;
function ok(nombre: string, cond: boolean, visto?: unknown) {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${cond ? "" : ` — ${JSON.stringify(visto)}`}`);
}

/** Lo que haría ese pedido, con los módulos recién cargados: `mundo` guarda planes y reglas. */
async function abrir(p: Partial<PedidoMcp>, cwd: string, cli = "claude") {
  for (const k of Object.keys(require.cache)) if (/[\\/]src[\\/]lib[\\/]/.test(k)) delete require.cache[k];
  bajadas = [];
  const m = require("../src/lib/abrirAhorrando") as typeof import("../src/lib/abrirAhorrando");
  const pedido = { peticion: 1, clase: "open_pane", decidir: cli === "claude", elegir: true, ...p } as PedidoMcp;
  return m.abrirAhorrando(pedido, cli, cwd, p.brief ?? "", otras);
}
const RECADO = "Traduce textos/es.json al inglés sin cambiar los nombres de los campos.";

void (async () => {
  let r = await abrir({ brief: RECADO }, PRIVADO);
  ok("recado en un proyecto privado: Haiku, y dice por qué", r?.modelo === "haiku" && !r.gratis && !!r.porque?.includes("no es público"), r);

  // El 24-dic-2026, en la app: la primera tras abrir Adeorq nacía con Opus y sin decir nada.
  frio = true;
  const antes = Date.now();
  r = await abrir({ brief: RECADO }, PRIVADO);
  ok("recién abierta Adeorq también se ahorra, sin esperar a la cuota", r?.modelo === "haiku" && Date.now() - antes < 2000, [r, Date.now() - antes]);
  frio = false;

  r = await abrir({ brief: `Traduce ${PUBLICO}\\textos\\es.json al inglés.` }, PUBLICO);
  ok("recado en uno público: gratis, en la copia", r?.gratis?.cwd === COPIA && !r.modelo, r);
  ok("sin nombrar la carpeta de siempre", !!r?.gratis && !r.gratis.brief.includes("trabajo"), r?.gratis?.brief);
  ok("y dice quién lo hace y dónde queda", !!r?.porque?.includes("Hy4.1 flash") && !!r.porque.includes(COPIA), r?.porque);

  r = await abrir({ brief: `${RECADO} Es para un cliente.` }, PUBLICO);
  ok("un encargo con algo privado: Haiku, sin llegar a bajar nada", r?.modelo === "haiku" && !bajadas.length, { r, bajadas });
  r = await abrir({ brief: "Escribe las pruebas de src/carrito.js con node:test." }, PUBLICO);
  ok("lo que pide pasar pruebas: Haiku, que el gratis no ejecuta nada", r?.modelo === "haiku" && !bajadas.length, r);
  r = await abrir({ brief: "Haz lo del encargo.", encargoLeido: RECADO }, PUBLICO);
  ok("el encargo en un archivo: Haiku", r?.modelo === "haiku" && !bajadas.length, r);
  for (const [que, p] of [["escribió `cli: claude`", { cliDicho: true }], ["pidió cuenta", { account: "x" }], ["en una caja", { caja: "docker:ubuntu" }], ["desde fuera de Adeorq", { conSuModo: true }]] as const) {
    r = await abrir({ brief: RECADO, ...p }, PUBLICO);
    ok(`${que}: Haiku, en Claude`, r?.modelo === "haiku" && !r.gratis && !bajadas.length, r);
  }

  r = await abrir({ brief: "Diseña la portada nueva y propón un plan." }, PUBLICO);
  ok("lo que hay que pensar: Sonnet, con su tope", r?.modelo === "sonnet" && !r.gratis && r.tope === 2, r);
  r = await abrir({ brief: RECADO, model: "opus", decidir: false }, PUBLICO);
  ok("con `model` se respeta, y cuenta para el tope", !!r && !r.modelo && !r.gratis && r.tope === 2, r);
  reglas = [{ linea: "router: traduce -> opus", nota: "gustos", proyecto: "" }];
  const { reglasDe } = require("../src/lib/reglasRouter") as typeof import("../src/lib/reglasRouter");
  if (!reglasDe(reglas[0].linea, "gustos").some((x) => x.modelo)) ok("la regla de ejemplo se entiende", false, reglasDe(reglas[0].linea, "gustos"));
  r = await abrir({ brief: RECADO }, PUBLICO);
  ok("una nota «router:» manda más", !!r && !r.modelo && !r.gratis, r);
  reglas = [];

  r = await abrir({ brief: RECADO, decidir: undefined }, PUBLICO);
  ok("un encargo programado no se toca", r === undefined, r);

  const otra = (dir: string, provider = "claude"): Account => ({ id: dir, label: "otra", dir, provider });
  otras = [otra(SIN_SESION), otra("C:\\cuentas\\codex", "codex")];
  r = await abrir({ brief: RECADO }, PRIVADO);
  ok("ni una sin la sesión iniciada ni una de otro CLI deciden si se ahorra", r?.modelo === "haiku", r);
  otras = [otra("C:\\cuentas\\ultra")];
  r = await abrir({ brief: RECADO }, PRIVADO);
  ok("con otra de Claude que es Ultra, no se ahorra", r === undefined, r);
  otras = [];
  plan = "ultra";
  r = await abrir({ brief: RECADO }, PUBLICO);
  ok("con Ultra no cambia nada", r === undefined && !bajadas.length, r);
  guardado.set("adeorq.ahorro.v1", "si");
  r = await abrir({ brief: RECADO }, PRIVADO);
  ok("con Ultra y «Siempre», sí", r?.modelo === "haiku", r);
  guardado.clear();

  // La puerta de OpenCode, también con Ultra.
  r = await abrir({ brief: RECADO }, PRIVADO, "opencode");
  ok("OpenCode sin cuenta en un proyecto privado: no se abre", !!r?.error?.includes("no es público"), r);
  r = await abrir({ brief: "" }, PRIVADO, "opencode");
  ok("ni vacía", !!r?.error, r);
  r = await abrir({ brief: RECADO }, PUBLICO, "opencode");
  ok("en uno público, en la copia y cerrada", r?.gratis?.cwd === COPIA, r);
  opencodeConCuenta = true;
  r = await abrir({ brief: RECADO }, PRIVADO, "opencode");
  ok("con su cuenta puesta, como siempre", r === undefined, r);
  r = await abrir({ brief: RECADO }, PRIVADO, "codex");
  ok("los demás CLI, como siempre", r === undefined, r);

  console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
  process.exit(fallos ? 1 : 0);
})();
