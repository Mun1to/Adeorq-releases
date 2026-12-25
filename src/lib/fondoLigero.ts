// Qué se enseña de un vídeo de fondo: su copia ligera.
//
// Munir, 2026-12-22: «siempre se traba solo quiero que la imagen de background o un video
// funcione bien». Su fondo era un 4K a 60 imágenes, y en cada una la gráfica tenía que
// descodificarlo y volver a desenfocar el cristal entero. La primera vez que se ve un vídeo
// así, `fondo_ligero.rs` le hace una copia de 1080 a 30 a su lado, y desde entonces se enseña
// esa. El original no se toca, y es lo que se ve mientras la copia no esté o no se pueda hacer.
//
// Lo vigila `scripts/fondo-ligero-check.ts`.

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useSyncExternalStore } from "react";
import { esVideo } from "./fondo";

/** Cada cuánto se pide la copia. Rust solo la hace cuando no hay nadie delante, porque
 *  mientras dura (cosa de un minuto) ocupa la gráfica; si no, contesta que luego. */
const CADA_MS = 30_000;

// Una sola cuenta para toda la página: el fondo y la miniatura de Ajustes enseñan lo mismo.
let puesta = { de: "", ruta: "" };
let reloj = 0;
const oyentes = new Set<() => void>();

const clave = (path: string, sello: number) => `${path}?${sello}`;

function atender(path: string, sello: number): void {
  const de = clave(path, sello);
  if (puesta.de === de) return;
  const poner = (ruta: string) => {
    puesta = { de, ruta };
    oyentes.forEach((f) => f());
  };
  const sigue = () => puesta.de === de;
  window.clearTimeout(reloj);
  if (!esVideo(path)) return poner(path);
  poner("");
  void invoke<string>("fondo_ligero")
    .catch(() => "")
    .then((copia) => {
      if (!sigue()) return;
      poner(copia || path);
      if (copia) return;
      const pedir = () => {
        // Si no se puede, el porqué lo deja Rust en el rastro.
        void invoke<{ ruta: string; luego: boolean }>("fondo_ligero_hacer").then(
          ({ ruta, luego }) => {
            if (!sigue()) return;
            if (ruta) poner(ruta);
            else if (luego) reloj = window.setTimeout(pedir, CADA_MS);
          },
          () => {},
        );
      };
      reloj = window.setTimeout(pedir, CADA_MS);
    });
}

const oir = (f: () => void) => {
  oyentes.add(f);
  return () => void oyentes.delete(f);
};

/**
 * La ruta que hay que enseñar del fondo `path`. `""` mientras no se sabe si tiene copia (un
 * instante): enseñar el original para cambiarlo enseguida sería cargar los dos.
 */
export function useFondoLigero(path: string, sello: number): string {
  const ahora = useSyncExternalStore(oir, () => puesta);
  useEffect(() => atender(path, sello), [path, sello]);
  if (!esVideo(path)) return path;
  return ahora.de === clave(path, sello) ? ahora.ruta : "";
}
