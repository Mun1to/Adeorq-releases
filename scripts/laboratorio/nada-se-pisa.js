// Nada se pisa, y una ventana es de la ventana, no de la caja donde nace.
//
// Munir, 2026-12-08, con dos capturas de la barra de sesiones estrecha: los
// botones «⋯» y la papelera de una sesión montados uno encima del otro, y la
// ventana de «Borrar la sesión» metida en el ancho de la barra, con el título
// partido en dos renglones. «Haz una estructura general para que no vuelva a
// pasar, que se estructuren y se ajusten bien las cosas.»
//
// Dos fallos con la misma raíz: algo que se colocaba suponiendo lo que medía
// lo de al lado.
//   - Los dos botones flotaban cada uno por su cuenta, el «⋯» a 36 px del
//     borde porque la papelera «mide 32». Medía 45, y se pisaban 13 px. Ahora
//     flotan juntos dentro de una caja (`.sess-acciones`), y la caja mide lo
//     que midan ellos.
//   - El velo de una ventana es `position: fixed`, pero un antepasado con
//     `backdrop-filter`, `filter` o `transform` (la barra de cristal) se queda
//     con él: medía 223x858, lo de la barra. Ahora toda ventana sale por
//     `components/Velo.tsx`, que la cuelga de `document.body`.
//
// Mira, con el doble de Tauri, en inglés (como sus capturas), con la barra al
// mínimo (224 px) y en los cuatro estilos (Cristal, Terminal, Consola, Liso):
//   - en cada fila de la barra con el ratón encima (la sesión y cada proyecto)
//     y en la cabecera de una terminal abierta, ningún botón visible pisa a
//     otro y ninguno se sale de su fila;
//   - «Borrar la sesión» desde la papelera de la fila: el velo tapa la ventana
//     entera y la ventana mide lo de siempre (480 px), centrada;
//   - en Cristal, además, la misma ventana desde la cabecera de una terminal de
//     la Cabina y desde una del lienzo.
//
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/doble-conserje.js scripts/laboratorio/nada-se-pisa.js
// Con `FOTOS=<carpeta>` deja las fotos ahí y no en %TEMP%. Devuelve { pasos, fallos }.
async (page) => {
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const fotos = (process.env.FOTOS || process.env.TEMP || process.env.TMPDIR || ".").replace(/\\/g, "/");
  const SID = "bbbb1111-2222-4333-8444-555555555555";
  const SID2 = "cccc1111-2222-4333-8444-555555555555";
  const fila = `[data-sesion="${SID}"]:visible`;

  await page.addInitScript(([sid, sid2]) => {
    try {
      localStorage.setItem("adeorq-lang", "en");
      localStorage.setItem("adeorq-sidebar-w", "224");
    } catch { /* sin almacén */ }
    window.__sesiones.push({ id: sid, cwd: "C:\\proyectos\\Adeorq", title: "Desbloqueo de cuenta Axiom para SOL", project: "Adeorq", live: false, estado: "lista", hours: 1 });
    window.__sesiones.push({ id: sid2, cwd: "C:\\proyectos\\Adeorq", title: "Probar Linux en WSL", project: "Adeorq", live: false, estado: "lista", hours: 2 });
  }, [SID, SID2]);

  // Los botones visibles de una caja, con la suya. El botón grande de una fila
  // (`.session`, `.project-main`) no cuenta: los demás flotan encima a propósito.
  const botonesDe = (marca) => page.evaluate((m) => {
    const caja = document.querySelector(`[data-banco="${m}"]`);
    if (!caja) return null;
    const medir = (e) => { const b = e.getBoundingClientRect(); return { x: b.left, r: b.right, y: b.top, b: b.bottom }; };
    const visibles = [...caja.querySelectorAll("button")].filter((b) => {
      if (b.matches(".session, .project-main")) return false;
      const cs = getComputedStyle(b);
      const c = b.getBoundingClientRect();
      return cs.visibility !== "hidden" && cs.display !== "none" && c.width > 0 && c.height > 0;
    });
    return { caja: medir(caja), botones: visibles.map((b) => ({ cual: b.className || b.textContent.trim().slice(0, 12), ...medir(b) })) };
  }, marca);

  const pisados = (m) => {
    const malos = [];
    for (let i = 0; i < m.botones.length; i++) {
      const a = m.botones[i];
      if (a.x < m.caja.x - 0.5 || a.r > m.caja.r + 0.5) malos.push(`«${a.cual}» se sale de su fila`);
      for (let j = i + 1; j < m.botones.length; j++) {
        const b = m.botones[j];
        const ancho = Math.min(a.r, b.r) - Math.max(a.x, b.x);
        const alto = Math.min(a.b, b.b) - Math.max(a.y, b.y);
        if (ancho > 0.5 && alto > 0.5) malos.push(`«${a.cual}» y «${b.cual}» se pisan ${ancho.toFixed(1)} px`);
      }
    }
    return malos;
  };

  // Pasa el ratón por encima de un elemento visible y mide su caja.
  const revisarCaja = async (locator, marca, donde) => {
    if (!(await locator.count())) return null;
    await locator.first().evaluate((e, m) => e.setAttribute("data-banco", m), marca);
    await locator.first().hover({ force: true });
    await page.waitForTimeout(250);
    const m = await botonesDe(marca);
    for (const x of m ? pisados(m) : []) fallos.push(`${donde}: ${x}`);
    return m;
  };

  const ventana = () => page.evaluate(() => {
    const velo = document.querySelector(".modal-overlay");
    const caja = velo?.querySelector(".modal");
    if (!velo || !caja) return null;
    const v = velo.getBoundingClientRect();
    const c = caja.getBoundingClientRect();
    return {
      velo: { x: Math.round(v.left), y: Math.round(v.top), w: Math.round(v.width), h: Math.round(v.height) },
      ventana: { w: Math.round(c.width), centro: Math.round(c.left + c.width / 2) },
      pantalla: { w: innerWidth, h: innerHeight },
    };
  });
  const juzgar = (v, donde) => {
    if (!v) { fallos.push(`${donde}: la ventana no se abrió`); return; }
    const esperado = Math.min(480, v.pantalla.w - 60);
    debe(v.velo.x === 0 && v.velo.y === 0 && v.velo.w === v.pantalla.w && v.velo.h === v.pantalla.h,
      `${donde}: el velo no tapa la ventana entera (${v.velo.w}x${v.velo.h} en ${v.velo.x},${v.velo.y}; la pantalla es ${v.pantalla.w}x${v.pantalla.h})`);
    debe(Math.abs(v.ventana.w - esperado) <= 1, `${donde}: la ventana mide ${v.ventana.w} px y no ${esperado}`);
    debe(Math.abs(v.ventana.centro - v.pantalla.w / 2) <= 2, `${donde}: la ventana no está centrada (su centro en ${v.ventana.centro}, el de la pantalla en ${v.pantalla.w / 2})`);
  };
  const cerrarVentana = async () => {
    if (await page.locator(".modal-overlay .modal-cancel").count()) {
      await page.locator(".modal-overlay .modal-cancel").first().click();
      await page.waitForTimeout(200);
    }
  };

  const ESTILOS = ["cristal", "terminal", "consola", "liso"];
  for (const estilo of ESTILOS) {
    await page.goto("http://localhost:1420/");
    await page.evaluate((e) => localStorage.setItem("adeorq-aspecto", e), estilo);
    await page.reload();
    await page.waitForTimeout(3500);
    // La app abre en el Panel; la barra de sesiones vive en la Cabina.
    await page.locator('[data-tab="cabina"]').first().click();
    await page.waitForTimeout(800);
    if (!(await page.locator(fila).count())) {
      await page.locator(".sidebar .project-main:visible", { hasText: "Adeorq" }).first().click();
      await page.waitForTimeout(700);
    }
    const p = (pasos[estilo] = {});

    // 1. Las filas de la barra, con el ratón encima.
    p.filaSesion = await revisarCaja(page.locator(fila), "sesion", `${estilo}, fila de sesión`);
    debe(p.filaSesion && p.filaSesion.botones.length >= 2, `${estilo}: la fila de la sesión no enseña sus botones al pasar el ratón`);
    if (p.filaSesion) {
      await page.screenshot({ path: `${fotos}/nada-se-pisa-${estilo}-fila.png`, clip: { x: 0, y: Math.max(0, p.filaSesion.caja.y - 40), width: 300, height: 120 } });
    }
    const proyectos = await page.locator(".sidebar .project-main:visible").count();
    for (let i = 0; i < proyectos; i++) {
      const filaProyecto = page.locator(".sidebar .project-main:visible").nth(i).locator("xpath=..");
      await revisarCaja(filaProyecto, `proyecto${i}`, `${estilo}, fila del proyecto ${i + 1}`);
    }

    // 2. La ventana de borrar, desde la barra.
    await page.locator(fila).hover();
    await page.locator(`${fila} .sess-bin`).click();
    await page.waitForTimeout(400);
    p.borrarDesdeBarra = await ventana();
    juzgar(p.borrarDesdeBarra, `${estilo}, borrar desde la barra`);
    await page.screenshot({ path: `${fotos}/nada-se-pisa-${estilo}-borrar.png` });
    await cerrarVentana();

    // 3. Una terminal abierta: su cabecera, y en Cristal su ventana de borrar.
    // A la izquierda: con el ratón encima, los botones flotan sobre la otra mitad.
    await page.locator(`${fila} button.session`).click({ position: { x: 24, y: 12 } });
    await page.waitForTimeout(2500);
    p.cabecera = await revisarCaja(page.locator(".cabina-work .pane-head:visible"), "cabecera", `${estilo}, cabecera de la terminal`);
    debe(p.cabecera, `${estilo}: no se abrió la terminal`);
    if (estilo === "cristal") {
      const papelera = page.locator(".cabina-work .pane-bin:visible").first();
      if (await papelera.count()) {
        await papelera.click({ force: true });
        await page.waitForTimeout(400);
        p.borrarDesdeTerminal = await ventana();
        juzgar(p.borrarDesdeTerminal, "borrar desde la terminal");
        await cerrarVentana();
      } else {
        fallos.push("la terminal retomada no enseña su papelera");
      }

      // Y desde una terminal del lienzo, dentro de la caja que mueve el zoom.
      await page.locator('[data-tab="lienzo"]').first().click();
      await page.waitForTimeout(1200);
      await page.locator(`[data-sesion="${SID2}"]:visible button.session`).click({ position: { x: 24, y: 12 } });
      await page.waitForTimeout(2500);
      const enLienzo = page.locator(".view-lienzo .pane-bin").first();
      if (await enLienzo.count()) {
        await enLienzo.click({ force: true });
        await page.waitForTimeout(400);
        p.borrarDesdeLienzo = await ventana();
        juzgar(p.borrarDesdeLienzo, "borrar desde el lienzo");
        await cerrarVentana();
      } else {
        fallos.push("la terminal del lienzo no enseña su papelera");
      }

      // La huella: qué dice la ventana y qué le llega a Rust al pulsar
      // «Borrar», desde la terminal de la Cabina y desde la fila de la barra.
      // Tiene que salir igual antes y después de mover la ventana de sitio.
      const leerYBorrar = async () => {
        const dice = await page.evaluate(() => {
          const m = document.querySelector(".modal-overlay .modal");
          return m ? [...m.querySelectorAll(".modal-title, .modal-text, .modal-warn-note, button")].map((e) => e.textContent.trim()) : null;
        });
        const antes = await page.evaluate(() => window.__llamadas.length);
        await page.locator(".modal-overlay .modal-danger").click();
        await page.waitForTimeout(800);
        const llega = await page.evaluate((n) => window.__llamadas.slice(n).filter(([c]) => c === "delete_session").map(([c, a]) => `${c}:${a.sessionId}:${a.fuente}`), antes);
        return { dice, llega, queda: await page.locator(".modal-overlay").count() };
      };
      const huella = {};
      await page.locator('[data-tab="cabina"]').first().click();
      await page.waitForTimeout(800);
      // «Cerrar todas», la de la barra de arriba de la Cabina, que sale con tres
      // terminales: se abren dos más, se mide, se lee y se cancela, que la
      // terminal de la sesión hace falta para lo siguiente.
      for (let i = 0; i < 2; i++) {
        // Sale al pasar el ratón por el proyecto; el clic de la página no lo espera.
        await page.evaluate(() => document.querySelector(".view-cabina .sidebar button.mini.mini-claude").click());
        await page.waitForTimeout(1200);
      }
      await page.locator(".tab.tab-danger:visible").first().click();
      await page.waitForTimeout(400);
      p.cerrarTodas = await ventana();
      juzgar(p.cerrarTodas, "cerrar todas");
      huella.cerrarTodas = await page.evaluate(() => {
        const m = document.querySelector(".modal-overlay .modal");
        return m ? [...m.querySelectorAll(".modal-title, .modal-text, .modal-warn-title, .modal-files li, button")].map((e) => e.textContent.trim()) : null;
      });
      await cerrarVentana();
      debe(!(await page.locator(".modal-overlay").count()), "«Cancelar» no cierra «Cerrar todas»");
      await page.locator(".cabina-work .pane-bin:visible").first().click({ force: true });
      await page.waitForTimeout(400);
      huella.terminal = await leerYBorrar();
      await page.locator(`[data-sesion="${SID2}"]:visible`).hover();
      await page.locator(`[data-sesion="${SID2}"]:visible .sess-bin`).click();
      await page.waitForTimeout(400);
      huella.barra = await leerYBorrar();
      pasos.huella = huella;
      debe(huella.terminal.llega.length === 1 && huella.barra.llega.length === 1, `borrar no llegó una vez a Rust: ${JSON.stringify(huella)}`);
    }
    // Lo abierto no pasa al estilo siguiente.
    await page.evaluate(() => sessionStorage.clear());
  }

  return { pasos, fallos };
}
