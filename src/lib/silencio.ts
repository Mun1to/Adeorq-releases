// Con el modo dormir puesto, el PC no suena ni enseña avisos de Windows.
//
// Con las pantallas en negro las terminales siguen trabajando, y cada una sonaba al
// acabar (Munir, 2026-12-31). Al móvil sí le siguen llegando, que para eso cada
// móvil elige los suyos en sus Ajustes.

import { invoke } from "@tauri-apps/api/core";

/** Se pregunta en cada aviso, no se guarda: el modo dormir se quita con una tecla
    o desde el móvil, y también lo puede poner otro programa. Si no se sabe, se suena. */
export async function pcEnSilencio(): Promise<boolean> {
  try {
    return (await invoke<boolean>("dormir_puesto")) === true;
  } catch {
    return false;
  }
}
