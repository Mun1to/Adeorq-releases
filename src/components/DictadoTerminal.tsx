// Lo que se ve de dictarle a una terminal: el micrófono de su barra y, mientras
// graba, una tira con el tiempo, lo que se oye y cómo dejarlo. La lógica, en
// `lib/dictado.ts`.

import { alternarDictado, atajoEscrito, cancelarDictado, prepararDictado, useAtajoDictar, useDictado } from "../lib/dictado";
import { invoke } from "@tauri-apps/api/core";
import { useT } from "../lib/i18n";
import { FALTA, megas, useEstadoVoz } from "../lib/voz";
import { CloseIcon, MicroIcon } from "./Icons";

/** Los avisos de Rust vienen en minúscula, para ir detrás de otra frase; aquí van solos. */
const entero = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const reloj = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

export function MicroBoton({ id }: { id: number }) {
  const { t } = useT();
  const d = useDictado(id);
  const atajo = useAtajoDictar();
  const graba = d?.fase === "oyendo";
  const que = graba ? t("Acabar y escribirlo") : t("Hablar en vez de escribir");
  return (
    <button
      className="pane-btn pane-micro"
      data-graba={graba || undefined}
      aria-pressed={graba}
      aria-label={que}
      data-tip={atajo ? `${que} (${t(atajoEscrito(atajo))})` : que}
      onPointerEnter={() => prepararDictado()}
      // Que el cursor no se vaya de la terminal al pulsarlo.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => alternarDictado(id)}
    >
      <MicroIcon size={16} />
    </button>
  );
}

/** Sin modelo en este PC: cuánto pesa, bajarlo aquí mismo y cómo va. */
function Bajar() {
  const { t } = useT();
  const [voz, mirar] = useEstadoVoz();
  if (!voz) return null;
  if (voz.lista) return <span className="voz-dice">{t("Listo: ya puedes hablar.")}</span>;
  if (voz.bajando) return <span className="voz-dice">{t("Bajándolo: {a} de {b} MB", { a: megas(voz.bajando[0]), b: megas(voz.bajando[1]) })}</span>;
  return (
    <>
      <span className="voz-dice">{entero(t(voz.fallo ?? "Falta el modelo de voz."))}</span>
      <button className="np-btn voz-hecho" onClick={() => void invoke("voz_bajar").finally(mirar)}>
        {t("Bajarlo ({n} MB, una vez)", { n: megas(voz.falta) })}
      </button>
    </>
  );
}

export function DictadoTira({ id }: { id: number }) {
  const { t } = useT();
  const d = useDictado(id);
  const atajo = useAtajoDictar();
  if (!d) return null;
  const fuera = (
    <button
      className="pane-close voz-fuera"
      aria-label={t("Cancelar")}
      data-tip={d.fase === "fallo" ? t("Cerrar") : `${t("Cancelar")} (Esc)`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => cancelarDictado()}
    >
      <CloseIcon size={14} />
    </button>
  );
  if (d.fase === "fallo") {
    return (
      <div className="pane-note voz-tira" role="alert">
        {d.fallo === FALTA ? <Bajar /> : <span className="voz-dice">{entero(t(d.fallo ?? ""))}</span>}
        {fuera}
      </div>
    );
  }
  const oye = d.fase === "oyendo";
  return (
    <div className="pane-note voz-tira" data-fase={d.fase}>
      <span className="voz-dice" role="status">
        {d.fase === "abriendo"
          ? t("Abriendo el micrófono…")
          : oye
            ? t("Te escucho")
            : t("Escribiéndolo…")}
      </span>
      {oye && <span className="voz-microfono">{t("Micrófono: {nombre}", { nombre: d.microfono ?? t("El de Windows") })}</span>}
      {oye && d.aviso && <span className="voz-aviso">{t(d.aviso)}</span>}
      {d.fase !== "abriendo" && <span className="voz-tiempo">{reloj(d.ms)}</span>}
      {oye && (
        <span className="voz-nivel" aria-hidden="true">
          <i style={{ transform: `scaleX(${d.nivel.toFixed(2)})` }} />
        </span>
      )}
      {oye && (
        <button
          className="np-btn voz-hecho"
          data-tip={atajo ? t(atajoEscrito(atajo)) : undefined}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => alternarDictado(id)}
        >
          {t("Escribirlo")}
        </button>
      )}
      {fuera}
    </div>
  );
}
