// Qué exige un encargo escrito, para que `open_pane` sin `model` no abra siempre
// en Opus.
//
// En la semana del 16 al 23-dic-2026, el 95 % del gasto de Claude fue Opus: de 941
// terminales de Claude que ha abierto un agente, 561 pidieron `opus` y 284 no
// dijeron nada, que era lo mismo. Muchas eran un plan ya cerrado («junta las ramas»,
// «aplica los textos»). La regla de la casa es de una línea: ejecutar, Sonnet;
// pensar, diseñar o revisar, Opus. Aquí se lee el encargo y se dice cuál de las dos
// es, y por qué palabras, para que quien lo abrió pueda llevarle la contraria con
// `model`. Con sus 887 encargos distintos salen 422 de pensar, 321 de ejecutar y 144
// sin ninguna pista, casi todos de los que están en un buzón.
//
// Es una tabla y no una llamada a un modelo por lo mismo que `models.ts`: gastar
// tokens en decidir quién gasta tokens solo compensa si acierta siempre.
//
// Casi ningún encargo de verdad va entero en `brief`: es «tu encargo está en
// C:\…\encargo.md». Rust lee ese archivo (`mcp/encargo_leido.rs`) y llega aquí
// como `archivo`. Sin él y sin ninguna pista, no se adivina: Opus, como antes.

import type { ModelAlias } from "./models";
import { reglaQueManda } from "./reglasRouter";
import { recetarConMemoria, type Esfuerzo, type Exigencia, type Mundo } from "./router";

interface Pista {
  /** Cómo se dice en la respuesta. */
  dice: string;
  re: RegExp;
  /** 2 si la palabra sola ya dice de qué va el trabajo; 1 si acompaña. */
  peso: 1 | 2;
}

/* Sobre el texto sin tildes y en minúscula. */
const PENSAR: Pista[] = [
  { dice: "diseñar", re: /\b(re)?disen(o|os|a|ar|alo|alas|ada|ado)\b/, peso: 2 },
  { dice: "investigar", re: /\binvestig(a|ar|acion|alo)\b/, peso: 2 },
  { dice: "auditar", re: /\baudit(a|ar|oria)\b/, peso: 2 },
  { dice: "analizar", re: /\banali(za|zar|sis)\b/, peso: 2 },
  { dice: "revisar", re: /\b(revisa|revisar|revision|revisor|revisalo|review)\b/, peso: 2 },
  { dice: "criticar", re: /\bcritica(r|lo|la)?\b/, peso: 2 },
  { dice: "proponer", re: /\b(propon|proponer|propuesta|propuestas|ideas|estrategia|arquitectura)\b/, peso: 2 },
  { dice: "decidir", re: /\b(decide|decidir|decidas|piensa|pensar)\b/, peso: 2 },
  { dice: "buscar la causa", re: /\b(causa raiz|diagnostica|diagnosticar|por que (falla|pasa|se cae|ocurre)|no se reproduce)\b/, peso: 2 },
  { dice: "seguridad", re: /\b(seguridad|vulnerabilidad(es)?|rls)\b/, peso: 2 },
  { dice: "prototipo", re: /\b(prototipo|desde cero|plan nuevo|concepto)\b/, peso: 2 },
  { dice: "escribir el guion", re: /\b(guion|guiones|pitch|narrativa)\b/, peso: 1 },
  { dice: "mejorar", re: /\b(mejora|mejorar|mejores|al maximo|mas claro)\b/, peso: 1 },
  { dice: "opciones", re: /\b(opciones|variantes|versiones|alternativas)\b/, peso: 1 },
];

const EJECUTAR: Pista[] = [
  { dice: "ejecutar", re: /\b(ejecuta|ejecutar|plan (ya )?cerrado)\b/, peso: 2 },
  { dice: "aplicar", re: /\b(aplica|aplicar|aplicalo|aplicalos)\b/, peso: 2 },
  { dice: "juntar", re: /\b(junta|juntar|juntas|fusiona|fusionar|merge)\b/, peso: 2 },
  { dice: "publicar", re: /\b(publica|publicar|despliega|desplegar|sube|subir)\b/, peso: 2 },
  // «Al acabar, deja la entrega» está en todos: eso no es terminar el trabajo de otra.
  { dice: "terminar lo empezado", re: /(?<!\b(al|cuando|si|hasta|antes de) )\b(termina|terminar|remata|rematar|retoma|acaba|acabar|sigues donde|donde lo dejo)\b/, peso: 2 },
  { dice: "traducir", re: /\b(traduce|traducir|traduccion|traducciones)\b/, peso: 2 },
  { dice: "quitar", re: /\b(quita|quitar|borra|borrar|limpia|limpiar)\b/, peso: 2 },
  { dice: "cambiar de nombre o de sitio", re: /\b(renombra|renombrar|mueve|mover|copia los|formatea|formatear)\b/, peso: 2 },
  { dice: "medir", re: /\b(mide|medir|cronometra)\b/, peso: 2 },
  { dice: "comprobar", re: /\b(comprueba|comprobar|verifica|verificar)\b/, peso: 1 },
  { dice: "renderizar", re: /\b(renderiza|renderizar|render|renders|exporta|exportar)\b/, peso: 2 },
  { dice: "arreglar", re: /\b(arregla|arreglar|arreglalo|corrige|corregir|arreglos)\b/, peso: 1 },
  { dice: "añadir", re: /\b(anade|anadir|pon|poner|ponle)\b/, peso: 1 },
  { dice: "montar", re: /\b(monta|montar|implementa|implementar|programa|genera|generar|graba|grabar|actualiza|actualizar)\b/, peso: 1 },
];

export const sinTildes = (t: string): string => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Lo que el encargo prohíbe no dice de qué va: «no publiques nada, ni push» está en
    casi todos y contaba como «publicar». Fuera también las rutas y los comandos. */
function limpio(texto: string): string {
  return sinTildes(texto)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/[a-z]:[\\/][^\s,;:)»"']+/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\b(no|sin|nada de|nunca|ni)\s[^.;:\n,]*/g, " ");
}

export interface EncargoLeido {
  /** El nombre que le puso quien la abre. */
  nombre?: string;
  brief: string;
  /** El principio del archivo al que manda el encargo, si lo hay. */
  archivo?: string;
}

export interface Veredicto {
  ex: Exigencia;
  /** Las palabras que decidieron, las de más peso primero. Vacía: no había ninguna. */
  pistas: string[];
  /** No había dónde mirar: ni una pista en lo que se pudo leer. */
  aCiegas: boolean;
}

/** Cuánto suma cada pista en cada sitio: el título dice de qué va y el cuerpo lo cuenta todo. */
function sumar(zonas: Array<[string, number]>, pistas: Pista[]): { total: number; dichas: string[] } {
  const halladas = pistas
    .map((p) => ({ dice: p.dice, n: zonas.reduce((n, [texto, peso]) => n + (p.re.test(texto) ? peso * p.peso : 0), 0) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  return { total: halladas.reduce((n, x) => n + x.n, 0), dichas: halladas.map((x) => x.dice) };
}

const TITULARES = /^#{1,3} .*$/gm;

export function leerEncargo({ nombre = "", brief, archivo = "" }: EncargoLeido): Veredicto {
  const titulares = archivo.match(TITULARES) ?? [];
  const zonas: Array<[string, number]> = [
    [limpio(nombre), 3],
    [limpio(brief.slice(0, 900)), 2],
    [limpio(titulares[0] ?? ""), 3],
    [limpio(titulares.slice(1).join("\n")), 1],
    [limpio(archivo.replace(TITULARES, "").slice(0, 4000)), 1],
  ];
  const pensar = sumar(zonas, PENSAR);
  const ejecutar = sumar(zonas, EJECUTAR);
  const aCiegas = pensar.total === 0 && ejecutar.total === 0;
  // A igualdad, pensar: un Sonnet que se queda corto cuesta el trabajo otra vez.
  const juicio = aCiegas || pensar.total >= ejecutar.total;
  return {
    ex: {
      clase: juicio ? "juicio" : "oficio",
      consecuencia: "baja",
      largo: false,
      trabajo: "codigo",
    },
    pistas: (juicio ? pensar : ejecutar).dichas.slice(0, 3),
    aCiegas,
  };
}

export interface ModeloDelEncargo {
  modelo: ModelAlias;
  /** Solo si lo pide una nota «router:» de la memoria. */
  esfuerzo?: Esfuerzo;
  /** Una frase para la respuesta de `open_pane`. */
  porque: string;
}

const NOMBRE: Record<ModelAlias, string> = { haiku: "Haiku", sonnet: "Sonnet", opus: "Opus", fable: "Fable" };

/**
 * Con qué modelo nace una terminal de Claude que abre un agente sin decirlo.
 *
 * Decide el router de siempre (`recetarConMemoria`), con lo que exige este
 * encargo, las notas «router:» de la persona y su cerebro por defecto. Dos topes
 * que son de aquí: Haiku solo si alguien lo ha puesto a mano (un encargo entero
 * no es un recado, y con la semana en las últimas el router bajaría a él), y
 * Fable nunca, que un agente no lo abre (`modelo_para_agente` en `mcp.rs`).
 */
export function modeloDelEncargo(e: EncargoLeido & { proyecto?: string }, mundo: Mundo, preferido?: ModelAlias): ModeloDelEncargo {
  const { ex, pistas, aCiegas } = leerEncargo(e);
  const de = { proyecto: e.proyecto, encargo: `${e.nombre ?? ""} ${e.brief}` };
  const regla = reglaQueManda(mundo.reglas ?? [], de);
  const r = recetarConMemoria(ex, { ...mundo, avisos: "nunca" }, undefined, preferido, de);
  const aMano = !!regla?.modelo || !!preferido;
  const pedido = r.modelo ?? "opus";
  const modelo: ModelAlias = pedido === "fable" ? "opus" : pedido === "haiku" && !aMano ? "sonnet" : pedido;

  const porque = regla?.modelo
    ? `lo dice una nota de la memoria («${regla.texto}»)`
    : preferido && preferido === modelo && ex.clase === "oficio"
      ? "es el cerebro por defecto de Ajustes"
      : aCiegas
        ? "no he visto en el encargo si es ejecutar o pensar, y a ciegas no se abarata"
        : ex.clase === "juicio"
          ? `hay que pensar, diseñar o revisar (lo digo por ${lista(pistas)})`
          : `es ejecutar (lo digo por ${lista(pistas)})`;
  return {
    modelo,
    esfuerzo: regla?.esfuerzo,
    porque: `Nace con ${NOMBRE[modelo]}, que no pediste modelo: ${porque}. Si no cuadra, ciérrala ya y ábrela con \`model\`.`,
  };
}

function lista(pistas: string[]): string {
  const c = pistas.map((p) => `«${p}»`);
  return c.length > 1 ? `${c.slice(0, -1).join(", ")} y ${c[c.length - 1]}` : c[0] ?? "";
}
