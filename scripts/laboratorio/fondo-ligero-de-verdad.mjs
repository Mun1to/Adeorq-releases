// La copia ligera del vídeo de fondo, con la app de verdad (`fondo_ligero.rs`, `lib/fondoLigero.ts`).
//
// Pone un vídeo pesado de fondo en una Adeorq aislada, con la ventana al fondo y sin foco, y
// comprueba que se ve enseguida, que con alguien delante no se hace la copia y se suelta si
// vuelve a mitad, que sin nadie se hace sola a su lado, que releva al original
// sin pasar por negro ni volver a empezar, que el original no cambia y que al volver a abrir
// se enseña ya la copia. Lo que ahorra se mide con `fondo-fluido.mjs`.
//
//   cargo build --manifest-path src-tauri/Cargo.toml   (C:\ct\debug\adeorq.exe)
//   node node_modules/vite/bin/vite.js --host 127.0.0.1
//   VIDEO=<4K a 60, de unos 12 s> [FOTOS=<carpeta>] node scripts/laboratorio/fondo-ligero-de-verdad.mjs
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { abrirAislada, dormir, hasta } from "./aislada.mjs";

const VIDEO = process.env.VIDEO;
if (!VIDEO || !existsSync(VIDEO)) {
  console.error("Falta VIDEO=<un .mp4 pesado> (mira la cabecera).");
  process.exit(2);
}
for (const k of Object.keys(process.env)) if (/^CLAUDE/i.test(k)) delete process.env[k];
const PUERTO = 21000 + (process.pid % 2000);
const DEPURAR = 25000 + (process.pid % 2000);
const nombre = "relevo-del-fondo";
// El protocolo de archivos sirve `$LOCALDATA/Adeorq`, que Windows saca de USERPROFILE; los
// datos de la app salen de LOCALAPPDATA. Aquí las dos son la misma carpeta, como en la de verdad.
const local = join(tmpdir(), `adeorq-${nombre}-${process.pid}`, "casa", "AppData", "Local");
const datos = join(local, "Adeorq");
const original = join(datos, "fondo.mp4");
const huella = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
/** Los segundos que lleva Windows sin que nadie lo toque, dichos por aquí: de su teclado, nada. */
const sinTocar = (s) => writeFileSync(join(datos, "sin-tocar.txt"), String(s));
const copias = () => readdirSync(datos).filter((f) => f.startsWith("fondo-ligero-"));

let mal = 0;
const comprobar = (que, bien, visto = "") => {
  if (!bien) mal++;
  console.log(`${bien ? "BIEN " : "FALLO"} ${que}${visto === "" ? "" : ` · ${visto}`}`);
};

const a = await abrirAislada({
  nombre, puertoMcp: PUERTO, depurar: DEPURAR, fotos: process.env.FOTOS || tmpdir(), exe: process.env.EXE || undefined,
  sembrar: (d) => {
    mkdirSync(datos, { recursive: true });
    for (const f of readdirSync(d)) copyFileSync(join(d, f), join(datos, f));
    copyFileSync(VIDEO, original);
    sinTocar(0);
  },
  guarda: `localStorage.setItem("adeorq-rendimiento", "nunca"); localStorage.setItem("adeorq-fondo-opacidad", "100");`,
  entorno: {
    LOCALAPPDATA: local,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DEPURAR} --remote-allow-origins=* --disable-features=CalculateNativeWinOcclusion --mute-audio`,
  },
});
try {
  const { v } = a;
  const antes = huella(original);
  const videos = () => v.js(`JSON.stringify([...document.querySelectorAll(".fondo video")].map((x) => ({ ancho: x.videoWidth, hora: +x.currentTime.toFixed(2), anda: !x.paused && x.readyState > 2, ligera: /fondo-ligero/.test(decodeURIComponent(x.src)), opaco: getComputedStyle(x).opacity })))`).then((s) => JSON.parse(s));

  const primero = await hasta(async () => { const l = await videos(); return l[0]?.anda ? l : null; }, 15_000);
  comprobar("nada más abrir se ve el original, andando", primero?.length === 1 && !primero[0].ligera, JSON.stringify(primero));
  if (process.env.FOTOS) await a.foto(null, "antes.png");

  const pedir = () => v.js('window.__TAURI_INTERNALS__.invoke("fondo_ligero_hacer").then((x) => JSON.stringify(x))').then((x) => JSON.parse(x));
  const conAlguien = await pedir();
  comprobar("con alguien delante, luego", conAlguien.luego && !conAlguien.ruta && copias().length === 0, JSON.stringify(conAlguien));
  sinTocar(1000);
  const aMedias = pedir();
  const empezada = await hasta(() => copias().some((f) => f.endsWith(".part")), 5000, 50);
  await dormir(700);
  sinTocar(0);
  const t1 = Date.now();
  const cortada = await aMedias;
  comprobar("si alguien vuelve a mitad, se suelta y no deja nada", Boolean(empezada) && cortada.luego && !cortada.ruta && copias().length === 0, `${Date.now() - t1} ms, ${JSON.stringify(cortada)}`);
  sinTocar(1000);

  // Cada fotograma, qué hay a la vista: en ninguno puede faltar un vídeo opaco y con imagen.
  await v.js(`(() => {
    window.__lab = { negros: [], total: 0, saltos: [] };
    let hora = null, src = "";
    const mira = () => {
      const x = [...document.querySelectorAll(".fondo video")].filter((e) => getComputedStyle(e).opacity === "1");
      window.__lab.total++;
      // Buscando (al dar la vuelta) el navegador sigue enseñando la última imagen: no es negro.
      if (!x.length || (x[0].readyState < 2 && !x[0].seeking)) window.__lab.negros.push([x.length, x[0]?.readyState, x[0]?.currentTime, /fondo-ligero/.test(x[0]?.src ?? "")]);
      else {
        if (src && x[0].src !== src) window.__lab.saltos.push([hora, x[0].currentTime]);
        src = x[0].src; hora = x[0].currentTime;
      }
      window.__labSigue = requestAnimationFrame(mira);
    };
    mira();
    return "ok";
  })()`);
  const t0 = Date.now();
  const relevo = await hasta(async () => { const l = await videos(); return l.length === 1 && l[0].ligera && l[0].anda ? l : null; }, 100_000, 500);
  const visto = JSON.parse(await v.js("JSON.stringify(window.__lab)"));
  comprobar("la copia se hace sola y releva al original", Boolean(relevo), relevo ? `${Math.round((Date.now() - t0) / 1000)} s, ${JSON.stringify(relevo)}` : `carpeta: ${readdirSync(datos).join(", ")}`);
  if (!relevo && existsSync(join(datos, "rastro.log"))) console.log(readFileSync(join(datos, "rastro.log"), "utf8").split("\n").filter((l) => /fondo/.test(l)).join("\n"));
  comprobar("sin un solo fotograma en negro", visto.negros.length === 0, `${visto.negros.length} de ${visto.total}${visto.negros.length ? ` ${JSON.stringify(visto.negros.slice(0, 5))}` : ""}`);
  comprobar("sigue por donde iba", visto.saltos.length === 1 && Math.abs(visto.saltos[0][1] - visto.saltos[0][0]) < 1, JSON.stringify(visto.saltos));
  comprobar("es de 1080", relevo?.[0].ancho === 1920);
  comprobar("queda una copia y nada a medias", copias().length === 1 && copias()[0].endsWith(".mp4"), copias().join(", "));
  comprobar("el original no ha cambiado", huella(original) === antes);
  // Que se vea igual: el mismo instante de los dos, pintado por el navegador, punto a punto.
  const dif = await v.js(`(async () => {
    const puntos = async (ruta) => {
      const x = document.createElement("video");
      x.crossOrigin = "anonymous"; x.muted = true; x.src = window.__TAURI_INTERNALS__.convertFileSrc(ruta);
      await new Promise((ok, mal) => { x.onloadeddata = ok; x.onerror = () => mal(new Error("no carga " + ruta)); });
      const salen = [];
      for (const t of [2.01, 6.01, 10.01]) {
        await new Promise((ok) => { x.onseeked = ok; x.currentTime = t; });
        const c = new OffscreenCanvas(960, 540), g = c.getContext("2d");
        g.drawImage(x, 0, 0, 960, 540);
        salen.push(g.getImageData(0, 0, 960, 540).data);
      }
      return salen;
    };
    const [a, b] = [await puntos(${JSON.stringify(original)}), await puntos(${JSON.stringify(join(datos, copias()[0] ?? ""))})];
    return JSON.stringify(a.map((p, i) => {
      const suma = [0, 0, 0], signo = [0, 0, 0];
      for (let j = 0; j < p.length; j += 4) for (let k = 0; k < 3; k++) { const d = b[i][j + k] - p[j + k]; suma[k] += Math.abs(d); signo[k] += d; }
      const n = p.length / 4;
      return { media: +(Math.max(...suma) / n).toFixed(2), tono: +(Math.max(...signo.map(Math.abs)) / n).toFixed(2) };
    }));
  })()`).then((x) => JSON.parse(x));
  comprobar("se ve igual que el original (de 255: menos de 4 de media y de 2 de tono)", dif.every((d) => d.media < 4 && d.tono < 2), JSON.stringify(dif));
  if (process.env.FOTOS) {
    await a.foto(null, "despues.png");
    copyFileSync(join(datos, copias()[0]), join(process.env.FOTOS, "copia.mp4"));
  }

  await v.enviar("Page.reload");
  await dormir(1500);
  const vuelta = await hasta(async () => { const l = await videos(); return l[0]?.anda ? l : null; }, 15_000, 100);
  comprobar("al volver a abrir se enseña ya la copia", vuelta?.length === 1 && vuelta[0].ligera, JSON.stringify(vuelta));

  await v.js(`window.__TAURI_INTERNALS__.invoke("clear_fondo").then(() => "ok")`);
  comprobar("al quitar el fondo se va también la copia", copias().length === 0 && !existsSync(original));
} finally {
  await a.cerrar();
}
console.log(mal ? `\n${mal} mal` : "\nTodo bien");
process.exitCode = mal ? 1 : 0;
