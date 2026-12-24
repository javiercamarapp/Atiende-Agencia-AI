/* global AudioWorkletProcessor, registerProcessor */
// Captura del microfono para la llamada de prueba del agente de voz: manda cada bloque PCM al hilo principal (src/lib/voz/entorno-navegador.ts).
// Archivo propio (y no un blob:) para que la CSP pueda exigir script-src 'self'.
class Captura extends AudioWorkletProcessor {
  process(entradas) {
    const canal = entradas[0] && entradas[0][0];
    if (canal) this.port.postMessage(canal.slice(0));
    return true;
  }
}

registerProcessor("captura-pcm", Captura);
