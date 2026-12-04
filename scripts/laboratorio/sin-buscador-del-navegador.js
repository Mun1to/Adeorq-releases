// Ctrl+F, Ctrl+G y F3 no le llegan al navegador de dentro, que abriría su
// propia barra de buscar encima de la cabecera (Munir, 2026-12-01, con
// captura). El buscador de Adeorq en la terminal sigue abriéndose con Ctrl+F.
//
// El buscador del navegador no está en la página y no se puede ver desde aquí:
// lo que se mira es lo que decide si sale, que la tecla llegue CANCELADA
// (`defaultPrevented`) al final de su recorrido, con el foco en la página y
// con el foco dentro de una terminal.
//
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/sin-buscador-del-navegador.js
async (page) => {
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  await page.goto("http://localhost:1420/");
  const doble = await page.evaluate(async () => (await import(`/scripts/laboratorio/doble-conserje.js?raw&t=${Date.now()}`)).default);
  await (0, eval)(doble)(page);
  await page.addInitScript(() => {
    try { localStorage.setItem("adeorq-lang", "es"); } catch { /* sin almacén */ }
    // El último en oír la tecla, en la ventana: ve si alguien la canceló.
    window.__teclas = [];
    addEventListener("load", () => {
      window.addEventListener("keydown", (e) => window.__teclas.push([e.key, e.defaultPrevented]));
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("http://localhost:1420/");
  await page.locator('[data-tab="cabina"]').waitFor({ state: "attached", timeout: 20000 });
  await page.waitForTimeout(800);

  const probar = async (donde, teclas) => {
    await page.evaluate(() => { window.__teclas = []; });
    for (const t of teclas) await page.keyboard.press(t);
    // Control suelto también pasa por aquí, y ese no abre nada.
    const vistas = (await page.evaluate(() => window.__teclas)).filter(([k]) => k !== "Control");
    pasos[donde] = vistas;
    for (const [k, cancelada] of vistas) debe(cancelada, `${donde}: ${k} le llega al navegador`);
    debe(vistas.length === teclas.length, `${donde}: se vieron ${vistas.length} teclas de ${teclas.length}`);
  };

  // Con el foco en la página (la cabina vacía, nada escrito).
  await page.evaluate(() => document.querySelector('[data-tab="cabina"]').click());
  await page.evaluate(() => document.activeElement?.blur());
  await probar("página", ["Control+f", "Control+g", "F3"]);

  // Con el foco dentro de una terminal: Ctrl+F abre además el de Adeorq.
  await page.evaluate(() => document.querySelector('[data-tab="lienzo"]').click());
  await page.locator(".cb-spawn", { hasText: "Terminal" }).first().click({ timeout: 5000 });
  await page.locator(".xterm-helper-textarea").first().waitFor({ state: "attached", timeout: 10000 });
  await page.waitForTimeout(600);
  await page.locator(".xterm-helper-textarea").first().focus();
  // Solo Ctrl+F: después el foco ya está en la caja del buscador de Adeorq.
  await probar("terminal", ["Control+f"]);
  pasos.buscadorDeAdeorq = await page.locator(".buscar-term").count();
  debe(pasos.buscadorDeAdeorq === 1, "en la terminal, Ctrl+F no abre el buscador de Adeorq");

  return { pasos, fallos };
}
