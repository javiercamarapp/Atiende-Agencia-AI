// Las calles se arman y se recorren en un hilo aparte: con treinta repartidores en la calle, el mapa no se detiene mientras se
// busca el camino de cada uno. Se sirve del mismo origen (CSP worker-src 'self'). Quien lo llama es trazador.ts.
import { prepararZona, trazarRuta, type LngLat, type Trazo } from "./calles.ts";

export interface PeticionTrazo { readonly n: number; readonly puntos: readonly LngLat[]; /** Solo armar la red de la zona, sin respuesta. */ readonly zona?: boolean }
export interface RespuestaTrazo { readonly n: number; readonly trazo: Trazo }

const hilo = self as unknown as { onmessage: ((e: MessageEvent<PeticionTrazo>) => void) | null; postMessage: (r: RespuestaTrazo) => void };
hilo.onmessage = (e) => {
  const { n, puntos, zona } = e.data;
  if (zona) return prepararZona(puntos);
  void trazarRuta(puntos).then((trazo) => hilo.postMessage({ n, trazo }));
};
