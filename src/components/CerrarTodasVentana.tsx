// «Cerrar todas las terminales», la ventana del botón rojo de la barra de la
// Cabina. Salió de `App.tsx` el 2026-12-08, cuando pasar todas las ventanas por
// `Velo` lo dejó una línea por encima de su techo (`docs/contexto/ficheros-gordos.md`).
// Banco: `scripts/laboratorio/nada-se-pisa.js`, que la mide y lee lo que dice.

import { useT } from "../lib/i18n";
import { AvisoIcon } from "./Icons";
import Velo from "./Velo";

interface Props {
  /** Cuántas terminales tiene la Cabina. */
  cuantas: number;
  /** Los nombres de las que están a medias: lo que de verdad se pierde. */
  trabajando: string[];
  onCancelar: () => void;
  /** Minimizarlas todas en vez de cerrarlas. */
  onApartar: () => void;
  onCerrar: () => void;
}

export default function CerrarTodasVentana({ cuantas, trabajando, onCancelar, onApartar, onCerrar }: Props) {
  const { t } = useT();
  return (
    <Velo onClick={onCancelar}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">{t("Cerrar todas las terminales")}</h3>
        <p className="modal-text">
          {t(
            "Se cierran las {n} terminales de la Cabina y se mata a sus agentes. Las conversaciones NO se borran: siguen en la lista de la izquierda y se retoman cuando quieras.",
            { n: cuantas },
          )}
        </p>
        {/* Lo que de verdad se pierde. Una terminal parada se cierra sin más;
            una a medias se lleva por delante el trabajo que estaba haciendo, y
            eso hay que verlo ANTES de pulsar. */}
        {trabajando.length > 0 && (
          <div className="modal-warn">
            <p className="modal-warn-title">
              <AvisoIcon />
              {trabajando.length === 1 ? t("1 está trabajando ahora mismo:") : t("{n} están trabajando ahora mismo:", { n: trabajando.length })}
            </p>
            <ul className="modal-files">
              {trabajando.slice(0, 6).map((nombre, i) => (
                <li key={i}>{nombre}</li>
              ))}
              {trabajando.length > 6 && <li>{t("… y {n} más", { n: trabajando.length - 6 })}</li>}
            </ul>
          </div>
        )}
        <div className="modal-actions">
          <button className="mini modal-cancel" onClick={onCancelar}>
            {t("Cancelar")}
          </button>
          {/* La salida sin muertos, para quien vino a despejar la pantalla y no
              a matar nada: es la misma tecla de escape que da la barra, puesta
              donde se está dudando. */}
          <button className="mini" onClick={onApartar}>
            {t("Mejor apartarlas")}
          </button>
          <button className="np-btn modal-danger" onClick={onCerrar}>
            {t("Cerrar todas")}
          </button>
        </div>
      </div>
    </Velo>
  );
}
