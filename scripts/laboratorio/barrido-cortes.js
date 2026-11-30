// Barrido de lo que sale cortado sin forma de llegar a ello, pestaña por
// pestaña, a 1920x1000 (su monitor) y 1229x650 (su portátil al 125 %).
//
// Nació con «Abrir una sesión» cortada por arriba y por abajo (Munir,
// 2026-11-30: «hay muchas cosas rotas al parecer, arréglalo todo»): en vez de
// esperar a la captura de cada una, se buscan las de su misma familia.
//
// Por cada vista mira tres cosas:
//   - `pagina`: la página entera rueda de lado (algo más ancho que la ventana);
//   - `cortes`: una caja que esconde su contenido (`overflow: hidden/clip`) con
//     texto que no cabe y no rueda, más de 4 px; los puntos suspensivos y el
//     recorte de líneas a propósito no cuentan, ni lo de dentro de un xterm;
//   - `fuera`: algo visible y fijo o flotante que se sale de la ventana.
// No juzga: lista. Lo que salga se mira en la foto (%TEMP%\barrido-*.png).
//
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/barrido-cortes.js
async (page) => {
  const fotos = (process.env.TEMP || process.env.TMPDIR || ".").replace(/\\/g, "/");
  await page.goto("http://localhost:1420/");
  const doble = await page.evaluate(async () => (await import(`/scripts/laboratorio/doble-conserje.js?raw&t=${Date.now()}`)).default);
  await (0, eval)(doble)(page);
  await page.addInitScript(() => {
    try { localStorage.setItem("adeorq-lang", "en"); } catch { /* sin almacén */ }
  });

  const medir = () =>
    page.evaluate(() => {
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        // De 1 px es texto solo para el lector de pantalla (`.cb-txt` apretada).
        if (r.width < 2 || r.height < 2) return null;
        const s = getComputedStyle(el);
        if (s.visibility === "hidden" || Number(s.opacity) === 0) return null;
        return r;
      };
      const nombre = (el) => `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).slice(0, 3).join(".")}`;
      const cortes = [];
      const fuera = [];
      for (const el of document.querySelectorAll("body *")) {
        if (el.closest(".xterm, canvas, svg, video, img, .modal-overlay[hidden]")) continue;
        const r = visible(el);
        if (!r) continue;
        const s = getComputedStyle(el);
        const escondeY = /(hidden|clip)/.test(s.overflowY) && el.scrollHeight - el.clientHeight > 4;
        const escondeX = /(hidden|clip)/.test(s.overflowX) && el.scrollWidth - el.clientWidth > 4;
        const aproposito = s.textOverflow === "ellipsis" || s.webkitLineClamp !== "none" && s.webkitLineClamp !== "";
        if ((escondeY || escondeX) && !aproposito && (el.innerText ?? "").trim()) {
          cortes.push({ el: nombre(el), y: el.scrollHeight - el.clientHeight, x: el.scrollWidth - el.clientWidth, texto: el.innerText.trim().slice(0, 50) });
        }
        if (/(fixed|absolute)/.test(s.position) && (r.left < -2 || r.top < -2 || r.right > innerWidth + 2 || r.bottom > innerHeight + 2)) {
          if ((el.innerText ?? "").trim()) fuera.push({ el: nombre(el), r: [r.left, r.top, r.right, r.bottom].map(Math.round) });
        }
      }
      const raiz = document.scrollingElement;
      return {
        pagina: raiz.scrollWidth > innerWidth + 1 ? raiz.scrollWidth - innerWidth : 0,
        cortes: cortes.slice(0, 25),
        fuera: fuera.slice(0, 15),
      };
    });

  const vistas = ["panel", "cabina", "chat", "decisiones", "lienzo", "perfil", "ajustes"];
  const delPerfil = ["Accounts", "Agenda", "Memory", "Commands"];
  const ajustes = ["Look", "Terminals", "Notifications", "Health", "Shortcuts", "Local model", "Discord", "Mobile", "Bots", "Mods", "Help", "Adeorq"];
  const informe = {};

  for (const [ancho, alto] of [[1920, 1000], [1229, 650]]) {
    await page.setViewportSize({ width: ancho, height: alto });
    await page.goto("http://localhost:1420/");
    await page.locator('[data-tab="cabina"]').waitFor({ state: "attached", timeout: 20000 });
    await page.waitForTimeout(800);
    const anotar = async (que) => {
      await page.waitForTimeout(700);
      const m = await medir();
      if (m.pagina || m.cortes.length || m.fuera.length) informe[`${que} ${ancho}x${alto}`] = m;
      await page.screenshot({ path: `${fotos}/barrido-${que.replace(/\W+/g, "-")}-${ancho}.png` });
    };
    for (const v of vistas) {
      await page.evaluate((v) => document.querySelector(`[data-tab="${v}"]`)?.click(), v);
      await anotar(v);
    }
    for (const v of delPerfil) {
      await page.keyboard.press("Control+k");
      await page.waitForTimeout(300);
      await page.keyboard.type(v);
      await page.waitForTimeout(300);
      await page.keyboard.press("Enter");
      await anotar(v.toLowerCase());
    }
    await page.evaluate(() => document.querySelector('[data-tab="ajustes"]')?.click());
    await page.waitForTimeout(500);
    for (const s of ajustes) {
      const boton = page.locator(".settings-nav button, .ajustes-nav button, nav button", { hasText: new RegExp(`^${s}$`) }).first();
      if (!(await boton.count())) { informe[`ajustes ${s} ${ancho}`] = "sin botón"; continue; }
      await boton.click().catch(() => {});
      await anotar(`ajustes-${s}`);
    }
  }
  return { informe, fallos: [] };
}
