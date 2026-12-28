# Mapas, rastreo de repartidores y buscador global (restaurantes)

Backend del rediseño de restaurantes: destino geocodificado del pedido, ubicación del repartidor, operación y resumen en vivo, línea de tiempo,
mapa de calor de entregas y buscador global (Ctrl K). Migración `packages/domain-restaurantes/migrations/112_mapas_rastreo_busqueda.sql`
(espejo `supabase/migrations/20240101000970_112_mapas_rastreo_busqueda.sql`). Código: `packages/domain-restaurantes/src/mapas/` y
`apps/api/src/routes/verticals/restaurantes/mapas.ts`. Pruebas contra Postgres real: `scripts/verify-mapas/`.

## Reglas comunes

- Autenticación con el token de staff (`Authorization: Bearer`). `:propertyId` es la sucursal desde la que se consulta; la membresía debe incluirla.
- Lecturas: owner, admin y staff (`MANAGER_ROLES`). El ping: solo `repartidor`. La base es la autoridad (funciones `security definer` y RLS que
  devuelven 42501); la API traduce 42501 a **403** y 22023/23514 a **400**.
- Alcance: un gestor acotado a sucursales solo ve esas sucursales, también con `alcance=cuenta`. Los clientes y productos son de toda la organización.
- Base sin la 112: las lecturas responden **200** con `{ "disponible": false, "motivo": "..." }`; el ping responde **503**. Nunca 500.
- Dato ausente = `null`. Nunca se inventa un punto ni un promedio. Los conteos son reales (0 es 0). Montos en centavos (enteros).
- Fechas en ISO 8601 UTC. Coordenadas en grados decimales (WGS84).

## Destino del pedido

Columnas nuevas en `restaurantes.orders`: `destino_lat`, `destino_lng`, `destino_fuente`, `destino_at`. Se fijan al crear el pedido
(`createOrder`, best-effort con SAVEPOINT: nunca revierten un pedido) solo si el canal es a domicilio, en este orden de precisión:

| `fuente` | De dónde sale |
| --- | --- |
| `cliente_ubicacion` | Pin que mandó el cliente (`ubicacionEntrega` tipo pin, o la ubicación compartida por WhatsApp) |
| `direccion_geocodificada` | Coordenadas de un link de Maps: el del pedido o el guardado en el domicilio del cliente (`customer_addresses.maps_url`) |
| `zona_centroide` | Centro de la colonia (`known_zone`). **Aproximado**: la UI debe marcarlo así |

Sin ninguno de esos datos, el destino queda `null`. No se geocodifica texto contra un servicio externo. Una fuente menos precisa nunca pisa
a una más precisa (`restaurantes.pedido_destino_fijar`).

## Enlace de seguimiento para el cliente (migración 220)

Página pública `/seguir/:codigo` con mapa, avance en cuatro pasos, llegada estimada y nombre de pila del repartidor. Lo crea el equipo desde el
detalle del pedido («Copiar enlace de seguimiento»); **nada se manda solo**.

- Código de 192 bits al azar; la base guarda solo su huella SHA-256. Vence al entregar, al cancelar o a las 6 horas; se puede desactivar.
- `GET|POST|DELETE /v1/restaurantes/:propertyId/admin/mapas/pedidos/:orderId/seguimiento` (owner, admin y staff con alcance a la sucursal del pedido).
- `POST /v1/seguimiento` `{ "codigo": "..." }`, sin sesión: 200 con una lista cerrada de campos; **404 idéntico** para mal formado, inexistente, vencido,
  revocado o pedido cerrado; 429 por IP o por código; 503 sin la 220. `no-store` y no indexable.
- Sin teléfono, dirección escrita, ids, productos ni otros pedidos. El nombre del repartidor sale solo mientras **ese** pedido va en camino.
- Su posición sale solo cuando **ese** pedido es la siguiente parada. Mientras hace otra entrega la respuesta trae `otraEntrega: true` y ninguna
  posición, rumbo ni hora de aviso; la página dice «Tu repartidor está haciendo otra entrega», sin cuántas ni dónde, con los cuatro pasos y la hora
  prometida. Lo decide la base (`restaurantes.seguimiento_turno`) con el orden por cercanía del teléfono del repartidor, tomado al cambiar su lista de
  paradas: el temblor del GPS no lo altera.
- Ante la duda no se muestra: otra parada sin punto exacto o de otra sucursal, dos paradas a distancia parecida (menos de 150 m) o vecinas (menos de 400 m), o
  el repartidor pasó a menos de 300 m de otra parada. Tras una entrega, el mapa espera al primer aviso a más de 400 m de ella.

## Recorridos de demostración

Solo en una organización con marca en `restaurantes.demo_organization` (037). El servidor calcula la posición como función de la hora sobre pedidos
ficticios de esa cuenta (`packages/domain-restaurantes/src/mapas/demostracion.ts`), sin escribir en la base. `en-vivo`, `resumen`, `linea-de-tiempo` y
el seguimiento llevan entonces `demostracion: true` y la pantalla dice «Recorrido de demostración». Las tres lecturas del panel solo lo mandan a quien
lo pide con `?demostracion=1`: es la pantalla que pinta la etiqueta. Una cuenta real nunca los recibe.

## Endpoints

### GET `/v1/restaurantes/:propertyId/repartidor/paradas`

Paradas abiertas del repartidor en sesión: `{ "disponible": true, "paradas": [{ "orderId", "destino": {lat,lng,fuente}|null, "sucursal": {lat,lng}|null }] }`.
El orden sugerido por cercanía lo calcula su pantalla.

### POST `/v1/restaurantes/:propertyId/repartidor/ubicacion`

Ping del GPS del repartidor (pantalla de geolocalización de su teléfono). Cuerpo (JSON, máx. 1 KB, sin campos extra):

```json
{ "lat": 20.975, "lng": -89.615, "precisionM": 12, "rumbo": 90, "velocidadMps": 8, "recordedAt": "2026-12-14T17:55:00Z", "orderId": "uuid|null" }
```

- `lat`/`lng` obligatorios; 0,0 se rechaza. `precisionM` 0–100000, `rumbo` 0–<360, `velocidadMps` 0–100, todos opcionales.
- `recordedAt` opcional (por omisión, la hora del servidor); se aceptan pings guardados sin red de hasta 10 min atrás.
- `orderId` opcional: si se manda, debe ser un pedido abierto asignado a ese repartidor en esa sucursal.
- Permiso (en la base): el repartidor tiene membresía en la sucursal y un pedido asignado abierto en ella, o su perfil está en `disponible`
  (en turno). Si no: **403**.
- Respuesta **201** `{ "resultado": "registrada", "siguienteEnS": 10 }`. Más de un ping cada 10 s: **429** con `Retry-After: 10` (no se guarda).
- Recomendación para el frontend: `navigator.geolocation.watchPosition` con envío cada 15–30 s mientras haya pedido en camino; respetar el 429.

### GET `/v1/restaurantes/:propertyId/admin/mapas/en-vivo`

Operación en vivo de la sucursal: pedidos abiertos (`pending`, `por_aprobar`, `preparando`, `listo_para_recoger`, `en_camino`, `problema`) y
repartidores (asignados o con ping en las últimas 12 h).

```json
{
  "disponible": true, "propertyId": "uuid", "generadoAt": "...", "sucursal": { "lat": 20.97, "lng": -89.62 },
  "pedidos": [{ "id": "uuid", "numero": 123, "estado": "en_camino", "canal": "domicilio", "cliente": "Nombre", "createdAt": "...", "listoAt": null,
    "salioAt": "...", "estimatedDeliveryAt": null, "destino": { "lat": 20.98, "lng": -89.62, "fuente": "cliente_ubicacion" } | null,
    "repartidor": <repartidor> | null }],
  "repartidores": [<repartidor>]
}
```

`<repartidor>` = `{ "userId", "nombre", "pedidosAbiertos", "estadoUbicacion": "reciente" | "desactualizada" | "sin_ubicacion",
"ubicacion": { "lat", "lng", "precisionM", "rumbo", "velocidadMps", "orderId", "recordedAt", "antiguedadS" } | null }`.
`reciente` = ping de hace 5 min o menos; `sin_ubicacion` = sin ping en 12 h (la UI muestra «sin ubicación reciente»).

### GET `/v1/restaurantes/:propertyId/admin/mapas/resumen?alcance=sucursal|cuenta`

Resumen en vivo para consultarse a menudo (una RPC con índices; sin caché). `alcance=sucursal` (por omisión) = la sucursal de la ruta;
`alcance=cuenta` = todas las sucursales que el rol puede ver. «Hoy» es el día de negocio de cada sucursal (`restaurantes.dia_negocio`).

```json
{
  "disponible": true, "alcance": "cuenta", "sucursales": ["uuid"], "generadoAt": "...",
  "repartidoresEnRuta": [{ "userId", "nombre", "pedidosEnCamino": 2,
    "ubicacion": { "lat", "lng", "precisionM", "propertyId", "recordedAt" } | null, "antiguedadS": 42 | null }],
  "pedidosEnCamino": 2, "pedidosPendientes": 1, "pedidosConProblema": 0, "entregadosHoy": 14,
  "ventaEntregadaHoyCentavos": 345000, "ventaEnCaminoCentavos": 24000,
  "tiempoPromedioEntregaMin": 21.5 | null, "tiempoPromedioEntregaMuestra": 12, "tiempoPromedioTotalMin": 48.0 | null
}
```

- Repartidores en ruta = con al menos un pedido `en_camino` asignado; su ubicación y la antigüedad del dato son `null` si no hay ping.
- `pendientes` = `pending`, `por_aprobar`, `preparando`, `listo_para_recoger`.
- `tiempoPromedioEntregaMin` = `salio_at → delivered_at` (lo que reporta el repartidor) de los entregados hoy con ambas marcas; `null` sin muestra.
  `tiempoPromedioTotalMin` = `created_at → delivered_at`; `null` sin entregas.

### GET `/v1/restaurantes/:propertyId/admin/mapas/pedidos/:orderId/linea-de-tiempo`

```json
{ "disponible": true, "orderId", "numero", "propertyId", "estado", "canal", "createdAt", "listoAt", "salioAt", "deliveredAt", "estimatedDeliveryAt",
  "origen": { "lat", "lng" } | null, "destino": { "lat", "lng", "fuente" } | null, "repartidor": { "userId", "nombre" } | null,
  "eventos": [{ "de": "pending", "a": "en_camino", "actor": "staff" | "agente" | "pos" | "sistema", "actorNombre": "Nombre" | null, "motivo": null, "at": "..." }] }
```

Pedido de otra organización o inexistente: **404**. Pedido de una sucursal fuera del alcance: **403**.

Lo usan la hoja «Recorrido» de En vivo y la tarjeta «Entrega en curso» de Pedidos (columna del tablero y detalle del pedido a domicilio,
`components/pedidos/MapaEntrega.tsx`): origen y destino salen de aquí; con el pedido `en_camino`, la posición del repartidor sale de
`en-vivo` **de la sucursal del pedido** (`propertyId` de esta respuesta), sondeado cada 15 s. Sin destino, la tarjeta dice «Sin ubicación de
entrega» y no dibuja mapa.

### GET `/v1/restaurantes/:propertyId/admin/mapas/calor?desde&hasta&precision=2|3&alcance=sucursal|cuenta`

Entregas (`entregado`/`completado` con destino) por celda redondeada. Por omisión: últimos 30 días, `precision=3` (~110 m; `2` ≈ 1.1 km),
`alcance=sucursal`. Rango máximo 366 días; máximo 5000 celdas. Sin nombre, teléfono, dirección ni id de pedido.

```json
{ "disponible": true, "alcance": "sucursal", "desde": "...", "hasta": "...", "precision": 3,
  "celdas": [{ "lat": 20.981, "lng": -89.623, "entregas": 4, "aproximadas": 1 }] }
```

`aproximadas` = cuántas vienen del centro de la colonia.

### GET `/v1/restaurantes/:propertyId/admin/mapas/carga-cocina` (migración 114)

Medidor de carga de cocina del riel. `abiertos` = pedidos en `pending`/`por_aprobar`/`preparando`. `capacidadP90` = percentil 90 de los
pedidos que la cocina tuvo abiertos a la vez en esta sucursal, a la misma hora local, en las últimas 8 semanas (muestreo cada 15 min; un pedido
cuenta desde su creación hasta `listo_at`, `salio_at` o `delivered_at`; cancelados y programados fuera; solo instantes con al menos un pedido).
Con menos de 12 instantes así, `capacidadP90` es `null` y el riel no dibuja el medidor. Mismo alcance que el resto (owner/admin/staff con la
sucursal; repartidor 403). Sin la 114: `{ "disponible": false }`.

```json
{ "disponible": true, "abiertos": 6, "capacidadP90": 9, "muestras": 31, "horaLocal": 14, "generadoAt": "..." }
```

### GET `/v1/restaurantes/:propertyId/admin/buscar?q=`

Buscador global (Ctrl K; el frontend espera 250 ms de pausa entre teclas). `q` de 2 a 80 caracteres. Máximo 8 resultados por tipo.

```json
{ "disponible": true,
  "clientes": [{ "id", "nombre", "telefono": "********4567", "pedidos": 3, "ultimoPedidoAt" }],
  "pedidos": [{ "id", "numero", "cliente", "estado", "propertyId", "total", "createdAt" }],
  "productos": [{ "id", "nombre", "categoria", "disponible" }] }
```

- Clientes: por nombre, o por los últimos 4 dígitos del teléfono si `q` son exactamente 4 dígitos. El teléfono sale **enmascarado**.
- Pedidos: número exacto si `q` es numérico, o nombre del cliente; solo de las sucursales visibles para el rol.
- Productos: por nombre. Los comodines del usuario (`%`, `_`) se escapan.

## Repartidores en movimiento (frontend)

`packages/ui/src/components/mapa/`: `flota.ts` (motos y cámara), `movimiento.ts` (cuentas puras), `rutas.ts` (recorridos vivos, se importa como
`@atiende/ui/mapa-rutas` sin cargar maplibre), `calles.ts` + `calles.obrero.ts` (red de calles en un hilo aparte) y `estilo.ts` (estilo propio).

- Entre dos avisos del GPS la moto recorre la calle durante el tiempo que pasó entre ellos y se detiene en el último: siempre va detrás del dato, nunca
  delante. Con más de 150 s sin aviso, o un salto imposible, aparece en el nuevo punto y no se dibuja por dónde fue.
- Un movimiento menor a 12–30 m (según la precisión) y sin velocidad se toma como temblor del GPS.
- Lo «recorrido» es solo lo que se vio pasar desde que se abrió la pantalla. La API no entrega el historial de avisos.
- La llegada **estimada** exige ruta por calle, destino exacto (no el centro de la colonia), GPS de 5 min o menos y al menos 30 s y 80 m de movimiento
  visto; solo para la próxima entrega. Si falta algo se muestra la hora prometida, y sin ella ninguna.
- Imágenes: `apps/web/public/mapa/` (`moto-0..3.webp`, `local`, `casa`, `bolsa`, `imagenes.json`). Si no bajan, la moto se dibuja en el navegador.
- El dueño autorizó la ubicación el 27-dic-2026: `UBICACION_AUTORIZADA = true` (`components/chofer/CompartirUbicacion.tsx`) y `geolocation=(self)` en
  `vercel.json`. Cada repartidor la enciende a mano; sin eso su moto no aparece en el mapa.

## Retención

Los pings se guardan 7 días. Los borra `restaurantes.repartidor_ubicacion_purgar` (solo sesión de sistema, lotes de 500, una transacción por
lote) dentro del cron diario **existente** `/internal/restaurantes/privacidad-retencion`. No se agrega cron (`vercel.json` está en el tope de 40).
La respuesta del cron incluye `ubicacionesRepartidor: { disponible, borradas, lotes }`.

## Orden de despliegue

El código es compatible con la base sin migrar, así que el orden no rompe nada. Para producción:

1. Gemelo concurrente de índices, sin transacción: `psql "$URL" -v ON_ERROR_STOP=1 -f scripts/indices-concurrentes/112_mapas_rastreo_busqueda.sql`.
2. Migración 112 (`supabase db push` o aplicar el archivo del espejo).
3. Código (merge). Si el código llega antes que la 112, las pantallas muestran «no disponible aún» y el ping responde 503.

Reversa: el bloque `REVERSA` al inicio de la migración.

Las migraciones 113 (logo por sucursal y bucket `logos-sucursales`) y 114 (`mapas_carga_cocina`, depende de la 112) son aditivas y van
después de la 112; sin ellas, el logo cae al monograma y el medidor no se dibuja. Los logos se suben con `scripts/logos-sucursales/`.

## Huecos conocidos

- Sin `pg_trgm` en el repositorio: la búsqueda por nombre es `ILIKE` acotado por organización (índice por organización), no tolera errores de dedo.
- «En turno» del repartidor = `repartidor_perfil.disponibilidad = 'disponible'`: los repartidores no pertenecen a `branch_shift`.
- No se calcula destino para pedidos anteriores a la 112 ni cuando cambia el domicilio después de crear el pedido (hoy no hay flujo que lo cambie).
- Los pings no van a la bitácora de auditoría (alta frecuencia); la tabla misma es el registro, con retención de 7 días.
