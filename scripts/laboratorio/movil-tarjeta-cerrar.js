// La tarjeta «Te pregunta» se cierra con su X, y no sale con una lista que no es
// una pregunta (Munir, 2026-12-18, desde el móvil: «no lo puedo cerrar»). Lo que
// se lee de cada pantalla lo prueba `scripts/movil-menu-check.mjs`; aquí, lo que
// se toca y se ve, a 390 px:
//   · la respuesta de su captura no da botones, ni en Chat ni en Pantalla;
//   · un permiso sí, y su X (48 px) lo cierra sin mandar nada a la terminal,
//     aguanta el sondeo y que la página se recargue, y «Ver la pregunta» lo trae;
//   · una pregunta nueva sale, y la misma otra vez, si entre medias trabajó;
//   · desde «Pantalla» la tarjeta se va cuando la terminal sigue (se quedaba);
//   · en Decisiones también, con la cuenta de lo que te espera al día.
//
//   node scripts/laboratorio/bancos-movil.mjs tarjeta-cerrar
//   FOTOS=<carpeta> IDIOMA_FOTOS=en  para dejar las capturas, claro y oscuro
//
// Devuelve { pasos, fallos }.
async (page) => {
  const env = globalThis.process?.env ?? {};
  const B = env.DOBLE || "http://127.0.0.1:4390";
  const AUT = { Authorization: "Bearer clave-de-mentira" };
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const post = (ruta, data) => page.request.post(`${B}${ruta}`, { headers: AUT, data });
  const leido = async (ruta) => (await page.request.get(`${B}${ruta}`, { headers: AUT })).json();
  const foto = async (nombre) => {
    if (!env.FOTOS) return;
    for (const tema of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme: tema });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${env.FOTOS}/${nombre}-${tema === "dark" ? "oscuro" : "claro"}.png` });
    }
    await page.emulateMedia({ colorScheme: null });
  };
  const RAYA = "─".repeat(78);
  const ingles = env.IDIOMA_FOTOS === "en";
  const captura = ingles ? [
    "● What's left",
    "  1. The bike shop leaflet, with your colours: I'll do it as soon as I see yours.",
    "  2. The helmet drawing: one terminal is preparing a sample.",
    "  3. The rest is written down, not started: locks, the floor plan and the window lights.", "",
    "  I've already taken the bells out of the order.", "", "  Shall I change the order like this: wheels before summer, saddles after?",
  ] : [
    "● Qué falta",
    "  1. El folleto de la tienda de bicis, con tus colores: lo hago en cuanto vea el tuyo.",
    "  2. El dibujo de los cascos: una terminal prepara uno de muestra.",
    "  3. El resto está apuntado sin empezar: candados, el plano y la luz de los escaparates.", "",
    "  Hoy ya te he quitado los timbres del pedido.", "", "  ¿Te cambio el pedido así: las ruedas antes del verano, y los sillines después?",
  ];
  const lista = [...captura, "", "✻ Cogitated for 5m 19s · done 12:48", "", RAYA, "❯ ", RAYA];
  const permiso = (cmd) => [RAYA, " Bash command", "╌".repeat(78), ` ${cmd}`, "╌".repeat(78), " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel · Tab to amend"];
  const HISTORIA = ["● Voy a subir los cambios de la tarjeta del móvil y luego te cuento lo que queda por hacer.", ""];
  const SUBAGENTES = (n) => ["● Running 2 Task agents…", `   └─ Explore · ${n} tool uses · ${n * 4}k tokens`, ""];
  const sembrar = (estado, filas, panel = 4, quieta = false) => post("/api/sembrar-pantalla", { panel, estado, filas, quieta });
  const tipo = (t) => page.waitForFunction((x) => document.getElementById("ahora")?.dataset.tipo === x, t, { timeout: 9000 }).then(() => true, () => false);
  const tarjeta = () => page.evaluate(() => {
    const el = document.getElementById("ahora");
    const x = el.querySelector(".cerrar-preg")?.getBoundingClientRect();
    return {
      tipo: el.dataset.tipo, enLaCaja: !!el.closest("#caja"), botones: el.querySelectorAll("button[data-num]").length,
      texto: el.innerText.replace(/\s+/g, " ").trim(), x: x && { w: x.width, h: x.height, derecha: x.right }, ancho: document.documentElement.scrollWidth,
    };
  });
  const nadaEscrito = async () => (await leido("/api/escrito?panel=4")).texto === null;

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });

  // 1. La captura: sin botones, en las dos caras.
  await sembrar("ofrece", lista);
  await page.goto(`${B}/?r=1#terminal=4@111`);
  debe(await tipo("espera"), "su captura no es una pregunta con opciones");
  pasos.captura = await tarjeta();
  debe(!pasos.captura.enLaCaja && pasos.captura.botones === 0, `sin tarjeta en la caja (${JSON.stringify(pasos.captura)})`);
  await page.waitForTimeout(900);
  await foto("1-captura-chat");
  await page.click('.pestanas [data-cara="pantalla"]');
  await page.waitForTimeout(3500);
  pasos.capturaPantalla = await tarjeta();
  debe(!pasos.capturaPantalla.enLaCaja, "ni en Pantalla");
  await foto("2-captura-pantalla");

  // 2. Un permiso, sin salir de Pantalla: sale, y su X lo cierra sin mandar nada.
  await sembrar("pregunta", [...SUBAGENTES(5), ...permiso("git push origin main")]);
  debe(await tipo("pregunta"), "un permiso de verdad sale también desde Pantalla");
  await page.waitForTimeout(600);
  pasos.permiso = await tarjeta();
  debe(pasos.permiso.enLaCaja && pasos.permiso.botones === 2, `con sus dos opciones (${JSON.stringify(pasos.permiso)})`);
  debe(pasos.permiso.x?.w >= 48 && pasos.permiso.x?.h >= 48 && pasos.permiso.x.derecha <= 390, `la X, de 48 px y dentro (${JSON.stringify(pasos.permiso.x)})`);
  debe(pasos.permiso.ancho <= 390, `nada se sale por la derecha (${pasos.permiso.ancho})`);
  await foto("3-permiso-pantalla");
  await page.click("#ahora .cerrar-preg");
  await page.waitForTimeout(300);
  pasos.cerrada = await tarjeta();
  debe(!pasos.cerrada.enLaCaja && pasos.cerrada.botones === 0, `la X la cierra en el acto (${JSON.stringify(pasos.cerrada)})`);
  await page.waitForTimeout(6500);
  debe(!(await tarjeta()).enLaCaja, "y no vuelve con el sondeo");
  await sembrar("pregunta", [...SUBAGENTES(6), ...permiso("git push origin main")], 4, true);
  await page.waitForTimeout(6500);
  debe(!(await tarjeta()).enLaCaja, "ni con los contadores de sus subagentes corriendo encima");
  debe(await nadaEscrito(), "cerrar no manda nada a la terminal");
  await foto("4-cerrada-pantalla");

  // 3. Recargada, sigue cerrada; en el Chat, el camino de vuelta.
  await page.goto(`${B}/?r=2#terminal=4@111`);
  debe(await tipo("espera"), "recargada la página, sigue cerrada");
  pasos.recargada = await tarjeta();
  await page.waitForTimeout(900);
  await foto("5-cerrada-chat");
  await page.click("#ahora .ver-preg");
  debe(await tipo("pregunta"), "«Ver la pregunta» la trae de vuelta");
  debe(await nadaEscrito(), "y tampoco manda nada");
  await page.waitForTimeout(600);
  await foto("6-permiso-chat");

  // 4. Una nueva sale; y la misma otra vez, si entre medias trabajó.
  await page.click("#ahora .cerrar-preg");
  await sembrar("pregunta", permiso("git pull"));
  debe(await tipo("pregunta"), "una pregunta nueva sale aunque cerraras la de antes");
  await page.click("#ahora .cerrar-preg");
  await sembrar("a_medias", ["● Bash(git pull)…", "", "· Gallivanting… (2s · ↓ 12 tokens)"]);
  debe(await tipo("trabajando"), "se pone a trabajar");
  await sembrar("pregunta", permiso("git pull"));
  debe(await tipo("pregunta"), "la misma pregunta otra vez, sale");

  // 5. En Pantalla, la tarjeta se va cuando la terminal sigue.
  await page.click('.pestanas [data-cara="pantalla"]');
  await sembrar("lista", ["● Hecho.", "", RAYA, "❯ ", RAYA]);
  debe(await tipo("termino"), "desde Pantalla, la tarjeta se va cuando la terminal ya siguió");
  debe(!(await tarjeta()).enLaCaja, "y deja libre la caja");

  // 6. Decisiones: la X quita la tarjeta y la descuenta.
  await sembrar("pregunta", [...HISTORIA, ...permiso("git push origin main")]);
  await post("/api/sembrar-estado", { panel: 2, estado: "lista" });
  await sembrar("ofrece", lista, 5);
  const vivas = (await leido("/api/decisiones")).decisiones.filter((d) => d.vigencia === "viva").length;
  await page.goto(`${B}/?r=3`);
  await page.click("#abrir-cajon");
  await page.click('#cajon .fila[data-ir="decisiones"]');
  await page.waitForSelector('#decisiones .preg-term[data-panel="4"] .cerrar-preg');
  await page.waitForTimeout(900);
  const cuantas = () => page.evaluate(() => ({
    paneles: [...document.querySelectorAll("#decisiones .preg-term")].map((x) => `${x.dataset.panel}:${x.querySelectorAll("button[data-num]").length}`),
    globo: Number(document.getElementById("cuenta-dec").textContent || 0),
    x: (() => { const r = document.querySelector("#decisiones .cerrar-preg")?.getBoundingClientRect(); return r && { w: r.width, h: r.height, derecha: r.right }; })(),
  }));
  pasos.decisiones = await cuantas();
  debe(pasos.decisiones.paneles.join() === "4:2,5:0" && pasos.decisiones.globo === vivas + 2, `las dos que preguntan, y solo el permiso con botones (${JSON.stringify(pasos.decisiones)}, ${vivas} vivas)`);
  debe(pasos.decisiones.x.w >= 48 && pasos.decisiones.x.h >= 48 && pasos.decisiones.x.derecha <= 390, `la X, de 48 px y dentro (${JSON.stringify(pasos.decisiones.x)})`);
  await foto("7-decisiones");
  await page.click('#decisiones .preg-term[data-panel="4"] .cerrar-preg');
  await page.click('#decisiones .preg-term[data-panel="5"] .cerrar-preg');
  await page.waitForTimeout(6000);
  pasos.decisionesCerradas = await cuantas();
  debe(!pasos.decisionesCerradas.paneles.length && pasos.decisionesCerradas.globo === vivas, `cerradas las dos, ni salen ni cuentan (${JSON.stringify(pasos.decisionesCerradas)})`);
  // El PC apunta algo en su transcript mientras sigue esperando (el título, el modo).
  await post("/api/sembrar-estado", { panel: 4, estado: "pregunta" });
  await post("/api/sembrar-estado", { panel: 5, estado: "ofrece" });
  await page.goto(`${B}/?r=4`);
  await page.waitForTimeout(1500);
  pasos.portada = await page.evaluate(() => ({ globo: Number(document.getElementById("cuenta-dec").textContent || 0), paneles: document.querySelectorAll("#reclaman [data-panel]").length }));
  debe(pasos.portada.globo === vivas && pasos.portada.paneles === 0, `ni en la portada (${JSON.stringify(pasos.portada)})`);
  // Y el mismo permiso otra vez, con lo que hizo entre medias encima: vuelve a contar.
  await sembrar("pregunta", [...HISTORIA, "● Subido.", "", "● Lo repito por si acaso.", "", ...permiso("git push origin main")]);
  await page.goto(`${B}/?r=5`);
  await page.waitForTimeout(1500);
  debe((await page.textContent("#cuenta-dec")) === String(vivas + 1), "el mismo permiso pedido otra vez vuelve a contar, sin haberla visto trabajar");
  debe(await nadaEscrito(), "y en todo el banco no se ha escrito nada en la terminal");
  return { pasos, fallos };
}
