import { useEffect, useState } from "react";
import { claveDe, limitesDe } from "../lib/cuota";
import { cuentaPedida, ordenar, repartir, ventanaDe } from "../lib/enQueSeVa";
import { cuentasQueLeer } from "../lib/historiaDeUso";
import { nombreDeCuenta, type Account, type Limits } from "../lib/pty";
import { providerOf } from "../lib/providers";
import { useT } from "../lib/i18n";
import { Curva, ElegirOrden, FilaGasto, quienesDe, Reparto, seRenueva, useGasto, useOrden } from "./EnQueSeVa";
import Secciones from "./Secciones";

// Perfil › En qué se va la cuota: cada cuenta con su curva, todas sus
// conversaciones desde que se renovó y quién, en qué proyecto y con qué modelo
// se la llevaron. La 2 de las tres fotos del 2026-12-07; las otras dos son el
// resumen de `EnQueSeVa.tsx` en la pestaña Uso y en cada ficha de Cuentas.

const PRIMERAS = 8;

/** Con qué nombre recuerda `Secciones` la última cuenta mirada. */
const MEMORIA = "adeorq-gasto-cuenta";

export default function EnQueSeVaView({ cuentas }: { cuentas: Account[] }) {
  const { t } = useT();
  const leibles = cuentasQueLeer(cuentas);
  const suyas = cuentas.filter((c, i) => leibles.some((l) => l.provider === c.provider && l.dir === c.dir) && cuentas.findIndex((o) => claveDe(o) === claveDe(c)) === i);
  // Las pestañas salen cuando han contestado todas: si salieran de una en una,
  // `Secciones` abriría la primera en llegar y no la que se pidió o se miró.
  const [limites, setLimites] = useState<Record<string, Limits> | null>(null);
  // La cuenta de «Ver las N», si se llegó por ahí: una vez, al abrir, donde la
  // busca `Secciones`.
  useState(() => {
    const pedida = cuentaPedida();
    if (pedida) localStorage.setItem(MEMORIA, pedida);
  });

  useEffect(() => {
    let vivo = true;
    Promise.allSettled(suyas.map((c) => limitesDe(c).then((l) => [claveDe(c), l] as const))).then((rs) => {
      if (!vivo) return;
      setLimites(Object.fromEntries(rs.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []))));
    });
    return () => {
      vivo = false;
    };
  }, [suyas.map(claveDe).join(",")]);

  const conDato = suyas.filter((c) => limites?.[claveDe(c)]);
  const secciones = conDato.map((c) => {
    const pct = limites ? ventanaDe(limites[claveDe(c)], c.provider)?.pct : undefined;
    return {
      id: claveDe(c),
      label: `${providerOf(c.provider).label} · ${nombreDeCuenta(c.label, t)}`,
      icon: null,
      badge: pct != null ? t("{p} %", { p: pct }) : undefined,
    };
  });
  return (
    // La cara de Perfil › Cuentas (`.panel.accounts`: el ancho, las pestañas en
    // fila y el halo sobre la foto), que es sobre la que eligió la maqueta.
    <div className="panel accounts gasto">
      <header className="panel-hero">
        <h1>{t("En qué se va la cuota")}</h1>
        <p className="gasto-linea">{t("Lo que gastó cada conversación desde que se renovó cada cuenta, en tokens con la caché.")}</p>
      </header>
      {secciones.length > 0 && limites ? (
        <Secciones memoria={MEMORIA} secciones={secciones}>
          {(activa) => {
            const c = conDato.find((x) => claveDe(x) === activa) ?? conDato[0];
            return <Cuenta key={claveDe(c)} cuenta={c} limits={limites[claveDe(c)]} />;
          }}
        </Secciones>
      ) : (
        <p className="gasto-nota">
          {!suyas.length
            ? t("Ninguna de tus cuentas deja sus conversaciones donde Adeorq las sabe leer.")
            : limites
              ? t("Ninguna de tus cuentas ha dicho cuánto lleva.")
              : t("Preguntando a tus cuentas cuánto llevan…")}
        </p>
      )}
    </div>
  );
}

function Cuenta({ cuenta, limits }: { cuenta: Account; limits: Limits }) {
  const { t, lang } = useT();
  const { v, filas, curva, error } = useGasto(cuenta, limits);
  const [todas, setTodas] = useState(false);
  const orden = useOrden();
  if (!v) return <p className="gasto-nota">{t("Esta cuenta no dice cuándo se renueva.")}</p>;
  const ordenadas = filas ? ordenar(filas, orden) : [];
  const vistas = todas ? ordenadas : ordenadas.slice(0, PRIMERAS);
  return (
    <div className="gasto-cuerpo">
      <div className="gasto-principal">
        <div className="gasto-cabeza">
          <div className="gasto-cifra">
            <b>{t("{p} %", { p: v.pct })}</b>
            <span>{[v.periodo === "mes" ? t("del mes") : t("de la semana"), seRenueva(v, t, lang)].filter(Boolean).join(", ")}</span>
          </div>
          {curva && (
            <div className="gasto-cabeza-curva">
              <Curva puntos={curva.puntos} v={v} alto={74} dias lang={lang} />
              {curva.estimada && <small className="gasto-nota">{t("Curva estimada por los tokens de cada hora, hasta que haya lecturas apuntadas.")}</small>}
            </div>
          )}
        </div>
        <div className="panel-card gasto-lista">
          {filas === null && !error && <p className="gasto-nota">{t("Leyendo sus conversaciones…")}</p>}
          {error && <p className="gasto-nota">{t("No pude leer sus conversaciones: {e}", { e: error })}</p>}
          {filas?.length === 0 && <p className="gasto-nota">{t("No ha gastado nada desde que se renovó.")}</p>}
          {!!filas?.length && <ElegirOrden orden={orden} t={t} />}
          {vistas.map((f) => (
            <FilaGasto key={f.id} f={f} t={t} lang={lang} orden={orden} />
          ))}
          {filas && filas.length > PRIMERAS && (
            <button className="mini gasto-ver" onClick={() => setTodas((x) => !x)}>
              {todas
                ? orden === "reciente"
                  ? t("Ver solo las {n} últimas", { n: PRIMERAS })
                  : t("Ver solo las {n} que más", { n: PRIMERAS })
                : t("Ver las {n} conversaciones", { n: filas.length })}
            </button>
          )}
        </div>
      </div>
      {filas && filas.length > 0 && (
        <aside className="gasto-lado">
          <section>
            <h3>{t("Quién la gastó")}</h3>
            <Reparto trozos={repartir(filas, "quien")} nombre={(k) => quienesDe(k, t)} t={t} lang={lang} />
          </section>
          <section>
            <h3>{t("En qué proyecto")}</h3>
            <Reparto trozos={repartir(filas, "proyecto")} nombre={(k) => k} t={t} lang={lang} />
          </section>
          <section>
            <h3>{t("Con qué modelo")}</h3>
            <Reparto trozos={repartir(filas, "modelo")} nombre={(k) => k} t={t} lang={lang} />
          </section>
        </aside>
      )}
    </div>
  );
}
