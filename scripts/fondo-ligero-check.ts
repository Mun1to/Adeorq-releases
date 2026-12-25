// Que detrás del cristal vaya la copia ligera del vídeo de fondo, y no el original.
// Es la barrera del 2026-12-22 («siempre se traba»). La medida de la copia se prueba en
// `src-tauri/src/fondo_ligero.rs`; lo que cuesta de verdad, con la app abierta, en
// `scripts/laboratorio/fondo-fluido.mjs`.
//
//   npx tsc scripts/fondo-ligero-check.ts --module commonjs --target es2022 \
//     --lib es2022,dom --jsx react-jsx --esModuleInterop --skipLibCheck --outDir <tmp>
//   node <tmp>/scripts/fondo-ligero-check.js

import { readFileSync } from "node:fs";

let mal = 0;
const comprobar = (que: string, bien: boolean) => {
  if (!bien) mal++;
  console.log(`${bien ? "  ok " : "FALLO"} ${que}`);
};
const leer = (f: string) => readFileSync(f, "utf8");

for (const f of ["src/components/Fondo.tsx", "src/components/EncuadreFondo.tsx"]) {
  const s = leer(f);
  comprobar(`${f} pide la copia ligera`, /useFondoLigero\(path, sello\)/.test(s));
  comprobar(`${f} no monta el original a pelo`, !/comoFuente\(path,/.test(s));
}
// Hacer la copia en la página congelaba la app: cada imagen pasa por el hilo que la dibuja.
comprobar("la copia no se hace en la página", !/mediabunny|VideoEncoder|VideoDecoder/.test(leer("src/lib/fondoLigero.ts")));
const manage = leer("src-tauri/src/manage.rs");
for (const orden of ["set_fondo", "clear_fondo"]) {
  const cuerpo = manage.slice(manage.indexOf(`pub fn ${orden}(`)).split("\n}")[0];
  const olvida = cuerpo.indexOf("fondo_ligero::olvidar()");
  // Antes de borrar: con la copia a medias, Windows tiene el original abierto y no deja.
  comprobar(`${orden} suelta la copia antes de tocar el original`, olvida > 0 && olvida < cuerpo.indexOf("remove_file"));
}

if (mal) {
  console.error(`\n${mal} mal`);
  process.exit(1);
}
console.log("\nTodo bien");
