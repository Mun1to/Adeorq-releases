// El hilo de luz de lo que trabaja no da saltos (2027-01-01, Munir: «de repente salta y
// no es fluido»). Grabado a 390 px con el procesador frenado, cada refresco de la lista lo
// devolvía al principio (344 px de golpe) y en cada vuelta iba de 73 a 600 px por segundo.
//   · al repintarse la lista, la luz y el punto que late siguen por donde iban, sin un
//     fotograma de destello; y la luz no asoma por el borde de enfrente;
//   · recorre el borde siempre a la misma velocidad, y solo cambia `transform`, que lo
//     mueve la gráfica aunque la página esté ocupada;
//   · va en los cuatro sitios que enseñan lo que trabaja; si nada cambia, no se repinta;
//   · con «reducir movimiento» va al doble de despacio, no se apaga.
//
//   node scripts/laboratorio/doble-movil.mjs 4390
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/movil-neon.js
//
// Devuelve { pasos, fallos }.
async (page) => {
  const B = "http://127.0.0.1:4390";
  const fallos = [];
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const pasos = {};
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });
  await page.goto(`${B}/?v=1`);
  await page.waitForSelector("#portada-term .fila.hilo");
  const luz = (en) => page.evaluate((s) => {
    const fila = document.querySelector(`${s} .hilo`);
    const a = fila?.getAnimations({ subtree: true }).find((x) => x.effect.getTiming().iterations === Infinity && x.animationName !== "late");
    return a ? { vuelta: a.effect.getTiming().duration, cambia: [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !["offset", "computedOffset", "easing", "composite"].includes(k)) } : null;
  }, en);
  pasos.portada = await luz("#portada-term");
  debe(pasos.portada, "en el inicio, lo que trabaja lleva su luz dando vueltas");
  debe(pasos.portada?.cambia.join() === "transform", `la luz solo cambia transform (${pasos.portada?.cambia})`);

  pasos.alto = await page.evaluate(() => { const f = document.querySelector("#portada-term .hilo"); return { fila: f.offsetHeight, luz: f.querySelector(".marco i").offsetHeight / 2 }; });
  debe(pasos.alto.luz < pasos.alto.fila - 1.5, `la luz no llega al borde de enfrente (${JSON.stringify(pasos.alto)})`);

  // A la misma velocidad todo el borde: el centro de la luz, en 64 momentos de la vuelta.
  pasos.velocidad = await page.evaluate(() => {
    const i = document.querySelector("#portada-term .hilo .marco i");
    const a = i?.getAnimations()[0];
    if (!a) return null;
    const T = a.effect.getTiming().duration;
    a.pause();
    const p = Array.from({ length: 65 }, (_, k) => { a.currentTime = (T * k) / 64 - (k === 64 ? 0.01 : 0); const r = i.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    const d = p.slice(1).map((q, k) => Math.hypot(q[0] - p[k][0], q[1] - p[k][1]));
    return { min: Math.round(Math.min(...d) * 10) / 10, max: Math.round(Math.max(...d) * 10) / 10 };
  });
  // Una esquina se atraviesa en línea recta entre dos momentos: se le da ese margen.
  debe(pasos.velocidad && pasos.velocidad.max / pasos.velocidad.min < 1.35, `la misma velocidad en todo el borde (${JSON.stringify(pasos.velocidad)} px por paso)`);

  // En Terminales, la lista se repinta con cada cambio: la luz y el punto siguen por donde iban.
  let ctx = 10;
  let cambia = true;
  await page.route("**/api/terminales", async (r) => { const resp = await r.fetch(); const j = await resp.json(); if (cambia) ctx++; j.terminales.find((t) => t.estado === "a_medias").contexto = ctx; return r.fulfill({ response: resp, json: j }); });
  await page.evaluate(() => ir({ vista: "terminales" }));
  await page.waitForSelector("#terminales .hilo");
  await page.evaluate(() => { window.__repintadas = 0; new MutationObserver(() => window.__repintadas++).observe(document.getElementById("terminales"), { childList: true }); });
  // Cuánto se aparta cada animación del reloj de la página, en partes de su vuelta.
  const fase = () => page.evaluate(() => [...document.querySelector("#terminales .hilo").getAnimations({ subtree: true })].filter((a) => a.effect.getTiming().iterations === Infinity).map((a) => {
    const T = a.effect.getTiming().duration;
    const x = (((a.currentTime - document.timeline.currentTime) % T) + T) % T / T;
    return Math.round(Math.min(x, 1 - x) * 1000) / 1000;
  }));
  await page.waitForTimeout(700);
  pasos.faseAntes = await fase();
  // Y fotograma a fotograma: lo que se ve del punto contra lo que toca a esa hora.
  await page.evaluate(() => {
    window.__destello = 0;
    const suave = (x) => { let [a, b] = [0, 1]; for (let i = 0; i < 24; i++) { const t = (a + b) / 2; if (3 * (1 - t) ** 2 * t * 0.42 + 3 * (1 - t) * t * t * 0.58 + t ** 3 < x) a = t; else b = t; } return 3 * (1 - a) * a * a + a ** 3; };
    const mirar = () => {
      const p = document.querySelector('#terminales .punto[data-tono="trabajando"]');
      if (!p) return;
      const f = (document.timeline.currentTime % 1600) / 1600;
      const toca = f < 0.5 ? 1 - 0.65 * suave(f * 2) : 0.35 + 0.65 * suave(f * 2 - 1);
      window.__destello = Math.max(window.__destello, Math.abs(Number(getComputedStyle(p).opacity) - toca));
      requestAnimationFrame(mirar);
    };
    requestAnimationFrame(mirar);
  });
  await page.waitForFunction(() => window.__repintadas > 0, null, { timeout: 8000 });
  await page.waitForTimeout(300);
  pasos.faseDespues = await fase();
  debe(pasos.faseDespues.length === 2 && [...pasos.faseAntes, ...pasos.faseDespues].every((x) => x < 0.02), `repintada, la luz y el punto siguen por donde iban (se apartan ${pasos.faseAntes} y ${pasos.faseDespues} de vuelta)`);
  pasos.destello = Math.round(await page.evaluate(() => window.__destello) * 100) / 100;
  debe(pasos.destello < 0.06, `el punto no da un destello al repintarse (se aparta ${pasos.destello} de lo que toca)`);
  cambia = false;
  await page.waitForTimeout(5400);
  await page.evaluate(() => { window.__repintadas = 0; });
  await page.waitForTimeout(5400);
  pasos.sinCambios = await page.evaluate(() => window.__repintadas);
  debe(pasos.sinCambios === 0, `si nada cambia no se repinta (${pasos.sinCambios})`);

  // En el cajón y en Programados también; y con «reducir movimiento», más despacio.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => ir({ vista: "programados" }));
  await page.waitForSelector("#programados .hilo");
  pasos.programados = await luz("#programados");
  debe(pasos.programados && pasos.programados.vuelta === pasos.portada?.vuelta * 2, `en Programados también, y con menos movimiento va más despacio (${pasos.programados?.vuelta} ms)`);
  await page.click("#abrir-cajon");
  await page.waitForSelector("#cajon .recientes");
  await page.waitForTimeout(500);
  await page.evaluate(() => document.querySelectorAll('#cajon .proyecto[aria-expanded="false"]').forEach((b) => b.click()));
  await page.waitForTimeout(300);
  pasos.cajon = await luz("#cajon");
  debe(pasos.cajon, "y en el cajón");
  return { pasos, fallos };
}
