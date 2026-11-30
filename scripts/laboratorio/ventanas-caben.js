// Las ventanas de la app caben en la pantalla, con su título arriba y su botón
// a la vista: lo que no cabe rueda DENTRO de la ventana.
//
// Munir, 2026-11-30, con su Adeorq a 1920x1032: «esto está roto también», con
// «Abrir una sesión» en el paso 2 (Claude Code con sus diez clientes al lado,
// dos cuentas, las cajas y «cuántas a la vez») cortada por arriba y por abajo:
// el título pegado al borde y el botón «Open» medio fuera, sin forma de llegar
// a él. `.modal` no tenía alto máximo y el velo la centraba igual.
//
// Mira, con el doble de Tauri y en inglés (como su captura):
//   - a 1920x1000 (su monitor) el paso 2 cabe entero, sin rueda, también en español;
//   - a 1229x650 (su portátil al 125 %) y a 1440x800 la ventana no se sale,
//     el título y «Open» se ven, y el resumen de abajo se alcanza rodando;
//   - «Retomar» con 40 conversaciones tampoco se sale;
//   - una ventana cualquiera más alta que la pantalla (`.modal` de 2.000 px
//     dentro de su velo) se queda dentro y rueda: la red para las demás.
//
// Se lanza con vite en el 1420:
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/ventanas-caben.js
// Con `CSS_PRUEBA=<css>` se prueba una hoja antes de tocar `src/`.
// Deja fotos en %TEMP% (ventanas-caben-*.png). Devuelve { pasos, fallos }.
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
      localStorage.setItem("adeorq-lang", "en");
      localStorage.setItem(
        "adeorq-accounts",
        JSON.stringify({ accounts: [{ id: "segunda", label: "2da MAIN", dir: "C:\\cuentas\\segunda", provider: "claude" }] }),
      );
    } catch { /* sin almacén */ }
    // Lo que sale en su PC: todos los clientes, Ollama, Antigravity y Docker.
    const ids = ["claude", "codex", "gemini", "copilot", "opencode", "cursor", "pi", "kiro", "ollama"];
    window.__sesiones = Array.from({ length: 40 }, (_, i) => ({
      id: `vieja-${i}`, title: `Una conversación de antes, la número ${i + 1}`, cwd: "C:\\proyectos\\Vidorq",
      project: "Vidorq", hours: 400 + i, ago: `${17 + i} d`, live: false,
    }));
    const interno = window.__TAURI_INTERNALS__;
    const antes = interno.invoke;
    interno.invoke = (cmd, args) => {
      switch (cmd) {
        case "detect_clis":
          return Promise.resolve(args.exes.filter(([id]) => ids.includes(id)).map(([id, exe]) => ({ id, path: `C:\\bin\\${exe}.exe` })));
        case "find_agy": return Promise.resolve("C:\\bin\\agy.exe");
        case "ollama_models": return Promise.resolve(["qwen2.5:3b"]);
        case "cajas_disponibles": return Promise.resolve(true);
        case "plugin:path|resolve_directory": return Promise.resolve("C:\\Users\\Muni");
        default: return antes(cmd, args);
      }
    };
  });

  const css = process.env.CSS_PRUEBA;
  const abrirAsistente = async (ancho, alto) => {
    await page.setViewportSize({ width: ancho, height: alto });
    await page.goto("http://localhost:1420/");
    if (css) await page.addStyleTag({ content: css });
    await page.locator('[data-tab="cabina"]').waitFor({ state: "attached", timeout: 20000 });
    await page.evaluate(() => document.querySelector('[data-tab="cabina"]').click());
    await page.waitForTimeout(500);
    await page.locator(".rail-new:visible").first().click();
    await page.locator(".wizard").waitFor({ state: "visible", timeout: 5000 });
    await page.waitForTimeout(400);
  };

  /** Dónde queda la ventana y si su título y su botón principal se ven. */
  const medir = (boton) =>
    page.evaluate((boton) => {
      const w = document.querySelector(".modal-overlay .modal");
      const r = w.getBoundingClientRect();
      const dentro = (el) => {
        if (!el) return false;
        const b = el.getBoundingClientRect();
        return b.height > 0 && b.top >= r.top - 0.5 && b.bottom <= r.bottom + 0.5 && b.top >= 0 && b.bottom <= innerHeight;
      };
      const rueda = [w, ...w.querySelectorAll("*")].find((el) => {
        const s = getComputedStyle(el);
        return /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1 && !el.matches(".wiz-list");
      });
      const boton_ = [...w.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(boton));
      return {
        pantalla: `${innerWidth}x${innerHeight}`,
        arriba: Math.round(r.top),
        abajo: Math.round(innerHeight - r.bottom),
        ancho: Math.round(r.width),
        titulo: dentro(w.querySelector(".modal-title")),
        boton: dentro(boton_),
        rueda: rueda ? { clase: rueda.className, sobra: rueda.scrollHeight - rueda.clientHeight } : null,
      };
    }, boton);

  /** Rueda hasta abajo dentro de la ventana y mira si el último párrafo se ve. */
  const llegaAbajo = (selector) =>
    page.evaluate((selector) => {
      const w = document.querySelector(".modal-overlay .modal");
      for (const el of [w, ...w.querySelectorAll("*")]) el.scrollTop = el.scrollHeight;
      const ultimo = w.querySelector(selector);
      const b = ultimo?.getBoundingClientRect();
      return !!b && b.top >= 0 && b.bottom <= innerHeight;
    }, selector);

  const paso2 = async (ancho, alto, suelta = "loose", abrir = "Open") => {
    await abrirAsistente(ancho, alto);
    await page.locator(".wizard .wiz-alt", { hasText: suelta }).first().click({ timeout: 5000 });
    await page.locator(".wizard .wiz-summary").waitFor({ state: "visible", timeout: 5000 });
    await page.waitForTimeout(300);
    const m = await medir(abrir);
    m.abajoSeVe = await llegaAbajo(".wiz-summary");
    await page.screenshot({ path: `${fotos}/ventanas-caben-paso2-${ancho}x${alto}-${abrir}.png` });
    return m;
  };

  for (const [ancho, alto] of [[1920, 1000], [1440, 800], [1229, 650]]) {
    const m = await paso2(ancho, alto);
    pasos[`paso2 ${ancho}x${alto}`] = m;
    debe(m.arriba >= 8 && m.abajo >= 8, `${ancho}x${alto}: la ventana se sale (arriba ${m.arriba}, abajo ${m.abajo})`);
    debe(m.titulo, `${ancho}x${alto}: el título no se ve`);
    debe(m.boton, `${ancho}x${alto}: «Open» no se ve entero`);
    debe(m.abajoSeVe, `${ancho}x${alto}: el resumen de abajo no se alcanza`);
    if (ancho === 1920) debe(!m.rueda, `1920x1000: en su monitor el paso 2 rueda (${JSON.stringify(m.rueda)}) en vez de caber`);
  }

  // Retomar, con 40 conversaciones de antes, en el portátil.
  await abrirAsistente(1229, 650);
  await page.locator(".wizard .wiz-alt-ancho").click({ timeout: 5000 });
  await page.locator(".wizard .ret-item").first().waitFor({ state: "visible", timeout: 5000 });
  await page.waitForTimeout(300);
  pasos.retomar = await medir("Put");
  await page.screenshot({ path: `${fotos}/ventanas-caben-retomar.png` });
  debe(pasos.retomar.arriba >= 8 && pasos.retomar.abajo >= 8, `retomar: la ventana se sale (${JSON.stringify(pasos.retomar)})`);
  debe(pasos.retomar.boton, "retomar: su botón no se ve");

  // La red para las demás: cualquier `.modal` más alta que la pantalla.
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    const velo = document.createElement("div");
    velo.className = "modal-overlay";
    velo.innerHTML = `<div class="modal"><h3 class="modal-title">Alta</h3><div style="height:2000px"></div><div class="modal-actions"><button class="np-btn">OK</button></div></div>`;
    document.body.append(velo);
  });
  pasos.cualquiera = await medir("OK");
  pasos.cualquiera.abajoSeVe = await llegaAbajo(".modal-actions");
  debe(pasos.cualquiera.arriba >= 8 && pasos.cualquiera.abajo >= 8, `una ventana alta se sale (${JSON.stringify(pasos.cualquiera)})`);
  debe(pasos.cualquiera.abajoSeVe, "una ventana alta no deja llegar a sus botones");

  // Y en español, que alarga las frases: en su monitor sigue cabiendo entero.
  await page.addInitScript(() => {
    try { localStorage.setItem("adeorq-lang", "es"); } catch { /* sin almacén */ }
  });
  const es = await paso2(1920, 1000, "Suelta", "Abrir");
  pasos["paso2 1920x1000 es"] = es;
  debe(es.arriba >= 8 && es.abajo >= 8 && es.titulo && es.boton, `en español la ventana se sale (${JSON.stringify(es)})`);
  debe(!es.rueda, `en español, en su monitor el paso 2 rueda (${JSON.stringify(es.rueda)})`);

  return { pasos, fallos };
}
