// Procedencia de los clientes, metricas de la ficha y «quien metio el pedido» (migracion 118, 14-dic-2026).
//
// Todo se calcula con datos de la MISMA organizacion: la procedencia sale de `customers.procedencia` (rellenada desde el `import_notas` de
// cada fila, ver la cabecera de 118_clientes_procedencia.sql), las metricas y las marcas de `restaurantes.orders`, nunca de las notas.

/** Formato de cada fuente de procedencia: el mismo CHECK que `customers_procedencia_formato_check` (118). Lista abierta, nunca texto libre. */
export const PROCEDENCIA_RE = /^[a-z][a-z0-9_]{1,47}$/;

export function esProcedenciaValida(valor: string): boolean {
  return PROCEDENCIA_RE.test(valor);
}

/** Segmento del gimnasio: `gym` = la procedencia incluye `gym`; `sin_gym` = no la incluye o no tiene procedencia. */
export type CustomerSegmento = "gym" | "sin_gym";
export const CUSTOMER_SEGMENTOS: readonly CustomerSegmento[] = ["gym", "sin_gym"];

/** Orden de la cartera: `id` (cursor por id, el de siempre) o ranking por monto gastado / numero de pedidos (paginado por desplazamiento). */
export type CustomerOrdenCartera = "id" | "gastado" | "pedidos";
export const CUSTOMER_ORDENES: readonly CustomerOrdenCartera[] = ["id", "gastado", "pedidos"];

/** Estados que cuentan como compra (mismo criterio que `cartera_kpis`, 054): los cancelados y los no recogidos no suman. */
export const ESTADOS_PEDIDO_VIGENTE: readonly string[] = ["pending", "preparando", "en_camino", "entregado", "completado"];

/** Una sucursal (marca) donde el cliente ha pedido, con sus pedidos vigentes. */
export interface MarcaCliente {
  readonly propertyId: string;
  readonly nombre: string | null;
  readonly pedidos: number;
}

/** Cursor del ranking: el desplazamiento codificado (`o:<n>`), para que el llamador pagine igual que con el cursor por id. */
export function cursorDeRanking(desplazamiento: number): string {
  return `o:${desplazamiento}`;
}

/** Desplazamiento de un cursor de ranking; 0 si no es uno valido (un cursor por id no sirve para un ranking). */
export function desplazamientoDeCursor(cursor: string | undefined | null): number {
  const m = cursor ? /^o:(\d{1,6})$/.exec(cursor) : null;
  return m ? Math.min(Number(m[1]), 100_000) : 0;
}

/** Metricas de la ficha del cliente, calculadas de sus pedidos vigentes de esta organizacion. */
export interface CustomerMetricas {
  readonly pedidos: number;
  readonly totalGastado: number;
  /** Promedio por pedido vigente; `null` sin pedidos. */
  readonly ticketPromedio: number | null;
  readonly primeraCompra: string | null;
  readonly ultimaCompra: string | null;
  /** Dias promedio entre compras ((ultima - primera) / (pedidos - 1)); `null` con menos de 2 pedidos. */
  readonly frecuenciaDias: number | null;
  readonly marcas: readonly MarcaCliente[];
  /** `null` = sin procedencia conocida. */
  readonly procedencia: readonly string[] | null;
  /** `false` = la base aun no tiene la migracion 118 (la procedencia no se puede leer). */
  readonly procedenciaDisponible: boolean;
}

export function frecuenciaEnDias(primera: string | null, ultima: string | null, pedidos: number): number | null {
  if (pedidos < 2 || !primera || !ultima) return null;
  const dias = (Date.parse(ultima) - Date.parse(primera)) / 86_400_000;
  if (!Number.isFinite(dias) || dias < 0) return null;
  return Math.round((dias / (pedidos - 1)) * 10) / 10;
}

export function redondearPesos(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Conteo de clientes por fuente de procedencia (facetas del filtro). */
export type ProcedenciasCartera =
  | { readonly disponible: false }
  | { readonly disponible: true; readonly procedencias: readonly { readonly valor: string; readonly clientes: number }[] };

// ---- «Quien metio el pedido» ----

/** Fuentes que acepta `orders.source` (118 agrega rappi y uber; aun no hay un integrador que las escriba). */
export type FuentePedidoOrigen = "web" | "voice" | "whatsapp" | "admin" | "rappi" | "uber";
export type CanalCaptura = "llamada" | "mostrador" | "whatsapp_manual";

export type QuienCapturoPedido = "agente_whatsapp" | "agente_voz" | "staff" | "tienda_web" | "plataforma" | "importacion" | "desconocido";

/** Lo que la base sabe de como entro un pedido. */
export interface DatosOrigenPedido {
  readonly source: string;
  readonly createdAt: string;
  /** `core.staff_user.id` de quien lo capturo (090); `null` si lo metio un agente o la base no tiene la columna. */
  readonly capturadoPor: string | null;
  readonly canalCaptura: CanalCaptura | null;
  /** Actor del primer evento del historial (`staff:<uuid>` | `agente` | `pos` | `sistema`), si lo hay. */
  readonly primerActor: string | null;
  /** El primer evento es de la importacion historica (`motivo = 'importacion_historica'`). */
  readonly importado: boolean;
}

export interface OrigenPedido {
  readonly quien: QuienCapturoPedido;
  readonly fuente: FuentePedidoOrigen | null;
  readonly canalCaptura: CanalCaptura | null;
  /** Nombre de quien lo capturo (solo `quien = staff` y si es un miembro activo); nunca telefono ni correo. */
  readonly capturadoPorNombre: string | null;
  readonly creadoEn: string;
}

const FUENTES: readonly FuentePedidoOrigen[] = ["web", "voice", "whatsapp", "admin", "rappi", "uber"];
const STAFF_ACTOR_RE = /^staff:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Id de staff de quien capturo el pedido: `capturado_por` o, si falta, el actor `staff:<uuid>` del primer evento. */
export function staffQueCapturo(d: DatosOrigenPedido): string | null {
  if (d.capturadoPor) return d.capturadoPor;
  const m = d.primerActor ? STAFF_ACTOR_RE.exec(d.primerActor) : null;
  return m ? m[1]! : null;
}

/**
 * Clasifica quien metio el pedido. Orden: importacion historica > staff (capturado_por, canal de captura manual o primer evento de staff) >
 * la fuente (whatsapp = agente de WhatsApp, voice = agente de voz, web = tienda en linea, rappi/uber = plataforma, admin = staff).
 */
export function clasificarOrigenPedido(d: DatosOrigenPedido): QuienCapturoPedido {
  if (d.importado) return "importacion";
  if (staffQueCapturo(d) || d.canalCaptura !== null) return "staff";
  switch (d.source) {
    case "whatsapp":
      return "agente_whatsapp";
    case "voice":
      return "agente_voz";
    case "web":
      return "tienda_web";
    case "rappi":
    case "uber":
      return "plataforma";
    case "admin":
      return "staff";
    default:
      return "desconocido";
  }
}

export function origenPedido(d: DatosOrigenPedido, nombreStaff: string | null): OrigenPedido {
  const quien = clasificarOrigenPedido(d);
  const fuente = (FUENTES as readonly string[]).includes(d.source) ? (d.source as FuentePedidoOrigen) : null;
  return { quien, fuente, canalCaptura: d.canalCaptura, capturadoPorNombre: quien === "staff" ? nombreStaff : null, creadoEn: d.createdAt };
}
