// El modo ahorro: con un plan Pro, a quién va lo que un agente abre sin decir con qué.
//
// La semana de un plan Pro es la décima parte de la de un Ultra: abriendo como en un
// Ultra se acaba en un día. Medido el 24-dic-2026 con cinco recados corregidos por un
// programa (buscar, traducir, un arreglo pequeño, escribir pruebas y ordenar notas):
// Haiku los hizo bien 10 de 10 veces, Sonnet 5 de 5 y los dos modelos gratis de OpenCode
// que no guardan nada, 12 de 12 (Hy4.1) y 11 de 12 (DeepSeek). Haiku cuesta unas once
// veces menos que Sonnet. De ahí el reparto:
//
//   un recado de un proyecto público   al modelo gratis, en una copia recién bajada, si
//                                      no hay que ejecutar nada para hacerlo
//   cualquier otro recado              a Haiku, en Claude
//   todo lo demás                      a Sonnet; Opus, solo si se pide con `model`
//
// Por un modelo gratis no pasa nunca código privado, y de eso se encarga esto y no
// quien abre: trabaja en lo que GitHub da sin ninguna clave (`gratis.rs`), el encargo
// se mira antes de mandarlo (`porQueNoSale`) y OpenCode nace cerrado, también en
// `gratis.rs`. A la primera duda, no sale.
//
// Puro (banco: `scripts/ahorro-check.ts`). Quien lo aplica es `abrirAhorrando.ts`, y los
// dos se cargan al abrir, como `encargo.ts`: no van en el arranque.

import { leerEncargo, sinTildes, type EncargoLeido } from "./encargo";
import type { ModelAlias } from "./models";

export type ModoAhorro = "auto" | "si" | "no";

/** Cuántas terminales de Claude abiertas por agentes caben a la vez. En una Pro, tres
    llevaron una cuenta del 6 % al 87 % en una hora (2-nov-2026, `PESO_TERMINAL`). */
export const A_LA_VEZ = 2;

const CLAVE = "adeorq.ahorro.v1";
export function leerModoAhorro(): ModoAhorro {
  try {
    const m = localStorage.getItem(CLAVE);
    return m === "si" || m === "no" ? m : "auto";
  } catch {
    return "auto";
  }
}
export function guardarModoAhorro(m: ModoAhorro): void {
  try {
    localStorage.setItem(CLAVE, m);
  } catch {
    /* sin almacenamiento se queda en automático */
  }
}

/** Si toca ahorrar: lo dicho en Ajustes o, en automático, que todas las cuentas de
    Claude con sesión sean Pro o menos. `planes`, el de cada una; vacío si no se sabe,
    que no cuenta como Pro. */
export function enAhorro(modo: ModoAhorro, planes: string[]): boolean {
  if (modo !== "auto") return modo === "si";
  return planes.length > 0 && planes.every((p) => /\b(pro|free)\b/i.test(p));
}

/* Los cinco recados medidos y lo que se les parece. Sobre el texto sin tildes. */
const RECADOS: Array<[string, RegExp]> = [
  ["buscar", /\b(busca|buscar|localiza|localizar|encuentra|donde esta|lista (los|las)|cuenta (los|las|cuantos|cuantas))\b/],
  ["traducir", /\b(traduce|traducir|traduccion|traducciones)\b/],
  ["ordenar", /\b(ordena|ordenar|formatea|formatear|agrupa|agrupar)\b/],
  ["cambiar de nombre", /\b(renombra|renombrar)\b/],
  ["escribir pruebas", /\b(escribe|escribir|anade|anadir) (las |unas |sus |mas )?(pruebas|tests?)\b/],
  ["un arreglo pequeño", /\b(arreglo|cambio|fallo) (pequeno|chico|de una linea)\b|\berrata(s)?\b/],
];
/** Los que acaban pasando las pruebas: al gratis no se le deja ejecutar nada (`gratis.rs`). */
export const PIDE_EJECUTAR: ReadonlySet<string> = new Set(["escribir pruebas", "un arreglo pequeño"]);
/** Un encargo más largo que esto no es un recado, diga lo que diga. */
const LARGO = 1500;

/** Qué recado es, o `undefined` si es otra cosa. Lo que pide pensar nunca lo es. */
export function queRecado(e: EncargoLeido): string | undefined {
  const v = leerEncargo(e);
  if (e.brief.length + (e.archivo?.length ?? 0) > LARGO) return undefined;
  const texto = sinTildes(`${e.nombre ?? ""}\n${e.brief}\n${e.archivo ?? ""}`);
  const cual = RECADOS.find(([, re]) => re.test(texto))?.[0];
  // «Busca dónde está…» no lleva ninguna pista de las de ejecutar: a ciegas también vale.
  return cual && (v.ex.clase !== "juicio" || v.aCiegas) ? cual : undefined;
}

/* Lo que no puede salir aunque el proyecto sea público: el encargo lo escribe otro
   agente con todo lo que sabe. Vale más un recado de más en Haiku que un dato fuera. */
const PRIVADO: Array<[string, RegExp]> = [
  ["un correo", /[\w.+-]+@[\w-]+\.\w/],
  ["algo que parece una clave", /\b(sk|pk|rk|ghp|gho|xox[bp]|whsec|AKIA|AIza|eyJ)[-_A-Za-z0-9]{12,}|\b[A-Fa-f0-9]{32,}\b|\b(?=\w*\d)(?=\w*[a-z])(?=\w*[A-Z])\w{28,}\b/],
  ["un número largo", /(?:\d[ .-]?){9,}/],
  ["una ruta de este equipo", /\b[A-Za-z]:[\\/]|\\\\\w|(^|\s)~[\\/]|\/(home|Users|mnt)\//],
  ["notas internas", /\b(BUZON|FEEDBACK|MEMORY|AGENTS|CLAUDE)\.md\b|\.env\b/i],
];
const PALABRAS = /\b(clientes?|contrasenas?|claves?|secretos?|tokens?|facturas?|nominas?|bancos?|iban|dni|telefonos?|madre|padre|familia|privad[oa]s?|confidencial|password|credencial(es)?)\b/;

/** Por qué ese texto no puede ir a un modelo gratis, o `undefined` si puede. */
export function porQueNoSale(texto: string): string | undefined {
  const visto = PRIVADO.find(([, re]) => re.test(texto))?.[0];
  if (visto) return `el encargo lleva ${visto}`;
  const palabra = PALABRAS.exec(sinTildes(texto))?.[0];
  return palabra ? `el encargo habla de «${palabra}»` : undefined;
}

/** El encargo con las rutas del proyecto puestas en su copia, para que no nombre el equipo. */
export function enLaCopia(texto: string, proyecto: string): string {
  const base = proyecto.replace(/[\\/]+$/, "").replace(/[.*+?^${}()|[\]\\/]/g, (c) => (c === "\\" || c === "/" ? "[\\\\/]" : `\\${c}`));
  return base ? texto.replace(new RegExp(`${base}(?:[\\\\/]|(?![\\w.-]))`, "gi"), "./") : texto;
}

/** Con qué Claude se abre lo que viene sin `model` y no va a un modelo gratis. `noSale`:
    por qué no va, si es un recado. */
export function destinoDe(recado: string | undefined, noSale = ""): { modelo: ModelAlias; porque: string } {
  return recado
    ? {
        modelo: "haiku",
        porque: `Modo ahorro: es un recado (${recado}), así que nace con Haiku. Al modelo gratis no va porque ${noSale}. Si se le queda grande, ábrela con \`model: sonnet\`.`,
      }
    : {
        modelo: "sonnet",
        porque: "Modo ahorro: nace con Sonnet, que no es un recado. Si de verdad hay que pensarlo, ciérrala y ábrela con `model: opus`, que gasta el doble.",
      };
}

/** Por qué no se abre otra de Claude cuando ya hay `vivas`, o `undefined` si cabe. */
export const noCabeOtra = (vivas: number, tope: number | undefined): string | undefined =>
  tope !== undefined && vivas >= tope
    ? `Modo ahorro: ya hay ${vivas} terminales de Claude abiertas por agentes, que es lo que aguanta un plan Pro sin pararse. Cierra la que haya acabado (close_pane) o haz tú esta parte; hasta entonces no se abre otra.`
    : undefined;

/** Lo que se le cuenta a quien abre una que hace un modelo gratis. */
export const parteDelGratis = (porque: string, c: { dir: string; repo: string; modelo: string }): string =>
  `${porque}, así que lo hace gratis ${c.modelo} en OpenCode, que no guarda lo que se le manda. Trabaja en una copia recién bajada de github.com/${c.repo}, en ${c.dir}: no ve lo que no esté publicado, ni commits sin subir. Su cambio no llega solo: míralo con \`git -C "${c.dir}" diff\` y tráelo tú. A esa terminal no se le escribe: mírala con read_pane_screen y, si se para o le falta algo, ciérrala (close_pane) y ábrela otra vez con el encargo entero.`;
