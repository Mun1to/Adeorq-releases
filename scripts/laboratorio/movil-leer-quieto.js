// Leer hacia arriba mientras la terminal trabaja. Munir, 2026-12-31: «cuando la
// terminal sigue trabajando hay saltos muy bruscos cuando veo el historial, lo de
// arriba, mensajes de antes; me molesta que salte de repente».
//
// Una terminal de mentira suelta cuatro cosas por segundo, el historial se recorta
// por arriba (250 piezas y 80 turnos, como el PC) y la página pregunta cuatro veces
// por segundo en vez de una cada tres. Se apunta en cada fotograma a qué altura de la
// pantalla está UNA línea, y no puede moverse más de 1 px, en Chat y en Pantalla:
//   · leyendo, con todo pasando a la vez: «Parar» que va y viene, el aviso del
//     contexto, el de una decisión, la caja que crece y encoge, una pregunta;
//   · subido tan poco que lo que se lee es la pantalla viva, y arriba del todo;
//   · con el dedo y con la inercia de después;
//   · cuando el historial llega tarde, por encima de lo que se lee;
//   · al llegar al final de lo que había delante: sigue por donde iba, sin huecos.
// Y abajo del todo, sigue bajando sola; «Ir al final» lleva a lo último.
//
//   node scripts/laboratorio/bancos-movil.mjs leer-quieto
//   SEGUNDOS=60      cuánto dura cada lectura larga (6 por defecto)
//   PAGINA=<movil.html> mide otra versión · FOTOS=<carpeta> deja capturas
//   CARA=pantalla|conversa y REDUCIDO=0|1 pasan solo una de las cuatro partes
//
// Devuelve { pasos, fallos }; en cada paso, el salto mayor entre dos fotogramas y
// cuánto se ha corrido en total.
async (page) => {
  const env = globalThis.process?.env ?? {};
  const B = env.DOBLE || "http://127.0.0.1:4390";
  const LARGA = (Number(env.SEGUNDOS) || 6) * 1000;
  const TOPE = 1;
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const espera = (ms) => page.waitForTimeout(ms);

  // ── La terminal de mentira ──
  const RITMO = 4;
  const TODO = 1200;
  let nace = Date.now();
  let quieta = 0; // con un número, deja de trabajar en esa pieza
  let pasa = { parar: false, contexto: false, decision: false, pregunta: false };
  let historialTarda = false;
  const van = () => quieta || TODO + Math.floor(((Date.now() - nace) / 1000) * RITMO);
  const alterna = (cada) => Math.floor((Date.now() - nace) / cada) % 2 === 1;
  const LARGO = "he abierto la carpeta de los encargos, he mirado lo que falta por contestar y he apuntado en la lista **lo que cambia** para que mañana se lea de un vistazo, con `movil.html` delante y sin tocar nada más";
  const pieza = (i) => i % 3 === 0 ? { t: "dice", x: `Pieza #${i}#: ${LARGO.slice(0, 60 + (i * 37) % 150)}.` }
    : i % 3 === 1 ? { t: "uso", n: "Bash", d: `node medir.mjs #${i}# --salida resultado-de-la-vuelta-${i}.json` }
      : { t: "uso", n: "Read", d: `src/lib/archivo#${i}#.ts` };
  const partir = (texto, ancho) => {
    const filas = [""];
    for (const p of texto.replace(/[*`]/g, "").split(" ")) {
      if (`${filas.at(-1)} ${p}`.length > ancho) filas.push(`  ${p}`);
      else filas[filas.length - 1] += (filas.at(-1) ? " " : "") + p;
    }
    return filas;
  };
  const RAYA = "─".repeat(100);
  const pantalla = (n) => {
    if (pasa.pregunta && alterna(1500)) return ["● Bash(pnpm publicar)", "", RAYA, " Bash command", "", "   pnpm publicar", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again", "   3. No, and tell Claude what to do differently (esc)", ""];
    const filas = [];
    for (let i = n - 16; i < n; i++) {
      const p = pieza(i);
      if (p.t === "dice") filas.push(...partir(`● ${p.x}`, 98), "");
      // Lo de debajo de una herramienta solo está en la pantalla: el historial no lo trae.
      else filas.push(`● ${p.n}(${p.d})`, `  ⎿  salida de la orden ${i}, ${i % 7} avisos`, "");
    }
    return [...filas.slice(-38), `✻ Cristalizando… (${n % 60}s · ↓ ${n}k tokens)`, "  ⎿  Tip: arrastra imágenes a la terminal", "", RAYA, "❯ ", RAYA, "  ⏵⏵ auto mode on (shift+tab to cycle)"];
  };
  const turnos = (n) => {
    const lista = [];
    for (let k = Math.max(0, Math.floor((n - 1) / 6) - 79); k * 6 < n; k++) {
      const suyas = Array.from({ length: Math.min(6, n - k * 6) }, (_, j) => k * 6 + j);
      lista.push(k % 5 === 0
        ? { rol: "tu", texto: suyas.map((i) => `Mensaje #${i}#`).join("\n\n"), hora: `h${k}`, herramientas: [] }
        : { rol: "agente", texto: suyas.map((i) => `Turno #${i}#: ${LARGO.slice(0, 60 + (i * 37) % 150)}.`).join("\n\n"), hora: `h${k}`, herramientas: ["Bash", "Read"], pasos: [{ clase: "herramienta", nombre: "Bash", detalle: "medir" }] });
    }
    return lista;
  };
  const json = (ruta, v, status = 200) => ruta.fulfill({ status, contentType: "application/json", body: JSON.stringify(v) });
  const conFirma = (ruta, campo, v, firma) => json(ruta, new URL(ruta.request().url()).searchParams.get("si") === firma ? { firma, igual: true } : { firma, [campo]: v });
  await page.route(/\/api\/terminal\?/, (ruta) => json(ruta, {
    panel: 1, nombre: "proyectos · Orquio General", carpeta: "C:\\proyectos", agente: true, cli: "claude", modelo: "Opus 5.6", esfuerzo: "xhigh", sesion: "s-larga", modos: true, alterna: true,
    modelos: [{ alias: "opus", nombre: "Opus 5.6" }], esfuerzos: ["high", "xhigh"],
    estado: pasa.parar && alterna(900) ? "lista" : "a_medias", contexto: 38, nivelCtx: pasa.contexto && alterna(2100) ? 3 : 1,
    trozos: pantalla(van()).map((f) => [[f, "", 0]]),
  }));
  await page.route(/\/api\/historia\?/, (ruta) => {
    if (historialTarda) return json(ruta, { error: "esa conversación no está en el disco" }, 404);
    const n = van();
    return conFirma(ruta, "piezas", Array.from({ length: 250 }, (_, j) => pieza(n - 250 + j)), `h${n}`);
  });
  await page.route(/\/api\/sesion\?/, (ruta) => { const n = van(); return conFirma(ruta, "turnos", turnos(n), `s${n}`); });
  const laDecision = { id: "d-1", titulo: "Qué título va primero", panel: 1, arranque: 111, vigencia: "viva", preguntas: [] };
  await page.route(/\/api\/decisiones$/, (ruta) => json(ruta, { decisiones: pasa.decision && alterna(2600) ? [laDecision] : [], ahora: Date.now() }));

  // ── La regla ──
  await page.addInitScript(() => {
    const deVerdad = window.setTimeout;
    window.setTimeout = (f, ms, ...a) => deVerdad(f, ms === 3000 ? 250 : ms, ...a);
    // Lo que mueve la página por su cuenta, aparte de lo que mueve el dedo.
    const d = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
    Object.defineProperty(Element.prototype, "scrollTop", { ...d, set(v) { const a = d.get.call(this); d.set.call(this, v); this.puesto = (this.puesto || 0) + d.get.call(this) - a; } });
    const cara = () => ["marco", "conversa"].map((id) => document.getElementById(id)).find((m) => m && !m.hidden);
    const LINEAS = "#pantalla > .l, #pantalla > .h-dice, #turnos .burbuja > p";
    const donde = (el) => { const r = document.createRange(); r.selectNodeContents(el); return (r.getClientRects()[0] || el.getBoundingClientRect()).top; };
    window.regla = {
      cara,
      // La línea que se va a seguir: la primera con número a partir de esa parte del hueco.
      elegir(desde = 0.4) {
        const m = cara();
        const alto = m.getBoundingClientRect().top + m.clientHeight * desde;
        const con = [...m.querySelectorAll(LINEAS)].filter((x) => /#\d+#/.test(x.textContent));
        // Si de ahí para abajo no empieza ninguna, la última que empieza por encima.
        const el = con.find((x) => donde(x) >= alto) || con.at(-1);
        return el ? /#\d+#/.exec(el.textContent)[0] : "";
      },
      seguir(marca) {
        const m = cara();
        let nodo = null;
        const v = { marca, y0: null, ultimo: null, salto: 0, corrido: 0, fotogramas: 0, seVa: 0, movido: 0 };
        window.regla.parar = false;
        const paso = () => {
          if (window.regla.parar) return;
          if (!nodo?.isConnected || !nodo.textContent.includes(marca)) nodo = [...m.querySelectorAll(LINEAS)].find((x) => x.textContent.includes(marca));
          v.fotogramas++;
          if (!nodo || m.hidden) { v.seVa++; v.ultimo = null; } else {
            const y = donde(nodo), st = m.scrollTop, puesto = m.puesto || 0;
            if (v.y0 === null) v.y0 = { y, st, puesto };
            if (v.ultimo) {
              // Lo que el dedo ha movido no es un salto: se descuenta.
              const dedo = (a) => (window.regla.conDedo ? st - a.st - (puesto - a.puesto) : 0);
              v.salto = Math.max(v.salto, Math.abs(y - v.ultimo.y + dedo(v.ultimo)));
              v.corrido = Math.max(v.corrido, Math.abs(y - v.y0.y + dedo(v.y0)));
              v.movido += Math.abs(st - v.ultimo.st);
            }
            v.ultimo = { y, st, puesto };
          }
          requestAnimationFrame(paso);
        };
        requestAnimationFrame(paso);
        window.regla.v = v;
      },
      acabar() { window.regla.parar = true; const { v } = window.regla; return { ...v, y0: undefined, ultimo: undefined, salto: Math.round(v.salto * 10) / 10, corrido: Math.round(v.corrido * 10) / 10, movido: Math.round(v.movido) }; },
      resto() { const m = cara(); return Math.round(m.scrollHeight - m.scrollTop - m.clientHeight); },
      numeros() { return [...new Set([...cara().textContent.matchAll(/#(\d+)#/g)].map((x) => Number(x[1])))].sort((a, b) => a - b); },
    };
  });
  const cdp = await page.context().newCDPSession(page);
  await page.setViewportSize({ width: 412, height: 721 });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  // Positivo, el dedo baja y se ve lo de antes. Con inercia, sigue al soltarlo.
  // Toque a toque: `synthesizeScrollGesture` con «touch» no mueve nada sin ventana.
  const toque = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 200, y }] });
  const dedo = async (y, speed = 900, inercia = false, alPosar) => {
    const desde = y > 0 ? 220 : 560;
    const pasosDedo = Math.max(4, Math.round(Math.abs(y) / (speed * 0.012)));
    await toque("touchStart", desde);
    await alPosar?.();
    for (let k = 1; k <= pasosDedo; k++) { await toque("touchMove", desde + (y * k) / pasosDedo); await espera(8); }
    if (!inercia) await espera(120);
    await toque("touchEnd");
  };
  const subir = (px) => page.evaluate((n) => { const m = regla.cara(); m.scrollTop = n < 0 ? 0 : m.scrollHeight - m.clientHeight - n; }, px);
  const escribir = (t) => page.evaluate((x) => { const c = document.getElementById("texto"); c.value = x; c.dispatchEvent(new Event("input")); }, t);
  const foto = async (nombre) => { if (env.FOTOS) await page.screenshot({ path: `${env.FOTOS}/${nombre}.png` }); };

  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });

  for (const quieto of [false, true]) {
    if (env.REDUCIDO && (env.REDUCIDO === "1") !== quieto) continue;
    await page.emulateMedia({ reducedMotion: quieto ? "reduce" : "no-preference" });
    for (const cara of ["pantalla", "conversa"]) {
      if (env.CARA && env.CARA !== cara) continue;
      const quien = `${cara === "pantalla" ? "Pantalla" : "Chat"}${quieto ? ", movimiento reducido" : ""}`;
      const entrar = async () => {
        quieta = 0;
        nace = Date.now();
        pasa = { parar: false, contexto: false, decision: false, pregunta: false };
        await page.goto(`${B}/?r=${Math.random()}#terminal=1@111`);
        await page.waitForSelector("#pestanas:not([hidden])");
        // La primera medida salió a 1440 de ancho sin que se notara en los números.
        const mide = await page.evaluate(() => `${innerWidth}×${innerHeight}`);
        if (mide !== "412×721") throw new Error(`la página mide ${mide}, no lo que su móvil`);
        await page.click(`#pestanas [data-cara="${cara}"]`);
        await espera(700);
      };
      const leer = async (que, hacer, { conDedo = false, desde } = {}) => {
        await page.evaluate((si) => { regla.conDedo = si; }, conDedo);
        const marca = await page.evaluate((d) => regla.elegir(d), desde);
        debe(marca, `${quien}, ${que}: el banco no encuentra una línea que seguir`);
        // Con el dedo se mide desde que toca: hasta entonces está abajo del todo, y que
        // baje sola es lo suyo (35 px uno de cada diez, con el PC cargado, 2026-12-31).
        const medir = () => page.evaluate((m) => regla.seguir(m), marca);
        if (!conDedo) await medir();
        await hacer(medir);
        const v = await page.evaluate(() => regla.acabar());
        pasos[`${quien}: ${que}`] = v;
        debe(v.fotogramas > 5, `${quien}, ${que}: sin fotogramas que medir`);
        debe(!v.seVa, `${quien}, ${que}: la línea que se lee desaparece (${v.seVa} de ${v.fotogramas} fotogramas)`);
        debe(v.salto <= TOPE && v.corrido <= TOPE, `${quien}, ${que}: la línea salta ${v.salto} px y se corre ${v.corrido}`);
        return v;
      };

      // 1. Subido a leer, con todo pasando a la vez.
      await entrar();
      await subir(3200);
      await espera(300);
      pasa = { parar: true, contexto: true, decision: true, pregunta: true };
      await foto(`leyendo-${cara}${quieto ? "-reducido" : ""}`);
      await leer("leyendo el historial", async () => {
        const hasta = Date.now() + LARGA;
        for (let k = 0; Date.now() < hasta; k++) {
          await escribir(k % 2 ? "" : "una\ndos\ntres\ncuatro\ncinco");
          await espera(550);
        }
      });
      debe(await page.isVisible("#bajar"), `${quien}: leyendo no se ve «Ir al final»`);

      // 2. Subido poco: lo que se lee es la pantalla viva, y la caja crece y encoge.
      for (const px of [40, 420]) {
        await entrar();
        await subir(px);
        await espera(100);
        await leer(`subido solo ${px} px`, async () => {
          for (const t of ["una\ndos\ntres\ncuatro\ncinco", "", "una\ndos\ntres", ""]) { await escribir(t); await espera(700); }
        }, { desde: 0.1 });
      }

      // 3. Arriba del todo: lo que se lee es lo primero que el PC deja de mandar.
      await entrar();
      await subir(-1);
      await espera(100);
      pasa.contexto = true;
      await leer("arriba del todo", () => espera(5000), { desde: 0 });

      // 4. El dedo, y la inercia al soltarlo.
      // Primero con la terminal parada: dice que el dedo del banco mueve de verdad, y
      // que sin nada nuevo no salta. Cuánto mueve no se compara: la inercia varía sola.
      const conElDedo = async (medir) => {
        for (let k = 0; k < 4; k++) { await dedo(330, 2600, true, k ? undefined : medir); await espera(350); }
        await dedo(-200, 1800, true);
        await espera(500);
      };
      await entrar();
      quieta = van();
      await espera(1500);
      const parada = await leer("con el dedo, la terminal parada", conElDedo, { conDedo: true });
      debe(parada.movido > 900, `${quien}: el dedo del banco no mueve (${parada.movido} px)`);
      await entrar();
      const inercia = await leer("con el dedo y la inercia", conElDedo, { conDedo: true });
      debe(inercia.movido > 900, `${quien}: trabajando, el dedo casi no sube (${inercia.movido} px)`);

      // 5. Al llegar al final de lo que había delante sigue por donde iba, sin huecos.
      await entrar();
      await subir(500);
      await espera(2500);
      await page.evaluate(() => { const m = regla.cara(); m.scrollTop += regla.resto() - 60; });
      await espera(50);
      await leer("al llegar al final de lo leído", async (medir) => { await dedo(-160, 700, false, medir); await espera(400); }, { conDedo: true, desde: 0.3 });
      quieta = van();
      for (let k = 0; k < 40 && (await page.evaluate(() => regla.resto())) > 2; k++) await dedo(-400, 3000);
      await espera(700);
      for (let k = 0; k < 10 && (await page.evaluate(() => regla.resto())) > 2; k++) await dedo(-400, 3000);
      const numeros = await page.evaluate(() => regla.numeros());
      const faltan = [];
      for (let i = numeros[0]; i < quieta; i++) if (!numeros.includes(i)) faltan.push(i);
      pasos[`${quien}: bajando hasta el final`] = { de: numeros[0], a: numeros.at(-1), faltan: faltan.length };
      debe(numeros.at(-1) === quieta - 1 && !faltan.length, `${quien}: bajando con el dedo no se lee todo (${faltan.length} huecos, llega a ${numeros.at(-1)} de ${quieta - 1})`);

      // 6. Abajo del todo, baja sola; subido 30 px, ya no; y el botón lleva a lo último.
      await entrar();
      const restos = [];
      for (let k = 0; k < 20; k++) { await espera(100); restos.push(await page.evaluate(() => regla.resto())); }
      debe(Math.max(...restos) <= 2, `${quien}: abajo del todo no sigue bajando (${Math.max(...restos)} px)`);
      await dedo(45, 400);
      await espera(100);
      await leer("subido 30 px con el dedo", () => espera(2000), { desde: 0.1 });
      if (await page.isVisible("#bajar")) await page.click("#bajar");
      await espera(700);
      quieta = van();
      await espera(700);
      const fin = await page.evaluate(() => ({ resto: regla.resto(), ultimo: regla.numeros().at(-1), boton: !document.getElementById("bajar").hidden }));
      debe(fin.resto <= 2 && fin.ultimo === quieta - 1 && !fin.boton, `${quien}: «Ir al final» no lleva a lo último (${JSON.stringify(fin)}, va por ${quieta - 1})`);

      // 7. El historial llega tarde, por encima de lo que se lee.
      if (cara === "pantalla") {
        historialTarda = true;
        await entrar();
        await subir(-1);
        await espera(100);
        await leer("cuando llega el historial de antes", async () => { await espera(400); historialTarda = false; await espera(1500); }, { desde: 0 });
        const arriba = await page.evaluate(() => Math.round(regla.cara().scrollTop));
        debe(arriba > 1000, `${quien}: llegado el historial, no se puede subir más (${arriba} px por encima)`);
        historialTarda = false;
      }
    }
  }
  await page.emulateMedia({ reducedMotion: null });
  return { pasos, fallos };
}
