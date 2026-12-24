# seed-demo-cuenta -- cuenta demo FICTICIA «El Tizón Norteño»

Cadena ficticia de taquerías de estilo norteño para demostraciones: **6 sucursales** (Monterrey x2, Guadalajara, Ciudad de México, Puebla, Tijuana),
**289 productos** en 21 categorías, 95 colonias de reparto, 5 promociones, 22 entradas de conocimiento y un agente de WhatsApp (perfil `generico`).
Nada es real: marca, teléfonos (bloque `555 01xx`), correos (`.example`) y direcciones están inventados, y no comparte datos con la cuenta real de PM
(lo vigila `packages/domain-restaurantes/tests/demo-cuenta-originalidad.spec.ts`).

```
# Dry-run (por omisión): valida la definición e imprime el plan; no abre ninguna conexión.
npx vite-node scripts/seed-demo-cuenta/seed-demo-cuenta.ts

# Escribir en una base LOCAL/de pruebas ya migrada:
SEED_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/atiende_demo \
  npx vite-node scripts/seed-demo-cuenta/seed-demo-cuenta.ts -- --apply
```

## Generar un archivo `.sql` para pegar en el SQL Editor de Supabase (`--emit-sql`)

Sin credenciales, sin `SEED_DATABASE_URL`, sin resetear ninguna contraseña y **sin abrir ninguna conexión**: el comando solo escribe un archivo.

```
npx vite-node scripts/seed-demo-cuenta/seed-demo-cuenta.ts -- --emit-sql=demo-cuenta.sql [--owner-email=correo@existente]
```

El archivo es `begin; preflight de esquema; seed idempotente; comprobación de conteos; commit;` seguido de un `SELECT` de verificación (una fila por concepto:
organizaciones, sucursales, productos, precios por sucursal, alcohol sin domicilio, promociones, zonas de reparto, conocimiento y voz). Los datos viajan como JSON
entre dollar-quotes (`$dc$`): comillas, `$$` o `;` en un texto no pueden inyectar SQL, y si un dato contiene un delimitador reservado la emisión se aborta.
El SQL del paso 1-N es el mismo de `--apply` (`sql.ts`), sin copia. Los comentarios de arriba del archivo dicen qué hace, que es idempotente y que no borra
nada ni toca otras organizaciones (la «Taquería Demo» vieja `demo-restaurantes` y la cuenta real de PM quedan intactas).

`--owner-email=<correo>` (opcional) da membresía `owner` a un usuario de staff que **ya exista** con ese correo; nunca crea usuarios ni credenciales. Sin esa opción la
cuenta queda sin dueño y se puede asignar después regenerando el archivo con el correo y pegándolo otra vez (es idempotente). `--emit-sql` no se combina con `--apply`.

Pasos exactos:

1. Genere el archivo (ver arriba). Imprime la ruta, el tamaño y su `sha256`.
2. Revíselo: abra el `.sql`; los comentarios del inicio resumen lo que hace y todo lo demás es el mismo seed que valida el CI.
3. En Supabase: **SQL Editor → New query**, pegue el archivo **completo** (ejecuta con el rol `postgres`) y pulse **Run**.
4. Verifique: el resultado final es la tabla `metrica / obtenido / esperado / ok`; deben salir `organizaciones 1`, `sucursales 6`, `productos 289`,
   `precios_por_sucursal 1666`, `productos_alcohol_sin_domicilio 33`, `promociones 5`, `zonas_de_reparto 101`, `conocimiento_publicado 22`, `voz_deshabilitada 6`, todas con `ok = true`.
   Si falta una migración, el script se detiene en el preflight con la lista de migraciones y no escribe nada; si un conteo crítico queda corto, revierte todo.

## Dónde vive cada pieza

- `packages/domain-restaurantes/src/seed/demo-cuenta/*.ts`: la definición (datos puros y tipados), `plan.ts` (valida y arma el plan; lanza `DemoCuentaError` si una invariante se rompe) y `sql.ts` (renderiza el bloque plpgsql idempotente).
- Slug de la organización: `demo-cadena`. El plan **rechaza** el slug `demo-restaurantes` (la «Taquería Demo»): este seed no la toca ni la borra.

## Salvaguardas

- Sin `--apply` nunca escribe. Solo lee `SEED_DATABASE_URL` (a propósito **no** `DATABASE_URL`) y comparte las reglas de `target-safety.ts` con el seed de PM: imprime la base, la marca `(local)`/`(REMOTA)` y exige `--confirm-host=<host exacto>` si no es local.
- Antes de escribir comprueba que el esquema tenga las columnas que el seed usa (mismo preflight que PM, más `demo_organization`); si faltan, lista las migraciones y sale con código 3.
- Todo en una sola transacción, acotado a la organización `demo-cadena`; si ese slug existe en otra vertical, aborta.
- Sin secretos ni usuarios: no crea credenciales ni membresías. La voz se carga **deshabilitada** (sin gasto de proveedores). Los pedidos ficticios van aparte (`--emit-sql-operacion`).

## Idempotencia

Re-ejecutar repara lo que el seed controla (nombres, precios, horarios, minimos, cobertura, alcance de promociones) y **no** pisa decisiones del dueño:
no vuelve a prender un producto agotado, no reactiva la voz, no reinicia contadores de promociones, no sobrescribe conocimiento ni textos del agente editados y no borra productos que el dueño haya agregado.
Lo que el plan deja de vender en una sucursal se retira de `branch_products` (acotado a la organización y a productos del plan).

## Verificación contra Postgres real

`scripts/verify-restaurantes-seed-demo-cuenta/` ejecuta el bloque REAL del seed contra todas las migraciones en el gate de Postgres real del CI
(`postgres-real-gate.yml`): 6 sucursales, 289 productos, 1666 precios, voz deshabilitada con `voice_id`, idempotencia (dos corridas, misma huella de conteos),
la Taquería Demo vieja intacta y rechazo de un slug de otra vertical. Los escenarios E1 y E2 ejecutan el archivo de `--emit-sql` (sin su `begin`/`commit`, byte a byte):
E1 lo corre dos veces seguidas y exige los conteos exactos; E2 lo corre con un nombre, una descripción y un saludo que traen comillas, `$$`, `$1`, `;`, `--` y barras, más `--owner-email`
de un usuario existente (los textos quedan literales, hay una sola membresía owner y el esquema `core` sigue ahí). `assertions.sql` es generado
(`npx vite-node scripts/verify-restaurantes-seed-demo-cuenta/generar-assertions.ts`) y un test de vitest falla si se desincroniza.

## Operación ficticia (`--emit-sql-operacion`): que ninguna pantalla se vea vacía

```
npx vite-node scripts/seed-demo-cuenta/seed-demo-cuenta.ts -- --emit-sql-operacion=demo-operacion.sql
npx vite-node scripts/seed-demo-cuenta/seed-demo-cuenta.ts -- --emit-sql-operacion-limpiar=demo-operacion-limpiar.sql   # retira solo lo sembrado
```

Se pega completo en el SQL Editor (rol `postgres`), **después** de la siembra base. Genera dentro de la base ~350 clientes, 90 días de pedidos (~43 al día, con picos de comida y cena
y fin de semana), pedidos vivos de hoy en todos los estados, repartidores con posición, conversaciones de WhatsApp, llamadas, aprobaciones, agregados, llamadas por devolver, cierres, liquidaciones de
Rappi y Uber Eats, SoftRestaurant, costos, turnos y avisos. Fuente: `packages/domain-restaurantes/src/seed/demo-cuenta/operacion-{sql,datos}.ts`; el archivo emitido sale compactado.

- **Refrescar antes de cada presentación**: volver a pegarlo reemplaza solo lo sembrado y ancla las fechas a hoy. Lo vivo envejece solo: los agregados por validar vencen a los 20 min y la
  posición del repartidor deja de ser «reciente» a los 5 min; córralo unos minutos antes.
- **Un día calendario sale siempre igual** (la semilla es la fecha): refrescar no cambia la historia, solo mueve la ventana.
- **Aborta sin escribir** si la organización no está marcada como demo, si tiene un número de WhatsApp conectado, los avisos por correo o SoftRestaurant encendidos, o si ya hay pedidos que no son de la
  siembra (los del widget público no cuentan). Para conservar esos pedidos y seguir: `--conservar-pedidos-ajenos`.
- **Nada se envía**: sin correos en los pedidos, sin consentimientos, sin canal y con las colas vacías; si quedara algo pendiente, la propia transacción se revierte. No consume la secuencia global de folios.
- **Orden con la migración 200** (venta directa sin plataformas): cierres y SoftRestaurant se arman según la versión que tenga la base. Aplique la 200 junto con su despliegue y corra esto **después**;
  si se corrió antes, basta con volver a pegarlo. Con el código nuevo y la base sin la 200, Conciliación muestra diferencias por los pedidos de Rappi y Uber.
- **Diferencias a propósito**: un cierre $180 abajo, un pedido liquidado $65 abajo y, una vez cada 28 días, $240 menos en SoftRestaurant. Todo lo demás cuadra.
- **Personal ficticio**: 14 fichas `@personal.eltizonnorteno.example` sin contraseña ni teléfono de acceso (nadie puede entrar con ellas).
- **Configuración**: solo se pone la que falte (plazos del autopiloto, metas, terminal, tarifa de envío, turnos, costos); nunca pisa la del dueño.
- **Tablas de solo agregar**: SoftRestaurant y los costos no admiten borrado. La limpieza marca SoftRestaurant como reemplazado (deja de contar) y deja los costos con la nota «Dato ficticio de la demo».
- **No se siembra** (y por qué): historial de cambios (`audit_log`) y solicitudes de privacidad (tablas inmutables), campañas de reactivación (nadie tiene consentimiento), entrega de mensajes de WhatsApp
  (exigiría filas en la cola de envío) y logos (el repo no tiene ninguno ficticio en `https`).

Verificación: `scripts/verify-restaurantes-demo-operacion/` (en el gate de Postgres real) y, a mano, `verificar-servicios.ts` de esa carpeta, que abre las pantallas con los servicios reales y corre los
barridos programados contra una base local.
