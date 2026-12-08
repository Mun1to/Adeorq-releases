// Abrir un archivo escribiendo parte de su nombre: qué sale y en qué orden. Lo
// usan Ctrl+P y el buscador del panel de Archivos (`BuscadorArchivos.tsx`).
// Puro, para probarlo sin la app (`pnpm bancos abrir-por-nombre`).
//
// La lista entera la da Rust una vez al abrir (`listar_nombres`); aquí solo se
// filtra y se ordena en cada tecla, que con veinte mil rutas tiene que ser un
// recorrido y nada más. Lo que no cambia entre teclas (cada ruta sin tildes, su
// nombre, sus iniciales) se prepara una vez por lista (`preparar`).

/** Un archivo de la lista, partido en lo que se enseña. */
export interface ArchivoHallado {
  /** La ruta relativa a la raíz, con barras normales: lo que identifica la fila. */
  ruta: string;
  nombre: string;
  /** La carpeta donde está, vacía si cuelga de la raíz. */
  carpeta: string;
}

/** Cuántas filas se pintan como mucho: nadie baja más allá, y pintar mil sí se nota. */
export const TOPE_FILAS = 60;

/** Sin tildes y en minúsculas, como la paleta. */
const llano = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function partir(ruta: string): ArchivoHallado {
  const corte = ruta.lastIndexOf("/");
  return { ruta, nombre: ruta.slice(corte + 1), carpeta: corte < 0 ? "" : ruta.slice(0, corte) };
}

const SEPARA = " ._-";
const esMayuscula = (c: string) => c !== c.toLowerCase();
const esMinuscula = (c: string) => c !== c.toUpperCase();
const esCifra = (c: string) => c >= "0" && c <= "9";

/** Un nombre en llano, con dónde empieza cada una de sus palabras. */
interface NombrePartido {
  llano: string;
  /** La primera letra de cada palabra, en llano: `TerminalPane.tsx` da `tpt`. */
  iniciales: string;
  /** En qué posición de `llano` empieza cada palabra. */
  inicios: number[];
}

/**
 * Parte un nombre en sus palabras. Empieza una la primera letra, la que va
 * detrás de un `-`, `_`, `.` o espacio, una mayúscula detrás de algo que no lo
 * es (una minúscula, una cifra, un emoji), la última mayúscula de una racha si
 * sigue una minúscula (`HTMLParser`: la P) y la primera cifra de un número.
 *
 * Por caracteres enteros (un emoji es uno) y sin expresiones regulares en lo
 * que es ASCII: se hace una vez por archivo, y con veinte mil se nota. El
 * llano se va escribiendo aquí mismo para que las posiciones de `inicios`
 * caigan donde toca aunque una letra con tilde llegue descompuesta.
 */
function partirNombre(nombre: string): NombrePartido {
  // Compuesto: con la tilde aparte, la letra de antes de una mayúscula sería la tilde.
  const c = [...nombre.normalize("NFC")];
  let plano = "";
  let iniciales = "";
  const inicios: number[] = [];
  for (let i = 0; i < c.length; i++) {
    const x = c[i];
    const bajo = x.charCodeAt(0) < 128 ? x.toLowerCase() : llano(x);
    if (!SEPARA.includes(x) && bajo) {
      const antes = c[i - 1] ?? "";
      const empieza =
        i === 0 ||
        SEPARA.includes(antes) ||
        (esMayuscula(x) && !esMayuscula(antes)) ||
        (esMayuscula(x) && esMayuscula(antes) && esMinuscula(c[i + 1] ?? "")) ||
        (esCifra(x) && !esCifra(antes));
      if (empieza) {
        inicios.push(plano.length);
        iniciales += bajo;
      }
    }
    plano += bajo;
  }
  return { llano: plano, iniciales, inicios };
}

/** Las iniciales de un nombre, en llano: `TerminalPane.tsx` da `tpt`, y así «tp» lo encuentra. */
export const inicialesDe = (nombre: string) => partirNombre(nombre).iniciales;

/** Si las letras de `p` salen en `s` en ese orden, aunque sea con otras en medio. */
function enOrden(p: string, s: string): boolean {
  let j = 0;
  for (let i = 0; i < s.length && j < p.length; i++) if (s[i] === p[j]) j++;
  return j === p.length;
}

/** Una ruta con lo que no cambia entre teclas ya calculado. */
interface Preparada {
  a: ArchivoHallado;
  /** La ruta en llano; el nombre, partido en sus palabras. */
  ruta: string;
  nombre: NombrePartido;
}

/** Lo preparado de cada lista. La lista no se cambia en el sitio: cuando llega
    otra (al volver a pedirla), es otro array y se prepara de nuevo. */
const preparadas = new WeakMap<string[], Preparada[]>();

/** Prepara una lista recién llegada, para que no lo pague la primera tecla
    (con veinte mil rutas, unos 50 ms; con las 1.500 de este repositorio, 5). */
export function prepararArchivos(rutas: string[]): void {
  preparar(rutas);
}

function preparar(rutas: string[]): Preparada[] {
  let p = preparadas.get(rutas);
  if (!p) {
    p = rutas.map((r) => {
      const a = partir(r);
      return { a, ruta: llano(r), nombre: partirNombre(a.nombre) };
    });
    preparadas.set(rutas, p);
  }
  return p;
}

/**
 * Lo lejos que está una palabra de un archivo; -1 si no casa. Manda el NOMBRE:
 * 0 si empieza por ella, 1 si la lleva entera desde el principio de una de sus
 * palabras («pane», `TerminalPane.tsx`), 2 si son sus iniciales («tp»), 3 si
 * la lleva a mitad de palabra (`LayoutPicker` lleva «tp», y no es lo que se
 * busca). Luego la RUTA: 4 si la carpeta la lleva («docs» da lo de `docs/`). Y
 * al final, 5 si las letras del nombre salen en orden con otras en medio
 * («trmpn»): casa casi cualquier nombre con pocas letras, y por delante de la
 * carpeta enterraba lo que hay dentro de ella.
 */
function distancia(p: Preparada, palabra: string): number {
  const n = p.nombre;
  let i = n.llano.indexOf(palabra);
  if (i === 0) return 0;
  const dentro = i > 0;
  for (; i > 0; i = n.llano.indexOf(palabra, i + 1)) if (n.inicios.includes(i)) return 1;
  if (n.iniciales.includes(palabra)) return 2;
  if (dentro) return 3;
  if (p.ruta.includes(palabra)) return 4;
  if (enOrden(palabra, n.llano)) return 5;
  return -1;
}

/**
 * Los archivos que casan con lo escrito, lo más probable arriba.
 *
 * Cada palabra tiene que casar, en cualquier orden («pty lib» da
 * `src/lib/pty.ts`), y valen los trozos sueltos («tp tsx» da
 * `TerminalPane.tsx`). Cuánto casa cada una lo dice `distancia`, y se suman:
 * primero el nombre, luego la ruta. A igualdad, la ruta más corta, que suele
 * ser la que se busca.
 *
 * Sin nada escrito salen los de arriba del proyecto, por lo mismo: es donde
 * están el README y el `package.json`.
 */
export function filtrarArchivos(rutas: string[], q: string, tope = TOPE_FILAS): ArchivoHallado[] {
  const palabras = llano(q).split(/\s+/).filter(Boolean);
  const hondo = (r: string) => r.split("/").length;
  if (!palabras.length) {
    return rutas
      .slice()
      .sort((a, b) => hondo(a) - hondo(b) || a.localeCompare(b))
      .slice(0, tope)
      .map(partir);
  }
  const hallados: Array<{ a: ArchivoHallado; nota: number }> = [];
  for (const p of preparar(rutas)) {
    let nota = 0;
    for (const palabra of palabras) {
      const d = distancia(p, palabra);
      if (d < 0) {
        nota = -1;
        break;
      }
      nota += d;
    }
    if (nota >= 0) hallados.push({ a: p.a, nota });
  }
  // A igualdad, por la ruta tal cual: `localeCompare` sobre veinte mil empates
  // (con una letra casa casi todo) se llevaba dos tercios de la tecla.
  return hallados
    .sort((x, y) => x.nota - y.nota || x.a.ruta.length - y.a.ruta.length || (x.a.ruta < y.a.ruta ? -1 : x.a.ruta > y.a.ruta ? 1 : 0))
    .slice(0, tope)
    .map((x) => x.a);
}

/** La ruta entera de un hallado, con el separador de la raíz (en Windows, `\`). */
export function rutaEntera(raiz: string, relativa: string): string {
  const sep = raiz.includes("\\") ? "\\" : "/";
  return `${raiz.replace(/[\\/]+$/, "")}${sep}${relativa.split("/").join(sep)}`;
}
