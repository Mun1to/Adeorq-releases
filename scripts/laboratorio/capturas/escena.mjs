// Lo común de todas las fotos: abrir la conversación con la ventana de pruebas,
// dejarla del tamaño de la foto, sembrar lo que guarda el navegador, recargar y
// esperar a que las terminales pinten.
import { readFileSync } from "node:fs";
import { conectar, dormir } from "./cdp.mjs";

export { dormir };
export const ANCHO = 1920;
export const ALTO = 1080;
export const ESCALA = 2;

// Lo que la casa de pruebas no puede tener, porque no hay sesión iniciada en
// ningún CLI: las cuentas conectadas de Sam, su plan y su cuota. Las llamadas de
// la página a Rust viajan por `fetch` a ipc.localhost, así que se contestan en
// `GUARDA` con estos datos de demostración.
/** Cuándo se renueva la semana de una cuenta, como lo escribe Claude Code
 *  («Nov 6, 9am (Europe/Madrid)»), a tantos días del día de la foto: una fecha
 *  fija se queda en el pasado y la tarjeta de Cuentas enseña una semana que ya
 *  acabó. */
const renuevaEn = (dias) => `${new Date(Date.now() + dias * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}, 9am (Europe/Madrid)`;

const DEMO = {
  conectadas: [".claude", ".codex", ".gemini"],
  plan: { subscription: "max", tier: "default_claude_max_5x" },
  planTrabajo: { subscription: "team", tier: "default_claude_team" },
  limites: {
    lines: [
      { label: "Current session", percent: 38, resets: "6am (Europe/Madrid)", resetsAt: 0 },
      { label: "Current week (all models)", percent: 22, resets: renuevaEn(4), resetsAt: 0 },
    ],
    note: "",
    plan: "",
  },
  limitesTrabajo: {
    lines: [
      { label: "Current session", percent: 9, resets: "7am (Europe/Madrid)", resetsAt: 0 },
      { label: "Current week (all models)", percent: 61, resets: renuevaEn(2), resetsAt: 0 },
    ],
    note: "",
    plan: "",
  },
  limitesCodex: {
    lines: [
      { label: "Current session", percent: 17, resets: "", resetsAt: 3 },
      { label: "Current week (all models)", percent: 31, resets: "", resetsAt: 100 },
    ],
    note: "",
    plan: "plus",
  },
  // La de Copilot, como la saca `cuota_de_copilot` (el mes, en «Premium»).
  limitesCopilot: {
    lines: [{ label: "Current month (Premium)", percent: 24, resets: "", resetsAt: 500 }],
    note: "",
    plan: "",
  },
  // Lo que cuenta de la MÁQUINA de quien hace la foto: su memoria, sus núcleos,
  // los modelos que tiene descargados y la versión de su binario de pruebas.
  // El equipo de Sam es un portátil corriente.
  pulso: { ramMb: 1650, ramPct: 10, sistemaMb: 9400, sistemaPct: 59, totalMb: 16000, procesos: 41, agentes: 7, cpuPct: 9, nucleos: 8 },
  modelosLocales: ["qwen3:4b", "nomic-embed-text:latest"],
  // La lista de bóvedas sale de la de Obsidian, en el %APPDATA% DE VERDAD, que
  // la casa no aísla: el resumen de la Memoria en el Perfil enseñaba el nombre
  // y las notas de la bóveda de quien hace la foto. Aquí, la de Sam (casa.mjs).
  bovedas: [{ path: "P:\\notes", name: "notes", docs: 7, abierta: true }],
  // «Conectar tu Claude Code» enseña la ruta del binario que corre, que es la
  // carpeta de compilación de quien hace la foto (`C:\ct\...`). Aquí, una de Sam.
  comandoMcp: '"P:\\Adeorq\\adeorq.exe" --mcp',
  version: JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")).version,
};

/** El uso de Sam (`uso_historia`), que pintan el inicio y el Perfil: doscientos
 *  días de cubos de una hora, como los devuelve Rust. Con sus pocas sesiones
 *  grabadas el año saldría con una casilla; esto es un taller que lleva medio
 *  año trabajando, menos los fines de semana y con los doce últimos días
 *  seguidos. Lleva semilla: las tandas en inglés y en español pintan lo mismo.
 *  Se escribe como función y viaja a la página con su texto, sin dependencias. */
function historiaDeSam(ahora) {
  let semilla = 20261018;
  const azar = () => (semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648;
  const elegir = (pesos) => {
    let r = azar() * pesos.reduce((a, [, p]) => a + p, 0);
    for (const [x, p] of pesos) if ((r -= p) <= 0) return x;
    return pesos[0][0];
  };
  const PROYECTOS = [["storefront-api", 34], ["landing-web", 20], ["mobile-app", 18], ["invoice-cli", 12], ["docs-site", 9], ["design-tokens", 7]];
  const MODELOS = [[["claude", "claude-opus-5-5"], 46], [["claude", "claude-sonnet-5-5"], 32], [["claude", "claude-haiku-5-5"], 7], [["codex", "gpt-5.6-terra"], 15]];
  const DIAS = 200;
  const dos = (n) => String(n).padStart(2, "0");
  const horaUtc = (d) => `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())}T${dos(d.getUTCHours())}`;
  const ya = new Date(ahora);
  const cubos = [];
  for (let atras = DIAS; atras >= 0; atras--) {
    const dia = new Date(ya.getFullYear(), ya.getMonth(), ya.getDate() - atras);
    const finde = dia.getDay() === 0 || dia.getDay() === 6;
    const salto = azar();
    if (atras > 12 && salto < (finde ? 0.6 : 0.12)) continue;
    // Empezó con poco y fue a más; de vez en cuando, un día de los gordos.
    const rampa = 0.3 + 0.7 * (1 - atras / DIAS);
    const total = (finde ? 0.4 : 1) * rampa * (35 + azar() * 140) * 1e6 * (azar() < 0.05 ? 2.4 : 1);
    const empieza = 9 + Math.floor(azar() * 2);
    let horas = Array.from({ length: 5 + Math.floor(azar() * 5) }, (_, i) => empieza + i + (i > 3 ? 1 : 0));
    if (atras === 0) horas = horas.filter((h) => h <= ya.getHours()).concat(ya.getHours() < empieza ? [ya.getHours()] : []);
    const deHoy = [elegir(PROYECTOS), elegir(PROYECTOS)];
    for (const h of horas) {
      const cuantos = azar() < 0.4 ? 2 : 1;
      for (let k = 0; k < cuantos; k++) {
        const [cli, modelo] = elegir(MODELOS);
        const t = (total / horas.length / cuantos) * (0.6 + azar() * 0.8);
        const codex = cli === "codex";
        cubos.push({
          hora: horaUtc(new Date(dia.getFullYear(), dia.getMonth(), dia.getDate(), h)),
          cli,
          modelo,
          carpeta: "P:\\projects\\" + deHoy[k],
          entrada: Math.round(t * (codex ? 0.1 : 0.004)),
          salida: Math.round(t * (codex ? 0.02 : 0.011)),
          cacheLeida: Math.round(t * (codex ? 0.88 : 0.955)),
          cacheEscrita: codex ? 0 : Math.round(t * 0.03),
          respuestas: 1 + Math.round(t / 900000),
        });
      }
    }
  }
  return { cubos, archivos: 412 };
}

/** `uso_historia` de verdad devuelve solo los cubos de las cuentas pedidas, cada
 *  uno con la suya (`cliente|carpeta`, como `claveDe`), y la curva de «En qué se
 *  va la cuota» tira los que no son de la cuenta que pinta: sin esto salía una
 *  recta. Lo de Claude se reparte como en `conversacionesDeSam`: lo de
 *  mobile-app es de la cuenta del trabajo. Viaja a la página con su texto. */
function deSusCuentas(historia, cuentas, ahora) {
  if (!Array.isArray(cuentas) || !cuentas.length) return historia;
  const deTrabajo = (c) => String(c.dir).includes("claude-work");
  const cubos = [];
  for (const c of historia.cubos) {
    const trabajo = c.cli === "claude" && c.carpeta.endsWith("mobile-app");
    const suya = cuentas.find((x) => x.provider === c.cli && (c.cli !== "claude" || deTrabajo(x) === trabajo));
    if (suya) cubos.push({ ...c, cuenta: `${suya.provider}|${suya.dir}` });
  }
  // En la historia no hay nada de Copilot y su curva no tenía de dónde salir: su
  // única conversación de `conversacionesDeSam`, «Textos del pie», hace tres
  // horas (la vista une los puntos con rectas, así que sube en diagonal).
  const copilot = cuentas.find((x) => x.provider === "copilot");
  if (copilot) {
    const d = new Date(ahora - 3 * 3600000);
    const dos = (n) => String(n).padStart(2, "0");
    const t = 0.8e6;
    cubos.push({
      hora: `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())}T${dos(d.getUTCHours())}`,
      cli: "copilot",
      modelo: "claude-sonnet-5-5",
      carpeta: "P:\\projects\\landing-web",
      entrada: Math.round(t * 0.004),
      salida: Math.round(t * 0.011),
      cacheLeida: Math.round(t * 0.955),
      cacheEscrita: Math.round(t * 0.03),
      respuestas: 1,
      cuenta: `${copilot.provider}|${copilot.dir}`,
    });
  }
  return { ...historia, cubos };
}

/** Las conversaciones de Sam desde que se renovó cada cuenta
 *  (`uso_conversaciones`), que pinta «En qué se va la cuota». Las grabadas son
 *  de noviembre y caen fuera de la ventana de hoy: la lista saldría vacía. Las
 *  de sus cuatro paneles llevan su mismo título, y las cifras son las mismas en
 *  inglés y en español. Viaja a la página con su texto, como la de arriba. */
function conversacionesDeSam(args, ahora, ingles) {
  const cuenta = (args.cuentas || [])[0] || { provider: "claude", dir: "" };
  const trabajo = String(cuenta.dir).includes("claude-work");
  const H = 3600000;
  // [proyecto, título en español, en inglés, modelo, millones de tokens, horas atrás, clase, abierta por]
  const DE = {
    claude: [
      ["storefront-api", "Fallo en la prueba del descuento", "Discount test failure", "claude-opus-5-5", 38.4, 0.4, "propia", ""],
      ["landing-web", "Botón de modo oscuro", "Header dark mode toggle", "claude-opus-5-5", 17.9, 1.2, "propia", ""],
      ["storefront-api", "Revisión aparte del descuento", "Separate review of the discount", "claude-sonnet-5-5", 9.6, 0.9, "delegada", "Fallo en la prueba del descuento|Discount test failure"],
      ["docs-site", "Guía de instalación", "Install guide", "claude-sonnet-5-5", 6.2, 26, "propia", ""],
      ["design-tokens", "Paleta del modo oscuro", "Dark mode palette", "claude-opus-5-5", 4.1, 30, "escritorio", ""],
      ["docs-site", "Resumen del changelog", "Changelog summary", "claude-haiku-5-5", 1.3, 49, "programa", ""],
    ],
    trabajo: [
      ["mobile-app", "Dependencias y pruebas", "Dependencies and test suite", "claude-opus-5-5", 44.7, 0.3, "propia", ""],
      ["mobile-app", "Pantalla de pago en iOS", "iOS checkout screen", "claude-sonnet-5-5", 22.5, 5, "propia", ""],
      ["storefront-api", "Índices de la tabla de pedidos", "Orders table indexes", "claude-opus-5-5", 12.8, 29, "propia", ""],
    ],
    codex: [
      ["invoice-cli", "Opción de moneda para el total", "Currency flag for the total", "gpt-5.6-terra", 11.2, 0.6, "propia", ""],
      ["storefront-api", "Migración de los cupones", "Coupons migration", "gpt-5.6-terra", 4.7, 2.5, "propia", ""],
    ],
    copilot: [["landing-web", "Textos del pie", "Footer copy", "claude-sonnet-5-5", 0.8, 3, "propia", ""]],
  };
  const lista = cuenta.provider === "claude" ? (trabajo ? DE.trabajo : DE.claude) : DE[cuenta.provider] || [];
  const dos = (n) => String(n).padStart(2, "0");
  const horaUtc = (d) => `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())}T${dos(d.getUTCHours())}`;
  // Todas dentro de la ventana que se pidió, aunque sea la de cinco horas.
  const desde = Date.parse(`${args.desde || ""}:00:00Z`) || ahora - 7 * 24 * H;
  const caben = Math.max(0.2, (ahora - desde) / H - 0.1);
  return lista.map(([proyecto, es, en, modelo, millones, atras, clase, madre], i) => {
    const t = millones * 1e6;
    const codex = modelo.startsWith("gpt");
    // Nunca antes de la renovación, aunque la ventana se abriera hace minutos.
    const fin = Math.max(desde, ahora - Math.min(atras, caben * 0.9) * H);
    const empieza = Math.max(desde, fin - (1 + (i % 3)) * H);
    return {
      id: `sam-${cuenta.provider}-${trabajo ? "t" : "p"}-${i}`,
      cli: cuenta.provider,
      cuenta: `${cuenta.provider}|${cuenta.dir}`,
      proyecto: "P:\\projects\\" + proyecto,
      titulo: ingles ? en : es,
      clase,
      abiertaPor: madre ? madre.split("|")[ingles ? 1 : 0] : "",
      nombre: clase === "delegada" ? (ingles ? en : es) : "",
      desde: horaUtc(new Date(empieza)),
      hasta: horaUtc(new Date(fin)),
      ultima: new Date(fin).toISOString(),
      gastos: [{
        modelo,
        subagentes: false,
        entrada: Math.round(t * (codex ? 0.1 : 0.004)),
        salida: Math.round(t * (codex ? 0.02 : 0.011)),
        cacheLeida: Math.round(t * (codex ? 0.88 : 0.955)),
        cacheEscrita: codex ? 0 : Math.round(t * 0.03),
        respuestas: 1 + Math.round(t / 900000),
      }],
    };
  });
}

/** Lo que la casa falsa no aísla, tapado en la página antes de que cargue nada.
 *  La brújula no sale a la red: tiene que ser un FALLO de red, porque con una
 *  respuesta de error la app borra la credencial guardada. Lo que suena en el
 *  equipo (`media_now`), las claves del Administrador de credenciales
 *  (`secret_*`) y el estado de la barra no se leen nunca del de verdad. */
const GUARDA = `(() => {
  const real = window.fetch.bind(window);
  const DEMO = ${JSON.stringify(DEMO)};
  const responde = (valor) => Promise.resolve(new Response(JSON.stringify(valor), { status: 200, headers: { "content-type": "application/json", "Tauri-Response": "ok" } }));
  const enHoras = (l) => ({ ...l, lines: l.lines.map((x) => (x.resetsAt ? { ...x, resetsAt: Date.now() + x.resetsAt * 3600000 } : x)) });
  const historiaDeSam = ${historiaDeSam.toString()};
  const conversacionesDeSam = ${conversacionesDeSam.toString()};
  const deSusCuentas = ${deSusCuentas.toString()};
  // Sin WebGL2, las terminales nacen con el pintado de reserva, que es texto y
  // el que sale en las fotos y en el volcado. Si nacían con WebGL y luego se
  // les quitaba (sinWebgl), las columnas se quedaban las que midió WebGL, que a
  // doble escala redondea la celda a píxeles del dispositivo (Cascadia a 15 px:
  // 8,5 en vez de 8,79): en la Cabina, 90 columnas en un hueco de 87 y la
  // última cortada por la derecha («whole numbe»). Solo xterm pide WebGL2.
  const contexto = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (tipo, ...resto) {
    return tipo === "webgl2" ? null : contexto.call(this, tipo, ...resto);
  };
  window.fetch = (a, b) => {
    const url = typeof a === "string" ? a : (a && a.url) || "";
    if (/supabase\\.co|openrouter\\.ai/.test(url)) return Promise.reject(new TypeError("Failed to fetch"));
    // Los comandos de los complementos viajan como «plugin:app|version».
    const plugin = decodeURIComponent(url).match(/^https?:\\/\\/ipc\\.localhost\\/plugin:([a-z-]+)\\|([a-z_]+)$/);
    if (plugin && plugin[1] === "app" && plugin[2] === "version") return responde(DEMO.version);
    // Sin versión nueva a la vista: la tarjeta de actualizar es de quien hace la foto.
    if (plugin && plugin[1] === "updater" && plugin[2] === "check") return responde(null);
    const m = url.match(/^https?:\\/\\/ipc\\.localhost\\/([a-z_]+)$/);
    if (m) {
      let args = {};
      try { args = JSON.parse(typeof (b && b.body) === "string" ? b.body : "{}"); } catch {}
      const cmd = m[1];
      const dir = args.configDir || "";
      if (cmd === "media_now" || cmd === "secret_get" || cmd === "secret_put" || cmd === "secret_forget" || cmd === "openrouter_info") return responde(null);
      // El estado de la barra (proyectos escondidos, orden, fijados) vive en la
      // carpeta de la app DE VERDAD, que la casa de pruebas no aísla: ni se lee
      // el de quien hace la foto ni se le escribe encima.
      if (cmd === "load_ui_state") return responde("{}");
      if (cmd === "save_ui_state") return responde(null);
      // Discord tampoco lo aísla la casa de pruebas: con el de quien hace la
      // foto abierto, la app publicaría su actividad en ese perfil.
      if (cmd === "discord_set" || cmd === "discord_clear") return responde(null);
      if (cmd === "pulso") return responde(DEMO.pulso);
      if (cmd === "ollama_models") return responde(DEMO.modelosLocales);
      // El arranque con Windows gobierna la app INSTALADA: el binario de pruebas
      // contesta con un aviso de que no lo está, que en la foto no pinta nada.
      if (cmd === "autostart_get") return responde(false);
      if (cmd === "account_ready") return responde(dir ? dir.includes("claude-work") : DEMO.conectadas.includes(args.homeDir || ""));
      if (cmd === "plan_info") return responde(dir.includes("claude-work") ? DEMO.planTrabajo : DEMO.plan);
      if (cmd === "usage_limits") return responde(dir.includes("claude-work") ? DEMO.limitesTrabajo : DEMO.limites);
      // Copilot lanzaría el «copilot» de verdad, con la cuenta de quien vuelca.
      if (cmd === "usage_of" && args.provider === "codex") return responde(enHoras(DEMO.limitesCodex));
      if (cmd === "usage_of" && args.provider === "copilot") return responde(enHoras(DEMO.limitesCopilot));
      if (cmd === "uso_historia") return responde(deSusCuentas(historiaDeSam(Date.now()), args.cuentas, Date.now()));
      if (cmd === "uso_conversaciones") return responde(conversacionesDeSam(args, Date.now(), localStorage.getItem("adeorq-lang") === "en"));
      if (cmd === "memoria_vaults") return responde(DEMO.bovedas);
      // Un error de Tauri también llega con 200: lo dice su cabecera, no el estado.
      if (cmd === "claude_conexiones") return real(a, b).then((r) => (r.headers.get("Tauri-Response") === "ok" ? r.json().then((plan) => responde({ ...plan, comando: DEMO.comandoMcp })) : r));
    }
    return real(a, b);
  };
})();`;

export async function abrir() {
  const p = await conectar();
  await p.enviar("Network.enable", {});
  await p.enviar("Network.setBlockedURLs", { urls: ["*supabase.co*", "*openrouter.ai*"] });
  await p.enviar("Page.enable", {});
  await p.enviar("Page.addScriptToEvaluateOnNewDocument", { source: GUARDA });
  await p.tamano(ANCHO, ALTO, ESCALA);
  p.inv = (cmd, args) => p.llamar((c, a) => window.__TAURI_INTERNALS__.invoke(c, a), cmd, args ?? {});
  return p;
}

/** Escribe claves del navegador. Un valor `null` la borra; un objeto va como JSON. */
export function sembrar(p, claves) {
  return p.llamar((c) => {
    for (const [k, v] of Object.entries(c)) {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
    }
  }, claves);
}

export async function recargar(p, espera = 6000) {
  await p.enviar("Page.reload", {});
  await dormir(1500);
  await p.esperar(`!!document.querySelector('header.topbar')`, 20000);
  await dormir(espera);
}

/** Recarga con unas claves del navegador ya puestas ANTES de que la app lea
 *  nada. Escribirlas y recargar después no vale: la app guarda su tablero cada
 *  vez que cambia (también cuando se le cierran las terminales), y según quién
 *  llegue antes pisa lo sembrado y vuelve el tablero de antes. */
export async function recargarCon(p, claves, espera) {
  const fuente = `(() => { const c = ${JSON.stringify(claves)}; for (const [k, v] of Object.entries(c)) { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)); } })();`;
  const { identifier } = await p.enviar("Page.addScriptToEvaluateOnNewDocument", { source: fuente });
  await recargar(p, espera);
  await p.enviar("Page.removeScriptToEvaluateOnNewDocument", { identifier });
}

/** El fondo. La app lo sirve por su protocolo de archivos, que solo deja pasar
 *  la carpeta de datos DE VERDAD, no la de pruebas: la imagen existe (y por eso
 *  la app se pinta como cristal), pero no carga. Se le da aquí, tal cual. */
export async function ponerFondo(p) {
  const b64 = readFileSync("P:\\data\\Adeorq\\fondo.jpg").toString("base64");
  return p.llamar((datos) => {
    const img = document.querySelector("img.fondo-medio");
    if (!img) return "sin fondo en la página";
    img.src = "data:image/jpeg;base64," + datos;
    return new Promise((ok) => {
      img.onload = () => ok(`fondo ${img.naturalWidth}x${img.naturalHeight}`);
      img.onerror = () => ok("el fondo no cargó");
      setTimeout(() => ok("el fondo tarda"), 4000);
    });
  }, b64);
}

/** Clic de verdad en el elemento más pequeño cuyo texto es EXACTAMENTE ese. */
export async function clicExacto(p, texto, dentro = "body") {
  const pos = await p.llamar(
    (txt, raiz) => {
      const base = document.querySelector(raiz) ?? document.body;
      const els = [...base.querySelectorAll("*")].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (e.textContent ?? "").trim() === txt;
      });
      els.sort((a, b) => a.getBoundingClientRect().width * a.getBoundingClientRect().height - b.getBoundingClientRect().width * b.getBoundingClientRect().height);
      const e = els[0];
      if (!e) return null;
      e.scrollIntoView({ block: "nearest" });
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    },
    texto,
    dentro,
  );
  if (!pos) {
    console.log(`  (no encuentro «${texto}»)`);
    return false;
  }
  await p.raton(pos.x, pos.y);
  return true;
}

/** El ratón, a un sitio donde no levante ningún rótulo. */
export const apartarRaton = (p) => p.raton(960, 1076, "mover");

/** Con la escala de la foto, el lienzo WebGL de xterm se queda al tamaño de la
 *  pantalla de verdad. Soltándolo, la terminal cae a su pintado de reserva, que
 *  es texto y sale nítido a cualquier escala. */
export async function sinWebgl(p) {
  for (let vuelta = 0; vuelta < 6; vuelta++) {
    const quedan = await p.js(`(() => { let n = 0; for (const c of document.querySelectorAll('.xterm canvas:not(.xterm-link-layer)')) { const g = c.getContext('webgl2'); const e = g && g.getExtension('WEBGL_lose_context'); if (e && !g.isContextLost()) e.loseContext(); n++; } return n; })()`);
    if (!quedan) return;
    await dormir(1500);
  }
}

/** Las pantallas que viven dentro del Perfil (`DEL_PERFIL` de `lib/vistas.ts`)
 *  ya no tienen pestaña: se llega a ellas tocando su resumen en el Perfil. */
const DEL_PERFIL = ["cuentas", "gasto", "agenda", "memoria", "comandos"];

export async function vista(p, clave, espera = 1500) {
  if (DEL_PERFIL.includes(clave)) {
    await p.clic(`header.topbar nav.tabs button.tab[data-tab="perfil"]`);
    await dormir(1500);
    await p.clic(`.perfil-secciones button.perfil-seccion[data-seccion="${clave}"]`);
  } else {
    await p.clic(`header.topbar nav.tabs button.tab[data-tab="${clave}"]`);
  }
  await dormir(espera);
}

/** El panel de la Cabina que reproduce una sesión grabada. La última palabra de
 *  la línea dice de qué CLI era; va SIN el id de la sesión, porque con él la app
 *  cambiaría la línea por la de retomar esa conversación de verdad. El panel
 *  lee el transcript más reciente de su carpeta, que es el de la grabación. */
export function panelGrabado({ nombre, proyecto, grabacion, cli = "claude" }) {
  return {
    name: nombre,
    cwd: `P:\\projects\\${proyecto}`,
    command: ["cmd.exe", "/k", `chcp 65001 >nul && node P:\\bin\\repetir.mjs P:\\rec\\${grabacion} ${cli}`],
  };
}

/** Recargar la página no cierra las terminales de antes: se cierran aquí. Recién
 *  abierta, la app sigue restaurando una a una las de la vez anterior, y la que
 *  nace después de matar se queda viva y sin panel: tras recargar salía en la
 *  Cabina como «· recuperada» (seis en la primera tanda del 2026-12-09). Se mata
 *  hasta que tres miradas seguidas, a un segundo, no encuentran ninguna. */
export async function cerrarTerminales(p) {
  let total = 0;
  for (let vacias = 0, i = 0; vacias < 3 && i < 30; i++) {
    const vivas = await p.inv("pty_vivas").catch(() => []);
    for (const v of vivas) await p.inv("pty_kill", { id: v.id }).catch(() => {});
    total += vivas.length;
    vacias = vivas.length ? 0 : vacias + 1;
    await dormir(1000);
  }
  return total;
}
