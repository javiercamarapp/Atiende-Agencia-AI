// Reparto en vivo (puro, con prueba): qué lleva cada repartidor y en qué orden, por dónde va y a qué hora llega. La llegada solo es una estimación
// cuando hay distancia real por calle, un destino exacto y velocidad reciente; si falta algo se dice la hora prometida, y si tampoco la hay, nada.
import { metrosRestantes, segundosParaLlegar, type LineaMapa, type RutaViva } from "@atiende/ui/mapa-rutas";
import { ordenarPorCercania } from "./paradas-client.ts";
import type { Coordenada, EnVivo, PedidoVivo, RepartidorVivo } from "../mapas-client.ts";

/** Igual que el servidor (migración 112): más de 5 minutos sin aviso ya no es «reciente». */
const RECIENTE_S = 300;

/** Envejece las ubicaciones lo que pasó desde la respuesta: si el sondeo falla, «hace 30 s» no se queda congelado. */
export function envejecer(d: EnVivo, segundos: number): EnVivo {
  if (segundos < 1) return d;
  const rep = (r: RepartidorVivo): RepartidorVivo => {
    if (!r.ubicacion) return r;
    const antiguedadS = r.ubicacion.antiguedadS + segundos;
    return { ...r, estadoUbicacion: r.estadoUbicacion === "reciente" && antiguedadS > RECIENTE_S ? "desactualizada" : r.estadoUbicacion, ubicacion: { ...r.ubicacion, antiguedadS } };
  };
  return { ...d, repartidores: d.repartidores.map(rep), pedidos: d.pedidos.map((p) => (p.repartidor ? { ...p, repartidor: rep(p.repartidor) } : p)) };
}

const ms = (iso: string | null) => {
  const n = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(n) ? n : null;
};

/**
 * Pedidos en camino de un repartidor en el orden que su teléfono le sugiere: por cercanía desde la sucursal (desde ahí y no desde donde va, para que
 * el orden no cambie a medio camino). Sin destinos o sin sucursal: primero el que se prometió antes.
 */
export function pedidosQueLleva(pedidos: readonly PedidoVivo[], userId: string, sucursal: Coordenada | null = null): PedidoVivo[] {
  const suyos = pedidos
    .filter((p) => p.estado === "en_camino" && p.repartidor?.userId === userId)
    .sort((a, b) => (ms(a.estimatedDeliveryAt) ?? Infinity) - (ms(b.estimatedDeliveryAt) ?? Infinity) || (ms(a.salioAt) ?? 0) - (ms(b.salioAt) ?? 0) || a.numero - b.numero);
  const porId = new Map(suyos.map((p) => [p.id, p]));
  return ordenarPorCercania(suyos.map((p) => p.id), suyos.map((p) => ({ orderId: p.id, destino: p.destino, sucursal })), sucursal).ids.map((id) => porId.get(id)!);
}

export const idPedido = (id: string) => `pedido:${id}`;
export const idRepartidor = (userId: string) => `rep:${userId}`;

/** Lo que el mapa necesita del último aviso del GPS. */
export function avisoGps(r: RepartidorVivo) {
  const u = r.ubicacion;
  return { atMs: ms(u?.recordedAt ?? null), rumbo: u?.rumbo ?? null, velocidadMps: u?.velocidadMps ?? null, precisionM: u?.precisionM ?? null };
}

/** Repartidores a la vista: los de la lista y, si falta alguno, el que trae un pedido en camino. */
export function repartidoresDe(d: EnVivo): RepartidorVivo[] {
  const r = new Map(d.repartidores.map((x) => [x.userId, x]));
  for (const p of d.pedidos) if (p.estado === "en_camino" && p.repartidor && !r.has(p.repartidor.userId)) r.set(p.repartidor.userId, p.repartidor);
  return [...r.values()];
}

/** Una línea por repartidor con ubicación, que pasa por sus entregas en orden. Un pedido sin destino no aporta parada. */
export function lineasDeReparto(d: EnVivo, entra: (p: PedidoVivo) => boolean = () => true): LineaMapa[] {
  return repartidoresDe(d).flatMap((r) => {
    if (!r.ubicacion) return [];
    const con = pedidosQueLleva(d.pedidos, r.userId, d.sucursal).filter((p) => p.destino && entra(p));
    const paradas = con.map((p) => ({ lat: p.destino!.lat, lng: p.destino!.lng }));
    const ultima = paradas.pop();
    if (!ultima) return [];
    return [{
      id: idRepartidor(r.userId), sigueA: idRepartidor(r.userId), toca: con.map((p) => idPedido(p.id)), desde: { lat: r.ubicacion.lat, lng: r.ubicacion.lng }, desdeMs: avisoGps(r).atMs,
      hasta: ultima, ...(paradas.length > 0 ? { via: paradas } : {}),
    }];
  });
}

/** Cuánto falta y a qué hora llega. */
export interface Avance {
  /** Metros que faltan, pasando por las entregas anteriores; null sin destino o sin ubicación. */
  readonly metros: number | null;
  readonly porCalle: boolean;
  readonly llegada: { readonly tipo: "estimada" | "prometida"; readonly atMs: number } | null;
  readonly prometidaMs: number | null;
}
export interface Entrega extends Avance {
  readonly pedido: PedidoVivo;
}

/** `siguiente` = es su próxima parada. Solo a esa se le estima hora: cuánto se tarda en cada puerta no se sabe, y sumarlo sería inventarlo. */
function avanceDe(r: RepartidorVivo, destino: PedidoVivo["destino"], prometidaIso: string | null, ruta: RutaViva | undefined, metros: number | null, siguiente: boolean, ahoraMs: number): Avance {
  const exacto = siguiente && metros !== null && r.estadoUbicacion === "reciente" && destino?.fuente !== "zona_centroide";
  const s = exacto ? segundosParaLlegar(metros, ruta?.porCalle === true, ruta?.velocidadMps ?? null) : null;
  const prometidaMs = ms(prometidaIso);
  const llegada = s !== null ? ({ tipo: "estimada", atMs: Math.max(ahoraMs, (avisoGps(r).atMs ?? ahoraMs) + s * 1000) } as const) : prometidaMs !== null ? ({ tipo: "prometida", atMs: prometidaMs } as const) : null;
  return { metros, porCalle: ruta?.porCalle === true, llegada, prometidaMs };
}

export function entregasDe(d: EnVivo, r: RepartidorVivo, ruta: RutaViva | undefined, ahoraMs: number): Entrega[] {
  const restan = ruta ? metrosRestantes(ruta) : [];
  let parada = 0;
  return pedidosQueLleva(d.pedidos, r.userId, d.sucursal).map((pedido, i): Entrega => {
    const metros = pedido.destino && r.ubicacion ? restan[parada++] ?? null : null;
    return { pedido, ...avanceDe(r, pedido.destino, pedido.estimatedDeliveryAt, ruta, metros, i === 0, ahoraMs) };
  });
}

/** Entregas que hace antes de llegar a un pedido (solo las que tienen destino). */
export function entregasAntes(d: EnVivo, userId: string, orderId: string): PedidoVivo[] {
  const lleva = pedidosQueLleva(d.pedidos, userId, d.sucursal);
  const i = lleva.findIndex((p) => p.id === orderId);
  return i <= 0 ? [] : lleva.slice(0, i).filter((p) => p.destino);
}

/** El avance de un solo pedido (tarjeta de Pedidos y hoja del recorrido); `ruta` termina en su destino. */
export function avanceDePedido(r: RepartidorVivo, linea: { readonly destino: PedidoVivo["destino"]; readonly estimatedDeliveryAt: string | null }, ruta: RutaViva | undefined, antes: number, ahoraMs: number): Avance {
  return avanceDe(r, linea.destino, linea.estimatedDeliveryAt, ruta, ruta && r.ubicacion ? metrosRestantes(ruta).at(-1) ?? null : null, antes === 0, ahoraMs);
}

/** 640 m, 1.2 km. */
export function textoDistancia(metros: number, numero: (n: number, o?: Intl.NumberFormatOptions) => string): string {
  return metros < 995 ? `${numero(Math.max(10, Math.round(metros / 10) * 10))} m` : `${numero(metros / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
}
