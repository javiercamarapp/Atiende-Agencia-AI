// Cliente de mapas, rastreo y buscador global (rediseño estilo Skipper, 14-dic-2026). Contrato: docs/MAPAS-Y-RASTREO.md. Sin la
// migración 112 las lecturas responden 200 `{disponible:false, motivo}`: aquí se vuelve `{estado:"no_disponible"}` y la UI lo dice tal cual.
// Dato ausente = null (nunca se inventa un 0). Montos en centavos. `fetchImpl` inyectado (pruebas en entorno node).
import type { RespuestaBusquedaRemota, ResultadoBusqueda } from "@atiende/ui";
import { apiBaseUrlFromRequestUrl, withAuthRefresh } from "../../lib/authed-fetch.ts";
import { restaurantesAuthContext } from "./dashboard-client.ts";

export class MapasError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export type Lectura<T> = { readonly estado: "ok"; readonly datos: T } | { readonly estado: "no_disponible"; readonly motivo: string | null };

export type FuenteDestino = "cliente_ubicacion" | "direccion_geocodificada" | "zona_centroide";
export interface Coordenada {
  readonly lat: number;
  readonly lng: number;
}

export interface RepartidorEnRuta {
  readonly userId: string;
  readonly nombre: string | null;
  readonly pedidosEnCamino: number;
  readonly ubicacion: (Coordenada & { readonly precisionM: number | null; readonly propertyId: string; readonly recordedAt: string }) | null;
  readonly antiguedadS: number | null;
}

export interface ResumenMapas {
  readonly alcance: "sucursal" | "cuenta";
  readonly sucursales: readonly string[];
  readonly generadoAt: string;
  readonly repartidoresEnRuta: readonly RepartidorEnRuta[];
  readonly pedidosEnCamino: number;
  readonly pedidosPendientes: number;
  readonly pedidosConProblema: number;
  readonly entregadosHoy: number;
  /** Venta del dia: ausente para quien no ve ventas (`staff`). */
  readonly ventaEntregadaHoyCentavos?: number;
  readonly ventaEnCaminoCentavos?: number;
  readonly tiempoPromedioEntregaMin: number | null;
  readonly tiempoPromedioEntregaMuestra: number;
  readonly tiempoPromedioTotalMin: number | null;
  /** Posición calculada por el servidor en una cuenta de demostración: la pantalla lo dice siempre. */
  readonly demostracion?: true;
}

export interface RepartidorVivo {
  readonly userId: string;
  readonly nombre: string | null;
  readonly pedidosAbiertos: number;
  readonly estadoUbicacion: "reciente" | "desactualizada" | "sin_ubicacion";
  readonly ubicacion: (Coordenada & { readonly precisionM: number | null; /** Los manda el teléfono si los sabe. */ readonly rumbo?: number | null; readonly velocidadMps?: number | null; readonly orderId: string | null; readonly recordedAt: string; readonly antiguedadS: number }) | null;
  /** Posición calculada por el servidor en una cuenta de demostración: la pantalla lo dice siempre. */
  readonly demostracion?: true;
}

export type EstadoPedidoVivo = "pending" | "por_aprobar" | "preparando" | "listo_para_recoger" | "en_camino" | "problema";

export interface PedidoVivo {
  readonly id: string;
  readonly numero: number;
  readonly estado: EstadoPedidoVivo | string;
  readonly canal: string;
  readonly cliente: string | null;
  readonly createdAt: string;
  readonly listoAt: string | null;
  readonly salioAt: string | null;
  readonly estimatedDeliveryAt: string | null;
  readonly destino: (Coordenada & { readonly fuente: FuenteDestino }) | null;
  readonly repartidor: RepartidorVivo | null;
  /** Posición calculada por el servidor en una cuenta de demostración: la pantalla lo dice siempre. */
  readonly demostracion?: true;
}

export interface EnVivo {
  readonly propertyId: string;
  readonly generadoAt: string;
  readonly sucursal: Coordenada | null;
  readonly pedidos: readonly PedidoVivo[];
  readonly repartidores: readonly RepartidorVivo[];
  /** Posición calculada por el servidor en una cuenta de demostración: la pantalla lo dice siempre. */
  readonly demostracion?: true;
}

export interface EventoLinea {
  readonly de: string | null;
  readonly a: string;
  readonly actor: "staff" | "agente" | "pos" | "sistema" | string;
  readonly actorNombre: string | null;
  readonly motivo: string | null;
  readonly at: string;
}

export interface LineaDeTiempo {
  readonly orderId: string;
  readonly numero: number;
  readonly propertyId: string;
  readonly estado: string;
  readonly canal: string;
  readonly createdAt: string;
  readonly listoAt: string | null;
  readonly salioAt: string | null;
  readonly deliveredAt: string | null;
  readonly estimatedDeliveryAt: string | null;
  readonly origen: Coordenada | null;
  readonly destino: (Coordenada & { readonly fuente: FuenteDestino }) | null;
  readonly repartidor: { readonly userId: string; readonly nombre: string | null } | null;
  readonly eventos: readonly EventoLinea[];
  /** Posición calculada por el servidor en una cuenta de demostración: la pantalla lo dice siempre. */
  readonly demostracion?: true;
}

export interface CeldaCalorApi extends Coordenada {
  readonly entregas: number;
  readonly aproximadas: number;
}

export interface Calor {
  readonly alcance: "sucursal" | "cuenta";
  readonly desde: string;
  readonly hasta: string;
  readonly precision: number;
  readonly celdas: readonly CeldaCalorApi[];
}

const raiz = (apiBaseUrl: string, propertyId: string) => `${apiBaseUrl}/v1/restaurantes/${encodeURIComponent(propertyId)}`;

async function leer<T>(fetchImpl: typeof fetch, url: string, token: string, signal?: AbortSignal): Promise<Lectura<T>> {
  const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), restaurantesAuthContext(), token, (tk) =>
    fetchImpl(url, { headers: { authorization: `Bearer ${tk}` }, signal }),
  );
  const cuerpo = (await res.json().catch(() => null)) as ({ disponible?: boolean; motivo?: string; message?: string } & Record<string, unknown>) | null;
  if (!res.ok) throw new MapasError(cuerpo?.message ?? `HTTP ${res.status}`, res.status);
  if (!cuerpo) throw new MapasError("respuesta vacia", res.status);
  if (cuerpo.disponible === false) return { estado: "no_disponible", motivo: typeof cuerpo.motivo === "string" ? cuerpo.motivo : null };
  return { estado: "ok", datos: cuerpo as unknown as T };
}

export function fetchResumenMapas(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, alcance: "sucursal" | "cuenta", signal?: AbortSignal, conDemostracion = false) {
  return leer<ResumenMapas>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/admin/mapas/resumen?alcance=${alcance}${conDemostracion ? "&demostracion=1" : ""}`, token, signal);
}

/** 114: carga de cocina. `capacidadP90` null = historial insuficiente: el riel no dibuja el medidor. */
export interface CargaCocina {
  readonly abiertos: number;
  readonly capacidadP90: number | null;
  readonly muestras: number;
  readonly horaLocal: number;
  readonly generadoAt: string;
}

export function fetchCargaCocina(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, signal?: AbortSignal) {
  return leer<CargaCocina>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/admin/mapas/carga-cocina`, token, signal);
}

/** `conDemostracion`: solo la pasa la pantalla que pinta la etiqueta «Recorrido de demostración»; en una cuenta real no cambia nada. */
export function fetchEnVivo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, signal?: AbortSignal, conDemostracion = false) {
  return leer<EnVivo>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/admin/mapas/en-vivo${conDemostracion ? "?demostracion=1" : ""}`, token, signal);
}

export function fetchLineaDeTiempo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orderId: string, signal?: AbortSignal, conDemostracion = false) {
  return leer<LineaDeTiempo>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/admin/mapas/pedidos/${encodeURIComponent(orderId)}/linea-de-tiempo${conDemostracion ? "?demostracion=1" : ""}`, token, signal);
}

export function fetchCalor(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, o: { readonly dias: number; readonly alcance: "sucursal" | "cuenta" }, signal?: AbortSignal) {
  const hasta = new Date();
  const desde = new Date(hasta.getTime() - o.dias * 86_400_000);
  const q = new URLSearchParams({ desde: desde.toISOString(), hasta: hasta.toISOString(), precision: "3", alcance: o.alcance });
  return leer<Calor>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/admin/mapas/calor?${q.toString()}`, token, signal);
}

interface BuscarApi {
  readonly clientes: readonly { readonly id: string; readonly nombre: string | null; readonly telefono: string | null; readonly pedidos: number }[];
  readonly pedidos: readonly { readonly id: string; readonly numero: number; readonly cliente: string | null; readonly estado: string }[];
  readonly productos: readonly { readonly id: string; readonly nombre: string; readonly categoria: string | null; readonly disponible: boolean }[];
}

/** Etiquetas que el buscador muestra en el detalle (ya traducidas por quien llama). */
export interface TextosBusqueda {
  readonly pedidos: (n: number) => string;
  readonly pedido: (numero: number) => string;
  readonly estado: (estado: string) => string;
  readonly agotado: string;
  readonly sinNombre: string;
}

/** Adaptador para `buscarRemoto` del shell: la respuesta del API -> grupos de enlaces. El teléfono llega ya enmascarado del servidor. */
export async function buscarGlobal(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  orgSlug: string,
  q: string,
  textos: TextosBusqueda,
  signal?: AbortSignal,
): Promise<RespuestaBusquedaRemota> {
  const r = await leer<BuscarApi>(fetchImpl, `${raiz(apiBaseUrl, propertyId)}/admin/buscar?q=${encodeURIComponent(q)}`, token, signal);
  if (r.estado === "no_disponible") return { estado: "no_disponible" };
  const base = `/restaurantes/${orgSlug}`;
  const clientes: ResultadoBusqueda[] = r.datos.clientes.map((c) => ({
    id: c.id,
    titulo: c.nombre ?? textos.sinNombre,
    detalle: [c.telefono, textos.pedidos(c.pedidos)].filter(Boolean).join(" · "),
    to: `${base}/clientes/${encodeURIComponent(c.id)}`,
  }));
  const pedidos: ResultadoBusqueda[] = r.datos.pedidos.map((p) => ({
    id: p.id,
    titulo: textos.pedido(p.numero),
    detalle: [p.cliente, textos.estado(p.estado)].filter(Boolean).join(" · "),
    // La linea de tiempo del pedido vive en En vivo (?pedido=): abre su cajon con el recorrido real.
    to: `${base}/en-vivo?pedido=${encodeURIComponent(p.id)}`,
  }));
  const productos: ResultadoBusqueda[] = r.datos.productos.map((p) => ({
    id: p.id,
    titulo: p.nombre,
    detalle: [p.categoria, p.disponible ? null : textos.agotado].filter(Boolean).join(" · ") || undefined,
    to: `${base}/productos`,
  }));
  return { estado: "ok", grupos: { clientes, pedidos, productos } };
}

/** Envio del GPS del repartidor. 201 = registrada; 429 = esperar `Retry-After` (s); 503 = la base aun no tiene la 112. */
export async function enviarUbicacion(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  ping: { readonly lat: number; readonly lng: number; readonly precisionM?: number; readonly rumbo?: number; readonly velocidadMps?: number; readonly recordedAt?: string; readonly orderId?: string | null },
): Promise<{ readonly resultado: "registrada" | "espera" | "no_disponible" | "sin_permiso"; readonly siguienteEnS: number }> {
  const url = `${raiz(apiBaseUrl, propertyId)}/repartidor/ubicacion`;
  const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), restaurantesAuthContext(), token, (tk) =>
    fetchImpl(url, { method: "POST", headers: { authorization: `Bearer ${tk}`, "content-type": "application/json" }, body: JSON.stringify(ping) }),
  );
  if (res.status === 201) {
    const b = (await res.json().catch(() => null)) as { siguienteEnS?: number } | null;
    return { resultado: "registrada", siguienteEnS: Math.max(10, b?.siguienteEnS ?? 10) };
  }
  if (res.status === 429) return { resultado: "espera", siguienteEnS: Math.max(10, Number(res.headers.get("retry-after")) || 10) };
  if (res.status === 503) return { resultado: "no_disponible", siguienteEnS: 300 };
  if (res.status === 403) return { resultado: "sin_permiso", siguienteEnS: 120 };
  throw new MapasError(`HTTP ${res.status}`, res.status);
}
