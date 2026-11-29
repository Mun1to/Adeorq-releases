// ¿Se ve en qué terminal de la Cabina estás? Contado en píxeles de la pantalla,
// en los cuatro estilos y con cada estado del aro.
//
//   node node_modules/vite/bin/vite.js --port 1420 --strictPort --host 127.0.0.1
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/terminal-elegida.js
//   (con FOTO=<carpeta>, la rejilla de cada caso con la primera elegida)
//
// Munir, 2026-11-29: «ahora cuando estoy encima de una terminal o selecciono
// una terminal no se nota en qué terminal selecciono». El foco era un contorno
// claro en el aro (`.pane-aro`, `05-cabina.css`) SOLO sin estado, y una
// terminal casi siempre tiene uno (trabajando, terminó o te necesita): con él,
// lo único que cambiaba al elegirla era su cabecera, del 32 al 46 % de su color.
//
// Cómo se mide: la misma terminal fotografiada elegida y sin elegir (elegida la
// de al lado), con el mismo estado en las cuatro. Para cada punto del contorno
// se mira cuánto cambia el brillo en sus primeros 6 px hacia dentro, y se exige
// que cambie de verdad (40 de 255) en casi todo el contorno (el 75 %; el resto
// son las esquinas y el tramo de «trabajando», que tapa lo que pasa por debajo).
// Y lo mismo, más suave (20 de 255), con el ratón encima de una sin elegir.
//
// Con su propio doble de Tauri, como `terminales-pegadas.js`. Devuelve
// { medidas, fallos }.
async (page) => {
  const ORIGEN = /^https?:/.test(page.url()) ? new URL(page.url()).origin : "http://127.0.0.1:1420";
  const ESTILOS = ["cristal", "terminal", "consola", "liso"];
  const ESTADOS = ["", "trabaja", "termino", "necesita"];
  const FOTO = globalThis.process?.env?.FOTO;
  const TEMA = globalThis.process?.env?.TEMA;
  const ELEGIDA = { umbral: 40, cubre: 0.75 };
  const ENCIMA = { umbral: 20, cubre: 0.75 };
  const fallos = [];
  const medidas = {};

  await page.addInitScript((tema) => {
    if (tema) {
      localStorage.setItem("adeorq-theme", tema);
      localStorage.setItem("adeorq-tema-sistema", JSON.stringify({ activo: false, oscuro: tema, claro: "papel" }));
    }
    localStorage.setItem("adeorq-lang", "es");
    localStorage.setItem("adeorq-perfil", JSON.stringify({ hecho: true, clis: ["claude"] }));
    localStorage.setItem(
      "adeorq-layout",
      JSON.stringify({
        panes: ["Uno", "Dos", "Tres", "Cuatro"].map((name) => ({ name, cwd: "C:\\proyectos\\Adeorq" })),
        cols: [
          { w: 0.5, hs: [1, 1], idx: [0, 1] },
          { w: 0.5, hs: [1, 1], idx: [2, 3] },
        ],
        ocultos: [],
      }),
    );
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    const contestar = (cmd, args) => {
      switch (cmd) {
        case "plugin:event|listen":
          return args.handler;
        case "plugin:event|unlisten":
        case "pty_spawn":
        case "pty_resize":
        case "pty_write":
          return null;
        case "list_projects":
          return [{ name: "Adeorq", path: "C:\\proyectos\\Adeorq", hasGit: true }];
        default:
          throw new Error(`sin doble: ${cmd}`);
      }
    };
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      value: {
        invoke: (cmd, args) => Promise.resolve().then(() => contestar(cmd, args)),
        transformCallback: (cb) => {
          const id = Math.floor(Math.random() * 1e9);
          window[`_${id}`] = cb;
          return id;
        },
        convertFileSrc: (ruta) => ruta,
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      },
    });
  }, TEMA ?? "");

  /** Todas con el mismo estado, y elegida solo la `n` (o ninguna con -1). */
  const poner = (estado, n) =>
    page.evaluate(
      ([estado, n]) => {
        [...document.querySelectorAll(".grid > .pane")].forEach((p, i) => {
          if (estado) p.setAttribute("data-estado", estado);
          else p.removeAttribute("data-estado");
          p.setAttribute("data-focused", i === n ? "true" : "false");
        });
      },
      [estado, n],
    );
  const caja = (n) =>
    page.evaluate((n) => {
      const r = document.querySelectorAll(".grid > .pane")[n].getBoundingClientRect();
      return { x: Math.floor(r.left) - 2, y: Math.floor(r.top) - 2, width: Math.ceil(r.width) + 4, height: Math.ceil(r.height) + 4 };
    }, n);
  const foto = async (n) => {
    await page.waitForTimeout(120);
    const png = await page.screenshot({ clip: await caja(n), animations: "disabled", caret: "hide" });
    return png.toString("base64");
  };
  // Cuánto del contorno cambia de brillo entre las dos fotos (en la página).
  const contorno = (a, b, umbral) =>
    page.evaluate(
      async ([a, b, umbral]) => {
        const leer = async (b64) => {
          const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
          const cv = new OffscreenCanvas(bmp.width, bmp.height);
          const cx = cv.getContext("2d");
          cx.drawImage(bmp, 0, 0);
          return cx.getImageData(0, 0, bmp.width, bmp.height);
        };
        const [p, q] = await Promise.all([a, b].map(leer));
        const w = Math.min(p.width, q.width);
        const h = Math.min(p.height, q.height);
        const luz = (img, x, y) => {
          const i = (y * img.width + x) * 4;
          return 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2];
        };
        const cambio = (x, y) => Math.abs(luz(p, x, y) - luz(q, x, y));
        // El panel empieza a 2 px del borde de la foto; las esquinas (14 px) no cuentan.
        const M = 2;
        const ESQ = 14;
        const HONDO = 6;
        let total = 0;
        let cambia = 0;
        let maximo = 0;
        const punto = (f) => {
          let m = 0;
          for (let d = 0; d < HONDO; d++) m = Math.max(m, f(d));
          total++;
          maximo = Math.max(maximo, m);
          if (m >= umbral) cambia++;
        };
        for (let x = M + ESQ; x < w - M - ESQ; x++) {
          punto((d) => cambio(x, M + d));
          punto((d) => cambio(x, h - 1 - M - d));
        }
        for (let y = M + ESQ; y < h - M - ESQ; y++) {
          punto((d) => cambio(M + d, y));
          punto((d) => cambio(w - 1 - M - d, y));
        }
        return { cubre: +(cambia / total).toFixed(3), maximo: Math.round(maximo) };
      },
      [a, b, umbral],
    );

  await page.goto(`${ORIGEN}/`);
  for (const estilo of ESTILOS) {
    await page.evaluate((estilo) => {
      if (estilo === "cristal") localStorage.removeItem("adeorq-aspecto");
      else localStorage.setItem("adeorq-aspecto", estilo);
    }, estilo);
    await page.reload();
    const tab = page.locator('[data-tab="cabina"]');
    await tab.waitFor({ timeout: 20000 });
    await tab.click();
    const salieron = await page
      .waitForFunction(() => document.querySelectorAll(".grid > .pane .xterm-screen").length >= 4, null, { timeout: 15000 })
      .then(
        () => true,
        () => false,
      );
    if (!salieron) {
      fallos.push(`${estilo}: no salieron las cuatro terminales (el banco no ha medido)`);
      continue;
    }
    await page.waitForTimeout(600);
    const fuera = await page.evaluate(() => {
      const r = document.querySelector(".grid").getBoundingClientRect();
      return { x: Math.max(2, r.left - 40), y: 4 };
    });
    for (const estado of ESTADOS) {
      const caso = `${estilo} ${estado || "sin estado"}`;
      await page.mouse.move(fuera.x, fuera.y);
      await poner(estado, 0);
      const elegida = await foto(0);
      if (FOTO) {
        const g = await page.locator(".grid").boundingBox();
        await page.screenshot({ path: `${FOTO}/${estilo}-${estado || "nada"}.png`, clip: g, animations: "disabled", caret: "hide" });
      }
      await poner(estado, 1);
      const otra = await foto(0);
      const e = await contorno(elegida, otra, ELEGIDA.umbral);
      // El ratón encima de la tercera, sin elegirla (la elegida es la segunda).
      const sinRaton = await foto(2);
      const c = await caja(2);
      await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
      const conRaton = await foto(2);
      await page.mouse.move(fuera.x, fuera.y);
      const r = await contorno(conRaton, sinRaton, ENCIMA.umbral);
      medidas[caso] = { elegida: e, encima: r };
      if (e.cubre < ELEGIDA.cubre)
        fallos.push(`${caso}: elegirla cambia solo el ${Math.round(e.cubre * 100)} % de su contorno (máximo ${e.maximo} de brillo); no se ve cuál es`);
      if (r.cubre < ENCIMA.cubre)
        fallos.push(`${caso}: con el ratón encima cambia solo el ${Math.round(r.cubre * 100)} % de su contorno (máximo ${r.maximo})`);
    }
  }
  return { medidas, fallos };
}
