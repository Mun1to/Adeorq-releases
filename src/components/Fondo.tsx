import { useEffect, useRef, useState } from "react";
import { estiloLiso, FONDO_EVENTO } from "../lib/aspecto";
import { comoFuente, esVideo } from "../lib/fondo";
import { estiloDe, type Encuadre } from "../lib/encuadre";
import { useFondoLigero } from "../lib/fondoLigero";
import { modoRendimiento } from "../lib/rendimiento";
import { TEMA_TERM_EVENTO } from "../lib/temasTerm";
import { useFuenteDeVideo, VIDEO_SOLO_POR_BLOB } from "../lib/videoEnLinux";

// La capa del fondo. Va debajo de todo y no recibe un solo clic.
//
// Dos cosas que no son decorativas y por eso están aquí y no en el CSS:
//
//   - `pointer-events: none` en la capa entera: un vídeo de fondo que se pueda
//     pausar sin querer, o una imagen que se pueda arrastrar, sería un fondo
//     que participa en el trabajo. Este solo mira.
//   - El velo va ENCIMA del vídeo, no como opacidad del vídeo. Bajarle la
//     opacidad a un vídeo lo deja translúcido sobre el color de la app y las
//     zonas oscuras se vuelven grises; un velo del color del fondo lo apaga sin
//     desteñirlo, que es lo que hace legible el texto de las terminales.

interface Props {
  /** Ruta del archivo en la carpeta de Adeorq, o "" si no hay fondo. */
  path: string;
  /** Cambia al poner otro: obliga al navegador a no reutilizar el cacheado. */
  sello: number;
  /** 0-100. Cuánto se ve el fondo; el resto es velo. */
  opacidad: number;
  /** 0-30 px. Desenfoque, para que un fondo con detalle no compita con el texto. */
  desenfoque: number;
  /** Qué trozo de la foto se ve y a qué tamaño. Lo elige él en Ajustes. */
  encuadre: Encuadre;
}

export default function Fondo({ path, sello, opacidad, desenfoque, encuadre }: Props) {
  const video = useRef<HTMLVideoElement | null>(null);

  /* Lo más caro de toda la app es este vídeo, y por mucho.
   *
   * Medido el 2026-08-18 en esta máquina, con doce paneles de cristal
   * (`backdrop-filter: blur(22px)`) delante: sobre un color plano cuestan
   * 3,6% de un núcleo, y sobre un vídeo 41,3%. No es reproducirlo, es que cada
   * fotograma suyo invalida el desenfoque de TODO lo que tiene encima, y
   * Adeorq apila treinta superficies de esas. Once veces más caro. El
   * desenfoque del propio vídeo casi no añade (41,7%), o sea que el culpable
   * es el movimiento, no la nitidez.
   *
   * PAUSARLO lo devuelve a 1,8%, y un vídeo pausado se ve exactamente igual
   * que la foto que sería. Así que se pausa en los dos casos donde nadie está
   * disfrutándolo:
   *
   *   · con la ventana escondida o minimizada, donde no lo mira nadie;
   *   · en modo rendimiento, que es el interruptor que ya apaga «lo que
   *     respira» y que en automático se enciende solo a partir de la cuarta
   *     terminal, o sea justo cuando esos 33 puntos hacen falta para otra cosa;
   *   · en un estilo liso (Terminal, Consola, Liso), que esconde la capa entera
   *     (`42-aspectos.css`): ahí el vídeo andaba sin que nadie lo viera.
   *
   * Con la ventana delante y sin ahorro, se mueve: eso es una decisión suya. Y
   * para que moverse no trabe la app, lo que se enseña no es su archivo sino una
   * copia de 1080 a 30 imágenes (`lib/fondoLigero.ts`, 2026-12-22). */
  const ruta = useFondoLigero(path, sello);
  const src = ruta ? comoFuente(ruta, sello) : "";
  /* Lo que se está viendo. Cuando la copia acaba con el original en pantalla se
     monta escondida, se pone por donde va el otro y solo entonces lo releva: de
     cambiarle la dirección a uno, el fondo se iría a negro y volvería a empezar.
     En lo demás (otro fondo, o el primero) no hay nada que relevar, y en Linux el
     vídeo va por un `blob:` que hay que bajar antes: allí se cambia sin más. */
  const [vista, setVista] = useState({ path, sello, src });
  const releva = !VIDEO_SOLO_POR_BLOB && vista.path === path && vista.sello === sello && vista.src !== "" && src !== "" && vista.src !== src;
  if (!releva && vista.src !== src) setVista({ path, sello, src });
  const deVideo = useFuenteDeVideo(ruta && esVideo(ruta) ? src : "");
  useEffect(() => {
    const decidir = () => {
      const v = video.current;
      if (!v) return;
      const sobra = document.visibilityState === "hidden" || modoRendimiento() || estiloLiso();
      if (sobra) v.pause();
      else void v.play().catch(() => {});
    };
    decidir();
    document.addEventListener("visibilitychange", decidir);
    window.addEventListener(TEMA_TERM_EVENTO, decidir);
    // Cambiar de estilo en Ajustes avisa con este.
    window.addEventListener(FONDO_EVENTO, decidir);
    return () => {
      document.removeEventListener("visibilitychange", decidir);
      window.removeEventListener(TEMA_TERM_EVENTO, decidir);
      window.removeEventListener(FONDO_EVENTO, decidir);
    };
    // `deVideo` entra porque en Linux llega después (`lib/videoEnLinux.ts`), y un `play()`
    // sin fuente no se recuerda al cargarla.
  }, [path, sello, deVideo, vista.src]);

  if (!ruta) return null;
  // El encaje, la posición y la escala salen de la MISMA función que usa la
  // miniatura del editor. Es lo único que garantiza que la vista previa no
  // mienta: si se escribieran dos veces, se separarían a la primera.
  const style = {
    ...estiloDe(encuadre, desenfoque),
    filter: desenfoque ? `blur(${desenfoque}px)` : undefined,
  };
  return (
    <div className="fondo" aria-hidden="true">
      {esVideo(path) ? (
        (releva ? [vista.src, src] : [src]).map((s) => {
          const espera = releva && s === src;
          return (
            <video
              ref={espera ? undefined : video}
              key={s}
              className="fondo-medio"
              src={s === src ? deVideo : s}
              autoPlay
              loop
              muted
              playsInline
              style={espera ? { ...style, position: "absolute", inset: 0, opacity: 0 } : style}
              onLoadedMetadata={(e) => {
                if (espera) e.currentTarget.currentTime = video.current?.currentTime ?? 0;
              }}
              onCanPlay={() => {
                if (espera) setVista({ path, sello, src });
              }}
            />
          );
        })
      ) : (
        <img key={src} className="fondo-medio" src={src} alt="" style={style} />
      )}
      <div className="fondo-velo" style={{ opacity: 1 - opacidad / 100 }} />
    </div>
  );
}
