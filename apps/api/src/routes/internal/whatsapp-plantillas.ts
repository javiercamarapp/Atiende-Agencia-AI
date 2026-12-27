// GET/POST /internal/whatsapp/plantillas -- cron cada 30 minutos (vercel.json, docs/CRONS.md): consulta en Meta SOLO las cuentas de WhatsApp con plantillas por
// mandar, en revision o en pausa y guarda su estado. Es la red del webhook `message_template_status_update` y del alta que no alcanzo a terminar al conectar. No
// envia mensajes. Mismo guard que las demas rutas internas; sin la migracion 0118 responde 200 `not_available`.
import { Hono } from "hono";
import { Errors } from "../../errors.ts";
import { internalOrCronSecretMatches } from "../../http-security.ts";
import { logEvent } from "../../logger.ts";
import { sincronizarPendientes } from "../../mensajeria/alta-plantillas.ts";
import { CronPartialFailureError, withHeartbeat } from "../../salud/with-heartbeat.ts";
import type { AppDeps } from "../../deps.ts";

export function whatsappPlantillasRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  app.on(["GET", "POST"], "/internal/whatsapp/plantillas", async (c) => {
    if (!internalOrCronSecretMatches(c.req.raw, deps.env.internalSecret)) throw Errors.unauthorized();
    return withHeartbeat(deps, "/internal/whatsapp/plantillas", async () => {
      const r = await sincronizarPendientes(deps);
      logEvent(c, r.fallidas > 0 ? "warn" : "info", "whatsapp_plantillas_sincronizadas", { ...r });
      const res = c.json({ ok: r.fallidas === 0, status: r.disponible ? "ok" : "not_available", consultadas: r.consultadas, fallidas: r.fallidas });
      if (r.fallidas > 0) throw new CronPartialFailureError(`${r.fallidas} cuenta(s) de WhatsApp sin poder consultarse en Meta`, res);
      return res;
    })();
  });
  return app;
}
