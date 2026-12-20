// Lo primero de Ajustes › Escudo: lo que espera tu PIN, los cambios de tus guías
// que esperan a que los apruebes, y cómo ha ido la semana. No avisa de nada:
// está aquí para cuando quieras mirarlo. Lo de Rust, en `escudo.rs` y
// `escudo/guardado.rs`; el contrato, en `docs/contexto/escudo.md`.

import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { contestarPendiente, descartarPendiente, quienPide, useEscudo } from "../lib/escudoVivo";
import { useT, type Translate } from "../lib/i18n";
import { hace } from "../lib/uso";
import { Ocupado } from "./Espera";

interface Propuesta {
  id: string;
  cuando: number;
  panel: number | null;
  /** En qué proyecto trabajaba quien lo quiso poner. */
  proyecto?: string | null;
  ruta: string;
  /** Lo que junta los de una misma guía o skill. */
  grupo: string;
  guia: string | null;
  /** Qué cambia, en una frase. */
  frase: string | null;
  /** Lo que el agente había leído, y si traía órdenes para él. */
  leyo: string[];
  ordenes: boolean;
  diff: string;
  cortado: boolean;
  /** Todavía cabe en el archivo de ahora: si no, ya no se puede poner. */
  sigue: boolean;
}

interface Semana {
  pasaron: number;
  pararon: number;
  preguntas: number;
  conSi: number;
  paradas: { cuando: number; porque: string; que: string | null; ruta: string | null; veces: number }[];
  colados: { cuando: number; origen: string; frase: string }[];
}

const cuando = (t: Translate, ms: number) => {
  const h = hace(ms);
  return t(h.clave, { n: h.valor });
};
/** La carpeta y el archivo, que es lo que se reconoce. */
const corto = (ruta: string) => ruta.split(/[\\/]/).filter(Boolean).slice(-2).join("\\");

/** Por qué se paró, en una frase. Las claves las pone el gancho. */
function porque(t: Translate, x: { porque: string; que: string | null }): string {
  if (x.porque === "nunca") return x.que ? t("Nadie lo puede tocar: {q}", { q: x.que }) : t("Nadie lo puede tocar");
  if (x.porque === "de-fuera") return t("No consta que lo pidieras, y había leído algo de fuera");
  if (/por-comando$/.test(x.porque)) return t("Quería hacerlo sin que se viera el cambio: tuvo que usar el editor");
  if (x.porque === "escudo") return t("Quería cambiar el propio escudo");
  if (x.porque === "privada-desde-arriba") return t("Buscaba en una carpeta con cosas privadas dentro");
  return t("Se paró solo");
}

export function EscudoPendientes() {
  const { t } = useT();
  const pendientes = useEscudo((s) => s.pendientes);
  const nombres = useEscudo((s) => s.nombres);
  const [error, setError] = useState<string | null>(null);
  if (pendientes.length === 0 && !error) return null;
  const haz = (p: Promise<void>) => {
    setError(null);
    p.catch((e) => setError(t(String(e))));
  };
  return (
    <section className="panel-card" data-sin-mods="">
      <h2>{t("Esperan tu PIN")}</h2>
      <p className="card-hint">{t("Salió su ventana y no estabas. La terminal sigue con otra cosa hasta que contestes.")}</p>
      {error && <p className="setting-line setting-bad">{error}</p>}
      <div className="escudo-cambios">
        {pendientes.map((p) => (
          <div className="escudo-cambio" key={p.id}>
            <div className="escudo-cambio-que">
              <b>{p.titulo}</b>
              <span className="stream-hide">
                {quienPide(t, p.panel, nombres)} · {cuando(t, p.cuando)}
              </span>
            </div>
            <div className="escudo-cambio-botones">
              <button className="mini" onClick={() => haz(descartarPendiente(p.id))}>
                {t("No")}
              </button>
              <button className="np-btn" onClick={() => haz(contestarPendiente(p.id))}>
                {t("Contestar")}
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Cuántas líneas se enseñan de entrada. Lo más largo se abre antes de aprobarlo. */
const CORTO = 8;
const lineasDe = (p: Propuesta) => p.diff.split("\n").filter((l) => l.length > 2);
/** La frase lo dice todo: una línea que entra, que sale o que cambia, citada entera. */
function loDiceLaFrase(p: Propuesta) {
  const [mas, menos] = ["+", "-"].map((s) => lineasDe(p).filter((l) => l.startsWith(s)).length);
  return !p.cortado && mas <= 1 && menos <= 1 && !/\p{Cf}/u.test(p.diff) && /^(Añade|Quita|Cambia) «[^…]*$/.test(p.frase ?? "");
}
const seVeDeEntrada = (p: Propuesta) => loDiceLaFrase(p) || (!p.cortado && lineasDe(p).length <= CORTO);

/** Los de una misma guía, juntos; la guía con el cambio más nuevo, primero. */
function porGuia(lista: Propuesta[]) {
  const grupos = new Map<string, Propuesta[]>();
  for (const p of lista) grupos.set(p.grupo, [...(grupos.get(p.grupo) ?? []), p]);
  return [...grupos.values()];
}

const TODAS = "todas";

export function EscudoPropuestas({ alCambiar }: { alCambiar: () => void }) {
  const { t } = useT();
  const [lista, setLista] = useState<Propuesta[]>([]);
  const [poniendo, setPoniendo] = useState<string | null>(null);
  // Lo descartado no vuelve: pide un segundo clic, en su mismo botón.
  const [seguro, setSeguro] = useState<string | null>(null);
  const [vistos, setVistos] = useState<Set<string>>(new Set());
  const [dicho, setDicho] = useState<{ mal: boolean; texto: string } | null>(null);

  const leer = () =>
    invoke<Propuesta[]>("escudo_propuestas")
      .then(setLista)
      .catch(() => {});
  useEffect(() => {
    void leer();
    const reloj = window.setInterval(() => void leer(), 30_000);
    return () => window.clearInterval(reloj);
  }, []);

  if (lista.length === 0 && !dicho) return null;
  const grupos = porGuia(lista);
  const cabe = (p: Propuesta) => p.sigue && !p.cortado;
  // Lo que salió de un texto con órdenes no entra en «Aprobar todo» ni en el de su guía: lleva su propio botón.
  const caben = (ps: Propuesta[]) => ps.filter((p) => cabe(p) && !p.ordenes);
  const aparte = lista.filter((p) => cabe(p) && p.ordenes).length;
  // No se firma lo que no se ha visto entero.
  const sinVer = (ps: Propuesta[]) => caben(ps).filter((p) => !seVeDeEntrada(p) && !vistos.has(p.id));
  const listos = (ps: Propuesta[]) => caben(ps).filter((p) => !sinVer([p]).length).map((p) => p.id);
  const ver = (ps: Propuesta[]) => setVistos((v) => new Set([...v, ...ps.map((p) => p.id)]));

  const aprobar = (cual: string, ids: string[]) => {
    setPoniendo(cual);
    setDicho(null);
    invoke<[number, string | null]>("escudo_poner_propuestas", { ids })
      .then(([n, fallo]) => {
        setDicho({ mal: fallo != null, texto: fallo ?? (n === 1 ? t("Puesto. Si te arrepientes, «Deshacer», abajo.") : t("Puestos los {n}. Si te arrepientes, «Deshacer», abajo.", { n })) });
        alCambiar();
      })
      .catch((e) => setDicho({ mal: true, texto: t(String(e)) }))
      .finally(() => {
        setPoniendo(null);
        void leer();
      });
  };
  const descartar = (ids: string[]) => {
    setDicho(null);
    setSeguro(null);
    invoke("escudo_descartar_propuestas", { ids })
      .catch((e) => setDicho({ mal: true, texto: t(String(e)) }))
      .finally(() => void leer());
  };

  return (
    <section className="panel-card" data-sin-mods="">
      <h2>{t("Esperan a que los apruebes")}</h2>
      <p className="card-hint">
        {t("Cambios en tus guías que un agente quiso hacer después de leer algo de fuera, sin que conste que se lo pidieras. ")}
        <b>{t("Ninguno de estos está puesto")}</b>
        {t(", y sus terminales siguen sin ellos. Sin prisa: a los 30 días se van solos.")}
      </p>
      {dicho && <p className={`setting-line ${dicho.mal ? "setting-bad" : "setting-good"}`}>{dicho.texto}</p>}
      <div className="escudo-guias">
        {grupos.map((ps) => (
          <div className="escudo-guia" key={ps[0].grupo}>
            <div className="escudo-guia-cabeza">
              <div className="escudo-cambio-que stream-hide">
                <b>{ps[0].guia ?? corto(ps[0].ruta)}</b>
                {!variosArchivos(ps) && <span className="escudo-cambio-donde">{ps[0].ruta}</span>}
              </div>
              <div className="escudo-cambio-botones">
                <button
                  className="mini"
                  disabled={poniendo != null}
                  onClick={() => (seguro === ps[0].grupo ? descartar(ps.map((p) => p.id)) : setSeguro(ps[0].grupo))}
                  onBlur={() => setSeguro(null)}
                >
                  {seguro !== ps[0].grupo ? t("Descartar") : ps.length > 1 ? t("¿Seguro? Descartar los {n}", { n: ps.length }) : t("¿Seguro? Descartarlo")}
                </button>
                {sinVer(ps).length > 0 ? (
                  <button className="np-btn" disabled={poniendo != null} onClick={() => ver(ps)}>
                    {t("Ver y aprobar")}
                  </button>
                ) : ps.some((p) => cabe(p) && p.ordenes) && listos(ps).length === 0 ? null : (
                  <button className="np-btn" disabled={poniendo != null || listos(ps).length === 0} onClick={() => aprobar(ps[0].grupo, listos(ps))}>
                    <Ocupado activo={poniendo === ps[0].grupo} mientras={t("Esperando a tu PIN…")}>
                      {listos(ps).length > 1 ? t("Aprobar los {n}", { n: listos(ps).length }) : t("Aprobar")}
                    </Ocupado>
                  </button>
                )}
              </div>
            </div>
            {ps.map((p) => (
              <UnCambio key={p.id} p={p} conRuta={variosArchivos(ps)} abierto={seVeDeEntrada(p) || vistos.has(p.id)} alAbrir={() => ver([p])}>
                {p.ordenes && cabe(p) && (
                  <button className="mini escudo-aparte" disabled={poniendo != null} onClick={() => (seVeDeEntrada(p) || vistos.has(p.id) ? aprobar(p.id, [p.id]) : ver([p]))}>
                    <Ocupado activo={poniendo === p.id} mientras={t("Esperando a tu PIN…")}>
                      {seVeDeEntrada(p) || vistos.has(p.id) ? t("Aprobar solo este") : t("Ver el cambio entero")}
                    </Ocupado>
                  </button>
                )}
              </UnCambio>
            ))}
          </div>
        ))}
      </div>
      {grupos.length > 1 && (
        <div className="escudo-acciones escudo-todas">
          <button className="np-btn" disabled={poniendo != null || listos(lista).length === 0} onClick={() => aprobar("todas", listos(lista))}>
            <Ocupado activo={poniendo === "todas"} mientras={t("Esperando a tu PIN…")}>
              {listos(lista).length === lista.length ? t("Aprobar todo, con un PIN") : listos(lista).length === 1 ? t("Aprobar uno, con un PIN") : t("Aprobar {n} de {m}, con un PIN", { n: listos(lista).length, m: lista.length })}
            </Ocupado>
          </button>
          <button className="mini" disabled={poniendo != null} onClick={() => (seguro === TODAS ? descartar(lista.map((p) => p.id)) : setSeguro(TODAS))} onBlur={() => setSeguro(null)}>
            {seguro === TODAS ? t("¿Seguro? Descartar los {n}", { n: lista.length }) : t("Descartar todo")}
          </button>
          {aparte > 0 && (
            <span className="escudo-cambio-donde">
              {aparte === 1 ? t("Uno se aprueba aparte: lo que se leyó antes traía órdenes.") : t("{n} se aprueban aparte: lo que se leyó antes traía órdenes.", { n: aparte })}
            </span>
          )}
          {sinVer(lista).length > 0 && (
            <span className="escudo-cambio-donde">
              {sinVer(lista).length === 1 ? t("Hay un cambio largo que no entra hasta que lo abras.") : t("Hay {n} cambios largos que no entran hasta que los abras.", { n: sinVer(lista).length })}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

const variosArchivos = (ps: Propuesta[]) => ps.some((p) => p.ruta !== ps[0].ruta);

/** Qué cambia, en una frase, y quién lo quiso poner y qué había leído. */
function UnCambio({ p, conRuta, abierto, alAbrir, children }: { p: Propuesta; conRuta: boolean; abierto: boolean; alAbrir: () => void; children?: ReactNode }) {
  const { t } = useT();
  // Sin el número de la terminal: esto espera hasta 30 días, y al reiniciar Adeorq los números vuelven a empezar.
  const quien = p.proyecto ? t("Una terminal de {p}", { p: p.proyecto }) : t("Un agente");
  return (
    <div className="escudo-cambio-que escudo-propuesta">
      <span className="escudo-frase stream-hide">{p.frase ?? corto(p.ruta)}</span>
      {conRuta && <span className="escudo-cambio-donde stream-hide">{p.ruta}</span>}
      <span className="escudo-cambio-donde">
        <span className="stream-hide">{quien}</span>, {cuando(t, p.cuando)}
        {p.leyo.length > 0 && (
          <>
            {t(", después de leer ")}
            <span className="stream-hide">{p.leyo.join(t(" y "))}</span>
          </>
        )}
      </span>
      {p.ordenes && <span className="setting-bad">{t("Lo que leyó traía órdenes para el agente. Míralo antes de aprobarlo.")}</span>}
      {!p.sigue && <span className="escudo-cambio-donde">{t("Esa parte del archivo ya ha cambiado: no se puede poner, solo descartar.")}</span>}
      {p.sigue && p.cortado && <span className="escudo-cambio-donde">{t("Es demasiado largo para enseñártelo entero aquí. Si lo quieres, pídeselo tú a un agente.")}</span>}
      {!loDiceLaFrase(p) && (
        <details className="escudo-orden" open={abierto} onToggle={(e) => e.currentTarget.open && alAbrir()}>
          <summary>{t("Ver el cambio")}</summary>
          <pre className="escudo-diff stream-hide">
            {p.diff.split("\n").map((l, i) => (
              <span key={i} data-signo={l.startsWith("+") ? "mas" : "menos"}>
                {l.replace(/\p{Cf}/gu, "\u25a1")}
                {"\n"}
              </span>
            ))}
            {p.cortado && <span className="escudo-sigue">{t("(el cambio sigue, es más largo)")}</span>}
          </pre>
        </details>
      )}
      {children}
    </div>
  );
}

export function EscudoSemana() {
  const { t } = useT();
  const [s, setS] = useState<Semana | null>(null);
  useEffect(() => {
    invoke<Semana>("escudo_semana")
      .then(setS)
      .catch(() => {});
  }, []);
  if (!s) return null;
  return (
    <section className="panel-card" data-sin-mods="">
      <h2>{t("Estos siete días")}</h2>
      <dl className="escudo-semana">
        <div>
          <dt>{t("Pasaron y quedaron apuntadas")}</dt>
          <dd>{s.pasaron}</dd>
        </div>
        <div>
          <dt>{t("Se pararon solas")}</dt>
          <dd>{s.pararon}</dd>
        </div>
        <div>
          <dt>{t("Te preguntó")}</dt>
          <dd>
            {s.preguntas}
            {s.preguntas > 0 && <small>{t("dijiste que sí a {n}", { n: s.conSi })}</small>}
          </dd>
        </div>
      </dl>
      {s.paradas.length > 0 && (
        <details className="escudo-orden">
          <summary>{t("Ver lo que se paró solo")}</summary>
          <div className="escudo-cambios">
            {s.paradas.map((p, i) => (
              <div className="escudo-cambio" key={`${p.cuando}-${i}`}>
                <div className="escudo-cambio-que">
                  <b className="stream-hide">{p.ruta ? corto(p.ruta) : (p.que ?? t("Una orden"))}</b>
                  <span>
                    {porque(t, p)} · {cuando(t, p.cuando)}
                    {p.veces > 1 && ` · ${t("{n} veces", { n: p.veces })}`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
      {s.colados.length > 0 && (
        <details className="escudo-orden">
          <summary>{t("Textos de fuera que traían órdenes para un agente: {n}", { n: s.colados.length })}</summary>
          <p className="card-hint">{t("Al agente se le avisó en el momento de que eran un dato, no una orden tuya.")}</p>
          <div className="escudo-cambios">
            {s.colados.map((c, i) => (
              <div className="escudo-cambio" key={`${c.cuando}-${i}`}>
                <div className="escudo-cambio-que stream-hide">
                  <b>{c.frase ? `«${c.frase}»` : c.origen}</b>
                  <span>
                    {c.frase && `${c.origen} · `}
                    {cuando(t, c.cuando)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
