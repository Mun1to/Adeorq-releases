const CLAVE = "adeorq-microfono";
const PREDETERMINADO: SeleccionMicrofono = Object.freeze({ id: "", nombre: "El de Windows" });

export interface SeleccionMicrofono {
  id: string;
  nombre: string;
}

export interface MicrofonoDisponible extends SeleccionMicrofono {}

export interface ListaMicrofonos {
  porDefecto: string;
  porDefectoId: string;
  disponibles: MicrofonoDisponible[];
}

interface DispositivoEntrada {
  deviceId: string;
  kind: string;
  label: string;
  predeterminado?: boolean;
}

interface AlmacenSeleccion {
  getItem: (clave: string) => string | null;
  setItem: (clave: string, valor: string) => void;
  removeItem: (clave: string) => void;
}

const sinPrefijo = (nombre: string) => nombre.replace(/^(?:default|predeterminado)\s*[-:–]?\s*/i, "").trim();
const nombreDe = (dispositivo: DispositivoEntrada, indice: number) => sinPrefijo(dispositivo.label || `Micrófono ${indice + 1}`);

export function leerSeleccionMicrofono(almacen: AlmacenSeleccion = globalThis.localStorage): SeleccionMicrofono {
  try {
    const valor = JSON.parse(almacen.getItem(CLAVE) || "null");
    if (typeof valor?.id === "string" && typeof valor?.nombre === "string") {
      return { id: valor.id, nombre: valor.nombre };
    }
  } catch {
    // Un valor antiguo o dañado equivale a volver al micrófono de Windows.
  }
  return { ...PREDETERMINADO };
}

export function guardarSeleccionMicrofono(seleccion: SeleccionMicrofono, almacen: AlmacenSeleccion = globalThis.localStorage): void {
  try {
    if (!seleccion?.id) almacen.removeItem(CLAVE);
    else almacen.setItem(CLAVE, JSON.stringify({ id: seleccion.id, nombre: seleccion.nombre || "Micrófono" }));
  } catch {
    // Sin almacenamiento disponible, el siguiente dictado usa el predeterminado.
  }
}

export function organizarMicrofonos(dispositivos: readonly DispositivoEntrada[]): ListaMicrofonos {
  const entradas = dispositivos.filter((d) => d.kind === "audioinput" && d.deviceId);
  const porDefecto = entradas.find((d) => d.predeterminado || d.deviceId === "default");
  const nombrePredeterminado = porDefecto ? nombreDe(porDefecto, 0) : "El de Windows";
  const otros = entradas.filter((d) => d.deviceId !== "default");
  const idPredeterminado = porDefecto?.deviceId === "default"
    ? otros.find((d, i) => nombreDe(d, i) === nombrePredeterminado)?.deviceId || ""
    : porDefecto?.deviceId || "";
  return {
    porDefecto: nombrePredeterminado,
    porDefectoId: idPredeterminado,
    disponibles: otros.map((d, i) => ({ id: d.deviceId, nombre: nombreDe(d, i) })),
  };
}

export async function listarMicrofonos(mediaDevices: Pick<MediaDevices, "enumerateDevices">): Promise<ListaMicrofonos> {
  try {
    return organizarMicrofonos(await mediaDevices.enumerateDevices());
  } catch {
    return organizarMicrofonos([]);
  }
}

export async function abrirMicrofono(
  mediaDevices: Pick<MediaDevices, "enumerateDevices" | "getUserMedia">,
  seleccion: SeleccionMicrofono = PREDETERMINADO,
): Promise<{ stream: MediaStream; nombre: string; aviso: string }> {
  const lista = await listarMicrofonos(mediaDevices);
  const audio: MediaTrackConstraints = { channelCount: 1, echoCancellation: true, noiseSuppression: true };
  const abrirPredeterminado = async (aviso = "") => ({
    stream: await mediaDevices.getUserMedia({ audio }),
    nombre: lista.porDefecto,
    aviso,
  });

  if (!seleccion?.id) return abrirPredeterminado();

  try {
    const stream = await mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: seleccion.id } } });
    const idReal = stream.getAudioTracks()[0]?.getSettings?.().deviceId;
    const nombreReal = lista.disponibles.find((d) => d.id === idReal)?.nombre;
    return { stream, nombre: nombreReal || seleccion.nombre || "Micrófono", aviso: "" };
  } catch (error) {
    const nombre = error && typeof error === "object" ? (error as { name?: string }).name : "";
    if (nombre !== "NotFoundError" && nombre !== "OverconstrainedError") throw error;
    return abrirPredeterminado("El micrófono elegido no está conectado; se usa el de Windows.");
  }
}

export function pareceWebcam(nombre: string): boolean {
  return /webcam|camera|c[aá]mara|insta360|\bbrio\b|\bc920\b|\bc922\b|\bc930\b|streamcam|integrated camera|usb video|\blink\s*\d/i.test(nombre);
}
