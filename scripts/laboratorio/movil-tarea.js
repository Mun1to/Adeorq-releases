// Lo tuyo de hoy en el móvil: tocar el aviso abre esa cosa con su botón, y se marca o se
// contesta desde ahí. A 390 px y contra el doble (`doble-movil.mjs`, en el 4390):
//
//   node scripts/laboratorio/bancos-movil.mjs tarea
//
// Con FOTO=<carpeta> deja fotos en claro y en oscuro. Devuelve { fallos, r }.
async (page) => {
  const B = "http://127.0.0.1:4390";
  const AUT = { Authorization: "Bearer clave-de-mentira" };
  const fallos = [];
  const r = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const foto = globalThis.process?.env?.FOTO;
  const base = { proyecto: "Tienda", porque: "", pasos: [], botones: [], opciones: [], varias: false, dime: "", enElPc: false };
  const publica = {
    ...base, clave: "g:0011223344556677:redes-1", tipo: "tarea", titulo: "Publica el vídeo del horno nuevo",
    porque: "Va en Instagram a las 18:00. El vídeo, la portada y el texto están en tu panel.",
    pasos: ["Abre tus vídeos: sale el de hoy.", "Pulsa la red, pega el texto y activa la etiqueta de IA.", "Márcalo como publicado."],
    botones: [{ texto: "Abrir mis vídeos", url: "https://ejemplo.com/videos" }, { texto: "Copiar el texto", copiar: "Pan recién hecho, cada mañana." }],
  };
  const decide = {
    ...base, clave: "g:0011223344556677:t472", tipo: "decision", titulo: "¿Borro las fotos repetidas del catálogo?",
    porque: "Las buenas se quedan. Quedan 8 GB libres, y con menos de 2 no se pueden subir más.",
    opciones: [
      { texto: "Sí, bórralas", detalle: "Se liberan 12 GB.", recomendada: true },
      { texto: "Solo las de más de un mes", detalle: "Se liberan 4 GB.", recomendada: false },
      { texto: "Ahora no", detalle: "", recomendada: false },
    ],
  };
  const cuenta = {
    ...base, clave: "c:presentacion", tipo: "tarea", titulo: "Mira la presentación y dime qué cambias", porque: "Son seis pantallas. Se la enseño al cliente el lunes.",
    dime: "Qué cambias", botones: [{ texto: "Ver la presentación", url: "https://ejemplo.com/presentacion" }],
  };
  const enElPc = { ...base, clave: "c:horno", tipo: "tarea", titulo: "Prueba el programa del horno", enElPc: true };
  const sembrar = (falla) => page.request.post(`${B}/api/sembrar-tareas`, { headers: AUT, data: { tareas: [publica, decide, cuenta, enElPc], falla } });
  const contestadas = async () => (await page.request.get(`${B}/api/tareas-contestadas`, { headers: AUT })).json();
  const abrir = async (clave) => {
    await page.goto("about:blank");
    await page.goto(`${B}/#tarea=${clave}`);
    await page.locator("#tarea > *").first().waitFor({ timeout: 10_000 });
    await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getTiming().iterations !== Infinity).map((x) => x.finished.catch(() => {}))));
  };
  const sobra = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const fotos = async (nombre) => {
    if (!foto) return;
    for (const tema of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: tema });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${foto}/tarea-${nombre}-${tema === "light" ? "claro" : "oscuro"}.png` });
    }
  };

  await sembrar();
  await page.goto(`${B}/`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"));

  await abrir(publica.clave);
  r.publica = (await page.locator("#tarea").innerText()).replace(/\s+/g, " ");
  debe(r.publica.includes(publica.titulo) && r.publica.includes("Márcalo como publicado"), "no dice qué es ni sus pasos");
  const suBoton = page.locator("#pie-tarea a.boton");
  debe((await suBoton.getAttribute("href")) === "https://ejemplo.com/videos" && (await suBoton.getAttribute("target")) === "_blank", "su botón no abre su página aparte");
  debe((await sobra()) <= 0, "se sale a lo ancho");
  r.altos = await page.locator("#pie-tarea a, #pie-tarea button, .tarea-mas button").evaluateAll((x) => x.map((e) => Math.round(e.getBoundingClientRect().height)));
  debe(r.altos.every((h) => h >= 44), `un botón mide menos de 44 px (${r.altos})`);
  await fotos("boton");
  // Al volver de su página, lo azul es darla por hecha. Con dos toques seguidos no se salta el final.
  await page.evaluate(() => document.querySelector("#pie-tarea a").addEventListener("click", (ev) => ev.preventDefault()));
  await suBoton.click();
  debe(await page.locator("#lista-tarea.boton").count() === 1, "a la vuelta, lo azul no es darla por hecha");
  const sitio = await page.locator("#lista-tarea").boundingBox();
  await page.mouse.click(sitio.x + sitio.width / 2, sitio.y + sitio.height / 2);
  await page.locator("#pie-tarea").getByText("Volver al inicio").waitFor({ timeout: 5000 });
  await page.mouse.click(sitio.x + sitio.width / 2, sitio.y + sitio.height / 2);
  await page.waitForTimeout(300);
  debe(await page.locator(".tarea-hecha").count() === 1, "un doble toque se salta «Hecha»");
  await fotos("hecha");
  r.hecha = await contestadas();
  debe(r.hecha.length === 1 && r.hecha[0].clave === publica.clave && !r.hecha[0].sel.length, "no la marca como hecha");

  await sembrar();
  await abrir(decide.clave);
  const contestar = page.locator("#lista-tarea");
  debe(await contestar.isDisabled(), "deja contestar sin haber elegido");
  await fotos("decision");
  await page.locator(".opcion").nth(0).click();
  await fotos("elegida");
  await contestar.click();
  await page.locator("#pie-tarea").getByText("Volver al inicio").waitFor({ timeout: 5000 });
  debe(/Sí, bórralas/.test(await page.locator(".tarea-hecha").innerText()), "al acabar no dice qué contestaste");
  await fotos("contestada");
  r.decidida = await contestadas();
  debe(r.decidida[0]?.sel?.join() === "0", "no llega lo elegido");

  await sembrar();
  await abrir(enElPc.clave);
  debe(/se hace en el PC/.test(await page.locator("#tarea").innerText()), "no dice que se hace en el PC");

  await sembrar("La lista de tu PC no responde. Prueba otra vez en un minuto.");
  await abrir(cuenta.clave);
  debe(/Qué cambias/.test(await page.locator("#tarea").innerText()), "la caja no dice para qué es");
  await page.locator("#tarea .libre").fill("La portada");
  debe((await page.locator("#lista-tarea").innerText()) === "Enviar", "con algo escrito no se manda, se «hace»");
  // Tocar otra vez el aviso, o irse y volver, no borra lo escrito.
  await abrir(cuenta.clave);
  debe((await page.locator("#tarea .libre").inputValue()) === "La portada", "al volver a entrar se pierde lo escrito");
  await page.locator("#lista-tarea").click();
  await page.locator("#estado-tarea").getByText("No se ha guardado. La lista de tu PC no responde").waitFor({ timeout: 5000 });
  debe((await page.locator("#tarea .libre").inputValue()) === "La portada" && (await page.locator("#lista-tarea").innerText()) === "Reintentar", "si falla se pierde lo escrito o no deja repetir");
  await fotos("falla");

  // Falla cuando ya te has ido: se dice donde estés, y lleva de vuelta.
  let soltar;
  await page.route("**/api/tarea/contestar", async (ruta) => { await new Promise((ok) => { soltar = ok; }); await ruta.continue(); });
  await page.locator("#lista-tarea").click();
  await page.locator("#atras").click();
  await page.locator(".portada").waitFor({ timeout: 5000 });
  soltar();
  const perdida = page.locator(".aviso-dec", { hasText: "No se ha guardado." });
  await perdida.waitFor({ timeout: 5000 }).catch(() => fallos.push("si falla cuando ya te has ido, no lo dice"));
  await page.unroute("**/api/tarea/contestar");
  if (await perdida.count()) {
    await fotos("perdida");
    await page.evaluate(() => ir({ vista: "terminales" }));
    await page.waitForTimeout(400);
    debe(await perdida.count() === 1, "al cambiar de pantalla el fallo desaparece");
    await perdida.click();
    await page.locator("#tarea .libre").waitFor({ timeout: 5000 });
    debe((await page.locator("#tarea .libre").inputValue()) === "La portada" && (await page.locator("#lista-tarea").innerText()) === "Reintentar", "y al volver no está lo escrito");
  }

  // Con la red lenta no se contesta dos veces, ni cambiando de idea ni saliendo y volviendo.
  await sembrar();
  await abrir(decide.clave);
  await page.route("**/api/tarea/contestar", async (ruta) => { await new Promise((ok) => { soltar = ok; }); await ruta.continue(); });
  await page.locator(".opcion").nth(0).click();
  await page.locator("#lista-tarea").click();
  await page.locator(".opcion").nth(2).click({ force: true });
  debe(await page.locator("#lista-tarea").isDisabled(), "mientras se manda deja mandar otra");
  await page.locator("#atras").click();
  await page.locator(".portada").waitFor({ timeout: 5000 });
  await page.evaluate((c) => { location.hash = `#tarea=${c}`; }, decide.clave);
  await page.locator("#tarea .opcion").first().waitFor({ timeout: 5000 });
  debe(await page.locator("#lista-tarea").isDisabled() && await page.locator(".opcion input").nth(0).isChecked(), "saliendo y volviendo se puede contestar dos veces");
  soltar();
  await page.locator(".tarea-hecha").waitFor({ timeout: 5000 });
  await page.unroute("**/api/tarea/contestar");
  r.unaVez = await contestadas();
  debe(r.unaVez.length === 1 && r.unaVez[0].sel.join() === "0", `llegan ${r.unaVez.length} respuestas`);

  // Falla, cambia de idea, sale y vuelve: lo de ahora. Y si ya la hizo en el PC, el fallo se va solo.
  await sembrar("La lista de tu PC no responde. Prueba otra vez en un minuto.");
  await abrir(decide.clave);
  await page.locator(".opcion").nth(0).click();
  await page.locator("#lista-tarea").click();
  await page.locator("#estado-tarea[data-falla]").waitFor({ timeout: 5000 });
  await page.locator(".opcion").nth(2).click();
  await page.locator("#atras").click();
  await page.locator(".portada").waitFor({ timeout: 5000 });
  await abrir(decide.clave);
  debe(await page.locator(".opcion input").nth(2).isChecked(), "tras un fallo vuelve lo que eligió antes, no lo de ahora");
  await page.evaluate((c) => localStorage.setItem("adeorq-movil-tareas-sin-guardar", JSON.stringify({ [c]: { titulo: "Una que ya no está", sel: [], texto: "", fallo: "x", visto: false } })), "c:ya-no-esta");
  await page.goto("about:blank");
  await page.goto(`${B}/`);
  await perdida.waitFor({ timeout: 5000 }).catch(() => fallos.push("al recargar la página se pierde el fallo"));
  if (await perdida.count()) {
    await perdida.click();
    await page.getByText("ya no está en tu lista").waitFor({ timeout: 5000 });
    await page.locator("#atras").click();
    await page.locator(".portada").waitFor({ timeout: 5000 });
    debe(await perdida.count() === 0, "la franja sigue aunque esa ya no esté en la lista");
  }

  // Un botón con un texto larguísimo no se sale, ni a 320 px.
  await page.request.post(`${B}/api/sembrar-tareas`, { headers: AUT, data: { tareas: [{ ...publica, botones: [{ texto: "Abrir".repeat(12), url: "https://ejemplo.com" }, { texto: "Copiar".repeat(10), copiar: "x" }] }] } });
  await page.setViewportSize({ width: 320, height: 640 });
  await abrir(publica.clave);
  r.fuera = await page.locator("#pie-tarea a, #pie-tarea button, .tarea-mas button").evaluateAll((x) => x.filter((b) => b.getBoundingClientRect().right > innerWidth || b.scrollWidth > b.clientWidth + 1).length);
  debe(r.fuera === 0 && (await sobra()) <= 0, "un botón con texto largo se sale a 320 px");
  await page.setViewportSize({ width: 390, height: 844 });
  await sembrar();

  await abrir("c:ya-no-esta");
  debe(/ya no está en tu lista/.test(await page.locator("#tarea").innerText()), "si ya no está no lo dice");
  await page.locator("#atras").click();
  await page.locator(".portada").waitFor({ timeout: 5000 });

  // Con la página ya abierta, el aviso solo cambia el `#`.
  await page.evaluate((c) => { location.hash = `#tarea=${c}`; }, decide.clave);
  await page.locator("#tarea .opcion").first().waitFor({ timeout: 5000 });
  return { fallos, r };
}
