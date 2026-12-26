// El aviso al móvil cuando no estás delante, y lo tuyo de hoy, en una Adeorq de verdad.
//
// `aviso-movil.js` y `movil-tarea.js` van contra dobles. Aquí es la app compilada y aislada
// (`aislada.mjs`), con un móvil emparejado y una lista de mentira en este equipo:
//
//   · un programa de fuera pide abrir una terminal y no hay nadie: sale hacia el móvil;
//   · contigo delante no sale, y sale solo cuando llevas dos minutos sin tocar nada;
//   · tu lista (`mi-lista.json`) se lee con su llave, y lo contestado en el móvil llega a ella.
//
// El móvil está suscrito a una dirección de este equipo donde no hay nadie, así que el aviso
// nunca sale a internet: lo que se cuenta es que Rust intentó mandarlo (`rastro.log`).
//
//   cargo build --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
//   node scripts/laboratorio/movil-te-avisa-de-verdad.mjs [exe]          unos cuatro minutos
import { createECDH, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { EXE, abrirAislada, dormir, hasta } from "./aislada.mjs";

const exe = process.argv[2] ?? EXE;
const PUERTO_MOVIL = 41_000 + (process.pid % 900);
const B = `http://127.0.0.1:${PUERTO_MOVIL}`;
let fallos = 0;
const comprobar = (bien, que, detalle = "") => {
  console.log(`${bien ? "OK   " : "FALLA"} ${que}${!bien && detalle ? `\n      ${detalle}` : ""}`);
  if (!bien) fallos++;
};

// Tu lista: otro programa de este equipo.
const LLAVE = randomBytes(12).toString("hex");
const contestado = [];
const lista = createServer((q, r) => {
  const u = new URL(q.url, "http://127.0.0.1");
  const json = (n, v) => r.writeHead(n, { "content-type": "application/json" }).end(JSON.stringify(v));
  if (q.method === "GET") {
    if (u.searchParams.get("k") !== LLAVE) return json(403, { error: "Sin llave." });
    return json(200, { loTuyo: [{ clave: "c:horno", tipo: "decision", titulo: "¿Cambio el horario de la puerta? Pone el de verano.", proyecto_nombre: "Tienda", porque: "", opciones: [{ texto: "Sí" }, { texto: "Ahora no" }], dia: "2026-12-26" }] });
  }
  let c = "";
  q.on("data", (d) => (c += d)).on("end", () => { contestado.push(JSON.parse(c)); json(200, { ok: true }); });
});
await new Promise((ok) => lista.listen(0, "127.0.0.1", ok));
const suya = `http://127.0.0.1:${lista.address().port}`;

const a = await abrirAislada({
  nombre: "avisa", puertoMcp: 42_000 + (process.pid % 900), depurar: 9600 + (process.pid % 100), exe, aparte: true,
  // Lo de fuera, como viene de fábrica: para abrir una terminal pide tu clic.
  fueraConTodo: false,
  entorno: { ADEORQ_MOVIL_PUERTO: String(PUERTO_MOVIL) },
  sembrar: (d) => {
    writeFileSync(join(d, "llave.txt"), `${LLAVE}\n`);
    writeFileSync(join(d, "mi-lista.json"), JSON.stringify({ leer: `${suya}/datos`, contestar: `${suya}/responder`, llave: join(d, "llave.txt") }));
  },
});
const intentos = () => {
  const f = join(a.base, "datos", "Adeorq", "rastro.log");
  return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter((l) => /no se pudo mandar el aviso a «Laboratorio»/.test(l)).length : 0;
};
try {
  const { v } = a;
  const inv = (c, x = {}) => v.js(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(x)}).then((r) => JSON.stringify(r ?? null), (m) => "ERROR " + m)`);
  await inv("movil_encender", { encendido: true });
  const codigo = JSON.parse(await inv("movil_emparejar")).valor;
  const { clave } = await (await fetch(`${B}/api/emparejar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo, nombre: "Laboratorio" }) })).json();
  comprobar(!!clave, "el móvil se empareja");
  const AUT = { Authorization: `Bearer ${clave}`, "Content-Type": "application/json" };
  const ec = createECDH("prime256v1");
  const p256dh = ec.generateKeys("base64url");
  // El 9 es el puerto de «descartar»: ahí no contesta nadie.
  const sub = await fetch(`${B}/api/push/suscribir`, { method: "POST", headers: AUT, body: JSON.stringify({ endpoint: "https://127.0.0.1:9/lab", p256dh, auth: randomBytes(16).toString("base64url") }) });
  comprobar(sub.ok, "y pide los avisos", sub.status);

  // Lo tuyo de hoy.
  const leida = JSON.parse(await inv("tareas_de_hoy"));
  comprobar(leida?.tareas?.length === 1 && leida.tareas[0].titulo === "¿Cambio el horario de la puerta?", "tu lista se lee con su llave", JSON.stringify(leida));
  const t = await (await fetch(`${B}/api/tarea?clave=c:horno`, { headers: AUT })).json();
  comprobar(t.titulo === "¿Cambio el horario de la puerta?" && t.opciones?.length === 2, "el móvil abre esa cosa", JSON.stringify(t));
  comprobar(!JSON.stringify([leida, t]).includes(LLAVE), "y la llave no sale del PC");
  const c = await fetch(`${B}/api/tarea/contestar`, { method: "POST", headers: AUT, body: JSON.stringify({ clave: "c:horno", sel: [0], texto: "" }) });
  comprobar(c.ok && contestado.length === 1 && contestado[0].clave === "c:horno" && contestado[0].sel[0] === 0 && contestado[0].k === LLAVE, "lo contestado en el móvil llega a tu lista", `${c.status} ${JSON.stringify(contestado.map(({ k, ...x }) => x))}`);
  comprobar((await fetch(`${B}/api/tarea?clave=c:horno`)).status === 401, "sin la clave del móvil no se lee nada");

  // Un programa de fuera quiere abrir una terminal, y no hay nadie.
  const pide = async (que) => {
    const fuera = a.puente(null, undefined, 240_000);
    await fuera.pedir("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "programa-de-fuera", version: "1" } });
    // El puente se engancha a la app con la primera llamada, no al nacer.
    await hasta(async () => /Arranque de Adeorq/.test((await fuera.llamar("get_active_panes", {})).texto ?? ""), 20_000, 500);
    const p = { fuera, dijo: null };
    p.va = fuera.llamar("open_pane", { cli: "claude", cwd: a.demo, name: que, brief: que }).then((r) => (p.dijo = r));
    return p;
  };
  const ventana = (d) => v.js(`!!document.querySelector(".abrir-modal") === ${d}`);
  const decirNo = () => v.js(`document.querySelector(".abrir-modal .modal-cancel")?.click(), 1`);
  await v.enviar("Emulation.setFocusEmulationEnabled", { enabled: false });
  const antes = intentos();
  let p = await pide("Mira el horario");
  comprobar(await hasta(() => ventana(true), 20_000), "la ventana de «quiere abrir una terminal» sale en el PC", JSON.stringify(p.dijo));
  const t0 = Date.now();
  await hasta(() => intentos() > antes, 60_000, 500);
  const sale = (Date.now() - t0) / 1000;
  comprobar(intentos() === antes + 1 && sale > 15 && sale < 45, `sin nadie delante sale hacia el móvil, una vez, a los ${sale.toFixed(0)} s`, `${intentos() - antes}`);
  await decirNo();
  await p.va;
  p.fuera.cerrar();

  // Contigo delante: a los veinte segundos no sale. Te has ido sin contestar, así que sale al
  // cumplirse dos minutos de tu último gesto. La petición caduca a los dos minutos y tras un «No»
  // hay medio minuto sin preguntas: por eso el último gesto va un rato antes que ella.
  await v.enviar("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const x of [300, 307, 314]) await v.enviar("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: 300 });
  const gesto = Date.now();
  const contigo = intentos();
  await dormir(40_000);
  p = await pide("Mira el catálogo");
  comprobar(await hasta(() => ventana(true), 20_000), "la segunda petición también sale en el PC", JSON.stringify(p.dijo));
  await dormir(45_000);
  comprobar(intentos() === contigo, "contigo delante, a los 45 segundos no ha ido nada al móvil", `${intentos() - contigo}`);
  await hasta(() => intentos() > contigo, 60_000, 500);
  const alIrte = (Date.now() - gesto) / 1000;
  comprobar(intentos() === contigo + 1 && alIrte > 115 && alIrte < 145, `te vas sin contestar y sale a los ${alIrte.toFixed(0)} s de tu último gesto`, `${intentos() - contigo}`);
  await decirNo();
  await p.va;
  p.fuera.cerrar();
} catch (e) {
  comprobar(false, "el laboratorio se cayó", e?.stack ?? e);
} finally {
  await a.cerrar();
  lista.close();
}
console.log(fallos ? `\n${fallos} FALLOS` : "\nTodo bien.");
process.exit(fallos ? 1 : 0);
