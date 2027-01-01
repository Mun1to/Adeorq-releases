// Llevarte lo que te enseñan y contestar debajo (2027-01-01). Un vídeo de «Para ver» solo
// se podía ver («dame el vídeo para descargar»), y una página que pedía respuestas no
// tenía dónde darlas.
//   · una imagen y un vídeo se guardan en el móvil, enteros y con su nombre; el vídeo se
//     pide a trozos, que es como lo sirve el PC;
//   · «Compartir» abre la hoja del móvil con el archivo;
//   · lo que contestas va a la terminal que te lo enseñó, diciendo de qué hablas; si ya
//     no está abierta, no sale la caja;
//   · nada se sale ni se tapa a 360 y 390 px, en claro y en oscuro.
//
//   node scripts/laboratorio/bancos-movil.mjs para-ver-llevar
//
// Devuelve { pasos, fallos }.
async (page) => {
  const B = "http://127.0.0.1:4390";
  const AUT = { Authorization: "Bearer clave-de-mentira" };
  const FOTOS = globalThis.process?.env.FOTOS;
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  await page.addInitScript(() => {
    navigator.canShare = () => true;
    navigator.share = async (v) => { window.__compartido = { nombre: v.files[0].name, pesa: v.files[0].size, tipo: v.files[0].type }; };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });
  const lista = (await (await page.request.get(`${B}/api/compartidos`, { headers: AUT })).json()).compartidos;
  const de = (tipo) => lista.find((c) => c.tipo === tipo);
  const abrir = async (c) => { await page.goto(`${B}/?r=${Math.random()}#ver=${c.id}`); await page.waitForSelector("#titulo small"); await page.waitForTimeout(700); };
  const guardar = async () => {
    const [d] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), page.click('[data-lleva="guardar"]')]);
    const { createHash } = await import("node:crypto");
    const fs = await import("node:fs");
    const b = fs.readFileSync(await d.path());
    return { nombre: d.suggestedFilename(), pesa: b.length, huella: createHash("sha1").update(b).digest("hex") };
  };

  // El vídeo: 9 MB en tres trozos, entero.
  const rangos = [];
  page.on("request", (r) => { if (r.url().includes("/api/compartido/video") && r.resourceType() === "fetch") rangos.push(r.headers().range); });
  await abrir(de("video"));
  pasos.video = await guardar();
  pasos.rangos = rangos;
  const igual = await page.evaluate(async () => {
    const b = new Uint8Array(9000000); for (let i = 0; i < b.length; i++) b[i] = i % 251;
    return [...new Uint8Array(await crypto.subtle.digest("SHA-1", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
  });
  debe(pasos.video.pesa === 9000000 && pasos.video.huella === igual, `el vídeo llega entero (${JSON.stringify(pasos.video)})`);
  debe(pasos.video.nombre === "El vídeo de hoy cómo se monta el escaparate.mp4", `con su nombre (${pasos.video.nombre})`);
  debe(rangos.length === 3, `a trozos (${rangos})`);
  await page.click('[data-lleva="compartir"]');
  await page.waitForTimeout(300);
  pasos.compartido = await page.evaluate(() => window.__compartido);
  debe(pasos.compartido?.pesa === 9000000 && pasos.compartido.tipo === "video/mp4", `compartir lleva el archivo (${JSON.stringify(pasos.compartido)})`);
  debe(rangos.length === 3, "sin bajarlo otra vez");

  // Contestar debajo: llega a la terminal que lo enseñó, con de qué hablas.
  let mandado = null;
  page.on("request", (r) => { if (r.url().endsWith("/api/terminal/escribir")) mandado = r.postDataJSON(); });
  await page.fill("#contestar-visto textarea", "el minuto dos, más corto");
  // Salir y volver no se lleva lo escrito.
  await page.evaluate(() => ir({ vista: "compartidos" }));
  await abrir(de("video"));
  pasos.borrador = await page.inputValue("#contestar-visto textarea");
  debe(pasos.borrador === "el minuto dos, más corto", `lo escrito sigue al volver (${pasos.borrador})`);
  await page.click("#contestar-visto .enviar");
  await page.waitForSelector(".ver-dice button");
  pasos.mandado = mandado;
  debe(mandado?.panel === 2 && mandado.arranque === 111 && mandado.sobre === de("video").id && mandado.texto === "Sobre «El vídeo de hoy: cómo se monta el escaparate», que me has enseñado: el minuto dos, más corto", `la respuesta va a su terminal (${JSON.stringify(mandado)})`);
  debe((await page.inputValue("#contestar-visto textarea")) === "", "y la caja queda vacía");
  for (const [w, tema] of [[360, "dark"], [390, "light"]]) {
    await page.emulateMedia({ colorScheme: tema });
    await page.setViewportSize({ width: w, height: 780 });
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const r = (s) => document.querySelector(s)?.getBoundingClientRect();
      return { ancho: document.documentElement.scrollWidth, pie: r("#pie-visto").bottom, alto: innerHeight, altos: [...document.querySelectorAll("#pie-visto button:not(.ver-dice button)")].map((b) => Math.round(b.getBoundingClientRect().height)), cortados: [...document.querySelectorAll(".ver-mandos button")].filter((b) => b.scrollWidth > b.clientWidth + 1).length };
    });
    pasos[`${w}-${tema}`] = m;
    debe(m.ancho <= w && m.pie <= m.alto + 1 && !m.cortados, `${w} ${tema}: cabe entero (${JSON.stringify(m)})`);
    if (FOTOS) await page.screenshot({ path: `${FOTOS}/para-ver-${w}-${tema}.png` });
  }

  // La imagen se guarda; sin terminal que la espere, no hay caja de contestar.
  await abrir(de("imagen"));
  pasos.imagen = await guardar();
  debe(pasos.imagen.nombre === "Cartel de enero.png" && pasos.imagen.pesa > 1000, `la imagen se guarda (${JSON.stringify(pasos.imagen)})`);
  pasos.cerrada = await page.textContent("#ver-cerrada").catch(() => "");
  debe(!(await page.$("#contestar-visto")) && /ya no está abierta/.test(pasos.cerrada), `de una terminal que ya no está, no sale la caja y se dice (${pasos.cerrada})`);
  if (FOTOS) await page.screenshot({ path: `${FOTOS}/para-ver-imagen.png` });
  await page.click("#ver-cerrada button");
  await page.waitForSelector("#hilo");
  pasos.aAdeo = await page.inputValue("textarea");
  debe(pasos.aAdeo.startsWith("Sobre «Cartel de enero», que me habéis enseñado:"), `y se le puede decir a Adeo (${pasos.aAdeo})`);
  await abrir(de("pagina"));
  debe(await page.$eval("#pie-visto", (p) => p.hidden), "una página sin terminal detrás no lleva pie");
  return { pasos, fallos };
}
