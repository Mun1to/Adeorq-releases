// El PC pierde un momento de quién es la terminal, o no contesta. Munir,
// 2026-12-31, con dos capturas a veinte segundos una de otra: «Adeorq se acaba de
// bugear en el móvil y de repente ha vuelto, no podía ver el historial, scrolear
// bien para arriba, ni cambiar al modo chat». La cabecera decía «idle», sin Chat ni
// Pantalla, sin el anillo del contexto, con otro modelo y sin «Parar».
//
// Durante unos segundos la respuesta llega vacía (sin sesión, sin estado y con el
// modelo de fábrica, como la mandaba el PC), o no llega, en las dos caras:
//   · todo lo de arriba y de la caja sigue como estaba, y el historial también;
//   · se puede subir hasta el principio;
//   · al volver, nada ha cambiado de sitio;
//   · y una terminal que se cierra de verdad sí se dice.
//
//   node scripts/laboratorio/bancos-movil.mjs se-pierde
//   SEGUNDOS=20      cuánto dura el corte (6 por defecto)
//   FOTOS=<carpeta>  para dejar las capturas · PAGINA=<movil.html> mide otra versión
//
// Devuelve { pasos, fallos }.
async (page) => {
  const env = globalThis.process?.env ?? {};
  const B = env.DOBLE || "http://127.0.0.1:4390";
  const CORTE = (Number(env.SEGUNDOS) || 6) * 1000;
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  await page.setViewportSize({ width: 412, height: 721 });
  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });

  let corte = "";
  // El PC contesta bien y sin saber de qué conversación es: lo que mandaba.
  await page.route(/\/api\/terminal\?/, async (ruta) => {
    if (corte === "sin red") return ruta.abort("connectionreset");
    if (corte === "cerrada") return ruta.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "Esa terminal ya no está." }) });
    if (corte !== "vacía") return ruta.continue();
    const r = await ruta.fetch();
    await ruta.fulfill({ response: r, json: { ...(await r.json()), sesion: null, estado: "", contexto: null, nivelCtx: 0, modelo: "Sonnet 5.5" } });
  });
  await page.route(/\/api\/(sesion|historia)\?/, (ruta) => {
    if (corte === "sin red") return ruta.abort("connectionreset");
    if (corte === "vacía") return ruta.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "esa conversación no está en el disco" }) });
    return ruta.continue();
  });

  const mirar = () => page.evaluate(() => {
    const cara = ["marco", "conversa"].map((id) => document.getElementById(id)).find((m) => m && !m.hidden);
    const visto = (id) => { const el = document.getElementById(id); return Boolean(el && !el.hidden); };
    return {
      cara: cara.id, sub: document.getElementById("sub").textContent, pestanas: visto("pestanas"), anillo: visto("ctx"), parar: visto("parar"),
      modelo: document.getElementById("modelo").textContent, historial: (cara.innerText.match(/HITO \d\d|Mensaje de compactación/g) || []).length,
      sube: Math.round(cara.scrollHeight - cara.clientHeight), ahora: cara.querySelector("#ahora:not([hidden])")?.dataset.tipo || "",
      sitio: Math.round(cara.scrollTop),
    };
  });
  const foto = async (nombre) => { if (env.FOTOS) await page.screenshot({ path: `${env.FOTOS}/${nombre}.png` }); };

  for (const que of ["vacía", "sin red"]) {
    for (const cara of ["pantalla", "conversa"]) {
      const paso = `${que}, ${cara === "pantalla" ? "Pantalla" : "Chat"}`;
      corte = "";
      await page.goto(`${B}/?r=${encodeURIComponent(que)}${cara}#terminal=1@111`);
      await page.waitForSelector("#pestanas:not([hidden])");
      await page.click(`#pestanas [data-cara="${cara}"]`);
      await page.waitForTimeout(900);
      const antes = await mirar();
      debe(antes.historial > 0 && antes.sube > 300 && antes.parar, `${paso}: el banco no arranca con historial y trabajando (${JSON.stringify(antes)})`);
      // Subido a leer cuando pasa, que es lo que estaba haciendo.
      await page.evaluate(() => { const m = ["marco", "conversa"].map((id) => document.getElementById(id)).find((x) => !x.hidden); m.scrollTop = Math.round((m.scrollHeight - m.clientHeight) / 2); });
      await page.waitForTimeout(100);
      const leyendo = await mirar();
      corte = que;
      const vistos = [];
      const hasta = Date.now() + CORTE;
      while (Date.now() < hasta) {
        await page.waitForTimeout(500);
        vistos.push(await mirar());
      }
      await foto(`${que.replace(" ", "-")}-${cara}`);
      const peor = vistos.find((v) => ["cara", "pestanas", "anillo", "parar", "modelo", "historial", "sitio", "ahora"].some((k) => v[k] !== leyendo[k])) || vistos.at(-1);
      pasos[paso] = { antes: leyendo, durante: peor };
      debe(vistos.every((v) => v.pestanas), `${paso}: se van Chat y Pantalla`);
      debe(vistos.every((v) => v.anillo), `${paso}: se va el anillo del contexto`);
      debe(vistos.every((v) => v.parar), `${paso}: se va «Parar»`);
      debe(vistos.every((v) => v.modelo === leyendo.modelo), `${paso}: el modelo pasa de «${leyendo.modelo}» a «${peor.modelo}»`);
      debe(vistos.every((v) => v.cara === leyendo.cara), `${paso}: cambia solo de cara (${leyendo.cara} → ${peor.cara})`);
      debe(vistos.every((v) => v.historial === leyendo.historial), `${paso}: el historial pasa de ${leyendo.historial} a ${peor.historial}`);
      debe(vistos.every((v) => v.ahora === leyendo.ahora), `${paso}: el pie pasa de «${leyendo.ahora}» a «${peor.ahora}»`);
      debe(vistos.every((v) => Math.abs(v.sitio - leyendo.sitio) <= 1), `${paso}: lo que se lee se mueve de ${leyendo.sitio} a ${peor.sitio}`);
      if (que === "vacía") debe(vistos.every((v) => v.sub === leyendo.sub), `${paso}: arriba pasa de «${leyendo.sub}» a «${peor.sub}»`);
      // Y se sube hasta el principio, también en pleno corte.
      const arriba = await page.evaluate(() => { const m = ["marco", "conversa"].map((id) => document.getElementById(id)).find((x) => !x.hidden); m.scrollTop = 0; return { quedan: m.scrollTop, texto: m.innerText.trim().slice(0, 120) }; });
      debe(leyendo.historial > 0 && /arregla lo de las decisiones|\S/.test(arriba.texto) && arriba.quedan === 0, `${paso}: no se sube al principio (${JSON.stringify(arriba)})`);
      if (cara === "pantalla") debe(/arregla lo de las decisiones/.test(arriba.texto), `${paso}: arriba del todo no está el principio del historial (${arriba.texto})`);
      corte = "";
      await page.waitForTimeout(3800);
      const despues = await mirar();
      debe(despues.sub === leyendo.sub && despues.historial === leyendo.historial && despues.parar && despues.modelo === leyendo.modelo, `${paso}: al volver no queda como estaba (${JSON.stringify(despues)})`);
    }
  }

  // Una terminal cerrada en el PC no se confunde con un corte: se dice.
  corte = "cerrada";
  await page.waitForTimeout(3600);
  pasos.cerrada = await mirar();
  debe(/ya no está|no longer/.test(pasos.cerrada.sub) && pasos.cerrada.ahora === "cerrada", `una terminal cerrada no se dice (${JSON.stringify(pasos.cerrada)})`);
  await page.unroute(/\/api\/terminal\?/);
  await page.unroute(/\/api\/(sesion|historia)\?/);
  return { pasos, fallos };
}
