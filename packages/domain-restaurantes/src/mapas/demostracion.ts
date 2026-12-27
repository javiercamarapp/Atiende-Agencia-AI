// Recorridos de demostracion: SOLO para una organizacion con la marca `restaurantes.demo_organization` (037). La posicion se CALCULA en el servidor como
// funcion de la hora sobre pedidos ficticios de esa cuenta: no se escribe nada en la base y dos lecturas a la misma hora dan lo mismo. Todo lo que
// sale de aqui lleva `demostracion: true` y la pantalla lo dice con la etiqueta «Recorrido de demostracion». Una cuenta real nunca pasa por este
// archivo: la compuerta es `esDemo`, que exige la marca y ante cualquier duda (sin repositorio, sin la 037) responde que no.
import type { DemoRepository } from "../demo/types.ts";
import type { LineaTiempoPedido, OperacionEnVivo, PedidoDemostracion, PedidoEnVivo, RepartidorEnVivo, ResumenEnVivo } from "./tipos.ts";

/** Ritmo de una moto en ciudad (~25 km/h). */
const VELOCIDAD_MPS = 7;
/** Lo que se queda parada en el domicilio y en el restaurante. */
const PAUSA_S = 90;
/** Recorridos de relleno cuando la cuenta de demostracion no tiene nada en camino. */
export const MAX_RECORRIDOS_DEMO = 3;
const METROS_POR_GRADO = 111_320;

interface Punto {
  readonly lat: number;
  readonly lng: number;
}

export interface PosicionDemo extends Punto {
  readonly rumbo: number;
  readonly velocidadMps: number;
  /** false = ya dejo el pedido y va de regreso al restaurante. */
  readonly deIda: boolean;
  readonly salioMs: number;
  readonly llegaMs: number;
}

/** La unica compuerta. Falla cerrada: sin repositorio o sin la marca, no es demostracion. */
export async function esDemo(repo: DemoRepository | undefined, organizationId: string): Promise<boolean> {
  if (!repo) return false;
  const marca = await repo.findDemoOrganization(organizationId);
  return marca !== null && marca.organizationId === organizationId;
}

/** FNV-1a de 32 bits: el mismo pedido da siempre el mismo recorrido. */
function semilla(texto: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) h = Math.imul(h ^ texto.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

const metros = (a: Punto, b: Punto): number => {
  const x = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(b.lat - a.lat, x) * METROS_POR_GRADO;
};

function rumboDe(a: Punto, b: Punto): number {
  const x = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  return (((Math.atan2(x, b.lat - a.lat) * 180) / Math.PI) + 360) % 360;
}

/** Destino ficticio a 1.2-2.8 km de la sucursal, siempre el mismo para el mismo pedido. */
export function destinoDemo(sucursal: Punto, pedidoId: string): Punto {
  const h = semilla(`destino:${pedidoId}`);
  const angulo = ((h % 360) * Math.PI) / 180;
  const grados = (1200 + ((h >>> 9) % 1600)) / METROS_POR_GRADO;
  return { lat: sucursal.lat + Math.cos(angulo) * grados, lng: sucursal.lng + (Math.sin(angulo) * grados) / Math.cos((sucursal.lat * Math.PI) / 180) };
}

/** Camino con vueltas de cuadra (dos esquinas), no una recta que atraviese manzanas. */
function camino(origen: Punto, destino: Punto, h: number): readonly Punto[] {
  const f = 0.3 + (h % 40) / 100;
  const lng = origen.lng + (destino.lng - origen.lng) * f;
  return [origen, { lat: origen.lat, lng }, { lat: destino.lat, lng }, destino];
}

function sobre(ruta: readonly Punto[], recorrido: number): { readonly punto: Punto; readonly rumbo: number } {
  let resto = recorrido;
  let rumbo = 0;
  for (let i = 1; i < ruta.length; i++) {
    const a = ruta[i - 1]!;
    const b = ruta[i]!;
    const d = metros(a, b);
    if (d < 1) continue;
    rumbo = rumboDe(a, b);
    if (resto <= d) return { punto: { lat: a.lat + ((b.lat - a.lat) * resto) / d, lng: a.lng + ((b.lng - a.lng) * resto) / d }, rumbo };
    resto -= d;
  }
  return { punto: ruta.at(-1)!, rumbo };
}

/** Donde va la moto de demostracion a esa hora: ida, pausa, regreso y pausa, sin saltos. Pura. */
export function posicionDemo(pedidoId: string, origen: Punto, destino: Punto, ahoraMs: number): PosicionDemo {
  const h = semilla(pedidoId);
  const ida = camino(origen, destino, h);
  const largo = ida.slice(1).reduce((s, p, i) => s + metros(ida[i]!, p), 0);
  const viajeS = Math.max(30, largo / VELOCIDAD_MPS);
  const cicloS = 2 * (viajeS + PAUSA_S);
  const t = (((ahoraMs / 1000 + (h % 100_000)) % cicloS) + cicloS) % cicloS;
  const salioMs = ahoraMs - t * 1000;
  const base = { salioMs, llegaMs: salioMs + viajeS * 1000 };
  if (t < viajeS) {
    const { punto, rumbo } = sobre(ida, (t / viajeS) * largo);
    return { ...punto, rumbo, velocidadMps: VELOCIDAD_MPS, deIda: true, ...base };
  }
  if (t < viajeS + PAUSA_S) {
    const { punto, rumbo } = sobre(ida, largo);
    return { ...punto, rumbo, velocidadMps: 0, deIda: true, ...base };
  }
  const vuelta = [...ida].reverse();
  const tv = t - viajeS - PAUSA_S;
  const { punto, rumbo } = sobre(vuelta, Math.min(1, tv / viajeS) * largo);
  return { ...punto, rumbo, velocidadMps: tv < viajeS ? VELOCIDAD_MPS : 0, deIda: false, ...base };
}

/**
 * Operacion en vivo de una cuenta de demostracion con las motos en movimiento. Quien ya tiene una posicion real reciente se deja intacto (alguien
 * esta probando el GPS). Sin las coordenadas de la sucursal no hay de donde salir: se devuelve sin cambios. `relleno` son pedidos ficticios de la
 * misma cuenta que solo se usan cuando no hay ninguno en camino.
 */
export function conRecorridosDemo(vivo: OperacionEnVivo, relleno: readonly PedidoDemostracion[], ahoraMs: number): OperacionEnVivo {
  const lat = vivo.sucursal?.lat ?? null;
  const lng = vivo.sucursal?.lng ?? null;
  if (lat === null || lng === null) return vivo;
  const origen = { lat, lng };
  const enCamino = vivo.pedidos.filter((p) => p.estado === "en_camino" && p.canal !== "recoger");
  const yaEstan = new Set(vivo.pedidos.map((p) => p.id));
  const extra: PedidoEnVivo[] =
    enCamino.length > 0
      ? []
      : relleno
          .filter((r) => !yaEstan.has(r.id))
          .slice(0, MAX_RECORRIDOS_DEMO)
          .map((r) => ({
            id: r.id, numero: r.numero, estado: "en_camino", canal: "domicilio", cliente: r.cliente, createdAt: "", listoAt: null, salioAt: null,
            estimatedDeliveryAt: null, destino: r.destino, repartidor: null,
          }));

  const repartidores = new Map(vivo.repartidores.map((r) => [r.userId, r]));
  let sinNombre = 0;
  const animar = (p: PedidoEnVivo): PedidoEnVivo => {
    if (p.repartidor?.estadoUbicacion === "reciente") return p;
    const destino = p.destino ?? { ...destinoDemo(origen, p.id), fuente: "direccion_geocodificada" as const };
    // Un repartidor con varios pedidos sigue un solo recorrido: el del primero.
    const previo = p.repartidor ? repartidores.get(p.repartidor.userId) : undefined;
    const pos = posicionDemo(p.id, origen, destino, ahoraMs);
    const repartidor: RepartidorEnVivo =
      previo?.demostracion === true
        ? previo
        : {
            userId: p.repartidor?.userId ?? `demostracion-${p.id}`,
            nombre: p.repartidor?.nombre ?? `Repartidor ${++sinNombre}`,
            pedidosAbiertos: p.repartidor?.pedidosAbiertos ?? 1,
            estadoUbicacion: "reciente",
            ubicacion: {
              lat: pos.lat, lng: pos.lng, precisionM: null, rumbo: pos.rumbo, velocidadMps: pos.velocidadMps, orderId: pos.deIda ? p.id : null,
              recordedAt: new Date(ahoraMs).toISOString(), antiguedadS: 0,
            },
            demostracion: true,
          };
    repartidores.set(repartidor.userId, repartidor);
    const salioAt = new Date(pos.salioMs).toISOString();
    return {
      ...p,
      createdAt: p.createdAt || new Date(pos.salioMs - 18 * 60_000).toISOString(),
      salioAt,
      estimatedDeliveryAt: new Date(pos.llegaMs).toISOString(),
      destino,
      repartidor,
      demostracion: true,
    };
  };

  const pedidos = [...vivo.pedidos.map((p) => (enCamino.includes(p) ? animar(p) : p)), ...extra.map(animar)];
  if (!pedidos.some((p) => p.demostracion === true)) return vivo;
  return { ...vivo, pedidos, repartidores: [...repartidores.values()], demostracion: true };
}

/** El resumen cuenta lo mismo que se ve moverse en el mapa. */
export function resumenConDemo(resumen: ResumenEnVivo, vivo: OperacionEnVivo, enCaminoReales: number): ResumenEnVivo {
  if (vivo.demostracion !== true) return resumen;
  const demo = vivo.repartidores.filter((r) => r.demostracion === true);
  const ids = new Set(demo.map((r) => r.userId));
  const enCamino = vivo.pedidos.filter((p) => p.estado === "en_camino");
  return {
    ...resumen,
    pedidosEnCamino: resumen.pedidosEnCamino + (enCamino.length - enCaminoReales),
    repartidoresEnRuta: [
      ...resumen.repartidoresEnRuta.filter((r) => !ids.has(r.userId)),
      ...demo.map((r) => ({
        userId: r.userId,
        nombre: r.nombre,
        pedidosEnCamino: enCamino.filter((p) => p.repartidor?.userId === r.userId).length,
        ubicacion: r.ubicacion ? { lat: r.ubicacion.lat, lng: r.ubicacion.lng, precisionM: null, propertyId: vivo.propertyId, recordedAt: r.ubicacion.recordedAt } : null,
        antiguedadS: r.ubicacion ? 0 : null,
      })),
    ],
    demostracion: true,
  };
}

/** El recorrido del pedido que se abre desde el mapa dice lo mismo que el mapa. */
export function lineaConDemo(linea: LineaTiempoPedido, vivo: OperacionEnVivo): LineaTiempoPedido {
  const p = vivo.pedidos.find((x) => x.id === linea.orderId);
  if (!p || p.demostracion !== true) return linea;
  return {
    ...linea,
    estado: p.estado,
    createdAt: p.createdAt,
    listoAt: p.listoAt,
    salioAt: p.salioAt,
    deliveredAt: null,
    estimatedDeliveryAt: p.estimatedDeliveryAt,
    destino: p.destino,
    repartidor: p.repartidor ? { userId: p.repartidor.userId, nombre: p.repartidor.nombre } : null,
    eventos: linea.eventos.filter((e) => Date.parse(e.at) <= Date.parse(p.createdAt)),
    demostracion: true,
  };
}
