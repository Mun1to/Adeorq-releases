// La barra del Lienzo cabe entera en su portátil: ningún botón se queda fuera
// por la derecha.
//
// Salió del barrido de cortes (`barrido-cortes.js`, 2026-11-30): a 1229x650
// (su portátil, 1536 al 125 %), con la barra de proyectos abierta, la barra
// medía unos 1.380 px en un hueco de 930 y se perdían «Añadir», «Contar el
// tablero», el menú «Lienzo» (guardar y abrir un tablero) y la ayuda, sin forma
// de llegar a ellos.
//
// Mira, a 1229x650, 1440x800 y 1920x1000, en el modo «Todo» (el que más
// botones enseña): que el último botón de la barra (la ayuda «?») se ve
// entero, que la barra no tiene contenido escondido de lado y que el panel del
// trazo (`.canvas-props`) nace por debajo de la barra, no encima.
//
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/lienzo-barra-cabe.js
// Con `CSS_PRUEBA=<css>` se prueba una hoja antes de tocar `src/`.
async (page) => {
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const fotos = (process.env.TEMP || process.env.TMPDIR || ".").replace(/\\/g, "/");
  await page.goto("http://localhost:1420/");
  const doble = await page.evaluate(async () => (await import(`/scripts/laboratorio/doble-conserje.js?raw&t=${Date.now()}`)).default);
  await (0, eval)(doble)(page);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("adeorq-lang", "es");
      localStorage.setItem("adeorq-lienzo-modo", "todo");
    } catch { /* sin almacén */ }
  });
  const css = process.env.CSS_PRUEBA;

  for (const [ancho, alto] of [[1229, 650], [1440, 800], [1920, 1000]]) {
    await page.setViewportSize({ width: ancho, height: alto });
    await page.goto("http://localhost:1420/");
    if (css) await page.addStyleTag({ content: css });
    await page.locator('[data-tab="lienzo"]').waitFor({ state: "attached", timeout: 20000 });
    await page.evaluate(() => document.querySelector('[data-tab="lienzo"]').click());
    await page.locator(".canvas-bar").waitFor({ state: "visible", timeout: 5000 });
    // El modo «Todo», por si la clave guardada no es esa: es el de más botones.
    await page.locator(".cb-modo", { hasText: /^Todo$/ }).click().catch(() => {});
    // Con una herramienta de dibujo cogida sale el panel del trazo.
    await page.locator(".cb-tool").nth(2).click().catch(() => {});
    await page.waitForTimeout(500);
    const m = await page.evaluate(() => {
      const barra = document.querySelector(".canvas-bar");
      const rb = barra.getBoundingClientRect();
      const botones = [...barra.querySelectorAll("button")].filter((b) => b.offsetParent);
      const ultimo = botones[botones.length - 1];
      const ru = ultimo.getBoundingClientRect();
      const props = document.querySelector(".canvas-props")?.getBoundingClientRect();
      const grupos = [...barra.children].map((g) => Math.round(g.getBoundingClientRect().width));
      return {
        hueco: Math.round(rb.width),
        alto: Math.round(rb.height),
        escondido: barra.scrollWidth - barra.clientWidth,
        ultimo: ultimo.textContent.trim(),
        ultimoSeVe: ru.right <= Math.min(rb.right, innerWidth) + 0.5 && ru.left >= rb.left,
        fueraDeLaBarra: botones.filter((b) => b.getBoundingClientRect().right > rb.right + 0.5).length,
        propsDebajo: props ? props.top >= rb.bottom - 0.5 : null,
        grupos,
      };
    });
    pasos[`${ancho}x${alto}`] = m;
    await page.screenshot({ path: `${fotos}/lienzo-barra-${ancho}.png`, clip: { x: 0, y: 0, width: ancho, height: 160 } });
    debe(m.ultimo === "?" && m.ultimoSeVe, `${ancho}x${alto}: la ayuda «?» no se ve (${m.ultimo})`);
    debe(m.fueraDeLaBarra === 0 && m.escondido <= 1, `${ancho}x${alto}: ${m.fueraDeLaBarra} botones fuera de la barra, ${m.escondido} px escondidos`);
    debe(m.propsDebajo !== false, `${ancho}x${alto}: el panel del trazo tapa la barra`);
  }
  return { pasos, fallos };
}
