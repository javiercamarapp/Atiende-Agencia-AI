// Fixtures de reparto fase 1 (migracion 119; contrato = apps/web/src/verticals/restaurantes/lib/reparto-client.ts). Datos ficticios. Estado en
// memoria del proceso del mock: asignar/liberar y la lista de repartidores externos cambian lo que leen las peticiones siguientes, como la API real.
// Sin canal de WhatsApp conectado (el caso de hoy): la vigilancia responde «sin_canal», nunca alarma.
import type { Ruta } from "../tipos.ts";
import { conStatus } from "../respuestas.ts";

const B = "/v1/restaurantes/:id/admin/reparto";
const EQUIPO = ["owner", "admin", "staff"] as const;
const GESTION = ["owner", "admin"] as const;
const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

const config = {
  mensajeDatosCompletos: false,
  desempateSegundos: 60,
  sinRepartidorMin: 8,
  noSalioMin: 20,
  vigilanciaActiva: true,
  agenteSinRespuestaMin: 10,
  sinPedidosMin: 90,
  escalarTrasMin: null as number | null,
  escalarTrasIntentos: null as number | null,
  configurado: false,
};
const externos: Array<{ id: string; nombre: string; telefono: string; proveedor: string | null; activo: boolean }> = [
  { id: "00000000-0000-0000-0000-00000000e001", nombre: "Pedro Ficticio", telefono: "9990000001", proveedor: "Pegaso", activo: true },
];
const asignaciones = new Map<string, { repartidorExternoId: string | null; nombre: string; telefono: string; primeraAsignacionAt: string; asignadoAt: string; desempateHasta: string }>();

function cuerpo(p: { readonly cuerpo: unknown }): Record<string, unknown> {
  return (p.cuerpo ?? {}) as Record<string, unknown>;
}

export const rutasRestaurantesReparto: readonly Ruta[] = [
  { metodo: "GET", patron: `${B}/config`, roles: EQUIPO, manejador: () => ({ disponible: true, ...config }) },
  {
    metodo: "PUT",
    patron: `${B}/config`,
    roles: GESTION,
    manejador: (p) => {
      Object.assign(config, cuerpo(p), { configurado: true });
      return { disponible: true, ...config };
    },
  },
  { metodo: "GET", patron: `${B}/repartidores-externos`, roles: EQUIPO, manejador: () => ({ disponible: true, repartidores: externos }) },
  {
    metodo: "POST",
    patron: `${B}/repartidores-externos`,
    roles: GESTION,
    manejador: (p) => {
      const c = cuerpo(p);
      const existente = typeof c["id"] === "string" ? externos.find((r) => r.id === c["id"]) : undefined;
      if (existente) {
        Object.assign(existente, { nombre: String(c["nombre"]), telefono: String(c["telefono"]), proveedor: (c["proveedor"] as string | null) ?? null, activo: c["activo"] === true });
        return { id: existente.id };
      }
      const id = `00000000-0000-0000-0000-${String(0xe000 + externos.length + 1).padStart(12, "0")}`;
      externos.push({ id, nombre: String(c["nombre"]), telefono: String(c["telefono"]).replace(/[^0-9+]/g, ""), proveedor: (c["proveedor"] as string | null) ?? null, activo: true });
      return conStatus(201, { id });
    },
  },
  {
    metodo: "GET",
    patron: `${B}/pedidos/:orderId`,
    roles: EQUIPO,
    manejador: (p) => ({
      disponible: true,
      mensaje: "TERRANORTE PARA CENTRO $143\nPedido #1003\nReferencia: Portón verde\nCobrar $143 en efectivo",
      datosCompletos: config.mensajeDatosCompletos,
      asignacion: asignaciones.get(String(p.params["orderId"])) ?? null,
      admiteRepartidor: true,
    }),
  },
  {
    metodo: "POST",
    patron: `${B}/pedidos/:orderId/asignar`,
    roles: EQUIPO,
    manejador: (p) => {
      const orderId = String(p.params["orderId"]);
      const c = cuerpo(p);
      const externo = typeof c["repartidorExternoId"] === "string" ? externos.find((r) => r.id === c["repartidorExternoId"]) : undefined;
      const nombre = externo?.nombre ?? String(c["nombre"] ?? "");
      const telefono = externo?.telefono ?? String(c["telefono"] ?? "").replace(/[^0-9+]/g, "");
      const actual = asignaciones.get(orderId);
      if (actual && Date.parse(actual.desempateHasta) < Date.now()) return conStatus(409, { message: "El pedido ya tiene repartidor asignado y pasó la ventana para cambiarlo. Libérelo antes de asignar otro." });
      const ahora = hace(0);
      const asignacion = { repartidorExternoId: externo?.id ?? null, nombre, telefono, primeraAsignacionAt: actual?.primeraAsignacionAt ?? ahora, asignadoAt: ahora, desempateHasta: actual?.desempateHasta ?? new Date(Date.now() + config.desempateSegundos * 1000).toISOString() };
      asignaciones.set(orderId, asignacion);
      return { resultado: actual ? "reasignado" : "asignado", asignacion };
    },
  },
  { metodo: "DELETE", patron: `${B}/pedidos/:orderId/asignacion`, roles: EQUIPO, manejador: (p) => ({ liberado: asignaciones.delete(String(p.params["orderId"])) }) },
  {
    metodo: "GET",
    patron: `${B}/metricas`,
    roles: EQUIPO,
    manejador: () => ({
      disponible: true,
      dias: 7,
      promedioAsignacionMin: 4.4,
      promedioSalidaMin: 9,
      pedidos: [
        { orderId: "ord-1003", folio: 1003, asignacionMin: 3.8, salidaMin: 9 },
        { orderId: "ord-0998", folio: 998, asignacionMin: 5, salidaMin: null },
      ],
    }),
  },
  { metodo: "GET", patron: `${B}/vigilancia`, roles: EQUIPO, manejador: () => ({ disponible: true, estado: "sin_canal", pendientesAtrasados: 0, ultimoMensajeAt: null, ultimaRespuestaAt: null, ultimoPedidoAt: hace(6), agenteSinRespuestaMin: 10, sinPedidosMin: 90 }) },
];
