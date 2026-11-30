// Datos de muestra encima del doble del conserje: el taller inventado de Sam (sus
// seis proyectos, sus sesiones, sus cuentas, sus decisiones y su agenda), para
// que Chat, Decisiones y Perfil › Cuentas, Agenda y Comandos se vean llenos y
// creíbles en el probador de diseños y en las fotos de un rediseño. Son los mismos
// datos que las capturas de la web (`capturas/textos.mjs` y `escena.mjs`): nada
// sale de la máquina de nadie, y las fechas se cuentan desde hoy.
//
// Va DESPUÉS del doble, nunca solo: envuelve su `invoke` y contesta lo suyo; lo
// demás sigue yendo al doble, que lo contesta o lo rechaza como siempre.
//
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/doble-conserje.js \
//        scripts/laboratorio/doble-muestra.js <tu-guion.js>
//
// El probador (`probador/probador.mjs`) lo carga solo detrás del doble. Los bancos
// que cargan solo `doble-conserje.js` no lo ven: sus casas siguen vacías.
//
// Lo que se toca a mano en el probador (contestar una decisión, tachar un
// objetivo, descartar una idea, quitar una web) cambia en memoria y vuelve a su
// sitio al recargar. Los encargos programados viven en `sessionStorage`, como en
// el doble, y aguantan la recarga.
async (page) => {
  await page.addInitScript(() => {
    const T = window.__TAURI_INTERNALS__;
    // Sin el doble debajo no hay a quién envolver; y dos veces, nunca.
    if (!T || window.__muestra) return;
    window.__muestra = true;
    const base = T.invoke;

    const ahora = Date.now();
    const seg = Math.floor(ahora / 1000);
    const MIN = 60_000;
    const HORA = 3_600_000;
    const DIA = 86_400_000;
    const copia = (x) => JSON.parse(JSON.stringify(x));
    const dos = (n) => String(n).padStart(2, "0");
    const fechaDe = (ms) => {
      const d = new Date(ms);
      return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
    };
    const HOY = fechaDe(ahora);
    const CASA = "C:\\Users\\sam";
    const DATOS = `${CASA}\\AppData\\Local\\Adeorq`;
    const P = (proyecto) => `C:\\proyectos\\${proyecto}`;

    // ── Proyectos ───────────────────────────────────────────────────────────
    const PROYECTOS = ["storefront-api", "landing-web", "mobile-app", "invoice-cli", "docs-site", "design-tokens"];

    // ── Cuentas (Perfil › Cuentas) ──────────────────────────────────────────
    // Dos de Claude Code: la de siempre (Max, predeterminada) y «Trabajo» (Team).
    const DIR_TRABAJO = `${DATOS}\\cuentas\\claude-trabajo`;
    localStorage.setItem("adeorq-accounts", JSON.stringify({
      accounts: [{ id: "cuenta-trabajo", label: "Trabajo", dir: DIR_TRABAJO, provider: "claude" }],
      defaultAccount: "main:claude",
    }));
    // La sección «En la web» sale ya en el primer pintado.
    localStorage.setItem("adeorq-cuentas-web", "1");
    // Nueve instalados de once: Kiro y Kimi, no.
    const NPM = `${CASA}\\AppData\\Roaming\\npm`;
    const INSTALADOS = {
      claude: `${CASA}\\.local\\bin\\claude.exe`,
      codex: `${NPM}\\codex.cmd`,
      gemini: `${NPM}\\gemini.cmd`,
      opencode: `${NPM}\\opencode.cmd`,
      agy: `${CASA}\\AppData\\Local\\Programs\\Antigravity\\bin\\agy.exe`,
      copilot: `${NPM}\\copilot.cmd`,
      cursor: `${CASA}\\AppData\\Local\\cursor-agent\\cursor-agent.cmd`,
      grok: `${NPM}\\grok.cmd`,
      pi: `${NPM}\\pi.cmd`,
    };
    // Con sesión: las de casa de Claude, Codex, Gemini, opencode y Antigravity, y la de Trabajo.
    // Grok y Pi, sin conectar; Copilot y Cursor no dejan huella («no se sabe»).
    const CONECTADAS = [".claude", ".codex", ".gemini", ".local/share/opencode", ".gemini/antigravity-cli"];
    // Cuándo se renueva la semana, como lo escribe Claude Code y a tantos días de hoy.
    const renuevaEn = (dias) => `${new Date(ahora + dias * DIA).toLocaleDateString("en-US", { month: "short", day: "numeric" })}, 9am (Europe/Madrid)`;
    const LIMITES = {
      lines: [
        { label: "Current session", percent: 38, resets: "6pm (Europe/Madrid)", resetsAt: 0 },
        { label: "Current week (all models)", percent: 22, resets: renuevaEn(4), resetsAt: 0 },
        { label: "Current week (Sonnet only)", percent: 9, resets: renuevaEn(4), resetsAt: 0 },
      ],
      note: "",
      plan: "",
    };
    const LIMITES_TRABAJO = {
      lines: [
        { label: "Current session", percent: 9, resets: "7pm (Europe/Madrid)", resetsAt: 0 },
        { label: "Current week (all models)", percent: 61, resets: renuevaEn(2), resetsAt: 0 },
      ],
      note: "",
      plan: "",
    };
    const LIMITES_CODEX = {
      lines: [
        { label: "Current session", percent: 17, resets: "", resetsAt: ahora + 3 * HORA },
        { label: "Current week (all models)", percent: 31, resets: "", resetsAt: ahora + 100 * HORA },
      ],
      note: "",
      plan: "plus",
    };
    // «En la web»: el navegador de los agentes, con webs dentro, fuera y sin saber, y una
    // bloqueada (LinkedIn) con la sesión abierta.
    const caduca = (dias) => Math.floor((ahora + dias * DIA) / 1000);
    const web = {
      disponible: true, abierto: false, entrando: null, de_antes: null, error: null,
      sitios: [
        { id: "google", grupo: "cuentas", dentro: true, caduca: caduca(160), pista: "sam@example.com", con: null },
        { id: "search-console", grupo: "cuentas", dentro: true, caduca: null, pista: null, con: "google" },
        { id: "youtube", grupo: "cuentas", dentro: false, caduca: null, pista: null, con: null },
        { id: "x", grupo: "cuentas", dentro: null, caduca: null, pista: null, con: null },
        { id: "canva", grupo: "cuentas", dentro: true, caduca: caduca(24), pista: null, con: null },
        { id: "github", grupo: "vivo", dentro: true, caduca: caduca(300), pista: "sam-builds", con: null },
        { id: "cloudflare", grupo: "vivo", dentro: true, caduca: caduca(18), pista: null, con: null },
        { id: "supabase", grupo: "vivo", dentro: null, caduca: null, pista: null, con: null },
        { id: "resend", grupo: "vivo", dentro: false, caduca: null, pista: null, con: null },
        { id: "linkedin", grupo: "bloqueado", dentro: true, caduca: caduca(300), pista: null, con: null },
        { id: "stripe", grupo: "bloqueado", dentro: false, caduca: null, pista: null, con: null },
        { id: "bancos", grupo: "bloqueado", dentro: false, caduca: null, pista: null, con: null },
      ],
    };
    // Una clave de API guardada (la de Gemini) y lo que llevan gastado los chats por API.
    const claves = [{ proveedor: "gemini", cola: "Q7xk" }];
    const gasto = { total: 0.47, dias: { [HOY]: 0.06, [fechaDe(ahora - DIA)]: 0.19, [fechaDe(ahora - 3 * DIA)]: 0.22 } };

    // ── Skills (Comandos › Tus skills y el carril del Chat) ─────────────────
    const SKILLS = [
      ["review-pr", "Revisa el pull request abierto y di qué tiene que cambiar antes de fusionarlo.", 23],
      ["write-tests", "Escribe las pruebas que le faltan al archivo que tienes delante.", 14],
      ["ship", "Pasa las comprobaciones, sube la versión y etiqueta la publicación.", 9],
      ["changelog", "Convierte los commits desde la última etiqueta en una entrada del registro de cambios.", 4],
      ["fix-lint", "Arregla lo que dice el linter sin cambiar el comportamiento.", 0],
      ["explain", "Explica esta parte del código a alguien que llega nuevo.", 0],
    ].map(([name, description, veces]) => ({ name, description, invocation: `/${name}`, folder: name, origen: "tuya", veces }));
    const SKILLS_FUERA = [
      { name: "pdf", description: "Lee, junta, parte y rellena archivos PDF.", invocation: "/pdf", folder: "pdf", origen: "claude.ai", veces: 0 },
      { name: "frontend-design", description: "Diseña pantallas con una dirección visual clara antes de escribir el código.", invocation: "/frontend-design", folder: "frontend-design", origen: "plugin", veces: 2 },
    ];

    // ── Sesiones (Agenda › Tus sesiones, el Chat › Sesiones y la barra) ─────
    const SESIONES = [
      { id: "5a1f0c2e-7b3d-4e91-a6c4-2d8e9f013b71", project: "storefront-api", title: "Fallo en la prueba del descuento", state: "pregunta", hours: 0.2, live: true, fresh: "activa", sizeKb: 412, agentsTotal: 2 },
      { id: "8c3e1d47-2f6a-4b08-9d15-7e4a2c6b90f3", project: "landing-web", title: "Botón de modo oscuro", state: "ofrece", hours: 0.6, live: true, fresh: "activa", sizeKb: 268, agentsTotal: 0 },
      { id: "b27d9e14-5c80-4f3a-8e62-1a9f4d7c3e05", project: "mobile-app", title: "Dependencias y pruebas", state: "lista", hours: 1.4, live: true, fresh: "activa", sizeKb: 590, agentsTotal: 3 },
      { id: "019a3c5e-8d21-7f40-b6e9-3c7a1d2e4f58", project: "invoice-cli", title: "Opción de moneda para el total", state: "", hours: 2.3, live: false, fresh: "activa", sizeKb: 133, agentsTotal: 0, fuente: "codex" },
      { id: "e4b8a2c1-9f37-4d6e-8a05-6c2f1b3d7e90", project: "docs-site", title: "Enlaces rotos de la documentación", state: "a_medias", hours: 6.5, live: false, fresh: "activa", sizeKb: 204, agentsTotal: 1 },
      { id: "7d2e5f91-4a3c-4b8e-9f06-2c1d8e7a5b34", project: "storefront-api", title: "Límite de peticiones en /cart/total", state: "lista", hours: 27, live: false, fresh: "dormida", sizeKb: 356, agentsTotal: 0 },
      { id: "3f6c8b2a-1e94-4a7d-b530-9d2e7f4c1a68", project: "design-tokens", title: "Exportar los tokens a CSS", state: "lista", hours: 50, live: false, fresh: "dormida", sizeKb: 178, agentsTotal: 0 },
    ];
    const agoDe = (h) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 24 ? `${Math.floor(h)} h` : `${Math.floor(h / 24)} d`);
    const sesionesDeSam = () => SESIONES.map((s) => ({
      id: s.id, title: s.title, state: s.state, fresh: s.fresh, hours: s.hours, mtime: Math.floor(seg - s.hours * 3600),
      ago: agoDe(s.hours), cwd: P(s.project), resumeCwd: P(s.project), project: s.project,
      folder: `C--proyectos-${s.project}`, live: s.live, sizeKb: s.sizeKb, agentsLive: 0, agentsTotal: s.agentsTotal,
      fuente: s.fuente ?? "claude", cuenta: "",
    }));
    // El estado que el doble da a cada sesión abierta (`session_context`).
    window.__estadoDe = { ...(window.__estadoDe ?? {}), ...Object.fromEntries(SESIONES.map((s) => [s.id, s.state === "pregunta" || s.state === "ofrece" ? "tuya" : s.state || "a_medias"])) };
    const ENCARGOS = {
      "5a1f0c2e-7b3d-4e91-a6c4-2d8e9f013b71": { encargo: "Que el descuento redondee a céntimos enteros y pasen las cuatro pruebas" },
      "8c3e1d47-2f6a-4b08-9d15-7e4a2c6b90f3": { encargo: "Botón de modo oscuro en la cabecera, siguiendo al sistema mientras no se elija" },
      "b27d9e14-5c80-4f3a-8e62-1a9f4d7c3e05": { encargo: "Actualizar las dependencias y dejar las pruebas en verde" },
      "e4b8a2c1-9f37-4d6e-8a05-6c2f1b3d7e90": { encargo: "Buscar los enlaces rotos de la documentación y hacer la lista" },
    };
    const iso = (atrasMin) => new Date(ahora - atrasMin * MIN).toISOString();
    const MENSAJES = {
      "5a1f0c2e-7b3d-4e91-a6c4-2d8e9f013b71": [
        { rol: "tu", texto: "La prueba del descuento falla desde ayer. Arréglala sin tocar el resto del cálculo del total.", hora: iso(34), herramientas: [] },
        { rol: "agente", texto: "Primero la reproduzco: `pnpm test discount` falla en 1 de 4. Con 4499 céntimos y un código del 10 %, el total sale 4049,1 cuando tendría que ser 4049.\n\nEl fallo está en `src/cart/total.ts`: se redondea el total, no el descuento.", hora: iso(31), herramientas: ["Bash", "Read", "Grep"] },
        { rol: "agente", texto: "Lo cambio para redondear una sola vez, sobre el descuento:\n\n```ts\nconst discount = Math.round(cents * rate);\nreturn cents - discount;\n```\n\nCon eso pasan las 4 pruebas. No he hecho commit.", hora: iso(24), herramientas: ["Edit", "Bash"] },
        { rol: "tu", texto: "Bien. ¿Y los códigos que ya han caducado?", hora: iso(18), herramientas: [] },
        { rol: "agente", texto: "Eso no lo decido yo, porque cambia lo que ve el cliente al pagar. Te he dejado la pregunta en **Decisiones** con las tres opciones y la que recomiendo.\n\nMientras tanto: ¿hago commit del arreglo del redondeo en la rama `fix/discount-rounding`?", hora: iso(12), herramientas: ["mcp__adeorq__ask_decision"] },
      ],
      "8c3e1d47-2f6a-4b08-9d15-7e4a2c6b90f3": [
        { rol: "tu", texto: "Pon un botón de modo oscuro en la cabecera. Que siga al sistema hasta que alguien elija.", hora: iso(70), herramientas: [] },
        { rol: "agente", texto: "Hecho en `src/components/Header.astro`: el botón guarda la elección y, mientras no haya una, sigue a `prefers-color-scheme`. Lo he mirado en claro y en oscuro, a 1440 y a 390 de ancho, y el contraste del menú pasa en los dos.\n\n¿Lo subo a la rama `dark-mode` y abro el pull request?", hora: iso(36), herramientas: ["Edit", "Bash", "mcp__playwright__browser_take_screenshot"] },
      ],
      "b27d9e14-5c80-4f3a-8e62-1a9f4d7c3e05": [
        { rol: "tu", texto: "Actualiza las dependencias que estén atrasadas y deja las pruebas en verde.", hora: iso(150), herramientas: [] },
        { rol: "agente", texto: "Había 7 atrasadas. He subido 6; `react-native-reanimated` la dejo como está porque la 4 cambia la API de las animaciones y rompería la lista de pedidos.\n\nLas 38 pruebas pasan. Está en la rama `deps/noviembre`, sin fusionar.", hora: iso(84), herramientas: ["Bash", "Edit", "Task"] },
      ],
      "019a3c5e-8d21-7f40-b6e9-3c7a1d2e4f58": [
        { rol: "tu", texto: "Añade una opción --currency al comando total, con EUR de fábrica.", hora: iso(160), herramientas: [] },
        { rol: "agente", texto: "Añadida `--currency` (EUR, USD o GBP). El total se sigue calculando en céntimos y solo cambia cómo se escribe. Falta decidir si una moneda desconocida es un error o cae a EUR.", hora: iso(138), herramientas: ["shell", "apply_patch"] },
      ],
      "e4b8a2c1-9f37-4d6e-8a05-6c2f1b3d7e90": [
        { rol: "tu", texto: "Busca los enlaces rotos de la documentación y haz la lista.", hora: iso(420), herramientas: [] },
        { rol: "agente", texto: "Llevo 112 de 180 páginas. De momento, 5 enlaces rotos: 3 apuntan a la guía de pagos vieja y 2 a anclas que ya no existen.", hora: iso(390), herramientas: ["Bash", "WebFetch"] },
      ],
    };

    // ── El Chat: las conversaciones de Sam con Adeo ─────────────────────────
    // Sustituyen a las de prueba del doble (`vieja*`), que son de otro taller.
    const convs = window.__conversaciones;
    if (convs) {
      for (const id of Object.keys(convs)) if (id.startsWith("vieja")) delete convs[id];
      const t = (min) => seg - Math.round(min * 60);
      const turno = (n, rol, texto, min) => ({ n, rol, texto, resumen: texto.split("\n")[0].slice(0, 90), cuando: t(min) });
      const trabajo = (panel, cli, modelo, proyecto, encargo, sesion, n, min) => ({
        panel, cli, modelo, cuenta: "", carpeta: P(proyecto), encargo, abierto: ahora - min * MIN, eligio: "router",
        porque: cli === "codex" ? "Es oficio y va con Codex, que tiene la semana más libre." : modelo === "opus" ? "Es de juicio: cambia lo que ve el cliente." : "Es oficio: el criterio ya está escrito.",
        turno: n, sesion, arranque: 1, soltado: false,
      });
      const conv = (id, titulo, min, turnos, trabajos = [], cerebro) => ({ id, titulo, turnos, trabajos, router: true, creada: t(min + 2), ...(cerebro ? { cerebro } : {}) });
      const lista = [
        conv("samviernes", "Antes del viernes: redondeo y modo oscuro", 40, [
          turno(1, "tu", "Antes del viernes: que el descuento redondee bien y que la portada tenga modo oscuro. Y mira si la app del móvil sigue sin estado vacío en los pedidos.", 40),
          turno(2, "conserje", "Son tres trabajos y no se pisan, así que abro tres sesiones:\n\n- **storefront-api**: el redondeo del descuento. Ya hay una prueba que falla, así que empieza por ahí.\n- **landing-web**: el botón de modo oscuro en la cabecera, siguiendo al sistema mientras no elijas.\n- **mobile-app**: el estado vacío de la lista de pedidos.\n\nTe aviso cuando alguna te pregunte algo.", 39),
          turno(3, "tu", "La de storefront-api dice que hay dos formas de redondear. ¿Cuál es la buena?", 22),
          turno(4, "conserje", "Redondear **una vez, sobre el descuento**, y nunca sobre el total. Con 4499 céntimos y un 10 % el descuento es 449,9: redondeado son 450 y el total queda en 4049. Redondeando el total salía 4049,1 en un sitio y 4049 en otro, que es justo lo que pilla la prueba.\n\nEs lo que ya tienes escrito en tu nota «Redondeo», y es lo que ha hecho la sesión.", 21),
          turno(5, "tu", "Vale. Cuando acaben las tres, ¿qué me queda para el viernes?", 9),
          turno(6, "conserje", "Si las tres terminan como van:\n\n1. Revisar la opción de moneda de **invoice-cli**, que la tiene Codex a medias.\n2. Decidir qué hace un código de descuento caducado: te lo he dejado en Decisiones.\n3. El registro de cambios, que lo redacta solo el encargo programado del viernes a las 17:00.\n\nNada más bloquea el lanzamiento.", 8),
        ], [
          trabajo(1, "claude", "opus", "storefront-api", "Que el descuento redondee a céntimos enteros y pasen las cuatro pruebas", "5a1f0c2e-7b3d-4e91-a6c4-2d8e9f013b71", 2, 38),
          trabajo(2, "claude", "sonnet", "landing-web", "Botón de modo oscuro en la cabecera, siguiendo al sistema mientras no se elija", "8c3e1d47-2f6a-4b08-9d15-7e4a2c6b90f3", 2, 38),
          trabajo(3, "claude", "sonnet", "mobile-app", "Estado vacío para la lista de pedidos", "b27d9e14-5c80-4f3a-8e62-1a9f4d7c3e05", 2, 37),
        ]),
        conv("samdeps", "Las dependencias atrasadas de la API", 26 * 60, [
          turno(1, "tu", "¿Qué dependencias tiene atrasadas storefront-api y cuáles rompen algo si las subo?", 26 * 60),
          turno(2, "conserje", "Lo ha mirado el encargo semanal de los lunes: hay 4 atrasadas. Tres son parches y se suben sin más; la cuarta, `zod`, pasa de la 3 a la 4 y cambia cómo se escriben los errores de validación, así que tocaría las respuestas de la API.\n\n¿Abro una sesión para subir las tres seguras y dejo `zod` para otro día?", 26 * 60 - 1),
          turno(3, "tu", "Sí, las tres seguras.", 26 * 60 - 3),
          turno(4, "conserje", "Abierta en **storefront-api** con Sonnet: es oficio y el criterio ya está claro.", 26 * 60 - 4),
        ], [trabajo(1, "claude", "sonnet", "storefront-api", "Subir las tres dependencias que son parches y pasar las pruebas", "7d2e5f91-4a3c-4b8e-9f06-2c1d8e7a5b34", 4, 26 * 60 - 4)]),
        conv("samdespliegue", "Por qué tarda tanto el despliegue de docs-site", 2 * 24 * 60 + 200, [
          turno(1, "tu", "El despliegue de docs-site tarda nueve minutos. Antes eran dos.", 2 * 24 * 60 + 200),
          turno(2, "conserje", "Lo miro sin abrir nada: en el registro del último despliegue, el paso que ha crecido es la optimización de imágenes, que vuelve a procesar las 340 cada vez porque la caché se perdió al cambiar de carpeta.\n\nCon recuperar la caché vuelve a los dos minutos. ¿Abro una sesión para eso?", 2 * 24 * 60 + 198),
          turno(3, "tu", "No, ya lo hago yo mañana.", 2 * 24 * 60 + 190),
          turno(4, "conserje", "Te lo dejo apuntado en los objetivos de mañana.", 2 * 24 * 60 + 189),
        ]),
        conv("samregalo", "Ideas para las tarjetas regalo", 4 * 24 * 60 + 90, [
          turno(1, "tu", "Piensa cómo harías las tarjetas regalo, sin escribir código todavía.", 4 * 24 * 60 + 90),
          turno(2, "conserje", "Lo más sencillo que aguanta: una tarjeta es un código de descuento **con saldo**, no un producto. Así reutiliza el redondeo que ya está probado y no hace falta un segundo sistema de pagos.\n\nPero en tu METAS.md está aparcada hasta que haya 100 pedidos a la semana, y ahora vais por 61. Lo dejo como idea, sin abrir nada.", 4 * 24 * 60 + 87),
        ], [], "opus"),
        conv("sammovil", "Probar la app del móvil con mala cobertura", 6 * 24 * 60 + 300, [
          turno(1, "tu", "Quiero ver cómo se porta la lista de pedidos con una conexión mala.", 6 * 24 * 60 + 300),
          turno(2, "conserje", "Abro una sesión en **mobile-app** que la pruebe con la red limitada a 3G lenta y con cortes, y que te diga qué pantallas se quedan en blanco.", 6 * 24 * 60 + 298),
          turno(3, "tu", "¿Qué ha salido?", 6 * 24 * 60 + 120),
          turno(4, "conserje", "Dos pantallas se quedan en blanco sin decir nada: la lista de pedidos al cargar y el detalle cuando falla la red. La tercera, la de vacío, no existe todavía. Está en tus metas de mobile-app.", 6 * 24 * 60 + 119),
        ], [trabajo(1, "claude", "sonnet", "mobile-app", "Probar la lista de pedidos con la red lenta y con cortes", "", 2, 6 * 24 * 60 + 298)]),
        conv("samplanes", "Repasar el texto de los planes", 9 * 24 * 60 + 400, [
          turno(1, "tu", "Repasa el texto de la sección de planes de la portada. Que se entienda sin leer la letra pequeña.", 9 * 24 * 60 + 400),
          turno(2, "conserje", "Abierta en **landing-web**. Le pido que no toque los precios, que salen de la API.", 9 * 24 * 60 + 398),
        ], [trabajo(1, "claude", "sonnet", "landing-web", "Repasar el texto de los planes sin tocar los precios", "", 2, 9 * 24 * 60 + 398)]),
        conv("samdespliegue1", "El primer despliegue de mobile-app", 16 * 24 * 60, [
          turno(1, "tu", "¿Qué falta para el primer despliegue de mobile-app en pruebas?", 16 * 24 * 60),
          turno(2, "conserje", "Falta la ruta de salud del servidor y que las pruebas de la lista de pedidos pasen. Las dos están en tus objetivos de esta semana.", 16 * 24 * 60 - 2),
        ]),
      ];
      for (const c of lista) convs[c.id] = c;
    }

    // ── Decisiones: dos te esperan (una con imágenes por opción), dos contestadas ──
    const IMG = (n) => ({ n, tipo: "image/png", ancho: 640, alto: 360 });
    const decisiones = [
      {
        id: "samcabecera", vigencia: "viva", panel: 2, se_teclea: true, proyecto: "landing-web", creada: ahora - 7 * MIN,
        titulo: "¿Qué cabecera lleva la portada del plan Oficina?",
        contexto: "Tres maquetas con los mismos textos; cambia cómo se reparte el espacio. Las tres están ya en modo claro y oscuro.",
        preguntas: [
          {
            id: "A", titulo: "La cabecera", opciones: [
              { texto: "El precio a la vista", detalle: "El plan Oficina y su precio en una tarjeta, a la derecha del titular.", recomendada: true, imagen: IMG(1) },
              { texto: "Una captura de la tienda", detalle: "El panel de la tienda ocupa la mitad derecha; el precio baja a la sección de planes.", recomendada: false, imagen: IMG(2) },
              { texto: "Solo texto, centrado", detalle: "Titular y botón en el centro, sin imagen. La que antes carga.", recomendada: false, imagen: IMG(3) },
            ],
          },
          {
            id: "B", titulo: "El botón principal", opciones: [
              { texto: "Empezar gratis", detalle: "Lleva al alta; el plan se elige después.", recomendada: true },
              { texto: "Ver los planes", detalle: "Baja a la tabla de precios.", recomendada: false },
            ],
          },
        ],
      },
      {
        id: "samcaducado", vigencia: "viva", panel: 1, se_teclea: true, proyecto: "storefront-api", creada: ahora - 12 * MIN,
        titulo: "¿Qué hace el carrito con un código de descuento caducado?",
        contexto: "El arreglo del redondeo ya está. Este caso sigue abierto, y cambia lo que ve el cliente al pagar.",
        preguntas: [
          {
            id: "A", titulo: "Qué pasa al pagar", opciones: [
              { texto: "Rechazar el código y decir por qué", detalle: "El total se queda como estaba y el cliente lee el motivo.", recomendada: true },
              { texto: "Aplicarlo igual hasta medianoche", detalle: "Más amable, pero la tienda regala un descuento que había cerrado.", recomendada: false },
              { texto: "Quitarlo sin decir nada", recomendada: false },
            ],
          },
          {
            id: "B", titulo: "Dónde se escribe el mensaje", opciones: [
              { texto: "En la respuesta de la API", detalle: "Un solo sitio, y todos los clientes enseñan el mismo texto.", recomendada: true },
              { texto: "En cada cliente", recomendada: false },
            ],
          },
        ],
      },
      {
        id: "sampruebas", vigencia: "contestada", panel: 3, proyecto: "mobile-app", creada: ahora - 26 * HORA,
        titulo: "¿Con qué se prueban las pantallas del móvil?",
        preguntas: [{ id: "A", titulo: "Herramienta", opciones: [{ texto: "Jest", detalle: "Ya está en package.json.", recomendada: true }, { texto: "Vitest", recomendada: false }] }],
        respuesta: { cuando: ahora - 25 * HORA, desde: "el PC", elecciones: { A: { opcion: 1 } }, entregada: true },
      },
      {
        id: "samoscuro", vigencia: "contestada", proyecto: "landing-web", creada: ahora - 2 * DIA - 3 * HORA,
        titulo: "Modo oscuro: ¿seguir al sistema o recordar la elección?",
        preguntas: [{ id: "A", titulo: "De fábrica", opciones: [{ texto: "Seguir al sistema", recomendada: false }, { texto: "Recordar la elección, y seguir al sistema mientras no haya una", recomendada: true }] }],
        respuesta: { cuando: ahora - 2 * DIA - 2 * HORA, desde: "Pixel 8 · Chrome", elecciones: { A: { opcion: 2 } }, entregada: true },
      },
    ];
    const cambianDecisiones = () => setTimeout(() => window.__emitir?.("decisiones:cambian", null), 0);
    const laDecision = (id) => {
      const d = decisiones.find((x) => x.id === id);
      if (!d) throw new Error("Esa decisión ya no está.");
      return d;
    };
    // Las maquetas de la cabecera, dibujadas aquí: una por opción.
    const maqueta = (n) => new Promise((ok, mal) => {
      const c = document.createElement("canvas");
      c.width = 640;
      c.height = 360;
      const g = c.getContext("2d");
      const caja = (x, y, w, h, r, color) => {
        g.fillStyle = color;
        g.beginPath();
        g.roundRect(x, y, w, h, r);
        g.fill();
      };
      const letra = (peso, px) => `${peso} ${px}px "Segoe UI", system-ui, sans-serif`;
      g.fillStyle = "#f7f5f0";
      g.fillRect(0, 0, 640, 360);
      g.fillStyle = "#1d2330";
      g.font = letra(700, 16);
      g.fillText("Storefront", 28, 34);
      g.font = letra(500, 12);
      g.fillStyle = "#5b6475";
      ["Producto", "Planes", "Ayuda"].forEach((s, i) => g.fillText(s, 400 + i * 70, 33));
      caja(28, 52, 584, 1, 0, "#e4e0d8");
      const boton = (x, y) => {
        caja(x, y, 150, 40, 10, "#e8692c");
        g.fillStyle = "#fff";
        g.font = letra(600, 14);
        g.fillText("Empezar gratis", x + 22, y + 25);
      };
      if (n === 3) {
        g.textAlign = "center";
        g.fillStyle = "#1d2330";
        g.font = letra(700, 30);
        g.fillText("Tu tienda, lista para vender", 320, 150);
        g.font = letra(400, 15);
        g.fillStyle = "#5b6475";
        g.fillText("Pagos, pedidos y envíos en un solo sitio.", 320, 182);
        g.textAlign = "left";
        boton(245, 214);
      } else {
        g.fillStyle = "#1d2330";
        g.font = letra(700, 27);
        g.fillText("Tu tienda,", 28, 132);
        g.fillText("lista para vender", 28, 166);
        g.font = letra(400, 14);
        g.fillStyle = "#5b6475";
        g.fillText("Pagos, pedidos y envíos", 28, 198);
        g.fillText("en un solo sitio.", 28, 218);
        boton(28, 244);
      }
      if (n === 1) {
        caja(370, 92, 242, 196, 16, "#ffffff");
        caja(370, 92, 242, 4, 2, "#e8692c");
        g.fillStyle = "#5b6475";
        g.font = letra(600, 13);
        g.fillText("PLAN OFICINA", 394, 130);
        g.fillStyle = "#1d2330";
        g.font = letra(700, 40);
        g.fillText("29 €", 394, 182);
        g.font = letra(400, 14);
        g.fillStyle = "#5b6475";
        g.fillText("al mes, IVA incluido", 394, 206);
        ["Hasta 5 personas", "Pedidos sin límite"].forEach((s, i) => {
          caja(394, 228 + i * 22, 8, 8, 4, "#3fae6a");
          g.fillText(s, 410, 236 + i * 22);
        });
      }
      if (n === 2) {
        caja(332, 80, 288, 220, 12, "#1d2330");
        caja(348, 98, 90, 10, 5, "#3a4253");
        for (let i = 0; i < 4; i++) {
          caja(348, 124 + i * 28, 160, 8, 4, "#3a4253");
          caja(560, 124 + i * 28, 44, 8, 4, i === 1 ? "#e8692c" : "#4f5a70");
        }
        [38, 64, 50, 82, 70].forEach((h, i) => caja(360 + i * 46, 286 - h, 28, h, 4, i === 3 ? "#e8692c" : "#4f5a70"));
      }
      c.toBlob((b) => (b ? b.arrayBuffer().then(ok, mal) : mal(new Error("sin imagen"))), "image/png");
    });

    // ── La bandeja: lo que proponen los agentes (Decisiones › Ideas, Agenda) ──
    let notas = [
      { line: 1, kind: "idea", project: "storefront-api", text: "Guardar el total del carrito mientras el carrito no cambie" },
      { line: 2, kind: "paso", project: "landing-web", text: "La página de preguntas sigue sin meta descripción" },
      { line: 3, kind: "paso", project: "mobile-app", text: "La lista de pedidos no tiene estado vacío" },
    ];

    // ── Objetivos (Agenda: los de hoy y los días del calendario) ────────────
    const DIAS = new Map();
    const poner = (atras, lineas) => DIAS.set(fechaDe(ahora - atras * DIA), lineas.map(([done, text], idx) => ({ idx, text, done })));
    // Los días viejos del calendario, de días laborables y casi siempre cerrados.
    const RELLENO = [
      "Revisar los pull requests abiertos", "Pasar las pruebas de la API", "Contestar a las tiendas que escribieron",
      "Actualizar las dependencias", "Repasar los textos de la portada", "Preparar la demo del jueves",
      "Cerrar las incidencias de la semana", "Ordenar la documentación", "Probar el pago con tarjeta de pruebas",
      "Medir lo que tarda la portada en cargar", "Revisar el contraste de los botones", "Hacer copia de la base de datos",
    ];
    for (let atras = 45; atras > 8; atras--) {
      const d = new Date(ahora - atras * DIA);
      if (d.getDay() === 0 || d.getDay() === 6 || atras % 7 === 3) continue;
      const total = 2 + (atras % 3);
      const hechos = atras % 5 === 0 ? total - 1 : total;
      poner(atras, Array.from({ length: total }, (_, k) => [k < hechos, RELLENO[(atras * 3 + k) % RELLENO.length]]));
    }
    poner(8, [[true, "Sección de planes"], [true, "Texto de la portada"]]);
    poner(6, [[true, "Esqueleto del proyecto"], [true, "Primer despliegue"]]);
    poner(5, [[true, "Ruta de salud"], [false, "Pruebas de la lista de pedidos"]]);
    poner(3, [[true, "Tirar para refrescar los pedidos"], [true, "Documentar los descuentos"], [true, "Revisar el contraste"]]);
    poner(2, [[true, "Totales en céntimos enteros"], [true, "Exportar los tokens a CSS"]]);
    poner(1, [[true, "Límite de peticiones en /cart/total"], [true, "Repaso del texto de los planes"], [false, "Buscador de la documentación"]]);
    poner(0, [[true, "Arreglar la prueba del descuento"], [false, "Sacar el modo oscuro"], [false, "Revisar la opción de moneda"], [false, "Decidir qué hace un código caducado"]]);
    const dia = (date) => ({ date, goals: copia(DIAS.get(date) ?? []), path: `${DATOS}\\objetivos\\${date}.md` });
    const elObjetivo = (lista, a) => {
      const i = lista.findIndex((g) => g.idx === a.idx && g.text === a.text);
      if (i < 0) throw new Error("Ese objetivo ha cambiado: vuelve a mirarlo.");
      return i;
    };
    const renumerar = (lista) => lista.forEach((g, i) => (g.idx = i));

    // ── Metas (Agenda › Próximos pasos) ─────────────────────────────────────
    const METAS = {
      "storefront-api": {
        metas: [
          { title: "Un cobro que nunca redondea mal", done: false, when: "todos los totales que devuelve la API son céntimos enteros, con una prueba por cada descuento." },
          { title: "Códigos de descuento", done: true, when: "" },
        ],
        parked: ["**Tarjetas regalo**. Desbloquea cuando: haya 100 pedidos a la semana."],
      },
      "landing-web": {
        metas: [{ title: "Una portada que venda el plan Oficina", done: false, when: "el plan Oficina está en la página, en oscuro y en claro, y las preguntas frecuentes contestan las tres que hace la gente." }],
        parked: ["La página de preguntas sigue sin meta descripción."],
      },
      "mobile-app": {
        metas: [
          { title: "Pedidos de fiar con mala cobertura", done: false, when: "la lista de pedidos enseña que carga, que falló o que está vacía, y refresca al tirar." },
          { title: "Avisos en el móvil", done: false, when: "un pedido enviado llega al teléfono en menos de un minuto." },
        ],
        parked: [],
      },
    };

    // ── Encargos programados: en `sessionStorage`, donde los busca el doble ──
    // Con su propia marca y no mirando si ya hay lista: el doble guarda la suya,
    // vacía, en cuanto la app la pide, y una carga sin la muestra ya la habría dejado.
    if (sessionStorage.getItem("__muestraProgramados") !== "1") {
      sessionStorage.setItem("__muestraProgramados", "1");
      const programado = (id, nombre, encargo, proyecto, cuando, cli, ultimas) => ({
        id, nombre, encargo, cwd: P(proyecto), cli, cuando, activo: true, creado: ahora - 21 * DIA,
        ultima: ultimas[0]?.cuando ?? 0, ultimoDia: ultimas[0] ? fechaDe(ultimas[0].cuando) : "",
        corrida: null, ultimas, fallosSeguidos: 0, cortado: null,
      });
      const vez = (atras, resultado, detalle) => ({ cuando: ahora - atras, resultado, detalle });
      sessionStorage.setItem("__programados", JSON.stringify({
        puede: true, reloj: true, encargos: [
          programado("p1", "Repaso semanal de dependencias", "Lista las dependencias atrasadas y qué rompería cada actualización.", "storefront-api", { tipo: "semanal", dias: [1], hora: "09:00" }, "claude",
            [vez(26 * HORA, "hecho", "terminó"), vez(8 * DIA, "hecho", "terminó"), vez(15 * DIA, "hecho", "terminó")]),
          programado("p2", "Enlaces rotos", "Busca los enlaces rotos de la documentación y haz la lista.", "docs-site", { tipo: "semanal", dias: [1, 2, 3, 4, 5], hora: "07:30" }, "codex",
            [vez(2 * DIA, "hecho", "terminó"), vez(3 * DIA, "fallo", "se quedó esperando una respuesta"), vez(4 * DIA, "hecho", "terminó")]),
          programado("p3", "Borrador del registro de cambios", "Redacta el registro de cambios con los commits de la semana.", "landing-web", { tipo: "semanal", dias: [5], hora: "17:00" }, "claude",
            [vez(2 * DIA, "hecho", "terminó"), vez(9 * DIA, "saltado", "saltado: la cuenta iba justa de cuota")]),
        ],
      }));
    }

    // ── Tu uso (el Perfil): medio año de cubos de una hora, con semilla ─────
    // La misma cuenta que `historiaDeSam` de capturas/escena.mjs.
    const historiaDeSam = () => {
      let semilla = 20261018;
      const azar = () => (semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648;
      const elegir = (pesos) => {
        let r = azar() * pesos.reduce((a, [, p]) => a + p, 0);
        for (const [x, p] of pesos) if ((r -= p) <= 0) return x;
        return pesos[0][0];
      };
      const PESOS = [["storefront-api", 34], ["landing-web", 20], ["mobile-app", 18], ["invoice-cli", 12], ["docs-site", 9], ["design-tokens", 7]];
      const MODELOS = [[["claude", "claude-opus-5-5"], 46], [["claude", "claude-sonnet-5-5"], 32], [["claude", "claude-haiku-5-5"], 7], [["codex", "gpt-5.6-terra"], 15]];
      const horaUtc = (d) => `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())}T${dos(d.getUTCHours())}`;
      const ya = new Date(ahora);
      const cubos = [];
      for (let atras = 200; atras >= 0; atras--) {
        const d = new Date(ya.getFullYear(), ya.getMonth(), ya.getDate() - atras);
        const finde = d.getDay() === 0 || d.getDay() === 6;
        if (atras > 12 && azar() < (finde ? 0.6 : 0.12)) continue;
        const rampa = 0.3 + 0.7 * (1 - atras / 200);
        const total = (finde ? 0.4 : 1) * rampa * (35 + azar() * 140) * 1e6 * (azar() < 0.05 ? 2.4 : 1);
        const empieza = 9 + Math.floor(azar() * 2);
        let horas = Array.from({ length: 5 + Math.floor(azar() * 5) }, (_, i) => empieza + i + (i > 3 ? 1 : 0));
        if (atras === 0) horas = horas.filter((h) => h <= ya.getHours()).concat(ya.getHours() < empieza ? [ya.getHours()] : []);
        const deHoy = [elegir(PESOS), elegir(PESOS)];
        for (const h of horas) {
          const cuantos = azar() < 0.4 ? 2 : 1;
          for (let k = 0; k < cuantos; k++) {
            const [cli, modelo] = elegir(MODELOS);
            const tk = (total / horas.length / cuantos) * (0.6 + azar() * 0.8);
            const codex = cli === "codex";
            cubos.push({
              hora: horaUtc(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h)), cli, modelo, carpeta: P(deHoy[k]),
              entrada: Math.round(tk * (codex ? 0.1 : 0.004)), salida: Math.round(tk * (codex ? 0.02 : 0.011)),
              cacheLeida: Math.round(tk * (codex ? 0.88 : 0.955)), cacheEscrita: codex ? 0 : Math.round(tk * 0.03),
              respuestas: 1 + Math.round(tk / 900000),
            });
          }
        }
      }
      return { cubos, archivos: 412 };
    };
    let historia = null;

    // ── Lo que contesta la muestra; lo demás, al doble ──────────────────────
    const R = {
      list_projects: () => [...PROYECTOS.map((name) => ({ name, path: P(name), hasGit: true })), ...(window.__proyectosNuevos ?? [])],
      project_icons: () => ({}),
      default_projects_root: () => "C:\\proyectos",
      project_dirty: (a) => (String(a.path).endsWith("storefront-api") ? { isRepo: true, files: ["src/cart/total.ts", "tests/discount.test.ts"], total: 2 } : { isRepo: true, files: [], total: 0 }),
      pulso: () => ({ ramMb: 1650, ramPct: 10, sistemaMb: 9400, sistemaPct: 59, totalMb: 16000, procesos: 41, agentes: 3, cpuPct: 9, nucleos: 8 }),
      latido_ventana: () => null,
      media_now: () => null,
      secret_get: () => null,
      uso_historia: () => (historia ??= historiaDeSam()),

      // Cuentas
      detect_clis: (a) => (a.exes ?? []).filter(([id]) => INSTALADOS[id]).map(([id]) => ({ id, path: INSTALADOS[id] })),
      find_agy: () => INSTALADOS.agy,
      account_ready: (a) => (a.configDir ? String(a.configDir).includes("claude-trabajo") : CONECTADAS.includes(a.homeDir ?? "")),
      plan_info: (a) => (!a.configDir ? { subscription: "max", tier: "default_claude_max_5x" } : String(a.configDir).includes("claude-trabajo") ? { subscription: "team", tier: "default_claude_team" } : null),
      usage_limits: (a) => copia(a.configDir && String(a.configDir).includes("claude-trabajo") ? LIMITES_TRABAJO : LIMITES),
      usage_of: (a) => {
        if (a.provider === "codex") return copia(LIMITES_CODEX);
        throw new Error(`${a.provider} no publica su cuota en este equipo`);
      },
      cli_effort: () => "high",
      skills_estado: () => ({ cuantas: SKILLS.length, compartida: true, en_principal: SKILLS.length }),
      compartir_skills: () => SKILLS.length,
      dejar_de_compartir_skills: () => 0,
      account_dir: (a) => `${DATOS}\\cuentas\\${String(a.label).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      logout_account: () => [],
      cuentas_web_estado: () => copia(web),
      cuentas_web_anadir: (a) => {
        const s = web.sitios.find((x) => x.id === a.id);
        if (s) s.dentro = true;
        return { en_el_abierto: false };
      },
      cuentas_web_quitar: (a) => {
        const s = web.sitios.find((x) => x.id === a.id);
        if (s) Object.assign(s, { dentro: false, caduca: null, pista: null });
        return null;
      },
      api_keys_estado: (a) => claves.filter((c) => (a.proveedores ?? []).includes(c.proveedor)).map((c) => ({ ...c })),
      api_key_put: (a) => {
        const cola = String(a.clave).slice(-4);
        const i = claves.findIndex((c) => c.proveedor === a.proveedor);
        if (i >= 0) claves[i].cola = cola;
        else claves.push({ proveedor: a.proveedor, cola });
        return null;
      },
      api_key_forget: (a) => {
        const i = claves.findIndex((c) => c.proveedor === a.proveedor);
        if (i >= 0) claves.splice(i, 1);
        return null;
      },
      gasto_leer: () => copia(gasto),
      openrouter_info: () => null,
      secretos_donde: () => "credenciales",

      // Comandos y el carril de skills
      list_skills: (a) => copia(a.fuera ? [...SKILLS, ...SKILLS_FUERA] : SKILLS),
      skill_text: (a) => {
        const s = [...SKILLS, ...SKILLS_FUERA].find((x) => x.folder === a.folder);
        if (!s) throw new Error("Esa skill ya no está.");
        return { text: `---\nname: ${s.name}\ndescription: ${s.description}\n---\n\n# ${s.name}\n\n${s.description}\n`, path: `${CASA}\\.claude\\skills\\${s.folder}\\SKILL.md` };
      },

      // Chat
      conserje_pensadores: () => [
        { id: "claude", modelos: { haiku: "haiku", sonnet: "sonnet", opus: "opus" }, instalado: true },
        { id: "codex", modelos: { haiku: "gpt-5.6-luna", sonnet: "gpt-5.6-terra", opus: "gpt-6-luna" }, instalado: true },
        { id: "gemini", modelos: { haiku: "flash-lite", sonnet: "flash", opus: "pro" }, instalado: true },
      ],
      conserje_cuenta: () => null,
      // Las terminales del probador retoman sesiones de Sam con su mismo id: el doble
      // las apunta al abrirlas, y no salen dos veces.
      scan_sessions: (a) => base("scan_sessions", a).then((l) => [...sesionesDeSam(), ...(l ?? []).filter((s) => !SESIONES.some((x) => x.id === s.id))]),
      read_encargos: () => copia(ENCARGOS),
      session_messages: (a) => (MENSAJES[a.sessionId] ? copia(MENSAJES[a.sessionId]) : base("session_messages", a)),

      // Decisiones
      decisiones_listar: () => copia(decisiones),
      decision_imagen: (a) => {
        if (a.id !== "samcabecera" || ![1, 2, 3].includes(a.n)) throw new Error("Esa imagen no está.");
        return maqueta(a.n);
      },
      decision_responder: (a) => {
        const d = laDecision(a.id);
        if (d.respuesta) throw new Error("Ya estaba contestada.");
        d.respuesta = { cuando: Date.now(), desde: "el PC", elecciones: a.elecciones, entregada: false };
        d.vigencia = "contestada";
        const texto = d.preguntas.map((q) => {
          const e = a.elecciones[q.id] ?? {};
          return `${q.id}: ${e.texto ?? (e.opcion ? `${e.opcion}. ${q.opciones[e.opcion - 1]?.texto ?? ""}` : "sin contestar")}`;
        }).join("\n");
        cambianDecisiones();
        return { decision: copia(d), panel: d.se_teclea ? d.panel ?? null : null, texto: d.se_teclea ? `Mi respuesta a «${d.titulo}»:\n${texto}` : null };
      },
      decision_entregada: (a) => {
        const d = laDecision(a.id);
        if (d.respuesta) d.respuesta.entregada = true;
        cambianDecisiones();
        return null;
      },
      decision_descartar: (a) => {
        const d = laDecision(a.id);
        d.descartada = Date.now();
        d.vigencia = "descartada";
        cambianDecisiones();
        return { panel: null, texto: null };
      },
      decisiones_habladas: () => 0,
      read_inbox: () => copia(notas),
      drop_inbox: (a) => {
        notas = notas.filter((n) => !(n.line === a.line && n.text === a.text));
        return null;
      },
      inbox_where: () => `${DATOS}\\bandeja.md`,
      add_parked: () => null,

      // Agenda
      goals_read: (a) => dia(a.date),
      goals_month: (a) => [...DIAS.entries()]
        .filter(([date, goals]) => date.startsWith(a.month) && date <= HOY && goals.length)
        .map(([date, goals]) => ({ date, total: goals.length, done: goals.filter((g) => g.done).length })),
      goals_add: (a) => {
        const lista = DIAS.get(a.date) ?? [];
        lista.push({ idx: lista.length, text: String(a.text), done: false });
        DIAS.set(a.date, lista);
        return dia(a.date);
      },
      goals_toggle: (a) => {
        const lista = DIAS.get(a.date) ?? [];
        const g = lista[elObjetivo(lista, a)];
        g.done = !g.done;
        return dia(a.date);
      },
      goals_remove: (a) => {
        const lista = DIAS.get(a.date) ?? [];
        lista.splice(elObjetivo(lista, a), 1);
        renumerar(lista);
        return dia(a.date);
      },
      goals_pending_before: () => null,
      goals_carry: (a) => dia(a.to),
      read_metas: (a) => {
        const nombre = String(a.project).split("\\").pop();
        const m = METAS[nombre];
        return m ? { exists: true, path: `${a.project}\\docs\\METAS.md`, ...copia(m) } : { exists: false, path: `${a.project}\\docs\\METAS.md`, metas: [], parked: [] };
      },
    };

    T.invoke = (cmd, args) => {
      if (!Object.prototype.hasOwnProperty.call(R, cmd)) return base(cmd, args);
      // Lo que se reenvía al doble ya lo apunta él.
      if (cmd !== "scan_sessions" && !(cmd === "session_messages" && !MENSAJES[args?.sessionId])) window.__llamadas?.push([cmd, args]);
      return Promise.resolve().then(() => R[cmd](args ?? {}));
    };
  });
  // Con la página ya abierta (el banco, el MCP), se recarga para que entre. En el
  // probador no hay página todavía: allí solo se recogen los guiones de arranque.
  if (typeof page.reload === "function" && typeof page.url === "function" && page.url().startsWith("http")) {
    await page.reload();
    await page.waitForTimeout(2500);
  }
  return "muestra puesta";
}
