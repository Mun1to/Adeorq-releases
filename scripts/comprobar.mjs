// Todos los comprobadores de la casa, de una vez.
//
//     pnpm comprobar            todo: dos minutos y medio, casi todos del banco de tamaños
//     pnpm comprobar --rapido   sin los bancos en TypeScript: unos quince segundos
//
// Cada comprobador nació de un fallo que ya se pagó una vez, y cada uno tenía
// su `pnpm <nombre>`. Eran diecisiete órdenes de las que había que acordarse,
// y un comprobador que hay que acordarse de lanzar no se lanza: el 2026-10-06
// aparecieron dos bancos que llevaban semanas en rojo (`clientes-check` y
// `manos-check`) y uno, el de las traducciones, cuya orden `pnpm i18n` ni
// siquiera existía. Esto es UNA orden, y va dentro de `publicar-version`: una
// versión no sale con uno en rojo.
//
// La lista está escrita a mano y a propósito, pero no se puede quedar corta:
// si en `scripts/` aparece un `*-check.mjs` que no está en `COMPROBADORES` ni
// en `NO_SE_LANZAN`, esto falla y lo dice. Un comprobador nuevo que nadie
// lanza es exactamente el fallo que esto viene a cortar.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** En el orden en que conviene leerlos si fallan: primero lo que rompe la app. */
export const COMPROBADORES = [
  "tipos-check.mjs",
  "hilo-check.mjs",
  "anidado-check.mjs",
  "anidado-check-check.mjs",
  "handler-check.mjs",
  "handler-check-check.mjs",
  "gordos-check.mjs",
  "gordos-check-check.mjs",
  "css-check.mjs",
  "webkit-check.mjs",
  "botones-check.mjs",
  "velo-check.mjs",
  "estilo-check.mjs",
  "estilo-check-check.mjs",
  "temas-check.mjs",
  "textarea-check.mjs",
  "svg-check.mjs",
  "i18n-check.mjs",
  "markdown-check.mjs",
  "guia-check.mjs",
  "arranque-check.mjs",
  "latido-check.mjs",
  "sonda-check.mjs",
  "ventana-check.mjs",
  "mac-check.mjs",
  "microfono-check.mjs",
  "lienzo-check.mjs",
  "xterm-check.mjs",
  "mascota-movil-check.mjs",
  "movil-idioma-check.mjs",
  "movil-menu-check.mjs",
  "capacidades-check.mjs",
  "modelos-check.mjs",
  "agents-check.mjs",
  "prueba-check-check.mjs",
  "publicar-check.mjs",
  "cuentas-check.mjs",
  "privacidad-web-check.mjs",
  "resumen-web-check.mjs",
  "cifras-web-check.mjs",
  "capturas-check.mjs",
  "guia-anclas-check.mjs",
  "flechas-check.mjs",
  "comprobar-check.mjs",
];

/** Los que acaban en `-check.mjs` y no son un comprobador que se lance suelto. */
export const NO_SE_LANZAN = {
  "prueba-check.mjs": "es el guardián de unas notas de versión: pide su ruta, y lo prueba prueba-check-check",
};

/** Los `*-check.mjs` de `scripts/` que nadie lanza ni ha apartado. */
export function sinDueño(enDisco, lanzados = COMPROBADORES, apartados = NO_SE_LANZAN) {
  return enDisco.filter((n) => /-check\.mjs$/.test(n) && !lanzados.includes(n) && !(n in apartados)).sort();
}

/** Los de la lista que ya no existen. */
export function sinFichero(enDisco, lanzados = COMPROBADORES) {
  return lanzados.filter((n) => !enDisco.includes(n));
}

/* Los que reescriben ficheros DENTRO del repo (las páginas generadas de la web)
   van primero y de uno en uno: en paralelo, otro comprobador podría leer una de
   esas páginas a medio escribir y salir en rojo sin motivo, y los dos lanzan el
   mismo generador. Uno nuevo que escriba en el repo entra aquí. */
export const EN_FILA = ["cuentas-check.mjs", "privacidad-web-check.mjs"];

/* Cuántos a la vez. Corrían uno detrás de otro: 38 s de los rápidos cuando el
   más lento tarda 9,5 (`tipos-check`), y la orden se lanza cientos de veces
   (990 en las sesiones medidas el 2026-12-08). La mitad de los núcleos y como
   mucho seis, que su máquina está haciendo otras cosas. */
const A_LA_VEZ = Math.max(2, Math.min(6, Math.floor((os.availableParallelism?.() ?? os.cpus().length) / 2)));

/** Lanza uno sin esperar; resuelve con lo que hay que contar de él. */
function lanzar(nombre, args = []) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const hijo = spawn(process.execPath, [path.join("scripts", nombre), ...args], { cwd: RAIZ });
    let salida = "";
    hijo.stdout.on("data", (d) => (salida += d));
    hijo.stderr.on("data", (d) => (salida += d));
    const acabar = (bien) =>
      resolve({ nombre, bien, seg: (Date.now() - t0) / 1000, salida });
    hijo.on("error", (e) => {
      salida += String(e);
      acabar(false);
    });
    hijo.on("close", (codigo) => acabar(codigo === 0));
  });
}

function contar({ nombre, bien, seg, salida }) {
  console.log(`${bien ? "OK   " : "FALLA"} ${nombre.replace(/\.mjs$/, "")}  (${seg.toFixed(1)} s)`);
  if (!bien) {
    // Entera: con las 25 últimas líneas, el banco rojo de los 121 se quedaba sin nombre (2026-12-19).
    console.log(salida.trimEnd().split("\n").map((l) => "      " + l).join("\n"));
  }
  return bien;
}

/** Los lanza de `A_LA_VEZ` en `A_LA_VEZ` y los cuenta EN EL ORDEN de la lista,
    cada uno en cuanto él y los de delante han acabado. */
async function enParalelo(nombres) {
  const hechos = new Array(nombres.length);
  let siguiente = 0;
  let contados = 0;
  const rotos = [];
  const trabajador = async () => {
    while (siguiente < nombres.length) {
      const k = siguiente++;
      hechos[k] = await lanzar(nombres[k]);
      while (contados < nombres.length && hechos[contados]) {
        if (!contar(hechos[contados])) rotos.push(hechos[contados].nombre);
        contados++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(A_LA_VEZ, nombres.length) }, trabajador));
  return rotos;
}

/** Los lanza todos y dice si salieron bien. Es lo que llama `publicar-version`. */
export async function todoEnVerde({ rapido = false } = {}) {
  const enDisco = fs.readdirSync(path.join(RAIZ, "scripts"));
  const rotos = [];

  const huerfanos = sinDueño(enDisco);
  const fantasmas = sinFichero(enDisco);
  if (huerfanos.length) {
    console.log(`FALLA hay comprobadores que nadie lanza: ${huerfanos.join(", ")}`);
    console.log("      Añádelos a COMPROBADORES en scripts/comprobar.mjs, o a NO_SE_LANZAN con su motivo.");
    rotos.push("la lista");
  }
  if (fantasmas.length) {
    console.log(`FALLA la lista nombra comprobadores que ya no existen: ${fantasmas.join(", ")}`);
    rotos.push("la lista");
  }

  const t0 = Date.now();
  const vivos = COMPROBADORES.filter((c) => !fantasmas.includes(c));
  for (const c of vivos.filter((c) => EN_FILA.includes(c))) {
    if (!contar(await lanzar(c))) rotos.push(c);
  }
  rotos.push(...(await enParalelo(vivos.filter((c) => !EN_FILA.includes(c)))));
  console.log(`     (${vivos.length} comprobadores en ${((Date.now() - t0) / 1000).toFixed(1)} s, de ${A_LA_VEZ} en ${A_LA_VEZ})`);
  if (rapido) console.log("     (sin los bancos en TypeScript: `pnpm comprobar` los lanza)");
  else if (!contar(await lanzar("bancos.mjs"))) rotos.push("bancos.mjs");

  if (rotos.length) {
    console.log(`\nEN ROJO: ${[...new Set(rotos)].join(", ")}`);
    return false;
  }
  console.log(`\nTodo en verde: ${COMPROBADORES.length} comprobadores${rapido ? "" : " y los bancos"}.`);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit((await todoEnVerde({ rapido: process.argv.includes("--rapido") })) ? 0 : 1);
}
