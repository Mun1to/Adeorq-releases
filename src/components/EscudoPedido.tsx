// Lo que pinta la ventana del escudo, aparte para que no pese al arrancar: cuándo
// sale y cuándo se va lo lleva `EscudoVentana.tsx`, montada siempre. Cada pedido
// la monta de nuevo: ni el texto escrito ni el paso pasan de uno al siguiente.

import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useEscudo } from "../lib/escudoVivo";
import { makeT } from "../lib/i18n";
import { redact } from "../lib/redact";
import Velo from "./Velo";

export interface Pedido {
  id: number;
  tipo: "rojo" | "pin" | "tarea";
  /** La terminal que lo pide, si es una de Adeorq (creída por su contraseña). */
  panel: number | null;
  deAdeorq: boolean;
  cli: string;
  titulo: string;
  explicacion: string[];
  diff: string;
  diffCortado: boolean;
  /** La ruta firmada; `null` si no es un archivo (publicar, un comando). */
  archivo: string | null;
  /** Si esa ruta es una carpeta (la memoria se abre entera). */
  esCarpeta: boolean;
  hasta: string;
  /** En la roja con ese paso puesto, la pregunta de seguridad que guardaste;
   *  `null` si basta con el PIN. */
  pregunta: string | null;
  /** Las que esperan detrás de esta. */
  detras?: number;
  /** La abriste tú de lo que se quedó sin contestar, y cuándo lo pidió. */
  tarde?: boolean;
  pedido?: number | null;
}

type Paso = "inicio" | "pin" | "pregunta";

const FALLOS_MAX = 3;

/** Siempre en español, también con la app en inglés: el título y la explicación los escribe el gancho y solo
 *  existen en español, y una ventana que pide un PIN mezclando dos idiomas no hay quien la lea (2026-12-18). */
const t = makeT("es");

function haceRato(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return min === 1 ? t("hace un minuto") : t("hace {n} minutos", { n: min });
  const h = Math.round(min / 60);
  return h === 1 ? t("hace una hora") : t("hace {n} horas", { n: h });
}

/** `stream`: el modo emisión (Munir, 2026-11-08: «espero que cuando esté en el modo stream se censuren
 *  las respuestas»). Lo que escribe va tapado, su pregunta no sale y el resto pasa por `redact`, como el
 *  texto de las terminales. */
export default function EscudoPedido({ pedido, detras, stream, sigueAbierta, cerrar }: { pedido: Pedido; detras: number; stream: boolean; sigueAbierta: () => boolean; cerrar: () => void }) {
  const tapar = (s: string) => (stream ? redact(s).text : s);
  const [paso, setPaso] = useState<Paso>("inicio");
  const [texto, setTexto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fallos, setFallos] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  const caja = useRef<HTMLInputElement>(null);
  const ventana = useRef<HTMLDivElement>(null);
  const nombres = useEscudo((s) => s.nombres);

  useEffect(() => {
    if (paso === "pregunta") caja.current?.focus();
  }, [paso]);

  /* La que sale detrás de otra recién contestada: el botón que tenía el foco ya no está y Escape no
     llegaba a ningún sitio. Si él estaba escribiendo en otra parte, el foco no se le quita. */
  useEffect(() => {
    if ((document.activeElement ?? document.body) === document.body) ventana.current?.focus({ preventScroll: true });
  }, []);

  const rojo = pedido.tipo === "rojo";
  /** La roja con la pregunta puesta: dos pasos. Si no, basta el PIN. */
  const conPregunta = rojo && pedido.pregunta != null;

  const rechazar = () => {
    const id = pedido.id;
    cerrar();
    void invoke("escudo_rechazar", { id }).catch(() => {});
  };

  /* El PIN: Windows saca su cuadro y Rust se queda la firma. Sin la pregunta,
     con esto ya está. */
  const pin = () => {
    setError(null);
    setPaso("pin");
    void invoke("escudo_firmar", { id: pedido.id })
      .then(() => {
        if (conPregunta) setPaso("pregunta");
        else cerrar();
      })
      .catch((e) => {
        if (!sigueAbierta()) return;
        setError(t(String(e)));
        setPaso("inicio");
      });
  };

  const comprobar = () => {
    if (!texto.trim() || ocupado) return;
    setOcupado(true);
    void invoke<boolean>("escudo_comprobar", { id: pedido.id, paso: "respuesta", texto })
      .then((bien) => {
        setOcupado(false);
        setTexto("");
        if (bien) {
          setError(null);
          cerrar();
          return;
        }
        const n = fallos + 1;
        setFallos(n);
        if (n >= FALLOS_MAX) {
          cerrar();
          return;
        }
        setError(
          FALLOS_MAX - n === 1
            ? t("Esa no es la respuesta. Te queda 1 intento.")
            : t("Esa no es la respuesta. Te quedan {n} intentos.", { n: FALLOS_MAX - n }),
        );
      })
      .catch((e) => {
        setOcupado(false);
        setError(t(String(e)));
      });
  };

  const nombre = pedido.panel != null ? nombres[pedido.panel] : undefined;
  const quien = !pedido.deAdeorq
    ? t("Lo pide un programa que no es una terminal de Adeorq.")
    : nombre
      ? t("Lo pide la terminal «{n}».", { n: nombre })
      : t("Lo pide la terminal {n}.", { n: pedido.panel ?? "?" });

  const lineas = pedido.diff ? tapar(pedido.diff).split("\n") : [];
  // Quién lo pide ya va arriba, con el nombre que le pusiste.
  const dichas = pedido.explicacion.filter((l) => !/^Lo pide la terminal /.test(l));
  // En una orden, lo que decía el texto va con ella, plegado: arriba queda quién lo pide y si lo pediste tú.
  const CITA = / Ahí pone: («.*»)\.(?= |$)/s;
  const citas = pedido.archivo ? [] : dichas.flatMap((l) => CITA.exec(l)?.[1] ?? []);
  // Con el cambio a la vista, lo que lo cuenta ya se lee en él.
  const porque = dichas.filter((l) => !(pedido.archivo && pedido.diff && /^(Lo nuevo empieza así: |Cambia «)/.test(l))).map((l) => (pedido.archivo ? l : l.replace(CITA, "")));
  const diff = lineas.length > 0 && (
    <pre className="escudo-diff" aria-label={pedido.archivo ? t("Lo que cambia") : t("Lo que va a hacer")}>
      {lineas.map((l, i) => (
        <span key={i} data-signo={!pedido.archivo ? undefined : l.startsWith("+") ? "mas" : l.startsWith("-") ? "menos" : undefined}>
          {l}
          {"\n"}
        </span>
      ))}
      {pedido.diffCortado && <span className="escudo-sigue">{t("(el cambio sigue, es más largo)")}</span>}
    </pre>
  );

  return (
    <Velo className="escudo-velo" data-sin-mods="">
      <div
        ref={ventana}
        tabIndex={-1}
        className="modal escudo-modal"
        data-tipo={pedido.tipo}
        role="alertdialog"
        aria-labelledby="escudo-titulo"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") rechazar();
          e.stopPropagation();
        }}
      >
        <p className="escudo-quien">{quien}</p>
        <h3 className="modal-title escudo-titulo" id="escudo-titulo">
          {tapar(pedido.titulo)}
        </h3>
        {pedido.tarde && pedido.pedido != null && (
          <p className="modal-text">{t("Lo pidió {c}. Si desde entonces ha cambiado algo, te lo volverá a preguntar.", { c: haceRato(Date.now() - pedido.pedido) })}</p>
        )}
        {porque.map((l, i) => (
          <p className="modal-text" key={i}>
            {tapar(l)}
          </p>
        ))}

        {pedido.archivo && (
          <p className="modal-text escudo-que">
            {pedido.esCarpeta ? t("La carpeta:") : t("El archivo:")} <code>{tapar(pedido.archivo)}</code>
          </p>
        )}

        {/* Un cambio en un archivo se ve entero; una orden, plegada: lo que hay que
            entender en tres segundos es el título (Munir, 2026-12-19). */}
        {diff && (pedido.archivo ? diff : (
          <details className="escudo-orden">
            <summary>{citas.length > 0 ? t("Ver la orden y lo que había leído") : t("Ver la orden exacta")}</summary>
            {diff}
            {citas.map((c, i) => (
              <p className="modal-text" key={i}>
                {t("Lo que había leído: {c}", { c: tapar(c) })}
              </p>
            ))}
            <p className="modal-text">
              {pedido.tipo === "tarea"
                ? t("Tu sí vale solo en esta terminal. Si lee algo de fuera y cambia lo que iba a salir, te lo vuelve a preguntar.")
                : t("Tu sí vale solo en esta terminal.")}
            </p>
          </details>
        ))}

        <p className="modal-text escudo-vale">
          {rojo ? (
            <>
              {t("Si lo apruebas, ")}
              <b>
                {!pedido.archivo
                  ? t("podrá hacerlo durante media hora")
                  : pedido.esCarpeta
                    ? t("podrá cambiar lo que hay en esa carpeta durante media hora")
                    : t("podrá cambiar este archivo entero durante media hora")}
              </b>
              {pedido.archivo ? t(", no solo lo que se ve arriba.") : "."}
              {t(" Si en ese rato lee algo de fuera, se te volverá a pedir.")}
            </>
          ) : pedido.tipo === "tarea" ? (
            <>
              {t("Tu sí vale ")}
              <b>{t("solo para esto, hasta doce horas")}</b>.
            </>
          ) : (
            <>
              {t("Tu sí vale ")}
              <b>{t("solo para esto, diez minutos")}</b>.
            </>
          )}
        </p>

        {paso === "pin" && (
          <p className="modal-text escudo-paso">
            {conPregunta
              ? t("Paso 1 de 2: pon tu PIN de Windows en el cuadro que acaba de salir.")
              : t("Pon tu PIN de Windows en el cuadro que acaba de salir.")}
          </p>
        )}

        {paso === "pregunta" && (
          <label className="escudo-campo">
            <span className="escudo-paso">
              {stream
                ? t("Paso 2 de 2: la respuesta a tu pregunta de seguridad (en emisión no se enseña).")
                : t("Paso 2 de 2: {p}", { p: pedido.pregunta ?? "" })}
            </span>
            <input
              ref={caja}
              className="secreto-caja"
              type={stream ? "password" : "text"}
              value={texto}
              spellCheck={false}
              autoComplete="off"
              disabled={ocupado}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") comprobar();
              }}
            />
          </label>
        )}

        {error && <p className="modal-text escudo-error">{error}</p>}

        <div className="modal-actions">
          {detras > 0 && <span className="escudo-detras">{detras === 1 ? t("Detrás espera otra") : t("Detrás esperan {n}", { n: detras })}</span>}
          <button className="mini modal-cancel" onClick={() => rechazar()}>
            {rojo ? t("No lo dejes") : t("No")}
          </button>
          {paso === "inicio" && (
            <button className="np-btn escudo-si" onClick={() => pin()}>
              {conPregunta ? t("Aprobar con mis dos pasos") : rojo ? t("Aprobar con mi PIN") : t("Sí, con mi PIN")}
            </button>
          )}
          {paso === "pregunta" && (
            <button className="np-btn" disabled={!texto.trim() || ocupado} onClick={() => comprobar()}>
              {t("Aprobar")}
            </button>
          )}
        </div>
      </div>
    </Velo>
  );
}
