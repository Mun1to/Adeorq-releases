// «de: …» en la cabecera de una terminal abierta por otra sesión: recortada
// ocupa poco, y al pasar el ratón se lee entera ENCIMA de lo de al lado (Munir,
// 2026-12-04, con captura de «from: Orquio General»: «haz que ocupe menos… y
// que cuando pases el ratón por encima se lea entera tapando lo demás»).
//
// En la Cabina y en el Lienzo (con zoom, que escala la cabecera):
//   - la etiqueta mide 96 px como mucho y va recortada, sin globo propio;
//   - con el ratón encima sale la copia entera, con su texto completo, cayendo
//     sobre la recortada (misma línea, mismo tamaño de letra tras el zoom) y
//     más ancha que ella, con fondo casi opaco;
//   - al quitar el ratón, se va.
//
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/etiqueta-entera.js
async (page) => {
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const MADRE = "Orquio General de pruebas largas";
  await page.goto("http://localhost:1420/");
  const doble = await page.evaluate(async () => (await import(`/scripts/laboratorio/doble-conserje.js?raw&t=${Date.now()}`)).default);
  await (0, eval)(doble)(page);
  await page.addInitScript(() => { try { localStorage.setItem("adeorq-lang", "es"); } catch { /* sin almacén */ } });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("http://localhost:1420/");
  await page.locator('[data-tab="cabina"]').waitFor({ state: "attached", timeout: 20000 });
  await page.waitForTimeout(800);

  const medir = () => page.evaluate(() => {
    const de = [...document.querySelectorAll(".pane-de")].find((e) => e.checkVisibility());
    if (!de) return null;
    const r = de.getBoundingClientRect();
    const copia = document.querySelector(".etiqueta-entera");
    const c = copia?.getBoundingClientRect();
    const fondo = copia ? getComputedStyle(copia).backgroundColor : null;
    const alfa = fondo ? Number((/rgba?\(([^)]+)\)/.exec(fondo)?.[1] ?? "").split(",")[3] ?? 1) : null;
    return {
      texto: de.textContent,
      ancho: Math.round(de.offsetWidth),
      recortada: de.scrollWidth > de.clientWidth,
      tip: de.getAttribute("data-tip"),
      escala: de.offsetWidth ? r.width / de.offsetWidth : 1,
      de: { izq: r.left, centro: r.top + r.height / 2, ancho: r.width },
      copia: copia ? { texto: copia.textContent, izq: c.left, centro: c.top + c.height / 2, ancho: c.width, alto: c.height, alfa, letra: getComputedStyle(copia).fontSize } : null,
    };
  });

  const probar = async (donde) => {
    await page.locator(".pane-de:visible").first().waitFor({ state: "visible", timeout: 10000 });
    await page.mouse.move(5, 5);
    await page.waitForTimeout(200);
    const quieta = await medir();
    debe(quieta.texto === `de: ${MADRE}`, `${donde}: dice «${quieta.texto}»`);
    debe(quieta.ancho <= 96, `${donde}: mide ${quieta.ancho} px, más de 96`);
    debe(quieta.recortada, `${donde}: no va recortada`);
    debe(quieta.tip === null, `${donde}: lleva globo propio («${quieta.tip}»)`);
    debe(quieta.copia === null, `${donde}: la copia entera está fuera sin ratón`);
    await page.locator(".pane-de:visible").first().hover();
    await page.waitForTimeout(150);
    const encima = await medir();
    const c = encima.copia;
    debe(!!c, `${donde}: con el ratón encima no sale la copia entera`);
    if (c) {
      debe(c.texto === quieta.texto, `${donde}: la copia dice «${c.texto}»`);
      debe(c.ancho > encima.de.ancho + 20, `${donde}: la copia (${Math.round(c.ancho)}) no es más ancha que la recortada (${Math.round(encima.de.ancho)})`);
      // El texto de la copia empieza donde el de la recortada: borde y relleno, 7 px escalados.
      debe(Math.abs(c.izq + 7 * encima.escala - encima.de.izq) < 1.5, `${donde}: la copia empieza en ${c.izq.toFixed(1)} y la recortada en ${encima.de.izq.toFixed(1)}`);
      debe(Math.abs(c.centro - encima.de.centro) < 1.5, `${donde}: la copia no va en la misma línea (${c.centro.toFixed(1)} frente a ${encima.de.centro.toFixed(1)})`);
      debe(c.alfa >= 0.9, `${donde}: fondo transparente (alfa ${c.alfa})`);
    }
    pasos[donde] = { quieta: { ancho: quieta.ancho, escala: +quieta.escala.toFixed(2) }, copia: c && { ancho: Math.round(c.ancho), alfa: c.alfa } };
    await page.screenshot({ path: `${process.env.FOTOS ?? "."}/etiqueta-entera-${donde}.png`, clip: { x: Math.max(0, encima.de.izq - 260), y: Math.max(0, encima.de.centro - 30), width: 620, height: 60 } }).catch(() => {});
    await page.mouse.move(5, 5);
    await page.waitForTimeout(150);
    debe((await medir()).copia === null, `${donde}: al quitar el ratón la copia se queda`);
  };

  // Una terminal que abre otra sesión, como la abre el MCP.
  await page.evaluate(() => document.querySelector('[data-tab="cabina"]').click());
  await page.evaluate((madre) => window.__emitir("mcp:pedido", { peticion: 1, clase: "open_pane", cli: "shell", cwd: "C:\\proyectos\\Adeorq", name: "Hija", deBot: madre }), MADRE);
  await page.waitForTimeout(1600);
  await probar("cabina");

  // En el lienzo, con el zoom que tenga, la copia tiene que caer igual. Lo que
  // se abre en la Cabina no se pinta en el lienzo: allí se abre otra.
  await page.evaluate(() => document.querySelector('[data-tab="lienzo"]').click());
  await page.waitForTimeout(1200);
  await page.evaluate((madre) => window.__emitir("mcp:pedido", { peticion: 2, clase: "open_pane", cli: "shell", cwd: "C:\\proyectos\\Adeorq", name: "Hija del lienzo", deBot: madre }), MADRE);
  await page.waitForTimeout(1600);
  await probar("lienzo");

  return { pasos, fallos };
}
