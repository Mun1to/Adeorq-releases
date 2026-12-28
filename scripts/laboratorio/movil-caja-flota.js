// La caja de escribir de una terminal, sola. Munir, 2026-12-26, con una captura:
// «en adeorq movil hay un rectángulo debajo del rectángulo redondeado, quítalo,
// queda feo, que se vea transparente lo de alrededor». En Chat y en Pantalla, a tres
// tamaños, con el teclado fuera y dentro, en claro y en oscuro:
//   · a los lados y debajo de la caja se ve lo mismo que por encima de ella: el
//     fondo de lo que se lee llega hasta abajo del todo;
//   · bajado del todo, lo último se lee entero por encima, también cuando crece;
//   · «Ir al final» y tocar lo de detrás siguen funcionando.
//
//   node scripts/laboratorio/bancos-movil.mjs caja-flota
//   FOTOS=<carpeta>  para dejar las capturas · PAGINA=<movil.html> mide otra versión
//
// Devuelve { pasos, fallos }.
async (page) => {
  const env = globalThis.process?.env ?? {};
  const B = env.DOBLE || "http://127.0.0.1:4390";
  const AUT = { Authorization: "Bearer clave-de-mentira" };
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const RAYA = "─".repeat(78);
  const filas = [...Array.from({ length: 60 }, (_, i) => `● Paso ${i + 1}: he mirado la carpeta de los encargos y he apuntado lo que falta por contestar`), "", "✻ Catapulting… (12m 27s · ↓ 48.2k tokens)", "", RAYA, "❯ ", RAYA];
  await page.request.post(`${B}/api/sembrar-pantalla`, { headers: AUT, data: { panel: 4, estado: "trabajando", filas } });
  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });
  const mirar = () => page.evaluate(() => {
    const cara = ["marco", "conversa"].map((id) => document.getElementById(id)).find((m) => m && !m.hidden);
    const pie = document.getElementById("caja").getBoundingClientRect();
    const fila = document.querySelector("#caja .fila-caja").getBoundingClientRect();
    // Qué hay de verdad en los cuatro lados de la caja redonda.
    const lados = { izquierda: [2, fila.top + fila.height / 2], derecha: [innerWidth - 3, fila.top + fila.height / 2], debajo: [innerWidth / 2, fila.bottom + 4], encima: [2, fila.top - 3] };
    const detras = Object.fromEntries(Object.entries(lados).map(([k, [x, y]]) => [k, Boolean(document.elementFromPoint(x, y)?.closest("#marco, #conversa"))]));
    // `id` y no la última etiqueta: el rango mide el texto, no el relleno.
    const r = document.createRange();
    const suelto = [...cara.querySelectorAll(".entrada, .turno, .ahora:not([hidden])")].filter((el) => el.offsetHeight).pop();
    r.selectNode(suelto);
    return { cara: cara.id, hastaAbajo: Math.round(innerHeight - cara.getBoundingClientRect().bottom), detras, aire: Math.round(fila.top - r.getBoundingClientRect().bottom), pie: Math.round(pie.height), seDesvanece: getComputedStyle(cara).maskImage !== "none", alFinal: Math.round(cara.scrollHeight - cara.scrollTop - cara.clientHeight), bajar: !document.getElementById("bajar").hidden };
  });
  const comprobar = async (que) => {
    // Un cambio de tamaño tarda hasta 200 ms en pintarse: se mira cuando se asienta.
    let v = await mirar();
    for (let i = 0; i < 15 && (v.alFinal > 2 || v.aire < 0); i++) {
      await page.waitForTimeout(100);
      v = await mirar();
    }
    pasos[que] = v;
    debe(v.hastaAbajo === 0, `${que}: lo que se lee acaba ${v.hastaAbajo} px antes de abajo: detrás de la caja queda una franja`);
    for (const [lado, ok] of Object.entries(v.detras)) debe(ok, `${que}: por ${lado} de la caja no se ve lo de detrás`);
    debe(v.seDesvanece, `${que}: lo que pasa por detrás asoma por debajo de la caja`);
    debe(v.alFinal <= 2, `${que}: no está abajo del todo (${v.alFinal} px)`);
    debe(v.aire >= 0, `${que}: la caja tapa ${-v.aire} px de lo último`);
  };
  const abajo = () => page.evaluate(() => { for (const id of ["marco", "conversa"]) { const m = document.getElementById(id); m.scrollTop = m.scrollHeight; } });
  for (const [w, h] of [[360, 800], [390, 844], [412, 915]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const cara of ["pantalla", "conversa"]) {
      await page.goto(`${B}/?r=${w}${cara}#terminal=4@111`);
      await page.waitForSelector("#pestanas:not([hidden])");
      await page.locator(`#pestanas [data-cara="${cara}"]`).click();
      await page.waitForTimeout(500);
      await abajo();
      await page.waitForTimeout(150);
      await comprobar(`${w} ${cara}`);
      if (env.FOTOS) {
        for (const tema of ["dark", "light"]) {
          await page.emulateMedia({ colorScheme: tema });
          await page.waitForTimeout(400);
          await page.screenshot({ path: `${env.FOTOS}/caja-${w}-${cara}-${tema === "dark" ? "oscuro" : "claro"}.png` });
        }
        await page.emulateMedia({ colorScheme: null });
      }
      // La caja crece con lo que escribes, y sale el teclado (Chrome en Android
      // encoge la página: `interactive-widget=resizes-content`).
      await page.locator("#texto").fill("Uno\nDos\nTres\nCuatro");
      await page.waitForTimeout(200);
      await comprobar(`${w} ${cara}, con cuatro líneas`);
      await page.setViewportSize({ width: w, height: Math.round(h * 0.58) });
      await page.waitForTimeout(250);
      await comprobar(`${w} ${cara}, con el teclado`);
      if (env.FOTOS) await page.screenshot({ path: `${env.FOTOS}/caja-${w}-${cara}-teclado.png` });
      await page.setViewportSize({ width: w, height: h });
      await page.locator("#texto").fill("");
    }
  }
  // El teclado sale justo cuando llega un aviso de scroll, que es lo que pasa si
  // el hueco encoge a saltos: tomaba el salto por haber subido y tapaba lo último.
  await page.evaluate(async () => {
    const v = document.querySelector(".vista");
    const m = document.getElementById("conversa");
    m.scrollTop = m.scrollHeight;
    for (const alto of [760, 640, 520, 430]) {
      await new Promise((r) => requestAnimationFrame(r));
      v.style.height = `${alto}px`;
      m.dispatchEvent(new Event("scroll"));
    }
    await new Promise((r) => setTimeout(r, 200));
  });
  const aSaltos = await page.evaluate(() => { const m = document.getElementById("conversa"); const d = m.scrollHeight - m.scrollTop - m.clientHeight; document.querySelector(".vista").style.height = ""; return Math.round(d); });
  pasos.aSaltos = aSaltos;
  debe(aSaltos <= 2, `con el teclado saliendo a saltos se queda ${aSaltos} px antes del final`);
  // «Ir al final», y lo de los lados se toca: es lo que se lee, no la caja.
  await page.locator('#pestanas [data-cara="pantalla"]').click();
  await page.waitForTimeout(300);
  await page.evaluate(() => { document.getElementById("marco").scrollTop = 0; });
  await page.waitForTimeout(200);
  if (env.FOTOS) await page.screenshot({ path: `${env.FOTOS}/caja-a-medias.png` });
  debe((await mirar()).bajar, "subido, no sale «Ir al final»");
  await page.locator("#bajar").click();
  await page.waitForTimeout(200);
  debe((await mirar()).alFinal <= 2, "«Ir al final» no llega al final");
  return { pasos, fallos };
}
