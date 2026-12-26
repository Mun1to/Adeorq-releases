// El modo ahorro en una Adeorq aislada, con sus terminales de verdad.
//
// Sin gastar nada ni hablar con ningún modelo: un `claude` y un `opencode` DOBLES
// delante en el PATH que solo apuntan con qué los lanzaron. Lo único que sale a la red
// es la copia de un repositorio público (`REPO`), que es parte de lo que se mide.
//
// Se mira, con la cuenta en Pro:
//   · un recado en un proyecto que no es público nace con Haiku; lo demás, con Sonnet;
//   · la tercera de Claude a la vez no se abre;
//   · un recado en uno público nace en OpenCode, dentro de la copia y cerrado;
//   · a esa terminal no le escribe nadie: ni orden, ni teclas, ni flecha;
//   · OpenCode no se abre en uno privado, ni con `open_pane` ni desde una consola;
//   · y con el ahorro en «Nunca» no cambia nada.
//
//   cargo build --manifest-path src-tauri/Cargo.toml   (deja C:\ct\debug\adeorq.exe)
//   pnpm dev
//   node scripts/laboratorio/ahorro-de-verdad.mjs [exe]
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXE, abrirAislada, hasta } from "./aislada.mjs";

const REPO = "https://github.com/Mun1to/moods.git";
const exe = process.argv[2] ?? EXE;
let fallos = 0;
const dice = (bien, texto, detalle = "") => {
  if (!bien) fallos++;
  console.log(`${bien ? "OK   " : "FALLO"} ${texto}${!bien && detalle ? `\n      ${detalle}` : ""}`);
};

for (const k of Object.keys(process.env)) if (/^(CLAUDE|OPENCODE)/i.test(k)) delete process.env[k];

const nombre = "ahorro";
const base = join(tmpdir(), `adeorq-${nombre}-${process.pid}`);
const doble = join(base, "doble");
const casa = join(base, "casa");
const publico = join(base, "proyectos", "publico");
const diario = join(doble, "diario.jsonl");
mkdirSync(doble, { recursive: true });
mkdirSync(publico, { recursive: true });
mkdirSync(join(casa, ".claude"), { recursive: true });
writeFileSync(
  join(doble, "apunta.mjs"),
  `import { appendFileSync } from "node:fs";
const e = process.env;
const env = Object.fromEntries(Object.entries(e).filter(([k]) => /^(OPENCODE|PWD$)/.test(k)));
appendFileSync(${JSON.stringify(diario)}, JSON.stringify({ quien: process.argv[2], args: process.argv.slice(3), cwd: process.cwd(), panel: Number(e.ADEORQ_PANE_ID), env }) + "\\n");
// Con el «esc to interrupt» de una que trabaja: sin él, open_pane mira su pantalla
// 15 s por si la cuenta no vale (mcp/cuenta_muerta.rs) y el puente se cansa antes.
console.log("DOBLE de " + process.argv[2] + "\\n* Working (esc to interrupt)");
// Lo que Adeorq le pregunta por detrás (su versión, su ayuda) no trae número de terminal: contesta y se va.
if (e.ADEORQ_PANE_ID) setInterval(() => {}, 60_000);
`,
);
writeFileSync(join(doble, "claude.cmd"), `@echo off\r\nnode "%~dp0apunta.mjs" claude %*\r\n`);
writeFileSync(join(doble, "opencode.cmd"), `@echo off\r\nif "%~1"=="--version" (echo 1.18.21& exit /b 0)\r\nnode "%~dp0apunta.mjs" opencode %*\r\n`);
writeFileSync(join(casa, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { subscriptionType: "pro", accessToken: "de-mentira" } }));
writeFileSync(join(casa, ".claude.json"), JSON.stringify({ projects: {} }));
// El público tiene además algo sin publicar: en la copia no puede estar.
const git = (...a) => spawnSync("git", ["-C", publico, ...a], { encoding: "utf8" });
git("init", "-q");
git("remote", "add", "origin", REPO);
writeFileSync(join(publico, "sin-publicar.txt"), "esto no está en GitHub");

const a = await abrirAislada({
  nombre,
  puertoMcp: 47_000 + (process.pid % 900),
  depurar: 9750 + (process.pid % 100),
  exe,
  entorno: { PATH: `${doble};${process.env.PATH}` },
});
try {
  await hasta(() => a.v.js(`(() => { const t = [...document.querySelectorAll(".tab")].find((x) => /Cabina/.test(x.textContent ?? "")); t?.click(); return !!t; })()`), 15_000);
  const agente = a.puente(null, undefined, 50_000);
  await agente.pedir("initialize", { clientInfo: { name: "claude-code" } });
  await agente.llamar("get_active_panes", {});

  const abrir = async (args) => {
    const r = await agente.llamar("open_pane", { cwd: a.demo, ...args });
    const dicho = r.texto ?? r.error ?? "";
    console.log(`\n· ${args.name}: ${dicho.replace(/\s+/g, " ").slice(0, 420)}`);
    return { id: r.error ? NaN : Number(/Terminal\s+(\d+)/.exec(dicho)?.[1]), dicho, error: r.error };
  };
  /** Con qué nació esa terminal, según el doble que corre en ella. */
  const nacida = (id) =>
    hasta(() => {
      if (!existsSync(diario)) return null;
      return readFileSync(diario, "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((x) => x.panel === id) ?? null;
    }, 20_000, 300);
  const modeloDe = (n) => n?.args[n.args.indexOf("--model") + 1];
  const cierra = (id) => agente.llamar("close_pane", { paneId: id, rastro: "Laboratorio del modo ahorro: ya medí lo que tenía que medir de esta terminal." });

  const r1 = await abrir({ name: "recado privado", brief: "Busca en qué archivo se calcula el total del carrito." });
  const n1 = await nacida(r1.id);
  dice(n1?.quien === "claude" && modeloDe(n1) === "haiku", "un recado que no es de un proyecto público nace con Haiku", JSON.stringify(n1));
  dice(/haiku/i.test(r1.dicho) && /ahorro/i.test(r1.dicho), "y la respuesta dice cuál y por qué", r1.dicho);

  const r2 = await abrir({ name: "trabajo", brief: "Construye la pantalla de ajustes con sus tres secciones y conéctala con los datos." });
  const n2 = await nacida(r2.id);
  dice(n2?.quien === "claude" && modeloDe(n2) === "sonnet", "lo que no es un recado nace con Sonnet y no con el Opus de fábrica", JSON.stringify(n2));

  const r3 = await abrir({ name: "la tercera", brief: "Construye la página de precios con sus dos planes." });
  dice(!!r3.error, "la tercera de Claude a la vez no se abre", r3.dicho);

  const r4 = await abrir({ name: "recado público", cwd: publico, brief: "Busca qué versión dice el README y dónde." });
  const n4 = await nacida(r4.id);
  dice(n4?.quien === "opencode", "un recado de un proyecto público nace en OpenCode, aunque ya haya dos de Claude", JSON.stringify(n4) + r4.dicho);
  dice(!/send_command/.test(r4.dicho) && /no se le escribe/.test(r4.dicho), "y la respuesta no aconseja escribirle", r4.dicho);
  const enCopia = join(base, "datos", "Adeorq", "gratis").toLowerCase();
  dice(!!n4 && n4.cwd.toLowerCase().startsWith(enCopia) && n4.env.PWD?.replace(/\//g, "\\").toLowerCase().startsWith(enCopia), "trabaja en la copia, y PWD dice lo mismo", `${n4?.cwd} · ${n4?.env.PWD}`);
  dice(!!n4 && existsSync(join(n4.cwd, "README.md")) && !existsSync(join(n4.cwd, "sin-publicar.txt")), "la copia trae lo publicado y no lo que solo está en el equipo");
  let cierre = {};
  try {
    cierre = JSON.parse(n4.env.OPENCODE_CONFIG_CONTENT);
  } catch {}
  const abiertas = Object.entries(cierre.permission ?? {}).filter(([, v]) => v === "allow").map(([k]) => k).sort().join();
  dice(cierre.permission?.["*"] === "deny" && abiertas === "adeorq_entregar,edit,glob,grep,read,todowrite", "y nace cerrado: leer, buscar, cambiar y entregar", abiertas);

  const orden = await agente.llamar("send_command", { paneId: r4.id, command: "mira también esto otro" });
  dice(/modelo gratis/.test(orden.error ?? ""), "otro agente no le puede mandar una orden", JSON.stringify(orden));
  const teclas = await agente.llamar("send_keys", { paneId: r4.id, keys: ["ctrl+v"] });
  dice(/modelo gratis/.test(teclas.error ?? ""), "ni pulsarle teclas", JSON.stringify(teclas));
  const flecha = await agente.llamar("link_panes", { from: r1.id, to: r4.id, auto: true });
  dice(/modelo gratis/.test(flecha.error ?? ""), "ni dibujarle una flecha con lo que diga otra", JSON.stringify(flecha));
  console.log(`      foto: ${await a.foto(null, "ahorro-cabina.png")}`);

  const r5 = await abrir({ name: "OpenCode en privado", cli: "opencode", brief: "Busca dónde está el total." });
  dice(!!r5.error && /haiku/.test(r5.dicho), "OpenCode sin cuenta no se abre en un proyecto privado, y dice qué usar", r5.dicho);
  await cierra(r1.id);
  const r6 = await abrir({ name: "consola", cli: "shell" });
  const abre = await agente.llamar("send_command", { paneId: r6.id, command: "npx opencode-ai run hola" });
  dice(/open_pane/.test(abre.error ?? ""), "ni se lanza desde una consola", JSON.stringify(abre));
  const normal = await agente.llamar("send_command", { paneId: r6.id, command: "echo hola" });
  dice(!!normal.texto && !normal.error, "una orden normal en esa consola sí entra", JSON.stringify(normal));

  const r7 = await abrir({ name: "Opus a propósito", model: "opus", brief: "Busca dónde está el total." });
  const n7 = await nacida(r7.id);
  dice(modeloDe(n7) === "opus", "el modelo que se pide se respeta", JSON.stringify(n7) + r7.dicho);

  await cierra(r2.id);
  await a.v.js(`localStorage.setItem("adeorq.ahorro.v1", "no")`);
  const r8 = await abrir({ name: "sin ahorro", brief: "Busca dónde está el total." });
  const n8 = await nacida(r8.id);
  dice(!!n8 && !/modo ahorro/i.test(r8.dicho), "con el ahorro en «Nunca» no interviene", JSON.stringify(n8) + r8.dicho);
} finally {
  if (fallos && existsSync(diario)) console.log(`\n--- diario ---\n${readFileSync(diario, "utf8").split("\n").map((l) => l.slice(0, 260)).join("\n")}`);
  await a.cerrar();
}
console.log(fallos ? `\n${fallos} FALLOS` : "\nTodo bien.");
process.exit(fallos ? 1 : 0);
