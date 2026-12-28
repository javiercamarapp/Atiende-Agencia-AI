// Sondeo de una lectura «en vivo» (rediseño estilo Skipper, 14-dic-2026): consulta al montar, `cadaMs` despues de cada respuesta mientras
// la pestaña esta visible y al volver a ella (oculta no consulta). Nunca hay dos consultas a la vez ni se cancela la que va en curso: con la red lenta,
// cancelarla en cada ciclo dejaba la pantalla sin ninguna respuesta. Ante fallos seguidos la espera se duplica hasta ESPERA_MAX_MS. La ultima respuesta buena se conserva si una consulta falla (y se marca desactualizada). Sin backend
// (migracion 112 sin aplicar) el estado es «no_disponible» con el motivo del servidor, nunca un cero inventado.
import { useCallback, useEffect, useRef, useState } from "react";
import { traductorActivo } from "@atiende/ui";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import type { Lectura } from "../../mapas-client.ts";

export type EstadoLectura<T> =
  | { readonly fase: "cargando" }
  | { readonly fase: "no_disponible"; readonly motivo: string | null }
  | { readonly fase: "error"; readonly mensaje: string }
  | { readonly fase: "ok"; readonly datos: T; readonly recibidoAt: number; readonly fallo: boolean };

/** Tope de la espera entre consultas cuando el servidor falla una y otra vez. */
export const ESPERA_MAX_MS = 120_000;
/** Una consulta que no contesta en este tiempo cuenta como fallo: sin tope, una conexion colgada detendria el sondeo para siempre. */
export const TOPE_CONSULTA_MS = 30_000;

/** Espera hasta la siguiente consulta: la cadencia normal, duplicada por cada fallo seguido. */
export function esperaTrasFallos(cadaMs: number, fallos: number): number {
  return fallos <= 0 ? cadaMs : Math.max(cadaMs, Math.min(cadaMs * 2 ** Math.min(fallos, 10), ESPERA_MAX_MS));
}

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
    let enCurso: AbortController | null = null;
    let reloj: number | undefined;
    let fallos = 0;
    const oculta = () => typeof document !== "undefined" && document.visibilityState === "hidden";

    const programar = () => {
      window.clearTimeout(reloj);
      if (vivo && !oculta()) reloj = window.setTimeout(consultar, esperaTrasFallos(cadaMs, fallos));
    };
    function consultar(): void {
      if (!vivo || enCurso || oculta()) return;
      window.clearTimeout(reloj);
      const c = new AbortController();
      enCurso = c;
      let tope: number | undefined;
      const vencida = new Promise<never>((_resolve, reject) => {
        tope = window.setTimeout(() => {
          c.abort();
          reject(new Error(traductorActivo(restaurantesEnVivo)("restaurantes.enVivo.consultaLenta")));
        }, TOPE_CONSULTA_MS);
      });
      Promise.race([leerRef.current(c.signal), vencida])
        .then((r) => {
          if (!vivo) return;
          fallos = 0;
          setEstado(r.estado === "ok" ? { fase: "ok", datos: r.datos, recibidoAt: Date.now(), fallo: false } : { fase: "no_disponible", motivo: r.motivo });
        })
        .catch((err: unknown) => {
          if (!vivo) return;
          fallos += 1;
          setEstado((prev) => (prev.fase === "ok" ? { ...prev, fallo: true } : { fase: "error", mensaje: err instanceof Error ? err.message : String(err) }));
        })
        .finally(() => {
          // La respuesta puede llegar con la pantalla ya cerrada: ahí solo se suelta el tope, sin programar otra lectura.
          clearTimeout(tope);
          enCurso = null;
          if (vivo) programar();
        });
    }
    consultar();
    const alCambiarVisibilidad = () => {
      if (oculta()) window.clearTimeout(reloj);
      else consultar();
    };
    document.addEventListener("visibilitychange", alCambiarVisibilidad);
    return () => {
      vivo = false;
      enCurso?.abort();
      window.clearTimeout(reloj);
      document.removeEventListener("visibilitychange", alCambiarVisibilidad);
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
