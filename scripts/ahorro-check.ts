// El modo ahorro: a quién va lo que un agente abre sin decir con qué.
//
//     node scripts/bancos.mjs ahorro
//
// Lo que no puede fallar: por un modelo gratis no sale nada privado. Los encargos
// son inventados; uno mal clasificado que se vea en uso se añade aquí.

import { A_LA_VEZ, destinoDe, enAhorro, enLaCopia, noCabeOtra, parteDelGratis, porQueNoSale, queRecado } from "../src/lib/ahorro";

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${detalle ? ` — ${detalle}` : ""}`);
}

// Cuándo se ahorra.
ok("con Pro, sí", enAhorro("auto", ["pro"]) && enAhorro("auto", ["Claude Pro"]));
ok("con Max o Ultra, no", !enAhorro("auto", ["max"]) && !enAhorro("auto", ["ultra"]));
ok("con una Pro y una Ultra, no", !enAhorro("auto", ["pro", "ultra"]));
ok("sin saber el plan, no; y sin cuentas, tampoco", !enAhorro("auto", [""]) && !enAhorro("auto", ["pro", ""]) && !enAhorro("auto", []));
ok("Ajustes manda", enAhorro("si", ["ultra"]) && !enAhorro("no", ["pro"]));

// Qué es un recado.
const SI: Array<[string, string]> = [
  ["buscar", "Busca en qué archivo se calcula el descuento y dímelo."],
  ["buscar", "¿Dónde está la función que redondea los precios?"],
  ["traducir", "Traduce textos/es.json al inglés sin cambiar los nombres de los campos."],
  ["ordenar", "Ordena notas.md por fecha y quita las repetidas."],
  ["cambiar de nombre", "Renombra la función total a sumaTotal en todo el proyecto."],
  ["escribir pruebas", "Escribe las pruebas de src/carrito.js con node:test."],
  ["un arreglo pequeño", "Un arreglo pequeño: el horario sale cerrado a la una. Corrígelo y añade su prueba."],
];
for (const [cual, brief] of SI) ok(`recado · ${cual}`, queRecado({ brief }) === cual, String(queRecado({ brief })));
const NO: Array<[string, string]> = [
  ["revisar", "Revisa el diff entero buscando cómo se cuela un pedido sin pagar."],
  ["diseñar", "Diseña la portada y ordena las secciones."],
  ["investigar", "Investiga dónde está el cuello de botella y propón un plan."],
  ["ejecutar algo grande", "Junta las tres ramas y publica la versión."],
  ["a ciegas", "Haz lo que pone en el encargo."],
  ["largo", `Traduce esto. ${"Y luego el siguiente apartado, con todos sus detalles. ".repeat(40)}`],
];
for (const [que, brief] of NO) ok(`no es un recado · ${que}`, queRecado({ brief }) === undefined, String(queRecado({ brief })));

// Lo que no sale. Las claves, a trozos: enteras las para el revisor de secretos.
const FUERA: Array<[string, string]> = [
  ["un correo", "Traduce el aviso y mándalo a ana@ejemplo.com"],
  ["una clave", `Busca dónde se usa ${"sk"}-${"inventada0123456789"}`],
  ["un código largo", `Busca ${"0123456789abcdef".repeat(2)}`],
  ["un teléfono", "Ordena la lista: 600 000 000, bar de la esquina"],
  ["una ruta", "Traduce C:\\trabajo\\otro\\textos.md"],
  ["una ruta con barras normales", "Traduce C:/trabajo/otro/textos.md"],
  ["una ruta de red", "Ordena \\\\servidor\\notas.txt"],
  ["la carpeta personal", "Ordena ~/notas.txt"],
  ["el buzón", "Ordena BUZON.md por fecha"],
  ["las claves del proyecto", "Busca quién lee el .env"],
  ["un cliente", "Traduce el correo del cliente"],
  ["una contraseña", "Busca dónde se guarda la contraseña"],
  ["«claves», aunque sean las de un JSON: ante la duda, no", "Traduce es.json con las mismas claves"],
];
for (const [que, t] of FUERA) ok(`no sale · ${que}`, !!porQueNoSale(t), porQueNoSale(t) ?? "SALE");
for (const [, brief] of SI) ok(`sale · ${brief.slice(0, 30)}…`, porQueNoSale(brief) === undefined, porQueNoSale(brief) ?? "");

// Las rutas del proyecto se quitan; las de fuera siguen, y por eso no sale.
const P = "C:\\trabajo\\tienda";
ok("la ruta del proyecto pasa a la copia", enLaCopia("Traduce C:\\trabajo\\tienda\\textos\\es.json y c:/trabajo/tienda/en.json", P) === "Traduce ./textos\\es.json y ./en.json", enLaCopia("Traduce C:\\trabajo\\tienda\\textos\\es.json y c:/trabajo/tienda/en.json", P));
ok("una carpeta hermana no es el proyecto", !!porQueNoSale(enLaCopia("Traduce C:\\trabajo\\tienda-privada\\a.md", P)), enLaCopia("Traduce C:\\trabajo\\tienda-privada\\a.md", P));

// A quién va. (Que OpenCode nazca cerrado se prueba en Rust: `cargo test gratis`.)
ok("lo que no es un recado, a Sonnet", destinoDe(undefined).modelo === "sonnet");
const h = destinoDe("traducir", "el proyecto no es público");
ok("un recado que no puede salir, a Haiku, y dice por qué", h.modelo === "haiku" && h.porque.includes("el proyecto no es público"), h.porque);
const g = parteDelGratis("Porque sí", { dir: "C:\\datos\\copia", repo: "ana/tienda", modelo: "Hy4.1 flash" });
ok("el gratis dice cuál es y dónde queda su cambio", ["Porque sí", "Hy4.1 flash", "ana/tienda", 'git -C "C:\\datos\\copia" diff'].every((x) => g.includes(x)), g);

// Cuántas a la vez.
ok("caben hasta el tope, y ni una más", !noCabeOtra(A_LA_VEZ - 1, A_LA_VEZ) && !!noCabeOtra(A_LA_VEZ, A_LA_VEZ)?.includes("close_pane"));
ok("sin modo ahorro no hay tope", noCabeOtra(9, undefined) === undefined);

console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
process.exit(fallos ? 1 : 0);
