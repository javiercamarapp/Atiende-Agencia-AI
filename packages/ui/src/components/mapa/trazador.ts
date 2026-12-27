// Pide un camino por calle al hilo aparte (calles.obrero.ts). Si el navegador no lo permite o el hilo falla, lo calcula aquí mismo;
// si tarda demasiado, devuelve la recta marcada `porCalle: false`. Nunca falla.
import { trazarRuta, trazoRecto, type LngLat, type Trazo } from "./calles.ts";
import type { PeticionTrazo, RespuestaTrazo } from "./calles.obrero.ts";

const TOPE_MS = 25_000;
interface Espera { readonly puntos: readonly LngLat[]; readonly listo: (t: Trazo) => void; readonly reloj: ReturnType<typeof setTimeout> }

let obrero: Worker | null | undefined;
let siguiente = 0;
const esperas = new Map<number, Espera>();
const ceder = () => new Promise<void>((r) => setTimeout(r, 0));

function caer(): void {
  obrero?.terminate();
  obrero = null;
  for (const [n, e] of esperas) {
    clearTimeout(e.reloj);
    esperas.delete(n);
    void trazarRuta(e.puntos, { ceder }).then(e.listo);
  }
}

function hilo(): Worker | null {
  if (obrero !== undefined) return obrero;
  if (typeof Worker === "undefined") return (obrero = null);
  try {
    const w = new Worker(new URL("./calles.obrero.ts", import.meta.url), { type: "module" });
    w.onmessage = (m: MessageEvent<RespuestaTrazo>) => {
      const e = esperas.get(m.data.n);
      if (!e) return;
      clearTimeout(e.reloj);
      esperas.delete(m.data.n);
      e.listo(m.data.trazo);
    };
    w.onerror = caer;
    obrero = w;
  } catch {
    obrero = null;
  }
  return obrero;
}

export function trazar(puntos: readonly LngLat[]): Promise<Trazo> {
  const w = hilo();
  if (!w) return trazarRuta(puntos, { ceder });
  return new Promise((listo) => {
    const n = ++siguiente;
    const reloj = setTimeout(() => {
      esperas.delete(n);
      listo(trazoRecto(puntos));
    }, TOPE_MS);
    esperas.set(n, { puntos, listo, reloj });
    w.postMessage({ n, puntos } satisfies PeticionTrazo);
  });
}

/** Aviso de que vienen varios recorridos: la red de calles de todos se arma una sola vez. Sin hilo aparte no se adelanta nada. */
export function anticipar(puntos: readonly LngLat[]): void {
  hilo()?.postMessage({ n: 0, puntos, zona: true } satisfies PeticionTrazo);
}
