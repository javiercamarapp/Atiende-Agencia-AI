# `@atiende/whatsapp-gateway`

Despachador de WhatsApp saliente. El webhook de restaurantes (`apps/api/src/routes/verticals/restaurantes/whatsapp.ts`) procesa el
mensaje entrante y encola la respuesta en `messaging_outbox`; este paquete la envía por Meta Graph API desde la ruta interna
`/internal/whatsapp/dispatch` (`apps/api/src/routes/internal/whatsapp-dispatch.ts`, cron de Vercel cada 5 minutos y disparo inline
desde el webhook), autenticada con el secreto interno.

## Por qué un paquete propio (y no dentro de `agent-core`)

`agent-core` es el gateway **LLM** (escalera de proveedores, presupuesto por tokens). Un envío de WhatsApp no tiene escalera entre
proveedores (solo existe Meta Graph API) ni presupuesto por tokens. Este paquete reutiliza el `CircuitBreaker` genérico de
`@atiende/agent-core` (con clave `phone_number_id`) sin duplicar su lógica.

## Puerto, no tabla compartida

El punto de unión es el puerto TS `MessagingOutboxPort` (`outbox-port.ts`), no una tabla común: cada dominio es dueño de su esquema y
expone su adaptador (`packages/domain-restaurantes/src/whatsapp/outbox-adapter.ts`). La cola usa claim con lease reclamable
(`claim_messaging_outbox_batch`, `complete_messaging_outbox_*`), el mismo patrón que `whatsapp_inbound_events`.

## Garantías

- **Nunca reintento infinito**: `maxAttempts` (default 5) — agotado el tope, o un
  error no reintentable (payload inválido, 4xx de negocio de Graph API), el mensaje
  se marca `dead` de inmediato.
- **Backoff exponencial capado** (`computeBackoffSeconds`): 30s, 60s, 120s, 240s...
  tope 1h.
- **Idempotencia**: un mensaje `sent` nunca vuelve a ser elegible para
  `claimBatch`, sea cual sea el número de corridas futuras del job contra la misma
  tabla — ver `tests/dispatcher.spec.ts::"un mensaje ya enviado nunca se reenvía en
  una segunda corrida"`.
- **Aislamiento por mensaje**: un mensaje/número roto nunca tumba el resto del
  batch (la ruta interna aísla por organización).
- **Fail-closed sin `WHATSAPP_ACCESS_TOKEN`**: `MetaGraphWhatsAppClient` lanza en
  el constructor si falta — nunca finge un envío.

## Uso

```ts
import { MetaGraphWhatsAppClient, WhatsAppOutboundDispatcher } from "@atiende/whatsapp-gateway";
import { createRestaurantesMessagingOutboxPort } from "@atiende/domain-restaurantes";

const dispatcher = new WhatsAppOutboundDispatcher({
  graphClient: new MetaGraphWhatsAppClient({ accessToken: env.whatsappAccessToken! }),
});

const summary = await dispatcher.dispatchPending(createRestaurantesMessagingOutboxPort(repo), { limit: 25 });
```

En tests, sustituye `MetaGraphWhatsAppClient` por `FakeWhatsAppGraphClient` — nunca
toca la red, deja que el test decida por llamada si falla y con qué error.

## Plantillas HSM de WhatsApp

La política de WhatsApp Business Platform exige una plantilla (HSM) PRE-APROBADA por
Meta para cualquier mensaje que el negocio inicia FUERA de la ventana de 24 h que abre un
mensaje entrante. Este monorepo encola envíos así (por ejemplo, el aviso de estado de un pedido de
voz/web en `packages/domain-restaurantes/src/order-notifications.ts`).

Soporte en el gateway:

- `OutboundWhatsAppMessagePayload.template` (`types.ts`): `{ name, language, params }`. El payload
  del outbox (`jsonb`) puede traer `template` además de `body`; `body` sigue siendo obligatorio y es
  el texto libre de respaldo. El dispatcher valida la plantilla (nombre, idioma, máximo 10 variables
  de 1-1024 caracteres sin saltos de línea) y un payload mal formado va a `dead`, nunca a Meta.
- `MetaGraphWhatsAppClient` arma `{ type: "template", template: { name, language: { code },
  components: [{ type: "body", parameters: [...] }] } }` SOLO si `template.name` está en
  `approvedTemplates` (en `apps/api`: variable de entorno `WHATSAPP_APPROVED_TEMPLATES`, lista separada
  por comas). Sin esa declaración (default) todo sale como antes: texto libre, que dentro de la ventana
  de 24 h se entrega y fuera de ella Meta rechaza con un 4xx de negocio que el dispatcher marca `dead`
  (nunca `sent` fingido).
- Ninguna prueba ni build de este paquete envía algo real: los tests usan `FakeWhatsAppGraphClient` o un
  `fetchImpl` falso.

Catalogo por organizacion: el despachador acepta ademas `dispatchPending(port, { plantillas })`: si la organizacion dueña del mensaje tiene esa plantilla en estado aprobada, el cliente la envia como
`type: "template"` aunque no este en la lista global (`OutboundWhatsAppMessagePayload.templateApproved`). Una consulta fallida cae a la lista global.
La deteccion determinista de BAJA/ALTA esta en `src/opt-out.ts` (`detectarOptOut`).

Lo que sigue siendo un paso EXTERNO (no resoluble con código): crear cada plantilla en el Business
Manager de Meta, enviarla a revisión y esperar la aprobación; después agregar su nombre a
`WHATSAPP_APPROVED_TEMPLATES`. Las plantillas de estado de pedido (nombre, idioma `es_MX`, variables
`{{1}}` nombre, `{{2}}` sucursal, `{{3}}` total) están en `PLANTILLAS_ESTADO_PEDIDO` de
`packages/domain-restaurantes/src/order-notifications.ts`.

## wamid y estados de entrega

`WhatsAppSendResult.providerMessageId` (el `messages[0].id` que devuelve Graph API) ya no se descarta: el despachador lo entrega a
`MessagingOutboxPort.markSent(id, { providerMessageId, enviadoComo })`. Un puerto que no lo guarda lo ignora; restaurantes lo
persiste (migracion 066) para que los `statuses` del webhook encuentren el mensaje. `extractMetaStatuses` (puro, `src/statuses.ts`) extrae esos `statuses` sin texto
de mensaje, y `avanzarEstadoEntrega`/`motivoFalloEntrega` fijan el orden de los estados y la clasificacion de los codigos de error de Meta.

