// El buscador del panel de Archivos (`BuscadorArchivos.tsx`). Munir, 2026-12-08:
// «y en archivos que se puedan buscar archivos de manera rápida en un buscador».
//
// Siembra un proyecto con su lista de archivos (`window.__nombres`, lo que da
// `listar_nombres`), abre la cara de Archivos y comprueba:
//
//   la lista     se pide UNA vez al entrar en la caja, y escribir no la vuelve a pedir;
//   el orden     «tp tsx» da TerminalPane.tsx primero, con su carpeta y su letra de git;
//   el árbol     buscando se tapa sin desmontarse, y Escape lo devuelve;
//   el teclado   flecha abajo y Enter abren el segundo, con su ruta entera;
//   lo que no    sin nada que encaje, lo dice;
//   la tecla     con veinte mil archivos, lo que tarda cada letra en pintarse (se imprime);
//   la casa      los detectores de cárceles y mayúsculas, sobre la barra buscando.
//
// Se lanza sobre el doble (`doble-conserje.js`) con `pnpm dev` en marcha:
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/doble-conserje.js scripts/laboratorio/archivos-buscar.js
// o con el MCP de Playwright, este guion después del doble en la misma página.
async (page) => {
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  await page.addInitScript(() => {
    try {
      localStorage.setItem("adeorq-lateral", "archivos");
      localStorage.setItem("adeorq-layout", JSON.stringify({
        panes: [{ name: "Web · consola", cwd: "C:\\proyectos\\Web" }],
        cols: [{ w: 1, hs: [1], idx: [0] }],
        ocultos: [],
      }));
    } catch { /* sin almacenamiento */ }
  });
  await page.goto("http://localhost:1420/");
  await page.waitForTimeout(4000);
  await page.locator('[data-tab="cabina"]').first().click();
  await page.waitForTimeout(600);
  await page.locator("[data-pane-id]").first().click({ position: { x: 60, y: 60 } });
  await page.waitForTimeout(800);
  const raiz = await page.locator(".arch-raiz").first().getAttribute("data-tip");
  await page.evaluate((R) => {
    window.__carpetas = { [R]: [{ nombre: "docs", carpeta: true }, { nombre: "src", carpeta: true }, { nombre: "README.md" }] };
    window.__git = {
      git: true,
      cambios: [
        { ruta: `${R}\\src\\components\\TerminalPane.tsx`, estado: "M", cuando: Date.now() - 60_000 },
        // Borrado mientras buscas: la lista lo trae aún, y git ya dice D.
        { ruta: `${R}\\src\\lib\\viejo.ts`, estado: "D", cuando: Date.now() - 60_000 },
      ],
    };
    window.__nombres = [
      "README.md",
      "package.json",
      "src/App.tsx",
      "src/lib/pty.ts",
      "src/lib/paleta.ts",
      "src/components/Paleta.tsx",
      "src/components/TerminalPane.tsx",
      "src/components/LayoutPicker.tsx",
      "src-tauri/src/pty.rs",
      "docs/contexto/terminales.md",
      "src/estilos/27-paleta.css",
      "src/lib/viejo.ts",
    ];
  }, raiz);
  // Otra cara y vuelta, para que el árbol lea ya con la siembra puesta.
  await page.locator('.franja-btn[data-tip="Ocultar panel"]').first().click();
  await page.waitForTimeout(300);
  await page.locator('.franja-btn[data-tip="Archivos"]').first().click();
  await page.waitForTimeout(1500);

  const caja = page.locator(".arch-buscar-campo");
  const pedidas = () => page.evaluate(() => window.__llamadas.filter(([c]) => c === "listar_nombres").length);
  const filas = () =>
    page.locator(".arch-hallados .arch-fila").evaluateAll((bs) =>
      bs.map((b) => [b.querySelector(".arch-nom")?.textContent, b.querySelector(".arch-donde")?.textContent ?? "", b.querySelector(".arch-letra")?.textContent ?? "", b.getAttribute("data-estado") ?? ""].join("|")),
    );
  const tapado = () =>
    page.evaluate(() => ({
      arbol: getComputedStyle(document.querySelector(".arch-arbol")).visibility,
      filasDelArbol: document.querySelectorAll(".arch-arbol .arch-fila").length,
      hallados: document.querySelector(".arch-hallados") ? getComputedStyle(document.querySelector(".arch-hallados")).visibility : null,
    }));

  // 1. La caja, y la lista solo al entrar en ella.
  pasos.placeholder = await caja.getAttribute("placeholder");
  debe(pasos.placeholder === "Buscar un archivo", `la caja dice qué busca («${pasos.placeholder}»)`);
  pasos.antes = await pedidas();
  debe(pasos.antes === 0, `sin entrar en la caja no se pide la lista (${pasos.antes})`);
  await caja.click();
  await page.waitForTimeout(300);
  pasos.alEntrar = await pedidas();
  debe(pasos.alEntrar === 1, `al entrar se pide una vez (${pasos.alEntrar})`);

  // 2. Trozos sueltos, el mejor arriba, con su carpeta y su letra de git.
  await page.keyboard.type("tp tsx", { delay: 40 });
  await page.waitForTimeout(250);
  pasos.tpTsx = await filas();
  debe(pasos.tpTsx[0] === "TerminalPane.tsx|src/components|M|cambiado" && /^LayoutPicker\.tsx/.test(pasos.tpTsx[1] ?? ""), `«tp tsx» da TerminalPane primero (${pasos.tpTsx.join(" · ")})`);
  pasos.alEscribir = await pedidas();
  debe(pasos.alEscribir === 1, `escribir no vuelve a pedir la lista (${pasos.alEscribir})`);
  pasos.buscando = await tapado();
  debe(pasos.buscando.arbol === "hidden" && pasos.buscando.filasDelArbol > 0 && pasos.buscando.hallados === "visible", `el árbol se tapa sin desmontarse (${JSON.stringify(pasos.buscando)})`);

  // 3. Flecha abajo y Enter abren el segundo, con su ruta entera, y queda marcado.
  await caja.fill("pal");
  await page.waitForTimeout(200);
  pasos.pal = (await filas()).map((f) => f.split("|")[0]);
  debe(pasos.pal.join(" ") === "paleta.ts Paleta.tsx 27-paleta.css", `«pal», por el nombre (${pasos.pal.join(" ")})`);
  await page.keyboard.press("ArrowDown");
  pasos.marcada = await page.locator(".arch-hallados .arch-fila[data-marcada] .arch-nom").textContent();
  debe(pasos.marcada === "Paleta.tsx", `la flecha marca la segunda («${pasos.marcada}»)`);
  await page.evaluate(() => { window.__desde = window.__llamadas.length; });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1200);
  pasos.leido = await page.evaluate(() => window.__llamadas.slice(window.__desde).filter(([c]) => c === "leer_archivo").map(([, a]) => a.ruta));
  debe(pasos.leido.includes(`${raiz}\\src\\components\\Paleta.tsx`), `Enter la abre con su ruta entera (${pasos.leido})`);
  pasos.abierta = await page.locator('.arch-hallados .arch-fila[data-on="true"] .arch-nom').textContent().catch(() => null);
  debe(pasos.abierta === "Paleta.tsx", `la abierta queda marcada como en el árbol («${pasos.abierta}»)`);
  await page.screenshot({ path: ".playwright-mcp/archivos-buscar.png", animations: "disabled" });
  // La carpeta va pegada detrás del nombre, sin hueco en medio.
  pasos.pegada = await page.locator(".arch-hallados .arch-fila").first().evaluate((b) => {
    const nom = b.querySelector(".arch-nom").getBoundingClientRect();
    const donde = b.querySelector(".arch-donde").getBoundingClientRect();
    return Math.round(donde.left - nom.right);
  });
  debe(pasos.pegada >= 0 && pasos.pegada <= 8, `la carpeta, pegada al nombre (${pasos.pegada} px entre los dos)`);

  // El clic derecho de lo encontrado: el del árbol, sin renombrar ni tirar
  // (eso se hace en el árbol, que está plegado mientras buscas).
  await page.locator(".arch-hallados .arch-fila").first().click({ button: "right" });
  await page.locator(".ctx-menu").waitFor({ timeout: 3000 });
  pasos.menu = (await page.locator(".ctx-menu").innerText()).replace(/\s+/g, " ");
  debe(/Copiar ruta relativa/.test(pasos.menu) && /Abrir/.test(pasos.menu) && !/Renombrar|papelera/.test(pasos.menu), `el menú de un resultado («${pasos.menu}»)`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);

  // Borrado mientras buscabas: sale con su D, pero ni el clic ni Enter lo abren.
  await caja.fill("viejo");
  await page.waitForTimeout(200);
  pasos.viejo = await filas();
  await page.evaluate(() => { window.__desde = window.__llamadas.length; });
  await page.locator(".arch-hallados .arch-fila").first().click();
  await caja.press("Enter");
  await page.waitForTimeout(600);
  pasos.viejoAbierto = await page.evaluate(() => window.__llamadas.slice(window.__desde).filter(([c]) => c === "leer_archivo").length);
  debe(pasos.viejo[0] === "viejo.ts|src/lib|D|borrado" && pasos.viejoAbierto === 0, `un borrado no se abre (${pasos.viejo} · ${pasos.viejoAbierto} lecturas)`);

  // 4. Escape vuelve al árbol, otro Escape sale de la caja, y Enter con la caja vacía no abre nada.
  await caja.click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  pasos.vuelta = { q: await caja.inputValue(), ...(await tapado()) };
  debe(pasos.vuelta.q === "" && pasos.vuelta.arbol === "visible" && pasos.vuelta.hallados === null, `Escape vuelve al árbol (${JSON.stringify(pasos.vuelta)})`);
  await page.evaluate(() => { window.__desde = window.__llamadas.length; });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  pasos.vaciaAbre = await page.evaluate(() => window.__llamadas.slice(window.__desde).filter(([c]) => c === "leer_archivo").length);
  debe(pasos.vaciaAbre === 0, `Enter con la caja vacía no abre nada (${pasos.vaciaAbre})`);
  await page.keyboard.press("Escape");
  pasos.fuera = await page.evaluate(() => document.activeElement?.className ?? "");
  debe(pasos.fuera !== "arch-buscar-campo", `otro Escape sale de la caja («${pasos.fuera}»)`);

  // 5. Sin nada que encaje, lo dice. Y al volver a entrar se pide otra vez:
  // un agente crea y borra archivos.
  const antesDeVolver = await pedidas();
  await caja.click();
  await page.keyboard.type("zzqq");
  await page.waitForTimeout(200);
  pasos.nada = await page.locator(".arch-hallados p.arch-vacio").textContent().catch(() => null);
  debe(pasos.nada === "Ningún archivo encaja con lo escrito.", `sin nada, lo dice («${pasos.nada}»)`);
  pasos.alVolver = (await pedidas()) - antesDeVolver;
  debe(pasos.alVolver === 1, `al volver a entrar se pide otra vez, una (${pasos.alVolver})`);

  // 6. Los detectores de la casa, sobre la barra buscando.
  await caja.fill("tp");
  await page.waitForTimeout(200);
  for (const detector of ["carceles.js", "mayusculas.js"]) {
    const src = (await page.evaluate(async (n) => (await import(`/scripts/laboratorio/${n}?raw&t=${Date.now()}`)).default, detector))
      .replace('document.querySelectorAll("body *")', 'document.querySelectorAll(".lateral, .lateral *")');
    const r = await (0, eval)(src)(page);
    debe(r.fallos.length === 0, `${detector}: ${r.fallos.join(" | ")}`);
  }

  // 7. Lo que tarda cada letra en la interfaz (React en desarrollo, más lento que
  // la app publicada), con 1.500 archivos (el proyecto más grande de C:\proyectos,
  // medido el 2026-12-08) y con veinte mil (el tope de Rust), la peor letra:
  // `caja`, hasta que la letra está en la caja; `lista`, hasta que la lista enseña
  // lo de esa letra (`data-q`, que va un paso por detrás: `useDeferredValue`).
  pasos.teclas = {};
  for (const cuantos of [1500, 20_000]) {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.evaluate((n) => {
      window.__nombres = Array.from({ length: n }, (_, i) => `src/mod${i % 300}/parte${i % 7}/Archivo${i}${["Panel.tsx", "pty.rs", "lista.ts", "Notas.md"][i % 4]}`);
    }, cuantos);
    await caja.click();
    await page.waitForTimeout(800);
    const teclas = await page.evaluate(async () => {
      const el = document.querySelector(".arch-buscar-campo");
      const poner = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const fuera = [];
      for (const q of ["a", "ar", "arc", "arch", "archi", "archiv", "archivo", "archivo1", "archivo12", "archivo12 p"]) {
        const t0 = performance.now();
        poner.call(el, q);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        const caja = performance.now() - t0;
        while (document.querySelector(".arch-hallados")?.getAttribute("data-q") !== q && performance.now() - t0 < 2000) {
          await new Promise((r) => setTimeout(r, 0));
        }
        fuera.push({ caja, lista: performance.now() - t0 });
        await new Promise((r) => requestAnimationFrame(() => r()));
      }
      return fuera;
    });
    const peor = (k) => Math.round(Math.max(...teclas.map((t) => t[k])) * 10) / 10;
    pasos.teclas[cuantos] = { caja: peor("caja"), lista: peor("lista"), filas: await page.locator(".arch-hallados .arch-fila").count() };
    debe(pasos.teclas[cuantos].filas > 0, `con ${cuantos} también salen`);
  }
  return { pasos, fallos };
}
