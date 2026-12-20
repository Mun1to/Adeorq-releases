// La línea que Adeorq teclea en una terminal cuando contestas tarde a lo que le
// paró el escudo (`escudoContestado.ts`). El gancho la reconoce entera
// (`ESCUDO_CONTESTADO`, en `escudo/origen.mjs`): cambiarla aquí es cambiarla
// allí, y `escudo/pruebas/huecos.mjs` lo vigila. Sin imports, para que esa
// prueba la lea con node a secas.

/** `pedido`: cuándo lo pidió la terminal, que es como sabe de cuál se habla. */
export function lineaDelEscudo(si: boolean, pedido: number): string {
  const d = new Date(pedido);
  const hora = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `[adeorq] El escudo: ya han contestado a lo que te paró a las ${hora}, y es que ${si ? "sí. Lanza otra vez la misma orden, sin cambiarla." : "no. No lo repitas: sigue con lo demás."}`;
}
