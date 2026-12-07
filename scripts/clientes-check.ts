// Que añadir un cliente siga siendo barato.
//
// El 2026-08-13 se midió lo que costaba: **19 archivos nombraban un CLI por su
// nombre propio y había 45 bifurcaciones** de tipo `cli === "claude"`. Al leerlas
// resultó que no eran 45 decisiones distintas, sino unas seis capacidades
// preguntadas una y otra vez, y tres de ellas YA estaban en la tabla de
// proveedores sin que nadie las consultara.
//
// Este comprobador sostiene el arreglo con tres cosas que un `tsc` no ve:
//
//   1. Que mover una regla del código a la tabla no cambió NADA. Es lo único
//      que separa una limpieza de una regresión silenciosa: si `lineaDeArranque`
//      devolviera otra cosa para un CLI, ese CLI se abriría mal y compilaría
//      igual de bien.
//   2. Que las listas derivadas siguen derivándose. `CLIS_CONOCIDOS` estuvo
//      escrita a mano con los doce nombres repetidos.
//   3. **Que el recuento de nombres propios sueltos NO SUBE.** Este es el que
//      de verdad hace que el arreglo dure. Empezó en 49 y va por 31; los que
//      quedan se irán migrando, pero mientras tanto nadie puede añadir uno
//      nuevo sin que esto se queje. Es el patrón de `cerebro-check.ts`, que lee
//      el CÓDIGO en vez de un resultado, y nació por el mismo motivo: lo que hay
//      que proteger no es el arreglo de hoy, es que mañana no se deshaga.
//
// Ojo con los cuatro de `lib/arranque.ts`: NO están exentos a propósito, aunque
// sean legítimos. Exentar el archivo bajaría el número sin bajar el problema, y
// este contador solo vale si nadie hace trampa con él.
//
//   npx tsc scripts/clientes-check.ts --module commonjs --target es2022 \
//     --lib es2022,dom --esModuleInterop --skipLibCheck --outDir <tmp>
//   node <tmp>/scripts/clientes-check.js

import { CLAUDE, IDS, lineaDeArranque, lineaDeRetomar, lineasEnVivo, PROVIDERS, sabe } from "../src/lib/providers";
import { lineaConEncargo, planDeArranque } from "../src/lib/arranque";
import { kindDeComando } from "../src/components/KindIcon";
import { sessionIdOf } from "../src/lib/comandos";
import { ARRANCAN_CON_ENCARGO, CLIS_CONOCIDOS, cliPedido } from "../src/lib/supremo";

// Igual que en `cerebro-check.ts`: esto se compila con `--skipLibCheck` y sin
// `@types/node`, así que un `import` de `node:fs` no tiene tipos. Se declara lo
// justo que se usa en vez de meter una dependencia entera para tres funciones.
declare const require: (m: string) => {
  readdirSync(p: string): string[];
  readFileSync(p: string, e: string): string;
  statSync(p: string): { isDirectory(): boolean };
};
declare const process: { exit(code: number): never };
const { readdirSync, readFileSync, statSync } = require("node:fs");

let fallos = 0;
function ok(que: string, bien: boolean, detalle = "") {
  if (bien) console.log(`ok   ${que}`);
  else {
    fallos++;
    console.log(`MAL  ${que}${detalle ? ` — ${detalle}` : ""}`);
  }
}

/* ── 1. La migración no cambió nada ──────────────────────────────────────── */

// El `switch` tal y como vivía en `App.tsx` hasta el 2026-08-13, copiado literal.
// No se toca nunca: es la foto contra la que se compara la tabla.
function switchDeAntes(provider: string): string {
  switch (provider) {
    case "codex":
      return "codex --sandbox workspace-write";
    case "gemini":
      return "gemini --approval-mode auto_edit";
    case "agy":
      return "agy --mode accept-edits";
    case "kiro":
      return "kiro-cli chat";
    default:
      return (PROVIDERS.find((p) => p.id === provider) ?? CLAUDE).exe;
  }
}

for (const id of IDS) {
  const antes = switchDeAntes(id);
  const ahora = lineaDeArranque(id);
  ok(
    `«${id}» arranca igual que antes de mover la regla a la tabla`,
    antes === ahora,
    `antes «${antes}», ahora «${ahora}»`,
  );
}

ok(
  "un CLI que no existe devuelve su propio nombre y no revienta",
  lineaDeArranque("inventado") === "inventado",
);

/* ── 2. Las listas se derivan de la tabla ────────────────────────────────── */

ok(
  "todos los proveedores de la tabla son CLIs conocidos",
  IDS.every((id) => CLIS_CONOCIDOS.has(id)),
  IDS.filter((id) => !CLIS_CONOCIDOS.has(id)).join(", "),
);
ok("«shell» sigue siendo abrible aunque no sea un proveedor", CLIS_CONOCIDOS.has("shell"));
ok(
  "no sobra ningún nombre en la lista de conocidos",
  [...CLIS_CONOCIDOS].every((id) => id === "shell" || IDS.includes(id)),
);
ok(
  "los que arrancan con encargo salen de la columna, no de una lista aparte",
  PROVIDERS.filter((p) => p.encargoEnLinea).every((p) => ARRANCAN_CON_ENCARGO.has(p.id)) &&
    ARRANCAN_CON_ENCARGO.size === PROVIDERS.filter((p) => p.encargoEnLinea).length,
);
// Los dos que lo tenían antes de derivarlo. Si alguien quita la marca sin
// querer, el encargo dejaría de llegar y nadie se enteraría hasta usarlo.
ok("Claude sigue aceptando el encargo al arrancar", ARRANCAN_CON_ENCARGO.has("claude"));
ok("Antigravity sigue aceptando el encargo al arrancar", ARRANCAN_CON_ENCARGO.has("agy"));

// Y que un cliente NUEVO entra solo con su fila: se simula pidiéndolo por el MCP.
for (const id of IDS) {
  const r = cliPedido(id);
  ok(`el MCP acepta «${id}» sin tocar ninguna lista`, "cli" in r && r.cli === id);
}
ok("y sigue limpiando el sufijo del paquete", (() => {
  const r = cliPedido("claude-code");
  return "cli" in r && r.cli === "claude";
})());

/* ── 2b. Las capacidades responden por lo que saben, no por quién son ────── */

// La trampa que hace falta esta función: `providerOf` devuelve Claude cuando no
// encuentra el id, así que preguntarle capacidades a `shell` diría que sí a
// todo. `shell` y `ollama` pasan por los mismos sitios y no están en la tabla.
for (const forastero of ["shell", "ollama", "", "inventado"]) {
  ok(
    `«${forastero || "(vacío)"}» no hereda las capacidades de Claude`,
    !sabe(forastero, "modelo") &&
      !sabe(forastero, "ajustesEnVivo") &&
      !sabe(forastero, "modoPlan") &&
      !sabe(forastero, "retomable") &&
      !sabe(forastero, "usage"),
  );
}

ok("a Claude se le elige el cerebro", sabe("claude", "modelo"));
// Dentro de una sesión ya abierta, que es OTRA cosa que la línea de arranque.
// Comprobado en su binario (2026-08-19): «Run /effort xhigh in an interactive
// terminal». Es lo que decide si el modo chat enseña esas dos pastillas.
ok("a Claude se le cambia el cerebro en vivo", sabe("claude", "ajustesEnVivo"));
ok("Claude tiene modo plan", sabe("claude", "modoPlan"));
ok("una sesión de Claude se puede retomar (revivir y relevo)", sabe("claude", "retomable"));
ok("Adeorq sabe leer la cuota de Claude", sabe("claude", "usage"));

// Y lo contrario, que es lo que de verdad se rompería sin querer: a un CLI que
// no admite elección de modelo no se le puede ofrecer el selector, ni el relevo
// a uno cuya sesión no vuelve.
// Codex, Gemini y Kimi SÍ lo tienen desde el 2026-10-06 (verificado en su
// ayuda y su código), y con la traducción de cada escalón de la casa a su nombre.
for (const p of PROVIDERS.filter((x) => !["claude", "codex", "gemini", "kimi"].includes(x.id))) {
  ok(`«${p.id}» no promete un cerebro elegible que no tiene`, !sabe(p.id, "modelo"));
  // Si esto se rompe, el modo chat le teclea «/model opus» a un CLI que no
  // tiene ese comando, y esa línea sale escrita delante de tu mensaje.
  ok(`«${p.id}» no promete ajustes en vivo que no entiende`, !sabe(p.id, "ajustesEnVivo"));
}
{
  const codex = PROVIDERS.find((p) => p.id === "codex");
  const gemini = PROVIDERS.find((p) => p.id === "gemini");
  ok(
    "a Codex y a Gemini se les elige el cerebro, con cada escalón traducido a su nombre",
    sabe("codex", "modelo") &&
      sabe("gemini", "modelo") &&
      codex?.banderaModelo === "-m" &&
      gemini?.banderaModelo === "-m" &&
      codex?.modelos?.opus === "gpt-6-luna" &&
      gemini?.modelos?.haiku === "flash-lite" &&
      !!codex?.retomar?.includes("{id}") &&
      !!gemini?.retomar?.includes("{id}"),
  );
  // Codex no da un id al nacer: el panel se lo aprende del disco, y es la
  // tabla quien lo dice, no un `kind === "codex"` en el panel.
  ok(
    "Codex deja su sesión en disco y Gemini la trae en la línea; ninguno las dos cosas",
    sabe("codex", "sesionDelDisco") &&
      !sabe("codex", "banderaSesionNueva") &&
      sabe("gemini", "banderaSesionNueva") &&
      !sabe("gemini", "sesionDelDisco"),
  );
  // Cinco preguntas que se hacían por el nombre en siete sitios (el panel de
  // uso, la cuota, el aviso, el conserje y el puente del MCP) y ahora son de la
  // tabla. Hoy solo las tiene Claude: si otro CLI aparece aquí sin haberlo
  // medido, el panel de uso le pide un plan que no tiene, o el relevo le pasa
  // una sesión que no puede abrir.
  for (const que of ["estadisticas", "cuotaPorCuenta", "relevo", "confianza"] as const) {
    ok(
      `solo Claude promete «${que}»`,
      PROVIDERS.filter((p) => sabe(p.id, que)).map((p) => p.id).join() === "claude",
    );
  }
  ok(
    "la marca a secas de Claude es «Claude», y quien no la declara usa su etiqueta",
    PROVIDERS.find((p) => p.id === "claude")?.marca === "Claude" && codex?.marca === undefined,
  );
  // Kimi Code entró el mismo día con lo que su tabla de opciones confirma:
  // `-m <alias>`, los tres alias de su config.toml y `--session <id>`.
  const kimi = PROVIDERS.find((p) => p.id === "kimi");
  ok(
    "a Kimi Code se le elige el cerebro y se le retoma la sesión",
    sabe("kimi", "modelo") &&
      kimi?.banderaModelo === "-m" &&
      kimi?.modelos?.opus === "kimi-code/k3" &&
      kimi?.retomar === "kimi --session {id}" &&
      !kimi?.banderaEsfuerzo &&
      !kimi?.banderaSesionNueva,
  );
}
// Codex la apunta solo en sus rollouts (`uso_clientes.rs`), igual que Claude, y
// a Copilot se le pregunta a su CLI en modo headless (desde el 2026-10-15).
// Gemini NO: su cuota solo sale con el token de su CLI, y Google lo prohíbe.
ok(
  "solo prometen cuota los que de verdad la publican",
  PROVIDERS.filter((p) => sabe(p.id, "usage")).map((p) => p.id).join() === "claude,codex,copilot",
);
ok(
  "quien acepta encargo al arrancar lo declara en su fila",
  PROVIDERS.filter((p) => p.encargoEnLinea).map((p) => p.id).sort().join() ===
    "agy,claude,codex,copilot,gemini,kiro,opencode,pi",
);
// Claude y Antigravity lo toman como argumento suelto y tienen su rama propia;
// cualquier OTRO que acepte encargo necesita decir CON QUÉ, o el texto se
// perdería por el camino sin que nadie se entere. Vacía vale: es «como
// argumento suelto» (Codex); lo que no vale es no decirlo.
for (const p of PROVIDERS.filter((x) => x.encargoEnLinea && x.id !== "claude" && x.id !== "agy")) {
  ok(`«${p.id}» dice con qué bandera recibe el encargo`, p.banderaEncargo !== undefined);
}

// Cómo recibe cada uno una imagen. Decir la equivocada hace que Munir se pelee
// con un agente que nunca la vio, así que se comprueban los dos lados.
ok("Claude lee una imagen de la ruta escrita", sabe("claude", "leeRutaDeImagen"));
ok("Antigravity también", sabe("agy", "leeRutaDeImagen"));
ok("Codex NO: la quiere pegada con Ctrl+V", !sabe("codex", "leeRutaDeImagen"));

// Las skills son de Claude Code. Sugerirle `/frontlaxweb` a otro es mandarle a
// escribir una barra que no hace nada.
ok("solo Claude tiene skills invocables", PROVIDERS.filter((p) => sabe(p.id, "skills")).map((p) => p.id).join() === "claude");

// `variasCuentas` no es un booleano de la tabla sino «tiene variable de carpeta».
for (const p of PROVIDERS) {
  ok(
    `«${p.id}» admite varias cuentas solo si su carpeta se puede mover`,
    sabe(p.id, "variasCuentas") === !!p.envVar,
  );
}
ok("opencode sigue siendo de una sola cuenta", !sabe("opencode", "variasCuentas"));

ok(
  "la chapa de Antigravity nombra su programa, y sale de la tabla",
  (PROVIDERS.find((p) => p.id === "agy")?.rotuloPane ?? "") === "Antigravity (agy)",
);
ok(
  "y ningún otro necesita rótulo aparte",
  PROVIDERS.filter((p) => p.rotuloPane).map((p) => p.id).join() === "agy",
);

/* ── 2d. Lo que se verificó en disco de cada CLI ─────────────────────────── */

// Una credencial sin carpeta donde buscarla no dice «desconectada»: dice
// cualquier cosa. Es el fallo que tuvo Pi (su login vive en `.pi/agent`, no en
// `.pi`) y el que tenía opencode hasta el 2026-08-13.
for (const p of PROVIDERS.filter((x) => x.creds.length)) {
  ok(`«${p.id}» dice dónde buscar su login`, !!p.homeDir.trim());
  ok(
    `  ↳ y son nombres de archivo, no rutas`,
    p.creds.every((c) => !c.includes("/") && !c.includes("\\") && !c.includes("..")),
  );
}

// opencode, comprobado instalándolo de verdad el 2026-08-13. Su login NO está
// en `.config/opencode`, que es lo que puso esta tabla desde julio: lo crea en
// la carpeta de DATOS. Si alguien lo devuelve a `.config`, la cuenta saldría
// como desconectada para siempre y nadie sabría por qué.
{
  const oc = PROVIDERS.find((p) => p.id === "opencode")!;
  ok("opencode busca su login en la carpeta de datos", oc.homeDir === ".local/share/opencode");
  ok("y el archivo es auth.json", oc.creds.join() === "auth.json");
  ok("tiene un comando de instalación que de verdad funciona", !!oc.cmd?.includes("--allow-build"));
  // Su `--auto` se anuncia «(dangerous!)» en su propia ayuda: aprueba todo lo
  // que no esté prohibido. Eso es permiso total, no el acceptEdits de Claude.
  ok("y NO arranca con una bandera de permiso total", !oc.arranque);
}

/* ── 2c. El plan de arranque, que antes estaba copiado seis veces ────────── */

// Cada caso de aquí abajo era una rama de una de las seis copias que vivían en
// `App.tsx`. Si alguna deja de dar lo mismo, una terminal nace mal y compila
// igual de bien: es justo lo que un `tsc` no puede decir.

const pl = (x: Parameters<typeof planDeArranque>[0]) => planDeArranque(x);

ok("«shell» abre una consola pelada, sin comando dentro", pl({ cli: "shell" }).tipo === "consola");

// Los otros dos del router, con lo que verificó su ayuda el 2026-10-06.
{
  const r = pl({ cli: "codex", encargo: "arregla el login", modelo: "opus", esfuerzo: "high" });
  ok(
    "Codex: modelo traducido, esfuerzo como ajuste y el encargo suelto al final",
    r.tipo === "linea" &&
      r.inner === "codex --sandbox workspace-write -m gpt-6-luna -c model_reasoning_effort=high" &&
      r.encargo === "arregla el login" &&
      !r.sesion,
    JSON.stringify(r),
  );
}
{
  const r = pl({ cli: "gemini", encargo: "traduce el README", modelo: "haiku", esfuerzo: "low" });
  ok(
    "Gemini: su alias barato, sin esfuerzo (no tiene), con id propio y el encargo interactivo",
    r.tipo === "linea" &&
      /^gemini --approval-mode auto_edit -m flash-lite --session-id [0-9a-f-]{36} --prompt-interactive$/.test(r.inner) &&
      r.encargo === "traduce el README" &&
      !!r.sesion &&
      r.inner.includes(r.sesion),
    JSON.stringify(r),
  );
}
{
  const r = pl({ cli: "codex", modelo: "turbo" });
  ok("un alias que ese CLI no traduce no se le pone", r.tipo === "linea" && r.inner === "codex --sandbox workspace-write", JSON.stringify(r));
}
// La que abre un agente no se para a preguntarte cada comando (Munir,
// 2026-11-30): Codex con su juez, sin `--sandbox` al lado (no arranca con los
// dos); Copilot, que no tiene juez en sesión interactiva, con `--allow-all`. La
// que abres tú, como siempre.
{
  const codex = pl({ cli: "codex", encargo: "mira el build", desatendida: true });
  const copilot = pl({ cli: "copilot", encargo: "revisa el PR", desatendida: true });
  const tuya = pl({ cli: "codex", encargo: "mira el build" });
  const tuyaCopilot = pl({ cli: "copilot", encargo: "revisa el PR" });
  ok(
    "abierta por un agente: Codex con --approve-for-me y Copilot con --allow-all",
    codex.tipo === "linea" && /^codex --approve-for-me(\s|$)/.test(codex.inner) && !/--sandbox|--dangerously|--yolo/.test(codex.inner) &&
      copilot.tipo === "linea" && /^copilot --allow-all\s/.test(copilot.inner) && !copilot.inner.includes("--assisted-approval"),
    JSON.stringify({ codex, copilot }),
  );
  ok(
    "abierta por ti: sin juez ni permiso total, con tu modo de siempre",
    tuya.tipo === "linea" && tuya.inner === "codex --sandbox workspace-write" &&
      tuyaCopilot.tipo === "linea" && !tuyaCopilot.inner.includes("--allow-all"),
    JSON.stringify({ tuya, tuyaCopilot }),
  );
}
// Los tres que ganaron encargo, esfuerzo e id el 2026-11-16, leídos en su ayuda
// y pasados por su analizador (`providers.ts`). Sin cerebro: ninguno lo promete.
{
  const r = pl({ cli: "copilot", encargo: "revisa el PR", modelo: "opus", esfuerzo: "xhigh" });
  ok(
    "Copilot: esfuerzo, id propio para retomarla y el encargo con -i",
    r.tipo === "linea" &&
      /^copilot --reasoning-effort xhigh --session-id [0-9a-f-]{36} -i$/.test(r.inner) &&
      r.encargo === "revisa el PR" &&
      !!r.sesion &&
      r.inner.includes(r.sesion) &&
      lineaDeRetomar("copilot", r.sesion) === `copilot --session-id ${r.sesion}`,
    JSON.stringify(r),
  );
}
{
  const r = pl({ cli: "pi", encargo: "lista los .ts", esfuerzo: "low" });
  ok(
    "Pi: su nivel de pensar, id propio y el encargo suelto",
    r.tipo === "linea" &&
      /^pi --thinking low --session-id [0-9a-f-]{36}$/.test(r.inner) &&
      r.encargo === "lista los .ts" &&
      lineaDeRetomar("pi", r.sesion ?? "") === `pi --session-id ${r.sesion}` &&
      sessionIdOf(lineaDeRetomar("pi", r.sesion ?? "")) === r.sesion &&
      sessionIdOf(lineaDeRetomar("copilot", r.sesion ?? "")) === r.sesion,
    JSON.stringify(r),
  );
}
{
  const r = pl({ cli: "kiro", encargo: "explica el build", esfuerzo: "max" });
  ok(
    "Kiro: su chat con esfuerzo y la primera pregunta suelta, sin id que prometer",
    r.tipo === "linea" && r.inner === "kiro-cli chat --effort max" && r.encargo === "explica el build" && !r.sesion,
    JSON.stringify(r),
  );
}

{
  const r = pl({ cli: "ollama", modeloLocal: "llama3" });
  ok(
    "el modelo de casa se abre con su propia línea",
    r.tipo === "linea" && r.inner === "ollama run llama3",
  );
}
{
  const r = pl({ cli: "ollama" });
  ok(
    "y sin modelo elegido no deja un espacio colgando al final",
    r.tipo === "linea" && r.inner === "ollama run",
  );
}

{
  const r = pl({ cli: "claude" });
  ok(
    "un Claude vacío no lleva banderas ni pide el envoltorio pesado",
    r.tipo === "claude" && r.extra === "" && !r.encargo && !r.modo,
  );
}
{
  const r = pl({ cli: "claude", encargo: "arregla el login" });
  ok(
    "con encargo, Claude lo lleva aparte, para ponerlo al final",
    r.tipo === "claude" && r.extra === "" && r.encargo === "arregla el login",
  );
}
{
  const r = pl({ cli: "claude", modelo: "opus", esfuerzo: "high", encargo: "audita" });
  ok(
    "modelo y esfuerzo en ese orden, y el encargo aparte",
    r.tipo === "claude" && r.extra === "--model opus --effort high" && r.encargo === "audita",
  );
}
{
  const r = pl({ cli: "claude", plan: true });
  ok("el modo plan llega al comando", r.tipo === "claude" && r.modo === "plan");
}
/* La terminal que abre un AGENTE (el `open_pane` del MCP) nace en modo auto:
   nadie está mirando esa pantalla para contestarle un permiso (Munir,
   2026-10-12: «cuando un agente abra una nueva terminal, que siempre se abra
   en modo auto»). */
{
  const r = pl({ cli: "claude", desatendida: true, encargo: "audita" });
  ok("la que abre un agente nace en modo auto", r.tipo === "claude" && r.modo === "auto" && r.encargo === "audita");
  const mano = pl({ cli: "claude" });
  ok("la que abre una persona sigue con el modo de Ajustes", mano.tipo === "claude" && !mano.modo, "sin `modo`, `claudeCommand` lee el guardado");
  const plan = pl({ cli: "claude", desatendida: true, plan: true });
  ok("y si se pide solo planificar, manda el plan", plan.tipo === "claude" && plan.modo === "plan", "planificar es no tocar nada: gana lo más prudente");
}
/* ── El encargo al final de la línea (`lineaConEncargo`) ─────────────────────
   El 2026-10-08 un `open_pane` le llegó a claude.exe cortado en
   `allow="local-network;`: PowerShell 5.1 no escapa las comillas de un
   argumento nativo. Ahora va en una variable de entorno y detrás de `--%`. */
{
  const l = lineaConEncargo("claude --permission-mode auto", 'mete allow="local-network; camera" ya', "powershell");
  ok(
    "en PowerShell, el encargo va en la variable y la línea acaba en --%",
    l.startsWith(`$env:ADEORQ_ENCARGO = 'mete allow=\\"local-network; camera\\" ya'; `) &&
      l.endsWith(`& $adeorqExe @adeorqPre --permission-mode auto --% "%ADEORQ_ENCARGO%"`),
    l,
  );
  // Y el programa se mira antes de llamarlo: si es un `.ps1` de pnpm o npm,
  // `--%` le llegaría como un argumento (Codex, 2026-10-16). Lo de verdad lo
  // mide `scripts/laboratorio/encargo-en-powershell.mjs`.
  ok("el programa se busca por su nombre, por si es un script", l.includes(`Get-Command 'claude'`) && l.includes("ExternalScript"), l);
  ok(
    "las comillas simples, también las tipográficas, se doblan",
    lineaConEncargo("x", "pon 'esto' y it’s ‘así’", "powershell").startsWith("$env:ADEORQ_ENCARGO = 'pon ''esto'' y it’’s ‘‘así’’'"),
    lineaConEncargo("x", "pon 'esto' y it’s ‘así’", "powershell"),
  );
  ok(
    "una barra al final se dobla, que si no escaparía la comilla de cierre",
    lineaConEncargo("x", "la ruta C:\\a\\", "powershell").startsWith("$env:ADEORQ_ENCARGO = 'la ruta C:\\a\\\\'"),
  );
  ok(
    "en bash, comilla simple y las de dentro como '\\''",
    lineaConEncargo("claude", "pon 'esto'", "bash") === "claude 'pon '\\''esto'\\'''",
    lineaConEncargo("claude", "pon 'esto'", "bash"),
  );
}
{
  // De quién es una terminal se lee de su comando, y el encargo va dentro: uno
  // que nombre a otro CLI no puede cambiarle el dueño (`sinEncargo`).
  const envuelto = (linea: string) => `powershell.exe -NoLogo -NoExit -Command ${linea}`;
  const op = envuelto(lineaConEncargo("opencode --prompt", "hazlo como lo haría claude", "powershell"));
  ok("un encargo que nombra a Claude no convierte en Claude una terminal de opencode", kindDeComando(op) === "opencode", kindDeComando(op));
  const cl = envuelto(lineaConEncargo("claude --permission-mode auto", "compáralo con codex y gemini", "powershell"));
  ok("ni uno que nombra a Codex y Gemini cambia una de Claude", kindDeComando(cl) === "claude", kindDeComando(cl));
}
{
  // Y de verdad, en Windows: PowerShell 5.1 llamando a un programa nativo
  // (node imprimiendo su argv, que parte la línea como claude.exe).
  const os = require("node:os") as unknown as { platform(): string; tmpdir(): string };
  if (os.platform() === "win32") {
    const { spawnSync } = require("node:child_process") as unknown as {
      spawnSync(c: string, a: string[], o: { encoding: string }): { stdout: string; stderr: string };
    };
    const { writeFileSync } = require("node:fs") as unknown as { writeFileSync(p: string, t: string): void };
    const nodo = (require("node:process") as unknown as { execPath: string }).execPath;
    const imprime = `${os.tmpdir()}\\adeorq-argv-${Date.now()}.js`;
    writeFileSync(
      imprime,
      "process.stdout.write(JSON.stringify(process.argv.slice(2)).replace(/[\\u007f-\\uffff]/g,c=>'\\\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')))",
    );
    const casos = [
      'mete el iframe con allow="local-network; camera" y prueba',
      '"empieza y acaba con comillas"',
      "la ruta es C:\\carpeta\\",
      'escapa \\"esto\\" tal cual',
      "pon 'esto' & aquello | $HOME %PATH% 100%",
      "it’s ‘curvas’ y «guillemets» con ñ",
      'una línea\nOtra con "comillas"',
    ];
    const rotos = casos.filter((caso) => {
      const linea = lineaConEncargo(`& '${nodo}' '${imprime}'`, caso, "powershell");
      const r = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-Command", linea], { encoding: "utf8" });
      try {
        const llego = JSON.parse(r.stdout) as string[];
        return !(llego.length === 1 && llego[0] === caso);
      } catch {
        return true;
      }
    });
    ok(`los ${casos.length} encargos difíciles llegan enteros a un programa nativo por PowerShell 5.1`, rotos.length === 0, JSON.stringify(rotos));
  } else {
    console.log("--   la prueba de PowerShell 5.1 solo corre en Windows");
  }
}

{
  const r = pl({ cli: "agy", encargo: "haz la home", agyExe: "C:/x/agy.exe" });
  ok(
    "Antigravity se llama por la ruta que encontró Rust, con su encargo",
    r.tipo === "agy" && r.exe === "C:/x/agy.exe" && r.encargo === "haz la home",
  );
}
{
  // Su instalador solo añade su carpeta al PATH de las consolas NUEVAS, así que
  // esto pasa de verdad: sin ruta hay que caer en su columna de la tabla.
  const r = pl({ cli: "agy", encargo: "haz la home" });
  ok(
    "sin esa ruta, Antigravity cae en su línea de la tabla y no se pierde",
    r.tipo === "linea" && r.inner === "agy --mode accept-edits",
  );
}

// El primero que entró con encargo SIN una rama escrita para él, que es de lo
// que iba todo esto.
{
  const r = pl({ cli: "opencode", encargo: "arregla el header" });
  ok(
    "opencode nace con el encargo puesto, solo por declarar su bandera",
    r.tipo === "linea" && r.inner === "opencode --prompt" && r.encargo === "arregla el header",
  );
  ok("y no se le copia al portapapeles, que ya lo tiene", r.tipo === "linea" && !r.alPortapapeles);
}
{
  const r = pl({ cli: "opencode" });
  ok(
    "sin encargo, opencode abre pelado y sin envoltorio pesado",
    r.tipo === "linea" && r.inner === "opencode" && !r.encargo,
  );
}
{
  // Cursor no declara cómo recibe un encargo, así que se le copia. (El ejemplo
  // fue Codex hasta el 2026-10-06, y Amp hasta que salió del catálogo.)
  const r = pl({ cli: "cursor", encargo: "traduce los tooltips" });
  ok(
    "a quien no acepta el encargo al arrancar se le copia, no se le mete en la línea",
    r.tipo === "linea" && r.inner === "cursor-agent" && r.alPortapapeles === "traduce los tooltips",
  );
}
{
  const r = pl({ cli: "codex" });
  ok("y sin encargo no se copia nada", r.tipo === "linea" && !r.alPortapapeles);
}
{
  const r = pl({ cli: "pi", encargo: "   " });
  ok(
    "un encargo que es solo espacios no cuenta como encargo",
    r.tipo === "linea" && !r.alPortapapeles,
  );
}

// Y lo que da sentido a todo esto: un cliente NUEVO no añade una rama.
for (const id of IDS) {
  const r = pl({ cli: id, agyExe: "C:/x/agy.exe" });
  const esperado = id === "claude" ? "claude" : id === "agy" ? "agy" : "linea";
  ok(`«${id}» se abre sin ninguna rama escrita para él`, r.tipo === esperado);
  if (r.tipo === "linea") {
    // Sin contar el id de sesión que Adeorq acuña para quien lo admite al
    // nacer (Gemini): cambia en cada arranque y no es de la fila.
    const sinSesion = r.inner.replace(/ --session-id [0-9a-f-]{36}$/, "");
    ok(`  ↳ y con la línea que dice su fila`, sinSesion === lineaDeArranque(id));
  }
}

/* ── 3. El techo de nombres propios sueltos ──────────────────────────────── */

// Lo que se persigue: un `if` que pregunta QUIÉN es el CLI en vez de QUÉ SABE
// HACER. `providers.ts` queda fuera porque es justo donde deben vivir.
const SUELTO =
  /(?:cli|kind|provider)\s*===\s*"(?:claude|agy|codex|gemini|copilot|opencode|cursor|pi|kiro|shell|ollama)"|\.?id\s*===\s*"(?:claude|agy|codex)"/g;

const EXENTOS = ["src/lib/providers.ts"];

/**
 * El recuento de hoy. **Solo puede bajar.**
 *
 * Si tu cambio lo sube, no toques este número: estás escribiendo un nombre
 * propio donde debería ir una capacidad de la tabla. Si lo baja, bájalo aquí y
 * quédate con el gusto.
 *
 * ⚠ **De 49 se bajó a 18, y de esos 18, DOCE son correctos y no deben bajar.**
 * Está escrito aquí para que nadie los persiga creyendo que son deuda:
 *
 *   · **10 son `shell` y `ollama`**, que NO son clientes de la tabla. Una
 *     consola pelada no tiene login ni cuota, y el modelo de casa no gasta la
 *     suscripción de nadie. Añadir un cliente nuevo no toca ni uno de estos.
 *   · **2 son los casos propios de `arranque.ts`**: Claude nace con un id de
 *     sesión que permite retomarlo, y a Antigravity hay que llamarlo por la
 *     ruta absoluta que encontró Rust. Son diferencias reales, no descuidos.
 *
 * Los 6 restantes sí son deuda, y están medidos: 2 en el archivo del lienzo
 * (que solo guarda tres tipos de panel, y eso toca lo que ya hay guardado en
 * disco) y 4 de presentación (el orden de la lista del asistente y dos botones
 * de la barra con su propio manejador). Los otros dos del lienzo se fueron el
 * 2026-10-08 a `piezaDelLienzo`, en la tabla.
 */
const TECHO = 18;

function ficheros(dir: string): string[] {
  const salida: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = `${dir}/${e}`;
    if (statSync(p).isDirectory()) salida.push(...ficheros(p));
    else if (/\.tsx?$/.test(e)) salida.push(p);
  }
  return salida;
}

const porFichero = new Map<string, number>();
let total = 0;
for (const f of ficheros("src")) {
  const rel = f.split(/[\\/]/).join("/");
  if (EXENTOS.includes(rel)) continue;
  const n = (readFileSync(f, "utf8").match(SUELTO) ?? []).length;
  if (n) {
    porFichero.set(rel, n);
    total += n;
  }
}

if (total > TECHO) {
  console.log("\n  dónde están:");
  for (const [f, n] of [...porFichero].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(n).padStart(3)}  ${f}`);
  }
}
ok(
  `los nombres propios de CLI sueltos no suben de ${TECHO} (hay ${total})`,
  total <= TECHO,
  "alguien preguntó QUIÉN es el CLI donde debía preguntar QUÉ SABE HACER",
);
if (total < TECHO) {
  console.log(`     ↳ bajaron a ${total}: baja el TECHO en scripts/clientes-check.ts`);
}

// La lista de `cli` que ve un agente en `open_pane` vive escrita a mano en Rust
// (`src-tauri/src/mcp.rs`) y nombraba a todos menos a Grok hasta el 2026-11-03.
// Se lee el fuente: ni `tsc` ni `cargo check` la comparan con la tabla, y un
// agente que no ve «grok» en la lista no se lo pide a nadie.
{
  const rust = readFileSync("src-tauri/src/mcp.rs", "utf8");
  const m = rust.match(/Which agent to run: ([^"]+?) — or 'shell'/);
  const lista = (m?.[1] ?? "").split(",").map((s: string) => s.trim()).filter(Boolean);
  ok("`open_pane` lista los CLIs en su descripción", lista.length > 0, "no encontré «Which agent to run» en mcp.rs");
  const faltan = IDS.filter((id: string) => !lista.includes(id));
  const sobran = lista.filter((id: string) => !IDS.includes(id));
  ok(
    "y son los mismos que la tabla de proveedores",
    faltan.length === 0 && sobran.length === 0 && new Set(lista).size === lista.length,
    `faltan: ${faltan.join(", ") || "-"}; sobran o repetidos: ${sobran.join(", ") || "-"}`,
  );
}

// Cambiar de cerebro DENTRO de una sesión abierta (2026-10-08, leído en el
// código de cada CLI): Claude con `/model` y `/effort`; Gemini con `/model set`
// y su alias, sin esfuerzo; Codex y Kimi, nada, porque su `/model` abre un menú
// (y el de Codex, con un nombre detrás, se lo toma como mensaje y trabaja).
{
  const j = (xs: string[]) => xs.join(" | ");
  ok("Claude cambia modelo y esfuerzo en vivo", j(lineasEnVivo("claude", "opus", "xhigh")) === "/model opus | /effort xhigh", j(lineasEnVivo("claude", "opus", "xhigh")));
  ok("Gemini cambia el modelo con /model set y su alias", j(lineasEnVivo("gemini", "sonnet", "high")) === "/model set flash", j(lineasEnVivo("gemini", "sonnet", "high")));
  ok("a Codex no se le teclea ningún /model", lineasEnVivo("codex", "sonnet", "high").length === 0);
  ok("a Kimi no se le teclea ni /model ni /effort", lineasEnVivo("kimi", "opus", "high").length === 0);
  ok("a una consola, nada", lineasEnVivo("shell", "opus", "high").length === 0);
  ok("un cerebro sin traducción en ese CLI se calla", lineasEnVivo("gemini", "fable").length === 0);
}

console.log(fallos === 0 ? "\nTODO BIEN" : `\n${fallos} FALLOS`);
process.exit(fallos === 0 ? 0 : 1);
