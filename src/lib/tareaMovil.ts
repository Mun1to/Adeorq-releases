// Lo tuyo de hoy, al móvil y de una en una (Munir, 2026-12-25: «no puedes ponerme
// notificaciones en mi móvil de lo que tengo que hacer»).
//
// La lista no es de Adeorq: es la que ya llevas, y la lee `src-tauri/src/tareas.rs`.
// Aquí solo se decide cuál sale y cuándo. Sale la más fácil, porque cincuenta cosas a
// la vez con las que cuestan arriba hacen que no se empiece ninguna.

import { invoke } from "@tauri-apps/api/core";
import { estasDelante } from "./delante";

/** Una cosa de tu lista, ya limpia (`tareas::limpia`). */
export interface Tarea {
  clave: string;
  tipo: "tarea" | "decision";
  proyecto: string;
  titulo: string;
  porque: string;
  pasos: string[];
  /** Sus botones abren algo de este equipo: en el móvil no hay nada que tocar. */
  enElPc: boolean;
  /** Solo los que valen en un móvil: una web o algo que copiar. */
  botones: { texto: string; url?: string; copiar?: string }[];
  /** Las apps que abren los botones que aquí no valen («instagram»). */
  apps?: string[];
  opciones: { texto?: string; detalle?: string }[];
  /** Lo que hay que contar al acabarla. */
  dime: string;
  /** «2026-12-25». */
  dia: string;
  /** «09:00», si tiene. */
  hora: string;
  desde: string | null;
  vence: string | null;
  bloqueado: boolean;
}

/** Los avisos de hoy. */
export interface Avisadas {
  dia: string;
  de: { clave: string; cuando: number }[];
}

const AL_DIA = 3;
const ENTRE_MS = 3 * 60 * 60_000;
/** De 16:30 a 23:00, en minutos (Munir, 2026-12-25: «horarios de tarde»). */
const EMPIEZA = 16 * 60 + 30;
const ACABA = 23 * 60;
/** Antes de las seis, los «buenos días» son de quien aún no se ha acostado. */
const AMANECE = 6 * 60;
const MIRAR_MS = 5 * 60_000;
const CLAVE = "adeorq-tareas-avisadas";

const dos = (n: number) => String(n).padStart(2, "0");
export const diaDe = (d: Date) => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
const minutoDe = (d: Date) => d.getHours() * 60 + d.getMinutes();

/** Si a esta hora se te puede avisar: por la tarde, y antes solo si ya has dado los
    buenos días hoy (`tareas::buenos_dias`, cuándo los diste). */
export function esHora(ahora: Date, buenosDias: number | null): boolean {
  const minuto = minutoDe(ahora);
  if (minuto >= EMPIEZA) return minuto < ACABA;
  if (!buenosDias || buenosDias > ahora.getTime()) return false;
  const dados = new Date(buenosDias);
  return diaDe(dados) === diaDe(ahora) && minutoDe(dados) >= AMANECE;
}

/** Si hoy cabe otra: ni más de tres, ni dos seguidas. */
const cabeOtra = (ahora: Date, a: Avisadas) => a.de.length < AL_DIA && a.de.every((x) => ahora.getTime() - x.cuando >= ENTRE_MS);

/** Instagram, X y TikTok, como se escriben y como se dicen. */
const DE_REDES = /instagram|(?<![\p{L}\p{N}])(?:insta|reels?|stor(?:y|ies)|ti[kc][\s-]?to[kc]|twitter|(?:re)?tuit\p{L}*|tweets?|(?:tus|en) redes|redes sociales|(?:www\.)?(?:x\.com|t\.co|ig\.me|instagr\.am))(?![\p{L}\p{N}])|𝕏/iu;
const SIGLAS = /(?<![\p{L}\p{N}])(?:IG|TT)(?![\p{L}\p{N}])/u;
/** La X es la red detrás de una palabra que lleva allí («en X», «LinkedIn y X»), y no en
    «marca con una X», «rayos X» o «el iPhone X». */
const LA_X = /(?<![\p{L}\p{N}])(?:(?:en|por|a|de|desde|con|y|e|o|u)\s+(?:x|equis)|(?<=[,/]\s?)x)(?![\p{L}\p{N}])/iu;
const SU_WEB = /(?:^|\.)(?:instagram\.com|instagr\.am|ig\.me|tiktok\.com|twitter\.com|x\.com|t\.co)$/;
/** Una decisión que manda a mirar algo. */
const VE_ALLI = /(?<!\p{L})(?:ábr|abr|mír|mir|entr|búsc|busc|ve a )/iu;

const nombraRedes = (x = "") => DE_REDES.test(x) || SIGLAS.test(x) || LA_X.test(x);
const esSuWeb = (url = "") => URL.canParse(url) && SU_WEB.test(new URL(url).hostname);

/** Si para hacerla hay que abrir Instagram, X o TikTok en el móvil: esas no se avisan
    nunca. En una tarea basta con que los nombre: «Publica el vídeo» solo dice en qué
    redes en su porqué. Una decisión que habla de ellos se contesta sin abrirlos, salvo
    que mande mirar allí. De un enlace cuenta a qué web va, y no sus letras. */
export function pideRedes(t: Tarea): boolean {
  const hacer = [...t.pasos, ...t.botones.map((b) => b.texto), ...(t.apps ?? [])];
  const cuenta = [t.titulo, t.porque, t.dime, t.proyecto, ...t.opciones.flatMap((o) => [o.texto, o.detalle])];
  return t.botones.some((b) => esSuWeb(b.url)) || hacer.some(nombraRedes)
    || cuenta.some((x) => nombraRedes(x) && (t.tipo === "tarea" || VE_ALLI.test(x ?? "")));
}

/** «2026-12-25» o «2026-12-25T20:00»: el momento, en la hora de aquí. */
const momento = (s: string) => new Date(s.length === 10 ? `${s}T00:00` : s);

/** Si es de hoy, ya le toca y no se ha pasado. */
function esDeAhora(t: Tarea, ahora: Date): boolean {
  const hoy = diaDe(ahora);
  if (t.dia !== hoy && ![t.desde, t.vence].some((x) => x && diaDe(momento(x)) === hoy)) return false;
  if (t.hora && t.hora.padStart(5, "0") > `${dos(ahora.getHours())}:${dos(ahora.getMinutes())}`) return false;
  if (t.desde && momento(t.desde) > ahora) return false;
  return !(t.vence && t.vence.length > 10 && momento(t.vence) <= ahora);
}

/** Lo que cuesta, a ojo: decir sí o no es lo que menos; con la página a un toque, sus
    pasos; lo que no se puede hacer desde el móvil o pide contar algo, al final. */
export function loQueCuesta(t: Tarea): number {
  if (t.tipo === "decision") return t.opciones.length > 4 ? 1 : 0;
  return 2 + t.pasos.length + (t.botones.length ? 0 : 6) + (t.dime ? 3 : 0);
}

/** El aviso: la propia cosa de título, que es lo único que se lee de un vistazo. */
export const loQueDice = (t: Tarea) => ({ titulo: t.titulo, cuerpo: [t.proyecto, t.porque || "Te toca hoy."].filter(Boolean).join(" · ").slice(0, 240) });

/** La que toca: de hoy, sin avisar, que se pueda hacer con el móvil, y la más fácil. */
export function laMasFacil(tareas: Tarea[], ahora: Date, avisadas: string[]): Tarea | null {
  const deHoy = tareas.filter((t) => !t.bloqueado && (t.tipo === "decision" || !t.enElPc) && !avisadas.includes(t.clave) && esDeAhora(t, ahora) && !pideRedes(t));
  return deHoy.sort((a, b) => loQueCuesta(a) - loQueCuesta(b) || (a.hora || "99").localeCompare(b.hora || "99"))[0] ?? null;
}

function leerAvisadas(hoy: string): Avisadas {
  try {
    const a = JSON.parse(localStorage.getItem(CLAVE) ?? "") as Avisadas;
    if (a.dia === hoy && Array.isArray(a.de)) return a;
  } catch {
    // Sin nada guardado, o roto: el día empieza de cero.
  }
  return { dia: hoy, de: [] };
}

async function mirar(): Promise<void> {
  const ahora = new Date();
  const a = leerAvisadas(diaDe(ahora));
  if (!cabeOtra(ahora, a) || estasDelante()) return;
  // Los buenos días solo se miran antes de la tarde, y sin leer la lista.
  if (!esHora(ahora, minutoDe(ahora) < EMPIEZA ? await invoke<number | null>("buenos_dias") : null)) return;
  const r = await invoke<{ dormido: boolean; tareas: Tarea[] } | null>("tareas_de_hoy");
  if (!r || r.dormido) return;
  const t = laMasFacil(r.tareas, ahora, a.de.map((x) => x.clave));
  if (!t) return;
  // `movil_avisar` dice a cuántos móviles va: sin ninguno, no cuenta como avisada.
  const moviles = await invoke<number>("movil_avisar", { ...loQueDice(t), url: `/#tarea=${t.clave}`, tipo: "tarea" });
  if (moviles) localStorage.setItem(CLAVE, JSON.stringify({ dia: a.dia, de: [...a.de, { clave: t.clave, cuando: ahora.getTime() }] }));
}

/** Se monta una vez, desde la campana. Devuelve cómo soltarlo. */
export function conectarTareas(): () => void {
  const reloj = window.setInterval(() => void mirar().catch(() => {}), MIRAR_MS);
  return () => window.clearInterval(reloj);
}
