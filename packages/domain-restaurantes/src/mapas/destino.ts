// Destino geocodificado del pedido (migracion 112). Se calcula al crear el pedido con lo que YA hay, en este orden de precision:
//   1. cliente_ubicacion        pin que mando el cliente (ubicacionEntrega «pin», o la ubicacion compartida por WhatsApp que pone el servidor)
//   2. direccion_geocodificada  coordenadas de un link de Maps: el del pedido o el guardado en el domicilio del cliente (customer_addresses.maps_url)
//   3. zona_centroide           centro de la colonia en known_zone (APROXIMADO; solo si la zona tiene coordenadas)
// Sin ninguno: null. Nunca se inventa un punto ni se geocodifica una direccion escrita contra un servicio externo. Solo pedidos a domicilio.
import type { CanalPedido, CreateOrderInput, KnownZone, Order } from "../types.ts";
import type { RestaurantesRepository } from "../repository.ts";
import { matchKnownZone } from "../reglas-pedido.ts";
import { isValidCoordinate, parseMapsLink } from "../whatsapp/location.ts";
import type { UbicacionEntrega } from "../whatsapp/location.ts";
import type { Destino } from "./tipos.ts";

export interface EntradaDestino {
  readonly canal?: CanalPedido | null;
  readonly ubicacionEntrega?: UbicacionEntrega;
  readonly ubicacion?: { readonly lat: number; readonly lng: number };
  readonly mapsUrl?: string;
  /** Link de Maps del domicilio guardado del cliente (ya leido de la base). */
  readonly mapsUrlGuardado?: string | null;
  readonly colonia?: string;
  readonly customerAddress?: string;
  readonly zonas?: readonly KnownZone[];
}

function punto(lat: number, lng: number, fuente: Destino["fuente"]): Destino | null {
  return isValidCoordinate(lat, lng) ? { lat, lng, fuente } : null;
}

function desdeLink(url: string | null | undefined): Destino | null {
  if (!url) return null;
  const u = parseMapsLink(url);
  return u && u.fuente !== "link_corto" ? punto(u.lat, u.lng, "direccion_geocodificada") : null;
}

/** Lo que se puede resolver sin leer la base (pin o link del propio pedido). */
export function destinoSinConsultas(e: EntradaDestino): Destino | null {
  if ((e.canal ?? "domicilio") !== "domicilio") return null;
  const ue = e.ubicacionEntrega;
  if (ue && ue.fuente === "pin") {
    const p = punto(ue.lat, ue.lng, "cliente_ubicacion");
    if (p) return p;
  }
  if (e.ubicacion) {
    const p = punto(e.ubicacion.lat, e.ubicacion.lng, "cliente_ubicacion");
    if (p) return p;
  }
  if (ue && ue.fuente === "link") {
    const p = punto(ue.lat, ue.lng, "direccion_geocodificada");
    if (p) return p;
  }
  return desdeLink(e.mapsUrl);
}

/** Resolucion completa (pura): pin > link del pedido > link guardado > centro de la colonia > null. */
export function resolverDestino(e: EntradaDestino): Destino | null {
  if ((e.canal ?? "domicilio") !== "domicilio") return null;
  const directo = destinoSinConsultas(e);
  if (directo) return directo;
  const guardado = desdeLink(e.mapsUrlGuardado);
  if (guardado) return guardado;
  const texto = e.colonia?.trim() || e.customerAddress?.trim();
  if (!texto || !e.zonas || e.zonas.length === 0) return null;
  const zona = matchKnownZone(e.zonas, texto);
  if (!zona || zona.lat === null || zona.lng === null) return null;
  return punto(zona.lat, zona.lng, "zona_centroide");
}

/**
 * Calcula y guarda el destino del pedido recien creado. Best-effort con SAVEPOINT: nunca revierte ni retrasa con un error un pedido ya creado.
 * Base sin la 112 (o repositorio sin el metodo): no hace nada. Solo lee la base (link guardado, zonas) si el pedido no trae pin ni link.
 */
export async function fijarDestinoDelPedido(
  repo: RestaurantesRepository,
  order: Pick<Order, "id" | "organizationId" | "customerId">,
  input: Pick<CreateOrderInput, "canal" | "ubicacionEntrega" | "ubicacion" | "mapsUrl" | "colonia" | "customerAddress">,
): Promise<Destino | null> {
  if (!repo.fijarDestinoPedido) return null;
  if ((input.canal ?? "domicilio") !== "domicilio") return null;
  try {
    return await repo.runWithRowSavepoint(async () => {
      let destino = destinoSinConsultas(input);
      if (!destino) {
        const mapsUrlGuardado = order.customerId && repo.mapsUrlDomicilioGuardado
          ? await repo.mapsUrlDomicilioGuardado(order.organizationId, order.customerId, input.customerAddress?.trim() || null)
          : null;
        const zonas = desdeLink(mapsUrlGuardado) ? [] : await repo.listKnownZones(order.organizationId);
        destino = resolverDestino({ ...input, mapsUrlGuardado, zonas });
      }
      if (!destino || !repo.fijarDestinoPedido) return null;
      const r = await repo.fijarDestinoPedido(order.organizationId, order.id, destino);
      return r === "fijado" ? destino : null;
    });
  } catch (err) {
    // Sin PII: solo la clase del error y el id del pedido.
    console.error("mapas: no se pudo fijar el destino del pedido", { orderId: order.id, code: (err as { code?: string } | null)?.code ?? "desconocido" });
    return null;
  }
}
