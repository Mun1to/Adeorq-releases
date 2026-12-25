// El modo dormir en el inicio del móvil (Munir, 2026-12-23): la fila sale justo bajo el
// saludo, dice cómo está el PC y no se adelanta a él.
//
//   node scripts/laboratorio/doble-movil.mjs 4390
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/movil-dormir.js
//
// Devuelve { pasos, fallos } y deja sus fotos en `%TEMP%\adeorq-dormir-*.png`.
async (page) => {
  const B = "http://127.0.0.1:4390";
  const fallos = [];
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const pasos = {};
  const sembrar = (v) => page.request.post(`${B}/api/sembrar-dormir`, { headers: { Authorization: "Bearer clave-de-mentira" }, data: v }).then((r) => r.json());
  const nota = () => page.locator("#dormir-nota").textContent();
  const puesto = () => page.locator("#dormir-si").isChecked();
  const quieta = () => page.waitForSelector('#dormir-si[aria-busy="false"]');
  const entrar = async () => { await page.goto(`${B}/?v=${Math.random()}`); await page.waitForSelector("#portada-term .fila-t"); };
  // Con el MCP de Playwright no hay `process`: entonces corre igual, sin fotos.
  const TEMP = globalThis.process?.env.TEMP || "";
  // El interruptor se desliza: a media carrera, la foto diría lo contrario.
  const foto = async (nombre) => { await page.waitForTimeout(400); if (TEMP) await page.screenshot({ path: `${TEMP}/adeorq-dormir-${nombre}.png` }); };

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${B}/`);
  await page.evaluate(() => localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"));
  // Tres segundos: el segundo toque tiene que caer mientras espera, aunque la máquina vaya cargada.
  await sembrar({ disponible: true, puesto: false, tarda: 3000, falla: "", brillo: true, pedidos: [] });

  for (const tema of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme: tema });
    await sembrar({ puesto: false });
    await entrar();
    await quieta();
    debe(!(await puesto()), `${tema}: nace apagado`);
    await foto(`${tema}-apagado`);

    // Un toque en cualquier parte de la fila. Mientras el PC no contesta, no dice que esté.
    await page.locator("#dormir .quien").click();
    debe(!(await puesto()) && (await nota()) === "Poniéndolo…", `${tema}: no se adelanta al PC (${await nota()})`);
    await foto(`${tema}-poniendolo`);
    // Un segundo toque impaciente no manda otra orden.
    await page.locator("#dormir .quien").click();
    await quieta();
    debe(await puesto(), `${tema}: con el PC hecho, encendido`);
    debe(/^3 pantallas en negro · desde las \d+:\d\d$/.test(await nota()), `${tema}: dice lo que hay en el PC (${await nota()})`);
    await foto(`${tema}-puesto`);
    await page.locator("#dormir .quien").click();
    debe((await puesto()) && (await nota()) === "Quitándolo…", `${tema}: al quitarlo tampoco se adelanta`);
    await quieta();
    debe(!(await puesto()), `${tema}: quitado`);
  }
  pasos.pedidos = (await sembrar({})).pedidos;
  debe(JSON.stringify(pasos.pedidos) === "[true,false,true,false]", `una orden por toque (${JSON.stringify(pasos.pedidos)})`);

  // Lo que mide: se toca con el dedo, no se sale y se ve sin deslizar.
  for (const ancho of [360, 390, 440]) {
    await page.setViewportSize({ width: ancho, height: 844 });
    const m = await page.evaluate(() => {
      const f = document.querySelector("#dormir label").getBoundingClientRect();
      return { alto: f.height, abajo: f.bottom, fuera: document.documentElement.scrollWidth - innerWidth, letra: parseFloat(getComputedStyle(document.getElementById("dormir-nota")).fontSize) };
    });
    pasos[ancho] = m;
    debe(m.alto < 80, `a ${ancho} la frase cabe en una línea (${m.alto})`);
    debe(m.alto >= 48 && m.abajo < 500 && m.fuera <= 0 && m.letra >= 12, `a ${ancho}: ${JSON.stringify(m)}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });

  // Si el PC no pudo, se dice y no se enciende.
  await sembrar({ falla: "No he podido poner las pantallas en negro." });
  await page.locator("#dormir .quien").click();
  await quieta();
  debe(!(await puesto()) && (await nota()) === "No he podido poner las pantallas en negro. Toca para probar otra vez.", `el fallo se dice (${await nota()})`);
  await foto("light-fallo");
  // Quitado sin que vuelva el brillo: no se da por bueno.
  await sembrar({ falla: "", puesto: true, brillo: false });
  await entrar();
  await quieta();
  debe(await puesto(), "al entrar se ve lo que ya estaba puesto");
  await page.locator("#dormir .quien").click();
  await quieta();
  debe(/una pantalla sigue a oscuras/.test(await nota()), `el brillo que no vuelve se dice (${await nota()})`);
  await foto("light-sin-brillo");

  // Lo quitan delante del PC con una tecla: el móvil se entera solo.
  await sembrar({ puesto: true, brillo: true });
  await entrar();
  await page.waitForSelector("#dormir-si:checked");
  await sembrar({ puesto: false });
  await page.waitForSelector("#dormir-si:not(:checked)", { timeout: 9000 }).catch(() => fallos.push("no se entera de que lo quitaron en el PC"));

  // Un PC que no sabe (Linux, Mac): la fila no sale.
  await sembrar({ disponible: false });
  await entrar();
  await page.waitForTimeout(600);
  debe(!(await page.locator("#dormir").isVisible()), "sin modo dormir en el PC, no hay fila");
  await sembrar({ disponible: true });
  return { pasos, fallos };
}
