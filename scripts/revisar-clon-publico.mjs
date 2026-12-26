// Comprueba el clon público que deja `publicar-codigo.mjs` ANTES de empujarlo
// (paso 9 de `docs/fichas/publicar-version.md`): que no lleve nada de la lista
// FUERA de ese script, que lleve README.md (el control positivo: si no está, la
// lista de ficheros salió vacía y el «0 publicados» no prueba nada), que no haya
// ninguna clave de Anthropic, y que ninguna frase suya de la lista privada salga
// (`frases-privadas.mjs`; la lista, en `_docs/FRASES-QUE-NO-SALEN.txt` de la casa).
// Enseña también las frases nuevas de las pruebas, para leerlas antes de empujar.
//
// Uso: node scripts/revisar-clon-publico.mjs <carpeta del clon> [repo privado]
// Sale con 1 si algo no cuadra. Lo leído del clon es solo para contar: no se
// ejecuta nada de él.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { frasesNuevas, frasesQueSalen, leerLista } from "./frases-privadas.mjs";

const [clon, repo = process.cwd()] = process.argv.slice(2);
if (!clon) {
  console.error("Uso: node scripts/revisar-clon-publico.mjs <carpeta del clon> [repo privado]");
  process.exit(2);
}

const fuente = readFileSync(join(resolve(repo), "scripts", "publicar-codigo.mjs"), "utf8");
const desde = fuente.indexOf("const FUERA = [");
const bloque = fuente.slice(desde, fuente.indexOf("];", desde));
const fuera = [...bloque.matchAll(/^\s*"([^"]+)",/gm)].map((m) => m[1]);
if (fuera.length === 0) {
  console.error("No encontré la lista FUERA en publicar-codigo.mjs: no puedo comprobar nada.");
  process.exit(1);
}

const ficheros = execFileSync("git", ["-C", clon, "ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
let mal = 0;
for (const f of fuera) {
  const sale = ficheros.filter((x) => x === f || x.startsWith(`${f}/`));
  if (sale.length) {
    mal++;
    console.log(`SALE ${f} (${sale.length})`);
  }
}
const conReadme = ficheros.includes("README.md");
console.log(`FUERA: ${fuera.length} entradas, ${mal} publicadas`);
console.log(`control README.md: ${conReadme ? "está" : "NO ESTÁ"}`);

// Sin la lista no se da por bueno: un «0 frases» sin haber leído nada no prueba nada.
const rutaLista = process.env.FRASES_PRIVADAS ?? join(resolve(repo), "..", "_docs", "FRASES-QUE-NO-SALEN.txt");
let lista = [];
try {
  lista = leerLista(readFileSync(rutaLista, "utf8"));
} catch {
  /* se dice abajo */
}

let claves = 0;
let privadas = 0;
for (const f of ficheros) {
  let texto;
  try {
    texto = readFileSync(join(clon, f), "utf8");
  } catch {
    continue;
  }
  if (/sk-ant-[A-Za-z0-9_-]{10,}/.test(texto)) {
    claves++;
    console.log(`CLAVE en ${f}`);
  }
  for (const frase of frasesQueSalen(texto, lista)) {
    privadas++;
    console.log(`PRIVADO «${frase}» en ${f}`);
  }
}
console.log(`claves sk-ant: ${claves}`);
console.log(lista.length ? `frases privadas: ${privadas} (de ${lista.length} en la lista)` : `frases privadas: NO COMPROBADO, no encuentro ${rutaLista}`);

const diff = execFileSync("git", ["-C", clon, "show", "--format=", "--unified=0", "HEAD", "--", "scripts", "escudo/pruebas", "src-tauri/src"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const nuevas = frasesNuevas(diff);
console.log(`\nFrases nuevas en las pruebas: ${nuevas.length}. Léelas: ninguna puede venir de una conversación de verdad.`);
for (const frase of nuevas) console.log(`  · ${frase.slice(0, 160)}`);

process.exit(mal || claves || privadas || !lista.length || !conReadme ? 1 : 0);
