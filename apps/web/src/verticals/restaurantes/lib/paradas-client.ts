// Paradas del repartidor con su punto en el mapa (GET repartidor/paradas) y el orden sugerido por cercania. El orden es una sugerencia en linea recta: no
// sabe de calles, trafico ni prisa, y asi se dice. Una parada sin punto en el mapa se queda al final, en el orden en que venia.
import { apiBaseUrlFromRequestUrl, withAuthRefresh } from "../../../lib/authed-fetch.ts";
import { restaurantesAuthContext } from "../dashboard-client.ts";
import type { Coordenada, FuenteDestino } from "../mapas-client.ts";

export interface Parada {
  readonly orderId: string;
  readonly destino: (Coordenada & { readonly fuente: FuenteDestino }) | null;
  readonly sucursal: Coordenada | null;
}

/** Es un extra de la pantalla: sin red, sin la migracion o si tarda, la lista de entregas sigue igual. null = no se supo (se conserva lo que
 *  ya se veia); vacio = el servidor dijo que no hay. */
export async function fetchParadas(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, topeMs = 4_000): Promise<readonly Parada[] | null> {
  const url = `${apiBaseUrl}/v1/restaurantes/${encodeURIComponent(propertyId)}/repartidor/paradas`;
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const tope = new Promise<null>((r) => {
    reloj = setTimeout(() => r(null), topeMs);
  });
  const lectura = (async () => {
    const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), restaurantesAuthContext(), token, (tk) => fetchImpl(url, { headers: { authorization: `Bearer ${tk}` } }));
    if (!res.ok) return null;
    const b = (await res.json()) as { paradas?: unknown };
    return Array.isArray(b.paradas) ? (b.paradas as Parada[]) : null;
  })().catch(() => null);
  return Promise.race([lectura, tope]).finally(() => clearTimeout(reloj));
}

export function metrosEnRecta(a: Coordenada, b: Coordenada): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(h));
}

/** La mas cercana al punto de partida, luego la mas cercana a esa, y asi. Empate: el orden en que venian. */
export function ordenarPorCercania(ids: readonly string[], paradas: readonly Parada[], origen: Coordenada | null): { readonly ids: readonly string[]; readonly sugerido: boolean } {
  const punto = new Map(paradas.flatMap((p) => (p.destino ? [[p.orderId, p.destino] as const] : [])));
  let desde = origen ?? paradas.find((p) => p.sucursal)?.sucursal ?? null;
  const faltan = ids.filter((id) => punto.has(id));
  if (!desde || faltan.length < 2) return { ids, sugerido: false };
  const orden: string[] = [];
  while (faltan.length > 0) {
    let mejor = 0;
    for (let i = 1; i < faltan.length; i++) if (metrosEnRecta(desde, punto.get(faltan[i]!)!) < metrosEnRecta(desde, punto.get(faltan[mejor]!)!)) mejor = i;
    const [id] = faltan.splice(mejor, 1);
    orden.push(id!);
    desde = punto.get(id!)!;
  }
  return { ids: [...orden, ...ids.filter((id) => !punto.has(id))], sugerido: true };
}
