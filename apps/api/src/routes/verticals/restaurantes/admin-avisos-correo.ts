// Interruptores de correo de la pantalla Avisos (owner/admin, cada quien los SUYOS): avisos urgentes y resumen del dia, por separado.
//
//   GET  /v1/restaurantes/:propertyId/admin/avisos/correo   { disponible, avisos, resumen }
//   PUT  /v1/restaurantes/:propertyId/admin/avisos/correo   { canal: "avisos" | "resumen", enabled: boolean }
//
// La autoridad es la base (`core.set_notification_preference`: identidad = auth.uid(), pertenencia a la organizacion). Son preferencias
// personales: no se auditan, igual que los demas avisos propios. Base sin la 0114: `disponible: false` y el PUT responde 503.
import { Hono } from "hono";
import { authMiddleware, assertVerticalRole, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { AvisosNoDisponiblesError, AvisosPermisoError, STAFF_INVITE_ROLES, esCanalCorreo, guardarPreferenciaCorreo, leerPreferenciasCorreo } from "@atiende/domain-restaurantes";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";

export function restaurantesAdminAvisosCorreoRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const ruta = "/v1/restaurantes/:propertyId/admin/avisos/correo";
  app.use(ruta, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  app.get(ruta, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    c.header("Cache-Control", "no-store");
    return c.json(await leerPreferenciasCorreo(c.get("db"), c.get("organizationId")));
  });

  app.put(ruta, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const raw = await readJsonCapped<{ canal?: unknown; enabled?: unknown }>(c.req.raw, 1024);
    if (!esCanalCorreo(raw.canal)) throw Errors.validation("canal: debe ser avisos o resumen.");
    if (typeof raw.enabled !== "boolean") throw Errors.validation("enabled: debe ser verdadero o falso.");
    const organizationId = c.get("organizationId");
    try {
      await guardarPreferenciaCorreo(c.get("db"), organizationId, raw.canal, raw.enabled);
    } catch (err) {
      if (err instanceof AvisosNoDisponiblesError) throw Errors.serviceUnavailable("Los avisos por correo aún no están disponibles.");
      if (err instanceof AvisosPermisoError) throw Errors.forbidden(err.message);
      throw err;
    }
    logEvent(c, "info", "restaurantes_avisos_correo_guardado", { actorUserId: c.get("userId"), organizationId, canal: raw.canal, enabled: raw.enabled });
    return c.json({ ok: true, canal: raw.canal, enabled: raw.enabled });
  });

  return app;
}
