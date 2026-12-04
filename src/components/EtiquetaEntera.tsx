import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/* Un texto corto de la cabecera que, al pasar el ratón, se lee entero encima de
 * lo que tiene al lado.
 *
 * Munir, 2026-12-04, con captura de «from: Orquio General» en una terminal
 * abierta por otra: «haz que ocupe menos… y que cuando pases el ratón por
 * encima se lea entera tapando lo demás». Recortada ocupa poco; entera no
 * puede crecer dentro de la cabecera, porque su zona (`.ph-id`) y la propia
 * cabecera recortan lo que se sale. Por eso la copia entera se pinta en
 * `body`, en el mismo sitio y con el mismo tamaño de letra (también en el
 * lienzo, donde el zoom la escala: se mide y se aplica). No coge el ratón, así
 * que salir de la etiqueta de debajo es lo que la cierra.
 * Banco: `scripts/laboratorio/etiqueta-entera.js`. */

type Caja = { left: number; top: number; escala: number; color: string };

/** Su relleno más su borde, en px sin escalar: así el texto cae encima del de debajo. */
const AIRE = 7;

export default function EtiquetaEntera({ className, texto }: { className: string; texto: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [caja, setCaja] = useState<Caja | null>(null);

  const abrir = () => {
    const el = ref.current;
    // Si ya se lee entera, no hay nada que enseñar.
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const r = el.getBoundingClientRect();
    const escala = el.offsetWidth ? r.width / el.offsetWidth : 1;
    setCaja({ left: r.left - AIRE * escala, top: r.top + r.height / 2, escala, color: getComputedStyle(el).color });
  };

  // Rodar la rueda o pulsar mueve lo de debajo y la copia se quedaría en el aire.
  useEffect(() => {
    if (!caja) return;
    const cerrar = () => setCaja(null);
    window.addEventListener("wheel", cerrar, { passive: true });
    window.addEventListener("pointerdown", cerrar, true);
    return () => {
      window.removeEventListener("wheel", cerrar);
      window.removeEventListener("pointerdown", cerrar, true);
    };
  }, [caja]);

  return (
    <>
      <span ref={ref} className={className} onPointerEnter={() => abrir()} onPointerLeave={() => setCaja(null)}>
        {texto}
      </span>
      {caja &&
        createPortal(
          <span
            className="etiqueta-entera"
            style={{
              left: caja.left,
              top: caja.top,
              color: caja.color,
              transform: `translateY(-50%) scale(${caja.escala})`,
            }}
          >
            {texto}
          </span>,
          document.body,
        )}
    </>
  );
}
