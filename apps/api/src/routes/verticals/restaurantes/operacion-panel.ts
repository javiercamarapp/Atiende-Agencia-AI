// Panel del operador: captura de pedidos por el personal, cola, viajes, turno y entregas del repartidor. Contrato de cuerpos y respuestas:
// `@atiende/domain-restaurantes/operacion` (contratos.ts); la logica vive en `operacion-panel/` del dominio. Aqui solo se autoriza, se valida y se traduce.
//
// Cada ruta: (1) autentica y abre la sesion de BD; (2) exige membresia en la sucursal de la URL; (3) exige el rol (accion de la matriz para el encargado o
// cajero, `repartidor` para el chofer) y, para despachar, el perfil operativo; (4) solo opera pedidos de ESA sucursal (o asignados a ese repartidor). La
// base vuelve a comprobar los permisos en cada funcion.
//
// Montaje: ANTES de admin-orders / admin-customers / repartidor-orders. El middleware va por ruta (no por prefijo): una ruta de este archivo que
// responde corta la cadena, asi que la sesion de BD de los otros archivos nunca se abre dos veces.
import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";
import { ApiError, assertVerticalRole, authMiddleware, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { emitirNotificacion, motorPorTramos, sesionConConsultasExternas, soltarSesion } from "@atiende/db";
import {
  CapturaRechazadaError, FueraDeCoberturaError, OperacionNoDisponibleError, OperacionRechazadaError, OrderConflictError, OrderStatusTransitionError, OrderValidationError, REPARTIDOR_ROLES,
  SucursalCerradaError, avisarEstado, calcularTurno, canonicalizeMexicanPhone, changeAssignedOrderStatus, changeOrderStatus, corteDeTurno, cotizarCaptura, crearCaptura, descripcionSeguraDeError,
  deshacerEntregaPedido, despacharPedido, efectivoDe, entregaDe, entregarPedido, huellaDeCaptura, llaveGuardada, marcarPedidoListo, pedidosRecientesDelCliente, puedeEjecutar, sugerirRepartidor, tarjetaDe,
} from "@atiende/domain-restaurantes";
import type { AccionRestaurantes, AlcanceCaptura, AvisoAplicado, CapturaPrevia, CodigoRechazoOperacion, FilaOperacion, OperacionPanelRepository, Order, PermisosTarjeta, RestaurantesRepository } from "@atiende/domain-restaurantes";
import {
  MAX_ENTREGAS_ACTIVAS_CHOFER, RUTAS_OPERACION, TURNOS_HOY, VENTANA_DESHACER_ENTREGA_SEG, describirErrores, esquemaCotizarPedidoOperador, esquemaCrearPedidoOperador, esquemaDespachoEntrada,
  esquemaEntregarEntrada, esquemaProblemaEntrada,
} from "@atiende/domain-restaurantes/operacion";
import type {
  OperacionHoy, AvisoCaptura, ColaSalida, CotizacionOperador, DeshacerEntregaSalida, DespachoSalida, EntregarSalida, EntregasChoferSalida, Esquema, HoyChoferSalida, ListoSalida, MotivoProblemaChofer,
  NombreRutaOperacion, ProblemaSalida, RespuestaClientePorTelefono, RespuestaCrearPedido, TurnoHoy, ViajesSalida,
} from "@atiende/domain-restaurantes/operacion";
import { encolarComandasDePromovidos } from "@atiende/domain-restaurantes/softrestaurant";
import type { AppDeps } from "../../../deps.ts";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import { dispatchWhatsAppVertical } from "../../internal/whatsapp-dispatch.ts";
import { assertAccion, assertOperadorPuede } from "./permisos-accion.ts";
import { vistaMinimaPii } from "./pii-minimo.ts";
import { softRestaurantComandaDeps } from "./softrestaurant-wiring.ts";
import { crearGuardTelefono } from "../../../supresion/index.ts";
import { consumirTopesEnSesionDeSistema } from "./rate-limit-sistema.ts";

type Ctx = Context<CoreAuthHonoEnv>;

/** Un pedido abierto que entro hace mas de esto ya no es «del turno»: se atiende desde Pedidos. */
const VENTANA_COLA_MS = 24 * 3_600_000;
const ESTADOS_COLA = ["pending", "preparando", "listo_para_recoger", "en_camino", "problema"] as const;
const MAX_COLA = 200;
const MAX_TURNO = 3000;
const RECIENTES = 10;

const TEXTO_PROBLEMA: Readonly<Record<MotivoProblemaChofer, string>> = {
  no_contesto: "El cliente no contestó",
  direccion: "No encontró la dirección",
  rechazo: "El cliente rechazó el pedido",
  otro: "Otro motivo",
};

const RECHAZO: Readonly<Record<CodigoRechazoOperacion, readonly [number, string, string]>> = {
  sin_permiso: [403, "forbidden", "No tienes permiso para hacer esto con este pedido."],
  no_encontrado: [404, "not_found", "Ese pedido no existe o no es de esta sucursal."],
  estado_cambio: [409, "estado_cambio", "El pedido ya cambió de estado. Actualiza la pantalla."],
  fuera_de_ventana: [409, "fuera_de_ventana", "Ya pasó el minuto para deshacer. Avisa al encargado."],
  no_despachable: [422, "no_despachable", "Un pedido para recoger no sale con repartidor."],
  invalido: [400, "validation_error", "Datos inválidos."],
};

function rechazar(codigo: CodigoRechazoOperacion, details?: Readonly<Record<string, string>>): ApiError {
  const [status, code, mensaje] = RECHAZO[codigo];
  return new ApiError(status, code, mensaje, undefined, details);
}

/** Traduce los rechazos del dominio a HTTP. Lo que no reconoce sigue su curso (500). */
async function traducir<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof OperacionRechazadaError) throw rechazar(err.codigo);
    if (err instanceof OperacionNoDisponibleError) throw new ApiError(503, "no_disponible", err.message);
    if (err instanceof CapturaRechazadaError) {
      const conflicto = err.codigo === "total_cambio" || err.codigo === "pedido_duplicado_reciente" || err.codigo === "idempotency_conflict";
      throw new ApiError(conflicto ? 409 : err.codigo === "validation_error" ? 400 : 422, err.codigo, err.message, undefined, err.detalles);
    }
    if (err instanceof OrderConflictError) throw new ApiError(409, "idempotency_conflict", "Ese pedido ya se guardó con otros datos. Revisa la cola antes de capturarlo otra vez.");
    if (err instanceof FueraDeCoberturaError) throw new ApiError(422, "fuera_de_cobertura", err.message);
    if (err instanceof SucursalCerradaError) throw new ApiError(422, "sucursal_cerrada", err.message);
    if (err instanceof OrderValidationError) throw Errors.validation(err.message);
    if (err instanceof OrderStatusTransitionError) throw rechazar("estado_cambio");
    throw err;
  }
}

async function cuerpo<T>(c: Ctx, esquema: Esquema<T>, maxBytes = 32 * 1024): Promise<T> {
  const r = esquema.validar(await readJsonCapped(c.req.raw, maxBytes));
  if (!r.ok) throw Errors.validation(describirErrores(r.errores));
  return r.valor;
}

const parametro = (c: Ctx, nombre: "propertyId" | "orderId"): string => c.req.param(nombre) ?? "";

function llaveIdempotencia(c: Ctx): string {
  const llave = c.req.header("Idempotency-Key");
  if (!llave || !/^[A-Za-z0-9_-]{8,128}$/.test(llave)) throw Errors.validation("Falta la cabecera Idempotency-Key (8 a 128 letras, números o guiones).");
  return llave;
}

const sinYaEnviado = ({ yaEnviado: _, ...aviso }: AvisoAplicado): AvisoCaptura => aviso;

export function restaurantesOperacionPanelRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  function ruta(nombre: NombreRutaOperacion, permiso: AccionRestaurantes | "repartidor", manejador: (c: Ctx) => Promise<Response>): void {
    const { metodo, patron } = RUTAS_OPERACION[nombre];
    const medios: [MiddlewareHandler<CoreAuthHonoEnv>, MiddlewareHandler<CoreAuthHonoEnv>, MiddlewareHandler<CoreAuthHonoEnv>] = [authMiddleware(deps.env), dbSession(motorPorTramos(deps.engine)), requirePropertyMembership("propertyId")];
    const completo = async (c: Ctx): Promise<Response> => {
      if (permiso === "repartidor") assertVerticalRole(c, REPARTIDOR_ROLES);
      else assertAccion(c, permiso);
      return traducir(() => manejador(c));
    };
    if (metodo === "GET") app.get(patron, ...medios, completo);
    else app.post(patron, ...medios, completo);
  }

  function repos(c: Ctx): { repo: RestaurantesRepository; panel: OperacionPanelRepository } {
    if (!deps.operacionPanelRepo) throw new ApiError(503, "no_disponible", "El panel de operación no está disponible en este despliegue.");
    return { repo: deps.restaurantesRepo(c.get("db")), panel: deps.operacionPanelRepo(c.get("db")) };
  }

  /** Corre en la sesion de SISTEMA (la del agente), en su propia transaccion ya confirmada al volver. La persona ya fue autorizada en la suya. Si para cotizar hay que medir la ruta con un
   *  servicio externo, esa transaccion se revierte, la de la persona se suelta, se mide sin ninguna conexion y se repite con el dato. */
  function enSistema<T>(c: Ctx, fn: (d: { repo: RestaurantesRepository; panel: OperacionPanelRepository; auto: ReturnType<NonNullable<AppDeps["autopilotoRepo"]>> | null; estaDeBaja: (telefono: string, organizationId: string) => Promise<boolean> }) => Promise<T>): Promise<T> {
    const unidad = (db: TenantDbSession) => fn({ repo: deps.restaurantesRepo(db), panel: deps.operacionPanelRepo!(db), auto: deps.autopilotoRepo?.(db) ?? null, estaDeBaja: crearGuardTelefono(db) });
    return sesionConConsultasExternas(deps.engine, { userId: null }, unidad, () => soltarSesion(c.get("db")));
  }

  async function permisos(c: Ctx, repo: RestaurantesRepository): Promise<PermisosTarjeta> {
    const base = { organizationId: c.get("organizationId"), propertyId: parametro(c, "propertyId"), userId: c.get("userId"), verticalRole: c.get("verticalRole") ?? "" };
    return { despachar: await repo.operadorPuede({ ...base, accion: "despachar" }), cancelar: await repo.operadorPuede({ ...base, accion: "cancelar" }) };
  }

  /** El pedido, solo si es de la sucursal de la URL. Uno ajeno responde igual que uno que no existe. */
  async function pedidoDeSucursal(c: Ctx, repo: RestaurantesRepository, orderId: string): Promise<Order> {
    const order = await repo.findOrderById(c.get("organizationId"), orderId);
    if (!order || order.propertyId !== parametro(c, "propertyId")) throw rechazar("no_encontrado", { pedidoId: orderId });
    return order;
  }

  async function repartidoresDeSucursal(c: Ctx) {
    const propertyId = parametro(c, "propertyId");
    return (await deps.coreStaffRepo(c.get("db")).listMembersByVerticalRole(c.get("organizationId"), "repartidor")).filter((m) => !m.propertyIds || m.propertyIds.includes(propertyId));
  }

  const enviarAvisos = (c: Ctx): void => {
    c.get("postCommitTasks").push(() => dispatchWhatsAppVertical(deps, "restaurantes", 5).then(() => undefined));
  };

  // -------------------------------------------------------------------------------------------------------------------------------- captura

  ruta("cotizarPedido", "pedidos.capturar", async (c) => {
    repos(c);
    const entrada = await cuerpo(c, esquemaCotizarPedidoOperador);
    const alcance = alcanceDe(c, entrada.propertyId);
    await cobrarTopeDeCaptura(c, "cotizar", 300);
    return c.json(await enSistema(c, (d) => cotizarCaptura(d, alcance, entrada)));
  });

  /** Tope por persona y por cuenta (10 minutos): cada cotizacion a domicilio puede medir una ruta con un servicio de pago. */
  async function cobrarTopeDeCaptura(c: Ctx, accion: "cotizar" | "capturar", porPersona: number): Promise<void> {
    const agotado = await consumirTopesEnSesionDeSistema(deps, [
      { scope: `operacion-${accion}-persona`, actor: c.get("userId"), maxRequests: porPersona, windowSeconds: 600 },
      { scope: `operacion-${accion}-cuenta`, actor: c.get("organizationId"), maxRequests: porPersona * 6, windowSeconds: 600 },
    ]);
    if (agotado !== null) throw Errors.tooManyRequests("Van muchas cotizaciones seguidas. Espera un momento e inténtalo de nuevo.");
  }

  function alcanceDe(c: Ctx, propertyId: string): AlcanceCaptura {
    if (propertyId !== parametro(c, "propertyId")) throw Errors.validation("propertyId: no coincide con la sucursal de la ruta.");
    return { organizationId: c.get("organizationId"), propertyId };
  }

  ruta("capturarPedido", "pedidos.capturar", async (c) => {
    const { repo, panel } = repos(c);
    const llave = llaveIdempotencia(c);
    const entrada = await cuerpo(c, esquemaCrearPedidoOperador);
    const alcance = alcanceDe(c, entrada.propertyId);
    await assertOperadorPuede(deps, c, alcance.propertyId, "capturar");
    await cobrarTopeDeCaptura(c, "capturar", 120);
    const actor = c.get("userId");
    const confirmarYa = entrada.confirmarYa ?? entrada.canalCaptura === "llamada";
    if (!(await panel.capturaDisponible())) throw new OperacionNoDisponibleError("198");

    // Reintento de la misma captura (mala red): se devuelve el pedido que ya existe, sin volver a validar horario ni precios.
    const previa = await panel.buscarCaptura(alcance.organizationId, llaveGuardada(alcance, actor, llave));
    if (previa) {
      if (previa.huella !== huellaDeCaptura(entrada)) throw new CapturaRechazadaError("idempotency_conflict", "Ese pedido ya se guardó con otros datos. Revisa la cola antes de capturarlo otra vez.");
      const order = await pedidoDeSucursal(c, repo, previa.orderId);
      const r = await confirmarYAvisar(c, repo, order, confirmarYa, previa.avisoWhatsapp === true, false);
      return c.json({ ...respuestaCaptura(r.order, await cotizacionDe(repo, r.order), previa, r.aviso), yaAplicado: true } satisfies RespuestaCrearPedido, 200);
    }

    // Crear el pedido y registrar quien lo capturo es UNA transaccion de sistema (como el agente). Confirmarlo va en la sesion de la persona, para que el
    // historial diga quien lo acepto; si eso fallara, el pedido queda «recibido» en la cola y un reintento con la misma llave lo confirma.
    const recientes = entrada.forzarDuplicado === true ? [] : await pedidosRecientesDelCliente(panel, alcance, entrada.cliente.telefono);
    const creada = await enSistema(c, async (d) => {
      // Quien ya pidio BAJA no recibe avisos aunque el personal marque que acepto: solo el propio cliente la quita (ALTA).
      const dadoDeBaja = entrada.consentimientoWhatsapp.otorgado && (await d.estaDeBaja(entrada.cliente.telefono, alcance.organizationId));
      const r = await crearCaptura(d, alcance, actor, entrada, llave, recientes, dadoDeBaja);
      return dadoDeBaja ? { ...r, bloqueadoPorBaja: true } : r;
    });
    const order = await pedidoDeSucursal(c, repo, creada.order.id);
    if (!creada.yaRegistrada) await repo.registrarAuditoria({ organizationId: alcance.organizationId, actorUserId: actor, action: "pedido.capturado", entityType: "pedido", entityId: order.id, campo: "canal_captura", antes: null, despues: entrada.canalCaptura });
    const { order: final, aviso } = await confirmarYAvisar(c, repo, order, confirmarYa, creada.avisoWhatsapp, creada.bloqueadoPorBaja);
    // La comanda al POS (si la cuenta lo usa) sale igual que la de un pedido del agente; idempotente por pedido y sin efecto en la respuesta.
    c.get("postCommitTasks").push(async () => {
      await deps.engine.withAppSession({ userId: null }, (db) => encolarComandasDePromovidos(softRestaurantComandaDeps(deps, db, deps.restaurantesRepo(db)), [{ ...creada.order, status: final.status }], { cualquierEstadoVivo: true }));
    });
    logEvent(c, "info", "restaurantes_pedido_capturado", { actorUserId: actor, organizationId: alcance.organizationId, orderId: order.id, canalCaptura: entrada.canalCaptura, aviso: aviso.estado });
    return c.json(
      {
        ...respuestaCaptura({ ...final, ...(creada.order.orderNumber !== undefined ? { orderNumber: creada.order.orderNumber } : {}) }, creada.cotizacion, { canalCaptura: entrada.canalCaptura, capturadoPor: actor }, aviso),
        ...(creada.yaRegistrada ? { yaAplicado: true } : {}),
      } satisfies RespuestaCrearPedido,
      creada.yaRegistrada ? 200 : 201,
    );
  });

  async function confirmarYAvisar(c: Ctx, repo: RestaurantesRepository, order: Order, confirmarYa: boolean, conPermiso: boolean, bloqueadoPorBaja: boolean): Promise<{ order: Order; aviso: AvisoCaptura }> {
    const sinPermiso: AvisoCaptura = { estado: "omitido", plantilla: null, motivo: bloqueadoPorBaja ? "baja_whatsapp" : "sin_consentimiento" };
    if (order.status !== "pending") {
      if (order.status === "programado" && conPermiso) return { order, aviso: { estado: "al_confirmar", plantilla: "pedido_confirmado", motivo: null } };
      return { order, aviso: conPermiso ? { estado: "encolado", plantilla: null, motivo: null } : sinPermiso };
    }
    if (!confirmarYa) return { order, aviso: conPermiso ? { estado: "al_confirmar", plantilla: "pedido_confirmado", motivo: null } : sinPermiso };
    let confirmado: Order;
    try {
      confirmado = await changeOrderStatus(repo, order.organizationId, order, "preparando", c.get("db"), { avisarCliente: false });
    } catch (err) {
      if (!(err instanceof OrderStatusTransitionError)) throw err;
      // Alguien lo acepto en el mismo instante (otro toque, otra persona): ese cambio ya aviso al cliente.
      return { order: await pedidoDeSucursal(c, repo, order.id), aviso: conPermiso ? { estado: "encolado", plantilla: null, motivo: null } : sinPermiso };
    }
    const aviso = conPermiso ? sinYaEnviado(await avisarEstado(repo, confirmado)) : sinPermiso;
    if (aviso.estado === "encolado") enviarAvisos(c);
    return { order: confirmado, aviso };
  }

  function respuestaCaptura(order: Order, cotizacion: CotizacionOperador, captura: Pick<CapturaPrevia, "canalCaptura" | "capturadoPor">, aviso: AvisoCaptura): RespuestaCrearPedido {
    return {
      // Un pedido programado aun no esta en cocina: para esta pantalla es uno pendiente de entrar.
      pedido: { id: order.id, numero: order.orderNumber ?? 0, estado: order.status === "programado" ? "pending" : (order.status as RespuestaCrearPedido["pedido"]["estado"]), total: order.total, source: order.source, canalCaptura: captura.canalCaptura, capturadoPor: captura.capturadoPor },
      cotizacion,
      aviso,
    };
  }

  /** Desglose de un pedido ya guardado (reintento): sale del propio pedido, no de volver a cotizar. */
  async function cotizacionDe(repo: RestaurantesRepository, order: Order): Promise<CotizacionOperador> {
    const envio = (repo.listOrderEnvioInfo ? await repo.listOrderEnvioInfo(order.organizationId, [order.id]) : [])[0]?.monto ?? 0;
    const subtotal = Math.round(order.items.reduce((s, i) => s + (i.listPrice ?? i.price) * i.quantity, 0) * 100) / 100;
    return { subtotal, envio, total: order.total, tiempoEstimadoMin: null, descuento: Math.max(0, Math.round((subtotal + envio - order.total) * 100) / 100) };
  }

  ruta("clientePorTelefono", "pedidos.capturar", async (c) => {
    repos(c);
    const telefono = canonicalizeMexicanPhone(c.req.query("telefono") ?? "");
    if (!telefono) throw Errors.validation("telefono: se esperaba un número de México a 10 dígitos.");
    const organizationId = c.get("organizationId");
    const minima = vistaMinimaPii(c);
    const cliente = await enSistema(c, async ({ repo }): Promise<RespuestaClientePorTelefono["cliente"] | null> => {
      const memoria = await repo.getCustomerMemory(organizationId, telefono);
      if (memoria === null) return null;
      if (memoria === undefined) {
        // Base sin la memoria del cliente (049): solo se sabe que existe.
        const basico = await repo.findCustomerByPhone(organizationId, telefono);
        return basico ? { id: basico.id, nombre: minima ? "" : (basico.name ?? "").slice(0, 120), domicilios: [], ultimoPedido: null, gustos: [] } : null;
      }
      const ultimo = memoria.orders[0];
      return {
        id: memoria.customer.id,
        // Quien llama no demostro que el numero es suyo: al personal solo le llegan las colonias, para que el cliente diga su nombre y direccion.
        nombre: minima ? "" : (memoria.customer.name ?? "").slice(0, 120),
        domicilios: memoria.addresses.slice(0, 10).map((a) => ({ id: a.id, texto: minima ? "" : a.address.slice(0, 240), colonia: a.colonia })),
        ultimoPedido: ultimo ? { numero: ultimo.orderNumber ?? 0, creadoEn: new Date(ultimo.createdAt).toISOString(), total: ultimo.total } : null,
        gustos: memoria.preferences.filter((p) => p.status === "activa").slice(0, 10).map((p) => p.value.replace(/_/g, " ").slice(0, 80)),
      };
    });
    if (!cliente) throw Errors.notFound("No hay un cliente con ese teléfono.");
    // Ver nombre y direccion completos queda en la bitacora de accesos, como abrir la ficha del cliente.
    if (!minima) await repos(c).repo.registrarAcceso({ organizationId, propertyId: parametro(c, "propertyId"), actorUserId: c.get("userId"), action: "pii.cliente_ficha", entityId: cliente.id, llave: null });
    return c.json({ cliente } satisfies RespuestaClientePorTelefono);
  });

  // ------------------------------------------------------------------------------------------------------------------------ cola y viajes

  const lecturaAbierta = (c: Ctx, panel: OperacionPanelRepository, estados: readonly string[], ahora: Date) =>
    panel.listar({ organizationId: c.get("organizationId"), propertyId: parametro(c, "propertyId"), estados, desde: new Date(ahora.getTime() - VENTANA_COLA_MS), limite: MAX_COLA });

  ruta("cola", "pedidos.gestionar", async (c) => {
    const { repo, panel } = repos(c);
    const ahora = new Date();
    const { filas } = await lecturaAbierta(c, panel, ESTADOS_COLA, ahora);
    const p = await permisos(c, repo);
    const conteos: Record<string, number> = {};
    for (const f of filas) conteos[f.estado] = (conteos[f.estado] ?? 0) + 1;
    return c.json({ pedidos: filas.map((f) => tarjetaDe(f, ahora.getTime(), p)), conteos, actualizadoEn: ahora.toISOString() } satisfies ColaSalida);
  });

  ruta("marcarListo", "pedidos.gestionar", async (c) => {
    const { repo, panel } = repos(c);
    const order = await pedidoDeSucursal(c, repo, parametro(c, "orderId"));
    const fila = await panel.obtener(order.organizationId, order.id);
    const r = await marcarPedidoListo({ repo, panel, db: c.get("db") }, order, fila?.canal ?? "domicilio");
    if (r.aviso?.estado === "encolado") enviarAvisos(c);
    logEvent(c, "info", "restaurantes_pedido_listo", { actorUserId: c.get("userId"), organizationId: order.organizationId, orderId: order.id, yaAplicado: r.yaAplicado });
    return c.json({ yaAplicado: r.yaAplicado, listoAt: r.listoAt, ...(r.aviso ? { aviso: sinYaEnviado(r.aviso) } : {}) } satisfies ListoSalida);
  });

  ruta("viajes", "viajes.despachar", async (c) => {
    const { repo, panel } = repos(c);
    const ahora = new Date();
    const { filas } = await lecturaAbierta(c, panel, ["preparando", "en_camino", "entregado", "completado"], ahora);
    const aDomicilio = filas.filter((f) => f.canal === "domicilio");
    const p = await permisos(c, repo);
    const tarjeta = (f: FilaOperacion) => tarjetaDe(f, ahora.getTime(), p);
    const disponibilidad = await panel.disponibilidadRepartidores(c.get("organizationId"));
    const miembros = await repartidoresDeSucursal(c);
    const estaDisponible = (id: string): boolean => (disponibilidad.get(id) ?? "disponible") === "disponible";
    const cargas = new Map(
      miembros.map((m) => {
        const suyos = aDomicilio.filter((f) => f.repartidorId === m.userId);
        const salidas = suyos.map((f) => f.salioAt).filter((x): x is string => x !== null).sort();
        return [m.userId, { enCamino: suyos.filter((f) => f.estado === "en_camino").length, ultimaAsignacionAt: salidas.at(-1) ?? null }] as const;
      }),
    );
    const sugerido = sugerirRepartidor(parametro(c, "propertyId"), miembros.filter((m) => estaDisponible(m.userId)).map((m) => ({ userId: m.userId, nombre: m.fullName, propertyIds: m.propertyIds ?? null })), cargas);
    return c.json({
      porSalir: aDomicilio.filter((f) => f.estado === "preparando").slice(0, 100).map(tarjeta),
      enCamino: aDomicilio.filter((f) => f.estado === "en_camino").slice(0, 100).map(tarjeta),
      recientes: aDomicilio
        .filter((f) => (f.estado === "entregado" || f.estado === "completado") && f.entregadoEn !== null)
        .sort((a, b) => b.entregadoEn!.localeCompare(a.entregadoEn!))
        .slice(0, RECIENTES)
        .map(tarjeta),
      repartidores: miembros.slice(0, 50).map((m) => ({ id: m.userId, nombre: m.fullName.slice(0, 120), activos: cargas.get(m.userId)?.enCamino ?? 0, disponible: estaDisponible(m.userId), sugerido: m.userId === sugerido?.repartidorId })),
      puedeDespachar: p.despachar,
      actualizadoEn: ahora.toISOString(),
    } satisfies ViajesSalida);
  });

  ruta("despachar", "viajes.despachar", async (c) => {
    const { repo, panel } = repos(c);
    await assertOperadorPuede(deps, c, parametro(c, "propertyId"), "despachar");
    const e = await cuerpo(c, esquemaDespachoEntrada, 4 * 1024);
    const ids = [...new Set(e.pedidos)];
    if (!(await repartidoresDeSucursal(c)).some((m) => m.userId === e.repartidorId)) throw new ApiError(404, "repartidor_no_encontrado", "Ese repartidor no es de esta sucursal.");
    if (e.forzar !== true && ((await panel.disponibilidadRepartidores(c.get("organizationId"))).get(e.repartidorId) ?? "disponible") !== "disponible") {
      throw new ApiError(422, "repartidor_no_disponible", "Ese repartidor está fuera de turno o en descanso.");
    }
    // Todo el lote en la transaccion del request: el primer pedido que no pueda salir lanza y revierte a los demas. En orden de id para que dos lotes que
    // comparten pedidos se esperen en vez de bloquearse entre si.
    const resultados: DespachoSalida["resultados"][number][] = [];
    for (const id of ids.sort()) {
      const order = await pedidoDeSucursal(c, repo, id);
      if (e.desdeEstado && order.status !== e.desdeEstado && !(order.status === "en_camino" && order.assignedRepartidorId === e.repartidorId)) throw rechazar("estado_cambio", { pedidoId: id });
      try {
        const r = await despacharPedido({ repo, panel, db: c.get("db") }, order, e.repartidorId, e.etaMin);
        const aviso = r.aviso === null || r.aviso.yaEnviado ? "ya_enviado" : r.aviso.estado === "encolado" ? "encolado" : (`omitido:${r.aviso.motivo ?? "no_se_pudo"}` as const);
        resultados.push({ pedidoId: id, resultado: r.resultado, estado: "en_camino", salioAt: r.salioAt, repartidorId: e.repartidorId, aviso });
      } catch (err) {
        if (err instanceof OperacionRechazadaError) throw rechazar(err.codigo, { pedidoId: id });
        throw err;
      }
    }
    if (resultados.some((r) => r.aviso === "encolado")) enviarAvisos(c);
    logEvent(c, "info", "restaurantes_viaje_despachado", { actorUserId: c.get("userId"), organizationId: c.get("organizationId"), repartidorId: e.repartidorId, pedidos: ids.length });
    return c.json({ resultados } satisfies DespachoSalida);
  });

  // ------------------------------------------------------------------------------------------------------------------------------- turno

  async function corteDe(c: Ctx, repo: RestaurantesRepository, turno: TurnoHoy, ahora: Date) {
    const propertyId = parametro(c, "propertyId");
    const { zonaHoraria } = await repo.findBranchZonaHoraria(propertyId);
    return { ...corteDeTurno(turno, ahora, zonaHoraria, (await repo.findBranchPolicy(propertyId)).horario), zona: zonaHoraria };
  }

  ruta("hoy", "turno.ver", async (c) => {
    const { repo, panel } = repos(c);
    const turno = c.req.query("turno") ?? "actual";
    if (!(TURNOS_HOY as readonly string[]).includes(turno)) throw Errors.validation("turno: se esperaba actual o dia.");
    const ahora = new Date();
    const corte = await corteDe(c, repo, turno as TurnoHoy, ahora);
    const lectura = await panel.listar({ organizationId: c.get("organizationId"), propertyId: parametro(c, "propertyId"), ...corte, limite: MAX_TURNO });
    const nombres = new Map((await deps.coreStaffRepo(c.get("db")).listMembersByVerticalRole(c.get("organizationId"), "repartidor")).map((m) => [m.userId, m.fullName] as const));
    const hoy = calcularTurno(lectura, { ...corte, ahoraMs: ahora.getTime(), nombres });
    const { ventas, ticketPromedio, ...operacion } = hoy;
    return c.json({
      ...operacion,
      ...(puedeEjecutar(c.get("verticalRole"), "ventas.ver") ? { ventas, ticketPromedio } : {}),
      corte: { ...hoy.corte, ...(corte.zona ? { zona: corte.zona } : {}) },
    } satisfies OperacionHoy);
  });

  // ---------------------------------------------------------------------------------------------------------------------- repartidor

  async function suPedido(c: Ctx, repo: RestaurantesRepository): Promise<Order> {
    const order = await repo.findAssignedOrderById(c.get("organizationId"), c.get("userId"), parametro(c, "orderId"));
    if (!order) throw new ApiError(404, "not_found", "Ese pedido no existe o no es tuyo.");
    return order;
  }

  /** Sin las columnas de la 090 no hay salida, cobro ni «Deshacer»: la pantalla conserva la vista anterior. */
  function exigirCompleta(completa: boolean): void {
    if (!completa) throw new OperacionNoDisponibleError("090");
  }

  ruta("entregasChofer", "repartidor", async (c) => {
    const { repo, panel } = repos(c);
    const ahora = Date.now();
    const l = await panel.listarDelRepartidor(c.get("organizationId"), c.get("userId"), new Date(ahora - VENTANA_DESHACER_ENTREGA_SEG * 1000));
    exigirCompleta(l.completa);
    const orden = { en_camino: 0, preparando: 1 } as Readonly<Record<string, number>>;
    // Transferencias: el repartidor ve si ya esta verificada (no cobra) o si debe preguntar.
    const porTransferencia = l.filas.filter((f) => f.formaPago === "transferencia").map((f) => f.id);
    const transferencias = new Map((repo.listOrderCobroInfo && porTransferencia.length > 0 ? await repo.listOrderCobroInfo(c.get("organizationId"), porTransferencia) : []).map((i) => [i.orderId, i.pagoTransferenciaEstado]));
    const entregas = l.filas.filter((f) => f.canal === "domicilio").sort((a, b) => (orden[a.estado] ?? 2) - (orden[b.estado] ?? 2)).slice(0, MAX_ENTREGAS_ACTIVAS_CHOFER).map((f) => entregaDe(f, ahora, transferencias.get(f.id) ?? null));
    return c.json({ entregas, actualizadoEn: new Date(ahora).toISOString() } satisfies EntregasChoferSalida);
  });

  ruta("entregar", "repartidor", async (c) => {
    const { repo, panel } = repos(c);
    const e = await cuerpo(c, esquemaEntregarEntrada, 1024);
    const order = await suPedido(c, repo);
    // «Sin monto» en un pedido que se cobra en la puerta significa que no cobro: se guarda 0, no «sin dato» (el turno sumaria el total).
    const cobraEnPuerta = order.paymentMethod !== "tarjeta" && order.paymentMethod !== "transferencia";
    const cobrado = !cobraEnPuerta ? null : e.cobradoMonto === null ? 0 : (e.cobradoMonto ?? null);
    const r = await entregarPedido({ repo, panel, db: c.get("db") }, order, c.get("userId"), cobrado);
    enviarAvisos(c);
    logEvent(c, "info", "restaurantes_entrega_marcada", { actorUserId: c.get("userId"), organizationId: order.organizationId, orderId: order.id, resultado: r.resultado });
    return c.json(r satisfies EntregarSalida);
  });

  ruta("deshacerEntrega", "repartidor", async (c) => {
    const { repo, panel } = repos(c);
    const order = await suPedido(c, repo);
    const r = await deshacerEntregaPedido({ repo, panel, db: c.get("db") }, order, c.get("userId"));
    logEvent(c, "info", "restaurantes_entrega_deshecha", { actorUserId: c.get("userId"), organizationId: order.organizationId, orderId: order.id, resultado: r.resultado });
    return c.json({ resultado: r.resultado, estado: "en_camino", avisoYaEnviado: r.avisoYaEnviado } satisfies DeshacerEntregaSalida);
  });

  ruta("problema", "repartidor", async (c) => {
    const { repo } = repos(c);
    const e = await cuerpo(c, esquemaProblemaEntrada, 4 * 1024);
    const nota = e.nota?.trim() ?? "";
    if (e.motivo === "otro" && nota.length < 3) throw Errors.validation("nota: cuenta qué pasó.");
    const order = await suPedido(c, repo);
    if (order.status === "problema") return c.json({ resultado: "ya_aplicado", estado: "problema" } satisfies ProblemaSalida);
    const texto = e.motivo === "otro" ? nota : `${TEXTO_PROBLEMA[e.motivo]}${nota ? `: ${nota}` : ""}`;
    const actualizado = await changeAssignedOrderStatus(repo, order.organizationId, c.get("userId"), order, "problema", texto, c.get("db"));
    // Mismo aviso y misma clave que la ruta anterior del repartidor: una incidencia nueva avisa; un reintento no duplica.
    try {
      await emitirNotificacion(c.get("db"), { evento: "restaurantes.pedido.incidencia_repartidor", organizationId: order.organizationId, propertyId: order.propertyId, clave: `${order.id}-${new Date().toISOString().slice(0, 16).replace(/\D/g, "")}`, entidadTipo: "order", entidadId: order.id });
    } catch (err) {
      logEvent(c, "warn", "restaurantes_incidencia_aviso_fallido", { organizationId: order.organizationId, error: descripcionSeguraDeError(err) });
    }
    logEvent(c, "info", "restaurantes_entrega_con_problema", { actorUserId: c.get("userId"), organizationId: order.organizationId, orderId: actualizado.id, motivo: e.motivo });
    return c.json({ resultado: "problema", estado: "problema" } satisfies ProblemaSalida);
  });

  ruta("hoyChofer", "repartidor", async (c) => {
    const { repo, panel } = repos(c);
    const { desde } = await corteDe(c, repo, "dia", new Date());
    const l = await panel.listarDelRepartidor(c.get("organizationId"), c.get("userId"), desde);
    const entregados = l.filas.filter((f) => f.estado === "entregado" || f.estado === "completado");
    return c.json({
      entregasHoy: entregados.length,
      enCamino: l.filas.filter((f) => f.estado === "en_camino").length,
      efectivoPorEntregar: l.completa ? Math.round(entregados.reduce((s, f) => s + efectivoDe(f), 0) * 100) / 100 : null,
    } satisfies HoyChoferSalida);
  });

  return app;
}
