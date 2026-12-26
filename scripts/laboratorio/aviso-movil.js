// El aviso del escudo al móvil, en el Vite y con el doble: que sale al pedir el PIN si
// no estás, aunque Adeorq tenga el foco y su ventana salga justo debajo del ratón, y
// que no sale si estás.
//
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/aviso-movil.js
//
// Lo que ve `scripts/aviso-movil-check.tsx` con un reloj de mentira, aquí con el ratón y
// el foco de un Chromium: un minuto de reloj. Devuelve { pasos, fallos }.
async (page) => {
  const fallos = [];
  const pasos = {};
  await page.goto("http://localhost:1420/", { waitUntil: "domcontentloaded", timeout: 90_000 });
  const doble = await page.evaluate(async () => (await import(`/scripts/laboratorio/doble-conserje.js?raw&t=${Date.now()}`)).default);
  await (0, eval)(doble)(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(() => window.__emitir && document.querySelector("#root")?.children.length > 0, null, { timeout: 90_000 });
  await page.waitForTimeout(1500);

  const pedido = (id, titulo) => ({
    id, titulo, tipo: "pin", panel: 3, deAdeorq: true, cli: "claude", explicacion: ["Lo verá cualquiera."], diff: "npx wrangler pages deploy dist",
    diffCortado: false, archivo: null, esCarpeta: false, hasta: "2026-12-26T16:00:00Z", pregunta: null, detras: 0, tarde: false,
  });
  const avisos = () => page.evaluate(() => window.__llamadas.map((l) => l.args ?? l[1] ?? l).filter((a) => /espera tu PIN en el PC$/.test(a?.titulo)));
  const sale = async (p) => {
    await page.evaluate((x) => window.__emitir("escudo-pedido", x), p);
    await page.locator(".escudo-modal").waitFor({ timeout: 10_000 });
  };
  const cierra = async (id) => {
    await page.evaluate((x) => window.__emitir("escudo-cerrado", { id: x }), id);
    await page.locator(".escudo-modal").waitFor({ state: "detached", timeout: 5000 });
  };

  // El ratón, quieto donde va a salir la ventana.
  await page.mouse.move(640, 450);
  pasos.foco = await page.evaluate(() => document.hasFocus());
  if (!pasos.foco) fallos.push("la página no tiene el foco: así no se prueba nada");
  await sale(pedido(1, "Va a publicar la web de tienda"));
  await page.waitForTimeout(10_000);
  pasos.alos10 = (await avisos()).length;
  if (pasos.alos10) fallos.push("avisó sin dar tiempo a contestar en el PC");
  await page.waitForTimeout(18_000);
  pasos.sinNadie = await avisos();
  if (pasos.sinNadie.length !== 1) fallos.push(`sin nadie delante tenía que avisar una vez y avisó ${pasos.sinNadie.length}`);
  await cierra(1);

  await sale(pedido(2, "Va a borrar una tabla"));
  for (let i = 0; i < 5; i++) {
    await page.mouse.move(600 + i * 10, 450);
    await page.waitForTimeout(5000);
  }
  pasos.contigo = (await avisos()).length - pasos.sinNadie.length;
  if (pasos.contigo) fallos.push("contigo moviendo el ratón no tenía que avisar");
  await cierra(2);
  return { pasos, fallos };
}
