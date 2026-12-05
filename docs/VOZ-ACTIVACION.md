# Voz de PM: activación de las 7 sucursales (stack cascada-v2)

Runbook ÚNICO para encender la voz de Los Taquitos de PM con su **número propio**: cada sucursal conserva su línea (Telmex, Telcel o conmutador) y, cuando
no contesta o está ocupada, un **desvío condicional** manda la llamada a un número puente de Twilio que llega al agente de voz.

```
Línea de la sucursal -> desvío condicional (no contesta / ocupado) -> número puente en Twilio (Elastic SIP Trunk, uno por sucursal)
  -> LiveKit Cloud (inbound trunk + regla de despacho: una sala por llamada) -> apps/voice-worker en Fly.io (dfw)
  -> cascada-v2: STT ElevenLabs Scribe v2 Realtime -> LLM por OpenRouter (dos niveles, proveedores ZDR) -> TTS ElevenLabs (respaldo de STT/TTS: Deepgram)
```

El stack de PM es **cascada-v2** (decisión del 6-nov-2026, `apps/voice-worker/README.md`). El camino anterior (Gemini Live) sigue en el código y en el script
(`--stack=gemini`); lo que es solo de ese camino está en el anexo A. Diseño del código: `docs/VOZ-PM.md` y `apps/voice-worker/README.md`.

> Honestidad primero. **Nada de esto se ha ejecutado contra cuentas de producción**: los scripts de Twilio, LiveKit y Fly están probados contra dobles y el worker
> contra telefonía falsa. Lo que no se pudo confirmar en el repo dice **«por confirmar»**; la sección 9 lista lo no verificado.

## 0. Quién hace qué

**D** = dueño (cuentas, pagos, trámites y decisiones que nadie puede tomar por él). **T** = equipo técnico (comandos, configuración y verificación).

| # | Paso | Quién | Tarda |
|---|---|---|---|
| 1 | Twilio: cuenta, método de pago y **Regulatory Bundle de México aprobado** (Constancia de Situación Fiscal + comprobante de domicilio en la localidad del prefijo, de 12 meses o menos) | D | La aprobación tarda «hasta varios días hábiles»: **empieza por aquí** |
| 2 | Desvío condicional de cada línea con su compañía telefónica (sección 4): contratarlo, confirmar códigos y costo; son 7 líneas (o más, si una sucursal tiene varias) | D (titular de la línea: PM) | Depende de la compañía; por confirmar |
| 3 | Visto bueno legal del guion de apertura de la llamada (aviso de privacidad y grabación: `docs/legal/aviso-privacidad-simplificado.md`) | D, con su abogado | Por confirmar |
| 4 | Cuentas y pago: Fly.io, LiveKit Cloud (proyecto de **producción**), ElevenLabs, OpenRouter y Deepgram (respaldo) | D | Minutos cada una; planes y precios por confirmar en cada proveedor |
| 5 | Decidir el tope mensual `VOICE_TOPE_MENSUAL_USD` (sección 7) | D | — |
| 6 | Comprar un número puente por sucursal (7) cuando el Bundle esté aprobado | D autoriza el gasto, T corre el comando | Minutos |
| 7 | Migraciones de voz aplicadas en la base (sección 2) | D autoriza (regla de la casa: nadie aplica SQL sin su OK), T verifica | — |
| 8 | Secreto de voz por sucursal, `VOICE_DNIS_MAP`, pregrabados, LiveKit, Twilio, preflight y despliegue en Fly (sección 3) | T | Una sesión |
| 9 | Llamadas de prueba (sección 6) y `VOICE_REQUIRE_CALL_TOKEN=true` | T llama y revisa; D escucha y da el visto bueno | — |
| 10 | Activar el desvío sucursal por sucursal y vigilar Indicadores | D (marca el código en cada línea) y T (vigila) | Días |

## 1. Las llaves: de dónde sale cada una y dónde se pega

Los valores **nunca** van al repo, a un chat ni a un PR. Se exportan en la terminal de quien despliega o se guardan en un archivo **fuera del repo**
(`--archivo-env=/ruta/voz.env`, con `chmod 600`); el script los pasa a Fly por la entrada estándar.

| Llave | De dónde sale | Dónde se pega |
|---|---|---|
| `ELEVENLABS_API_KEY` | Cuenta de ElevenLabs. STT Scribe v2 Realtime y TTS; el TTS descuenta créditos del plan (plan necesario: por confirmar) | Fly (script) |
| `OPENROUTER_API_KEY` | La misma del texto (ya la tiene la API en Vercel). Cerebro de la voz y generador de pregrabados | Fly (script) |
| `DEEPGRAM_API_KEY` | Cuenta de Deepgram. Respaldo automático de STT y TTS; sin ella la cascada v2 queda sin respaldo (el preflight lo avisa) | Fly (script) |
| `INTERNAL_SECRET` | **El mismo** que ya tiene la API en Vercel | Fly (script) |
| `ATIENDE_API_URL` | URL de producción de la API | Fly (script) |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | LiveKit Cloud, proyecto de producción > Settings > Keys | Fly (script) y la terminal para `npm run voz:livekit` |
| `LIVEKIT_SIP_URI` | LiveKit Cloud: host SIP del proyecto (`<proyecto>.sip.livekit.cloud`) | Solo la terminal (`npm run voz:twilio`) |
| `TWILIO_ACCOUNT_SID` y `TWILIO_AUTH_TOKEN` (o `TWILIO_API_KEY_SID` + `TWILIO_API_KEY_SECRET`) | Consola de Twilio | Solo la terminal |
| `TWILIO_BUNDLE_SID` y `TWILIO_ADDRESS_SID` | Twilio > Regulatory Compliance, con el Bundle de México **aprobado** | Solo la terminal, solo para comprar |
| Secreto de cada sucursal (7) | `POST /v1/restaurantes/:propertyId/admin/config/sucursales/:branchId/voz/secreto` con sesión de owner/admin; se muestra **una sola vez** | Fly, en la variable que nombra `secretoEnv` de su fila |
| `VOICE_DNIS_MAP` | Se arma a mano (sección 3, paso 5) | Fly (script) |
| `FLY_API_TOKEN` | `fly auth login` y `fly auth token` | Solo la terminal |

Banderas del stack (no son secretos; si no las exportas el script las sube encendidas): `VOZ_CASCADA_V2_HABILITADA=1`, `VOZ_ESCALERA=cascada-v2,cascada-openrouter`,
`VOZ_CEREBRO_DOS_NIVELES=1`. Opcionales: `VOZ_LLM_PROVEEDORES_ZDR` (sin valor = los de la plataforma: `google-vertex,amazon-bedrock,azure`),
`VOICE_TOPE_MENSUAL_USD`, `VOICE_COSTO_MAX_LLAMADA_USD` (por omisión US$0.50) y `VOZ_CIERRE_SERVIDOR` (ver abajo).

- **`VOZ_RUIDO`: déjala sin valor (`ninguno`).** La medición por LiveKit del 8-nov-2026 (r3, `scripts/voz-medicion-real-audio/e2e-livekit.ts`) encontró que con
  `krisp-telefonia` y plática de fondo a 10 dB el worker dejaba de oír al cliente y colgó en 13 de 30 llamadas; sin Krisp, 0 cuelgues. El preflight avisa si la enciendes.
- **`VOZ_CIERRE_SERVIDOR`** es la bandera del PR #854 (el servidor lee el resumen y cierra el pedido tras el «sí»). **Ese PR sigue abierto: el worker de `main` todavía
  no la lee.** Cuando se fusione nace encendida; para desplegar con ella apagada, `export VOZ_CIERRE_SERVIDOR=0` (el script la sube si trae valor). Su efecto en
  latencia no está medido con audio real.
- En la **API (Vercel)**: `VOICE_REQUIRE_CALL_TOKEN=true`, solo **después** de la llamada de prueba (sección 6). Lo pone quien administra Vercel.

## 2. Antes de empezar

1. La API está desplegada con el código de `main`. El worker y la API pueden desplegarse en cualquier orden.
2. **Migraciones de voz que deben estar en la base de producción** (número interno de `packages/domain-restaurantes/migrations/`): 025 (configuración y
   conversaciones de voz), 026 (secreto por sucursal y token por llamada), 030 (aviso de privacidad y consentimiento de grabación), 035 (KPI y alertas de costo),
   060 (cierre de llamadas huérfanas), 067 (modo de entrada, gasto del mes y latencia) y 103 (voz telefónica de ElevenLabs por sucursal; sin ella se usa la voz por
   omisión). La 055 (ajustes del agente: modelo de la voz) es opcional: sin ella el código usa los valores de siempre. **Cuáles están aplicadas hoy en producción: por
   confirmar** (este documento no lo pudo comprobar; no se aplica SQL sin el OK del dueño).
3. En el panel, Agente de voz > Voz, por cada sucursal: voz elegida, Comportamiento y Mensaje inicial (debe decir «asistente virtual»). «Agente habilitado» se enciende
   al llegar a las llamadas de prueba.
4. Lista de las 7 sucursales con su `branchSlug`, su(s) línea(s) y su compañía telefónica: **por confirmar** con PM (este repo no la trae).

## 3. Orden de activación (equipo técnico)

Empieza por **una** sucursal en `modoEntrada: "prueba"` y en horario valle (por confirmar con PM); las otras seis repiten los pasos 4 a 8.

1. **Pregrabados (una vez).** `OPENROUTER_API_KEY=... npm run voz:pregrabados -- --tope-usd=0.25`; luego `npm run voz:pregrabados -- --verificar` (15 WAV válidos) y
   **escúchalos** (`afplay apps/voice-worker/assets/handoff.wav`). Viven en `apps/voice-worker/assets/*.wav` (ignorados por git) y viajan **en la imagen**: sin los 15
   el worker no contesta y el script no despliega. Hueco conocido: el generador usa el TTS de OpenRouter, no ElevenLabs, así que la voz de los pregrabados no es la
   del agente (igualarla: por confirmar).
2. **Secreto de voz de cada sucursal** (endpoint de la sección 1). Guárdalo en una variable propia por sucursal (`VOICE_SECRET_<SUCURSAL>`): el preflight rechaza dos
   sucursales con la misma variable.
3. **LiveKit.** `npm run voz:livekit` (ensayo) y después `npm run voz:livekit -- --ejecutar`: crea el *inbound trunk* (solo acepta los números de `VOICE_DNIS_MAP`,
   con los encabezados SIP como atributos `sip.h.*`) y la regla de despacho **individual** con prefijo `llamada-`. Recomendado: `LIVEKIT_ALLOWED_ADDRESSES` con las
   direcciones SIP de Twilio (lista no verificada aquí).
4. **Twilio.** `npm run voz:twilio -- --lada=999` (ensayo). Con el Bundle aprobado: `npm run voz:twilio -- --ejecutar --comprar`, una vez por sucursal (precio por
   número: por confirmar en Twilio). Crea el Elastic SIP Trunk, apunta el *origination* a LiveKit y asocia el número. **Anota cada número puente.**
5. **`VOICE_DNIS_MAP`: una fila por sucursal (7).** La clave es el número puente; `numerosSucursal` lleva la(s) línea(s) de esa sucursal que desvían (sin ellas, un
   desvío que re-origina la llamada llega con el número de la sucursal como si fuera el del cliente):
   ```
   export VOICE_DNIS_MAP='{"+52999XXXXXXX":{"orgSlug":"los-taquitos-de-pm","organizationId":"<uuid>","propertyId":"<uuid>","branchSlug":"<slug>","secretoEnv":"VOICE_SECRET_<SUCURSAL>","modoEntrada":"prueba","numerosSucursal":["+52999YYYYYYY"]}, ...}'
   ```
   `modoEntrada: "prueba"` deja las llamadas de prueba fuera del KPI de ventas recuperadas; al aprobar la sucursal cámbialo a `desborde` y vuelve a desplegar.
6. **Preflight.** `npm run voz:preflight -- --sucursales=7`: dice, solo con nombres, qué falta (pregrabados, fila por sucursal, secreto de sucursal sin variable,
   `numerosSucursal` en desborde, llaves del stack, banderas de la cascada apagadas). Sale con 1 si falta algo. Para activar solo la primera sucursal, omite
   `--sucursales`.
7. **Fly.** `bash scripts/voz/desplegar-worker.sh --sucursales=7` (ensayo: corre el mismo preflight y lista **nombres** de secretos y pasos) y luego
   `bash scripts/voz/desplegar-worker.sh --sucursales=7 --ejecutar`: crea la app, sube los secretos por entrada estándar y despliega **una sola máquina** en Dallas.
   Comprueba `fly checks list -a atiende-voice-worker` (salud en 200) y `fly logs -a atiende-voice-worker` (busca `worker_escuchando`). `/salud` da 503 con los
   **motivos** si algo impide atender, y lista en `avisos` lo que no lo impide (sin tope mensual, cascada v2 pedida a medias, Krisp encendido).
8. **Llamadas de prueba** (sección 6), y solo si pasan: `VOICE_REQUIRE_CALL_TOKEN=true` en Vercel.
9. **Desvío condicional** de esa sucursal (sección 4), en horario valle, y vigila Indicadores 3 días (métricas y rollback: `docs/VOZ-PM.md` sección 7).
10. Repite con las demás sucursales, una por una.

## 4. Desvío condicional: guion para pedírselo a la compañía telefónica

Lo contrata y lo verifica **PM (titular de la línea)** con su compañía; los códigos de abajo salen de fuentes secundarias y **no están verificados en el sitio de Telmex**. La compañía confirma
códigos, costo y si el desvío a un número fijo (o a un 800) entra en el paquete de llamadas ilimitadas.

> «Quiero activar el desvío de llamadas **cuando no contestan** (a los 20 segundos) y **cuando la línea está ocupada** de la línea XXX-XXXX hacia el número +52 XXX XXX XXXX. Necesito
> el desvío **condicional**, no el total, y saber: (1) cuál es el código de activación y de cancelación para cada caso; (2) cuánto cuesta por mes y por llamada desviada; (3) si el
> tramo desviado lo paga la línea de la sucursal; (4) si al número que recibe la llamada le llega el **número del cliente** o el de la sucursal.»

| Compañía | Códigos reportados (confirmar con la compañía) |
|---|---|
| Telmex fija, servicio "Sígueme" | `*61*número` no contesta (~20 s), `*67*número` ocupado, `*21*número` todas; cancelar con `#21#` (aprox. MXN 29.87 al mes por línea, con varias líneas más) |
| Telcel | `**61*número#` no contesta, `**67*número#` ocupado, `**62*número#` apagado; cancelar con `##002#` |
| Izzi, Totalplay, conmutador IP (Grandstream, Yeastar, 3CX) | "Desvío de llamadas" / desvío por ocupado o sin respuesta hacia un número externo por su troncal; pregunta a PM si tienen conmutador IP (el SIP directo conserva el caller ID original) |

**Caller ID tras el desvío: no verificado para México.** Si la compañía re-origina la llamada, el puente puede recibir el número de la sucursal. El worker ya lo trata como «sin teléfono confiable»: el agente pide el
teléfono al cliente, se lo repite y lo confirma antes de tomar el pedido, y solo entonces se emite el token. En la **primera llamada desviada real**:
1. Mira en los logs `telefono_no_confiable` (con `motivo` y `desviada`): si no aparece, el caller ID del cliente sí llega; si aparece con `numero_sucursal` o `numero_de_desvio`, se confirma que la red re-origina.
2. Mira `sip_atributos` para ver si llegan `sip.h.diversion` o `sip.h.history-info`.
3. En Twilio (Monitor > Logs > Calls) revisa el `From` de la llamada entrante.

## 5. Cómo apagarlo en 1 minuto (de menos a más drástico; ninguno borra pedidos ni conversaciones)

1. **Quitar el desvío** marcando desde la línea el código de cancelación de la compañía (Telmex: `#21#`). Efecto inmediato: el teléfono vuelve a sonar solo en la sucursal.
2. **Apagar el agente:** Agente de voz > "Agente habilitado" en off (la sucursal responde con el pregrabado de desborde y deja callback).
3. **Parar el worker:** `fly scale count 0 -a atiende-voice-worker` (para volver: `fly scale count 1 -a atiende-voice-worker`).
4. **Quitar las llaves del proveedor:** `fly secrets unset ELEVENLABS_API_KEY OPENROUTER_API_KEY DEEPGRAM_API_KEY -a atiende-voice-worker` (stack `gemini`: `GEMINI_API_KEY`).

## 6. Lista de verificación final: la llamada de prueba

Directa al número puente (sin desvío todavía), desde un celular propio, con la sucursal en `modoEntrada: "prueba"`.

Antes de marcar:

- [ ] `npm run voz:preflight -- --sucursales=<n>` sale con 0.
- [ ] `fly checks list -a atiende-voice-worker`: salud en 200; en los logs, `worker_escuchando` y ningún `worker_motivo`.
- [ ] Revisados los `worker_aviso` del arranque (cada uno es una decisión consciente, no un descuido).
- [ ] «Agente habilitado» encendido en la sucursal.

Primera llamada (cualquier pedido):

- [ ] El agente contesta, se presenta como asistente virtual y dice el aviso de grabación.
- [ ] En los logs, `sip_atributos` lista `sip.phoneNumber` y `sip.trunkPhoneNumber` (si los nombres difieren, el único lugar a ajustar es
      `apps/voice-worker/src/telefonia/sip-atributos.ts`).
- [ ] La llamada la atendió el escalón `cascada-v2` (no bajó a `cascada-openrouter`) y no hubo respaldo a Deepgram sin motivo (nombre exacto de esos eventos en el log: por confirmar).

Las 5 llamadas:

| Llamada | Qué revisar |
|---|---|
| 1. Pedido a domicilio completo | En los logs no aparece `telefono_no_confiable`; **pedido creado** en Pedidos con origen *voz*; el cliente existe en Cliente 360 y su conteo de pedidos sube en 1 |
| 2. Pedido para recoger | Pedido creado; comanda en el POS (si el outbox de SoftRestaurant está activo) |
| 3. Queja / pedir persona | Conversación `escalado` con callback visible en Agente de voz > Conversaciones |
| 4. DTMF `0` | Pasa a una persona; callback creado |
| 5. Colgar a media llamada | Conversación cerrada como `abandonado` y sin pedido huérfano |

Después:

- [ ] Agente de voz > Indicadores muestra las llamadas, su **latencia** (objetivos abajo) y su **costo** (`core.usage_cost_event`, categoría `voz`).
- [ ] El dueño escuchó al menos una llamada completa y da el visto bueno de voz, tono y guion.
- [ ] `VOICE_REQUIRE_CALL_TOKEN=true` en Vercel (API) y una llamada más para confirmar que sigue creando pedidos.
- [ ] `modoEntrada` de la sucursal en `desborde`, con `numerosSucursal` lleno, y vuelto a desplegar.
- [ ] En la **primera llamada desviada real**: revisar `telefono_no_confiable` y `sip.h.diversion` / `sip.h.history-info` (sección 4).

### Objetivos de latencia (realistas para la cascada)

La latencia que importa es **del fin de la voz del cliente al primer audio del agente**. En una cascada se suman STT, cerebro y TTS: los objetivos de voz a voz de
Gemini Live (p95 < 1.5 s, p50 < 0.8 s; anexo A) **no aplican**.

| | Valor | Fuente |
|---|---|---|
| Última medición | p50 ≈ 7.6 s | Dato del equipo de medición (arnés `scripts/voz-medicion-real-audio`). El informe **no está en este repo**: cifra, fecha y condiciones por confirmar |
| Meta | p50 de 4 s | Meta del proyecto; quién la fijó y el p95: por confirmar |

Hasta llegar a la meta, la espera se cubre con el acuse y las frases de espera de la cascada. El panel (Indicadores) todavía compara contra el objetivo anterior de
p95 < 1.5 s (`docs/VOZ-PM.md`): esa referencia es de Gemini Live.

## 7. Tope mensual `VOICE_TOPE_MENSUAL_USD` (decisión del dueño)

- **Sin valor (o `sin_tope`) no hay tope**: ninguna llamada se corta por gasto; el preflight y `/salud` lo avisan. Con un número en USD, al alcanzarlo la sucursal
  responde con el pregrabado `tope_mensual` y deja callback. `topeMensualUsd` en una fila de `VOICE_DNIS_MAP` lo sobreescribe por organización.
- El tope cuenta lo que el worker registra en `core.usage_cost_event` (categoría `voz`); Twilio, LiveKit y Fly se facturan aparte.
- **Monto sugerido para la cascada-v2: por confirmar.** El cálculo que traía este documento (US$100 piloto, US$750 con 5 sucursales) era del costo de Gemini Live y
  no aplica a este stack. Las tarifas de la cascada están en `packages/voice-core/src/config-plataforma.ts`; el monto sale de las primeras llamadas reales y de la
  primera factura.
- Tope por llamada: `VOICE_COSTO_MAX_LLAMADA_USD` (por omisión US$0.50).

## 8. Meta (WhatsApp): confirma el método de pago

Desde el **1-oct-2026** Meta cobra los mensajes de servicio de WhatsApp en México (US$0.0085 por mensaje a partir del 1,001 de cada número al mes; unos US$30 al mes para PM). Según los proveedores,
**sin método de pago en la cuenta de Meta esos mensajes dejan de entregarse**. Confirma en Meta Business > Facturación y pagos que la cuenta de Atiende tiene un método de pago activo. La página de
desarrolladores de Meta todavía dice que son gratis (contradicción sin resolver) y la política de precios para proveedores de IA (vigente desde 16-feb-2026) está **sin verificar**.

## 9. Qué NO está verificado (se confirma con la primera llamada real)

- El despliegue en Fly: nunca se ejecutó contra una cuenta real. En particular, que `fly secrets import` lea bien el valor entre comillas de `VOICE_DNIS_MAP`
  (un JSON) se probó solo contra un `fly` falso.
- El binario nativo de LiveKit dentro de la imagen de Linux y los scripts de LiveKit y Twilio contra cuentas de producción.
- ElevenLabs y Deepgram por la red telefónica real (las mediciones usaron voz sintética por LiveKit, sin troncal).
- La latencia de punta a punta por teléfono (la telefonía suma a lo medido) y el efecto de `VOZ_CIERRE_SERVIDOR`.
- El caller ID y los encabezados `Diversion` / `History-Info` desde la red mexicana; códigos y costos de desvío de cada compañía; disponibilidad de números 999 en Twilio.
- El estado de las migraciones en producción, la lista de las 7 sucursales y el monto del tope.
- El turno del cliente (`x-atiende-call-turn`) se reenvía a la API en cada herramienta; si la transcripción llega **después** de la herramienta, esa confirmación se
  rechaza por «mismo turno» (falla segura: el modelo vuelve a preguntar). Conviene medirlo en la primera llamada real.

## Anexo A. Camino anterior: Gemini Live (`--stack=gemini`)

Sigue soportado: `bash scripts/voz/desplegar-worker.sh --stack=gemini` exige `GEMINI_API_KEY` (Google AI Studio, proyecto con Cloud Billing) y sube, si traen valor,
`OPENROUTER_API_KEY`, `GEMINI_BACKEND`, `VERTEX_PROJECT`, `VERTEX_LOCATION` y `VERTEX_SERVICE_ACCOUNT_JSON`; no sube las llaves ni las banderas de la cascada. Solo
de ese camino: la prueba ciega (`VOZ_EVALS_REAL=1 GEMINI_API_KEY=... VOZ_EVALS_MAX_USD=2 npm run evals:voz:real -w @atiende/domain-restaurantes`, criterio >= 95 % de
comandas correctas y 0 violaciones de reglas duras), el VAD (`VOICE_VAD_SILENCIO_MS`, `VOICE_VAD_SENSIBILIDAD_FIN`), los objetivos p95 < 1.5 s / p50 < 0.8 s y el
cálculo de costo de `packages/voice-core/src/costo-gemini.ts`. Nada de eso se verificó contra la API real.
