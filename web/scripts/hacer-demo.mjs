/* ============================================================================
   Adeorq · web/scripts/hacer-demo.mjs

   Empaqueta la demostración de la portada (`web/demo/`) a partir del volcado de
   la app de verdad (`scripts/laboratorio/capturas/volcar.mjs`).

   La demostración NO es una maqueta que imita a la app: es su DOM congelado,
   con sus hojas de estilo, en español y en inglés. Hasta el 2026-10-12 era una
   imitación escrita a mano con las clases de la app, y se quedaba atrás cada
   vez que la app cambiaba (llevaba dos meses sin la pestaña de Decisiones, con
   un Lienzo vacío y con botones que el programa ya no tenía). Volcada, es la
   misma, y ponerla al día es volver a lanzar dos comandos.

   Lo que escribe:
     demo/datos-es.html, demo/datos-en.html   la ventana y, en <template>, cada
                                              vista, sección y panel lateral
     demo/app.css                             las hojas de estilo de la app
     demo/fondo.jpg                           el fondo del taller de demostración
     demo/fuentes/*.woff2                     las letras de la app (Geist)

   Lo que se escribe a mano y este script no toca: demo/index.html, demo/demo.css
   y demo/vivo.js (lo que hace que se pueda pulsar).

   Se lanza con:  node scripts/hacer-demo.mjs [carpeta del volcado]
   ========================================================================= */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const AQUI = dirname(fileURLToPath(import.meta.url));
const DESDE = resolve(process.argv[2] || resolve(AQUI, '../../scripts/laboratorio/capturas/volcado'));
const DEMO = resolve(AQUI, '../demo');
const IDIOMAS = ['es', 'en'];

if (!existsSync(resolve(DESDE, 'hojas.css'))) {
  console.error(`hacer-demo: no hay volcado en ${DESDE}. Primero: node volcar.mjs es && node volcar.mjs en`);
  process.exit(1);
}

/* Lo que no puede salir nunca en un archivo que se publica: rutas de la casa de
   quien hizo el volcado, su usuario o un correo. La casa de pruebas vive en P:,
   así que cualquier ruta de otra unidad es una fuga (la de su carpeta de
   compilación, `C:\ct\...`, salió así una vez en «Conectar tu Claude Code»).
   Si aparece, el script se para. Las rutas de Git Bash y WSL (`/c/...`,
   `/mnt/c/...`) cuentan igual, y una de red (`\\servidor\...`) también escapada
   dentro de JSON (`\\\\servidor\\...`); el `P:\\...` escapado de la casa de
   pruebas y un `\\n` de un texto no. Se miran los datos y también `app.css`. */
const PROHIBIDO = [/(?<![A-Za-z0-9])[A-OQ-Z]:[\\/]/i, /(?<![\w.~\/+-])(?:\/mnt)?\/[a-oq-z]\/[\w.-]/i, /(?<![\w\\]|\b[A-Za-z]:)(?:\\\\)+[\w.$-]{2,}\\/, /C:\\+Users/i, /\\AppData\\/i, /\bmuni(r|to)?\b/i, /athayde/i, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, /asset\.localhost/i, /ipc\.localhost/i, /(localhost|127\.0\.0\.1):\d{2,5}/i];

/* El único correo que sí sale: el de contacto público de Adeorq (`CORREO` de
   src/lib/informar.ts, el mismo de la política de privacidad de la web). Lo
   lleva el enlace «o por correo» del aviso de que Adeo es una IA, que es de la
   app y no de quien vuelca. Se lee de ahí para que la excepción siga a la app;
   cualquier otro correo sigue parando el script. */
const CORREO_PUBLICO = (readFileSync(resolve(AQUI, '../../src/lib/informar.ts'), 'utf8').match(/export const CORREO = "([^"]+)"/) || [])[1];

/* Para el script si `texto` lleva algo de PROHIBIDO. Solo se le quita antes el
   correo público entero: uno que lo lleve dentro (`x.` delante, `.otro.io`
   detrás) sigue siendo otro correo, y para. */
const CORREO_EXACTO = CORREO_PUBLICO && new RegExp(`(?<![\\w.+-])${CORREO_PUBLICO.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|\\.\\w)`, 'g');
function sinFugas(texto, cual) {
  const revisado = CORREO_EXACTO ? texto.replace(CORREO_EXACTO, '') : texto;
  for (const patron of PROHIBIDO) {
    const hallado = revisado.match(patron);
    if (hallado) {
      const donde = revisado.indexOf(hallado[0]);
      console.error(`hacer-demo: «${hallado[0]}» no puede publicarse (${cual}): …${revisado.slice(Math.max(0, donde - 80), donde + 80).replace(/\s+/g, ' ')}…`);
      process.exit(1);
    }
  }
}

/* Los temas de color de las terminales. Cada terminal trae la suya dentro (65 KB
   de reglas idénticas salvo por el número de su dueña): se queda UNA por tema y
   las terminales se apuntan a ella con una clase. */
const temas = new Map();

function unTema(texto, propia) {
  // Además de la clase de su dueña, cada hoja numera las animaciones del cursor.
  const comun = texto.split(propia).join('xterm-tema-@').replace(/\bblink_(underline|bar|block)_\d+/g, 'blink_$1_@');
  for (const [id, t] of temas) if (t === comun) return id;
  const id = String(temas.size + 1);
  temas.set(id, comun);
  return id;
}

/* Nada se escribe en `demo/` hasta que todo ha pasado sus guardias: cada
   escritura se apunta aquí y se hacen todas al final. Antes los `datos-*.html`
   y el fondo se escribían dentro del bucle y la guardia de las letras paraba
   después, y quedaba una demostración a medias (datos nuevos con la hoja vieja). */
const alFinal = [];

let fondoEscrito = false;
const FONDO_PORTADA = resolve(AQUI, '../../scripts/laboratorio/capturas/fondo-demo.jpg');

/* El tema con el que abre la demostración. La app nace en Contraste desde la
   0.9.259, pero Munir la quiere en la portada con Azul noche (2026-11-16, con
   la captura de su tarjeta «Midnight blue ✓»). La hoja trae todos los temas, así
   que basta con decir cuál va en <html> y marcar su tarjeta en Ajustes: quien
   la mira puede seguir cambiándolo allí, como en la app. */
const TEMA_DEMO = 'azul';

function conTema(raiz) {
  const tarjetas = [...raiz.querySelectorAll('.tema-tarjeta')];
  const elegida = tarjetas.find((t) => t.querySelector('[data-tema-prev]')?.getAttribute('data-tema-prev') === TEMA_DEMO);
  if (elegida) {
    const marca = raiz.querySelector('.tema-tarjeta[data-on="true"] .tema-nombre svg');
    for (const t of tarjetas) t.setAttribute('data-on', String(t === elegida));
    if (marca) elegida.querySelector('.tema-nombre')?.appendChild(marca);
  }
  // El desplegable del tema oscuro enseña el elegido.
  for (const sel of raiz.querySelectorAll('select')) {
    const opcion = sel.querySelector(`option[value="${TEMA_DEMO}"]`);
    if (!opcion || !sel.querySelector('option[value="contraste"]')) continue;
    for (const o of sel.querySelectorAll('option')) o.removeAttribute('selected');
    opcion.setAttribute('selected', '');
  }
}

/** Deja un trozo del volcado listo para publicarse. */
function limpiar(raiz) {
  conTema(raiz);
  // El fondo viaja incrustado (la casa de pruebas no lo puede servir): a un archivo.
  for (const img of raiz.querySelectorAll('img')) {
    const src = img.getAttribute('src') || '';
    if (src.startsWith('data:image/jpeg;base64,')) {
      if (!fondoEscrito) {
        // El de la portada es el de Munir, su foto de fondo de Adeorq (él lo
        // pidió y dio el sí a publicarla, 2026-11-16); sin ella, el de la casa.
        if (existsSync(FONDO_PORTADA)) alFinal.push(() => copyFileSync(FONDO_PORTADA, resolve(DEMO, 'fondo.jpg')));
        else {
          const bytes = Buffer.from(src.slice('data:image/jpeg;base64,'.length), 'base64');
          alFinal.push(() => writeFileSync(resolve(DEMO, 'fondo.jpg'), bytes));
        }
        fondoEscrito = true;
      }
      img.setAttribute('src', 'fondo.jpg');
    } else if (/asset\.localhost/.test(src)) {
      img.setAttribute('src', 'fondo.jpg');
    }
  }
  // La tarjeta de «hay una versión nueva» es de la máquina que hizo el volcado.
  // El navegador de la barra derecha (`section.nav`, montado y escondido hasta
  // que se abre) es un webview nativo: en una página no se puede enseñar, y lo
  // que trae dentro son las direcciones locales de quien vuelca.
  for (const e of raiz.querySelectorAll('.update-card, script, section.nav')) e.remove();
  // Las hojas de color de cada terminal, a una compartida.
  for (const hoja of raiz.querySelectorAll('.xterm style')) {
    const texto = hoja.textContent || '';
    if (!/\.xterm-fg-\d/.test(texto)) continue;
    const propia = (texto.match(/xterm-dom-renderer-owner-\d+/) || [])[0];
    if (!propia) continue;
    const id = unTema(texto, propia);
    for (const e of raiz.querySelectorAll('.' + propia)) e.classList.add('xterm-tema-' + id);
    hoja.remove();
  }
  return raiz;
}

const leer = (idioma, nombre) => {
  const ruta = resolve(DESDE, idioma, nombre);
  return existsSync(ruta) ? readFileSync(ruta, 'utf8') : null;
};

function trozo(html) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
  return dom.window.document.body;
}

/* Las terminales de la demostración enseñan grabaciones, y una grabación solo
   sale limpia pintada al tamaño EXACTO en que se hizo: 87 × 21 celdas, que con la
   letra de la app son 765 × 452 px (`scripts/laboratorio/capturas/README.md`).
   A otra medida salen letras sueltas, rayas y la última fila cortada, y eso pasó
   dos veces (0.9.259 y 2026-12-09) sin que nada avisara: aquí se para. Si se
   vuelve a grabar a otro tamaño, esta medida cambia con las grabaciones. Y han de
   estar las siete (cuatro en la Cabina y tres en el Lienzo): si el Lienzo no llega
   o su zoom baja tanto que pinta tarjetas en vez de terminales, también se para. */
const MEDIDA_GRABACIONES = 'width: 765px; height: 452px;';
const TERMINALES_DEMO = 7;
function aLaMedida(app, idioma) {
  const pantallas = [...app.querySelectorAll('.xterm-screen')].map((e) => (e.getAttribute('style') || '').trim());
  const malas = pantallas.filter((s) => s !== MEDIDA_GRABACIONES);
  if (pantallas.length !== TERMINALES_DEMO) {
    console.error(`hacer-demo: en «${idioma}» la ventana trae ${pantallas.length} terminales y la demostración enseña ${TERMINALES_DEMO} (cuatro en la Cabina y tres en el Lienzo)`);
    process.exit(1);
  }
  if (malas.length) {
    console.error(`hacer-demo: en «${idioma}», ${malas.length} de ${pantallas.length} terminales ${malas.length === 1 ? 'no mide' : 'no miden'} lo que las grabaciones (${MEDIDA_GRABACIONES}), sino ${[...new Set(malas)].join(' o ')}: se vuelca otra vez a esa medida (el README de las capturas dice cómo)`);
    process.exit(1);
  }
}

let total = 0;

for (const idioma of IDIOMAS) {
  const cabina = leer(idioma, 'app-cabina.html');
  const lienzo = leer(idioma, 'app-lienzo.html');
  if (!cabina || !lienzo) {
    console.error(`hacer-demo: falta la ventana de «${idioma}» en el volcado`);
    process.exit(1);
  }

  // La ventana: la de la Cabina (la rejilla tal como se ve), con el Lienzo
  // injertado desde su propio volcado, que es donde está montado y a la vista.
  const base = trozo(cabina);
  const app = base.querySelector('.app');
  const otro = trozo(lienzo);
  const suLienzo = otro.querySelector('.view-lienzo');
  const miLienzo = app.querySelector('.view-lienzo');
  if (suLienzo) {
    const traido = base.ownerDocument.importNode(suLienzo, true);
    traido.setAttribute('style', 'display: none;');
    if (miLienzo) miLienzo.replaceWith(traido);
    else app.querySelector('.view-cabina').appendChild(traido);
  }
  limpiar(app);
  aLaMedida(app, idioma);

  // La barra se volcó con todos los proyectos desplegados, para que la lista de
  // sesiones de cada uno exista y se pueda abrir. De entrada solo queda abierto
  // el primero, que es como se ve la app.
  [...app.querySelectorAll('.projects > .group')].forEach((grupo, i) => {
    const proyecto = grupo.querySelector('.project');
    const lista = [...grupo.children].find((e) => e.matches('ul.sessions'));
    if (!proyecto || !lista || i === 0) return;
    proyecto.setAttribute('data-open', 'false');
    lista.setAttribute('hidden', '');
    const flecha = proyecto.querySelector('.project-caret');
    if (flecha) flecha.textContent = flecha.textContent.replace('▾', '▸');
    const principal = proyecto.querySelector('.project-main');
    const globo = principal?.getAttribute('data-tip');
    if (globo) principal.setAttribute('data-tip', globo.replace(': plegar sus', ': ver sus'));
  });

  const piezas = [];
  const plantilla = (id, html) => piezas.push(`<template id="t-${id}">${html}</template>`);

  // La derecha de la barra cambia con la vista: en la Cabina lleva tres botones más.
  const accionesOtras = otro.querySelector('.topbar-acciones');
  if (accionesOtras) plantilla('acciones-otras', limpiar(accionesOtras).innerHTML);
  plantilla('acciones-cabina', app.querySelector('.topbar-acciones').innerHTML);

  for (const archivo of readdirSync(resolve(DESDE, idioma)).sort()) {
    const m = archivo.match(/^([vx]-[a-z0-9-]+)\.html$/);
    if (!m) continue;
    const cuerpo = limpiar(trozo(leer(idioma, archivo)));
    plantilla(m[1], cuerpo.innerHTML);
  }

  const raiz = JSON.parse(leer(idioma, 'raiz.json') || '{"html":{}}');
  raiz.html['data-theme'] = TEMA_DEMO;
  // El saludo del Panel sale de la hora a la que se volcó la app: de madrugada
  // dice «Aún en pie, Sam.», y eso en una portada se lee raro a cualquier hora.
  // En la demostración es siempre el de media tarde.
  const salida = (
    `<!-- GENERADO por scripts/hacer-demo.mjs desde el volcado de la app. No editar a mano. -->\n` +
    `<meta name="adeorq-raiz" content='${JSON.stringify(raiz.html).replace(/'/g, '&#39;')}'>\n` +
    app.outerHTML + '\n' + piezas.join('\n') + '\n'
  )
    .replaceAll('Aún en pie, ', 'Buenas tardes, ')
    .replaceAll('Buenos días, ', 'Buenas tardes, ')
    .replaceAll('Buenas noches, ', 'Buenas tardes, ')
    .replaceAll('Still up, ', 'Good afternoon, ')
    .replaceAll('Good morning, ', 'Good afternoon, ')
    .replaceAll('Good evening, ', 'Good afternoon, ');

  sinFugas(salida, idioma);

  alFinal.push(() => writeFileSync(resolve(DEMO, `datos-${idioma}.html`), salida, 'utf8'));
  total += salida.length;
  console.log(`datos-${idioma}.html -> ${(salida.length / 1024).toFixed(0)} KB, ${piezas.length} piezas`);
}

/* Las hojas de estilo. Las tres reglas de anchura de la app miden LA VENTANA, y
   ahí eso es correcto porque la app ES la ventana; la demostración se dibuja
   siempre a 1920 x 1080 y luego se encoge, así que dentro de una página esas
   reglas medirían el navegador de quien mira y la pintarían como en un móvil.
   Se quitan. Las de movimiento reducido se quedan. */
function sinAnchura(css) {
  let salida = '';
  let i = 0;
  while (i < css.length) {
    const m = /@media\s*\((?:max|min)-width[^{]*\{/g;
    m.lastIndex = i;
    const hallado = m.exec(css);
    if (!hallado) { salida += css.slice(i); break; }
    salida += css.slice(i, hallado.index);
    let n = 1, j = m.lastIndex;
    for (; j < css.length && n > 0; j++) {
      if (css[j] === '{') n++;
      else if (css[j] === '}') n--;
    }
    i = j;
  }
  return salida;
}

/* Las letras de la app (Geist y Geist Mono, de @fontsource) llegan al volcado
   como `url("/node_modules/…/x.woff2")`: rutas del servidor de desarrollo, que en
   adeorq.com dan 404, y la demostración caía en silencio a otra letra (así salió
   hasta la 0.9.258). Se copian a `demo/fuentes/` y la hoja apunta allí; las que ya
   no use nadie se quitan. Si falta un archivo, se para: mejor eso que publicar
   una demostración con otra letra sin saberlo. Volcada desde un worktree con
   `node_modules` enlazado al del repo, Vite las sirve por su ruta de verdad,
   `/@fs/C:/…/node_modules/…`: el prefijo se quita y se cogen de aquí igual. */
function conFuentes(css) {
  const carpeta = resolve(DEMO, 'fuentes');
  const usadas = new Map();
  const salida = css.replace(/url\("?(?:\/@fs\/[^)"]*?)?(\/node_modules\/[^)"]+\.woff2)"?\)/g, (_, ruta) => {
    const origen = resolve(AQUI, '../..', '.' + ruta);
    if (!existsSync(origen)) {
      console.error(`hacer-demo: falta la letra ${ruta} (se busca en ${origen}); ¿falta pnpm install?`);
      process.exit(1);
    }
    const nombre = basename(origen);
    usadas.set(nombre, origen);
    return `url("fuentes/${nombre}")`;
  });
  alFinal.push(() => {
    mkdirSync(carpeta, { recursive: true });
    for (const [nombre, origen] of usadas) copyFileSync(origen, resolve(carpeta, nombre));
    // Solo se barren letras: lo que no sea .woff2 lo puso alguien a mano.
    for (const viejo of readdirSync(carpeta)) if (viejo.endsWith('.woff2') && !usadas.has(viejo)) rmSync(resolve(carpeta, viejo));
  });
  // Una ruta del servidor de desarrollo que el patrón de arriba no reconoce
  // (otra extensión, otras comillas) daría 404 en la web sin que nadie lo viera.
  const queda = salida.match(/\/node_modules\/[^)"'\s]*/);
  if (queda) {
    console.error(`hacer-demo: la hoja aún pide ${queda[0]}, que en adeorq.com da 404`);
    process.exit(1);
  }
  console.log(`fuentes -> ${usadas.size} archivos en demo/fuentes`);
  return salida;
}

const hojas = conFuentes(sinAnchura(readFileSync(resolve(DESDE, 'hojas.css'), 'utf8')));
const coloresTerminal = [...temas].map(([id, t]) => `/* ==== el color de las terminales, tema ${id} ==== */\n${t.split('xterm-tema-@').join('xterm-tema-' + id).replace(/\bblink_(underline|bar|block)_@/g, 'blink_$1_' + id)}`).join('\n\n');
const css =
  `/* GENERADO por scripts/hacer-demo.mjs: las hojas de estilo que la app tiene\n   cargadas (la suya, la de xterm y la del lienzo). No editar a mano. */\n\n` +
  hojas + '\n\n' + coloresTerminal + '\n';
sinFugas(css, 'app.css');
alFinal.push(() => writeFileSync(resolve(DEMO, 'app.css'), css, 'utf8'));
for (const escribir of alFinal) escribir();
console.log(`app.css -> ${(css.length / 1024).toFixed(0)} KB (${temas.size} tema${temas.size === 1 ? '' : 's'} de terminal)`);
console.log(`total: ${((total + css.length) / 1024).toFixed(0)} KB sin comprimir`);
