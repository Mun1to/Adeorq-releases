// Esperar un rato aunque la ventana esté tapada. Ahí el navegador da los relojes de la página
// de segundo en segundo, y a los cinco minutos, de minuto en minuto: justo cuando se usa el
// móvil. El reloj de un `Worker` no se frena. Sin `Worker` (los bancos), el de siempre.

let obrero: Worker | null | undefined;
let ultimo = 0;
const esperan = new Map<number, () => void>();

function sinReloj(): void {
  obrero = null;
  for (const listo of esperan.values()) listo();
  esperan.clear();
}

export function dormir(ms: number): Promise<void> {
  if (obrero === undefined) {
    try {
      const guion = "onmessage = (e) => setTimeout(() => postMessage(e.data[0]), e.data[1]);";
      obrero = new Worker(URL.createObjectURL(new Blob([guion], { type: "text/javascript" })));
      obrero.onmessage = (e: MessageEvent<number>) => { esperan.get(e.data)?.(); esperan.delete(e.data); };
      obrero.onerror = sinReloj;
    } catch {
      obrero = null;
    }
  }
  const o = obrero;
  if (!o) return new Promise((listo) => setTimeout(listo, ms));
  return new Promise((listo) => {
    esperan.set(++ultimo, listo);
    o.postMessage([ultimo, ms]);
  });
}
