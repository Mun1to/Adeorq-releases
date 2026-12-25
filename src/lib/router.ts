// El router de decisión: a quién se le da este encargo.
//
// Es la otra mitad de `models.ts`. Aquella tabla elige el modelo DENTRO de
// Claude a partir de una etiqueta de rol; esta pieza elige el destino entero
// (CLI, cuenta, modelo y esfuerzo) a partir de lo que la tarea exige de verdad
// y de lo que hay disponible AHORA en el equipo.
//
// El reparto de trabajo es el de la casa (`IDEAS.md`, 2026-07-22): **el modelo
// interpreta, el código determinista restringe**. El modelo lee el pedido de
// Munir y dice qué exige (¿recado o juicio?, ¿qué pasa si sale mal?); todo lo
// que viene después ocurre aquí, sin una sola llamada, porque depende de datos
// que el modelo no tiene y que además cambian cada hora: qué CLIs hay
// instalados, qué cuentas han iniciado sesión y cuánta semana queda en cada
// una.
//
// Y hay una razón de producto para que sea código y no prompt: una
// recomendación que no se puede explicar línea a línea no se puede corregir.
// Cada regla de aquí deja escrito su porqué en la receta, así que la ficha del
// Asistente puede decir «es un recado y te queda un 18 % de semana» en vez de
// «he decidido haiku».

import type { Account } from "./pty";
import { makeT, type Translate } from "./i18n";
import { modelForRole, type ModelAlias } from "./models";
import { proveedorDe, providerOf, sabe } from "./providers";
import { reglaQueManda, type ReglaRouter } from "./reglasRouter";

/** Sin traductor, las frases salen en español tal cual están escritas aquí.
    Con el de la app en inglés (`Mundo.t`), cada una sale por `i18n.ts`. */
const ES: Translate = makeT("es");

export const ESFUERZOS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Esfuerzo = (typeof ESFUERZOS)[number];

/** Lo que la tarea EXIGE, que es lo único que se le pide al modelo decidir. */
export type Clase = "recado" | "oficio" | "juicio";

/** De qué va el trabajo. Pesa en el contexto y en el CLI, no en el cerebro. */
export type Trabajo = "codigo" | "texto" | "lectura" | "diseno";

export interface Exigencia {
  /**
   * recado  cosas mecánicas: renombrar, traducir, formatear, un typo.
   * oficio  el grueso: escribir una función, un refactor, unos tests, estilos.
   * juicio  donde equivocarse sin que se note sale caro: seguridad, auditoría,
   *         revisión, arquitectura, un bug que no se reproduce.
   */
  clase: Clase;
  /** Qué pasa si sale mal Y NO SE NOTA. Es lo que sube de cerebro, no el tamaño. */
  consecuencia: "baja" | "alta";
  /** Si va a leer o escribir mucho. Pesa en el contexto, no en el modelo. */
  largo: boolean;
  trabajo: Trabajo;
}

/** Una cuenta con lo que se sabe de ella ahora mismo. */
export interface CuentaViva {
  cuenta: Account;
  /** Su CLI está en el PATH de este equipo. */
  instalado: boolean;
  /** Ha iniciado sesión, según sus propios archivos de credenciales. */
  conectada: boolean;
  /**
   * Porcentaje de la semana YA GASTADO (0-100), cuando se puede saber.
   *
   * Solo Claude Code publica esto (`providers.ts` lo marca con `usage`), así
   * que en los demás vale `undefined` y el router NO se lo inventa: una cuenta
   * de la que no sabemos el gasto se trata como disponible, y se dice.
   */
  gastado?: number;
  /** Cuándo vuelve a cero esa semana, en milisegundos. Sin poner: no se sabe. */
  renueva?: number;
  /** Si el periodo largo es la semana o el mes (Copilot, Codex gratis). */
  periodo?: "semana" | "mes";
  /** Terminales abiertas en ella desde su última lectura y aún vivas: pesan
      en su gasto hasta que llegue la lectura siguiente (`PESO_TERMINAL`). */
  abiertas?: number;
  /** El % gastado del tope de 5 horas, que no se pierde pero PARA la cuenta. */
  sesion?: number;
  /** Cuándo vuelve a cero el tope de 5 horas, en milisegundos. */
  sesionRenueva?: number;
  /**
   * El plan contratado, tal como lo escribe el CLI en sus credenciales:
   * "max", "pro"… Vacío o sin poner significa que no se ha podido leer, y
   * entonces NO se limita nada: tratar un plan desconocido como el más pobre
   * le quitaría opus a alguien que lo está pagando.
   */
  plan?: string;
  /** Por qué no puede trabajar aunque tenga la sesión iniciada (un pago
      pendiente, la sesión caducada), visto en la pantalla de una terminal que
      nació en ella (`apuntarMuerta` en `relevoCuota.ts`). Sin poner: puede. */
  muerta?: string;
}

/**
 * El techo que pone el plan de pago.
 *
 * Sin suscripción, cada turno de opus sale del bolsillo por tokens, así que la
 * recomendación baja sola. Con Pro cabe, pero se avisa. Con Max o Ultra (el
 * antiguo Max 20x) no se toca nada. Lo intocable (juicio, o consecuencia alta)
 * NO baja por esto, igual que no baja por la cuota: ahorrar cerebro en una
 * auditoría cuesta repetirla.
 */
export function techoDelPlan(plan: string | undefined): ModelAlias | null {
  const p = (plan ?? "").toLowerCase();
  if (!p) return null;
  if (p.includes("max") || p.includes("ultra")) return null;
  if (p.includes("pro") || p.includes("team") || p.includes("enterprise")) return null;
  // Lo que queda es gratis o algo que no reconocemos como suscripción de pago.
  return "sonnet";
}

/**
 * El modelo con que nace una terminal en una cuenta, dentro del techo de su
 * plan. `elegirCuenta` ya prefiere una cuenta que dé el modelo pedido, pero si
 * no hay ninguna se queda con la que haya, y `open_pane` la abría igual con
 * `--model opus` en un plan gratuito (revisor, 2026-11-02). Aquí se baja y se
 * dice por qué. PESO y techo son los mismos que usa `recetar`.
 */
export function modeloParaSuPlan(modelo: ModelAlias, plan: string | undefined, t: Translate = ES): { modelo: ModelAlias; porque?: string } {
  const techo = techoDelPlan(plan);
  if (!techo || PESO[modelo] <= PESO[techo]) return { modelo };
  return {
    modelo: techo,
    porque: t("Nace con {techo} y no con {modelo}: su plan («{plan}») no lo cubre, y cada turno se facturaría aparte.", { techo, modelo, plan: plan ?? "" }),
  };
}

/** Si el plan da para opus sin que duela. Solo cambia el aviso, no la receta. */
function planJusto(plan: string | undefined): boolean {
  const p = (plan ?? "").toLowerCase();
  return p.includes("pro") && !p.includes("max");
}

export interface Mundo {
  cuentas: CuentaViva[];
  /** El panel que Munir tiene delante, para poder comparar con lo que hay puesto. */
  panel?: { model?: string; effort?: string; name?: string };
  /** Cuándo se avisa de que lo puesto no cuadra. Sin decir nada: solo lo gordo. */
  avisos?: ModoAviso;
  /** Los clientes que el usuario dijo que usa (bienvenida). Vacío o sin poner:
      valen todos los que estén instalados y conectados. */
  usa?: string[];
  /** Las reglas que Munir dejó escritas en la memoria (`reglasRouter.ts`).
      Solo las mira `recetarConMemoria`; `recetar` a secas no sabe de ellas. */
  reglas?: ReglaRouter[];
  /** El reloj, para los bancos. Sin poner, ahora. */
  ahora?: number;
  /** El traductor de la app: con él, el porqué y los avisos salen en su idioma.
      Sin poner, en español (los bancos, y el MCP, que habla con un agente). */
  t?: Translate;
}

/**
 * Cuánto opina el router sin que se lo pidan.
 *
 * "gordas"  solo cuando el cerebro puesto y el que pide la tarea se llevan un
 *           abismo (un opus para un recado, un haiku para una auditoría).
 * "siempre" cualquier diferencia, aunque sea de un escalón.
 * "nunca"   ni una palabra: la recomendación sale igual, pero sin señalar el
 *           panel que tienes delante.
 */
export type ModoAviso = "gordas" | "siempre" | "nunca";

const AVISO_KEY = "adeorq-router-avisos";

/** Lo elegido en Ajustes. Por defecto solo lo gordo: un aviso que salta cada
    vez acaba ignorándose, que es peor que no tenerlo. */
export function modoAviso(): ModoAviso {
  const v = localStorage.getItem(AVISO_KEY);
  return v === "siempre" || v === "nunca" ? v : "gordas";
}

export function guardarModoAviso(m: ModoAviso): void {
  localStorage.setItem(AVISO_KEY, m);
}

export interface Receta {
  /** Id de proveedor (`providers.ts`): "claude", "codex", "agy"… */
  cli: string;
  cuenta?: Account;
  /** El escalón de la casa (haiku/sonnet/opus). Claude lo entiende tal cual;
   *  a Codex y Gemini se lo traduce la tabla de proveedores (`modelos`). */
  modelo?: ModelAlias;
  esfuerzo?: Esfuerzo;
  /** Las razones, en cristiano y en orden de peso. Se pintan tal cual. */
  porque: string[];
  /** Cuáles de ellas hablan del modelo (la clase del trabajo, lo que sube un
      escalón, el cerebro por defecto, lo largo) y no de la cuenta o la semana. */
  delModelo?: string[];
  /** Lo que se dice sin que lo pidas, cuando lo puesto no cuadra de verdad. */
  aviso?: string;
  /** El plan B, cuando existe uno con sentido. */
  alternativa?: { cli: string; cuenta?: Account; modelo?: ModelAlias; porque: string };
}

/**
 * Cuánto pesa cada cerebro, tomando haiku como 1.
 *
 * Son las proporciones del precio de entrada de la lista pública (haiku 1 $,
 * sonnet 3 $, opus 5 $, fable 10 $ por millón). Con una suscripción no se paga
 * en dólares sino en cuota, y ahí la proporción no es idéntica; el ORDEN sí,
 * que es lo único que este número decide. Por eso se enseña como «×5» y nunca
 * como una cantidad de dinero: sería inventarse una factura que no existe.
 */
export const PESO: Record<ModelAlias, number> = { haiku: 1, sonnet: 3, opus: 5, fable: 10 };

/** De menos a más cerebro, que es el orden en el que se sube y se baja. */
const ESCALA: ModelAlias[] = ["haiku", "sonnet", "opus"];

/** El cerebro que pide cada clase cuando nada más interviene. */
const POR_CLASE: Record<Clase, ModelAlias> = {
  recado: "haiku",
  oficio: "sonnet",
  juicio: "opus",
};

/** Cuánto se piensa las cosas, por clase. La otra palanca del precio. */
const ESFUERZO_CLASE: Record<Clase, Esfuerzo> = {
  recado: "low",
  oficio: "medium",
  juicio: "high",
};

/**
 * A partir de aquí la semana va justa y conviene no gastar de más.
 *
 * No es el 100 % a propósito: avisar cuando ya no queda nada no sirve de nada.
 * El 78 deja margen para terminar lo que estés haciendo con el cerebro bueno.
 */
const APRETADA = 78;

/** A partir de aquí esa cuenta se da por gastada para lo que no sea urgente. */
const AGOTADA = 92;

/**
 * Y cerca de renovarse, el tope sube: lo que no se gaste antes se tira. Con la
 * principal al 93 % y renovándose en 3 h, `open_pane` la descartaba justo cuando
 * era la que más cuota perdía, y Munir pidió gastarla («la cuota renueva en 3 h,
 * aprovecha ahora», 9-dic-2026). A menos de seis horas el margen del 92 % ya no
 * protege nada que no vaya a volver solo.
 */
const AGOTADA_CERCA = 99;
const CERCA_MS = 6 * 3_600_000;

/**
 * Y entre las seis y las veinticuatro horas, a medias: hasta el 97 % para Sonnet y
 * Haiku, que gastan menos, y del 92 para arriba nada en Opus, que ese resto es de
 * la sesión que Munir tiene abierta. El 15-dic-2026, con la principal al 93 % y 16 h
 * por delante, se abrieron tres terminales en otro CLI y ese 7 % se perdió.
 */
const AGOTADA_BARATO = 97;
const MISMO_DIA_MS = 24 * 3_600_000;

/** El % a partir del cual esa cuenta no tiene sitio ahora, para abrir con ese modelo. */
export function topeDe(c: CuentaViva, ahora: number, modelo?: ModelAlias): number {
  const falta = c.renueva && c.renueva > ahora ? c.renueva - ahora : Infinity;
  if (falta < CERCA_MS) return AGOTADA_CERCA;
  const barato = (modelo === "sonnet" || modelo === "haiku") && sabe(c.cuenta.provider, "modelo");
  return falta < MISMO_DIA_MS && barato ? AGOTADA_BARATO : AGOTADA;
}

function subir(m: ModelAlias): ModelAlias {
  const i = ESCALA.indexOf(m);
  return i < 0 || i === ESCALA.length - 1 ? m : ESCALA[i + 1];
}

function bajar(m: ModelAlias): ModelAlias {
  const i = ESCALA.indexOf(m);
  return i <= 0 ? m : ESCALA[i - 1];
}

/**
 * Lo que NO se abarata por mucho que apriete la cuota.
 *
 * Vive en una función y no repetido en las dos ramas de cuota porque ya se
 * escribió dos veces y salieron distintas: la de «semana justa» miraba la
 * clase y la consecuencia, y la de «semana agotada» solo la consecuencia, así
 * que una auditoría se abarataba sola en cuanto la cuenta pasaba del 92 %. Lo
 * encontró `scripts/router-check.ts`, no el compilador.
 *
 * El criterio: en lo de juicio, ahorrar cerebro no ahorra nada. Una revisión
 * barata que no encuentra el fallo cuesta el trabajo entero otra vez, y encima
 * te deja tranquilo mientras tanto.
 */
function esIntocable(ex: Exigencia): boolean {
  return ex.clase === "juicio" || ex.consecuencia === "alta";
}

/**
 * En qué es razonable relevar a Claude, y por qué.
 *
 * OJO con cómo hay que leer esta tabla: es la OPINIÓN de la casa, no una
 * medida. No hay banco de pruebas detrás, así que solo entra en juego cuando
 * ya hay un motivo objetivo para no usar Claude (no queda semana), y nunca
 * para adelantarlo. Decir «esto se hace mejor con Codex» sin nada que lo
 * respalde sería exactamente el tipo de recomendación que no se puede
 * defender, y este router existe para lo contrario.
 *
 * El desempate real, y ese sí es un hecho: Adeorq lee de verdad las sesiones
 * de Claude (título, estado, contexto, transcript, cuota). Con otro CLI el
 * panel funciona igual pero ve menos, así que cambiar tiene un coste que no
 * aparece en ninguna factura.
 */
const RELEVOS: Array<{ cli: string; fuerte: Trabajo[]; porque: string }> = [
  { cli: "codex", fuerte: ["codigo", "texto"], porque: "es el relevo más parecido para código" },
  { cli: "agy", fuerte: ["lectura", "diseno"], porque: "Gemini aguanta bien leer mucho de golpe" },
  { cli: "gemini", fuerte: ["lectura", "texto"], porque: "va sobrado de contexto para leer" },
  { cli: "opencode", fuerte: ["codigo"], porque: "está conectado y sirve para esto" },
];

/** Las de un CLI que están instaladas y con sesión iniciada. */
function vivas(mundo: Mundo, cli: string): CuentaViva[] {
  return mundo.cuentas.filter((c) => c.cuenta.provider === cli && c.instalado && c.conectada);
}

/**
 * La que más semana le queda.
 *
 * Una cuenta sin dato de gasto cuenta como media semana, ni preferida ni
 * descartada. Tratarla como 0 la pondría siempre la primera, y entonces una
 * cuenta cuyo `/usage` falló adelantaría a otra que SÍ dijo que le sobra
 * semana, que es exactamente la decisión contraria a la que hay que tomar.
 */
const DESCONOCIDA = 50;
/** Sin fecha de renovación se cuenta como una semana entera por delante. */
const DIAS_SIN_FECHA = 7;
/** Y nunca menos de seis horas: a punto de renovarse, la cuenta no es infinita. */
const DIAS_MINIMO = 0.25;
const DIA_MS = 86_400_000;

/** Lo que dice `elegirCuenta`: cuál, por qué, y si fue a la fuerza. */
export interface Eleccion {
  viva: CuentaViva;
  /** Una frase, para la respuesta de `open_pane`, `get_usage` y el porqué. */
  porque: string;
  /** Todas estaban paradas o por encima del 92 %: se eligió igual, y se dice. */
  sinSitio: boolean;
}

/** Si el tope de 5 horas la tiene parada ahora. Uno ya renovado no para. */
export function parada(c: CuentaViva, ahora: number): boolean {
  if (c.sesion == null || c.sesion < 100) return false;
  return !(c.sesionRenueva && c.sesionRenueva <= ahora);
}

/**
 * Lo que pesa cada terminal abierta en una cuenta desde su última lectura, en
 * puntos de su %. La foto de cuota tarda hasta diez minutos en refrescarse y
 * abrir no reserva nada, así que tres aperturas seguidas veían la misma cuenta
 * fresca y caían las tres en ella: una Pro pasó del 6 % al 87 % con tres
 * terminales en una hora (revisor, 2026-11-02), unos 27 puntos por terminal y
 * hora. Diez es lo que gasta una en poco más de veinte minutos, lo que tarda en
 * llegar la lectura siguiente con margen: basta para que la segunda apertura
 * mire a otra cuenta si estaban cerca, sin vaciar a la que de verdad pierde más.
 */
const PESO_TERMINAL = 10;

/**
 * Cuánto tarda el gasto de una terminal en salir en la lectura de su cuenta. En
 * frío, la lectura que dispara la propia apertura llega segundos después de que
 * nazca, y no trae nada de lo que va a gastar: contarla como ya leída le quitaba
 * el peso justo en la tanda que venía a repartir. Diez minutos es lo que vive una
 * lectura (`VIDA_CUOTA` en `mundo.ts`): la siguiente ya trae su gasto.
 */
const ASENTARSE_MS = 10 * 60_000;

/** Lo que tarda una terminal recién abierta en salir en la lista de paneles, que
    no la trae hasta que React pinta: mientras tanto no está cerrada, está naciendo. */
const NACIENDO_MS = 5_000;

/**
 * Las terminales de una cuenta que aún pesan en ella: vivas, o naciendo (`panel`
 * sin número: la cuenta ya está elegida y la terminal aún no existe; o con número
 * y aún sin pintar), y sin una lectura que ya traiga su gasto.
 */
export function cuantasPesan(aperturas: { panel: number | null; at: number }[], leida: number, vivos: Set<number>, ahora = Date.now()): number {
  return aperturas.filter((a) => (a.panel == null || vivos.has(a.panel) || ahora - a.at < NACIENDO_MS) && leida < a.at + ASENTARSE_MS).length;
}

/** Si la lectura es de antes de su renovación: lo que dice ya no vale. */
function caducada(c: CuentaViva, ahora: number): boolean {
  return !!c.renueva && c.renueva <= ahora;
}

/** El % del periodo y los días que le quedan, con los huecos ya rellenos.
    Una lectura de antes de renovarse que no se pudo refrescar NO dice que esté
    a cero: puede ir ya por el 98 %. Es un dato desconocido, el 50 % de siempre
    (revisor, 2026-11-02). Y cada terminal abierta desde la lectura suma. */
function semanaDe(c: CuentaViva, ahora: number): { gastado: number; dias: number } {
  const pesan = (c.abiertas ?? 0) * PESO_TERMINAL;
  if (caducada(c, ahora)) return { gastado: Math.min(100, DESCONOCIDA + pesan), dias: DIAS_SIN_FECHA };
  const gastado = Math.min(100, (c.gastado ?? DESCONOCIDA) + pesan);
  const dias = c.renueva ? Math.max(DIAS_MINIMO, (c.renueva - ahora) / DIA_MS) : DIAS_SIN_FECHA;
  return { gastado, dias };
}

/**
 * Cuánta cuota se pierde al día si esa cuenta no trabaja: `(100 − % semanal
 * gastado) / días hasta renovarse`. Lo que no se gasta antes de renovarse se
 * tira, así que manda la que más tiraría, no la que menos ha gastado: una Pro
 * al 17 % que se renueva en dos días pierde 41 puntos al día, y una principal
 * al 60 % con cinco días por delante pierde 8 (Munir, 2026-11-02: «tengo una
 * cuenta pro que no le han delegado casi ninguna tarea… y se resetea en 2 días»).
 */
export function sePierde(c: CuentaViva, ahora: number): number {
  const { gastado, dias } = semanaDe(c, ahora);
  return Math.max(0, 100 - gastado) / dias;
}

/** «5 h», «1 día», «2 días»: lo que falta, sin el «en» de delante. */
export function cuantoFalta(ms: number, ahora: number, t: Translate = ES): string {
  const h = (ms - ahora) / 3_600_000;
  if (h < 1) return t("menos de una hora");
  if (Math.round(h) < 24) return t("{h} h", { h: Math.round(h) });
  const d = Math.round(h / 24);
  return d === 1 ? t("1 día") : t("{d} días", { d });
}

/** «en 5 h», «en 1 día», «en 2 días»: lo corto, para una frase. */
export function enCuanto(ms: number, ahora: number, t: Translate = ES): string {
  return t("en {falta}", { falta: cuantoFalta(ms, ahora, t) });
}

/**
 * Lo gastado y lo previsto de una cuenta, POR SEPARADO. El previsto (`semanaDe`:
 * lo leído más diez puntos por cada terminal abierta desde la lectura) es lo que
 * decide el reparto, pero no es gasto. Dicho a secas, «"Principal" pasa del 92 %»
 * con el 72 % gastado, quien lo leyó se lo repitió a Munir como gasto y él lo
 * pilló («estás mintiendo, va por el 73 %»; coordinadora de winshotx, 2026-11-15).
 */
function gastoYPrevision(c: CuentaViva, ahora: number, t: Translate, periodo?: string): string {
  const leido =
    c.gastado == null
      ? t("sin dato de gasto, que se cuenta como 50 %")
      : caducada(c, ahora)
        ? t("con una lectura de antes de renovarse, que se cuenta como 50 %")
        : periodo
          ? t("al {n} % gastado de su {periodo}", { n: Math.round(c.gastado), periodo })
          : t("al {n} % gastado", { n: Math.round(c.gastado) });
  const n = c.abiertas ?? 0;
  if (!n) return leido;
  const previsto = Math.round(semanaDe(c, ahora).gastado);
  return n === 1
    ? t("{leido} (con 1 terminal abierta desde la última lectura, se calcula ~{previsto} %)", { leido, previsto })
    : t("{leido} (con las {n} terminales abiertas desde la última lectura, se calcula ~{previsto} %)", { leido, n, previsto });
}

function retrato(c: CuentaViva, ahora: number, t: Translate): string {
  const { dias } = semanaDe(c, ahora);
  const cuando = c.renueva && c.renueva > ahora ? t("se renueva {cuando}", { cuando: enCuanto(c.renueva, ahora, t) }) : t("sin fecha de renovación ({dias} días)", { dias });
  return t("«{label}» {gasto}, {cuando}", { label: c.cuenta.label, gasto: gastoYPrevision(c, ahora, t), cuando });
}

/** La de un CLI que publica su gasto y no lo da: algo le pasa a su sesión. */
export const callada = (c: CuentaViva): boolean => c.gastado === undefined && !!proveedorDe(c.cuenta.provider)?.usage;

/**
 * LA regla para elegir cuenta, la misma para `recetar`, para `open_pane` sin
 * `account` y para la última línea de `get_usage`: gana la que más cuota
 * perdería (`sePierde`). Fuera la que está parada por su tope de 5 horas y la
 * que va por el 92 % de su semana o más, salvo que no quede otra (`sinSitio`).
 * Con `modelo`, fuera también la que tiene un plan que no lo da
 * (`techoDelPlan`), salvo que no quede otra. A igual pérdida, la que menos ha
 * gastado, y luego el orden de la lista (la principal va primero).
 */
export function elegirCuenta(lista: CuentaViva[], ahora: number, modelo?: ModelAlias, t: Translate = ES): Eleccion | undefined {
  if (lista.length === 0) return undefined;
  // Una que no puede trabajar (pago pendiente, sesión caducada) no tiene sitio,
  // y ni siquiera va como la menos mala mientras quede otra.
  const usables = lista.filter((c) => !c.muerta);
  const conSitio = usables.filter((c) => !parada(c, ahora) && semanaDe(c, ahora).gastado < topeDe(c, ahora, modelo));
  // Una cuenta de un CLI que publica su gasto y no lo da algo tiene: sin
  // suscripción o con la sesión caducada. Contada al 50 %, el final de la semana
  // de la principal la hacía ganar, y la terminal nacía sin arrancar (la 30 del
  // 25-nov, en la «2da MAIN», que Munir no va a renovar). Va solo si no queda otra.
  const hablan = conSitio.filter((c) => !callada(c));
  // Y que quede otra no es que tenga sitio: con cuatro terminales abiertas, la
  // principal pasaba del 92 % PREVISTO y la siguiente nacía en la «2da MAIN»
  // pidiendo entrar (21 y 22-dic-2026). Mientras una que habla pueda trabajar, va a esa.
  const justas = hablan.length ? [] : usables.filter((c) => !callada(c) && !parada(c, ahora) && (caducada(c, ahora) || (c.gastado ?? 0) < 100));
  let pool = hablan.length ? hablan : justas.length ? justas : conSitio.length ? conSitio : usables.length ? usables : lista;
  if (modelo) {
    const caben = pool.filter((c) => {
      const techo = techoDelPlan(c.plan);
      return !techo || PESO[techo] >= PESO[modelo];
    });
    if (caben.length) pool = caben;
  }
  const orden = pool
    .map((c, i) => ({ c, i, p: sePierde(c, ahora), g: semanaDe(c, ahora).gastado }))
    .sort((a, b) => b.p - a.p || a.g - b.g || (a.c.gastado ?? 0) - (b.c.gastado ?? 0) || a.i - b.i);
  const viva = orden[0].c;
  const sinSitio = conSitio.length === 0 || justas.length > 0;
  const calla = (c: CuentaViva) => t("«{label}» no dice su gasto (sin suscripción o con la sesión caducada) y solo va si no queda otra", { label: c.cuenta.label });

  let porque: string;
  const label = viva.cuenta.label;
  if (sinSitio) {
    const periodo = viva.periodo === "mes" ? t("mes") : t("semana");
    const motivo = viva.muerta
      ? t("sin poder trabajar: {porque}", { porque: viva.muerta })
      : parada(viva, ahora)
      ? viva.sesionRenueva
        ? t("parada por su tope de 5 horas hasta dentro de {falta}", { falta: cuantoFalta(viva.sesionRenueva, ahora, t) })
        : t("parada por su tope de 5 horas")
      : gastoYPrevision(viva, ahora, t, periodo);
    porque = lista.length === 1
      ? t("Con «{label}», la única que hay, aunque está {motivo}.", { label, motivo })
      : t("No queda ninguna con sitio (todas paradas por su tope de 5 horas o por encima del {agotada} % de su {periodo}): va a «{label}», {motivo}, que es la menos mala.", { agotada: AGOTADA, periodo, label, motivo });
    const calladas = justas.length ? conSitio.filter(callada) : [];
    if (calladas.length) porque += ` ${calladas.map(calla).join(", ")}.`;
  } else if (lista.length === 1) {
    porque = t("Con «{label}», la única que hay.", { label });
  } else {
    const otras = orden.slice(1, 3).map((o) => t("{retrato} ({p} al día)", { retrato: retrato(o.c, ahora, t), p: Math.round(o.p) }));
    const fuera = lista
      .filter((c) => !conSitio.includes(c) || (hablan.length > 0 && callada(c)))
      .map((c) => !conSitio.includes(c)
        ? c.muerta ? t("«{label}» no puede trabajar ({porque})", { label: c.cuenta.label, porque: c.muerta }) : parada(c, ahora) ? t("«{label}» está parada por su tope de 5 horas", { label: c.cuenta.label }) : t("«{label}» no entra por llegar al {agotada} %: {gasto}", { label: c.cuenta.label, agotada: topeDe(c, ahora, modelo), gasto: gastoYPrevision(c, ahora, t) })
        : calla(c));
    const p = Math.round(orden[0].p);
    const cuanto = otras.length
      ? p === 1
        ? t("1 punto al día, frente a {otras}", { otras: otras.join(t(" y ")) })
        : t("{p} puntos al día, frente a {otras}", { p, otras: otras.join(t(" y ")) })
      : p === 1
        ? t("1 punto al día")
        : t("{p} puntos al día", { p });
    porque = t("Con {retrato}: es la que más cuota perdería sin usar ({cuanto}){fuera}.", {
      retrato: retrato(viva, ahora, t),
      cuanto,
      fuera: fuera.length ? `; ${fuera.join(", ")}` : "",
    });
  }
  // Y si entra por el tope de cerca de renovarse, se dice: «al 95 %» a secas
  // parece un error de quien eligió.
  if (!sinSitio && viva.renueva && semanaDe(viva, ahora).gastado >= AGOTADA && topeDe(viva, ahora, modelo) > AGOTADA) {
    porque += t(" Pasa del {agotada} %, pero se renueva {cuando}: hasta el {tope} % se sigue usando, que lo que no gaste se pierde.", {
      agotada: AGOTADA,
      cuando: enCuanto(viva.renueva, ahora, t),
      tope: topeDe(viva, ahora, modelo),
    });
  }
  return { viva, porque, sinSitio };
}


/**
 * La receta: a quién va este encargo y por qué.
 *
 * Se lee de arriba abajo como una conversación. Cada paso puede cambiar la
 * decisión y SIEMPRE deja dicho por qué la cambió, porque una recomendación
 * sin motivo no se puede discutir y esta se va a discutir.
 */
export function recetar(
  ex: Exigencia,
  mundo: Mundo,
  pedido?: ModelAlias,
  preferido?: ModelAlias,
): Receta {
  const porque: string[] = [];
  const t = mundo.t ?? ES;
  /** Las razones que hablan del modelo y no de la cuenta, aparte: quien abre con
      otro programa se queda solo con ellas (`delModelo`), sin tener que
      reconocerlas por el texto, que cambia con el idioma. */
  const delModelo: string[] = [];
  const sobreElModelo = (frase: string) => {
    porque.push(frase);
    delModelo.push(frase);
  };

  // 1. Lo que pide el trabajo, antes de mirar la cartera.
  //
  // `pedido` es el modelo que alguien ya eligió a conciencia PARA ESTA TAREA:
  // el Capataz cuando lo escribe en su plan, o Munir cambiándolo a mano en el
  // Reparto. Se respeta como punto de partida en vez de discutirlo, pero NO se
  // salta las reglas de cuota de más abajo: que alguien pida opus no hace que
  // aparezca semana.
  //
  // `preferido` es otra cosa: el cerebro por defecto de Ajustes, que se pone
  // una vez y se olvida. Por eso NO manda sobre una tarea de juicio: poner
  // haiku por defecto en enero no puede significar que en marzo una auditoría
  // de seguridad se haga con haiku. Un ajuste que se olvida no puede abaratar
  // lo que no se abarata ni con la cuota agotada (ver `esIntocable`).
  let modelo = pedido ?? POR_CLASE[ex.clase];
  if (!pedido && preferido && preferido !== modelo) {
    if (ex.clase === "juicio" && ESCALA.indexOf(preferido) < ESCALA.indexOf(modelo)) {
      sobreElModelo(t("Tienes {preferido} como cerebro por defecto, pero esto es de los de juicio y ahí no se abarata.", { preferido }));
    } else {
      modelo = preferido;
      sobreElModelo(t("Tu cerebro por defecto es {preferido}, así que se parte de ahí.", { preferido }));
    }
  }
  const esfuerzo = ESFUERZO_CLASE[ex.clase];
  sobreElModelo(
    ex.clase === "recado"
      ? t("Es un recado mecánico: no hace falta pensar mucho, hace falta acertar rápido.")
      : ex.clase === "juicio"
        ? t("Es de los de juicio: si sale mal y no se nota, sale caro.")
        : t("Es oficio del día a día: escribir, refactorizar, probar."),
  );

  // 2. La consecuencia sube un escalón, y solo ella. El TAMAÑO de la tarea no
  //    sube de cerebro: una tarea grande y mecánica sigue siendo mecánica, y
  //    ahí subir de modelo es pagar el doble por lo mismo.
  if (ex.consecuencia === "alta" && ex.clase !== "juicio") {
    const antes = modelo;
    modelo = subir(modelo);
    if (modelo !== antes) {
      sobreElModelo(t("Sube a {modelo} porque un fallo aquí no se ve hasta que ya ha hecho daño.", { modelo }));
    }
  }

  // 3. Con qué cuenta: la que más cuota perdería sin usar (`elegirCuenta`), de
  //    las que están de verdad conectadas.
  const ahora = mundo.ahora ?? Date.now();
  const claudes = vivas(mundo, "claude");
  const eleccion = elegirCuenta(claudes, ahora, modelo, t);
  const elegida = eleccion?.viva;

  if (claudes.length === 0) {
    // Sin Claude conectado no hay nada que optimizar: se busca quién queda.
    const relevo = primerRelevo(ex, mundo);
    if (relevo) {
      porque.push(t("No hay ninguna cuenta de Claude conectada ahora mismo."));
      porque.push(t("Va a {cli}, que {porque}.", { cli: providerOf(relevo.cli).label, porque: t(relevo.porque) }));
      return { cli: relevo.cli, cuenta: relevo.cuenta, modelo: sabe(relevo.cli, "modelo") ? modelo : undefined, esfuerzo, porque, delModelo };
    }
    porque.push(t("No hay ninguna cuenta conectada: conecta una en Cuentas."));
    return { cli: "claude", modelo, esfuerzo, porque, delModelo };
  }

  // Una lectura de antes de renovarse ya no dice cuánto queda: sin dato.
  const gastado = elegida && caducada(elegida, ahora) ? undefined : elegida?.gastado;
  if (claudes.length > 1 && eleccion && !eleccion.sinSitio) porque.push(eleccion.porque);
  // Solo parada: si además se quedó sin semana, manda eso, que no vuelve en 5 horas.
  const soloParada = !!eleccion?.sinSitio && !!elegida && parada(elegida, ahora) && !(gastado != null && gastado >= AGOTADA);

  // 4. La cuota corrige, y solo hacia abajo. Nunca al revés: que sobre semana
  //    no es motivo para gastar opus en un renombrado.
  if (eleccion?.sinSitio) {
    // Ninguna con sitio: `elegirCuenta` solo devuelve una agotada o parada
    // cuando lo están todas. Lo que queda es cambiar de CLI o abaratar.
    const relevo = primerRelevo(ex, mundo);
    if (relevo) {
      porque.push(
        soloParada
          ? t("Todas las cuentas de Claude están paradas por su tope de 5 horas.")
          : gastado != null && gastado >= AGOTADA
            ? t("No queda semana en ninguna cuenta de Claude ({gastado} % gastado).", { gastado })
            : eleccion.porque,
      );
      porque.push(t("Va a {cli}, que {porque}.", { cli: providerOf(relevo.cli).label, porque: t(relevo.porque) }));
      return {
        cli: relevo.cli,
        cuenta: relevo.cuenta,
        // El escalón también va al relevo: la tabla de proveedores lo traduce a
        // su nombre (`modelos`), y el que no lo tenga no lo lleva.
        modelo: sabe(relevo.cli, "modelo") ? modelo : undefined,
        esfuerzo,
        porque,
        delModelo,
        alternativa: {
          cli: "claude",
          cuenta: elegida?.cuenta,
          modelo,
          porque: t("si prefieres gastar lo que queda de semana"),
        },
      };
    }
    // Sin relevo: se sigue con Claude, pero barato y dicho. Si solo está
    // parada por el tope de 5 horas, la semana no aprieta: se dice y ya.
    if (soloParada || gastado == null || gastado < AGOTADA) {
      porque.push(eleccion.porque);
    } else if (!esIntocable(ex) && modelo !== "haiku") {
      const antes = modelo;
      modelo = bajar(modelo);
      porque.push(t("Baja de {antes} a {modelo}: te queda un {queda} % de semana y no hay otro CLI conectado.", { antes, modelo, queda: 100 - gastado }));
    } else if (esIntocable(ex)) {
      // Que no se abarate no quiere decir que se calle: enterarte de que vas a
      // gastar el 4 % que queda en esto es justo lo que te deja decidir
      // hacerlo mañana.
      porque.push(t("Te queda un {queda} % de semana y esto se lleva {modelo}: en lo de juicio, abaratar sale más caro.", { queda: 100 - gastado, modelo }));
    }
  } else if (gastado != null && gastado >= APRETADA && modelo === "opus") {
    if (esIntocable(ex)) {
      // Aquí NO se baja. Bajar de opus en una auditoría para ahorrar cuota es
      // justo el error que sale caro: el trabajo hay que repetirlo entero.
      porque.push(t("Se queda en opus aunque la semana va justa ({queda} %): en esto, ahorrar cerebro sale más caro que la cuota.", { queda: 100 - gastado }));
    } else {
      modelo = "sonnet";
      porque.push(t("Baja a sonnet: te queda un {queda} % de semana y esto no lo necesita.", { queda: 100 - gastado }));
    }
  }

  // 4b. Y el plan contratado, que es el otro techo. La cuota dice cuánto queda
  //     de este mes; el plan dice qué puedes gastar sin que salga del bolsillo.
  //     Se aplica DESPUÉS de la cuota y con la misma regla: solo hacia abajo, y
  //     nunca en lo intocable.
  const techo = techoDelPlan(elegida?.plan);
  if (techo && PESO[modelo] > PESO[techo]) {
    if (esIntocable(ex)) {
      porque.push(t("Sin suscripción esto se paga por tokens, pero se queda en {modelo}: rehacer una revisión cuesta más que el turno.", { modelo }));
    } else {
      const antes = modelo;
      modelo = techo;
      porque.push(t("Baja de {antes} a {modelo}: sin suscripción, cada turno se factura aparte.", { antes, modelo }));
    }
  } else if (planJusto(elegida?.plan) && modelo === "opus") {
    porque.push(t("Con el plan Pro, opus se come la semana mucho más rápido que sonnet."));
  }

  // 5. Lo largo pesa en el contexto, no en el cerebro. Se dice y ya: quien
  //    decide partir la tarea es Munir, no el router.
  if (ex.largo) {
    sobreElModelo(t("Es larga: si el contexto se llena a la mitad, mejor partirla en dos encargos."));
  }

  const receta: Receta = {
    cli: "claude",
    cuenta: elegida?.cuenta,
    modelo,
    esfuerzo,
    porque,
    delModelo,
  };
  receta.aviso = avisar(receta, ex, mundo);
  return receta;
}

/** El primer CLI conectado que encaja con el tipo de trabajo, o cualquiera. */
function primerRelevo(
  ex: Exigencia,
  mundo: Mundo,
): { cli: string; cuenta?: Account; porque: string } | undefined {
  // Si dijo en la bienvenida cuáles usa, los demás no se proponen aunque estén
  // instalados y conectados: mandar a alguien a un programa que no abre nunca
  // es un consejo que no va a seguir. Con la lista vacía valen todos, que es
  // como se comportaba antes de que existiera la pregunta.
  const suyos = mundo.usa?.length ? mundo.usa : null;
  const posibles = suyos ? RELEVOS.filter((r) => suyos.includes(r.cli)) : RELEVOS;
  const encaja = posibles.filter((r) => r.fuerte.includes(ex.trabajo));
  for (const r of [...encaja, ...posibles.filter((r) => !encaja.includes(r))]) {
    const cuenta = elegirCuenta(vivas(mundo, r.cli), mundo.ahora ?? Date.now())?.viva;
    if (cuenta) return { cli: r.cli, cuenta: cuenta.cuenta, porque: r.porque };
  }
  return undefined;
}

/**
 * El aviso que sale sin que lo pidas, y SOLO cuando la diferencia es gorda.
 *
 * «Gorda» quiere decir dos cosas concretas, no un parecido: o el panel de
 * delante lleva un cerebro caro para un recado (tirar cuota), o lleva uno
 * barato para algo de juicio (repetir el trabajo). Un opus donde tocaba sonnet
 * no entra: es una diferencia real pero no arruina nada, y un aviso que salta
 * siempre acaba ignorándose, que es peor que no tenerlo.
 */
function avisar(receta: Receta, ex: Exigencia, mundo: Mundo): string | undefined {
  const modo = mundo.avisos ?? "gordas";
  if (modo === "nunca") return undefined;
  const t = mundo.t ?? ES;
  const puesto = (mundo.panel?.model ?? "").toLowerCase();
  if (!puesto || !receta.modelo) return undefined;
  const actual = ESCALA.find((m) => puesto.includes(m));
  if (!actual || actual === receta.modelo) return undefined;

  const salto = PESO[actual] - PESO[receta.modelo];
  if (modo === "siempre") {
    return salto > 0
      ? t("El panel de delante lleva {actual} y esto se hace con {modelo}.", { actual, modelo: receta.modelo })
      : t("El panel de delante lleva {actual} y esto pide {modelo}.", { actual, modelo: receta.modelo });
  }
  if (salto >= 4 && ex.clase === "recado") {
    return t("El panel de delante lleva {actual} y esto es un recado: son unas {veces} veces más caro por el mismo resultado.", {
      actual,
      veces: Math.round(PESO[actual] / PESO[receta.modelo]),
    });
  }
  if (salto <= -4 && (ex.clase === "juicio" || ex.consecuencia === "alta")) {
    return t("El panel de delante lleva {actual} y esto es de los de juicio: lo barato aquí suele acabar en repetir el trabajo.", { actual });
  }
  return undefined;
}

/** «×5 · opus», para la pastilla de la ficha. */
export function comoPeso(m: ModelAlias): string {
  return `×${PESO[m]}`;
}

/**
 * Qué exige una acción del plan del Capataz, deducido de su rol.
 *
 * El plan trae etiquetas («Bugs», «Seguridad», «Traducciones»), no una
 * clasificación, y pedirle además que clasifique sería alargar un prompt que ya
 * es largo para averiguar algo que su propia tabla de roles ya sabe. Así que se
 * reaprovecha `modelForRole`, que es la tabla que el Capataz ya usa, y se
 * traduce su respuesta a lo que este router entiende.
 *
 * La consecuencia sale de ahí también: los roles que mandan a opus son
 * exactamente los que la tabla considera «de consecuencia» (seguridad, bugs,
 * auditoría, revisión, arquitectura). No hay una segunda lista que mantener.
 */
export function exigenciaDeRol(rol: string, trabajo: Trabajo = "codigo"): Exigencia {
  const m = modelForRole(rol);
  const clase: Clase = m === "haiku" ? "recado" : m === "opus" ? "juicio" : "oficio";
  return { clase, consecuencia: clase === "juicio" ? "alta" : "baja", largo: false, trabajo };
}

/**
 * Lo que va a costar un plan entero, en pesos relativos.
 *
 * Sirve para lo que hoy no se puede saber antes de aceptar: que un plan de seis
 * agentes con tres opus dentro pesa lo mismo que quince haikus. No es una
 * factura, es la única cifra comparable que existe con una suscripción.
 */
export function pesoDelPlan(modelos: Array<ModelAlias | undefined>): number {
  return modelos.reduce((t, m) => t + (m ? PESO[m] : 0), 0);
}

/**
 * La frontera entre lo que dice el modelo y lo que decide el código.
 *
 * Tolerante a propósito: si el JSON viene envuelto en markdown, o le falta un
 * campo, o directamente no es JSON, esto NO falla. Devuelve el texto como
 * encargo y clasifica con lo que se pueda deducir, porque el peor resultado
 * aceptable es «el encargo mejorado sin recomendación», que es exactamente lo
 * que la app ya hacía antes de que existiera el router. Un error de formato no
 * puede quitarle a Munir la función que sí funcionaba.
 */
export function interpretar(raw: string): { encargo: string; ex: Exigencia; porque?: string } {
  const ex: Exigencia = { clase: "oficio", consecuencia: "baja", largo: false, trabajo: "codigo" };
  const a = raw.indexOf("{");
  const b = raw.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try {
      const j = JSON.parse(raw.slice(a, b + 1)) as Record<string, unknown>;
      const encargo = typeof j.encargo === "string" ? j.encargo.trim() : "";
      if (encargo) {
        return {
          encargo,
          ex: {
            clase: unaDe(j.clase, ["recado", "oficio", "juicio"], "oficio"),
            consecuencia: unaDe(j.consecuencia, ["baja", "alta"], "baja"),
            largo: j.largo === true,
            trabajo: unaDe(j.trabajo, ["codigo", "texto", "lectura", "diseno"], "codigo"),
          },
          porque: typeof j.porque === "string" ? j.porque.trim() : undefined,
        };
      }
    } catch {
      // Cae al texto pelado de abajo, que es la respuesta de siempre.
    }
  }
  return { encargo: raw.trim(), ex };
}

function unaDe<T extends string>(v: unknown, ok: readonly T[], def: T): T {
  return typeof v === "string" && (ok as readonly string[]).includes(v) ? (v as T) : def;
}

/**
 * El router con las notas de Munir delante (decisión D1, 2026-10-07).
 *
 * Si una regla de la memoria encaja con el proyecto o el encargo, su modelo
 * entra como `pedido`, o sea como si lo hubiera elegido a mano para esta tarea:
 * la cuota sigue mandando hacia abajo. Su esfuerzo y su cliente se imponen, y
 * el porqué termina con la línea de la nota, para que se vea de dónde sale.
 * Sin regla que encaje, es `recetar` tal cual.
 */
export function recetarConMemoria(
  ex: Exigencia,
  mundo: Mundo,
  pedido: ModelAlias | undefined,
  preferido: ModelAlias | undefined,
  de: { proyecto?: string; encargo?: string },
): Receta {
  const regla = reglaQueManda(mundo.reglas ?? [], de);
  const r = recetar(ex, mundo, regla?.modelo ?? pedido, preferido);
  if (!regla) return r;
  const cambiaCli = !!regla.cli && regla.cli !== r.cli;
  return {
    ...r,
    cli: regla.cli ?? r.cli,
    // Con otro cliente, la cuenta elegida (que era de Claude) ya no vale.
    cuenta: cambiaCli ? undefined : r.cuenta,
    esfuerzo: regla.esfuerzo ?? r.esfuerzo,
    porque: [
      ...r.porque,
      regla.nota
        ? (mundo.t ?? ES)("Tu nota «{nota}» manda: {texto}", { nota: regla.nota, texto: regla.texto })
        : (mundo.t ?? ES)("Tu nota manda: {texto}", { texto: regla.texto }),
    ],
  };
}
