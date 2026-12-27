// Lo último que esta persona abrió (pedidos y clientes), para el buscador. En el navegador se guarda SOLO el identificador, en `sessionStorage` y por
// sucursal: el nombre se vuelve a pedir al servidor con sus permisos de ahora. Se borra al salir.
import type { ResultadoBusqueda } from "@atiende/ui";
import { fetchCustomerDetail } from "./customers-client.ts";
import { etiquetaFolio, fetchOrder, ORDER_STATUS_LABELS } from "./orders-client.ts";

const PREFIJO = "atiende.recientes:";
export const MAX_RECIENTES = 5;
const TIPOS = ["pedido", "cliente"] as const;
export interface Reciente {
  readonly tipo: (typeof TIPOS)[number];
  readonly id: string;
}
/** Un enlace puede traer cualquier texto en la dirección: lo que no tenga forma de identificador ni se guarda ni se pide al servidor. */
const ID_RE = /^[\w-]{1,64}$/;
const claveDe = (orgSlug: string, propertyId: string): string => `${PREFIJO}${orgSlug}:${propertyId}`;

/** Qué se está viendo según la dirección; `null` = nada que recordar. */
export function recienteDeRuta(orgSlug: string, pathname: string, search: string): Reciente | null {
  const pedido = new URLSearchParams(search).get("pedido");
  if (pedido) return ID_RE.test(pedido) ? { tipo: "pedido", id: pedido } : null;
  const cliente = pathname.startsWith(`/restaurantes/${orgSlug}/clientes/`) ? (pathname.split("/")[4] ?? "") : "";
  return ID_RE.test(cliente) ? { tipo: "cliente", id: cliente } : null;
}

export function leerRecientes(storage: Storage, orgSlug: string, propertyId: string): readonly Reciente[] {
  try {
    const v: unknown = JSON.parse(storage.getItem(claveDe(orgSlug, propertyId)) ?? "[]");
    return Array.isArray(v) ? v.filter((r): r is Reciente => TIPOS.includes(r?.tipo) && typeof r?.id === "string" && ID_RE.test(r.id)).slice(0, MAX_RECIENTES) : [];
  } catch {
    return [];
  }
}

export function recordarReciente(storage: Storage, orgSlug: string, propertyId: string, r: Reciente): void {
  try {
    const previos = leerRecientes(storage, orgSlug, propertyId).filter((x) => x.tipo !== r.tipo || x.id !== r.id);
    storage.setItem(claveDe(orgSlug, propertyId), JSON.stringify([{ tipo: r.tipo, id: r.id }, ...previos].slice(0, MAX_RECIENTES)));
  } catch {
    // Sin almacenamiento solo se pierde el atajo.
  }
}

export function olvidarRecientes(storage: Storage): void {
  try {
    for (const k of Object.keys(storage)) if (k.startsWith(PREFIJO)) storage.removeItem(k);
  } catch {
    // Nada que olvidar.
  }
}

/** Con su nombre, en el orden en que se abrieron. Uno que ya no existe o que esta persona ya no puede ver simplemente no sale. */
export async function nombrarRecientes(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, orgSlug: string, lista: readonly Reciente[], sinNombre: string): Promise<readonly ResultadoBusqueda[]> {
  const base = `/restaurantes/${orgSlug}`;
  const leidos = await Promise.allSettled(
    lista.map(async (r): Promise<ResultadoBusqueda> => {
      if (r.tipo === "cliente") {
        const c = await fetchCustomerDetail(fetchImpl, apiBaseUrl, token, propertyId, encodeURIComponent(r.id));
        if (c.isNew) throw new Error("ya no existe");
        return { id: `cliente:${r.id}`, titulo: c.name ?? sinNombre, to: `${base}/clientes/${encodeURIComponent(r.id)}` };
      }
      const o = await fetchOrder(fetchImpl, apiBaseUrl, token, propertyId, r.id);
      return { id: `pedido:${r.id}`, titulo: `${etiquetaFolio(o)} · ${o.customerName}`, detalle: ORDER_STATUS_LABELS[o.status], to: `${base}/pedidos?pedido=${encodeURIComponent(r.id)}` };
    }),
  );
  return leidos.flatMap((x) => (x.status === "fulfilled" ? [x.value] : []));
}
