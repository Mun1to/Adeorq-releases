import { invoke } from "@tauri-apps/api/core";
import { claveDe, partesDe, type Cuenta } from "./cuota";
import { historiaLeida } from "./historiaDeUso";
import { listProjects, type Limits } from "./pty";
import { conCache, nombreDeModelo, nombreDeProyecto, type Cubo, type Historia } from "./usoDelPerfil";

// «En qué se va la cuota»: lo gastado por cada cuenta desde que se renovó, una
// fila por conversación (`uso_conversaciones`, de sus transcripts), y la curva
// de su % (`cuota_historia`, lo que se apuntó cada vez que se leyó).
//
// Lo enseñan tres sitios (Munir, 2026-12-07, entre tres fotos): la pestaña Uso
// bajo cada batería, cada ficha de Perfil › Cuentas y una pantalla propia en el
// Perfil. La cifra son los tokens gastados, con la caché, como el resto del
// Perfil.

/** Lo gastado con un modelo en una conversación, el hilo o sus subagentes. */
export interface Gasto {
  modelo: string;
  subagentes: boolean;
  entrada: number;
  salida: number;
  cacheLeida: number;
  cacheEscrita: number;
  respuestas: number;
}

/** Quién la abrió: tú, un programa (`claude -p`), la app de escritorio u otra sesión. */
export type Clase = "propia" | "programa" | "escritorio" | "delegada";

export interface Conversacion {
  id: string;
  cli: string;
  cuenta: string;
  proyecto: string;
  titulo: string;
  clase: Clase;
  /** La sesión que la abrió, si es delegada. */
  abiertaPor: string;
  /** El nombre con que nació su terminal, si es delegada. */
  nombre: string;
  desde: string;
  hasta: string;
  /** Su última respuesta, al minuto (vacía en lo leído antes de apuntarla). */
  ultima: string;
  gastos: Gasto[];
}

/** Una lectura de la cuota de una cuenta, como la apuntó `cuota_historia`. */
export interface LecturaCuota {
  at: number;
  cuenta: string;
  lineas: Limits["lines"];
}

/** La ventana larga de una cuenta (la semana o el mes) y cuánto lleva. */
export interface Ventana {
  desde: number;
  renueva: number;
  pct: number;
  periodo: "semana" | "mes";
}

const DIA_MS = 86_400_000;

/** Desde cuándo cuenta lo que lleva gastado: lo que dura su ventana, hacia
    atrás desde que se renueva. Sin porcentaje, sin fecha o con una fecha ya
    pasada (una lectura guardada de antes de renovarse), no se sabe.
    La semana son 168 horas justas, también si cruza el cambio de hora. El mes
    de Codex son 30 días (su `window_minutes`, 43.200); el de los demás, el
    mismo día del mes anterior en UTC, sin pasarse de su último día. */
export function ventanaDe(l: Limits, proveedor = "", ahora = Date.now()): Ventana | null {
  const p = partesDe(l, ahora);
  if (p.semanal == null || p.renueva == null || p.renueva <= ahora) return null;
  const periodo = p.periodo ?? "semana";
  const desde = periodo === "semana" ? p.renueva - 7 * DIA_MS : proveedor === "codex" ? p.renueva - 30 * DIA_MS : mesAntes(p.renueva);
  return { desde, renueva: p.renueva, pct: p.semanal, periodo };
}

function mesAntes(ms: number): number {
  const d = new Date(ms);
  const dia = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dia, ultimo));
  return d.getTime();
}

/** La hora UTC de un instante como la escriben los cubos: `2026-12-07T09`. */
export const horaUTC = (ms: number): string => new Date(ms).toISOString().slice(0, 13);

export const tokensDe = (g: Gasto): number => g.entrada + g.salida + g.cacheLeida + g.cacheEscrita;

/** Una conversación lista para pintar. */
export interface Fila {
  id: string;
  titulo: string;
  clase: Clase;
  abiertaPor: string;
  cli: string;
  proyecto: string;
  modelo: string;
  tokens: number;
  /** Su parte de lo gastado por la cuenta en la ventana, de 0 a 1. */
  parte: number;
  hasta: string;
  /** Cuándo gastó por última vez, en ms. Si solo se sabe la hora (lo leído
      antes de apuntarla, que no ha vuelto a hablar), la media hora de esa hora. */
  ultima: number;
}

export type Orden = "gasto" | "reciente";

/** Las filas en el orden pedido, sin tocar las de entrada: «gasto», de la que
    más se llevó a la que menos; «reciente», de la última que gastó hacia atrás. */
export function ordenar(filas: readonly Fila[], orden: Orden): Fila[] {
  if (orden === "gasto") return [...filas];
  return [...filas].sort((a, b) => b.ultima - a.ultima || b.tokens - a.tokens);
}

const ORDEN = "adeorq-gasto-orden";
const avisar = new Set<(o: Orden) => void>();

export function ordenGuardado(): Orden {
  return localStorage.getItem(ORDEN) === "reciente" ? "reciente" : "gasto";
}

/** El mismo orden en todas las listas de gasto a la vez (las de cada batería y
    la pantalla entera), y se recuerda al cerrar. */
export function guardarOrden(o: Orden) {
  localStorage.setItem(ORDEN, o);
  for (const f of avisar) f(o);
}

export function alCambiarOrden(f: (o: Orden) => void): () => void {
  avisar.add(f);
  return () => avisar.delete(f);
}

/** Las filas, de la que más gastó a la que menos. El modelo de cada una es el
    que más tokens se llevó en ella. */
export function filasDe(convs: readonly Conversacion[]): Fila[] {
  const total = convs.reduce((n, c) => n + c.gastos.reduce((m, g) => m + tokensDe(g), 0), 0) || 1;
  return convs
    .map((c) => {
      const porModelo = new Map<string, number>();
      for (const g of c.gastos) porModelo.set(nombreDeModelo(g.modelo), (porModelo.get(nombreDeModelo(g.modelo)) ?? 0) + tokensDe(g));
      const tokens = [...porModelo.values()].reduce((a, b) => a + b, 0);
      const modelo = [...porModelo].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
      return {
        id: c.id,
        titulo: c.titulo.trim(),
        clase: c.clase,
        abiertaPor: c.abiertaPor,
        cli: c.cli,
        proyecto: nombreDeProyecto(c.proyecto),
        modelo,
        tokens,
        parte: tokens / total,
        hasta: c.hasta,
        ultima: Date.parse(c.ultima || `${c.hasta}:30:00Z`) || 0,
      };
    })
    .filter((f) => f.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens || b.hasta.localeCompare(a.hasta));
}

export type Eje = "quien" | "proyecto" | "modelo";

export interface Trozo {
  clave: string;
  tokens: number;
  parte: number;
}

/** Lo gastado repartido por quién abrió cada conversación, por proyecto o por modelo. */
export function repartir(filas: readonly Fila[], eje: Eje): Trozo[] {
  const total = filas.reduce((n, f) => n + f.tokens, 0) || 1;
  const m = new Map<string, number>();
  for (const f of filas) {
    const k = eje === "quien" ? f.clase : eje === "proyecto" ? f.proyecto : f.modelo;
    m.set(k, (m.get(k) ?? 0) + f.tokens);
  }
  return [...m].map(([clave, tokens]) => ({ clave, tokens, parte: tokens / total })).sort((a, b) => b.tokens - a.tokens);
}

export interface Punto {
  at: number;
  pct: number;
}

/** La curva del % de una cuenta en su ventana. Con dos lecturas apuntadas o más,
    son ellas. Si no (el apunte empezó el 2026-12-07), se estima: el % de ahora
    repartido según los tokens que se gastaron cada hora, y lo dice. */
export function curvaDe(
  lecturas: readonly LecturaCuota[],
  cubos: readonly Cubo[],
  clave: string,
  v: Ventana,
  ahora = Date.now(),
): { puntos: Punto[]; estimada: boolean } {
  const reales = lecturas
    .filter((l) => l.cuenta === clave && l.at >= v.desde && l.at <= ahora)
    .map((l) => ({ at: l.at, pct: partesDe({ lines: l.lineas, note: "", plan: "" }, l.at).semanal }))
    .filter((p): p is Punto => p.pct != null)
    .sort((a, b) => a.at - b.at);
  if (reales.length >= 2) return { puntos: reales, estimada: false };
  const desde = horaUTC(v.desde);
  const porHora = new Map<string, number>();
  for (const c of cubos) {
    if (c.cuenta !== clave || c.hora < desde) continue;
    porHora.set(c.hora, (porHora.get(c.hora) ?? 0) + conCache(c));
  }
  const total = [...porHora.values()].reduce((a, b) => a + b, 0);
  const puntos: Punto[] = [{ at: v.desde, pct: 0 }];
  let llevado = 0;
  for (const [hora, n] of [...porHora].sort((a, b) => a[0].localeCompare(b[0]))) {
    llevado += n;
    puntos.push({ at: Date.parse(`${hora}:00:00Z`) + 3_600_000, pct: total ? (llevado / total) * v.pct : 0 });
  }
  puntos.push({ at: ahora, pct: v.pct });
  return { puntos, estimada: true };
}

// Lo leído, un minuto: la pestaña Uso, la ficha y la pantalla piden lo mismo y
// cada lectura coge el cerrojo de `uso_historia`.
const VIDA_MS = 60_000;
const leidas = new Map<string, { at: number; promesa: Promise<Conversacion[]> }>();
let lecturas: { at: number; promesa: Promise<LecturaCuota[]> } | null = null;

/** Las conversaciones de una cuenta desde `desde`. */
export function leerConversaciones(cuenta: Cuenta, desde: number): Promise<Conversacion[]> {
  const k = `${claveDe(cuenta)}@${horaUTC(desde)}`;
  const ya = leidas.get(k);
  if (ya && Date.now() - ya.at < VIDA_MS) return ya.promesa;
  const promesa = listProjects()
    .catch(() => [])
    .then((ps) =>
      invoke<Conversacion[]>("uso_conversaciones", {
        cuentas: [{ provider: cuenta.provider, dir: cuenta.dir }],
        proyectos: ps.map((p) => p.path),
        desde: horaUTC(desde),
      }),
    );
  leidas.set(k, { at: Date.now(), promesa });
  promesa.catch(() => leidas.delete(k));
  return promesa;
}

const cubosDe = new Map<string, { at: number; promesa: Promise<Cubo[]> }>();

/** Los cubos de una cuenta, para su curva estimada: los de la historia que ya
    leyó el Perfil, si la trae, o pedidos solo para ella. Nunca por
    `leerHistoria`, que guarda lo último leído para todo el Perfil: con una lista
    de cuentas a medias dejaría allí una historia a medias. */
export function leerCubos(cuenta: Cuenta): Promise<Cubo[]> {
  const clave = claveDe(cuenta);
  const ya = historiaLeida();
  if (ya?.cubos.some((c) => c.cuenta === clave)) return Promise.resolve(ya.cubos);
  const guardada = cubosDe.get(clave);
  if (guardada && Date.now() - guardada.at < VIDA_MS) return guardada.promesa;
  const promesa = invoke<Historia>("uso_historia", { cuentas: [{ provider: cuenta.provider, dir: cuenta.dir }], proyectos: [] }).then((h) => h.cubos);
  cubosDe.set(clave, { at: Date.now(), promesa });
  promesa.catch(() => cubosDe.delete(clave));
  return promesa;
}

/** Las lecturas de cuota apuntadas, de todas las cuentas, desde hace 35 días. */
export function leerLecturas(): Promise<LecturaCuota[]> {
  if (lecturas && Date.now() - lecturas.at < VIDA_MS) return lecturas.promesa;
  const promesa = invoke<LecturaCuota[]>("cuota_historia", { desde: Date.now() - 35 * 86_400_000 }).catch(() => []);
  lecturas = { at: Date.now(), promesa };
  return promesa;
}

// Ir a la pantalla desde la pestaña Uso o desde una ficha, con esa cuenta ya
// elegida: la vista la cambia `useAtajosGlobales` al oír el aviso.
export const IR_A_VISTA = "adeorq-ir-a-vista";
let pedida = "";

export function verEnQueSeVa(clave: string): void {
  pedida = clave;
  window.dispatchEvent(new CustomEvent(IR_A_VISTA, { detail: "gasto" }));
}

/** La cuenta que se pidió al entrar, una sola vez. */
export function cuentaPedida(): string {
  const k = pedida;
  pedida = "";
  return k;
}
