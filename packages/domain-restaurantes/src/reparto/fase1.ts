// Reparto fase 1 (migracion 119): configuracion por organizacion, lista de repartidores externos, UN repartidor externo por pedido con ventana de
// desempate, mensaje para el grupo de repartidores, medicion (tiempo a asignacion y a salida), avisos de reparto y vigilancia del agente.
// Todo pasa por las funciones y policies de la 119 (RLS, roles y bitacora en la base). Base SIN la 119: las lecturas devuelven `disponible: false`
// dentro de un SAVEPOINT (42883/42P01/42703) y las escrituras lanzan RepartoNoDisponibleError (503 honesto en la ruta).
import type { TenantDbSession } from "@atiende/core-tenancy";
import { emitirNotificacion, isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import { emitirNotificacionConCorreo } from "../avisos-correo-duenio.ts";
import { diaMerida } from "../alertas-duenio/dia.ts";
import { mensajeGrupoRepartidores } from "./mensaje-grupo.ts";

// ------------------------------------------------------------------------------------------------------------------------------- errores
export class RepartoNoDisponibleError extends Error {
  constructor() {
    super("El reparto con repartidores externos todavía no está disponible en esta base de datos (falta aplicar la migración 119).");
    this.name = "RepartoNoDisponibleError";
  }
}
export class RepartoSinAccesoError extends Error {
  constructor() {
    super("Sin permiso para esta acción de reparto en esta sucursal.");
    this.name = "RepartoSinAccesoError";
  }
}
export class RepartoParametrosError extends Error {
  constructor(mensaje = "Datos de reparto inválidos.") {
    super(mensaje);
    this.name = "RepartoParametrosError";
  }
}
export class RepartoYaAsignadoError extends Error {
  constructor(mensaje = "El pedido ya tiene repartidor asignado y pasó la ventana para cambiarlo. Libérelo antes de asignar otro.") {
    super(mensaje);
    this.name = "RepartoYaAsignadoError";
  }
}
export class RepartoNoEncontradoError extends Error {
  constructor() {
    super("No se encontró el pedido o el repartidor en esta sucursal.");
    this.name = "RepartoNoEncontradoError";
  }
}

function sqlstate(err: unknown): string | undefined {
  return err && typeof err === "object" && "code" in err ? ((err as { code?: unknown }).code as string | undefined) : undefined;
}

const CODIGOS_DE_ESCRITURA = ["42501", "22023", "23505", "P0002"];

/** Traduce el SQLSTATE de una funcion de la 119 a un error del dominio (lo llama el fallback del SAVEPOINT). */
function errorDeReparto(err: unknown, telefonoRepetido = false): never {
  if (isMigrationPendingError(err)) throw new RepartoNoDisponibleError();
  const code = sqlstate(err);
  if (code === "42501") throw new RepartoSinAccesoError();
  if (code === "P0002") throw new RepartoNoEncontradoError();
  if (code === "23505") throw telefonoRepetido ? new RepartoParametrosError("Ese teléfono ya está en la lista de repartidores externos.") : new RepartoYaAsignadoError();
  throw new RepartoParametrosError();
}

function recuperable(err: unknown): boolean {
  return isMigrationPendingError(err) || CODIGOS_DE_ESCRITURA.includes(sqlstate(err) ?? "");
}

function iso(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function numero(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// ------------------------------------------------------------------------------------------------------------------------- configuracion
export interface ConfigReparto {
  /** El mensaje al grupo lleva nombre y direccion del cliente (por omision NO: solo colonia y referencia). */
  readonly mensajeDatosCompletos: boolean;
  /** Segundos despues de la primera asignacion en que se puede cambiar de repartidor. */
  readonly desempateSegundos: number;
  readonly sinRepartidorMin: number;
  readonly noSalioMin: number;
  readonly vigilanciaActiva: boolean;
  readonly agenteSinRespuestaMin: number;
  readonly sinPedidosMin: number;
  /** Minutos de conversacion sin pedido tras los que el agente pasa el chat a una persona; `null` = sin plazo. */
  readonly escalarTrasMin: number | null;
  /** Intentos fallidos seguidos (colonia o «no entiendo») tras los que escala; `null` = los 2 de siempre. */
  readonly escalarTrasIntentos: number | null;
  readonly configurado: boolean;
}

export const CONFIG_REPARTO_POR_OMISION: ConfigReparto = {
  mensajeDatosCompletos: false,
  desempateSegundos: 60,
  sinRepartidorMin: 8,
  noSalioMin: 20,
  vigilanciaActiva: true,
  agenteSinRespuestaMin: 10,
  sinPedidosMin: 90,
  escalarTrasMin: null,
  escalarTrasIntentos: null,
  configurado: false,
};

export type ConfigRepartoInput = Omit<ConfigReparto, "configurado">;

/** Rangos de la base (CHECK de la 119). Puro: lo usan la ruta y los tests. Devuelve el primer error o null. */
export function validarConfigReparto(c: Record<string, unknown>): string | null {
  const entero = (k: string, min: number, max: number, nulo = false): string | null => {
    const v = c[k];
    if (nulo && v === null) return null;
    return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? null : `${k}: se esperaba un entero entre ${min} y ${max}${nulo ? " o null" : ""}.`;
  };
  if (typeof c["mensajeDatosCompletos"] !== "boolean") return "mensajeDatosCompletos: se esperaba un booleano.";
  if (typeof c["vigilanciaActiva"] !== "boolean") return "vigilanciaActiva: se esperaba un booleano.";
  return (
    entero("desempateSegundos", 0, 600) ??
    entero("sinRepartidorMin", 1, 120) ??
    entero("noSalioMin", 5, 180) ??
    entero("agenteSinRespuestaMin", 2, 120) ??
    entero("sinPedidosMin", 15, 720) ??
    entero("escalarTrasMin", 1, 240, true) ??
    entero("escalarTrasIntentos", 1, 10, true)
  );
}

export async function leerConfigReparto(session: TenantDbSession, organizationId: string): Promise<{ readonly disponible: boolean; readonly config: ConfigReparto }> {
  return runWithSavepointFallback<{ readonly disponible: boolean; readonly config: ConfigReparto }>({
    session,
    savepointName: "sp_reparto_config_leer",
    primary: async () => {
      const { rows } = await session.query<Record<string, unknown>>(
        `select mensaje_datos_completos, desempate_segundos, sin_repartidor_min, no_salio_min, vigilancia_activa, agente_sin_respuesta_min, sin_pedidos_min,
                escalar_tras_min, escalar_tras_intentos
           from restaurantes.reparto_config where organization_id = $1::uuid;`,
        [organizationId],
      );
      const r = rows[0];
      if (!r) return { disponible: true, config: CONFIG_REPARTO_POR_OMISION };
      return {
        disponible: true,
        config: {
          mensajeDatosCompletos: r["mensaje_datos_completos"] === true,
          desempateSegundos: Number(r["desempate_segundos"]),
          sinRepartidorMin: Number(r["sin_repartidor_min"]),
          noSalioMin: Number(r["no_salio_min"]),
          vigilanciaActiva: r["vigilancia_activa"] === true,
          agenteSinRespuestaMin: Number(r["agente_sin_respuesta_min"]),
          sinPedidosMin: Number(r["sin_pedidos_min"]),
          escalarTrasMin: numero(r["escalar_tras_min"]),
          escalarTrasIntentos: numero(r["escalar_tras_intentos"]),
          configurado: true,
        },
      };
    },
    isRecoverable: (err) => isMigrationPendingError(err),
    fallback: async () => ({ disponible: false, config: CONFIG_REPARTO_POR_OMISION }),
  });
}

export async function guardarConfigReparto(session: TenantDbSession, organizationId: string, c: ConfigRepartoInput): Promise<void> {
  await runWithSavepointFallback<void>({
    session,
    savepointName: "sp_reparto_config_guardar",
    primary: async () => {
      await session.query(`select restaurantes.reparto_guardar_config($1::uuid, $2::boolean, $3::int, $4::int, $5::int, $6::boolean, $7::int, $8::int, $9::int, $10::int);`, [
        organizationId,
        c.mensajeDatosCompletos,
        c.desempateSegundos,
        c.sinRepartidorMin,
        c.noSalioMin,
        c.vigilanciaActiva,
        c.agenteSinRespuestaMin,
        c.sinPedidosMin,
        c.escalarTrasMin,
        c.escalarTrasIntentos,
      ]);
    },
    isRecoverable: recuperable,
    fallback: async (err) => errorDeReparto(err),
  });
}

// ------------------------------------------------------------------------------------------------------------- repartidores externos
export interface RepartidorExterno {
  readonly id: string;
  readonly nombre: string;
  readonly telefono: string;
  readonly proveedor: string | null;
  readonly activo: boolean;
}

export async function listarRepartidoresExternos(session: TenantDbSession, organizationId: string): Promise<{ readonly disponible: boolean; readonly repartidores: readonly RepartidorExterno[] }> {
  return runWithSavepointFallback<{ readonly disponible: boolean; readonly repartidores: readonly RepartidorExterno[] }>({
    session,
    savepointName: "sp_reparto_externos_listar",
    primary: async () => {
      const { rows } = await session.query<{ id: string; nombre: string; telefono: string; proveedor: string | null; activo: boolean }>(
        `select id, nombre, telefono, proveedor, activo from restaurantes.repartidor_externo where organization_id = $1::uuid order by activo desc, nombre limit 200;`,
        [organizationId],
      );
      return { disponible: true, repartidores: rows.map((r) => ({ id: r.id, nombre: r.nombre, telefono: r.telefono, proveedor: r.proveedor ?? null, activo: r.activo === true })) };
    },
    isRecoverable: (err) => isMigrationPendingError(err),
    fallback: async () => ({ disponible: false, repartidores: [] }),
  });
}

export async function guardarRepartidorExterno(
  session: TenantDbSession,
  organizationId: string,
  r: { readonly id: string | null; readonly nombre: string; readonly telefono: string; readonly proveedor: string | null; readonly activo: boolean },
): Promise<string> {
  return runWithSavepointFallback<string>({
    session,
    savepointName: "sp_reparto_externo_guardar",
    primary: async () => {
      const { rows } = await session.query<{ id: string }>(`select restaurantes.reparto_guardar_repartidor_externo($1::uuid, $2::uuid, $3, $4, $5, $6::boolean) as id;`, [
        organizationId,
        r.id,
        r.nombre,
        r.telefono,
        r.proveedor,
        r.activo,
      ]);
      return String(rows[0]?.id ?? "");
    },
    isRecoverable: recuperable,
    fallback: async (err) => errorDeReparto(err, true),
  });
}

// ------------------------------------------------------------------------------------------------------------------- asignacion
export interface AsignacionReparto {
  readonly repartidorExternoId: string | null;
  readonly nombre: string;
  readonly telefono: string;
  readonly primeraAsignacionAt: string;
  readonly asignadoAt: string;
  /** Hasta cuando se puede cambiar de repartidor sin liberar. */
  readonly desempateHasta: string;
}

export type ResultadoAsignacion = "asignado" | "reasignado" | "sin_cambio";

function asignacionDeFila(r: Record<string, unknown>): AsignacionReparto {
  return {
    repartidorExternoId: (r["repartidor_externo_id"] as string | null) ?? null,
    nombre: String(r["nombre"]),
    telefono: String(r["telefono"]),
    primeraAsignacionAt: iso(r["primera_asignacion_at"]) ?? "",
    asignadoAt: iso(r["asignado_at"]) ?? "",
    desempateHasta: iso(r["desempate_hasta"]) ?? "",
  };
}

export async function asignarRepartidorExterno(
  session: TenantDbSession,
  ids: { readonly organizationId: string; readonly propertyId: string; readonly orderId: string },
  repartidor: { readonly repartidorExternoId: string } | { readonly nombre: string; readonly telefono: string },
): Promise<{ readonly resultado: ResultadoAsignacion; readonly asignacion: AsignacionReparto }> {
  const externo = "repartidorExternoId" in repartidor ? repartidor.repartidorExternoId : null;
  const nombre = "nombre" in repartidor ? repartidor.nombre : null;
  const telefono = "telefono" in repartidor ? repartidor.telefono : null;
  return runWithSavepointFallback({
    session,
    savepointName: "sp_reparto_asignar",
    primary: async () => {
      const { rows } = await session.query<Record<string, unknown>>(
        `select repartidor_externo_id, nombre, telefono, primera_asignacion_at, asignado_at, desempate_hasta, resultado
           from restaurantes.reparto_asignar($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6);`,
        [ids.organizationId, ids.propertyId, ids.orderId, externo, nombre, telefono],
      );
      const r = rows[0];
      if (!r) throw new RepartoNoEncontradoError();
      return { resultado: String(r["resultado"]) as ResultadoAsignacion, asignacion: asignacionDeFila(r) };
    },
    isRecoverable: recuperable,
    fallback: async (err) => errorDeReparto(err),
  });
}

export async function liberarRepartidorExterno(session: TenantDbSession, ids: { readonly organizationId: string; readonly propertyId: string; readonly orderId: string }): Promise<boolean> {
  return runWithSavepointFallback<boolean>({
    session,
    savepointName: "sp_reparto_liberar",
    primary: async () => {
      const { rows } = await session.query<{ liberado: boolean }>(`select restaurantes.reparto_liberar($1::uuid, $2::uuid, $3::uuid) as liberado;`, [ids.organizationId, ids.propertyId, ids.orderId]);
      return rows[0]?.liberado === true;
    },
    isRecoverable: recuperable,
    fallback: async (err) => errorDeReparto(err),
  });
}

export interface RepartoPedido {
  readonly disponible: boolean;
  /** Texto listo para pegar en el grupo; `null` sin la 119. */
  readonly mensaje: string | null;
  readonly datosCompletos: boolean;
  readonly asignacion: AsignacionReparto | null;
  /** El pedido admite repartidor externo (a domicilio y abierto). */
  readonly admiteRepartidor: boolean;
}

const ESTADOS_CERRADOS = new Set(["entregado", "completado", "cancelado", "no_recogido"]);

/** Mensaje para el grupo y asignacion vigente de un pedido. El nombre y la direccion los decide la base segun la organizacion. */
export async function leerRepartoPedido(session: TenantDbSession, ids: { readonly organizationId: string; readonly propertyId: string; readonly orderId: string }): Promise<RepartoPedido> {
  return runWithSavepointFallback<RepartoPedido>({
    session,
    savepointName: "sp_reparto_pedido_leer",
    primary: async () => {
      const { rows } = await session.query<Record<string, unknown>>(`select * from restaurantes.reparto_datos_mensaje($1::uuid, $2::uuid, $3::uuid);`, [ids.organizationId, ids.propertyId, ids.orderId]);
      const d = rows[0];
      if (!d) throw new RepartoNoEncontradoError();
      const { rows: asignaciones } = await session.query<Record<string, unknown>>(
        `select repartidor_externo_id, nombre, telefono, primera_asignacion_at, asignado_at, desempate_hasta from restaurantes.asignacion_reparto
          where order_id = $1::uuid and organization_id = $2::uuid;`,
        [ids.orderId, ids.organizationId],
      );
      // Envio cobrado (migracion 115): lectura aparte con su propio SAVEPOINT y de mejor esfuerzo. Sin la 115 (42703) o ante cualquier fallo de esta
      // lectura el mensaje sale sin renglon de envio: es un dato informativo y nunca debe tumbar el mensaje para el grupo.
      const costoEnvio = await runWithSavepointFallback<number | null>({
        session,
        savepointName: "sp_reparto_pedido_envio",
        primary: async () => {
          const { rows: envio } = await session.query<{ cargo_envio: string | null }>(
            `select cargo_envio from restaurantes.orders where id = $1::uuid and organization_id = $2::uuid;`,
            [ids.orderId, ids.organizationId],
          );
          return numero(envio[0]?.cargo_envio ?? null);
        },
        isRecoverable: () => true,
        fallback: async () => null,
      });
      const mensaje = mensajeGrupoRepartidores({
        marca: String(d["marca"] ?? ""),
        folio: numero(d["order_number"]),
        colonia: (d["colonia"] as string | null) ?? null,
        referencia: (d["referencia"] as string | null) ?? null,
        formaPago: (d["forma_pago"] as string | null) ?? null,
        pagoTransferenciaEstado: (d["pago_transferencia_estado"] as string | null) ?? null,
        total: numero(d["total"]) ?? 0,
        pagaCon: numero(d["paga_con"]),
        costoEnvio,
        clienteNombre: (d["cliente_nombre"] as string | null) ?? null,
        clienteDireccion: (d["cliente_direccion"] as string | null) ?? null,
      });
      const estado = String(d["estado"] ?? "");
      return {
        disponible: true,
        mensaje,
        datosCompletos: d["datos_completos"] === true,
        asignacion: asignaciones[0] ? asignacionDeFila(asignaciones[0]) : null,
        admiteRepartidor: d["canal"] !== "recoger" && !ESTADOS_CERRADOS.has(estado),
      };
    },
    isRecoverable: (err) => isMigrationPendingError(err) || ["42501", "P0002"].includes(sqlstate(err) ?? "") || err instanceof RepartoNoEncontradoError,
    fallback: async (err) => {
      if (isMigrationPendingError(err)) return { disponible: false, mensaje: null, datosCompletos: false, asignacion: null, admiteRepartidor: false };
      if (sqlstate(err) === "42501") throw new RepartoSinAccesoError();
      throw new RepartoNoEncontradoError();
    },
  });
}

// ------------------------------------------------------------------------------------------------------------------------- medicion
export interface MedicionPedido {
  readonly orderId: string;
  readonly folio: number | null;
  /** Minutos desde que el pedido entro a cocina (o se creo) hasta la primera asignacion. */
  readonly asignacionMin: number | null;
  /** Minutos desde la primera asignacion hasta que salio. */
  readonly salidaMin: number | null;
}

export interface MetricasReparto {
  readonly disponible: boolean;
  readonly pedidos: readonly MedicionPedido[];
  readonly promedioAsignacionMin: number | null;
  readonly promedioSalidaMin: number | null;
}

function minutosEntre(desde: unknown, hasta: unknown): number | null {
  const a = iso(desde);
  const b = iso(hasta);
  if (!a || !b) return null;
  const m = (Date.parse(b) - Date.parse(a)) / 60_000;
  return m >= 0 ? Math.round(m * 10) / 10 : null;
}

function promedio(valores: readonly (number | null)[]): number | null {
  const v = valores.filter((x): x is number => x !== null);
  return v.length === 0 ? null : Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10;
}

/** Puro: medicion por pedido y promedios (los tiempos negativos o sin dato quedan fuera del promedio). */
export function resumirMetricasReparto(filas: readonly Record<string, unknown>[]): Omit<MetricasReparto, "disponible"> {
  const pedidos = filas.map((r) => ({
    orderId: String(r["order_id"]),
    folio: numero(r["order_number"]),
    asignacionMin: minutosEntre(r["promovido_at"] ?? r["created_at"], r["primera_asignacion_at"]),
    salidaMin: minutosEntre(r["primera_asignacion_at"], r["salio_at"]),
  }));
  return { pedidos, promedioAsignacionMin: promedio(pedidos.map((p) => p.asignacionMin)), promedioSalidaMin: promedio(pedidos.map((p) => p.salidaMin)) };
}

/** Pedidos con repartidor externo de la sucursal desde `desde` (lectura con RLS de quien consulta). */
export async function leerMetricasReparto(session: TenantDbSession, ids: { readonly organizationId: string; readonly propertyId: string; readonly desde: Date }): Promise<MetricasReparto> {
  return runWithSavepointFallback<MetricasReparto>({
    session,
    savepointName: "sp_reparto_metricas",
    primary: async () => {
      const { rows } = await session.query<Record<string, unknown>>(
        `select a.order_id, o.order_number, o.created_at, o.promovido_at, o.salio_at, a.primera_asignacion_at
           from restaurantes.asignacion_reparto a
           join restaurantes.orders o on o.id = a.order_id and o.organization_id = a.organization_id
          where a.organization_id = $1::uuid and a.property_id = $2::uuid and a.primera_asignacion_at >= $3::timestamptz
          order by a.primera_asignacion_at desc
          limit 200;`,
        [ids.organizationId, ids.propertyId, ids.desde.toISOString()],
      );
      return { disponible: true, ...resumirMetricasReparto(rows) };
    },
    isRecoverable: (err) => isMigrationPendingError(err),
    fallback: async () => ({ disponible: false, pedidos: [], promedioAsignacionMin: null, promedioSalidaMin: null }),
  });
}

// ------------------------------------------------------------------------------------------------------------- vigilancia del agente
export type EstadoVigilancia = "sin_canal" | "pausada" | "ok" | "alerta";

export interface VigilanciaAgente {
  readonly disponible: boolean;
  readonly estado: EstadoVigilancia;
  readonly pendientesAtrasados: number;
  readonly ultimoMensajeAt: string | null;
  readonly ultimaRespuestaAt: string | null;
  readonly ultimoPedidoAt: string | null;
  readonly agenteSinRespuestaMin: number;
  readonly sinPedidosMin: number;
}

/** Puro. Sin canal de WhatsApp conectado no hay alarma: «sin canal». */
export function estadoVigilancia(f: { readonly canalConectado: boolean; readonly vigilanciaActiva: boolean; readonly pendientesAtrasados: number }): EstadoVigilancia {
  if (!f.canalConectado) return "sin_canal";
  if (!f.vigilanciaActiva) return "pausada";
  return f.pendientesAtrasados > 0 ? "alerta" : "ok";
}

const VIGILANCIA_NO_DISPONIBLE: VigilanciaAgente = {
  disponible: false,
  estado: "sin_canal",
  pendientesAtrasados: 0,
  ultimoMensajeAt: null,
  ultimaRespuestaAt: null,
  ultimoPedidoAt: null,
  agenteSinRespuestaMin: CONFIG_REPARTO_POR_OMISION.agenteSinRespuestaMin,
  sinPedidosMin: CONFIG_REPARTO_POR_OMISION.sinPedidosMin,
};

export async function leerVigilanciaAgente(session: TenantDbSession, organizationId: string): Promise<VigilanciaAgente> {
  return runWithSavepointFallback<VigilanciaAgente>({
    session,
    savepointName: "sp_agente_vigilancia_estado",
    primary: async () => {
      const { rows } = await session.query<Record<string, unknown>>(`select * from restaurantes.agente_vigilancia_estado($1::uuid);`, [organizationId]);
      const r = rows[0];
      if (!r) return VIGILANCIA_NO_DISPONIBLE;
      const pendientesAtrasados = numero(r["pendientes_atrasados"]) ?? 0;
      return {
        disponible: true,
        estado: estadoVigilancia({ canalConectado: r["canal_conectado"] === true, vigilanciaActiva: r["vigilancia_activa"] !== false, pendientesAtrasados }),
        pendientesAtrasados,
        ultimoMensajeAt: iso(r["ultimo_mensaje_at"]),
        ultimaRespuestaAt: iso(r["ultima_respuesta_at"]),
        ultimoPedidoAt: iso(r["ultimo_pedido_at"]),
        agenteSinRespuestaMin: numero(r["agente_sin_respuesta_min"]) ?? CONFIG_REPARTO_POR_OMISION.agenteSinRespuestaMin,
        sinPedidosMin: numero(r["sin_pedidos_min"]) ?? CONFIG_REPARTO_POR_OMISION.sinPedidosMin,
      };
    },
    isRecoverable: (err) => isMigrationPendingError(err) || sqlstate(err) === "42501",
    fallback: async (err) => {
      if (sqlstate(err) === "42501") throw new RepartoSinAccesoError();
      return VIGILANCIA_NO_DISPONIBLE;
    },
  });
}

// ---------------------------------------------------------------------------------------------------------------- barridos (tick)
export interface ResultadoBarrido {
  readonly disponible: boolean;
  readonly candidatos: number;
  readonly emitidas: number;
  readonly sinNuevas: number;
  readonly errores: number;
}

/** Eventos del catalogo que emite este modulo (la base devuelve el tipo; solo estos se emiten). */
const EVENTOS_REPARTO = new Set(["restaurantes.reparto.sin_repartidor", "restaurantes.reparto.no_salio"]);
const EVENTOS_VIGILANCIA = new Set(["restaurantes.agente.sin_respuesta", "restaurantes.agente.sin_pedidos"]);

const SIN_BARRIDO: ResultadoBarrido = { disponible: false, candidatos: 0, emitidas: 0, sinNuevas: 0, errores: 0 };

async function leerCandidatos(session: TenantDbSession, savepointName: string, sql: string, now: Date): Promise<{ readonly disponible: boolean; readonly filas: readonly Record<string, unknown>[] }> {
  return runWithSavepointFallback<{ readonly disponible: boolean; readonly filas: readonly Record<string, unknown>[] }>({
    session,
    savepointName,
    primary: async () => ({ disponible: true, filas: (await session.query<Record<string, unknown>>(sql, [now.toISOString()])).rows }),
    isRecoverable: (err) => isMigrationPendingError(err),
    fallback: async () => ({ disponible: false, filas: [] }),
  });
}

/** Avisos de reparto (sesion de sistema): pedido listo sin repartidor y pedido que no sale. Uno por pedido y tipo (clave = id del pedido). */
export async function barrerAvisosReparto(session: TenantDbSession, options: { readonly now: Date }): Promise<ResultadoBarrido> {
  const lectura = await leerCandidatos(
    session,
    "sp_reparto_avisos_candidatos",
    `select tipo, organization_id, property_id, order_id, order_number, minutos from restaurantes.reparto_avisos_candidatos($1::timestamptz);`,
    options.now,
  );
  if (!lectura.disponible) return SIN_BARRIDO;
  let emitidas = 0;
  let sinNuevas = 0;
  let errores = 0;
  for (const c of lectura.filas) {
    if (!EVENTOS_REPARTO.has(String(c["tipo"]))) {
      errores += 1;
      continue;
    }
    const r = await emitirNotificacion(session, {
      evento: String(c["tipo"]),
      organizationId: String(c["organization_id"]),
      propertyId: String(c["property_id"]),
      clave: String(c["order_id"]),
      parametros: { numero: numero(c["order_number"]) ?? 0, minutos: numero(c["minutos"]) ?? 0 },
      entidadTipo: "pedido",
      entidadId: String(c["order_id"]),
    });
    if (r.estado === "emitida") emitidas += 1;
    else if (r.estado === "sin_nuevas" || r.estado === "no_disponible") sinNuevas += 1;
    else errores += 1;
  }
  return { disponible: true, candidatos: lectura.filas.length, emitidas, sinNuevas, errores };
}

/** Hora de Merida `AAAA-MM-DDTHH` para el dedupe horario de la vigilancia. */
function horaMerida(now: Date): string {
  const hora = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Merida", hour: "2-digit", hourCycle: "h23" }).format(now);
  return `${diaMerida(now)}T${hora}`;
}

/** Vigilancia del agente (sesion de sistema): el agente dejo de contestar o no entran pedidos en horario normal. A lo sumo una por organizacion, tipo y hora de Merida. */
export async function barrerVigilanciaAgente(session: TenantDbSession, options: { readonly now: Date }): Promise<ResultadoBarrido> {
  const lectura = await leerCandidatos(session, "sp_agente_vigilancia_candidatos", `select tipo, organization_id, minutos, cantidad from restaurantes.agente_vigilancia_candidatos($1::timestamptz);`, options.now);
  if (!lectura.disponible) return SIN_BARRIDO;
  const hora = horaMerida(options.now);
  let emitidas = 0;
  let sinNuevas = 0;
  let errores = 0;
  for (const c of lectura.filas) {
    if (!EVENTOS_VIGILANCIA.has(String(c["tipo"]))) {
      errores += 1;
      continue;
    }
    const r = await emitirNotificacionConCorreo(session, {
      evento: String(c["tipo"]),
      organizationId: String(c["organization_id"]),
      clave: hora,
      parametros: { minutos: numero(c["minutos"]) ?? 0, cantidad: numero(c["cantidad"]) ?? 0 },
    });
    if (r.estado === "emitida") emitidas += 1;
    else if (r.estado === "sin_nuevas" || r.estado === "no_disponible") sinNuevas += 1;
    else errores += 1;
  }
  return { disponible: true, candidatos: lectura.filas.length, emitidas, sinNuevas, errores };
}

// ------------------------------------------------------------------------------------------------------------- escalacion del agente
export interface UmbralesEscalacionAgente {
  readonly minutos: number | null;
  readonly intentos: number | null;
}

/** Sesion de sistema (turno del agente): plazo para pasar el chat a una persona. `null` sin la 119 o sin fila (comportamiento de siempre). */
export async function leerUmbralesEscalacionAgente(session: TenantDbSession, organizationId: string): Promise<UmbralesEscalacionAgente | null> {
  return runWithSavepointFallback<UmbralesEscalacionAgente | null>({
    session,
    savepointName: "sp_reparto_umbrales_escalacion",
    primary: async () => {
      const { rows } = await session.query<{ escalar_tras_min: number | null; escalar_tras_intentos: number | null }>(
        `select escalar_tras_min, escalar_tras_intentos from restaurantes.reparto_umbrales_escalacion($1::uuid);`,
        [organizationId],
      );
      const r = rows[0];
      return r ? { minutos: numero(r.escalar_tras_min), intentos: numero(r.escalar_tras_intentos) } : null;
    },
    isRecoverable: (err) => isMigrationPendingError(err) || sqlstate(err) === "42501",
    fallback: async () => null,
  });
}
