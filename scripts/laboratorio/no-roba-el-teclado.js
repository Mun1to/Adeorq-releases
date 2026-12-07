// Una terminal que abre un agente no te quita el teclado (Munir, 2026-12-05:
// «cuando estoy escribiendo en una terminal y abre una sesión otra, de repente
// lo que estoy escribiendo se va a la que ha abierto otra»).
//
// En la Cabina y en el Lienzo: escribes en una terminal, un agente abre otra
// por el MCP (`mcp:pedido` con `open_pane`, como lo manda Rust) y la siguiente
// tecla tiene que seguir yendo a la tuya (`pty_write` con su número), con el
// foco en su caja y sin cambiarte de vista. Y en el Chat, lo que escribes en su
// caja sigue ahí: un agente que abre una terminal no te lleva a la Cabina.
//
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/no-roba-el-teclado.js
async (page) => {
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  await page.goto("http://localhost:1420/");
  const doble = await page.evaluate(async () => (await import(`/scripts/laboratorio/doble-conserje.js?raw&t=${Date.now()}`)).default);
  await (0, eval)(doble)(page);
  await page.addInitScript(() => { try { localStorage.setItem("adeorq-lang", "es"); } catch { /* sin almacén */ } });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("http://localhost:1420/");
  await page.locator('[data-tab="cabina"]').waitFor({ state: "attached", timeout: 20000 });
  await page.waitForTimeout(800);

  let peticion = 0;
  const abreUnAgente = async (name) => {
    await page.evaluate(({ n, name }) => window.__emitir("mcp:pedido", { peticion: n, clase: "open_pane", cli: "shell", cwd: "C:\\proyectos\\Adeorq", name, deBot: "Orquio General" }), { n: ++peticion, name });
    await page.waitForTimeout(1500);
  };
  /** El número de terminal de la caja de xterm que tiene el foco, o null. */
  const enfocada = () => page.evaluate(() => {
    const a = document.activeElement;
    if (!a?.classList.contains("xterm-helper-textarea")) return null;
    return Number(a.closest("[data-pane-id]")?.getAttribute("data-pane-id")) || null;
  });
  const vista = () => page.evaluate(() => document.querySelector("[data-tab][data-active='true']")?.getAttribute("data-tab") ?? null);
  /** A qué terminal le llega la tecla que pulsas ahora. */
  const aDondeVa = async (tecla) => {
    await page.evaluate(() => { window.__llamadas.length = 0; });
    await page.keyboard.type(tecla);
    await page.waitForTimeout(200);
    return page.evaluate(() => window.__llamadas.filter(([c]) => c === "pty_write").map(([, a]) => a.id));
  };

  const probar = async (donde) => {
    // La tuya: la última que se ve, pulsada con el ratón como harías tú.
    const mia = await page.evaluate(() => {
      const cajas = [...document.querySelectorAll("[data-pane-id]")].filter((e) => e.checkVisibility() && e.querySelector(".xterm"));
      return Number(cajas.at(-1)?.getAttribute("data-pane-id")) || null;
    });
    debe(!!mia, `${donde}: no hay terminal donde escribir`);
    await page.locator(`[data-pane-id="${mia}"] .xterm-screen`).first().click();
    await page.waitForTimeout(200);
    const antes = await aDondeVa("hola");
    debe(antes.length > 0 && antes.every((id) => id === mia), `${donde}: escribiendo en la ${mia}, las teclas van a ${JSON.stringify(antes)}`);
    const vistaAntes = await vista();
    await abreUnAgente(`Delegada en ${donde}`);
    const foco = await enfocada();
    const despues = await aDondeVa(" sigo");
    const vistaDespues = await vista();
    pasos[donde] = { mia, foco, teclas: despues, vista: [vistaAntes, vistaDespues] };
    debe(foco === mia, `${donde}: tras abrir el agente, el foco está en ${foco} y no en tu ${mia}`);
    debe(despues.length > 0 && despues.every((id) => id === mia), `${donde}: tras abrir el agente, tus teclas van a ${JSON.stringify(despues)}`);
    debe(vistaAntes === vistaDespues, `${donde}: te cambió de vista (${vistaAntes} → ${vistaDespues})`);
  };

  // En la Cabina: la primera la abre un agente y tú pinchas en ella; luego otro abre otra.
  await page.evaluate(() => document.querySelector('[data-tab="cabina"]').click());
  await abreUnAgente("La tuya en la cabina");
  await probar("cabina");

  // En el Chat, escribiendo en su caja.
  await page.evaluate(() => document.querySelector('[data-tab="chat"]').click());
  await page.locator("textarea.chat-input").first().waitFor({ state: "visible", timeout: 10000 });
  await page.locator("textarea.chat-input").first().click();
  await page.keyboard.type("estoy escribiendo");
  await abreUnAgente("Delegada desde el chat");
  await page.keyboard.type(" y sigo");
  const enElChat = await page.evaluate(() => ({
    vista: document.querySelector("[data-tab][data-active='true']")?.getAttribute("data-tab") ?? null,
    foco: document.activeElement?.classList.contains("chat-input") ?? false,
    texto: document.querySelector("textarea.chat-input")?.value ?? null,
  }));
  pasos.chat = enElChat;
  debe(enElChat.vista === "chat", `chat: te llevó a «${enElChat.vista}»`);
  debe(enElChat.foco && enElChat.texto === "estoy escribiendo y sigo", `chat: en la caja queda «${enElChat.texto}» (foco ${enElChat.foco})`);

  // En el Lienzo: la tuya con el botón «Terminal».
  await page.evaluate(() => document.querySelector('[data-tab="lienzo"]').click());
  await page.waitForTimeout(800);
  await page.locator(".cb-spawn", { hasText: "Terminal" }).first().click({ timeout: 5000 });
  await page.waitForTimeout(1200);
  await probar("lienzo");

  // Y al revés: en el Lienzo toda terminal nace sin enfocar, así que una que
  // abres TÚ con Ctrl+Mayús+T mientras escribes en otra se quedaba sin el
  // teclado (revisión aparte, 2026-12-07). La pediste: se lo lleva.
  const yaEstaban = await page.evaluate(() => [...document.querySelectorAll("[data-pane-id]")].map((e) => e.getAttribute("data-pane-id")));
  await page.locator(`[data-pane-id="${pasos.lienzo.mia}"] .xterm-screen`).first().click();
  await page.waitForTimeout(200);
  await page.keyboard.press("Control+Shift+T");
  await page.waitForTimeout(1500);
  const nueva = await page.evaluate((antes) => {
    const caja = [...document.querySelectorAll("[data-pane-id]")].find((e) => !antes.includes(e.getAttribute("data-pane-id")) && e.querySelector(".xterm"));
    return Number(caja?.getAttribute("data-pane-id")) || null;
  }, yaEstaban);
  const focoNueva = await enfocada();
  const teclasNueva = nueva ? await aDondeVa("x") : [];
  pasos.lienzoTuya = { nueva, foco: focoNueva, teclas: teclasNueva, vista: await vista() };
  debe(!!nueva, "lienzo: Ctrl+Mayús+T no abrió ninguna terminal");
  debe(focoNueva === nueva && teclasNueva.length > 0 && teclasNueva.every((id) => id === nueva), `lienzo: la que abres tú con Ctrl+Mayús+T no se lleva el teclado (foco en ${focoNueva}, teclas a ${JSON.stringify(teclasNueva)}, nueva ${nueva})`);

  // Y la que abres con el botón «Terminal» del propio Lienzo (o su atajo): no
  // pasa por `addPane`, así que tampoco se llevaba el teclado (revisión aparte).
  const yaEstaban2 = await page.evaluate(() => [...document.querySelectorAll("[data-pane-id]")].map((e) => e.getAttribute("data-pane-id")));
  await page.locator(`[data-pane-id="${pasos.lienzo.mia}"] .xterm-screen`).first().click();
  await page.waitForTimeout(200);
  await page.locator(".cb-spawn", { hasText: "Terminal" }).first().click({ timeout: 5000 });
  await page.waitForTimeout(1500);
  const delBoton = await page.evaluate((antes) => {
    const caja = [...document.querySelectorAll("[data-pane-id]")].find((e) => !antes.includes(e.getAttribute("data-pane-id")) && e.querySelector(".xterm"));
    return Number(caja?.getAttribute("data-pane-id")) || null;
  }, yaEstaban2);
  const focoBoton = await enfocada();
  const teclasBoton = delBoton ? await aDondeVa("y") : [];
  pasos.lienzoBoton = { nueva: delBoton, foco: focoBoton, teclas: teclasBoton };
  debe(!!delBoton, "lienzo: el botón «Terminal» no abrió ninguna terminal");
  debe(focoBoton === delBoton && teclasBoton.length > 0 && teclasBoton.every((id) => id === delBoton), `lienzo: la que abres con el botón «Terminal» no se lleva el teclado (foco en ${focoBoton}, teclas a ${JSON.stringify(teclasBoton)}, nueva ${delBoton})`);

  return { pasos, fallos };
}
