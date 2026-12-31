// «Ha terminado» suena como mucho una vez cada cinco minutos.
//
// Con varias terminales trabajando, Munir oyó once en 19 minutos y creyó que era
// Windows (30-dic-2026: «porque todo el rato estan sonando sonidos de windows?»).
// El primero suena al momento. Los que llegan después se juntan y, al cumplirse
// el rato, suenan una sola vez, y solo si alguno sigue sin mirar. Lo que espera
// una respuesta tuya no pasa por aquí: eso suena siempre.

export const JUNTAR_MS = 5 * 60_000;

export interface Fin {
  /** Panel y motivo, «12:done». */
  tag: string;
  /** Si sigue terminada y sin mirar. */
  sigueIgual: () => boolean;
  /** Lo hace sonar y dice si sonó: con la ventana delante puede callarse. */
  suena: () => boolean;
}

/** El reloj se puede cambiar en las pruebas. */
export function juntador(reloj = { ahora: () => Date.now(), luego: (f: () => void, ms: number) => void setTimeout(f, ms) }) {
  let ultimo = -Infinity;
  let esperando = false;
  const quedan = new Map<string, Fin>();

  const pedir = (f: Fin): void => {
    const falta = ultimo + JUNTAR_MS - reloj.ahora();
    if (falta <= 0) {
      if (f.suena()) ultimo = reloj.ahora();
      return;
    }
    quedan.set(f.tag, f);
    if (esperando) return;
    esperando = true;
    reloj.luego(() => {
      esperando = false;
      const sigue = [...quedan.values()].find((q) => q.sigueIgual());
      quedan.clear();
      if (sigue) pedir(sigue);
    }, falta);
  };

  return {
    pedir,
    /** Un panel cerrado no suena después. */
    olvidar: (prefijo: string): void => {
      for (const tag of [...quedan.keys()]) if (tag.startsWith(prefijo)) quedan.delete(tag);
    },
  };
}
