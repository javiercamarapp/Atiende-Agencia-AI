// R-11 -- POST/GET /internal/restaurantes/promover-programados: promueve a `pending` los pedidos programados
// cuya hora ya esta dentro de la anticipacion, en TODAS las organizaciones (barrido de sistema).
//
// Es un cron de `vercel.json` (cada 5 minutos, ver docs/CRONS.md): la promocion de cada organizacion tambien ocurre
// cuando su panel consulta los pedidos (ver admin-orders.ts), pero sin este barrido un pedido programado no se
// promueve si nadie tiene el panel abierto. Va envuelto en `withHeartbeat` (latido en /superadmin/salud + kill switch
// por cron). Mismo guard que el resto de rutas internas: `x-atiende-internal-secret` o
// `Authorization: Bearer <CRON_SECRET>`.
//
// QA-restaurantes-R1-automatizacion-02: ademas de lo recien promovido, CADA corrida reconcilia los pedidos promovidos en
// las ultimas 24 h cuya comanda nunca llego al outbox del POS (un fallo transitorio al encolar la dejaba perdida para
// siempre, porque ninguna corrida volvia a tomar pedidos ya promovidos). Y una corrida con comandas que fallaron deja
// el latido y la bitacora en error/parcial (`CronPartialFailureError`), no en 'ok'. Avisos in-app (campana) de entrada
// a cocina y de pedido atrasado: ver packages/domain-restaurantes/src/pedidos-programados-avisos.ts. Borradores de campana de reactivacion: ver
// packages/domain-restaurantes/src/marketing/campanas.ts (migracion 052).
//
// Idempotente: una segunda llamada (o dos simultaneas) no promueve dos veces el mismo pedido ni toca uno
// cancelado (la funcion SQL solo actualiza filas en `programado`). Abre su PROPIA sesion de sistema (la
// funcion `restaurantes.promover_pedidos_programados` con organizacion nula solo la acepta esa sesion).
import { Hono } from "hono";
import { avisarProgramadosPromovidos, descripcionSeguraDeError, barrerAvisosOperativos, barrerAvisosPorCorreo, barrerAvisosUrgentesSinResolver, barrerSilencioWhatsapp, detectarPropuestas, esPromocionAtrasada, generarBorradoresMarketing, promoverProgramadosTodasLasOrganizaciones, barrerAvisosReparto, barrerVigilanciaAgente } from "@atiende/domain-restaurantes";
import type { ResultadoBarridoAvisos, ResultadoBorradores, ResultadoDeteccion, ResultadoSilencio, ResultadoBarrido } from "@atiende/domain-restaurantes";
import { encolarComandasDePromovidos } from "@atiende/domain-restaurantes/softrestaurant";
import { Errors } from "../../../errors.ts";
import { internalOrCronSecretMatches } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import { CronPartialFailureError, withHeartbeat } from "../../../salud/with-heartbeat.ts";
import type { AppDeps } from "../../../deps.ts";
import { softRestaurantComandaDeps } from "./softrestaurant-wiring.ts";
import { INLINE_BATCH_SIZE, runRestaurantesEmailDispatch } from "./email-dispatch.ts";
import { barrerCapturaManual } from "./softrestaurant-dispatch.ts";
import { barrerAutopilotoTick } from "./autopiloto-tick.ts";
import type { ResumenTickAutopiloto } from "./autopiloto-tick.ts";

/** Ventana (horas) y tope por corrida de la reconciliacion de comandas perdidas. */
const RECONCILIAR_HORAS = 24;
const RECONCILIAR_LIMITE = 100;

const SIN_COMANDAS = { intentados: 0, encoladas: 0, omitidas: 0, errores: 0 };

export function restaurantesProgramadosInternoRoutes(deps: AppDeps): Hono {
  const app = new Hono();

  app.on(["GET", "POST"], "/internal/restaurantes/promover-programados", async (c) => {
    if (!internalOrCronSecretMatches(c.req.raw, deps.env.internalSecret)) throw Errors.unauthorized();
    return withHeartbeat(deps, "/internal/restaurantes/promover-programados", async () => {
      const resultado = await deps.engine.withAppSession({ userId: null }, (db) => promoverProgramadosTodasLasOrganizaciones(deps.restaurantesRepo(db)));
      logEvent(c, "info", "restaurantes_programados_promovidos", { promovidos: resultado.promovidos.length, disponible: resultado.disponible });
      // R-29: encola la comanda al POS de lo recien promovido, en OTRA sesion de sistema (la promocion ya quedo
      // confirmada; un fallo aqui nunca la revierte). Idempotente: reintentar el endpoint no duplica filas.
      let comandas = SIN_COMANDAS;
      if (resultado.promovidos.length > 0) {
        try {
          comandas = await deps.engine.withAppSession({ userId: null }, (db) =>
            encolarComandasDePromovidos(softRestaurantComandaDeps(deps, db, deps.restaurantesRepo(db)), resultado.promovidos),
          );
        } catch (err) {
          logEvent(c, "error", "restaurantes_programados_comanda_fallida", { error: descripcionSeguraDeError(err) });
          comandas = { ...comandas, errores: resultado.promovidos.length };
        }
      }
      // QA-02: reconciliacion de comandas perdidas de corridas anteriores (o de la promocion desde el panel). Una sesion
      // para consultar y OTRA para encolar: un error de la consulta (base sin la 046) no toca la transaccion de encolado.
      let reconciliacion = SIN_COMANDAS;
      try {
        const yaAtendidos = new Set(resultado.promovidos.map((o) => o.id));
        const pendientes = (await deps.engine.withAppSession({ userId: null }, (db) => deps.restaurantesRepo(db).listPromotedOrdersWithoutComanda({ hours: RECONCILIAR_HORAS, limit: RECONCILIAR_LIMITE }))).filter(
          (o) => !yaAtendidos.has(o.id),
        );
        if (pendientes.length > 0) {
          reconciliacion = await deps.engine.withAppSession({ userId: null }, (db) =>
            encolarComandasDePromovidos(softRestaurantComandaDeps(deps, db, deps.restaurantesRepo(db)), pendientes, { cualquierEstadoVivo: true }),
          );
          logEvent(c, "info", "restaurantes_programados_comandas_reconciliadas", { ...reconciliacion });
        }
      } catch (err) {
        logEvent(c, "error", "restaurantes_programados_reconciliacion_fallida", { error: descripcionSeguraDeError(err) });
        reconciliacion = { ...SIN_COMANDAS, errores: 1 };
      }
      // Aviso al staff (bandeja + campana) de que el programado entro a cocina: tambien en su propia sesion, tras el commit
      // de la promocion; idempotente por pedido y nunca revierte nada.
      let avisosCocina = { intentados: 0, bandeja: 0, errores: 0 };
      if (resultado.promovidos.length > 0) {
        try {
          avisosCocina = await deps.engine.withAppSession({ userId: null }, (db) => avisarProgramadosPromovidos(deps.restaurantesRepo(db), db, resultado.promovidos));
        } catch (err) {
          logEvent(c, "error", "restaurantes_programados_aviso_fallido", { error: descripcionSeguraDeError(err) });
          avisosCocina = { ...avisosCocina, errores: resultado.promovidos.length };
        }
      }
      let avisos: ResultadoBarridoAvisos = { disponible: false, candidatos: 0, emitidas: 0, sinNuevas: 0, errores: 0 };
      try {
        avisos = await deps.engine.withAppSession({ userId: null }, (db) => barrerAvisosOperativos(db, { now: new Date() }));
      } catch (err) {
        logEvent(c, "error", "restaurantes_avisos_operativos_fallidos", { error: descripcionSeguraDeError(err) });
        avisos = { ...avisos, errores: 1 };
      }
      logEvent(c, "info", "restaurantes_avisos_operativos", { ...avisos });
      // Barridos de abajo que lanzaron o cuyas emisiones fallaron: cada uno es independiente (no frena a los demas), pero la corrida ya no se reporta sana.
      const barridosFallidos: string[] = [];
      const revisar = (nombre: string, errores: number): void => {
        if (errores > 0) barridosFallidos.push(nombre);
      };
      // Comandas esperando captura manual en el POS (antes en el cron `softrestaurant-dispatch`, que sin adaptador real solo servia para esto).
      const capturaManual = await barrerCapturaManual(c, deps);
      revisar("captura_manual", capturaManual.errores);
      // Cerebro v2 (suelto B7): repeticion por nivel (cada 10 min, tope 3) de los avisos URGENTES sin resolver. Va en ESTE tick (cada 5 min) porque
      // vercel.json esta en el tope de crons; su PROPIA sesion de sistema: un fallo no toca la promocion ni las alertas de pedidos.
      try {
        const urgentes = await deps.engine.withAppSession({ userId: null }, (db) => barrerAvisosUrgentesSinResolver(db, new Date()));
        logEvent(c, "info", "restaurantes_avisos_urgentes_v2", { ...urgentes });
        revisar("avisos_urgentes", urgentes.errores);
      } catch (err) {
        barridosFallidos.push("avisos_urgentes");
        logEvent(c, "error", "restaurantes_avisos_urgentes_v2_fallidos", { error: descripcionSeguraDeError(err) });
      }
      // Cerebro v2 (suelto alertas-operativas + alertas-ruteo): los avisos sin atender salen del panel por CORREO con la escalera del suelto (sucursal ->
      // recordatorio -> dueño), solo en organizaciones con cerebro_v2 y `avisos_correo_escalera` (migracion 194). Encola en el outbox de correo existente y, si
      // encolo algo, drena un lote corto (el cron diario de correo sigue de red). Su PROPIA sesion de sistema: un fallo no toca el resto del tick.
      try {
        const correo = await deps.engine.withAppSession({ userId: null }, (db) => barrerAvisosPorCorreo(db, new Date()));
        logEvent(c, "info", "restaurantes_avisos_correo_v2", { ...correo });
        revisar("avisos_correo", correo.errores);
        if (correo.encolados > 0) await runRestaurantesEmailDispatch(deps, INLINE_BATCH_SIZE);
      } catch (err) {
        barridosFallidos.push("avisos_correo");
        logEvent(c, "error", "restaurantes_avisos_correo_v2_fallidos", { error: descripcionSeguraDeError(err) });
      }
      // Reactivacion de inactivos (autopiloto 2): arma los BORRADORES de campana (nunca envia: aprobar es un clic del dueño) y avisa en la
      // campana. Misma regla que el resto de unidades del tick: su PROPIA sesion de sistema, un fallo no toca la promocion ni las comandas.
      // Apagado por omision (solo organizaciones con marketing_config.activo); idempotente por organizacion + segmento + dia.
      let marketing: ResultadoBorradores = { disponible: false, borradores: 0, avisos: { emitidas: 0, sinNuevas: 0, errores: 0 } };
      try {
        marketing = await deps.engine.withAppSession({ userId: null }, (db) => generarBorradoresMarketing(db, new Date()));
        revisar("marketing", marketing.avisos.errores);
      } catch (err) {
        barridosFallidos.push("marketing");
        logEvent(c, "error", "restaurantes_marketing_borradores_fallidos", { error: descripcionSeguraDeError(err) });
      }
      logEvent(c, "info", "restaurantes_marketing_borradores", { ...marketing });
      // Alerta al dueño «WhatsApp silencioso» (autopiloto 2): otra unidad independiente del mismo tick, con el reloj absoluto (el dedupe usa el dia de
      // Merida). Una falla no toca la promocion, las comandas ni los demas avisos (si marca la corrida).
      let silencio: ResultadoSilencio = { disponible: false, candidatos: 0, emitidas: 0, sinNuevas: 0, errores: 0 };
      try {
        silencio = await deps.engine.withAppSession({ userId: null }, (db) => barrerSilencioWhatsapp(db, { now: new Date() }));
        revisar("whatsapp_silencio", silencio.errores);
      } catch (err) {
        barridosFallidos.push("whatsapp_silencio");
        logEvent(c, "error", "restaurantes_whatsapp_silencio_fallido", { error: descripcionSeguraDeError(err) });
      }
      logEvent(c, "info", "restaurantes_whatsapp_silencio", { ...silencio });
      // Automatizaciones (migracion 117): los detectores PROPONEN (agotado, aviso de retraso, promocion, fechas especiales, conciliacion) y avisan
      // en la campana; nunca ejecutan nada. Su PROPIA sesion de sistema: un fallo no toca la promocion ni el resto del tick. Sin la 117: disponible false.
      let propuestas: ResultadoDeteccion = { disponible: false, nuevas: 0, avisos: { emitidas: 0, sinNuevas: 0, errores: 0 } };
      try {
        propuestas = await deps.engine.withAppSession({ userId: null }, (db) => detectarPropuestas(db, new Date()));
        revisar("propuestas", propuestas.avisos.errores);
      } catch (err) {
        barridosFallidos.push("propuestas");
        logEvent(c, "error", "restaurantes_propuestas_detectar_fallido", { error: descripcionSeguraDeError(err) });
      }
      logEvent(c, "info", "restaurantes_propuestas_detectadas", { disponible: propuestas.disponible, nuevas: propuestas.nuevas, ...propuestas.avisos });
      // Reparto fase 1 (migracion 119): pedido listo sin repartidor y que no sale (uno por pedido), y vigilancia del agente (sin canal no hay alarma;
      // una por organizacion y hora de Merida). Cada barrido en su propia sesion de sistema; sin la 119 responden `disponible: false`. Una
      // excepcion o una emision fallida marcan la corrida.
      const SIN_BARRIDO: ResultadoBarrido = { disponible: false, candidatos: 0, emitidas: 0, sinNuevas: 0, errores: 0 };
      let reparto: ResultadoBarrido = SIN_BARRIDO;
      try {
        reparto = await deps.engine.withAppSession({ userId: null }, (db) => barrerAvisosReparto(db, { now: new Date() }));
      } catch (err) {
        barridosFallidos.push("reparto");
        logEvent(c, "error", "restaurantes_reparto_avisos_fallido", { error: descripcionSeguraDeError(err) });
      }
      let vigilancia: ResultadoBarrido = SIN_BARRIDO;
      try {
        vigilancia = await deps.engine.withAppSession({ userId: null }, (db) => barrerVigilanciaAgente(db, { now: new Date() }));
      } catch (err) {
        barridosFallidos.push("vigilancia");
        logEvent(c, "error", "restaurantes_agente_vigilancia_fallido", { error: descripcionSeguraDeError(err) });
      }
      logEvent(c, "info", "restaurantes_reparto_vigilancia", { reparto, vigilancia });
      // Autopiloto (migracion 050): escalado de aprobaciones sin respuesta, estados sin clic, avance desde el POS, regreso de handoffs y agotados
      // por hoy. Cada paso en su propia sesion de sistema; sin la migracion cada uno responde `disponible: false` (sin error).
      let autopiloto: ResumenTickAutopiloto | null = null;
      let autopilotoFallo = false;
      try {
        autopiloto = await barrerAutopilotoTick(deps, c, new Date());
      } catch (err) {
        autopilotoFallo = true;
        logEvent(c, "error", "restaurantes_autopiloto_tick_fallido", { error: descripcionSeguraDeError(err) });
      }
      const respuesta = c.json({
        ok: true,
        status: resultado.disponible ? "ok" : "not_available",
        promoted: resultado.promovidos.length,
        orderIds: resultado.promovidos.map((o) => o.id),
        comandas,
        reconciliacion,
        avisosCocina,
        atrasadosCocina: resultado.promovidos.filter((o) => esPromocionAtrasada(o)).length,
        avisos,
        marketing,
        silencio,
        propuestas,
        reparto,
        vigilancia,
        autopiloto,
        capturaManual,
        barridosFallidos,
      });
      // Una corrida con comandas que no se pudieron encolar NO es 'ok': el latido y la bitacora la marcan (el cron no
      // reintenta por HTTP; la proxima corrida reconcilia). QA R2 automatizacion-06: lo mismo para los pasos del autopiloto, el barrido de
      // avisos operativos y el aviso de cocina; si un paso falla en cada tick (timeout de sentencia, bloqueo, regresion SQL) el panel de
      // salud debe verlo, no mostrar el cron sano. Si el autopiloto entero lanzo (autopiloto === null con repo cableado) cuenta como 1.
      const partes: string[] = [];
      const erroresComandas = comandas.errores + reconciliacion.errores;
      if (erroresComandas > 0) partes.push(`${erroresComandas} comanda(s) de pedidos promovidos no se pudieron encolar al POS`);
      if (avisos.errores > 0) partes.push(`${avisos.errores} alerta(s) operativa(s) fallaron`);
      if (avisosCocina.errores > 0) partes.push(`${avisosCocina.errores} aviso(s) de cocina fallaron`);
      if (reparto.errores + vigilancia.errores > 0) partes.push(`${reparto.errores + vigilancia.errores} aviso(s) de reparto o vigilancia fallaron`);
      if (autopilotoFallo) partes.push("el autopiloto fallo");
      else if (autopiloto && autopiloto.errores > 0) partes.push(`${autopiloto.errores} paso(s) del autopiloto fallaron`);
      if (barridosFallidos.length > 0) partes.push(`barridos con falla: ${barridosFallidos.join(", ")}`);
      if (partes.length > 0) throw new CronPartialFailureError(partes.join("; "), respuesta);
      return respuesta;
    })();
  });

  return app;
}
