// La ventana del escudo: lo que sale cuando un agente quiere cambiar un archivo
// importante (la roja: PIN de Windows y, si tienes ese paso puesto, tu pregunta)
// o hacer algo posiblemente grave, como publicar (la del PIN solo).
//
// Sale sola, montada siempre en `App` como la de pegar un token, cuando Rust
// emite `escudo-pedido` (`src-tauri/src/escudo.rs`). La firma del PIN no pasa
// por aquí: la hace Windows Hello en Rust y se queda allí hasta que llega la
// respuesta, si se pide. Esta ventana solo enseña y pregunta.
//
// De lo que enseña, solo el archivo va firmado: es la ruta que quedará abierta.
// El título, la explicación y el cambio (o el comando, en la del PIN) los
// escribe el gancho; el cambio es una muestra, y por eso el texto dice que el
// permiso vale para el archivo entero.

import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { escudoAlMovil, listaAlMovil } from "../lib/escudoMovil";
import { useEscudo } from "../lib/escudoVivo";
import { perezoso } from "../lib/perezoso";
import { sonar } from "../lib/sonidos";
import type { Pane } from "../lib/tablero";
import type { Pedido } from "./EscudoPedido";

const EscudoPedido = perezoso(() => import("./EscudoPedido"));

export default function EscudoVentana({ panes, stream = false }: { panes: Pane[]; stream?: boolean }) {
  /** `vez`: cada pedido que llega monta la ventana de nuevo, también si es el mismo otra vez. */
  const [abierta, setAbierta] = useState<{ pedido: Pedido; vez: number } | null>(null);
  const [detras, setDetras] = useState(0);
  const abierto = useRef<number | null>(null);

  /* Está montada siempre y ya tiene las terminales: de aquí sacan su nombre la campana y Ajustes. */
  useEffect(() => useEscudo.setState({ nombres: Object.fromEntries(panes.map((p) => [p.id, p.name])) }), [panes]);

  useEffect(() => {
    // Que ya esté aquí cuando haga falta.
    EscudoPedido.precargar().catch(() => {});
    const llega = listen<Pedido>("escudo-pedido", (e) => {
      // Un agente se queda parado hasta que firmes: tres notas que suben.
      if (abierto.current !== e.payload.id) sonar("pin");
      abierto.current = e.payload.id;
      setAbierta((v) => ({ pedido: e.payload, vez: (v?.vez ?? 0) + 1 }));
      setDetras(e.payload.detras ?? 0);
      // Y al móvil si no estás. La que abres tú de la lista, no: estás aquí.
      const { id, tarde } = e.payload;
      aguardan.delete(id);
      if (!tarde) escudoAlMovil(e.payload, () => abierto.current === id);
    });
    // La que aguarda detrás de otra también te espera: su ventana puede tardar cinco minutos.
    const aguardan = new Set<number>();
    const espera = listen<{ id: number; panel: number | null; titulo: string }>("escudo-espera", ({ payload: p }) => {
      aguardan.add(p.id);
      escudoAlMovil(p, () => aguardan.has(p.id) || abierto.current === p.id);
    });
    const lista = useEscudo.subscribe((s, antes) => {
      if (s.pendientes !== antes.pendientes) listaAlMovil(s.pendientes);
    });
    const cierra = listen<{ id: number }>("escudo-cerrado", (e) => {
      aguardan.delete(e.payload.id);
      if (abierto.current === e.payload.id) {
        abierto.current = null;
        setAbierta(null);
      }
    });
    const cola = listen<{ n: number }>("escudo-cola", (e) => setDetras(e.payload.n));
    return () => {
      lista();
      void cola.then((f) => f());
      void espera.then((f) => f());
      void llega.then((f) => f());
      void cierra.then((f) => f());
    };
  }, []);

  if (!abierta) return null;
  const { pedido, vez } = abierta;
  return (
    <EscudoPedido
      key={`${pedido.id}-${vez}`}
      pedido={pedido}
      detras={detras}
      stream={stream}
      /* Solo si sigue siendo esta: con otra en la cola, la siguiente puede haber
         salido antes de que conteste Rust, y se cerraría sin haberla visto. */
      sigueAbierta={() => abierto.current === pedido.id}
      cerrar={() => {
        if (abierto.current !== pedido.id) return;
        abierto.current = null;
        setAbierta(null);
      }}
    />
  );
}
