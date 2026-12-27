// GET|POST /v1/restaurantes/whatsapp/webhook — port de
// restaurantes/supabase/functions/whatsapp-webhook/index.ts. Sin authMiddleware, sin
// Supabase Auth de usuario: verificación propia por firma HMAC (X-Hub-Signature-256)
// sobre los BYTES CRUDOS del body (ver diseño Fase 1 §4.3b).
//
// CRÍTICO (detalle real que causó bugs reales, según la investigación de patrones):
// esta ruta lee el body con `c.req.raw.arrayBuffer()`, NUNCA `.text()`/`.json()` de
// Hono ni ningún middleware de parseo de JSON montado antes — si algo ya consumió el
// stream del Request, la verificación HMAC falla en falso (o peor, valida un body
// distinto del que Meta realmente firmó). Por eso apps/api/src/app.ts monta este
// sub-Hono ANTES/SIN heredar ningún middleware global de body-parsing, y este archivo
// nunca importa ni usa `c.req.json()`.
import { Hono } from "hono";
import { descripcionSeguraDeError, FUNCION_ASINCRONA_MAX_MS, FUNCION_MAX_MS, LEASE_TURNO_ASINCRONO_SEGUNDOS, MARGEN_CIERRE_TURNO_MS, PASADA_ESTIMADA_MS, esperaEfectivaMs, extractMetaInboundMessages, procesarEstadosEntrega, liberarTurnoTrasFalloDeFaseB, extractMetaPhoneNumberId, extractMetaEchoes, registrarEcoDeApp, registrarMotivoNotaDeVoz, LIMITE_NOTAS_POR_ORGANIZACION_DIA, recibirMensajeConEspera, resolveAgentConfig, responderTrasEspera, splitMetaPayloadByChannel, verifyMetaSignature, revocarAvisosPorTelefono, revocarMarketingPorTelefono, emitirNotificacionConCorreo } from "@atiende/domain-restaurantes";
import { rateLimit } from "@atiende/core-ratelimit";
import { extractMetaStatuses } from "@atiende/whatsapp-gateway";
import type { ArrendamientoDeTurno, EventoEntregaFallida } from "@atiende/domain-restaurantes";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { emitirNotificacion } from "@atiende/db";
import { constantTimeEqual, requestActor } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import { CupoPorClave } from "../../../cupo-por-clave.ts";
import { silencioRafagaAsincronaMs, waitUntilDeVercel } from "../../../en-segundo-plano.ts";
import { enviarLoEncolado } from "./whatsapp-salidas.ts";
import { tramosDeSistema } from "./whatsapp-tramos.ts";
import { barrerTurnosHuerfanosWhatsApp } from "./whatsapp-turnos-huerfanos.ts";
import { ALTA_CONFIRMADA_TEXTO, BAJA_CONFIRMADA_TEXTO, BAJA_DE_ORGANIZACION_TEXTO, esPalabraBaja, procesarBajaOAlta } from "../../../supresion/index.ts";
import { procesarWebhookDeCuenta } from "../../../mensajeria/alta-plantillas.ts";
import { autorizarWebhookMeta, numeroAutorizado } from "../../../whatsapp-credenciales/index.ts";
import type { PuertoNotasDeVoz } from "@atiende/domain-restaurantes";

const MAX_BODY_BYTES = 256 * 1024;
/** Turnos del agente a la vez POR numero / organizacion en esta instancia. Un turno ya no retiene conexion mientras el modelo piensa (corre por tramos cortos); este cupo es
 *  la segunda defensa: una rafaga de un solo restaurante hace fila sin conexion tomada en vez de repartirse todo el proceso. Sin lugar a tiempo: 503 y Meta reintenta (o lo retoma el barredor). */
const TURNOS_A_LA_VEZ = 3;
/** Recepcion y respuesta JUNTAS por numero: la base atiende 5 trabajos a la vez por instancia y un solo numero siempre deja al menos uno libre. */
const TRABAJOS_POR_NUMERO = TURNOS_A_LA_VEZ + 1;
const ESPERA_DE_LUGAR_MS = 8_000;
const ESPERA_DE_LUGAR_ASINCRONA_MS = 20_000;
/** El webhook solo barre un turno huerfano si a su funcion le quedan al menos esto (un turno del agente + cierre). */
const MARGEN_BARRIDO_EN_WEBHOOK_MS = 25_000;

/** Dia calendario (America/Merida) para la clave de dedupe de la notificacion de tope. */
const diaMerida = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Merida", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// Hallazgo de auditoría (ALTO, "packages/core-ratelimit cataloga la categoría
// 'conversation:inbound-webhook' -- ABIERTA (degrada a memoria, nunca a cero) ver
// endpoint-policy.ts -- pero ningún webhook real la invocaba"). La firma HMAC ya
// garantiza que el remitente es Meta real -- este límite es la segunda línea que la
// propia fila de la tabla documenta: acotar la ráfaga de procesamiento (turn handler
// -> LLM -> outbox) por número de WhatsApp de esta organización, nunca dejarla sin
// tope. Ante negativa, 429 (no 200 silencioso ni 5xx) -- Meta reintenta con 429 igual
// que con 5xx.
const INBOUND_WEBHOOK_RATE_LIMIT = { max: 120, windowMs: 60_000 } as const;

/** Eventos del catalogo de notificaciones que este webhook produce cuando Meta reporta una entrega fallida (`statuses[].status = "failed"`).
 *  Sin PII: solo un codigo de motivo o un conteo. El catalogo y docs/NOTIFICACIONES.md los listan como conectados a ESTE archivo. */
const EVENTOS_ENTREGA_FALLIDA = [
  "restaurantes.whatsapp.entrega_fallida_pedido",
  "restaurantes.whatsapp.entrega_fallida",
  "restaurantes.whatsapp.entregas_fallidas_varias",
] as const satisfies readonly EventoEntregaFallida[];

export function restaurantesWhatsAppRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const cupoRecepcion = new CupoPorClave({ porClave: TURNOS_A_LA_VEZ }); // la recepcion sin espera corre el turno ahi mismo
  const cupoNumero = new CupoPorClave({ porClave: TRABAJOS_POR_NUMERO });
  const cupoRespuesta = new CupoPorClave({ porClave: TURNOS_A_LA_VEZ });

  // Handshake de verificación real de Meta: GET con
  // hub.mode/hub.verify_token/hub.challenge.
  app.get("/v1/restaurantes/whatsapp/webhook", async (c) => {
    const mode = c.req.query("hub.mode");
    const token = c.req.query("hub.verify_token");
    const challenge = c.req.query("hub.challenge");
    if (mode === "subscribe" && constantTimeEqual(token ?? null, deps.env.whatsappVerifyToken)) {
      return c.text(challenge ?? "");
    }
    // Varias apps de Meta suscritas a la MISMA URL (credenciales por organizacion, migracion 0090): cada app puede traer su propio
    // verify token. Solo se consulta si el de plataforma no coincidio y la funcion esta configurada; sin ella, 403 como siempre.
    if (mode === "subscribe" && token && deps.whatsappMeta && (await deps.whatsappMeta.resolutor.verifyTokenValido(token))) {
      return c.text(challenge ?? "");
    }
    return c.text("Forbidden", 403);
  });

  app.post("/v1/restaurantes/whatsapp/webhook", async (c) => {
    // El reloj del presupuesto de 30 s arranca al entrar al handler: la lectura del body y la verificacion de firma ya cuentan.
    const reloj = deps.relojMs ?? Date.now;
    const inicioMs = reloj();
    const finFuncionMs = inicioMs + FUNCION_MAX_MS;
    const declaredLength = Number(c.req.header("content-length") ?? 0);
    if (!Number.isFinite(declaredLength) || declaredLength < 0 || declaredLength > MAX_BODY_BYTES) {
      return c.text("Payload too large", 413);
    }
    const rawBody = new Uint8Array(await c.req.raw.arrayBuffer());
    if (rawBody.byteLength > MAX_BODY_BYTES) return c.text("Payload too large", 413);

    if (!deps.env.whatsappAppSecret) return c.text("Webhook not configured", 503);
    const firma = c.req.header("x-hub-signature-256") ?? null;
    // Credenciales por organizacion (migracion 0090): la firma puede ser de la app de plataforma o de la app propia de una
    // organizacion. Sin `whatsappMeta` solo vale la de plataforma (exactamente como antes). El JSON se lee antes de saber quien firmo
    // SOLO para conocer los `phone_number_id` candidatos; nada del payload se usa hasta que la firma este verificada.
    let payloadSinVerificar: unknown;
    let jsonValido = true;
    try {
      payloadSinVerificar = JSON.parse(new TextDecoder().decode(rawBody));
    } catch {
      jsonValido = false;
    }
    let autorizacion: Awaited<ReturnType<typeof autorizarWebhookMeta>>;
    if (!deps.whatsappMeta) {
      if (!(await verifyMetaSignature(rawBody, firma, deps.env.whatsappAppSecret))) return c.text("Invalid signature", 401);
      autorizacion = { ok: true, autorizacion: { tipo: "plataforma", excluidos: new Set<string>() } };
    } else {
      autorizacion = await autorizarWebhookMeta({
        rawBody,
        firma,
        secretoPlataforma: deps.env.whatsappAppSecret,
        resolutor: deps.whatsappMeta.resolutor,
        numerosDelPayload: () => (jsonValido ? splitMetaPayloadByChannel(payloadSinVerificar).flatMap((b) => (b.phoneNumberId ? [b.phoneNumberId] : [])) : []),
      });
      if (!autorizacion.ok) return autorizacion.status === 503 ? c.text("Credentials temporarily unavailable", 503) : c.text("Invalid signature", 401);
    }
    const quienFirmo = autorizacion.autorizacion;

    if (!jsonValido) return c.text("Invalid JSON", 400);
    const payload: unknown = payloadSinVerificar;

    const phoneNumberId = extractMetaPhoneNumberId(payload);

    // Hallazgo de auditoría (ALTO) — ver comentario de cabecera del archivo.
    // Evaluado DESPUÉS de verificar la firma (para no gastar cupo en tráfico que ni
    // siquiera prueba ser de Meta) pero ANTES de abrir sesión de base de datos.
    const inboundAllowed = await rateLimit(
      `conversation:inbound-webhook:${requestActor(c.req.raw, phoneNumberId ?? "sin-numero")}`,
      INBOUND_WEBHOOK_RATE_LIMIT.max,
      INBOUND_WEBHOOK_RATE_LIMIT.windowMs,
      { category: "conversation:inbound-webhook" },
    );
    if (!inboundAllowed) return c.text("Too Many Requests", 429);

    // Avisos de la CUENTA (plantilla aprobada o rechazada, cuenta desconectada): no traen numero, asi que van aparte de los lotes por numero y en su propia
    // transaccion. Un error real pide reintento (idempotente); lo demas se acusa.
    try {
      await procesarWebhookDeCuenta(deps, payload, quienFirmo);
    } catch (err) {
      logEvent(c, "error", "whatsapp_webhook_cuenta_fallo", { codigo: (err as { code?: unknown } | null)?.code ?? null });
      return c.text("Temporarily unavailable", 503);
    }

    // POR TRAMOS (todas las organizaciones): cada mensaje se recibe en una transaccion corta que SE CONFIRMA y toma el arrendamiento de la conversacion; el modelo (y la
    // transcripcion de una nota de voz) corre SIN transaccion ni conexion; la respuesta se guarda y se encola en otra corta que antes comprueba el arrendamiento. Un mensaje
    // que llega con la conversacion ocupada no espera a nadie: queda en el hilo y lo contesta quien tiene el turno.
    //
    // PM-C5 (espera de rafagas): con `replyDebounceSeconds` > 0 se espera entre recibir y responder, para contestar todo junto. Sin espera (lo normal) se responde enseguida
    // y este arreglo queda vacio.
    //
    // TURNO ASINCRONO (cerebro v2 o `WHATSAPP_TURNO_ASINCRONO`): TODO mensaje de esa organizacion va por este camino diferido aunque la espera sea 0, y su
    // fase B corre DESPUES del 200 a Meta (`waitUntil` de Vercel) con la vida extendida de la funcion (FUNCION_ASINCRONA_MAX_MS): el turno de Luna por Azure
    // ZDR (2-5 vueltas de 3-6 s) ya no se corta a los 18 s. Sin contexto de Vercel (local, arnes de medicion) la fase B se espera antes de responder, con el
    // mismo presupuesto extendido, para que el arnes lea la respuesta en la misma peticion.
    type Diferido = { organizationId: string; messageId: string; phone: string; phoneNumberId: string; propertyId: string | null; esperaSegundos: number; asincrono: boolean; recibidoEnMs?: number; turno: ArrendamientoDeTurno; /** Solo sin espera: se evalua este mensaje, no los anteriores que nadie contesto (p. ej. los que atendio una persona). */ desdeUsuario?: number };
    const diferidos: Diferido[] = [];
    let organizacionAtendida: string | null = null;

    // Webhook público/de sistema, sin authMiddleware/dbSession -- abre sus propias
    // sesiones de sistema (`userId: null`), igual que public.ts/voice-tools.ts: una corta por unidad, ninguna abierta mientras responde un servicio externo.
    const enSistema = <T>(fn: (db: TenantDbSession) => Promise<T>): Promise<T> => deps.engine.withAppSession({ userId: null }, fn);
    const tramos = tramosDeSistema(deps);
    // Notas de voz: un numero de una app propia descarga su media con el token de ESA app (la media de Meta es por app); sin credencial
    // propia, el puerto de plataforma de siempre. Si la credencial no se puede leer, ese numero no transcribe (pide escribir).
    const puertosNotas = new Map<string, PuertoNotasDeVoz | undefined>();
    const puertoNotasDeVozDe = async (phoneNumberId: string): Promise<PuertoNotasDeVoz | undefined> => {
      if (puertosNotas.has(phoneNumberId)) return puertosNotas.get(phoneNumberId);
      let puerto: PuertoNotasDeVoz | undefined = deps.notasDeVoz;
      if (deps.whatsappMeta) {
        try {
          const credencial = await deps.whatsappMeta.resolutor.credencialDeNumero(phoneNumberId);
          if (credencial) puerto = deps.notasDeVozConToken?.(credencial.accessToken);
        } catch {
          puerto = quienFirmo.tipo === "credencial" ? undefined : deps.notasDeVoz;
        }
      }
      puertosNotas.set(phoneNumberId, puerto);
      return puerto;
    };

    /** Contesta mensajes ya recibidos, uno por uno. Devuelve true si alguno quedo para reintento. */
    const responder = async (lista: readonly Diferido[], turnoAsincrono: boolean): Promise<boolean> => {
      let hayReintento = false;
      for (const d of lista) {
        try {
          const outcome = await responderTrasEspera(tramos, deps.turnHandler, {
            organizationId: d.organizationId,
            messageId: d.messageId,
            phone: d.phone,
            phoneNumberId: d.phoneNumberId,
            propertyId: d.propertyId,
            turno: d.turno,
            ...(d.desdeUsuario !== undefined ? { desdeUsuario: d.desdeUsuario } : {}),
            finFuncionMs: inicioMs + (turnoAsincrono ? FUNCION_ASINCRONA_MAX_MS : FUNCION_MAX_MS),
            reloj,
            ...(turnoAsincrono ? { turnoAsincrono: true } : {}),
            // B03: cuando lo envio el cliente (ventana de 24 h de los botones).
            ...(d.recibidoEnMs !== undefined ? { recibidoEnMs: d.recibidoEnMs } : {}),
          });
          if (outcome.retryable) hayReintento = true;
        } catch (err) {
          hayReintento = true;
          logEvent(c, "error", "restaurantes_whatsapp_fase_b_fallida", { mensajes: lista.length, asincrono: turnoAsincrono, error: descripcionSeguraDeError(err) });
          // Ni siquiera se pudo marcar el fallo (la base no respondio): se intenta soltar el turno que confirmo la recepcion para que Meta reintente (o el barredor de turnos
          // huerfanos lo retome) y los mensajes siguientes no se absorban sin respuesta.
          try {
            await enSistema((db) => liberarTurnoTrasFalloDeFaseB(deps.restaurantesRepo(db), { organizationId: d.organizationId, messageId: d.messageId, phone: d.phone, turno: d.turno }));
          } catch (errLiberar) {
            // Sin base no se puede liberar: manda el vencimiento del arrendamiento (45 s; 90 s en modo asincrono).
            logEvent(c, "error", "restaurantes_whatsapp_turno_sin_liberar", { mensajes: lista.length, error: descripcionSeguraDeError(errLiberar) });
          }
        }
      }
      return hayReintento;
    };

    const fase1 = await cupoRecepcion.usar(phoneNumberId ?? "sin-numero", ESPERA_DE_LUGAR_MS, () => cupoNumero.usar(phoneNumberId ?? "sin-numero", ESPERA_DE_LUGAR_MS, async () => {
      // Modelo PM: un numero de WhatsApp por sucursal. `resolveWhatsAppChannel` devuelve la
      // organizacion y, si el numero pertenece a una sucursal, esa sucursal; contra una base
      // sin la migracion 023 cae al numero por defecto de la organizacion (mismo
      // comportamiento de antes).
      //
      // Un POST firmado puede traer varios `changes`, cada uno con SU phone_number_id: cada
      // mensaje se rutea con el numero que lo recibio (nunca con el del primer change). Un change
      // sin numero o con numero desconocido se acusa en silencio sin arrastrar sus mensajes a otro tenant.
      let hadRetryableFailure = false;
      let processedAny = false;
      // Ola 4 (H2): ya no cabe otro turno del agente en la vida de la funcion; el resto del lote queda para el reintento de Meta.
      let sinTiempo = false;
      // Correos de respaldo encolados por entregas fallidas (el WhatsApp no llego): se despachan al final aunque el webhook solo traiga statuses.
      let correosDeRespaldo = 0;
      // Coexistencia: un eco de la app que no se pudo guardar pide reintento de Meta (el wamid vuelve a reclamarse sin duplicar).
      let ecoFallo = false;
      // Una lectura de la bandera por organizacion y POST (en savepoint: un error de Postgres no aborta el lote; ante la duda, el camino de siempre).
      const asincronoPorOrg = new Map<string, boolean>();
      const esAsincrono = async (db: TenantDbSession, organizationId: string): Promise<boolean> => {
        if (!deps.turnoAsincrono) return false;
        if (!asincronoPorOrg.has(organizationId)) {
          const leer = deps.turnoAsincrono;
          asincronoPorOrg.set(organizationId, await deps.restaurantesRepo(db).runWithRowSavepoint(() => leer(db, organizationId)).catch(() => false));
        }
        return asincronoPorOrg.get(organizationId) === true;
      };
      for (const batch of splitMetaPayloadByChannel(payload)) {
        const phoneNumberIdOfBatch = batch.phoneNumberId;
        if (!phoneNumberIdOfBatch) continue;
        // Una app solo habla por sus numeros: la de plataforma por los que no tienen app propia y la de una organizacion por los suyos.
        // Un change ajeno se acusa en silencio, igual que un numero desconocido.
        if (!numeroAutorizado(quienFirmo, phoneNumberIdOfBatch)) continue;
        const incomingMessages = extractMetaInboundMessages(batch.payload);
        // Estados de entrega de mensajes SALIENTES (delivered/read/failed): no son mensajes del cliente.
        const estadosEntrega = extractMetaStatuses(batch.payload);
        // Coexistencia (`smb_message_echoes`): lo que el personal contesta desde la app de WhatsApp Business. `history` y `smb_app_state_sync` siguen acusandose sin escribir (PR-14).
        const { ecos } = extractMetaEchoes(batch.payload);
        if (incomingMessages.length === 0 && estadosEntrega.length === 0 && ecos.length === 0) continue;
        const channel = await enSistema(async (db) => {
          const repo = deps.restaurantesRepo(db);
          const canal = await repo.resolveWhatsAppChannel(phoneNumberIdOfBatch);
          // Número no configurado en la plataforma: ack silencioso, no reintento (tambien para sus statuses: ningun wamid ajeno se procesa).
          if (!canal) return null;
          const { organizationId } = canal;
          // La app propia de una organizacion solo habla por ESA organizacion, aunque otra tenga capturado su numero.
          if (quienFirmo.tipo === "credencial" && quienFirmo.organizationId !== organizationId) return null;
          if (estadosEntrega.length > 0) {
            // El tenant sale del `phone_number_id` firmado: un wamid de otra organizacion nunca coincide. Un fallo aqui jamas cambia la respuesta a Meta.
            const resumen = await procesarEstadosEntrega(
              repo,
              organizationId,
              estadosEntrega.map((e) => ({ wamid: e.wamid, status: e.status, errorCode: e.errorCode, errorTitle: e.errorTitle })),
              {
                emitir: async (e) => {
                  if (!EVENTOS_ENTREGA_FALLIDA.includes(e.evento)) return;
                  await emitirNotificacionConCorreo(db, { evento: e.evento, organizationId: e.organizationId, clave: e.clave, parametros: e.parametros, entidadTipo: e.entidadTipo ?? null, entidadId: e.entidadId ?? null });
                },
              },
            );
            correosDeRespaldo += resumen.correosEncolados;
          }
          for (const eco of ecos) {
            // El tenant y la sucursal salen del `phone_number_id` firmado, igual que los mensajes de clientes.
            const resultado = await registrarEcoDeApp(repo, { organizationId, propertyId: canal.propertyId ?? null, eco, handoffGate: deps.handoffGate?.(db) });
            if (resultado === "fallo") ecoFallo = true;
          }
          return { organizationId, propertyId: canal.propertyId ?? null };
        });
        // Un webhook solo de statuses (o solo de ecos) no toca el ledger de entrada de clientes ni el turno del agente.
        if (!channel || incomingMessages.length === 0) continue;
        const { organizationId, propertyId } = channel;
        const puertoNotas = await puertoNotasDeVozDe(phoneNumberIdOfBatch);
        processedAny = true;

        for (const message of incomingMessages) {
          const phone = `+${message.from}`;
          // R-32: nota de voz. Con el puerto (token de Meta + gateway LLM) se transcribe DESPUES de reclamar el mensaje (ver domain-restaurantes
          // whatsapp/nota-de-voz.ts); sin puerto se conserva la nota que pide escribir y se registra el motivo (sin PII).
          if (message.audio && !puertoNotas) registrarMotivoNotaDeVoz("no_configurado", organizationId);
          // Tope diario de la organizacion alcanzado -> notificacion in-app (catalogo `restaurantes.voz.tope_notas_alcanzado`): una por dia, sin PII.
          const transcripcion = message.audio && puertoNotas
            ? {
                audio: message.audio,
                puerto: puertoNotas,
                alTopeDeOrganizacion: async () => {
                  await enSistema((db) => emitirNotificacion(db, { evento: "restaurantes.voz.tope_notas_alcanzado", organizationId, clave: diaMerida(), parametros: { cantidad: LIMITE_NOTAS_POR_ORGANIZACION_DIA } }));
                },
              }
            : undefined;
          const previo = await enSistema(async (db) => {
            const repo = deps.restaurantesRepo(db);
            // Autopiloto 2: BAJA / ALTO tambien REVOCA el consentimiento de marketing de ese telefono en esta organizacion y mata los mensajes de campana
            // aun pendientes (la lista de supresion de plataforma, de abajo, ya los frena en el despachador). Best-effort con SAVEPOINT: base sin la 052 ->
            // no hace nada; nunca altera el turno ni la respuesta a Meta.
            if (esPalabraBaja(message.body)) {
              await revocarMarketingPorTelefono(db, organizationId, phone);
              // Y el permiso de avisos que haya anotado el personal al capturar un pedido por telefono (091): la palabra del cliente manda.
              await revocarAvisosPorTelefono(db, organizationId, phone);
            }
            // SA-L-46: BAJA / STOP -> lista de supresion de plataforma + UNA confirmacion; PL-32: ALTA la reactiva. No pasa al agente.
            const atendida = await procesarBajaOAlta(db, {
              telefono: phone,
              texto: message.body,
              origen: "whatsapp.restaurantes",
              organizationId,
              // Lo que firma la app propia de una organizacion solo cambia las bajas de ESA organizacion, nunca la lista de la plataforma.
              alcance: quienFirmo.tipo === "credencial" ? "organizacion" : "plataforma",
              confirmarBaja: (alcance) =>
                repo.enqueueMessagingOutbox(organizationId, "whatsapp", "whatsapp.baja_confirmada", `baja-confirmada:${message.id}`, { to: phone, phone_number_id: phoneNumberIdOfBatch, body: alcance === "organizacion" ? BAJA_DE_ORGANIZACION_TEXTO : BAJA_CONFIRMADA_TEXTO, transaccional: true }),
              confirmarAlta: () =>
                repo.enqueueMessagingOutbox(organizationId, "whatsapp", "whatsapp.alta_confirmada", `alta-confirmada:${message.id}`, { to: phone, phone_number_id: phoneNumberIdOfBatch, body: ALTA_CONFIRMADA_TEXTO, transaccional: true }),
            });
            if (atendida) return null;
            // La lectura de la config va en savepoint: un error de Postgres aqui no tumba el mensaje con 500; solo ese mensaje se contesta sin espera (lo de siempre).
            const esperaSegundos = await repo.runWithRowSavepoint(async () => (await resolveAgentConfig(repo, organizationId, propertyId)).replyDebounceSeconds ?? 0).catch(() => 0);
            return { esperaSegundos, asincrono: await esAsincrono(db, organizationId) };
          });
          if (!previo) continue;
          const { esperaSegundos, asincrono } = previo;
          const enseguida = esperaSegundos === 0 && !asincrono;
          // Ola 4 (H2): el lote se parte por tiempo. Si el turno de este mensaje no cabe antes del cierre, ni se reclama: queda lo hecho y se pide reintento (lo
          // procesado lo salta el ledger).
          if (enseguida && (sinTiempo || reloj() + PASADA_ESTIMADA_MS > finFuncionMs - MARGEN_CIERRE_TURNO_MS)) {
            sinTiempo = true;
            hadRetryableFailure = true;
            continue;
          }
          const recepcion = await recibirMensajeConEspera(tramos, {
            organizationId,
            messageId: message.id,
            phone,
            body: message.body,
            ...(transcripcion ? { transcripcion } : {}),
            // B03: toque a «Confirmar pedido» / «Cambiar algo» (id atado a un resumen).
            ...(message.botonId ? { botonId: message.botonId } : {}),
            // El turno de responder debe seguir tomado mientras la funcion larga pueda estar viva.
            ...(asincrono ? { leaseSegundos: LEASE_TURNO_ASINCRONO_SEGUNDOS } : {}),
          });
          if (recepcion.estado === "fallo") hadRetryableFailure = true;
          // Que Meta repita una entrega suele decir que la funcion anterior murio: vale la pena buscar un turno huerfano al terminar.
          if (recepcion.estado === "duplicado") organizacionAtendida = organizationId;
          // Duplicado: ya se atendio (o lo atiende otra entrega). Absorbido: ya esta en el hilo y lo contesta quien tiene el turno.
          if (recepcion.estado !== "responder") continue;
          // La conversacion guarda desde ya la sucursal de entrada. Si el PRIMER turno muere, el barredor de turnos huerfanos (migracion 192) saca de aqui el numero emisor de la
          // sucursal; sin esto solo tendria el numero por defecto de la organizacion. Best-effort.
          if (propertyId) await enSistema((db) => deps.restaurantesRepo(db).whatsappAppendTurn(organizationId, phone, [], null, null, propertyId)).catch(() => undefined);
          const d: Diferido = {
            organizationId,
            messageId: message.id,
            phone,
            phoneNumberId: phoneNumberIdOfBatch,
            propertyId,
            esperaSegundos,
            asincrono,
            turno: recepcion.turno,
            ...(enseguida ? { desdeUsuario: recepcion.desdeUsuario } : {}),
            ...(message.recibidoEnMs !== undefined ? { recibidoEnMs: message.recibidoEnMs } : {}),
          };
          // Tope de reintentos (`migrations/020_whatsapp_retry_cap.sql`): un mensaje que agotó sus intentos ya no se reclama y sale arriba como duplicado; Meta recibe 200 y deja
          // de reintentar, sin gastar otro turno de LLM.
          if (!enseguida) diferidos.push(d);
          else {
            organizacionAtendida = organizationId;
            if (await responder([d], false)) hadRetryableFailure = true;
          }
        }
      }
      // Nada que procesar (sin mensajes de texto validos o ningun numero reconocido): ack silencioso.
      if (!processedAny) {
        if (correosDeRespaldo > 0) await enviarLoEncolado(deps, { whatsapp: false });
        return ecoFallo ? { ack: false as const, hadRetryableFailure: true } : { ack: true as const };
      }

      // El envío real de las respuestas ya no vive en el turno: se encolan en `restaurantes.messaging_outbox` (ver whatsapp/inbound.ts) y se
      // drenan aquí, ya confirmadas, en vez de esperar al cron de `POST /internal/whatsapp/dispatch` (Cluster #3 de la auditoría final). Cubre
      // tambien el correo de confirmacion de un pedido que el agente haya creado en ESTA conversación.
      await enviarLoEncolado(deps);

      return { ack: false as const, hadRetryableFailure: hadRetryableFailure || ecoFallo };
    }));
    if (fase1.ack) return c.json({ ok: true });
    let hadRetryableFailure = fase1.hadRetryableFailure;

    // Fase 2 de la espera de rafagas: despues de la espera (sin transaccion abierta) se responde TODO lo que
    // llego a cada telefono durante ella. Devuelve true si algun mensaje quedo para reintento.
    const faseB = async (lista: readonly Diferido[], turnoAsincrono: boolean): Promise<boolean> => {
      const esperar = deps.esperarRafaga ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
      // La espera se recorta para que la fase B (turnos del LLM) todavia quepa en la vida de la funcion; sin tiempo, se responde de inmediato. En modo
      // asincrono se recorta igual (contra los 30 s de siempre): los 30 s extra de la funcion son para el turno, no para esperar mas.
      const esperaMs = esperaEfectivaMs(Math.max(...lista.map((d) => d.esperaSegundos)), reloj() - inicioMs);
      if (esperaMs > 0 && turnoAsincrono) {
        // Espera DESLIZANTE (solo asincrono): el 200 a Meta ya salio, asi que la espera solo junta la rafaga. Se espera una ventana de silencio corta y se
        // repite solo si en ella llego otro mensaje de estos telefonos (la fase A de ese mensaje ya lo agrego al historial), sin pasar de la espera configurada.
        // Un mensaje que llegue despues de cerrar la ventana lo contesta la pasada siguiente de `responderTrasEspera` (MAX_PASADAS_RAFAGA).
        const silencio = deps.silencioRafagaMs ?? silencioRafagaAsincronaMs();
        const contarMensajes = () =>
          enSistema(async (db) => {
            const repo = deps.restaurantesRepo(db);
            let n = 0;
            for (const d of lista) n += (await repo.whatsappAppendTurn(d.organizationId, d.phone, [], null, null, null)).filter((m) => m.role === "user").length;
            return n;
          }).catch(() => null);
        let previo = await contarMensajes();
        let acumulado = 0;
        while (acumulado < esperaMs) {
          const ventana = Math.min(silencio, esperaMs - acumulado);
          await esperar(ventana);
          acumulado += ventana;
          if (previo === null) break; // sin poder leer el historial no se alarga la espera
          const ahora = await contarMensajes();
          if (ahora === null || ahora === previo) break;
          previo = ahora;
        }
      } else if (esperaMs > 0) {
        await esperar(esperaMs);
      }
      const esperaDeLugarMs = turnoAsincrono ? ESPERA_DE_LUGAR_ASINCRONA_MS : ESPERA_DE_LUGAR_MS;
      try {
        return await cupoRespuesta.usar(lista[0]!.organizationId, esperaDeLugarMs, () => cupoNumero.usar(phoneNumberId ?? "sin-numero", esperaDeLugarMs, async () => {
          const hayReintento = await responder(lista, turnoAsincrono);
          await enviarLoEncolado(deps);
          return hayReintento;
        }));
      } catch (err) {
        // No hubo lugar a tiempo: se sueltan los turnos que confirmo la recepcion para que el reintento (o el barredor) los conteste.
        logEvent(c, "error", "restaurantes_whatsapp_fase_b_fallida", { mensajes: lista.length, asincrono: turnoAsincrono, error: descripcionSeguraDeError(err) });
        for (const d of lista) {
          await enSistema((db) => liberarTurnoTrasFalloDeFaseB(deps.restaurantesRepo(db), { organizationId: d.organizationId, messageId: d.messageId, phone: d.phone, turno: d.turno })).catch((errLiberar: unknown) =>
            logEvent(c, "error", "restaurantes_whatsapp_turno_sin_liberar", { mensajes: lista.length, error: descripcionSeguraDeError(errLiberar) }),
          );
        }
        return true;
      }
    };

    const sincronos = diferidos.filter((d) => !d.asincrono);
    const asincronos = diferidos.filter((d) => d.asincrono);
    // Con tiempo de sobra en la funcion, se recoge UN turno huerfano de esta organizacion (una funcion anterior que murio con el mensaje ya recibido): sin cron, en horas con trafico el
    // huerfano se contesta en segundos. Solo en segundo plano (nunca retrasa la respuesta) y best-effort.
    const recogerUnHuerfano = async (organizationId: string): Promise<void> => {
      if (reloj() - inicioMs > FUNCION_ASINCRONA_MAX_MS - MARGEN_BARRIDO_EN_WEBHOOK_MS) return;
      await barrerTurnosHuerfanosWhatsApp(c, deps, { inicioMs, organizationId, limite: 1 }).catch((err: unknown) =>
        logEvent(c, "error", "restaurantes_whatsapp_barrido_huerfanos_fallido", { error: descripcionSeguraDeError(err) }),
      );
    };
    if (organizacionAtendida !== null && asincronos.length === 0) (deps.enSegundoPlano ?? waitUntilDeVercel())?.(recogerUnHuerfano(organizacionAtendida));
    if (sincronos.length > 0 && (await faseB(sincronos, false))) hadRetryableFailure = true;
    if (asincronos.length > 0) {
      const enSegundoPlano = deps.enSegundoPlano ?? waitUntilDeVercel();
      const tarea = (async () => {
        // «Escribiendo» + leido al tomar el turno: el cliente ve que se le atiende aunque el turno tarde. Sin await: nunca retrasa ni rompe el turno.
        if (deps.escribiendoWhatsApp) {
          for (const d of asincronos) void deps.escribiendoWhatsApp({ phoneNumberId: d.phoneNumberId, messageId: d.messageId }).catch(() => undefined);
        }
        const reintento = await faseB(asincronos, true);
        if (enSegundoPlano) await recogerUnHuerfano(asincronos[0]!.organizationId);
        return reintento;
      })();
      if (enSegundoPlano) {
        // Meta ya tiene su 200 (sin reintento): un fallo aqui deja el mensaje `failed` / con el lease vencido y lo retoma el barredor
        // `/internal/restaurantes/whatsapp/turnos-huerfanos`. La promesa nunca rechaza (faseB atrapa todo), pero se blinda igual.
        enSegundoPlano(tarea.catch(() => true));
      } else if (await tarea) {
        // Sin Vercel (local / arnes): mismo contrato que el camino sincrono, Meta (o el arnes) ve el 500 y reintenta.
        hadRetryableFailure = true;
      }
    }

    // Meta reintenta el batch firmado completo ante cualquier respuesta no-2xx. Los
    // mensajes ya procesados quedan idempotentemente saltados por el ledger de
    // entrada; los fallidos/ocupados se pueden reclamar en el reintento.
    return c.json({ ok: !hadRetryableFailure }, hadRetryableFailure ? 500 : 200);
  });

  return app;
}
