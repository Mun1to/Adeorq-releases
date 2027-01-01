import { createContext, useContext } from "react";

// Spanish IS the key: t("Nueva sesión") returns the English entry when the UI
// is in English and falls back to the Spanish text otherwise. That way the app
// can be translated piece by piece and nothing ever renders blank.
export type Lang = "es" | "en";

export const LANG_KEY = "adeorq-lang";
export const THEME_KEY = "adeorq-theme";

/**
 * Los temas de la casa, en el orden en que se enseñan.
 *
 * Estaban puestos por orden de llegada, así que la lista era una fila de
 * veinticuatro chips donde el azul de arriba y el azul de en medio no se
 * encontraban nunca y elegir era ir leyendo nombres uno a uno. Ahora van por
 * FAMILIA, y dentro de cada una del más frío al más cálido, que es como se
 * busca un color cuando no sabes cuál quieres: primero decides la temperatura.
 *
 * Las familias dicen algo verdadero, no son cajones de adorno:
 * · `casa` los dibujados aquí para Adeorq;
 * · `prestado` los que vienen de otro sitio y se llaman por su nombre real
 *   (Dracula, Monokai, Catppuccin…), que es lo honesto y además lo que hace que
 *   se reconozcan;
 * · `fuerte` los que no pretenden ser discretos;
 * · `claro` los de fondo claro, aparte porque cambian la app entera de tono.
 */
export const THEMES = [
  // El de fábrica desde el 2026-11-16, y luego los de la casa, de frío a cálido.
  { id: "contraste", es: "Contraste", en: "Contrast", familia: "casa" },
  { id: "azul", es: "Azul noche", en: "Midnight blue", familia: "casa" },
  { id: "oceano", es: "Océano", en: "Ocean", familia: "casa" },
  { id: "turquesa", es: "Turquesa", en: "Turquoise", familia: "casa" },
  { id: "esmeralda", es: "Esmeralda", en: "Emerald", familia: "casa" },
  { id: "grafito", es: "Grafito", en: "Graphite", familia: "casa" },
  { id: "violeta", es: "Violeta", en: "Violet", familia: "casa" },
  { id: "ciruela", es: "Ciruela", en: "Plum", familia: "casa" },
  { id: "carmin", es: "Carmín", en: "Crimson", familia: "casa" },
  { id: "ocaso", es: "Ocaso", en: "Sunset", familia: "casa" },
  { id: "ambar", es: "Ámbar", en: "Amber", familia: "casa" },
  { id: "arena", es: "Arena", en: "Sand", familia: "casa" },
  // Prestados, con su nombre de siempre y su paleta entera, terminal incluida
  // (2026-11-21). Primero los que más se ven en las terminales de hoy.
  { id: "onedark", es: "One Dark", en: "One Dark", familia: "prestado" },
  { id: "catppuccin", es: "Catppuccin Mocha", en: "Catppuccin Mocha", familia: "prestado" },
  { id: "dracula", es: "Drácula", en: "Dracula", familia: "prestado" },
  { id: "tokyo", es: "Tokyo Night", en: "Tokyo Night", familia: "prestado" },
  { id: "nord", es: "Nord", en: "Nord", familia: "prestado" },
  { id: "gruvbox", es: "Gruvbox", en: "Gruvbox", familia: "prestado" },
  { id: "rose", es: "Rosé Pine", en: "Rosé Pine", familia: "prestado" },
  { id: "kanagawa", es: "Kanagawa", en: "Kanagawa", familia: "prestado" },
  { id: "everforest", es: "Everforest", en: "Everforest", familia: "prestado" },
  { id: "monokai", es: "Monokai", en: "Monokai", familia: "prestado" },
  { id: "solarized", es: "Solarizado", en: "Solarized Dark", familia: "prestado" },
  // De los que se notan.
  { id: "cyberpunk", es: "Cyberpunk", en: "Cyberpunk", familia: "fuerte" },
  { id: "synthwave", es: "Synthwave '84", en: "Synthwave '84", familia: "fuerte" },
  { id: "matrix", es: "Matrix", en: "Matrix", familia: "fuerte" },
  // Apagados del todo.
  { id: "negro", es: "Negro absoluto", en: "Pure black", familia: "apagon" },
  { id: "tinta", es: "Tinta", en: "Ink", familia: "apagon" },
  // De fondo claro, con la forma de los oscuros desde el 2026-11-21: los dos de
  // la casa y tres conocidos, con su paleta y su terminal claras.
  { id: "claro", es: "Claro", en: "Light", familia: "claro" },
  { id: "papel", es: "Papel", en: "Paper", familia: "claro" },
  { id: "github-claro", es: "GitHub claro", en: "GitHub Light", familia: "claro" },
  { id: "solarized-claro", es: "Solarizado claro", en: "Solarized Light", familia: "claro" },
  { id: "latte", es: "Catppuccin Latte", en: "Catppuccin Latte", familia: "claro" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

/**
 * Los temas que salieron de la lista y a cuál pasa quien los tenía puestos.
 *
 * El 2026-11-17 se midieron los 33 (fondo y acento, en OKLab): 23 de los 31
 * oscuros tenían otro de fondo casi igual, y siete eran casi el mismo tema que
 * uno que se queda. Munir eligió quitarlos. Quien tenga uno guardado pasa a su
 * gemelo, que es el que se le parecía, y no al de fábrica: lo eligió él.
 *
 * Nord, Tokyo Night, Kanagawa y Gruvbox volvieron el 2026-11-21 con su paleta
 * oficial entera (`01-base.css`, «los conocidos»): eran gemelos porque de ellos
 * solo había un fondo y un acento. Quien pasó a su gemelo se queda en él.
 */
export const TEMAS_QUITADOS: Readonly<Record<string, ThemeId>> = {
  verde: "esmeralda",
  volcano: "carmin",
  neon: "carmin",
};

/** Las familias en su orden, con el nombre que se lee encima de cada grupo. */
export const FAMILIAS_TEMA = [
  { id: "casa", es: "De la casa", en: "House" },
  { id: "prestado", es: "Conocidos", en: "Familiar" },
  { id: "fuerte", es: "De los que se notan", en: "Loud" },
  { id: "apagon", es: "Apagados", en: "Blacked out" },
  { id: "claro", es: "De fondo claro", en: "Light background" },
] as const;

const EN: Record<string, string> = {
  // Topbar and views
  Panel: "Dashboard",
  Cabina: "Cockpit",
  Guía: "Guide",
  // Se pasa a t() por variable (t(tab.label)) igual que sus vecinas de arriba,
  // así que el comprobador automático no la ve: se quedó fuera de esta lista
  // desde que nació la pestaña y el inglés enseñaba "Memoria" (Munir,
  // 2026-08-02).
  Memoria: "Memory",
  Ajustes: "Settings",
  Emisión: "Streaming",
  "En emisión": "Streaming on",
  // Adeo: la bola, la ventana del plan y el Chat son la misma pieza y se llaman
  // igual (Munir, 2026-11-04). Dentro sigue siendo el Capataz (`foreman.rs`) y el
  // conserje (`conserje.rs`); esto es lo que se lee. Se escribe igual en inglés.
  Adeo: "Adeo",
  "Llamar a Adeo (Ctrl+Mayús+A · Ctrl+Mayús+M para dictarle)":
    "Call Adeo (Ctrl+Shift+A · Ctrl+Shift+M to dictate)",

  // Dashboard
  "Tu taller, a vista de pájaro.": "Your workshop, from above.",
  "sesiones esta semana": "sessions this week",
  "proyectos en C:\\proyectos": "projects in C:\\proyectos",
  // El saludo según la hora, y el resumen de estado de debajo.
  "Buenos días": "Good morning",
  "Buenas tardes": "Good afternoon",
  "Buenas noches": "Good evening",
  "Aún en pie": "Still up",
  // Con singular propio: «1 sesiones esperan» es lo que delata que una frase
  // se ha montado con una plantilla y a nadie le importó cómo quedaba.
  "Una sesión espera respuesta tuya.": "One session is waiting on you.",
  "{n} sesiones esperan respuesta tuya.": "{n} sessions are waiting on you.",
  "Una sesión en marcha y nada pendiente de ti.":
    "One session running, nothing waiting on you.",
  "{n} sesiones en marcha y nada pendiente de ti.":
    "{n} sessions running, nothing waiting on you.",
  "un agente desplegado": "one agent out",
  "Todo tranquilo. Nada corriendo ahora mismo.": "All quiet. Nothing running right now.",
  "trabajando ahora": "working now",
  proyectos: "projects",
  "{n} agentes desplegados": "{n} agents out",
  "sin subagentes fuera": "no subagents out",
  "nadie en marcha": "nobody running",
  "han preguntado algo": "they asked you something",
  "nada pendiente de ti": "nothing on your plate",
  "en {n} proyectos": "across {n} projects",
  "Proyectos calientes": "Hot projects",
  // Las barras de secciones del Panel, Cuentas y la Agenda.
  Ahora: "Now",
  Proyectos: "Projects",
  Misión: "Mission",
  "Todos tus proyectos": "All your projects",
  "Los {n} que hay en {d}. Clic para ir a sus sesiones.":
    "The {n} in {d}. Click to jump to its sessions.",
  "Los {n} que has añadido tú. Clic para ir a sus sesiones.":
    "The {n} you added yourself. Click to jump to its sessions.",
  "añadidos por ti": "added by you",
  "Eliges dónde crearla y nace con AGENTS.md (tus reglas), METAS.md y git, ya puesta en el panel.":
    "You pick where it goes and it is born with AGENTS.md (your rules), METAS.md and git, already in the sidebar.",
  "Dónde crear la carpeta del proyecto": "Where to create the project folder",
  "Todavía no hay proyectos. Abre una carpeta del disco o una suelta.":
    "No projects yet. Open a folder from disk, or a loose one.",
  "Tus cuentas": "Your accounts",
  // Abrir un chat con el modelo de casa, desde el asistente de sesión nueva.
  "Corre en tu equipo y no gasta cuota de nadie. Es un chat: no lee ni toca tus archivos.":
    "It runs on your machine and spends nobody's quota. It is a chat: it does not read or touch your files.",
  "Tienes Ollama pero ningún modelo descargado. Bájate uno con este comando y vuelve aquí:":
    "You have Ollama but no model downloaded. Get one with this command and come back here:",
  // Los tres estados de una tarjeta de cuenta, cortos a propósito: la chapa de
  // la esquina ya dice cómo está, así que el texto solo dice qué hacer. Antes
  // repetían el estado y se comían dos renglones en cada tarjeta.
  "Ábrelo y te lo dirá él.": "Open it and it will tell you.",
  "Abre una terminal aquí y haz el login.": "Open a terminal here and log in.",
  "No publica su consumo en el equipo, así que no hay barras que enseñar.":
    "It publishes no usage on the machine, so there are no bars to show.",
  "Este programa no deja ninguna huella en el equipo al iniciar sesión, así que Adeorq no puede saberlo sin abrirlo.":
    "This program leaves no trace on the machine when you log in, so Adeorq cannot know without opening it.",
  // El renglón de resumen de Cuentas, que hasta el 2026-08-09 eran tres
  // tarjetas grandes, y el contador del final de cada CLI plegado.
  // `conectada` a secas ya vive más abajo, con las cuentas: no se repite aquí.
  conectadas: "connected",
  "de 1 instalado": "of 1 installed",
  "de {n} instalados": "of {n} installed",
  "es la de siempre": "is the usual one",
  "con ella nacen las terminales nuevas": "new terminals open with it",
  "{n} cuentas": "{n} accounts",
  "Los tienes todos. No queda ningún programa de la lista por instalar.":
    "You have them all. No program on the list is left to install.",
  Ideas: "Ideas",
  "Próximos pasos": "Next steps",
  "Donde más se ha trabajado esta semana. Clic para ir.":
    "Where most of the work happened this week. Click to jump.",
  "Sin actividad reciente.": "No recent activity.",
  "＋ Nuevo proyecto": "＋ New project",
  "Nombre del proyecto": "Project name",
  Crear: "Create",
  "El foco": "The focus",
  "Crea la carpeta en {d} con AGENTS.md (tus reglas), METAS.md y git, listo para la primera sesión.":
    "Creates the folder in {d} with AGENTS.md (your rules), METAS.md and git, ready for its first session.",
  "sesiones de ~/.claude": "sessions from ~/.claude",
  "Cómo se ve y cómo habla tu taller.": "How your workshop looks and speaks.",
  Frontend: "Frontend",
  Backend: "Backend",
  Seguridad: "Security",
  Diseño: "Design",

  // Sidebar
  Workspaces: "Workspaces",
  "Filtrar proyectos y sesiones": "Filter projects and sessions",
  "Releer proyectos y sesiones": "Rescan projects and sessions",
  "Arrancar Adeorq al encender el ordenador": "Start Adeorq when the computer boots",
  // Agenda, tray and the two-step opener (2026-07-26)
  "Agenda":
    "Agenda",
  // Los objetivos del día.
  "Objetivos de hoy": "Today's goals",
  // La cifra del día abierto en la Agenda: «1/4 hechos hoy».
  "hechos hoy": "done today",
  "Tus objetivos de hoy": "Your goals for today",
  // El pulso: lo que Adeorq le cuesta al equipo.
  "Lo que Adeorq está gastando en tu equipo": "What Adeorq is costing your machine",
  "Lo que gasta Adeorq": "What Adeorq is using",
  "Memoria de Adeorq y sus agentes": "Memory for Adeorq and its agents",
  "Memoria de todo el equipo": "Memory across the whole machine",
  "{n} procesos en marcha": "{n} processes running",
  "uno es un agente": "one of them is an agent",
  "{n} son agentes": "{n} of them are agents",
  "Cada agente es un programa aparte, así que la cuenta incluye lo que gastan tus terminales y no solo la ventana.":
    "Each agent is a separate program, so the figure covers what your terminals use and not just the window.",
  "Devolverlo a su esquina": "Send it back to its corner",
  "Qué quieres dejar hecho hoy": "What you want done today",
  "Nada apuntado para hoy. Escribe abajo lo que quieras dejar cerrado.":
    "Nothing down for today. Write below whatever you want closed.",
  "Quitar este objetivo": "Remove this goal",
  "Están en un archivo, así que un agente puede tacharlos al terminar.":
    "They live in a file, so an agent can tick them off when it is done.",
  "Abrir el archivo": "Open the file",
  "Todo el ecosistema":
    "The whole ecosystem",
  /* La portada de la Agenda: seis cifras y una frase corta cada una. */
  "sesiones te esperan":
    "sessions are waiting for you",
  "te preguntan algo o esperan tu OK":
    "they asked you something or want your OK",
  "ninguna te espera":
    "none waiting on you",
  "propuestas de tus agentes":
    "proposals from your agents",
  "1 paso": "1 step",
  "{n} pasos": "{n} steps",
  "1 idea": "1 idea",
  "{n} ideas": "{n} ideas",
  "nada apuntado":
    "nothing jotted down",
  "objetivos para hoy":
    "goals for today",
  "con fecha esta semana":
    "dated this week",
  "metas activas":
    "open goals",
  "elige un proyecto":
    "pick a project",
  "ideas vivas":
    "live ideas",
  "en tu brújula":
    "in your compass",
  "Volver":
    "Back",
  /* El calendario del mes. */
  "El mes anterior":
    "The month before",
  "El mes siguiente":
    "The month after",
  "Ese día no apuntaste nada.":
    "You did not write anything down that day.",
  "Apuntar algo para este día…":
    "Write something down for this day…",
  "Salir de la brújula":
    "Sign out of the compass",
  /* Las propuestas, de una en una. */
  "{i} de {n}":
    "{i} of {n}",
  "Aceptar":
    "Accept",
  "Luego":
    "Later",
  "Dejarla para otro rato y ver la siguiente":
    "Leave it for later and see the next one",
  "No queda ninguna propuesta. Tus agentes escribirán más mientras trabajan.":
    "No proposals left. Your agents will write more while they work.",
  "Ir a sus sesiones":
    "Go to its sessions",
  "brújula sin conectar":
    "compass not connected",
  "Salir":
    "Sign out",
  "Conecta tu brújula":
    "Connect your compass",
  "Con tu cuenta de munito.dev, para traer aquí tus fechas y tus ideas. La contraseña no se guarda en ningún sitio: solo el permiso de vuelta, y va al almacén cifrado de Windows.":
    "With your munito.dev account, to bring your dates and your ideas in here. The password is stored nowhere: only the token that gets you back in, and it goes into the encrypted Windows vault.",
  "Tu correo":
    "Your email",
  "Tu contraseña":
    "Your password",
  "Entrar":
    "Sign in",
  "Entrando…":
    "Signing in…",
  Calendario: "Calendar",
  "Tus ventanas externas: lo que tiene fecha porque la pone otro. Cada una avisa con la antelación que le pusiste.":
    "Your external windows: the things with a date because someone else set it. Each one warns you as early as you told it to.",
  "Nada a la vista.":
    "Nothing on the horizon.",
  "Conecta la brújula para verlo.":
    "Connect the compass to see this.",
  "Ver también las pasadas":
    "Show the past ones too",
  "Ocultar las pasadas":
    "Hide the past ones",
  "Las de {p} y las del ecosistema, con su condición de desbloqueo.":
    "The ones from {p} and from the ecosystem, with what unlocks them.",
  "Todas las que tienes vivas o aparcadas, con su condición de desbloqueo.":
    "Everything you have alive or parked, with what unlocks it.",
  "Ninguna por aquí.":
    "None around here.",
  "Se me ocurre que…":
    "It occurs to me that…",
  "Apuntar":
    "Note it down",
  "Idea guardada en tu brújula.":
    "Idea saved to your compass.",
  "Elige un proyecto arriba para ver sus metas.":
    "Pick a project above to see its goals.",
  "{p} todavía no tiene docs/METAS.md. Lo que apuntes abajo lo crea.":
    "{p} has no docs/METAS.md yet. Whatever you write below creates it.",
  "Hecho cuando":
    "Done when",
  "Todas sus metas están cerradas.":
    "All of its goals are closed.",
  "Aparcadero":
    "Parked",
  "y {n} más en el archivo":
    "and {n} more in the file",
  "Añadir al aparcadero de este proyecto":
    "Add to this project's parked list",
  "Apuntado en su METAS.md. Lo verás en el diff antes de commitear.":
    "Written into its METAS.md. You will see it in the diff before committing.",
  "De tus agentes": "From your agents",
  "idea":
    "idea",
  "paso":
    "step",
  "Escribirlo en el METAS.md de {p}":
    "Write it into the METAS.md of {p}",
  "Guardarlo como idea en tu brújula":
    "Save it as an idea in your compass",
  "Descartar: se borra de la bandeja y ya está":
    "Discard: it leaves the tray and that is that",
  "Apuntado en el METAS.md de {p}.":
    "Written into the METAS.md of {p}.",
  "No encuentro la carpeta de {p}, así que no sé dónde apuntarlo.":
    "I cannot find the folder for {p}, so I do not know where to write it.",
  "Abrir una sesión":
    "Open a session",
  "Dónde":
    "Where",
  "Con qué":
    "With what",
  "La carpeta donde va a trabajar. Puede ser una que ya tengas, una del disco o una nueva.":
    "The folder it will work in. One you already have, one from disk, or a new one.",
  "Filtrar proyectos":
    "Filter projects",
  "Ningún proyecto con ese nombre.":
    "No project by that name.",
  "Nombre del proyecto nuevo":
    "Name of the new project",
  "Creando…":
    "Creating…",
  "Proyecto nuevo…":
    "New project…",
  // La terminal viva en el cajón de las sueltas. Las dos frases largas van
  // dentro de un ternario, así que el comprobador no las ve: si faltan, la app
  // en inglés las enseña en español sin decir nada.
  ABIERTA: "OPEN",
  "Abierta ahora. Clic: ir a ella.": "Open right now. Click: go to it.",
  "Abierta ahora. Una terminal no deja historial: al cerrarla no queda nada suyo.":
    "Open right now. A terminal leaves no history: closing it leaves nothing behind.",
  suelta:
    "loose",
  "Elige la carpeta":
    "Pick the folder",
  "Qué se abre en":
    "What opens in",
  "Qué se abre, suelto y sin proyecto, en":
    "What opens, loose and with no project, in",
  "El de siempre":
    "The usual one",
  "«El de siempre» respeta el que tengas puesto con /model. Dentro de la sesión se cambia igual, cuando quieras.":
    "“The usual one” keeps whatever you set with /model. Inside the session you can still change it whenever.",
  "Cómo empieza":
    "How it starts",
  Normal:
    "Normal",
  "En modo plan, Claude no toca nada: enseña un plan y espera tu OK antes de tocar el código. «Normal» abre con el modo que tengas puesto en Ajustes › Terminales.":
    "In plan mode, Claude touches nothing: it shows a plan and waits for your OK before touching the code. “Normal” opens with whatever mode you have set in Settings › Terminals.",
  "modo plan":
    "plan mode",
  "Cuenta":
    "Account",
  "Se abrirá {tool} en {path}":
    "{tool} will open in {path}",
  "Atrás":
    "Back",
  "Siguiente":
    "Next",
  "Abrir":
    "Open",
  "Abrir una sesión: eliges carpeta y herramienta":
    "Open a session: you pick the folder and the tool",
  "Usa solo letras, números, espacios, guiones o puntos":
    "Use only letters, numbers, spaces, hyphens or dots",
  "Cuántas a la vez": "How many at once",
  "Dónde corre": "Where it runs",
  "En tu PC": "On your PC",
  "Caja {n}": "{n} box",
  "caja {n}": "{n} box",
  "En una caja, la terminal nace en un Linux nuevo que solo ve esta carpeta, y se tira al cerrarla. La primera vez tarda unos minutos: Docker se enciende y prepara la caja.":
    "In a box, the terminal starts in a fresh Linux that only sees this folder, and is thrown away when you close it. The first time takes a few minutes: Docker starts and prepares the box.",
  "Valla del ratón": "Mouse fence",
  "Encierra el ratón en una pantalla o en una ventana, para que un agente que lo mueve ":
    "Keeps the mouse inside one screen or one window, so an agent that moves it ",
  "no se salga de ahí": "can't leave it",
  ". Se quita con ": ". Take it off with ",
  ", aunque el ratón no llegue a este botón.": ", even when the mouse can't reach this button.",
  "Puesta: el ratón no sale de esta pantalla.": "On: the mouse stays on this screen.",
  "Puesta: se suelta sola si minimizas o cierras la ventana.": "On: it lets go by itself if you minimise or close the window.",
  "Se quitó con Ctrl+Alt+L.": "Taken off with Ctrl+Alt+L.",
  "Se quitó sola: la ventana se minimizó o se cerró.": "It let go by itself: the window was minimised or closed.",
  "Pantalla {n}": "Screen {n}",
  "la principal": "the main one",
  "aquí tienes el ratón": "the mouse is here",
  "Encerrar aquí": "Fence it here",
  "Una ventana": "A window",
  "El ratón no sale de ella, y la sigue si la mueves.": "The mouse stays inside it, and follows it if you move it.",
  "Elegir": "Choose",
  "No hay ninguna ventana a la vista.": "There is no window in sight.",
  "a todas solo admite comandos con /": "to all only takes / commands",
  "orden vacía": "empty order",
  "hasta {n}": "up to {n}",
  "Más de una abre ese número de terminales en la misma carpeta, cada una con su propia conversación, y las coloca en rejilla. Si ya tenías terminales abiertas, estas se suman sin recolocar las tuyas.":
    "More than one opens that many terminals in the same folder, each with its own conversation, and lays them out in a grid. If you already had terminals open, these are added without re-dealing yours.",
  "Se abrirán {n} {tool} en {path}": "{n} {tool} will open in {path}",
  "Abrir las {n}": "Open all {n}",
  "Volver a llamarlo «{n}»": "Call it “{n}” again",
  "Cómo se llama aquí": "What it is called here",
  "Cambia solo lo que ves en Adeorq. La carpeta se queda como está, y por eso tus sesiones de Claude siguen encontrándola: van por su ruta, no por su nombre.":
    "Changes only what you see in Adeorq. The folder stays as it is, which is why your Claude sessions keep finding it: they go by its path, not by its name.",
  Carpeta: "Folder",
  "sin sesiones recientes": "no recent sessions",
  "Aquí queda fuera de su grupo": "Drop here to take it out of its group",
  "Aquí deja de ser de ningún proyecto": "Drop here and it belongs to no project",
  "sesiones no agrupadas": "ungrouped sessions",

  // Lo que llevas trabajado, en la pantalla vacía de la Cabina. «Sesiones» ya
  // está traducida más arriba, así que aquí solo van las que faltaban.
  // Cerrar sesión en Cuentas, desde la 0.9.76. No confundir con «Quitar», que
  // se lleva la carpeta entera: esto solo borra el login.
  "Cerrar sesión": "Sign out",
  "Cerrar todas ({n})": "Sign out of all ({n})",
  "Cerrar sesión en todas: cada CLI volverá a pedir login":
    "Sign out everywhere: each CLI will ask for a login again",
  "Se cierra la sesión en las {n} cuentas conectadas, de todos los CLIs. No se borra nada más: los proyectos, el historial y los ajustes de cada una siguen donde están, y para volver a entrar hay que hacer el login otra vez en cada una.":
    "Signs out of the {n} connected accounts, across every CLI. Nothing else is deleted: each one keeps its projects, its history and its settings, and getting back in means logging into each one again.",
  "«{a}» ({p}) deja de estar conectada. No se borra nada más: sus proyectos, su historial y sus ajustes siguen donde están, y para volver a entrar hay que hacer el login otra vez.":
    "“{a}” ({p}) stops being connected. Nothing else is deleted: its projects, its history and its settings stay where they are, and getting back in means logging in again.",

  // El botón de Ajustes, que desde la 0.9.74 instala además de comprobar.
  "Bajando la {v}…": "Downloading {v}…",

  // La cabecera a su gusto, desde la 0.9.73.
  "La cabecera": "The header",
  "Qué pestañas salen arriba y en qué orden. Apagar una la quita de la vista, no de Adeorq: su atajo de teclado la sigue abriendo, y los botones de otras pantallas que llevan a ella también. Ajustes no se puede apagar, porque es donde se vuelven a encender las demás.":
    "Which tabs show up top, and in what order. Turning one off takes it out of sight, not out of Adeorq: its keyboard shortcut still opens it, and so do the buttons in other screens that lead there. Settings cannot be turned off, because it is where you turn the rest back on.",
  "Ajustes no se puede apagar": "Settings cannot be turned off",
  Subir: "Move up",
  Bajar: "Move down",
  "Como venía de fábrica": "Back to how it came",

  // La CPU en el Pulso, desde la 0.9.71.
  "CPU de Adeorq y sus agentes": "CPU of Adeorq and its agents",
  "La CPU es del equipo entero, como en el Administrador de tareas: tu máquina tiene {n} hilos, así que el 100 % son todos a la vez.":
    "The CPU figure is of the whole machine, like in Task Manager: yours has {n} threads, so 100% means all of them at once.",

  // La tarjeta de actualizar, que desde la 0.9.70 es una tarjeta abajo a la
  // izquierda en vez de una franja que empujaba la app entera hacia abajo.
  "Actualizar Adeorq": "Update Adeorq",
  "Reinicia para estrenar": "Restart to get it",
  "Reiniciar Adeorq": "Restart Adeorq",
  "Descargar e instalar la versión {v}": "Download and install version {v}",

  Respuestas: "Replies",
  Tokens: "Tokens",
  "Días activos": "Active days",
  "Racha actual": "Current streak",
  "Racha más larga": "Longest streak",
  "Hora punta": "Peak hour",
  "Modelo favorito": "Favourite model",
  "Leído de tus conversaciones de Claude Code y Codex: mirar esto no gasta nada.":
    "Read from your Claude Code and Codex conversations: looking at it costs nothing.",
  "Cargar 1 sesión más antigua": "Load 1 older session",
  "Cargar {n} sesiones más antiguas": "Load {n} older sessions",
  "sesión": "session",
  esperando: "waiting",

  "Sin sesiones recientes": "No recent sessions",
  "Solo los logos, en grande": "Logos only, big",
  "Logo y nombre": "Logo and name",
  "Encogerla del todo: solo los logos, en una tira": "Shrink it right down: logos only, in a strip",
  "Volver a la barra ancha": "Back to the wide rail",
  "Nueva sesión de {cli} con la cuenta «{acc}» aquí":
    "New {cli} session here, signed in as “{acc}”",
  "Escrita con la cuenta «{acc}», y ahí se retoma":
    "Written on the “{acc}” account, and that is where it resumes",
  "Cuenta: {acc}": "Account: {acc}",
  "Quitar el filtro": "Clear the filter",
  "1 proyecto escondido por el filtro. Pulsa para verlo.":
    "1 project hidden by the filter. Click to see it.",
  "{n} proyectos escondidos por el filtro. Pulsa para verlos.":
    "{n} projects hidden by the filter. Click to see them.",
  "1 traída a mano. Pulsa para quitarla de la lista.":
    "1 brought over by hand. Click to take it off the list.",
  "{n} traídas a mano. Pulsa para quitarlas de la lista.":
    "{n} brought over by hand. Click to take them off the list.",
  "Entendido: dejar de avisar. Las sesiones se quedan donde están.":
    "Got it: stop reminding me. The sessions stay where they are.",
  "Dejan de verse las que trajiste a mano. No se borra ninguna.":
    "The ones you brought over stop showing. Nothing is deleted.",
  "Modo rendimiento": "Performance mode",
  "Tu cerebro por defecto": "Your default brain",
  "Que decida Adeorq": "Let Adeorq decide",
  "De fábrica decide Adeorq, mirando lo que exige cada tarea: un renombrado va en haiku y una auditoría en opus. Aquí puedes fijar uno para todo, si prefieres gastar de otra manera. Dos cosas que sigue haciendo igual: la cuota manda (con la semana agotada se abarata lo que se pueda), y una tarea de juicio NO se abarata nunca, porque un ajuste que se pone una vez no puede decidir meses después que una auditoría de seguridad se haga con el modelo barato.":
    "Out of the box Adeorq decides, looking at what each job demands: a rename goes to haiku, an audit to opus. Here you can pin one for everything, if you would rather spend differently. Two things stay the same: quota rules (with the week spent, whatever can be made cheaper is), and a judgement job is NEVER made cheaper, because a setting you pin once cannot decide months later that a security audit runs on the cheap model.",
  "Menos cristal y terminales sólidas, para cuando tengas varios agentes trabajando a la vez. El hilo de luz de las sesiones NO se apaga con esto: cuesta cuatro décimas de fotograma con doce filas girando, medido, y es lo único que distingue quién está escribiendo. Adeorq apila treinta capas de cristal sobre tu foto y las terminales son transparentes para dejarla ver: eso es lo bonito y es lo que cuesta. Medido con TRES terminales: dibujarlo se lleva dos tercios de un núcleo, sin parar. No cambia nada de lo que Adeorq hace, solo lo que gasta en pintarlo.":
    "Less glass and solid terminals, for when you have several agents working at once. The thread of light on sessions is NOT switched off by this: it costs four tenths of a frame with twelve rows spinning, measured, and it is the only thing that tells you who is writing. Adeorq stacks thirty glass surfaces over your photo and the terminals are transparent so you can see it: that is the pretty part and that is the expensive part. Measured with THREE terminals: drawing it eats two thirds of a core, non-stop. It changes nothing about what Adeorq does, only what it spends painting it.",
  // Los tres modos del rendimiento, desde que dejó de ser un sí/no (2026-08-09).
  // «Automático» a secas ya vive con los modos de permisos, así que no se repite.
  "Siempre bonita": "Always pretty",
  "Siempre rápida": "Always fast",
  "El cristal se queda mientras va fino y se apaga solo al abrir la cuarta terminal. Al cerrarlas vuelve.":
    "The glass stays while things run smoothly and switches itself off when you open the fourth terminal. Close them and it comes back.",
  "El cristal no se apaga nunca, tengas las terminales que tengas.":
    "The glass never switches off, however many terminals you have.",
  "Sin cristal desde el primer momento, aunque no haga falta.":
    "No glass from the start, even when it is not needed.",
  "Ver el gasto de la cuenta «{acc}»": "See what the “{acc}” account has spent",
  "Todavía no hay trabajo apuntado en esta cuenta.":
    "No work recorded on this account yet.",
  "Volver al orden automático": "Back to automatic order",
  "lo abierto y lo reciente arriba": "open and recent on top",
  "Nueva sesión de Claude Code aquí": "New Claude Code session here",
  "Terminal aquí": "Terminal here",
  "Antigravity (agy) en una terminal aquí": "Antigravity (agy) in a terminal here",
  "Abrir el IDE de Antigravity aquí (su CLI agy no está instalado)":
    "Open the Antigravity IDE here (its agy CLI is not installed)",
  "Renombrar, agrupar o archivar": "Rename, group or archive",
  "Restaurar: vuelve a la lista normal": "Restore: back to the normal list",
  "Grupo nuevo": "New group",
  "Quitar del grupo": "Remove from group",
  "Disolver el grupo (las sesiones no se tocan)":
    "Dissolve the group (sessions are untouched)",
  "Nombre nuevo de la sesión": "New name for the session",
  "Archivar sesión": "Archive session",
  Cancelar: "Cancel",
  Archivar: "Archive",
  "sesión abierta ahora": "session open right now",
  "Abrir su sesión": "Open its session",
  "Abrir sus {n} sesiones a la vez": "Open all {n} sessions at once",
  "Ocultar las sesiones archivadas": "Hide archived sessions",
  "Ver la sesión archivada": "Show the archived session",
  "Ver las {n} sesiones archivadas": "Show the {n} archived sessions",
  "Grupos de {p}": "Groups in {p}",
  "C:\\proyectos · sesiones de ~/.claude": "C:\\proyectos · sessions from ~/.claude",

  // Cockpit
  "La cabina está lista.": "The cockpit is ready.",
  "Elige una conversación en la barra de la izquierda para retomarla, o abre una nueva aquí.":
    "Pick a conversation from the left-hand rail to resume it, or start a new one here.",
  "Cada proyecto enseña sus botones al pasar el ratón. Y si algo no cuadra, tienes la guía en Ajustes › Ayuda.":
    "Each project shows its buttons on hover. And if something looks off, the guide is in Settings › Help.",
  "Abrir una sesión…": "Open a session…",
  "Imagen pegada como archivo: el agente la lee de esa ruta. Escribe tu pregunta al lado y Enter.":
    "Image pasted as a file: the agent reads it from that path. Type your question next to it and press Enter.",
  "Claude está comprimiendo la memoria de la charla (normal en sesiones largas): unos segundos y sigue solo.":
    "Claude is compressing the conversation's memory (normal in long sessions): a few seconds and it carries on.",
  "Claude sigue ocupado: lo que escribas ahora queda en cola y se envía solo cuando termine.":
    "Claude is still busy: whatever you type now queues up and is sent when it finishes.",
  "Claude te pide permiso antes de ejecutar esto. Elige:":
    "Claude is asking permission before running this. Choose:",
  "Copilot te pregunta: contesta en la terminal, con las flechas e Intro.": "Copilot is asking you: answer in the terminal, with the arrows and Enter.",
  "Copilot te pide permiso. Elige:": "Copilot asks for permission. Pick one:",
  "Codex te pide permiso antes de ejecutar este comando. Elige:":
    "Codex is asking permission before running this command. Choose:",
  "Codex te pide permiso antes de editar estos archivos. Elige:":
    "Codex is asking permission before editing these files. Choose:",
  "Pregunta si confías en esta carpeta. Es tuya, así que lo normal es la 1:":
    "It asks whether you trust this folder. It's yours, so option 1 is the usual answer:",
  "Cómo retomar la sesión: el resumen gasta menos cuota que la completa.":
    "How to resume the session: the summary uses less quota than the full one.",
  "La terminal te pregunta algo: elige una opción (Esc en el teclado cancela).":
    "The terminal is asking something: pick an option (Esc on the keyboard cancels).",
  "El agente te pregunta: elige una opción.": "The agent is asking you: pick an option.",
  "Claude te pide permiso y aquí no cabe entero: contéstalo en la terminal, o agranda el panel.":
    "Claude is asking for permission and it does not fit here: answer it in the terminal, or make the panel bigger.",
  "El agente te pregunta y aquí no cabe entero: contéstalo en la terminal, o agranda el panel.":
    "The agent is asking you something and it does not fit here: answer it in the terminal, or make the panel bigger.",
  "✦ Claude": "✦ Claude",
  "Cerrar terminal": "Close terminal",
  "Adeorq se ha tropezado": "Adeorq tripped",
  "Esta terminal se ha tropezado dos veces seguidas": "This terminal tripped twice in a row",
  "El agente sigue vivo; lo que se ha caído es solo el dibujo de este panel.":
    "The agent is still alive; only this pane's drawing went down.",
  "Reabrir": "Reopen",
  "La ventana sigue viva y tus terminales también: lo que se ha caído es solo el dibujo de la interfaz. Al recargar vuelven donde estaban.": "The window is still alive and so are your terminals: what fell over is only the drawing of the interface. Reloading brings them back where they were.",
  "Queda anotado en el rastro, así que se puede mirar después.": "It is written to the trace log, so it can be looked at later.",
  "Mata al agente que hay dentro": "Kills the agent inside",
  "Pulsa otra vez para cerrarla": "Press again to close it",
  "Tapar esta terminal (para emitir)": "Cover this terminal (for streaming)",
  "Mostrar esta terminal": "Show this terminal",
  "terminal tapada": "terminal covered",
  "Reconectar (abre el navegador)": "Reconnect (opens the browser)",
  "Claude necesita reconectar tu cuenta (el acceso caducó).":
    "Claude needs to reconnect your account (access expired).",
  "Ocultar aviso": "Hide notice",
  "Ocultar aviso (vuelve si la sesión sigue creciendo)":
    "Hide notice (it comes back if the session keeps growing)",
  "[proceso terminado]": "[process finished]",

  // El espejo de cambios de una rama.
  "No hay cambios propuestos en esta rama todavía.":
    "No changes proposed on this branch yet.",
  "Las modificaciones que haga la IA se verán aquí en tiempo real.":
    "Whatever the AI edits will show up here as it happens.",
  "Sin diferencias en este archivo": "No differences in this file",

  // Skills
  Skills: "Skills",
  "Buscar skill": "Search skill",
  "Pulsa una y va a la terminal.": "Click one to send it to the terminal.",
  "Las que más usas": "The ones you use most",
  "Las demás": "The rest",
  "Las tuyas": "Yours",
  "De claude.ai y plugins": "From claude.ai and plugins",
  vez: "time",
  veces: "times",
  "Clic en una skill para meterla en la caja de escribir.":
    "Click a skill to drop it into the message box.",

  // Archivos ("Guardando…" y "Skills · Uso" ya estaban más abajo)
  Archivos: "Files",
  "Ver la web en un panel (localhost)": "See the site in a pane (localhost)",
  "Devolver a Adeorq": "Return to Adeorq",
  "Devolver a Adeorq (sigue trabajando)": "Back to Adeorq (it keeps working)",
  "Abre un proyecto para ver sus archivos.": "Open a project to see its files.",
  "Esta carpeta está vacía.": "This folder is empty.",
  "En conflicto: git no sabe juntar los cambios": "In conflict: git cannot merge the changes",
  "Se está escribiendo ahora mismo": "Being written right now",
  "Sin guardar en tu editor": "Unsaved in your editor",
  "Nuevo, todavía sin commit": "New, not committed yet",
  "Cambiado desde el último commit": "Changed since the last commit",
  "Borrado, todavía sin commit": "Deleted, not committed yet",
  // Las letras de git del árbol entran por variable (`QUE_LETRA`, ArchivosPanel.tsx).
  "Modificado desde el último commit": "Modified since the last commit",
  "Renombrado, todavía sin commit": "Renamed, not committed yet",
  // Lo que toca el agente (`ArchivosAgente.tsx`): `{q}` es su nombre.
  "{q} está haciendo el commit": "{q} is committing",
  "{q} está editando": "{q} is editing",
  "{q} está leyendo": "{q} is reading",
  "{q} hizo commit de {n} archivo": "{q} committed {n} file",
  "{q} hizo commit de {n} archivos": "{q} committed {n} files",
  "{q} editó {n} archivo": "{q} edited {n} file",
  "{q} editó {n} archivos": "{q} edited {n} files",
  "{q} abrió {n} archivo": "{q} opened {n} file",
  "{q} abrió {n} archivos": "{q} opened {n} files",
  "Sin rama: la cabeza está suelta": "No branch: detached HEAD",
  "{n} commit sin subir": "{n} commit to push",
  "{n} commits sin subir": "{n} commits to push",
  "limpio, nada cambiado": "clean, nothing changed",
  "Leído por {q}": "Read by {q}",
  "Editado por {q}": "Edited by {q}",
  "En el commit": "Committed",
  "Líneas añadidas y quitadas desde el último commit": "Lines added and removed since the last commit",
  "Tocó {q}": "{q} touched",
  "{n} archivo": "{n} file",
  "{n} archivos": "{n} files",
  Editando: "Editing",
  Leyendo: "Reading",
  Editado: "Edited",
  Abierto: "Opened",
  "y {n} más": "and {n} more",
  "y {n} fuera de esta carpeta": "and {n} outside this folder",
  "haciendo commit…": "committing…",
  commit: "committed",
  "{q} no deja escrito qué archivos toca: aquí solo sale lo que dice git.":
    "{q} does not record which files it touches: only what git says shows up here.",
  "{q} no deja escrito qué archivos lee: aquí salen solo los que edita.":
    "{q} does not record which files it reads: only the ones it edits show up here.",
  // El buscador de arriba del árbol (`BuscadorArchivos.tsx`).
  "Buscar un archivo": "Find a file",
  "Archivos encontrados": "Files found",
  "Ningún archivo encaja con lo escrito.": "No file matches what you typed.",
  "No pude leer los archivos de este proyecto.": "I couldn't read this project's files.",
  // El clic derecho de una fila del árbol.
  "Copiar ruta": "Copy path",
  "Copiar ruta relativa": "Copy relative path",
  "Enseñar en el explorador": "Show in file explorer",
  "{n} en conflicto": "{n} in conflict",
  "{n} ahora": "{n} now",
  "{n} sin guardar": "{n} unsaved",
  "{n} nuevo": "{n} new",
  "{n} nuevos": "{n} new",
  "{n} cambiado": "{n} changed",
  "{n} cambiados": "{n} changed",
  "{n} borrado": "{n} deleted",
  "{n} borrados": "{n} deleted",
  "1 línea": "1 line",
  "{n} líneas": "{n} lines",
  "Releer del disco": "Reload from disk",
  "Sin guardar": "Unsaved",
  Guardado: "Saved",
  "Ctrl+S para guardar": "Ctrl+S to save",
  "Alguien ha cambiado este archivo mientras lo tenías abierto. No se ha guardado nada.":
    "Someone changed this file while you had it open. Nothing was saved.",
  "Traer lo nuevo": "Take theirs",
  "Guardar lo mío encima": "Save mine over it",
  "Este archivo pesa {p}. No se abre entero para que la app no se atasque.":
    "This file is {p}. It is not opened whole so the app does not choke.",
  "Esto no es texto: son {p} de datos.": "This is not text: {p} of data.",

  // Foreman
  Planear: "Plan it",
  "Pensando el plan…": "Thinking the plan…",
  Descartar: "Discard",
  Cerrar: "Close",
  "Adeo no propuso acciones para ese pedido.":
    "Adeo proposed no actions for that request.",

  // Qué hace cada uno de los dos oficios del Asistente. Los botones se llaman
  // «Planear» y «Escribir el encargo», que dicen QUÉ hacen pero no en qué se
  // diferencian; eso se cuenta aquí, al pasar el ratón (Munir, 2026-08-09:
  // «hacerlo más claro qué puede hacer el asistente»).
  "Monta el tablero: mira tus proyectos y tus sesiones y te propone qué abrir y con qué cerebro. Nada se ejecuta hasta que lo apruebes.":
    "Builds the board: it looks at your projects and sessions and proposes what to open and with which brain. Nothing runs until you approve it.",
  "No abre nada: convierte lo que has dicho en el encargo que necesita leer el agente de la terminal que tienes delante, y te lo deja escrito ahí. No lo envía.":
    "Opens nothing: it turns what you said into the brief the agent in the terminal in front of you needs to read, and leaves it typed there. It does not send it.",

  // Updates
  "Actualizar ahora": "Update now",
  "Ahora no": "Not now",
  Reiniciar: "Restart",
  "Listo. Reinicia para estrenar la versión nueva.":
    "Ready. Restart to get the new version.",
  "No pude actualizar": "Could not update",

  // Settings
  Idioma: "Language",
  "El idioma de la app. Las terminales siguen hablando lo que hable cada agente.":
    "The app's language. Terminals still speak whatever each agent speaks.",
  Español: "Spanish",
  Inglés: "English",
  Tema: "Theme",
  "El color de la casa, en el estilo que tengas puesto.":
    "The house colour, in whichever style you have on.",
  Estilo: "Style",
  "La forma de toda la app. El color sigue siendo el del tema que elijas debajo, en cualquiera de los cuatro.":
    "The shape of the whole app. The colour is still the one from the theme you pick below, in any of the four.",
  Cristal: "Glass",
  "El de fábrica: tu foto detrás y cada terminal en su caja de cristal.":
    "The default: your photo behind and each terminal in its own glass box.",
  "Como una terminal de las de siempre: un solo fondo liso de lado a lado, las terminales pegadas con una raya fina y sus botones al pasar el ratón.":
    "Like a classic terminal: one flat background from edge to edge, terminals side by side with a thin line between them, and their buttons on hover.",
  Consola: "Console",
  "Como un multiplexor de terminales: toda la app en la letra de la terminal, y lo que dice quién es cada una baja a una barra al pie, la del foco en tu color.":
    "Like a terminal multiplexer: the whole app in the terminal's font, and what says which one is which drops to a bar at the bottom, the focused one in your colour.",
  Liso: "Flat",
  "Como un editor de código: las piezas de siempre sin foto ni cristal, en el color de tu tema, y las terminales pegadas.":
    "Like a code editor: the usual pieces with no photo or glass, in your theme's colour, and the terminals side by side.",
  "Con el estilo {e} la foto no se ve: ese estilo es liso a propósito. Se ve con Cristal.":
    "With the {e} style the photo is not shown: that style is flat on purpose. It shows with Glass.",
  "Volver a Cristal": "Back to Glass",
  Terminales: "Terminals",
  "Tamaño de la letra": "Font size",
  "Cuántas sesiones abre de golpe un proyecto":
    "How many sessions a project opens at once",
  "Abrir de golpe solo las sesiones que quepan en la memoria libre":
    "Open at once only the sessions that fit in free memory",
  "Como mucho, sesiones que abre de golpe un proyecto": "At most, sessions a project opens at once",
  "Que tus agentes abran solo las terminales que quepan en la memoria libre":
    "Let your agents open only the terminals that fit in free memory",
  "Como mucho, terminales abiertas por tus agentes a la vez": "At most, terminals your agents keep open at once",
  "Terminales abiertas por tus agentes a la vez": "Terminals your agents keep open at once",
  "Cada sesión es un programa aparte: unos 200 MB cada una.":
    "Each session is a separate program: about 200 MB each.",
  "Modo de permisos": "Permission mode",
  "Con qué modo nace cada terminal de Claude nueva. Se puede pasar a otro dentro de la sesión con Mayús+Tab; esto solo decide cómo empieza.":
    "Which mode each new Claude terminal is born in. You can switch to another one mid-session with Shift+Tab; this only decides how it starts.",
  "Ediciones automáticas": "Auto-accept edits",
  "Modo plan": "Plan mode",
  Manual: "Manual",
  Automático: "Automatic",
  "Solo lo aprobado": "Only what is approved",
  "Sin comprobaciones": "No checks",
  "Lee, edita archivos y usa comandos de carpeta corrientes (mkdir, mover, copiar…) sin preguntar; lo demás sigue pidiendo tu OK. Es el modo de hoy.":
    "Reads, edits files and runs everyday folder commands (mkdir, move, copy…) without asking; everything else still asks for your OK. It is today's mode.",
  "Solo lee: enseña un plan antes de tocar nada. Para mirar un proyecto antes de meterle mano.":
    "Reads only: shows a plan before touching anything. For looking a project over before changing it.",
  "Pregunta antes de cada lectura, edición o comando. El más lento y el más vigilado.":
    "Asks before every read, edit or command. The slowest and most watched one.",
  "Todo, con un vigilante en segundo plano que frena lo que no encaje con la tarea. Para tareas largas sin estar pendiente.":
    "Everything, with a background watcher that stops whatever does not fit the task. For long jobs without babysitting them.",
  "Solo las herramientas que ya tengas aprobadas; cualquier otra falla en vez de preguntar. Pensado para scripts y automatizaciones.":
    "Only the tools you already approved; anything else fails instead of asking. Meant for scripts and automation.",
  "Todo sin ninguna comprobación. Solo para un contenedor o una máquina virtual aislada, nunca en tu equipo normal.":
    "Everything with no checks at all. Only for an isolated container or virtual machine, never on your normal machine.",
  Actualizaciones: "Updates",
  // Ajustes › Ayuda, que es donde vive ahora la guía (ya no es una pestaña).
  Ayuda: "Help",
  Documentación: "Documentation",
  "Abrir la documentación": "Open the documentation",
  "Descargas y versiones": "Downloads and versions",
  "La documentación de Adeorq en la web: se abre en tu navegador, se lee desde cualquier sitio y siempre está al día, sin esperar a una actualización de la app.":
    "Adeorq's documentation on the web: it opens in your browser, reads anywhere, and is always current without waiting for an app update.",
  "Versión instalada": "Installed version",
  "Buscar actualizaciones": "Check for updates",
  "Esta Adeorq viene de la Microsoft Store, que la mantiene al día sola: no hay nada que buscar ni que instalar desde aquí.":
    "This Adeorq comes from the Microsoft Store, which keeps it up to date by itself: there is nothing to look for or install from here.",
  "Hay una versión nueva: la {v}.": "There is a new version: {v}.",
  "Poner la {v}": "Install {v}",
  "Bajando…": "Downloading…",
  "Comprueba sola al arrancar y cada 6 horas. Avisa, pero no instala nada sin que se lo digas: ponerla cierra Adeorq con lo que tengas abierto dentro.":
    "It checks on its own at startup and every 6 hours. It tells you, but installs nothing unless you say so: installing closes Adeorq with whatever you have open inside.",
  "Buscando…": "Checking…",
  "Ya tienes la última versión.": "You already have the latest version.",
  "Comprueba sola al arrancar y cada 6 horas.":
    "It checks on start and every 6 hours by itself.",
  "Cargando la guía…": "Loading the guide…",
  "En esta guía": "In this guide",
  "No pude leer la guía": "Could not read the guide",
  "Contexto": "Context",
  "Cuánto tapa lo que hay detrás": "How much it covers what is behind",
  "El color de las terminales": "The colour of the terminals",
  "Buscar un tema": "Search themes",
  "Buscar en esta terminal": "Search in this terminal",
  "Ahora mismo está puesto: 1 terminal abierta.":
    "It is on right now: 1 terminal open.",
  "Ahora mismo NO está puesto: 1 terminal abierta.":
    "It is NOT on right now: 1 terminal open.",
  "Ahora mismo está puesto: {n} terminales abiertas.":
    "It is on right now: {n} terminals open.",
  "Ahora mismo NO está puesto: {n} terminales abiertas.":
    "It is NOT on right now: {n} terminals open.",
  "Anterior (Mayús+Intro)": "Previous (Shift+Enter)",
  "Siguiente (Intro)": "Next (Enter)",
  "Cerrar (Esc)": "Close (Esc)",
  // Elegir el cerebro a mano, en el Reparto.
  "Qué cerebro le pones": "Which brain it gets",
  "lo que decida el router": "whatever the router decides",
  "Todos con {m}": "All on {m}",
  "en {c}": "on {c}",
  "Lo eligió el router. Pulsa para llevarle la contraria.":
    "The router picked this. Click to overrule it.",
  "Lo elegiste tú. Pulsa para cambiarlo o volver al automático.":
    "You picked this. Click to change it or go back to automatic.",
  "Apagón": "Blackout",
  "Negro sólido detrás de las terminales, aunque tengas fondo puesto. Para cuando lo que hay debajo estorba a lo que estás leyendo. No toca el resto de la app: para eso está el tema «Negro absoluto».":
    "Solid black behind the terminals, even with a backdrop set. For when what is underneath gets in the way of what you are reading. It leaves the rest of the app alone: that is what the \"Pure black\" theme is for.",
  "Los dieciséis colores con los que los programas pintan dentro de la terminal. De fábrica van a juego con el tema, como en tu terminal de siempre; si quieres otros, elígelos aquí.":
    "The sixteen colours programs paint with inside the terminal. By default they match the theme, as in the terminal you already use; if you want others, pick them here.",
  "A juego con el tema": "Matches the theme",
  // La Memoria: el segundo cerebro.
  "Tu memoria": "Your memory",
  "Buscar en tus notas": "Search your notes",
  "Dónde vive tu memoria": "Where your memory lives",
  "Elegir la carpeta": "Choose the folder",
  "Cambiar bóveda": "Change vault",
  "Buscar otra carpeta…": "Find another folder…",
  "documento": "document",
  "Volver a leer la carpeta": "Read the folder again",
  "Documento": "Document",
  "Cerebro": "Brain",
  beta: "beta",
  "En beta: funciona, pero le faltan cosas y puede cambiar":
    "In beta: it works, but it is unfinished and may change",
  "Un nodo clavado: gira alrededor para verlo · clic en el vacío para soltarlo":
    "One node pinned: spin around to look at it · click empty space to release",
  "Rueda para entrar · arrastra con la rueda para moverte · clic con la rueda en un nodo para clavarlo · clic para abrirlo":
    "Wheel to fly in · drag with the wheel to pan · middle-click a node to pin it · click to open",
  // «Aspecto» ya está traducido más abajo, con los grupos de Ajustes.
  "Resplandor": "Glow",
  "Alto de los nodos": "Node height",
  "Enlaces de la bóveda": "Vault links",
  "Malla del tejido": "Surface weave",
  "Rejilla de la esfera": "Sphere grid",
  "Cuánto se aparta lo de delante": "How much the near side steps aside",
  "Gira sola": "Spin on its own",
  "Nombres": "Labels",
  "Volver a lo de fábrica": "Back to defaults",
  "Ver solo este proyecto": "Show only this project",
  "Ver solo las recientes": "Show only the recent ones",
  "Ver la bola entera": "Back to the whole sphere",
  "Volver al mapa de la bóveda": "Back to the vault map",
  "Solo los que tienen enlaces": "Only the linked ones",
  "Abrir fuera": "Open outside",
  "Editar": "Edit",
  "Ver": "View",
  "Guardando…": "Saving…",
  "Leyendo…": "Reading…",
  "Limpiar": "Clear",
  "Lleva a": "Leads to",
  "Llegan desde": "Arrive from",
  "Nada con esas palabras.": "Nothing with those words.",
  "Ningún markdown en esa carpeta.": "No markdown in that folder.",
  "Elige una nota de la izquierda, o busca lo que quieras recordar.":
    "Pick a note on the left, or search for whatever you want to remember.",
  "Es una bóveda de Obsidian: se lee tal cual, sin tocar nada.":
    "It is an Obsidian vault: read as it is, nothing touched.",
  "Carpeta de markdown corriente: se lee igual.":
    "A plain markdown folder: read just the same.",
  "Tus notas, dentro de Adeorq. Se leen donde están: no se copia nada, no se mueve nada, y tu bóveda se sigue abriendo con Obsidian igual que siempre.":
    "Your notes, inside Adeorq. They are read where they live: nothing is copied, nothing is moved, and your vault still opens in Obsidian exactly as before.",
  "Carpetas": "Folders",
  "Recientes": "Recent",
  "Esta es tu bóveda de Obsidian": "This is your Obsidian vault",
  "Estas son tus bóvedas de Obsidian": "These are your Obsidian vaults",
  "la que tienes abierta": "currently open",
  "Señalar otra carpeta": "Point to another folder",
  "Vale cualquier carpeta con markdown dentro, sea de Obsidian o no.":
    "Any folder with markdown inside will do, Obsidian or not.",
  "documentos": "documents",
  "con enlaces": "with links",
  "en la raíz": "at the root",
  "resultado": "result",
  "resultados": "results",
  "enlace": "link",
  "enlaces": "links",
  "de memoria": "of memory",
  "proceso": "process",
  "procesos": "processes",
  "Es el árbol entero de esta terminal, no solo su primer proceso.":
    "That is this terminal's whole process tree, not just its first process.",
  "los pone el agente de dentro, no Adeorq": "come from the agent inside, not from Adeorq",
  "Fijar arriba": "Pin to the top",
  "Quitar de arriba": "Unpin",
  "Fijadas": "Pinned",
  "Compartir mis skills": "Share my skills",
  "Skills: compartidas ({n})": "Skills: shared ({n})",
  "Deja de ver las skills de tu cuenta principal. No se borra ninguna.":
    "Stops showing your main account's skills. None of them are deleted.",
  "Es la MISMA carpeta, no una copia: lo que escribas lo verán todas tus cuentas, y lo que borres se borrará para todas.":
    "It is the SAME folder, not a copy: whatever you write shows up in every account, and whatever you delete is gone from all of them.",
  "de contexto usado": "of context used",
  "Doble clic para cambiar el nombre": "Double-click to change the name",
  "Tu cuota": "Your quota",
  "Cuánto uso de tu suscripción llevas esta semana. El botón escribe /usage en la terminal que tengas activa y te lleva allí.":
    "How much of your subscription you have used this week. This button types /usage into your active terminal and takes you there.",
  "Ver mi uso semanal": "Show my weekly usage",
  "Abre antes una sesión de Claude en la Cabina.":
    "Open a Claude session in the Cockpit first.",
  Copiar: "Copy",
  Comandos: "Commands",
  Todos: "All",
  "Todo lo que puedes escribir dentro de cada agente. Busca por lo que quieres hacer, no por cómo se llama.":
    "Everything you can type inside each agent. Search by what you want to do, not by its name.",
  "Buscar: contexto, cuota, deshacer, seguridad…":
    "Search: context, quota, undo, security…",
  "Clic en un comando y se escribe en la terminal activa (tú le das Enter).":
    "Click a command and it is typed into the active terminal (you press Enter).",
  "Abre una terminal en la Cabina y podrás mandarlos con un clic.":
    "Open a terminal in the Cockpit to send them with one click.",
  "Nada con ese nombre. Prueba con otra palabra.":
    "Nothing by that name. Try another word.",
  Pausar: "Pause",
  Reanudar: "Resume",
  "Canción anterior": "Previous track",
  "Siguiente canción": "Next track",
  Modelo: "Model",
  Pegar: "Paste",
  "Partir a la derecha": "Split right",
  "Partir abajo": "Split down",
  Maximizar: "Maximise",
  Restaurar: "Restore",
  "Retomar la sesión aquí": "Resume the session here",
  "Abrir en Antigravity": "Open in Antigravity",

  "Soltar aquí para intercambiar": "Drop here to swap",
  "Soltar para colocarla a este lado": "Drop to place it on this side",

  // Usage
  "Tu uso": "Your usage",
  "esta semana": "this week",
  sesiones: "sessions",
  "Tokens de cada uno de los últimos 7 días": "Tokens for each of the last 7 days",

  "Límites del plan": "Plan limits",
  "Trabajo de la semana": "This week's work",
  "Volver a preguntar (no gasta cuota)": "Ask again (costs no quota)",
  "Preguntando a Claude…": "Asking Claude…",
  "Ver la tarjeta entera en la terminal": "See the full card in the terminal",
  "se renueva": "renews",
  // Perfil › Cuentas: lo que queda de cada límite («62 % libre») y cuándo vuelve.
  libre: "left",
  "vuelve {h}": "resets {h}",
  // Cuándo se renueva, dicho como lo diría una persona. Las claves salen de
  // `lib/uso.ts`; la tarjeta del CLI viene siempre en inglés y sus fechas se
  // reescriben enteras, que es lo que dejaba «se renueva Aug 26, 9am».
  "en {n} min": "in {n} min",
  "en {n} h": "in {n} h",
  "hoy a las {hora}": "today at {hora}",
  "mañana a las {hora}": "tomorrow at {hora}",
  "el {fecha}": "on {fecha}",
  "ahora mismo": "just now",
  "hace {n} min": "{n} min ago",
  "hace {n} h": "{n} h ago",
  "hace {n} d": "{n} d ago",
  semana: "week",
  mes: "month",
  "{n} sesión": "{n} session",
  // «{n} sesiones» ya estaba puesta más abajo, en la lista de sesiones.
  "Ver el gasto de {cli}": "See {cli} usage",
  // La cuenta de siempre. Es un DATO del `Account` y no una cadena suelta, así
  // que se traduce justo al pintarla (`nombreDeCuenta`, en `lib/pty.ts`).
  Principal: "Main",
  "Preguntando a {cli}…": "Asking {cli}…",
  "Sin datos todavía": "No data yet",
  "Clic para mandarla · arrástrala sobre una terminal":
    "Click to send it · drag it onto a terminal",

  // Health (Ajustes › Salud)
  Salud: "Health",
  "A la hora, Adeorq tapa la ventana y les pide a tus agentes que guarden lo suyo y cierren. Avisa antes, y se pospone con un clic tantas veces como quieras.":
    "At that time, Adeorq covers its window and asks your agents to save their work and close. It warns you first, and one click puts it off as many times as you like.",
  "Cerrar Adeorq por la noche": "Close Adeorq at night",
  "Hora de cierre": "Closing time",
  "Cada noche a su hora": "A different time each night",
  "La noche del lunes": "Monday night",
  "La noche del martes": "Tuesday night",
  "La noche del miércoles": "Wednesday night",
  "La noche del jueves": "Thursday night",
  "La noche del viernes": "Friday night",
  "La noche del sábado": "Saturday night",
  "La noche del domingo": "Sunday night",
  "Avisar antes": "Warn before",
  "{n} minutos": "{n} minutes",
  "Deja de tapar a las": "Stops covering at",
  "{n} minutos más": "{n} more minutes",
  "Se acerca la hora de cierre ({hora}): ve guardando lo tuyo.": "Closing time is coming up ({hora}): start saving your work.",
  "Hora de descansar": "Time to rest",
  "Ya pasó la hora que pusiste para cerrar ({hora}). Adeorq se destapa sola a tu hora de despertar ({despierta}).":
    "The closing time you set has passed ({hora}). Adeorq uncovers itself at your wake-up time ({despierta}).",
  // What Adeorq types to each agent at closing time (`lib/saludAgentes.ts`)
  "[adeorq] Aviso de Salud (Ajustes): se acerca la hora de cierre de esta noche que puso quien usa Adeorq ({cierre}).":
    "[adeorq] Health notice (Settings): the closing time the person using Adeorq set for tonight is coming up ({cierre}).",
  "[adeorq] Aviso de Salud (Ajustes): ya pasó la hora de cierre de esta noche que puso quien usa Adeorq ({cierre}).":
    "[adeorq] Health notice (Settings): the closing time the person using Adeorq set for tonight has passed ({cierre}).",
  "No empieces nada largo: acaba en unos minutos lo que tengas a medias o apúntalo en tus notas de traspaso con lo que falta, guarda lo tuyo (commits de tus cambios; subir, solo con su permiso) y cierra la sesión como la cierres siempre. Si te compactas, deja tu bloque para retomar como siempre. No apagues ni mandes apagar el ordenador.":
    "Don't start anything long: finish what you have half done in a few minutes or write it down in your handoff notes with what is left, save your work (commits of your changes; pushing only with their permission) and close the session the way you always do. If you compact, leave your resume block as always. Don't shut down the computer or tell anyone to.",
  // Notifications
  Avisos: "Notifications",
  "Solo en segundo plano": "Only in the background",
  Siempre: "Always",
  Nunca: "Never",
  "Aviso del sistema cuando un agente termina su turno o cuando espera tu OK, con el icono parpadeando en la barra de tareas. Nunca avisa del panel que estás mirando.":
    "A system notification when an agent finishes its turn or waits for your OK, with the taskbar icon flashing. Never for the pane you are already looking at.",

  // Ajustes › Avisos › Sonidos (AjustesSonidos.tsx)
  Sonidos: "Sounds",
  "Cada momento tiene su sonido, y todos suenan igual de fuertes. Puedes apagar los que no quieras o poner uno tuyo: se iguala solo al ponerlo, para que ninguno te dé un susto.":
    "Each moment has its own sound, and they all play equally loud. Switch off the ones you don't want or use your own: it is levelled when you add it, so none of them makes you jump.",
  "Volumen de los sonidos": "Sound volume",
  "Un agente termina": "An agent finishes",
  "Dos notas que bajan. Sigue lo que digas en «Avisos», arriba.": "Two falling notes. Follows what you chose in «Notifications», above.",
  "Un agente te pregunta": "An agent asks you",
  "Dos notas que suben. Sigue lo que digas en «Avisos», arriba.": "Two rising notes. Follows what you chose in «Notifications», above.",
  "El escudo te pide el PIN": "The shield asks for your PIN",
  "Un agente se queda parado hasta que firmas con tu PIN de Windows.": "An agent waits until you sign with your Windows PIN.",
  "Una decisión nueva": "A new decision",
  "Un agente te deja preguntas en Decisiones.": "An agent leaves you questions in Decisions.",
  "Adeo te contesta": "Adeo replies",
  "Solo si no estás mirando el chat.": "Only when you are not looking at the chat.",
  "Algo falla": "Something fails",
  "Una terminal se cae o un encargo programado se para.": "A terminal crashes or a scheduled task stops.",
  "Hay una versión nueva": "A new version is ready",
  "Una vez por versión, cuando está lista para instalar.": "Once per version, when it is ready to install.",
  "Cambio de cuenta": "Account switch",
  "Una cuenta se queda sin cuota y Adeorq pasa la terminal a otra.": "An account runs out of quota and Adeorq moves the terminal to another one.",
  "Acaba un temporizador": "A timer ends",
  "Suena aunque estés mirando la ventana.": "It plays even when you are looking at the window.",
  "Fijar y clavar": "Pin",
  "Al fijar arriba una sesión o clavar algo al tablero. Más bajo, porque lo haces tú.":
    "When you pin a session to the top or something to the board. Quieter, because you did it.",
  "Ese archivo pasa de 3 MB: para un aviso bastan unos segundos.": "That file is over 3 MB: a few seconds are enough for a notification.",
  "Ese archivo no es un sonido que se pueda leer. Vale wav, mp3 u ogg.": "That file is not a sound that can be read. Use wav, mp3 or ogg.",
  "No se pudo guardar en este equipo. Prueba con un archivo más pequeño.": "It could not be saved on this computer. Try a smaller file.",
  "Volver al de Adeorq en «{nombre}»": "Back to Adeorq's for «{nombre}»",
  "Poner uno tuyo en «{nombre}»": "Use your own for «{nombre}»",
  "Suena tu sonido: {nombre}": "Plays your sound: {nombre}",
  "un archivo tuyo": "a file of yours",
  "Oír «{nombre}»": "Play «{nombre}»",
  Oírlo: "Play it",
  "Volver al de Adeorq": "Back to Adeorq's",
  "Poner uno tuyo": "Use your own",
  "Un sonido tuyo puede ser wav, mp3 u ogg de hasta 3 MB, y suena como mucho cinco segundos.":
    "Your own sound can be a wav, mp3 or ogg of up to 3 MB, and plays for five seconds at most.",

  // Layout
  Disposición: "Layout",
  "Ordenar las terminales": "Arrange the terminals",
  "Ordena lo que tienes abierto": "Arrange what you have open",
  "Arrastra la barra de una terminal sobre otra para intercambiarlas, y los bordes entre ellas para repartir el espacio.":
    "Drag a terminal's bar onto another to swap them, and the seams between them to share out the space.",
  "Arrastra para repartir el ancho": "Drag to share out the width",
  "Arrastra para repartir el alto": "Drag to share out the height",
  "1 columna": "1 column",
  "{n} columnas": "{n} columns",
  "1 fila": "1 row",
  "{n} filas": "{n} rows",
  "{columnas} y {filas}: caben {n}": "{columnas} and {filas}: room for {n}",
  "{c} por {r}": "{c} by {r}",
  "O una grande y el resto al lado": "Or one big one and the rest beside it",

  // Restore
  "Recuperar las terminales al abrir": "Bring the terminals back on start",
  "Ver el modelo, el contexto y la memoria en la barra de cada terminal":
    "Show the model, context and memory in each terminal's bar",
  "Preguntar si abro la web cuando una terminal levanta un servidor":
    "Ask to open the web view when a terminal starts a server",
  "¿Abro {u} en la web?": "Open {u} in the web view?",
  "Que el borde rojo y el amarillo parpadeen": "Make the red and yellow borders blink",
  "Saltar a la sesión que termina, a pantalla completa":
    "Jump to the session that finishes, full screen",

  // Los atajos del lienzo. Las etiquetas de las acciones llegan a t() desde
  // `lib/atajos`, así que el revisor no las ve pasar: van a mano.
  "Atajos del lienzo": "Canvas shortcuts",
  // Los títulos de cada grupo del panel de dibujo, que desde el 2026-08-09 va
  // de pie y con etiquetas en vez de ser una tira de iconos mudos.
  Relleno: "Fill",
  Forma: "Shape",
  Transparencia: "Opacity",
  Efecto: "Effect",
  "Al dibujar": "While drawing",
  Orden: "Order",
  Acciones: "Actions",
  // Los tres controles de dibujo que llegaron con lo de Excalidraw (2026-08-09).
  "Relleno: macizo, rayado o cruzado": "Fill: solid, hachure or cross-hatch",
  "Esquinas: redondeadas o vivas": "Corners: rounded or sharp",
  "Línea recta o curva": "Straight or curved line",
  // Los tres lienzos (2026-08-09). «Terminales» ya está traducido más arriba.
  Dibujo: "Drawing",
  // «Todo» a secas ya vive más abajo, con los filtros de Comandos: no se repite.
  "Solo el trabajo: terminales y piezas, sin nada de dibujo. Tus trazos no se borran, vuelven al cambiar de modo.":
    "Work only: terminals and pieces, no drawing at all. Your strokes are not deleted, they come back when you switch mode.",
  "La pizarra: todas las herramientas y tus trazos. Las piezas se ven para anotarlas, y con la flecha se mueven.":
    "The whiteboard: every tool and all your strokes. Pieces stay visible so you can annotate them, and the arrow moves them.",
  "Las dos cosas a la vez, como siempre.": "Both at once, as always.",
  // La rejilla del lienzo (2026-08-09). Los puntos del fondo llevaban ahí desde
  // el principio sin sujetar nada; ahora se pueden encender.
  "Rejilla puesta: todo cae en una casilla. Púlsalo para moverlo libre otra vez.":
    "Grid on: everything lands on a cell. Click to move things freely again.",
  "Poner la rejilla: lo que muevas cae en la casilla más cercana, terminales y dibujo. Los puntos del fondo son las casillas.":
    "Turn the grid on: whatever you move lands on the nearest cell, terminals and drawings alike. The dots in the background are the cells.",

  // El fondo de detrás de las terminales
  "El fondo": "The background",
  "Lo que se ve detrás de las terminales. Los paneles ya son cristal, así que debajo había un color plano desaprovechado. Vale una imagen o un vídeo, que se pone en bucle y sin sonido. El archivo se copia a la carpeta de Adeorq, así que el fondo no se rompe si luego mueves el original.":
    "What you see behind the terminals. The panes are already glass, so underneath there was a flat colour going to waste. An image or a video will do, looping and muted. The file is copied into Adeorq's folder, so the background does not break if you move the original later.",
  "Elegir una imagen o un vídeo…": "Pick an image or a video…",
  "Cambiar la imagen o el vídeo…": "Change the image or video…",
  Quitarlo: "Remove it",
  "Cuánto se ve": "How much shows",
  Desenfoque: "Blur",
  "Si cuesta leer las terminales, baja «cuánto se ve» o sube el desenfoque: el texto manda sobre la foto.":
    "If the terminals get hard to read, lower “how much shows” or raise the blur: the text outranks the picture.",
  "Con el modo rendimiento puesto, el vídeo se queda quieto: moviéndose detrás del cristal gasta casi medio núcleo. Con «Siempre bonita» se mueve, en bucle.":
    "With performance mode on, the video holds still: moving behind the glass it costs almost half a CPU core. With “Always pretty” it moves, on a loop.",

  // Cuando una página se niega a abrirse dentro del lienzo
  "Esta página no se deja abrir aquí dentro": "This page refuses to open in here",
  "No es cosa de Adeorq: lo decide la propia web con una cabecera, y ningún navegador se la salta. Ábrela fuera y sigue aquí con lo demás.":
    "It is not Adeorq's doing: the site decides it with a header, and no browser gets around it. Open it outside and carry on here with the rest.",
  "Abrirla en tu navegador": "Open it in your browser",

  // El dictado, ahora por atajo y con su REC
  // Hablar en vez de escribir (`dictado.ts`, `AjusteDictado.tsx`, `voz.rs`).
  "Acabar y escribirlo": "Finish and type it",
  "Hablar en vez de escribir": "Talk instead of typing",
  "Abriendo el micrófono…": "Opening the microphone…",
  "Te escucho": "Listening",
  "Te escucho: {nombre}": "Listening: {nombre}",
  "Micrófono para dictar": "Microphone for dictation",
  "El de Windows": "Windows default",
  "Micrófono: {nombre}": "Microphone: {nombre}",
  "El micrófono elegido no está conectado; se usa el de Windows.": "The selected microphone is disconnected; Windows default is being used.",
  "{nombre} (no conectado)": "{nombre} (disconnected)",
  "{nombre} no está conectado. Se usará el de Windows al dictar.": "{nombre} is disconnected. Windows default will be used for dictation.",
  "El micrófono elegido parece formar parte de una webcam. Puedes elegir otro aquí.": "The selected microphone looks like it is part of a webcam. You can choose another here.",
  "No se pudo leer la lista de micrófonos.": "Could not read the microphone list.",
  "Escribiéndolo…": "Typing it…",
  "Dictarle a la terminal": "Dictate to the terminal",
  "No he entendido nada: prueba otra vez.": "I did not catch anything: try again.",
  "Esa ya hace otra cosa.": "That one already does something else.",
  "Tiene que llevar Ctrl y además Mayús o Alt, o ser una tecla F.": "It needs Ctrl plus Shift or Alt, or to be an F key.",
  "Usa el modelo de VoCript, que ya está en este PC. No ocupa nada más.": "It uses VoCript's model, already on this PC. It takes no extra space.",
  "Usa Parakeet, bajado por Adeorq.": "It uses Parakeet, downloaded by Adeorq.",
  "Usa el whisper que ya tenías. Vale, pero se equivoca más.": "It uses the whisper you already had. It works, but makes more mistakes.",
  "Todavía no hay con qué entenderte: hace falta bajar el modelo una vez.": "There is nothing to understand you with yet: the model has to be downloaded once.",
  "Pulsa, habla y vuelve a pulsar: lo dicho sale escrito en la terminal, sin enviarse. El audio no sale de tu PC.": "Press, talk and press again: what you said is typed in the terminal, not sent. The audio never leaves your PC.",
  "Listo: ya puedes hablar.": "Ready: you can talk now.",
  "Bajándolo: {a} de {b} MB": "Downloading: {a} of {b} MB",
  "falta whisper.cpp: instálalo y vuelve a intentarlo": "whisper.cpp is missing: install it and try again",
  "Falta el modelo de voz.": "The voice model is missing.",
  "Volver a {a}": "Back to {a}",
  "Bajando el modelo de voz": "Downloading the voice model",
  "{a} de {b} MB": "{a} of {b} MB",
  "Bajar uno mejor ({n} MB, una vez)": "Get a better one ({n} MB, once)",
  "Bajarlo ({n} MB, una vez)": "Download it ({n} MB, once)",
  "Borrarlo (libera 425 MB)": "Delete it (frees 425 MB)",
  "falta bajar el modelo de voz: Ajustes › Atajos": "the voice model has not been downloaded: Settings › Shortcuts",
  "no se ha oído nada: mira que el micrófono no esté silenciado": "nothing was heard: check that the microphone is not muted",
  "no encuentro ningún micrófono conectado": "no microphone is connected",
  "Windows tiene el micrófono bloqueado: Configuración › Privacidad › Micrófono": "Windows is blocking the microphone: Settings › Privacy › Microphone",
  "el micrófono lo está usando otro programa": "another program is using the microphone",
  "el micrófono se ha desconectado": "the microphone was disconnected",
  "lo que ha llegado no es el modelo de verdad (su huella no coincide) y lo he borrado": "what arrived is not the real model (its fingerprint does not match), so I deleted it",
  "la bajada se cortó a medias: vuelve a intentarlo": "the download was cut short: try again",
  "REC · grabando, Ctrl+Mayús+M para parar": "REC · recording, Ctrl+Shift+M to stop",
  "Transcribiendo…": "Transcribing…",
  "Enter planea · Ctrl+Mayús+M dicta · Esc cierra · nada se ejecuta sin tu OK":
    "Enter plans · Ctrl+Shift+M dictates · Esc closes · nothing runs without your OK",

  // El Capataz que MIRA Adeorq y contesta, con su conmutador de escalones.
  // Los tres nombres y sus frases salen de `lib/manos.ts`, así que aquí no se
  // ven como literales: el comprobador no los pide y aun así hacen falta.
  // El Esquema: cómo funciona un proyecto por dentro. Los nombres de las capas
  // salen de `lib/mapa.ts`, así que aquí no se ven como literales y el
  // comprobador no los pide; hacen falta igual.
  Esquema: "Schema",
  "La estructura de un proyecto o de una carpeta": "How a project or a folder is put together",
  "De este proyecto todavía no hay mapa.": "There is no map of this project yet.",
  // («Ordenar» ya está más abajo: lo usa también el lienzo.)
  "Devuelve cada pieza a su sitio de fábrica y encuadra el mapa":
    "Puts every piece back where it started and frames the map",
  "Arrastra las piezas donde quieras. Pulsa una para ver con quién habla y qué se piden.":
    "Drag the pieces wherever you like. Click one to see who it talks to and what they ask each other.",
  "Pulsa el fondo para verlo todo otra vez.": "Click the background to see everything again.",
  "Adeo lee el código del proyecto y dibuja de qué está hecho y qué pasa cuando haces algo. Tarda unos minutos, y luego se queda guardado.":
    "Adeo reads the project's code and draws what it is made of and what happens when you do something. It takes a few minutes, and then it is kept.",
  "Elige arriba un proyecto o una carpeta y te digo cómo funciona por dentro.":
    "Pick a project or a folder above and I will tell you how it works inside.",
  "Leer el proyecto": "Read the project",
  "Leer otra vez": "Read again",
  "Leído {c}": "Read {c}",
  "Pulsa una pieza para ver con quién habla y qué se piden.":
    "Click a piece to see who it talks to and what they ask each other.",
  "Pulsa otra vez para verlo todo.": "Click again to see everything.",
  "Vuelve a leer el código del proyecto. Tarda unos minutos.":
    "Reads the project's code again. Takes a few minutes.",
  "Adeo no devolvió un mapa que se pueda leer":
    "Adeo did not return a readable map",
  // Las capas, de `lib/mapa.ts`.
  "Lo que tocas": "What you touch",
  "ventanas y pantallas": "windows and screens",
  "La interfaz": "The interface",
  "lo que se dibuja": "what gets drawn",
  "El núcleo": "The core",
  "lo que corre por dentro, con permisos de verdad":
    "what runs inside, with real permissions",
  "Fuera de casa": "Away from home",
  "otros programas, el disco y la red": "other programs, the disk and the network",
  "Lo demás": "The rest",
  "piezas sin sitio claro": "pieces with no clear place",
  "Elige un proyecto…": "Pick a project…",
  "Todos mis proyectos": "All my projects",
  Mapa: "Map",
  "Mapa mental": "Mind map",
  "Árbol": "Tree",
  Esfera: "Sphere",
  Galaxia: "Galaxy",
  usa: "uses",
  "Mirando el proyecto…": "Looking at the project…",
  // («Parar» ya está más abajo: lo usa también la lectura del mapa.)
  "Está abriendo el código y viendo quién llama a quién. Un par de minutos.":
    "It is opening the code and seeing who calls whom. A couple of minutes.",

  // Sacar una terminal a su propia ventana de Windows.
  "Abrir en otra ventana (sigue trabajando)": "Open in its own window (it keeps working)",
  "Esta terminal ya no existe.": "This terminal is gone.",

  Preguntar: "Ask",
  // («Mirando…» ya está más abajo, en la Galería.)
  "Mira Adeorq por dentro (tus terminales, tus proyectos, la agenda) y te responde. Lo que puede tocar mientras tanto lo decide el escalón de aquí abajo.":
    "Looks inside Adeorq (your terminals, your projects, the agenda) and answers you. What it may touch meanwhile is set by the step below.",
  "Qué puede hacer": "What it may do",
  Vale: "Got it",
  Mirar: "Look",
  Plan: "Plan",
  Auto: "Auto",
  "Responde y no toca nada": "Answers, touches nothing",
  "Monta trabajo nuevo, y pregunta antes": "Sets up new work, and asks first",
  "También interrumpe terminales en marcha": "Also interrupts running terminals",

  // El Capataz que escribe encargos, y el micrófono
  "Escribir el encargo": "Write the brief",
  "Escribir y ponerlo": "Write it and put it in",
  "Escribiendo…": "Writing…",

  // El modo automático: aplica la receta en vez de enseñarla. Nunca envía.
  // («Automático» a secas ya está arriba, en la pastilla del Reparto.)
  "Automático: en vez de enseñarte la ficha, ajusta el cerebro y deja el encargo escrito en la terminal de delante. No lo envía.":
    "Automatic: instead of showing you the card, it sets the brain and leaves the brief typed in the terminal in front of you. It does not send it.",
  "Automático puesto: aplica el cerebro que toque y deja el encargo escrito, sin enseñarte la ficha. No lo envía.":
    "Automatic is on: it applies whichever brain fits and leaves the brief typed, without showing you the card. It does not send it.",
  "sin cambiar el cerebro": "brain left as it was",
  "Quitar este aviso": "Dismiss this note",
  Copiarlo: "Copy it",

  // La ficha del encargo: a quién se le da y con qué cerebro (lib/router.ts).
  // Los PORQUÉS que salen debajo se generan en español y no pasan por aquí,
  // igual que los encargos del Capataz: la casa ya decidió que lo que se le
  // dice a un agente va siempre en español.
  "El encargo": "The brief",
  "Para quién": "Who gets it",
  Cambiarlo: "Change it",
  "Ponerlo en esta terminal": "Put it in this terminal",
  "Abrir una nueva así": "Open a new one like this",
  "Lo recomendado para esta tarea": "What this task calls for",
  "1 vez el peso de haiku": "1 time haiku's weight",
  "{n} veces el peso de haiku": "{n} times haiku's weight",
  "Cuánto se lo piensa antes de responder": "How long it thinks before answering",
  "Esa terminal es de otro CLI: ábrela nueva": "That terminal is another CLI: open a new one",
  "Ajusta el panel de delante y deja el encargo escrito, sin enviarlo":
    "Sets up the pane in front of you and types the brief, without sending it",
  "Abre una terminal nueva ya nacida con ese cerebro":
    "Opens a new terminal born on that brain",
  "Seguir en otra cuenta": "Continue on another account",
  "con acta": "with a handover",
  "Abre {n} agentes": "Opens {n} agents",
  "Abre 1 agente": "Opens 1 agent",
  "{n} en {c}": "{n} on {c}",
  "pesa como 1 haiku": "weighs as much as 1 haiku",
  "pesa como {n} haikus": "weighs as much as {n} haikus",
  "Peso relativo, tomando haiku como 1": "Relative weight, with haiku as 1",
  "te queda un {p} % de semana": "you have {p}% of the week left",
  "Cuando el cerebro no cuadra": "When the brain does not fit",
  "Forma de las terminales": "Shape of the terminals",
  "Si las terminales van pegadas como un mosaico o sueltas como tarjetas. El hueco de las tarjetas se come por dentro del propio panel, así que la rejilla no se mueve: cuesta entre un 3 % y un 4 % del área de texto, medido.":
    "Whether terminals sit flush like a mosaic or loose like cards. The gap between cards is taken from inside the panel itself, so the grid does not move: it costs between 3% and 4% of the text area, measured.",
  "Pegadas": "Flush",
  "Un mosaico sin esquinas, como hasta ahora. Aprovecha cada píxel.":
    "A mosaic with no corners, as until now. Uses every pixel.",
  "Esquinas suaves": "Soft corners",
  "Siguen pegadas pero con las esquinas redondeadas. No pierdes sitio.":
    "Still flush, but with rounded corners. You lose no room.",
  "Tarjetas sueltas": "Loose cards",
  "Cada terminal con su hueco, su esquina y su sombra.":
    "Each terminal with its own gap, corner and shadow.",
  "El copiloto de las sesiones": "The session copilot",
  "Mira lo que está pasando en las terminales abiertas (qué herramientas usa el agente, cuánta semana te queda) y te dice si hay un sitio mejor donde estar haciendo eso: otro cliente que tenga cuota, un cerebro más barato para un recado, o lo que costaría por API sin tocar tu suscripción. Un CLI no puede saber esto porque no sabe que existen los otros veinte. Deja una línea en la bandeja de la Agenda, como el vigía, y nunca cambia nada por su cuenta.":
    "It watches what is going on in your open terminals (which tools the agent is using, how much week you have left) and tells you if there is a better place to be doing that: another client with quota to spare, a cheaper brain for an errand, or what it would cost through the API without touching your subscription. A CLI cannot know this, because it does not know the other twenty exist. It leaves a line in the Agenda tray, like the watcher, and never changes anything on its own.",
  "El vigía de las cuadrillas": "The crew lookout",
  "Con una cuadrilla abierta, mira cada minuto quién ha terminado, quién lleva rato esperándote y si alguien anda tocando los archivos de otro. Cuando algo lo merece deja una línea en la bandeja de la Agenda, para que la aceptes o la descartes. Nunca escribe en una terminal ni abre ni cierra nada.":
    "With a crew open, it checks every minute who has finished, who has been waiting on you for a while, and whether anyone is touching someone else's files. When something is worth it, it leaves a line in the Agenda tray for you to accept or discard. It never types into a terminal and never opens or closes anything.",
  "Solo lo gordo": "Only the big stuff",
  "Todo lo que vea": "Everything it sees",
  "Al preparar un encargo, Adeo mira con qué modelo está la terminal que tienes delante. Si es mucho más caro de lo que la tarea necesita (o mucho más flojo), te lo dice.":
    "When preparing a brief, Adeo looks at which model the terminal in front of you is running. If it is far pricier than the task needs (or far weaker), it says so.",

  // Qué se abre de un clic desde cada proyecto
  "Atajos en tus proyectos": "Shortcuts on your projects",

  // Leer en paz: la terminal se queda quieta mientras miras hacia arriba.
  "En pausa · 1 línea nueva": "Paused · 1 new line",
  "En pausa · {n} líneas nuevas": "Paused · {n} new lines",
  "En pausa mientras lees": "Paused while you read",
  "Volver al final y ver lo que ha llegado": "Jump to the end and see what came in",
  "Los botones que salen al pasar el ratón por un proyecto en la barra lateral. Elige los que uses de verdad: los demás siguen estando en el clic derecho, que los lista todos.":
    "The buttons that appear when you hover a project in the sidebar. Pick the ones you actually use: the rest stay in the right-click menu, which lists them all.",

  // La cuenta de OpenRouter, en el centro de cuentas
  "Una sola cuenta para modelos de muchos proveedores, pagando por lo que uses. Va bien para probar uno suelto sin darte de alta en su web.":
    "One account for models from many providers, paying for what you use. Handy for trying one out without signing up on its website.",
  Conectar: "Connect",
  "Comprobando…": "Checking…",
  "Olvidar la clave": "Forget the key",
  // El aparte de vibecoding (con Aider hasta el 2026-11-16, hoy con opencode),
  // que llegó sin sus traducciones (commit 4dbeed0). No es de esta sesión, pero
  // dejaba `pnpm i18n` en rojo para todos, y una comprobación que siempre falla
  // deja de mirarse.
  Vibecoding: "Vibecoding",
  "Abre una terminal de opencode con esta misma clave, contra el modelo que escribas.":
    "Opens an opencode terminal with this same key, against whatever model you type.",
  "Con el botón no hace falta pensar en esto. Si lo abres a mano: dile siempre el modelo (":
    "With the button you do not have to think about this. Opening it by hand: always tell it the model (",
  ") y pon la clave en ": ") and put the key in ",
  " en esa terminal, o cogerá otra clave que tengas puesta y ni tocará OpenRouter.":
    " in that terminal, or it will pick up some other key you have set and never touch OpenRouter.",
  "Eso no parece un modelo de OpenRouter (va así: organización/modelo)":
    "That does not look like an OpenRouter model (it goes: organisation/model)",
  "Abrir terminal": "Open terminal",
  "Instalar opencode primero": "Install opencode first",
  "Ver cómo se hace": "See how it works",
  "Te queda": "You have left",
  "Tope de la clave": "Key limit",
  "sin tope": "no limit",
  Hoy: "Today",
  "Esta semana": "This week",
  "Este mes": "This month",
  gratis: "free",
  "de pago": "paid",
  "Una sola clave y hablas con todos los modelos que tenga OpenRouter. Se guarda como tus otras claves y no vuelve a salir de ahí: aquí solo se piden los datos de consumo.":
    "One key and you can talk to every model OpenRouter carries. It is stored like your other keys and it never comes back out: this screen only asks for the usage figures.",

  // Todas tus sesiones en la Agenda, y el modelo local que las resume
  "Lo que tienes vivo ahora mismo, lo que te espera primero. El estado sale del disco y es exacto; la línea de debajo la escribe tu modelo local, solo para las que te esperan.":
    "What you have alive right now, whatever is waiting on you first. The state comes from disk and is exact; the line underneath is written by your local model, only for the ones waiting on you.",
  "Retomar esta sesión aquí": "Resume this session here",
  "mirando…": "reading…",
  "te pregunta": "is asking you",
  "espera tu OK": "waiting for your OK",
  "a medias": "half done",
  "sin saber": "unknown",
  "Tu modelo local": "Your local model",
  "En la Agenda, quién te espera sale del disco y es exacto: eso funciona siempre. Lo que no se puede saber sin leer es QUÉ te está preguntando cada sesión, y esa línea la escribe un modelo que corre en tu propio ordenador (Ollama), sin gastar cuota de nadie. Elige uno pequeño: es una frase, no un ensayo.":
    "In the Agenda, who is waiting on you comes from disk and is exact: that always works. What cannot be known without reading is WHAT each session is asking you, and that line is written by a model running on your own machine (Ollama), spending nobody's quota. Pick a small one: it is a sentence, not an essay.",
  "Mirando si Ollama está abierto…": "Checking whether Ollama is open…",
  "Ollama no responde en 127.0.0.1:11434. Ábrelo y vuelve a esta pantalla; hasta entonces la Agenda funciona igual, solo que sin esa línea.":
    "Ollama is not answering on 127.0.0.1:11434. Open it and come back to this screen; until then the Agenda works the same, just without that line.",
  Ninguno: "None",

  // El panel del proyecto, al pasar el ratón
  "Cambiar el nombre que se ve": "Change the shown name",
  "Cambiar su logo": "Change its logo",
  "Ponerle un logo": "Give it a logo",
  "Ver las archivadas": "Show the archived ones",
  "Quitar de Adeorq: sale de la barra, la carpeta no se toca":
    "Remove from Adeorq: it leaves the rail, the folder is not touched",
  "Borrar su carpeta del disco: se va a la papelera":
    "Delete its folder from disk: it goes to the bin",

  // Quitar un proyecto de la barra. Nada de esto toca el disco.
  "Quitar de Adeorq": "Remove from Adeorq",
  "no borra nada": "deletes nothing",
  Ocultos: "Hidden",
  "Devolverlo a la barra": "Put it back in the rail",
  "Sus carpetas siguen en el disco, intactas.":
    "Their folders are still on disk, untouched.",

  // Borrar la CARPETA de un proyecto. Se llamaba «tirar el proyecto», y por ese
  // nombre se fueron diecisiete carpetas de C:\proyectos el 31-jul-2026 sin que
  // nadie recordara haberlas borrado: aquí nada dice «proyecto» a secas.
  "Borrar la carpeta del disco…": "Delete the folder from disk…",
  "Borrar la carpeta del disco": "Delete the folder from disk",
  "Esto borra del disco la CARPETA de «{n}», con todo lo que tenga dentro. Va a la papelera, así que se recupera desde allí, pero deja de estar en su sitio y lo que la use dejará de encontrarla.":
    "This deletes “{n}”'s FOLDER from disk, with everything inside it. It goes to the bin, so you can get it back from there, but it stops being where it was and anything using it will no longer find it.",
  "Tiene 1 sesión de Claude. Su conversación NO se borra: vive en tu carpeta de Claude, no en esta. Pero se quedará apuntando a una carpeta que ya no está.":
    "It has 1 Claude session. Its conversation is NOT deleted: it lives in your Claude folder, not this one. But it will be left pointing at a folder that is gone.",
  "Tiene {n} sesiones de Claude. Sus conversaciones NO se borran: viven en tu carpeta de Claude, no en esta. Pero se quedarán apuntando a una carpeta que ya no está.":
    "It has {n} Claude sessions. Their conversations are NOT deleted: they live in your Claude folder, not this one. But they will be left pointing at a folder that is gone.",
  "Si lo que quieres es dejar de verlo en la barra, no hace falta borrar nada:":
    "If all you want is to stop seeing it in the rail, nothing needs deleting:",
  "Quitar de Adeorq, sin tocar la carpeta": "Remove from Adeorq, leaving the folder alone",
  "Escribe «{n}» para confirmar:": "Type “{n}” to confirm:",
  "Borrar la carpeta": "Delete the folder",

  // El modo chat: las mismas sesiones, leídas como conversación.
  "Nueva conversación": "New conversation",
  "Buscar conversaciones…": "Search conversations…",
  "Ninguna conversación con esas palabras.": "No conversation matches those words.",
  "Todavía no tienes sesiones. Empieza una con «Nueva conversación».":
    "No sessions yet. Start one with “New conversation”.",
  Limpio: "Clean",
  // El selector del cerebro. Cada uno con PARA QUÉ es, que es lo único que
  // ayuda a elegir; pasan por `t(c.para)`, así que el revisor no los ve.
  "lo elige el router según la tarea y tu semana":
    "the router picks it from the task and how much week you have left",
  "recados: renombrar, traducir, formatear": "errands: renaming, translating, formatting",
  "el día a día: escribir, refactorizar, probar":
    "the daily craft: writing, refactoring, testing",
  "juicio: seguridad, revisión, bugs difíciles":
    "judgement: security, review, hard bugs",
  "lo más caro que hay; solo si sabes por qué":
    "the most expensive there is; only if you know why",
  "{u} de {w} tokens usados": "{u} of {w} tokens used",
  "1 archivo sin guardar": "1 unsaved file",
  "{n} archivos sin guardar": "{n} unsaved files",
  "todo guardado": "all committed",
  "sin plan detectado": "no plan detected",
  // Lo que la referencia llama «Live Ask». Lo que dice de verdad es que lo que
  // escribas ahora entra en cuanto termine lo que está haciendo.
  "Se lo digo ahora: entra en cuanto termine lo de ahora":
    "Queued: it goes in as soon as the current one finishes",
  "Añade algo más: se lo paso a continuación…": "Add something else: it goes in next…",
  "No pude enviar tu mensaje a «{s}».": "I could not send your message to {s}.",
  "No pude pegar la imagen: {e}": "I could not paste the image: {e}",
  "No he podido abrir esa conversación, así que te devuelvo lo escrito.":
    "I could not open that conversation, so here is your text back.",
  "Esta conversación todavía no tiene nada escrito.":
    "Nothing has been written in this conversation yet.",
  "Escribe aquí. Enter envía, Mayús+Enter hace un párrafo.":
    "Type here. Enter sends, Shift+Enter starts a paragraph.",
  "Lo que pesa: {p}": "What it weighs: {p}",
  "Elige una conversación a la izquierda.": "Pick a conversation on the left.",
  "Son tus sesiones de siempre, las mismas de la Cabina: aquí se leen como una conversación en vez de como una consola, y lo que escribas va a la misma terminal.":
    "These are your usual sessions, the same ones as in the Cockpit: here they read as a conversation instead of a console, and whatever you type goes to that same terminal.",
  "sin título": "untitled",
  // «Hoy», «Esta semana» y «Este mes» ya están arriba, con los cajones de la
  // Agenda: los mismos cajones de tiempo, el mismo texto.
  Ayer: "Yesterday",
  "Más atrás": "Further back",

  // El cajón de las sesiones que no son de ningún proyecto
  Sueltas: "Loose ones",

  // El despliegue del Capataz, visto como un grupo
  "revisión": "review",
  "un despliegue": "a deployment",
  "Las teclas del lienzo, y puedes cambiarlas: pulsa el atajo de una acción y luego la combinación que quieras. Solo actúan con el lienzo delante y con el foco fuera de una terminal, así que nunca le quitan una tecla a lo que estés escribiendo. Los de abrir cosas van con Alt porque dentro de una terminal Ctrl+letra es del programa que corre ahí.":
    "The canvas keys, and you can change them: click an action's shortcut and then press whatever combination you want. They only fire with the canvas in front and the focus outside a terminal, so they never take a key away from what you are typing. The ones that open things use Alt because inside a terminal Ctrl+letter belongs to the program running there.",
  "pulsa la tecla…": "press the key…",
  "sin atajo": "no shortcut",
  "Dejarlo sin atajo": "Leave it with no shortcut",
  "Volver a los de fábrica": "Back to the factory ones",
  "Esc para dejarlo como estaba": "Esc to leave it as it was",
  "Abrir cosas": "Opening things",
  "Poner piezas": "Placing pieces",
  "Coger y soltar": "Picking and dropping",
  Dibujar: "Drawing",
  "Abrir un Claude": "Open a Claude",
  "Abrir una terminal": "Open a terminal",
  "Abrir un Antigravity": "Open an Antigravity",
  "Poner una nota": "Place a note",
  "Poner una ventana de localhost": "Place a localhost window",
  "Abrir la galería": "Open the gallery",
  "Soltar lo cogido": "Drop what is picked",
  "Borrar lo cogido": "Delete what is picked",
  "Herramienta: la mano": "Tool: the hand",
  "Herramienta: el marco": "Tool: the lasso",
  "Herramienta: el lápiz": "Tool: the pencil",
  "Herramienta: la flecha": "Tool: the arrow",
  "Herramienta: la línea": "Tool: the line",
  "Herramienta: el recuadro": "Tool: the box",
  "Herramienta: la elipse": "Tool: the ellipse",
  "Herramienta: el texto": "Tool: the text",
  "Herramienta: la goma": "Tool: the eraser",
  Deshacer: "Undo",
  Rehacer: "Redo",
  "Relleno: hueca, translúcida o maciza": "Fill: hollow, see-through or solid",
  "Dibujar a mano alzada": "Draw it freehand",
  "Traer al frente": "Bring to front",
  "Enviar al fondo": "Send to back",

  // Editar el dibujo: el estilo que faltaba y lo que se hace con lo cogido.
  "Línea: entera, a guiones o a puntos": "Line: solid, dashed or dotted",
  "Transparencia: opaco, medio o fantasma": "Transparency: solid, half or ghost",
  "Las puntas de la línea": "The ends of the line",
  "Sin punta": "No head",
  "Punta abierta": "Open head",
  "Punta maciza": "Solid head",
  "al final": "at the end",
  "al principio": "at the start",
  Duplicar: "Duplicate",
  "Clavar al tablero": "Pin to the board",
  "Agrupar o desagrupar": "Group or ungroup",
  "Alinear y repartir": "Align and spread",
  "A la izquierda": "To the left",
  "Centrados a lo ancho": "Centred across",
  "A la derecha": "To the right",
  Arriba: "Top",
  "Centrados a lo alto": "Centred down",
  Abajo: "Bottom",
  "Repartir a lo ancho": "Spread across",
  "Repartir a lo alto": "Spread down",
  "Dibujo guardado en {r}": "Drawing saved to {r}",
  "No hay nada dibujado que exportar": "There is nothing drawn to export",
  "Copiar lo cogido": "Copy what you picked",
  "Duplicar lo cogido": "Duplicate what you picked",
  "Copiar el estilo": "Copy the style",
  "Pegar el estilo": "Paste the style",
  "Exportar el dibujo": "Export the drawing",
  "Editar el dibujo": "Edit the drawing",
  "Exportar el dibujo a PNG": "Export the drawing to PNG",
  "Exportar el dibujo a SVG": "Export the drawing to SVG",

  // Retomar sesiones desde el asistente del ＋.
  "Tus conversaciones, las de esta semana y las de antes. Las que marques aparecen en la barra de la izquierda, listas para abrirlas cuando quieras.":
    "Your conversations, this week's and the older ones. Whatever you tick shows up in the left-hand rail, ready to open whenever you want.",
  "Buscar por título, proyecto o carpeta": "Search by title, project or folder",
  "Buscar otra vez": "Search again",
  "Vuelve a leer el historial de tus clientes, por si abriste algo desde que entraste aquí":
    "Reads your clients' history again, in case you opened something since you got here",
  "Leyendo tus sesiones…": "Reading your sessions…",
  "1 elegida de {total}": "1 of {total} picked",
  "{n} elegidas de {total}": "{n} of {total} picked",
  "{n} sesiones": "{n} sessions",
  Todas: "All",
  // La mini guía del Asistente: qué se le puede pedir, con ejemplos que se
  // pulsan. Las etiquetas pasan por t() a través de una variable, así que el
  // comprobador no las ve: van aquí a mano y hay que acordarse al tocarlas.
  "Repartir las {n} tareas": "Split up the {n} tasks",
  // El texto de dentro del cuadro del Asistente. Se quedó sin traducir hasta
  // que Munir abrió la app en inglés y vio media pantalla en español.
  'Pídeme el tablero: "ábreme las sesiones del panel de Orquio" o "en Layco: Antigravity al frontend y un Claude al backend para el formulario de pago"':
    'Ask me for the board: "open the sessions of the Orquio dashboard" or "in Layco: Antigravity on the frontend and a Claude on the backend for the payment form"',
  "Háblame normal. Puedo, por ejemplo:": "Talk to me normally. I can, for instance:",
  "Una línea es un encargo. Varias líneas, una terminal para cada una.":
    "One line is one errand. Several lines, one terminal each.",
  "Abrir lo que ya tienes": "Open what you already have",
  "ábreme las sesiones del panel de Orquio": "open the sessions of the Orquio dashboard",
  "Montar un equipo": "Put a team together",
  "en Layco: Antigravity al frontend y un Claude al backend":
    "in Layco: Antigravity on the frontend and a Claude on the backend",
  "Mandar una orden a todas": "Send one order to all of them",
  "diles a todas que hagan commit de lo que llevan":
    "tell them all to commit what they have so far",
  "Revisar cómo va algo": "Check how something is going",
  "mírame qué está haciendo el agente del login":
    "show me what the login agent is doing",
  "Repartir el día": "Split up the day",
  "arreglar el hover\nescribir los tests del router\nauditar el login":
    "fix the hover\nwrite the router tests\naudit the login",


  // Las etiquetas que perdieron su emoji al pasar a icono dibujado.
  "Cambiar el nombre que se ve…": "Change the name shown here…",
  Renombrar: "Rename",
  "Mover a grupo…": "Move to group…",
  "Sacarla de este proyecto": "Take it out of this project",
  // Ascender la carpeta de una suelta a proyecto de la barra. Vivía en una
  // pastilla dentro de la fila y se mudó al menú el 2026-08-09.
  "Hacer un proyecto de «{c}»": "Make “{c}” a project",
  "Borrar la sesión": "Delete the session",
  "Otra carpeta del disco…": "Another folder from disk…",
  "Suelta, sin proyecto": "Loose, no project",
  "Retomar las que ya tienes…": "Resume the ones you already have…",
  "Todas tus sesiones": "All your sessions",
  "Marcar las que no tengo": "Tick the ones I lack",
  "Quitar las marcas": "Clear the ticks",
  "ya la tienes": "already open here",
  "en un panel": "in a pane",
  "en la barra": "in the rail",
  "de esta semana": "from this week",
  "· {n} ya en Adeorq": "· {n} already in Adeorq",
  "· ya las tienes todas": "· you already have them all",
  "Ponerlas en la barra ({n})": "Put them in the rail ({n})",
  "Ponerla en la barra": "Put it in the rail",
  "Van a la barra de la izquierda, no se abre ninguna terminal. Las abres tú desde ahí, una a una.":
    "They go to the left-hand rail; no terminal is opened. You open them from there, one at a time.",
  "abierta ahora": "open right now",
  "Ninguna sesión con eso.": "No session matches that.",
  "Todavía no hay sesiones que retomar.": "No sessions to resume yet.",
  Rombo: "Diamond",
  "Herramienta: el rombo": "Tool: the diamond",
  "Recuperando tus terminales…": "Bringing your terminals back…",
  "Al abrir Adeorq vuelven las mismas terminales que tenías, en sus carpetas, y cada Claude retoma SU conversación. Con el ajuste automático, una terminal estrecha encoge la letra hasta que la línea vuelve a caber. Cada sesión es un programa aparte: unos 200 MB cada una.":
    "When Adeorq opens, the same terminals come back in their folders and each Claude resumes ITS OWN conversation. With auto-fit on, a narrow terminal shrinks the type until the line fits again. Each session is its own program: about 200 MB each.",

  // Accounts (META 6)
  Cuentas: "Accounts",
  "una sola cuenta": "one account only",
  "No he encontrado forma de moverle la carpeta de configuración, así que solo puede tener una cuenta.":
    "I found no way to move its config folder, so it can only have one account.",
  "No instalados": "Not installed",
  "No está en este equipo. El botón abre una terminal y lo descarga con":
    "Not on this machine. The button opens a terminal and downloads it with",
  "No te pide ninguna cuenta: solo lo deja instalado, y ya decidirás si lo usas.":
    "It asks for no account: it just leaves it installed, and using it is up to you later.",
  Descargar: "Download",
  "Ya está descargado. Cuando quieras usarlo, escribe aquí: {c}":
    "Downloaded. When you want to use it, type this here: {c}",
  "No está en este equipo y no tiene un comando de instalación de fiar, así que hay que bajarlo de su web:":
    "Not on this machine, and it has no install command worth trusting, so it has to come from its own site:",
  "Abrir su web": "Open its site",
  "Bajar opencode de su web": "Get opencode from its site",
  "No está en este equipo. Desde la Microsoft Store, Adeorq no instala programas de otros: bájalo de su web oficial.":
    "It is not on this computer. From the Microsoft Store, Adeorq does not install other people's programs: download it from its official site.",
  instalar: "install",
  "Cuando termine la instalación, vuelve aquí y dale a ↻: el que acabe de aparecer se coloca solo con los demás.":
    "When the install finishes, come back here and hit ↻: whatever just showed up joins the others on its own.",
  "Buscar otra vez qué hay instalado y releer los límites (no gasta cuota)":
    "Look again for what is installed and re-read the limits (spends no quota)",
  "Se crea una carpeta suya y se abre una terminal para que hagas el login. Tu cuenta de siempre no se toca.":
    "It gets a folder of its own and a terminal opens so you can log in. Your usual account is left alone.",
  "Las terminales nuevas usan esta": "New terminals use this one",
  "por defecto": "default",
  // El resumen de cabecera de Cuentas y el estado de cada tarjeta.
  "cuentas conectadas": "accounts connected",
  "el límite más apretado": "tightest limit",
  "todavía preguntando…": "still asking…",
  "la predeterminada": "the default one",
  conectada: "connected",
  "sin conectar": "not connected",
  "en una terminal aquí": "in a terminal here",
  "Terminal con esta": "Terminal with this one",
  "Usar por defecto": "Make it the default",
  Quitar: "Remove",
  "Añadir cuenta": "Add account",
  "Cómo la llamas (p. ej. Trabajo). Nunca tu correo.":
    "What you call it (e.g. Work). Never your email.",
  "Quitar cuenta": "Remove account",
  // Cuentas › En la web: las sesiones del navegador de los agentes (`CuentasWeb.tsx`).
  "En la web": "On the web",
  "Webs en vivo": "Live websites",
  Bloqueadas: "Blocked",
  "Bancos y pagos": "Banks and payments",
  "Nunca con un navegador automático: lo prohíbe LinkedIn y es tu regla.":
    "Never with an automated browser: LinkedIn forbids it, and it is your rule.",
  "Cobros y pagos: ningún agente entra ahí.": "Charges and payments: no agent goes in there.",
  "Tu dinero: nunca en el navegador de los agentes.": "Your money: never in the agents' browser.",
  "Con tu sesión de {w}": "Uses your {w} session",
  "con {c}": "as {c}",
  "hasta el {f}": "until {f}",
  Dentro: "Signed in",
  Fuera: "Signed out",
  "No se sabe": "Unknown",
  "Esta web no deja ver desde fuera si has entrado.": "This site does not show from outside whether you are signed in.",
  "{w} está abierta en una pestaña del navegador de los agentes. Entra allí.":
    "{w} is open in a tab of the agents' browser. Sign in there.",
  "con sesión abierta": "signed in",
  "de {n} webs": "of {n} websites",
  "bloqueada con sesión": "blocked site signed in",
  "bloqueadas con sesión": "blocked sites signed in",
  "quítala abajo": "remove it below",
  "quítalas abajo": "remove them below",
  Cerrado: "Closed",
  "el navegador de los agentes": "the agents' browser",
  "Añadir abre una pestaña en él": "Add opens a tab in it",
  "Añadir abre una ventana suya": "Add opens one of its windows",
  "Estás entrando en {w}.": "You are signing in to {w}.",
  "Cuando acabes, cierra esa ventana": "When you are done, close that window",
  ": mientras siga abierta, los agentes no pueden usar el navegador.":
    ": while it stays open, the agents cannot use the browser.",
  "Lo de las {h}: ahora no se puede leer.": "As of {h}: it cannot be read right now.",
  "Cualquier agente con este navegador puede tocar tu web en vivo.":
    "Any agent with this browser can change your live website.",
  "Quitar {w}": "Remove {w}",
  "El navegador de los agentes cierra tu sesión de {w}: ningún agente podrá entrar con ella. Para volver a usarla, la añades otra vez.":
    "The agents' browser signs you out of {w}: no agent will be able to use it. To use it again, add it back.",
  "Para borrarla, el navegador de los agentes se abre un momento.":
    "To remove it, the agents' browser opens for a moment.",
  "Varias cuentas tuyas, sin problema. Turnarte cuentas de otras personas para estirar los límites incumple los términos de Anthropic y lo que te juegas es el cierre de la cuenta.":
    "Several accounts of your own, no problem. Rotating other people's accounts to stretch limits breaks Anthropic's terms, and what you risk is losing the account.",

  // Streaming shield. The advice is per rule: masking happens before the pane
  // paints, so nothing reached the stream, and a Windows path is not a
  // credential you could rotate even if you wanted to.
  "Tapé algo que parece": "I masked something that looks like",
  "No ha llegado a verse: la tapé antes de pintarse. Lo que conviene mirar es de dónde salió, porque ahí sí sigue suelta.":
    "It never showed: I masked it before it painted. What is worth checking is where it came from, because it is still loose there.",
  "Tapado y listo. Eso no es una credencial, no hay nada que rotar.":
    "Masked, and that is that. It is not a credential, there is nothing to rotate.",
  "No ha llegado a verse. Estos caducan solos, así que casi nunca es urgente: mira si era el de servicio, que ese sí manda.":
    "It never showed. These expire on their own, so it is rarely urgent: check whether it was the service one, which does have power.",
  "No ha llegado a verse. Una clave privada en pantalla sí merece que compruebes qué la imprimió.":
    "It never showed. A private key on screen does deserve a look at whatever printed it.",
  "No ha llegado a verse: tapé el valor y dejé el nombre. Puede ser una clave de verdad o una variable que solo se llama así.":
    "It never showed: I masked the value and kept the name. It may be a real key, or just a variable named like one.",
  "Solo dejaba ver el nombre de tu cuenta en este equipo, y ya está tapado. Una carpeta no se rota: no hay nada que hacer.":
    "It only showed your account name on this computer, and it is masked now. A folder is not rotated: there is nothing to do.",
  "Solo dejaba ver el nombre de tu cuenta de Windows, y ya está tapado. Una carpeta no se rota: no hay nada que hacer.":
    "It only showed your Windows account name, and it is masked now. A folder cannot be rotated: nothing to do.",
  "clave de Anthropic": "an Anthropic key",
  "clave de OpenAI": "an OpenAI key",
  "token de GitHub": "a GitHub token",
  "clave de AWS": "an AWS key",
  "token de Slack": "a Slack token",
  "clave de Google": "a Google key",
  "token JWT": "a JWT token",
  "clave privada": "a private key",
  "cadena de conexión con contraseña": "a connection string with a password",
  "variable con secreto": "a variable holding a secret",
  correo: "an email address",
  "ruta con tu usuario": "a path with your username",
  Entendido: "Got it",
  "Pantalla tapada": "Screen covered",
  "Clic o Ctrl+Mayús+P para volver. Nadie ve lo que hay debajo.":
    "Click or Ctrl+Shift+P to go back. Nobody can see what is underneath.",
  "Modo emisión: tapa rutas, claves y datos personales (Ctrl+Mayús+E) · Alt para mirar · Ctrl+Mayús+P tapa la pantalla":
    "Streaming mode: masks paths, keys and personal data (Ctrl+Shift+E) · hold Alt to peek · Ctrl+Shift+P covers the screen",
  "Modo emisión ACTIVO: se tapan rutas, correos y claves en las terminales (Ctrl+Mayús+E) · Alt para mirar":
    "Streaming mode ON: paths, emails and keys are masked in the terminals (Ctrl+Shift+E) · hold Alt to peek",

  // Terminal type
  "Ajustar la letra al tamaño de cada terminal":
    "Fit the type to each terminal's size",
  "Tamaño máximo de la letra": "Maximum type size",
  sí: "yes",
  no: "no",
  "Con el ajuste automático, una terminal estrecha encoge la letra hasta que la línea vuelve a caber. Cada sesión es un programa aparte: unos 200 MB cada una.":
    "With auto-fit on, a narrow terminal shrinks the type until the line fits again. Each session is its own program: about 200 MB each.",

  // Canvas (META 5)
  Lienzo: "Canvas",
  Terminal: "Terminal",
  "El lienzo está vacío.": "The canvas is empty.",
  "Elige un proyecto arriba y suelta una terminal. Muévelas donde quieras, únelas con una flecha y escribe en la flecha qué debe pasarle el primero al segundo.":
    "Pick a project above and drop a terminal in. Move them around, join them with an arrow and write on the arrow what the first one should hand to the second.",
  "Arrastra de un borde a otro para encadenar: cuando el primero termina, su resultado pasa al siguiente.":
    "Drag from one edge to another to chain them: when the first finishes, its result goes to the next.",
  "Qué pasa por esta flecha": "What travels along this arrow",
  "Cuando el agente de origen termine su turno, Adeorq le entrega al de destino este encargo junto con su última respuesta.":
    "When the source agent finishes its turn, Adeorq hands the target this brief along with its last answer.",
  "Ej.: revisa este resultado y escribe los tests que falten":
    "e.g. review this result and write the missing tests",
  "Enviar solo, sin preguntarme": "Send on its own, without asking me",
  "Quitar la flecha": "Remove the arrow",
  Guardar: "Save",
  terminó: "finished",
  "Pasar el relevo": "Hand it over",
  "Escribirlo sin enviar": "Type it without sending",
  "No pude leer la respuesta del agente anterior: se manda solo tu encargo.":
    "I could not read the previous agent's answer: only your brief is sent.",

  // Las piezas del lienzo. Faltaban ENTERAS: con la app en inglés, el menú de
  // añadir salía en español de arriba abajo. Se vio en una captura de su
  // ventana, no en el código, que es donde estas cosas no se ven.
  Añadir: "Add",
  "Contar el tablero": "Describe the board",
  "Encima puedes dibujar, pegar una captura con Ctrl+V y guardarlo todo en un archivo para volver mañana.":
    "On top of it you can draw, paste a screenshot with Ctrl+V, and save the whole board to a file for tomorrow.",
  "Tu trabajo": "Your work",
  Cacharros: "Gadgets",
  Utilidades: "Tools",
  "nada sale de aquí": "nothing leaves this app",
  Pomodoro: "Pomodoro",
  Cronómetro: "Stopwatch",
  "Cuenta atrás": "Countdown",
  Calculadora: "Calculator",
  Minutos: "Minutes",
  "Se acabó el tiempo": "Time is up",
  "La cuenta atrás de 1 minuto ha llegado a cero.":
    "The 1 minute countdown has reached zero.",
  "La cuenta atrás de {n} minutos ha llegado a cero.":
    "The {n} minute countdown has reached zero.",
  "Se acabó la concentración": "Focus time is over",
  "Se acabó el descanso": "Break is over",
  "Descanso de {n} minutos.": "A {n} minute break.",
  "Otra vuelta de {n} minutos.": "Another {n} minute round.",

  "Mover y conectar": "Move and connect",
  Copiada: "Copied",
  "Copiar la captura con lo que le has pintado":
    "Copy the screenshot with everything you drew on it",

  // El tablero de cuadrilla
  puesto: "post",
  puestos: "posts",
  "te espera": "waiting for you",
  "te esperan": "waiting for you",
  "Se han dicho": "What they told each other",
  "Cerrar la terminal de esta cuadrilla": "Close this crew's terminal",
  "Cerrar las {n} terminales de esta cuadrilla": "Close this crew's {n} terminals",
  "¿Cerrar {n}?": "Close {n}?",
  "Apartar sus terminales (siguen trabajando)": "Set its terminals aside (they keep working)",
  Minimizadas: "Minimised",
  "Minimizar (sigue trabajando)": "Minimise (it keeps working)",
  "Traerla de vuelta al mosaico": "Bring it back to the mosaic",
  Apartadas: "Set aside",
  "Traer todas": "Bring them all back",
  "Minimizar todas": "Minimise all",
  "Apartar todas las terminales: siguen vivas en la tira de abajo":
    "Set every terminal aside: they stay alive in the strip below",
  "Cerrar todas": "Close all",
  "Cerrar las {n} terminales: mata a sus agentes":
    "Close all {n} terminals: kills their agents",
  "Cerrar todas las terminales": "Close every terminal",
  "Se cierran las {n} terminales de la Cabina y se mata a sus agentes. Las conversaciones NO se borran: siguen en la lista de la izquierda y se retoman cuando quieras.":
    "This closes the cockpit's {n} terminals and kills their agents. The conversations are NOT deleted: they stay in the list on the left and can be resumed whenever you want.",
  "1 está trabajando ahora mismo:": "1 of them is working right now:",
  "{n} están trabajando ahora mismo:": "{n} of them are working right now:",
  "… y {n} más": "… and {n} more",
  "Mejor apartarlas": "Set them aside instead",
  "Devolver al mosaico todo lo que está apartado":
    "Bring everything that is set aside back to the mosaic",
  "Está apartada con su grupo. Pulsa para traer el grupo entero.":
    "It is set aside with its group. Click to bring the whole group back.",
  "Traer de vuelta sus terminales": "Bring its terminals back",
  "{n} de {total} han terminado": "{n} of {total} have finished",
  trabajando: "working",
  "TE ESPERA": "WAITING FOR YOU",
  // El botón de las propuestas del copiloto, y lo que dice al pulsarlo.
  "Abrir {c} aquí": "Open {c} here",
  "Cambiar a {m}": "Switch to {m}",
  "Probarlo en el chat": "Try it in the chat",
  "Hacerlo ahora. La propuesta se va de la bandeja.":
    "Do it now. The proposal leaves the tray.",
  "Abriendo {c} en {p}.": "Opening {c} in {p}.",
  "Escrito en esa terminal. El Enter lo das tú.":
    "Written in that terminal. The Enter is yours to press.",
  "Esa sesión ya no está abierta, así que no hay dónde escribirlo.":
    "That session is no longer open, so there is nowhere to write it.",
  "Chat abierto en el lienzo con {m}.": "Chat opened on the canvas with {m}.",
  "te toca": "your turn",
  "en reposo": "idle",
  "no se sabe": "unknown",
  "Ir a esta terminal": "Go to this terminal",
  Plegar: "Collapse",
  Desplegar: "Expand",
  "Arrastra para ensanchar la lista": "Drag to widen the list",

  // Las utilidades por dentro. También estaban en duro: la comprobación de
  // idioma solo veía las que llevan tilde, y por eso parecían media docena.
  "Pega aquí el JSON": "Paste the JSON here",
  Ordenar: "Tidy up",
  Comprimir: "Compress",
  patrón: "pattern",
  "Texto donde buscar": "Text to search in",
  coincidencia: "match",
  coincidencias: "matches",
  Antes: "Before",
  Después: "After",
  "línea distinta": "line differs",
  "líneas distintas": "lines differ",
  Iguales: "Identical",
  Texto: "Text",
  "Texto del que sacar el hash": "Text to hash",
  largo: "length",
  signos: "symbols",
  Otras: "Others",
  Otros: "Others",
  "Clic para copiar. No salen de este equipo.":
    "Click to copy. They never leave this machine.",
  "Pega el texto": "Paste the text",
  caracteres: "characters",
  "sin espacios": "without spaces",
  palabras: "words",
  líneas: "lines",
  "tokens (aprox.)": "tokens (approx.)",

  // El panel de la derecha. Estaba escrito en duro, sin pasar por aquí: por
  // eso su título seguía en español con la app en inglés.
  "Ocultar panel": "Hide panel",
  // El Uso con su propia pestaña, una batería por cuenta (2026-10-17, «A1»).
  // Las ventanas llegan en una variable: el comprobador no las ve.
  Uso: "Usage",
  "{p} %": "{p}%",
  "las 5 horas": "the 5 hours",
  "la semana": "the week",
  "el mes": "the month",
  "Ninguna de tus cuentas dice cuánto lleva gastado.": "None of your accounts says how much it has used.",
  "Mirando tus cuentas…": "Checking your accounts…",
  "Sin datos de gasto": "No usage data",
  "no dice cuánto lleva": "does not say how much it has used",
  "sin sesión": "not signed in",
  "Sin skills en ~/.claude/skills": "No skills in ~/.claude/skills",
  "Qué pasa este día…": "What happens on this day…",

  // Los objetivos que quedaron sin tachar el día anterior. Nada se borra nunca,
  // pero la lista de hoy nace vacía y eso se lee como una pérdida.
  ayer: "yesterday",
  "Traer el que dejaste el {dia}": "Bring over the one you left on {dia}",
  "Traer los {n} que dejaste el {dia}": "Bring over the {n} you left on {dia}",

  // Las notas
  Nota: "Note",
  "se guarda sola": "saves itself",
  "Toca para escribir": "Tap to write",
  "Escribe. Para una tarea, empieza la línea con - [ ]":
    "Write. For a task, start the line with - [ ]",
  tarea: "task",
  "Doble clic para ponerle nombre": "Double-click to name it",
  "Cualquier otro color": "Any other colour",
  "Tu nota está escrita en esa terminal. El Enter lo das tú.":
    "Your note is typed into that terminal. The Enter is yours to press.",
  "Esta flecha sale de una nota. Al conectarla ya le escribió sus tareas al agente; púlsalo de nuevo cuando añadas más.":
    "This arrow comes from a note. Connecting it already typed its tasks to the agent; press again when you add more.",
  "Pasarle la nota otra vez": "Hand the note over again",
  notas: "notes",
  "un trabajo repartido": "a job shared out",

  // La galería
  Galería: "Gallery",
  "lo que has pegado": "what you have pasted",
  "Volver a mirar": "Look again",
  // El modelo con el que piensa el conserje (`Conserje.tsx`).
  "Adeo: {m}": "Adeo: {m}",
  "El modelo con el que piensa Adeo. El de las sesiones que abre lo elige el router.":
    "The model Adeo thinks with. The router picks the one for the sessions it opens.",
  "Rápido y barato; entiende peor un encargo enredado.": "Fast and cheap; reads a tangled request less well.",
  "El de siempre: entiende bien y no tarda.": "The usual one: understands well and is quick.",
  "Piensa más el reparto; tarda más y gasta más.": "Thinks the split through more; slower and costlier.",
  // Ajustes > Móvil (`AjustesMovil.tsx`).
  "Móvil": "Mobile",
  "Adeo en el móvil": "Adeo on your phone",
  "Habla con Adeo y con tus terminales desde el móvil, estés donde estés. Llega por Tailscale, una red privada entre tus aparatos: desde internet no se ve, y solo entran los móviles que emparejes aquí.":
    "Talk to Adeo and to your terminals from your phone, wherever you are. It travels over Tailscale, a private network between your devices: it cannot be seen from the internet, and only the phones you pair here get in.",
  // Las tres filas del estado.
  "Este PC": "This PC",
  "El puerto {p} lo tiene otro programa (¿otra Adeorq abierta?)": "Port {p} is taken by another program (another Adeorq open?)",
  "Despierto mientras esté encendido": "Awake while this is on",
  "Atendiendo al móvil": "Serving your phone",
  "La pantalla sí se apaga. Déjalo enchufado y con la tapa abierta: con batería se duerme a los pocos minutos.":
    "The screen still turns off. Leave it plugged in with the lid open: on battery it sleeps after a few minutes.",
  "Mirando Tailscale…": "Checking Tailscale…",
  "No está instalado en este PC": "Not installed on this PC",
  "Instálalo aquí y en tu móvil, entra con la misma cuenta en los dos y vuelve. Es gratis para uso personal.":
    "Install it here and on your phone, sign in with the same account on both, and come back. It is free for personal use.",
  "Descargar Tailscale": "Download Tailscale",
  "Instalado, pero sin sesión": "Installed, but signed out",
  "Ábrelo en este PC y entra con tu cuenta.": "Open it on this PC and sign in.",
  "Adeo está en tu red": "Adeo is on your network",
  "Falta llevar a Adeo a tu red": "Adeo is not on your network yet",
  "Solo hace falta una vez: se queda puesto aunque reinicies. La primera vez puede pedirte activar HTTPS en tu cuenta; si sale un enlace, ábrelo, actívalo y vuelve a pulsar.":
    "You only do it once: it stays set even after a restart. The first time it may ask you to enable HTTPS on your account; if a link shows up, open it, enable it and press again.",
  "Conectando…": "Connecting…",
  "Llevar a Adeo a Tailscale": "Bring Adeo to Tailscale",
  "Abrir el enlace de Tailscale": "Open the Tailscale link",
  "Tu móvil": "Your phone",
  "Cuando Tailscale esté listo en este PC": "Once Tailscale is ready on this PC",
  "No hay ningún móvil en tu red": "There is no phone on your network",
  "Instala Tailscale en el móvil y entra con la misma cuenta que aquí.": "Install Tailscale on your phone and sign in with the same account as here.",
  "{m}, conectado": "{m}, connected",
  "{m}, fuera de Tailscale (visto {c})": "{m}, off Tailscale (seen {c})",
  "{m}, fuera de Tailscale": "{m}, off Tailscale",
  "Abre Tailscale en el móvil y enciéndelo: sin eso la dirección no abre.":
    "Open Tailscale on your phone and turn it on: without that the address does not open.",
  // Emparejar y los emparejados.
  "Escanéalo con la cámara, o abre en el móvil:": "Scan it with the camera, or open on your phone:",
  "Cuando Tailscale esté listo, aquí sale la dirección que abrir en el móvil.":
    "Once Tailscale is ready, the address to open on your phone shows up here.",
  "Escribe este código en el móvil:": "Type this code on your phone:",
  "Pide un código y escríbelo en el móvil:": "Ask for a code and type it on your phone:",
  "Emparejados": "Paired",
  "con avisos": "with notifications",
  "Probar aviso": "Test notification",
  "En su mismo puerto de Tailscale hay otra cosa ({a}): comparte dirección con Adeo y podría leer la clave del móvil. Quítala de tailscale serve.":
    "Something else is on the same Tailscale port ({a}): it shares Adeo's address and could read the phone's key. Remove it from tailscale serve.",
  "El puerto {p} de Tailscale ya lo usa otra cosa ({a}), y no la piso. Quítala con «tailscale serve --https={p} off» y vuelve a pulsar.":
    "Tailscale port {p} is already used by something else ({a}), and I won't overwrite it. Remove it with “tailscale serve --https={p} off” and press again.",
  "Tailscale no deja a tu usuario ponerlo. Ejecuta una vez «sudo tailscale set --operator=$USER» y vuelve a pulsar.":
    "Tailscale won't let your user set it up. Run “sudo tailscale set --operator=$USER” once and press again.",
  "Vale {m}:{s}": "Valid for {m}:{s}",
  "Emparejar un móvil": "Pair a phone",
  "Ningún móvil ha pedido avisos todavía. En el móvil, abre Ajustes (abajo del menú) y toca «Avisarme en este aparato».":
    "No phone has asked for notifications yet. On the phone, open Settings (at the bottom of the menu) and tap “Notify me on this device”.",
  "Prueba de Adeorq": "Adeorq test",
  "Si lees esto, los avisos llegan a tu móvil.": "If you can read this, notifications reach your phone.",
  "Mandado a {n} móvil(es). Si no llega en un minuto, mira rastro.log.": "Sent to {n} phone(s). If it does not arrive within a minute, check rastro.log.",
  "visto {c}": "seen {c}",
  "se olvida a las {h}": "forgotten at {h}",
  "Mirando…": "Looking…",
  "Aquí aparecerán las capturas que pegues en el lienzo con Ctrl+V.":
    "Screenshots you paste on the canvas with Ctrl+V will show up here.",
  "Clic: al lienzo": "Click: onto the canvas",
  "A la papelera": "To the bin",
  "Ver más": "See more",
  "Abrir la sesión que la escribió": "Open the session that wrote it",
  "Esta nota la escribió una sesión; se abre esa conversación.": "A session wrote this note; this opens that conversation.",
  "Seguir el claro/oscuro del sistema": "Follow the system's light/dark",
  "A juego con tu foto": "To match your photo",
  "Carril": "Lane",
  "una franja que separa un espacio de trabajo": "a band that separates a work area",
  "Doble clic para renombrar; con el nombre de un proyecto, sus terminales nacen aquí": "Double-click to rename; named after a project, its terminals are born here",
  "Quitar el carril (las terminales se quedan)": "Remove the lane (the terminals stay)",
  Enjambre: "Swarm",
  "varias sesiones y un solo chat": "several sessions and a single chat",
  "Añadir sesión": "Add session",
  "Marca las sesiones que entran": "Pick the sessions that join",
  "No hay más sesiones de agente en el lienzo. Abre una, o arrastra aquí una terminal.":
    "No more agent sessions on the canvas. Open one, or drag a terminal here.",
  "Sesión sin nombre": "Unnamed session",
  "Ir a su terminal": "Go to its terminal",
  "Sacarla del enjambre: sigue viva, a su lado": "Take it out of the swarm: it stays alive, next to it",
  "Contexto gastado: {n} %": "Context used: {n}%",
  "Este CLI no cuenta si trabaja o ha acabado: solo se sabe si te pregunta algo":
    "This CLI doesn't report whether it is working or done: you only know when it asks you something",
  "{n} sin estado": "{n} with no status",
  "{n} cerrada": "{n} closed",
  "{n} cerradas": "{n} closed",
  "Doble clic para renombrar": "Double-click to rename",
  "Minimizar sus terminales: siguen trabajando": "Minimize its terminals: they keep working",
  "Enseñar sus terminales, a su lado": "Show its terminals, next to it",
  "Deshacer el enjambre (las terminales se quedan)": "Break up the swarm (the terminals stay)",
  "Otra vez para deshacerlo: el chat del grupo se borra, las terminales se quedan":
    "Once more to break it up: the group chat is deleted, the terminals stay",
  "¿Deshacer?": "Break up?",
  "¿Qué hago con sus terminales?": "What should I do with its terminals?",
  "Dejarlas a la vista": "Keep them in view",
  Minimizarlas: "Minimize them",
  "No juntarlas": "Don't join them",
  "Quita el enjambre; las terminales se quedan como estaban": "Removes the swarm; the terminals stay as they were",
  "Escribe abajo lo que hay que hacer. Adeo se lo pasa a la sesión que toque, reescrito para que lo entienda a la primera.":
    "Write below what needs doing. Adeo passes it to the right session, rewritten so it gets it the first time.",
  "Dile al enjambre qué hay que hacer: Adeo lo reparte": "Tell the swarm what needs doing: Adeo hands it out",
  "Adeo está repartiendo…": "Adeo is handing it out…",
  // Adeo es una IA y el botón de informar (política 11.16 de la Microsoft Store).
  "Adeo es una IA y puede equivocarse.": "Adeo is an AI and can make mistakes.",
  "Este modelo es una IA y puede equivocarse.": "This model is an AI and can make mistakes.",
  "Informar de un problema": "Report an issue",
  "Abre un formulario público en GitHub. No lleva tu conversación: pegas tú lo que quieras enseñar.":
    "Opens a public form on GitHub. It does not carry your conversation: you paste whatever you want to show.",
  // El correo, para quien no tiene cuenta de GitHub: solo en la línea de debajo de la caja.
  "por correo": "by email",
  "Informar de un problema por correo": "Report an issue by email",
  "Abre tu programa de correo con un mensaje ya escrito para {correo}. No lleva tu conversación: pegas tú lo que quieras enseñar.":
    "Opens your email program with a message already written to {correo}. It does not carry your conversation: you paste whatever you want to show.",
  "Este enjambre todavía no tiene sesiones: añade alguna y vuelve a mandarlo.":
    "This swarm has no sessions yet: add one and send it again.",
  "Ese enjambre ya tiene {n} terminales: no caben más.":
    "That swarm already has {n} terminals: no more fit.",
  "Juntadas en un enjambre. Su ✕ lo deshace y las terminales se quedan.":
    "Joined into a swarm. Its ✕ breaks it up and the terminals stay.",
  "Una consola no entra en un enjambre: solo se juntan sesiones de un agente.":
    "A plain console cannot join a swarm: only agent sessions are joined.",
  "Para juntarlas, aguanta la terminal encima hasta que la de debajo se encienda, y suelta.":
    "To join them, hold the terminal on top until the one underneath lights up, then let go.",
  "Ver entera": "Show all",
  Recoger: "Collapse",
  "Tu foto pide": "Your photo calls for",
  "No pude leer la foto": "Couldn't read the photo",
  "Con el sistema en oscuro": "With the system in dark",
  "Con el sistema en claro": "With the system in light",
  "Elegir un tema a mano en la lista de abajo lo desactiva.": "Picking a theme by hand in the list below turns this off.",
  "Primero el que te reclama": "Whoever needs you first",
  "Por antigüedad": "By age",
  "Ordenadas por quién te reclama. Pulsa para ordenar por antigüedad.": "Sorted by who needs you. Press to sort by age.",
  "Ordenadas por antigüedad. Pulsa para poner primero las que te reclaman.": "Sorted by age. Press to put the ones that need you first.",

  // Una nota al agente sobre una línea de su diff (Modo Espejo)
  "Clic para dejarle una nota al agente sobre esta línea": "Click to leave the agent a note about this line",
  "Qué le dices al agente sobre esta línea": "What do you tell the agent about this line",
  "nota enviada": "note sent",
  "En {archivo}, sobre la línea {n} que añadiste («{cita}»): {nota}": "In {archivo}, about line {n} that you added («{cita}»): {nota}",
  "En {archivo}, sobre la línea {n} que quitaste («{cita}»): {nota}": "In {archivo}, about line {n} that you removed («{cita}»): {nota}",
  "En {archivo}, sobre la línea {n} («{cita}»): {nota}": "In {archivo}, about line {n} («{cita}»): {nota}",

  // El editor de archivos vigila el disco
  "Alguien acaba de cambiar este archivo en el disco, y tú tienes cambios sin guardar.":
    "Someone has just changed this file on disk, and you have unsaved changes.",
  "Traído del disco: lo acaba de cambiar otro": "Reloaded from disk: someone else just changed it",

  // «Que me la explique mi agente» (Ajustes › Ayuda)
  "Que me la explique mi agente": "Have my agent explain it",
  "Abre una sesión de Claude con la guía delante: tú preguntas y él te enseña la app":
    "Opens a Claude session with the guide in front of it: you ask, it shows you the app",
  "guía": "guide",
  "Lee la guía de Adeorq, que está en {ruta}, y enséñame a usar la app. Antes de explicar nada, pregúntame qué quiero hacer con ella; luego explícame solo esa parte, paso a paso y llamando a cada botón por el nombre que tiene en la guía. No cambies ningún archivo.":
    "Read the Adeorq guide, which is at {ruta}, and teach me how to use the app. Before explaining anything, ask me what I want to do with it; then explain only that part, step by step, calling each button by the name it has in the guide. Do not change any file.",

  // La paleta de comandos (Ctrl+K)
  "Buscar terminales, pestañas, proyectos y acciones (Ctrl+K)": "Search terminals, tabs, projects and actions (Ctrl+K)",
  "Buscar terminales, pestañas, proyectos y acciones": "Search terminals, tabs, projects and actions",
  "Qué quieres hacer": "What do you want to do",
  "Buscar un comando": "Search for a command",
  "No encuentro eso.": "Nothing matches that.",
  // El segundo modo de la paleta: abrir un archivo por su nombre (Ctrl+P).
  "Abrir un archivo por su nombre": "Open a file by its name",
  "Qué archivo abro": "Which file should I open",
  "Buscar un archivo por su nombre": "Search for a file by its name",
  "No hay ningún archivo con ese nombre.": "No file with that name.",
  "↑↓ para moverte · Enter para ir · Esc para cerrar": "↑↓ to move · Enter to go · Esc to close",
  "Terminal abierta": "Open terminal",
  "Pestaña": "Tab",
  "Acción": "Action",
  "Nueva sesión de Claude": "New Claude session",
  "Dividir el panel a la derecha": "Split the pane to the right",
  "Dividir el panel hacia abajo": "Split the pane downwards",
  "Maximizar o restaurar el panel": "Maximise or restore the pane",
  "Volver a pintar las terminales": "Redraw the terminals",
  "Llamar a Adeo": "Call Adeo",
  "Dictarle a Adeo": "Dictate to Adeo",
  "Modo emisión: tapar rutas, claves y datos": "Streaming mode: hide paths, keys and personal data",
  "Tapar la pantalla entera": "Cover the whole screen",
  "Mayús": "Shift",

  // Las utilidades
  JSON: "JSON",
  "Expresión regular": "Regular expression",
  "Comparar textos": "Compare texts",
  Codificador: "Encoder",
  Hash: "Hash",
  Contraseñas: "Passwords",
  Identificadores: "Identifiers",
  Color: "Colour",
  "Contar texto": "Count text",

  // El dibujo
  Tipografía: "Typeface",
  "Dibujar con brillo": "Draw with glow",
  "De la app": "The app's",
  "De terminal": "Terminal",
  "Con remates": "Serif",
  "A mano": "Handwritten",
  "De titular": "Headline",
  Grosor: "Thickness",
  "Escribe y Enter · Mayús+Enter para otra línea":
    "Type and press Enter · Shift+Enter for another line",
  "Lo seleccionado": "What you picked",
  "Borrar lo seleccionado": "Delete what you picked",
  "Soltar la selección": "Drop the selection",
  "Volver a mover": "Back to moving",
  "Mantener la herramienta puesta para dibujar varias seguidas":
    "Keep the tool on to draw several in a row",
  "Borrar todo el dibujo": "Erase the whole drawing",

  // Las herramientas de la barra. Llegan a t() por variable (t(h.label)), así
  // que el revisor de idioma no las ve: se escriben aquí a mano.
  "Mover y seleccionar": "Move and select",
  "Rodear varias a la vez": "Lasso several at once",
  Lápiz: "Pencil",
  Flecha: "Arrow",
  Línea: "Line",
  Recuadro: "Box",
  Elipse: "Ellipse",
  "Borrar trazos": "Erase strokes",

  // Lo cogido, con la barra de abajo
  cogida: "picked",
  cogidas: "picked",
  Todo: "All",
  "Coger todo el lienzo": "Pick the whole canvas",
  "Quitar del lienzo todo lo cogido": "Remove everything picked from the canvas",
  "Dejar de tenerlo cogido": "Drop it",
  "¿Seguro?": "Sure?",
  "Se cierra 1 terminal. ¿Seguro?": "1 terminal will be closed. Sure?",
  "Se cierran {n} terminales. ¿Seguro?": "{n} terminals will be closed. Sure?",
  "Sí, borrar": "Yes, delete",

  // Los grupos de Ajustes. Pasan por variable (t(s.label)), así que el
  // comprobador no los ve: si faltan, el inglés los enseña en español.
  Aspecto: "Look",
  Atajos: "Shortcuts",
  "Modelo local": "Local model",
  Discord: "Discord",
  Adeorq: "Adeorq",

  // El diálogo de "la terminal te pregunta algo" (TerminalPane): el globo
  // (t(ask.hint)) y las dos opciones que Adeorq SINTETIZA cuando el CLI solo
  // dejó un "[y/N]" sin texto que leer (t(o.label) cuando o.propio). Las
  // demás opciones son la pantalla del propio CLI, tal cual, y no se tocan:
  // "las terminales siguen hablando lo que hable cada agente".
  "Antigravity te pide permiso para ejecutar una herramienta:":
    "Antigravity is asking permission to run a tool:",
  "Antigravity te pide confirmación para ejecutar el comando:":
    "Antigravity is asking to confirm running the command:",
  "Permitir (y)": "Allow (y)",
  "Denegar (n)": "Deny (n)",
  "Responder {n} en la terminal": "Answer {n} in the terminal",
  "Ocultar (o responde con 1, 2 o 3)": "Hide (or answer with 1, 2 or 3)",

  // Los avisos flotantes de una terminal (setNote), que llegan a t() por
  // variable (t(note)): mismo motivo que arriba, a mano.
  "Cambios descartados y rama en la sombra eliminada.":
    "Changes discarded and the shadow branch deleted.",
  "Ruta escrita en el prompt. Escribe al lado qué quieres que haga con ella.":
    "Path written into the prompt. Write next to it what you want done with it.",
  "Imagen puesta como ruta: el agente la lee de ahí. Escribe tu pregunta al lado y Enter.":
    "Image set as a path: the agent reads it from there. Write your question next to it and press Enter.",
  "Ruta escrita, pero este cliente no lee imágenes de una ruta: cópiala y pégala aquí con Ctrl+V.":
    "Path written, but this client doesn't read images from a path: copy it and paste it here with Ctrl+V.",

  // El estado de una idea en la Agenda (STATUS_LABEL), por t(STATUS_LABEL[...]).
  viva: "live",
  aparcada: "parked",
  hecha: "done",
  descartada: "discarded",

  // Los chips del vigía del router, en Ajustes (t(label) sobre un array local).
  "Solo diferencias gordas": "Only big differences",
  "Cualquier diferencia": "Any difference",

  // Las claves de API, en Cuentas
  "Claves de API": "API keys",
  "La otra forma de pagar lo que consume un CLI: por tokens en vez de con tu suscripción. Sirve para gastar menos plan en cosas pequeñas, o para seguir trabajando cuando el plan se agota.":
    "The other way to pay for what a CLI consumes: by tokens instead of out of your subscription. Useful to spend less plan on small things, or to keep working when the plan runs out.",
  "Se guarda en el Gestor de Credenciales de Windows, cifrada con tu sesión, y no vuelve a salir: al abrir una terminal la pone Rust justo antes de arrancar el proceso, así que no pasa por la pantalla ni aparece en una captura.":
    "Stored in the Windows Credential Manager, encrypted with your login, and it never comes back out: when a terminal opens, Rust puts it in right before starting the process, so it never goes through the screen or shows up in a screenshot.",
  "En Linux no hay Gestor de Credenciales: se guarda en un archivo tuyo con permisos 600. Eso la protege de otros usuarios del equipo, pero NO de otro programa tuyo. Sí es igual que en Windows lo otro: no vuelve a salir, la pone Rust justo antes de arrancar el proceso.":
    "Linux has no Credential Manager: it goes into a file of yours with 600 permissions. That protects it from other users of the machine, but NOT from another program of yours. The other half is the same as on Windows: it never comes back out, Rust puts it in right before starting the process.",
  "Pega aquí la clave": "Paste the key here",
  "Sacar una": "Get one",
  Olvidarla: "Forget it",
  "Cambiar la clave": "Change the key",
  "Pegar una clave": "Paste a key",
  "Abre con la clave (por tokens)": "Opens on the key (by tokens)",
  "Abre con tu suscripción": "Opens on your subscription",
  "Sin clave. Con una, este CLI puede abrirse facturando por tokens en vez de gastar tu plan.":
    "No key. With one, this CLI can open billing by tokens instead of spending your plan.",
  "Nace con": "Born with",
  "Solo lo gastado por los chats de Adeorq. Lo que gaste un CLI con tu clave lo cuenta su proveedor, no esto.":
    "Only what Adeorq's own chats have spent. What a CLI spends on your key is counted by its provider, not here.",
  hoy: "today",
  "en total": "in total",

  // El chat por API, en el lienzo
  "Chat con un modelo": "Chat with a model",
  "por tu clave, sin gastar suscripción": "on your key, no subscription spent",
  "Cambiar de modelo": "Change model",
  "Buscar modelo…": "Search a model…",
  "Pidiendo el catálogo…": "Asking for the catalogue…",
  "por millón": "per million",
  // «gratis» ya estaba más arriba: lo comparte con la pantalla de cuentas.
  "Lo que llevas gastado en esta conversación": "What this conversation has cost so far",
  "Quitar el chat del lienzo": "Take the chat off the canvas",
  "Pregunta lo que sea. Esto no es un agente: no ve tus archivos ni toca nada.":
    "Ask anything. This is not an agent: it cannot see your files or touch anything.",
  "Escribe… (Enter envía, Mayús+Enter salta de línea)":
    "Type… (Enter sends, Shift+Enter adds a line)",
  Enviar: "Send",
  "…": "…",

  // El tablero del trabajo, en el lienzo
  "Tablero del trabajo": "The work board",
  "quién trabaja y quién te espera": "who is working and who is waiting on you",
  "Trabajo de los agentes": "What the agents are doing",
  "Quitar el tablero del lienzo": "Take the board off the canvas",
  "Qué hay que hacer…": "What needs doing…",
  "Quitar esta tarjeta": "Remove this card",
  "Arrastra una a Trabajando y se abre con ese encargo. Marca varias para repartirlas entre agentes que no se pisen.":
    "Drag one to Working and it opens with that brief. Tick several to split them across agents that will not step on each other.",
  "Repartir las {n} juntas": "Split the {n} together",
  "Marcarla para repartirla con otras": "Tick it to split it along with others",
  // «Ir a esta terminal» y «no se sabe» ya estaban más arriba: los comparte con
  // el tablero de la cuadrilla, que dice lo mismo con las mismas palabras.
  "Está en la cabina, no en el lienzo: cambia de vista para verla":
    "It is in the cockpit, not on the canvas: switch views to see it",
  "Elige antes un proyecto arriba: la terminal tiene que nacer en algún sitio.":
    "Pick a project above first: the terminal has to be born somewhere.",
  "Nadie trabajando.": "Nobody working.",
  "Nadie te espera.": "Nobody waiting on you.",
  "Nada terminado.": "Nothing finished.",
  ayudante: "helper",
  ayudantes: "helpers",
  agente: "agent",
  agentes: "agents",
  // Los nombres de las columnas y de los estados (lib/estados.ts). Pasan por
  // variable, así que el comprobador no los ve: si faltan, la app en inglés los
  // enseña en español sin avisar de nada.
  "Por hacer": "To do",
  Trabajando: "Working",
  "Te espera": "Waiting on you",
  Hecho: "Done",

  // La ventana de localhost
  "Ventana de localhost": "A localhost window",
  "ventanas de localhost": "localhost windows",
  "ver la web mientras se hace": "watch the site while it is being built",
  Recargar: "Reload",
  Adelante: "Forward",
  ahora: "now",
  // La voz del Asistente.
  Voz: "Voice",
  "Adeo habla con la voz {voz} (Grok, con tu clave de OpenRouter). Clic para callarlo; clic derecho para cambiar de voz.":
    "Adeo speaks with the {voz} voice (Grok, via your OpenRouter key). Click to mute it; right-click to change the voice.",
  "Que Adeo diga sus respuestas en alto (Grok TTS por OpenRouter, con tu clave de Cuentas › OpenRouter).":
    "Have Adeo say its answers out loud (Grok TTS via OpenRouter, with your key from Accounts › OpenRouter).",
  "Nueva pestaña": "New tab",
  "Abrir otra pestaña": "Open another tab",
  "Abrirla en tu navegador de verdad": "Open it in your real browser",
  "Escribe arriba un puerto o una dirección, o toca uno de los de abajo.":
    "Type a port or an address above, or tap one of the ones below.",
  "Clic para usar la página": "Click to use the page",
  "Soltar la página (para poder mover la pieza)": "Let the page go (so the piece can be moved)",
  "Editar con froede": "Edit with froede",
  "Arranca froede en la carpeta del proyecto y abre esta página en tu navegador, que es donde vive su extensión. Aquí dentro no puede editar.":
    "Starts froede in the project folder and opens this page in your browser, which is where its extension lives. It cannot edit in here.",
  "Elige arriba de qué proyecto es esa página: froede escribe en su carpeta.":
    "Pick above which project that page belongs to: froede writes into its folder.",
  "froede arrancando en {p}. Copia de esa terminal el puerto y el token, pégalos en el botón de froede del navegador y dale a Edit.":
    "froede starting in {p}. Copy the port and the token from that terminal, paste them into froede's button in the browser and hit Edit.",

  // El resto del lienzo, que también estaba a medias
  "Guardar el lienzo…": "Save the canvas…",
  "Abrir un lienzo…": "Open a canvas…",
  "a un .json": "to a .json",
  "Guardar este tablero en un archivo o abrir otro":
    "Save this board to a file, or open another",
  "Cómo va el lienzo": "How the canvas works",
  "Cada terminal se estira por sus bordes y esquinas, y el botón de ampliar de su cabecera la pone a lo grande y la devuelve.":
    "Each terminal stretches by its edges and corners, and the enlarge button in its header makes it big and brings it back.",
  "Un carril (Añadir > Carril) separa un espacio de trabajo; con el nombre de un proyecto, sus terminales nacen dentro.":
    "A lane (Add > Lane) separates a work area; named after a project, its terminals are born inside.",
  "El tablero se guarda solo; «Lienzo» lo exporta a un archivo o abre otro.":
    "The board saves itself; “Canvas” exports it to a file or opens another.",
  "Cerrada «{n}»": "Closed “{n}”",
  "{k} tokens de contexto: mejor una terminal nueva que compactar.":
    "{k} tokens of context: a new terminal beats compacting now.",
  "{k} tokens de contexto: buen momento para compactar, cada mensaje lo vuelve a pagar entero.":
    "{k} tokens of context: a good moment to compact, every message pays for all of it again.",
  "{k} tokens de contexto: compacta ya, cada mensaje lo vuelve a pagar entero.":
    "{k} tokens of context: compact now, every message pays for all of it again.",
  "{k} tokens de contexto: al acabar este turno lo compacto yo.":
    "{k} tokens of context: I will compact it when this turn ends.",
  "{k} tokens de contexto: al acabar este turno lo compacto yo (mejor aún, una terminal nueva).":
    "{k} tokens of context: I will compact it when this turn ends (better still, a new terminal).",
  "Acabó una tarea grande y vas por {k} tokens: buen punto para compactar.":
    "A big task just ended and you are at {k} tokens: a good point to compact.",
  "Compacto en cuanto acabe este turno.": "I will compact as soon as this turn ends.",
  "Escribiendo el traspaso (/fin); en cuanto acabe, sigo yo.":
    "Writing the handoff (/fin); as soon as it ends, I take it from there.",
  "Primero el traspaso (BUZON.md y docs vivos), después /compact. Con el agente trabajando, espera a que acabe su turno.":
    "First the handoff (BUZON.md and living docs), then /compact. With the agent working, it waits for its turn to end.",
  "Nada solo hasta el aviso siguiente": "Nothing on its own until the next warning",
  "Compactar ya": "Compact now",
  "A los 450.000 tokens de contexto, en Claude Code": "At 450,000 tokens of context, in Claude Code",
  "Avisar y esperar al botón": "Warn and wait for the button",
  "Compactar solo, sin commits": "Compact on its own, without commits",
  "Compactar solo, con el /fin entero": "Compact on its own, with the full /fin",
  "Sugerir compactar al acabar una tarea grande, desde los 200.000 tokens": "Suggest compacting after a big task, from 200,000 tokens",
  "Una terminal parada casi una hora, desde los 100.000 tokens": "A terminal idle for almost an hour, from 100,000 tokens",
  "Avisar antes de que salga más cara": "Tell me before it gets more expensive",
  "Compactarla sola, sin /fin": "Compact it on its own, without /fin",
  "Modo ahorro: los recados que abre un agente, a Haiku o a un modelo gratis; lo demás, a Sonnet":
    "Saving mode: errands opened by an agent go to Haiku or a free model; everything else, to Sonnet",
  "Solo con un plan Pro": "Only on a Pro plan",
  "Escríbele o compáctala antes de las {hora}: después, volver paga otra vez {k} tokens.":
    "Write to it or compact it before {hora}: after that, going back pays for its {k} tokens all over again.",
  "va a salir más cara": "about to cost more",
  Nada: "Nothing",
  "Contarle a la terminal que abrió otras cuándo acaban, se bloquean o preguntan":
    "Tell the terminal that opened others when they finish, get blocked or ask",
  Compactar: "Compact",
  "Nueva con traspaso": "New with handoff",
  "Primero el /fin; al acabar, una terminal nueva aquí mismo que empieza con su bloque «Retomar», y esta se archiva al cerrarla":
    "First /fin; when it ends, a new terminal right here that starts with its “Retomar” block, and this one is archived once closed",
  "{k} tokens y ya compactada {n} veces: mejor seguir en una terminal nueva que compactar otra vez.":
    "{k} tokens and already compacted {n} times: better to carry on in a new terminal than to compact again.",
  "Sigue en la terminal nueva. Esta deja su rastro y se archiva al cerrarla.":
    "It carries on in the new terminal. This one leaves its trace and is archived once closed.",
  "Cerrar esta": "Close this one",
  "Esta sesión ya pesa demasiado: deja al día el traspaso, el BUZON.md del proyecto y sus docs vivos, con lo hecho (rutas exactas), lo pendiente y las trampas de hoy. Sin commits. Cuando acabes, abro una terminal nueva que sigue desde ahí.":
    "This session weighs too much now: bring the handoff up to date, the project's BUZON.md and its living docs, with what was done (exact paths), what is pending and today's traps. No commits. When you finish, I open a new terminal that carries on from there.",
  "Retomas el trabajo de la sesión anterior, que se quedó sin contexto: lee el BUZON.md del proyecto y sus docs vivos, y sigue desde lo pendiente.":
    "You pick up the previous session's work, which ran out of context: read the project's BUZON.md and its living docs, and carry on from what is pending.",
  "Conserva el estado real del repo, lo hecho con sus rutas exactas, lo pendiente y las trampas de hoy; lo demás, resumido.":
    "Keep the real state of the repo, what was done with its exact paths, what is pending and today's traps; summarise the rest.",
  "Ya estás compactada. Sigue con lo pendiente del resumen, sin repetir lo hecho; lo que solo puede decidir Munir, déjalo dicho y espera.":
    "You are compacted now. Carry on with what is pending in the summary, without redoing what is done; anything only Munir can decide, say it and wait.",
  "Ya estás compactada: sigue con «Lo siguiente» sin esperar; lo que solo puede decidir Munir, déjalo dicho y espera.":
    "You are compacted now: carry on with “Lo siguiente” without waiting; anything only Munir can decide, say it and wait.",
  "Antes de compactar, deja al día el traspaso: el BUZON.md del proyecto y sus docs vivos, con lo hecho (rutas exactas), lo pendiente y las trampas de hoy. Sin commits. Cuando acabes, te compacto yo.":
    "Before compacting, bring the handoff up to date: the project's BUZON.md and its living docs, with what was done (exact paths), what is pending and today's traps. No commits. When you finish, I will compact you.",
  "Encajar todo en la pantalla": "Fit everything on screen",
  "Abrir este lienzo": "Open this canvas",
  "Ese archivo no es un lienzo de Adeorq.": "That file is not an Adeorq canvas.",
  "Se suma a lo que ya tienes en el lienzo, no lo reemplaza. Las terminales guardadas son sesiones NUEVAS en la misma carpeta: lo que hablaste con ellas no vuelve.":
    "It adds to what you already have on the canvas, it does not replace it. Saved terminals come back as NEW sessions in the same folder: what you talked about with them does not come back.",
  "Solo el dibujo y las piezas": "Only the drawing and the pieces",
  "Todo, abre las terminales": "Everything, open the terminals",
  "Lienzo guardado en {r}": "Canvas saved to {r}",
  "«{n}» te preguntó algo antes de terminar": "“{n}” asked you something before finishing",
  "«{a}» → «{b}» se pasó el relevo {n} veces seguidas: la he puesto a mano":
    "“{a}” → “{b}” handed over {n} times in a row: switched to manual",
  "Ojo: esta flecha cierra un círculo. En automático giraría sin parar.":
    "Careful: this arrow closes a loop. On automatic it would go round forever.",
  "Un agente ha pedido una flecha que cierra un círculo.":
    "An agent asked for an arrow that closes a loop.",
  "Lienzo importado sin abrir terminales.": "Canvas imported without opening terminals.",
  "Lienzo importado: 1 terminal abriéndose.": "Canvas imported: 1 terminal opening.",
  "Lienzo importado: {n} terminales abriéndose.": "Canvas imported: {n} terminals opening.",
  terminales: "terminals",
  cacharros: "gadgets",
  capturas: "screenshots",
  "trazos de dibujo": "drawing strokes",
  "Elige proyecto": "Pick a project",
  "Buscar proyecto": "Search for a project",
  "Nada con ese nombre.": "Nothing by that name.",
  "En qué proyecto se abre lo que sueltes aquí":
    "Which project anything you drop here opens in",
  "Notas, carriles, enjambres, la galería, el tablero, chats y herramientas":
    "Notes, lanes, swarms, the gallery, the board, chats and tools",
  "Contarle a la terminal enfocada qué más hay en el lienzo y qué flechas salen de dónde":
    "Tell the focused terminal what else is on the canvas and which arrows go where",
  "Enfoca una terminal del lienzo para poder contarle el tablero":
    "Focus a terminal on the canvas to describe the board to it",
  "Tablero escrito en esa terminal. El Enter lo das tú.":
    "Board typed into that terminal. The Enter is yours to press.",
  "Captura entregada. Dale al Enter en esa terminal.":
    "Screenshot handed over. Press Enter in that terminal.",
  "Ctrl+V pega una captura. Ctrl+A coge todo el lienzo y Supr se lo lleva. Esc suelta.":
    "Ctrl+V pastes a screenshot. Ctrl+A picks the whole canvas and Del takes it away. Esc drops.",
  Soltar: "Drop",
  Listo: "Done",

  // La captura pegada en el lienzo
  Captura: "Screenshot",
  "Mandar a…": "Send to…",
  "Qué quieres que mire (opcional)": "What you want it to look at (optional)",
  "Deshacer lo último": "Undo the last one",
  "Guardar el PNG con las anotaciones y darle la ruta a un agente":
    "Save the PNG with your marks and hand an agent its path",
  "Abre una terminal en el lienzo para poder mandársela":
    "Open a terminal on the canvas to be able to send it there",

  // Los cacharros
  Concentración: "Focus",
  Descanso: "Break",
  Empezar: "Start",
  Parar: "Stop",
  "Poner a cero": "Reset",
  "Volver a empezar": "Start over",
  "Marcar una vuelta": "Mark a lap",
  vuelta: "lap",
  vueltas: "laps",

  // La lista de sesiones
  Borrar: "Delete",
  "Borrar la sesión: va a la papelera":
    "Delete the session: it goes to the bin",
  "Esta sesión está abierta ahora mismo.": "This session is open right now.",
  "Ponerle un logo…": "Give it a logo…",
  "Cambiar su logo…": "Change its logo…",
  "Quitar el logo que le puse": "Remove the logo I gave it",
  "Volver a buscar logos en las carpetas": "Look for logos in the folders again",

  // Discord
  "Tu actividad de Discord": "Your Discord activity",
  "Mostrar Adeorq en mi Discord": "Show Adeorq on my Discord",
  "Que en tu perfil de Discord se vea que estás en Adeorq, como cuando alguien juega a algo. Habla con el Discord que ya tienes abierto en este equipo: no hay cuenta, ni servidor, ni contraseña de por medio.":
    "So your Discord profile shows you are in Adeorq, the way it shows someone playing a game. It talks to the Discord already running on this machine: no account, no server, no password involved.",
  "Decir en qué proyecto estoy": "Say which project I am in",
  "Apagado, pone «Programando con agentes» y cuántas terminales tienes abiertas, y nada más. Encendido, dice el nombre del proyecto que estás mirando: no lo dejes puesto con proyectos que aún no has publicado. En modo emisión vuelve solo a lo genérico, mande lo que mande este interruptor.":
    "Off, it says \"Coding with agents\" and how many terminals you have open, and nothing else. On, it names the project you are looking at: do not leave it on with projects you have not published yet. In streaming mode it falls back to the generic line on its own, whatever this switch says.",
  "No tienes que registrar nada: Adeorq ya es una aplicación de Discord, y es la suya la que sale con su nombre y su logo. El identificador de abajo solo se toca si quieres publicar la tuya propia, con otro nombre; vacío, vuelve a la de Adeorq.":
    "You do not have to register anything: Adeorq is already a Discord application, and it is the one that shows up with its name and logo. The ID below is only for publishing your own, under another name; leave it empty and it goes back to Adeorq's.",
  "Publicar con otra aplicación (avanzado)": "Publish with another application (advanced)",
  "Identificador de la aplicación": "Application ID",
  "Volver a la de Adeorq": "Back to Adeorq's",
  "Abrir el portal de Discord": "Open the Discord portal",
  "Con una aplicación propia, sube el logo en Rich Presence › Art Assets con el nombre exacto «adeorq» o saldrá sin imagen.":
    "With your own application, upload the logo under Rich Presence › Art Assets with the exact name \"adeorq\" or it will show up with no image.",
  "Publicado en tu Discord.": "Published to your Discord.",
  "Con las dos cosas puestas, enciendes el ordenador y tu taller ya está montado. El arranque automático es una entrada normal del sistema, y también puedes quitarla desde allí (en Windows, el Administrador de tareas, pestaña Inicio). Y siempre apunta a la Adeorq instalada, nunca a la de desarrollo.":
    "With both switched on, you turn the computer on and your workshop is already set up. Auto-start is a normal system entry, and you can also remove it from there (on Windows, Task Manager, Startup tab). And it always points at the installed Adeorq, never at the development one.",

  // El Capataz
  "Ya no procede: los paneles han cambiado desde que se hizo el plan.":
    "Not valid any more: the panes have changed since the plan was made.",

  // Sueltas que se habían quedado en español dentro del JSX. («Quitar» ya
  // estaba arriba en el diccionario, así que aquí solo van las que faltaban.)
  "Ver los de la izquierda": "See the ones on the left",
  "Ver los de la derecha": "See the ones on the right",
  "Abrir esta terminal aislada en Modo Espejo": "Open this terminal isolated, in Shadow Mode",
  "«{n}» se va a la papelera. Desaparece de Adeorq y también de {p}, así que ya no podrás retomarla. Si te arrepientes, está en la papelera.":
    "“{n}” goes to the bin. It disappears from Adeorq and from {p} too, so you will not be able to resume it. If you change your mind, it is in the bin.",

  // Reanimar: el vigía del cuelgue. Las cadenas están en TerminalPane.tsx, que
  // otra sesión tiene abierto (ver BUZON.md); esto no lo toca, solo les da su
  // traducción, que es lo que faltaba para que la app en inglés no las enseñe
  // en español.
  // La papelera del encabezado de una terminal, que desde la 0.9.69 pregunta
  // con el mismo diálogo que la de la barra en vez de armarse con dos clics.
  "Se cierra esta terminal y su conversación deja de estar en disco.":
    "This terminal closes and its conversation stops being on disk.",
  "Borrar la sesión (va a la papelera)": "Delete the session (it goes to the bin)",
  Reanimar: "Revive",
  "Empezar limpia": "Start fresh",
  "⚡ Reanimar (si se ha quedado colgada)": "⚡ Revive (if it has wedged)",
  "⚡ Reanimar EN LIMPIO (esta sesión pesa demasiado para recuperarla)":
    "⚡ Revive FRESH (this session is too heavy to recover)",
  "Adeorq ha perdido la salida de esta terminal: el agente sigue vivo, pero se bloqueará en cuanto escriba y ya no verás nada de lo que haga. Es un fallo nuestro y queda anotado en el rastro. El botón lo mata y vuelve a abrirla.":
    "Adeorq has lost this terminal's output: the agent is still alive, but it will block the moment it writes and you will not see anything it does. This one is our bug and it is recorded in the trace. The button kills it and opens the terminal again.",
  "Este agente lleva 3 minutos sin dar señales: está colgado, y esta sesión pesa demasiado para recuperarla — revivirla la volvería a colgar. El botón abre una terminal limpia en su lugar.":
    "This agent has been silent for 3 minutes: it is wedged, and this session is too heavy to recover, so reviving it would wedge it again. The button opens a fresh terminal instead.",
  "Este agente lleva 3 minutos sin dar señales en mitad de un turno: está colgado (fallo del CLI de Claude, no tuyo). Reanimar lo mata y retoma esta misma conversación sin perder nada.":
    "This agent has been silent for 3 minutes mid-turn: it is wedged (a bug in Claude's CLI, not yours). Reviving kills it and resumes this very conversation without losing anything.",

  // La transparencia de las terminales.
  "Terminales transparentes": "See-through terminals",
  "Cuánto se ve a través de las terminales": "How much shows through the terminals",
  "Sube esto para que la foto, o el escritorio, se vean a través del texto de las terminales. Al 100% la terminal es un cristal.":
    "Turn this up to see the photo, or the desktop, behind the terminal text. At 100% the terminal is glass.",
  "Los archivos abiertos en el mosaico van a juego: este mando también los gradúa.":
    "Open files in the mosaic match: this control grades them too.",
  "Ojo: «cuánto se ve», aquí arriba, manda sobre esto. Si está bajo, la foto llega apagada a todas partes y subir este mando no la trae de vuelta.":
    "Note: “how much shows”, above, overrides this. If it is low the photo arrives dimmed everywhere, and turning this up will not bring it back.",
  "Volver al automático": "Back to automatic",
  auto: "auto",

  // El encuadre del fondo: qué trozo de la foto se ve.
  Rellenar: "Fill",
  Entera: "Whole",
  Centrar: "Centre",
  "Como estaba": "As it was",
  Acercar: "Zoom in",
  Alejar: "Zoom out",
  "Arrastra para mover la foto. La rueda acerca y aleja.":
    "Drag to move the photo. The wheel zooms in and out.",
  "Así se va a ver. Arrastra la foto y usa la rueda para acercarla.":
    "This is how it will look. Drag the photo and use the wheel to zoom in.",

  // La bienvenida de la primera vez.
  "Bienvenido a Adeorq": "Welcome to Adeorq",
  "Un panel para trabajar con agentes de IA por terminales de verdad, con tus proyectos a un clic. Cinco preguntas y entras.":
    "A cockpit for working with AI agents through real terminals, with your projects one click away. Five questions and you are in.",
  "¿Cómo te llamas?": "What is your name?",
  "Tu nombre": "Your name",
  "Dónde viven tus proyectos": "Where your projects live",
  "Si tienes tus repositorios juntos en una carpeta, señálala y cada subcarpeta suya será un proyecto del panel. Si no los tienes así, entra sin carpeta y añade luego los que quieras, estén donde estén.":
    "If your repositories all sit inside one folder, point at it and every subfolder becomes a project here. If they do not, come in with no folder and add the ones you want later, wherever they are.",
  "Entras a una barra vacía y cada terminal que abras vive suelta, con su carpeta a la vista. Cuando una te importe, un botón la convierte en proyecto del panel.":
    "You come in to an empty sidebar and every terminal you open lives loose, showing its folder. When one starts to matter, a button turns it into a project.",
  "No los tengo en una sola carpeta": "They are not all in one folder",
  "sin carpeta de proyectos": "no projects folder",
  "sueltos, los vas añadiendo tú": "loose, you add them yourself",
  "Elegir una carpeta": "Choose a folder",
  "Elegir carpeta": "Choose folder",
  "Veo 1 proyecto ahí dentro.": "I can see 1 project in there.",
  "Veo {n} proyectos ahí dentro.": "I can see {n} projects in there.",
  "Sin proyectos todavía. Puedes crear el primero desde el Panel, o elegir otra carpeta.":
    "No projects yet. You can create the first one from the Dashboard, or pick another folder.",
  "Tus agentes": "Your agents",
  "Estos son los que he encontrado instalados en tu ordenador. Marca los que uses: Adeo no te mandará a uno que no usas.":
    "These are the ones I found installed on your computer. Tick the ones you use: Adeo will not send you to one you do not.",
  instalado: "installed",
  "no está": "not here",
  "Recoger las sesiones que ya tienes": "Pick up the sessions you already have",
  "Lee el historial que Claude Code y Codex dejan en tu carpeta de usuario para enseñártelo agrupado por proyecto. Se lee de tu disco y no sale de aquí.":
    "Reads the history Claude Code and Codex leave in your user folder and shows it grouped by project. It is read from your disk and never leaves it.",
  "El aspecto": "The look",
  // Las partes que se apagan enteras (`lib/partes.ts`): la bienvenida y Ajustes.
  // Sus nombres y lo que es cada una llegan en una variable, así que el
  // comprobador no los ve: si faltan, el inglés los enseña en español.
  "¿Qué quieres usar?": "What do you want to use?",
  "Adeorq tiene cuatro partes grandes. Lo que no marques se apaga entero: no sale su pestaña y no arranca nada suyo por detrás. Se cambia cuando quieras en Ajustes.":
    "Adeorq has four big parts. Whatever you leave unticked is switched off entirely: its tab is gone and nothing of it runs in the background. You can change it any time in Settings.",
  Chat: "Chat",
  "las terminales en mosaico": "your terminals as tiles",
  "las terminales en un tablero libre, con notas y flechas": "your terminals on a free board, with notes and arrows",
  "tus notas y lo que recuerdan tus agentes": "your notes and what your agents remember",
  "tus sesiones como conversaciones, y Adeo": "your sessions as conversations, and Adeo",
  "La Cabina y el Lienzo no se pueden apagar a la vez: sin ninguno no hay dónde abrir una terminal.":
    "The Cockpit and the Canvas cannot both be off: without either there is nowhere to open a terminal.",
  Partes: "Parts",
  "Partes de Adeorq": "Parts of Adeorq",
  "Apagar una parte la apaga entera: desaparece su pestaña y no arranca nada suyo por detrás. Se vuelve a encender aquí, sin reinstalar. Panel, Agenda, Decisiones, Cuentas y Comandos van siempre.":
    "Switching a part off switches it off entirely: its tab disappears and nothing of it runs in the background. You switch it back on here, without reinstalling. Dashboard, Agenda, Decisions, Accounts and Commands are always on.",
  "Apagada: se quita cuando cierres su terminal abierta.": "Off: it goes away once you close its open terminal.",
  "Apagada: se quita cuando cierres sus {n} terminales abiertas.": "Off: it goes away once you close its {n} open terminals.",
  "Elige el color de la casa. Se cambia cuando quieras en Ajustes.":
    "Pick the colour of the house. You can change it any time in Settings.",
  "Todo listo, {n}.": "All set, {n}.",
  "Ahora te enseño lo que hay dentro en un minuto: es la parte que a nadie le apetece leer en la guía.":
    "Now let me show you what is inside in a minute: it is the part nobody feels like reading in the guide.",
  Clientes: "Clients",
  Sesiones: "Sessions",
  "ninguno marcado": "none ticked",
  "se recogen las que ya tienes": "the ones you already have are picked up",
  "no se leen": "not read",
  Saltar: "Skip",
  Seguir: "Next",
  "Entrar directamente": "Just go in",
  "Enséñame las funciones": "Show me around",
  "Primeros pasos": "First steps",
  "La bienvenida pregunta tu nombre, dónde tienes los proyectos y qué clientes usas. El recorrido enseña para qué es cada parte de la ventana.":
    "The welcome asks your name, where your projects live and which clients you use. The tour shows what each part of the window is for.",
  "Ver el recorrido": "Take the tour",
  "Repetir la bienvenida": "Run the welcome again",
  "Lo nuevo de la {v}": "What is new in {v}",
  "La {v} trae una cosa nueva": "{v} brings one new thing",
  "La {v} trae {n} cosas nuevas": "{v} brings {n} new things",
  "Desde la última vez hay {n} cosas nuevas": "Since last time there are {n} new things",
  "¿Te la enseño? Te llevo hasta ella y la puedes probar.": "Shall I show you? I take you to it and you can try it.",
  "¿Te las enseño? Te llevo a cada una y la puedes probar.": "Shall I show you? I take you to each one and you can try it.",
  "Enséñamela": "Show me",
  "Enséñamelas": "Show me",
  "Lo de la {v} lo vuelves a ver cuando quieras en Ajustes › Ayuda.": "You can see what {v} brought again anytime in Settings › Help.",
  "Tú y tus proyectos": "You and your projects",
  "Tu nombre es para el saludo del Panel. La carpeta es la que se lee para saber qué proyectos tienes: cada subcarpeta suya es uno.":
    "Your name is for the Dashboard greeting. The folder is the one read to know which projects you have: every subfolder of it is one.",
  "Tu nombre es para el saludo del Panel. La carpeta es la que se lee para saber qué proyectos tienes: cada subcarpeta suya es uno. Puedes no tener ninguna y añadir tus proyectos uno a uno, de donde estén.":
    "Your name is for the Dashboard greeting. The folder is the one read to know which projects you have: every subfolder of it is one. You can have none at all and add your projects one by one, from wherever they are.",
  "Sin carpeta": "No folder",
  "Tus proyectos dejan de salir solos: los añades tú, de donde estén":
    "Your projects stop appearing on their own: you add them, from wherever they are",
  "Proyectos que añadiste tú, de fuera de esa carpeta:":
    "Projects you added yourself, from outside that folder:",
  "Puedes añadir proyectos sueltos de cualquier sitio del disco.":
    "You can add loose projects from anywhere on disk.",
  "Quitarlo del panel. La carpeta no se toca.":
    "Take it out of the sidebar. The folder itself is left alone.",
  "Añadir un proyecto": "Add a project",
  "Elige la carpeta del proyecto": "Choose the project folder",
  "Ese proyecto ya estaba en el panel.": "That project was already in the sidebar.",

  // El recorrido por las funciones.
  "Tus proyectos, a la izquierda": "Your projects, on the left",
  "Cada carpeta con sus sesiones dentro, y al final las que no son de ningún proyecto, con su carpeta escrita. Arrastra una a un proyecto para meterla ahí, o pulsa ⊞ para que su carpeta sea un proyecto más. El punto verde es una sesión viva ahora mismo.":
    "Every folder with its sessions inside, and at the end the ones that belong to no project, each showing its folder. Drag one onto a project to file it there, or press ⊞ to turn its folder into a project of its own. The green dot is a session running right now.",
  "La Cabina: las terminales": "The Cockpit: the terminals",
  "Aquí trabajan los agentes, en terminales de verdad repartidas por la pantalla. Puedes abrir varias y verlas a la vez, que es la gracia de todo esto.":
    "This is where the agents work, in real terminals laid out across the screen. You can open several and watch them at once, which is the whole point.",
  "Le sueltas una frase de lo que quieres y te escribe el encargo entero, elige con qué cliente y qué modelo sale más a cuenta, y te lo deja escrito en la terminal. También sabe repartir el trabajo entre varios agentes.":
    "Tell it in one line what you want and it writes the whole brief, picks which client and model is the best value, and leaves it typed in the terminal. It can also split the work across several agents.",
  "La Agenda": "The Agenda",
  "Tu Perfil: la Agenda y tus cuentas": "Your Profile: the Agenda and your accounts",
  "Lo que tienes pendiente y las propuestas que te dejan los agentes viven en la Agenda; al lado, tus cuentas con cuánta semana te queda, tu memoria y tus comandos. Adeorq usa TU cuenta: no da acceso a ningún modelo ni guarda ninguna clave.":
    "What you have pending and the suggestions agents leave you live in the Agenda; next to it, your accounts with how much of the week is left, your memory and your commands. Adeorq uses YOUR account: it gives access to no model and stores no key.",
  "Los objetivos del día": "Today's goals",
  "Tres cosas que quieres terminar hoy, siempre a la vista. Un agente puede tachar el suyo al acabar, así que la lista se mueve sola mientras trabajas.":
    "Three things you want to finish today, always in sight. An agent can tick off its own when it is done, so the list moves on its own while you work.",
  "El Lienzo": "The Canvas",
  "Una pizarra donde caben terminales, notas, imágenes y ventanas de tu web en localhost. Para pensar un proyecto entero sin cambiar de ventana.":
    "A board that holds terminals, notes, images and windows onto your site on localhost. For thinking through a whole project without leaving the window.",
  "Ajustes, y la guía entera": "Settings, and the whole guide",
  "El aspecto, los atajos, las notificaciones y la carpeta de proyectos. Y dentro, en Ayuda, la guía completa de todo lo que hay: esto de aquí era solo el paseo rápido.":
    "The look, the shortcuts, the notifications and the projects folder. And inside, under Help, the full guide to everything there is: this was just the quick walk.",
  // El Perfil (`PerfilView.tsx`), desde el 2026-10-17.
  Perfil: "Profile",
  "Tus secciones": "Your sections",
  "Dónde estás": "Where you are",
  "Cambiar la foto": "Change the photo",
  "Esa imagen no se ha podido abrir.": "That image could not be opened.",
  tu_usuario: "your_handle",
  "Tu @": "Your @",
  "Quitar la foto": "Remove the photo",
  "Tu perfil": "Your profile",
  "Sin @ todavía": "No @ yet",
  "Ninguna con sesión abierta": "None signed in",
  "sin cifra": "no figure",
  "pendiente hoy": "pending today",
  "pendientes hoy": "pending today",
  "Nada apuntado para hoy": "Nothing noted for today",
  "{n} hecho": "{n} done",
  "{n} hechos": "{n} done",
  "Sin bóveda todavía": "No vault yet",
  "en {boveda}": "in {boveda}",
  "skill tuya": "skill of yours",
  "skills tuyas": "skills of yours",
  "Ya está": "Done",

  // El Reparto: varias tareas de golpe.
  "Repartir varias tareas": "Split several tasks",
  Repartir: "Split them",
  "Repartiendo…": "Splitting…",
  "Cambiar las tareas": "Change the tasks",
  "O monta un equipo": "Or build a team",
  "Doble clic para reescribirla": "Double-click to rewrite it",
  Disolver: "Dissolve",
  "Marcar el grupo con este color": "Mark the group with this colour",
  "Nombre del grupo": "Group name",
  "Nombre y color del grupo": "Group name and colour",
  "Sin color": "No colour",
  "Clic: retomar la sesión aquí. Arrástrala sobre otra para agruparlas, o sobre un proyecto para meterla en él.":
    "Click: resume the session here. Drag it onto another one to group them, or onto a project to file it there.",
  "Esa carpeta ya está en el panel.": "That folder is already in the sidebar.",
  "sin proyecto": "no project",
  "tus proyectos, uno a uno · sesiones de ~/.claude":
    "your projects, one by one · sessions from ~/.claude",
  "varias tareas a la vez": "several tasks at once",
  "1 tarea": "1 task",
  "{n} tareas": "{n} tasks",
  "ninguna todavía": "none yet",
  "Una tarea por línea. Se clasifican todas de una vez, cada una se abre con el cliente y el modelo que pide, y se atan por el BUZON.md del proyecto para que no se pisen.":
    "One task per line. They are all classified in one go, each opens with the client and the model it asks for, and they are tied together through the project's BUZON.md so they do not step on each other.",
  "arreglar el hover del botón\nescribir los tests del router\nauditar el login":
    "fix the button hover\nwrite the router tests\naudit the login",
  "En el proyecto": "In project",
  "O coge lo que ya tienes apuntado": "Or take what you already wrote down",
  objetivo: "goal",
  suyo: "theirs",
  "Entran {n} de golpe; el resto se queda para la próxima tanda.":
    "{n} go in at once; the rest waits for the next batch.",
  "No pude escribir el BUZON.md": "I could not write BUZON.md",

  // ── El navegador de verdad (`Navegador.tsx`) ───────────────────────────────
  Navegador: "Browser",
  "Ocultar el navegador": "Hide the browser",
  "Cerrar el navegador": "Close the browser",
  "Arrastra para darle más o menos ancho": "Drag to make it wider or narrower",
  "Busca en {b} o escribe una dirección": "Search {b} or type an address",
  "Buscador de la barra del navegador": "Browser address bar search engine",
  "Abrirla en tu navegador de siempre": "Open it in your usual browser",
  "Esta web no contesta. ¿Está levantado el servidor?": "This site is not answering. Is the server running?",
  "El certificado de esta web no es de fiar": "This site's certificate cannot be trusted",
  "Esta página no ha podido cargar": "This page could not load",
  "¿Qué quieres ver?": "What do you want to see?",

  // ── El editor de la web: la columna de herramientas del panel de web ──────
  "Editar esta página haciendo clic, y guardarlo en el código":
    "Edit this page by clicking, and have it saved into the code",
  "Salir del editor": "Leave the editor",
  "Suavidad del scroll": "Scroll smoothness",
  "Cómo se mueve la vista al rodar en una terminal. En «Seco» salta de golpe al sitio nuevo, que es lo de siempre; en los otros dos se desliza hasta allí. Cambia al momento en las terminales abiertas, así que se elige rodando con el dedo en el panel táctil y mirando cuál se siente mejor.":
    "How the view moves when you scroll a terminal. On «Snap» it jumps straight to the new spot, which is what it always did; on the other two it glides there. It changes right away in open terminals, so you pick it by scrolling with your finger on the trackpad and seeing which one feels better.",
  "Seco": "Snap",
  "Suave": "Smooth",
  "Muy suave": "Very smooth",
  "Un agente necesita una clave": "An agent needs a key",
  "No sé qué es esto": "I don't know what this is",
  "La pide la terminal": "It is asked by the terminal",
  "La pide con el nombre": "It asks for it under the name",
  "Pégala aquí y entra directa en su comando. No se escribe en la terminal, así que el agente no la lee ni se queda en su historial.":
    "Paste it here and it goes straight into its command. It is never typed into the terminal, so the agent cannot read it and it does not stay in its history.",
  "Guardarla para la próxima vez (en el Gestor de Credenciales de Windows)":
    "Keep it for next time (in the Windows Credential Manager)",
  "Guardarla para la próxima vez (en el Llavero de tu Mac)":
    "Keep it for next time (in your Mac's Keychain)",
  "Se guarda en el Llavero de tu Mac, cifrada con tu sesión, y no vuelve a salir: al abrir una terminal la pone Rust justo antes de arrancar el proceso, así que no pasa por la pantalla ni aparece en una captura. Si el Llavero no se deja, se guarda en un archivo tuyo con permisos 600 hasta que se pueda.":
    "Stored in your Mac's Keychain, encrypted with your login, and it never comes back out: when a terminal opens, Rust puts it in right before starting the process, so it never goes through the screen or shows up in a screenshot. If the Keychain won't allow it, it goes into a file of yours with 600 permissions until it can.",
  "Guardarla para la próxima vez (en un archivo solo tuyo, permisos 600)":
    "Keep it for next time (in a file only you can read, mode 600)",
  "Dársela": "Hand it over",
  Seleccionar: "Select",
  "Mover y estirar": "Move and resize",
  "Recuadro al agente": "Box to the agent",
  Esquinas: "Corners",
  Espaciado: "Spacing",
  "Recorte y sombra": "Crop and shadow",
  "Color y degradado": "Color and gradient",
  "Girar y capa": "Rotate and layer",
  "Duplicar y borrar": "Duplicate and delete",
  "Mandar al agente": "Send to the agent",
  "Doble clic sobre el texto para cambiarlo": "Double-click the text to change it",
  Ancho: "Width",
  Alto: "Height",
  Redondeo: "Radius",
  Margen: "Margin",
  Opacidad: "Opacity",
  Sombra: "Shadow",
  "Sin sombra": "No shadow",
  "Con sombra": "With shadow",
  Fondo: "Background",
  "Ponerle un degradado": "Give it a gradient",
  Tamaño: "Size",
  Alineado: "Align",
  Izquierda: "Left",
  Centro: "Center",
  Derecha: "Right",
  Giro: "Rotation",
  Capa: "Layer",
  "Guardado en {f}": "Saved in {f}",
  "Elemento mandado al agente": "Element sent to the agent",
  "1 elemento mandado al agente": "1 element sent to the agent",
  "{n} elementos mandados al agente": "{n} elements sent to the agent",
  "Se lo he pedido al agente": "Asked the agent to do it",
  "Abre una terminal para poder mandarle esto": "Open a terminal to send this to",
  "Ahí dentro no había ningún elemento entero": "There was no whole element in there",
  "Esta página no se puede editar todavía": "This page cannot be edited yet",
  "Le falta el plugin de Adeorq, que es quien marca cada elemento con el trozo de fichero del que salió. Se añade una vez por proyecto, y solo si la web la sirve Vite: con Expo, Next o Astro todavía no se puede.":
    "It is missing the Adeorq plugin, the piece that marks every element with the bit of file it came from. You add it once per project, and only if Vite serves the site: with Expo, Next or Astro it is not possible yet.",
  "Que lo añada el agente": "Have the agent add it",
  "Sin marca de origen: se ve el cambio pero no se guarda":
    "No origin mark: the change shows but is not saved",
  // Adeo en el chat (`Conserje.tsx`).
  "Hablar con Adeo": "Talk to Adeo",
  "Conversación nueva": "New conversation",
  // The Chat's list (`ChatView.tsx`): its Adeo tab, the projects root and the account in the footer.
  "Todavía no has hablado con Adeo.": "You have not talked to Adeo yet.",
  Raíz: "Root",
  abierta: "open",
  "Adeo piensa con esta cuenta": "Adeo thinks with this account",
  "Cambiar la cuenta con la que piensa Adeo": "Change the account Adeo thinks with",
  "la usa Adeo": "Adeo uses it",
  "1 sesión": "1 session",
  "nada en marcha": "nothing running",
  "1 sesión en marcha": "1 session running",
  "{n} sesiones en marcha": "{n} sessions running",
  "{n} te espera": "{n} waiting for you",
  "{n} te esperan": "{n} waiting for you",
  "{n} ha terminado": "{n} finished",
  "{n} han terminado": "{n} finished",
  "{n} trabajando": "{n} working",
  "el router elige el de cada sesión": "the router picks each session's",
  "el router está apagado": "the router is off",
  "Router: automático": "Router: automatic",
  "Router: apagado": "Router: off",
  "las sesiones van con {p}": "sessions open with {p}",
  "Con qué piensa Adeo: el programa arriba y su escalón debajo. Las sesiones que abre van aparte.":
    "What Adeo thinks with: the program on top and its tier below. The sessions it opens are set apart.",
  "Rápido": "Fast",
  "A fondo": "Deep",
  "No está instalado en este equipo": "Not installed on this computer",
  "Con qué programa se abren las sesiones que reparte Adeo": "Which program the sessions Adeo hands out open with",
  "Sesiones: Router": "Sessions: Router",
  "Sesiones: {p}": "Sessions: {p}",
  "Router": "Router",
  "Elige programa, modelo y cuenta para cada trabajo.": "Picks the program, model and account for each job.",
  "Siempre este programa; el router elige solo el modelo.": "Always this program; the router only picks the model.",
  "Siempre este programa, con su modelo de siempre.": "Always this program, with its usual model.",
  "Modelo: lo elige el router": "Model: the router picks",
  "Modelo: {m}": "Model: {m}",
  "Lo elige el router": "The router picks",
  "Según el trabajo y la semana que quede.": "By the job and how much of the week is left.",
  "Encendido: el router elige el mejor modelo para cada trabajo":
    "On: the router picks the best model for each job",
  "Mejorar": "Improve",
  "Mejorando…": "Improving…",
  "Reescribe lo que has puesto más claro, sin añadir nada": "Rewrites what you wrote more clearly, adding nothing",
  "Mejorado: lo mismo que dijiste, ordenado. Si no te gusta, Deshacer.":
    "Improved: the same thing you said, in order. If you do not like it, Undo.",
  "Escribe o dicta. Enter lo manda a Adeo.": "Type or dictate. Enter sends it to Adeo.",
  "Dime qué hay que hacer.": "Tell me what needs doing.",
  "Lo parto en trabajos y abro una sesión para cada uno, con el modelo que toque. Las verás arriba como pestañas; un clic y estás dentro.":
    "I split it into jobs and open a session for each one, with the right model. You will see them above as tabs; one click and you are in.",
  "Pensando…": "Thinking…",
  "Ir a esta sesión": "Go to this session",
  "Lo eligió el router.": "The router picked it.",
  "Elegido por ti: el router estaba apagado.": "Picked by you: the router was off.",
  "La sesión está arrancando…": "The session is starting…",
  "En cuanto escriba su primera línea aparece aquí. Si prefieres verla ya, está en la Cabina.":
    "It shows up here as soon as it writes its first line. If you want to see it now, it is in the Cabin.",
  "te pregunta algo": "is asking you something",
  "ha terminado": "has finished",
  "cerrada": "closed",
  "No he podido contestar.": "I could not answer.",
  "Esto no lo he hecho:": "I did not do this:",
  "Reintentar": "Retry",
  "Quitar esta pestaña": "Remove this tab",
  "Ver menos": "Show fewer",
  "Ver todas ({n})": "Show all ({n})",
  "Esta sesión se cerró sin llegar a escribir nada.": "This session closed before writing anything.",
  "Puedes quitar su pestaña con la ✕, o pedirle a Adeo que la abra otra vez.":
    "You can remove its tab with the ✕, or ask Adeo to open it again.",
  // Ajustes > Terminales > lo que puede hacer cada programa por el MCP (decisiones D1 y B1).
  "Qué puede hacer cada cliente por el MCP": "What each client may do through the MCP",
  "Va por el programa que abriste en cada terminal de Adeorq: ": "It goes by the program you opened in each Adeorq terminal: ",
  "Claude Code puede escribir en las demás": "Claude Code can type into the others",
  "; los otros abren terminales y miran. ": "; the rest open terminals and look. ",
  "Lo que llega de fuera de Adeorq": "Whatever comes from outside Adeorq",
  " (un Claude Code en otra consola, cualquier programa) solo ve la lista de terminales y el uso, y abre terminales: no lee las tuyas, la memoria ni la agenda hasta que lo subas aquí. Adeo no cuenta como de fuera.":
    " (a Claude Code in another console, any program) only sees the list of terminals and the usage, and opens terminals: it does not read yours, the memory or the agenda until you raise it here. Adeo does not count as outside.",
  "Ver la lista y abrir": "See the list and open",
  "Ve la lista de terminales y el uso, y abre terminales. Solo lee y cierra las que abrió": "Sees the list of terminals and the usage, and opens terminals. It only reads and closes the ones it opened",
  "Leer y abrir": "Read and open",
  "Además lee tus terminales, la memoria y la agenda": "Also reads your terminals, the memory and the agenda",
  "Lee tus terminales, la memoria y la agenda, y no abre nada": "Reads your terminals, the memory and the agenda, and opens nothing",
  "Además escribe en cualquier terminal y la cierra, y abre sin preguntar": "Also types into any terminal and closes it, and opens without asking",
  "Fuera de Adeorq": "Outside Adeorq",
  "Solo mirar": "Look only",
  "Lee terminales y proyectos, y no cambia nada": "Reads terminals and projects, and changes nothing",
  "Abrir y mirar": "Open and look",
  "Además abre terminales y cierra las que abrió, pero no escribe en las de otros":
    "Also opens terminals and closes the ones it opened, but does not type into anyone else's",
  "Además escribe en cualquier terminal y la cierra": "Also types into any terminal and closes it",
  // Las claves de los agentes: lo de fuera de Adeorq pregunta (decisión A1).
  "Un programa de fuera de Adeorq pide una clave": "A program outside Adeorq asks for a key",
  "Pide la clave": "It asks for the key",
  "No viene de una terminal de Adeorq. ": "It does not come from an Adeorq terminal. ",
  "Dásela solo si sabes qué programa es.": "Give it only if you know which program it is.",
  "Dársela esta vez": "Give it this once",
  "Un programa de fuera de Adeorq quiere abrir una terminal": "A program outside Adeorq wants to open a terminal",
  "Dice llamarse": "It calls itself",
  "No dice cómo se llama.": "It does not say what it is called.",
  "Ábrela solo si sabes qué programa es.": "Open it only if you know which program it is.",
  "en la carpeta": "in the folder",
  ", con este encargo:": ", with this job:",
  "Claves de los agentes": "Agents' keys",
  "Las que pegaste para un agente. ": "The ones you pasted for an agent. ",
  "Una terminal de Adeorq las recibe sin preguntar": "An Adeorq terminal gets them without asking",
  "; cualquier otro programa, solo si le dices que sí.": "; any other program, only if you say yes.",
  "la usó la terminal {n} {cuando}": "terminal {n} used it {cuando}",
  "la usó un programa de fuera de Adeorq {cuando}, con tu permiso": "a program outside Adeorq used it {cuando}, with your permission",
  "todavía no se ha usado": "not used yet",
  // Una clave que caduca o ya no vale (`claves_caducan.rs`), y la que ya tenías.
  "{servicio} ya no la acepta: pide otra": "{servicio} no longer accepts it: ask for another",
  "{servicio} dice que caduca el {fecha}": "{servicio} says it expires on {fecha}",
  "Una clave caduca pronto": "A key expires soon",
  "Una clave ya no vale": "A key no longer works",
  "La clave": "The key",
  "de {servicio} deja de valer el": "from {servicio} stops working on",
  "{servicio} ya no acepta la clave": "{servicio} no longer accepts the key",
  ": caducó o la borraron.": ": it expired or was deleted.",
  "Crea una nueva en {servicio}": "Create a new one in {servicio}",
  "pégala en Adeorq": "paste it into Adeorq",
  " la próxima vez que un agente la pida. Si le pones un año de duración, no vuelve a pasar en mucho tiempo.":
    " next time an agent asks for it. If you give it a year, this will not happen again for a long time.",
  "Mi perfil › Tokens de API": "My Profile › API Tokens",
  "La clave {nombre} de {servicio} deja de valer el {fecha}. Crea una nueva y pégala en Adeorq cuando un agente la pida.":
    "The {servicio} key {nombre} stops working on {fecha}. Create a new one and paste it into Adeorq when an agent asks for it.",
  "{servicio} ya no acepta la clave {nombre}. Crea una nueva y pégala en Adeorq cuando un agente la pida.":
    "{servicio} no longer accepts the key {nombre}. Create a new one and paste it into Adeorq when an agent asks for it.",
  "Una clave ya no vale: hace falta otra": "A key no longer works: a new one is needed",
  "Un agente pide otra clave": "An agent asks for another key",
  "La que tenías guardada ya no vale. ": "The one you had saved no longer works. ",
  "Ya tienes una guardada con este nombre. ": "You already have one saved with this name. ",
  "La que pegues la sustituye.": "The one you paste replaces it.",
  "Ya tienes guardada una con un nombre parecido:": "You already have one saved with a similar name:",
  "Si es la misma, cancela": "If it is the same one, cancel",
  ": el agente puede usar esa sin que la pegues otra vez.": ": the agent can use that one without you pasting it again.",
  Olvidar: "Forget",
  "{n} veces, la última {cuando}": "{n} times, last {cuando}",
  "una vez, {cuando}": "once, {cuando}",
  "nunca se ha conectado": "never connected",
  "de fábrica": "factory default",
  "Como de fábrica": "Back to factory",
  // La tarjeta de actualizar espera a los agentes (decisión C3).
  "Espera a que terminen": "Waiting for them to finish",
  "{quien} a medio trabajo · pulsa para no esperar": "{quien} mid-task · press to stop waiting",
  "Dejar de esperar": "Stop waiting",
  "Actualizar en cuanto terminen {quien}": "Update as soon as {quien} finish",
  // La esfera de Memoria con el modo rendimiento puesto.
  // La fila «N más antiguas» de cada proyecto de la barra.
  "{n} más antiguas": "{n} older",
  "1 más antigua": "1 older",
  "Ocultar las antiguas": "Hide the older ones",
  "De hace más de un mes: la barra las esconde para no alargarse. Pulsa para verlas solo en este proyecto.":
    "Older than a month: the bar hides them to stay short. Press to show them in this project only.",
  "Girar aunque ahorre": "Spin even when saving",
  "Quieta: el modo rendimiento está puesto (se enciende solo con cuatro terminales). «Girar aunque ahorre» manda sobre él.":
    "Still: performance mode is on (it switches itself on with four terminals). \"Spin even when saving\" overrides it.",
  // La pestaña Decisiones (DecisionesView.tsx). «Decisiones» entra por
  // t(tab.label), igual que Memoria, y el comprobador no la ve.
  // Guardar una nota del lienzo como ficha (CanvasNote.tsx).
  "Para repetirla": "To repeat it",
  "Guardar como ficha": "Save as a runbook",
  "Guardada como ficha: docs/fichas/{n}.": "Saved as a runbook: docs/fichas/{n}.",
  // «Buscar en los archivos», el tercer modo de la paleta (Paleta.tsx).
  "Buscar en los archivos": "Search in the files",
  "Qué busco dentro de los archivos": "What should I look for inside the files",
  "Escribe al menos dos letras.": "Type at least two letters.",
  "Buscando en los archivos…": "Searching the files…",
  "No sale en ningún archivo.": "It does not appear in any file.",
  // El clic derecho del árbol de Archivos: crear, renombrar, papelera.
  "Archivo nuevo…": "New file…",
  "Carpeta nueva…": "New folder…",
  "Renombrar…": "Rename…",
  "Mandar a la papelera": "Move to the recycle bin",
  Nombre: "Name",
  // Ajustes › Terminales: las terminales en su propio proceso (TerminalesAparte.tsx).
  "Que las terminales aguanten si Adeorq se cae": "Keep the terminals alive if Adeorq crashes",
  "Se aplica la próxima vez que abras Adeorq.": "It applies the next time you open Adeorq.",
  "Si Adeorq se cierra de golpe, tus agentes siguen trabajando y al volver a abrirla se reenganchan con lo que hicieron. Cerrarla tú las cierra, como siempre, y si en media hora no vuelves, se cierran solas. Encendido de fábrica en Windows.":
    "If Adeorq closes suddenly, your agents keep working, and when you open it again they reattach with what they did. Closing it yourself closes them, as always, and if you do not come back within half an hour, they close on their own. On by default on Windows.",
  Decisiones: "Decisions",
  "Te esperan": "Waiting for you",
  "Nada te espera": "Nothing is waiting for you",
  "1 te espera": "1 waiting for you",
  // Las que siguen vivas y las que no (`Vigencia` en decisiones.rs). Desde el
  // 2026-10-11 todo lo que ya no espera va junto y se borra solo a la semana.
  Anteriores: "Earlier",
  "Ya no te esperan. A la semana se borran solas.": "They are not waiting for you any more. They delete themselves after a week.",
  "sin nadie detrás": "nobody behind it",
  hablada: "talked over",
  contestada: "answered",
  "Tu respuesta": "Your answer",
  Falta: "Missing",
  "Sin contestar": "Not answered",
  "No te espera ninguna decisión": "No decision is waiting for you",
  "Las anteriores están a la izquierda, por si quieres repasarlas. A la semana se borran solas.":
    "The earlier ones are on the left, in case you want to look back. They delete themselves after a week.",
  "Cuando un agente te pregunte algo con ask_decision, sale aquí y en el móvil.":
    "When an agent asks you something with ask_decision, it shows up here and on your phone.",
  "El panel {n} sigue abierto y espera tu respuesta.": "Pane {n} is still open and waiting for your answer.",
  "Te espera: el agente la leerá cuando la pida.": "Waiting for you: the agent will read it when it asks for it.",
  "Ya no la espera nadie: la terminal que preguntó se cerró. Si la contestas se guarda, pero no se teclea en ningún sitio.":
    "Nobody is waiting for it: the terminal that asked is closed. If you answer, it is saved, but not typed anywhere.",
  "La hablaste con el agente: le escribiste a su terminal {cuando}. Si no era eso, aún puedes contestarla aquí.":
    "You talked it over with the agent: you wrote to its terminal {cuando}. If that was not it, you can still answer here.",
  "La descartaste {cuando}, sin contestarla.": "You discarded it {cuando}, without answering.",
  resuelta: "resolved",
  "Ya está decidida: la sustituye otra que pregunta lo mismo ({id}).":
    "Already decided: another one that asks the same thing replaces it ({id}).",
  "Ya está decidida: el agente la dio por resuelta {cuando}. {como}": "Already decided: the agent marked it as resolved {cuando}. {como}",
  "panel {n}": "pane {n}",
  "1 pregunta": "1 question",
  "{n} preguntas": "{n} questions",
  Recomendada: "Recommended",
  o: "or",
  "Otra cosa, con tus palabras": "Something else, in your own words",
  "Otra cosa para la pregunta {q}, con tus palabras": "Something else for question {q}, in your own words",
  "Contestada desde {desde}, {cuando}.": "Answered from {desde}, {cuando}.",
  "el PC": "the PC",
  "Se tecleó en el panel {n}.": "It was typed into pane {n}.",
  "El agente la lee cuando la pide.": "The agent reads it when it asks for it.",
  "Falta la pregunta {q}.": "Question {q} still needs an answer.",
  "Faltan las preguntas {lista} y {ultima}.": "Questions {lista} and {ultima} still need an answer.",
  "Se manda en {n} s.": "Sending in {n} s.",
  "Deshacer ({n})": "Undo ({n})",
  "Mandar ya": "Send now",
  "Mandando…": "Sending…",
  "Enviar respuesta": "Send answer",
  "No se ha mandado.": "Not sent.",
  "No se ha mandado: {e}": "Not sent: {e}",
  "Enviada. El agente la leerá cuando la pida.": "Sent. The agent will read it when it asks for it.",
  "Enviada. Se ha tecleado en el panel {n}.": "Sent. It was typed into pane {n}.",
  "Enviada, pero el panel {n} ya no está: el agente la leerá cuando la pida.":
    "Sent, but pane {n} is gone: the agent will read it when it asks for it.",
  "Ya estaba contestada desde otro sitio. Lo que escribiste sigue guardado aquí.":
    "It was already answered from somewhere else. What you wrote is still saved here.",
  // Importar esquemas de terminal de Warp y de Ghostty (`components/TemasDeFuera.tsx`).
  "Traídos de Warp o de Ghostty": "Brought from Warp or Ghostty",
  "Importar un tema…": "Import a theme…",
  "Elige el archivo del tema: un .yaml de Warp o un tema de Ghostty. Se traen sus letras y sus colores; el fondo lo sigue poniendo Adeorq.":
    "Pick the theme file: a Warp .yaml or a Ghostty theme. Its text and colours come in; the background is still Adeorq's.",
  "importado, era de": "imported, it was a theme for",
  "No es un tema de Warp ni de Ghostty.": "This is not a Warp or a Ghostty theme.",
  "Tiene un color que no entiendo:": "It has a colour I cannot read:",
  "Le faltan colores:": "It is missing colours:",
  "Es un tema de fondo claro, y sus letras no se leerían sobre el cristal oscuro de Adeorq.":
    "It is a light-background theme, and its text would not be readable over Adeorq's dark glass.",
  // Lanzar una nota del lienzo: en una terminal abierta, en una sesión nueva
  // de un proyecto, o repartida por el Capataz (`components/CanvasNote.tsx`).
  "Lanzar esta nota": "Run this note",
  "En una terminal abierta": "In an open terminal",
  "En una sesión nueva en": "In a new session in",
  "lo nombra la nota": "the note names it",
  "el de este lienzo": "this canvas's",
  "No hay terminales abiertas.": "No terminals open.",
  "Lanzada: ya la tiene esa terminal.": "Sent: that terminal has it now.",
  "Abriendo una sesión en {p}.": "Opening a session in {p}.",
  "No se pudo abrir ahí.": "It could not be opened there.",
  "Repartida: cada sesión marcará su casilla al terminar.": "Split up: each session will tick its own box when it is done.",
  "te está preguntando algo": "it is asking you something",
  // Los encargos programados de la Agenda (`components/AgendaProgramados.tsx`).
  "Encargos programados": "Scheduled orders",
  "encargos programados": "scheduled orders",
  "1 parado por el freno": "1 stopped by the breaker",
  "{n} parados por el freno": "{n} stopped by the breaker",
  "el siguiente, {c}": "next one, {c}",
  "se lanzan solos a su hora": "they launch on their own, on time",
  "Un encargo programado abre él solo una sesión de agente con lo que le dejes escrito, los días y a la hora que digas. Si falla tres veces seguidas se para y te avisa, en vez de insistir. Y si la cuenta va por el 85 % de su cuota o más, esa vez se salta.":
    "A scheduled order opens an agent session on its own with what you leave written, on the days and at the time you say. If it fails three times in a row it stops and tells you, instead of insisting. And if the account is at 85% of its quota or more, that run is skipped.",
  "Con qué agente": "With which agent",
  "Con qué cuenta": "With which account",
  "La predeterminada": "The default one",
  "una cuenta que ya no está": "an account that is gone",
  "Con qué modelo": "With which model",
  "El de Ajustes": "The one in Settings",
  "En este sistema todavía no se lanzan solos: por ahora, solo en Windows. Puedes dejarlos escritos.":
    "On this system they do not launch on their own yet: for now, only on Windows. You can still write them down.",
  "En esta ventana el reloj está parado (es la de desarrollo): se lanzan desde la Adeorq instalada, o con «Probar ahora».":
    "The clock is stopped in this window (it is the development one): they launch from the installed Adeorq, or with “Try now”.",
  "Nuevo encargo programado": "New scheduled order",
  "Todavía no hay ninguno.": "There are none yet.",
  "Qué tiene que hacer. Por ejemplo: revisa las dependencias y dime cuáles tienen versión nueva.":
    "What it has to do. For example: check the dependencies and tell me which ones have a new version.",
  "Nombre (opcional)": "Name (optional)",
  "Días y hora": "Days and time",
  "Cada N horas": "Every N hours",
  "a las": "at",
  cada: "every",
  horas: "hours",
  "no se lanzó": "did not launch",
  "parado por el freno": "stopped by the breaker",
  "en pausa": "paused",
  "próxima vez: {c}": "next time: {c}",
  "Falló tres veces seguidas y no se lanza más hasta que lo rearmes. La última: {m}":
    "It failed three times in a row and will not launch again until you re-arm it. The last one: {m}",
  Rearmar: "Re-arm",
  "Lo lanza ya, sin esperar a su hora y sin gastar el turno de hoy":
    "Launches it now, without waiting for its time and without using up today's turn",
  "Probar ahora": "Try now",
  "¿Borrarlo?": "Delete it?",
  // Estas pasan por t() dentro de una variable (`lib/programados.ts`), así que
  // el comprobador no las ve: van aquí a mano.
  "Cada hora": "Every hour",
  "Cada {n} horas": "Every {n} hours",
  "Cada día a las {h}": "Every day at {h}",
  "De lunes a viernes a las {h}": "Monday to Friday at {h}",
  "Los {d} a las {h}": "{d}s at {h}",
  "{d} a las {h}": "{d} at {h}",
  y: "and",
  "hoy a las {h}": "today at {h}",
  "mañana a las {h}": "tomorrow at {h}",
  "el {d} a las {h}": "on {d} at {h}",
  lunes: "Monday",
  martes: "Tuesday",
  "miércoles": "Wednesday",
  jueves: "Thursday",
  viernes: "Friday",
  "sábado": "Saturday",
  domingo: "Sunday",
  "Escribe qué tiene que hacer.": "Write what it has to do.",
  "Elige el proyecto donde se abre.": "Pick the project it opens in.",
  "Elige al menos un día.": "Pick at least one day.",
  "Pon una hora.": "Set a time.",
  "Las horas van de 1 a 168.": "Hours go from 1 to 168.",
  // Las fichas de pasos que ofrece una nota vacía (`lib/fichas.ts`).
  "O empieza desde una ficha": "Or start from a runbook",
  "Esa ficha no se puede leer.": "That runbook cannot be read.",
  "Ficha puesta. Lánzala con la flecha de arriba.": "Runbook loaded. Launch it with the arrow above.",
  // El robot de la cabecera de una terminal y su lista (`components/AgentesDePanel.tsx`).
  "Agentes de esta sesión": "This session's agents",
  "en segundo plano": "in the background",
  falló: "failed",
  "{n} fuera": "{n} out",
  "{n} en segundo plano": "{n} in the background",
  "{n} de vuelta": "{n} back",
  "{n} con fallo": "{n} failed",
  "leyendo…": "reading…",
  "sin descripción": "no description",
  "Su historial reciente no trae ninguno.": "Its recent history has none.",
  "1 desplegado en total; aquí, los que siguen fuera y los últimos.": "1 dispatched in total; here, the ones still out and the latest.",
  "{n} desplegados en total; aquí, los que siguen fuera y los últimos.": "{n} dispatched in total; here, the ones still out and the latest.",
  "Contados en el historial de la sesión: es el dato exacto.": "Counted in the session's history: the exact figure.",
  "1 agente trabajando ahora dentro de esta sesión": "1 agent working inside this session right now",
  "{n} agentes trabajando ahora dentro de esta sesión": "{n} agents working inside this session right now",
  "Estimado por lo que se lee en pantalla.": "Estimated from what is on screen.",
  // La campana de avisos, que es la mascota (`components/Campana.tsx`).
  "{n} terminales te reclaman": "{n} terminals need you",
  "Una terminal te espera": "A terminal is waiting for you",
  "Un agente ha terminado": "An agent has finished",
  "Tus agentes están trabajando": "Your agents are working",
  "No hay terminales abiertas": "No terminals open",
  "Nada te reclama ahora": "Nothing needs you right now",
  "Soy Adeo. Clic: ver los avisos": "I'm Adeo. Click: see the notifications",
  "Adeo: avisos": "Adeo: notifications",
  "{n} decisiones te esperan en la pestaña Decisiones": "{n} decisions are waiting for you in the Decisions tab",
  "Una decisión te espera en la pestaña Decisiones": "One decision is waiting for you in the Decisions tab",
  "Un encargo programado se ha parado: míralo en la Agenda": "A scheduled order has stopped: look at it in the Agenda",
  "Nada te reclama, y suena música": "Nothing needs you, and music is playing",
  "Nada te reclama ahora.": "Nothing needs you right now.",
  // El aviso al cerrar la ventana (`components/AlCerrar.tsx`).
  "¿Cerrar Adeorq?": "Close Adeorq?",
  "Hay 1 agente trabajando.": "1 agent is working.",
  "Hay {n} agentes trabajando.": "{n} agents are working.",
  "Tienes 1 terminal abierta y ningún agente trabajando.": "You have 1 terminal open and no agent working.",
  "Tienes {n} terminales abiertas y ningún agente trabajando.": "You have {n} terminals open and no agent working.",
  "En segundo plano la ventana se esconde y los agentes siguen trabajando; Adeorq se queda junto al reloj y vuelves con un clic. Si cierras todo se cierran también las terminales, y luego puedes retomar cada sesión.":
    "In the background the window hides and the agents keep working; Adeorq stays next to the clock and one click brings it back. Closing everything closes the terminals too, and you can resume each session later.",
  "Si cierras se cierran también las terminales, y luego puedes retomar cada sesión.":
    "Closing closes the terminals too, and you can resume each session later.",
  "No volver a preguntar": "Don't ask again",
  "Cerrar todo": "Close everything",
  "Seguir en segundo plano": "Keep running in the background",
  "Preguntar cada vez": "Ask every time",
  "Abrir Adeorq": "Open Adeorq",
  "Cerrar Adeorq del todo": "Quit Adeorq",
  "Adeorq sigue en segundo plano": "Adeorq is running in the background",
  "Adeorq sigue en segundo plano: para volver, ábrelo otra vez.": "Adeorq is running in the background: open it again to come back.",
  "En segundo plano la ventana se esconde y los agentes y los encargos programados siguen trabajando; vuelves abriendo Adeorq otra vez. Si cierras todo se cierran también las terminales, y luego puedes retomar cada sesión.":
    "In the background the window hides and the agents and scheduled jobs keep working; you come back by opening Adeorq again. Closing everything closes the terminals too, and you can resume each session later.",
  "Qué pasa cuando le das a la X con terminales abiertas. En segundo plano la ventana se esconde y los agentes y los encargos programados siguen trabajando; vuelves abriendo Adeorq otra vez, y desde ahí lo cierras del todo.":
    "What happens when you hit the X with terminals open. In the background the window hides and the agents and scheduled jobs keep working; you come back by opening Adeorq again, and quit it for good from there.",
  "Al cerrar la ventana": "When you close the window",
  "Qué pasa cuando le das a la X con terminales abiertas. En segundo plano la ventana se esconde, los agentes siguen trabajando y Adeorq se queda junto al reloj: desde ahí vuelves con un clic o lo cierras del todo.":
    "What happens when you hit the X with terminals open. In the background the window hides, the agents keep working and Adeorq stays next to the clock: from there one click brings it back, or you can quit it for good.",
  // Ajustes > Mods (`AjustesMods.tsx`).
  Mods: "Mods",
  "«{pedido}»": "“{pedido}”",
  "Un mod es un cambio tuyo en cómo se ve Adeorq: los iconos redondos, otro color, una pieza escondida. Vive en tu carpeta de datos, así que una actualización no lo toca. No hace falta escribirlo: pídeselo a tu agente.":
    "A mod is a change of your own to how Adeorq looks: round icons, another colour, a hidden piece. It lives in your data folder, so an update never touches it. You don't have to write it: ask your agent.",
  Encendidos: "On",
  Apagados: "Off",
  "Si un mod te deja la pantalla inservible, Ctrl+Alt+Mayús+0 los apaga todos desde cualquier sitio. Solo cambian el aspecto: Adeorq no carga código de un mod.":
    "If a mod leaves the screen unusable, Ctrl+Alt+Shift+0 turns them all off from anywhere. They only change the look: Adeorq does not load code from a mod.",
  "Pedir un mod a tu agente": "Ask your agent for a mod",
  "Abrir la carpeta": "Open the folder",
  "No hay ninguna terminal abierta. Abre una con tu agente y vuelve a pulsar.":
    "No terminal is open. Open one with your agent and press again.",
  "Todavía no tienes ninguno.": "You don't have any yet.",
  "No se carga: {porque}": "Not loaded: {porque}",
  // Por qué no se carga un mod: las escribe Rust (`mods.rs`) y las traduce
  // `porqueNoCarga` (`lib/mods.ts`), así que el comprobador no las ve.
  "la hoja lleva una barra invertida: escribe el carácter tal cual, sin escapes":
    "the sheet has a backslash: write the character as it is, without escapes",
  "la hoja lleva un @import: un mod no trae hojas de fuera": "the sheet has an @import: a mod does not bring in outside sheets",
  "la hoja lleva un image-set(): un mod no pide nada a la red": "the sheet has an image-set(): a mod asks nothing of the network",
  "la hoja lleva un url() que no es data: un mod no pide nada a la red":
    "the sheet has a url() that is not data: a mod asks nothing of the network",
  "falta mod.json": "mod.json is missing",
  "mod.json no dice su tipo": "mod.json does not say its type",
  "falta estilo.css": "estilo.css is missing",
  "{a} no es un archivo normal": "{a} is not a regular file",
  "{a} pesa más de {b} KB": "{a} is larger than {b} KB",
  "mod.json no se entiende: {a}": "mod.json cannot be read: {a}",
  "mod.json dice otro id que el de su carpeta ({a})": "mod.json gives a different id from its folder ({a})",
  "el tipo «{a}» no se carga: de momento solo «estilo»": "the type “{a}” is not loaded: for now only “estilo”",
  "Apagado · ya no engancha: {que}": "Off · no longer hooks on: {que}",
  Apagado: "Off",
  "Ya no engancha: {que} no existe en esta versión": "No longer hooks on: {que} does not exist in this version",
  Puesto: "Applied",
  "Listo para cuando los enciendas": "Ready for when you turn them on",
  "Le escribe a tu agente el encargo de rehacerlo para esta versión. Lo envías tú.":
    "Writes your agent the request to redo it for this version. You send it.",
  "Pasárselo a tu agente": "Hand it to your agent",
  Encender: "Turn on",
  Apagar: "Turn off",
  "Sí, a la papelera": "Yes, to the bin",
  No: "No",

  // El barrido del 2026-10-13: textos que se pintaban sin pasar por aquí
  // (pistas montadas con plantillas, el cuadro de archivar, fechas sueltas).
  "A este nivel, compactar cuesta más que abrir una terminal nueva.":
    "At this level, compacting costs more than opening a new terminal.",
  "Adeorq no los toca. Pero si esta sesión era la que trabajaba en ellos, guárdalos (commit) antes de despedirla. La app oficial de Claude, al archivar, los borraría sin avisar; aquí están a salvo.":
    "Adeorq does not touch them. But if this session was the one working on them, save them (commit) before letting it go. The official Claude app would delete them without warning when archiving; here they are safe.",
  "Adeorq {v} disponible": "Adeorq {v} is available",
  "Cada mensaje en esta sesión vuelve a pagar esos {n} tokens.":
    "Every message in this session pays for those {n} tokens again.",
  "Claude te dejó una pregunta con opciones": "Claude left you a question with options",
  "Claude terminó preguntándote algo": "Claude finished by asking you something",
  "Comprobando si el proyecto tiene trabajo sin guardar…": "Checking whether the project has unsaved work…",
  "El proyecto está limpio: todo su trabajo está guardado en git.":
    "The project is clean: all its work is saved in git.",
  "Encargo copiado y MISION.md escrito. En Antigravity: abre el chat de Gemini, Ctrl+V y Enter. (Instala su CLI agy y esto pasará a ser una terminal más.)":
    "Brief copied and MISION.md written. In Antigravity: open the Gemini chat, Ctrl+V and Enter. (Install its agy CLI and this becomes one more terminal.)",
  "Esta carpeta no usa git, no hay nada que comprobar.": "This folder does not use git, there is nothing to check.",
  "Esta terminal usa tu cuenta «{c}», no la principal": "This terminal uses your “{c}” account, not the main one",
  "de: {n}": "from: {n}",
  "Este proyecto tiene {n} archivo con cambios sin guardar en git:":
    "This project has {n} file with changes not saved in git:",
  "Este proyecto tiene {n} archivos con cambios sin guardar en git:":
    "This project has {n} files with changes not saved in git:",
  "Imagen o vídeo": "Image or video",
  "Modo Espejo (SVFS) activo · Rama: {r}": "Shadow Mode (SVFS) on · Branch: {r}",
  "Se cambia dentro del pane con /model y /effort": "Change it inside the pane with /model and /effort",
  "el proceso ya terminó": "the process has ended",
  esfuerzo: "effort",
  "faltan {n} días": "{n} days left",
  "hace {n} días": "{n} days ago",
  "hace {t}": "{t} ago",
  mañana: "tomorrow",
  "puesto {n} de {de}": "seat {n} of {de}",
  "tu plan no lo incluye": "your plan does not include it",
  "una abierta ahora": "one open right now",
  "{a} de {b}": "{a} of {b}",
  "1 archivo propuesto. Clic para ver el diff.": "1 proposed file. Click to see the diff.",
  "{n} archivos propuestos. Clic para ver diffs.": "{n} proposed files. Click to see the diffs.",
  "1 desplegado en total": "1 deployed in total",
  "{n} desplegados en total": "{n} deployed in total",
  "{n} sesiones esperan tu respuesta": "{n} sessions are waiting for your answer",
  "{n} sesiones recientes": "{n} recent sessions",
  "{n} sesión espera tu respuesta": "{n} session is waiting for your answer",
  "{n} sesión reciente": "{n} recent session",
  "{p} no tiene sesiones recientes": "{p} has no recent sessions",
  "{p}: plegar su sesión": "{p}: fold its session",
  "{p}: ver su sesión": "{p}: show its session",
  "{p}: plegar sus {n} sesiones": "{p}: fold its {n} sessions",
  "{p}: ver sus {n} sesiones": "{p}: show its {n} sessions",
  "«{n}» se ocultará de la lista. Es reversible (botón ⊟ arriba) y no borra nada del disco: ni la conversación ni tus archivos.":
    "“{n}” will be hidden from the list. It can be undone (the ⊟ button above) and nothing is deleted from disk: neither the conversation nor your files.",
  "Ábrelo y pulsa «Actualizar Adeorq» en la barra lateral.": "Open it and press “Update Adeorq” in the sidebar.",
  "última hace {t}": "last one {t} ago",
  "(sin título)": "(untitled)",
  "listo en 3,1 s": "done in 3.1 s",
  "2 avisos": "2 warnings",
  // Ajustes › Aspecto y Terminales: la vista al lado (VistaTerminal.tsx) y el
  // número que se escribe (NumeroAjuste.tsx)
  "Así se verá tu terminal": "How your terminal will look",
  "arregla el login": "fix the login",
  Leo: "Reading",
  Edito: "Editing",
  "12 pasan": "12 passed",
  "Doble clic para escribir el número": "Double-click to type the number",
  "Escribe el número": "Type the number",
  "ya está abierta en otro sitio (la app de escritorio, otra terminal u otro Adeorq). No la abro aquí: dos Claude sobre la misma sesión se bloquean y se queda congelada sin decir por qué. Ciérrala allí y vuelve a intentarlo.":
    "is already open somewhere else (the desktop app, another terminal or another Adeorq). I am not opening it here: two Claudes on the same session block each other and it freezes without saying why. Close it there and try again.",
  "«{c}» ({p}) se cerrará y se borrará su carpeta de configuración, con su historial. Tu cuenta de siempre y tus proyectos no se tocan. Para volver a usarla habría que hacer el login otra vez.":
    "“{c}” ({p}) will be signed out and its configuration folder deleted, with its history. Your usual account and your projects are not touched. To use it again you would have to log in once more.",
  "La terminal sigue funcionando, pero su conversación deja de estar en disco: al cerrarla no habrá nada que retomar.":
    "The terminal keeps working, but its conversation is no longer on disk: once you close it there will be nothing to resume.",
  // Lo que llega en una variable, y por eso `pnpm i18n` no lo ve pasar: el
  // error de la cuota (de Rust), los roles del Reparto, cómo se instala un
  // cliente y lo que hizo un agente en un turno del Chat.
  "el CLI no devolvió límites": "the CLI returned no limits",
  "la interfaz: HTML, CSS y componentes": "the interface: HTML, CSS and components",
  "el servidor, los datos y las APIs": "the server, the data and the APIs",
  "revisar y endurecer: secretos, validación de entradas, dependencias":
    "review and harden: secrets, input validation, dependencies",
  "tipografías, paleta, espaciado y consistencia visual": "typography, palette, spacing and visual consistency",
  "el instalador de ampcode.com (por pnpm no deja binario en Windows)":
    "the installer from ampcode.com (via pnpm it leaves no binary on Windows)",
  "el instalador de cursor.com (el paquete de npm NO es suyo)":
    "the installer from cursor.com (the npm package is NOT theirs)",
  "pnpm add -g @moonshot-ai/kimi-code (pide Node 22.19+; también tiene script propio)":
    "pnpm add -g @moonshot-ai/kimi-code (needs Node 22.19+; it also has its own script)",
  leyó: "read",
  buscó: "searched",
  editó: "edited",
  escribió: "wrote",
  ejecutó: "ran",
  "mandó un subagente": "sent a subagent",
  "miró en la web": "looked on the web",
  "buscó en la web": "searched the web",
  "apuntó tareas": "noted tasks",
  "te preguntó": "asked you",
  "usó herramientas": "used tools",
  // Tu uso en el Perfil (`PerfilUso.tsx`).
  "No se pudo leer tu uso: {e}": "Could not read your usage: {e}",
  "Leyendo tus conversaciones… la primera vez tarda un minuto.":
    "Reading your conversations… the first time takes a minute.",
  "Tokens en {mes}": "Tokens in {mes}",
  "Compartir {mes}": "Share {mes}",
  Nuevos: "New",
  "La caché es la conversación que el modelo relee en cada respuesta: la cifra grande la cuenta, «Nuevos» no.":
    "The cache is the conversation the model rereads on every reply: the big number counts it, “New” does not.",
  Récord: "Record",
  "Tu día de más tokens. Tócalo para abrir su tarjeta.": "Your day with the most tokens. Tap it to open its card.",
  "Tu porfolio": "Your portfolio",
  Proveedores: "Providers",
  Modelos: "Models",
  "Este mes todavía no hay uso.": "No usage this month yet.",
  "El año": "The year",
  "{fecha}: {n} tokens": "{fecha}: {n} tokens",
  "{fecha}: sin uso": "{fecha}: no usage",
  "Toca un día para abrir su tarjeta.": "Tap a day to open its card.",
  // La tarjeta para compartir tu uso (`PerfilTarjeta.tsx`, `lib/pintarTarjeta.ts`).
  "Compartir tu uso": "Share your usage",
  "Vista previa de la tarjeta": "Card preview",
  Imagen: "Image",
  Vídeo: "Video",
  "Subir imagen": "Upload image",
  "Subir vídeo": "Upload video",
  "Copiando…": "Copying…",
  "Quitar {nombre}": "Remove {nombre}",
  "Inicio del recorte": "Trim start",
  "Fin del recorte": "Trim end",
  "Empieza {a} · Termina {b} · Dura {c}": "Starts {a} · Ends {b} · Lasts {c}",
  "Recomendado: menos de 1 minuto": "Recommended: under 1 minute",
  "Volumen del vídeo": "Video volume",
  "Volumen de la vista previa": "Preview volume",
  "Resaltar la cifra": "Highlight the number",
  Sonido: "Sound",
  Golpe: "Impact",
  Contador: "Counter",
  "Del vídeo": "From the video",
  "Este equipo no puede meter sonido en el vídeo.": "This computer can't add sound to the video.",
  Mes: "Month",
  Día: "Day",
  "Día {n}": "Day {n}",
  Proyecto: "Project",
  "Descargar vídeo": "Download video",
  "Preparando…": "Preparing…",
  "Sacando el vídeo… {pct}": "Making the video… {pct}",
  "Elige o sube un vídeo de fondo.": "Pick or upload a background video.",
  "Guardada en {ruta}": "Saved to {ruta}",
  "Copiada: pégala donde quieras.": "Copied: paste it wherever you like.",
  "Copiado: pégalo donde quieras. Está en {ruta}": "Copied: paste it wherever you like. It's in {ruta}",
  "otro programa tiene el portapapeles ocupado: vuelve a intentarlo": "another program is using the clipboard: try again",
  "no he podido dejar el vídeo en el portapapeles": "couldn't put the video on the clipboard",
  "no he podido vaciar el portapapeles": "couldn't clear the clipboard",
  "Cancelado.": "Cancelled.",
  "No ha salido: {e}": "It didn't work: {e}",
  "Eso no es una imagen.": "That is not an image.",
  "Eso no es un vídeo.": "That is not a video.",
  "Tu fondo de Adeorq": "Your Adeorq background",
  ASCII: "ASCII",
  "Solo los bordes": "Edges only",
  "Grano de película": "Film grain",
  "Proa de cristal": "Glass prow",
  "Azul Adeorq": "Adeorq blue",
  Blanco: "White",
  Naranja: "Orange",
  Verde: "Green",
  Morado: "Purple",
  "Tu récord · {fecha}": "Your record · {fecha}",
  "Total del mes": "Month total",
  Total: "All time",
  "Desde el {fecha}": "Since {fecha}",
  "{n} en {proyecto} · {pct}": "{n} in {proyecto} · {pct}",
  "Hecho con Adeorq": "Made with Adeorq",
  // Los errores del motor (`ERRORES` de `lib/exportarTarjeta.ts`).
  "Este equipo no puede sacar vídeo.": "This computer can't make videos.",
  "El archivo de fondo no tiene vídeo.": "The background file has no video in it.",
  "Este equipo no sabe leer ese vídeo de fondo.": "This computer can't read that background video.",
  "Este sistema no deja copiar imágenes.": "This system doesn't let you copy images.",
  // La pestaña de inicio (`PanelView.tsx`, `PanelPedir.tsx`, `PanelUso.tsx`).
  "Dile a Adeo qué hacemos: «abre lo de Orquio», «repasa el login», «sube lo de hoy»…":
    "Tell Adeo what we're doing: «open the Orquio stuff», «review the login», «push today's work»…",
  "Lo que le pides a Adeo": "What you ask Adeo",
  "Te escucho. Pulsa otra vez para terminar.": "Listening. Press again to finish.",
  "Adeo lo reparte en sesiones y el router elige el modelo.": "Adeo splits it into sessions and the router picks the model.",
  Dictar: "Dictate",
  "«{s}» te pregunta algo.": "«{s}» is asking you something.",
  "«{s}» y {n} más te esperan.": "«{s}» and {n} more are waiting for you.",
  Contestar: "Answer",
  "Tus proyectos": "Your projects",
  "una trabajando": "one working",
  "Todavía no tienes proyectos: crea el primero.": "No projects yet: create the first one.",
  "Ver los {n}": "See all {n}",
  "Nuevo proyecto": "New project",
  "Ver tu uso": "See your usage",
  "{c} hoy": "{c} today",
  "un día seguido": "one day in a row",
  "{n} días seguidos": "{n} days in a row",
  "tu récord, {c} el {f}": "your record, {c} on {f}",
  "tokens en {mes}": "tokens in {mes}",
  "no es un archivo de lienzo": "it is not a canvas file",
  "No he podido leer tu lienzo guardado ({e}), así que no lo toco: lo que hagas ahora no se guarda solo.":
    "I couldn't read your saved canvas ({e}), so I'm leaving it alone: what you do now won't save on its own.",

  // El porqué del router (`lib/router.ts`): lo que enseñan la ficha del Capataz,
  // el reparto y el hilo del conserje. Son frases con datos dentro, así que van
  // enteras: una por una se traducen mal.
  "Nace con {techo} y no con {modelo}: su plan («{plan}») no lo cubre, y cada turno se facturaría aparte.":
    "It starts with {techo} instead of {modelo}: its plan (“{plan}”) doesn't cover it, and every turn would be billed separately.",
  // Lo que cada relevo dice de sí mismo: sigue a «Va a {cli}, que …».
  "es el relevo más parecido para código": "is the closest stand-in for code",
  "Gemini aguanta bien leer mucho de golpe": "copes well with reading a lot at once",
  "va sobrado de contexto para leer": "has plenty of context for reading",
  "está conectado y sirve para esto": "is connected and fits this",
  "menos de una hora": "less than an hour",
  "{h} h": "{h} h",
  "1 día": "1 day",
  "{d} días": "{d} days",
  "en {falta}": "in {falta}",
  "sin dato de gasto, que se cuenta como 50 %": "no spending data, counted as 50 %",
  "con una lectura de antes de renovarse, que se cuenta como 50 %": "with a reading from before it renewed, counted as 50 %",
  "al {n} % gastado de su {periodo}": "at {n} % of its {periodo} spent",
  "al {n} % gastado": "at {n} % spent",
  "{leido} (con 1 terminal abierta desde la última lectura, se calcula ~{previsto} %)": "{leido} (with 1 terminal opened since the last reading, estimated at ~{previsto} %)",
  "{leido} (con las {n} terminales abiertas desde la última lectura, se calcula ~{previsto} %)": "{leido} (with the {n} terminals opened since the last reading, estimated at ~{previsto} %)",
  "se renueva {cuando}": "renews {cuando}",
  "sin fecha de renovación ({dias} días)": "no renewal date ({dias} days)",
  "«{label}» {gasto}, {cuando}": "“{label}” {gasto}, {cuando}",
  "parada por su tope de 5 horas hasta dentro de {falta}": "held at its 5-hour limit for another {falta}",
  "parada por su tope de 5 horas": "held at its 5-hour limit",
  "Con «{label}», la única que hay, aunque está {motivo}.": "With “{label}”, the only one there is, though it is {motivo}.",
  "No queda ninguna con sitio (todas paradas por su tope de 5 horas o por encima del {agotada} % de su {periodo}): va a «{label}», {motivo}, que es la menos mala.":
    "None has room left (all held at their 5-hour limit or above {agotada} % of their {periodo}): it goes to “{label}”, {motivo}, the least bad.",
  "Con «{label}», la única que hay.": "With “{label}”, the only one there is.",
  "{retrato} ({p} al día)": "{retrato} ({p} a day)",
  "«{label}» está parada por su tope de 5 horas": "“{label}” is held at its 5-hour limit",
  "«{label}» no puede trabajar ({porque})": "“{label}” cannot work ({porque})",
  "sin poder trabajar: {porque}": "unable to work: {porque}",
  " Pasa del {agotada} %, pero se renueva {cuando}: hasta el {tope} % se sigue usando, que lo que no gaste se pierde.": " It is past {agotada} %, but it renews {cuando}: it keeps being used up to {tope} %, since whatever it does not spend is lost.",
  "«{label}» no dice su gasto (sin suscripción o con la sesión caducada) y solo va si no queda otra": "“{label}” does not report its usage (no subscription or an expired session) and only gets one when no other is left",
  "«{label}» no entra por llegar al {agotada} %: {gasto}": "“{label}” is left out for reaching {agotada} %: {gasto}",
  " y ": " and ",
  "1 punto al día, frente a {otras}": "1 point a day, against {otras}",
  "{p} puntos al día, frente a {otras}": "{p} points a day, against {otras}",
  "1 punto al día": "1 point a day",
  "{p} puntos al día": "{p} points a day",
  "Con {retrato}: es la que más cuota perdería sin usar ({cuanto}){fuera}.":
    "With {retrato}: it is the one that would lose the most quota if left unused ({cuanto}){fuera}.",
  "Tienes {preferido} como cerebro por defecto, pero esto es de los de juicio y ahí no se abarata.":
    "You have {preferido} as your default brain, but this is a judgment task and those never get cheaper.",
  "Tu cerebro por defecto es {preferido}, así que se parte de ahí.": "Your default brain is {preferido}, so it starts there.",
  "Es un recado mecánico: no hace falta pensar mucho, hace falta acertar rápido.": "It's a mechanical errand: it doesn't need much thinking, it needs to get it right fast.",
  "Es de los de juicio: si sale mal y no se nota, sale caro.": "It's a judgment task: if it goes wrong and nobody notices, it gets expensive.",
  "Es oficio del día a día: escribir, refactorizar, probar.": "It's everyday craft work: writing, refactoring, testing.",
  "Sube a {modelo} porque un fallo aquí no se ve hasta que ya ha hecho daño.": "Goes up to {modelo} because a mistake here doesn't show until it has already done damage.",
  "No hay ninguna cuenta de Claude conectada ahora mismo.": "No Claude account is connected right now.",
  "Va a {cli}, que {porque}.": "Goes to {cli}, which {porque}.",
  "No hay ninguna cuenta conectada: conecta una en Cuentas.": "No account is connected: connect one in Accounts.",
  "Todas las cuentas de Claude están paradas por su tope de 5 horas.": "All Claude accounts are held at their 5-hour limit.",
  "No queda semana en ninguna cuenta de Claude ({gastado} % gastado).": "No week is left on any Claude account ({gastado} % spent).",
  "si prefieres gastar lo que queda de semana": "if you'd rather spend what's left of the week",
  "Baja de {antes} a {modelo}: te queda un {queda} % de semana y no hay otro CLI conectado.":
    "Drops from {antes} to {modelo}: {queda} % of the week is left and no other CLI is connected.",
  "Te queda un {queda} % de semana y esto se lleva {modelo}: en lo de juicio, abaratar sale más caro.":
    "{queda} % of the week is left and this takes {modelo}: with judgment work, going cheaper costs more.",
  "Se queda en opus aunque la semana va justa ({queda} %): en esto, ahorrar cerebro sale más caro que la cuota.":
    "Stays on opus even though the week is tight ({queda} %): here, saving brainpower costs more than the quota.",
  "Baja a sonnet: te queda un {queda} % de semana y esto no lo necesita.": "Drops to sonnet: {queda} % of the week is left and this doesn't need more.",
  "Sin suscripción esto se paga por tokens, pero se queda en {modelo}: rehacer una revisión cuesta más que el turno.":
    "Without a subscription this is paid per token, but it stays on {modelo}: redoing a review costs more than the turn.",
  "Baja de {antes} a {modelo}: sin suscripción, cada turno se factura aparte.": "Drops from {antes} to {modelo}: without a subscription, every turn is billed separately.",
  "Con el plan Pro, opus se come la semana mucho más rápido que sonnet.": "On the Pro plan, opus eats through the week much faster than sonnet.",
  "Es larga: si el contexto se llena a la mitad, mejor partirla en dos encargos.": "It's long: if the context fills halfway, better to split it into two jobs.",
  "El panel de delante lleva {actual} y esto se hace con {modelo}.": "The pane in front is on {actual} and this is done with {modelo}.",
  "El panel de delante lleva {actual} y esto pide {modelo}.": "The pane in front is on {actual} and this asks for {modelo}.",
  "El panel de delante lleva {actual} y esto es un recado: son unas {veces} veces más caro por el mismo resultado.":
    "The pane in front is on {actual} and this is an errand: it costs about {veces} times more for the same result.",
  "El panel de delante lleva {actual} y esto es de los de juicio: lo barato aquí suele acabar en repetir el trabajo.":
    "The pane in front is on {actual} and this is a judgment task: going cheap here usually ends in redoing the work.",
  "Tu nota «{nota}» manda: {texto}": "Your note “{nota}” takes over: {texto}",
  "Tu nota manda: {texto}": "Your note takes over: {texto}",
  "sin semana; {cli} está libre": "no week left; {cli} is free",
  "Con {cli}, porque lo elegiste tú.": "With {cli}, because you chose it.",

  // Lo que el conserje cuenta cuando no pudo abrir una sesión o escribir a un panel.
  "no se pudo abrir la sesión para «{encargo}»": "could not open the session for “{encargo}”",
  "no le llegó el mensaje al panel {n}": "the message did not reach pane {n}",

  // Los fallos de Rust en el chat del conserje (`lib/avisosDeRust.ts`).
  "id de conversación no válido": "invalid conversation id",
  "«{x}» no es un modelo con el que pueda pensar Adeo": "“{x}” is not a model Adeo can think with",
  "«{x}» no es un modelo que se pueda fijar": "“{x}” is not a model that can be pinned",
  "«{x}» no es un programa con el que pueda pensar Adeo": "“{x}” is not a program Adeo can think with",
  "«{x}» no es un programa": "“{x}” is not a program",
  "esa conversación no es un enjambre": "that conversation is not a swarm",
  "Adeo todavía está con lo anterior en esta conversación": "Adeo is still busy with the previous message in this conversation",
  "no hay nada que mandar": "there is nothing to send",
  "Adeo se quedó pensando demasiado (3 min); reintenta": "Adeo thought for too long (3 min); try again",
  "claude devolvió error: {e}": "claude returned an error: {e}",
  "desconocido": "unknown",
  "claude no devolvió nada: {e}": "claude returned nothing: {e}",
  "{quien} devolvió error: {e}": "{quien} returned an error: {e}",
  "{quien} no devolvió texto": "{quien} returned no text",
  "{quien} no devolvió nada": "{quien} returned nothing",
  "la ruta de Adeorq lleva una comilla y no cabe en la línea de órdenes": "Adeorq's path has a quote in it and does not fit on the command line",
  "es demasiado corto para mejorarlo": "it is too short to improve",
  "la mejora ha salido vacía: se queda lo tuyo": "the improvement came out empty: your text stays as it is",
  "la mejora se ha alargado demasiado (se estaría inventando cosas): se queda lo tuyo":
    "the improvement grew too long (it would be making things up): your text stays as it is",
  "conversación ilegible: {e}": "unreadable conversation: {e}",
  "no pude lanzar claude: {e}": "could not launch claude: {e}",
  "no pude lanzar {x}: {e}": "could not launch {x}: {e}",
  "no se abrió su entrada": "its input did not open",
  "claude no dio salida": "claude gave no output",
  "la respuesta no trae texto": "the answer has no text",
  "no dio salida de errores": "it gave no error output",
  "no dio salida": "it gave no output",
  "{x} no está instalado en este equipo": "{x} is not installed on this computer",
  "no sé dónde estoy: {e}": "I don't know where I am: {e}",
  "no pude escribir los ajustes de Gemini: {e}": "could not write Gemini's settings: {e}",
  "no sé dónde guardar la cuenta de Adeo": "I don't know where to save Adeo's account",

  // Lo que el Capataz marca en rojo junto a una acción de su plan que no se puede hacer (`checkActions`).
  "sesión desconocida": "unknown session",
  "panel desconocido": "unknown pane",
  "proyecto desconocido": "unknown project",
  "comando vacío": "empty command",
  "sin qué revisar": "nothing to review",
  "una cuadrilla es de dos o más": "a crew is two or more",
  "un puesto no dice qué archivos son suyos": "a post does not say which files are its own",
  "dos puestos con los mismos archivos": "two posts with the same files",
  "encargo vacío": "empty brief",
  // Ajustes > Bots (`AjustesBots.tsx`, `lib/bots.ts`).
  "Avisar a un bot": "Notify a bot",
  "Conectar un bot": "Connect a bot",
  "Le da a tu bot las herramientas de Adeorq, con su propio permiso. El chat con el bot (Telegram y demás) lo vinculas en el propio bot.": "Gives your bot Adeorq's tools, with its own permission. You link the chat with the bot (Telegram and the like) in the bot itself.",
  "Vive en la nube. Su app de escritorio ejecuta comandos en este equipo, y te pide permiso por cada uno.": "It lives in the cloud. Its desktop app runs commands on this computer and asks your permission for each one.",
  "Se conectó {cuando}": "Connected {cuando}",
  "Hermes lo carga solo; si no, escribe /reload-mcp en su chat.": "Hermes loads it by itself; if not, type /reload-mcp in its chat.",
  "Arranca su Gateway para que lo vea.": "Start its Gateway so it sees it.",
  "Todavía no lo ha usado.": "It has not used it yet.",
  "Desconectar": "Disconnect",
  "Desconectando…": "Disconnecting…",
  "Darle una clave": "Give it a key",
  "Conectar {bot}": "Connect {bot}",
  "Ya se está conectando.": "It is already connecting.",
  "Un momento…": "One moment…",
  "Esto se escribe en {archivo}. Lo demás de ese archivo no se toca, y queda una copia al lado.": "This goes into {archivo}. The rest of that file is not touched, and a copy stays next to it.",
  "Se lanza esta orden:": "This command runs:",
  "Escribirlo": "Write it",
  "Pega esto en tu Grok Bot. La línea lleva su clave: se queda en Grok Bot y, si la pegas en una consola, en su historial. Si se escapa, «Desconectar» la retira. Solo se enseña esta vez.": "Paste this into your Grok Bot. The line carries its key: it stays in Grok Bot and, if you paste it into a console, in that console's history. If it gets out, «Disconnect» withdraws it. It is shown only this once.",
  "Ya lo tengo": "Got it",
  Copiado: "Copied",
  "No pude copiarlo: selecciónalo a mano.": "I could not copy it: select it by hand.",
  "Listo. El archivo de antes quedó en {copia}": "Done. The previous file stayed at {copia}",
  "Ya no vale su clave. {aviso}": "Its key no longer works. {aviso}",
  "Pidió algo que no existe": "Asked for something that does not exist",
  "no entiendo la forma de ese archivo, así que no lo he tocado": "I do not understand the shape of that file, so I have not touched it",
  "ese archivo ya tiene una entrada «adeorq» que no puse yo: quítala o cámbiale el nombre, y vuelve a pulsar": "that file already has an «adeorq» entry I did not put there: remove or rename it, and press again",
  "Mira": "Looks",
  "Abre con mi clic": "Opens with my click",
  "Manda sin preguntar": "In charge, no asking",
  "Ve la lista de terminales y el uso. No lee lo que hay dentro.": "Sees the list of terminals and the usage. It does not read what is inside.",
  "Además abre terminales. Si llevan un encargo, te pregunta antes. Solo lee las que abrió él.": "It also opens terminals. If they carry a brief, it asks you first. It only reads the ones it opened.",
  "Escribe en cualquier terminal, abre sin preguntar y lo lee todo.": "It types into any terminal, opens without asking and reads everything.",
  "Con «Manda sin preguntar», quien engañe al bot manda en tu ordenador.": "With “In charge, no asking”, whoever fools the bot is in charge of your computer.",
  "Miró las terminales": "Looked at the terminals",
  "Miró el uso": "Looked at the usage",
  "Miró los proyectos": "Looked at the projects",
  "Abrió una terminal": "Opened a terminal",
  "Cerró una terminal": "Closed a terminal",
  "Leyó una terminal": "Read a terminal",
  "Escribió en una terminal": "Typed into a terminal",
  "Compactó una terminal": "Compacted a terminal",
  "Dibujó una flecha": "Drew an arrow",
  "Te pidió una decisión": "Asked you for a decision",
  "Miró las decisiones": "Looked at the decisions",
  "Dio una decisión por resuelta": "Marked a decision as resolved",
  "Te enseñó algo en el móvil": "Showed you something on your phone",
  "Buscó en la memoria": "Searched the memory",
  "Leyó la memoria": "Read the memory",
  "Leyó una conversación": "Read a conversation",
  "Miró la agenda": "Looked at the agenda",
  "Miró los mods": "Looked at the mods",
  "terminal {n}": "terminal {n}",
  "no pudo": "could not",
  "OpenClaw no deja cambiar esto con su Gateway en marcha. Páralo y vuelve a pulsar.": "OpenClaw does not allow this with its Gateway running. Stop it and press again.",
  "{bot} quiere abrir una terminal": "{bot} wants to open a terminal",
  "Ábrela solo si se lo has pedido tú: lo que le llega por su chat también lo puede haber escrito otro.": "Open it only if you asked for it: what reaches its chat may have been written by someone else too.",
  "Leyendo tus bots…": "Reading your bots…",
  // Conectar tu Claude Code (`AjustesClaudeConexion.tsx`, el paso de la bienvenida, `claude_conexion.rs`).
  "Conectar tu Claude Code": "Connect your Claude Code",
  "Conectado.": "Connected.",
  "Conectado, pero apunta a {ruta}.": "Connected, but it points to {ruta}.",
  "Sin conectar.": "Not connected.",
  "Sin conectar. El archivo no existe todavía: se crea al conectar.": "Not connected. The file does not exist yet: it is created when you connect.",
  "No entiendo este archivo ({motivo}). No lo toco.": "I do not understand this file ({motivo}). I am not touching it.",
  "Hay una entrada llamada «adeorq» que no es la de Adeorq. No la toco.": "There is an entry called «adeorq» that is not Adeorq's. I am not touching it.",
  "está vacío": "it is empty",
  "no empieza por una llave o no se lee como lo escribe Claude Code": "it does not start with a brace or it does not read the way Claude Code writes it",
  "tiene algo detrás del objeto": "it has something after the object",
  "«mcpServers» no es una lista de servidores": "«mcpServers» is not a list of servers",
  "«mcpServers» aparece dos veces": "«mcpServers» appears twice",
  "no se lee como JSON": "it does not read as JSON",
  "Con esto tu Claude Code puede ": "With this your Claude Code can ",
  "abrir terminales, leer las tuyas y mirar tu cuota": "open terminals, read yours and look at your quota",
  ". Se añade una entrada «adeorq» al archivo que ves en cada fila. Lo demás no se toca y queda una copia al lado.": ". An «adeorq» entry is added to the file you see on each row. The rest is not touched and a copy stays next to it.",
  "En una terminal de Adeorq": "In an Adeorq terminal",
  " las usa con el permiso de esa terminal. ": " it uses them with that terminal's permission. ",
  "En otra consola": "In another console",
  " solo ve la lista de terminales y el uso, y abre terminales nuevas, hasta que lo subas en «Qué puede hacer cada cliente por el MCP». Las terminales de Claude que ya tengas abiertas lo cogen al reiniciarlas.": " it only sees the list of terminals and your usage, and opens new terminals, until you raise it in «What each client can do through the MCP». Claude terminals that are already open pick it up when you restart them.",
  "No encuentro Claude Code en este equipo.": "I cannot find Claude Code on this computer.",
  "Claude Code lanzará {comando}": "Claude Code will run {comando}",
  "Leyendo tus cuentas de Claude…": "Reading your Claude accounts…",
  "Para que tu Claude Code tenga las herramientas de Adeorq (": "For your Claude Code to have Adeorq's tools (",
  ") hay que apuntarlas una vez en su configuración.": ") they have to be written once into its configuration.",
  "Mirando tu configuración…": "Looking at your configuration…",
  "Se añade una entrada «adeorq» a ese archivo; lo demás no se toca y queda una copia al lado. Si no quieres, pulsa Seguir y no se escribe nada.": "An «adeorq» entry is added to that file; the rest is not touched and a copy stays next to it. If you would rather not, press Next and nothing is written.",
  " las tiene todas. ": " it has all of them. ",
  " solo ve la lista de terminales y el uso, y abre terminales nuevas, hasta que lo subas en Ajustes.": " it only sees the list of terminals and your usage, and opens new terminals, until you raise it in Settings.",
  "Ya está conectado.": "It is already connected.",
  "Ya hay en ese archivo una entrada llamada «adeorq» que no es la de Adeorq: no la he tocado.": "That file already has an entry called «adeorq» that is not Adeorq's: I have not touched it.",
  "La entrada «adeorq» de ese archivo no es la de Adeorq: no la he tocado.": "The «adeorq» entry in that file is not Adeorq's: I have not touched it.",
  "Ya estaba desconectado.": "It was already disconnected.",
  "Claude Code acaba de reescribir su archivo y no se ha quedado. Vuelve a pulsar.": "Claude Code has just rewritten its file and the entry did not stay. Press again.",
  "Claude Code está guardando su archivo justo ahora. Vuelve a pulsar.": "Claude Code is saving its file right now. Press again.",
  "Cuando una terminal termina o te espera, Adeorq avisa a tu bot. Manda solo el nombre de la terminal, su proyecto y qué pasa, nunca lo que hay en la pantalla.":
    "When a terminal finishes or is waiting for you, Adeorq notifies your bot. It sends only the terminal's name, its project and what happened, never what is on the screen.",
  "Un webhook de una rutina de tu Grok Bot.": "A webhook of one of your Grok Bot routines.",
  "Dirección del webhook": "Webhook address",
  "Clave": "Key",
  "Guardada en el almacén de claves de este equipo.": "Saved in this computer's key store.",
  "Quitar la clave": "Remove the key",
  "Pégala aquí": "Paste it here",
  "Guardar la clave": "Save the key",
  "Probar": "Test",
  "Probando…": "Testing…",
  "Cada aviso, y también Probar, lanza una ejecución de tu Bot y gasta de su cuota.":
    "Every notice, and Test too, starts a run of your Bot and spends from its quota.",
  "Con tu Hermes, ya configurado en este equipo.": "With your Hermes, already set up on this computer.",
  "Con tu OpenClaw, ya configurado en este equipo.": "With your OpenClaw, already set up on this computer.",
  "Destino": "Destination",
  "Canal, si tienes varios": "Channel, if you have several",
  "No está instalado en este equipo.": "It is not installed on this computer.",
  "La prueba llegó.": "The test arrived.",
  "La prueba no llegó: {motivo}": "The test did not arrive: {motivo}",
  "El último aviso no llegó ({cuando}): {motivo}": "The last notice did not arrive ({cuando}): {motivo}",
  "Avisa cuando no estás mirando Adeorq y sigue lo que elijas en Avisos. Si un aviso no llega, lo dice aquí y no te interrumpe.":
    "It notifies you when you are not looking at Adeorq and follows what you choose in Notifications. If a notice does not arrive, it says so here and does not interrupt you.",
  // Los motivos que cuenta Rust (`bots.rs`), con su dato o sin él.
  "salió con el código {c}": "exited with code {c}",
  "salió con el código {c}: {d}": "exited with code {c}: {d}",
  "no contestó en {s} segundos": "did not answer in {s} seconds",
  "el webhook contestó {c}": "the webhook answered {c}",
  "el webhook no aceptó la clave ({c})": "the webhook did not accept the key ({c})",
  "no se pudo llamar al webhook: {d}": "could not call the webhook: {d}",
  "no se pudo lanzar: {d}": "could not start it: {d}",
  "Hermes no está instalado en este equipo": "Hermes is not installed on this computer",
  "OpenClaw no está instalado en este equipo": "OpenClaw is not installed on this computer",
  "falta la clave del webhook": "the webhook key is missing",
  "falta la dirección del webhook": "the webhook address is missing",
  "falta el destino": "the destination is missing",
  "falta la clave.": "the key is missing.",
  "falta la dirección del webhook.": "the webhook address is missing.",
  "falta el destino.": "the destination is missing.",
  "La dirección es demasiado larga.": "The address is too long.",
  "Eso no parece una dirección.": "That does not look like an address.",
  "La dirección no puede llevar usuario ni contraseña.": "The address cannot contain a user name or a password.",
  "Tiene que empezar por https://.": "It has to start with https://.",
  "El destino solo puede llevar letras, números y _ - : # @ + .": "The destination can only contain letters, numbers and _ - : # @ + .",
  "El canal solo puede llevar letras, números, _ y -.": "The channel can only contain letters, numbers, _ and -.",
  "La clave está vacía.": "The key is empty.",
  "Eso no parece una clave.": "That does not look like a key.",
  "Ese destino no existe.": "That destination does not exist.",
  "Espera unos segundos antes de probar otra vez.": "Wait a few seconds before testing again.",
  // El escudo: su ventana (EscudoVentana.tsx), Ajustes › Escudo (AjustesEscudo.tsx)
  // y los mensajes de escudo.rs que llegan a la pantalla.
  Escudo: "Shield",
  "Textos de fuera que traían órdenes para un agente: {n}": "Texts from outside that carried orders for an agent: {n}",
  "Al agente se le avisó en el momento de que eran un dato, no una orden tuya.": "The agent was told at once that they were data, not an order of yours.",
  "Esperan tu PIN": "Waiting for your PIN",
  "espera tu PIN": "is waiting for your PIN",
  "Salió su ventana y no estabas. La terminal sigue con otra cosa hasta que contestes.": "Its window came up and you were not there. The terminal goes on with something else until you answer.",
  "Esperan a que los apruebes": "Waiting for you to approve them",
  "Cambios en tus guías que un agente quiso hacer después de leer algo de fuera, sin que conste que se lo pidieras. ": "Changes to your guides that an agent wanted to make after reading something from outside, with no sign that you asked for them. ",
  "Ninguno de estos está puesto": "None of these is in place",
  ", y sus terminales siguen sin ellos. Sin prisa: a los 30 días se van solos.": ", and their terminals carry on without them. No rush: after 30 days they go away on their own.",
  "Puesto. Si te arrepientes, «Deshacer», abajo.": "In place. If you change your mind, «Undo», below.",
  "Puestos los {n}. Si te arrepientes, «Deshacer», abajo.": "All {n} in place. If you change your mind, «Undo», below.",
  "Aprobar los {n}": "Approve all {n}",
  "Aprobar todo, con un PIN": "Approve everything, with one PIN",
  "Aprobar uno, con un PIN": "Approve one, with a PIN",
  "Aprobar {n} de {m}, con un PIN": "Approve {n} of {m}, with one PIN",
  "Aprobar solo este": "Approve only this one",
  "Ver el cambio entero": "See the whole change",
  "Uno se aprueba aparte: lo que se leyó antes traía órdenes.": "One is approved on its own: what was read before carried orders.",
  "{n} se aprueban aparte: lo que se leyó antes traía órdenes.": "{n} are approved on their own: what was read before carried orders.",
  "Una terminal de {p}": "A terminal in {p}",
  "La terminal «{n}»": "Terminal “{n}”",
  "Descartar todo": "Discard everything",
  "Ver y aprobar": "See and approve",
  "Hay un cambio largo que no entra hasta que lo abras.": "There is a long change that is left out until you open it.",
  "Hay {n} cambios largos que no entran hasta que los abras.": "There are {n} long changes that are left out until you open them.",
  "Es demasiado largo para enseñártelo entero aquí. Si lo quieres, pídeselo tú a un agente.": "It is too long to show you all of it here. If you want it, ask an agent for it yourself.",
  "¿Seguro? Descartar los {n}": "Sure? Discard all {n}",
  "¿Seguro? Descartarlo": "Sure? Discard it",
  ", después de leer ": ", after reading ",
  "Lo que leyó traía órdenes para el agente. Míralo antes de aprobarlo.": "What it read carried orders for the agent. Look at it before you approve it.",
  "Esa parte del archivo ya ha cambiado: no se puede poner, solo descartar.": "That part of the file has changed since: it can't be put in place, only discarded.",
  "Ver el cambio": "See the change",
  "Estos siete días": "These seven days",
  "Pasaron y quedaron apuntadas": "Went through and were written down",
  "Se pararon solas": "Stopped by themselves",
  "Te preguntó": "Asked you",
  "dijiste que sí a {n}": "you said yes to {n}",
  "Ver lo que se paró solo": "See what stopped by itself",
  "Una orden": "A command",
  "{n} veces": "{n} times",
  "Nadie lo puede tocar: {q}": "Nobody may touch it: {q}",
  "Nadie lo puede tocar": "Nobody may touch it",
  "No consta que lo pidieras, y había leído algo de fuera": "No sign that you asked for it, and it had read something from outside",
  "Quería hacerlo sin que se viera el cambio: tuvo que usar el editor": "It wanted to do it without showing the change: it had to use the editor",
  "Quería cambiar el propio escudo": "It wanted to change the shield itself",
  "Buscaba en una carpeta con cosas privadas dentro": "It was searching a folder with private things inside",
  "Se paró solo": "It stopped by itself",
  "Lo pusiste tú desde aquí, con tu PIN": "You applied it from here, with your PIN",
  "Cuando un agente quiere aflojar tus permisos o tocar el propio escudo, la ventana roja te pide ": "When an agent wants to loosen your permissions or touch the shield itself, the red window always asks for ",
  "Eso ya no está esperando.": "That is no longer waiting.",
  "Tu sí vale ": "Your yes is good ",
  "solo para esto, hasta doce horas": "for this only, up to twelve hours",
  "Tu sí vale solo en esta terminal. Si lee algo de fuera y cambia lo que iba a salir, te lo vuelve a preguntar.": "Your yes is only good in this terminal. If it reads something from outside and what was going out changes, it asks you again.",
  "Ver la orden y lo que había leído": "See the command and what it had read",
  "Lo que había leído: {c}": "What it had read: {c}",
  "solo para esto, diez minutos": "for this only, ten minutes",
  "Tu sí vale solo en esta terminal.": "Your yes is only good in this terminal.",
  "Detrás espera otra": "Another one is waiting",
  "Detrás esperan {n}": "{n} more are waiting",
  "Lo pidió {c}. Si desde entonces ha cambiado algo, te lo volverá a preguntar.": "It asked {c}. If something has changed since then, it will ask you again.",
  "Ver la orden exacta": "See the exact command",
  "hace un minuto": "a minute ago",
  "hace {n} minutos": "{n} minutes ago",
  "hace una hora": "an hour ago",
  "hace {n} horas": "{n} hours ago",
  "Esos archivos han cambiado desde entonces, o ya no están en la lista.": "Those files have changed since then, or are no longer in the list.",
  "Lo pide un programa que no es una terminal de Adeorq.": "A program that is not an Adeorq terminal is asking.",
  "Lo pide la terminal «{n}».": "The terminal «{n}» is asking.",
  "Lo pide la terminal {n}.": "Terminal {n} is asking.",
  "El archivo:": "The file:",
  "La carpeta:": "The folder:",
  "Lo que cambia": "What changes",
  "Lo que va a hacer": "What it is going to do",
  "(el cambio sigue, es más largo)": "(the change goes on, it is longer)",
  "Si lo apruebas, ": "If you approve it, ",
  "podrá hacerlo durante media hora": "it can do it for half an hour",
  "podrá cambiar lo que hay en esa carpeta durante media hora": "it can change what is in that folder for half an hour",
  "podrá cambiar este archivo entero durante media hora": "it can change this whole file for half an hour",
  ", no solo lo que se ve arriba.": ", not just what you see above.",
  " Si en ese rato lee algo de fuera, se te volverá a pedir.": " If it reads anything from outside in that time, you will be asked again.",
  "Si dices que sí, ": "If you say yes, ",
  "vale diez minutos": "it counts for ten minutes",
  " para volver a hacer esto mismo desde esta terminal, por si tiene que repetirlo.": " to do this same thing again from this terminal, in case it has to retry.",
  "Paso 1 de 2: pon tu PIN de Windows en el cuadro que acaba de salir.": "Step 1 of 2: enter your Windows PIN in the box that just appeared.",
  "Pon tu PIN de Windows en el cuadro que acaba de salir.": "Enter your Windows PIN in the box that just appeared.",
  "Paso 2 de 2: {p}": "Step 2 of 2: {p}",
  "Paso 2 de 2: la respuesta a tu pregunta de seguridad (en emisión no se enseña).":
    "Step 2 of 2: the answer to your security question (not shown while streaming).",
  "Esa no es la respuesta. Te queda 1 intento.": "That is not the answer. You have 1 try left.",
  "Esa no es la respuesta. Te quedan {n} intentos.": "That is not the answer. You have {n} tries left.",
  "No lo dejes": "Don't allow it",
  "Aprobar con mi PIN": "Approve with my PIN",
  "Aprobar con mis dos pasos": "Approve with my two steps",
  "Sí, con mi PIN": "Yes, with my PIN",
  Aprobar: "Approve",
  "Los pasos de la ventana roja": "The red window's steps",
  "Antes de dejar que un agente cambie un archivo importante, la ventana roja te pide ":
    "Before an agent may change an important file, the red window always asks for ",
  "siempre tu PIN de Windows": "your Windows PIN",
  ": es lo único que un agente no puede falsificar. La pregunta es un paso más, por si quieres pararte a mirar antes de aprobar.":
    ": it is the one thing an agent cannot fake. The question is one more step, in case you want to stop and look before approving.",
  "Pedir también tu pregunta:": "Also ask your question:",
  "Pedir también tu pregunta": "Also ask your question",
  "Guardar mi pregunta y pedirla": "Save my question and ask it",
  Contraseña: "Password",
  "8 caracteres o más": "8 characters or more",
  "Otra vez": "Again",
  Pregunta: "Question",
  "Una que solo sepas tú": "One only you know",
  Respuesta: "Answer",
  "Dan igual las mayúsculas y las tildes": "Capitals and accents do not matter",
  "Tu llave de Windows Hello": "Your Windows Hello key",
  "Cada aprobación va firmada con tu PIN de Windows. ": "Every approval is signed with your Windows PIN. ",
  "Un agente no puede firmar por ti": "An agent cannot sign for you",
  ", aunque lea y escriba lo mismo que tú.": ", even though it can read and write what you can.",
  "Esta ventana de desarrollo firma con una llave de prueba, no con tu PIN.": "This development window signs with a test key, not with your PIN.",
  "Windows Hello no está puesto en este equipo. Ponle un PIN en Configuración › Cuentas › Opciones de inicio de sesión.":
    "Windows Hello is not set up on this computer. Add a PIN in Settings › Accounts › Sign-in options.",
  "Crear la llave con mi PIN": "Create the key with my PIN",
  "Esperando a tu PIN…": "Waiting for your PIN…",
  "La llave está creada. ": "The key is created. ",
  "Falta instalarla": "It still has to be installed",
  ", con permiso de administrador, para que el escudo se fíe de ella.": ", with administrator permission, so the shield trusts it.",
  "La llave instalada no es la de esta Adeorq: ": "The installed key is not this Adeorq's: ",
  "vuelve a instalar el escudo": "install the shield again",
  " para que se fíe de tus firmas.": " so it trusts your signatures.",
  "La llave está creada e instalada.": "The key is created and installed.",
  "Lo que ha cambiado": "What has changed",
  "Los archivos importantes (reglas, memoria, configuración de los agentes) y quién los cambió. ":
    "The important files (rules, memory, agent settings) and who changed them. ",
  "Lo que cambió sin pasar por el escudo sale en rojo, y ": "What changed without going through the shield shows in red, and ",
  "«Deshacer» lo deja como estaba": "«Undo» puts it back as it was",
  "Miro 1 archivo cada 30 segundos.": "I check 1 file every 30 seconds.",
  "Miro {n} archivos cada 30 segundos.": "I check {n} files every 30 seconds.",
  "La última vez, {c}.": "Last time, {c}.",
  "En esta ventana de desarrollo no miro los archivos: lo hace la Adeorq instalada.": "In this development window I do not check the files: the installed Adeorq does.",
  "Todavía no ha cambiado nada.": "Nothing has changed yet.",
  "Lo borraron sin pasar por el escudo": "It was deleted without going through the shield",
  "Cambió sin pasar por el escudo": "It changed without going through the shield",
  "Lo deshiciste tú desde aquí": "You undid it from here",
  "La terminal {n}": "Terminal {n}",
  "Un agente": "An agent",
  "{q}, con tu verificación": "{q}, with your check",
  "{q}, sin preguntarte: no había leído nada de fuera": "{q}, without asking you: it had not read anything from outside",
  "{q}, sin preguntarte: habías hablado tú de ese cambio": "{q}, without asking you: you had talked about that change yourself",
  "{q}, sin preguntarte, justo después de leer algo de fuera: míralo": "{q}, without asking you, right after reading something from outside: check it",
  "{q}, sin verificación": "{q}, without verification",
  deshecho: "undone",
  "lo cambiaste tú": "you changed it",
  "Lo cambié yo": "I changed it",
  "Has cancelado el PIN de Windows.": "You cancelled the Windows PIN.",
  "La llave de Windows Hello todavía no existe: créala en Ajustes › Escudo.": "The Windows Hello key does not exist yet: create it in Settings › Shield.",
  "Windows ha pedido la contraseña en vez del PIN, y el escudo solo firma con el PIN o la huella.":
    "Windows asked for the password instead of the PIN, and the shield only signs with the PIN or the fingerprint.",
  "El chip de seguridad del equipo está bloqueado por demasiados intentos. Espera un rato y vuelve a probar.":
    "The computer's security chip is locked after too many tries. Wait a while and try again.",
  "Windows Hello no está puesto en este equipo: ponle un PIN en Configuración › Cuentas › Opciones de inicio de sesión.":
    "Windows Hello is not set up on this computer: add a PIN in Settings › Accounts › Sign-in options.",
  "Esa verificación ya se ha cerrado.": "That verification has already closed.",
  "Ya te está pidiendo el PIN.": "It is already asking for your PIN.",
  "No encuentro tu llave pública: vuelve a crearla en Ajustes › Escudo.": "I cannot find your public key: create it again in Settings › Shield.",
  "La firma no casa con tu llave pública: vuelve a crear la llave en Ajustes › Escudo.":
    "The signature does not match your public key: create the key again in Settings › Shield.",
  "No encuentro tu contraseña guardada.": "I cannot find your saved password.",
  "Esta verificación solo pide el PIN.": "This verification only asks for the PIN.",
  "Primero tu PIN de Windows.": "Your Windows PIN first.",
  "Primero tu contraseña.": "Your password first.",
  "El escudo no está instalado en este equipo.": "The shield is not installed on this computer.",
  "Tu contraseña y tu pregunta ya estaban guardadas.": "Your password and your question were already saved.",
  "La contraseña tiene que tener 8 caracteres o más.": "The password has to have 8 characters or more.",
  "Escribe la pregunta (200 caracteres como mucho).": "Write the question (200 characters at most).",
  "Escribe la respuesta.": "Write the answer.",
  "Ese archivo no es de los que protege el escudo, así que no lo toco.": "That file is not one the shield protects, so I leave it alone.",
  "La huella no tiene forma de huella.": "That fingerprint does not look like one.",
  "El archivo ha vuelto a cambiar después de esto. Deshaz primero el cambio más reciente.":
    "The file has changed again since then. Undo the most recent change first.",
  "No tengo la copia de cómo estaba, así que no puedo deshacerlo.": "I do not have the copy of how it was, so I cannot undo it.",
  "La copia de cómo estaba está estropeada, así que no la pongo.": "The copy of how it was is damaged, so I do not put it back.",
  "Ese aviso ya no está.": "That warning is gone.",
  "No encuentro la lista de archivos protegidos (lista.json).": "I cannot find the list of protected files (lista.json).",
  // La lista única de Decisiones (A1, 2026-11-15): sus partes, sus palabras y sus teclas.
  "1 te toca": "1 for you",
  "{n} te tocan": "{n} for you",
  "Nada te toca": "Nothing for you",
  "Nada te toca ahora": "Nothing is your turn now",
  "Te toca": "Your turn",
  "Le escribiste después": "You wrote to it afterwards",
  "Terminó": "Finished",
  "Ideas de tus agentes": "Ideas from your agents",
  "Ya pasó": "Past",
  "Ya pasó ({n})": "Past ({n})",
  "Sin nadie detrás": "No one behind it",
  "Hablada": "Talked over",
  "Contestada": "Answered",
  "Descartada": "Discarded",
  "Resuelta": "Resolved",
  "Descartada: «{texto}».": "Discarded: «{texto}».",
  "Abrir Decisiones": "Open Decisions",
  "Abrir Decisiones: lo que te toca": "Open Decisions: your turn",
  "Abrirlo en la Agenda": "Open it in the Agenda",
  "Cuando un agente te pregunte algo, termine o te deje una idea, sale aquí.": "When an agent asks you something, finishes or leaves you an idea, it shows up here.",
  "Es un encargo programado que falló tres veces seguidas: el freno lo paró para que no siga gastando cuota. {motivo}": "It is a scheduled job that failed three times in a row: the brake stopped it so it does not keep spending quota. {motivo}",
  "Está parada esperándote: te pregunta algo o te pide permiso. Se contesta en su terminal.": "It is stopped waiting for you: it asks you something or asks for permission. You answer it in its terminal.",
  "Ir a la terminal": "Go to the terminal",
  "Las teclas de Decisiones": "Decisions keys",
  "Lo demás está a la izquierda, por si quieres repasarlo.": "The rest is on the left, in case you want to go over it.",
  "Lo que ya pasó se borra solo a la semana.": "What already happened deletes itself after a week.",
  "Pulsa ? para ver las teclas.": "Press ? to see the keys.",
  "Ver en grande la imagen de la pregunta {q}": "See the image of question {q} full size",
  "Ver en grande la imagen de la opción {n}": "See the image of option {n} full size",
  "Pulsa la imagen para verla a su tamaño": "Click the image to see it at its real size",
  "Quitar de la lista": "Remove from the list",
  "Terminó su turno y todavía no lo has mirado.": "It finished its turn and you have not looked at it yet.",
  "lo paró el freno {cuando}": "the brake stopped it {cuando}",
  "plan de Adeo": "Adeo's plan",
  "Cerraste Adeo con este plan sin contestar, y no se ha abierto nada. Tiene 1 acción: ábrelo en Adeo para aprobarlo o cambiarlo.": "You closed Adeo with this plan unanswered, and nothing was opened. It has 1 action: open it in Adeo to approve or change it.",
  "Cerraste Adeo con este plan sin contestar, y no se ha abierto nada. Tiene {n} acciones: ábrelo en Adeo para aprobarlo o cambiarlo.": "You closed Adeo with this plan unanswered, and nothing was opened. It has {n} actions: open it in Adeo to approve or change it.",
  "Abrirlo en Adeo": "Open it in Adeo",
  "Tirarlo": "Throw it away",
  "un paso para su METAS.md": "a step for its METAS.md",
  "un paso que te propone un agente": "a step an agent proposes",
  "una idea que te deja un agente": "an idea an agent leaves you",
  "una idea": "an idea",
  "Bajar y subir por la lista": "Move down and up the list",
  "Abrir: contestar la decisión, o ir a su terminal": "Open: answer the decision, or go to its terminal",
  "Elegir esa opción en la pregunta que tienes delante": "Pick that option in the question in front of you",
  "Pasar a la pregunta siguiente o a la anterior": "Go to the next or the previous question",
  "Escribir otra cosa, con tus palabras": "Write something else, in your own words",
  "Enviar la respuesta (con cinco segundos para deshacer)": "Send the answer (with five seconds to undo)",
  "Quitar de la lista un turno que terminó": "Remove a finished turn from the list",
  "Salir de la caja de texto; otra vez, volver adonde estabas": "Leave the text box; again, go back to where you were",
  "Abrir Decisiones desde cualquier sitio": "Open Decisions from anywhere",
  "Posponer lo marcado, o traer de vuelta una pospuesta": "Snooze the selected one, or bring a snoozed one back",
  "Marcar como vista o como no vista": "Mark as seen or as not seen",
  Pospuesto: "Snoozed",
  Posponer: "Snooze",
  "En una hora": "In an hour",
  "En tres horas": "In three hours",
  "Mañana a las 9:00": "Tomorrow at 9:00",
  "Dentro de una semana, a las 9:00": "In a week, at 9:00",
  "Otra hora": "Another time",
  "16:30, +45 (minutos) o en 2 h": "16:30, +45 (minutes) or in 2 h",
  "No entiendo esa hora. Prueba con 16:30, +45 o en 2 h.": "I do not get that time. Try 16:30, +45 or in 2 h.",
  "Vuelve antes si el agente dice algo nuevo.": "It comes back sooner if the agent says something new.",
  "Vuelve a las {hora}": "Back at {hora}",
  "Vuelve mañana a las {hora}": "Back tomorrow at {hora}",
  "Vuelve el {dia} a las {hora}": "Back on {dia} at {hora}",
  "Traer de vuelta": "Bring back",
  // «En qué se va la cuota» (EnQueSeVa.tsx, EnQueSeVaView.tsx)
  "En qué se va la cuota": "Where your quota goes",
  "Lo que gastó cada conversación desde que se renovó cada cuenta, en tokens con la caché.":
    "What each conversation spent since each account renewed, in tokens including the cache.",
  "Ninguna de tus cuentas deja sus conversaciones donde Adeorq las sabe leer.":
    "None of your accounts keeps its conversations where Adeorq can read them.",
  "Ninguna de tus cuentas ha dicho cuánto lleva.": "None of your accounts has said how much it has used.",
  "Preguntando a tus cuentas cuánto llevan…": "Asking your accounts how much they have used…",
  "Esta cuenta no dice cuándo se renueva.": "This account does not say when it renews.",
  "del mes": "of the month",
  "de la semana": "of the week",
  "Curva estimada por los tokens de cada hora, hasta que haya lecturas apuntadas.":
    "Curve estimated from the tokens of each hour, until there are recorded readings.",
  "Leyendo sus conversaciones…": "Reading its conversations…",
  "No pude leer sus conversaciones: {e}": "I could not read its conversations: {e}",
  "No ha gastado nada desde que se renovó.": "It has spent nothing since it renewed.",
  "Ver solo las {n} que más": "See only the top {n}",
  "Ver solo las {n} últimas": "See only the latest {n}",
  "Ver las {n} conversaciones": "See all {n} conversations",
  "Ordenar la lista": "Sort the list",
  "Más gasto": "Most spent",
  "Lo último": "Latest",
  "Lo último que gastó": "What it spent on last",
  "Quién la gastó": "Who spent it",
  "En qué proyecto": "On which project",
  "la abrió «{s}»": "opened by «{s}»",
  "otra sesión": "another session",
  "un programa (claude -p)": "a program (claude -p)",
  "la app de escritorio": "the desktop app",
  tuya: "yours",
  tuyas: "yours",
  "las abrió otra sesión": "opened by another session",
  "Sesión de {cli} en {p}": "{cli} session in {p}",
  "{n} tokens": "{n} tokens",
  "Estimada por los tokens de cada hora": "Estimated from the tokens of each hour",
  "Lo que marcó cada vez que se miró": "What it showed each time it was read",
  "Quién la gastó desde que se renovó": "Who spent it since it renewed",
  "Lo que más se llevó": "What took the most",
  "En qué se fue, desde que se renovó": "Where it went since it renewed",
  "Verla entera": "See it in full",
  "Ver las {n}": "See all {n}",
};

export function detectLang(): Lang {
  const saved = localStorage.getItem(LANG_KEY);
  if (saved === "es" || saved === "en") return saved;
  // No choice yet: follow the system, like the smart-defaults skill preaches.
  return navigator.language?.toLowerCase().startsWith("es") ? "es" : "en";
}

export type Translate = (
  text: string,
  vars?: Record<string, string | number>,
) => string;

export function makeT(lang: Lang): Translate {
  return (text, vars) => {
    let out = lang === "en" ? (EN[text] ?? text) : text;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        out = out.split(`{${k}}`).join(String(v));
      }
    }
    return out;
  };
}

/** El traductor del idioma que la app tiene ahora, para el código que no es un
    componente (no tiene `useT`) y escribe una frase que se va a leer en pantalla. */
export const tAhora = (): Translate => makeT(detectLang());

export const LangContext = createContext<{ lang: Lang; t: Translate }>({
  lang: "es",
  t: makeT("es"),
});

export const useT = () => useContext(LangContext);
