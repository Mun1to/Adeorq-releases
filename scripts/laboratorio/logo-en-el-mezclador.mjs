// El mezclador de volumen de Windows enseña el nombre y el logo de Adeorq.
//
// Munir, 2026-12-07, con la captura del mezclador: «¿por qué no aparece el
// logo de adeorq?». Lo que suena en Adeorq lo reproduce el proceso de audio del
// WebView2, y su sesión salía sin nombre ni icono: el mezclador pintaba el
// cuadrado azul de `msedgewebview2.exe`. `rotulo_audio.rs` la rotula.
//
// En una Adeorq aislada se abre un audio MUDO (un oscilador a volumen cero: no
// suena nada por los altavoces, pero Windows crea la sesión como si sonara) y
// se espera a que la sesión de ese WebView2 lleve el nombre «Adeorq» y el icono
// del ejecutable de esa pasada. Con el binario de antes se queda sin rotular.
//
//   cargo build --manifest-path src-tauri/Cargo.toml   (deja C:\ct\debug\adeorq.exe)
//   pnpm dev
//   node scripts/laboratorio/logo-en-el-mezclador.mjs [exe]
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXE, abrirAislada, hasta } from "./aislada.mjs";

const exe = process.argv[2] ?? EXE;
const LISTAR = join(dirname(fileURLToPath(import.meta.url)), "sesiones-de-audio.ps1");
let fallos = 0;
const dice = (bien, texto, detalle = "") => {
  if (!bien) fallos++;
  console.log(`${bien ? "OK   " : "FALLO"} ${texto}${!bien && detalle ? `  (${detalle})` : ""}`);
};

/** Las sesiones de audio que cuelgan del ejecutable `ruta`. */
const sesionesDe = (ruta) => {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", LISTAR], { encoding: "utf8" });
  const todas = JSON.parse(r.stdout.trim() || "[]");
  return todas.filter((s) => (s.cadena ?? []).some((c) => c?.toLowerCase() === ruta.toLowerCase()));
};

const a = await abrirAislada({
  nombre: "mezclador",
  puertoMcp: 47_000 + (process.pid % 900),
  depurar: 9850 + (process.pid % 100),
  exe,
});
try {
  const estado = await a.v.enviar("Runtime.evaluate", {
    expression: `(async () => {
      const c = new AudioContext();
      const mudo = c.createGain();
      mudo.gain.value = 0;
      const o = c.createOscillator();
      o.connect(mudo).connect(c.destination);
      o.start();
      await c.resume();
      window.__audioMudo = c;
      return c.state;
    })()`,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  dice(estado.result?.value === "running", "el audio mudo corre en la app aislada", JSON.stringify(estado.result ?? estado.exceptionDetails));

  const nacida = await hasta(() => sesionesDe(a.exe).length > 0, 15_000, 1000);
  dice(nacida, "Windows crea la sesión de audio de su WebView2");

  const rotulada = await hasta(() => sesionesDe(a.exe).find((s) => s.nombre === "Adeorq") ?? null, 25_000, 1000);
  const vista = rotulada ?? sesionesDe(a.exe)[0];
  dice(!!rotulada, "la sesión sale en el mezclador como «Adeorq»", JSON.stringify(vista ?? null));
  dice(rotulada?.icono === `${a.exe},0`, "con el icono del ejecutable de la app", rotulada?.icono ?? "sin icono");
  dice(/msedgewebview2\.exe$/i.test(vista?.cadena?.[0] ?? ""), "y es la del proceso de audio del WebView2, no otra", vista?.cadena?.[0]);
} finally {
  await a.cerrar();
}
console.log(fallos ? `\n${fallos} FALLOS` : "\nTODO BIEN");
process.exitCode = fallos ? 1 : 0;
