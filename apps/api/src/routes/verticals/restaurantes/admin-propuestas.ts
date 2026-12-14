// Automatizaciones con aprobacion humana (N8, migracion 117):
//   GET  /v1/restaurantes/:propertyId/admin/propuestas?vista=pendientes|historial     lo que el actor puede ver (RLS: staff solo agotados y avisos de su sucursal)
//   POST /v1/restaurantes/:propertyId/admin/propuestas/:id/decidir                   { decision: "aprobar" | "rechazar", motivo? }
// El sistema propone (detectores en el tick existente /internal/restaurantes/promover-programados) y una persona decide; queda en la bitacora.
// Aprobar un aviso de retraso NO lo envia (WhatsApp aun no esta conectado a este flujo: `resultado.envio = "no_disponible"`). Una propuesta de
// nivel C (mueve dinero) no se aprueba desde aqui: exige verificacion en dos pasos (409 honesto). Base sin la 117: 200 `disponible: false` / 503.
import { Hono } from "hono";
import type { Context } from "hono";
import { assertVerticalRole, authMiddleware, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { MANAGER_ROLES, PropuestaRechazadaError } from "@atiende/domain-restaurantes";
import type { DecisionPropuesta, EstadoPropuesta, PropuestasRepository } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";

const NO_DISPONIBLE = "Automatizaciones todavía no está disponible en esta base de datos (falta aplicar la migración 117).";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VISTAS: Readonly<Record<string, readonly EstadoPropuesta[]>> = {
  pendientes: ["pendiente"],
  historial: ["aprobada", "aplicada", "rechazada", "vencida"],
};

function repo(deps: AppDeps, c: Context<CoreAuthHonoEnv>): PropuestasRepository {
  if (!deps.propuestasRepo) throw Errors.serviceUnavailable("Automatizaciones no está disponible en este despliegue.");
  return deps.propuestasRepo(c.get("db"));
}

async function protegido<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof PropuestaRechazadaError) {
      if (err.motivo === "sin_acceso") throw Errors.forbidden(err.message);
      if (err.motivo === "no_pendiente") throw Errors.conflict(err.message);
      throw Errors.validation(err.message);
    }
    throw err;
  }
}

/** Cuerpo de la decision. Exportada para pruebas. */
export function leerDecision(raw: unknown): { decision: DecisionPropuesta; motivo: string | null } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Errors.validation("Se esperaba un objeto { decision, motivo? }.");
  const b = raw as Record<string, unknown>;
  const extra = Object.keys(b).find((k) => k !== "decision" && k !== "motivo");
  if (extra) throw Errors.validation(`Campo no admitido: ${extra}.`);
  if (b.decision !== "aprobar" && b.decision !== "rechazar") throw Errors.validation("decision debe ser aprobar o rechazar.");
  let motivo: string | null = null;
  if (b.motivo !== undefined && b.motivo !== null) {
    if (typeof b.motivo !== "string" || b.motivo.length > 300) throw Errors.validation("El motivo admite hasta 300 caracteres.");
    motivo = b.motivo.trim() === "" ? null : b.motivo.trim();
  }
  return { decision: b.decision, motivo };
}

export function restaurantesAdminPropuestasRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const base = "/v1/restaurantes/:propertyId/admin/propuestas";
  for (const path of [base, `${base}/:id/decidir`]) {
    app.use(path, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));
  }

  app.get(base, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const vista = c.req.query("vista") ?? "pendientes";
    const estados = VISTAS[vista];
    if (!estados) throw Errors.validation("vista debe ser pendientes o historial.");
    const propuestas = await protegido(() => repo(deps, c).listar(c.get("organizationId"), estados, 100));
    if (propuestas === null) return c.json({ disponible: false, motivo: NO_DISPONIBLE });
    return c.json({ disponible: true, vista, propuestas });
  });

  app.post(`${base}/:id/decidir`, async (c) => {
    assertVerticalRole(c, MANAGER_ROLES);
    const id = c.req.param("id");
    if (!UUID_RE.test(id)) throw Errors.validation("id debe ser un UUID.");
    const { decision, motivo } = leerDecision(await readJsonCapped<unknown>(c.req.raw, 4 * 1024));
    const r = await protegido(() => repo(deps, c).decidir(c.get("organizationId"), id, decision, motivo));
    if (r === null) throw Errors.serviceUnavailable(NO_DISPONIBLE);
    logEvent(c, "info", "restaurantes_propuesta_decidida", { actorUserId: c.get("userId"), organizationId: c.get("organizationId"), propuestaId: id, estado: r.estado });
    return c.json(r);
  });

  return app;
}
