// «Para ver» en el móvil. Munir, 2026-12-26, con una captura suya: «y porque el to
// look at se ve tan feo». Lo que se veía: un hueco gris de media pantalla donde iría
// la foto, con el filo blanco de un `<img>` vacío, y un «Remove» grande en cada una.
// A 360, 390 y 412 px, en claro y en oscuro:
//   · ningún hueco: todo marco de foto lleva su foto cargada, y lo que no la tiene
//     es una tarjeta baja con su icono;
//   · mientras llegan no hay ningún `<img>` sin imagen;
//   · el nombre entero, la línea de quién y cuándo en un renglón, letra de 14 o más;
//   · la X mide 48 px y quita a dos toques sin abrir nada; la tarjeta entera abre.
//
//   node scripts/laboratorio/bancos-movil.mjs para-ver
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
  const mirar = () => page.evaluate(() => {
    const caja = (el) => el?.getBoundingClientRect();
    return {
      ancho: document.documentElement.scrollWidth,
      sinImagen: [...document.querySelectorAll(".ver-rejilla img")].filter((i) => !i.naturalWidth).length,
      tarjetas: [...document.querySelectorAll(".ver-tarjeta")].map((t) => {
        const marco = t.querySelector(".ver-foto, .ver-mini");
        const b = t.querySelector("b");
        const s = t.querySelector("small");
        const x = caja(t.querySelector("[data-quitar]"));
        return {
          titulo: b.textContent, alto: Math.round(caja(t).height), marco: marco ? Math.round(caja(marco).height) : 0,
          foto: Boolean(marco?.querySelector("img")?.naturalWidth), entero: b.scrollHeight <= b.clientHeight + 1,
          renglones: Math.round(caja(s).height / parseFloat(getComputedStyle(s).lineHeight)), linea: s.textContent, letra: parseFloat(getComputedStyle(s).fontSize),
          x: x && [Math.round(x.width), Math.round(x.height)], textoX: t.querySelector("[data-quitar]").textContent.trim(), lineas: t.querySelectorAll("small").length,
        };
      }),
    };
  });
  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });
  for (const [w, h] of [[360, 800], [390, 844], [412, 915]]) {
    await page.request.post(`${B}/api/compartidos/sembrar`, { headers: AUT, data: {} });
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`${B}/?r=${w}#para-ver`);
    await page.waitForSelector(".ver-tarjeta");
    const luego = await mirar();
    debe(luego.sinImagen === 0, `${w}: mientras llegan hay ${luego.sinImagen} <img> sin imagen (el filo blanco)`);
    await page.waitForTimeout(2200);
    const v = await mirar();
    pasos[w] = v.tarjetas;
    debe(v.ancho <= w, `${w}: la página mide ${v.ancho} de ancho`);
    debe(v.sinImagen === 0, `${w}: ${v.sinImagen} <img> sin imagen`);
    debe(v.tarjetas.filter((t) => t.foto).length === 4, `${w}: salen ${v.tarjetas.filter((t) => t.foto).length} fotos de 4`);
    for (const t of v.tarjetas) {
      const q = `${w} «${t.titulo.slice(0, 24)}»`;
      debe(!t.marco || t.foto, `${q}: un hueco de ${t.marco} px sin foto`);
      debe(t.foto || t.alto < 130, `${q}: sin foto mide ${t.alto} px`);
      debe(t.entero, `${q}: el nombre sale cortado`);
      debe(t.lineas === 1 && t.renglones === 1, `${q}: quién y cuándo ocupan ${t.lineas * t.renglones} renglones`);
      debe(t.letra >= 13.9, `${q}: la línea va a ${t.letra} px`);
      debe(t.textoX === "" && t.x[0] >= 48 && t.x[1] >= 48 && t.x[0] < 60, `${q}: quitar es «${t.textoX}», de ${t.x}`);
    }
    if (env.FOTOS) {
      for (const tema of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme: tema });
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${env.FOTOS}/ver-${w}-${tema === "dark" ? "oscuro" : "claro"}.png` });
      }
      await page.emulateMedia({ colorScheme: null });
    }
  }
  // Quitar: el primer toque pregunta, el segundo quita, y ninguno abre la cosa.
  const primera = page.locator(".ver-tarjeta").first();
  const x = primera.locator("[data-quitar]");
  await x.click();
  pasos.pregunta = await x.textContent();
  debe(/^(¿Quitar\?|Remove\?)$/.test(pasos.pregunta), `el primer toque dice «${pasos.pregunta}»`);
  if (env.FOTOS) await page.screenshot({ path: `${env.FOTOS}/ver-quitar.png` });
  await x.click();
  await page.waitForFunction(() => document.querySelectorAll(".ver-tarjeta").length === 4, null, { timeout: 4000 }).catch(() => fallos.push("al segundo toque no se quita"));
  debe(!(await page.locator("#visto").count()), "quitar abría la cosa");
  // Toda la tarjeta abre, también por la foto.
  const caja = await page.locator(".ver-tarjeta").first().boundingBox();
  await page.mouse.click(caja.x + caja.width / 2, caja.y + 40);
  await page.waitForSelector("#visto", { timeout: 4000 }).catch(() => fallos.push("tocar la foto no la abre"));
  return { pasos, fallos };
}
