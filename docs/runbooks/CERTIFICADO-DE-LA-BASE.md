# Certificado de la base de datos

La API, los scripts del seed y los respaldos comprueban que quien contesta es de verdad la base: cadena del certificado y nombre del
anfitrión. Para `*.supabase.com` y `*.supabase.co` no hay que configurar nada: las raíces públicas de Supabase van en el código.

| Raíz | Vence | Dónde está |
|---|---|---|
| Supabase Root 2021 CA (`80:70:25:AD…CA:FA`), la que firma hoy | 26-abr-2031 | `packages/db/src/tls-conexion.ts` y `scripts/respaldo/supabase-ca.crt` |
| Supabase Root 2025 (`5F:9B:77:95…9A:E2`), la siguiente | 1-sep-2035 | Los mismos dos archivos |

Se confía en las dos a la vez para que el relevo no corte la conexión. `packages/db/tests/tls-conexion.spec.ts` revisa las huellas, que ambos
archivos coincidan y que quede al menos un año de vigencia.

## Comportamiento por anfitrión

| Anfitrión | Qué pasa |
|---|---|
| Supabase | TLS con cadena y nombre comprobados. Los parámetros `ssl*` de la URL se ignoran: no pueden apagarlo |
| Cualquiera, con `DATABASE_CA_CERT` (API y seed) o `PGSSLROOTCERT` (respaldos) | Igual, con ese certificado **en lugar** de los de fábrica |
| Otro anfitrión remoto, sin certificado | Cifrado, sin comprobar al servidor |
| Esta máquina | La API cifra salvo `ssl: false`; seed y respaldos, como diga la URL |

## Comprobar contra el servidor real (sin credenciales)

```bash
npx tsx scripts/verify-tls-base/verificar.ts <anfitrión>:<puerto>
```

Usa un usuario inventado: con las raíces correctas llega a la autenticación y ahí se rechaza; con otra autoridad se corta en el saludo. Córrelo con
el anfitrión exacto de `DATABASE_URL` (solo anfitrión y puerto) **antes** de desplegar un cambio de certificado o de cadena de conexión.

## Si la API deja de conectar por el certificado

Síntoma: `/health` caído y en los registros `SELF_SIGNED_CERT_IN_CHAIN`, `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `CERT_HAS_EXPIRED` o
`ERR_TLS_CERT_ALTNAME_INVALID`.

1. Corre la comprobación de arriba desde tu máquina. Si ahí pasa, el problema es otro (red, contraseña, proyecto en pausa).
2. Si falla, descarga el certificado vigente (Supabase → Project Settings → Database → SSL Configuration), revisa su huella
   (`openssl x509 -in archivo.crt -noout -fingerprint -sha256`) y ponlo en `DATABASE_CA_CERT` (PEM; admite `\n`). Redespliega: con eso basta.
3. **Interruptor de emergencia**, solo si hay que levantar el servicio antes de tener el certificado: `DATABASE_TLS_SIN_VERIFICAR=1` y redespliega.
   La conexión sigue cifrada pero ya no comprueba al servidor, y cada arranque deja `db_tls_sin_verificar` en los registros. Quítalo el mismo día.
   Los respaldos respetan la misma variable.

## Cambiar las raíces del código

1. Consigue el certificado de una fuente oficial (panel de Supabase o el repositorio `supabase/cli`) y compara su huella con la de la cadena que presenta
   el servidor: `openssl s_client -starttls postgres -connect <anfitrión>:<puerto> -showcerts </dev/null`.
2. Agrégalo a los dos archivos **sin quitar** el anterior, actualiza las huellas de la prueba y corre la comprobación.
3. Quita la raíz vieja solo cuando ya no firme a ningún servidor en uso.
