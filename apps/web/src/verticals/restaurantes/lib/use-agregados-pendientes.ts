// Sondeo ligero de los agregados por validar para el banner persistente del panel (cualquier pantalla): consulta cada 15 s, se pausa con la pestana oculta y reintenta con
// backoff (use-sondeo-pedidos). Solo cuenta lo pendiente; el detalle lo pinta la pantalla de Agregados. Sin permiso o con la base sin migrar devuelve 0 sin ruido.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchAgregados } from "./agregados-client.ts";
import { useSondeoPedidos } from "./use-sondeo-pedidos.ts";

export const SONDEO_AGREGADOS_MS = 15_000;

export interface PendientesAgregados {
  readonly pendientes: number;
  /** Segundos que lleva esperando el más antiguo (según el servidor, en la última consulta); `null` = ninguno o no se sabe. */
  readonly esperaMasAntigua: number | null;
  /** `true` si la ultima consulta fallo (se conserva el ultimo conteo bueno). */
  readonly error: boolean;
  readonly refrescar: () => void;
  /** Todavía no hay respuesta y la vez pasada sí había pendientes: el banner guarda su lugar para que la pantalla no salte. */
  readonly guardarLugar: boolean;
}

const claveUltimo = (orgSlug: string, propertyId: string) => `atiende-agregados-habia:${orgSlug}:${propertyId}`;

function habiaPendientes(clave: string): boolean {
  try {
    return window.sessionStorage.getItem(clave) === "1";
  } catch {
    return false;
  }
}

function recordarPendientes(clave: string, hay: boolean): void {
  try {
    if (hay) window.sessionStorage.setItem(clave, "1");
    else window.sessionStorage.removeItem(clave);
  } catch {
    // Sin almacenamiento solo se pierde el lugar reservado.
  }
}

export function useAgregadosPendientes(opciones: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string; readonly orgSlug: string; readonly activo: boolean }): PendientesAgregados {
  const { apiBaseUrl, token, propertyId, orgSlug, activo } = opciones;
  const [pendientes, setPendientes] = useState(0);
  const [esperaMasAntigua, setEsperaMasAntigua] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const clave = claveUltimo(orgSlug, propertyId);
  const [esperando, setEsperando] = useState(() => habiaPendientes(clave));
  const fetchImpl = useMemo<typeof fetch>(() => (input, init) => globalThis.fetch(input, init), []);
  const vivo = useRef(true);
  const consulta = useCallback(async () => {
    try {
      const r = await fetchAgregados(fetchImpl, apiBaseUrl, token, propertyId, "pendientes");
      if (!vivo.current) return;
      const n = r.disponible ? r.pendientes : 0;
      setPendientes(n);
      const esperas = (r.agregados ?? []).filter((a) => a.estado === "pendiente").map((a) => a.sla.segundosEspera);
      setEsperaMasAntigua(n > 0 && esperas.length > 0 ? Math.max(...esperas) : null);
      setError(false);
      setEsperando(false);
      recordarPendientes(clave, n > 0);
    } catch (e) {
      if (vivo.current) {
        setError(true);
        setEsperando(false);
      }
      throw e;
    }
  }, [apiBaseUrl, clave, fetchImpl, propertyId, token]);
  useEffect(() => {
    vivo.current = true;
    // Primera consulta inmediata (el sondeo solo programa la siguiente).
    if (activo) void consulta().catch(() => undefined);
    return () => {
      vivo.current = false;
    };
  }, [activo, consulta]);
  const sondeo = useSondeoPedidos({ clave: `agregados:${orgSlug}:${propertyId}`, activo, consulta, baseMs: SONDEO_AGREGADOS_MS });
  return { pendientes, esperaMasAntigua, error, refrescar: sondeo.refrescar, guardarLugar: esperando && pendientes === 0 };
}
