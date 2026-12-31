import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { getCurrentWindow, UserAttentionType } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { alMovil, olvidarDelMovil } from "./avisoMovil";
import { estadoDeAviso } from "./bots";
import { detectLang } from "./i18n";
import { juntador } from "./juntarFines";
import { pcEnSilencio } from "./silencio";
import { sonar, sonarSiSeCayo } from "./sonidos";

// Quien ya avisa desde aquí también suena desde aquí (la terminal, al caerse).
export { sonarSiSeCayo };

// Desktop notifications for the two moments that actually matter: an agent
// finished its turn, or an agent is waiting for a yes/no. Nine terminals means
// nine possible pings, so the rules below exist to keep it from becoming noise.

export type NotifyMode = "fondo" | "siempre" | "nunca";

export const NOTIFY_KEY = "adeorq-notify";

/** Same pane + same reason cannot ping twice within this window. */
const COOLDOWN_MS = 20_000;
const last = new Map<string, number>();

let granted: boolean | null = null;

async function allowed(): Promise<boolean> {
  if (granted !== null) return granted;
  try {
    granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === "granted";
  } catch {
    granted = false;
  }
  return granted;
}

export interface NotifyOpts {
  mode: NotifyMode;
  /** Key for the cooldown, e.g. "12:done". */
  tag: string;
  title: string;
  body: string;
  /** Lo que se lee en el móvil, si no es lo mismo: allí no se ve la terminal. */
  enElMovil?: string;
  /** True when the user is already looking at this very pane. */
  looking?: boolean;
  /** Dónde abre la página del móvil al tocar el aviso (`/#terminal=<panel>`
      lleva a la pantalla de esa terminal, decisión E3). La raíz si no se dice. */
  url?: string;
  /** Quién avisa, para un bot (`bots.rs`): solo el nombre de la terminal y su
      proyecto, nunca lo que hay en pantalla. Sin esto no se avisa a ningún bot. */
  bot?: { terminal: string; proyecto: string };
  /** Pasó en el panel que tenías abierto y con la ventana delante: el PC se
      calla. El móvil no, que puede que la dejaras así al levantarte. */
  aLaVista?: boolean;
  /** Si sigue haciendo falta, para lo que espera a que te vayas del PC. */
  sigueIgual?: () => boolean;
}

/** Al móvil y a tu bot, cuando no estés delante del PC (`avisoMovil.ts`). */
function fueraDelPc(o: NotifyOpts): void {
  // La clase sale del motivo del tag («12:ask», «12:done»): cada móvil
  // elige en sus Ajustes cuáles quiere. Los relojes del lienzo no llevan.
  const tipo = o.tag.endsWith(":ask") ? "pregunta" : o.tag.endsWith(":done") ? "termino" : null;
  alMovil({
    tag: o.tag,
    espera: tipo === "pregunta",
    sigueIgual: o.sigueIgual ?? (() => true),
    mandar: () => {
      void invoke("movil_avisar", { titulo: o.title, cuerpo: o.enElMovil ?? o.body, url: o.url ?? "/", tipo }).catch(() => {});
      const estado = estadoDeAviso(o.tag);
      if (o.bot && estado) {
        void invoke("bot_avisar", { terminal: o.bot.terminal, proyecto: o.bot.proyecto, estado, ingles: detectLang() === "en" }).catch(() => {});
      }
    },
  });
}

/**
 * Sends the notification when it is worth sending: never in "nunca", never
 * when the user is watching that exact pane, and in "fondo" only while the
 * window is in the background, which is the whole point of a push. The phone
 * has its own rule: whenever you are not at the computer.
 */
export async function notify(o: NotifyOpts): Promise<void> {
  if (o.mode === "nunca") return;
  fueraDelPc(o);
  const focused = document.hasFocus();
  if (o.aLaVista || (focused && (o.mode === "fondo" || o.looking))) return;

  const now = Date.now();
  const before = last.get(o.tag) ?? 0;
  if (now - before < COOLDOWN_MS) return;
  last.set(o.tag, now);

  if ((await pcEnSilencio()) || !(await allowed())) return;
  try {
    sendNotification({ title: o.title, body: o.body });
  } catch {
    // The system may block them; the pane's own glow still says it.
  }
  // Flash the taskbar button too: on Windows that is the signal people see.
  try {
    await getCurrentWindow().requestUserAttention(UserAttentionType.Informational);
  } catch {
    // Not fatal: the toast already went out.
  }
}

/**
 * A short chime for the same two moments as the toast: two notes, "terminó"
 * falling and "te pregunta" rising. The sound itself, its volume, whether it
 * is switched off and the user's own sound live in `lib/sonidos.ts`; this only
 * decides WHEN, with the same switch as the toasts.
 */
const CHIME_COOLDOWN_MS = 4000;
const lastChime = new Map<string, number>();

/** Says whether it rang. */
export function chime(kind: "done" | "ask", mode: NotifyMode, looking?: boolean): boolean {
  // The same switch that governs the toasts: "nunca" means nunca, sound too.
  if (mode === "nunca") return false;
  const focused = document.hasFocus();
  if (mode === "fondo" && focused) return false;
  if (focused && looking) return false;

  const now = Date.now();
  const before = lastChime.get(kind) ?? 0;
  if (now - before < CHIME_COOLDOWN_MS) return false;
  lastChime.set(kind, now);
  sonar(kind === "done" ? "termina" : "pregunta");
  return true;
}

/** Los «ha terminado» suenan juntos (`juntarFines.ts`). */
const fines = juntador();

/**
 * El final de un temporizador. No es el mismo aviso que «el agente terminó»: tú
 * pusiste el reloj y a las cero deja de contar, así que suena aunque estés
 * mirando la ventana (tres repiques, en `lib/sonidos.ts`).
 */
export function alarm(): void {
  sonar("temporizador");
}

/**
 * Cuánto se espera antes de avisar, para ver si la cosa aguanta.
 *
 * Tres segundos es lo que tarda un agente en encadenar el siguiente paso
 * después de tocar la campana: los turnos intermedios de un CLI que sigue
 * trabajando caen todos dentro de esa ventana. Y es poco para quien de verdad
 * ha terminado, que va a tardar mucho más que eso en volver a mirar.
 */
export const ESPERA_MS = 3000;

/** Los avisos en vuelo, para poder cancelarlos si el panel se cierra. */
const enVuelo = new Map<string, ReturnType<typeof setTimeout>>();

export interface AvisoOpts extends NotifyOpts {
  /** Cuál de las dos campanas. */
  sonido: "done" | "ask";
  /**
   * Si al cumplirse la espera esto sigue siendo verdad, se avisa. Si no, no
   * pasó nada: el agente siguió trabajando, o la pregunta se contestó sola.
   */
  sigueIgual: () => boolean;
}

/**
 * Avisar, pero solo si al cabo de un momento la cosa sigue igual.
 *
 * Un agente que termina un turno intermedio y arranca el siguiente un segundo
 * después disparaba el sonido y la notificación igual que uno que ha terminado
 * de verdad. Con nueve terminales eso son nueve pitidos por nada, y un aviso
 * que casi siempre miente es un aviso que se acaba apagando entero, que es
 * perder también los que sí importaban.
 *
 * La idea es de herdr, y su tamaño es el argumento: son diez líneas y se llevan
 * por delante la mayor parte de las alarmas falsas.
 *
 * El sonido va DENTRO de la espera, no antes: si sonara ya y luego se
 * cancelara el aviso, habría pitado por nada, que es justo lo que se evita.
 */
export function avisar(o: AvisoOpts): void {
  const antes = enVuelo.get(o.tag);
  if (antes) clearTimeout(antes);
  enVuelo.set(
    o.tag,
    setTimeout(() => {
      enVuelo.delete(o.tag);
      if (!o.sigueIgual()) return;
      const suena = () => chime(o.sonido, o.mode, o.looking);
      if (!o.aLaVista) {
        if (o.sonido === "done") fines.pedir({ tag: o.tag, sigueIgual: o.sigueIgual, suena });
        else suena();
      }
      void notify(o);
    }, ESPERA_MS),
  );
}

/** Forgets a pane's cooldowns when it closes. */
export function forgetPane(id: number): void {
  for (const key of [...last.keys()]) {
    if (key.startsWith(`${id}:`)) last.delete(key);
  }
  olvidarDelMovil(`${id}:`);
  fines.olvidar(`${id}:`);
  // Y los avisos que estaban esperando su turno: un panel cerrado no tiene
  // nada que decirte, y el `sigueIgual` de un componente desmontado leería un
  // ref congelado en su último valor.
  for (const key of [...enVuelo.keys()]) {
    if (key.startsWith(`${id}:`)) {
      clearTimeout(enVuelo.get(key));
      enVuelo.delete(key);
    }
  }
}
