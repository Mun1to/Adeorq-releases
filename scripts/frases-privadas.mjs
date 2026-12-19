// Lo suyo que no puede salir en el código público, para `revisar-clon-publico.mjs`.
//
// El barrido de `publicar-codigo.mjs` busca claves y nombres de documentos, y una
// frase de una conversación puesta de ejemplo en una prueba no se parece a nada de eso.
// Dos redes: las frases apuntadas en una lista que vive FUERA del repositorio (si
// estuviera dentro, saldría), y enseñar las frases nuevas de las pruebas para que
// quien publica las lea. La segunda no para nada: si una frase es de una
// conversación de verdad solo lo sabe quien la lee.

/** Sin mayúsculas, tildes ni espacios de más: «Después  de» y «despues de» son lo mismo. */
export const plano = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Las frases de la lista: una por línea, sin comentarios ni huecos. */
export const leerLista = (texto) => texto.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

/** Las de la lista que salen en un texto. */
export function frasesQueSalen(texto, lista) {
  const t = plano(texto);
  return lista.filter((f) => t.includes(plano(f)));
}

/** Las frases entre comillas, de siete palabras o más, que añade un diff de `git show`. */
export function frasesNuevas(diff) {
  const vistas = new Set();
  for (const linea of diff.split("\n")) {
    if (!linea.startsWith("+") || linea.startsWith("+++")) continue;
    for (const [, , dentro] of linea.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/g)) {
      const frase = dentro.trim();
      if ((frase.match(/\p{L}{2,}/gu) ?? []).length >= 7) vistas.add(frase);
    }
  }
  return [...vistas];
}
