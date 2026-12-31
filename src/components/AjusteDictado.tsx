// Ajustes › Atajos › Hablar en vez de escribir: la tecla de dictar y con qué se
// entiende lo dicho. La lógica, en `lib/dictado.ts`; el modelo, en `voz.rs`.

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { comoAtajo } from "../lib/atajos";
import { ATAJO_DE_FABRICA, atajoEscrito, ponerAtajoDictar, porQueNoVale, useAtajoDictar } from "../lib/dictado";
import { useT } from "../lib/i18n";
import { megas, useEstadoVoz } from "../lib/voz";
import {
  guardarSeleccionMicrofono,
  leerSeleccionMicrofono,
  listarMicrofonos,
  organizarMicrofonos,
  pareceWebcam,
  type ListaMicrofonos,
  type MicrofonoDisponible,
  type SeleccionMicrofono,
} from "../lib/microfono";
import { CloseIcon } from "./Icons";

const SIN_MICROFONOS: ListaMicrofonos = { porDefecto: "El de Windows", porDefectoId: "", disponibles: [] };

export default function AjusteDictado() {
  const { t } = useT();
  const atajo = useAtajoDictar();
  const [grabando, setGrabando] = useState(false);
  const [pega, setPega] = useState("");
  const [voz, mirar] = useEstadoVoz();
  const [fallo, setFallo] = useState("");
  const [microfonos, setMicrofonos] = useState<ListaMicrofonos>(SIN_MICROFONOS);
  const [seleccion, setSeleccion] = useState<SeleccionMicrofono>(leerSeleccionMicrofono);
  const [falloLista, setFalloLista] = useState("");

  useEffect(() => {
    let vivo = true;
    const leer = async () => {
      try {
        const lista = voz?.nativo
          ? organizarMicrofonos(
              (await invoke<Array<{ id: string; nombre: string; predeterminado: boolean }>>("microfonos_disponibles")).map(
                (m) => ({ deviceId: m.id, kind: "audioinput", label: m.nombre, predeterminado: m.predeterminado }),
              ),
            )
          : await listarMicrofonos(navigator.mediaDevices);
        if (vivo) {
          setMicrofonos(lista);
          setFalloLista("");
        }
      } catch {
        if (vivo) setFalloLista("No se pudo leer la lista de micrófonos.");
      }
    };
    void leer();
    navigator.mediaDevices?.addEventListener("devicechange", leer);
    return () => {
      vivo = false;
      navigator.mediaDevices?.removeEventListener("devicechange", leer);
    };
  }, [voz?.nativo]);

  const elegirMicrofono = (nuevo: SeleccionMicrofono) => {
    guardarSeleccionMicrofono(nuevo);
    setSeleccion(nuevo);
  };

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
  const elegido = microfonos.disponibles.find((m) => m.id === seleccion.id);
  const noConectado = !!seleccion.id && !elegido;
  const enUso = noConectado || !seleccion.id ? microfonos.porDefecto : elegido?.nombre ?? seleccion.nombre;
  const idEnUso = noConectado || !seleccion.id ? microfonos.porDefectoId : seleccion.id;
  const webcamConAlternativa = pareceWebcam(enUso) && microfonos.disponibles.some((m) => m.id !== idEnUso);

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
      <div className="voz-micro-ajuste">
        <span className="voz-micro-titulo">{t("Micrófono para dictar")}</span>
        <div className="chip-row voz-microfonos" role="radiogroup" aria-label={t("Micrófono para dictar")}>
          <button
            type="button"
            className="choice"
            role="radio"
            aria-checked={!seleccion.id}
            data-on={!seleccion.id}
            onClick={() => elegirMicrofono({ id: "", nombre: t("El de Windows") })}
          >
            {t("El de Windows")}
          </button>
          {noConectado && (
            <button type="button" className="choice" role="radio" aria-checked="true" data-on="true" disabled>
              {t("{nombre} (no conectado)", { nombre: seleccion.nombre })}
            </button>
          )}
          {microfonos.disponibles.map((microfono: MicrofonoDisponible) => (
            <button
              key={microfono.id}
              type="button"
              className="choice"
              role="radio"
              aria-checked={seleccion.id === microfono.id}
              data-on={seleccion.id === microfono.id}
              onClick={() => elegirMicrofono(microfono)}
            >
              {microfono.nombre}
            </button>
          ))}
        </div>
        {noConectado && (
          <p className="card-hint voz-micro-aviso" role="status">
            {t("{nombre} no está conectado. Se usará el de Windows al dictar.", { nombre: seleccion.nombre })}
          </p>
        )}
        {webcamConAlternativa && (
          <p className="card-hint voz-micro-aviso">
            {t("El micrófono elegido parece formar parte de una webcam. Puedes elegir otro aquí.")}
          </p>
        )}
        {falloLista && <p className="card-hint voz-mal">{t(falloLista)}</p>}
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
