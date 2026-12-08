// Toda ventana de la app sale por `components/Velo.tsx`, y ninguna se escribe a mano.
//
// El velo de una ventana es `position: fixed`, pero un antepasado con
// `backdrop-filter`, `filter` o `transform` se queda con él y el velo pasa a
// medir lo que mide esa caja. Le pasó a «Borrar la sesión» desde la barra de
// sesiones, que es de cristal: la ventana salía metida en sus 224 px (Munir,
// 2026-12-08: «haz una estructura general para que no vuelva a pasar»). La
// terminal ya lo había pagado antes y llevaba su propio `createPortal`; las
// otras veinte, no. `Velo` cuelga el velo de `document.body`, donde no hay caja
// que lo encierre.
//
// Esto falla si:
//   - un fichero de `src/` que no es `Velo.tsx` pone la clase `modal-overlay` a
//     algo (un selector como `.closest(".modal-overlay")` sí vale: solo lee);
//   - `Velo.tsx` deja de colgar el velo de `document.body` con `createPortal`.
//
// Lo que NO puede ver: una ventana nueva hecha con otra clase y su propio
// `position: fixed`. Para eso está el banco que la mide de verdad:
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/doble-conserje.js scripts/laboratorio/nada-se-pisa.js

import fs from "node:fs";
import path from "node:path";

const RAIZ = path.resolve(import.meta.dirname, "..", "src");
const VELO = path.join(RAIZ, "components", "Velo.tsx");

/** ¿Pone este texto la clase `modal-overlay` (y no solo la busca con un punto delante)? */
export function poneLaClase(texto) {
  return /(?<![.\w-])modal-overlay(?![\w-])/.test(texto);
}

// El detector, probado antes de usarlo: un comprobador que no se mira a sí
// mismo puede pasar en verde sin haber visto nada.
const CASOS = [
  ['<div className="modal-overlay" onClick={cerrar}>', true],
  ['<div className="modal-overlay salud-tapa">', true],
  ["<div className={`modal-overlay ${extra}`}>", true],
  ['<div className={"x modal-overlay"}>', true],
  ['el.closest(".modal-overlay")', false],
  ['document.querySelector(".modal-overlay .modal")', false],
  ['<div className="modal-overlay-nuevo">', false],
  ['<div className="no-modal-overlay">', false],
];
const malDetectados = CASOS.filter(([t, esperado]) => poneLaClase(t) !== esperado);

function ficheros(dir) {
  const salida = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) salida.push(...ficheros(p));
    else if (/\.(tsx|ts|jsx|js)$/.test(e.name)) salida.push(p);
  }
  return salida;
}

const fallos = [];
for (const [t, esperado] of malDetectados) {
  fallos.push(`el detector se equivoca con ${t} (esperaba ${esperado ? "que lo viera" : "que no lo viera"})`);
}

for (const f of ficheros(RAIZ)) {
  if (f === VELO) continue;
  const lineas = fs.readFileSync(f, "utf8").split(/\r?\n/);
  lineas.forEach((l, i) => {
    if (poneLaClase(l)) {
      fallos.push(`${path.relative(path.dirname(RAIZ), f).replace(/\\/g, "/")}:${i + 1}: un velo escrito a mano; usa <Velo> (components/Velo.tsx)`);
    }
  });
}

const velo = fs.existsSync(VELO) ? fs.readFileSync(VELO, "utf8") : "";
if (!velo) fallos.push("falta src/components/Velo.tsx");
else if (!/createPortal\(/.test(velo) || !/document\.body/.test(velo) || !poneLaClase(velo)) {
  fallos.push("Velo.tsx ya no cuelga el velo de document.body con createPortal");
}

if (fallos.length) {
  console.error(`velo-check: ${fallos.length} fallo(s)`);
  for (const f of fallos) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`velo-check: todas las ventanas salen por <Velo> (${CASOS.length} casos del detector en verde)`);
