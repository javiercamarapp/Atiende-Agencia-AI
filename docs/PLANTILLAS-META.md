# Plantillas de WhatsApp para Meta

<!-- Generado por scripts/plantillas-meta/generar.ts; no editar a mano. El texto vive en apps/api/src/mensajeria/plantillas-meta.ts. -->

Meta solo entrega un mensaje que inicia el negocio, pasadas 24 h desde el último mensaje del cliente, si usa una plantilla aprobada. Aquí están las 20 que
atiende envía. Se mandan solas a revisión al conectar el número de WhatsApp del negocio.

## Resumen

| Plantilla | Categoría | Cuándo se envía | A quién |
|---|---|---|---|
| `pedido_recibido` | Utilidad | Al registrarse un pedido hecho por llamada o por la página web. | Cliente del pedido |
| `pedido_confirmado` | Utilidad | Cuando la cocina empieza a preparar el pedido. | Cliente del pedido |
| `pedido_en_camino` | Utilidad | Cuando un pedido a domicilio sale con el repartidor. Una sola vez por pedido. | Cliente del pedido |
| `pedido_listo_para_recoger` | Utilidad | Cuando un pedido para recoger queda listo. | Cliente del pedido |
| `pedido_entregado` | Utilidad | Cuando el pedido se marca como entregado. | Cliente del pedido |
| `pedido_cancelado` | Utilidad | Cuando el pedido se cancela, por el restaurante o a petición del cliente. | Cliente del pedido |
| `pedido_aprobado` | Utilidad | Cuando la sucursal aprueba un pedido grande que estaba en revisión. | Cliente del pedido |
| `pedido_no_confirmado` | Utilidad | Cuando la sucursal rechaza un pedido grande que estaba en revisión. | Cliente del pedido |
| `cancelacion_no_posible` | Utilidad | Cuando el cliente pidió cancelar y la sucursal decide mantener el pedido. | Cliente del pedido |
| `compensacion_sin_costo_extra` | Utilidad | Cuando la sucursal cierra una queja sin compensación. | Cliente que reportó un problema con su pedido |
| `compensacion_reposicion` | Utilidad | Cuando la sucursal decide reponer el producto de una queja. | Cliente que reportó un problema con su pedido |
| `compensacion_descuento` | Marketing | Cuando la sucursal compensa una queja con un descuento. | Cliente que reportó un problema y aceptó recibir promociones |
| `agregado_aceptado` | Utilidad | Cuando la sucursal acepta agregar productos a un pedido. | Cliente que pidió el agregado |
| `agregado_rechazado` | Utilidad | Cuando la sucursal rechaza agregar productos a un pedido. | Cliente que pidió el agregado |
| `agregado_en_revision` | Utilidad | A los 10 minutos sin respuesta de la sucursal. Una sola vez. | Cliente que pidió el agregado |
| `agregado_vencido` | Utilidad | A los 20 minutos sin respuesta de la sucursal, al cerrarse la solicitud. | Cliente que pidió el agregado |
| `agregado_no_aplicable` | Utilidad | Cuando el pedido ya salió, se entregó o se canceló antes de resolver el agregado. | Cliente que pidió el agregado |
| `codigo_acceso` | Autenticación | Cuando un repartidor pide entrar con su celular. | Repartidor con cuenta en la plataforma |
| `reactivacion_promo` | Marketing | Cuando el dueño aprueba una campaña de reactivación (de 10:00 a 20:00). | Clientes inactivos que aceptaron recibir promociones |
| `retomar_conversacion` | Utilidad | Cuando una persona del equipo decide retomar una conversación pasadas 24 h. Una vez por cada pausa. | Cliente con una conversación tomada por el equipo |

## Cómo se mandan a revisión

Solas. Cuando el dueño conecta su número (Configuración → WhatsApp), Atiende guarda su cuenta de WhatsApp (WABA) y da de alta las que falten con
`POST /{WABA_ID}/message_templates` (`apps/api/src/mensajeria/alta-plantillas.ts`). Meta suele responder en menos de 24 horas y entonces, por el webhook
`message_template_status_update` o por la tarea programada de cada 30 minutos:

- **Aprobada**: se activa sola. `reactivacion_promo` queda además elegida en Marketing → Campañas si no había otra; las campañas siguen necesitando consentimiento, costo por
  mensaje y la aprobación de una persona. `codigo_acceso` abre el acceso del repartidor con su celular.
- **Rechazada, pausada o deshabilitada**: deja de usarse y avisa en la campana. El motivo se ve en la consola → ficha de la cuenta → WhatsApp de la cuenta, donde también están
  los botones «Mandar a revisión las que faltan» y «Actualizar estado».

Lo que Atiende no puede hacer por el negocio es agregar un **método de pago** en el Administrador de WhatsApp: Meta lo pide para entregar plantillas.

Para corregir una rechazada, cambia `apps/api/src/mensajeria/plantillas-meta.ts`, vuelve a generar y edítala en Meta. No la borres: el nombre de una plantilla aprobada que
se elimina queda bloqueado 30 días. Una organización con varias WABA usa una plantilla solo cuando todas la aprobaron.

## Registrarlas a mano

Solo hace falta si la migración 0118 no está aplicada o si la cuenta no se conectó desde el panel. Con el visto bueno del dueño, en el editor SQL:

```sql
insert into core.whatsapp_plantilla (organization_id, vertical, evento, nombre, idioma, variables, estado)
select '<id de la organizacion>'::uuid, 'restaurantes', v.evento, v.nombre, 'es_MX', v.variables::text[], 'aprobada'
from (values
  ('order.recibido', 'pedido_recibido', '{sucursal,folio,tiempo}'),
  ('order.status.preparando', 'pedido_confirmado', '{nombre,sucursal,total}'),
  ('order.en_camino', 'pedido_en_camino', '{sucursal,folio,tiempo}'),
  ('order.status.listo_para_recoger', 'pedido_listo_para_recoger', '{nombre,sucursal,folio}'),
  ('order.status.entregado', 'pedido_entregado', '{nombre,sucursal,folio}'),
  ('order.status.cancelado', 'pedido_cancelado', '{nombre,sucursal,folio}'),
  ('order.aprobado', 'pedido_aprobado', '{nombre,sucursal,total}'),
  ('order.no_confirmado', 'pedido_no_confirmado', '{nombre,sucursal,folio}'),
  ('order.cancelacion_no_posible', 'cancelacion_no_posible', '{nombre,sucursal,folio}'),
  ('order.compensacion.sin', 'compensacion_sin_costo_extra', '{nombre,sucursal,folio}'),
  ('order.compensacion.reposicion', 'compensacion_reposicion', '{nombre,sucursal,folio}'),
  ('order.compensacion.descuento', 'compensacion_descuento', '{nombre,sucursal,codigo,porcentaje}'),
  ('agregado.aceptado', 'agregado_aceptado', '{nombre,productos,folio,total}'),
  ('agregado.rechazado', 'agregado_rechazado', '{nombre,productos,folio}'),
  ('agregado.seguimiento', 'agregado_en_revision', '{nombre,productos,folio}'),
  ('agregado.vencido', 'agregado_vencido', '{nombre,productos,folio}'),
  ('agregado.no_aplicable', 'agregado_no_aplicable', '{nombre,productos,folio,motivo}'),
  ('auth.codigo_acceso', 'codigo_acceso', '{codigo}'),
  ('marketing.reactivacion', 'reactivacion_promo', '{promocion,codigo}'),
  ('conversacion.retomar', 'retomar_conversacion', '{sucursal}')
) as v(evento, nombre, variables)
where v.nombre in ('<solo las que Meta ya aprobó>')
on conflict (organization_id, vertical, evento) do update
  set nombre = excluded.nombre, idioma = excluded.idioma, variables = excluded.variables, estado = excluded.estado;
```

La variable `WHATSAPP_APPROVED_TEMPLATES` ya no hace falta: declara plantillas para **todas** las organizaciones, así que solo sirve si todas las WABA conectadas las
tienen aprobadas. Registrándola a mano, `reactivacion_promo` se elige también en Marketing → Campañas.

## Qué cambia al aprobarlas

- Los avisos con plantilla aprobada salen siempre como plantilla, también dentro de las 24 h. La excepción es `pedido_en_camino`, que en ese caso usa texto libre.
- Desde el 1 de octubre de 2026 Meta cobra las plantillas de utilidad también dentro de las 24 h. Las de marketing se cobran siempre.
- `compensacion_descuento` es de marketing porque lleva un código de descuento. Solo se usa si el cliente aceptó promociones; si no, el código va en texto libre.

## Vista previa

Los valores son ficticios. Los corchetes son botones: el texto del botón llega al asistente como si el cliente lo hubiera escrito.

### `pedido_recibido`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.recibido`
- **Cuándo**: Al registrarse un pedido hecho por llamada o por la página web.
- **A quién**: Cliente del pedido.
- **Si falta la aprobación**: No se envía nada (estado «plantilla_no_aprobada»); el pedido se crea igual.
- **La envía**: `packages/domain-restaurantes/src/autopiloto/servicio.ts`

> Recibimos su pedido
>
> Gracias por su pedido en Restaurante Demo Centro. Quedó registrado con el folio 1234.
>
> Tiempo estimado: 40 a 50 minutos. Si necesita corregir algún dato, responda a este mensaje.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `sucursal` | Restaurante Demo Centro |
| `{{2}}` | `folio` | 1234 |
| `{{3}}` | `tiempo` | 40 a 50 minutos |

### `pedido_confirmado`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.status.preparando`
- **Cuándo**: Cuando la cocina empieza a preparar el pedido.
- **A quién**: Cliente del pedido.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/order-notifications.ts`

> Pedido confirmado
>
> Hola Ana, su pedido en Restaurante Demo Centro por un total de 250.00 MXN fue confirmado y ya lo estamos preparando.
>
> Si tiene alguna duda, responda a este mensaje.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `sucursal` | Restaurante Demo Centro |
| `{{3}}` | `total` | 250.00 MXN |

### `pedido_en_camino`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.en_camino`
- **Cuándo**: Cuando un pedido a domicilio sale con el repartidor. Una sola vez por pedido.
- **A quién**: Cliente del pedido.
- **Si falta la aprobación**: Dentro de las 24 h sale como texto; fuera de ellas no se envía y el dueño recibe una notificación en el panel.
- **La envía**: `packages/domain-restaurantes/src/aviso-en-camino.ts`

> Su pedido va en camino
>
> Su pedido de Restaurante Demo Centro con folio 1234 ya salió con el repartidor.
>
> Tiempo estimado de llegada: 40 a 50 minutos. Si tiene alguna duda, responda a este mensaje.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `sucursal` | Restaurante Demo Centro |
| `{{2}}` | `folio` | 1234 |
| `{{3}}` | `tiempo` | 40 a 50 minutos |

### `pedido_listo_para_recoger`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.status.listo_para_recoger`
- **Cuándo**: Cuando un pedido para recoger queda listo.
- **A quién**: Cliente del pedido.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/order-notifications.ts`

> Su pedido está listo
>
> Hola Ana, su pedido ya está listo para recoger en Restaurante Demo Centro.
>
> Al llegar al mostrador, mencione el folio 1234 para que se lo entreguen.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `sucursal` | Restaurante Demo Centro |
| `{{3}}` | `folio` | 1234 |

### `pedido_entregado`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.status.entregado`
- **Cuándo**: Cuando el pedido se marca como entregado.
- **A quién**: Cliente del pedido.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/order-notifications.ts`

> Pedido entregado
>
> Hola Ana, su pedido de Restaurante Demo Centro con folio 1234 fue entregado. Buen provecho.
>
> Si algo no llegó como lo pidió, responda a este mensaje para que lo revisemos.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `sucursal` | Restaurante Demo Centro |
| `{{3}}` | `folio` | 1234 |

### `pedido_cancelado`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.status.cancelado`
- **Cuándo**: Cuando el pedido se cancela, por el restaurante o a petición del cliente.
- **A quién**: Cliente del pedido.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/order-notifications.ts`

> Pedido cancelado
>
> Hola Ana, su pedido en Restaurante Demo Centro con folio 1234 fue cancelado.
>
> Si no solicitó la cancelación o tiene alguna duda, responda a este mensaje y el equipo le atenderá.
>
> Mensaje automático sobre su pedido
>
> [ Hablar con una persona ]

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `sucursal` | Restaurante Demo Centro |
| `{{3}}` | `folio` | 1234 |

### `pedido_aprobado`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.aprobado`
- **Cuándo**: Cuando la sucursal aprueba un pedido grande que estaba en revisión.
- **A quién**: Cliente del pedido.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/autopiloto/servicio.ts`

> La sucursal aceptó su pedido
>
> Hola Ana, su pedido en Restaurante Demo Centro por un total de 250.00 MXN ya fue revisado y aceptado.
>
> Le avisaremos por este medio cuando haya novedades. Si necesita algo, responda a este mensaje.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `sucursal` | Restaurante Demo Centro |
| `{{3}}` | `total` | 250.00 MXN |

### `pedido_no_confirmado`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.no_confirmado`
- **Cuándo**: Cuando la sucursal rechaza un pedido grande que estaba en revisión.
- **A quién**: Cliente del pedido.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/autopiloto/servicio.ts`

> No pudimos confirmar su pedido
>
> Hola Ana, lamentamos avisarle que no fue posible confirmar su pedido en Restaurante Demo Centro con folio 1234, por lo que no se preparará.
>
> Una persona del equipo le contactará por este medio para ayudarle.
>
> Mensaje automático sobre su pedido
>
> [ Hablar con una persona ]

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `sucursal` | Restaurante Demo Centro |
| `{{3}}` | `folio` | 1234 |

### `cancelacion_no_posible`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.cancelacion_no_posible`
- **Cuándo**: Cuando el cliente pidió cancelar y la sucursal decide mantener el pedido.
- **A quién**: Cliente del pedido.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/autopiloto/servicio.ts`

> Su pedido sigue en proceso
>
> Hola Ana, recibimos su solicitud de cancelación. No fue posible cancelar su pedido en Restaurante Demo Centro con folio 1234 porque ya está en proceso.
>
> Si necesita algo más, responda a este mensaje.
>
> Mensaje automático sobre su pedido
>
> [ Hablar con una persona ]

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `sucursal` | Restaurante Demo Centro |
| `{{3}}` | `folio` | 1234 |

### `compensacion_sin_costo_extra`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.compensacion.sin`
- **Cuándo**: Cuando la sucursal cierra una queja sin compensación.
- **A quién**: Cliente que reportó un problema con su pedido.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/autopiloto/servicio.ts`

> Recibimos su reporte
>
> Hola Ana, lamentamos el inconveniente con su pedido de Restaurante Demo Centro con folio 1234. La sucursal ya revisó su reporte y lo tomará en cuenta para mejorar.
>
> Si desea agregar algo, responda a este mensaje.
>
> Mensaje automático sobre su pedido
>
> [ Hablar con una persona ]

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `sucursal` | Restaurante Demo Centro |
| `{{3}}` | `folio` | 1234 |

### `compensacion_reposicion`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.compensacion.reposicion`
- **Cuándo**: Cuando la sucursal decide reponer el producto de una queja.
- **A quién**: Cliente que reportó un problema con su pedido.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/autopiloto/servicio.ts`

> Repondremos su producto
>
> Hola Ana, lamentamos el inconveniente con su pedido de Restaurante Demo Centro con folio 1234. La sucursal le enviará la reposición sin costo.
>
> Si tiene alguna duda, responda a este mensaje.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `sucursal` | Restaurante Demo Centro |
| `{{3}}` | `folio` | 1234 |

### `compensacion_descuento`

- **Categoría**: Marketing · **Idioma**: `es_MX` · **Evento en el catálogo**: `order.compensacion.descuento`
- **Cuándo**: Cuando la sucursal compensa una queja con un descuento.
- **A quién**: Cliente que reportó un problema y aceptó recibir promociones.
- **Si falta la aprobación**: Sin plantilla o sin consentimiento de promociones sale como texto libre, que solo llega si el cliente escribió en las últimas 24 h.
- **La envía**: `packages/domain-restaurantes/src/autopiloto/servicio.ts`

> Un descuento para su próximo pedido
>
> Hola Ana, lamentamos el inconveniente con su pedido de Restaurante Demo Centro. En su próximo pedido puede usar el código DEMO15 para obtener un 15 por ciento de descuento.
>
> Es válido una sola vez durante 30 días.
>
> Responda BAJA para no recibir promociones
>
> [ Dar de baja ]

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `sucursal` | Restaurante Demo Centro |
| `{{3}}` | `codigo` | DEMO15 |
| `{{4}}` | `porcentaje` | 15 |

### `agregado_aceptado`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `agregado.aceptado`
- **Cuándo**: Cuando la sucursal acepta agregar productos a un pedido.
- **A quién**: Cliente que pidió el agregado.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/agregados/servicio.ts`

> Actualizamos su pedido
>
> Hola Ana, ya agregamos lo que solicitó: 2 Agua de jamaica y 1 Orden de guacamole.
>
> Su pedido con folio 1234 tiene un nuevo total de 250.00 MXN. Si algo no es correcto, responda a este mensaje.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `productos` | 2 Agua de jamaica y 1 Orden de guacamole |
| `{{3}}` | `folio` | 1234 |
| `{{4}}` | `total` | 250.00 MXN |

### `agregado_rechazado`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `agregado.rechazado`
- **Cuándo**: Cuando la sucursal rechaza agregar productos a un pedido.
- **A quién**: Cliente que pidió el agregado.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/agregados/servicio.ts`

> No pudimos hacer el cambio
>
> Hola Ana, por ahora no pudimos agregar lo que solicitó: 2 Agua de jamaica y 1 Orden de guacamole. Su pedido original con folio 1234 sigue en marcha.
>
> En breve le llamaremos para darle opciones. También puede responder a este mensaje.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `productos` | 2 Agua de jamaica y 1 Orden de guacamole |
| `{{3}}` | `folio` | 1234 |

### `agregado_en_revision`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `agregado.seguimiento`
- **Cuándo**: A los 10 minutos sin respuesta de la sucursal. Una sola vez.
- **A quién**: Cliente que pidió el agregado.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/agregados/servicio.ts`

> Seguimos revisando su solicitud
>
> Hola Ana, seguimos confirmando con la sucursal si se puede agregar lo que solicitó: 2 Agua de jamaica y 1 Orden de guacamole.
>
> Su pedido original con folio 1234 sigue en marcha. Le avisaremos en cuanto tengamos respuesta.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `productos` | 2 Agua de jamaica y 1 Orden de guacamole |
| `{{3}}` | `folio` | 1234 |

### `agregado_vencido`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `agregado.vencido`
- **Cuándo**: A los 20 minutos sin respuesta de la sucursal, al cerrarse la solicitud.
- **A quién**: Cliente que pidió el agregado.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/agregados/servicio.ts`

> No alcanzamos a confirmar el cambio
>
> Hola Ana, no alcanzamos a confirmar con la sucursal lo que solicitó agregar: 2 Agua de jamaica y 1 Orden de guacamole. Su pedido original con folio 1234 sigue en marcha sin cambios.
>
> Si aún lo desea, responda a este mensaje y lo registramos en un pedido aparte.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `productos` | 2 Agua de jamaica y 1 Orden de guacamole |
| `{{3}}` | `folio` | 1234 |

### `agregado_no_aplicable`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `agregado.no_aplicable`
- **Cuándo**: Cuando el pedido ya salió, se entregó o se canceló antes de resolver el agregado.
- **A quién**: Cliente que pidió el agregado.
- **Si falta la aprobación**: Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.
- **La envía**: `packages/domain-restaurantes/src/agregados/servicio.ts`

> Su pedido ya no admite cambios
>
> Hola Ana, no pudimos agregar lo que solicitó: 2 Agua de jamaica y 1 Orden de guacamole. El pedido con folio 1234 ya salió de la sucursal, por lo que ya no admite cambios.
>
> Si aún lo desea, responda a este mensaje y lo registramos en un pedido nuevo.
>
> Mensaje automático sobre su pedido

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `nombre` | Ana |
| `{{2}}` | `productos` | 2 Agua de jamaica y 1 Orden de guacamole |
| `{{3}}` | `folio` | 1234 |
| `{{4}}` | `motivo` | ya salió de la sucursal |

### `codigo_acceso`

- **Categoría**: Autenticación · **Idioma**: `es_MX` · **Evento en el catálogo**: `auth.codigo_acceso`
- **Cuándo**: Cuando un repartidor pide entrar con su celular.
- **A quién**: Repartidor con cuenta en la plataforma.
- **Si falta la aprobación**: No se envía nada; la pantalla dice que el acceso con celular todavía no está disponible.
- **La envía**: `apps/api/src/routes/auth-login-telefono.ts`

> 123456 es tu código de verificación. Por tu seguridad, no lo compartas.
>
> Este código caduca en 5 minutos.
>
> [ Copiar código ]

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `codigo` | 123456 |

### `reactivacion_promo`

- **Categoría**: Marketing · **Idioma**: `es_MX` · **Evento en el catálogo**: `marketing.reactivacion`
- **Cuándo**: Cuando el dueño aprueba una campaña de reactivación (de 10:00 a 20:00).
- **A quién**: Clientes inactivos que aceptaron recibir promociones.
- **Si falta la aprobación**: La campaña no se puede aprobar («requiere una plantilla aprobada»); no se envía nada.
- **La envía**: `packages/domain-restaurantes/migrations/052_marketing_consentimiento_y_campanas.sql`

> Una promoción para usted
>
> Hola, tenemos una promoción para su próximo pedido: Postre de cortesía en pedidos a domicilio.
>
> Para usarla, mencione el código DEMO10 al ordenar por este medio. Sujeta a vigencia y disponibilidad.
>
> Responda BAJA para no recibir promociones
>
> [ Hacer un pedido ]  [ Dar de baja ]

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `promocion` | Postre de cortesía en pedidos a domicilio |
| `{{2}}` | `codigo` | DEMO10 |

### `retomar_conversacion`

- **Categoría**: Utilidad · **Idioma**: `es_MX` · **Evento en el catálogo**: `conversacion.retomar`
- **Cuándo**: Cuando una persona del equipo decide retomar una conversación pasadas 24 h. Una vez por cada pausa.
- **A quién**: Cliente con una conversación tomada por el equipo.
- **Si falta la aprobación**: No se puede enviar: el panel lo dice y propone llamar al cliente.
- **La envía**: `apps/api/src/routes/verticals/restaurantes/conversaciones-retomar.ts`

> Seguimos pendientes de usted
>
> Hola, le escribimos de Restaurante Demo Centro para dar seguimiento a la conversación que quedó pendiente por este medio.
>
> Si todavía necesita ayuda, responda a este mensaje y una persona del equipo le atenderá.
>
> Seguimiento de su conversación
>
> [ Continuar ]

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
| `{{1}}` | `sucursal` | Restaurante Demo Centro |

## Reglas de Meta que comprueba la prueba

| Regla | Fuente |
|---|---|
| Nombre en minúsculas, dígitos y guion bajo, hasta 512 caracteres; variables posicionales desde `{{1}}` | [Overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview) |
| Encabezado 60, cuerpo 1,024, pie 60 sin variables; hasta 10 botones de 40 caracteres (aquí, 25) | [Components](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components) |
| Ejemplo obligatorio de cada variable del cuerpo (`body_text`) | [Components](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components) |
| El cuerpo no empieza ni termina con variable; numeración sin saltos; no demasiadas variables para el largo; sin `#`, `$` ni `%`; sin textos duplicados | [Template review](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review) |
| Utilidad: ligada a un pedido y sin contenido promocional. Con descuento o contenido mixto, es marketing | [Categorization](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization) |
| Código de acceso: texto fijo de Meta, vigencia de 1 a 90 minutos, código de hasta 15 caracteres | [Copy code](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/copy-code-button-authentication-templates) |
| Entrega del código entre 30 segundos y 15 minutos | [Time-to-live](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/time-to-live) |
| Marketing solo con consentimiento y con instrucciones claras de baja | [Opt-in](https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in) |
| `es_MX` = Spanish (MEX) | [Languages](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/supported-languages) |
| Cobro por categoría | [Pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) |

Consultadas el 24 de diciembre de 2026. La prueba también exige, por criterio propio, cuatro palabras por variable y que dos variables no vayan pegadas.
