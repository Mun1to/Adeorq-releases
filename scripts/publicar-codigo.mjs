// Publica el CÓDIGO en el repo público, que no es un `git push`.
//
// `Mun1to/Adeorq-releases` lleva el código entero con la AGPL-3.0, pero no
// comparte historial con el privado: se publica como una FOTO de la versión,
// un commit por versión. Empujar el privado ahí subiría los siete documentos
// internos de la casa, y uno de ellos (las reglas de agentes que llevaba dentro
// `workspace.rs`) es el motivo de que no haya historial en el público.
//
// Se hizo a mano la primera vez y la memoria de aquella sesión ya decía que si
// se repetía merecía un script. Esta es la segunda. Lo que aporta un script
// aquí no es teclear menos: es que el BARRIDO de secretos se haga siempre, y
// no solo cuando quien publica se acuerda.
//
// NO empuja. Prepara el commit y para, para que se pueda mirar el diff antes
// de que salga a un repo público. Lo irreversible lo pulsa una persona.
//
//   node scripts/publicar-codigo.mjs [--titulo "<una frase en inglés>"]
//
// `--titulo` pone la frase de después de «Adeorq <versión> —» en vez de sacarla
// de los commits: lo que trae una versión lo sabe quien la publica, y los
// asuntos de commit cuentan cada retoque, no la versión.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, readdirSync, statSync, readFileSync, cpSync } from "node:fs";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import { queTrae as titulo } from "./titulo-publico.mjs";
import { contar, recoger } from "./recoger-publicadas.mjs";

const REPO_PUBLICO = "https://github.com/Mun1to/Adeorq-releases.git";

/** `--titulo "<frase>"` o `--titulo=<frase>`. Cualquier otra cosa para aquí,
    antes de clonar: un `--title` mal escrito que se ignorase sacaría el título
    automático sin avisar, y lo publicado ya no se reescribe. */
function leerTitulo(args) {
  const vistos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--titulo") vistos.push(args[++i] ?? "");
    else if (a.startsWith("--titulo=")) vistos.push(a.slice("--titulo=".length));
    else return { error: `no conozco «${a}»; la única opción es --titulo "<frase>"` };
  }
  if (vistos.length > 1) return { error: "`--titulo` va una sola vez" };
  if (!vistos.length) return { titulo: "" };
  const t = vistos[0].trim();
  if (!t || t.startsWith("--")) return { error: "`--titulo` necesita la frase detrás, entre comillas" };
  if (/[\r\n]/.test(t)) return { error: "el título va en una sola línea" };
  if (t.length > 120) return { error: `el título tiene ${t.length} caracteres: déjalo en 120 o menos (GitHub corta la lista hacia los 70)` };
  return { titulo: t };
}
const leido = leerTitulo(process.argv.slice(2));
if (leido.error) {
  console.error(leido.error);
  process.exit(1);
}
const tituloAMano = leido.titulo;

/** Los que no salen JAMÁS. Si alguien añade otro documento interno, va aquí. */
// Los cuatro laboratorios de seguridad (`scripts/laboratorio/*-de-verdad.mjs`:
// seguridad-local, motor-viejo, bots-conectar y abrir-desde-fuera) estuvieron aquí
// mientras la versión instalada de la mayoría era anterior a la 0.9.239, que cierra
// lo que cuentan. Salen desde el 2026-11-17, con el sí de Munir: dos semanas y la
// Store en la 0.9.253. Ahora son la prueba de que siguen cerrados.
const FUERA = [
  // La foto de fondo de Munir (él, su gato y su almohada) que lleva la demo de la
  // portada: dijo sí a enseñarla en adeorq.com (2026-11-16), que se puede quitar
  // cuando quiera, no a dejarla en un repositorio que no se reescribe.
  "scripts/laboratorio/capturas/fondo-demo.jpg",
  "web/demo/fondo.jpg",
  "AGENTS.md",
  // Los capítulos técnicos de AGENTS.md, que salieron de él el 2026-10-07 para
  // que cupiera en lo que leen los agentes: mismo contenido, mismo sitio. Es una
  // CARPETA, como `.agents` más abajo.
  "docs/contexto",
  // Las fichas de pasos de ESTE repositorio (la de publicar una versión): son
  // la receta interna de la casa, el mismo contenido que `docs/contexto` en
  // forma de lista. La función de fichas es del producto y sí se cuenta en la
  // guía; lo que no sale es cómo publicamos nosotros. Otra CARPETA.
  "docs/fichas",
  "CLAUDE.md",
  "FEEDBACK.md",
  "BUZON.md",
  "docs/METAS.md",
  "docs/MEJORAS.md",
  // Es el plano del explorador de archivos, y la primera mitad es lo que hace
  // cada competidor y qué le copiamos: mismo tipo de contenido que MEJORAS.md,
  // así que mismo sitio. Los otros docs de diseño (CHAT, SUPREMA) sí salen
  // porque explican cómo funciona el producto, no contra quién compite.
  "docs/ARCHIVOS.md",
  // La medición del hero de huly.io, pieza por pieza, con su vídeo, su máscara
  // y lo que le copiamos. Es el mismo tipo de documento que MEJORAS.md, así que
  // el mismo sitio: mirar de cerca cómo lo hace otro es trabajo interno, y
  // publicar la disección de la web de una empresa desde el repo del producto
  // que se inspira en ella se lee distinto de como es.
  "docs/REFERENCIA-HULY.md",
  // Los análisis contra la competencia (2026-11-13: orquestador.md y
  // diseno-ade.md, de Warp, Orca y BridgeMind): el mismo tipo de documento que
  // MEJORAS.md, propuestas internas y no cómo funciona el producto. CARPETA.
  "docs/propuestas",
  "docs/EMISION.md",
  "web/DISENO.md",
  // Los punteros por proveedor de la regla AI (CLAUDE.md ya estaba arriba):
  // cuatro líneas que mandan a leer AGENTS.md, o sea contexto interno. Sin
  // esto, el barrido los caza por nombrar las reglas de la casa y se niega a
  // publicar, que es justo lo que pasó con la 0.9.117.
  "GEMINI.md",
  ".github/copilot-instructions.md",
  ".cursor/rules/contexto.mdc",
  // Las reglas de Antigravity, que son contexto interno igual que AGENTS.md: le
  // cuentan al agente el stack, los comandos y lo que no debe tocar. Es una
  // CARPETA, y por eso el borrado de abajo lleva `recursive`.
  ".agents",
  // El gancho del escudo: protege los archivos de la casa (las reglas, la memoria),
  // los nombra en sus avisos y solo se instala en el ordenador de Munir (decisión
  // F1 de docs/contexto/escudo.md); el barrido lo cazó en la 0.9.245. El resto de
  // `escudo/` sí sale: escudo.rs y sus pruebas leen `lista.json` y
  // `pruebas/vector.json`, también en el Linux del repo público.
  "escudo/gancho.mjs",
  // Quién pide cada cambio (12-dic-2026) y lo que es solo suyo: carpetas privadas y sus webs.
  "escudo/origen.mjs",
  // Lo que vale un sí suyo y lo que saca una clave del PC: va con el gancho.
  "escudo/tarea.mjs",
  "escudo/casa.json",
  // Sus pruebas solo corren contra el gancho, que no sale, y nombran los mismos
  // archivos de la casa (0.9.247: «Reglas_de_los_proyectos» en una de G2).
  "escudo/pruebas/pruebas.mjs",
  "escudo/pruebas/banco-origen.mjs",
  "escudo/pruebas/e2e-origen.mjs",
  "escudo/pruebas/huecos.mjs",
];

/**
 * Lo que no puede aparecer en el árbol publicado.
 *
 * Las tres primeras son claves de verdad; las tres últimas son las huellas de
 * que algo de la casa se ha colado, que es exactamente como se descubrió que
 * `workspace.rs` llevaba las reglas de Munir dentro. Se busca por CONTENIDO y
 * no por nombre de archivo: un fichero que se publica sí o sí puede llevar
 * dentro algo que no.
 */
const PROHIBIDO = [
  /sk-ant-[A-Za-z0-9_-]{10,}/,
  /ghp_[A-Za-z0-9]{20,}/,
  /AIza[A-Za-z0-9_-]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /Reglas_de_los_proyectos/,
  /ecosistema de Munir/,
];

/** Lo que no tiene sentido barrer: binarios y lo que no viaja. */
const NO_MIRAR = /\.(png|jpg|jpeg|gif|webp|ico|icns|woff2?|ttf|exe|sig|lock)$/i;

/**
 * Y este archivo, que se encuentra a sí mismo.
 *
 * Las reglas de arriba están escritas AQUÍ, así que al barrer el árbol este
 * fichero contiene literalmente lo que se busca. Es el mismo falso positivo
 * que dio `redact.ts` la primera vez que se barrió el historial: el que sabe
 * qué buscar siempre da positivo. Se salta por nombre, y solo él.
 */
const YO = "publicar-codigo.mjs";

const git = (args, cwd) =>
  execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();

const raiz = git(["rev-parse", "--show-toplevel"]).replace(/\//g, "\\");

if (git(["status", "--porcelain"], raiz)) {
  console.error("El árbol tiene cambios sin commitear. Se publica lo que está en HEAD.");
  process.exit(1);
}

const version = JSON.parse(readFileSync(join(raiz, "package.json"), "utf8")).version;
console.log(`Publicando el código de la ${version}\n`);

/**
 * QUÉ TRAE ESTA VERSIÓN, sacado de los commits del repo privado.
 *
 * El commit del público se llamaba «Adeorq 0.9.91» y nada más, así que su lista
 * de commits era una columna de números sin decir qué cambió en ninguno (Munir,
 * 2026-08-10). Los mensajes ya existen aquí, escritos uno a uno: solo hay que
 * traerlos.
 *
 * Se leen desde HEAD hacia atrás hasta el `release:` ANTERIOR, que es
 * exactamente lo que se ha hecho para esta versión. Se quedan los `feat`, `fix`
 * y `perf`, que son los que cuentan algo a quien mira desde fuera; `chore`,
 * `docs` y los propios `release` se caen solos.
 */
function queTrae(desde) {
  let lineas = [];
  try {
    /* Con `desde`, solo lo que ha entrado DESPUÉS de la última publicación.
       Sin él (la primera vez), los últimos 80 y que el corte de `queTrae` pare
       donde toca. */
    lineas = desde
      ? git(["log", "--pretty=%s", `${desde}..HEAD`], raiz).split("\n")
      : git(["log", "--pretty=%s", "-80"], raiz).split("\n");
  } catch {
    return { titulo: "", cuerpo: "" };
  }
  return titulo(lineas, version);
}

const tmp = mkdtempSync(join(tmpdir(), "adeorq-pub-"));
const foto = join(tmp, "foto");
const publico = join(tmp, "publico");

// Las carpetas de las publicaciones anteriores: la que ya está empujada sobra,
// la que no lo está se queda y se dice (`recoger-publicadas.mjs`). Esta no se
// puede borrar al terminar, porque al terminar todavía falta el push.
const viejas = contar(recoger(tmpdir(), { menos: tmp }));
if (viejas) console.log(`${viejas}\n`);

try {
  // 1. La foto de HEAD, que es lo que git considera versionado y nada más:
  //    lo ignorado (node_modules, .env, dist) no entra ni por accidente.
  //
  //    Con `checkout-index`, que escribe los archivos rastreados tal cual y lo
  //    hace TODO git. Se probaron antes `git archive | tar -x` y luego un .tar
  //    intermedio, y las dos veces se cayó en el `tar` de esta máquina: es de
  //    los sitios donde depender de una herramienta de fuera no compensa,
  //    porque lo que se estaba pidiendo git ya sabía hacerlo solo.
  mkdirSync(foto, { recursive: true });
  git(["checkout-index", "-a", "-f", `--prefix=${foto.replace(/\\/g, "/")}/`], raiz);

  // 2. Fuera los internos.
  let quitados = 0;
  for (const f of FUERA) {
    const p = join(foto, f);
    try {
      rmSync(p, { recursive: true });
      quitados++;
      console.log(`  fuera  ${f}`);
    } catch {
      /* No estaba: puede que ese documento ya no exista. */
    }
  }
  console.log(`  ${quitados} de ${FUERA.length} documentos internos quitados\n`);

  // 3. El barrido, que es el motivo de que esto sea un script.
  const sospechas = [];
  const barrer = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        barrer(p);
        continue;
      }
      if (e.name === YO || NO_MIRAR.test(e.name)) continue;
      if (statSync(p).size > 4 * 1024 * 1024) continue;
      const txt = readFileSync(p, "utf8");
      for (const re of PROHIBIDO) {
        const m = txt.match(re);
        if (m) sospechas.push(`${relative(foto, p)} → ${m[0].slice(0, 60)}`);
      }
    }
  };
  barrer(foto);

  if (sospechas.length) {
    console.error("NO SE PUBLICA. El árbol lleva dentro cosas de la casa:\n");
    for (const s of sospechas) console.error(`  ${s}`);
    // `process.exit` no pasa por el `catch` de abajo: la carpeta se quedaba.
    rmSync(tmp, { recursive: true, force: true });
    process.exit(1);
  }
  console.log("  Barrido limpio: ni claves ni rastros de la casa.\n");

  // 4. El repo público, y encima la foto.
  git(["clone", "--depth", "1", REPO_PUBLICO, publico]);
  for (const e of readdirSync(publico)) {
    if (e === ".git") continue;
    rmSync(join(publico, e), { recursive: true, force: true });
  }
  cpSync(foto, publico, { recursive: true });

  git(["add", "-A"], publico);
  const hay = git(["status", "--porcelain"], publico);
  if (!hay) {
    console.log("El público ya está igual que esta versión: no hay nada que publicar.");
    rmSync(tmp, { recursive: true, force: true });
    process.exit(0);
  }
  /* DE DÓNDE SE CUENTA, y por qué no basta con el `release:` anterior.
   *
   * El público se publica una vez por versión casi siempre, pero no siempre:
   * el 2026-08-21 salió la 0.9.133 y veinte minutos después se volvió a
   * publicar con la licencia nueva, sin subir el número. Como el tramo se
   * medía desde el `release:` anterior, las dos veces salió el mismo texto y
   * en GitHub quedaron dos commits con el título calcado (Munir: «hay muchos
   * commits con el nombre repetido»).
   *
   * Así que cada commit publicado deja escrito de qué commit privado salió, y
   * el siguiente cuenta desde ahí. Con eso el mensaje dice siempre lo que ha
   * cambiado DESDE LA ÚLTIMA VEZ, que es lo único que un lector quiere saber.
   */
  const cabezaPrivada = git(["rev-parse", "HEAD"], raiz).trim();
  let desde = "";
  try {
    const ultimo = git(["log", "-1", "--pretty=%B"], publico);
    const m = ultimo.match(/^Adeorq-origen:\s*([0-9a-f]{7,40})\s*$/m);
    // Solo si ese commit sigue existiendo aquí: un historial reescrito, o un
    // clon recién hecho, dejaría un sha que no resuelve y `git log` fallaría.
    if (m) {
      git(["cat-file", "-e", `${m[1]}^{commit}`], raiz);
      desde = m[1];
    }
  } catch {
    /* Público vacío, o el sha ya no está. Se cuenta como la primera vez. */
  }

  const trae = queTrae(desde);
  const frase = tituloAMano || trae.titulo;
  let mensaje = frase ? `Adeorq ${version} — ${frase}` : `Adeorq ${version}`;

  /* El cinturón, por si el tramo sale vacío igualmente: un título repetido es
     peor que uno feo, porque en la lista de GitHub los dos commits se leen como
     el mismo y nadie sabe cuál mirar. */
  try {
    const anterior = git(["log", "-1", "--pretty=%s"], publico).trim();
    if (anterior === mensaje) mensaje = `${mensaje} (${cabezaPrivada.slice(0, 7)})`;
  } catch {
    /* No hay commit anterior: nada que repetir. */
  }

  const cuerpo = [trae.cuerpo, `Adeorq-origen: ${cabezaPrivada.slice(0, 12)}`]
    .filter(Boolean)
    .join("\n\n");
  git(["commit", "-m", mensaje, "-m", cuerpo], publico);

  console.log(git(["show", "--stat", "--oneline", "HEAD"], publico));
  console.log(`
Listo y SIN empujar, que eso lo pulsas tú después de mirar el diff:

  cd ${publico}
  git log -1 --stat
  git push origin main

La carpeta la recoge la publicación siguiente, y solo si ya está empujada
(Windows no vacía la temporal al reiniciar). Para recogerlas ya:
  node scripts/recoger-publicadas.mjs --borrar
`);
} catch (e) {
  rmSync(tmp, { recursive: true, force: true });
  throw e;
}
