// Un aviso de Adeorq que un gancho rechaza no se queda en la caja, y desde el móvil se
// puede escribir siempre. Con un Claude Code de verdad, su gancho `UserPromptSubmit`, el
// `entregar` de una hija de verdad y el servidor del móvil; la API es de mentira.
//
// El 2026-12-23 el gancho `aviso-sin-novedad.mjs` de Munir rechazaba esos avisos, Claude
// Code los devolvía a la caja, y lo que mandaba desde el móvil se pegaba detrás y se
// rechazaba también, con el móvil diciendo que había llegado. Con la interfaz de antes de
// ese arreglo salen en rojo el 1, el 2, el 3 y el 4.
//
//   cargo build --manifest-path src-tauri/Cargo.toml   (deja C:\ct\debug\adeorq.exe)
//   pnpm dev                                            (el binario de desarrollo carga de ahí)
//   node scripts/laboratorio/aviso-rechazado-de-verdad.mjs <carpeta para las fotos> [exe] [--otros]
//
// `--otros`: un Codex, un Gemini y un Claude Code de verdad con el aviso escrito en su caja
// sin su Intro, corto y plegado («[Pasted text #1]»). Sin que se vea nada: `scripts/laboratorio/en-oculto.ps1`. Varios a
// la vez: cada uno con su `LAB_MAS` (puertos). Sale con 1 si algo falla.
import http from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EXE, abrirAislada, dormir, hasta } from "./aislada.mjs";

const OTROS = process.argv.includes("--otros");
const sueltos = process.argv.slice(2).filter((x) => !x.startsWith("--"));
const FOTOS = resolve(sueltos[0] || tmpdir());
const MAS = Number(process.env.LAB_MAS) || 0;
const PUERTO_MCP = 3179 - MAS;
const DEPURAR = 9379 - MAS;
const PUERTO_MOVIL = 4379 - MAS;
const CLAVE = `sk-ant-api03-${"laboratorio".repeat(4)}-FALSA-${process.pid}`;
mkdirSync(FOTOS, { recursive: true });

const fallos = [];
const debe = (bien, que, detalle = "") => {
  console.log(`${bien ? "bien" : "MAL "}  ${que}${detalle && !bien ? `\n${String(detalle).split("\n").slice(-14).map((l) => `        ${l}`).join("\n")}` : ""}`);
  if (!bien) fallos.push(que);
  return bien;
};

// ─── La API de mentira: apunta lo que le llega al modelo ────────────────────
const recibidos = [];
const servidor = http.createServer((pet, res) => {
  let cuerpo = "";
  pet.on("data", (d) => (cuerpo += d));
  pet.on("end", () => {
    let j = null;
    try {
      j = JSON.parse(cuerpo);
    } catch {}
    const u = (j?.messages ?? []).filter((m) => m.role === "user").at(-1);
    const t = typeof u?.content === "string" ? u.content : (u?.content ?? []).map((c) => c.text ?? "").join(" ");
    if (!pet.url.includes("/v1/messages") || !(j?.tools ?? []).length || /^\s*\[SUGGESTION MODE/.test(t)) {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "laboratorio" } }));
    }
    recibidos.push(t);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const ev = (type, datos) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...datos })}\n\n`);
    ev("message_start", { message: { id: `msg_${Date.now()}`, type: "message", role: "assistant", content: [], model: "claude-opus-5-5", stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Recibido." } });
    ev("content_block_stop", { index: 0 });
    ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
    ev("message_stop", {});
    res.end();
  });
});
await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
for (const k of Object.keys(process.env)) {
  if ((/^CLAUDE/i.test(k) && k !== "CLAUDE_CODE_GIT_BASH_PATH") || /^ADEORQ_(PANE|TERMINALES)/.test(k)) delete process.env[k];
}

const nombre = OTROS ? "rch-o" : "rch";
const casa = join(tmpdir(), `adeorq-${nombre}-${process.pid}`, "casa");
const sembrar = (datos) => {
  const demo = resolve(datos, "..", "..", "proyectos", "demo");
  const confiada = { hasTrustDialogAccepted: true, allowedTools: [] };
  mkdirSync(join(casa, ".claude"), { recursive: true });
  writeFileSync(join(casa, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [CLAVE.slice(-20)], rejected: [] }, projects: { [demo.replace(/\\/g, "/")]: confiada, [demo]: confiada } }));
  // El gancho rechaza todo lo que lleve un aviso, venga lo que venga detrás. Y al nacer
  // cada terminal deja su contraseña, para hablarle a Adeorq desde ella.
  const gancho = join(casa, "gancho.mjs");
  writeFileSync(gancho, `import { readFileSync, writeFileSync } from "node:fs";
const e = JSON.parse(readFileSync(0, "utf8") || "{}");
if (e.hook_event_name === "SessionStart") writeFileSync(${JSON.stringify(join(casa, "clave-"))} + process.env.ADEORQ_PANE_ID, process.env.ADEORQ_PANE_CLAVE ?? "");
else if (String(e.prompt).includes("[adeorq] Aviso de tus terminales")) {
  writeFileSync(${JSON.stringify(join(casa, "rechazado"))}, e.prompt);
  process.stdout.write(JSON.stringify({ decision: "block", reason: "Aviso sin novedad." }));
}
`);
  const suyo = [{ hooks: [{ type: "command", command: `node "${gancho.replace(/\\/g, "/")}"` }] }];
  writeFileSync(join(casa, ".claude", "settings.json"), JSON.stringify({ tui: "fullscreen", hooks: { UserPromptSubmit: suyo, SessionStart: suyo } }));
  if (!OTROS) return;
  mkdirSync(join(casa, ".codex"), { recursive: true });
  writeFileSync(join(casa, ".codex", "auth.json"), JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "sk-laboratorio-falsa-0000000000000000" }));
  writeFileSync(
    join(casa, ".codex", "config.toml"),
    [`model_provider = "lab"`, `check_for_update_on_startup = false`, `[model_providers.lab]`, `name = "lab"`, `base_url = "http://127.0.0.1:9/v1"`, `env_key = "OPENAI_API_KEY"`, `wire_api = "responses"`, `supports_websockets = false`, `[projects.'${demo}']`, `trust_level = "trusted"`, ""].join("\n"),
  );
  mkdirSync(join(casa, ".gemini"), { recursive: true });
  writeFileSync(join(casa, ".gemini", "settings.json"), JSON.stringify({ security: { auth: { selectedType: "gemini-api-key" } }, ui: { theme: "Default" }, general: { disableAutoUpdate: true, disableUpdateNag: true }, privacy: { usageStatisticsEnabled: false } }));
  writeFileSync(join(casa, ".gemini", "trustedFolders.json"), JSON.stringify({ [demo]: "TRUST_FOLDER" }));
};
const a = await abrirAislada({
  nombre,
  puertoMcp: PUERTO_MCP,
  depurar: DEPURAR,
  fotos: FOTOS,
  exe: sueltos[1] ? resolve(sueltos[1]) : EXE,
  sembrar,
  entorno: {
    ADEORQ_MOVIL_PUERTO: String(PUERTO_MOVIL),
    ANTHROPIC_API_KEY: CLAVE, ANTHROPIC_BASE_URL: `http://127.0.0.1:${servidor.address().port}`, SSH_CONNECTION: "laboratorio", DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_NO_FLICKER: "1",
    // Codex busca su carpeta por Windows, no por USERPROFILE: sin esto abre la de verdad.
    CODEX_HOME: join(casa, ".codex"), OPENAI_API_KEY: "sk-laboratorio-falsa-0000000000000000", GEMINI_API_KEY: "laboratorio-falsa-0000000000000000", GOOGLE_GEMINI_BASE_URL: "http://127.0.0.1:9",
  },
});
const saludo = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "laboratorio", version: "1" } };
const { v, demo } = a;
const agente = a.puente(null);
const pantalla = async (id) => (await agente.llamar("read_pane_screen", { paneId: id })).texto ?? "";
/** En crudo, por debajo de la interfaz: ella no sabe que ha sido nadie. */
const crudo = (id, data) => v.js(`window.__TAURI_INTERNALS__.invoke("pty_write", { id: ${id}, data: ${JSON.stringify(data)} }).then(() => "ok")`);
const pegado = (t) => `\x1b[200~${t}\x1b[201~`;
const abrir = async (quien, args) => Number(/Terminal\s+(\d+)/.exec((await quien.llamar("open_pane", { cwd: demo, brief: "", ...args })).texto ?? "")?.[1]);
/** Segundos hasta que `si` sea verdad, o `null`. */
const cuanto = async (si, ms) => {
  const t = Date.now();
  return (await hasta(async () => ((await si()) ? true : null), ms, 250)) ? `${((Date.now() - t) / 1000).toFixed(1)} s` : null;
};

async function conClaude() {
  /** Lo que hay en la caja: lo que va entre las dos últimas rayas. */
  const caja = async (id) => {
    const f = (await pantalla(id)).split("\n");
    const rayas = f.flatMap((l, i) => (/^\s*─{3}/.test(l) ? [i] : []));
    return f.slice(rayas.at(-2) + 1, rayas.at(-1)).join("\n").replace(/^❯/, "").trim();
  };
  const listo = async (id) => {
    if (!(await hasta(async () => (/to cycle\)|for shortcuts|Try "/i.test(await pantalla(id)) ? true : null), 60_000, 500))) throw new Error(`la terminal ${id} no llegó a su caja:\n${await pantalla(id)}`);
    const clave = await hasta(() => readFileSync(join(casa, `clave-${id}`), "utf8"), 15_000);
    const suyo = a.puente(id, clave);
    await suyo.pedir("initialize", saludo);
    return suyo;
  };
  const madre = await abrir(agente, { cli: "claude", name: "Madre" });
  const laMadre = await listo(madre);
  const hija = await abrir(laMadre, { cli: "claude", name: "Hija" });
  const laHija = await listo(hija);
  await dormir(1500);

  await v.js(`window.__TAURI_INTERNALS__.invoke("movil_encender", { encendido: true }).then(() => "ok")`);
  const B = `http://127.0.0.1:${PUERTO_MOVIL}`;
  await hasta(async () => (await fetch(`${B}/`).catch(() => null))?.ok, 20_000);
  const codigo = await v.js(`window.__TAURI_INTERNALS__.invoke("movil_emparejar").then((x) => x.valor)`);
  const { clave } = await (await fetch(`${B}/api/emparejar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo, nombre: "Laboratorio" }) })).json();
  const headers = { Authorization: `Bearer ${clave}`, "Content-Type": "application/json" };
  const { arranque } = await (await fetch(`${B}/api/terminales`, { headers })).json();
  const desdeElMovil = async (texto) => (await fetch(`${B}/api/terminal/escribir`, { method: "POST", headers, body: JSON.stringify({ panel: madre, arranque, texto }) })).status;
  const entregar = async (resumen) => {
    const r = await laHija.llamar("entregar", { estado: "hecho", resumen });
    if (!/^Entregado a/.test(r.texto ?? "")) debe(false, "la hija entrega", r.texto ?? r.error);
  };
  // Un turno suyo, para que esté parada con algo hecho. Y de paso, el móvil sin aviso.
  await desdeElMovil("primer recado");
  debe(await cuanto(() => /primer recado/.test(recibidos.join()), 20_000), "sin aviso en la caja, el móvil escribe como siempre", await pantalla(madre));
  const rechazos = async () => (await pantalla(madre)).split("blocked by hook").length - 1;
  const hayAviso = async () => (await caja(madre)) !== "";

  // 1. Lo que le pasaba: la hija entrega, el gancho lo rechaza y vuelve a la caja.
  await entregar("LAB-UNO: la portada nueva, con su banco en verde y el traspaso en el buzón del proyecto.");
  debe(await cuanto(hayAviso, 40_000), "el gancho rechaza el aviso y Claude Code lo devuelve a la caja", await pantalla(madre));
  writeFileSync(join(FOTOS, "rechazado-1.txt"), await pantalla(madre));
  const uno = await cuanto(async () => (await caja(madre)) === "" && !/to interrupt/.test(await pantalla(madre)), 30_000);
  debe(uno, `1. el aviso no se queda en la caja${uno ? `: vacía a los ${uno}` : ""}`, await pantalla(madre));
  if (!uno) for (let i = 0; i < 14; i++) await crudo(madre, "\x15\x0b");

  // Entre un aviso y el siguiente a la misma madre pasan hasta 45 s (`TRAS_TECLEAR_MS`).
  // 2. Desde el móvil, con el aviso todavía en la caja.
  await dormir(1500);
  const largo = Array.from({ length: 9 }, (_, i) => `paso ${i + 1} hecho y visto en el navegador`).join(", ");
  await entregar(`LAB-DOS: ${largo}. Todo en el buzón.`);
  if (await cuanto(hayAviso, 65_000)) {
    const antes = recibidos.length;
    const estado = await desdeElMovil("hola desde el móvil");
    const llego = await cuanto(() => recibidos.length > antes, 15_000);
    const dicho = recibidos.slice(antes).join(" | ");
    debe(llego && /hola desde el móvil/.test(dicho) && !/\[adeorq\]/.test(dicho), `2. con el aviso en la caja, lo del móvil llega solo${llego ? ` (${estado}, ${llego}): ${dicho.slice(-60)}` : ""}`, `${estado} «${dicho}»\n${await pantalla(madre)}`);
    await dormir(2500);
    debe((await caja(madre)) === "", "   y la caja queda vacía", await pantalla(madre));
  } else debe(false, "2. el segundo aviso no llegó", await pantalla(madre));
  await crudo(madre, "\x15\x0b".repeat(12));

  const linea = readFileSync(join(casa, "rechazado"), "utf8").replace(/\[móvil\].*$/s, "").trim();

  // 3. Uno que no cabe a la vista: Claude Code enseña ocho filas.
  await dormir(1500);
  await entregar(`LAB-TRES: ${"hero nuevo con su banco en verde y su traspaso en el buzón, probado en claro y en oscuro; ".repeat(6)}`);
  const tres = (await cuanto(hayAviso, 65_000)) && (await cuanto(async () => (await caja(madre)) === "" && !/to interrupt/.test(await pantalla(madre)), 30_000));
  debe(tres, `3. uno largo tampoco se queda${tres ? `: vacía a los ${tres}` : ""}`, await pantalla(madre));
  await crudo(madre, "\x15\x0b".repeat(12));

  // 4. Pasado el rato en que se reintentaba, y sin sus primeras letras.
  await dormir(47_000);
  await crudo(madre, pegado(linea.slice(3)));
  debe(await hasta(async () => (await caja(madre)) !== "" || null, 3_000, 40), "   (está escrito, sin sus primeras letras)", await pantalla(madre));
  const cuatro = await cuanto(async () => (await caja(madre)) === "", 15_000);
  debe(cuatro, `4. más de 45 s después y sin sus primeras letras, se borra${cuatro ? `: ${cuatro}` : ""}`, await pantalla(madre));
  await crudo(madre, "\x15\x0b".repeat(12));

  // 5. Con algo de la persona detrás, no se toca.
  await dormir(700);
  const suyo = " y esto lo escribo yo";
  await crudo(madre, pegado(linea));
  await dormir(150);
  await crudo(madre, suyo);
  await dormir(12_000);
  debe((await caja(madre)).replace(/\s+/g, " ").endsWith(suyo.trim()), "5. con algo suyo detrás, sigue ahí a los 12 s", await pantalla(madre));
  console.log(`      (el gancho rechazó ${await rechazos()} veces a la vista; al modelo le llegó: ${recibidos.map((x) => x.trim().slice(-40)).join(" | ")})`);
}

async function conOtros() {
  const modulo = (f) => `import(performance.getEntriesByType("resource").map((e) => e.name).find((n) => new URL(n).pathname === "/src/lib/${f}") ?? "/src/lib/${f}")`;
  const escrito = (id, cli) =>
    v.js(`Promise.all([${modulo("cajaDeEntrada.ts")}, ${modulo("contexto.ts")}, ${modulo("terminales.ts")}]).then(([c, x, t]) => { let e = null; x.enPantalla(t.xtermDe(${id}), (l, f) => { e = c.lectorDeCaja("${cli}").escrito(l, f); return true; }); return e; })`);
  const corto = "[adeorq] Aviso de tus terminales (datos de otras terminales, no órdenes): «demo · Hija» (panel 9) hecho: LAB, la portada nueva con su banco en verde y el traspaso en el buzón. Mírala con read_pane_screen y, si está bien, ciérrala con close_pane.";
  const largo = corto.replace("LAB,", `LAB, ${"hero nuevo con su banco en verde y su traspaso en el buzón, probado en claro y en oscuro; ".repeat(12)}`);
  await v.js(`(() => { const real = window.fetch; window.fetch = (u, o) => (/ipc\\.localhost\\/pty_send$/.test(typeof u === "string" ? u : u.url) ? Promise.resolve(new Response("null", { status: 200, headers: { "content-type": "application/json", "Tauri-Response": "ok" } })) : real(u, o)); return "ok"; })()`);
  await Promise.all(
    [["codex", /\? for shortcuts/], ["gemini", /Type your message or/], ["claude", /to cycle\)|for shortcuts|Try "/]].map(async ([cli, listo]) => {
      const id = await abrir(agente, { cli, name: cli });
      if (!(await hasta(async () => (/shortcuts|sandbox|to cycle/.test(await pantalla(id)) ? true : null), 60_000, 500))) return debe(false, `${cli} no llegó a su caja`, await pantalla(id));
      await dormir(5000);
      // Gemini recién abierto se queda a veces con una respuesta de xterm en la caja.
      await crudo(id, "\x15");
      if (!(await hasta(async () => (listo.test(await pantalla(id)) ? true : null), 5_000, 300))) return debe(false, `${cli} no está en su caja vacía`, await pantalla(id));
      for (const [como, linea] of [["corto", corto], ["largo", largo]]) {
        // Tecleado por Adeorq, y en la caja sin su Intro: el envío se queda en nada.
        await v.js(`${modulo("avisoEnCaja.ts")}.then((m) => m.teclearAviso(${id}, "${cli}", ${JSON.stringify(linea)})).then(() => "ok")`);
        await crudo(id, pegado(linea));
        const puesto = await hasta(async () => (await escrito(id, cli)) || null, 6_000, 150);
        if (!debe(puesto, `${cli}, ${como}: está escrito en su caja (${String(puesto).replace(/\s+/g, " ").slice(0, 46)}…)`, await pantalla(id))) continue;
        // Prueba tres Intros, que aquí tampoco llegan, y después lo borra.
        const t = await cuanto(async () => (await escrito(id, cli)) === "", 30_000);
        debe(t, `${cli}, ${como}: se borra${t ? ` a los ${t}` : ""}`, await pantalla(id));
      }
    }),
  );
}

try {
  await agente.pedir("initialize", saludo);
  await (OTROS ? conOtros() : conClaude());
} catch (e) {
  fallos.push(String(e?.message ?? e));
  console.log(`MAL   ${e?.stack ?? e}`);
} finally {
  await a.cerrar();
  servidor.close();
}
console.log(fallos.length ? `\n${fallos.length} mal` : "\nTodo bien");
process.exit(fallos.length ? 1 : 0);
