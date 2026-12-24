// GET/POST /internal/restaurantes/softrestaurant-dispatch -- drena el outbox de comandas
// de SoftRestaurant (reintentos con backoff). Mismo esquema de secreto que el resto de
// crons (`internalOrCronSecretMatches`: header x-atiende-internal-secret o
// Authorization: Bearer <CRON_SECRET>).
//
// Fail-closed: sin un adaptador REAL (`deps.softRestaurantPort.esReal`) responde 503 y NO
// reclama nada (la alerta de captura manual vencida SI corre antes: no depende del POS) (asi no se gastan intentos contra un POS inexistente). Cada comanda se
// procesa en su PROPIA transaccion (`abrirUnidad`): un envio fallido nunca revierte a los
// demas.
//
// NO es un cron de vercel.json: produccion no tiene adaptador real y la corrida solo servia para la alerta de captura manual, que ahora sale en el tick de
// `promover-programados` (cada 5 min, `barrerCapturaManual`). La ruta queda para correrla a mano; al conectar el POS real, volver a agendarla (docs/CRONS.md).
import { Hono } from "hono";
import { descripcionSeguraDeError } from "@atiende/domain-restaurantes";
import { SIN_BARRIDO_CAPTURA_MANUAL, barrerCapturaManualVencida, crearAlertaCapturaManual, crearResolverSucursalPos, drenarComandas, RESOLVER_SIN_CODIGOS } from "@atiende/domain-restaurantes/softrestaurant";
import type { ResultadoBarridoCapturaManual } from "@atiende/domain-restaurantes/softrestaurant";
import { Errors } from "../../../errors.ts";
import { internalOrCronSecretMatches } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import { CRON_NO_CONFIGURADO_HEADERS, withHeartbeat } from "../../../salud/with-heartbeat.ts";
import type { AppDeps } from "../../../deps.ts";
import { softRestaurantPortFor, softRestaurantStoreFor } from "./softrestaurant-wiring.ts";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

/** Alerta de comandas esperando captura manual. No depende del adaptador (la captura asistida es justo el caso "sin POS conectado"). Unidad independiente,
 *  en su propia sesion de sistema: nunca lanza, un fallo cuenta como 1 error. Idempotente (dedupe por comanda). */
export async function barrerCapturaManual(c: Parameters<typeof logEvent>[0], deps: AppDeps): Promise<ResultadoBarridoCapturaManual> {
  try {
    return await deps.engine.withAppSession({ userId: null }, (db) => barrerCapturaManualVencida(db, softRestaurantStoreFor(deps, db), { now: new Date() }));
  } catch (err) {
    logEvent(c, "error", "restaurantes_softrestaurant_alerta_captura_manual_fallida", { error: descripcionSeguraDeError(err) });
    return { ...SIN_BARRIDO_CAPTURA_MANUAL, errores: 1 };
  }
}

export function restaurantesSoftRestauranteDispatchRoutes(deps: AppDeps): Hono {
  const app = new Hono();

  app.on(["GET", "POST"], "/internal/restaurantes/softrestaurant-dispatch", async (c) => {
    if (!internalOrCronSecretMatches(c.req.raw, deps.env.internalSecret)) throw Errors.unauthorized();

    return withHeartbeat(deps, "/internal/restaurantes/softrestaurant-dispatch", async () => {
      const alertas = await barrerCapturaManual(c, deps);
      const port = softRestaurantPortFor(deps);
      if (!port.esReal) {
        return c.json({ ok: false, error: "adaptador real de SoftRestaurant no configurado", alertas }, 503, CRON_NO_CONFIGURADO_HEADERS);
      }
      const solicitado = Number(c.req.query("limit") ?? DEFAULT_LIMIT);
      const limite = Number.isFinite(solicitado) && solicitado > 0 ? Math.min(Math.trunc(solicitado), MAX_LIMIT) : DEFAULT_LIMIT;

      const resumen = await drenarComandas(
        {
          port,
          resolverCodigos: deps.softRestaurantMapeo?.resolverCodigos ?? RESOLVER_SIN_CODIGOS,
          resolverSucursal: deps.softRestaurantMapeo?.resolverSucursal ?? crearResolverSucursalPos(),
          abrirUnidad: (fn) =>
            deps.engine.withAppSession({ userId: null }, (db) =>
              fn({ store: softRestaurantStoreFor(deps, db), alertar: crearAlertaCapturaManual(deps.restaurantesRepo(db)) }),
            ),
        },
        limite,
      );
      if (resumen.errores > 0 || resumen.capturaManual > 0) {
        logEvent(c, "error", "restaurantes_softrestaurant_dispatch_con_problemas", { ...resumen });
      }
      return c.json({ ok: resumen.errores === 0, resumen, alertas });
    })();
  });

  return app;
}
