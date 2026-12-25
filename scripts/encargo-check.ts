// Con qué modelo nace una terminal de Claude que abre un agente sin decirlo.
//
//     node scripts/bancos.mjs encargo
//
// La regla: ejecutar, Sonnet; pensar, diseñar o revisar, Opus; y sin saberlo, Opus.
// Los encargos son como los de verdad (los 887 que se abrieron hasta el 23-dic-2026),
// con los nombres cambiados. Uno mal clasificado que se vea en uso se añade aquí.

import { leerEncargo, modeloDelEncargo, type EncargoLeido } from "../src/lib/encargo";
import { reglasDe } from "../src/lib/reglasRouter";
import type { Mundo } from "../src/lib/router";
import { mainAccount } from "../src/lib/pty";

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${detalle ? ` — ${detalle}` : ""}`);
}

const mundo: Mundo = { cuentas: [] };
const COLETILLA =
  " Trabaja solo en tu copia. No publiques nada: ni push ni despliegues. No diseñes nada nuevo. Al acabar, deja la entrega en BUZON.md y, cuando termines, llama a entregar.";

const EJECUTAR: Array<[string, EncargoLeido]> = [
  ["juntar ramas", { nombre: "Web: juntar la noche", brief: "Varias terminales han dejado trabajo en ramas sueltas. Lo juntas en una sola rama, por el orden de la lista." }],
  ["aplicar textos", { nombre: "Correos, aplicar los textos", brief: "Aplica los textos de la tabla a las siete plantillas." }],
  ["publicar versión", { nombre: "Publicar la versión del móvil", brief: "Fusiona la rama y publica la 1.4 con el guion de siempre." }],
  ["traducir", { nombre: "Guía en inglés", brief: "Traduce las cuatro páginas que faltan." }],
  ["medir", { nombre: "Memoria en reposo (#27)", brief: "Mide la memoria con la ventana cerrada y con ella abierta, y apunta la tabla." }],
  ["terminar lo de otra", { nombre: "Trae tus datos, terminar", brief: "La sesión anterior se cortó al reiniciar: sigues donde lo dejó. Quedan los puntos 4 y 5." }],
  ["limpiar", { nombre: "Limpiar el disco", brief: "Borra las carpetas de la lista, comprobando antes que nadie las usa." }],
  ["lo dice el archivo", { nombre: "E29", brief: "Haz el encargo E29 entero: está en C:\\x\\BUZON.md.", archivo: "# Ocho arreglos pequeños\n\nArregla cada uno, comprueba que pasa y añade su prueba." }],
];
const PENSAR: Array<[string, EncargoLeido]> = [
  ["diseñar", { nombre: "Portada: más clara", brief: "Mejora la sección y deja tres versiones para que elija mirándolas." }],
  ["revisar", { nombre: "Segundo revisor de la rama de cobros", brief: "Revisa el diff entero buscando cómo se puede colar un pedido sin pagar." }],
  ["investigar", { nombre: "¿Qué hacen los demás?", brief: "Investiga cómo resuelven esto tres programas parecidos y propón qué copiamos." }],
  ["causa desconocida", { nombre: "Se cierra solo", brief: "Busca la causa raíz: no se reproduce siempre. No arregles nada todavía." }],
  ["seguridad", { nombre: "Permisos de la tabla de pedidos", brief: "Mira la seguridad de las políticas y di qué falla." }],
  ["lo dice el archivo", { nombre: "Móntalo tú", brief: "Haz la fase 1 de C:\\x\\montalo.md.", archivo: "# Un prototipo para el móvil\n\nDecide cómo se ve y diseña la pantalla." }],
  ["mitad y mitad", { nombre: "Tienda", brief: "Diseña la página de la tienda y publica el borrador en tu copia." }],
];
for (const [que, e] of EJECUTAR) {
  const r = modeloDelEncargo({ ...e, brief: e.brief + COLETILLA }, mundo);
  ok(`ejecutar · ${que}: Sonnet`, r.modelo === "sonnet", `${r.modelo} · ${r.porque}`);
}
for (const [que, e] of PENSAR) {
  const r = modeloDelEncargo({ ...e, brief: e.brief + COLETILLA }, mundo);
  ok(`pensar · ${que}: Opus`, r.modelo === "opus", `${r.modelo} · ${r.porque}`);
}

// Lo que se prohíbe no dice de qué va, ni las rutas ni las órdenes que se citan.
const soloLimites = leerEncargo({ brief: "Hola." + COLETILLA + " Mira C:\\proyectos\\revisar\\publicar.md y `node medir.mjs`." });
ok("solo límites, rutas y órdenes: no hay ninguna pista", soloLimites.aCiegas, soloLimites.pistas.join(", "));
const ciego = modeloDelEncargo({ brief: "Tu encargo está en BUZON.md." }, mundo);
ok("a ciegas no se abarata, y lo dice", ciego.modelo === "opus" && /a ciegas no se abarata/.test(ciego.porque), ciego.porque);
ok("un encargo vacío tampoco revienta", modeloDelEncargo({ brief: "" }, mundo).modelo === "opus");

// La respuesta: cuál, por qué palabras y cómo llevarle la contraria.
const dicho = modeloDelEncargo({ nombre: "Juntar y publicar", brief: "Junta las tres ramas." }, mundo).porque;
ok("dice el modelo, las palabras y qué hacer si no cuadra", /^Nace con Sonnet/.test(dicho) && dicho.includes("«juntar»") && dicho.includes("`model`"), dicho);

// Las notas «router:» y el cerebro por defecto mandan como en el resto del router.
const reglas = reglasDe("router: radar -> opus xhigh\nrouter: recibos -> fable\nrouter: facturas -> haiku", "nota");
const conNota = modeloDelEncargo({ nombre: "Radar", brief: "Junta las ramas del radar." }, { ...mundo, reglas });
ok("una nota manda sobre el encargo, con su esfuerzo", conNota.modelo === "opus" && conNota.esfuerzo === "xhigh" && /nota de la memoria/.test(conNota.porque), conNota.porque);
ok("ni con una nota nace en Fable: lo abre una persona", modeloDelEncargo({ brief: "Aplica los recibos." }, { ...mundo, reglas }).modelo === "opus");
ok("Haiku, solo si lo dice una nota o Ajustes", modeloDelEncargo({ brief: "Aplica las facturas." }, { ...mundo, reglas }).modelo === "haiku" && modeloDelEncargo({ brief: "Traduce esto." }, mundo, "haiku").modelo === "haiku");
ok("un cerebro barato por defecto no abarata lo de pensar", modeloDelEncargo({ brief: "Revisa la seguridad." }, mundo, "sonnet").modelo === "opus");

// Con la semana en las últimas el router bajaría un encargo entero a Haiku: aquí no.
const justa: Mundo = { ahora: 0, cuentas: [{ cuenta: mainAccount("claude"), instalado: true, conectada: true, gastado: 95, renueva: 3 * 86_400_000 }] };
ok("con la semana agotada, ejecutar sigue en Sonnet", modeloDelEncargo({ brief: "Junta las ramas." }, justa).modelo === "sonnet");

console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
process.exit(fallos ? 1 : 0);
