// La vuelta hacia arriba en marcha: mira los paneles, guarda la cola de cada
// madre y le teclea su línea cuando para con la caja vacía. Lo que decide es
// puro y vive en `vueltaArriba.ts`; aquí solo se engancha a la ventana.
//
// Se monta una vez, desde la campana (`Campana.tsx`, siempre montada), como
// `conectarAvisos`. Quién es hija de quién lo apunta `lib/puenteMcp.ts` al
// abrir una terminal por `open_pane`, y la entrega llega de Rust por el mismo
// puente (`entregar`, `src-tauri/src/mcp/entregar.rs`).

import { kindDeComando } from "../components/KindIcon";
import { teclearAviso } from "./avisoEnCaja";
import { useCabina } from "./cabina";
import { lectorDeCaja } from "./cajaDeEntrada";
import { enPantalla, trabajaEnPantalla } from "./contexto";
import { invoke } from "@tauri-apps/api/core";
import { proveedorDe, sabe } from "./providers";
import { anotarRastro, datosPanel } from "./pty";
import { conectarSueltas } from "./sueltas";
import { pantallaDe, xtermDe } from "./terminales";
import {
  alCambiarHijas,
  atascadas as atascadasDe,
  aunParadas,
  cabe,
  compactandoEnPantalla,
  contadorEnPantalla,
  CORTADA_MS,
  encolar,
  ganchoEnPantalla,
  lineaPara,
  marcarSuperadas,
  MIRAR_MS,
  paradaDesde,
  paradasSinEntregar,
  porQueNoTeclea,
  porQueSeJunta,
  rearmarFondoRetirado,
  sobreLaCaja,
  TARDA_MS,
  TIRADA_MS,
  queDeFondo,
  trabajoDeFondoEnPantalla,
  type Atasco,
  type AvisoArriba,
  type EstadoEntrega,
  type Hija,
  type Orden,
  type Tirada,
} from "./vueltaArriba";

/** Ajustes › Terminales, encendido de fábrica. */
const CLAVE = "adeorq-vuelta-arriba";
export function leerVueltaArriba(): boolean {
  try {
    return localStorage.getItem(CLAVE) !== "0";
  } catch {
    return true;
  }
}
export function guardarVueltaArriba(si: boolean): void {
  try {
    localStorage.setItem(CLAVE, si ? "1" : "0");
  } catch {
    /* sin almacén, se queda como estaba */
  }
}

/** Tras teclearle, se espera a que la madre se ponga a trabajar antes de la
    siguiente línea; si no se la ve (un turno de un segundo cae entre dos
    lecturas de su transcript), a esto como mucho. Con 120 s, en el laboratorio
    el «se cerró» llegó dos minutos tarde. Lo que de verdad impide teclearle a
    media faena es su pantalla («esc to interrupt») y su caja. */
const TRAS_TECLEAR_MS = 45_000;

let hijas = new Map<number, Hija>();
const colas = new Map<number, AvisoArriba[]>();
const enviados = new Map<number, number[]>();
const tecleadoEn = new Map<number, number>();
const clis = new Map<number, string>();
/** Las madres que la última mirada vio paradas en su caja vacía. */
const quietas = new Set<number>();
/** Desde cuándo está igual la pantalla de cada madre con avisos en cola. */
const pantallas = new Map<number, { firma: string; desde: number }>();
/** Y desde cuándo está igual lo que se ve sobre la caja de cada hija con el turno a medias. */
const movidas = new Map<number, { firma: string; desde: number }>();
/** Por qué no se le ha podido teclear a cada madre en la última mirada, desde
    cuándo espera su aviso más viejo y si ya se apuntó en el rastro. */
const esperas = new Map<number, { porque: string; desde: number; apuntada: boolean }>();
/** Las entregas que ya se teclearon (`hija:ms`): Rust las sigue dando por
    pendientes hasta que se entera. */
const tecleadas = new Set<string>();

/** La orden por la que pregunta cada hija, pedida a Rust en cuanto se la ve preguntar:
    a los `ASIENTO_PREGUNTA_MS`, que es cuando se cuenta, ya está aquí. El menú puede
    pintarse antes de que la orden esté escrita en su conversación: se mira otra vez. */
const ordenes = new Map<number, Orden>();
function pedirOrden(id: number, quedan = 2): void {
  const st = useCabina.getState().estados[id];
  ordenes.delete(id);
  if (!st) return;
  void invoke<Orden | null>("orden_pendiente", { panel: id, cwd: st.cwd, sessionId: st.sessionId ?? null })
    .then((o) => {
      if (useCabina.getState().estados[id]?.state !== "pregunta") return;
      if (o) ordenes.set(id, o);
      else if (quedan > 0) window.setTimeout(() => pedirOrden(id, quedan - 1), 600);
    })
    .catch(() => {});
}

const nombreDe = (id: number) => useCabina.getState().estados[id]?.name ?? `terminal ${id}`;

function saberCli(madre: number): void {
  if (clis.has(madre)) return;
  void datosPanel(madre)
    .then((d) => clis.set(madre, kindDeComando(d.command?.join(" ") ?? "")))
    .catch(() => {});
}

/** La terminal `hija` la abrió la terminal `madre` con `open_pane`. */
export function apuntarHija(hija: number, madre: number): void {
  if (!Number.isFinite(hija) || !Number.isFinite(madre) || hija === madre) return;
  hijas.set(hija, { madre, nombre: nombreDe(hija), entrego: false, listaDesde: null, contadaParada: false });
  saberCli(madre);
  saberCli(hija);
}

/** La cerró alguien por `close_pane`. Si fue su madre, eso no es noticia para
    ella; si es un relevo por cuota, su conversación sigue en otra terminal
    (que llega por `sincronizar`). Las dos se olvidan sin aviso. */
export function alCerrarPorMcp(hija: number, quien: unknown, relevo: boolean): void {
  const h = hijas.get(hija);
  if (!h || (!relevo && quien !== h.madre)) return;
  hijas.delete(hija);
  const cola = colas.get(h.madre);
  if (cola) colas.set(h.madre, cola.filter((a) => a.hija !== hija));
}

/** Lo que espera la madre `id` sin haberle llegado, para `get_active_panes`. */
export function pendientesDe(id: number): { n: number; desde: number; porque: string } | null {
  const cola = colas.get(id);
  if (!cola?.length) return null;
  const e = esperas.get(id);
  return { n: cola.length, desde: e?.desde ?? Math.min(...cola.map((a) => a.cuando)), porque: e?.porque ?? "aún no se la ha mirado" };
}

function avisar(madre: number | undefined, a: AvisoArriba): void {
  if (madre == null || !leerVueltaArriba()) return;
  colas.set(madre, encolar(colas.get(madre) ?? [], a));
}

/** Lo que entregó una hija, desde Rust. «apagado» si Munir quitó los avisos;
    «sin_caja» si en la madre corre un CLI cuya caja no se sabe leer, y nunca
    se le va a teclear (`puedeTeclear`). */
export function alEntregar(p: { hija: number; madre: number; estado: EstadoEntrega; resumen: string; ms?: number }): "aceptado" | "apagado" | "sin_caja" {
  if (!leerVueltaArriba()) return "apagado";
  const cli = clis.get(p.madre);
  if (cli !== undefined && !lectorDeCaja(cli)) return "sin_caja";
  const h = hijas.get(p.hija);
  const nombre = nombreDe(p.hija);
  const ahora = Date.now();
  const suyo = { madre: p.madre, entrego: true, antes: { estado: p.estado, en: p.ms ?? ahora }, entregando: ahora };
  hijas.set(p.hija, h ? { ...h, ...suyo } : { nombre, listaDesde: null, contadaParada: false, ...suyo });
  saberCli(p.madre);
  avisar(p.madre, { hija: p.hija, nombre, que: "entrega", estado: p.estado, texto: p.resumen, ms: p.ms, cuando: ahora });
  return "aceptado";
}

/** Si la pantalla de la terminal `m` dice que trabaja, con el lector de su CLI. */
function trabajaLaMadre(m: number): boolean {
  const term = xtermDe(m);
  const lector = lectorDeCaja(clis.get(m) ?? "");
  return enPantalla(term, trabajaEnPantalla) || (!!lector && enPantalla(term, lector.trabaja));
}

/** Si la hija `id` sigue con algo aunque su transcript diga «lista»: subagentes
    fuera, trabajo de fondo o compactándose. El 2026-11-18 una madre oyó «paró sin
    entregar» de una hija que solo se estaba compactando para seguir. */
function conTrabajoDeFondo(id: number): boolean {
  if ((useCabina.getState().estados[id]?.agentsLive ?? 0) > 0) return true;
  const term = xtermDe(id);
  return enPantalla(term, trabajoDeFondoEnPantalla) || enPantalla(term, compactandoEnPantalla);
}

/** Con qué sigue la hija `id`, como lo dice su pantalla: «1 monitor», «2 shells». */
function queEspera(id: number): string | undefined {
  let que: string | undefined;
  enPantalla(xtermDe(id), (l, f) => !!(que = queDeFondo(l, f)));
  return que;
}

/** Qué tiene atascada a la hija `id`: un gancho de su CLI que no acaba, o un turno
    cortado (sin acabar según su transcript, y ella parada en su caja sin que se mueva
    nada en su pantalla). «tuya» también:
    al cortarse, Claude Code apunta «[Request interrupted by user]» como mensaje de la
    persona, y así constaban las seis que cortó el reinicio del 11-dic-2026. */
function atascoDe(id: number): { que: Atasco; texto?: string; desde?: number } | null {
  const estado = useCabina.getState().estados[id]?.state;
  if (estado !== "a_medias" && estado !== "tuya") {
    movidas.delete(id);
    return null;
  }
  // Al abrirla se preguntó por ella antes de que naciera: hasta saber qué corre
  // dentro no se lee su caja, y sin volver a preguntar no se leía nunca.
  saberCli(id);
  const term = xtermDe(id);
  let gancho: string | undefined;
  enPantalla(term, (l, f) => !!(gancho = ganchoEnPantalla(l, f)));
  if (gancho) return { que: "gancho", texto: gancho };
  const lector = lectorDeCaja(clis.get(id) ?? "");
  if (!lector || !enPantalla(term, lector.enSuCaja) || trabajaLaMadre(id) || conTrabajoDeFondo(id)) {
    movidas.delete(id);
    return null;
  }
  const ahora = Date.now();
  const firma = sobreLaCaja(pantallaDe(id) ?? []);
  const antes = movidas.get(id);
  const desde = antes?.firma === firma ? antes.desde : ahora;
  movidas.set(id, { firma, desde });
  // Su contador dice que trabaja, mientras corra: clavado, el programa se ha colgado.
  if (ahora - desde < CORTADA_MS && enPantalla(term, contadorEnPantalla)) return null;
  return { que: "cortada", desde };
}

/** Desde cuándo la hija `id` ya acabó y sigue abierta sin hacer nada, para
    `get_active_panes` y para recordárselo a su madre. */
export function quietaDesde(id: number): number | null {
  const desde = paradaDesde(hijas.get(id));
  return desde == null || Date.now() - desde < TIRADA_MS || sigueConAlgo(id) ? null : desde;
}
function tiradasDe(madre: number, cola: AvisoArriba[]): Tirada[] {
  return [...hijas].flatMap(([id, h]) => {
    const desde = h.madre === madre && !cola.some((a) => a.hija === id) ? quietaDesde(id) : null;
    return desde == null ? [] : [{ hija: id, desde }];
  });
}

/** Si la hija `id` está ahora mismo con algo: a una así no se le ofrece cerrarla,
    aunque su entrega de antes dijera «hecho». */
function sigueConAlgo(id: number): boolean {
  return useCabina.getState().estados[id]?.state === "a_medias" || conTrabajoDeFondo(id) || enPantalla(xtermDe(id), trabajaEnPantalla);
}

/** Cada `MIRAR_MS`: las paradas sin entregar, y teclear a quien ya se pueda. */
function mirar(): void {
  const ahora = Date.now();
  const r = paradasSinEntregar(hijas, ahora, conTrabajoDeFondo);
  for (const a of r.avisos) {
    avisar(hijas.get(a.hija)?.madre, a.que === "con_fondo" ? { ...a, texto: queEspera(a.hija) } : a.que === "pregunta" ? { ...a, orden: ordenes.get(a.hija) } : a);
  }
  const atasco = atascadasDe(r.hijas, ahora, atascoDe);
  hijas = atasco.hijas;
  for (const a of atasco.avisos) avisar(hijas.get(a.hija)?.madre, a);
  // Verla trabajar es lo que se esperaba tras teclearle. En un CLI sin turno en
  // disco (Gemini) es la única señal, porque su estado no sale de «»: sin
  // mirarlo aquí, la siguiente línea esperaba los 45 s enteros.
  for (const [m, t] of [...tecleadoEn]) {
    if (ahora - t >= TRAS_TECLEAR_MS || trabajaLaMadre(m)) tecleadoEn.delete(m);
  }
  const estados = useCabina.getState().estados;
  for (const [m, enCola] of [...colas]) {
    const st = estados[m];
    const cola = marcarSuperadas(aunParadas(enCola, hijas), hijas);
    if (cola !== enCola) {
      colas.set(m, cola);
      hijas = rearmarFondoRetirado(hijas, enCola.filter((a) => !cola.some((c) => c.hija === a.hija && c.que === a.que)));
    }
    if (!cola.length || !madreAbierta(m)) {
      colas.delete(m);
      olvidarEspera(m);
      continue;
    }
    const antes = tecleadoEn.get(m);
    if (antes != null && ahora - antes < TRAS_TECLEAR_MS) continue;
    const term = xtermDe(m);
    const cli = clis.get(m) ?? "";
    const lector = lectorDeCaja(cli);
    const trabajando = trabajaLaMadre(m);
    const enSuCaja = !!lector && enPantalla(term, lector.enSuCaja);
    const quieta = enSuCaja && !trabajando;
    const firma = quieta ? (pantallaDe(m) ?? []).join("\n") : "";
    const vista = pantallas.get(m);
    if (!quieta) pantallas.delete(m);
    else if (vista?.firma !== firma) pantallas.set(m, { firma, desde: ahora });
    const suyos = (enviados.get(m) ?? []).filter((t) => ahora - t < 3_600_000);
    const porque =
      porQueNoTeclea({
        estado: st,
        deAgente: !!proveedorDe(cli),
        conCaja: !!lector,
        enSuCaja,
        trabajando,
        turnoEnDisco: sabe(cli, "compactaConTraspaso") || sabe(cli, "estadoDelDisco"),
        quietaAntes: quietas.has(m),
        quietaMs: quieta && vista?.firma === firma ? ahora - vista.desde : 0,
      }) ?? (cabe(suyos, ahora) ? null : "ya ha recibido veinte avisos en la última hora");
    if (quieta) quietas.add(m);
    else quietas.delete(m);
    if (porque !== null) {
      esperar(m, cola, porque, ahora);
      continue;
    }
    // Puede, pero ¿merece despertarla? Se guarda a propósito, así que al rastro no va.
    const otras = [...hijas].some(([id, h]) => h.madre === m && estados[id]?.state === "a_medias" && !cola.some((a) => a.hija === id));
    const junta = porQueSeJunta(cola, ahora, otras);
    if (junta !== null) {
      esperas.set(m, { porque: junta, desde: Math.min(...cola.map((a) => a.cuando)), apuntada: false });
      continue;
    }
    const linea = lineaPara(cola, sigueConAlgo, ahora, st?.state === "ofrece", tiradasDe(m, cola));
    const espera = esperas.get(m);
    colas.delete(m);
    olvidarEspera(m);
    enviados.set(m, [...suyos, ahora]);
    tecleadoEn.set(m, ahora);
    // Antes de teclear, no después: teclear tarda, y una resincronización en medio la
    // vería guardada sin avisar y la encolaría otra vez.
    const entregas = cola.filter((a) => a.que === "entrega" && a.ms != null);
    for (const a of entregas) tecleadas.add(`${a.hija}:${a.ms}`);
    void teclearAviso(m, cli, linea).then(
      () => {
        for (const a of entregas) void invoke("entrega_avisada", { hija: a.hija, ms: a.ms }).catch(() => {});
        if (espera?.apuntada) void anotarRastro(`la terminal ${m} recibió sus ${cola.length} avisos tras ${enMinutos(ahora - espera.desde)}`);
      },
      () => {
        // No llegó: vuelve a la cola, delante de lo que haya entrado entretanto.
        tecleadoEn.delete(m);
        for (const a of entregas) tecleadas.delete(`${a.hija}:${a.ms}`);
        const nueva = colas.get(m) ?? [];
        colas.set(m, [...cola.filter((a) => !nueva.some((b) => b.hija === a.hija)), ...nueva]);
        esperar(m, cola, "su terminal no aceptó lo tecleado", Date.now());
      },
    );
  }
}

const enMinutos = (ms: number) => `${Math.round(ms / 60_000)} min`;

/** La terminal sigue abierta: aquí, o en el libro de Rust si aún no ha dicho nada. */
const madreAbierta = (m: number) => !!useCabina.getState().estados[m] || vivasEnRust.has(m);

function olvidarEspera(m: number): void {
  esperas.delete(m);
  pantallas.delete(m);
  quietas.delete(m);
}

/** Apunta por qué la madre `m` no puede recibir aún lo suyo, y a los `TARDA_MS`
    lo deja en el rastro: la noche del 23 de diciembre no quedó escrito en ningún
    sitio que cinco entregas estaban esperando, ni a qué. */
function esperar(m: number, cola: AvisoArriba[], porque: string, ahora: number): void {
  const antes = esperas.get(m);
  const e = { porque, desde: antes?.desde ?? Math.min(...cola.map((a) => a.cuando)), apuntada: antes?.apuntada ?? false };
  if (!e.apuntada && ahora - e.desde >= TARDA_MS) {
    e.apuntada = true;
    void anotarRastro(`la terminal ${m} tiene ${cola.length} ${cola.length === 1 ? "aviso" : "avisos"} de sus terminales sin recibir desde hace ${enMinutos(ahora - e.desde)}: ${porque}`);
  }
  esperas.set(m, e);
}

/** Quién es hija de quién, según Rust (`madres_de_delegadas`), con la madre
    buscada por su conversación. Lo de esta ventana vive en memoria: tras
    reiniciar o actualizar Adeorq, tras un Reanimar de la madre o un relevo por
    cuota de la hija, sin esto la madre dejaba de enterarse en silencio. */
const SINCRONIZAR_MS = 30_000;
interface HijaDeRust {
  hija: number;
  madre: number;
  entrego: boolean;
  /** Cómo acabó su última entrega y cuándo. */
  ultima?: { estado: EstadoEntrega; ms: number } | null;
  /** Cuándo le mandó algo un agente por última vez (`send_command`). */
  encargadaMs?: number | null;
  /** Una entrega guardada que la madre todavía no ha recibido. */
  pendiente?: { estado: EstadoEntrega; resumen: string; ms: number } | null;
}
/** Las madres que Rust da por abiertas. */
let vivasEnRust = new Set<number>();
function sincronizar(): void {
  void invoke<HijaDeRust[]>("madres_de_delegadas")
    .then((lista) => {
      vivasEnRust = new Set(lista.map((x) => x.madre));
      for (const x of lista) {
        let h = hijas.get(x.hija);
        if (!h || h.madre !== x.madre) {
          h = h ? { ...h, madre: x.madre } : { madre: x.madre, nombre: nombreDe(x.hija), entrego: x.entrego, listaDesde: null, contadaParada: false };
          if (!h.antes && x.ultima) h = { ...h, antes: { estado: x.ultima.estado, en: x.ultima.ms } };
          saberCli(x.madre);
          saberCli(x.hija);
        }
        // Le han mandado otra cosa después de entregar: vuelve a deber una entrega.
        if (h.antes && (x.encargadaMs ?? 0) > h.antes.en) h = { ...h, antes: undefined, entrego: false };
        hijas.set(x.hija, h);
        const p = x.pendiente;
        if (!p || tecleadas.has(`${x.hija}:${p.ms}`) || colas.get(x.madre)?.some((a) => a.hija === x.hija && a.ms === p.ms)) continue;
        avisar(x.madre, { hija: x.hija, nombre: h.nombre, que: "entrega", estado: p.estado, texto: p.resumen, ms: p.ms, cuando: p.ms });
      }
    })
    .catch(() => {});
}

/** Engancha la vuelta hacia arriba al estado de los paneles. Una vez, desde la
    campana; devuelve cómo soltarla. */
export function conectarVueltaArriba(): () => void {
  sincronizar();
  const soltarSueltas = conectarSueltas();
  const resincronizar = window.setInterval(sincronizar, SINCRONIZAR_MS);
  const un = useCabina.subscribe((s, antes) => {
    if (s.estados === antes.estados) return;
    // Salir de «lista» es ponerse a trabajar. Solo si estaba en ella: una madre
    // sin turno en disco (Gemini) nunca lo está, y esto le quitaba la espera
    // tras teclearle con cualquier cambio de cualquier panel.
    for (const m of [...tecleadoEn.keys()]) {
      const ya = s.estados[m]?.state;
      if (ya === undefined || (antes.estados[m]?.state === "lista" && ya !== "lista")) tecleadoEn.delete(m);
    }
    if (!hijas.size) return;
    const viejas = hijas;
    const r = alCambiarHijas(hijas, antes.estados, s.estados, Date.now());
    hijas = r.hijas;
    for (const id of hijas.keys()) {
      if (s.estados[id]?.state !== "pregunta") ordenes.delete(id);
      else if (antes.estados[id]?.state !== "pregunta") pedirOrden(id);
    }
    for (const a of r.avisos) avisar(viejas.get(a.hija)?.madre, a);
  });
  const reloj = window.setInterval(mirar, MIRAR_MS);
  return () => {
    un();
    soltarSueltas();
    window.clearInterval(reloj);
    window.clearInterval(resincronizar);
  };
}
