// Lo gastado con Claude entre dos horas, también en las conversaciones que ya no
// están en disco.
//
// `cuota-por-terminal.mjs` leía solo `~/.claude/projects`, y una terminal cerrada
// se lleva su conversación a la papelera: el 20-dic-2026 enseñaba 12 de 137.
// Adeorq sí las recuerda, sumadas por hora, en `<datos>\uso-historia-2.json`
// (`src-tauri/src/uso_historia.rs`). De ahí sale este reparto. Lo que ese archivo
// no guarda (qué despertó cada turno, cuándo caducó la caché) sigue saliendo de
// los transcripts que queden.
//
// Aquí solo se suma: quien lo lanza lee los archivos y lo pinta.

import { costeDe, familiaDe, preciosDe } from "./precios.mjs";

const vacia = () => ({ msgs: 0, in: 0, cw: 0, cw1h: 0, cr: 0, out: 0, usd: 0, usdIn: 0, usdCw: 0, usdCr: 0, usdOut: 0 });
function sumar(a, b) {
  for (const k of Object.keys(a)) a[k] += b[k] ?? 0;
  return a;
}

/** De la ruta de un transcript: su conversación, si es de un subagente y su carpeta de proyecto. */
export function deRuta(ruta) {
  const t = ruta.replace(/^\\\\\?\\/, "").split(/[\\/]/);
  const p = t.lastIndexOf("projects");
  const resto = t.slice(p + 1);
  if (p < 0 || resto.length < 2) return null;
  return { carpeta: resto[0], id: resto[1].replace(/\.jsonl$/, ""), sub: resto.length > 2 };
}

/** Las conversaciones con gasto entre dos horas UTC (`AAAA-MM-DDTHH`, la última
    sin entrar), de la que más gastó a la que menos. */
export function conversacionesDe(historia, desde, hasta) {
  const convs = new Map();
  for (const [ruta, leido] of Object.entries(historia)) {
    const de = deRuta(ruta);
    if (!de) continue;
    for (const c of leido.cubos ?? []) {
      if (c.cli !== "claude" || c.hora < desde || c.hora >= hasta || !c.respuestas) continue;
      let v = convs.get(de.id);
      if (!v) convs.set(de.id, (v = { id: de.id, carpeta: de.carpeta, titulo: "", total: vacia(), hilo: vacia(), subagentes: vacia(), trozos: [], horas: new Set() }));
      // El hilo escribe su caché a una hora y los subagentes a cinco minutos
      // (medido el 2026-12-23 en los transcripts en disco: 34,8M y 0 frente a 0 y 26,2M).
      const u = { msgs: c.respuestas, in: c.entrada, cw: c.cacheEscrita, cw1h: de.sub ? 0 : c.cacheEscrita, cr: c.cacheLeida, out: c.salida };
      const r = { ...u, ...costeDe(c.modelo, u) };
      sumar(v.total, r);
      sumar(de.sub ? v.subagentes : v.hilo, r);
      v.trozos.push({ hora: c.hora, modelo: c.modelo, sub: de.sub, ...r });
      v.horas.add(c.hora);
    }
    const v = convs.get(de.id);
    if (v && !de.sub) v.titulo = leido.titulo || leido.titulo_ia || v.titulo;
  }
  return [...convs.values()].sort((a, b) => b.total.usd - a.total.usd);
}

/** El total de unas conversaciones y su reparto por modelo, por día y por hilo o subagentes. */
export function repartoDe(convs, diaDe = (hora) => hora.slice(0, 10)) {
  const r = { total: vacia(), porModelo: {}, porDia: {}, hilo: vacia(), subagentes: vacia() };
  for (const c of convs) {
    sumar(r.total, c.total);
    sumar(r.hilo, c.hilo);
    sumar(r.subagentes, c.subagentes);
    for (const t of c.trozos) {
      sumar((r.porModelo[familiaDe(t.modelo)] ??= vacia()), t);
      sumar((r.porDia[diaDe(t.hora)] ??= vacia()), t);
    }
  }
  return r;
}

const ctxMedio = (t) => (t.in + t.cw + t.cr) / t.msgs;

/** Lo que se habría ahorrado, en USD, con cada cambio. Son estimaciones con los
    mismos tokens: un modelo más barato puede necesitar más vueltas, y compactar
    cuesta su resumen. `madre` es la conversación que orquesta. */
export function ahorros(convs, { madre = "", base = 30_000, topes = [200_000, 300_000] } = {}) {
  const terminales = convs.filter((c) => c.id !== madre);
  const enSonnet = (t) => (familiaDe(t.modelo) === "opus" ? t.usd - costeDe("claude-sonnet-5-6", t).usd : 0);
  const suma = (lista, f) => lista.reduce((n, c) => n + c.trozos.reduce((m, t) => m + f(t, c), 0), 0);
  return {
    /** La mitad de lo que hacen las terminales que no orquestan, hilo y subagentes, con Sonnet. */
    mitadConSonnet: suma(terminales, enSonnet) / 2,
    /** Solo los subagentes que hoy van en Opus, todos con Sonnet. */
    subagentesConSonnet: suma(convs, (t) => (t.sub ? enSonnet(t) : 0)),
    /** Nacer con `base` tokens menos: es lo que se deja de releer en cada respuesta del hilo. */
    menosBase: suma(convs, (t) => (t.sub ? 0 : (base * t.msgs * preciosDe(t.modelo)[2]) / 1e6)),
    /** Compactar el hilo al llegar a T: lo releído por encima, por la media de cada hora. */
    compactar: Object.fromEntries(topes.map((T) => [T, suma(convs, (t) => (t.sub ? 0 : (Math.max(0, ctxMedio(t) - T) * t.msgs * preciosDe(t.modelo)[2]) / 1e6))])),
  };
}
