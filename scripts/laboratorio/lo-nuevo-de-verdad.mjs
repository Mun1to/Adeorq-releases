// Lo nuevo de la versión que corre, en la app compilada: el bocadillo y su recorrido entero.
//
// `pnpm bancos novedades` revisa los textos y que cada parada diga dónde está; aquí se ve que
// el recorrido llega. En la 0.9.286, antes de salir, una de las dos paradas se saltaba sola y
// el foco de la otra se quedaba sobre la fila de al lado, con todo en verde.
//
// En los dos idiomas: que lo ofrezca, que no se salte ninguna parada, que el foco caiga
// encima de lo que señala y que el globo quepa entero en la ventana.
//
//   cargo build --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
//   node scripts/laboratorio/lo-nuevo-de-verdad.mjs [exe] [carpeta de fotos]
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EXE, abrirAislada, dormir, hasta } from "./aislada.mjs";

const exe = process.argv[2] ?? EXE;
const FOTOS = process.argv[3] ? resolve(process.argv[3]) : null;
if (FOTOS) mkdirSync(FOTOS, { recursive: true });
const novedades = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../src/novedades.json"), "utf8"));
let fallos = 0;
const comprobar = (bien, que, detalle = "") => {
  console.log(`${bien ? "OK   " : "FALLA"} ${que}${!bien && detalle ? `\n      ${detalle}` : ""}`);
  if (!bien) fallos++;
};

const a = await abrirAislada({ nombre: "lo-nuevo", puertoMcp: 43_000 + (process.pid % 900), depurar: 9500 + (process.pid % 100), exe, fotos: FOTOS ?? undefined, aparte: true });
const { v } = a;
const foto = (f) => FOTOS && a.foto(null, f);
/** El globo de ahora y cuánto se aparta el foco de lo que señala la parada, en píxeles. */
const parada = (p) => v.js(`(() => {
  const g = document.querySelector(".tour-globo:not([data-buscando])");
  if (!g) return null;
  const r = g.getBoundingClientRect();
  const e = ${JSON.stringify(p.donde ?? [])}.map((s) => document.querySelector(s)).find(Boolean)?.getBoundingClientRect();
  const foco = document.querySelector(".tour-borde[data-principal]")?.getBoundingClientRect();
  return {
    titulo: g.querySelector("h3")?.textContent.trim(),
    cuenta: g.querySelector(".tour-cuenta")?.textContent.trim(),
    dentro: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
    aparte: e && foco ? Math.round(Math.max(Math.abs(foco.top + 6 - e.top), Math.abs(foco.left + 6 - e.left))) : null,
  };
})()`);

try {
  await v.enviar("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
  const version = await v.js(`window.__TAURI_INTERNALS__.invoke("plugin:app|version")`);
  const paradas = novedades[version] ?? [];
  console.log(`la ${version} trae ${paradas.length}`);
  if (!paradas.length) throw new Error("no hay nada que recorrer en esta versión");
  for (const lang of ["es", "en"]) {
    await v.js(`localStorage.setItem("adeorq-lang", "${lang}"); localStorage.setItem("adeorq-novedades-vista", ${JSON.stringify(version.replace(/\d+$/, (n) => String(n - 1)))}); 1`);
    await v.enviar("Page.reload");
    await dormir(2500);
    comprobar(await hasta(() => v.js(`!!document.querySelector(".novedades-aviso")`), 15_000), `${lang}: al abrirla ofrece lo nuevo`);
    await dormir(600);
    await foto(`${lang}-bocadillo.png`);
    await v.js(`document.querySelector(".novedades-aviso .np-btn").click(), 1`);
    for (const [i, p] of paradas.entries()) {
      // Más de lo que se espera a una parada que no aparece: para entonces ya se la habría saltado.
      await dormir(2200);
      const g = await hasta(() => parada(p), 10_000);
      comprobar(g?.titulo === p[lang].titulo && g.cuenta.endsWith(`${i + 1} / ${paradas.length}`), `${lang}: parada ${i + 1} de ${paradas.length}, «${p[lang].titulo}»`, JSON.stringify(g));
      if (p.donde) comprobar(g?.aparte !== null && g?.aparte <= 2, `${lang}: y el foco cae encima`, JSON.stringify(g));
      comprobar(!!g?.dentro, `${lang}: con el globo entero en la ventana`);
      await foto(`${lang}-parada-${i + 1}.png`);
      await v.js(`[...document.querySelectorAll(".tour-nav .np-btn")].at(-1)?.click(), 1`);
    }
    await dormir(500);
    comprobar(!(await v.js(`!!document.querySelector(".tour")`)), `${lang}: y se cierra`);
  }
} catch (e) {
  comprobar(false, "el laboratorio se cayó", e?.stack ?? e);
} finally {
  await a.cerrar();
}
console.log(fallos ? `\n${fallos} FALLOS` : "\nTodo bien.");
process.exit(fallos ? 1 : 0);
