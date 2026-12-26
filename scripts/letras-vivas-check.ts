// Que las letras de las terminales vuelvan solas si la gráfica las pierde.
//
// `lib/letrasVivas.ts`. Munir, 2026-12-25: el proceso de gráficos de su ventana se cayó y sus
// 13 terminales se quedaron sin letras. El fallo en un navegador de verdad se ve en
// `scripts/laboratorio/letras-que-vuelven.mjs`; esto fija las decisiones, con un xterm de
// mentira que se porta como el de verdad en lo que importa: las terminales comparten lienzo, y
// una que estrena pintor se engancha al lienzo que aún tenga otra.
//
//   pnpm bancos letras-vivas

import { crearVigia, GOLPE, INTENTOS, JUNTAR, RATO_FUERA, REINTENTO, SALTO, type Letras } from "../src/lib/letrasVivas";

let fallos = 0;
function ok(nombre: string, cond: boolean, detalle = "") {
  if (!cond) fallos++;
  console.log(`${cond ? "ok  " : "FALLA"} ${nombre}${detalle ? ` (${detalle})` : ""}`);
}

interface Lienzo {
  estado: "bien" | "vacio" | "perdido";
  duenas: Set<number>;
}

/** Un mundo con su reloj a mano y `n` terminales que comparten lienzo. */
function mundo(n: number) {
  let ahora = 1_000_000;
  let citas: Array<{ a: number; fn: () => void }> = [];
  const notas: string[] = [];
  const v = crearVigia({
    ahora: () => ahora,
    luego: (fn, ms) => void citas.push({ a: ahora + ms, fn }),
    anotar: (q) => void notas.push(q),
  });
  let actual: Lienzo = { estado: "bien", duenas: new Set() };
  const cuenta = { limpiar: 0, repintar: 0, soltar: 0, poner: 0, estado: 0 };
  /** Lo que se ve en cada terminal: si su último dibujo salió con letras. */
  const seVe: boolean[] = [];
  const suyos: Array<Lienzo | undefined> = [];
  const soltarlas: Array<() => void> = [];
  for (let i = 0; i < n; i++) {
    suyos[i] = actual;
    actual.duenas.add(i);
    seVe[i] = true;
    const pinta = () => (seVe[i] = !suyos[i] || suyos[i]!.estado === "bien");
    const l: Letras = {
      dibujo: () => suyos[i],
      estado: () => (cuenta.estado++, suyos[i]?.estado ?? "bien"),
      limpiar: () => {
        cuenta.limpiar++;
        // Dibujar en un lienzo perdido no deja nada, y xterm lo da por hecho.
        if (suyos[i]!.estado === "vacio") suyos[i]!.estado = "bien";
        pinta();
      },
      repintar: () => (cuenta.repintar++, pinta()),
      soltar: () => {
        cuenta.soltar++;
        suyos[i]?.duenas.delete(i);
        suyos[i] = undefined;
        pinta();
      },
      poner: () => {
        cuenta.poner++;
        if (!actual.duenas.size) actual = { estado: "bien", duenas: new Set() };
        suyos[i] = actual;
        actual.duenas.add(i);
        pinta();
      },
    };
    soltarlas.push(v.cuidar(l));
  }
  const pasar = (ms: number) => {
    const fin = ahora + ms;
    for (;;) {
      const toca = citas.filter((c) => c.a <= fin).sort((x, y) => x.a - y.a)[0];
      if (!toca) break;
      citas = citas.filter((c) => c !== toca);
      ahora = toca.a;
      toca.fn();
    }
    ahora = fin;
  };
  return {
    v, notas, cuenta, seVe, soltarlas, pasar,
    lienzo: () => actual,
    /** La gráfica se cae: el lienzo queda como se diga y las terminales, en blanco. */
    caer(como: "vacio" | "perdido") {
      actual.estado = como;
      seVe.fill(false);
    },
    todas: () => seVe.every(Boolean),
  };
}

// --- la caída que vio Munir -------------------------------------------------------------
{
  const m = mundo(13);
  m.caer("vacio");
  for (let i = 0; i < 13; i++) {
    m.v.trasCaida();
    m.pasar(20);
  }
  ok("mientras siguen llegando avisos, no se toca nada", m.cuenta.limpiar === 0);
  m.pasar(JUNTAR);
  ok("13 terminales sin letras: vuelven todas, solas", m.todas());
  ok("trece avisos, un solo arreglo", m.cuenta.limpiar === 1 && m.cuenta.repintar === 12, JSON.stringify(m.cuenta));
  ok("queda escrito en el rastro, una vez", m.notas.length === 1 && m.notas[0].includes("13 terminales"), m.notas.join(" | "));
}
{
  const m = mundo(3);
  m.caer("perdido");
  m.v.trasCaida();
  m.pasar(JUNTAR + REINTENTO * 3);
  ok("con el lienzo aún perdido no se dibuja en él (xterm guardaría letras en blanco)", m.cuenta.limpiar === 0);
  m.lienzo().estado = "vacio";
  m.pasar(REINTENTO);
  ok("en cuanto vuelve, vuelven", m.todas());
}
{
  const m = mundo(3);
  m.caer("perdido");
  m.v.trasCaida();
  m.pasar(JUNTAR + REINTENTO * INTENTOS);
  ok("si el lienzo no vuelve nunca, pintores nuevos", m.todas() && m.cuenta.poner === 3, JSON.stringify(m.cuenta));
}

// --- volver a la ventana ------------------------------------------------------------------
{
  const m = mundo(13);
  m.v.alVolver();
  ok("con todo bien, volver el foco no repinta nada", m.cuenta.limpiar + m.cuenta.repintar === 0);
  ok("y mira UN lienzo, no trece", m.cuenta.estado === 1, `${m.cuenta.estado}`);
  m.caer("vacio");
  m.v.alVolver();
  ok("si faltan sin que avise nadie, vuelven con el foco", m.todas());
}
{
  const m = mundo(2);
  m.caer("vacio");
  m.pasar(RATO_FUERA - 1);
  m.v.gesto();
  ok("el ratón de siempre no mira nada", m.cuenta.estado === 0 && !m.todas());
  m.pasar(RATO_FUERA);
  m.v.gesto();
  ok("el primer gesto tras un minuto quieta, sí", m.todas());
}

// --- la suspensión ----------------------------------------------------------------------
{
  const m = mundo(2);
  for (let i = 0; i < 10; i++) {
    m.pasar(i % 2 ? GOLPE : 60_000);
    m.v.golpe();
  }
  m.pasar(JUNTAR);
  ok("un reloj que va de minuto en minuto (ventana tapada) no es dormir", m.cuenta.limpiar === 0);
  m.pasar(SALTO);
  m.v.golpe();
  m.pasar(JUNTAR);
  ok("tras dormir se rehacen aunque parezcan bien", m.cuenta.limpiar === 1 && m.cuenta.repintar === 1);
}

// --- a mano, y las que se cierran -----------------------------------------------------------
{
  const m = mundo(4);
  m.caer("perdido");
  const viejo = m.lienzo();
  ok("a mano dice cuántas", m.v.aMano() === 4);
  ok("a mano vuelven aunque el lienzo no tenga arreglo: ninguna sigue en él", m.todas() && viejo.duenas.size === 0);
}
{
  const m = mundo(2);
  m.soltarlas.forEach((f) => f());
  m.v.trasCaida();
  m.pasar(JUNTAR);
  m.v.alVolver();
  ok("una terminal cerrada no se toca", m.cuenta.limpiar + m.cuenta.repintar + m.cuenta.estado === 0 && !m.notas.length);
}

console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
process.exit(fallos ? 1 : 0);
