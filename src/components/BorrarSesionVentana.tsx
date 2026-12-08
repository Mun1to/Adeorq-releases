// «Borrar la sesión», la misma pregunta desde la fila de la barra y desde la
// cabecera de una terminal, así que es la misma pieza. Eran dos copias que había
// que tener iguales a mano, y cada una colgaba su velo a su manera: la de la
// barra salía metida en los 224 px de la barra (Munir, 2026-12-08).
//
// Corta a propósito: una frase y un botón, porque la red de verdad es la
// papelera; la ventana está para frenar un mal clic, no para hacer leer.
// Banco: `scripts/laboratorio/nada-se-pisa.js`.

import { useRef } from "react";
import { useT } from "../lib/i18n";
import { propsDeVelo } from "../lib/velo";
import AvisoSesionAbierta from "./AvisoSesionAbierta";
import Velo from "./Velo";

interface Props {
  /** El título de la sesión. */
  nombre: string;
  /** El CLI que la escribió, por su nombre («Claude Code», «Codex»…). */
  proveedor: string;
  /** Si está abierta, qué le pasa a su terminal al borrarla; sin esto no hay aviso. */
  abierta?: string;
  onCancelar: () => void;
  onBorrar: () => void;
}

export default function BorrarSesionVentana({ nombre, proveedor, abierta, onCancelar, onBorrar }: Props) {
  const { t } = useT();
  const bajoEnVelo = useRef(false);
  return (
    <Velo {...propsDeVelo(bajoEnVelo, onCancelar)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">{t("Borrar la sesión")}</h3>
        <p className="modal-text">
          {t(
            "«{n}» se va a la papelera. Desaparece de Adeorq y también de {p}, así que ya no podrás retomarla. Si te arrepientes, está en la papelera.",
            { n: nombre, p: proveedor },
          )}
        </p>
        {abierta && <AvisoSesionAbierta nota={abierta} />}
        <div className="modal-actions">
          <button className="mini modal-cancel" onClick={onCancelar}>
            {t("Cancelar")}
          </button>
          <button className="np-btn modal-danger" onClick={onBorrar}>
            {t("Borrar")}
          </button>
        </div>
      </div>
    </Velo>
  );
}
