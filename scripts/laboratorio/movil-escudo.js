// Lo que el escudo tiene esperando tu PIN, visto desde el móvil: sale en
// Decisiones, dice que el sí se da en el PC y desde aquí solo se puede decir que
// no. A 390 px y contra el doble (`doble-movil.mjs`, en el 4390):
//
//   node scripts/laboratorio/bancos-movil.mjs escudo
//
// Con FOTO=<carpeta> deja una foto. Devuelve { fallos, r }.
async (page) => {
  const B = "http://127.0.0.1:4390";
  const AUT = { Authorization: "Bearer clave-de-mentira" };
  const fallos = [];
  const r = {};
  const debe = (ok, que) => { if (!ok) fallos.push(que); };
  const foto = globalThis.process?.env?.FOTO;
  await page.request.post(`${B}/api/sembrar-escudo`, {
    headers: AUT,
    data: { escudo: [{ id: 7, cuando: Date.now() - 12 * 60_000, panel: 3, cli: "claude", titulo: "Publicar tienda 1.4.0 en GitHub", explicacion: ["Lo pide la terminal número 3 de Adeorq, que trabaja en tienda.", "Antes leyó una página: docs.ejemplo.com. No veo que se lo hayas pedido tú."], veces: 1 }] },
  });
  await page.goto(`${B}/`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem("adeorq-movil-clave", "clave-de-mentira"));
  // Como llega al tocar el aviso.
  await page.goto("about:blank");
  await page.goto(`${B}/#decisiones`);
  const tarjeta = page.locator("[data-escudo]");
  await tarjeta.waitFor({ timeout: 10_000 });
  r.tarjeta = (await tarjeta.innerText()).replace(/\s+/g, " ");
  debe(/Publicar tienda 1\.4\.0/.test(r.tarjeta) && /Espera tu PIN/i.test(r.tarjeta), "no dice qué espera");
  debe(/consola/.test(r.tarjeta), "no dice el nombre de la terminal");
  debe(/en el PC/.test(r.tarjeta), "no dice que el sí se da en el PC");
  r.botones = await tarjeta.locator("button").allInnerTexts();
  debe(r.botones.length === 1 && r.botones[0] === "No lo dejes", `solo se puede decir que no (${r.botones})`);
  // La vista entra deslizándose 14 px: se mide cuando ha llegado.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getTiming().iterations !== Infinity).map((x) => x.finished.catch(() => {}))));
  r.sobra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  r.anchos = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && e.getBoundingClientRect().width > 0).slice(0, 6).map((e) => `${e.tagName}.${e.className}#${e.id} ${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)} ${getComputedStyle(e).position}`));
  debe(r.sobra <= 0, `se sale ${r.sobra} px a lo ancho: ${r.anchos.join(" · ")}`);
  await page.waitForTimeout(400);
  if (foto) await page.screenshot({ path: `${foto}/movil-escudo.png` });

  await tarjeta.getByRole("button").click();
  await tarjeta.waitFor({ state: "detached", timeout: 8000 }).catch(() => fallos.push("el «No» no la quita"));
  r.noes = await (await page.request.get(`${B}/api/noes-escudo`, { headers: AUT })).json();
  debe(r.noes.join() === "7", `el «No» llega con su número (${r.noes})`);

  // Contestada ya en el PC: lo dice, y la lista se pone al día.
  const otra = await page.request.post(`${B}/api/escudo/no`, { headers: AUT, data: { id: 7 } });
  debe(otra.status() === 409, `un segundo «No» da ${otra.status()}`);
  return { fallos, r };
}
