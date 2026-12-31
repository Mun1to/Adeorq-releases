// Un dictado que se queda a medias no se pierde (Munir, 2026-12-26: cerró la página
// sin querer antes de que se escribiera y tuvo que dictarlo todo otra vez). El PC
// guarda lo que ya le había llegado, y al volver a esa terminal se ofrece escribirlo.
//
//   node scripts/laboratorio/doble-movil.mjs 4390
//   node scripts/laboratorio/banco-sin-mcp.mjs scripts/laboratorio/movil-audio-a-medias.js
//
// El micrófono es un tono hecho aquí y el PC, uno de mentira: no se abre el de esta
// máquina ni suena nada. Lo que hace el PC con los trozos lo prueba `voz/movil.rs`.
// `FOTOS=<carpeta>` guarda la foto del aviso. Devuelve { pasos, fallos }.
async (page) => {
  const B = "http://127.0.0.1:4390";
  const env = globalThis.process?.env ?? {};
  const fallos = [];
  const pasos = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  await page.setViewportSize({ width: 412, height: 721 });
  await page.addInitScript(() => {
    // Un tono por micrófono: así se graba sin permiso y sin el aparato de verdad.
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const tono = ctx.createOscillator();
      const sale = ctx.createMediaStreamDestination();
      tono.connect(sale);
      tono.start();
      return sale.stream;
    };
  });

  // El PC: junta trozos y los escribe, y se le puede hacer olvidar.
  const dictados = new Map();
  const pedidos = [];
  await page.route(/\/api\/voz$/, async (ruta) => {
    const pide = ruta.request();
    const dar = (v, status = 200) => ruta.fulfill({ status, contentType: "application/json", body: JSON.stringify(v) }).catch(() => {});
    if (pide.method() === "GET") return dar({ lista: true });
    const c = pide.postDataJSON();
    pedidos.push(c.accion);
    if (c.accion === "trozo") { dictados.set(c.id, (dictados.get(c.id) || 0) + 1); return dar({ ok: true }); }
    if (c.accion === "queda") return dar({ segundos: dictados.get(c.id) ?? null });
    if (c.accion === "cancelar") { dictados.delete(c.id); return dar({ ok: true }); }
    if (!dictados.has(c.id)) return dar({ error: "Ese dictado ya no está: vuelve a grabarlo." }, 409);
    return dar({ texto: `lo que dije en ${dictados.get(c.id)} trozos` });
  });

  await page.goto(`${B}/`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"); });
  const ir = async (hash) => {
    await page.goto(`${B}/?vez=${Math.random()}${hash}`);
    await page.waitForSelector("#texto");
    await page.waitForTimeout(500);
  };
  const aviso = () => page.evaluate(() => document.querySelector(".audio-guardado")?.innerText.replace(/\s+/g, " ") ?? "");
  const grabar = async () => {
    const antes = pedidos.filter((x) => x === "trozo").length;
    await page.click(".mandos .hablar");
    for (let k = 0; k < 80 && pedidos.filter((x) => x === "trozo").length < antes + 2; k++) await page.waitForTimeout(100);
    return pedidos.filter((x) => x === "trozo").length - antes;
  };

  // 1. La página se cierra a mitad de hablar. Al volver se ofrece, sin tapar la caja.
  await ir("#terminal=1@111");
  debe((await aviso()) === "", "sin nada a medias no se ofrece nada");
  pasos.trozos = await grabar();
  debe(pasos.trozos >= 2, `el dictado llega al PC mientras se habla (${pasos.trozos} trozos)`);
  await ir("#terminal=5@111");
  debe((await aviso()) === "", "en otra terminal no se ofrece el audio de esta");
  await ir("#terminal=1@111");
  pasos.vuelta = await aviso();
  debe(/Tienes un audio sin mandar/.test(pasos.vuelta), `al volver se ofrece (${pasos.vuelta})`);
  if (env.FOTOS) await page.screenshot({ path: `${env.FOTOS}/audio-a-medias.png` });
  pasos.cabe = await page.evaluate(() => {
    if (!document.querySelector(".audio-guardado")) return {};
    const [caja, a] = ["#caja", ".audio-guardado"].map((x) => document.querySelector(x).getBoundingClientRect());
    const botones = [...document.querySelectorAll(".audio-guardado button")].map((b) => b.getBoundingClientRect());
    return { dentro: a.left >= caja.left && a.right <= caja.right && a.bottom <= caja.bottom, dedo: botones.every((r) => r.height >= 42 && r.width >= 44), sale: document.documentElement.scrollWidth > innerWidth, fila: new Set(botones.map((r) => Math.round(r.top + r.height / 2))).size === 1 };
  });
  debe(pasos.cabe.dentro && pasos.cabe.dedo && pasos.cabe.fila && !pasos.cabe.sale, `el aviso cabe y se toca con el dedo (${JSON.stringify(pasos.cabe)})`);
  if (fallos.length) return { pasos, fallos, pedidos };
  await page.fill("#texto", "y además esto");
  debe(await page.isEnabled("#enviar"), "con el aviso puesto se puede escribir y mandar");

  // 2. «Escribirlo» lo deja en la caja, detrás de lo que hubiera, y no lo manda.
  await page.click(".audio-guardado button:nth-of-type(1)");
  await page.waitForTimeout(500);
  pasos.escrito = await page.inputValue("#texto");
  debe(/^y además esto lo que dije en \d+ trozos$/.test(pasos.escrito), `se escribe en la caja (${pasos.escrito})`);
  debe((await aviso()) === "" && !(await page.$(".voz")), "y el aviso se va");
  await ir("#terminal=1@111");
  debe((await aviso()) === "", "ya escrito no se vuelve a ofrecer");

  // 3. Irse a otra pantalla a mitad tampoco lo pierde; la X lo tira aquí y en el PC.
  await page.fill("#texto", "");
  await grabar();
  await page.evaluate(() => { location.hash = "#terminal=5@111"; });
  await page.waitForTimeout(600);
  await ir("#terminal=1@111");
  debe(/sin mandar/.test(await aviso()), "irse a otra terminal a mitad de hablar no lo pierde");
  await page.click(".audio-guardado button:nth-of-type(2)");
  await page.waitForTimeout(200);
  debe(pedidos.at(-1) === "cancelar" && (await aviso()) === "", `la X lo borra también en el PC (${pedidos.at(-1)})`);
  await ir("#terminal=1@111");
  debe((await aviso()) === "", "y no vuelve");

  // 4. La X mientras se habla es cancelar de verdad, como siempre.
  await grabar();
  await page.click(".voz-fuera");
  await ir("#terminal=1@111");
  debe((await aviso()) === "", "lo cancelado no se ofrece");

  // 5. Si el PC ya no lo tiene (Adeorq se reinició), no se ofrece algo que no está.
  await grabar();
  await page.goto("about:blank");
  dictados.clear();
  await ir("#terminal=1@111");
  debe((await aviso()) === "" && (await page.evaluate(() => localStorage.getItem("adeorq-movil-audio"))) === null, "sin audio en el PC no se dice nada");
  return { pasos, fallos };
}
