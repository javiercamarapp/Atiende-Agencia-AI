# Crons de Vercel

Fuente de verdad: `vercel.json::crons` (hoy **14** crons). Todos son rutas `GET|POST /internal/...` que
Vercel invoca por GET con `Authorization: Bearer $CRON_SECRET` (mismo valor que `INTERNAL_SECRET`).
Si cambias `vercel.json`, el merge a `main` despliega los crons nuevos: dilo en el PR.

## Reglas

- **Plan Pro obligatorio.** Hobby solo permite 2 crons y uno por día; con crons cada 5 minutos el deploy falla en Hobby.
  Pro permite hasta 40 crons por proyecto (el test `apps/api/tests/vercel-crons-contrato.spec.ts` falla si se pasa de 40)
  y 1 minuto como piso de frecuencia. Verifica el plan y los límites vigentes en el dashboard de Vercel; este repo no puede consultarlos.
- Los horarios de Vercel son **UTC**. Los diarios están escalonados; "0 8" UTC = 02:00 CDMX.
- Cada cron: rechaza con 401 sin secreto, corre dentro de `withHeartbeat` (latido en superadmin → Operación → Salud + kill switch) y
  está en `SWITCHABLE_CRONS` (`apps/api/src/platform-switches.ts`). La cadencia esperada del panel se deriva de `vercel.json`.
- Solapamiento: Vercel puede reintentar o solapar corridas. Las rutas son idempotentes (SQL que solo toca filas pendientes,
  `dedupe_key` en el outbox, marcas `*_sent_at`, o lease por comanda). Un cron que lanza deja latido `error`
  y alerta al superadmin; una unidad que falla no revierte a las demás (transacción por unidad).
  Una corrida que termina pero con partes fallidas (`CronPartialFailureError`) responde 200 y también deja latido `error` con el resumen.
- Drenador de correo (`/internal/restaurantes/email-dispatch`): cada 15 minutos. Reclama el lote con `claim_email_outbox_batch`
  (`for update skip locked`, `attempts < 5`) y envía con `Idempotency-Key` por job, así que un solapamiento o reintento no duplica correos.
  Un envío por transacción, hasta 25 correos y 40 s por corrida; un fallido espera 60 s, 120 s, 240 s… antes del siguiente intento, y uno atorado en `processing` se rescata a los 30 min (migración 202).
- Kill switch: superadmin → Operación → Interruptores → cron `<path>` (o global `crons`). Pausado responde 200 `{"skipped":"kill_switch"}`.
- Verificar a mano: `curl -H "Authorization: Bearer $CRON_SECRET" https://<dominio><path>`; o `vercel crons run <path>`.
  Revisa el latido en superadmin → Operación → Salud. **No lo hagas contra producción con WhatsApp/correo reales sin querer enviar mensajes.**

## Rutas internas que NO son cron

- `/internal/restaurantes/softrestaurant-dispatch` — drena el outbox de comandas a SoftRestaurant. Producción no tiene adaptador real, así que cada
  corrida respondía 503 y solo servía para avisar de comandas por capturar; ese aviso sale ahora en el tick de `promover-programados`. La ruta sigue
  disponible a mano (mismo guard y latido). El tick de `promover-programados` también pasa a revisión humana los envíos que quedaron a la mitad
  (migración 218). Al conectar el POS real hay que volver a agendarla (`vercel.json`, `SWITCHABLE_CRONS`, `consola/agentes-cron.ts`).

## Tabla de crons

| Path | Schedule (UTC) | Qué hace |
|---|---|---|
| `/internal/restaurantes/email-dispatch` | `*/15 * * * *` | Drena el outbox de correo |
| `/internal/whatsapp/dispatch` | `*/5 * * * *` | Drena el outbox de WhatsApp (503 sin `WHATSAPP_ACCESS_TOKEN`) |
| `/internal/whatsapp/plantillas` | `*/30 * * * *` | Consulta en Meta solo las cuentas de WhatsApp con plantillas por mandar, en revisión o en pausa (hasta 10 por corrida), y guarda su estado: aprobada se activa, rechazada se apaga y avisa. Termina las altas que no alcanzaron al conectar. No envía mensajes. Sin la migración 0118 responde 200 `not_available` |
| `/internal/superadmin/resumen-diario` | `0 15 * * *` | Resumen diario de plataforma al superadmin; también emite `superadmin.salud.cron_sin_latido` si un cron frecuente nunca dejó latido |
| `/internal/superadmin/mantenimiento` | `5 15 * * *` | Automatizaciones seguras de plataforma, solo sesión de sistema e idempotentes: devuelve a `pending` las filas de outbox colgadas más de 30 min. Nunca envía nada por sí mismo |
| `/internal/superadmin/alertas-cfo` | `15 15 * * *` | Foto mensual de ingreso y reglas proactivas de plataforma (margen bajo el umbral, voz sobre el tope del plan, cobranza vencida, cuenta en riesgo) enviadas por los canales de alertas. Nunca cambia un plan ni cobra |
| `/internal/restaurantes/promover-programados` | `*/5 * * * *` | Promueve a `pending` los pedidos programados dentro de su anticipación. En el mismo tick, cada paso en su propia sesión de sistema: alertas de entrega tardía y de programado por vencer; autopiloto (escala aprobaciones sin respuesta sin aprobarlas, pasa `entregado` a `completado` y `listo_para_recoger` a `no_recogido` por tiempo, acepta `pending` con comanda capturada si la sucursal lo activó, avanza estados desde el POS, devuelve al agente los handoffs sin respuesta y repone los «agotado hasta mañana» al cambiar el día de negocio); avisos `sin_aceptar` (15 min) y `estancado` (6 h); alertas de voz; comandas en captura manual que pasaron el umbral de su sucursal (`restaurantes.comanda.captura_manual_vencida`); agregados por validar (aviso a los 10 min, cierre como `vencido` a los 20 min, nunca los acepta solos). La consulta al POS corre fuera de la transacción con tope de 3 s por consulta y 12 s por paso; un error en un paso deja el latido en `parcial`. Con tick de 5 min, el aviso de agregados sale entre el minuto 10 y el 15 Cerebro v2: además repite por nivel los avisos URGENTES sin resolver (campana, migración 193) y, con la opción por organización `avisos_correo_escalera` (migración 194, apagada por omisión), manda por correo (outbox existente) los avisos del agente sin atender con la escalera del suelto: sucursal a los 10 min (urgentes de inmediato), recordatorio a los 20 y dueño a los 30; sin cron nuevo |
| `/internal/restaurantes/whatsapp/turnos-huerfanos` | `*/5 * * * *` | Retoma los mensajes de WhatsApp de **cualquier** organización que quedaron sin respuesta porque la función murió con el mensaje ya recibido (migraciones 192 y 217; el turno corre por tramos, así que el mensaje se confirma antes de contestarlo). Hasta 3 por corrida, en paralelo y sin conexión tomada mientras el modelo piensa; el reclamo es atómico, así que dos barridos no contestan dos veces. El webhook además recoge uno de su organización tras cada turno. Un turno que vuelve a fallar deja el latido en error; sin la 192 responde 200 `not_available` |
| `/internal/restaurantes/voz-huerfanas` | `*/30 * * * *` | Cierra como `abandonado` las llamadas de voz abiertas hace más de 2 h (el worker murió antes de `/cerrar`) |
| `/internal/restaurantes/privacidad-retencion` | `30 8 * * *` | Purga por retención de conversaciones de WhatsApp y voz (lotes de 500, máx. 10 por corrida). Desde la migración 112 también borra los pings del GPS del repartidor de más de 7 días, con su propia transacción por lote (`docs/MAPAS-Y-RASTREO.md`) |
| `/internal/plataforma/privacidad-retencion` | `50 8 * * *` | Purga por retención de la plataforma (GET con `Authorization: Bearer` ejecuta; otro GET solo simula). Lote acotado: 4 páginas de 25 organizaciones por corrida |
| `/internal/restaurantes/cierres-dia` | `20 8 * * *` | Asegura el cierre del día (y, tras un domingo cerrado, el resumen semanal) de cada sucursal con su fecha local de negocio; 08:20 UTC = 02:20 en Mérida, después del cierre de la 01:00. Mira los últimos 3 días cerrados (`?dias=N`, 1 a 14, solo a mano). Una transacción por sucursal; avisa en la campana (`dia_listo`/`semana_lista`). Idempotente |
| `/internal/restaurantes/repartidor-licencias` | `35 13 * * *` | Avisa a owner/admin las licencias de repartidor vencidas o a menos de 30 días (dedupe mensual por repartidor). Una transacción por repartidor |
| `/internal/plataforma/prueba-avisos` | `0 14 * * *` | Avisos de fin de prueba a 7/3/1 días (campana + correo), cada aviso exactamente una vez, con el día contado en la zona de cada negocio |

Todos tienen latido en el panel de salud (superadmin → Operación → Salud), el interruptor global `crons` y el interruptor por path (`SWITCHABLE_CRONS`; el test de contrato exige que cada cron de `vercel.json` esté ahí).

Contra una base sin la migración correspondiente, cada ruta responde «no disponible» (`disponible:false`, `not_available` o `omitida: migracion_pendiente`) sin 500 y sin tocar datos.

## Cómo saber que corren

Cuatro señales, de la más barata a la más detallada. Ninguna corre un cron ni toca datos.

1. **`GET /health` (público, sin secreto).** Además de `ok` y `status` trae `crons`, una señal agregada sin nombres ni errores:
   - `ok`: ningún latido atrasado y todos los crons de cadencia de 15 min o menos con al menos un latido;
   - `sin_latido`: algún cron de cadencia de 15 min o menos **nunca** dejó un latido: el scheduler no los invoca (típico: `CRON_SECRET` distinto de `INTERNAL_SECRET`, o plan sin crons frecuentes);
   - `atrasados`: algún latido lleva más de 3 veces la cadencia de su cron sin renovarse;
   - `sin_medir`: no se pudo leer la tabla de latidos (migración sin aplicar, error o más de 2 s de espera). Nunca se reporta `ok` por no poder medir.
   El código HTTP no cambia (200 si la base responde): un cron sin latido no tumba el smoke del deploy.
   - `con_fallas`: algún cron corre a tiempo pero lleva 3 o más corridas fallidas seguidas.
   Un error suelto **no** cambia la señal: eso lo cubren el panel de salud y la alerta `superadmin.cron.fallo`.
2. **Sondeo externo (`.github/workflows/prod-health.yml`, cada 15 min).** `scripts/health-check/check.ts` falla si `crons` no es `ok` en **dos sondeos seguidos** y el job queda en rojo. Con `PROD_HEALTH_OPEN_ISSUE=true` abre o comenta un issue "Salud de produccion". Sin la variable de repo `PROD_BASE_URL` no sondea y deja un `::warning::` visible.
3. **Alerta en la campana de superadmin.** El cron diario de resumen emite `superadmin.salud.cron_sin_latido` (una por día) si algún cron de cadencia de 15 min o menos no tiene ningún latido.
4. **Panel superadmin → Operación → Salud:** estado, último latido y error de cada cron; el kill switch está en la pestaña Interruptores.

## No agendados a propósito

- `/internal/restaurantes/voz/*`: endpoints de la llamada de voz, no son crons.

## Orden de despliegue

1. Confirma que el proyecto de Vercel es Pro y que `CRON_SECRET` está definido (= `INTERNAL_SECRET`).
2. Mergea: el deploy registra los crons y empiezan a correr.
3. Si algo se comporta mal: pausa el cron desde superadmin (kill switch) o el global `crons`; revertir el PR quita los crons.
