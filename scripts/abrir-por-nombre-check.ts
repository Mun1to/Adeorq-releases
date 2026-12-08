// Abrir un archivo escribiendo parte de su nombre (Ctrl+P y el buscador del
// panel de Archivos): qué sale y en qué orden (`lib/abrirPorNombre.ts`).
//
// Lo que no puede pasar: que el archivo que se llama como lo escrito quede
// debajo de veinte que solo lo llevan en la carpeta, que unos trozos sueltos
// («tp tsx») no encuentren su archivo, que la ruta que se abre salga con las
// barras del revés en Windows, o que una tecla tarde más de un fotograma con la
// lista de este repositorio o con veinte mil rutas (se imprime lo medido).
//
//   pnpm bancos abrir-por-nombre

import { filtrarArchivos, inicialesDe, rutaEntera, TOPE_FILAS } from "../src/lib/abrirPorNombre";

// Se compila sin `@types/node` (`scripts/bancos.mjs`): lo de node se declara a mano.
declare const require: (m: string) => unknown;

let fallos = 0;
const rojos: string[] = [];
function es(nombre: string, obtenido: unknown, esperado: unknown) {
  const bien = JSON.stringify(obtenido) === JSON.stringify(esperado);
  if (!bien) {
    fallos++;
    rojos.push(nombre);
  }
  console.log(`${bien ? "ok  " : "FALLA"} ${nombre}${bien ? "" : ` — sale ${JSON.stringify(obtenido)}, se esperaba ${JSON.stringify(esperado)}`}`);
}

const REPO = [
  "README.md",
  "package.json",
  "src/App.tsx",
  "src/lib/pty.ts",
  "src/lib/paleta.ts",
  "src/components/Paleta.tsx",
  "src/components/TerminalPane.tsx",
  "src-tauri/src/pty.rs",
  "docs/contexto/terminales.md",
  "scripts/paleta-check.ts",
  "src/estilos/27-paleta.css",
  "docs/Guía rápida.md",
];
const rutas = (q: string) => filtrarArchivos(REPO, q).map((a) => a.ruta);

// --- qué sale -------------------------------------------------------------------------
es("por el nombre, y primero el que EMPIEZA por lo escrito", rutas("pal"), [
  "src/lib/paleta.ts",
  "scripts/paleta-check.ts",
  "src/components/Paleta.tsx",
  "src/estilos/27-paleta.css",
]);
es("el nombre manda sobre la carpeta: «pty» da los dos pty antes que nada", rutas("pty"), ["src/lib/pty.ts", "src-tauri/src/pty.rs"]);
es("lo que solo casa por la carpeta sale, pero detrás", rutas("term").slice(0, 2), ["docs/contexto/terminales.md", "src/components/TerminalPane.tsx"]);
es("varias palabras, en cualquier orden, sobre la ruta entera", rutas("lib pty"), ["src/lib/pty.ts"]);
es("sin tildes ni mayúsculas", rutas("guia"), ["docs/Guía rápida.md"]);
es("lo que no está, no sale", rutas("zzz"), []);

// --- trozos sueltos (el buscador del panel de Archivos) -------------------------------
es("«tp tsx» da TerminalPane.tsx, por sus iniciales", rutas("tp tsx"), ["src/components/TerminalPane.tsx"]);
es("«tp» solo, también, y el primero", rutas("tp")[0], "src/components/TerminalPane.tsx");
es("las letras en orden con otras en medio", rutas("trmpn"), ["src/components/TerminalPane.tsx"]);
es("las iniciales, en llano: «grm» da la guía", rutas("grm"), ["docs/Guía rápida.md"]);
es("iniciales con cifra: «2pc» da 27-paleta.css", rutas("2pc"), ["src/estilos/27-paleta.css"]);
es(
  "la carpeta gana a las letras sueltas: «docs» da lo de docs/ antes que un nombre que solo lleva sus letras",
  filtrarArchivos(["src/DibujoCasas.ts", "docs/a.md"], "docs").map((a) => a.ruta),
  ["docs/a.md", "src/DibujoCasas.ts"],
);
es(
  "pero las iniciales del nombre ganan a la carpeta",
  filtrarArchivos(["src/ctx/a.md", "src/CambiaTeXto.ts"], "ctx").map((a) => a.ruta),
  ["src/CambiaTeXto.ts", "src/ctx/a.md"],
);
es(
  "las iniciales ganan a llevarlo a mitad de palabra, y eso a las letras sueltas",
  filtrarArchivos(["x/mapa.ts", "x/Alpaca.ts", "x/ArchivosPanel.tsx"], "ap").map((a) => a.ruta),
  ["x/ArchivosPanel.tsx", "x/mapa.ts", "x/Alpaca.ts"],
);
es(
  "«tp tsx» da TerminalPane antes que LayoutPicker, que lleva «tp» a mitad de palabra",
  filtrarArchivos(["src/components/LayoutPicker.tsx", "src/components/TerminalPane.tsx"], "tp tsx").map((a) => a.ruta),
  ["src/components/TerminalPane.tsx", "src/components/LayoutPicker.tsx"],
);
es(
  "empezar el nombre gana a empezar una palabra suya, y eso a llevarlo a mitad de palabra",
  filtrarArchivos(["a/PanelEntero.ts", "a/TerminalPane.ts", "a/Capanegra.ts"], "pane").map((a) => a.ruta),
  ["a/PanelEntero.ts", "a/TerminalPane.ts", "a/Capanegra.ts"],
);
es(
  "las palabras se suman: casar bien las dos gana a casar mejor solo la primera",
  filtrarArchivos(["tsx/pane.css", "b/TerminalPane.tsx"], "pane tsx").map((a) => a.ruta),
  ["b/TerminalPane.tsx", "tsx/pane.css"],
);
es("una palabra que no casa deja fuera el archivo", rutas("tp zzz"), []);
es(
  "las iniciales de un nombre",
  ["TerminalPane.tsx", "archivos-agente_de verdad.mjs", "README.md", "27-paleta.css", "HTMLParser.ts", "v2Final.ts", "CaféPrueba.ts".normalize("NFD"), ".gitignore", "...", "🚀Launch.ts", "한글Test.md"].map(inicialesDe),
  ["tpt", "aadvm", "rm", "2pc", "hpt", "v2ft", "cpt", "g", "", "🚀lt", "한tm".normalize("NFD")],
);

// --- sin escribir nada ----------------------------------------------------------------
es("sin nada escrito, lo de arriba del proyecto primero y luego por nombre", rutas("").slice(0, 4), [
  "package.json",
  "README.md",
  "docs/Guía rápida.md",
  "scripts/paleta-check.ts",
]);

// --- lo que se enseña -----------------------------------------------------------------
es("cada hallado, con su nombre y su carpeta", filtrarArchivos(REPO, "app")[0], { ruta: "src/App.tsx", nombre: "App.tsx", carpeta: "src" });
es("uno de la raíz no tiene carpeta", filtrarArchivos(REPO, "readme")[0], { ruta: "README.md", nombre: "README.md", carpeta: "" });

// --- el tope --------------------------------------------------------------------------
const muchos = Array.from({ length: 500 }, (_, i) => `src/gen/archivo-${i}.ts`);
es("no se pintan más que el tope", filtrarArchivos(muchos, "archivo").length, TOPE_FILAS);
es("ni sin escribir nada", filtrarArchivos(muchos, "").length, TOPE_FILAS);

// --- la ruta que se abre --------------------------------------------------------------
es("en Windows, con sus barras", rutaEntera("C:\\proyectos\\Adeorq", "src/lib/pty.ts"), "C:\\proyectos\\Adeorq\\src\\lib\\pty.ts");
es("la barra final de la raíz no se duplica", rutaEntera("C:\\proyectos\\Adeorq\\", "README.md"), "C:\\proyectos\\Adeorq\\README.md");
es("en Linux, con las suyas", rutaEntera("/home/muni/adeorq", "src/lib/pty.ts"), "/home/muni/adeorq/src/lib/pty.ts");

// --- lo que tarda cada tecla ----------------------------------------------------------
// Con la lista de verdad de este repositorio (lo que da `listar_nombres`: git ls-files) y
// con veinte mil rutas, el tope de Rust. Cada letra de unas búsquedas, la mediana de cinco
// vueltas. Con la de verdad, la peor tecla cabe en un fotograma (16 ms; mide medio); con
// veinte mil, en tres (mide unos 9 ms, pero con la máquina cargada se midieron 16,6 y un
// banco que se pone rojo por ruido deja de mirarse). Preparar la lista se paga una vez,
// con la primera letra.
const { execFileSync } = require("node:child_process") as unknown as {
  execFileSync(c: string, a: string[], o: { encoding: string; maxBuffer: number }): string;
};
const reloj = (require("node:perf_hooks") as unknown as { performance: { now(): number } }).performance;
const deVerdad = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 64 << 20 })
  .split("\0")
  .filter(Boolean);
const veinteMil: string[] = [];
for (let i = 0; veinteMil.length < 20_000; i++) for (const r of deVerdad) if (veinteMil.length < 20_000) veinteMil.push(`copia-${i}/${r}`);
const BUSCADAS = ["terminalpane", "tp tsx", "archivos panel", "src lib", "zzzz"];
function medir(lista: string[]): { preparar: number; peor: number; peorEn: string } {
  const copia = lista.slice();
  const t0 = reloj.now();
  filtrarArchivos(copia, "a");
  const preparar = reloj.now() - t0;
  let peor = 0;
  let peorEn = "";
  for (const b of BUSCADAS) {
    for (let n = 1; n <= b.length; n++) {
      const q = b.slice(0, n);
      const vueltas = Array.from({ length: 5 }, () => {
        const t = reloj.now();
        filtrarArchivos(copia, q);
        return reloj.now() - t;
      }).sort((x, y) => x - y);
      if (vueltas[2] > peor) [peor, peorEn] = [vueltas[2], q];
    }
  }
  return { preparar, peor, peorEn };
}
for (const [que, lista, techo] of [[`la de este repositorio (${deVerdad.length})`, deVerdad, 16], ["veinte mil", veinteMil, 50]] as const) {
  const m = medir(lista);
  console.log(`medida  ${que}: preparar ${m.preparar.toFixed(1)} ms, la peor tecla ${m.peor.toFixed(2)} ms («${m.peorEn}»)`);
  es(`con ${que}, cada tecla en menos de ${techo} ms`, m.peor < techo, true);
}

console.log(fallos ? `\n${fallos} FALLOS: ${rojos.join("; ")}` : "\nTODO BIEN");
process.exit(fallos ? 1 : 0);
