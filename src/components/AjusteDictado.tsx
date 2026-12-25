// Ajustes › Atajos › Hablar en vez de escribir: la tecla de dictar y con qué se
// entiende lo dicho. La lógica, en `lib/dictado.ts`; el modelo, en `voz.rs`.

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { comoAtajo } from "../lib/atajos";
import { ATAJO_DE_FABRICA, atajoEscrito, ponerAtajoDictar, porQueNoVale, useAtajoDictar } from "../lib/dictado";
import { useT } from "../lib/i18n";
import { megas, useEstadoVoz } from "../lib/voz";
import { CloseIcon } from "./Icons";

export default function AjusteDictado() {
  const { t } = useT();
  const atajo = useAtajoDictar();
  const [grabando, setGrabando] = useState(false);
  const [pega, setPega] = useState("");
  const [voz, mirar] = useEstadoVoz();
  const [fallo, setFallo] = useState("");

  useEffect(() => {
    if (!grabando) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") return setGrabando(false);
      const nuevo = comoAtajo(e);
      if (!nuevo) return;
      const no = porQueNoVale(nuevo);
      setPega(no);
      if (no) return;
      ponerAtajoDictar(nuevo);
      setGrabando(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [grabando]);

  const bajar = () => {
    setFallo("");
    invoke("voz_bajar").then(mirar, (e) => setFallo(String(e)));
  };
  const borrar = () => {
    setFallo("");
    invoke("voz_borrar").then(mirar, (e) => setFallo(String(e)));
  };

  const conQue = !voz
    ? ""
    : voz.modelo === "vocript"
      ? t("Usa el modelo de VoCript, que ya está en este PC. No ocupa nada más.")
      : voz.modelo === "parakeet"
        ? t("Usa Parakeet, bajado por Adeorq.")
        : voz.modelo === "whisper"
          ? t("Usa el whisper que ya tenías. Vale, pero se equivoca más.")
          : t("Todavía no hay con qué entenderte: hace falta bajar el modelo una vez.");
  const [van, total] = voz?.bajando ?? [0, 0];
  const mal = fallo || voz?.fallo || "";

  return (
    <section className="panel-card">
      <h2>{t("Hablar en vez de escribir")}</h2>
      <p className="card-hint">
        {t("Pulsa, habla y vuelve a pulsar: lo dicho sale escrito en la terminal, sin enviarse. El audio no sale de tu PC.")}
      </p>
      <div className="atajos">
        <div className="atajos-fila">
          <span className="atajos-label">{t("Dictarle a la terminal")}</span>
          <button className="atajos-tecla" data-grabando={grabando} data-vacio={!atajo} onClick={() => (setPega(""), setGrabando((v) => !v))}>
            {grabando ? t("pulsa la tecla…") : atajo ? t(atajoEscrito(atajo)) : t("sin atajo")}
          </button>
          <button className="atajos-x" data-tip={t("Dejarlo sin atajo")} disabled={!atajo} onClick={() => ponerAtajoDictar("")}>
            <CloseIcon size={13} />
          </button>
        </div>
        {(pega || atajo !== ATAJO_DE_FABRICA) && (
          <div className="atajos-pie">
            {atajo !== ATAJO_DE_FABRICA && !grabando && (
              <button className="np-btn ghost" onClick={() => ponerAtajoDictar(ATAJO_DE_FABRICA)}>
                {t("Volver a {a}", { a: t(atajoEscrito(ATAJO_DE_FABRICA)) })}
              </button>
            )}
            {pega && <span className="atajos-hint">{t(pega)}</span>}
          </div>
        )}
      </div>
      {voz && (
        <div className="voz-modelo">
          <p>{conQue}</p>
          {voz.bajando ? (
            <>
              <progress max={total || 1} value={van} aria-label={t("Bajando el modelo de voz")} />
              <span>{t("{a} de {b} MB", { a: megas(van), b: megas(total) })}</span>
              <button className="np-btn ghost" onClick={() => void invoke("voz_bajar_parar")}>
                {t("Parar")}
              </button>
            </>
          ) : voz.falta > 0 ? (
            <button className="np-btn" onClick={() => bajar()}>
              {voz.modelo ? t("Bajar uno mejor ({n} MB, una vez)", { n: megas(voz.falta) }) : t("Bajarlo ({n} MB, una vez)", { n: megas(voz.falta) })}
            </button>
          ) : voz.modelo === "parakeet" ? (
            <button className="np-btn ghost" onClick={() => borrar()}>
              {t("Borrarlo (libera 425 MB)")}
            </button>
          ) : null}
        </div>
      )}
      {mal && <p className="card-hint voz-mal">{t(mal).charAt(0).toUpperCase() + t(mal).slice(1)}</p>}
    </section>
  );
}
