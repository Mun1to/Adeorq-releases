import { useEffect, useMemo, useState } from "react";
import { claveDe } from "../lib/cuota";
import {
  alCambiarOrden,
  curvaDe,
  filasDe,
  guardarOrden,
  leerConversaciones,
  leerCubos,
  leerLecturas,
  ordenar,
  ordenGuardado,
  repartir,
  ventanaDe,
  verEnQueSeVa,
  type Clase,
  type Conversacion,
  type Fila,
  type LecturaCuota,
  type Orden,
  type Punto,
  type Trozo,
  type Ventana,
} from "../lib/enQueSeVa";
import { providerOf } from "../lib/providers";
import type { Account, Limits } from "../lib/pty";
import { useT, type Lang, type Translate } from "../lib/i18n";
import { hace, renovacion } from "../lib/uso";
import { cifra, porcentaje, type Cubo } from "../lib/usoDelPerfil";

// Las piezas de «En qué se va la cuota» (`lib/enQueSeVa.ts`): la curva del %,
// una conversación, un reparto, y el resumen que va bajo cada batería de la
// pestaña Uso y en cada ficha de Perfil › Cuentas. La pantalla entera es
// `EnQueSeVaView.tsx`.

/** Lo de una cuenta en su ventana: sus conversaciones y la curva de su %.
    Se vuelve a pedir con cada lectura nueva de su cuota, porque la pestaña Uso
    pasa horas abierta; lo leído vale un minuto, así que no se pide dos veces. */
export function useGasto(cuenta: Account, limits: Limits | null) {
  const v = useMemo(() => (limits ? ventanaDe(limits, cuenta.provider) : null), [limits, cuenta.provider]);
  const clave = claveDe(cuenta);
  // Con la ventana de la que son: al renovarse, las de la anterior no se
  // enseñan bajo la nueva mientras llegan las suyas.
  const [leido, setLeido] = useState<{ desde: number; convs: Conversacion[] | null; error: string }>({ desde: 0, convs: null, error: "" });
  const [lecturas, setLecturas] = useState<LecturaCuota[]>([]);
  const [cubos, setCubos] = useState<readonly Cubo[]>([]);
  const desde = v?.desde;
  useEffect(() => {
    if (desde == null) return;
    let vivo = true;
    leerConversaciones(cuenta, desde).then(
      (convs) => vivo && setLeido({ desde, convs, error: "" }),
      (e) => vivo && setLeido({ desde, convs: null, error: String(e) }),
    );
    leerLecturas().then((l) => vivo && setLecturas(l));
    leerCubos(cuenta).then(
      (c) => vivo && setCubos(c),
      () => {},
    );
    return () => {
      vivo = false;
    };
  }, [clave, desde, limits]);
  const convs = leido.desde === desde ? leido.convs : null;
  const filas = useMemo(() => (convs ? filasDe(convs) : null), [convs]);
  const curva = useMemo(() => (v ? curvaDe(lecturas, cubos, clave, v) : null), [lecturas, cubos, clave, v]);
  return { v, filas, curva, clave, error: leido.desde === desde ? leido.error : "" };
}

/** La curva del % en su ventana, de cuando se renovó a ahora, con el tope del
    100 % punteado y, si se pide, el nombre de cada día debajo. */
export function Curva({ puntos, v, alto, dias, lang }: { puntos: Punto[]; v: Ventana; alto: number; dias?: boolean; lang: Lang }) {
  const ahora = Date.now();
  const largo = Math.max(1, ahora - v.desde);
  const x = (at: number) => Math.min(100, Math.max(0, ((at - v.desde) / largo) * 100));
  const y = (p: number) => alto - (Math.min(100, Math.max(0, p)) / 100) * (alto - 2) - 1;
  const linea = puntos.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(2)},${y(p.pct).toFixed(2)}`).join(" ");
  const ultimo = puntos[puntos.length - 1];
  const cortes: { at: number; nombre: string }[] = [];
  if (dias) {
    const nombre = new Intl.DateTimeFormat(lang, { weekday: "short" });
    const d = new Date(v.desde);
    d.setHours(24, 0, 0, 0);
    // Un mes entero no cabe día a día: un corte por semana.
    const paso = v.periodo === "mes" ? 7 : 1;
    for (; d.getTime() < ahora; d.setDate(d.getDate() + paso)) {
      cortes.push({ at: d.getTime(), nombre: v.periodo === "mes" ? new Intl.DateTimeFormat(lang, { day: "numeric", month: "short" }).format(d) : nombre.format(d) });
    }
  }
  return (
    <div className="gasto-curva" style={{ height: alto + (dias ? 20 : 0) }}>
      <svg viewBox={`0 0 100 ${alto}`} height={alto} preserveAspectRatio="none" aria-hidden="true">
        <line className="gasto-curva-tope" x1="0" x2="100" y1={y(100)} y2={y(100)} vectorEffect="non-scaling-stroke" />
        {cortes.map((c) => (
          <line key={c.at} className="gasto-curva-dia" x1={x(c.at)} x2={x(c.at)} y1={alto - 4} y2={alto} vectorEffect="non-scaling-stroke" />
        ))}
        <path className="gasto-curva-area" d={`${linea} L${x(ultimo?.at ?? ahora)},${alto} L0,${alto} Z`} />
        <path className="gasto-curva-linea" d={linea} vectorEffect="non-scaling-stroke" />
      </svg>
      {ultimo && <i className="gasto-curva-punto" style={{ left: `${x(ultimo.at)}%`, top: y(ultimo.pct) }} />}
      {cortes.map((c) => (
        // Pegado a la derecha, el nombre va a la izquierda de su raya: si no, se sale de la caja.
        <span key={c.at} className="gasto-curva-nombre" data-final={x(c.at) > 85 || undefined} style={{ left: `${x(c.at)}%` }}>
          {c.nombre}
        </span>
      ))}
    </div>
  );
}

/** Quién abrió una conversación, dicho de ella. */
export function quienDe(f: Fila, t: Translate): string {
  if (f.clase === "delegada") return t("la abrió «{s}»", { s: f.abiertaPor || t("otra sesión") });
  if (f.clase === "programa") return t("un programa (claude -p)");
  if (f.clase === "escritorio") return t("la app de escritorio");
  return t("tuya");
}

/** Quién abrió las conversaciones, dicho de todas las de esa clase. */
export function quienesDe(clase: string, t: Translate): string {
  const c = clase as Clase;
  if (c === "delegada") return t("las abrió otra sesión");
  if (c === "programa") return t("un programa (claude -p)");
  if (c === "escritorio") return t("la app de escritorio");
  return t("tuyas");
}

export function tituloDe(f: Fila, t: Translate): string {
  return f.titulo || t("Sesión de {cli} en {p}", { cli: providerOf(f.cli).label, p: f.proyecto || "?" });
}

/** «2,3M tokens». */
export const tokens = (n: number, lang: Lang, t: Translate) => t("{n} tokens", { n: cifra(n, lang) });

/** Una conversación: su título, lo gastado, quién, dónde y con qué, y su barra. */
/** El orden de las listas de gasto, el mismo en todas y recordado. */
export function useOrden(): Orden {
  const [orden, setOrden] = useState(ordenGuardado);
  useEffect(() => alCambiarOrden(setOrden), []);
  return orden;
}

/** «Más gasto · Lo último»: texto suelto, el elegido en su color. */
export function ElegirOrden({ orden, t }: { orden: Orden; t: Translate }) {
  return (
    <span className="gasto-orden" role="group" aria-label={t("Ordenar la lista")}>
      {(["gasto", "reciente"] as const).map((o) => (
        <button key={o} type="button" aria-pressed={orden === o} onClick={() => guardarOrden(o)}>
          {o === "gasto" ? t("Más gasto") : t("Lo último")}
        </button>
      ))}
    </span>
  );
}

export function FilaGasto({ f, t, lang, orden = "gasto" }: { f: Fila; t: Translate; lang: Lang; orden?: Orden }) {
  const titulo = tituloDe(f, t);
  const cuando = orden === "reciente" && f.ultima ? hace(f.ultima) : null;
  return (
    <div className="gasto-fila" data-tip={`${titulo} · ${porcentaje(f.parte, lang)}`}>
      <span className="gasto-fila-nom">{titulo}</span>
      <span className="gasto-fila-cifra">{tokens(f.tokens, lang, t)}</span>
      <span className="gasto-fila-meta">
        {[cuando && t(cuando.clave, { n: cuando.valor }), quienDe(f, t), f.proyecto, f.modelo].filter(Boolean).join(" · ")}
      </span>
      <span className="gasto-barra">
        <i style={{ width: `${Math.max(2, f.parte * 100)}%` }} />
      </span>
    </div>
  );
}

/** Un reparto en filas: cada parte con su nombre, sus tokens y su barra. */
export function Reparto({ trozos, nombre, t, lang, max = 5 }: { trozos: Trozo[]; nombre: (k: string) => string; t: Translate; lang: Lang; max?: number }) {
  return (
    <>
      {trozos.slice(0, max).map((x) => (
        <div key={x.clave} className="gasto-rep" data-tip={porcentaje(x.parte, lang)}>
          <span className="gasto-rep-nom">{nombre(x.clave) || t("sin proyecto")}</span>
          <small>{tokens(x.tokens, lang, t)}</small>
          <span className="gasto-barra">
            <i style={{ width: `${Math.max(2, x.parte * 100)}%` }} />
          </span>
        </div>
      ))}
    </>
  );
}

/** «se renueva mañana a las 8:00», «se renueva el 30 dic». */
export function seRenueva(v: Ventana, t: Translate, lang: Lang): string {
  const r = renovacion(new Date(v.renueva));
  if (!r) return "";
  const valor = r.clave === "el {fecha}" && r.fecha ? new Intl.DateTimeFormat(lang, { day: "numeric", month: "short" }).format(r.fecha) : r.valor;
  return t("se renueva {cuando}", { cuando: t(r.clave, { n: valor, hora: valor, fecha: valor }) });
}

const TONOS = ["var(--accent)", "var(--done)", "var(--wait)", "var(--muted)"];

/** Lo de una cuenta en poco sitio: su curva, (en la ficha) quién la gastó, sus
    tres que más se llevaron y el paso a la pantalla entera. Nada hasta tener
    algo que enseñar. */
export function ResumenGasto({ cuenta, limits, conQuien = false }: { cuenta: Account; limits: Limits | null; conQuien?: boolean }) {
  const { t, lang } = useT();
  const { v, filas, curva, clave } = useGasto(cuenta, limits);
  const orden = useOrden();
  if (!v || !filas?.length) return null;
  const quien = repartir(filas, "quien");
  return (
    <div className="gasto-resumen" data-donde={conQuien ? "ficha" : "uso"}>
      {curva && (
        <div className="gasto-resumen-curva" data-tip={curva.estimada ? t("Estimada por los tokens de cada hora") : t("Lo que marcó cada vez que se miró")}>
          <Curva puntos={curva.puntos} v={v} alto={conQuien ? 56 : 34} dias={conQuien} lang={lang} />
        </div>
      )}
      {conQuien && (
        <>
          <p className="gasto-tit">{t("Quién la gastó desde que se renovó")}</p>
          <div className="gasto-tira" aria-hidden="true">
            {quien.map((x, i) => (
              <i key={x.clave} style={{ width: `${x.parte * 100}%`, background: TONOS[i % TONOS.length] }} />
            ))}
          </div>
          <div className="gasto-leyenda">
            {quien.map((x, i) => (
              <span key={x.clave} style={{ ["--c" as string]: TONOS[i % TONOS.length] }}>
                {quienesDe(x.clave, t)} <b>{tokens(x.tokens, lang, t)}</b>
              </span>
            ))}
          </div>
        </>
      )}
      <p className="gasto-tit">
        {orden === "reciente" ? t("Lo último que gastó") : conQuien ? t("Lo que más se llevó") : t("En qué se fue, desde que se renovó")}
      </p>
      <ElegirOrden orden={orden} t={t} />
      {ordenar(filas, orden)
        .slice(0, 3)
        .map((f) => (
          <FilaGasto key={f.id} f={f} t={t} lang={lang} orden={orden} />
        ))}
      <button className="mini gasto-ver" onClick={() => verEnQueSeVa(clave)}>
        {filas.length === 1 ? t("Verla entera") : t("Ver las {n}", { n: filas.length })}
      </button>
    </div>
  );
}
