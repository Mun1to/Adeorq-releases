// Los precios de la API de Claude, para pesar tokens de distinto tipo entre sí.
//
// Las unidades de la cuota de un plan no se publican: el precio de la API es la
// aproximación que hay del peso relativo de cada token. Vale el REPARTO, no el
// dólar. Los usan `cuota-por-terminal.mjs` y `cuota/historia.mjs`.
//
// Leídos el 2026-12-23 en platform.claude.com/docs/en/about-claude/pricing.
// Hasta ese día aquí faltaban los modelos 5.6, que caían en el precio de su
// familia (Opus a 5/25/0,50 en vez de 4/20/0,20), y la caché leída de Sonnet 5.5
// estaba al doble de lo que cuesta.

/** USD por millón de tokens: [entrada, salida, caché leída]. */
export const PRECIOS = {
  "claude-fable-5-2": [8, 40, 0.2],
  "claude-fable-5-1": [10, 50, 0.25],
  "claude-fable-5": [10, 50, 1],
  "claude-opus-5-6": [4, 20, 0.2],
  "claude-opus-5-5": [4, 20, 0.2],
  "claude-opus-5": [5, 25, 0.5],
  "claude-sonnet-5-6": [2, 10, 0.1],
  "claude-sonnet-5-5": [2, 10, 0.1],
  "claude-sonnet-5": [2, 10, 0.2],
  "claude-haiku-5-5": [0.1, 0.5, 0.01],
};
/** Uno que no está en la lista se pesa como el último de su familia. */
export const POR_FAMILIA = { fable: [8, 40, 0.2], opus: [4, 20, 0.2], sonnet: [2, 10, 0.1], haiku: [0.1, 0.5, 0.01], otro: [4, 20, 0.2] };

export const familiaDe = (modelo = "") => (/fable/.test(modelo) ? "fable" : /opus/.test(modelo) ? "opus" : /sonnet/.test(modelo) ? "sonnet" : /haiku/.test(modelo) ? "haiku" : "otro");
export const preciosDe = (modelo) => PRECIOS[modelo] || POR_FAMILIA[familiaDe(modelo)];

/** Lo que cuesta una respuesta (o varias con la misma forma), en USD de API,
    desglosado por tipo de token. `u.cw` es toda la caché escrita y `u.cw1h` la
    parte que dura una hora: esa vale 2 veces la entrada, y la de 5 minutos, 1,25. */
export function costeDe(modelo, u, rapido = false) {
  const [pIn, pOut, pCr] = preciosDe(modelo);
  const cw1h = u.cw1h ?? 0;
  const cw5m = Math.max(0, u.cw - cw1h);
  // Haiku 5.5 cuesta cinco veces más con más de 100.000 tokens de entrada.
  const largo = familiaDe(modelo) === "haiku" && (u.in + u.cw + u.cr) / (u.msgs || 1) > 100_000 ? 5 : 1;
  const f = (rapido ? 2 : 1) * largo;
  const usdIn = (u.in * pIn * f) / 1e6;
  const usdCw = ((cw5m * 1.25 + cw1h * 2) * pIn * f) / 1e6;
  const usdCr = (u.cr * pCr * f) / 1e6;
  const usdOut = (u.out * pOut * f) / 1e6;
  return { usdIn, usdCw, usdCr, usdOut, usd: usdIn + usdCw + usdCr + usdOut };
}
