// La campana de avisos, que es la mascota: vive en la barra de arriba, su
// postura dice lo más urgente de tus terminales, lleva encima el número de lo
// que te reclama y, al pulsarla, enseña la lista. Lo que decide está en
// `lib/campana.ts`; el dibujo, en `Mascota.tsx`.

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useCabina } from "../lib/cabina";
import { animoDe, conectarAvisos, sinLeer, useAvisos, type Animo, type Aviso } from "../lib/campana";
import { useDecisiones, useReposo } from "../lib/decisiones";
import { avisoDormido, juntar } from "../lib/decisionesLista";
import { haceCuanto } from "../lib/estados";
import { useT, type Translate } from "../lib/i18n";
import { conectarAvisosEnCaja } from "../lib/avisoEnCaja";
import { conectarSaludAgentes } from "../lib/saludAgentesVivo";
import { ARRANQUE_MS, hayNuevas, sonar } from "../lib/sonidos";
import { useSuena } from "../lib/suena";
import { conectarEscudo, contestarPendiente, descartarPendiente, quienPide, useEscudo } from "../lib/escudoVivo";
import { conectarVueltaArriba } from "../lib/vueltaArribaVivo";
import { useProgramados } from "./AgendaProgramados";
import { EstadoIcon } from "./Icons";
import Mascota from "./Mascota";

/** Lo que dice el globo de Adeo, según cómo esté. */
function pista(t: Translate, animo: Animo, cuantos: number, decisiones: number): string {
  const que =
    animo === "espera"
      ? cuantos > 1
        ? t("{n} terminales te reclaman", { n: cuantos })
        : t("Una terminal te espera")
      : animo === "duda"
        ? decisiones > 1
          ? t("{n} decisiones te esperan en la pestaña Decisiones", { n: decisiones })
          : t("Una decisión te espera en la pestaña Decisiones")
        : animo === "lista"
          ? t("Un agente ha terminado")
          : animo === "apurada"
            ? t("Un encargo programado se ha parado: míralo en la Agenda")
            : animo === "trabaja"
              ? t("Tus agentes están trabajando")
              : animo === "baila"
                ? t("Nada te reclama, y suena música")
                : animo === "dormida"
                  ? t("No hay terminales abiertas")
                  : t("Nada te reclama ahora");
  return `${que}\n${t("Soy Adeo. Clic: ver los avisos")}`;
}

export default function Campana({
  irATerminal,
  enfocado,
  onAbrirDecisiones,
}: {
  irATerminal: (id: number) => void;
  /** La terminal en la que estás: al entrar en una, su «terminó» ya está visto. */
  enfocado: number | null;
  /** El último renglón de la lista: a Decisiones, donde está todo. */
  onAbrirDecisiones?: () => void;
}) {
  const { t } = useT();
  const lista = useAvisos((s) => s.lista);
  const vista = useAvisos((s) => s.vista);
  const entrar = useAvisos((s) => s.entrar);
  const estados = useCabina((s) => s.estados);
  const [abierta, setAbierta] = useState(false);
  const [sitio, setSitio] = useState({ x: 12, y: 46 });
  /** Sube con cada pulsación: la mascota da un brinco. */
  const [toque, setToque] = useState(0);
  const boton = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => conectarAvisos(), []);
  // Y lo de las terminales que abrió un agente, a ese agente (`vueltaArribaVivo.ts`):
  // aquí porque la campana está siempre montada.
  useEffect(() => conectarVueltaArriba(), []);
  // Y que ningún aviso que teclee Adeorq se quede en una caja.
  useEffect(() => conectarAvisosEnCaja(), []);
  // Y a la hora de cierre de Ajustes › Salud, que cierren (`saludAgentesVivo.ts`).
  useEffect(() => conectarSaludAgentes(), []);
  // Y lo que el escudo tiene esperando a tu PIN (`escudoVivo.ts`).
  useEffect(() => conectarEscudo(), []);
  // Y lo tuyo de hoy, al móvil, de una en una. Se pide aparte: no mira nada hasta los
  // cinco minutos, y el arranque va justo (`arranque-check`).
  useEffect(() => {
    let soltar: (() => void) | null = null;
    let montada = true;
    void import("../lib/tareaMovil").then((m) => {
      if (montada) soltar = m.conectarTareas();
    });
    return () => {
      montada = false;
      soltar?.();
    };
  }, []);
  const esperanPin = useEscudo((s) => s.pendientes);
  const nombres = useEscudo((s) => s.nombres);
  // Solo al CAMBIAR de terminal, que es algo que haces tú: si un agente termina
  // en la que ya tenías delante, puede que no estés mirando.
  useEffect(() => {
    if (enfocado != null) entrar(enfocado);
  }, [enfocado, entrar]);

  // Lo que Adeo sabe además de las terminales: las decisiones que siguen
  // vivas, los encargos programados que el freno paró y si suena música. Lo que
  // pospusiste en Decisiones (H) no te reclama mientras duerme: ni en la cara, ni en
  // el globo, ni en el número, igual que no cuenta en la pestaña.
  const todasLasDecisiones = useDecisiones();
  const [programados] = useProgramados();
  const reposo = useReposo((s) => s.reposo);
  const horaDelReposo = useReposo((s) => s.ahora);
  const filas = useMemo(
    () =>
      juntar({ decisiones: todasLasDecisiones, avisos: lista, programados: programados?.encargos ?? [], notas: [], reposo, ahora: horaDelReposo }),
    [todasLasDecisiones, lista, programados, reposo, horaDelReposo],
  );
  // Lo que duerme tampoco sale en la lista de abajo, ni se tira al cerrarla (`trasVerla`):
  // tirado, su fila de Decisiones no volvía nunca a su hora.
  const duerme = useMemo(() => avisoDormido(filas), [filas]);
  const despiertos = useMemo(() => lista.filter((a) => !duerme(a)), [duerme, lista]);
  const decisiones = filas.filter((c) => c.clase === "decide" && c.parte === "toca").length;
  const parados = filas.filter((c) => c.clase === "parado" && c.parte === "toca").length;
  // Los sonidos de «una decisión nueva» y de «algo falla» cuando el freno para
  // un encargo programado. Lo que ya había al abrir no suena: los primeros
  // segundos solo se apunta, porque las listas llegan vacías y luego llenas.
  const montada = useRef(Date.now());
  const vistas = useRef<Set<string> | null>(null);
  const cortesVistos = useRef<Set<string> | null>(null);
  useEffect(() => {
    const vivas = todasLasDecisiones.filter((d) => d.vigencia === "viva").map((d) => d.id);
    if (Date.now() - montada.current >= ARRANQUE_MS && hayNuevas(vistas.current, vivas)) sonar("decision");
    vistas.current = new Set(vivas);
  }, [todasLasDecisiones]);
  // Cada corte por su encargo y su hora, no la cuenta de los que tocan: uno que
  // pospusiste y vuelve no es un fallo nuevo, y uno que se para mientras otro se
  // arregla sí lo es. Hasta que llega la lista no hay foto: lo que ya había, calla.
  useEffect(() => {
    if (!programados) return;
    const cortes = programados.encargos.flatMap((p) => (p.cortado ? [`${p.id}:${p.cortado.cuando}`] : []));
    if (Date.now() - montada.current >= ARRANQUE_MS && hayNuevas(cortesVistos.current, cortes)) sonar("falla");
    cortesVistos.current = new Set(cortes);
  }, [programados]);
  const suena = useSuena((s) => s.suena);
  const cuantos = sinLeer(despiertos);
  const animo = animoDe(despiertos, estados, { decisiones, cortados: parados, suena });

  const cerrar = () => {
    setAbierta(false);
    // Se dan por vistos al CERRAR, no al abrir: mientras miras la lista, los
    // nuevos siguen marcados como nuevos y los que terminaron siguen ahí.
    vista(duerme);
  };
  const alternar = () => {
    setToque((n) => n + 1);
    if (abierta) return cerrar();
    const r = boton.current?.getBoundingClientRect();
    if (r) setSitio({ x: Math.max(8, r.left), y: r.bottom + 8 });
    setAbierta(true);
  };

  useEffect(() => {
    if (!abierta) return;
    const fuera = (e: MouseEvent) => {
      const n = e.target as Node;
      if (!panel.current?.contains(n) && !boton.current?.contains(n)) cerrar();
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        cerrar();
      }
    };
    window.addEventListener("mousedown", fuera, true);
    window.addEventListener("keydown", tecla, true);
    return () => {
      window.removeEventListener("mousedown", fuera, true);
      window.removeEventListener("keydown", tecla, true);
    };
    // `cerrar` cambia en cada pintado y no hace falta reenganchar por él.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta]);

  const visibles = despiertos.slice().reverse();
  const ahora = Date.now();
  const ir = (a: Aviso) => {
    irATerminal(a.paneId);
    cerrar();
  };

  return (
    <>
      <button
        ref={boton}
        className="campana"
        data-abierta={abierta || undefined}
        data-tip={abierta ? undefined : pista(t, animo, cuantos, decisiones)}
        aria-label={t("Adeo: avisos")}
        aria-expanded={abierta}
        onClick={() => alternar()}
      >
        <Mascota animo={animo} toque={toque} />
        {cuantos + esperanPin.length > 0 && <span className="campana-n">{cuantos + esperanPin.length}</span>}
      </button>
      {abierta &&
        // Fuera de la barra: la barra recorta lo que se sale de ella, y su
        // cristal (`backdrop-filter`) hace de caja también para lo fijo.
        createPortal(
          <div ref={panel} className="avisos" role="dialog" aria-label={t("Avisos")} style={{ left: sitio.x, top: sitio.y }}>
            <header className="avisos-cab">
              <b>{t("Avisos")}</b>
            </header>
            {esperanPin.length > 0 && (
              <ul className="avisos-lista avisos-pin" aria-label={t("Esperan tu PIN")}>
                {esperanPin.map((p) => (
                  <li key={p.id}>
                    <div className="aviso" data-tipo="espera">
                      <span className="aviso-cuerpo">
                        <span className="aviso-nombre">
                          {p.titulo}
                          <em>{t("espera tu PIN")}</em>
                        </span>
                        <span className="avisos-pin-quien stream-hide">{quienPide(t, p.panel, nombres)}</span>
                        <span className="avisos-pin-botones">
                          <button className="mini" onClick={() => void descartarPendiente(p.id).catch(() => {})}>
                            {t("No")}
                          </button>
                          <button
                            className="np-btn"
                            onClick={() => {
                              cerrar();
                              void contestarPendiente(p.id).catch(() => {});
                            }}
                          >
                            {t("Contestar")}
                          </button>
                        </span>
                      </span>
                      <span className="aviso-cuando">{haceCuanto(ahora - p.cuando) || t("ahora")}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {visibles.length === 0 && esperanPin.length === 0 && (
              <div className="avisos-vacio">
                <Mascota animo={animo === "dormida" ? "dormida" : "quieta"} alto={56} />
                <p>{t("Nada te reclama ahora.")}</p>
              </div>
            )}
            {visibles.length > 0 && (
              <ul className="avisos-lista">
                {visibles.map((a) => {
                  const hace = haceCuanto(ahora - a.cuando);
                  return (
                    <li key={a.n}>
                      <button className="aviso" data-tipo={a.tipo} data-nuevo={!a.leido || undefined} onClick={() => ir(a)}>
                        <span className="aviso-icono">
                          <EstadoIcon estado={a.tipo === "hecho" ? "lista" : "pregunta"} size={15} />
                        </span>
                        <span className="aviso-cuerpo">
                          <span className="aviso-nombre">
                            {a.nombre}
                            <em>{a.caduca && a.tipo === "hecho" ? t("va a salir más cara") : a.tipo === "hecho" ? t("terminó") : t("te espera")}</em>
                          </span>
                          {(a.caduca || a.porque) && <span className="aviso-porque">{a.caduca?.texto ?? a.porque}</span>}
                        </span>
                        <span className="aviso-cuando">{hace || t("ahora")}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {onAbrirDecisiones && (
              <button
                className="avisos-pie"
                onClick={() => {
                  cerrar();
                  onAbrirDecisiones();
                }}
              >
                {t("Abrir Decisiones")}
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
