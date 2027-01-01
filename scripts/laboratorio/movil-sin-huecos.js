// El historial de una terminal en el móvil, sin huecos ni saltos (2027-01-01, Munir:
// «el historial de la terminal en móvil sigue un poco roto»). Medido con una
// conversación suya de 43.770 líneas; aquí, con una inventada de 120 mensajes:
//   · se sube hasta donde empieza, en el Chat y en la Pantalla (se acababa a media
//     frase: 55 minutos y 7 mensajes de 115), sin repetir, sin desorden y sin que se
//     mueva lo que se lee;
//   · al encender el móvil con una petición colgada, lo nuevo sale enseguida (22 s);
//   · una respuesta que llega tarde no se lleva lo que ya se veía (3 s sin tu mensaje);
//   · cambiar de Chat a Pantalla no espera a la red ni pierde el sitio;
//   · lo último no se pinta dos veces en la Pantalla cuando el PC pliega las herramientas;
//   · lo que contestaste en Decisiones se lee como tu respuesta.
//
//   node scripts/laboratorio/doble-movil.mjs 4390
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/movil-sin-huecos.js
//
// Devuelve { pasos, fallos }.
async (page) => {
  const B = "http://127.0.0.1:4390";
  const fallos = [];
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const pasos = {};
  const espera = (ms) => page.waitForTimeout(ms);
  const al = (ruta, v) => fetch(`${B}${ruta}`, { method: "POST", headers: { Authorization: "Bearer clave-de-mentira", "Content-Type": "application/json" }, body: JSON.stringify(v) }).then((r) => r.json());
  const errores = [];
  page.on("pageerror", (e) => errores.push(String(e)));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });
  const { turnos, ultima } = await al("/api/sembrar-larga", { mensajes: 120 });
  const abrir = async () => { await page.goto(`${B}/?r=${Math.random()}#terminal=1@111`); await page.waitForSelector("#turnos .turno"); await espera(500); };
  const ultimoTuyo = () => page.evaluate(() => [...document.querySelectorAll('#turnos .turno[data-rol="tu"]')].at(-1)?.querySelector(".burbuja").textContent);

  // 1. Subir hasta el principio, mirando en cada tanda si se mueve la línea que se lee.
  const subir = (caja, filas) => page.evaluate(async ([caja, filas]) => {
    const c = document.querySelector(caja);
    const pausa = () => new Promise((ok) => setTimeout(ok, 16));
    const cuantas = () => c.querySelectorAll(filas).length;
    let movido = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 12000) {
      const n = cuantas();
      const ancla = [...c.querySelectorAll(filas)].find((x) => x.getBoundingClientRect().bottom > c.getBoundingClientRect().top + 60);
      const y = ancla?.getBoundingClientRect().top;
      await pausa();
      if (cuantas() !== n) { if (ancla?.isConnected) movido = Math.max(movido, Math.abs(ancla.getBoundingClientRect().top - y)); continue; }
      if (c.scrollTop <= 0 && /empieza/.test(c.querySelector(".lo-de-antes")?.textContent ?? "")) break;
      c.scrollTop -= 3000;
    }
    return { movido: Math.round(movido), letrero: c.querySelector(".lo-de-antes")?.textContent ?? null };
  }, [caja, filas]);
  await abrir();
  pasos.chat = await subir("#conversa", "#turnos .turno");
  const leidos = await page.evaluate(() => [...document.querySelectorAll("#turnos .turno .burbuja")].map((b) => b.innerText.replace(/\s+/g, " ").trim()));
  const esperados = turnos.map((t) => t.split("\n")[0]);
  pasos.chat.hay = leidos.length;
  debe(leidos.length === turnos.length && esperados.every((t, i) => leidos[i].startsWith(t)), `subiendo por el Chat salen los ${turnos.length} turnos, en orden y una vez (${leidos.length})`);
  debe(pasos.chat.movido <= 2, `al llegar lo de antes no se mueve lo que se lee (${pasos.chat.movido} px)`);
  debe(/empieza/.test(pasos.chat.letrero ?? ""), `arriba dice que ahí empieza (${pasos.chat.letrero})`);
  await page.click('[data-cara="pantalla"]');
  await espera(900);
  pasos.pantalla = await subir("#marco", "#pantalla .h-tu");
  const mias = await page.evaluate(() => [...document.querySelectorAll("#pantalla .h-tu")].map((x) => Number(/Pregunta (\d+):/.exec(x.textContent)?.[1])).filter(Boolean));
  debe(mias.length === 120 && mias.every((n, i) => n === i + 1), `y por la Pantalla, tus 120 mensajes, en orden (${mias.length}, del ${mias[0]} al ${mias.at(-1)})`);
  debe(pasos.pantalla.movido <= 2, `tampoco ahí se mueve lo que se lee (${pasos.pantalla.movido} px)`);

  // 2. El móvil se bloquea con una petición a medias; al encenderlo, lo nuevo.
  await al("/api/sembrar-hasta", { linea: ultima - 30 });
  await abrir();
  const antes = await ultimoTuyo();
  let colgar = true;
  let colgadas = 0;
  await page.route("**/api/**", (r) => { if (colgar) { colgadas++; return undefined; } return r.continue(); });
  while (!colgadas) await espera(50);
  const verse = (como) => page.evaluate((c) => { Object.defineProperty(document, "visibilityState", { value: c, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }, como);
  await verse("hidden");
  await al("/api/sembrar-hasta", { linea: 0 });
  colgar = false;
  let t0 = Date.now();
  await verse("visible");
  while ((await ultimoTuyo()) === antes && Date.now() - t0 < 6000) await espera(50);
  pasos.volver = Date.now() - t0;
  debe((await ultimoTuyo()) !== antes && pasos.volver < 2000, `al volver, lo nuevo sale enseguida (${pasos.volver} ms)`);
  await page.unroute("**/api/**");

  // 3. Una respuesta de antes que llega después no borra lo que ya se ve.
  await al("/api/sembrar-hasta", { linea: ultima - 30 });
  await abrir();
  const viejo = await ultimoTuyo();
  let retenida = false;
  await page.route("**/api/sesion?**", async (r) => {
    if (retenida) return r.continue();
    retenida = true;
    const resp = await r.fetch({ url: r.request().url().replace(/&(si|tras)=[^&]*/g, "") + "&si=" });
    await espera(1800);
    return r.fulfill({ response: resp }).catch(() => {});
  });
  while (!retenida) await espera(20);
  await espera(150);
  await al("/api/sembrar-hasta", { linea: 0 });
  await page.evaluate(() => { const t = document.getElementById("texto"); t.value = "sigue"; t.dispatchEvent(new Event("input")); document.getElementById("enviar").click(); });
  const visto = [];
  t0 = Date.now();
  while (Date.now() - t0 < 4500) { const u = (await ultimoTuyo()) === viejo ? "viejo" : "nuevo"; if (visto.at(-1) !== u) visto.push(u); await espera(40); }
  pasos.desorden = visto;
  debe(visto.join() === "viejo,nuevo" || visto.join() === "nuevo", `lo que ya se ve no desaparece (${visto.join(" → ")})`);
  await page.unroute("**/api/sesion?**");
  await page.evaluate(() => localStorage.removeItem("adeorq-movil-mandados"));

  // 4. Cambiar de cara con 700 ms de red, leyendo por la mitad.
  await abrir();
  await page.evaluate(() => { const c = document.getElementById("conversa"); c.scrollTop = Math.round(c.scrollHeight * 0.6); });
  await espera(300);
  const sitio = await page.evaluate(() => document.getElementById("conversa").scrollTop);
  await page.route("**/api/**", async (r) => { await espera(700); return r.continue().catch(() => {}); });
  const cambiar = async (cara, el) => {
    const t = Date.now();
    await page.click(`[data-cara="${cara}"]`);
    await page.waitForFunction((x) => !document.getElementById(x).hidden, el, { polling: 20, timeout: 8000 });
    return Date.now() - t;
  };
  pasos.cara = { aPantalla: await cambiar("pantalla", "marco") };
  await espera(1600);
  pasos.cara.aChat = await cambiar("conversa", "conversa");
  await espera(1600);
  pasos.cara.movido = Math.abs((await page.evaluate(() => document.getElementById("conversa").scrollTop)) - sitio);
  debe(pasos.cara.aPantalla < 400 && pasos.cara.aChat < 400, `cambiar de cara no espera a la red (${pasos.cara.aPantalla} y ${pasos.cara.aChat} ms)`);
  debe(pasos.cara.movido <= 2, `y se vuelve a donde se leía (${pasos.cara.movido} px)`);
  await page.unroute("**/api/**");

  // 5. Doce herramientas que el PC enseña plegadas: lo de antes de ellas sigue en la pantalla viva.
  pasos.corte = await page.evaluate(() => {
    const uso = Array.from({ length: 12 }, (_, i) => ({ t: "uso", n: "Bash", d: `node medir-el-riego-de-la-parte-${i}.mjs --con-una-orden-larga --que-ocupa-su-renglon-entero` }));
    const piezas = [{ t: "dice", x: "Esto es de hace un rato y ya no está en la pantalla." }, { t: "tu", x: "¿Cómo va el riego del invernadero grande?" }, { t: "dice", x: "Mido el riego de las doce partes." }, ...uso, { t: "dice", x: "Las doce partes riegan a su hora." }];
    const viva = ["❯ ¿Cómo va el riego del invernadero grande?", "", "● Mido el riego de las doce partes.", "", "  Ran 12 shell commands", "", "● Las doce partes riegan a su hora.", "", "❯ "];
    return cortarHistoria(piezas, viva);
  });
  debe(JSON.stringify(pasos.corte).includes("hace un rato") && !JSON.stringify(pasos.corte).includes("doce partes"), `lo que ya está en la pantalla viva no se pinta también en el historial (${JSON.stringify(pasos.corte).slice(0, 160)})`);

  // 6. La respuesta a una decisión, como tuya; y lo que no encaja, tal cual.
  await abrir();
  await al("/api/sembrar-turno", { rol: "tu", texto: "Ana ha contestado a «El color de la portada» (decisión d1a2b3c4d5e6):\nA) ¿Qué azul?: opción 2, «El azul noche». Con sus palabras: «pero más suave»\nB) ¿Y la letra?: ninguna de las opciones. Con sus palabras: «la de siempre»" });
  await page.waitForSelector(".contestada", { timeout: 6000 }).catch(() => {});
  pasos.contestada = await page.evaluate(() => { const c = document.querySelector(".contestada"); return c && { de: c.querySelector("small").textContent, dt: [...c.querySelectorAll("dt")].map((x) => x.textContent), dd: [...c.querySelectorAll("dd")].map((x) => x.innerText) }; });
  debe(JSON.stringify(pasos.contestada) === JSON.stringify({ de: "Tu respuesta a «El color de la portada»", dt: ["¿Qué azul?", "¿Y la letra?"], dd: ["El azul noche\npero más suave", "la de siempre"] }), `tu respuesta a una decisión se lee como tuya (${JSON.stringify(pasos.contestada)})`);
  // Cada turno con su hora, y el día donde cambia.
  pasos.horas = await page.evaluate(() => ({ sin: [...document.querySelectorAll("#turnos .turno")].filter((t) => !/^\d\d:\d\d$/.test(t.querySelector(":scope > .hora")?.textContent ?? "")).length, dias: document.querySelectorAll("#turnos .dia").length }));
  debe(pasos.horas.sin === 0 && pasos.horas.dias >= 1, `cada turno dice su hora y cada día su nombre (${JSON.stringify(pasos.horas)})`);

  debe(!errores.length, `sin errores en la página (${errores.join(" | ").slice(0, 300)})`);
  return { pasos, fallos };
}
