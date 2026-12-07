# SoftRestaurant: puerto, adaptador falso, contrato y outbox de comandas

Los Tacos de PM toman pedidos por telefono y WhatsApp. El cuestionario pide que la
comanda se cree **en SoftRestaurant (el POS) antes de cobrar**, que salga tambien a la
impresora de cocina y que el historial por telefono alimente "lo de siempre". La API
real de SoftRestaurant **aun no existe para nosotros** (la dara el distribuidor,
`pm/brechas.md` A3). Este modulo construye todo lo demas para que el adaptador real se
enchufe **sin tocar dominio ni rutas**.

Importar: `@atiende/domain-restaurantes/softrestaurant` (subpath; no se toca el index del
paquete). La suite de contrato esta en `@atiende/domain-restaurantes/softrestaurant/contract`
(importa `vitest`: solo para archivos de prueba).

## Piezas

| Archivo | Que es |
|---|---|
| `types.ts` | `SoftRestaurantPort`, `ComandaInput`/`ComandaResultado`, catalogo, historial, estado, salud y `validarComandaInput` |
| `catalog-map.ts` | Mapeo producto <-> codigo POS (`MapaProductoCodigo`, `construirMapaDesdeCatalogo`). Un producto sin codigo nunca se inventa |
| `fake-adapter.ts` | `FakeSoftRestaurantAdapter` (determinista, fallas inyectables) y `SoftRestaurantNoConfiguradoPort` |
| `contract.ts` | `runSoftRestaurantPortContract`: la suite que TODO adaptador debe pasar |
| `outbox-state.ts` | Maquina de estados pura, backoff, `respuestaAgenteComanda` |
| `outbox-store.ts`, `outbox-memory-store.ts`, `outbox-postgres-store.ts` | Persistencia del outbox y de la bandera |
| `outbox-service.ts` | `encolarComandaParaPedido`, `procesarFilaReclamada`, `drenarComandas`, alerta de captura manual |

Migracion: `packages/domain-restaurantes/migrations/024_softrestaurant_comanda_outbox.sql`
(espejo `supabase/migrations/20240101000197_024_softrestaurant_comanda_outbox.sql`).
Verificacion contra Postgres real: `scripts/verify-restaurantes-softrestaurant-outbox/`.

## El contrato (`SoftRestaurantPort`)

```ts
syncCatalog(sucursal): Promise<CatalogoPos>                       // codigos, modificadores, precios
crearComanda(input: ComandaInput): Promise<ComandaResultado>      // idempotente por idempotencyKey, SIN cobrar
obtenerHistorialPorTelefono({ telefono, limite }): Promise<PedidoHistorialPos[]>
obtenerEstadoComanda({ sucursal, folio }): Promise<ConsultaEstadoComanda>
salud(): Promise<SaludPos>
```

`ComandaInput`: sucursal `T1..T8`, tipo `domicilio | recoger`, cliente, direccion con
referencias (obligatoria en domicilio), forma de pago `efectivo | tarjeta`, propina
(**solo con tarjeta**), items con `codigo` y `modificadores`. No hay campo de "pagado": la
comanda **nunca cobra**; el cobro lo hace caja o el repartidor.

Reglas del contrato que el adaptador real debe respetar:

1. `crearComanda` **no lanza** por fallas del POS. Devuelve `creada` (con `folio`),
   `rechazada` (el POS respondio que no; reintentar igual no sirve) o `no_disponible`
   (timeout, 5xx, red; reintentar si sirve).
2. Es **idempotente por `idempotencyKey`**: la misma llave devuelve la misma comanda
   (`duplicada: true`, mismo `folio`), nunca una segunda. Esto es lo que hace seguro
   reintentar cuando la respuesta se perdio despues de crear.
3. `creada` implica que el POS devolvio un folio real. El folio nunca lo inventa Atiende.
4. Los metodos de lectura lanzan `SoftRestaurantNoDisponibleError` si no se pudo hablar con el POS.
5. `CatalogoPos.sintetico` es `false` en un adaptador real.

## Bandera por organizacion y modos

`restaurantes.softrestaurant_config.modo` (un valor por organizacion):

- `apagado` (**default**; tambien si no hay fila o no esta la migracion): el comportamiento
  actual queda intacto. No se encola nada ni se toca el POS.
- `sombra`: la comanda se encola **en paralelo** y nunca bloquea el pedido ni cambia lo que
  dice el agente. Sirve para comparar contra lo que capturan en caja antes de depender del POS.
- `activo`: se encola y se intenta **una vez en linea** (timeout 4 s). El agente solo puede
  decir lo que devuelve `respuestaAgenteComanda`.

Prender `sombra`/`activo` desde `PUT .../admin/softrestaurant/config` exige un adaptador
**real** (`port.esReal`); hoy responde 409. Es un interruptor de emergencia: poner `apagado`
detiene de inmediato el envio de lo ya encolado (el reclamo respeta la bandera).

## Regla dura: nunca un folio inventado

Solo el estado `confirmada` (el POS devolvio `creada` con folio) produce folio. En cualquier
otro caso el agente dice "pendiente de confirmar" y **nunca** un folio:

> Su pedido quedo registrado y la sucursal lo esta capturando; le llamamos si hay cualquier detalle.

La base lo refuerza: `CHECK (folio is null or estado = 'confirmada')` y una confirmada exige folio.

## Maquina de estados del outbox

```
pendiente -> enviada -> confirmada
                |-> fallida (backoff) -> enviada ...        (POS no respondio, quedan intentos)
                |-> captura_manual                          (POS rechazo, o intentos agotados)
captura_manual / fallida / pendiente -> capturada_manual     (el staff la capturo a mano; corta reintentos)
```

- Backoff: 30 s, 60 s, 120 s ... tope 15 min. Intentos maximos: 5 (se persiste por fila).
- Una fila `enviada` cuyo proceso murio vuelve a ser reclamable al vencer el lease (120 s); si
  era su ultimo intento pasa a `captura_manual`.
- `rechazada`, comanda invalida, producto sin codigo POS o sucursal sin clave T# van a
  `captura_manual` **sin reintentar y sin inventar codigos**.
- Al entrar a `captura_manual` se alerta al staff por la bandeja existente de notificaciones
  (evento `order.problema`) y queda en `GET .../admin/softrestaurant/comandas`.

## Rutas de staff

| Ruta | Quien | Que hace |
|---|---|---|
| `GET /v1/restaurantes/:propertyId/admin/softrestaurant/config` | owner/admin/staff | modo efectivo y adaptador |
| `PUT .../config` `{ modo }` | owner/admin | cambia la bandera (bitacora `configuracion`) |
| `GET .../comandas?estado=&branchId=&limit=&offset=` | owner/admin/staff | por defecto captura_manual, fallida, pendiente, enviada; con la comanda para capturarla a mano |
| `POST .../comandas/:comandaId/capturada` `{ nota? }` | owner/admin/staff con acceso a la sucursal | marca capturada (bitacora `pedido`/`comanda.captura_manual`) |
| `GET .../estados?orderIds=a,b,c` | owner/admin/staff | estado de la comanda de cada pedido (insignia de Pedidos), hasta 100 ids |
| `PUT .../umbral-captura-manual` `{ branchId, minutos }` | owner/admin | minutos (1..240, 5 por omision) que una comanda puede esperar captura manual antes de avisar al staff (migracion 054; bitacora `configuracion`) |
| `GET/POST /internal/restaurantes/softrestaurant-dispatch` | secreto de cron | drena el outbox; 503 sin adaptador real |

## Captura asistida y alerta (migracion 054)

Mientras no haya adaptador real, el pedido entra por voz, WhatsApp o web y alguien lo teclea en SoftRestaurant: la pantalla
`/restaurantes/:orgSlug/comandas-pos` (apps/web, `pages/ComandasPos.tsx`) es esa cola (filtros por estado y sucursal, «Copiar para POS» con los codigos POS,
«Marcar capturada» con el folio del POS opcional). Una comanda en `captura_manual` que pasa el umbral de su sucursal sin capturarse emite la notificacion
`restaurantes.comanda.captura_manual_vencida` (una por comanda, sin PII) desde el tick `/internal/restaurantes/softrestaurant-dispatch`, **antes** de
revisar el adaptador real (la captura asistida es justo el caso de "sin POS"); la logica vive en `alerta-vencida.ts` y los candidatos los decide la base
(`restaurantes.pos_comandas_captura_manual_vencidas`, solo sistema).

## Compatibilidad con la base sin migrar

Todo acceso del store corre dentro de `runWithSavepointFallback` (SAVEPOINT / ROLLBACK TO
SAVEPOINT) porque la sesion es una sola transaccion por request. Sin la migracion 024: la
bandera efectiva es `apagado`, encolar/reclamar no hacen nada y las lecturas responden
`disponible: false` con lista vacia. Cubierto por `AbortAwareFakeSession` en
`tests/softrestaurant-outbox-postgres-savepoint.spec.ts`.

## Como implementar el adaptador real cuando llegue la API

1. Crear `SoftRestaurantHttpAdapter implements SoftRestaurantPort` (p. ej. en
   `apps/api/src/production/softrestaurant-http-adapter.ts`). Mapear timeout/5xx/red a
   `{ status: "no_disponible", causa }` y respuestas 4xx de negocio a `rechazada`. Si la
   integracion es un agente local por sucursal, el adaptador habla con ese agente; el contrato
   no cambia. `esReal` debe ser `true`.
2. **Pasar la suite de contrato** contra un sandbox o POS de prueba:
   ```ts
   import { runSoftRestaurantPortContract } from "@atiende/domain-restaurantes/softrestaurant/contract";
   runSoftRestaurantPortContract("SoftRestaurantHttpAdapter (sandbox)", async () => ({
     port: new SoftRestaurantHttpAdapter(cfgSandbox),
     codigoValido: { producto: "<codigo de prueba>", modificador: "<opcional>" },
     // fallas: { timeout, http5xx, duplicado, productoInexistente } solo si el sandbox sabe provocarlas
   }));
   ```
3. Inyectarlo: `softRestaurantPort` en `AppDeps` (`apps/api/src/production/deps.ts`).
4. Cargar el mapeo: producto -> codigo (`construirMapaDesdeCatalogo` con `syncCatalog`; revisar
   `sinCodigo` con el dueño) y sucursal -> `T1..T8` (`crearResolverSucursalPos`). Inyectarlos
   como `softRestaurantMapeo`. Hoy no hay tabla de mapeo persistida (ver huecos).
5. Programar `/internal/restaurantes/softrestaurant-dispatch` (cron o scheduler externo).
6. Aplicar la migracion 024 en la base real **antes** de prender nada.
7. Prender `sombra` en una sucursal, comparar folios contra lo que captura caja, y solo despues `activo`.
   Confirmar con el distribuidor que crear la cuenta imprime en cocina (`impresaEnCocina`).

## Huecos conocidos

- La API real de SoftRestaurant no existe aun: solo hay adaptador falso y "no configurado".
- El mapeo producto->codigo y sucursal->T# vive en memoria (inyectado); falta su tabla y el sync.
- El enganche cubre `POST /v1/restaurantes/:orgSlug/orders` (voz y web). El agente de WhatsApp
  (`whatsapp/llm-turn-handler.ts`) crea pedidos por otra ruta y aun no llama a
  `encolarComandaParaPedido` (lo modifica otra rama; el punto de enganche ya esta listo).
- Canal (`domicilio|recoger`), colonia y propina salen del modelo PM (migracion 023) y se pasan al
  enganche; si el pedido no declara canal, el tipo se deduce de la direccion, y si no declara forma
  de pago se asume efectivo (la comanda no cobra).
- Si el request que creo el pedido hace rollback despues de un envio en linea, el POS puede quedar
  con una comanda sin pedido en Atiende (raro; el staff la ve en caja).

## Sucursal "solo venta local" (migracion 105)

Una sucursal que vende solo en mostrador (PM: Galerias, decision del dueno 6-nov-2026) se marca con
`restaurantes.branch_policy.solo_venta_local = true` y se deja `core.property.status = 'active'`:

- **Cuenta** en tableros, KPIs, filtro de sucursal y CFO; su venta entra importando el export de SoftRestaurant
  (`POST /v1/restaurantes/:propertyId/admin/cfo/softrestaurant/importar/vista-previa` y `.../importar`, funcion `sr_importar`; alias de columnas en `cfo/sr-normalizar.ts`).
- **Nunca** la ofrecen los agentes ni el pedido en linea: la regla vive en `src/solo-venta-local.ts`
  (`buscarSucursalParaClientes`, `sucursalesParaClientes`, `resumenSucursalesParaClientes`, `atiendeClientes`) y la usan
  el prompt de WhatsApp y de voz, las herramientas del agente, `orders.ts` (cotizar/crear), despacho, pin de reparto,
  conocimiento generado y la emision del token de llamada. Sin pedidos de Atiende tampoco hay comandas en el outbox.

## Segundo proveedor: POS Xetux por «OrderHub · Xpedidos» (migración 108)

Los pedidos de una sucursal con OrderHub **activo** llegan como comanda al POS Xetux por el API público de OrderHub
(`POST https://orderhub.xetuxbi.com/api/public/xpedidos/send?branch_code=…`). No es un camino paralelo: usa **este mismo outbox**
(misma cola, mismos reintentos con espera, misma captura manual y el mismo aviso al personal).

| Archivo (`orderhub/`) | Qué es |
|---|---|
| `cuerpo.ts` | `construirCuerpoXpedidos`: constructor **puro** del cuerpo (`external_order_id`, folio corto, comentarios, totales) |
| `cliente-http.ts` | `enviarPedidoOrderHub` y `leerCatalogoOrderHub`: `fetch` inyectado, hosts fijos, tiempo límite, reintento solo en 504/red |
| `catalogo.ts` | `parsearCatalogoPos` (tolerante) y `emparejarCatalogoPos` (nombre exacto; lo dudoso queda `por_revisar`) |
| `proveedor.ts` | `ProveedorOrderHub` (arma, envía, traduce la respuesta) y `PosPortEnrutado` (el `SoftRestaurantPort` que se inyecta) |
| `store.ts` | `PosOrderHubStore`: Postgres (migración 108, con fallback de base sin migrar) y memoria |

Cableado de la API: `apps/api/src/pos-orderhub/index.ts` (cifrado del token, sesión de sistema) y
`apps/api/src/routes/verticals/restaurantes/admin-pos-orderhub.ts` (rutas de staff). Verificación SQL: `scripts/verify-restaurantes-pos-orderhub/`.

### Cómo encaja en la abstracción

- `PosPortEnrutado` implementa `SoftRestaurantPort`. Por comanda: si la sucursal (`payload.pedido.propertyId`) tiene OrderHub activo, va a
  OrderHub; si no, al puerto base (SoftRestaurant o «no configurado»), **igual que antes**.
- Extensión mínima del contrato: `ComandaInput.pedido` (ids, folio, total), `ItemComanda.productId / precioUnitario / variante`, y el método
  opcional `SoftRestaurantPort.motivoInvalida` (una sucursal con OrderHub no necesita clave `T#` ni códigos de SoftRestaurant).
- Lo que OrderHub no ofrece (catálogo por `T#`, historial por teléfono, estado de la comanda, salud) sigue delegando al puerto base; por eso
  este proveedor **no** corre la suite `runSoftRestaurantPortContract`.

### Apagado por omisión (tres capas)

1. Sin `POS_CREDENTIALS_KEY` en la API no existe nada de esto: puerto «no configurado» y rutas 503.
2. Cada sucursal nace sin configuración; al guardarla, `activa` es `false` hasta que un owner/admin la prende (y la base no deja activarla
   sin token, `branch_code`, llave de Xpedidos y los dos ids de forma de pago).
3. La bandera por organización de arriba (`softrestaurant_config.modo`) sigue en `apagado` por omisión.

### Respuestas de OrderHub → estado de la comanda

| Respuesta | Resultado | Estado del outbox |
|---|---|---|
| 200 con `success` y `posResponse` con `totalOrdersOk > 0` y `totalOrdensFaile = 0` | `creada` (folio = id que devolvió el POS; si no vino, el folio corto) | `confirmada` |
| 200 sin ese éxito real | `rechazada:otro` | `captura_manual` + aviso |
| 409 con `duplicate: true` | ya enviado: `creada` con `duplicada` (si `originalStatus` dice que el original **no** fue exitoso: `rechazada:otro`) | `confirmada` (o `captura_manual` + aviso) |
| 409 sin `duplicate`, 404 | `rechazada:sucursal_invalida` | `captura_manual` + aviso |
| 422 con `missingProductIds` / `missingAdditionalIds` | `rechazada:producto_inexistente`, sin reintento | `captura_manual` + aviso |
| 400, 413 / 401 | `rechazada:entrada_invalida` / `rechazada:otro` | `captura_manual` + aviso |
| 504, red, tiempo límite | un reintento dentro del cliente con espera; luego `no_disponible` | `fallida` → reintento con espera → `captura_manual` |
| otros 5xx, 429 | `no_disponible` (sin reintento dentro del cliente) | `fallida` → reintento con espera |
| Producto sin id del POS o forma de pago sin id | **no se envía nada** | `captura_manual` + aviso |

Cada intento queda en `restaurantes.pos_orderhub_envio` (estado, HTTP, `logId` de OrderHub, id del POS; sin datos personales ni el cuerpo).

### Decisiones del cuerpo

- `external_order_id` = `orders[0].id` = `trackingNumber` = `ATI-<id del pedido>`: estable, así OrderHub no duplica al reintentar.
- `shortId` = `trackingShort` = folio corto del pedido (`orders.order_number`).
- Los montos de Atiende ya están en **pesos** (`numeric(10,2)`): no hay conversión de centavos, solo redondeo a dos decimales.
- `unitPrice` es el precio de **lista**. `totalDiscount` = renglones a precio de lista − total del pedido (cortesías, 2x1 y códigos).
- `payment.amount` = total + propina + envío. `shippingCost` es 0: el modelo de pedidos de Atiende no cobra envío hoy.
- La API no tiene campo de tipo de entrega: `comments` empieza con `A DOMICILIO` o `PARA RECOGER EN SUCURSAL`, y sigue con la hora de
  recogida, la referencia de la dirección y las notas.
- La tortilla viaja en `notes` de la línea. Si el POS tiene un item por presentación, se mapea con variante `tortilla:maiz|harina|mixta`.
- `remove[]` y `additionals[]` van vacíos: los renglones de pedido de Atiende no tienen extras ni removibles como entidades.

### Encender una sucursal

1. Aplicar la migración 108 en la base. Poner `POS_CREDENTIALS_KEY` (y redeploy).
2. `PUT /v1/restaurantes/:propertyId/admin/pos/orderhub/sucursales/:branchId` con `branchCode`, `keyXpedidos`, `token`,
   `payformIds: { efectivo, tarjeta }` y `activa: false`.
3. `POST …/sucursales/:branchId/catalogo/importar`: empareja por nombre y devuelve `porRevisar` y `posSinPareja`.
4. `PUT …/sucursales/:branchId/mapa` con los pendientes (`{ filas: [{ productId, variante?, posItemId }] }`). Revisar `GET …/mapa`.
5. `PUT` de la configuración con `activa: true`.
6. `PUT /v1/restaurantes/:propertyId/admin/softrestaurant/config` con `{ "modo": "sombra" }` (compara contra caja) y después `activo`.
   El cron `/internal/restaurantes/softrestaurant-dispatch` ya existe y drena la cola.

### Huecos conocidos de OrderHub

- La documentación no describe la respuesta de `getItemsCatalog`: `parsearCatalogoPos` es tolerante y, si no reconoce el formato, la
  importación responde 502 con las llaves de la raíz. Hay que confirmarlo con la primera respuesta real.
- No hay pantalla: la configuración es por API (rutas de arriba).
- El modo es por organización: al pasar a `sombra`/`activo`, las sucursales **sin** OrderHub activo siguen yendo a captura manual, como hoy.
- Nada de esto se ha probado contra OrderHub real (no hay credenciales): todas las pruebas usan `fetch` inyectado.
