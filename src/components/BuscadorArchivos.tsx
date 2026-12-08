// El buscador del panel de Archivos: una caja arriba del árbol donde escribes
// parte del nombre o de la ruta y salen al momento los archivos del proyecto que
// encajan, los mejores arriba (Munir, 2026-12-08: «y en archivos que se puedan
// buscar archivos de manera rápida en un buscador»).
//
// Rápido porque no va al disco por cada letra: la lista entera la da Rust UNA
// vez (`listar_nombres`, con git) al entrar en la caja, se guarda aquí y se
// filtra en memoria a cada tecla con lo mismo que Ctrl+P (`lib/abrirPorNombre.ts`,
// que dice qué sale y en qué orden, y mide lo que tarda una tecla). Al volver a
// entrar se pide otra vez, sin soltar la de antes mientras llega: un agente crea
// y borra archivos.
//
// Y rápido al pintar: lo escrito vive AQUÍ y no en el panel, así que una letra
// no vuelve a pintar el árbol; y la lista va un paso por detrás de la caja
// (`useDeferredValue`), de modo que la letra sale al momento aunque pintar las
// filas tarde (medido en `laboratorio/archivos-buscar.js`).
//
// Flechas y Enter abren el elegido igual que un clic en el árbol, y Escape
// vuelve al árbol. Mientras hay algo escrito, el panel tapa el árbol
// (`onBuscando`) sin desmontarlo, para que al volver no repita sus animaciones
// de entrada ni pierda el scroll.

import { memo, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { listarNombres } from "../lib/archivos";
import { acabaDeArrastrar } from "../lib/arrastrarRuta";
import { filtrarArchivos, prepararArchivos, rutaEntera, type ArchivoHallado } from "../lib/abrirPorNombre";
import { clave, type EstadoArchivo, type LetraGit } from "../lib/estadoArchivos";
import { useT } from "../lib/i18n";
import { tipoDeArchivo } from "../lib/tipoArchivo";
import Espera from "./Espera";
import IconoArchivo from "./IconoArchivo";
import { SearchIcon } from "./Icons";

/** Lo que hace una fila de lo encontrado; estable entre letras, para que la lista no se repinte por ello. */
interface Acciones {
  elegir: (i: number) => void;
  /** Por su ruta y no por su sitio: un clic a mitad de un pintado no abre el de al lado. */
  abrir: (ruta: string) => void;
  menu: (e: MouseEvent, ruta: string) => void;
  arrastrar: (e: PointerEvent<HTMLElement>, ruta: string) => void;
}

/**
 * Lo encontrado. Aparte y con `memo`: mientras la caja va por delante, esto
 * solo se pinta cuando cambia lo que enseña.
 */
const ListaHallados = memo(function ListaHallados({
  id,
  q,
  hallados,
  leyendo,
  fallo,
  raiz,
  marcada,
  abierto,
  estados,
  letras,
  acciones,
}: {
  id: string;
  /** Lo que esta lista enseña (va un paso por detrás de la caja). */
  q: string;
  hallados: ArchivoHallado[];
  leyendo: boolean;
  /** No se pudo leer la lista: se dice, en vez de «ningún archivo encaja». */
  fallo: boolean;
  raiz: string;
  marcada: number;
  abierto?: string | null;
  estados: Map<string, EstadoArchivo>;
  letras: Map<string, LetraGit>;
  acciones: Acciones;
}) {
  const { t } = useT();
  const filas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    filas.current?.children[marcada]?.scrollIntoView({ block: "nearest" });
  }, [marcada]);
  return (
    <div className="arch-hallados" data-q={q}>
      {/* La lista solo lleva sus opciones; los avisos van fuera de ella. Las
          filas no se recorren con Tab: se eligen con las flechas desde la caja. */}
      <div className="arch-hallados-lista" id={`${id}-hallados`} role="listbox" aria-label={t("Archivos encontrados")} ref={filas}>
        {hallados.map((h, i) => {
          const ruta = rutaEntera(raiz, h.ruta);
          const k = clave(ruta);
          const letra = letras.get(k);
          // Borrado mientras buscabas: como en el árbol, se ve pero ni se abre ni se arrastra.
          const borrado = letra === "D";
          const tipo = tipoDeArchivo(h.nombre);
          return (
            <button
              key={h.ruta}
              id={`${id}-hallado-${i}`}
              className="arch-fila"
              role="option"
              tabIndex={-1}
              aria-selected={i === marcada}
              data-carpeta={false}
              data-on={abierto === ruta}
              data-marcada={i === marcada || undefined}
              data-estado={estados.get(k)}
              data-borrado={borrado || undefined}
              title={h.ruta}
              // El ratón también elige: así Enter abre lo que señalas.
              onMouseMove={() => i !== marcada && acciones.elegir(i)}
              // El clic que llega al soltar un arrastre no abre nada, como en el árbol.
              onClick={() => !acabaDeArrastrar() && !borrado && acciones.abrir(ruta)}
              onPointerDown={(e) => (borrado ? undefined : acciones.arrastrar(e, ruta))}
              onContextMenu={(e) => (borrado ? e.preventDefault() : acciones.menu(e, ruta))}
            >
              <span className="arch-ico" data-tipo={tipo}>
                <IconoArchivo tipo={tipo} />
              </span>
              <span className="arch-nom">{h.nombre}</span>
              {h.carpeta && <span className="arch-donde">{h.carpeta}</span>}
              {letra && <b className="arch-letra">{letra}</b>}
            </button>
          );
        })}
      </div>
      {!leyendo && !hallados.length && (
        <p className="arch-vacio">{fallo ? t("No pude leer los archivos de este proyecto.") : t("Ningún archivo encaja con lo escrito.")}</p>
      )}
      <Espera activo={leyendo} className="arch-vacio">
        {t("Leyendo…")}
      </Espera>
    </div>
  );
});

interface Props {
  raiz: string;
  /** El archivo abierto ahora, con su ruta entera, para marcarlo como en el árbol. */
  abierto?: string | null;
  onAbrir: (ruta: string) => void;
  /** El color y la letra de git de cada archivo, por su `clave`: los mismos del árbol. */
  estados: Map<string, EstadoArchivo>;
  letras: Map<string, LetraGit>;
  /** El clic derecho y el arrastre a una terminal, los del árbol. */
  onMenu: (e: MouseEvent, ruta: string) => void;
  onArrastrar: (e: PointerEvent<HTMLElement>, ruta: string) => void;
  /** Si hay algo escrito: el panel tapa el árbol mientras tanto. */
  onBuscando: (buscando: boolean) => void;
}

/** La caja y, con algo escrito, lo que encaja debajo. Se monta con `key={raiz}`: lo buscado era de ese proyecto. */
export default function BuscadorArchivos({ raiz, abierto, onAbrir, estados, letras, onMenu, onArrastrar, onBuscando }: Props) {
  const { t } = useT();
  const [q, setQ] = useState("");
  /** La lista del proyecto. */
  const [nombres, setNombres] = useState<string[] | null>(null);
  const [fallo, setFallo] = useState(false);
  const [elegido, setElegido] = useState(0);
  const pidiendo = useRef(false);
  // Puede haber más de un panel a la vez: los ids no salen de la raíz.
  const id = useId();

  const buscando = !!q.trim();
  useEffect(() => {
    onBuscando(buscando);
    // Si se va buscando (otro proyecto, o ninguno), el árbol no se queda tapado.
    return () => onBuscando(false);
  }, [buscando, onBuscando]);

  const pedir = useCallback(() => {
    if (!raiz || pidiendo.current) return;
    pidiendo.current = true;
    listarNombres(raiz)
      .then((n) => {
        // Al llegar y no con la primera letra: es lo único que no cabe holgado en una tecla.
        prepararArchivos(n);
        setNombres(n);
        setFallo(false);
      })
      .catch(() => {
        // Con una lista de antes, se sigue con ella; sin ninguna, se dice.
        setNombres((antes) => antes ?? []);
        setFallo(true);
      })
      .finally(() => {
        pidiendo.current = false;
      });
  }, [raiz]);

  // La lista va un paso por detrás de la caja: la letra sale ya, y las filas cuando pueden.
  const qLista = useDeferredValue(q);
  const hallados = useMemo(() => (qLista.trim() && nombres ? filtrarArchivos(nombres, qLista) : []), [nombres, qLista]);
  const marcada = Math.min(elegido, Math.max(0, hallados.length - 1));

  // Las acciones de las filas, estables: leen lo último por una referencia.
  const ultimo = useRef({ onAbrir, onMenu, onArrastrar });
  ultimo.current = { onAbrir, onMenu, onArrastrar };
  const acciones = useMemo<Acciones>(
    () => ({
      elegir: (i) => setElegido(i),
      abrir: (ruta) => ultimo.current.onAbrir(ruta),
      menu: (e, ruta) => ultimo.current.onMenu(e, ruta),
      arrastrar: (e, ruta) => ultimo.current.onArrastrar(e, ruta),
    }),
    [],
  );

  const tecla = (e: KeyboardEvent<HTMLInputElement>) => {
    const parar = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      parar();
      if (hallados.length) setElegido((marcada + (e.key === "ArrowDown" ? 1 : -1) + hallados.length) % hallados.length);
    } else if (e.key === "Enter") {
      parar();
      if (!q.trim()) return;
      // Si la lista aún no ha alcanzado a la caja, se abre lo de lo escrito, no lo de antes.
      const actuales = qLista === q ? hallados : filtrarArchivos(nombres ?? [], q);
      const h = actuales[qLista === q ? marcada : 0];
      const ruta = h && rutaEntera(raiz, h.ruta);
      if (ruta && letras.get(clave(ruta)) !== "D") onAbrir(ruta);
    } else if (e.key === "Escape") {
      parar();
      // Primero se vuelve al árbol; con la caja ya vacía, se sale de ella.
      if (q) setQ("");
      else e.currentTarget.blur();
    }
  };

  return (
    <>
      <div className="arch-buscar">
        <SearchIcon size={14} />
        <input
          className="arch-buscar-campo"
          value={q}
          placeholder={t("Buscar un archivo")}
          aria-label={t("Buscar un archivo por su nombre")}
          role="combobox"
          aria-expanded={buscando}
          aria-controls={`${id}-hallados`}
          aria-activedescendant={buscando && hallados.length ? `${id}-hallado-${marcada}` : undefined}
          spellCheck={false}
          autoComplete="off"
          onFocus={() => pedir()}
          onChange={(e) => {
            setQ(e.currentTarget.value);
            // Cada letra empieza por el mejor; en el mismo cambio, no un efecto que llega tarde.
            setElegido(0);
          }}
          onKeyDown={(e) => tecla(e)}
        />
      </div>
      {buscando && (
        <ListaHallados
          id={id}
          q={qLista}
          hallados={hallados}
          leyendo={!nombres}
          fallo={fallo && !nombres?.length}
          raiz={raiz}
          marcada={marcada}
          abierto={abierto}
          estados={estados}
          letras={letras}
          acciones={acciones}
        />
      )}
    </>
  );
}
