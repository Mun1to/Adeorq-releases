// Lanza los bancos en TypeScript de scripts/ (los `*-check.ts` y `*-check.tsx`).
//
//     pnpm bancos                 todos
//     pnpm bancos clientes foto   solo los que lleven esas palabras en el nombre
//
// Hay casi cuarenta, y cada uno se lanzaba copiando de su cabecera una receta
// de `tsc` de dos líneas con una carpeta temporal a mano. O sea que casi nunca:
// `clientes-check.ts` estuvo semanas en rojo (27 nombres propios de CLI sobre
// un tope de 20) sin que nadie se enterase, hasta el 2026-10-06. Un comprobador
// que no se lanza no protege, y uno en rojo permanente ya está muerto.
//
// Hace lo mismo que la receta, de una vez para todos: compila a CommonJS en una
// carpeta temporal, corre cada uno con `node` desde la raíz del repo (los que
// leen `src/App.css` lo buscan ahí) y con `NODE_PATH` apuntando a
// `node_modules` (los que montan React en jsdom lo necesitan), y al final dice
// cuáles pasan. Los avisos de tipos de `tsc` se callan a propósito: sin
// `@types/node` en el repo salen docenas que no dicen nada, y lo que decide es
// si el banco corre y acaba bien.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { availableParallelism, cpus, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const filtros = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const todos = readdirSync(join(RAIZ, "scripts"))
  .filter((f) => /-check\.tsx?$/.test(f))
  .sort();
const elegidos = filtros.length ? todos.filter((f) => filtros.some((x) => f.includes(x))) : todos;
if (!elegidos.length) {
  console.error(`Ningún banco se llama así. Los que hay:\n  ${todos.map((f) => f.replace(/-check\.tsx?$/, "")).join(", ")}`);
  process.exit(1);
}

/* Lo que un banco carga con un `require("../src/…")` de EJECUCIÓN no lo ve
   venir `tsc`, y sin nombrarlo en la orden el banco muere con «Cannot find
   module» (`comandos-check` lo hace para fingir el sistema operativo antes de
   cada carga, y su cabecera lo avisa). Se buscan aquí y se compilan también:
   así un banco suelto sale además en `<tmp>/scripts/`, que es de donde cuelga
   ese `../src`. */
const deEjecucion = new Set();
for (const f of elegidos) {
  const fuente = readFileSync(join(RAIZ, "scripts", f), "utf8");
  for (const m of fuente.matchAll(/require(?:\.resolve)?\(\s*["']\.\.\/(src\/[^"']+)["']\s*\)/g)) {
    const sinExt = join(RAIZ, m[1]);
    const real = [`${sinExt}.ts`, `${sinExt}.tsx`].find(existsSync);
    if (real) deEjecucion.add(real);
  }
}

/* Corrían uno detrás de otro: 175 s, y 127 de ellos son de `tamano-check`, que
   no gasta CPU sino esperas (300 rondas de «un frame» de 1 ms, que en Windows
   duran unos 15). Varios a la vez y con él arrancando el primero, el total es
   lo que tarda él. Ninguno escribe en un sitio compartido (mirado el 2026-12-08):
   uno nuevo que lo haga tiene que llevarse su carpeta con `mkdtemp`. */
const A_LA_VEZ = Math.max(2, Math.min(6, Math.floor((availableParallelism?.() ?? cpus().length) / 2)));
const LENTOS = ["tamano-check"];

const tmp = mkdtempSync(join(tmpdir(), "adeorq-bancos-"));
let fallos = 0;
try {
  const tsc = join(RAIZ, "node_modules", "typescript", "bin", "tsc");
  const compilado = spawnSync(
    process.execPath,
    [
      tsc,
      ...elegidos.map((f) => join("scripts", f)),
      ...deEjecucion,
      "--module", "commonjs",
      "--target", "es2022",
      "--lib", "es2022,dom",
      "--esModuleInterop",
      "--skipLibCheck",
      "--jsx", "react-jsx",
      "--outDir", tmp,
    ],
    { cwd: RAIZ, encoding: "utf8" },
  );

  /* Lo que se cuenta de cada uno, en el orden de la lista: si pasó y su texto.
     Los que ni pueden correr quedan contados aquí mismo. */
  const tareas = elegidos.map((f) => {
    const nombre = f.replace(/\.tsx?$/, "");
    /* Aquí solo se mira CÓMO SALE cada banco, así que uno que cuenta sus fallos
       y acaba sin `process.exit` ni `exitCode` está verde siempre. El 2026-10-18
       eran 25, y dos estaban rojos sin que lo viera nadie (`puertos`, `supremo`). */
    if (!/process\.exit|exitCode|throw new Error/.test(readFileSync(join(RAIZ, "scripts", f), "utf8"))) {
      return { nombre, hecho: { bien: false, texto: `FALLA ${nombre}  (no puede salir en rojo: le falta el process.exit o el exitCode del final)` } };
    }
    // Con algún import de `../src` la raíz común es el repo y sale en
    // `<tmp>/scripts/`; un banco suelto que no importa nada sale en `<tmp>/`.
    const js = [join(tmp, "scripts", `${nombre}.js`), join(tmp, `${nombre}.js`)].find(existsSync);
    if (!js) {
      const errores = (compilado.stdout || "")
        .split("\n")
        .filter((l) => l.includes(f))
        .slice(0, 8)
        .map((l) => `      ${l}`)
        .join("\n");
      return { nombre, hecho: { bien: false, texto: `FALLA ${nombre}  (no compiló)\n${errores}` } };
    }
    return { nombre, js, hecho: null };
  });

  const correr = ({ nombre, js }) =>
    new Promise((resolve) => {
      const t0 = Date.now();
      const hijo = spawn(process.execPath, [js], {
        cwd: RAIZ,
        env: { ...process.env, NODE_PATH: join(RAIZ, "node_modules") },
      });
      let salida = "";
      hijo.stdout.on("data", (d) => (salida += d));
      hijo.stderr.on("data", (d) => (salida += d));
      let porReloj = false;
      const reloj = setTimeout(() => {
        porReloj = true;
        hijo.kill();
      }, 180_000);
      let acabado = false;
      const acabar = (codigo, error) => {
        if (acabado) return;
        acabado = true;
        clearTimeout(reloj);
        const seg = ((Date.now() - t0) / 1000).toFixed(1);
        if (codigo === 0 && !error) return resolve({ bien: true, texto: `OK    ${nombre}  (${seg} s)` });
        const por = error ? error.message : porReloj ? "pasó de 180 s y se cortó" : `salió con ${codigo}`;
        const cola = salida.trim().split("\n").slice(-12).map((l) => `      ${l}`).join("\n");
        resolve({ bien: false, texto: `FALLA ${nombre}  (${por}, ${seg} s)\n${cola}` });
      };
      hijo.on("error", (e) => acabar(null, e));
      hijo.on("close", (codigo) => acabar(codigo, null));
    });

  /* De `A_LA_VEZ` en `A_LA_VEZ`, con los de `LENTOS` arrancando los primeros, y
     contados en el orden de la lista en cuanto ellos y los de delante acaban. */
  const porCorrer = tareas
    .filter((x) => !x.hecho)
    .sort((a, b) => Number(LENTOS.includes(b.nombre)) - Number(LENTOS.includes(a.nombre)));
  let contados = 0;
  const contarLosListos = () => {
    while (contados < tareas.length && tareas[contados].hecho) {
      const { bien, texto } = tareas[contados].hecho;
      if (!bien) fallos++;
      console.log(texto);
      contados++;
    }
  };
  contarLosListos();
  await Promise.all(
    Array.from({ length: Math.min(A_LA_VEZ, porCorrer.length) }, async () => {
      while (porCorrer.length) {
        const tarea = porCorrer.shift();
        tarea.hecho = await correr(tarea);
        contarLosListos();
      }
    }),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(fallos ? `\n${fallos} de ${elegidos.length} en rojo.` : `\nLos ${elegidos.length} en verde.`);
process.exit(fallos ? 1 : 0);
