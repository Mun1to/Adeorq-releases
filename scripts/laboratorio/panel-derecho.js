// El panel de la derecha, en la ventana de verdad (Munir, 2026-10-17, «A1 B1»):
// el Uso con su propia pestaña, la primera, y una batería por cuenta; y Skills
// y Archivos ordenados sin quitar nada. La cara «Actividad» se fue el
// 2026-10-18 (Munir: Archivos ya enseña lo que toca el agente).
//
//   1. `pnpm dev` (solo Vite)
//   2. node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/panel-derecho.js
//
// Rust se hace con un doble: tres cuentas que publican su gasto (dos de Claude
// y la de Codex) y Copilot sin instalar. Lo que fija:
//   · la franja: Uso, Skills, Archivos, y la web aparte;
//   · todas las cuentas a la vez, con su nombre entero y su plan, la más
//     gastada arriba y en rojo, una barra por ventana con cuándo se renueva;
//     lo que no está instalado no sale;
//   · Skills sin el Uso debajo, cada una con lo que hace;
//   · nada se sale por la derecha;
//   · quien tenía guardada la cara «actividad» vuelve con la franja sola, y
//     el primer clic abre lo que pulsa.
// Deja una foto de cada cara en la carpeta que diga FOTOS (si se pasa).
//
// Devuelve { pasos, fallos }: `fallos` vacío es que va bien.
async (page) => {
  const fallos = [];
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("banco-panel-derecho")) {
      localStorage.clear();
      sessionStorage.setItem("banco-panel-derecho", "1");
    }
    localStorage.setItem("adeorq-lang", "es");
    localStorage.setItem("adeorq-perfil", JSON.stringify({ nombre: "Sam", sinRaiz: true, hecho: true, clis: ["claude", "codex"] }));
    localStorage.setItem("adeorq-lateral", sessionStorage.getItem("banco-cara") ?? "uso");
    localStorage.setItem("adeorq-accounts", JSON.stringify({ accounts: [{ id: "kylo", label: "MunirKylo", dir: "C:\\cuentas\\kylo", provider: "claude" }] }));
    localStorage.setItem("adeorq-layout", JSON.stringify({
      panes: [{ name: "storefront-api · Fallo en prueba del descuento cuando el carrito tiene dos cupones", cwd: "C:\\proyectos\\Adeorq", command: ["claude", "--session-id", "0b9f6a52-1c2d-4e3f-8a9b-0c1d2e3f4a5b"] }],
      cols: [{ w: 1, hs: [1], idx: [0] }],
    }));
    const ahora = Date.now();
    const hora = 3600_000;
    const ventanas = (sesion, semana, hs, ds) => [
      { label: "Current session", percent: sesion, resets: "", resetsAt: ahora + hs * hora + 60_000 },
      { label: "Current week (all models)", percent: semana, resets: "", resetsAt: ahora + ds * 24 * hora },
    ];
    const oyentes = {};
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    let escucha = 1;
    const contestar = (cmd, args) => {
      switch (cmd) {
        case "plugin:event|listen": (oyentes[args.event] ??= []).push(args.handler); return escucha++;
        case "plugin:event|unlisten": return null;
        case "pty_spawn": return null;
        case "list_projects": return [{ name: "Adeorq", path: "C:\\proyectos\\Adeorq", hasGit: true }];
        case "detect_clis": return [{ id: "claude", path: "C:\\bin\\claude.exe" }, { id: "codex", path: "C:\\bin\\codex.ps1" }];
        case "account_ready": return true;
        case "usage_limits": return { lines: args.configDir ? ventanas(12, 34, 3, 5) : ventanas(41, 97, 2, 4), note: "", plan: "" };
        case "usage_of": return { lines: ventanas(22, 61, 4, 3), note: "", plan: "" };
        case "plan_info": return { subscription: args.configDir ? "Pro" : "Max", tier: "" };
        case "uso_historia": {
          // La semana de la principal de Claude, una hora por día hasta hoy, como la devuelve `uso_historia.rs`.
          const cubos = [40, 65, 30, 90, 100, 70, 55].map((p, i) => ({
            hora: new Date(Date.now() - (6 - i) * 86_400_000).toISOString().slice(0, 13), cli: "claude", modelo: i % 3 ? "claude-opus-5-5" : "claude-fable-5-1",
            carpeta: "C:\\proyectos\\Adeorq", entrada: p * 34_000, salida: 0, cacheLeida: 0, cacheEscrita: 0, respuestas: 2, cuenta: "claude|",
          }));
          return { cubos, sesiones: cubos.map((c) => ({ cli: "claude", desde: c.hora, hasta: c.hora, cuenta: "claude|" })), archivos: 7 };
        }
        // «En qué se fue» bajo cada batería: cinco conversaciones por cuenta, como
        // las devuelve `uso_historia.rs`. Con ellas el Uso ya no cabe en el panel.
        case "uso_conversaciones":
          return [900, 700, 500, 300, 100].map((n, i) => ({
            id: `c${i}`, cli: "claude", cuenta: "claude|", proyecto: "C:\\proyectos\\Adeorq", titulo: `Conversación ${i + 1}`,
            clase: "propia", abiertaPor: "", nombre: "", desde: new Date(Date.now() - 86_400_000).toISOString().slice(0, 13),
            hasta: new Date(Date.now() - i * 600_000).toISOString().slice(0, 13), ultima: new Date(Date.now() - i * 600_000).toISOString(),
            gastos: [{ modelo: "claude-opus-5-5", subagentes: false, entrada: n * 1_000_000, salida: 0, cacheLeida: 0, cacheEscrita: 0, respuestas: 3 }],
          }));
        case "cuota_historia": return [];
        case "list_skills":
          return [
            { name: "review-pr", description: "Revisa el PR abierto y deja un comentario en cada archivo que cambió", invocation: "/review-pr", folder: "review-pr", origen: "tuya", veces: 0 },
            { name: "write-tests", description: "Escribe las pruebas de lo que cambiaste", invocation: "/write-tests", folder: "write-tests", origen: "tuya", veces: 0 },
            { name: "ship", description: "Prueba, commit y sube", invocation: "/ship", folder: "ship", origen: "tuya", veces: 0 },
          ];
        default: throw new Error(`sin doble: ${cmd}`);
      }
    };
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      value: {
        invoke: (cmd, args) => Promise.resolve().then(() => contestar(cmd, args)),
        transformCallback: (cb) => { const id = Math.floor(Math.random() * 1e9); window[`_${id}`] = cb; return id; },
        convertFileSrc: (ruta) => ruta,
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      },
    });
  });
  const pasos = {};
  const FOTOS = globalThis.process?.env?.FOTOS;
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("http://localhost:1420/");
  await page.locator('[data-tab="cabina"]').waitFor({ timeout: 15000 });
  await page.locator('[data-tab="cabina"]').click();
  await page.locator(".lateral .bat").first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(2500);
  const foto = async (nombre) => {
    if (!FOTOS) return;
    const caja = await page.locator(".lateral-zona").first().boundingBox();
    await page.screenshot({ path: `${FOTOS}/${nombre}.png`, clip: { x: caja.x - 8, y: caja.y, width: caja.width + 16, height: Math.min(caja.height, 760) } });
  };
  const seSale = () => page.evaluate(() => {
    const l = document.querySelector(".lateral");
    return [...l.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > l.getBoundingClientRect().right + 1).map((el) => el.className).slice(0, 5);
  });
  // Uso, Skills, Archivos y la web, contados desde el final: en la Cabina va
  // Adeo delante y en otras vistas no.
  const cara = (i) => page.locator("nav.franja .franja-btn").nth(i - 4);

  // 1. La franja.
  pasos.franja = await page.$$eval("nav.franja .franja-btn", (b) => b.map((x) => x.getAttribute("data-tip")));
  // En la Cabina va Adeo delante (desde 4373a862): lo de detrás no cambia.
  debe(JSON.stringify(pasos.franja.slice(-4)) === JSON.stringify(["Ocultar panel", "Skills", "Archivos", "Navegador"]),`la franja: Uso (abierta), Skills, Archivos y la web (${JSON.stringify(pasos.franja)})`);
  pasos.titulo = await page.textContent(".lateral-title");
  // El borde encendido y las cajas con halo (Munir, 2026-10-18, «2 y 3»), con
  // la barra por encima de la terminal enfocada (z 2) para que el halo se vea.
  // Desde Contraste (2026-11-16, `41-contraste.css`) la barra abierta cambia el
  // resplandor por una raya que se ve; la franja lo conserva.
  await page.locator(".lateral .bat").first().waitFor({ timeout: 15000 });
  pasos.glow = await page.evaluate(() => {
    const lateral = getComputedStyle(document.querySelector(".lateral"));
    return {
      raya: `${lateral.borderLeftWidth} ${lateral.borderLeftStyle}`,
      franja: getComputedStyle(document.querySelector(".franja")).boxShadow,
      z: getComputedStyle(document.querySelector(".lateral-zona")).zIndex,
      caja: getComputedStyle(document.querySelector(".lateral .bat")).boxShadow,
    };
  });
  const g = pasos.glow;
  debe(g.raya === "1px solid" && /-14px 0px 40px -10px/.test(g.franja) && Number(g.z) > 3 && /0px 10px 28px/.test(g.caja), `el glow: la raya de la barra, la franja encendida, por encima de las terminales, y las cajas con halo (${JSON.stringify(g)})`);

  // 2. El Uso: todas a la vez.
  pasos.uso = await page.$$eval(".lateral .bat", (bs) => bs.map((b) => ({
    nombre: b.querySelector(".bat-cab b")?.firstChild?.textContent,
    sub: b.querySelector(".bat-cab small")?.textContent,
    cifra: b.querySelector(".bat-cifra")?.textContent,
    tono: b.dataset.tono,
    ventanas: [...b.querySelectorAll(".bat-v small")].map((s) => s.innerText.replace(/\s+/g, " ")),
  })));
  const u = pasos.uso;
  debe(u.map((x) => `${x.nombre}|${x.sub}|${x.cifra}`).join(" / ") === "Principal|Claude Code · Max|97 % / Principal|Codex|61 % / MunirKylo|Claude Code · Pro|34 %", `las tres, enteras y la más gastada arriba (${JSON.stringify(u)})`);
  debe(u[0]?.tono === "mal" && u[2]?.tono === "bien", `la de arriba en rojo (${u.map((x) => x.tono)})`);
  debe(/^las 5 horas · 41 % en 2 h$/.test(u[0]?.ventanas[0] ?? "") && /^la semana · 97 % /.test(u[0]?.ventanas[1] ?? ""), `una barra por ventana, con cuándo se renueva (${JSON.stringify(u[0]?.ventanas)})`);
  pasos.sinInstalar = await page.locator(".lateral .uso-sin").count();
  debe(pasos.sinInstalar === 0, "Copilot, sin instalar, no sale");
  pasos.trabajo = await page.textContent(".lateral .usage-block-head span").catch(() => "");
  debe(/Trabajo de la semana · Principal/.test(pasos.trabajo), `el trabajo de la semana, diciendo de qué cuenta (${pasos.trabajo})`);
  // Sale de `uso_historia` (los transcripts), no del `stats-cache.json` viejo: los siete días hasta hoy.
  pasos.semana = await page.evaluate(() => ({
    total: document.querySelector(".lateral .usage-week")?.textContent,
    barras: document.querySelectorAll(".lateral .usage-bar").length,
    modelos: [...document.querySelectorAll(".lateral .usage-model")].map((e) => e.textContent),
  }));
  debe(pasos.semana.total === "15.3M" && pasos.semana.barras === 7, `la semana de los transcripts, siete días (${JSON.stringify(pasos.semana)})`);
  debe(pasos.semana.modelos.join() === "Opus 5.5,Fable 5.1", `sus modelos con su nombre, el que más arriba (${pasos.semana.modelos})`);
  pasos.seSaleUso = await seSale();
  debe(!pasos.seSaleUso.length, `nada se sale en el Uso (${pasos.seSaleUso})`);
  await foto("uso");
  // Con «En qué se fue» bajo cada batería, el Uso es más alto que el panel y el
  // cuerpo corta lo que sobra: tiene que bajarse con la rueda hasta lo último
  // (Munir, 2026-12-08, con la captura: «no puedo scrolear ni mover esto»).
  await page.locator(".lateral .gasto-resumen").first().waitFor({ timeout: 10000 });
  const uso = page.locator(".lateral .uso");
  await uso.hover();
  await page.mouse.wheel(0, 5000);
  await page.waitForTimeout(300);
  pasos.scrollUso = await page.evaluate(() => {
    const caja = document.querySelector(".lateral .uso");
    const cuerpo = document.querySelector(".lateral-cuerpo").getBoundingClientRect();
    const ultimo = caja.lastElementChild.getBoundingClientRect();
    return { alto: caja.scrollHeight, visto: caja.clientHeight, bajado: caja.scrollTop, ultimoDentro: ultimo.bottom <= cuerpo.bottom + 1 };
  });
  const s = pasos.scrollUso;
  debe(s.alto > s.visto && s.bajado > 0 && s.ultimoDentro, `el Uso se baja con la rueda hasta lo último (${JSON.stringify(s)})`);
  await foto("uso-abajo");

  // 3. Skills: sin el Uso, con lo que hace cada una.
  await cara(1).click();
  await page.locator(".lateral .skill").first().waitFor({ timeout: 5000 });
  pasos.skills = await page.$$eval(".lateral .skill", (s) => s.map((x) => `${x.querySelector(".skill-name").textContent}|${x.querySelector(".skill-desc")?.textContent ?? ""}`));
  pasos.usoEnSkills = await page.locator(".lateral .bat, .lateral .uso").count();
  debe(pasos.skills[0] === "/review-pr|Revisa el PR abierto y deja un comentario en cada archivo que cambió" && pasos.usoEnSkills === 0, `cada skill con lo que hace, y sin el Uso debajo (${JSON.stringify(pasos.skills)}, ${pasos.usoEnSkills})`);
  // Desde el 2026-10-30 («A3»), su primera frase en dos líneas como mucho.
  pasos.dosLineas = await page.$eval(".lateral .skill-desc", (d) => getComputedStyle(d).webkitLineClamp);
  debe(pasos.dosLineas === "2", `la descripción, en dos líneas como mucho (${pasos.dosLineas})`);
  pasos.seSaleSkills = await seSale();
  debe(!pasos.seSaleSkills.length, `nada se sale en Skills (${pasos.seSaleSkills})`);
  await foto("skills");

  // 4. Quien tenía guardada la cara «actividad» (hasta el 2026-10-18): la
  // franja sola y nada encendido.
  await page.evaluate(() => sessionStorage.setItem("banco-cara", "actividad"));
  await page.reload();
  await page.locator('[data-tab="cabina"]').waitFor({ timeout: 15000 });
  await page.locator('[data-tab="cabina"]').click();
  await page.locator("nav.franja .franja-btn").first().waitFor({ timeout: 15000 });
  pasos.vieja = await page.evaluate(() => ({
    abiertas: document.querySelectorAll(".lateral").length,
    encendidas: document.querySelectorAll('nav.franja .franja-btn[data-on="true"]').length,
  }));
  debe(pasos.vieja.abiertas === 0 && pasos.vieja.encendidas === 0, `la cara «actividad» guardada cae en ninguna (${JSON.stringify(pasos.vieja)})`);
  await cara(2).click();
  await page.locator(".lateral").first().waitFor({ timeout: 5000 });
  pasos.trasClic = await page.evaluate(() => ({
    titulo: document.querySelector(".lateral-title")?.textContent?.trim(),
    guardada: localStorage.getItem("adeorq-lateral"),
  }));
  debe(pasos.trasClic.titulo === "Archivos" && pasos.trasClic.guardada === "archivos", `y el primer clic abre lo que pulsa (${JSON.stringify(pasos.trasClic)})`);
  return { pasos, fallos };
}
