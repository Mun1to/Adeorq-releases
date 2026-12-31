import { FIGURAS, type Ancla, type Guion, type Punta, type Trazo } from "./trazos";

/** Los valores que este archivo acepta para los campos con lista cerrada. Van
    aquí y no como strings sueltos dentro del bucle: una lista suelta es la que
    se olvida de actualizar el día que se añade un patrón nuevo. */
const GUIONES: readonly string[] = ["solido", "guiones", "puntos"];
const PUNTAS: readonly string[] = ["nada", "flecha", "triangulo"];
import type { Shape } from "../components/CanvasImage";
import { esFontId, esWidgetKind, type WidgetKind } from "./piezas";

// El lienzo, en un archivo. Un tablero montado (quién trabaja, con qué flechas,
// con qué dibujo encima) es una forma de organizar el trabajo, y hasta ahora se
// perdía entero al cerrar la app.
//
// Lo que NO se guarda: los procesos. Una terminal viva no cabe en un JSON, así
// que de cada una se guarda su RECETA (qué era, en qué carpeta) y al importar
// se vuelve a abrir. Por eso importar pregunta antes: abrir cinco terminales
// arranca cinco procesos de verdad, y aquí nada arranca sin un OK.

export const CANVAS_FILE_KIND = "adeorq-lienzo";
export const CANVAS_FILE_VERSION = 1;

export type SpawnKind = "claude" | "shell" | "agy";

export interface NodoTerm {
  tipo: "term";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: SpawnKind;
  proyecto: string;
  ruta: string;
  /** Con qué se arrancó, y solo en el tablero que vuelve solo al abrir.
      Ahí dentro va el identificador de la sesión de Claude, que es lo que
      permite retomar ESA conversación y no empezar una en blanco. Un tablero
      que compartes no lo lleva: esa sesión vive en la máquina donde se creó,
      así que en otra no abriría nada y solo sería un dato de más viajando. */
  cmd?: string[];
  /** Su número de terminal, y también solo en el tablero que vuelve solo: con
      las terminales en su propio proceso, la que aguantó una caída se
      reconoce por él al volver (`lib/reenganche.ts`). En otra máquina no
      señala a nada. */
  pty?: number;
  /** En qué cuenta vivía, y también solo en el tablero que vuelve solo: su
      conversación está en la carpeta de esa cuenta, y sin esto volvía en la
      predeterminada con un `--resume` que allí no existe (revisor,
      2026-11-02). Solo id, nombre, carpeta y CLI: nunca el entorno entero,
      que puede llevar una clave de API. */
  cuenta?: { id: string; label: string; dir: string; provider: string };
  /** El nombre de su copia aparte (el Modo Espejo), y también solo en el
      tablero que vuelve solo: sin él, una terminal de la noche volvía en tu
      carpeta con una conversación nueva, y el trabajo de la copia sin botón. */
  espejo?: string;
}

export interface NodoWidget {
  tipo: "widget";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: WidgetKind;
}

export interface NodoImg {
  tipo: "img";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** La imagen viaja dentro en data: URI, para que el archivo sea autónomo. */
  src: string;
  iw: number;
  ih: number;
  formas: Shape[];
}

/** Una nota. Del archivo del tablero solo sale la REFERENCIA: el texto vive en
    su propio `.md` en %LOCALAPPDATA%\Adeorq\notas, porque tiene que poder
    editarlo un agente. Un tablero de otra máquina traerá notas vacías, y es
    correcto: lo que se comparte es el tablero, no tus apuntes. */
export interface NodoNota {
  tipo: "nota";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  nota: string;
  color: string;
}

/** Una ventana de localhost. Solo se guarda su dirección: lo que enseña es lo
    que esté sirviendo tu equipo en ese momento, no algo que viaje en el
    archivo. Un tablero de otra máquina la traerá apuntando a su puerto, y ahí
    o hay algo servido o sale vacía, que es lo honesto. */
export interface NodoWeb {
  tipo: "web";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  url: string;
}

/** El kanban del trabajo. Tres de sus cuatro columnas se llenan solas con lo
    que hacen los agentes de ahora mismo, así que de esas no hay nada que
    guardar: se guardan solo las tarjetas de «Por hacer», que son tuyas. Un
    tablero de otra máquina las traerá y estarán bien, porque son texto. */
export interface NodoKanban {
  tipo: "kanban";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  pendientes: Array<{ id: string; texto: string; ruta?: string }>;
}

/** Un chat por API. Como en las notas, del tablero solo sale la REFERENCIA: la
    conversación vive en su propio archivo, porque una charla larga son cientos
    de miles de caracteres y el tablero se reescribe cada vez que mueves una
    pieza. Un tablero de otra máquina traerá el chat vacío, y es lo correcto:
    lo que se comparte es el tablero, no tus conversaciones. */
export interface NodoChat {
  tipo: "chat";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  chat: string;
  modelo: string;
}

/** Un carril: la franja que separa un espacio de trabajo. Solo su nombre y
    su color; lo que haya encima son nodos normales con su propia posición. */
export interface NodoCarril {
  tipo: "carril";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  nombre: string;
  color: string;
}

/** Un enjambre: varias terminales del tablero juntas, con un solo chat. Como en
    el chat, la conversación vive en su archivo y aquí va la referencia. Sus
    sesiones se guardan por el id de NODO de cada terminal, que es lo que este
    archivo sabe traducir al abrirlo (las terminales renacen con otro número);
    una que no esté en el archivo simplemente no entra. */
export interface NodoEnjambre {
  tipo: "enjambre";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  conv: string;
  nombre: string;
  /** El color de su Adeo, por su NOMBRE en la paleta (`COLORES`, en
      `lib/enjambre.ts`), no un valor de CSS. */
  color: string;
  miembros: Array<{ nodo: string }>;
  /** Sus terminales estaban minimizadas. */
  plegadas: boolean;
}

export type NodoGuardado =
  | NodoTerm
  | NodoWidget
  | NodoImg
  | NodoNota
  | NodoWeb
  | NodoKanban
  | NodoChat
  | NodoCarril
  | NodoEnjambre;

export interface FlechaGuardada {
  id: string;
  de: string;
  a: string;
  encargo: string;
  auto: boolean;
}

export interface CanvasFile {
  kind: typeof CANVAS_FILE_KIND;
  v: number;
  guardado: string;
  proyecto: string;
  nodos: NodoGuardado[];
  flechas: FlechaGuardada[];
  trazos: Trazo[];
}

/** Cuenta lo que trae un archivo, para poder preguntar antes de abrir nada. */
export function resumen(f: CanvasFile): {
  terminales: number;
  widgets: number;
  capturas: number;
  notas: number;
  webs: number;
  tableros: number;
  trazos: number;
} {
  return {
    terminales: f.nodos.filter((n) => n.tipo === "term").length,
    widgets: f.nodos.filter((n) => n.tipo === "widget").length,
    capturas: f.nodos.filter((n) => n.tipo === "img").length,
    notas: f.nodos.filter((n) => n.tipo === "nota").length,
    webs: f.nodos.filter((n) => n.tipo === "web").length,
    tableros: f.nodos.filter((n) => n.tipo === "kanban").length,
    trazos: f.trazos.length,
  };
}

const num = (v: unknown, pordefecto = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : pordefecto;
const txt = (v: unknown, pordefecto = ""): string => (typeof v === "string" ? v : pordefecto);

/** El extremo de una flecha pegado a una pieza, si el archivo lo trae bien.
 *
 *  Las proporciones se acotan a 0..1 y no solo se comprueban: un archivo con
 *  `rx: 40` colocaría el extremo cuarenta anchos a la derecha de su pieza, o
 *  sea perdido en el infinito, y el trazo seguiría pareciendo válido. */
const ancla = (v: unknown): Ancla | undefined => {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  const nodo = txt(r.nodo);
  if (!nodo || typeof r.rx !== "number" || typeof r.ry !== "number") return undefined;
  if (!Number.isFinite(r.rx) || !Number.isFinite(r.ry)) return undefined;
  const acotar = (n: number) => Math.min(Math.max(n, 0), 1);
  return { nodo, rx: acotar(r.rx), ry: acotar(r.ry) };
};

/** La cuenta de un nodo, si son cuatro textos. Quien la usa (`App.tsx`) solo
    la acepta si es una de las cuentas de Cuentas o la principal: un archivo
    editado a mano no elige la carpeta de configuración de un proceso. */
function cuentaGuardada(v: unknown): NodoTerm["cuenta"] {
  if (!v || typeof v !== "object") return undefined;
  const c = v as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === "string" ? x : null);
  const [id, label, dir, provider] = [s(c.id), s(c.label), s(c.dir), s(c.provider)];
  return id && label !== null && dir !== null && provider ? { id, label, dir, provider } : undefined;
}

/** Lee un archivo de lienzo comprobándolo campo a campo.
 *
 *  Es más largo que un `JSON.parse` a pelo y esa es la idea: el archivo puede
 *  venir editado a mano o de una versión futura, y un nodo con la posición en
 *  `null` no debe dejar el lienzo en blanco, solo perderse ese nodo. Devuelve
 *  null si ni siquiera es un lienzo. */
export function parsear(raw: string): CanvasFile | null {
  let dato: unknown;
  try {
    dato = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!dato || typeof dato !== "object") return null;
  const o = dato as Record<string, unknown>;
  if (o.kind !== CANVAS_FILE_KIND) return null;

  const nodos: NodoGuardado[] = [];
  for (const n of Array.isArray(o.nodos) ? o.nodos : []) {
    if (!n || typeof n !== "object") continue;
    const r = n as Record<string, unknown>;
    const base = {
      id: txt(r.id),
      x: num(r.x),
      y: num(r.y),
      w: num(r.w, 460),
      h: num(r.h, 300),
    };
    if (!base.id) continue;
    if (r.tipo === "term") {
      const kind = txt(r.kind, "shell");
      // El comando, solo si es una lista de textos de verdad. Un archivo
      // editado a mano podría traer aquí cualquier cosa, y esto acaba siendo
      // los argumentos de un proceso: se comprueba pieza a pieza como todo lo
      // demás, y si no cuadra la terminal nace como una normal.
      const cmd =
        Array.isArray(r.cmd) && r.cmd.length && r.cmd.every((x) => typeof x === "string")
          ? (r.cmd as string[])
          : undefined;
      nodos.push({
        ...base,
        tipo: "term",
        kind: kind === "claude" || kind === "agy" ? kind : "shell",
        proyecto: txt(r.proyecto),
        ruta: txt(r.ruta),
        cmd,
        pty: typeof r.pty === "number" && Number.isInteger(r.pty) && r.pty > 0 ? r.pty : undefined,
        cuenta: cuentaGuardada(r.cuenta),
        // Acaba en un nombre de rama y de carpeta: lo mismo que acepta `id_valido` en Rust.
        espejo: typeof r.espejo === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(r.espejo) ? r.espejo : undefined,
      });
    } else if (r.tipo === "widget") {
      // Contra la lista de verdad: un widget que este Adeorq no conoce (de una
      // versión más nueva) se descarta, en vez de entrar y reventar al pintar.
      if (esWidgetKind(r.kind)) {
        nodos.push({ ...base, tipo: "widget", kind: r.kind });
      }
    } else if (r.tipo === "nota") {
      // El id se RECHAZA si no vale, no se limpia. Limpiarlo convertía
      // `..\..\bandeja` en una nota llamada `bandeja`: no se escapaba de la
      // carpeta (eso lo corta Rust otra vez), pero abría un archivo que no era
      // el que decía el tablero, y podía pisar una nota de verdad.
      const nota = txt(r.nota);
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(nota)) continue;
      nodos.push({ ...base, tipo: "nota", nota, color: txt(r.color, "#f2c14e") });
    } else if (r.tipo === "img") {
      const src = txt(r.src);
      // Solo data: URI. Un archivo que trajera una URL remota haría que abrir
      // un lienzo de otro llamase a un servidor ajeno sin avisar.
      if (!src.startsWith("data:image/")) continue;
      nodos.push({
        ...base,
        tipo: "img",
        src,
        iw: num(r.iw, 800),
        ih: num(r.ih, 600),
        formas: Array.isArray(r.formas) ? (r.formas as Shape[]) : [],
      });
    } else if (r.tipo === "chat") {
      // El id se RECHAZA si no vale, no se limpia: va a un nombre de archivo,
      // igual que el de una nota, y limpiarlo abriría un archivo que no es el
      // que dice el tablero.
      const chat = txt(r.chat);
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(chat)) continue;
      nodos.push({ ...base, tipo: "chat", chat, modelo: txt(r.modelo) });
    } else if (r.tipo === "kanban") {
      // Cada tarjeta pieza a pieza: su texto acaba en el prompt de una terminal
      // cuando la arrastras, así que de aquí no sale nada que no sea un texto.
      const pendientes: NodoKanban["pendientes"] = [];
      for (const p of Array.isArray(r.pendientes) ? r.pendientes : []) {
        if (!p || typeof p !== "object") continue;
        const q = p as Record<string, unknown>;
        const texto = txt(q.texto).slice(0, 600);
        if (!texto.trim()) continue;
        const ruta = txt(q.ruta);
        pendientes.push({
          id: txt(q.id, `p${pendientes.length}`),
          texto,
          ruta: ruta || undefined,
        });
      }
      nodos.push({ ...base, tipo: "kanban", pendientes });
    } else if (r.tipo === "web") {
      const url = txt(r.url);
      // Solo http(s), y ni `file:` ni `javascript:`: abrir el lienzo de otro no
      // puede servir para que su archivo elija qué carga la app en su marco.
      if (!/^https?:\/\//i.test(url)) continue;
      nodos.push({ ...base, tipo: "web", url });
    } else if (r.tipo === "carril") {
      // El nombre va a un rótulo y a una comparación con los proyectos, y el
      // color a una variable de CSS: los dos acotados, que esto viene de fuera.
      const nombre = txt(r.nombre).slice(0, 80).trim();
      if (!nombre) continue;
      const color = txt(r.color);
      nodos.push({
        ...base,
        w: num(r.w, 2400),
        h: num(r.h, 520),
        tipo: "carril",
        nombre,
        color: /^(#[0-9a-fA-F]{6}|hsl\([0-9.]+ [0-9.]+% [0-9.]+%\))$/.test(color) ? color : "#4d9fff",
      });
    } else if (r.tipo === "enjambre") {
      // El id de la conversación va a un nombre de archivo: se rechaza si no
      // vale, igual que el de un chat. De cada sesión solo sale un texto corto, y
      // el color del enjambre es un NOMBRE de la paleta, no un valor de CSS.
      const conv = txt(r.conv);
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(conv)) continue;
      const miembros: NodoEnjambre["miembros"] = [];
      for (const m of Array.isArray(r.miembros) ? r.miembros.slice(0, 12) : []) {
        if (!m || typeof m !== "object") continue;
        const q = m as Record<string, unknown>;
        const nodo = txt(q.nodo).slice(0, 64);
        if (nodo) miembros.push({ nodo });
      }
      nodos.push({
        ...base,
        w: num(r.w, 440),
        h: num(r.h, 520),
        tipo: "enjambre",
        conv,
        nombre: txt(r.nombre).slice(0, 60).trim() || "Enjambre",
        color: txt(r.color).slice(0, 24),
        miembros,
        plegadas: r.plegadas === true,
      });
    }
  }

  const flechas: FlechaGuardada[] = [];
  for (const e of Array.isArray(o.flechas) ? o.flechas : []) {
    if (!e || typeof e !== "object") continue;
    const r = e as Record<string, unknown>;
    const de = txt(r.de);
    const a = txt(r.a);
    if (!de || !a) continue;
    flechas.push({ id: txt(r.id, `e-${de}-${a}`), de, a, encargo: txt(r.encargo), auto: !!r.auto });
  }

  const trazos: Trazo[] = [];
  for (const s of Array.isArray(o.trazos) ? o.trazos : []) {
    if (!s || typeof s !== "object") continue;
    const r = s as Record<string, unknown>;
    const t = txt(r.t);
    if (!(FIGURAS as readonly string[]).includes(t)) continue;
    // Las coordenadas van EN PAREJAS, y por eso no se filtran: quitar un valor
    // malo de en medio desplazaría todo el array y a partir de ahí las X pasan
    // a ser Y. Si hay algo que no es un número, ese trazo no se puede leer y se
    // descarta entero, que es lo honesto.
    const crudo = Array.isArray(r.p) ? r.p : [];
    if (!crudo.every((v) => typeof v === "number" && Number.isFinite(v))) continue;
    const p = crudo as number[];
    // Un texto se ancla con un punto; todo lo demás necesita dos, y una caja con
    // solo dos coordenadas acaba pintándose con ancho y alto `NaN`.
    if (p.length < (t === "texto" ? 2 : 4)) continue;
    trazos.push({
      id: txt(r.id, `d${trazos.length}`),
      t: t as Trazo["t"],
      color: txt(r.color, "#e6edf7"),
      // Acotado: un grosor absurdo venido de un archivo tocado a mano pintaba
      // una mancha del tamaño del tablero.
      w: Math.min(Math.max(num(r.w, 3), 0.5), 64),
      p,
      txt: typeof r.txt === "string" ? r.txt : undefined,
      glow: r.glow === true,
      relleno:
        typeof r.relleno === "number" && r.relleno > 0
          ? Math.min(r.relleno, 1)
          : undefined,
      font: esFontId(r.font) ? r.font : undefined,
      anclaDe: ancla(r.anclaDe),
      anclaA: ancla(r.anclaA),
      rugoso: r.rugoso === true ? true : undefined,
      // Lo de Excalidraw que llegó el 2026-08-09. Los tres van con el valor de
      // fábrica igual a como se pintaba antes de que existieran (macizo,
      // esquinas redondeadas, línea recta), así que un tablero guardado con una
      // versión anterior se abre exactamente igual.
      // En una figura a mano, «macizo» hay que decirlo: sin él sale rayada.
      trama:
        r.trama === "rayado" || r.trama === "cruzado" || (r.trama === "macizo" && r.rugoso === true)
          ? r.trama
          : undefined,
      vivas: r.vivas === true ? true : undefined,
      curva: r.curva === true ? true : undefined,
      // El dado del temblor. Si viene rugoso sin dado (archivo tocado a mano),
      // se le da uno: sin él RoughJS usaría el suyo y la figura herviría. Lo
      // necesita también la trama rayada, que sale del mismo RoughJS.
      seed:
        r.rugoso === true || r.trama === "rayado" || r.trama === "cruzado"
          ? typeof r.seed === "number" && Number.isFinite(r.seed)
            ? r.seed
            : 1
          : undefined,
      // Lo que se le fue añadiendo al trazo después. Todo opcional y todo con
      // el valor de fábrica igual a como se veía antes de existir, así que un
      // tablero guardado con una versión anterior se abre exactamente igual.
      opacidad:
        typeof r.opacidad === "number" && r.opacidad > 0 && r.opacidad < 1
          ? r.opacidad
          : undefined,
      guion: GUIONES.includes(r.guion as Guion) && r.guion !== "solido"
        ? (r.guion as Guion)
        : undefined,
      puntaDe: PUNTAS.includes(r.puntaDe as Punta) ? (r.puntaDe as Punta) : undefined,
      puntaA: PUNTAS.includes(r.puntaA as Punta) ? (r.puntaA as Punta) : undefined,
      bloq: r.bloq === true ? true : undefined,
      grupo: txt(r.grupo) || undefined,
      etiqueta: typeof r.etiqueta === "string" ? r.etiqueta.slice(0, 600) : undefined,
    });
  }

  return {
    kind: CANVAS_FILE_KIND,
    v: num(o.v, 1),
    guardado: txt(o.guardado),
    proyecto: txt(o.proyecto),
    nodos,
    flechas,
    trazos,
  };
}

/** Nombre por defecto del archivo: el proyecto y el día, que es como uno busca
    un tablero viejo. */
export function nombreSugerido(proyecto: string): string {
  const d = new Date();
  const dos = (n: number) => String(n).padStart(2, "0");
  const base = (proyecto || "lienzo").replace(/[^\w.-]+/g, "-").toLowerCase();
  return `${base}-${d.getFullYear()}${dos(d.getMonth() + 1)}${dos(d.getDate())}.json`;
}
