// El micrófono elegido llega a una petición de solo audio; si desaparece,
// se usa el predeterminado y se explica qué pasó. No se abre hardware real.

import assert from "node:assert/strict";
import {
  abrirMicrofono,
  guardarSeleccionMicrofono,
  leerSeleccionMicrofono,
  organizarMicrofonos,
  pareceWebcam,
} from "../src/lib/microfono.ts";

const dispositivo = (deviceId, label) => ({ deviceId, groupId: "grupo", kind: "audioinput", label });
const dispositivos = [
  dispositivo("default", "Default - Micrófono (Insta360 Link 2 Pro)"),
  dispositivo("cam-1", "Micrófono (Insta360 Link 2 Pro)"),
  dispositivo("fifine-2", "Micrófono (fifine SC3)"),
  dispositivo("laptop-3", "Micrófono interno"),
];
const pista = (deviceId) => ({ getSettings: () => ({ deviceId }), stop() {} });
const flujo = (deviceId) => ({ getAudioTracks: () => [pista(deviceId)], getTracks: () => [pista(deviceId)] });
const almacenDePrueba = () => {
  const datos = new Map();
  return {
    getItem: (clave) => datos.get(clave) ?? null,
    setItem: (clave, valor) => datos.set(clave, valor),
    removeItem: (clave) => datos.delete(clave),
  };
};

{
  const almacen = almacenDePrueba();
  guardarSeleccionMicrofono({ id: "fifine-2", nombre: "Micrófono (fifine SC3)" }, almacen);
  assert.deepEqual(leerSeleccionMicrofono(almacen), { id: "fifine-2", nombre: "Micrófono (fifine SC3)" }, "la elección sobrevive al cierre");
  guardarSeleccionMicrofono({ id: "", nombre: "El de Windows" }, almacen);
  assert.deepEqual(leerSeleccionMicrofono(almacen), { id: "", nombre: "El de Windows" }, "Windows vuelve a ser la elección persistida");
}

{
  const falso = falsoMedia(dispositivos);
  const entrada = await abrirMicrofono(falso.api);
  assert.equal(falso.llamadas.length, 1);
  assert.equal("deviceId" in falso.llamadas[0].audio, false, "Windows conserva el dispositivo predeterminado de fábrica");
  assert.equal("video" in falso.llamadas[0], false);
}

function falsoMedia(devices, crear = flujo) {
  const llamadas = [];
  return {
    llamadas,
    api: {
      enumerateDevices: async () => devices,
      getUserMedia: async (constraints) => {
        llamadas.push(constraints);
        return crear(constraints, llamadas.length);
      },
    },
  };
}

{
  const falso = falsoMedia(dispositivos);
  const entrada = await abrirMicrofono(falso.api, { id: "fifine-2", nombre: "Micrófono (fifine SC3)" });
  assert.equal(falso.llamadas.length, 1, "el micrófono elegido se abre una sola vez");
  assert.equal(falso.llamadas[0].audio.deviceId.exact, "fifine-2", "el id elegido llega a getUserMedia");
  assert.equal("video" in falso.llamadas[0], false, "la petición no incluye vídeo");
  assert.equal(entrada.nombre, "Micrófono (fifine SC3)");
  assert.equal(entrada.aviso, "");
}

{
  const falso = falsoMedia(dispositivos.filter((d) => d.deviceId !== "fifine-2"), (constraints, numero) => {
    if (constraints.audio.deviceId?.exact === "fifine-2") {
      throw Object.assign(new Error("unplugged"), { name: "NotFoundError" });
    }
    return flujo("default");
  });
  const entrada = await abrirMicrofono(falso.api, { id: "fifine-2", nombre: "Micrófono (fifine SC3)" });
  assert.equal(falso.llamadas.length, 2, "si el dispositivo desenchufado rechaza la petición, se prueba el predeterminado");
  assert.equal(falso.llamadas[0].audio.deviceId.exact, "fifine-2");
  assert.equal("deviceId" in falso.llamadas[1].audio, false, "el respaldo deja que Windows elija el predeterminado");
  assert.equal(falso.llamadas.every((c) => !("video" in c)), true, "el respaldo tampoco pide vídeo");
  assert.equal(entrada.nombre, "Micrófono (Insta360 Link 2 Pro)");
  assert.equal(entrada.aviso, "El micrófono elegido no está conectado; se usa el de Windows.", "el respaldo se explica en una frase");
}

{
  const falso = falsoMedia(dispositivos, (_constraints, numero) => {
    if (numero === 1) throw Object.assign(new Error("unplugged"), { name: "OverconstrainedError" });
    return flujo("default");
  });
  const entrada = await abrirMicrofono(falso.api, { id: "fifine-2", nombre: "Micrófono (fifine SC3)" });
  assert.equal(falso.llamadas.length, 2, "si se desenchufa justo al abrir, se reintenta con Windows");
  assert.equal(falso.llamadas[0].audio.deviceId.exact, "fifine-2");
  assert.equal("deviceId" in falso.llamadas[1].audio, false);
  assert.equal(falso.llamadas.every((c) => !("video" in c)), true, "ningún intento pide vídeo");
  assert.match(entrada.aviso, /no está conectado/);
}

{
  const lista = organizarMicrofonos(dispositivos);
  assert.equal(lista.porDefecto, "Micrófono (Insta360 Link 2 Pro)");
  assert.deepEqual(lista.disponibles.map((d) => d.nombre), [
    "Micrófono (Insta360 Link 2 Pro)",
    "Micrófono (fifine SC3)",
    "Micrófono interno",
  ]);
  assert.equal(pareceWebcam(lista.porDefecto), true);
  assert.equal(pareceWebcam("Micrófono (fifine SC3)"), false);
}

console.log("OK micrófono elegido, respaldo al predeterminado, aviso y solo audio");
