// Ctrl+F no abre el buscador del navegador de dentro (WebView2).
//
// Munir, 2026-12-01, con una captura: una barra de buscar oscura, ancha, encima
// de la cabecera de Adeorq, con sus flechas, un botón de opciones y su cruz.
// No era la de Adeorq (`BuscarEnTerminal.tsx`, dentro del panel): era la de
// Edge, que WebView2 trae puesta y abre con Ctrl+F (y con F3 y Ctrl+G) en
// cuanto la página no se queda la tecla. Dentro de una terminal tampoco se la
// quedaba: xterm abre nuestro buscador, pero devolver `false` en su manejador
// solo le dice a xterm que no la escriba, no cancela la tecla, así que salían
// los dos a la vez.
//
// Se cancela en la ventana y al final del recorrido de la tecla (sin `capture`):
// quien la usa para lo suyo (el buscador de la terminal, un editor) ya la ha
// tenido antes, y aquí solo se le quita al navegador.
// Banco: `scripts/laboratorio/sin-buscador-del-navegador.js`.

/** Si esta tecla abre el buscador del navegador (Ctrl+F, Ctrl+G o F3). */
export function abreElBuscador(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">): boolean {
  if (e.key === "F3") return true;
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
  const k = e.key.toLowerCase();
  return k === "f" || k === "g";
}

export function quitarBuscadorDelNavegador(): void {
  window.addEventListener("keydown", (e) => {
    if (abreElBuscador(e)) e.preventDefault();
  });
}
