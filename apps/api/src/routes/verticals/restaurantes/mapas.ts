// Mapas, rastreo de repartidores y buscador global (migracion 112; contratos completos en docs/MAPAS-Y-RASTREO.md).
//   POST /v1/restaurantes/:propertyId/repartidor/ubicacion                               ping del GPS (solo repartidor; tope de 1 cada 10 s en la base)
//   GET  /v1/restaurantes/:propertyId/repartidor/paradas                                 destino y sucursal de sus paradas abiertas (solo repartidor)
//   GET  /v1/restaurantes/:propertyId/admin/mapas/en-vivo                                pedidos abiertos + repartidores con su ultima ubicacion
//   GET  /v1/restaurantes/:propertyId/admin/mapas/resumen?alcance=sucursal|cuenta         resumen en vivo del dia de negocio
//   GET  /v1/restaurantes/:propertyId/admin/mapas/pedidos/:orderId/linea-de-tiempo       marcas del pedido + historial de estados
//   GET  /v1/restaurantes/:propertyId/admin/mapas/calor?desde&hasta&precision&alcance     entregas por celda, sin datos personales
//   GET  /v1/restaurantes/:propertyId/admin/buscar?q=                                    Ctrl K: clientes (telefono enmascarado), pedidos y productos
// La base es la autoridad (funciones definer y RLS con 42501); esta capa valida entradas, exige el rol y traduce.
// Cuenta marcada como demo (037): en vivo, resumen y linea de tiempo suman recorridos calculados con la hora, siempre con `demostracion: true`
// y solo si la pantalla los pide con `?demostracion=1` (la que pinta la etiqueta).
// Base SIN la 112: las lecturas responden `disponible: false` (200) y el ping 503 honesto. Un dato ausente viaja como null, nunca como 0 ni como un punto inventado.
import { Hono } from "hono";
import type { Context } from "hono";
import { ApiError, assertVerticalRole, authMiddleware, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { BUSCAR_MAX_POR_TIPO, MANAGER_ROLES, MAX_RECORRIDOS_DEMO, MapasRechazadoError, REPARTIDOR_ROLES, conRecorridosDemo, esDemo, lineaConDemo, puedeEjecutar, resumenConDemo, INTERVALO_MIN_PING_S } from "@atiende/domain-restaurantes";
import type { LecturaMapas, MapasRepository, OperacionEnVivo, UbicacionNueva } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import type { AppDeps } from "../../../deps.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_DISPONIBLE = "Mapas y rastreo todavía no están disponibles en esta base de datos (falta aplicar la migración 112).";
const CAMPOS_PING = new Set(["lat", "lng", "precisionM", "rumbo", "velocidadMps", "recordedAt", "orderId"]);
/** Ventana que acepta la base para `recordedAt` (CHECK de repartidor_ubicacion): hasta 10 min atras (ping guardado sin red) y 1 min adelante. */
const PING_ATRAS_MS = 10 * 60 * 1000;
const PING_ADELANTE_MS = 60 * 1000;
const CALOR_DIAS_POR_OMISION = 30;
const CALOR_DIAS_MAX = 366;

function repoMapas(deps: AppDeps, c: Context<CoreAuthHonoEnv>): MapasRepository {
  if (!deps.mapasRepo) throw Errors.serviceUnavailable("Mapas y rastreo no están disponibles en este despliegue.");
  return deps.mapasRepo(c.get("db"));
}

/** Operacion en vivo con las motos de demostracion; null si la cuenta NO es de demostracion (la lectura real se usa tal cual). Solo para la pantalla
 *  que lo pide con `?demostracion=1`, que es la que pinta la etiqueta: una que no la conozca nunca recibe un recorrido sin decir que es de ejemplo. */
async function vivoDemo(deps: AppDeps, c: Context<CoreAuthHonoEnv>, propertyId: string, lectura?: OperacionEnVivo): Promise<{ readonly vivo: OperacionEnVivo; readonly enCaminoReales: number } | null> {
  const organizationId = c.get("organizationId");
  if (c.req.query("demostracion") !== "1") return null;
  if (!(await esDemo(deps.demoRepo?.(c.get("db")), organizationId))) return null;
  const repo = repoMapas(deps, c);
  let real = lectura;
  if (!real) {
    const l = await repo.operacionEnVivo(organizationId, propertyId);
    if (!l.disponible) return null;
    real = l.valor;
  }
  const enCaminoReales = real.pedidos.filter((p) => p.estado === "en_camino").length;
  const relleno = enCaminoReales > 0 ? [] : await repo.pedidosDeDemostracion(organizationId, propertyId, MAX_RECORRIDOS_DEMO * 2);
  return { vivo: conRecorridosDemo(real, relleno, Date.now()), enCaminoReales };
}

async function conRechazos<T>(fn: () => Promise<T>, sinAcceso: string): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof MapasRechazadoError) throw err.motivo === "sin_acceso" ? Errors.forbidden(sinAcceso) : Errors.validation(err.message);
    throw err;
  }
}

function respuesta<T extends object>(l: LecturaMapas<T>): Record<string, unknown> {
  return l.disponible ? { disponible: true, ...l.valor } : { disponible: false, motivo: NO_DISPONIBLE };
}

function numeroOpcional(raw: unknown, campo: string, min: number, max: number, maxExclusivo = false): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < min || (maxExclusivo ? raw >= max : raw > max)) {
    throw Errors.validation(`${campo} debe ser un número entre ${min} y ${max}${maxExclusivo ? " (sin incluirlo)" : ""}.`);
  }
  return raw;
}

/** Valida el cuerpo del ping. Exportada para pruebas unitarias. */
export function leerPing(raw: unknown, ahoraMs: number): Omit<UbicacionNueva, "organizationId" | "propertyId"> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Errors.validation("Se esperaba un objeto { lat, lng, ... }.");
  const cuerpo = raw as Record<string, unknown>;
  const extra = Object.keys(cuerpo).find((k) => !CAMPOS_PING.has(k));
  if (extra) throw Errors.validation(`Campo no admitido: ${extra}.`);
  const lat = numeroOpcional(cuerpo.lat, "lat", -90, 90);
  const lng = numeroOpcional(cuerpo.lng, "lng", -180, 180);
  if (lat === null || lng === null) throw Errors.validation("lat y lng son obligatorios.");
  if (lat === 0 && lng === 0) throw Errors.validation("La ubicación 0,0 no es válida (el GPS no tiene señal).");
  let recordedAt: string | null = null;
  if (cuerpo.recordedAt !== undefined && cuerpo.recordedAt !== null) {
    const ms = typeof cuerpo.recordedAt === "string" ? Date.parse(cuerpo.recordedAt) : Number.NaN;
    if (!Number.isFinite(ms)) throw Errors.validation("recordedAt debe ser una fecha ISO 8601.");
    if (ms < ahoraMs - PING_ATRAS_MS || ms > ahoraMs + PING_ADELANTE_MS) throw Errors.validation("recordedAt fuera de ventana: se aceptan pings de hasta 10 minutos atrás.");
    recordedAt = new Date(ms).toISOString();
  }
  let orderId: string | null = null;
  if (cuerpo.orderId !== undefined && cuerpo.orderId !== null) {
    if (typeof cuerpo.orderId !== "string" || !UUID_RE.test(cuerpo.orderId)) throw Errors.validation("orderId debe ser un UUID.");
    orderId = cuerpo.orderId;
  }
  return {
    lat,
    lng,
    precisionM: numeroOpcional(cuerpo.precisionM, "precisionM", 0, 100000),
    rumbo: numeroOpcional(cuerpo.rumbo, "rumbo", 0, 360, true),
    velocidadMps: numeroOpcional(cuerpo.velocidadMps, "velocidadMps", 0, 100),
    recordedAt,
    orderId,
  };
}

function leerAlcance(raw: string | undefined): "sucursal" | "cuenta" {
  if (raw === undefined || raw === "" || raw === "sucursal") return "sucursal";
  if (raw === "cuenta") return "cuenta";
  throw Errors.validation("alcance debe ser sucursal o cuenta.");
}

function leerFecha(raw: string | undefined, campo: string, porOmision: number): number {
  if (raw === undefined || raw === "") return porOmision;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw Errors.validation(`${campo} debe ser una fecha ISO 8601.`);
  return ms;
}

export function restaurantesMapasRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const ping = "/v1/restaurantes/:propertyId/repartidor/ubicacion";
  const base = "/v1/restaurantes/:propertyId/admin/mapas";
  const buscar = "/v1/restaurantes/:propertyId/admin/buscar";
  const paradas = "/v1/restaurantes/:propertyId/repartidor/paradas";
  for (const path of [ping, paradas, `${base}/en-vivo`, `${base}/resumen`, `${base}/pedidos/:orderId/linea-de-tiempo`, `${base}/calor`, `${base}/carga-cocina`, buscar]) {
    app.use(path, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  }

  app.post(ping, async (c) => {
    assertVerticalRole(c, REPARTIDOR_ROLES);
    const datos = leerPing(await readJsonCapped<unknown>(c.req.raw, 1024), Date.now());
    const resultado = await conRechazos(
      () => repoMapas(deps, c).registrarUbicacion({ organizationId: c.get("organizationId"), propertyId: c.req.param("propertyId"), ...datos }),
      "Solo puedes compartir tu ubicación durante tu turno o con un pedido asignado de esta sucursal.",
    );
    if (resultado === "no_disponible") throw Errors.serviceUnavailable(NO_DISPONIBLE);
    if (resultado === "muy_frecuente") {
      throw new ApiError(429, "too_many_requests", `Ubicación demasiado frecuente: manda una cada ${INTERVALO_MIN_PING_S} segundos o más.`, { "Retry-After": String(INTERVALO_MIN_PING_S) });
    }
    return c.json({ resultado, siguienteEnS: INTERVALO_MIN_PING_S }, 201);
  });

  app.get(paradas, async (c) => {
    assertVerticalRole(c, REPARTIDOR_ROLES);
    c.header("Cache-Control", "no-store");
    const lectura = await repoMapas(deps, c).paradasRepartidor(c.get("organizationId"), c.get("userId"));
    return c.json(lectura.disponible ? { disponible: true, paradas: lectura.valor } : { disponible: false, motivo: NO_DISPONIBLE });
  });

  app.get(`${base}/en-vivo`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const propertyId = c.req.param("propertyId");
    const lectura = await conRechazos(() => repoMapas(deps, c).operacionEnVivo(c.get("organizationId"), propertyId), "Sin acceso a esta sucursal.");
    const demo = lectura.disponible ? await vivoDemo(deps, c, propertyId, lectura.valor) : null;
    return c.json(respuesta(demo ? { disponible: true, valor: demo.vivo } : lectura));
  });

  app.get(`${base}/resumen`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const alcance = leerAlcance(c.req.query("alcance"));
    const propertyIds = alcance === "cuenta" ? null : [c.req.param("propertyId")];
    let lectura = await conRechazos(() => repoMapas(deps, c).resumenEnVivo(c.get("organizationId"), propertyIds), "Sin acceso a esta sucursal.");
    const demo = lectura.disponible ? await vivoDemo(deps, c, c.req.param("propertyId")) : null;
    if (demo && lectura.disponible) lectura = { disponible: true, valor: resumenConDemo(lectura.valor, demo.vivo, demo.enCaminoReales) };
    if (!lectura.disponible || puedeEjecutar(c.get("verticalRole"), "ventas.ver")) return c.json(respuesta(lectura));
    // El `staff` ve la operacion del momento sin la venta del dia.
    const { ventaEntregadaHoyCentavos: _entregada, ventaEnCaminoCentavos: _enCamino, ...sinVenta } = lectura.valor;
    return c.json(respuesta({ ...lectura, valor: sinVenta }));
  });

  // 114: carga de cocina de ESTA sucursal (abiertos ahora y p90 historico en la misma hora); la base decide el alcance.
  app.get(`${base}/carga-cocina`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const lectura = await conRechazos(() => repoMapas(deps, c).cargaCocina(c.get("organizationId"), c.req.param("propertyId")), "Sin acceso a esta sucursal.");
    return c.json(respuesta(lectura));
  });

  app.get(`${base}/pedidos/:orderId/linea-de-tiempo`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const orderId = c.req.param("orderId");
    if (!UUID_RE.test(orderId)) throw Errors.validation("orderId debe ser un UUID.");
    const lectura = await conRechazos(() => repoMapas(deps, c).lineaTiempo(c.get("organizationId"), orderId), "Sin acceso a la sucursal de este pedido.");
    if (!lectura.disponible) return c.json({ disponible: false, motivo: NO_DISPONIBLE });
    if (!lectura.valor) throw Errors.notFound("Pedido no encontrado.");
    const linea = lectura.valor;
    const demo = await vivoDemo(deps, c, linea.propertyId);
    return c.json({ disponible: true, ...(demo ? lineaConDemo(linea, demo.vivo) : linea) });
  });

  app.get(`${base}/calor`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const ahora = Date.now();
    const hasta = leerFecha(c.req.query("hasta"), "hasta", ahora);
    const desde = leerFecha(c.req.query("desde"), "desde", hasta - CALOR_DIAS_POR_OMISION * 24 * 3600 * 1000);
    if (hasta <= desde) throw Errors.validation("hasta debe ser posterior a desde.");
    if (hasta - desde > CALOR_DIAS_MAX * 24 * 3600 * 1000) throw Errors.validation(`El rango máximo es de ${CALOR_DIAS_MAX} días.`);
    const precisionRaw = c.req.query("precision") ?? "3";
    if (precisionRaw !== "2" && precisionRaw !== "3") throw Errors.validation("precision debe ser 2 (≈1.1 km) o 3 (≈110 m).");
    const alcance = leerAlcance(c.req.query("alcance"));
    const lectura = await conRechazos(
      () =>
        repoMapas(deps, c).calorEntregas(c.get("organizationId"), {
          desde: new Date(desde).toISOString(),
          hasta: new Date(hasta).toISOString(),
          decimales: precisionRaw === "2" ? 2 : 3,
          propertyIds: alcance === "cuenta" ? null : [c.req.param("propertyId")],
        }),
      "Sin acceso a esta sucursal.",
    );
    if (!lectura.disponible) return c.json({ disponible: false, motivo: NO_DISPONIBLE });
    return c.json({ disponible: true, alcance, desde: new Date(desde).toISOString(), hasta: new Date(hasta).toISOString(), precision: Number(precisionRaw), celdas: lectura.valor });
  });

  app.get(buscar, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const q = (c.req.query("q") ?? "").trim();
    if (q.length < 2 || q.length > 80) throw Errors.validation("q debe tener de 2 a 80 caracteres.");
    const lectura = await conRechazos(() => repoMapas(deps, c).buscar(c.get("organizationId"), q, BUSCAR_MAX_POR_TIPO), "Sin acceso a esta organización.");
    return c.json(respuesta(lectura));
  });

  return app;
}
