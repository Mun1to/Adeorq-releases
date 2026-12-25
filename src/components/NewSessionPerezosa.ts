// La ventana de terminal nueva viaja en su propio trozo (14 kB menos de arranque, medido el
// 2026-12-23) y se trae a los cuatro segundos: cuando la abres ya está en memoria y sale en
// el primer fotograma.
import { perezoso } from "../lib/perezoso";

export type { Launch } from "./NewSession";
export const NewSession = perezoso(() => import("./NewSession"));

window.setTimeout(() => void NewSession.precargar().catch(() => {}), 4000);
