// Que el fondo (vídeo o imagen) no trabe Adeorq con «Siempre bonita».
//
// Salió del 2026-12-22 («siempre se traba solo quiero que la imagen de background o un
// video funcione bien»): el fondo de Munir es un AV1 de 3840x2160 a 60 imágenes, y cada una
// obliga a recalcular el desenfoque de todo el cristal que tiene encima.
//
// Abre una Adeorq aislada con cinco terminales escribiendo y, con cada fondo, teclea en
// una, le da a la rueda y cambia de pestaña. De cada fondo dice (tiempos en ms):
//   - 3D y vídeo: lo que gasta en la gráfica el proceso de gráficos de ESTA pasada (en
//     `resto`, los demás programas, la Adeorq de Munir incluida);
//   - dibujos/s y el mayor hueco entre dos, y cuántos huecos pasan de 50 ms (con una imagen
//     quieta un hueco es que no había nada que pintar: solo dice algo con un vídeo);
//   - fotograma: lo que tarda un fotograma de la página en llegar a la pantalla, y los perdidos;
//   - tecla y pestaña: de pulsar a verlo pintado (la mitad / el 5 % peor / el peor);
//   - orden: ida y vuelta a la app, que pasa por su hilo principal (el 5 % peor / el peor);
//   - sin pintar: las imágenes del vídeo que se saltó.
//
//   cargo build --manifest-path src-tauri/Cargo.toml   (C:\ct\debug\adeorq.exe)
//   node node_modules/vite/bin/vite.js --host 127.0.0.1
//   FONDOS=<carpeta> CASOS=original.mp4,1080p30.mp4,foto.png,sin node scripts/laboratorio/fondo-fluido.mjs
//
// `FONDOS` es una carpeta con copias (nunca su `fondo.mp4` en el sitio). Un caso puede llevar
// una hoja de estilo de más: `original.mp4+prueba.css` (también de esa carpeta); y con
// `original.mp4+haciendo` se mide mientras se hace su copia ligera (`fondo_ligero.rs`; que dure un par de minutos). `VUELTAS=2`
// repite la lista, para ver cuánto baila la medida. `FOTOS=<carpeta>` guarda una captura.
// La ventana va detrás de todo y sin foco. La carga de la gráfica incluye la de su Adeorq
// abierta (`resto`), así que se comparan los casos de una misma pasada, no los de dos días.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { abrirAislada, dormir, hasta } from "./aislada.mjs";

const PUERTO = 21000 + (process.pid % 2000);
const DEPURAR = 25000 + (process.pid % 2000);
const FONDOS = process.env.FONDOS;
const CASOS = (process.env.CASOS || "").split(",").filter(Boolean);
const VUELTAS = Number(process.env.VUELTAS || 1);
const TERMINALES = Number(process.env.TERMINALES || 5);
const FOTOS = process.env.FOTOS || "";
if (!FONDOS || !CASOS.length) {
  console.error("Faltan FONDOS=<carpeta> y CASOS=<a,b,c> (mira la cabecera).");
  process.exit(2);
}
for (const k of Object.keys(process.env)) if (/^CLAUDE/i.test(k)) delete process.env[k];

// El protocolo de archivos sirve `$LOCALDATA/Adeorq`, que Windows saca de USERPROFILE.
const nombre = "fondo-fluido";
const base = join(tmpdir(), `adeorq-${nombre}-${process.pid}`);
const servidos = join(base, "casa", "AppData", "Local", "Adeorq");
mkdirSync(servidos, { recursive: true });
for (const f of readdirSync(FONDOS)) if (/\.(mp4|webm|png|jpg|webp)$/i.test(f)) copyFileSync(join(FONDOS, f), join(servidos, f));

const guarda = `(() => {
  for (const [k, x] of Object.entries({
    "adeorq-rendimiento": "nunca", "adeorq-tema-contraste": "1", "adeorq-forma-paneles": "pegadas",
    "adeorq-theme": "azul", "adeorq-tema-terminal": "tema", "adeorq-lateral": "archivos", "adeorq-suavizado": "125",
    "adeorq-fondo-opacidad": "100", "adeorq-fondo-desenfoque": "0",
    "adeorq-fondo-encuadre": '{"modo":"entera","x":50,"y":50,"zoom":108}',
  })) localStorage.setItem(k, x);
  const antes = window.fetch;
  window.fetch = (a, b) => {
    const url = typeof a === "string" ? a : (a && a.url) || "";
    if (/^https?:\\/\\/ipc\\.localhost\\/get_fondo$/.test(url)) return Promise.resolve(new Response(${JSON.stringify(JSON.stringify(join(servidos, CASOS.map((c) => c.split("+")[0]).find((c) => /\.(mp4|webm)$/.test(c)) ?? "")))}, { status: 200, headers: { "content-type": "application/json", "Tauri-Response": "ok" } }));
    // Su música, que en «Siempre bonita» mueve el ecualizador a cada fotograma.
    if (/^https?:\\/\\/ipc\\.localhost\\/media_now$/.test(url) && false) return Promise.resolve(new Response('{"title":"Pass The Dutchie","artist":"Musical Youth","playing":true,"app":"Spotify.exe","volume":null}', { status: 200, headers: { "content-type": "application/json", "Tauri-Response": "ok" } }));
    return antes(a, b);
  };
})()`;

/** El uso de la gráfica del proceso de gráficos de esta pasada, y el de los demás. */
function grafica(segundos) {
  const guion = `
    $mio = (Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*${base.replace(/'/g, "''")}*' -and $_.CommandLine -match '--type=gpu-process' }).ProcessId
    Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -SampleInterval 1 -MaxSamples ${segundos} -ErrorAction SilentlyContinue | ForEach-Object {
      $s = @{ m3 = 0; mv = 0; o3 = 0; ov = 0 }
      foreach ($c in $_.CounterSamples) {
        if ($c.CookedValue -le 0) { continue }
        $de = if ($c.InstanceName -match "pid_$($mio)_") { 'm' } else { 'o' }
        if ($c.InstanceName -match 'engtype_3d$') { $s[$de + '3'] += $c.CookedValue }
        elseif ($c.InstanceName -match 'engtype_videodecode$') { $s[$de + 'v'] += $c.CookedValue }
      }
      [Console]::WriteLine(('{0:F0} {1:F0} {2:F0} {3:F0}' -f $s.m3, $s.mv, $s.o3, $s.ov))
    }`;
  return new Promise((ok) => {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", guion]);
    let s = "";
    p.stdout.on("data", (d) => (s += d));
    p.on("close", () => {
      const filas = s.trim().split(/\r?\n/).map((l) => l.trim().split(" ").map(Number)).filter((l) => l.length === 4);
      const media = (i) => Math.round(filas.reduce((a, l) => a + l[i], 0) / (filas.length || 1));
      ok({ d3: media(0), video: media(1), resto3: media(2), restoVideo: media(3), muestras: filas.length });
    });
  });
}

/** Lo que de verdad llega a la pantalla. Los fotogramas de la página no bastan: con la
 *  gráfica saturada siguen saliendo a su ritmo y lo que se atasca es el dibujo. */
async function trazar() {
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${DEPURAR}/json/version`)).json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((ok, mal) => { ws.onopen = ok; ws.onerror = () => mal(new Error("no conecta con el navegador")); });
  const eventos = [];
  let acabado;
  const fin = new Promise((ok) => (acabado = ok));
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === "Tracing.dataCollected") eventos.push(...m.params.value);
    if (m.method === "Tracing.tracingComplete") acabado();
  };
  ws.send(JSON.stringify({ id: 1, method: "Tracing.start", params: { transferMode: "ReportEvents", traceConfig: { recordMode: "recordAsMuchAsPossible", includedCategories: (process.env.CATEGORIAS || "benchmark,viz").split(","), excludedCategories: ["*"] } } }));
  return async () => {
    ws.send(JSON.stringify({ id: 2, method: "Tracing.end" }));
    await Promise.race([fin, dormir(15_000)]);
    ws.close();
    return eventos;
  };
}

const a = await abrirAislada({ nombre, puertoMcp: PUERTO, depurar: DEPURAR, guarda, exe: process.env.EXE || undefined, fotos: FOTOS || tmpdir(), entorno: {
  // Lo de `aislada.mjs`, y muda: esto se mide también de noche.
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DEPURAR} --remote-allow-origins=* --disable-features=CalculateNativeWinOcclusion --mute-audio`,
} });
const filas = [];
try {
  const { v, demo } = a;
  // Del tamaño de su pantalla, aún al fondo: con la ventana de fábrica el cristal es menos.
  spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
    $p = Get-Process -Id (Get-NetTCPConnection -LocalPort ${PUERTO} -State Listen)[0].OwningProcess
    if ($p.Path -ne '${a.exe}') { exit 1 }
    Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);'
    [void][W.U]::SetWindowPos($p.MainWindowHandle, [IntPtr]1, 0, 0, 1920, 1040, 0x0010)
  `], { stdio: "ignore" });
  await v.enviar("Page.reload");
  await dormir(2000);
  await hasta(() => v.js(`document.readyState === "complete" && !!document.querySelector('[data-tab="cabina"]')`), 30_000);

  // Una terminal de agente: su bloque de abajo se reescribe diez veces por segundo y el texto corre.
  writeFileSync(join(demo, "habla.ps1"), [
    "$e = [char]27; $r = '|/-\\'; $i = 0",
    "1..300 | % { \"linea $_ de historia, para que la rueda tenga por donde subir\" }",
    "while ($true) {",
    "  $i++; $c = $r[$i % 4]",
    "  if ($i % 3 -eq 0) { [Console]::WriteLine(\"$e[2K$e[3${($i % 7)}mescribiendo la linea $i con algo de texto que ocupa el ancho del panel\") }",
    "  [Console]::Write(\"`r$e[2K$c Incubating... ($([int]($i/10))s)\"); Start-Sleep -Milliseconds 100",
    "}",
  ].join("\r\n"));
  const fuera = a.puente(null);
  await fuera.pedir("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "laboratorio", version: "1" } });
  await hasta(async () => /Arranque de Adeorq/.test((await fuera.llamar("get_active_panes", {})).texto || ""), 20_000, 500);
  const ids = [];
  for (let i = 0; i < TERMINALES; i++) {
    const r = await fuera.llamar("open_pane", { cli: "shell", cwd: demo, name: `t${i + 1}` });
    const id = Number(/(?:Terminal|terminal|panel)\s+(\d+)/.exec(r.texto || "")?.[1]);
    if (!id) throw new Error(`no abrió la terminal ${i + 1}: ${r.error ?? r.texto}`);
    ids.push(id);
  }
  await dormir(2500);
  // La primera se queda en su consola: es donde se teclea.
  for (const id of ids.slice(1)) await fuera.llamar("send_command", { paneId: id, command: "powershell -NoProfile -ExecutionPolicy Bypass -File habla.ps1" });
  await v.js(`(document.querySelector('[data-tab="cabina"]')?.click(), "ok")`);
  await dormir(4000);

  await v.js(`(() => {
    // De la tecla o el clic a la pantalla (Event Timing cuenta hasta que se presenta el
    // fotograma), y lo que tarda una orden en ir a la app y volver, que pasa por su hilo principal.
    window.__lab = { teclas: [], clics: [], ordenes: [], anda: false };
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        if (e.name === "keydown") window.__lab.teclas.push(e.duration);
        else if (e.name === "click") window.__lab.clics.push(e.duration);
      }
    }).observe({ type: "event", durationThreshold: 16, buffered: false });
    window.__labEmpieza = () => {
      const este = (window.__lab = { teclas: [], clics: [], ordenes: [], anda: true });
      (async () => {
        while (este.anda) {
          const t = performance.now();
          await window.__TAURI_INTERNALS__.invoke("nav_disponible").catch(() => {});
          este.ordenes.push(performance.now() - t);
          await new Promise((r) => setTimeout(r, 40));
        }
      })();
    };
    window.__labAcaba = () => {
      const x = window.__lab;
      x.anda = false;
      return { teclas: x.teclas, clics: x.clics, ordenes: x.ordenes };
    };
    window.__labFondo = async (url, css) => {
      document.getElementById("lab-css")?.remove();
      document.getElementById("lab-img")?.remove();
      if (css) { const s = document.createElement("style"); s.id = "lab-css"; s.textContent = css; document.head.appendChild(s); }
      const f = document.querySelector(".fondo"), vi = f?.querySelector("video");
      if (!vi) return "sin video en el fondo";
      f.style.display = url ? "" : "none";
      if (!url || !/\\.(mp4|webm)/.test(url)) {
        vi.pause(); vi.style.display = "none";
        if (url) { const i = new Image(); i.id = "lab-img"; i.className = "fondo-medio"; i.style.cssText = vi.style.cssText; i.style.display = ""; i.src = url; f.prepend(i); await i.decode(); }
        return "ok";
      }
      vi.style.display = "";
      if (vi.src !== url) { vi.src = url; }
      await vi.play();
      return vi.videoWidth + "x" + vi.videoHeight;
    };
    return "ok";
  })()`);
  // Las que hablan, trabajando como un agente: con su tramo azul dando vueltas.
  const trabajan = await v.js(`(() => { const p = [...document.querySelectorAll(".pane")].slice(1); p.forEach((x) => (x.dataset.estado = "trabaja")); return document.getAnimations().filter((x) => x.playState === "running").map((x) => x.animationName || x.transitionProperty).join(","); })()`);
  console.log("Se mueve:", trabajan);
  const sitio = await v.js(`JSON.stringify([...document.querySelectorAll("[data-pane-id]")].map((p) => { const r = p.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }))`).then((s) => JSON.parse(s));
  console.log(`Ventana ${await v.js("`${innerWidth}x${innerHeight} a ${devicePixelRatio}x`")}, ${sitio.length} terminales, cristal en ${await v.js(`[...document.querySelectorAll("*")].filter((e) => getComputedStyle(e).backdropFilter !== "none" && e.getClientRects().length).length`)} piezas\n`);
  const clic = async ([x, y]) => {
    for (const type of ["mousePressed", "mouseReleased"]) await v.enviar("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  };
  const tecla = async (c) => {
    const k = { key: c, code: `Key${c.toUpperCase()}`, windowsVirtualKeyCode: c.toUpperCase().charCodeAt(0) };
    await v.enviar("Input.dispatchKeyEvent", { type: "keyDown", text: c, ...k });
    await v.enviar("Input.dispatchKeyEvent", { type: "keyUp", ...k });
  };
  const pestana = (id) => v.js(`JSON.stringify((() => { const r = document.querySelector('[data-tab="${id}"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })())`).then((s) => JSON.parse(s));
  const [aPanel, aCabina] = [await pestana("panel"), await pestana("cabina")];

  for (let vuelta = 0; vuelta < VUELTAS; vuelta++) {
    for (const caso of CASOS) {
      const [archivo, css] = caso.split("+");
      const haciendo = css === "haciendo";
      const hoja = css && !haciendo ? readFileSync(join(FONDOS, css), "utf8") : "";
      const url = archivo === "sin" ? "" : await v.js(`window.__TAURI_INTERNALS__.convertFileSrc(${JSON.stringify(join(servidos, archivo))})`);
      const medio = await v.js(`window.__labFondo(${JSON.stringify(url)}, ${JSON.stringify(hoja)})`);
      if (haciendo) {
        copyFileSync(join(FONDOS, archivo), join(a.base, "datos", "Adeorq", "fondo.mp4"));
        writeFileSync(join(a.base, "datos", "Adeorq", "sin-tocar.txt"), "1000");
        await v.js(`(window.__labHace = "a medias", window.__TAURI_INTERNALS__.invoke("fondo_ligero_hacer").then((x) => (window.__labHace = "acabó: " + JSON.stringify(x))), "ok")`);
      }
      await clic(sitio[0]);
      await dormir(2500);
      if (FOTOS && vuelta === 0) await a.foto(null, `${caso.replace(/[^\w.-]/g, "_")}.png`);
      const q0 = await v.js(`(() => { const q = document.querySelector(".fondo video")?.getVideoPlaybackQuality?.(); return q ? [q.totalVideoFrames, q.droppedVideoFrames] : [0, 0]; })()`);
      const g = grafica(8);
      await dormir(1500);
      const acabar = await trazar();
      await v.js(`(window.__labEmpieza(), "ok")`);
      for (let i = 0; i < 35; i++) {
        void tecla("abcdefgh"[i % 8]);
        await dormir(70);
      }
      for (let i = 0; i < 35; i++) {
        void v.enviar("Input.dispatchMouseEvent", { type: "mouseWheel", x: sitio[1][0], y: sitio[1][1], deltaX: 0, deltaY: i % 20 < 10 ? -120 : 120 });
        await dormir(70);
      }
      for (let i = 0; i < 6; i++) {
        await clic(i % 2 ? aCabina : aPanel);
        await dormir(450);
      }
      const mano = JSON.parse(await v.js("JSON.stringify(window.__labAcaba())"));
      const q1 = await v.js(`(() => { const q = document.querySelector(".fondo video")?.getVideoPlaybackQuality?.(); return q ? [q.totalVideoFrames, q.droppedVideoFrames] : [0, 0]; })()`);
      const eventos = await acabar();
      if (process.env.TRAZA) writeFileSync(join(process.env.TRAZA, `${caso}.json`), JSON.stringify(eventos));
      const uso = await g;
      if (haciendo) {
        const iba = await v.js("window.__labHace");
        const t = Date.now();
        await v.js(`window.__TAURI_INTERNALS__.invoke("clear_fondo").then(() => "ok")`);
        const quedan = readdirSync(join(a.base, "datos", "Adeorq")).filter((f) => f.startsWith("fondo"));
        console.log(`  la copia, al acabar la medida, ${iba}; quitar el fondo tardó ${Date.now() - t} ms y dejó ${quedan.length} archivos`);
      }
      // Lo pintado: cada dibujo de la ventana entera (con un vídeo, al menos uno por imagen), los
      // fotogramas de la página que se perdieron y cuánto tardaron los que llegaron.
      const dibujos = eventos.filter((e) => e.name === "Display::DrawAndSwap" && e.ph === "X").map((e) => e.ts / 1000).sort((x, y) => x - y);
      const huecos = dibujos.slice(1).map((x, i) => x - dibujos[i]);
      const abiertos = new Map();
      const llegan = [];
      let perdidos = 0;
      for (const e of eventos) {
        if (e.name !== "PipelineReporter") continue;
        const k = `${e.pid}:${e.id2?.local}`;
        if (e.ph === "b") abiertos.set(k, e);
        else if (abiertos.has(k)) {
          const b = abiertos.get(k);
          abiertos.delete(k);
          const r = b.args.frame_reporter ?? {};
          if (r.state === "STATE_DROPPED" && r.affects_smoothness) perdidos++;
          else if (/PRESENTED/.test(r.state)) llegan.push((e.ts - b.ts) / 1000);
        }
      }
      const pc = (l, q) => { const o = [...l].sort((x, y) => x - y); return Math.round(o[Math.min(o.length - 1, Math.floor(o.length * q))] ?? 0); };
      const fila = {
        caso, medio, ...uso, imagenes: q1[0] - q0[0], sinPintar: q1[1] - q0[1],
        dibujos_s: Math.round((dibujos.length / (dibujos.at(-1) - dibujos[0])) * 1000), hueco: Math.round(Math.max(...huecos)), tirones: huecos.filter((x) => x > 50).length,
        fotograma95: pc(llegan, 0.95), fotogramaPeor: pc(llegan, 1), perdidos,
        tecla50: pc(mano.teclas, 0.5), tecla95: pc(mano.teclas, 0.95), teclaPeor: pc(mano.teclas, 1), pestana: pc(mano.clics, 0.5), pestanaPeor: pc(mano.clics, 1),
        orden95: pc(mano.ordenes, 0.95), ordenPeor: pc(mano.ordenes, 1),
      };
      filas.push(fila);
      console.log(`${caso.padEnd(24)} ${String(medio).padEnd(9)} 3D ${fila.d3}% vídeo ${fila.video}% (resto ${fila.resto3}/${fila.restoVideo}) | dibujos/s ${fila.dibujos_s} hueco ${fila.hueco} >50ms ${fila.tirones} | fotograma p95 ${fila.fotograma95} peor ${fila.fotogramaPeor} perdidos ${perdidos} | tecla ${fila.tecla50}/${fila.tecla95}/${fila.teclaPeor} (${mano.teclas.length}) | pestaña ${fila.pestana}/${fila.pestanaPeor} | orden ${fila.orden95}/${fila.ordenPeor} | sin pintar ${fila.sinPintar}/${fila.imagenes}`);
    }
  }
  fuera.cerrar();
  const salida = join(tmpdir(), `fondo-fluido-${process.pid}.json`);
  writeFileSync(salida, JSON.stringify(filas, null, 2));
  console.log(`\nLas cifras, en ${salida}`);
} finally {
  await a.cerrar();
}
