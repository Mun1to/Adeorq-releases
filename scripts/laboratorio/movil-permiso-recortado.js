// Un permiso de Claude Code en una terminal de 9 filas, contestado desde el móvil
// (el vídeo de Munir del 2027-01-01: no salían botones, y su «1» se fue a la cola).
// La pantalla la pinta `claude-de-mentira.ts` y a la página le llega como la manda la
// ventana. Lo que la ventana y la terminal hacen con eso lo mide `permiso-movil-check`;
// esto, la página en un navegador. Lo que fija:
//   · los dos botones salen en Chat y en Pantalla, con qué va a ejecutar y dónde;
//   · tocar uno, o escribir solo su número en la caja, manda esa tecla suelta;
//   · un mensaje no se manda, no contesta al permiso y se queda en la caja;
//   · si no ha entrado, lo dice, y los botones siguen.
//
//   node scripts/laboratorio/bancos-movil.mjs permiso-recortado      (FOTOS=<carpeta>)
//
// Devuelve { pasos, fallos }.
async (page) => {
  const B = "http://127.0.0.1:4390";
  const AUT = { Authorization: "Bearer clave-de-mentira" };
  const fallos = [];
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const pasos = {};
  const sembrar = (cual, mas = {}) => page.request.post(`${B}/api/sembrar-pregunta`, { headers: AUT, data: { panel: 4, cual, ...mas } });
  const hecho = async () => (await page.request.get(`${B}/api/recortado-hecho?panel=4`, { headers: AUT })).json();
  const carpeta = typeof process === "undefined" ? "" : process.env.FOTOS;
  const foto = async (nombre) => { if (carpeta) await page.screenshot({ path: `${carpeta}/${nombre}.png` }); };
  const abrir = async (cual, mas) => {
    await sembrar(cual, mas);
    await page.goto(`${B}/?r=${Math.random()}#terminal=4@111`);
    await page.waitForSelector('#ahora[data-tipo="pregunta"] .opciones-menu button');
    await page.waitForTimeout(900);
  };
  const leer = () => page.evaluate(() => {
    const el = document.getElementById("ahora");
    const caja = (x) => { const r = x.getBoundingClientRect(); return { arriba: Math.round(r.top), abajo: Math.round(r.bottom), alto: Math.round(r.height), ancho: Math.round(r.width) }; };
    const botones = [...el.querySelectorAll(".opciones-menu button")];
    const cmd = el.querySelector(".menu-cmd");
    return {
      que: el.querySelector(".menu-que")?.textContent ?? "", cmd: cmd?.textContent ?? "", pregunta: el.querySelector(".ahora-que")?.textContent ?? "",
      queArribaDeLosBotones: !!el.querySelector(".menu-que") && caja(el.querySelector(".menu-que")).arriba < caja(botones[0]).arriba,
      queEntera: (() => { const q = el.querySelector(".menu-que"); return !!q && q.scrollWidth <= q.clientWidth; })(),
      ops: botones.map((b) => b.querySelector(".op-txt > span")?.textContent), cajas: botones.map(caja),
      alto: innerHeight, ancho: document.documentElement.scrollWidth,
    };
  });
  // Verse es que en su centro y en sus dos bordes no haya otra cosa encima: con el aviso de
  // «esta sesión pesa demasiado» la cabecera tapaba el qué y dónde, y también el «No ha
  // entrado». La terminal 4 lo lleva (83 %), que es el caso malo y el que le pasa.
  const seVe = (sel) => page.evaluate((s) => {
    const x = document.querySelector(s);
    if (!x || x.hidden) return false;
    const r = x.getBoundingClientRect();
    return [r.top + 3, (r.top + r.bottom) / 2, r.bottom - 3].every((y) => {
      const hay = document.elementFromPoint(r.left + Math.min(30, r.width / 2), y);
      return !!hay && (x.contains(hay) || hay.contains(x));
    });
  }, sel);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });

  // 1. Los botones, en las dos caras.
  for (const cara of ["conversa", "pantalla"]) {
    await abrir("recortado");
    await page.click(`#pestanas [data-cara="${cara}"]`);
    await page.waitForTimeout(500);
    const v = (pasos[cara] = await leer());
    await foto(`permiso-${cara}`);
    debe(v.ops.join() === "Yes,No", `${cara}: los dos botones (${v.ops})`);
    debe(v.que === "git push y 2 más en ./panel-privado" && v.queEntera, `${cara}: qué y dónde, en una línea y sin cortar (${v.que})`);
    debe(v.queArribaDeLosBotones, `${cara}: y encima de los botones`);
    debe(/^cd \.\/panel-privado && .*git push origin HEAD:refs\/heads\/feat\/el-boton-nuevo-del-panel 2>&1 .*nuevo"$/.test(v.cmd), `${cara}: la orden entera (${v.cmd})`);
    debe(v.cajas.every((c) => c.alto >= 44 && c.arriba >= 0 && c.abajo <= v.alto), `${cara}: los botones se ven y se tocan (${JSON.stringify(v.cajas)})`);
    debe(v.ancho <= 390, `${cara}: nada se sale por la derecha (${v.ancho})`);
    for (const sel of ["#ahora .ahora-cab", "#ahora .menu-que", "#ahora .ahora-que", '#ahora button[data-num="1"]', '#ahora button[data-num="2"]']) {
      debe(await seVe(sel), `${cara}: se ve ${sel}, sin nada encima`);
    }
    // En un móvil bajo y con el teclado fuera, lo que cede es la orden, que se desliza.
    for (const height of [440, 520]) {
      await page.setViewportSize({ width: 360, height });
      await page.waitForTimeout(400);
      await foto(`permiso-${cara}-${height}`);
      for (const sel of ["#ahora .menu-que", '#ahora button[data-num="1"]', '#ahora button[data-num="2"]']) {
        debe(await seVe(sel), `${cara}: a 360x${height} también se ve ${sel}`);
      }
      debe(await page.$eval("#ahora", (x) => x.scrollHeight <= x.clientHeight + 1), `${cara}: a 360x${height} la tarjeta cabe sin deslizarla`);
    }
    const sigue = () => page.$eval("#ahora .menu-cuerpo", (x) => x.dataset.sigue);
    debe((await sigue()) === "true", `${cara}: y se nota que la orden sigue`);
    await page.$eval("#ahora .menu-cuerpo", (x) => { x.scrollTop = x.scrollHeight; });
    await page.waitForTimeout(150);
    debe((await sigue()) === "false", `${cara}: hasta llegar a su final`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.click(`#ahora button[data-num="${cara === "conversa" ? 1 : 2}"]`);
    await page.waitForTimeout(900);
    const h = await hecho();
    debe(h.recibido.join() === (cara === "conversa" ? "1" : "2") && h.elegidas.length === 1 && !h.mensajes.length, `${cara}: el toque llega como tecla suelta (${JSON.stringify(h)})`);
    debe(await page.$eval("#ahora", (x) => x.dataset.tipo !== "pregunta"), `${cara}: y los botones se van`);
    debe(await page.$eval("#ahora", (x) => x.parentElement.id === "conversa"), `${cara}: y el pie vuelve al chat, no se queda en la caja`);
  }

  // 2. Solo el número, escrito en la caja.
  await abrir("recortado");
  await page.fill("#texto", "1");
  await page.click("#enviar");
  await page.waitForTimeout(900);
  pasos.numero = await hecho();
  debe(pasos.numero.recibido.join() === "1" && pasos.numero.elegidas.length === 1 && !pasos.numero.mensajes.length, `un «1» escrito es la tecla, sin marca ni Intro (${JSON.stringify(pasos.numero)})`);
  debe((await page.inputValue("#texto")) === "", "y la caja queda vacía");

  // 3. Un mensaje normal: ni contesta, ni se pierde.
  await abrir("recortado");
  await page.fill("#texto", "sigue con eso");
  await page.click("#enviar");
  await page.waitForSelector("#fallo:not([hidden])");
  await page.waitForTimeout(400);
  pasos.mensaje = { ...(await hecho()), caja: await page.inputValue("#texto"), dice: await page.textContent("#fallo") };
  await foto("permiso-mensaje");
  if (carpeta) {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(300);
    await foto("permiso-oscuro");
    await page.emulateMedia({ colorScheme: "light" });
  }
  debe(pasos.mensaje.recibido.length === 0 && pasos.mensaje.caja === "sigue con eso", `un mensaje se queda en la caja y no toca el permiso (${JSON.stringify(pasos.mensaje)})`);
  debe(/contéstala primero/.test(pasos.mensaje.dice), `y dice por qué (${pasos.mensaje.dice})`);
  debe(await seVe("#fallo"), "y se ve, que detrás de la cabecera no se lee");
  const lejos = await page.evaluate(() => document.getElementById("texto").getBoundingClientRect().top - document.getElementById("fallo").getBoundingClientRect().bottom);
  debe(lejos >= 0 && lejos < 40, `y pegado a donde escribes (${lejos} px)`);
  debe(await seVe("#ahora .menu-que"), "sin tapar qué va a ejecutar");
  debe((await leer()).ops.length === 2, "con los botones delante");
  await page.click('#ahora button[data-num="1"]');
  await page.waitForTimeout(900);
  await page.click("#enviar");
  await page.waitForTimeout(900);
  pasos.despues = await hecho();
  debe(pasos.despues.recibido[0] === "1" && pasos.despues.mensajes.join() === "[móvil] sigue con eso", `contestado el permiso, el mensaje sale (${JSON.stringify(pasos.despues)})`);

  // 4. Si no entra, lo dice y los botones vuelven.
  await abrir("recortado", { sordo: true });
  await page.click('#ahora button[data-num="1"]');
  debe((await page.$eval("body", () => document.querySelector('#ahora button[data-num="1"]')?.dataset.va)) === "Mandando…" || /No ha entrado/.test(await page.innerText("body")), "al pulsar, el botón dice que lo está mandando");
  await page.waitForFunction(() => /No ha entrado, prueba otra vez/.test(document.body.innerText), null, { timeout: 6000 }).catch(() => fallos.push("si no entra, no lo dice"));
  await page.waitForTimeout(300);
  await foto("permiso-no-entra");
  debe(await seVe("#fallo") && (await page.textContent("#fallo")) === "No ha entrado, prueba otra vez.", "y el «No ha entrado» se ve, dicho una vez");
  await page.waitForFunction(() => document.querySelector('#ahora button[data-num="1"]')?.disabled === false, null, { timeout: 8000 }).catch(() => fallos.push("los botones no vuelven"));
  pasos.sordo = await hecho();
  debe(!pasos.sordo.mensajes.length, `y nada acaba en la cola (${JSON.stringify(pasos.sordo)})`);

  // 5. Una pregunta suya recortada, con la respuesta escrita por ti.
  await abrir("color");
  pasos.color = await leer();
  await foto("permiso-pregunta");
  debe(pasos.color.ops.join() === "Azul,Verde,Naranja,Escribir otra respuesta", `sus cuatro opciones (${pasos.color.ops})`);
  await page.click("#ahora button[data-escribir]");
  await page.fill("#ahora .menu-escribir textarea", "Turquesa");
  await page.click("#ahora .menu-mandar");
  await page.waitForTimeout(1400);
  pasos.tuya = await hecho();
  debe(pasos.tuya.elegidas.join() === "Turquesa" && !pasos.tuya.mensajes.length, `y la tuya la contesta (${JSON.stringify(pasos.tuya)})`);

  // 6. Si el PC no lo ha podido leer entero, ni un botón: con solo «Yes» no se decide nada.
  await sembrar("recortado", { suelta: true });
  await page.goto(`${B}/?r=${Math.random()}#terminal=4@111`);
  await page.waitForSelector('#ahora[data-tipo="pregunta"] .menu-nota');
  await page.waitForTimeout(900);
  await foto("permiso-a-medias");
  debe(!(await page.$("#ahora .opciones-menu button")) && /contéstala en el PC/.test(await page.innerText("#ahora")), "a medias no da botones, y dice dónde se contesta");
  return { pasos, fallos };
}
