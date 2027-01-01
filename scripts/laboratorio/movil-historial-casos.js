// El historial del móvil en los momentos raros (2027-01-01, de la revisión de la 0.9.290):
//   · con 600 ms de red, subir deprisa no topa arriba esperando cada tanda;
//   · una conversación que empieza en el primer byte no se vacía con cada paso del agente;
//   · si mientras lees arriba pasan más de 250 piezas, la Pantalla no repite ni desordena;
//   · si el agente se cierra y queda la consola, no se pide un historial que ya no hay;
//   · un corte de red al subir se olvida solo cuando el PC vuelve a contestar.
//
//   node scripts/laboratorio/doble-movil.mjs 4390
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/movil-historial-casos.js
//
// Devuelve { pasos, fallos }.
async (page) => {
  const B = "http://127.0.0.1:4390";
  const fallos = [];
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const pasos = {};
  const espera = (ms) => page.waitForTimeout(ms);
  const al = (ruta, v) => fetch(`${B}${ruta}`, { method: "POST", headers: { Authorization: "Bearer clave-de-mentira", "Content-Type": "application/json" }, body: JSON.stringify(v) }).then((r) => r.json());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });
  const abrir = async (cara) => {
    await page.goto(`${B}/?r=${Math.random()}#terminal=1@111`);
    await page.waitForSelector("#turnos .turno");
    await espera(500);
    if (cara) { await page.click(`[data-cara="${cara}"]`); await espera(900); }
  };
  const mias = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((x) => Number(/Pregunta (\d+):/.exec(x.textContent)?.[1])).filter(Boolean), sel);
  const seguidos = (ns, hasta) => ns.every((n, i) => !i || n === ns[i - 1] + 1) && ns.at(-1) === hasta;

  // 1. Un dedo que sube a 3.500 px por segundo: cuánto se queda parado arriba.
  await al("/api/sembrar-larga", { mensajes: 110 });
  for (const [cara, caja] of [["conversa", "#conversa"], ["pantalla", "#marco"]]) {
    await abrir(cara);
    await page.route("**/api/**", async (r) => { await new Promise((ok) => setTimeout(ok, 600)); return r.continue().catch(() => {}); });
    pasos[`parado-${cara}`] = await page.evaluate(async (caja) => {
      const c = document.querySelector(caja);
      let parado = 0;
      const t0 = performance.now();
      let ant = t0;
      while (performance.now() - t0 < 16000) {
        const t = await new Promise((ok) => requestAnimationFrame(ok));
        const dt = Math.min(100, t - ant);
        ant = t;
        if (c.scrollTop <= 1) {
          if (/empieza/.test(c.querySelector(".lo-de-antes")?.textContent ?? "")) return Math.round(parado);
          parado += dt;
        }
        c.scrollTop -= 3.5 * dt;
      }
      return null;
    }, caja);
    debe(pasos[`parado-${cara}`] !== null && pasos[`parado-${cara}`] < 250, `subiendo por ${cara} con 600 ms de red no se topa arriba (${pasos[`parado-${cara}`]} ms parado)`);
    await page.unroute("**/api/**");
  }

  // 2. El primer turno en el byte 0, que el PC no manda: al crecer no se pierde lo de antes.
  const corta = await al("/api/sembrar-larga", { mensajes: 20 });
  await al("/api/sembrar-hasta", { linea: corta.ultima - 45 });
  await page.route("**/api/sesion?**", async (r) => { const resp = await r.fetch(); const v = await resp.json(); for (const t of v.turnos ?? []) if (t.pos === 3) delete t.pos; return r.fulfill({ response: resp, json: v }); });
  await abrir();
  await page.evaluate(() => { const n = () => document.querySelectorAll("#turnos .turno").length; window.__serie = [n()]; new MutationObserver(() => { if (window.__serie.at(-1) !== n()) window.__serie.push(n()); }).observe(document.getElementById("turnos"), { childList: true }); });
  for (const quedan of [30, 0]) { await al("/api/sembrar-hasta", { linea: corta.ultima - quedan }); await espera(3500); }
  pasos.desdeCero = await page.evaluate(() => window.__serie);
  debe(pasos.desdeCero.length > 1 && pasos.desdeCero.every((n, i) => !i || n > pasos.desdeCero[i - 1]), `empezando en el primer byte, los turnos solo crecen (${pasos.desdeCero.join(" → ")})`);
  await page.unroute("**/api/sesion?**");

  // 3. Leyendo arriba en la Pantalla pasan más piezas de las que manda el PC de una vez.
  await al("/api/sembrar-larga", { mensajes: 120 });
  await al("/api/sembrar-hasta", { linea: 800 });
  await abrir("pantalla");
  await page.evaluate(() => { const x = document.getElementById("marco"); x.scrollTop = Math.max(0, x.scrollHeight - x.clientHeight - 2500); });
  await espera(400);
  await al("/api/sembrar-hasta", { linea: 0 });
  await espera(3800);
  for (let i = 0; i < 8; i++) { await page.evaluate(() => { document.getElementById("marco").scrollTop = 0; }); await espera(200); }
  const tras = await mias("#pantalla .h-tu");
  pasos.hueco = `${tras[0]}-${tras.at(-1)} (${tras.length})`;
  debe(tras.length === 120 && seguidos(tras, 120), `tras un hueco largo, la Pantalla sale en orden y una vez (${pasos.hueco})`);

  // 4. Un corte de red al subir: lo dice, y al volver la red sigue sola.
  await abrir("pantalla");
  await page.route("**/api/historia?**antes=**", (r) => r.abort());
  await page.evaluate(() => { document.getElementById("marco").scrollTop = 0; });
  await page.waitForFunction(() => /No ha llegado/.test(document.querySelector("#marco .lo-de-antes").textContent), null, { timeout: 5000 }).catch(() => {});
  pasos.corte = await page.evaluate(() => document.querySelector("#marco .lo-de-antes").textContent);
  await page.unroute("**/api/historia?**antes=**");
  await espera(4200);
  pasos.trasElCorte = await page.evaluate(() => document.querySelector("#marco .lo-de-antes").textContent);
  debe(/No ha llegado/.test(pasos.corte) && !/No ha llegado/.test(pasos.trasElCorte), `un corte al subir se dice y se olvida solo (${pasos.corte} → ${pasos.trasElCorte})`);

  // 5. El agente se cierra y queda la consola: nada de un historial que ya no hay.
  const malas = [];
  page.on("response", (r) => { if (r.url().includes("/api/historia") && r.status() >= 400) malas.push(r.url().split("?")[1]); });
  await page.route("**/api/terminal?**", async (r) => { const resp = await r.fetch(); return r.fulfill({ response: resp, json: { ...(await resp.json()), agente: null, sesion: null, alterna: false } }); });
  await espera(3600);
  await page.evaluate(() => { document.getElementById("marco").scrollTop = 0; });
  await espera(900);
  pasos.sinAgente = await page.evaluate(() => { const l = document.querySelector("#marco .lo-de-antes"); return l.hidden ? "" : l.textContent; });
  debe(!pasos.sinAgente && !malas.length, `cerrado el agente, no se pide su historial (${pasos.sinAgente} ${malas.join(" ")})`);
  return { pasos, fallos };
}
