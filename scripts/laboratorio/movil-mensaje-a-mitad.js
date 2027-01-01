// Lo que mandas a una terminal desde el móvil no desaparece. Munir, 2027-01-01:
// «no entiendo porque he escrito una cosa en adeorq movil antes y a desaparecido».
//
// Con el agente a media faena, Claude Code tiene el mensaje en cola hasta que
// acaba el paso. La página vaciaba la caja y no lo enseñaba en ningún sitio:
//   · se ve en cuanto se manda, debajo de la conversación, y dice que está enviado;
//   · sigue ahí con las vueltas del sondeo y al recargar la página;
//   · al llegar en la conversación del PC sale una vez, en su sitio y sin letrero;
//   · dos iguales seguidos son dos, y el primero que llega no se lleva al otro;
//   · subido leyendo, mandar no mueve la línea de delante;
//   · si no llega y la terminal está parada, lo dice, lleva a la pantalla y vuelve a la caja;
//   · una orden («/compact») no deja nada esperando, que no es un mensaje;
//   · y una foto adjunta se dice «Foto», no con su ruta en el PC.
//
//   node scripts/laboratorio/bancos-movil.mjs a-mitad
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
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });

  const abrir = async (n) => {
    await page.goto(`${B}/?r=${n}#terminal=1@111`);
    await page.waitForSelector("#turnos .turno");
    await page.waitForTimeout(500);
  };
  const post = (ruta, data) => page.request.post(`${B}${ruta}`, { headers: AUT, data });
  const llega = (rol, texto, hora) => post("/api/sembrar-turno", { rol, texto, hora: new Date(hora).toISOString() });
  const mandar = async (texto) => {
    await page.fill("#texto", texto);
    await page.click("#enviar");
    await page.waitForFunction(() => !document.getElementById("texto").value);
  };
  // Cuántas veces se ve ese texto en la conversación, y qué dice lo que espera.
  const mirar = (texto) => page.evaluate((x) => ({
    veces: [...document.querySelectorAll('#conversa .turno[data-rol="tu"] .burbuja')].filter((b) => b.innerText.trim() === x).length,
    esperan: [...document.querySelectorAll(".por-llegar")].map((t) => `${t.querySelector(".burbuja").innerText.trim()} | ${t.querySelector("small").innerText.trim()}`),
    guardado: localStorage.getItem("adeorq-movil-mandados"),
  }), texto);
  const foto = async (nombre) => { if (env.FOTOS) await page.screenshot({ path: `${env.FOTOS}/${nombre}.png` }); };
  const vuelta = () => page.waitForTimeout(3600);

  // 1. Se ve al mandarlo, con el agente trabajando.
  await abrir(1);
  const uno = "Y la cabecera también, porfa";
  const antes = Date.now();
  await mandar(uno);
  await page.waitForTimeout(400);
  pasos.alMandar = await mirar(uno);
  debe(pasos.alMandar.veces === 1, `al mandarlo se ve una vez (${pasos.alMandar.veces})`);
  debe(/Enviado\. Lo lee en cuanto acabe este paso\./.test(pasos.alMandar.esperan[0] || ""), `dice que está enviado (${pasos.alMandar.esperan})`);
  debe(await page.evaluate(() => { const c = document.getElementById("conversa"); return c.scrollHeight - c.scrollTop - c.clientHeight < 5; }), "y se ve: la conversación baja hasta él");
  await foto("1-al-mandarlo");

  // 2. Sigue con las vueltas y al recargar.
  await vuelta();
  pasos.trasUnaVuelta = await mirar(uno);
  debe(pasos.trasUnaVuelta.veces === 1, "sigue tras una vuelta del sondeo");
  await abrir(2);
  pasos.trasRecargar = await mirar(uno);
  debe(pasos.trasRecargar.veces === 1, `sigue al recargar la página (${pasos.trasRecargar.veces})`);
  await foto("2-tras-recargar");

  // 3. Llega: una vez, sin letrero, y con lo que dijo el agente detrás.
  await llega("tu", `[móvil] ${uno}`, antes + 900);
  await llega("agente", "Vale, la cabecera también.", antes + 2000);
  await vuelta();
  pasos.alLlegar = await mirar(uno);
  debe(pasos.alLlegar.veces === 1 && !pasos.alLlegar.esperan.length, `al llegar sale una vez y ya no espera (${JSON.stringify(pasos.alLlegar)})`);
  debe(!pasos.alLlegar.guardado || pasos.alLlegar.guardado === "{}", "y no queda guardado");
  await abrir(3);
  debe((await mirar(uno)).veces === 1, "recargada después, sigue una vez");
  await foto("3-ya-ha-llegado");

  // 4. Dos iguales son dos.
  const t2 = Date.now();
  await mandar("sigue");
  await page.waitForTimeout(1100);
  await mandar("sigue");
  await page.waitForTimeout(300);
  debe((await mirar("sigue")).esperan.length === 2, "dos iguales esperan los dos");
  // El primero llega tarde: su hora es posterior a la de los dos.
  await llega("tu", "[móvil] sigue", t2 + 2500);
  await vuelta();
  pasos.unoDeDos = await mirar("sigue");
  debe(pasos.unoDeDos.veces === 2 && pasos.unoDeDos.esperan.length === 1, `llega uno y el otro sigue esperando (${JSON.stringify(pasos.unoDeDos)})`);
  await vuelta();
  debe((await mirar("sigue")).esperan.length === 1, "y a la vuelta siguiente también");
  await llega("tu", "[móvil] sigue", t2 + 2600);
  await vuelta();
  debe((await mirar("sigue")).esperan.length === 0, "llega el segundo y no espera ninguno");

  // 5. Leyendo más arriba, mandar no mueve la línea.
  const sitio = () => page.evaluate(() => {
    const c = document.getElementById("conversa"), arriba = c.getBoundingClientRect().top;
    const l = window.laLinea ??= [...c.querySelectorAll(".burbuja > *")].find((x) => x.getBoundingClientRect().top > arriba + 200);
    return l.getBoundingClientRect().top;
  });
  await page.evaluate(() => { const c = document.getElementById("conversa"); c.scrollTop = c.scrollHeight / 2; });
  await page.waitForTimeout(200);
  const y0 = await sitio();
  await page.evaluate(() => { const t = document.getElementById("texto"); t.value = "desde arriba"; t.dispatchEvent(new Event("input")); document.getElementById("enviar").click(); });
  await page.waitForTimeout(1500);
  pasos.corrido = Math.abs((await sitio()) - y0);
  debe(pasos.corrido <= 1, `leyendo arriba no se mueve (${pasos.corrido} px)`);
  debe((await mirar("desde arriba")).esperan.length === 1, "y espera abajo");

  // 6. Parada y sin llegar: se dice, se mira en la pantalla y se puede volver a escribir.
  await post("/api/sembrar-pantalla", { panel: 1, estado: "lista", filas: ["● Listo.", "", "❯ "] });
  await page.evaluate(() => {
    const m = JSON.parse(localStorage.getItem("adeorq-movil-mandados"));
    for (const k of Object.keys(m)) for (const x of m[k].lista) x.cuando -= 60000;
    localStorage.setItem("adeorq-movil-mandados", JSON.stringify(m));
  });
  await abrir(4);
  pasos.sinLlegar = await mirar("desde arriba");
  debe(/Aún no ha entrado en la conversación/.test(pasos.sinLlegar.esperan[0] || ""), `parada, dice que no ha entrado (${pasos.sinLlegar.esperan})`);
  await foto("4-parada-y-sin-llegar");
  debe(!/díselo abajo/.test(await page.evaluate(() => document.getElementById("ahora").innerText)), "y no invita a decírselo: ya está dicho");
  await page.click("[data-ver-pantalla]");
  await page.waitForFunction(() => !document.getElementById("marco").hidden);
  await page.click('.pestanas .pastilla[data-cara="conversa"]');
  await page.waitForSelector("[data-reescribir]");
  await page.fill("#texto", "otra cosa");
  await page.click("[data-reescribir]");
  pasos.reescrito = await page.evaluate(() => document.getElementById("texto").value);
  debe(pasos.reescrito === "otra cosa\ndesde arriba" && (await mirar("desde arriba")).veces === 0, `vuelve a la caja sin pisar lo que había (${pasos.reescrito})`);

  // 7. Una orden no es un mensaje.
  await mandar("/compact guarda lo del menú");
  await page.waitForTimeout(300);
  debe((await mirar("x")).esperan.length === 0, "una orden no se queda esperando");

  // 8. Uno de antes de lo que cabe en la conversación que llega: ya pasó.
  await page.route(/\/api\/sesion\?/, (ruta) => ruta.fulfill({ contentType: "application/json", body: JSON.stringify({ firma: "corta", turnos: [{ rol: "agente", texto: "Mucho después.", hora: new Date(Date.now() + 3600000).toISOString(), herramientas: [], pasos: [] }] }) }));
  await page.evaluate(() => localStorage.setItem("adeorq-movil-mandados", JSON.stringify({ "t:111:1": { visto: 0, lista: [{ texto: "de ayer", de: "C:\\proyectos\\Adeorq|s-1", hora: Date.now(), cuando: Date.now() }] } })));
  await abrir(5);
  pasos.yaPaso = await mirar("de ayer");
  debe(pasos.yaPaso.veces === 0, "uno que ya quedó más arriba de lo que cabe no espera para siempre");
  await page.unroute(/\/api\/sesion\?/);

  // 9. Lo que adjuntas viaja como su ruta en el PC, y no es lo que escribiste: «Foto».
  const P = "C:\\Users\\Prueba\\AppData\\Local\\Adeorq\\pastes\\";
  await page.evaluate(() => localStorage.removeItem("adeorq-movil-mandados"));
  await llega("tu", `[móvil] Así no, mira ${P}movil-1790000000001-Screenshot_20270101_071840_Chrome.jpg ${P}movil-1790000000002-20270101_0718.png`, Date.now() + 5000);
  await llega("tu", `[móvil] "${P.replace("Prueba", "Ana Mar")}movil-1790000000003-factura-enero.pdf"`, Date.now() + 6000);
  await post("/api/sembrar-pantalla", { panel: 1, estado: "a_medias", filas: ["* Galloping… (29s · ↓ 2.6k tokens)", "", "❯ "] });
  await abrir(6);
  await mandar(`y esta ${P}movil-1790000000004-IMG-20270101-WA0001.jpg`);
  await page.waitForTimeout(300);
  pasos.conFoto = await page.evaluate(() => [...document.querySelectorAll('#conversa .turno[data-rol="tu"] .burbuja')].slice(-3).map((b) => ({ dice: b.innerText.replace(/\s+/g, " ").trim(), chips: [...b.querySelectorAll(".chip-img")].map((c) => c.textContent) })));
  debe(JSON.stringify(pasos.conFoto) === JSON.stringify([
    { dice: "Así no, mira Foto Foto", chips: ["Foto", "Foto"] },
    { dice: "factura-enero.pdf", chips: ["factura-enero.pdf"] },
    { dice: "y esta Foto", chips: ["Foto"] },
  ]), `lo adjuntado se dice sin su ruta, también lo que espera (${JSON.stringify(pasos.conFoto)})`);
  await foto("5-con-foto");
  await llega("tu", `[móvil] y esta ${P}movil-1790000000004-IMG-20270101-WA0001.jpg`, Date.now() + 7000);
  await vuelta();
  debe((await mirar("y esta Foto")).veces === 1 && !(await mirar("x")).esperan.length, "y con foto también se reconoce al llegar");
  // Una ruta de otro sitio se enseña entera: la escribiste tú.
  pasos.otraRuta = await page.evaluate(() => loTuyoHtml("abre C:\\proyectos\\web\\pastes.txt y C:\\proyectos\\pastes\\hola.png [adjunto 3]"));
  debe(!/chip-img/.test(pasos.otraRuta) && /\[adjunto 3\]/.test(pasos.otraRuta), `las demás rutas no se tocan (${pasos.otraRuta})`);

  return { pasos, fallos };
}
