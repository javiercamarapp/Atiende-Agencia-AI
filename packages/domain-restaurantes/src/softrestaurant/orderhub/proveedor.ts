// OrderHub como OTRO proveedor de la salida de comandas existente. No hay camino paralelo: la comanda entra al mismo outbox
// (`encolarComandaParaPedido`), la reclama el mismo despachador y cae a la misma captura manual con el mismo aviso al personal.
//
//   - `ProveedorOrderHub`: arma el cuerpo, lo envia y traduce la respuesta al `ComandaResultado` del puerto.
//   - `PosPortEnrutado`: el `SoftRestaurantPort` que se inyecta. Por comanda decide: si la sucursal tiene OrderHub ACTIVO va a
//     OrderHub; si no, al puerto base (SoftRestaurant o «no configurado»), exactamente como antes.
//
// El token solo existe en memoria dentro de `crearComanda`. Nada de lo que se registra o se devuelve lo contiene.
import { descripcionSeguraDeError } from "../../log-seguro.ts";
import { motivoComandaInvalida } from "../outbox-service.ts";
import type { CatalogoPos, ComandaInput, ComandaResultado, ConsultaEstadoComanda, PedidoHistorialPos, SaludPos, SoftRestaurantPort, SucursalPos } from "../types.ts";
import { enviarPedidoOrderHub, type OpcionesClienteOrderHub } from "./cliente-http.ts";
import { construirCuerpoXpedidos } from "./cuerpo.ts";
import { llaveMapaOrderHub, type ConfigOrderHubSucursal } from "./tipos.ts";

export type EstadoEnvioOrderHub = "aceptado" | "duplicado" | "rechazado" | "no_disponible" | "no_enviado";

/** Renglon de la bitacora de envios. Sin datos personales, sin el cuerpo y sin el token. */
export interface EventoEnvioOrderHub {
  readonly organizationId: string;
  readonly propertyId: string;
  readonly orderId: string;
  readonly estado: EstadoEnvioOrderHub;
  readonly httpStatus: number | null;
  readonly logId: string | null;
  readonly posId: string | null;
  readonly detalle: string | null;
}

export interface DepsProveedorOrderHub {
  /** Configuracion descifrada de la sucursal, o null si no tiene (o la base aun no tiene la migracion 108). Puede lanzar si no se pudo leer. */
  readonly leerConfig: (propertyId: string) => Promise<ConfigOrderHubSucursal | null>;
  /** Mapa `llaveMapaOrderHub(productId, variante)` -> id del item del POS (solo lo emparejado). */
  readonly leerMapa: (propertyId: string) => Promise<ReadonlyMap<string, number>>;
  readonly cliente: OpcionesClienteOrderHub;
  /** Bitacora del envio. Best-effort: una falla aqui nunca cambia el resultado. */
  readonly registrar?: (evento: EventoEnvioOrderHub) => Promise<void>;
  readonly ahora?: () => Date;
  readonly zonaHoraria?: string;
}

const ESTADOS_ORIGINALES_EXITOSOS: ReadonlySet<string> = new Set(["success", "ok", "exitoso", "sent", "enviado"]);

export class ProveedorOrderHub {
  readonly nombre = "orderhub";

  constructor(private readonly deps: DepsProveedorOrderHub) {}

  /** Config de la sucursal de la comanda si OrderHub esta ACTIVO para ella; null si no le toca a este proveedor. */
  async configActiva(input: ComandaInput): Promise<ConfigOrderHubSucursal | null> {
    const propertyId = input.pedido?.propertyId;
    if (!propertyId) return null;
    const cfg = await this.deps.leerConfig(propertyId);
    return cfg && cfg.activa && cfg.token !== "" ? cfg : null;
  }

  private async registrar(input: ComandaInput, cfg: ConfigOrderHubSucursal, e: Pick<EventoEnvioOrderHub, "estado" | "httpStatus" | "logId" | "posId" | "detalle">): Promise<void> {
    if (!this.deps.registrar || !input.pedido) return;
    try {
      await this.deps.registrar({ organizationId: cfg.organizationId, propertyId: cfg.propertyId, orderId: input.pedido.orderId, ...e });
    } catch (err) {
      console.error("orderhub: no se pudo escribir la bitacora del envio (el resultado no cambia):", descripcionSeguraDeError(err));
    }
  }

  async crearComanda(input: ComandaInput, cfg: ConfigOrderHubSucursal): Promise<ComandaResultado> {
    const mapa = await this.deps.leerMapa(cfg.propertyId);
    const armado = construirCuerpoXpedidos({
      comanda: input,
      keyXpedidos: cfg.keyXpedidos,
      payformIds: cfg.payformIds,
      resolverPosId: (productId, variante) => mapa.get(llaveMapaOrderHub(productId, variante)) ?? mapa.get(llaveMapaOrderHub(productId, null)) ?? null,
      ahora: (this.deps.ahora ?? (() => new Date()))(),
      zonaHoraria: this.deps.zonaHoraria,
    });
    if (!armado.ok) {
      // No se envia nada: el outbox la manda a captura manual y avisa al personal.
      await this.registrar(input, cfg, { estado: "no_enviado", httpStatus: null, logId: null, posId: null, detalle: armado.motivo });
      if (armado.motivo === "producto_sin_mapear") {
        return { status: "rechazada", motivo: "producto_inexistente", detalle: "producto sin id del POS", codigos: armado.productos ?? [] };
      }
      return { status: "rechazada", motivo: "entrada_invalida", detalle: armado.motivo };
    }

    const r = await enviarPedidoOrderHub(this.deps.cliente, { branchCode: cfg.branchCode, token: cfg.token, cuerpo: armado.cuerpo });
    const folioCorto = armado.cuerpo.orders[0]!.trackingShort;
    switch (r.tipo) {
      case "aceptado":
        await this.registrar(input, cfg, { estado: "aceptado", httpStatus: r.http, logId: r.logId, posId: r.posId, detalle: null });
        // Folio: el id que devolvio el POS; si no vino, el folio corto que el POS ya tiene como `trackingShort`.
        return { status: "creada", folio: r.posId ?? folioCorto, duplicada: false, impresaEnCocina: true };
      case "duplicado": {
        const original = r.estadoOriginal?.toLowerCase() ?? null;
        await this.registrar(input, cfg, { estado: "duplicado", httpStatus: r.http, logId: null, posId: null, detalle: original ? `original:${original}`.slice(0, 60) : null });
        // Ya recibido antes = ya enviado. Pero si OrderHub dice que aquel envio NO fue exitoso, no se da por entregado: revision manual.
        if (original !== null && !ESTADOS_ORIGINALES_EXITOSOS.has(original)) {
          return { status: "rechazada", motivo: "otro", detalle: "duplicado de un envio que no fue exitoso" };
        }
        return { status: "creada", folio: folioCorto, duplicada: true, impresaEnCocina: true };
      }
      case "rechazado":
        await this.registrar(input, cfg, { estado: "rechazado", httpStatus: r.http, logId: r.logId, posId: null, detalle: r.detalle });
        return {
          status: "rechazada",
          motivo: r.motivo,
          detalle: r.detalle,
          ...(r.idsFaltantes ? { codigos: [...r.idsFaltantes.productos, ...r.idsFaltantes.adicionales].map(String) } : {}),
        };
      case "no_disponible":
        await this.registrar(input, cfg, { estado: "no_disponible", httpStatus: r.http, logId: null, posId: null, detalle: r.causa });
        return { status: "no_disponible", causa: r.causa };
    }
  }
}

export class PosPortEnrutado implements SoftRestaurantPort {
  readonly nombre: string;
  /** Hay un proveedor real detras (OrderHub), aunque el puerto base no lo sea. */
  readonly esReal = true;

  constructor(
    private readonly base: SoftRestaurantPort,
    private readonly orderHub: ProveedorOrderHub,
  ) {
    this.nombre = `${base.nombre}+${orderHub.nombre}`;
  }

  async motivoInvalida(input: ComandaInput): Promise<string | null> {
    // Una sucursal con OrderHub activo no necesita clave T# ni codigos de SoftRestaurant: su validacion ocurre al armar el cuerpo.
    if (await this.orderHub.configActiva(input)) return null;
    return this.base.motivoInvalida ? this.base.motivoInvalida(input) : motivoComandaInvalida(input);
  }

  async crearComanda(input: ComandaInput): Promise<ComandaResultado> {
    let cfg: ConfigOrderHubSucursal | null;
    try {
      cfg = await this.orderHub.configActiva(input);
    } catch (err) {
      console.error("orderhub: no se pudo leer la configuracion de la sucursal (se reintenta):", descripcionSeguraDeError(err));
      return { status: "no_disponible", causa: "desconocida" };
    }
    if (!cfg) return this.base.crearComanda(input);
    try {
      return await this.orderHub.crearComanda(input, cfg);
    } catch (err) {
      console.error("orderhub: fallo inesperado al enviar la comanda (se reintenta):", descripcionSeguraDeError(err));
      return { status: "no_disponible", causa: "desconocida" };
    }
  }

  // OrderHub solo recibe pedidos: catalogo por T#, historial, estado y salud siguen siendo del puerto base.
  syncCatalog(sucursal: SucursalPos): Promise<CatalogoPos> {
    return this.base.syncCatalog(sucursal);
  }
  obtenerHistorialPorTelefono(input: { readonly telefono: string; readonly limite: number }): Promise<readonly PedidoHistorialPos[]> {
    return this.base.obtenerHistorialPorTelefono(input);
  }
  obtenerEstadoComanda(input: { readonly sucursal: SucursalPos; readonly folio: string }): Promise<ConsultaEstadoComanda> {
    return this.base.obtenerEstadoComanda(input);
  }
  salud(): Promise<SaludPos> {
    return this.base.salud();
  }
}
