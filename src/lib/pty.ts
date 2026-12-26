import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { ordenGuardado } from "./ordenBarra";
import { leerPerfil, quienSoy, raiz } from "./perfil";
import { aliasDeLaLinea, enFila, esfuerzoSoloEnLaSesion, modeloSoloEnLaSesion, nivelDeLaLinea, sePuedeLeer, type EntradaSelector } from "./selectorDeModelo";
import { pantallaDe } from "./terminales";
import type { PedidoMcp, RespuestaMcp } from "./supremo";
import { apuntarCierre, apuntarEscrito } from "./sonidos";

export interface PtyData {
  id: number;
  data: string;
}

export interface PtyExit {
  id: number;
  code: number | null;
}

export interface Project {
  name: string;
  path: string;
  hasGit: boolean;
}

export interface SessionInfo {
  id: string;
  title: string;
  /** Vacío cuando el transcript no lo dice, que en la interfaz es «no tocar».
      Las sesiones de Codex siempre van así: su historial no deja escrito si
      terminó el turno o te está esperando, e inventárselo sería peor. */
  state: "pregunta" | "ofrece" | "lista" | "a_medias" | "tuya" | "";
  fresh: "activa" | "dormida" | "muerta";
  hours: number;
  /** Cuándo cambió por última vez, en segundos (ver `lib/vistos.ts`). */
  mtime?: number;
  ago: string;
  cwd: string;
  resumeCwd: string;
  project: string;
  /** ~/.claude/projects subfolder holding the transcript (for rename). */
  folder: string;
  live: boolean;
  sizeKb: number;
  /** Subagents still out, and how many this session dispatched in total. */
  agentsLive: number;
  agentsTotal: number;
  /** Qué cliente la escribió. Rust lo manda siempre; el `?` es para que una
      versión vieja del binario no rompa la lista mientras se actualiza. */
  fuente?: FuenteSesion;
  /** En qué cuenta se escribió: su carpeta de configuración
      (`CLAUDE_CONFIG_DIR`), o vacío si es la de siempre. Casa con `Account.dir`.
      Sirve para dos cosas: marcar la fila, y retomarla en SU cuenta, porque un
      `--resume` lanzado desde otra no encuentra la conversación. */
  cuenta?: string;
}

export function spawnPty(
  id: number,
  cwd: string,
  cols: number,
  rows: number,
  command?: string[],
  /** Extra environment for this pane, e.g. which account it belongs to. */
  env?: Record<string, string>,
): Promise<void> {
  return invoke("pty_spawn", {
    id,
    cwd,
    cols,
    rows,
    command: command ?? null,
    env: env ?? null,
  });
}

/** Quien responde de los avisos que Adeorq teclea solo (`avisoEnCaja.ts`), que va por
 *  encima de este módulo: se apunta aquí. Quita de la caja uno que se quedara sin enviar
 *  antes de escribir otra cosa detrás, y sabe si alguien ha escrito en ella. */
export interface Cuidador {
  antesDeTeclear: (id: number) => Promise<unknown> | undefined;
  escrito: (id: number, data: string) => void;
}
let cuidador: Cuidador | null = null;
export const ponerCuidador = (c: Cuidador | null): void => void (cuidador = c);

export function writePty(id: number, data: string): Promise<void> {
  // Un Intro, un Ctrl+C o un Ctrl+D pueden hacer salir al programa: si sale con
  // error justo después, lo pediste tú (`esCaida`).
  apuntarEscrito(id, data);
  cuidador?.escrito(id, data);
  return invoke("pty_write", { id, data });
}

/** Un TEXTO al panel, como lo haría una persona: pegado si el programa pidió
 *  el pegado entre corchetes, y el Intro aparte y un respiro después. Con
 *  `writePty(id, texto + "\r")` Claude Code tomaba un párrafo por un pegado y
 *  se quedaba con él en la caja sin enviarlo (ver `mandar_texto` en pty.rs).
 *  Para una tecla o un comando de barra corto sigue valiendo `writePty`. */
export function sendPty(id: number, texto: string, enviar = true): Promise<void> {
  const mandar = () => {
    if (texto) cuidador?.escrito(id, texto);
    return invoke<void>("pty_send", { id, texto, enviar });
  };
  const antes = texto ? cuidador?.antesDeTeclear(id) : undefined;
  return antes ? antes.then(mandar) : mandar();
}

/**
 * Una orden de barra (`/model …`, `/effort …`) tecleada, y su Intro aparte
 * 150 ms después. Junto en la misma escritura, Gemini CLI toma el Intro que
 * llega a menos de 40 ms de una ráfaga por un salto de línea dentro del texto
 * (`InputPrompt.tsx`), y la orden se queda escrita sin aplicarse.
 */
export async function teclearOrden(id: number, linea: string): Promise<void> {
  await cuidador?.antesDeTeclear(id);
  // El `/model opus` y el `/effort high` de Claude Code no valen solo para esta
  // sesión: se guardan para TODAS las nuevas. Por el selector sí son solo de esta
  // (`selectorDeModelo.ts`). Si no se puede leer la pantalla, como siempre.
  const alias = aliasDeLaLinea(linea);
  const nivel = nivelDeLaLinea(linea);
  if (alias || nivel) {
    const io: EntradaSelector = { escribir: (texto) => writePty(id, texto), pantalla: () => pantallaDe(id), esperar: (ms) => new Promise((r) => window.setTimeout(r, ms)) };
    if (sePuedeLeer(io)) return alias ? modeloSoloEnLaSesion(io, alias) : esfuerzoSoloEnLaSesion(io, nivel as string);
  }
  await writePty(id, linea);
  await new Promise<void>((listo) => window.setTimeout(listo, 150));
  await writePty(id, "\r");
}

/** Varias órdenes de barra, cada una al acabar la anterior (`enFila`). Lo que se
 *  quiera escribir detrás va cuando esto termine y solo si devuelve `true`. */
export function teclearOrdenes(id: number, lineas: string[]): Promise<boolean> {
  return enFila(lineas, (linea) => teclearOrden(id, linea), (ms) => new Promise((listo) => window.setTimeout(listo, ms)));
}

export function resizePty(id: number, cols: number, rows: number): Promise<void> {
  return invoke("pty_resize", { id, cols, rows });
}

export async function killPty(id: number): Promise<void> {
  // Matarla desde aquí es cerrarla a propósito: su salida no suena como una
  // caída, ni aquí ni en la ventana suelta donde viva. Se avisa ANTES de matar,
  // para que el aviso llegue por delante de la salida.
  apuntarCierre(id);
  await emit(A_POSTA, id).catch(() => {});
  return invoke("pty_kill", { id });
}

// La carpeta de proyectos viaja en la llamada, no en un ajuste que Rust
// recuerde: así cambiarla en el onboarding se nota en el escaneo siguiente sin
// que haya dos copias que se puedan separar.
export function listProjects(): Promise<Project[]> {
  const p = leerPerfil();
  return invoke("list_projects", { raiz: p.raiz, sinRaiz: p.sinRaiz, extras: p.extras });
}

/** Cada cuánto relee la barra los proyectos, con su propio latido. Leerlos cuesta una carpeta y un
    `.git` por proyecto, que no es nada al lado de barrer `~/.claude` (eso va a 45 s). Con esos
    45 s, un proyecto que acababa de crear un agente tardaba casi un minuto en salir, y Munir lo
    quiere a la vista al momento (2026-11-17: «que al crear un proyecto aparezca
    instantáneamente a la izquierda»). */
export const PROYECTOS_CADA_MS = 3_000;

/** La lista nueva solo si ha cambiado algo: la barra relee los proyectos en cada latido
    (una carpeta nueva, como Moods el 2026-11-17, no salía hasta reiniciar o pulsar ↻), y
    devolver la misma lista hace que nada de lo que cuelga de ella se recalcule. */
export function soloSiCambian(antes: Project[], nuevos: Project[]): Project[] {
  const igual = antes.length === nuevos.length &&
    antes.every((p, i) => p.path === nuevos[i].path && p.name === nuevos[i].name && p.hasGit === nuevos[i].hasGit);
  return igual ? antes : nuevos;
}

export interface Skill {
  name: string;
  description: string;
  invocation: string;
  /** La carpeta, que es su identificador: `name` sale del frontmatter y puede
      no parecerse a ella. Es lo que se le pasa a `skillText`. */
  folder: string;
  /** Las tuyas (`~/.claude/skills`), las de tu cuenta de claude.ai o las de un
      plugin. Las dos últimas solo llegan pidiéndolas: `listSkills(true)`. */
  origen: "tuya" | "claude.ai" | "plugin";
  /** Cuántas veces la has escrito en Claude Code, de su historial. */
  veces: number;
}

/** El texto de una skill, para leerla dentro de la app. */
export function skillText(folder: string): Promise<{ text: string; path: string }> {
  return invoke("skill_text", { folder });
}

export function scanSessions(): Promise<SessionInfo[]> {
  // El permiso del onboarding se respeta AQUÍ, en el único sitio por donde
  // pasa la lectura del historial: si dijo que no, no se abre ni un transcript.
  const p = leerPerfil();
  if (!p.leerSesiones) return Promise.resolve([]);
  return invoke("scan_sessions", { raiz: p.raiz, sinRaiz: p.sinRaiz });
}

export function listSkills(fuera = false): Promise<Skill[]> {
  return invoke("list_skills", { fuera });
}

export interface CreatedProject {
  name: string;
  path: string;
  hasGit: boolean;
}

/** `dentroDe` es para quien no tiene carpeta madre: la carpeta padre se elige
    a mano en ese momento, en vez de dar por hecha una que no existe. */
export function createProject(name: string, dentroDe?: string): Promise<CreatedProject> {
  return invoke("create_project", { name, raiz: dentroDe || raiz() });
}

export function readGuide(lang?: string): Promise<string> {
  return invoke("read_guide", { lang: lang ?? null });
}

/** Dónde está esa guía en este equipo, para dársela a leer a un agente. */
export function guidePath(lang?: string): Promise<string> {
  return invoke("guide_path", { lang: lang ?? null });
}

export function openInAntigravity(path: string): Promise<void> {
  return invoke("open_in_antigravity", { path });
}

/** Writes a pasted image to disk and returns its path (agents read paths). */
export function savePastedImage(bytes: number[], ext: string): Promise<string> {
  return invoke("save_pasted_image", { bytes, ext });
}

/** Guarda un lienzo exportado en la ruta que el usuario eligió. */
export function saveCanvasFile(path: string, content: string): Promise<void> {
  return invoke("save_canvas_file", { path, content });
}

/** Guarda el dibujo del lienzo como imagen (.png o .svg). */
export function saveDrawing(path: string, bytes: number[]): Promise<void> {
  return invoke("save_drawing", { path, bytes });
}

/** Lee un lienzo exportado. */
export function readCanvasFile(path: string): Promise<string> {
  return invoke("read_canvas_file", { path });
}

/** Tira una carpeta de proyecto a la papelera de Windows. Se recupera desde el
    escritorio: esto no borra de verdad, mueve. Rust solo la acepta si está
    dentro de C:\proyectos. */
export function deleteProject(path: string): Promise<void> {
  return invoke("delete_project", { path });
}

/** El tablero de trabajo, el que vuelve solo al abrir. Ruta fija en Rust. */
export function saveBoard(content: string): Promise<void> {
  return invoke("save_board", { content });
}

/** "" si todavía no hay ninguno guardado. */
export function readBoard(): Promise<string> {
  return invoke("read_board");
}

/** Para qué se abrió una sesión. Lo que el CLI no guarda: él tiene la
    conversación, esto tiene la intención. */
export interface Encargo {
  encargo: string;
  rol?: string;
  objetivo?: string;
  cuando?: string;
}

/**
 * Quita los medios caracteres que deja un corte por longitud en mitad de un
 * emoji (un sustituto UTF-16 sin su pareja). `JSON.stringify` los escribe como
 * `\ud83d` y `serde_json` rechaza el JSON entero, así que un nombre de grupo
 * cortado así dejaba la barra sin poder guardar nada. Quitarlo es lo que haría
 * un corte bien hecho: el carácter incompleto no entra.
 */
export function sinSueltos(s: string): string {
  // Las parejas enteras casan primero y se quedan; lo que casa solo es un medio.
  // Sin lookbehind a propósito: un WebKitGTK viejo no lo entiende y tumbaría el módulo.
  return s.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (m) => (m.length === 2 ? m : ""));
}
const textosSinSueltos = (_k: string, v: unknown) => (typeof v === "string" ? sinSueltos(v) : v);

export function saveEncargo(sessionId: string, encargo: Encargo): Promise<void> {
  return invoke("save_encargo", { sessionId, encargo: { ...encargo, encargo: sinSueltos(encargo.encargo) } });
}

export function readEncargos(): Promise<Record<string, Encargo>> {
  return invoke("read_encargos");
}

/** Tu cuenta de OpenRouter. La clave vive en el Gestor de Credenciales de
    Windows y NO vuelve aquí: se manda una vez al conectar y a partir de ahí se
    piden datos, no la llave. */
export interface OpenRouterInfo {
  label: string;
  limit: number | null;
  limit_remaining: number | null;
  usage: number;
  usage_daily: number;
  usage_weekly: number;
  usage_monthly: number;
  is_free_tier: boolean;
}

/** Comprueba la clave contra OpenRouter y, si vale, la guarda cifrada. */
export function openrouterConnect(key: string): Promise<OpenRouterInfo> {
  return invoke("openrouter_connect", { key });
}

/** null = todavía no hay clave guardada, que no es un error. */
export function openrouterInfo(): Promise<OpenRouterInfo | null> {
  return invoke("openrouter_info");
}

export function openrouterForget(): Promise<void> {
  return invoke("openrouter_forget");
}

/** Los modelos descargados en Ollama. Lista vacía = no está escuchando, que no
    es un error: es que ahora mismo no lo tienes abierto. */
export function ollamaModels(): Promise<string[]> {
  return invoke("ollama_models");
}

/** Si una página se deja meter en el lienzo. Rechaza con el motivo, para poder
    decirlo en vez de dejar un cuadro blanco sin explicación. */
export function puedeEmpotrarse(url: string): Promise<void> {
  return invoke("puede_empotrarse", { url });
}

/** Una línea del modelo local, sobre el texto que se le dé. */
export function ollamaLine(model: string, prompt: string): Promise<string> {
  return invoke("ollama_line", { model, prompt });
}

/** Qué cliente escribió una sesión. El Sidebar pinta su marca con esto. */
export type FuenteSesion = "claude" | "codex" | "pi" | "gemini";

export interface ContextInfo {
  model: string;
  used: number;
  window: number;
  percent: number;
  /** Subagents dispatched and not back yet, counted in the transcript. */
  agentsLive: number;
  agentsTotal: number;
  /** Which transcript this was read from, so a pane can act on its session
      and not just describe it. A fresh `claude` learns its own id this way. */
  sessionId: string;
  folder: string;
  /** What the session is doing, in the vocabulary of `last_message_state`
      (Rust). Empty when the transcript cannot say: treated as "do not touch". */
  state: WorkState;
  /** El nombre de la sesión: el puesto a mano o, si no, el que le pone
      Claude. Vacío mientras no tiene ninguno. Ver `lib/nombreSolo.ts`. */
  title: string;
  /** Si esa conversación corre ahora en algún Claude Code (su id está en
      `~/.claude/sessions/<pid>.json` de un proceso vivo). Tras un `/clear`, o
      con el CLI cerrado, el transcript se queda quieto y ya no es la del
      panel. Solo lo dice `session_context`. */
  viva?: boolean;
  /** Parada por cuota: su último turno acabó en el 429 de «You've hit your
      limit», leído como lo lee el relevo (`mcp/relevo_cuota.rs`). Sin cuota,
      `/compact` y `/fin` fallan, así que la raya no se los teclea. */
  sinCuota?: boolean;
  /** Cuándo EMPEZÓ la última llamada al modelo del hilo (ms desde 1970), 0 si
      no se sabe: la caché dura una hora desde ahí (`alQuieto`, lib/contexto.ts). */
  ultimaLlamadaMs?: number;
  /** El último turno acabó con un `/goal` sin cumplir. */
  goal?: boolean;
  /** El hilo escribe su caché para una hora (no la de cinco minutos). */
  cacheHora?: boolean;
}

/** What a session or a pane is doing. Empty = unknown, and never actionable. */
export type WorkState = "pregunta" | "ofrece" | "lista" | "a_medias" | "tuya" | "";

/** A live pane as the rest of the app sees it. Until this existed the Foreman
    knew the NAMES of the open panes and nothing else, so it could not tell a
    pane that is waiting for Munir from one that had already delivered — and
    that is exactly the difference between reaping a pane and losing a question. */
export interface PaneStatus {
  id: number;
  name: string;
  cwd: string;
  /** An agent CLI, as opposed to a plain PowerShell (which has no state). */
  agent: boolean;
  model?: string;
  effort?: string;
  /** Context used, 0-100: the number in the pane header. */
  percent?: number;
  /** The context warning level, 0-3 (`nivelDeContexto`, by tokens): the phone
      paints its warnings with it instead of lines of its own. */
  ctxNivel?: number;
  /** Subagents still out. A pane with a crew working is never idle. */
  agentsLive: number;
  state: WorkState;
  /** Por qué está en ese estado, en una frase: qué regla de pantalla saltó o
      qué dice su transcript (`estadoDelPanel`, en `lib/reglasPantalla.ts`). */
  porque: string;
  /** Its transcript, so an action can point at the session, not just the pane. */
  sessionId?: string;
}

/** Un agente que la sesión mandó a trabajar (`AgenteDeSesion`, en sessions.rs). */
export interface AgenteDeSesion {
  /** «Explore», «general-purpose»… */
  tipo: string;
  /** La descripción corta con que lo mandó. */
  que: string;
  /** ISO de cuándo salió, y de cuándo volvió. */
  desde: string;
  hasta: string | null;
  vivo: boolean;
  fallo: boolean;
  /** Lanzado en segundo plano: del historial no se sabe si ya terminó. */
  fondo: boolean;
}

/** Los agentes de la sesión de un panel: los que siguen fuera primero. */
export function sessionAgents(cwd: string, sessionId?: string): Promise<AgenteDeSesion[]> {
  return invoke("session_agents", { cwd, sessionId: sessionId ?? null });
}

/** How full the context of a pane's session is (read from its transcript). */
export function sessionContext(
  cwd: string,
  sessionId?: string,
): Promise<ContextInfo | null> {
  return invoke("session_context", { cwd, sessionId: sessionId ?? null });
}

/** The Codex thread born in `cwd` since `since` (epoch seconds), once its
 *  first turn has written a rollout; Codex gives no id at launch. */
/** Las líneas `router: …` de la memoria de la casa, tal cual, con su nota. */
export function memoriaReglasRouter(): Promise<Array<{ linea: string; nota: string; proyecto: string }>> {
  return invoke("memoria_reglas_router");
}

/** `casa` es el `CODEX_HOME` de la terminal: un Codex de otra cuenta guarda ahí,
 *  no en `~/.codex`, y es ahí donde se aprende su sesión. */
export function codexSessionSince(cwd: string, since: number, casa?: string): Promise<string | null> {
  return invoke("codex_session_since", { cwd, since, casa: casa ?? null });
}

/** La conversación de agy empezada en `cwd` desde `since` (segundos de época),
 *  leída de su `history.jsonl`: agy tampoco acepta un id al abrirse. */
export function agySessionSince(cwd: string, since: number): Promise<string | null> {
  return invoke("agy_session_since", { cwd, since });
}

/** En qué anda la sesión de Codex de un panel, leído de su rollout. Solo el
 *  estado: `percent` llega a 0 y la cabecera no pinta contexto. */
export function codexContext(sessionId: string): Promise<ContextInfo | null> {
  return invoke("codex_context", { sessionId });
}

/** Lo último que contestó una sesión de Codex: el `lastReply` de su rollout. */
export function codexLastReply(sessionId: string, maxChars?: number): Promise<string | null> {
  return invoke("codex_last_reply", { sessionId, maxChars: maxChars ?? null });
}

/** Did this session ever write a transcript? (restore uses it) */
export function transcriptExists(cwd: string, sessionId: string): Promise<boolean> {
  return invoke("transcript_exists", { cwd, sessionId });
}

/** The agent's last written answer, clean prose from the transcript. */
export function lastReply(
  cwd: string,
  sessionId?: string,
  maxChars?: number,
): Promise<string | null> {
  return invoke("last_reply", {
    cwd,
    sessionId: sessionId ?? null,
    maxChars: maxChars ?? null,
  });
}

export interface PlanInfo {
  subscription: string;
  tier: string;
}

/** Which plan is signed in (read without ever touching the tokens). */
export function planInfo(configDir?: string): Promise<PlanInfo | null> {
  return invoke("plan_info", { configDir: configDir ?? null });
}

/** One line of the /usage card. */
export interface UsageLimit {
  label: string;
  percent: number;
  resets: string;
  /** Cuando se renueva, en milisegundos. 0 cuando el cliente solo lo escribe
      como texto dentro de su tarjeta, que es el caso de Claude. */
  resetsAt: number;
}

export interface Limits {
  lines: UsageLimit[];
  note: string;
  /** El plan de esa cuenta, cuando el cliente lo dice al dar la cuota. Vacío
      en Claude, que tiene el suyo en `planInfo`. */
  plan: string;
}

/** The plan's limits, asked in the background. Costs nothing: /usage is a
 *  local slash command, so no model turn ever happens. */
export function usageLimits(configDir?: string): Promise<Limits> {
  return invoke("usage_limits", { configDir: configDir ?? null });
}

/**
 * La cuota de un cliente que NO es Claude.
 *
 * Mismo tipo de vuelta a proposito: el panel pinta una barra de porcentaje de
 * una sola manera, y en cuanto hubiera dos caminos empezarian a diferenciarse
 * solos. De donde sale el numero es cosa de Rust (`uso_clientes.rs`), que hoy
 * sabe leer Codex de su propio rastro y dice con estas palabras quien no
 * publica el suyo.
 */
export function usageOf(provider: string, configDir?: string): Promise<Limits> {
  return invoke("usage_of", { provider, configDir: configDir ?? null });
}

/**
 * Accounts (META 6). One account = one config folder: CLAUDE_CONFIG_DIR makes
 * the CLI keep a separate login, projects and stats there. The main account is
 * `~/.claude` and carries an empty dir, so it is never touched.
 */
export interface Account {
  id: string;
  /** What Munir calls it. Never an email: this panel can be on a stream. */
  label: string;
  /** Config folder; empty means that CLI's own default folder. */
  dir: string;
  /** Which CLI it belongs to (see lib/providers.ts). */
  provider: string;
}

/**
 * How an account is named where there is no room for its name: three letters.
 *
 * "MUNIRKYLO" ate the header and pushed the project and the title out of the
 * way, and three are enough to tell one account from another when they are all
 * yours. It lives here, next to the account, because two places print it (the
 * pane header and the parked-pane strip) and a rule written twice is a rule
 * that will disagree with itself.
 */
export function iniciales(label: string): string {
  return label.trim().slice(0, 3);
}

/**
 * El nombre de una cuenta tal y como se lee en pantalla.
 *
 * Solo hay uno que traducir, y es el de la cuenta de siempre: nace con la
 * etiqueta «Principal», que es un DATO (viaja en el `Account`, sirve de clave
 * de color y de iniciales) y no una cadena de interfaz. Traducirlo en el sitio
 * donde nace lo rompería todo; traducirlo aquí, justo antes de pintarlo, lo
 * deja en «Main» con la ventana en inglés y en «Principal» en español (Munir,
 * 2026-08-24: «en inglés que ponga main, no principal»).
 *
 * Los demás nombres son suyos, se los inventó él, y no se tocan.
 */
export function nombreDeCuenta(label: string, t: (s: string) => string): string {
  return label === "Principal" ? t("Principal") : label;
}

/** The account each CLI already had before Adeorq existed. */
export function mainAccount(provider: string): Account {
  return { id: `main:${provider}`, label: "Principal", dir: "", provider };
}

export const MAIN_ACCOUNT: Account = mainAccount("claude");

/** Creates (or reuses) the config folder for a new account. */
export function accountDir(label: string): Promise<string> {
  return invoke("account_dir", { label });
}

/**
 * True once that account has logged in, per its CLI's credential files.
 * An empty configDir means that CLI's default account, and homeDir (relative
 * to the user profile) tells Rust where to look for it.
 *
 * Con `envEsCasa` (ver `Provider.envEsCasa`) la carpeta de la cuenta es la casa
 * del CLI y el login se busca en `<configDir>/<homeDir>`.
 */
export function accountReady(
  configDir: string,
  files: string[],
  homeDir?: string,
  envEsCasa?: boolean,
): Promise<boolean> {
  return invoke("account_ready", { configDir, files, homeDir: homeDir ?? null, envEsCasa: !!envEsCasa });
}

/**
 * Deja constancia de un fallo de la parte web en `rastro.log`, que es donde
 * Rust ya escribe los suyos. No lanza nunca: si el rastro falla, se calla.
 *
 * Existe porque Adeorq es una ventana SIN CONSOLA: un `catch` vacío aquí no
 * deja NADA en ninguna parte, y eso convierte cualquier «no me ha aparecido»
 * en algo que no se puede ni empezar a mirar.
 */
export function anotarRastro(mensaje: string): Promise<void> {
  return invoke<void>("anotar_rastro", { mensaje }).catch(() => {});
}

/**
 * Cierra la sesión de una cuenta: borra sus archivos de credenciales y nada
 * más. Devuelve cuáles borró; vacío significa que ya no había sesión.
 *
 * NO es `forgetAccount`, que se lleva la carpeta entera con su historial. Aquí
 * la cuenta sigue existiendo: lo único que se va es la prueba de que estabas
 * dentro, así que el CLI vuelve a pedir login y todo lo demás sigue igual.
 * `envEsCasa`, como en `accountReady`.
 */
export function logoutAccount(
  configDir: string,
  files: string[],
  homeDir?: string,
  envEsCasa?: boolean,
): Promise<string[]> {
  return invoke("logout_account", { configDir, files, homeDir: homeDir ?? null, envEsCasa: !!envEsCasa });
}

/** Which of the given CLIs are installed: [id, exe] in, id → path out. */
export function detectClis(exes: Array<[string, string]>): Promise<
  Array<{ id: string; path: string }>
> {
  return invoke("detect_clis", { exes });
}

export function listAccountDirs(): Promise<string[]> {
  return invoke("list_account_dirs");
}

/** Deletes that account's folder: signs it out and drops its history. */
export function forgetAccount(configDir: string): Promise<void> {
  return invoke("forget_account", { configDir });
}

/**
 * Secrets, kept by Windows itself (see secrets.rs). Used for the brújula's
 * refresh token: never a file, never localStorage.
 */
export function secretPut(key: string, value: string): Promise<void> {
  return invoke("secret_put", { key, value });
}

export function secretGet(key: string): Promise<string | null> {
  return invoke("secret_get", { key });
}

export function secretForget(key: string): Promise<void> {
  return invoke("secret_forget", { key });
}

/** One goal of a project, as written in its own docs/METAS.md. */
export interface Meta {
  title: string;
  done: boolean;
  when: string;
}

export interface Metas {
  exists: boolean;
  path: string;
  metas: Meta[];
  parked: string[];
}

export function readMetas(project: string): Promise<Metas> {
  return invoke("read_metas", { project });
}

/** Adds one bullet to that project's Aparcadero. */
export function addParked(project: string, text: string): Promise<void> {
  return invoke("add_parked", { project, text });
}

/** Whether Adeorq is set to start with Windows (governs the installed app). */
export function autostartGet(): Promise<boolean> {
  return invoke("autostart_get");
}

export function autostartSet(on: boolean): Promise<void> {
  return invoke("autostart_set", { on });
}

export interface NowPlayingInfo {
  title: string;
  artist: string;
  playing: boolean;
  app: string;
  volume: number | null;
}

/** What Windows says is playing right now (Spotify, browser, anything). */
export function mediaNow(): Promise<NowPlayingInfo | null> {
  return invoke("media_now");
}

export const mediaNext = (): Promise<void> => invoke("media_next");
export const mediaPrev = (): Promise<void> => invoke("media_prev");
export const mediaPlayPause = (): Promise<void> => invoke("media_playpause");

/** Path to Antigravity CLI (`agy`) if installed, else null. */
export function findAgy(): Promise<string | null> {
  return invoke("find_agy");
}

export function renameSession(
  folder: string,
  sessionId: string,
  title: string,
  /** De qué CLI es (`kindDeComando`): a las que no son de Claude el título se
      les guarda en Adeorq, porque su fichero es de su programa. */
  fuente?: string,
): Promise<void> {
  return invoke("rename_session", { folder, sessionId, title, fuente: fuente ?? null });
}

/**
 * La carpeta de `~/.claude/projects` que le toca a una carpeta de trabajo.
 *
 * Es el espejo EXACTO de `encode_claude` en `sessions.rs` (todo lo que no sea
 * letra o número ASCII se vuelve un guion: `C:\proyectos\Adeorq` →
 * `C--proyectos-Adeorq`), que a su vez copia lo que hace Claude Code. Existe
 * porque `rename_session` habla en nombre de carpeta, no en ruta: la barra
 * lateral ya lo recibe codificado del escáner, pero un panel vivo solo sabe
 * su `cwd`. Si algún día las dos reglas se separan, renombrar desde la
 * cabecera fallará con «no encuentro el transcript», no escribirá donde no es.
 */
export function carpetaClaude(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}

/** Throws a session away: its transcript goes to the Windows recycle bin, so
    it is gone from Adeorq and from Claude Code, but still recoverable.

    `fuente` es qué CLI la escribió (`SessionInfo.fuente`). Importa porque cada
    uno guarda a su manera: Claude por carpeta de proyecto, Codex por fecha y con
    un nombre de archivo que se inventa él. Sin este dato, borrar una sesión de
    Codex buscaba en la carpeta de Claude y no borraba nada, y la sesión volvía a
    salir en cuanto Adeorq releía el disco. */
export function deleteSession(
  folder: string,
  sessionId: string,
  fuente?: string,
): Promise<void> {
  return invoke("delete_session", { folder, sessionId, fuente });
}

/** Las conversaciones que cerró un agente con su rastro, y cuándo (ms desde
 *  1970). La barra las archiva solas mientras nadie las retome
 *  (`archivadasSolas` en `lib/enLaBarra.ts`). */
/** La X de Munir sobre una terminal que abrió otra sesión: deja su rastro para
 *  que la barra la archive igual que las que cierra su agente. */
export function rastroDeLaX(nombre: string, carpeta: string, sesion: string, abiertaPor: string): Promise<void> {
  return invoke("rastro_de_la_x", { nombre, carpeta, sesion, abiertaPor });
}

/** «Nueva con traspaso»: la vieja siguió en una terminal nueva. Su rastro hace
 *  que la barra la archive en cuanto se cierre (ver `crearTraspaso`). */
export function rastroDeRelevo(nombre: string, carpeta: string, sesion: string): Promise<void> {
  return invoke("rastro_de_relevo", { nombre, carpeta, sesion });
}

/** Cuántas veces se compactó una conversación de Claude Code (las marcas
 *  `compact_boundary` de su transcript; 0 si no se encuentra). */
export function sessionCompactions(cwd: string, sessionId?: string): Promise<number> {
  return invoke<number>("session_compactions", { cwd, sessionId: sessionId ?? null });
}

export async function rastrosCerradas(): Promise<Map<string, number>> {
  const lista = await invoke<{ sesion: string; cuando_ms: number }[]>("rastros_cerradas");
  return new Map(lista.map((c) => [c.sesion, c.cuando_ms]));
}

export interface DirtyReport {
  isRepo: boolean;
  files: string[];
  total: number;
}

export function projectDirty(path: string): Promise<DirtyReport> {
  return invoke("project_dirty", { path });
}

/** Adeorq's own UI state (manual groups + logically archived sessions). */
export interface SessionGroup {
  id: string;
  project: string;
  name: string;
  /** El color de la cuadrilla que lo creó, si nació de un reparto. Sin esto
      un grupo automático se ve igual que uno hecho a mano, y la gracia de la
      cuadrilla es precisamente que se distinga de un vistazo. */
  color?: string;
}

/**
 * How the workspace rail draws itself: whole cards, logos only, or the narrow
 * strip of logos in one column (Discord's), where the rail gives back almost
 * all its width and everything else waits under the mouse.
 */
export type RailMode = "full" | "logo" | "tira";

export interface UiState {
  groups: SessionGroup[];
  sessionGroup: Record<string, string>;
  /**
   * A qué proyecto la mandaste TÚ, sesión → nombre del proyecto. Una sesión
   * cae sola en el proyecto de su carpeta, que casi siempre es lo correcto;
   * esto es para cuando no lo es, y una suelta pertenece de verdad a algo que
   * está en otro sitio del disco. Manda sobre lo que diga la carpeta.
   */
  sessionProject: Record<string, string>;
  archived: string[];
  /**
   * Las que trajiste a mano desde el ＋, aunque sean viejas.
   *
   * La barra esconde las de más de una semana, y con razón: son cientos y casi
   * ninguna interesa. Pero si has ido a buscar una de hace un mes y has dicho
   * «esta», esa decisión pesa más que la regla. Solo se guardan los ids, así
   * que no cuesta nada y una que se borre de `~/.claude` desaparece sola.
   */
  traidas: string[];
  /** Cuándo trajiste (o desarchivaste) cada una, en ms: la que lleva un mes sin
      tocarse se archiva sola (`archivadasSolas`). Las de antes del 2026-10-22
      no tienen fecha y cuentan desde su última escritura. */
  traidasEn?: Record<string, number>;
  /**
   * Cuántas traídas ya habías reconocido, para no repetirte el aviso.
   *
   * El cartel de «{n} traídas a mano» salía SIEMPRE que hubiera alguna, y su
   * único botón las quitaba todas de la lista. O sea: un aviso permanente cuya
   * única acción deshace el trabajo que acabas de hacer, y ninguna forma de
   * decir «vale, ya lo sé» (Munir, 2026-08-10, con 110 traídas: «me está
   * incitando a que quite las sesiones»).
   *
   * Guardando el número y no un sí/no, si otro día traes más el aviso vuelve
   * con las nuevas, que sí es información. Lo que no vuelve es el recordatorio
   * de una decisión que ya tomaste.
   */
  traidasVisto?: number;
  /**
   * Enseñar también las de más de un mes, sin límite de edad.
   *
   * Antes era un `useState` que arrancaba apagado siempre, y se justificaba como
   * «una mirada al pasado, no un ajuste». Con el corte en una semana era
   * defendible; el 2026-09-09 Munir preguntó por qué habían «desaparecido»
   * muchas sesiones, y la respuesta era que la barra enseñaba 13 de 452 y el
   * interruptor se apagaba solo en cada arranque. Si alguien decide ver su
   * historial entero, esa decisión aguanta al reinicio como todas las demás de
   * esta pantalla.
   */
  verViejas?: boolean;
  /** Los proyectos donde pediste ver las conversaciones de más de un mes, de
      uno en uno (la fila «N más antiguas» de cada proyecto). Ver `enLaBarra`. */
  viejasDe?: string[];
  /** Logos chosen by hand, project name → small data URI. Beats detection. */
  projectIcon: Record<string, string>;
  /**
   * What a project is CALLED here, folder name → shown name. The folder keeps
   * its own name: renaming it for real would break the link with its Claude
   * sessions, which are indexed by path, and with anything holding that path.
   */
  projectAlias: Record<string, string>;
  /**
   * Los proyectos que quitaste de la barra, por nombre de carpeta.
   *
   * Quitar un proyecto NO toca el disco: esto es una lista de lo que quieres
   * ver, no un inventario de lo que existe. Hasta la 0.9.54 la única forma de
   * sacar un proyecto de aquí era «tirarlo», que mandaba su carpeta entera a
   * la papelera de Windows; el 31-jul-2026 se fueron así diecisiete carpetas
   * de `C:\proyectos` sin que nadie recordara haberlas borrado.
   *
   * Por NOMBRE y no por ruta porque el nombre es la clave de todo lo demás en
   * la barra (alias, logo, grupos), así que un proyecto oculto sigue siendo el
   * mismo proyecto aunque su carpeta se mueva.
   */
  hiddenProjects: string[];
  /**
   * El orden que TÚ le has dado a la barra, por nombre de carpeta.
   *
   * Sin esto la barra se ordena sola por actividad (lo abierto arriba, luego
   * lo más reciente), y eso significa que un proyecto cambia de sitio mientras
   * trabajas: buscas el de siempre donde estaba y ya no está. En cuanto
   * arrastras uno, el orden pasa a ser tuyo ENTERO y deja de moverse; los que
   * aparezcan después se colocan detrás, por actividad, hasta que los muevas.
   */
  projectOrder: string[];
  /**
   * Las sesiones que has clavado arriba de su lista, en el orden en que las
   * clavaste.
   *
   * Mismo motivo que `projectOrder`, un piso más abajo: dentro de un proyecto
   * (y dentro de las sueltas) las sesiones se ordenan por actividad, así que la
   * conversación que abres cada día se te va moviendo y hay que buscarla. Solo
   * ids, como `traidas`: no cuesta nada y una sesión que desaparezca de
   * `~/.claude` se cae sola de aquí sin dejar hueco.
   */
  pinned: string[];
  /**
   * El orden que le has dado a mano a las sesiones, UNA LISTA POR SITIO.
   *
   * Vacío mientras no muevas ninguna: hasta entonces las coloca la actividad,
   * igual que a los proyectos. Se guarda la lista ENTERA que estabas viendo, no
   * solo la movida, o el resto seguiría bailando alrededor de la que colocaste.
   *
   * Fue un solo array (`sueltasOrder`) hasta el 2026-08-12, y eso era el bug:
   * en la barra hay MUCHAS listas de sesiones —el cajón del final, las sueltas
   * de cada proyecto, las de cada grupo— y todas menos una se quedaban sin
   * sitio donde guardar su orden. Arrastrabas una sesión dentro de un proyecto,
   * veías el hueco abrirse, soltabas y no pasaba nada (Munir, 2026-08-12: «la
   * muevo más arriba o más abajo y no se queda donde la arrastro»). Las claves:
   *   · `sueltas`      el cajón del final de la barra
   *   · `p:<proyecto>` las sueltas de ese proyecto
   *   · `g:<grupoId>`  las de ese grupo
   * Las fijadas no entran: su orden ES `pinned`.
   */
  ordenLista: Record<string, string[]>;
  railMode: RailMode;
}

export const EMPTY_UI_STATE: UiState = {
  groups: [],
  sessionGroup: {},
  sessionProject: {},
  archived: [],
  traidas: [],
  projectIcon: {},
  projectAlias: {},
  hiddenProjects: [],
  projectOrder: [],
  pinned: [],
  ordenLista: {},
  railMode: "full",
};

export async function loadUiState(): Promise<UiState> {
  const raw = await invoke<string>("load_ui_state");
  try {
    const parsed = JSON.parse(raw) as Partial<UiState>;
    return {
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
      sessionGroup: parsed.sessionGroup ?? {},
      sessionProject: parsed.sessionProject ?? {},
      archived: Array.isArray(parsed.archived) ? parsed.archived : [],
      traidas: Array.isArray(parsed.traidas) ? parsed.traidas : [],
      traidasEn: parsed.traidasEn && typeof parsed.traidasEn === "object" ? parsed.traidasEn : {},
      traidasVisto:
        typeof parsed.traidasVisto === "number" ? parsed.traidasVisto : undefined,
      projectIcon: parsed.projectIcon ?? {},
      projectAlias: parsed.projectAlias ?? {},
      hiddenProjects: Array.isArray(parsed.hiddenProjects) ? parsed.hiddenProjects : [],
      projectOrder: Array.isArray(parsed.projectOrder) ? parsed.projectOrder : [],
      pinned: Array.isArray(parsed.pinned) ? parsed.pinned : [],
      verViejas: parsed.verViejas === true ? true : undefined,
      viejasDe: Array.isArray(parsed.viejasDe) ? parsed.viejasDe.filter((p) => typeof p === "string") : [],
      // La regla vive en `ordenBarra` con el resto del orden de la barra, y
      // ahí se prueba (`scripts/orden-check.ts`): incluye subir a su clave el
      // `sueltasOrder` suelto que escribía la 0.9.99 y anteriores.
      ordenLista: ordenGuardado(parsed),
      railMode:
        parsed.railMode === "logo" || parsed.railMode === "tira" ? parsed.railMode : "full",
    };
  } catch {
    return EMPTY_UI_STATE;
  }
}

/**
 * Logos found inside each project folder, keyed by project path. Missing key
 * means "no logo, draw the initials". Cached in Rust for the whole run.
 */
export function projectIcons(paths: string[]): Promise<Record<string, string>> {
  return invoke("project_icons", { paths });
}

/** Re-reads the folders, for when a logo was just added. */
export function forgetProjectIcons(): Promise<void> {
  return invoke("forget_project_icons");
}

export function saveUiState(state: UiState): Promise<void> {
  return invoke("save_ui_state", { content: JSON.stringify(state, textosSinSueltos, 2) });
}

/** The Foreman: one claude -p call that returns a strict JSON action plan. */
export interface PlanAction {
  tipo:
    | "abrir_sesion"
    | "claude_nuevo"
    | "terminal"
    | "antigravity"
    | "comando"
    /** One order into every open agent terminal at once. */
    | "a_todas"
    /** Reap a pane that has finished. The gate refuses anything else. */
    | "cerrar_panel"
    /** A FRESH pane whose only job is to check somebody else's work. */
    | "revisar"
    /** Una tarea repartida entre varios agentes que trabajan a la vez. */
    | "cuadrilla";
  comando?: string;
  sessionId?: string;
  motivo?: string;
  proyecto?: string;
  rol?: string;
  prompt?: string;
  encargo?: string;
  /** Which open pane the action is about (cerrar_panel; revisar uses it only
      to name whose work is being checked, never to reuse that pane). */
  paneId?: number;
  /** Model alias for the pane this action opens. Travels in the plan the
      Foreman already returns, so choosing it costs no extra call. */
  modelo?: string;
  /** cuadrilla: la tarea entera, en una frase, y por qué ese número de manos. */
  objetivo?: string;
  porque?: string;
  partes?: PartePlan[];
  shadow?: boolean;
}

/** Un puesto de una cuadrilla: qué hace y qué archivos son suyos.
 *
 *  La `frontera` no es decoración: es lo único que evita que dos agentes
 *  editen el mismo archivo a la vez, que es la forma de que seis terminales
 *  vayan MÁS LENTAS que una. */
export interface PartePlan {
  rol: string;
  encargo: string;
  frontera?: string;
  modelo?: string;
}

export interface ForemanPlan {
  resumen: string;
  acciones: PlanAction[];
}

export function foremanPlan(request: string, context: string): Promise<string> {
  return invoke("foreman_plan", { request, context, quien: quienSoy() });
}

/** El otro oficio: reescribe lo que dijiste como el encargo que necesita el
    agente que tienes delante. No decide nada ni abre nada. */
export function foremanPrompt(request: string, context: string): Promise<string> {
  return invoke("foreman_prompt", { request, context, quien: quienSoy() });
}

/* ─────────────── Sacar una terminal a su propia ventana ─────────────────── */

/* ── El mapa de cómo funciona un proyecto ─────────────────────────────────
 *
 * Los cuatro devuelven o guardan JSON CRUDO a propósito: lo escribe un modelo,
 * así que la validación entera vive en `lib/mapa.ts`, que se puede probar sin
 * arrancar la app. Aquí solo se cruza la frontera con Rust. */

/** Lee el código del proyecto y saca sus piezas y quién llama a quién. Tarda
 *  minutos: es la única llamada del Capataz con manos para leer archivos. */
export function foremanMapa(
  ruta: string,
  esqueleto: string,
  /** `true` para la carpeta que contiene TODOS los proyectos: ahí el encargo es
   *  otro, porque cada pieza es un proyecto entero y no un módulo. */
  todos = false,
): Promise<string> {
  return invoke("foreman_mapa", { ruta, esqueleto, todos, quien: quienSoy() });
}

/** Un renglón por proyecto de la carpeta madre, con lo que cada uno dice de sí
 *  mismo. Es lo que se le manda al Capataz para el mapa del taller: leer
 *  veintiocho README es trabajo de disco, no de modelo. */
export function resumenTaller(ruta: string): Promise<string> {
  return invoke("resumen_taller", { ruta });
}

/** Corta la lectura a medias. Equivocarse de proyecto costaba, si no, seis
 *  minutos de espera obligatoria delante de una pantalla vacía. */
export function pararMapa(): Promise<void> {
  return invoke("parar_mapa");
}

/** Lo que se guardó la última vez de esa carpeta, o `null` si nunca se leyó. */
export function mapaGuardado(ruta: string): Promise<string | null> {
  return invoke("mapa_guardado", { ruta });
}

export function guardarMapa(ruta: string, contenido: string): Promise<void> {
  return invoke("guardar_mapa", { ruta, contenido });
}

/** El árbol de una carpeta, para dibujarlo como esquema. Vale igual para un
 *  proyecto de código y para una carpeta de la bóveda: cambia la ruta y ya. */
export function escanearArbol(
  ruta: string,
  /** Cuántos niveles bajar. Se recorta para mirar la carpeta de proyectos
      entera: a fondo, el tope de nodos se llena con los primeros por orden
      alfabético y los últimos no salen. */
  hondo?: number,
): Promise<import("./esquema").ArbolCrudo> {
  return invoke("escanear_arbol", { ruta, hondo: hondo ?? null });
}

/** Lo que ya se dijo en ese panel, para que la ventana nueva no nazca vacía. */
export function ptyHistorial(id: number, bytes?: number): Promise<string> {
  return invoke("pty_historial", { id, bytes: bytes ?? null });
}

/** Una terminal que ya corría al abrir la ventana (`pty_vivas`). */
export interface TerminalViva {
  id: number;
  cwd: string;
  command: string[] | null;
  /** El `claude` que se le tecleó si nació consola (`lib/claudeTecleado.ts`). */
  tecleado?: string[] | null;
}

/** Las que aguantaron en el proceso de terminales mientras la app se caía
    (`terminales.rs`). Sin ese proceso, al abrir no hay ninguna. */
export function terminalesVivas(): Promise<TerminalViva[]> {
  return invoke<TerminalViva[]>("pty_vivas").catch(() => []);
}

/** El primer número de terminal que no se usó en esta «vida» de los números:
    con el proceso de terminales, una 9 que se cerró antes de actualizar sigue
    siendo de esa vida, y una 9 nueva heredaría sus decisiones y sus avisos. */
export function primerNumeroLibre(): Promise<number> {
  return invoke<number>("pty_primer_libre").catch(() => 1);
}

/** El ajuste de las terminales en su propio proceso. Se aplica al volver a
    abrir Adeorq: se decide antes de que se abra ninguna terminal. */
export const terminalesAparte = () => invoke<boolean>("terminales_aparte").catch(() => false);
/** Antes de instalar una versión o reiniciar: la app se va sin despedirse del
    proceso de terminales, que las guarda para la versión nueva. Sin ese
    proceso no hace nada. */
export const terminalesPorActualizar = () => invoke<void>("terminales_por_actualizar").catch(() => {});
export const ponerTerminalesAparte = (encender: boolean) => invoke<void>("terminales_aparte_poner", { encender });

/**
 * Saca el panel a una ventana de Windows normal, con su marco.
 *
 * `x` e `y` van en PÍXELES FÍSICOS de la pantalla, que no son los del
 * navegador: en un monitor al 125 % un píxel del navegador son 1,25 de los de
 * verdad. Quien llama multiplica por `devicePixelRatio` una sola vez (Rust
 * tiene además `raton_en_pantalla`, que ya lo da en físico).
 */
export function sacarPanel(
  id: number,
  nombre: string,
  x?: number,
  y?: number,
  ancho?: number,
  alto?: number,
): Promise<void> {
  return invoke("sacar_panel", {
    id,
    nombre,
    x: x ?? null,
    y: y ?? null,
    ancho: ancho ?? null,
    alto: alto ?? null,
  });
}

/** Lo que la ventana suelta necesita saber del panel: dónde vive y con qué
 *  arrancó. Se pregunta a Rust porque es quien tiene el dato de verdad. */
export function datosPanel(id: number): Promise<{ cwd: string; command: string[] | null }> {
  return invoke("datos_panel", { id });
}

/** Cierra la ventana suelta de ese panel y lo devuelve a Adeorq. */
export function devolverPanel(id: number): Promise<void> {
  return invoke("devolver_panel", { id });
}

/** Una terminal que estaba fuera acaba de cerrar su ventana: vuelve al tablero.
 *  Lo avisa Rust y no la ventana que se cierra, porque a esa no le da tiempo. */
export function onVuelvePanel(cb: (id: number) => void): Promise<UnlistenFn> {
  return listen<number>("suelta:vuelve", (e) => cb(e.payload));
}

/**
 * El Capataz CON LAS MANOS PUESTAS: mira Adeorq por dentro para contestar.
 *
 * `manos` son los nombres de las herramientas que se le permiten, y salen de
 * `lib/manos.ts`. No es una recomendación: lo que no vaya en esa lista no
 * existe en su sesión, así que el modo elegido no depende de que nadie lo
 * respete después.
 */
export function foremanAgente(
  request: string,
  context: string,
  manos: string[],
  modelo?: string,
): Promise<string> {
  return invoke("foreman_agente", { request, context, manos, modelo, quien: quienSoy() });
}

export function writeMission(projectPath: string, content: string): Promise<string> {
  return invoke("write_mission", { projectPath, content });
}

export function onPtyData(cb: (p: PtyData) => void): Promise<UnlistenFn> {
  return listen<PtyData>("pty-data", (e) => cb(e.payload));
}

export function onPtyExit(cb: (p: PtyExit) => void): Promise<UnlistenFn> {
  oirCierresAPosta();
  return listen<PtyExit>("pty-exit", (e) => cb(e.payload));
}

/** Lo que `killPty` cuenta a todas las ventanas antes de matar. */
const A_POSTA = "adeorq-pty-a-posta";
let oyendoCierres = false;

/** Una vez por ventana, la primera que espera salidas: así una terminal en su
    ventana suelta sabe que la cerró la principal (un `close_pane`, un relevo) y
    no suena «algo falla» por el código 1 de taskkill. */
function oirCierresAPosta(): void {
  if (oyendoCierres) return;
  oyendoCierres = true;
  void listen<number>(A_POSTA, (e) => apuntarCierre(e.payload)).catch(() => {
    oyendoCierres = false;
  });
}

/**
 * El panel se ha quedado MUDO: Rust dejó de poder vaciar su terminal con el
 * proceso todavía vivo, así que el agente se bloqueará en cuanto escriba. No se
 * nota desde fuera —es exactamente el congelón mudo que costó una noche
 * entera—, y por eso Rust lo cuenta en vez de callárselo.
 */
export function onPtyMudo(cb: (id: number) => void): Promise<UnlistenFn> {
  return listen<{ id: number }>("pty-mudo", (e) => cb(e.payload.id));
}

/**
 * The effort level Claude Code is configured with, for that account's folder
 * (or the main one when null). Adeorq puts it on the command line instead of
 * hoping to read it off the screen.
 */
export function cliEffort(configDir: string | null): Promise<string | null> {
  return invoke("cli_effort", { configDir });
}

/**
 * The tray his agents write into (inbox.rs). A note is a proposal, never a
 * decision: he accepts it into the brújula or into METAS.md, or he drops it.
 */
export interface Note {
  line: number;
  kind: "idea" | "paso";
  project: string;
  text: string;
}

export function readInbox(): Promise<Note[]> {
  return invoke("read_inbox");
}

/** Una línea del BUZON.md de una cuadrilla: lo que un puesto le deja dicho a
    los demás mientras trabajan. */
export interface CrewNote {
  /** El puesto que la dejó, vacío si la línea no lo decía. */
  who: string;
  text: string;
}

export function readCrewInbox(cwd: string): Promise<CrewNote[]> {
  return invoke("read_crew_inbox", { cwd });
}

/** Con lo que dice: si el archivo cambió desde que se leyó, en su número ya hay
    otra nota, y era esa la que se borraba (`quitar_nota` en `inbox.rs`). */
export function dropInbox(n: Pick<Note, "line" | "text" | "project">): Promise<void> {
  return invoke("drop_inbox", { line: n.line, text: n.text, project: n.project });
}

export function inboxWhere(): Promise<string> {
  return invoke("inbox_where");
}

export function writeInbox(kind: string, project: string, text: string): Promise<void> {
  return invoke("write_inbox", { kind, project, text });
}

/**
 * Las notas del lienzo. Cada una es un `.md` suyo en disco y NO un trozo del
 * tablero, porque un agente conectado tiene que poder marcar una casilla y un
 * agente sabe editar un archivo de texto, no nuestro formato de lienzo.
 */
export interface NoteFile {
  id: string;
  text: string;
  /** Última escritura en milisegundos: así se nota que la tocó un agente. */
  stamp: number;
  path: string;
}

export function noteWrite(id: string, text: string): Promise<NoteFile> {
  return invoke("note_write", { id, text });
}

export function noteRead(id: string): Promise<NoteFile> {
  return invoke("note_read", { id });
}

/** Qué notas hay escritas, por su id. El calendario marca con esto los días
    que ya tienen algo. */
export function noteList(): Promise<string[]> {
  return invoke("note_list");
}

/** Una captura ya pegada, tal como la ve la galería del lienzo. */
export interface Paste {
  name: string;
  path: string;
  bytes: number;
  stamp: number;
}

export function listPastes(): Promise<Paste[]> {
  return invoke("list_pastes");
}

/** Los bytes de una captura. Vienen en crudo y no en base64: con 185 capturas
    en la carpeta, la diferencia se nota al abrir la galería. */
export function readPaste(path: string): Promise<ArrayBuffer> {
  return invoke("read_paste", { path });
}

export function deletePaste(path: string): Promise<void> {
  return invoke("delete_paste", { path });
}

/**
 * Un espejo montado. `worktreePath` es el dato que hace que esto funcione: la
 * terminal tiene que NACER ahí dentro. Arrancándola en la carpeta del proyecto,
 * como se hacía antes, el espejo no aísla absolutamente nada.
 */
export interface ShadowSession {
  baseBranch: string;
  shadowBranch: string;
  worktreePath: string;
  /** "true" si se reenganchó a un espejo que quedó colgado de otra sesión. */
  reutilizado: string;
  /** "true" si se acaba de crear desde HEAD, sin rama de antes: no lleva trabajo. */
  nueva?: string;
}

export interface ShadowFile {
  path: string;
  status: string;
}

export function shadowInit(projectPath: string, paneId: string): Promise<ShadowSession> {
  montajes.set(paneId, (montajes.get(paneId) ?? 0) + 1);
  return invoke("shadow_init", { projectPath, paneId });
}

/** Cuántas terminales de esta ventana han pedido montar cada copia, para que la que
    se cierra a medio montar no tire una que otra ya usa (`copiaSinEstrenar`). */
const montajes = new Map<string, number>();

// Leer va contra el ÁRBOL del espejo, no contra tu carpeta: son ficheros
// distintos, y preguntarle a la tuya devolvía el estado de tu trabajo.
export function shadowDiff(worktreePath: string, baseBranch: string): Promise<string> {
  return invoke("shadow_diff", { worktreePath, baseBranch });
}

/** Con `baseBranch`, también lo que el agente ya guardó en commits de su rama. */
export function shadowStatus(worktreePath: string, baseBranch?: string): Promise<ShadowFile[]> {
  return invoke("shadow_status", { worktreePath, baseBranch: baseBranch ?? null });
}

/** La rama de la que nacería un espejo en esa carpeta, o por qué no se puede. */
export function shadowDisponible(projectPath: string): Promise<string> {
  return invoke("shadow_disponible", { projectPath });
}

/** Una copia recién bajada de GitHub, sin claves, para un modelo gratis; o por qué no (`gratis.rs`). */
export function gratisCopia(cwd: string): Promise<{ dir: string; repo: string; modelo: string }> {
  return invoke("gratis_copia", { cwd });
}

/** Si OpenCode tiene una cuenta suya, que no sea la de su propio servicio. */
export function opencodeConCuenta(): Promise<boolean> {
  return invoke("opencode_con_cuenta");
}

/** Lo que un espejo tiene sin aceptar: ficheros sueltos y commits de su rama. */
export function shadowPendiente(worktreePath: string, baseBranch: string): Promise<{ sueltos: number; commits: number }> {
  return invoke("shadow_pendiente", { worktreePath, baseBranch });
}

/** Devuelve qué ha pasado, en una frase, para poder enseñárselo a Munir. */
export function shadowAccept(
  projectPath: string,
  worktreePath: string,
  paneId: string,
): Promise<string> {
  return invoke("shadow_accept", { projectPath, worktreePath, paneId });
}

export function shadowDiscard(
  projectPath: string,
  worktreePath: string,
  paneId: string,
): Promise<void> {
  return invoke("shadow_discard", { projectPath, worktreePath, paneId });
}

/** La copia de una terminal que se cerró mientras la montaba: recién creada desde
    HEAD no lleva trabajo y se tira, para no dejar su árbol y su rama sin dueña; una
    reenganchada puede llevarlo y se queda, y también la que otra terminal ya está
    montando (Ctrl+Z nada más cerrarla la reabre con el mismo espejo). Es el error con
    el que se corta su arranque. */
export function copiaSinEstrenar(projectPath: string, s: ShadowSession, nombre: string): Error {
  const otras = (montajes.get(nombre) ?? 1) - 1;
  if (otras > 0) montajes.set(nombre, otras);
  else montajes.delete(nombre);
  if (s.nueva === "true" && nombre && otras <= 0) void shadowDiscard(projectPath, s.worktreePath, nombre).catch(() => {});
  return new Error("la terminal se cerró mientras montaba su copia");
}


/** El lote entero clasificado en UNA llamada (ver `foreman.rs`). */
export function foremanLote(tareas: string, context: string): Promise<string> {
  return invoke("foreman_lote", { tareas, context, quien: quienSoy() });
}

/** Escribe el papel común del reparto en el BUZON.md de un proyecto. */
export function escribirBuzon(proyecto: string, texto: string): Promise<string> {
  return invoke("escribir_buzon", { proyecto, texto });
}

/** Qué skills ve una cuenta, y si su carpeta es un enlace a la principal. */
export interface EstadoSkills {
  cuantas: number;
  compartida: boolean;
  en_principal: number;
}

export function skillsEstado(configDir: string): Promise<EstadoSkills> {
  return invoke("skills_estado", { configDir });
}

/** Enlaza las skills de esa cuenta con las de tu cuenta principal. Devuelve
    cuántas pasa a ver. Es la MISMA carpeta, no una copia: escribir una skill
    la pone en todas, y borrarla la quita de todas. */
export function compartirSkills(configDir: string): Promise<number> {
  return invoke("compartir_skills", { configDir });
}

/** Quita el enlace. No borra ninguna skill: la cuenta se queda sin skills
    propias hasta que le pongas alguna. */
export function dejarDeCompartirSkills(configDir: string): Promise<void> {
  return invoke("dejar_de_compartir_skills", { configDir });
}

/* ── El puente de la sesión suprema ──────────────────────────────────────────
   Un agente pide por MCP que se abra una terminal o que se unan dos. Eso lo
   monta React, así que Rust emite el pedido y espera a que la ventana conteste
   con `mcp_reply`. Si nadie contesta en 25 segundos, el agente recibe un «no
   contestó a tiempo» en vez de quedarse colgado. Ver `docs/SUPREMA.md`. */

/** Escucha, y en cuanto escucha se lo dice a Rust (`mcp_oyente_listo`), que hasta
    entonces espera para emitir los pedidos: emitidos antes, no los oía nadie. */
export function onPedidoMcp(cb: (p: PedidoMcp) => void): Promise<UnlistenFn> {
  return listen<PedidoMcp>("mcp:pedido", (e) => cb(e.payload)).then((un) => {
    void invoke("mcp_oyente_listo").catch(() => {});
    return un;
  });
}

export function mcpReply(peticion: number, respuesta: RespuestaMcp): Promise<void> {
  return invoke("mcp_reply", { peticion, respuesta });
}

/**
 * Marca una carpeta como de confianza para Claude Code ANTES de abrir en ella.
 *
 * Sin esto, la terminal que abre un agente nace parada en «¿confías en esta
 * carpeta?» y no arranca nunca, porque no hay nadie mirando. Devuelve `true` si
 * de verdad hizo falta escribirlo (o sea, si acaba de ahorrarse el diálogo) y
 * `false` si Munir ya había confiado en esa carpeta.
 *
 * El porqué, lo que NO toca y la carrera que no se puede cerrar están escritos
 * en `mcp.rs`. Aquí solo importa una cosa: **si falla, no pasa nada**. Es una
 * comodidad, no un requisito, así que quien la llama se traga el error y abre
 * igual.
 */
export function confiarCarpeta(cwd: string, configDir?: string): Promise<boolean> {
  return invoke<boolean>("confiar_carpeta", { cwd, configDir: configDir || null });
}
