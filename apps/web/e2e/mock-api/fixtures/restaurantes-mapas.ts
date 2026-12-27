// Fixtures de mapas, rastreo, buscador y carga de cocina (rediseño estilo Skipper; contrato en docs/MAPAS-Y-RASTREO.md). Forma = tipos de
// apps/web/src/verticals/restaurantes/mapas-client.ts. Horas relativas al momento de la peticion para que «hace X» sea estable.
// Datos ficticios (Merida centro); los telefonos salen enmascarados como en el servidor.
import type { Ruta } from "../tipos.ts";
import { propiedadDe } from "../personas.ts";

const PROP = propiedadDe("restaurantes");
const B = "/v1/restaurantes/:id/admin";
const GESTION = ["owner", "admin", "staff"] as const;
const SUCURSAL = { lat: 20.9671, lng: -89.6237 };
const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

function enVivo() {
  const chofer = {
    userId: "usr-2",
    nombre: "Ramon Uc",
    pedidosAbiertos: 1,
    estadoUbicacion: "reciente" as const,
    ubicacion: { lat: 20.9742, lng: -89.6155, precisionM: 12, rumbo: 62, velocidadMps: 7, orderId: "ord-1003", recordedAt: hace(0.5), antiguedadS: 30 },
  };
  return {
    disponible: true,
    propertyId: PROP.id,
    generadoAt: hace(0),
    sucursal: SUCURSAL,
    pedidos: [
      { id: "ord-1003", numero: 1003, estado: "en_camino", canal: "domicilio", cliente: "Lucia Xool", createdAt: hace(34), listoAt: hace(14), salioAt: hace(9), estimatedDeliveryAt: hace(-12), destino: { lat: 20.9815, lng: -89.6071, fuente: "cliente_ubicacion" }, repartidor: chofer },
      { id: "ord-1001", numero: 1001, estado: "pending", canal: "domicilio", cliente: "Marisol Pech", createdAt: hace(6), listoAt: null, salioAt: null, estimatedDeliveryAt: null, destino: { lat: 20.9612, lng: -89.6302, fuente: "zona_centroide" }, repartidor: null },
      { id: "ord-1002", numero: 1002, estado: "preparando", canal: "recoger", cliente: "Jorge Canul", createdAt: hace(18), listoAt: null, salioAt: null, estimatedDeliveryAt: null, destino: null, repartidor: null },
    ],
    repartidores: [chofer, { userId: "usr-5", nombre: "Pedro May", pedidosAbiertos: 0, estadoUbicacion: "desactualizada" as const, ubicacion: { lat: 20.9588, lng: -89.6189, precisionM: 30, orderId: null, recordedAt: hace(22), antiguedadS: 1320 } }],
  };
}

function resumen(alcance: string) {
  return {
    disponible: true,
    alcance: alcance === "cuenta" ? "cuenta" : "sucursal",
    sucursales: [PROP.id],
    generadoAt: hace(0),
    repartidoresEnRuta: [{ userId: "usr-2", nombre: "Ramon Uc", pedidosEnCamino: 1, ubicacion: { lat: 20.9742, lng: -89.6155, precisionM: 12, propertyId: PROP.id, recordedAt: hace(0.5) }, antiguedadS: 30 }],
    pedidosEnCamino: 1,
    pedidosPendientes: 2,
    pedidosConProblema: 0,
    entregadosHoy: 14,
    ventaEntregadaHoyCentavos: 345_000,
    ventaEnCaminoCentavos: 14_300,
    tiempoPromedioEntregaMin: 21.5,
    tiempoPromedioEntregaMuestra: 14,
    tiempoPromedioTotalMin: 38,
  };
}

/** Lo propio de cada pedido del tablero de Pedidos (fixtures de restaurantes.ts y captura de Pedidos): estado, destino y repartidor. Sin entrada:
 * el pedido en camino de En vivo. ord-0999 y ord-3002 no tienen coordenadas (solo direccion escrita): «Sin ubicacion de entrega». */
const PEDIDOS_LINEA: Readonly<Record<string, { numero: number; estado: string; canal: string; destino: { lat: number; lng: number; fuente: string } | null; repartidor: { userId: string; nombre: string } | null }>> = {
  "ord-1001": { numero: 1001, estado: "pending", canal: "domicilio", destino: { lat: 20.9612, lng: -89.6302, fuente: "zona_centroide" }, repartidor: null },
  "ord-1002": { numero: 1002, estado: "preparando", canal: "recoger", destino: null, repartidor: null },
  "ord-0999": { numero: 999, estado: "completado", canal: "domicilio", destino: null, repartidor: null },
  "ord-3002": { numero: 1006, estado: "pending", canal: "domicilio", destino: null, repartidor: null },
  "ord-3001": { numero: 1005, estado: "en_camino", canal: "domicilio", destino: { lat: 20.9815, lng: -89.6071, fuente: "cliente_ubicacion" }, repartidor: { userId: "usr-2", nombre: "Ramon Uc" } },
};

function lineaDeTiempo(orderId: string) {
  const propio = PEDIDOS_LINEA[orderId];
  if (propio) {
    return {
      disponible: true,
      orderId,
      numero: propio.numero,
      propertyId: PROP.id,
      estado: propio.estado,
      canal: propio.canal,
      createdAt: hace(34),
      listoAt: null,
      salioAt: propio.estado === "en_camino" ? hace(9) : null,
      deliveredAt: propio.estado === "completado" ? hace(5) : null,
      estimatedDeliveryAt: null,
      origen: SUCURSAL,
      destino: propio.destino,
      repartidor: propio.repartidor,
      eventos: [{ de: null, a: "pending", actor: "agente", actorNombre: null, motivo: null, at: hace(34) }],
    };
  }
  return {
    disponible: true,
    orderId,
    numero: 1003,
    propertyId: PROP.id,
    estado: "en_camino",
    canal: "domicilio",
    createdAt: hace(34),
    listoAt: hace(14),
    salioAt: hace(9),
    deliveredAt: null,
    estimatedDeliveryAt: hace(-12),
    origen: SUCURSAL,
    destino: { lat: 20.9815, lng: -89.6071, fuente: "cliente_ubicacion" },
    repartidor: { userId: "usr-2", nombre: "Ramon Uc" },
    eventos: [
      { de: null, a: "pending", actor: "agente", actorNombre: null, motivo: null, at: hace(34) },
      { de: "pending", a: "preparando", actor: "staff", actorNombre: "Lucia Xool", motivo: null, at: hace(30) },
      { de: "preparando", a: "listo_para_recoger", actor: "staff", actorNombre: "Lucia Xool", motivo: null, at: hace(14) },
      { de: "listo_para_recoger", a: "en_camino", actor: "staff", actorNombre: "Ramon Uc", motivo: null, at: hace(9) },
    ],
  };
}

function calor() {
  const celdas = [
    [20.981, -89.607, 9, 0], [20.975, -89.615, 6, 1], [20.961, -89.63, 5, 3], [20.969, -89.621, 11, 0], [20.988, -89.612, 4, 0],
    [20.958, -89.618, 3, 2], [20.972, -89.638, 7, 1], [20.984, -89.627, 2, 0], [20.965, -89.604, 5, 0],
  ].map(([lat, lng, entregas, aproximadas]) => ({ lat, lng, entregas, aproximadas }));
  return { disponible: true, alcance: "sucursal", desde: hace(30 * 24 * 60), hasta: hace(0), precision: 3, celdas };
}

export const rutasRestaurantesMapas: readonly Ruta[] = [
  { metodo: "GET", patron: `${B}/mapas/en-vivo`, roles: GESTION, manejador: () => enVivo() },
  { metodo: "GET", patron: `${B}/mapas/resumen`, roles: GESTION, manejador: (p) => {
      const { ventaEntregadaHoyCentavos, ventaEnCaminoCentavos, ...sinVenta } = resumen(p.query.get("alcance") ?? "sucursal");
      return p.persona?.rol === "staff" ? sinVenta : { ...sinVenta, ventaEntregadaHoyCentavos, ventaEnCaminoCentavos };
    } },
  { metodo: "GET", patron: `${B}/mapas/pedidos/:orderId/linea-de-tiempo`, roles: GESTION, manejador: (p) => lineaDeTiempo(String(p.params["orderId"])) },
  { metodo: "GET", patron: `${B}/mapas/calor`, roles: GESTION, manejador: () => calor() },
  { metodo: "GET", patron: `${B}/mapas/carga-cocina`, roles: GESTION, manejador: () => ({ disponible: true, abiertos: 2, capacidadP90: 6, muestras: 31, horaLocal: 14, generadoAt: hace(0) }) },
  {
    metodo: "GET",
    patron: `${B}/buscar`,
    roles: GESTION,
    manejador: () => ({
      disponible: true,
      clientes: [{ id: "cli-1", nombre: "Marisol Pech", telefono: "********0101", pedidos: 2, ultimoPedidoAt: hace(6) }],
      pedidos: [{ id: "ord-1003", numero: 1003, cliente: "Lucia Xool", estado: "en_camino", propertyId: PROP.id, total: 143, createdAt: hace(34) }],
      productos: [{ id: "p-1", nombre: "Tacos al pastor (orden)", categoria: "Tacos", disponible: true }],
    }),
  },
  { metodo: "POST", patron: "/v1/restaurantes/:id/repartidor/ubicacion", roles: ["repartidor"], manejador: () => ({ resultado: "registrada", siguienteEnS: 10 }) },
];
