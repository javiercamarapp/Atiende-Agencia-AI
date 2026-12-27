// Lo que espera a alguien ahora mismo, en una sola lectura para todo el panel: la vive el marco (los números de la barra del teléfono) y la reciben los
// Inicios, que ya no consultan lo mismo por su cuenta. Cada parte falla por separado y sin dato no hay número (nunca un cero).
import type { ColaSalida } from "@atiende/domain-restaurantes/operacion";
import { useLecturaViva, type EstadoLectura } from "../components/envivo/useLecturaViva.ts";
import type { Lectura } from "../mapas-client.ts";
import { fetchBandeja } from "./conversaciones-client.ts";
import { ErrorOperacion, fetchCola } from "./operacion-client.ts";

const SONDEO_COLA_MS = 20_000;
const SONDEO_CONVERSACIONES_MS = 30_000;

export interface ConversacionesEnEspera {
  readonly total: number;
  /** Alguna ya pasó su tiempo de espera (lo dice el servidor con el nivel de escalación). */
  readonly tarde: boolean;
}
export interface EsperaPanel {
  readonly cola: EstadoLectura<ColaSalida>;
  readonly conversaciones: EstadoLectura<ConversacionesEnEspera>;
}
export interface ConexionEspera {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  /** `false` = esa pantalla no usa la cola: no se consulta. */
  readonly conCola?: boolean;
}

const APAGADO = { estado: "no_disponible", motivo: null } as const;

/** Las rutas del panel que aún no existen en el servidor son «no disponible», no un error que reintentar. */
export async function lecturaOperacion<T>(leer: () => Promise<T>): Promise<Lectura<T>> {
  try {
    return { estado: "ok", datos: await leer() };
  } catch (e) {
    if (e instanceof ErrorOperacion && e.esNoDisponible) return { estado: "no_disponible", motivo: e.message };
    throw e;
  }
}

/** Una respuesta sin la forma esperada (servidor anterior) es «no disponible»: esto vive en el marco y no puede tumbar el panel. */
async function leerCola(c: ConexionEspera): Promise<Lectura<ColaSalida>> {
  const l = await lecturaOperacion(() => fetchCola(fetch, c.apiBaseUrl, c.token, c.propertyId));
  return l.estado === "ok" && !Array.isArray(l.datos?.pedidos) ? APAGADO : l;
}

/** `null` = apagado: sin sesión, sin permiso o porque el marco ya la trae. No consulta nada. */
export function useEsperaPanel(conexion: ConexionEspera | null): EsperaPanel {
  const conCola = conexion !== null && conexion.conCola !== false;
  const clave = conexion?.propertyId ?? "apagado";
  const { estado: cola } = useLecturaViva<ColaSalida>(
    async () => (conexion && conCola ? leerCola(conexion) : APAGADO),
    `cola:${conCola ? clave : "apagado"}`,
    SONDEO_COLA_MS,
  );
  const { estado: conversaciones } = useLecturaViva<ConversacionesEnEspera>(
    async () => {
      if (!conexion) return APAGADO;
      const b = await fetchBandeja(fetch, conexion.apiBaseUrl, conexion.token, conexion.propertyId, { estado: "pendiente" });
      return b?.disponible === false || !Array.isArray(b?.items) || typeof b.total !== "number" ? APAGADO : { estado: "ok", datos: { total: b.total, tarde: b.items.some((i) => (i.escalacion?.nivel ?? 0) > 0) } };
    },
    `conversaciones:${clave}`,
    SONDEO_CONVERSACIONES_MS,
  );
  return { cola, conversaciones };
}

export interface NumeroDeBarra {
  readonly n: number;
  readonly urgente: boolean;
}
/** Pedidos por aceptar y conversaciones que esperan a una persona; `null` = sin dato o en cero: sin número. */
export function numerosDeBarra(e: EsperaPanel): { readonly pedidos: NumeroDeBarra | null; readonly conversaciones: NumeroDeBarra | null } {
  const porAceptar = e.cola.fase === "ok" ? e.cola.datos.pedidos.filter((p) => p.estado === "pending") : [];
  const c = e.conversaciones.fase === "ok" ? e.conversaciones.datos : null;
  return {
    pedidos: porAceptar.length > 0 ? { n: porAceptar.length, urgente: porAceptar.some((p) => p.semaforo === "rojo") } : null,
    conversaciones: c && c.total > 0 ? { n: c.total, urgente: c.tarde } : null,
  };
}
