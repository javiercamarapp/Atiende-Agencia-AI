// Sondeo de una lectura «en vivo» (rediseño estilo Skipper, 14-dic-2026): consulta al montar, cada `cadaMs` mientras la pestaña esta
// visible y al volver a ella; la ultima respuesta buena se conserva si una consulta falla (y se marca desactualizada). Sin backend
// (migracion 112 sin aplicar) el estado es «no_disponible» con el motivo del servidor, nunca un cero inventado.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Lectura } from "../../mapas-client.ts";

export type EstadoLectura<T> =
  | { readonly fase: "cargando" }
  | { readonly fase: "no_disponible"; readonly motivo: string | null }
  | { readonly fase: "error"; readonly mensaje: string }
  | { readonly fase: "ok"; readonly datos: T; readonly recibidoAt: number; readonly fallo: boolean };

export function useLecturaViva<T>(leer: (senal: AbortSignal) => Promise<Lectura<T>>, clave: string, cadaMs: number): { readonly estado: EstadoLectura<T>; readonly refrescar: () => void } {
  const [estado, setEstado] = useState<EstadoLectura<T>>({ fase: "cargando" });
  const leerRef = useRef(leer);
  leerRef.current = leer;
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    setEstado({ fase: "cargando" });
  }, [clave]);

  useEffect(() => {
    let vivo = true;
    let control: AbortController | null = null;
    const consultar = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      control?.abort();
      const c = new AbortController();
      control = c;
      leerRef
        .current(c.signal)
        .then((r) => {
          if (!vivo || c.signal.aborted) return;
          setEstado(r.estado === "ok" ? { fase: "ok", datos: r.datos, recibidoAt: Date.now(), fallo: false } : { fase: "no_disponible", motivo: r.motivo });
        })
        .catch((err: unknown) => {
          if (!vivo || c.signal.aborted) return;
          setEstado((prev) => (prev.fase === "ok" ? { ...prev, fallo: true } : { fase: "error", mensaje: err instanceof Error ? err.message : String(err) }));
        });
    };
    consultar();
    const reloj = window.setInterval(consultar, cadaMs);
    const alVolver = () => {
      if (document.visibilityState === "visible") consultar();
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      vivo = false;
      control?.abort();
      window.clearInterval(reloj);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [clave, cadaMs, vuelta]);

  const refrescar = useCallback(() => setVuelta((n) => n + 1), []);
  return { estado, refrescar };
}

/** Segundos desde `desde` (ms epoch), refrescados cada `pasoMs`; null sin dato. */
export function useSegundosDesde(desde: number | null, pasoMs = 5000): number | null {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    if (desde === null) return undefined;
    setAhora(Date.now());
    const reloj = window.setInterval(() => setAhora(Date.now()), pasoMs);
    return () => window.clearInterval(reloj);
  }, [desde, pasoMs]);
  return desde === null ? null : Math.max(0, (ahora - desde) / 1000);
}
