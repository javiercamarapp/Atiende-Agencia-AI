// Fase 3 restaurantes — dashboards de KPIs (ver diseño §2). PRIMERAS rutas de staff
// autenticado de este vertical: hasta ahora `public.ts`/`voice-tools.ts`/`whatsapp.ts`
// eran las únicas, y las tres son públicas o protegidas por `x-atiende-tool-secret`
// (ver README.md del directorio). SIN tocar `@atiende/core-auth`: monta sobre `:propertyId` con
// `requirePropertyMembership("propertyId")` (resuelve `organizationId` real desde la
// membership verificada) y, dentro de cada handler, `assertAccion(c, "ventas.ver")`:
// solo owner/admin. El `staff` (encargado o cajero) opera pedidos y no ve ventas; el
// `repartidor` tampoco.
//
// Alcance por membership, no solo por org (diferencia real de fusion vs. origen): si la
// membership del staff trae `propertyIds` restringido (no null), las 3 rutas de ventas/
// canales se acotan a esas properties — nunca a toda la organización. `requirePropertyMembership`
// ya resuelve/verifica la membership contra `:propertyId`, pero deliberadamente angosta
// el contexto a `[propertyId]` (ver @atiende/core-auth/src/middleware.ts — correcto
// para folios, que solo tocan ESA property); para el alcance MÁS AMPLIO que un KPI
// org-wide necesita, se reconsulta la membership completa vía
// `deps.coreRepo.findMembershipsByUserId` (el mismo puerto, ya production-ready, que
// usan las rutas de login) — nunca vía una query cruda nueva contra `c.get("db")`.
import { Hono } from "hono";
import { authMiddleware, dbSession, organizationSuspendedError, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import {
  isStatsPeriod,
  getSalesKpis,
  getSalesTrendKpis,
  getChannelKpis,
  getCustomerKpis,
  horasAbiertasHoy,
  diaLocalSucursal,
} from "@atiende/domain-restaurantes";
import type { RestaurantesRepository, StatsPeriod } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import type { AppDeps } from "../../../deps.ts";
import { assertAccion } from "./permisos-accion.ts";
import { leerCapacidadesDeCuenta } from "./capacidades-cuenta.ts";
import { parseBranchId, resolveEffectivePropertyIds } from "./admin-scope.ts";

function parsePeriod(raw: string | undefined): StatsPeriod {
  if (!raw || !isStatsPeriod(raw)) {
    throw Errors.validation("period: se esperaba uno de today|7|30|90|180|365|historico.");
  }
  return raw;
}

/** Zona horaria con la que se calcula "Hoy", los dias y los meses del tablero (QA-restaurantes-R1-automatizacion-03): la de la
 *  sucursal elegida (`branchId`) o, sin filtro, la de la sucursal desde la que se consulta. Sin zona propia, la de plataforma.
 *  Para "Hoy" tambien devuelve las horas en que atiende el alcance (union de los horarios de sus sucursales). */
async function contextoDeTiempo(repo: RestaurantesRepository, organizationId: string, propertyIds: readonly string[] | null, propertyIdRuta: string, branchId: string | null, period: StatsPeriod, now: Date) {
  const { zonaHoraria } = await repo.findBranchZonaHoraria(branchId ?? propertyIdRuta);
  if (period !== "today") return { zonaHoraria, horasHoy: null };
  const ids = propertyIds ?? (await repo.listBranchesForOrganization(organizationId)).map((b) => b.propertyId);
  // Secuencial a proposito: comparten UNA sesion y cada lectura abre su SAVEPOINT con nombre fijo; en paralelo se intercalarian.
  const horarios = [];
  for (const id of ids) horarios.push((await repo.findBranchPolicy(id)).horario);
  return { zonaHoraria, horasHoy: horasAbiertasHoy(horarios, now, zonaHoraria) };
}

export function restaurantesAdminKpisRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  app.use("/v1/restaurantes/:propertyId/admin/kpis/*", authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  app.get("/v1/restaurantes/:propertyId/admin/kpis/sales", async (c) => {
    const repo = deps.restaurantesRepo(c.get("db"));
    assertAccion(c, "ventas.ver");
    const organizationId = c.get("organizationId");
    const period = parsePeriod(c.req.query("period"));
    const branchId = parseBranchId(c.req.query("branchId"));
    const propertyIds = await resolveEffectivePropertyIds(deps, c, organizationId, branchId);

    const ahora = new Date();
    const { zonaHoraria } = await contextoDeTiempo(repo, organizationId, propertyIds, c.req.param("propertyId"), branchId, "7", ahora);
    const summary = await getSalesKpis(repo, organizationId, propertyIds, period, ahora, zonaHoraria);
    // Sin ventas en el periodo, el panel necesita saber si las hay antes (cuenta recien cargada) para abrir en el ultimo periodo con datos.
    const ultimaVenta = [...(await repo.lastSaleByBranch(organizationId, propertyIds)).values()].sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    return c.json({
      revenue: summary.revenue,
      orders: summary.orders,
      customers: summary.customers,
      averageOrder: summary.averageOrder,
      revenueChangePct: summary.revenueChangePct,
      ordersChangePct: summary.ordersChangePct,
      customersChangePct: summary.customersChangePct,
      avgOrderChangePct: summary.avgOrderChangePct,
      periodLabel: summary.periodLabel,
      ultimaVenta: ultimaVenta ? diaLocalSucursal(ultimaVenta, zonaHoraria).fecha : null,
    });
  });

  app.get("/v1/restaurantes/:propertyId/admin/kpis/sales/trend", async (c) => {
    const repo = deps.restaurantesRepo(c.get("db"));
    assertAccion(c, "ventas.ver");
    const organizationId = c.get("organizationId");
    const period = parsePeriod(c.req.query("period"));
    const branchId = parseBranchId(c.req.query("branchId"));
    const propertyIds = await resolveEffectivePropertyIds(deps, c, organizationId, branchId);

    // `firstOrderAt` solo importa para 'historico' (granularidad adaptativa según la
    // antigüedad real del primer pedido) — MIN(created_at) directo en Postgres, mismo
    // espíritu que la consulta aparte de `actualizarEstadisticasYTendencia` (nunca
    // sobre un array de pedidos ya truncado).
    const firstOrderAt = period === "historico" ? await repo.getFirstOrderCreatedAt(organizationId, propertyIds) : null;

    const ahora = new Date();
    const { zonaHoraria, horasHoy } = await contextoDeTiempo(repo, organizationId, propertyIds, c.req.param("propertyId"), branchId, period, ahora);
    const buckets = await getSalesTrendKpis(repo, organizationId, propertyIds, period, ahora, firstOrderAt, { zonaHoraria, horasHoy });
    return c.json({ buckets: buckets.map((b) => ({ label: b.label, revenue: b.revenue, orders: b.orders })) });
  });

  app.get("/v1/restaurantes/:propertyId/admin/kpis/channels", async (c) => {
    const repo = deps.restaurantesRepo(c.get("db"));
    assertAccion(c, "ventas.ver");
    const organizationId = c.get("organizationId");
    const branchId = parseBranchId(c.req.query("branchId"));
    const propertyIds = await resolveEffectivePropertyIds(deps, c, organizationId, branchId);
    // R-30: los canales respetan el periodo del panel (antes eran siempre "todo el historico").
    // Sin `period` (clientes anteriores): todo el historico, declarado en `periodo.etiqueta`.
    const rawPeriod = c.req.query("period");
    const period = rawPeriod === undefined ? "historico" : parsePeriod(rawPeriod);

    const ahora = new Date();
    const { zonaHoraria } = await contextoDeTiempo(repo, organizationId, propertyIds, c.req.param("propertyId"), branchId, "7", ahora);
    const kpis = await getChannelKpis(repo, organizationId, propertyIds, period, ahora, zonaHoraria);
    return c.json(kpis);
  });

  app.get("/v1/restaurantes/:propertyId/admin/kpis/customers", async (c) => {
    const repo = deps.restaurantesRepo(c.get("db"));
    assertAccion(c, "ventas.ver");
    const organizationId = c.get("organizationId");
    const kpis = await getCustomerKpis(repo, organizationId);
    return c.json({
      totalCustomers: kpis.totalCustomers,
      averageOrderValue: kpis.averageOrderValue,
      recurringCustomerPct: kpis.recurringCustomerPct,
      topCustomer: kpis.topCustomer,
      avgDaysSinceLastOrder: kpis.avgDaysSinceLastOrder,
      tierDistribution: kpis.tierDistribution,
    });
  });

  // Helper de descubrimiento de sucursal — NO es un KPI (no está en la lista del
  // diseño §2), pero es plumbing mínimo indispensable para que la UI del §3 pueda
  // siquiera llamar a las rutas de arriba: estas cuelgan de `:propertyId` (ver
  // diseño §2, "no hace falta un middleware org-wide"), pero la sesión de login (`LoginSession.organizations`, ver
  // apps/web/src/lib/auth-client.ts) nunca trae un propertyId — solo
  // {id, slug, nombre, vertical, rol} —, así que el dashboard necesita resolver AL
  // MENOS una property real de esa organización antes de poder pedir KPIs. Reusa
  // exactamente el mismo patrón de "resolver org por slug + verificar membership vía
  // coreRepo" que ya usa POST /auth/select-org — ninguna superficie de seguridad
  // nueva. Sin filtro de rol: la lista de sucursales no es sensible
  // (el propio checkout público ya la expone indirectamente vía el agente de
  // WhatsApp) y hasta un `repartidor` necesita saber en cuál está.
  // `dbSession` agregado aquí (a diferencia de solo `authMiddleware` antes de este
  // cambio) porque `deps.restaurantesRepo` dejó de ser un objeto fijo y ahora es una
  // fábrica `(db) => RestaurantesRepository` -- esta ruta SÍ es de staff autenticado
  // (JWT real vía authMiddleware), así que abre la misma sesión RLS por-request que
  // el resto de rutas de staff, aunque no use `requirePropertyMembership` (no hay
  // `propertyId` en el path; la autorización real es "pertenece a esta
  // organización", verificada abajo vía `coreRepo`).
  app.use("/v1/restaurantes/:orgSlug/admin/branches", authMiddleware(deps.env), dbSession(deps.engine));
  app.get("/v1/restaurantes/:orgSlug/admin/branches", async (c) => {
    const repo = deps.restaurantesRepo(c.get("db"));
    const org = await repo.findOrganizationBySlug(c.req.param("orgSlug"));
    if (!org) throw Errors.notFound(`Restaurante "${c.req.param("orgSlug")}" no encontrado.`);

    const memberships = await deps.coreRepo.findMembershipsByUserId(c.get("userId"));
    const membresia = memberships.find((m) => m.organizationId === org.id);
    if (!membresia) throw Errors.forbidden("No perteneces a esta organización.");
    // Esta ruta no pasa por `requirePropertyMembership` (no hay sucursal en la URL): el corte por suspension se repite aqui.
    if (org.status === "suspended") throw organizationSuspendedError();

    const branches = await repo.listBranchesForOrganization(org.id);
    if (branches.length > 0) {
      const capacidades = await leerCapacidadesDeCuenta(deps, repo, org.id, branches.map((b) => b.propertyId));
      // El cajero no despacha ni cancela (perfil operativo): el panel no le ofrece esos botones. El servidor los sigue rechazando por su cuenta.
      const base = { organizationId: org.id, propertyId: membresia.propertyIds?.[0] ?? branches[0]!.propertyId, userId: c.get("userId"), verticalRole: membresia.verticalRole ?? "" };
      const operador = membresia.verticalRole === "staff" ? { despachar: await repo.operadorPuede({ ...base, accion: "despachar" }), cancelar: await repo.operadorPuede({ ...base, accion: "cancelar" }) } : null;
      // La hora de la ultima venta sirve para abrir en la sucursal con movimiento; el repartidor no consulta ventas.
      const ventas = membresia.verticalRole === "repartidor" ? new Map<string, Date>() : await repo.lastSaleByBranch(org.id, branches.map((b) => b.propertyId));
      return c.json({
        branches: branches.map((b) => ({
          propertyId: b.propertyId, name: b.name, slug: b.slug, status: "active" as const, logoUrl: b.logoUrl ?? null, ultimaVenta: ventas.get(b.propertyId)?.toISOString() ?? null, capacidades, ...(operador ? { operador } : {}),
        })),
      });
    }
    // Alta autoservicio: una organizacion recien registrada solo tiene su primera sucursal INACTIVA (0071/0077). Sin este respaldo el
    // panel quedaba en «no tiene ninguna sucursal configurada» y el dueño no podia ni configurarla. Solo cuando NO hay ninguna activa
    // (las organizaciones que ya operan no cambian) y solo para owner/admin; la sucursal sigue sin recibir pedidos hasta activarla.
    if (membresia.platformRole !== "owner" && membresia.platformRole !== "admin") return c.json({ branches: [] });
    const todas = await repo.listBranchesForOrganizationAdmin(org.id);
    return c.json({ branches: todas.filter((b) => b.status === "inactive").map((b) => ({ propertyId: b.propertyId, name: b.name, slug: b.slug, status: b.status })) });
  });

  return app;
}
