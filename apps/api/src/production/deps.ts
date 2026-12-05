import { buildDemoAgents } from "../demo-agents/production.ts";
import { turnoAsincronoDeEntorno } from "../en-segundo-plano.ts";
// buildProductionDeps — ensambla el `AppDeps` real que consume el handler de Vercel
// (`../../api/index.ts` en la raíz del repo). Ver `not-ready.ts` para el detalle
// completo de qué NO es un adaptador de producción todavía y por qué.
// `coreRepo`/`engine` y ahora también
// `restaurantesRepo`/`hotelesRepo`/`citasRepo`/`licitacionesRepo`/`despachosRepo`/
// `rentasRepo`/`rentasOwnerPortalRepo` SÍ son reales de punta a punta contra
// Supabase en cuanto `DATABASE_URL` apunte al proyecto consolidado — estos 7
// últimos como FÁBRICAS `(db) => new PostgresXRepository(db)`, nunca un objeto ya
// construido (ver `../deps.ts` para por qué). `despachosAuditSink` TAMPOCO es ya
// `notProductionReady` — corrige una regresión real de la Ronda 12, ver
// `./despachos-audit-sink.ts` y `packages/domain-despachos/migrations/
// 008_despachos_audit_log.sql`. `hotelesFraudeAuditSink` TAMPOCO — ver
// `./hoteles-fraude-audit-sink.ts` y `packages/domain-hoteles/migrations/
// 017_fraude_audit_log.sql` (mismo patrón, gap propio de hoteles cerrado aparte).
// `hotelesPaymentsPort` TAMPOCO — ver `./hoteles-payments-port.ts`: era el único
// puerto externo de todo el monorepo sin NINGÚN adaptador real (ni siquiera
// gateado por una credencial faltante) — ahora sigue el mismo criterio que
// `resend`/`llmProviders`: real en cuanto `STRIPE_SECRET_KEY` esté configurada,
// `notProductionReady` (503 honesto) mientras no lo esté.
//
// `turnHandler`/`hotelesTurnHandler`/`citasTurnHandler`/`llmGateway`: el
// bloqueante que quedaba (ningún proveedor LLM real registrado, ver
// `./llm-gateway.ts`) ya se resuelve aquí. `buildProductionLlmGateway(env)`
// construye el `LlmGateway` real SOLO SI al menos una API key de proveedor está
// configurada; con gateway real, los 3 turn handlers se construyen con el
// turn-handler factory real de cada dominio (`createLlmWhatsAppTurnHandler`/
// `createLlmHotelesWhatsAppTurnHandler`) alimentado por ese gateway compartido.
// Sin NINGUNA API key configurada, los 3 siguen siendo `notProductionReady`
// explícito — fail-closed, nunca silencioso (mismo criterio que el resto de este
// archivo).
//
// DETALLE que sí importa (por qué no es un simple `createXTurnHandler(repo,
// gateway, opts)` de una vez, como en los tests): `restaurantesRepo`/`hotelesRepo`/
// `citasRepo` son FÁBRICAS por-request (`(db) => new PostgresXRepository(db)`,
// ver comentario de `../deps.ts`) porque cada `TenantDbSession` real es una
// transacción de Postgres abierta y cerrada por UNA sola llamada a
// `engine.withAppSession(...)` (ver `@atiende/db::openManagedPostgres` —
// `pool.connect()` + `begin`/`commit` + `client.release()` por invocación).
// Construir el turn handler UNA sola vez en este archivo con un repo ya baked-in
// dejaría ese repo atado a una transacción ya cerrada desde la primera request —
// exactamente el mismo tipo de gap que ya está documentado para
// `citasGoogleCalendarPortResolver` más abajo. La solución aquí es la misma que
// ese comentario describe: el objeto `WhatsAppTurnHandler`/`HotelesWhatsAppTurnHandler`/
// `CitasWhatsAppTurnHandler` SÍ es un singleton de proceso (mismo tipo que
// `AppDeps` espera, ninguna ruta HTTP cambia), pero su método
// `handleInboundMessage` abre su PROPIA sesión (`engine.withAppSession({userId:
// null}, ...)`) en cada llamada y construye el repo real DENTRO de ese callback
// — misma granularidad "una sesión por operación de negocio" que ya usa la ruta
// del webhook para su propio `repo` de dedupe/lease (ver
// `routes/verticals/{restaurantes,hoteles,citas}/whatsapp.ts`), nunca comparte
// una sesión entre requests.
import { createHmac } from "node:crypto";
import { OPCIONES_LOGS, scrubValor } from "@atiende/core-pii";
import type { HotelesWhatsAppTurnHandler, PaymentsPort } from "@atiende/domain-hoteles";
import { PostgresAgentesRepository, PostgresHotelesRepository, PostgresReservasAgenteRepository } from "@atiende/domain-hoteles";
import { buildGovernedHotelesTurnHandler } from "./hoteles-agentes-gobierno.ts";
import { DualPacCfdiPort, FinkokAdapter, SwSapienAdapter } from "@atiende/mcp-cfdi";
import type { ObservabilidadTurno, WhatsAppTurnHandler } from "@atiende/domain-restaurantes";
import type { RestaurantesRepository, WhatsAppLlmAgentOptions } from "@atiende/domain-restaurantes";
import { GeminiLiveProvider, contextoPrecargadoDeEntorno, PostgresAgregadosRepository, crearHookAgregados, PostgresAutopilotoRepository, crearHooksAutopilotoTurnoPostgres, evaluarAlertasVozDelSistema, PostgresCierreRepository, PostgresConversacionesRepository, PostgresDemoRepository, PostgresHandoffAgentGate, PostgresPrivacidadRepository, PostgresRepartidorPerfilRepository, PostgresRestaurantesRepository, PostgresVozKpiRepository, PostgresVozLlamadaRepository, PostgresVozRepository, PostgresWhatsappKpiRepository, createLlmWhatsAppTurnHandler as createRestaurantesLlmWhatsAppTurnHandler, hashTelefonoParaLogs, PostgresAjustesAgenteRepository, leerCerebroV2, temperaturaEfectivaWhatsapp, normalizarBaseMenuPdf } from "@atiende/domain-restaurantes";
import { PostgresCfoRepository as PostgresCfoRestaurantesRepository } from "@atiende/domain-restaurantes/cfo/postgres";
import type { GoogleOAuthPlatformConfig, ResolveCalendarPort, ResolveCalendarSyncPort, WhatsAppTurnHandler as CitasWhatsAppTurnHandler } from "@atiende/domain-citas";
import {
  PostgresCitasRepository,
  PostgresConversacionesRepository as PostgresConversacionesRepositoryCitas,
  PostgresHandoffAgentGate as PostgresHandoffAgentGateCitas,
  RealCalComPort,
  RealCalDavPort,
  createCalendarSyncPortResolver,
  createDefaultConversationGuard,
  createGoogleCalendarPortResolver,
  createLlmWhatsAppTurnHandler as createCitasLlmWhatsAppTurnHandler,
  crearValidadorUrlCaldav,
  exchangeGoogleAuthorizationCode,
} from "@atiende/domain-citas";
import { PostgresAvisosSistemaRepository, PostgresDiasInhabilesRepository, PostgresKyc69bRepository, PostgresLicitacionesRepository, PostgresPostAdjudicacionRepository, PostgresSalaGuerraRepository, PostgresWhatsAppRepository } from "@atiende/domain-licitaciones";
import { PostgresDespachosRepository } from "@atiende/domain-despachos";
import {
  CanalMensajeriaPartnerPendiente,
  PostgresBreakGlassAuditRepository,
  PostgresBreakGlassRentasDataRepository,
  PostgresBreakGlassSessionRepository,
  PostgresRentasRepository,
  PostgresRentasCalendarSyncRepository,
  PostgresRentasAccesoRepository,
  PostgresRentasCatalogoRepository,
  PostgresRentasReportesRepository,
  PostgresRentasMensajeriaRepository,
  RealIcalFeedPort,
} from "@atiende/domain-rentas";
import {
  openManagedPostgres,
  PostgresAuthzAuditRepository,
  PostgresCoreRepository,
  PostgresImpersonationRepository,
  PostgresMfaRepository,
  PostgresCfoRepository,
  PostgresPylRepository,
  PostgresCfoZoneRepository,
  PostgresAgentRunRepository,
  PostgresConsolaRepository,
  PostgresOrgEquipoRepository,
  PostgresAltaPropiedadRepository,
  PostgresRegistroAutoservicioRepository,
  PostgresLoginChoferRepository,
  PostgresOrgFichaRepository,
  PostgresOnboardingProgresoRepository,
  PostgresFichasAgenteRepository,
  PostgresContratosRepository,
  PostgresPlataformaPrivacidadRepository,
  PostgresCostosPlanesRepository,
  PostgresOrgAdminRepository,
  PostgresPlatformSwitchRepository,
  PostgresStaffSecurityRepository,
} from "@atiende/db";
import type { TenancyEngine, TenantDbSession } from "@atiende/core-tenancy";
import { MetaGraphWhatsAppClient, MetaGraphWhatsAppReader, WhatsAppGraphClientPorNumero, WhatsAppOutboundDispatcher } from "@atiende/whatsapp-gateway";
import { crearLectorTokenMetaGraph } from "../salud/salud-meta.ts";
import type { SaludMetaDeps } from "../salud/salud-meta.ts";
import { cifradorAccesoDeEntorno } from "../routes/verticals/rentas/acceso-cipher.ts";
import { loadApiEnv } from "../env.ts";
import type { AppDeps } from "../deps.ts";
import { ProductionCoreRepository } from "./core-repository.ts";
import { ProductionRentasOwnerPortalRepository } from "./rentas-owner-portal-repository.ts";
import { createProductionRentasOnboardingRepo } from "./rentas-onboarding-repository.ts";
import { ProductionDespachosAuditSink } from "./despachos-audit-sink.ts";
import { ProductionHotelesFraudeAuditSink } from "./hoteles-fraude-audit-sink.ts";
import { encolarComandaParaPedido } from "@atiende/domain-restaurantes/softrestaurant";
import { crearPuertoNotasDeVoz } from "../routes/verticals/restaurantes/transcripcion-voz.ts";
import { construirWhatsAppMeta } from "../whatsapp-credenciales/produccion.ts";
import { softRestaurantComandaDeps, type SoftRestaurantDeps } from "../routes/verticals/restaurantes/softrestaurant-wiring.ts";
import { PersistentAuthzAuditSink } from "./authz-audit-sink.ts";
import { ProductionCfdiFolioReservationStore } from "./cfdi-folio-reservation-store.ts";
import { ProductionLlmUsageRepository } from "./llm-usage-repository.ts";
import { ProductionSaludRepository } from "./salud-repository.ts";
import { ProductionResumenDiarioRepository } from "./resumen-diario-repository.ts";
import { ProductionSuperadminAccionesRepository } from "./superadmin-acciones-repository.ts";
import { StripeHotelesPaymentsPort } from "./hoteles-payments-port.ts";
import { StripeSaasBillingCheckoutPort, StripeSaasBillingCustomerLookup } from "./saas-billing-stripe-port.ts";
import { createPlatformSwitchGuard } from "../platform-switches.ts";
import { crearDespachadorAlertas, configAlertasDesdeEnv } from "../alertas/index.ts";
import { notProductionReady } from "./not-ready.ts";
import { conAjustesDeVoz, resolverAjustesVozPostgres } from "./voz-con-ajustes.ts";
import { buildVozTurnoPuertos } from "./voz-turno-deps.ts";
import { conBitacoraDeTurno } from "../agentes/corridas.ts";
import { avisosTechoPostgres, conTechoDeGastoWhatsApp, lectorTechoPostgres } from "../costos/techo-whatsapp.ts";
import { RESTAURANTES_WHATSAPP_CLASIFICADOR_ROLE, resolveRoleRoute } from "./llm-models.ts";
import { buildProductionDataChat } from "../data-chat/deps.ts";
import { buildProductionSuperadminCopiloto } from "../superadmin-copiloto/deps.ts";
import {
  buildProductionLlmGateway,
  buildResumenDiarioLlmGateway,
  buildSuperadminCopilotoLlmGateway,
  loadLlmModelsConfig,
  CITAS_WHATSAPP_AGENT_ESCALATED_ROLE,
  CITAS_WHATSAPP_AGENT_ROLE,
  HOTELES_WHATSAPP_AGENT_ESCALATED_ROLE,
  HOTELES_WHATSAPP_AGENT_ROLE,
  RESTAURANTES_WHATSAPP_AGENT_ESCALATED_ROLE,
  RESTAURANTES_WHATSAPP_AGENT_ROLE,
} from "./llm-gateway.ts";

/**
 * `turnHandler`/`hotelesTurnHandler`/`citasTurnHandler` reales: cada llamada a
 * `handleInboundMessage` abre su propia `TenantDbSession` de sistema
 * (`userId: null`, mismo criterio que las rutas de webhook que los invocan) y
 * construye el repo real de Postgres DENTRO de ese callback — ver comentario de
 * cabecera de este archivo para por qué no puede ser un repo baked-in de una
 * sola vez.
 */
/** Handler de restaurantes sobre UNA sesion: tambien encola la comanda de SoftRestaurant de los pedidos
 * creados por WhatsApp (mismo helper y mismo cableado que voz/web en public.ts). Produccion no inyecta
 * puerto ni mapeo propios todavia, asi que usa los valores por omision del cableado. */
export function buildRestaurantesTurnHandlerForSession(
  db: TenantDbSession,
  gateway: NonNullable<AppDeps["llmGateway"]>,
  softRestaurantDeps: SoftRestaurantDeps = {},
  observabilidad?: ObservabilidadTurno,
  // Turno de voz (voz-turno.ts): repositorio adaptado a la llamada y opciones que pisan las de WhatsApp (modelo de voz, cerebro v2). Ausente = WhatsApp de siempre.
  canal: { readonly repo?: RestaurantesRepository; readonly opciones?: Partial<WhatsAppLlmAgentOptions> } = {},
): WhatsAppTurnHandler {
  const repo = canal.repo ?? new PostgresRestaurantesRepository(db);
  return createRestaurantesLlmWhatsAppTurnHandler(repo, gateway, {
    defaultRole: RESTAURANTES_WHATSAPP_AGENT_ROLE,
    escalatedRole: RESTAURANTES_WHATSAPP_AGENT_ESCALATED_ROLE,
    // Cerebro v2: clasificadores del suelto («¿aparte?», alergia semantica) por su rol con escalera ZDR (actividad clasificacion_whatsapp). Solo corren con cerebro_v2.
    clasificadorRole: RESTAURANTES_WHATSAPP_CLASIFICADOR_ROLE,
    encolarComanda: (pedido) => encolarComandaParaPedido(softRestaurantComandaDeps(softRestaurantDeps, db, repo), pedido),
    urlFacturacion: urlFacturacionDeEntorno(),
    // PDF del menu por sucursal (enviar_menu): sin la variable el agente comparte el enlace de la pagina oficial del menu.
    menuPdfBaseUrl: menuPdfBaseDeEntorno(),
    // R11 A: contexto precargado + llamadas en lote. APAGADO por omision; se enciende con `WHATSAPP_CONTEXTO_PRECARGADO=1` (para el A/B y, si gana, para produccion).
    contextoPrecargado: contextoPrecargadoDeEntorno(),
    // Autopiloto: cancelaciones gestionadas por el agente (detras de la bandera por organizacion) y quejas ligadas al pedido; degrada a "no disponible" sin la 050.
    autopiloto: crearHooksAutopilotoTurnoPostgres({ repo, db }),
    // Agregados por validar (099): solicitar_agregado_pedido crea la solicitud real; sin la 099 el agente escala como siempre (degrada por SAVEPOINT a "no disponible").
    agregados: crearHookAgregados({ agregados: new PostgresAgregadosRepository(db), repo, db }),
    ...(observabilidad ? { observabilidad } : {}),
    // Ajustes del agente (modelo y temperatura elegidos por la organizacion). El repositorio degrada con SAVEPOINT contra la base sin migrar.
    leerAjustes: async (organizationId) => {
      const lectura = await new PostgresAjustesAgenteRepository(db).leer(organizationId);
      return lectura.configurados ? { modelo: lectura.valor.whatsappModelo, temperatura: temperaturaEfectivaWhatsapp(lectura.valor) } : null;
    },
    // Cerebro v2 (migracion 190, bandera por organizacion): sin la columna o sin fila = apagado (SAVEPOINT).
    leerCerebroV2: (organizationId) => leerCerebroV2(db, organizationId),
    ...canal.opciones,
  });
}

/** Enlace de facturación en línea del negocio (variable `PM_URL_FACTURACION`, solo https). Sin ella el agente no inventa uno. */
export function urlFacturacionDeEntorno(env: NodeJS.ProcessEnv = process.env): string | null {
  const valor = env.PM_URL_FACTURACION?.trim();
  if (!valor || valor.length > 300) return null;
  try {
    return new URL(valor).protocol === "https:" ? valor : null;
  } catch {
    return null;
  }
}

/** Base https de los PDF del menu por sucursal: SOLO sobre-escritura opcional (`PM_MENU_PDF_BASE_URL`, sin credenciales ni query). Sin ella (o invalida) devuelve null y el dominio usa `MENU_PDF_BASE_POR_OMISION` (https://app.useatiende.ai/menu-pdf); no hace falta definirla. */
export function menuPdfBaseDeEntorno(env: NodeJS.ProcessEnv = process.env): string | null {
  return normalizarBaseMenuPdf(env.PM_MENU_PDF_BASE_URL);
}

/** R-PM-15: eventos por turno de WhatsApp a stdout (linea JSON, mismo transporte que `logEvent`) pasando por el
 * scrub de PII. El telefono sale solo como HMAC con una llave derivada de `WHATSAPP_APP_SECRET` (etiqueta propia,
 * distinta de la de la firma del webhook); sin secreto el telefono se omite. Nunca lleva el texto del cliente. */
export function observabilidadTurnosRestaurantes(whatsappAppSecret: string | null | undefined): ObservabilidadTurno {
  const llave = whatsappAppSecret ? createHmac("sha256", whatsappAppSecret).update("restaurantes-log-telefono-v1").digest("hex") : "";
  return {
    emitir: (evento) => {
      const limpio = scrubValor(evento, OPCIONES_LOGS) as Record<string, unknown>;
      console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", ...limpio }));
    },
    hashTelefono: (telefono) => hashTelefonoParaLogs(telefono, llave),
  };
}

function buildRealRestaurantesTurnHandler(engine: TenancyEngine, gateway: NonNullable<AppDeps["llmGateway"]>, observabilidad?: ObservabilidadTurno): WhatsAppTurnHandler {
  return {
    handleInboundMessage: (args) =>
      engine.withAppSession({ userId: null }, (db) =>
        buildRestaurantesTurnHandlerForSession(db, gateway, {}, observabilidad).handleInboundMessage(args),
      ),
  };
}

function buildRealHotelesTurnHandler(engine: TenancyEngine, gateway: NonNullable<AppDeps["llmGateway"]>): HotelesWhatsAppTurnHandler {
  return {
    handleInboundMessage: (args) =>
      engine.withAppSession({ userId: null }, (db) =>
        // H-03: kill switch por property + presupuesto mensual propio + costo por agente (compatible con la base sin migrar).
        buildGovernedHotelesTurnHandler({
          hoteles: new PostgresHotelesRepository(db),
          agentes: new PostgresAgentesRepository(db),
          reservas: new PostgresReservasAgenteRepository(db),
          gateway,
          defaultRole: HOTELES_WHATSAPP_AGENT_ROLE,
          escalatedRole: HOTELES_WHATSAPP_AGENT_ESCALATED_ROLE,
          onError: (err) => console.warn("hoteles whatsapp: compuerta/costo del agente (H-03) fallo -- el turno continua:", err instanceof Error ? err.message : err),
        }).handleInboundMessage(args),
      ),
  };
}

function buildRealCitasTurnHandler(engine: TenancyEngine, gateway: NonNullable<AppDeps["llmGateway"]>): CitasWhatsAppTurnHandler {
  return {
    handleInboundMessage: (args) =>
      engine.withAppSession({ userId: null }, (db) =>
        createCitasLlmWhatsAppTurnHandler(new PostgresCitasRepository(db), gateway, {
          defaultRole: CITAS_WHATSAPP_AGENT_ROLE,
          escalatedRole: CITAS_WHATSAPP_AGENT_ESCALATED_ROLE,
        }).handleInboundMessage(args),
      ),
  };
}

/**
 * Hallazgo de auditoría (ALTO, "El puerto de Google Calendar sigue
 * notProductionReady (muerto)"): ANTES de este cambio, `citasGoogleCalendarPortResolver`
 * se construía con `createGoogleCalendarPortResolver(citasRepoForCalendarResolver,
 * env.googleOAuth)` donde `citasRepoForCalendarResolver` era un
 * `notProductionReady<CitasRepository>` FIJO -- así que, incluso el día en que
 * alguien configure GOOGLE_CLIENT_ID/SECRET/OAUTH_REDIRECT_BASE_URL reales, la
 * PRIMERA llamada real a `repo.findProviderCalendarAccount(...)` dentro del
 * resolver (google-calendar-factory.ts) habría lanzado "sin adaptador de
 * producción todavía" -- el puerto quedaba estructuralmente MUERTO, sin ninguna
 * combinación de variables de entorno capaz de activarlo. Mismo patrón EXACTO que
 * `buildRealCitasTurnHandler` de arriba (el mismo gap de "sesión por-request", ya
 * resuelto ahí): el resolver es un singleton de PROCESO (`ResolveCalendarPort`,
 * sin parámetro de sesión), pero cada invocación abre su PROPIA sesión de sistema
 * (`engine.withAppSession({userId: null}, ...)`, nunca `service_role` -- este
 * monorepo no lo aprovisiona) y construye el repo real DENTRO de ese callback.
 *
 * Sin `GOOGLE_CLIENT_ID/SECRET/OAUTH_REDIRECT_BASE_URL` configuradas en este
 * entorno (`env.googleOAuth === null`, el estado real de desarrollo hoy) el
 * resolver sigue devolviendo `null` de inmediato -- exactamente "sin conectar",
 * NUNCA un error, NUNCA un 500 silencioso (`calendar-sync.ts::syncOneAppointmentRow`
 * ya trata cualquier `null` como skip permanente) -- se evita abrir una sesión de
 * Postgres cuando ni siquiera hay credenciales de plataforma que resolver. Con
 * credenciales reales configuradas, la resolución (`findProviderCalendarAccount`/
 * `resolveProviderCalendarRefreshToken`/`rotateProviderCalendarRefreshToken`) SÍ
 * corre contra un `PostgresCitasRepository` real -- el puerto completo (contrato +
 * dos adaptadores + `RealGoogleCalendarPort` sobre `fetch`, ver
 * google-calendar-port.ts) queda de punta a punta funcional, no solo "menos roto".
 */
function buildRealGoogleCalendarPortResolver(engine: TenancyEngine, config: GoogleOAuthPlatformConfig | null): ResolveCalendarPort {
  if (!config) return async () => null; // credenciales de plataforma pendientes -- ver env.ts::googleOAuth
  return (providerId) => engine.withAppSession({ userId: null }, (db) => createGoogleCalendarPortResolver(new PostgresCitasRepository(db), config)(providerId));
}

/**
 * Fase 6 §2 (seguimiento) — mismo patrón EXACTO que `buildRealGoogleCalendarPortResolver`
 * de arriba (singleton de proceso, `ResolveCalendarSyncPort` sin parámetro de
 * sesión, cada invocación abre su PROPIA sesión de sistema), pero generalizado a
 * las tres plataformas vía `createCalendarSyncPortResolver`
 * (@atiende/domain-citas::calendar-sync-resolver-factory.ts). Sin
 * `GOOGLE_CLIENT_ID/SECRET` configuradas, Google simplemente nunca resuelve
 * (`createCalendarSyncPortResolver` ya lo trata como "sin conectar" internamente,
 * ver ese archivo) -- Cal.com/CalDAV SÍ funcionan igual con `config: null`, porque
 * sus credenciales son del TENANT, nunca de la plataforma.
 */
function buildRealCalendarSyncPortResolver(engine: TenancyEngine, config: GoogleOAuthPlatformConfig | null): ResolveCalendarSyncPort {
  return (providerId) => engine.withAppSession({ userId: null }, (db) => createCalendarSyncPortResolver(new PostgresCitasRepository(db), config)(providerId));
}

let cached: AppDeps | undefined;

/**
 * Reutiliza el `AppDeps` (y su `pg.Pool` subyacente) entre invocaciones de la MISMA
 * instancia de función serverless — Vercel puede reciclar el contenedor entre
 * requests ("warm start"); abrir un pool nuevo por invocación agotaría las conexiones
 * disponibles del Postgres gestionado bajo tráfico real. Cada request sigue abriendo
 * su propia transacción vía `engine.withAppSession(...)` — nada de estado se comparte
 * entre requests, solo el pool de conexiones TCP.
 */
export function buildProductionDeps(): AppDeps {
  if (cached) return cached;

  const env = loadApiEnv();

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "Falta la variable de entorno DATABASE_URL (cadena de conexión de Supabase — " +
        "Project Settings → Database → Connection string, usa el pooler de transacción " +
        "para serverless). Sin ella no hay motor de Postgres que abrir.",
    );
  }

  const engine = openManagedPostgres({ connectionString: databaseUrl });

  // Gateway LLM real — `undefined` si NINGÚN proveedor (Anthropic/OpenAI/
  // OpenRouter) tiene API key configurada, ver ./llm-gateway.ts. Se construye UNA
  // sola vez aquí (esta función entera ya está cacheada en `cached` de arriba) y
  // se comparte entre los 3 turn handlers de WhatsApp y (vía `AppDeps.llmGateway`)
  // la ruta de extracción de requisitos de licitaciones.
  // Interruptores de plataforma (kill switches): un solo guard con cache de 10 s,
  // compartido por el gateway LLM y por `withHeartbeat` de los crons. Lee en
  // sesion de SISTEMA (core.get_blocked_platform_switches); base sin migrar ->
  // lista vacia (nada bloqueado), nunca un error.
  const platformSwitchGuard = createPlatformSwitchGuard(async () =>
    (await engine.withAppSession({ userId: null }, (db) => new PostgresPlatformSwitchRepository(db).getBlocked())).blocked,
  );
  const gatewayKillSwitch = { blockedBy: (role: string) => platformSwitchGuard.agentBlockedBy(role) };
  const llmGateway = buildProductionLlmGateway(env, engine, gatewayKillSwitch);

  // Gateway LLM DEDICADO al resumen diario -- SEPARADO del gateway de arriba
  // a propósito (nunca ata la narrativa del resumen a un `organization_id`
  // real, ver el comentario largo de `../resumen-diario/redaccion.ts` y
  // `./llm-gateway.ts::buildResumenDiarioLlmGateway`). Mismo criterio
  // fail-closed: `undefined` sin ningún proveedor configurado.
  const resumenDiarioLlmGateway = buildResumenDiarioLlmGateway(env, gatewayKillSwitch);

  // Gateway DEDICADO del Copiloto de superadmin (CHAT-16): gasto de plataforma, nunca de una organizacion (ver `./llm-gateway.ts`).
  const superadminCopilotoLlmGateway = buildSuperadminCopilotoLlmGateway(env, engine, gatewayKillSwitch);

  // Dispatcher real de WhatsApp saliente — `undefined` si `WHATSAPP_ACCESS_TOKEN` no
  // está configurado (ver env.ts), mismo criterio fail-closed que `llmGateway`
  // arriba: la ruta que lo consume (routes/internal/whatsapp-dispatch.ts) responde
  // 503 explícito en vez de fingir un envío. Ningún token real de Meta se usa en
  // tests/CI — este constructor solo corre en producción real.
  //
  // Credenciales de Meta por organizacion (migracion 0090, varias apps a la vez): con WHATSAPP_CREDENTIALS_KEY el cliente elige el token
  // por el numero REMITENTE (credencial propia de la organizacion o, si el numero no tiene, el de plataforma). Sin la llave el cliente es
  // exactamente el de antes y el dispatcher solo existe con WHATSAPP_ACCESS_TOKEN.
  const whatsappMeta = construirWhatsAppMeta(env, engine);
  const crearClienteMeta = (accessToken: string) => new MetaGraphWhatsAppClient({ accessToken, approvedTemplates: env.whatsappApprovedTemplates, ...(env.whatsappGraphApiVersion ? { apiVersion: env.whatsappGraphApiVersion } : {}) });
  const clienteMetaPlataforma = env.whatsappAccessToken ? crearClienteMeta(env.whatsappAccessToken) : undefined;
  const graphClientWhatsApp = whatsappMeta
    ? new WhatsAppGraphClientPorNumero({
        ...(clienteMetaPlataforma ? { plataforma: clienteMetaPlataforma } : {}),
        resolutor: { tokenDeNumero: async (phoneNumberId) => (await whatsappMeta.resolutor.credencialDeNumero(phoneNumberId))?.accessToken ?? null },
        crearCliente: crearClienteMeta,
      })
    : clienteMetaPlataforma;
  const whatsAppDispatcher = graphClientWhatsApp ? new WhatsAppOutboundDispatcher({ graphClient: graphClientWhatsApp }) : undefined;

  // Vigilancia de salud de Meta (token por vencer, timeouts del agente): el lector del token existe solo con WHATSAPP_ACCESS_TOKEN; sin el no se llama a Meta.
  const saludMeta: SaludMetaDeps = {
    ...(env.whatsappAccessToken
      ? { lectorToken: crearLectorTokenMetaGraph(new MetaGraphWhatsAppReader({ accessToken: env.whatsappAccessToken, ...(env.whatsappGraphApiVersion ? { apiVersion: env.whatsappGraphApiVersion } : {}) }), env.whatsappAccessToken) }
      : {}),
  };

  // R-32: notas de voz de WhatsApp de restaurantes. Necesita el token de Meta (descarga de media) Y el gateway LLM (transcripcion); sin alguno de
  // los dos queda `undefined` y el webhook conserva el comportamiento anterior (pedir al cliente que escriba).
  const notasDeVoz = env.whatsappAccessToken && llmGateway ? crearPuertoNotasDeVoz({ gateway: llmGateway, accessToken: env.whatsappAccessToken }) : undefined;
  // Numeros con app propia (0090): la media se descarga con el token de ESA app.
  const notasDeVozConToken = whatsappMeta && llmGateway ? (accessToken: string) => crearPuertoNotasDeVoz({ gateway: llmGateway, accessToken }) : undefined;

  // Bitacora de corridas (SA-L-07): cada turno de WhatsApp deja una fila en core.agent_run (best-effort, sesion de
  // sistema propia por escritura; ver ../agentes/corridas.ts). Sin la 0044 aplicada se omite en silencio.
  const depsBitacora = { engine, agentRunRepo: (db: TenantDbSession) => new PostgresAgentRunRepository(db) };
  const modelosLlm = loadLlmModelsConfig(env);

  cached = {
    publicDemoAgents: buildDemoAgents(env, engine),
    env,
    engine,
    coreRepo: new ProductionCoreRepository(engine),
    // Fase 10 — a diferencia de `coreRepo` (sesión de sistema, sin `auth.uid()`),
    // esta SÍ es la fábrica por-request real (`(db) => new
    // PostgresCoreRepository(db)`, mismo patrón que `restaurantesRepo` etc. abajo):
    // el `db` que le pasa cada ruta es la sesión ya abierta por `dbSession(engine)`
    // con `auth.uid()` = el staff autenticado que invita, para que la policy RLS de
    // `core.staff_invite` (owner/admin de la organización) sea la autoridad real.
    coreStaffRepo: (db) => new PostgresCoreRepository(db),
    // L-01/L-02 — una transacción propia por método (ver staff-security-repository.ts).
    staffSecurityRepo: new PostgresStaffSecurityRepository(engine),
    restaurantesRepo: (db) => new PostgresRestaurantesRepository(db),
    // Voz de restaurantes (migración 025): el adaptador de Gemini solo emite sesiones con
    // GEMINI_API_KEY; sin ella `salud()` no está ok y las rutas responden 503 "voz no configurada".
    vozRepo: (db) => new PostgresVozRepository(db),
    ajustesAgenteRepo: (db) => new PostgresAjustesAgenteRepository(db),
    vozLlamadaRepo: (db) => new PostgresVozLlamadaRepository(db),
    // KPI de voz, costo y alertas (migración 035): cada consulta degrada con SAVEPOINT contra la base sin migrar.
    vozKpiRepo: (db) => new PostgresVozKpiRepository(db),
    // Alertas de voz evaluadas solas en el tick (migración 076): SAVEPOINT contra la base sin migrar.
    vozAlertasSistema: (db) => evaluarAlertasVozDelSistema(db),
    whatsappKpiRepo: (db) => new PostgresWhatsappKpiRepository(db),
    cierreRepo: (db) => new PostgresCierreRepository(db),
    // CFO de restaurantes (081/082/083): SAVEPOINT por llamada; contra la base sin migrar responde `disponible: false`.
    cfoRestaurantesRepo: (db) => new PostgresCfoRestaurantesRepository(db),
    // Autopiloto (migración 050): cada operación degrada con SAVEPOINT a "no disponible" contra la base sin migrar.
    autopilotoRepo: (db) => new PostgresAutopilotoRepository(db),
    // Agregados por validar (migración 099): cada operación degrada con SAVEPOINT a "no disponible" contra la base sin migrar.
    agregadosRepo: (db) => new PostgresAgregadosRepository(db),
    repartidorPerfilRepo: (db) => new PostgresRepartidorPerfilRepository(db),
    // Privacidad (migración 030): ARCO, aviso simplificado y retención; cada operación degrada con SAVEPOINT.
    privacidadRepo: (db) => new PostgresPrivacidadRepository(db),
    conversacionesRepo: (db) => new PostgresConversacionesRepository(db),
    handoffGate: (db) => new PostgresHandoffAgentGate(db),
    // R-19: marca de organizacion demo (migración 037) para el widget publico de chat sin Meta; degrada con SAVEPOINT.
    demoRepo: (db) => new PostgresDemoRepository(db),
    // La vista previa aplica los ajustes de la organizacion (temperatura, ritmo/estilo, conocimiento automatico) sin tocar las rutas de voz.
    voiceProvider: conAjustesDeVoz(new GeminiLiveProvider({ apiKey: env.geminiApiKey ?? null }), resolverAjustesVozPostgres(engine)),
    dataChat: buildProductionDataChat(llmGateway, engine),
    // Turno de voz del cerebro v2 (POST /v1/restaurantes/voz/turno, migracion 191): sin gateway LLM la ruta responde 503 con fin (apagado honesto).
    ...(llmGateway ? { vozTurno: buildVozTurnoPuertos(engine, llmGateway, buildRestaurantesTurnHandlerForSession) } : {}),
    turnHandler: llmGateway
      ? conBitacoraDeTurno(
          // Ola 4 (H1): gasto del agente de WhatsApp por organizacion: avisa por umbral; solo corta si se configuro un corte (por omision, nunca).
          conTechoDeGastoWhatsApp(buildRealRestaurantesTurnHandler(engine, llmGateway, observabilidadTurnosRestaurantes(env.whatsappAppSecret)), {
            leer: lectorTechoPostgres(engine),
            avisar: avisosTechoPostgres(engine),
          }),
          { deps: depsBitacora, agente: RESTAURANTES_WHATSAPP_AGENT_ROLE, vertical: "restaurantes" },
        )
      : notProductionReady<WhatsAppTurnHandler>("turnHandler (falta configurar OPENROUTER_API_KEY)"),
    hotelesRepo: (db) => new PostgresHotelesRepository(db),
    hotelesPaymentsPort: env.stripe.secretKey
      ? new StripeHotelesPaymentsPort(fetch, { secretKey: env.stripe.secretKey })
      : notProductionReady<PaymentsPort>("hotelesPaymentsPort (falta configurar STRIPE_SECRET_KEY)"),
    hotelesTurnHandler: llmGateway
      ? conBitacoraDeTurno(buildRealHotelesTurnHandler(engine, llmGateway), { deps: depsBitacora, agente: HOTELES_WHATSAPP_AGENT_ROLE, vertical: "hoteles" })
      : notProductionReady<HotelesWhatsAppTurnHandler>("hotelesTurnHandler (falta configurar OPENROUTER_API_KEY)"),
    // Fase 5 (H5/REQ-BO-001/002) — Fix hallazgo auditoría (este comentario ANTES
    // afirmaba incorrectamente que "SÍ se conecta un CfdiPort real de punta a
    // punta"; es falso en este monorepo, se corrige aquí). `FinkokAdapter`/
    // `SwSapienAdapter` son esqueletos HONESTOS -- código de integración real
    // documentado (rutas SOAP/REST, forma del payload) pero SIN CSD/credenciales
    // reales de Finkok/SW Sapien configuradas en este entorno (no hay cuenta de
    // ningún PAC dada de alta): `timbrar`/`cancelar`/`consultarEstado` lanzan
    // `PortUnavailableError` de forma INCONDICIONAL, nunca fabrican un timbrado
    // falso. En otras palabras: NO hay ningún `CfdiPort` real de punta a punta
    // conectado hoy -- timbrar/cancelar un CFDI de hospedaje real de un hotel es
    // imposible en este ambiente hasta que alguien configure las variables de
    // entorno de credenciales/CSD de un PAC real (ver @atiende/mcp-cfdi/README.md).
    // No hace falta `notProductionReady` aquí porque el propio adaptador ya es
    // honesto sobre su disponibilidad vía `status()`, Y (fix de este mismo
    // hallazgo) `apps/api/.../hoteles/cfdi.ts` ahora traduce ese
    // `PortUnavailableError`/`AggregateError` a un 503 `service_unavailable`
    // explícito en vez de dejar que `app.onError` lo aplane a un 500 genérico.
    //
    // Fix hallazgo auditoría (rubro 6, ALTA) — `DualPacCfdiPort` ya NO usa un `Map`
    // de proceso para su idempotencia por folio (TOCTOU real: doble timbrado
    // fiscal si dos requests concurrentes tocan el mismo folio, agravado por Fluid
    // Compute, que reutiliza esta MISMA instancia -- y por tanto el mismo `Map` --
    // entre requests concurrentes de tenants distintos). `ProductionCfdiFolioReservationStore`
    // (`./cfdi-folio-reservation-store.ts`) reserva el folio atómicamente en
    // Postgres (`mcp_cfdi.folio_stamp_reservation`, ver
    // `packages/mcp-servers/cfdi/migrations/001_folio_stamp_reservation.sql`)
    // ANTES de invocar al PAC -- la única forma correcta de cerrar esa carrera.
    hotelesCfdiPort: new DualPacCfdiPort(new FinkokAdapter(), new SwSapienAdapter(), { reservationStore: new ProductionCfdiFolioReservationStore(engine) }),
    // Adaptador real (ya NO `notProductionReady`) — cierra el gap propio de hoteles
    // que la migración 008 de domain-despachos dejaba explícitamente pendiente (ver
    // `packages/domain-hoteles/migrations/017_fraude_audit_log.sql`): mientras este
    // puerto siguiera lanzando siempre, `POST .../fraude/escaneos` (hallazgo nuevo) y
    // `POST .../fraude/alertas/:id/{confirmar,descartar}` tumbaban el request con un
    // 500 DESPUÉS de que `recordFraudAlert`/`resolveFraudAlert` ya habían hecho
    // commit. `ProductionHotelesFraudeAuditSink` (`./hoteles-fraude-audit-sink.ts`)
    // escribe a `hoteles.fraude_audit_log` desde la sesión de SISTEMA (mismo patrón
    // que `despachosAuditSink` de abajo) y nunca lanza — ese 500-después-del-commit
    // ya no puede ocurrir por este puerto.
    hotelesFraudeAuditSink: new ProductionHotelesFraudeAuditSink(engine),
    citasRepo: (db) => new PostgresCitasRepository(db),
    citasConversacionesRepo: (db) => new PostgresConversacionesRepositoryCitas(db),
    citasHandoffGate: (db) => new PostgresHandoffAgentGateCitas(db),
    // El turn handler real (LLM real vía @atiende/agent-core::LlmGateway con
    // roles/proveedores registrados, ver ./llm-gateway.ts) ya se construye aquí en
    // cuanto `llmGateway` exista — cada llamada abre su propia sesión de Postgres
    // (ver `buildRealCitasTurnHandler`), sin relación con la sesión-por-request de
    // `citasRepo` de arriba. `citasConversationGuard` es infraestructura pura de
    // lock/estado, no un adaptador de datos de negocio.
    //
    // Hallazgo de auditoría de credenciales corregido (fix/conversation-lock-upstash)
    // — ANTES este comentario decía que `createDefaultConversationGuard()` "se
    // construye real (en memoria)" SIEMPRE, sin importar qué credenciales hubiera:
    // eso era el bug (pegar UPSTASH_REDIS_URL/UPSTASH_REDIS_TOKEN, con nombre
    // distinto del que lee core-ratelimit, no tenía ningún efecto aquí). Ahora
    // `createDefaultConversationGuard()` (domain-citas/src/whatsapp/inbound.ts) elige
    // por sí sola, leyendo `process.env` directamente (mismo criterio que
    // `rateLimit()`/`DistributedRateLimiter` de core-ratelimit, que tampoco pasan por
    // `AppDeps`): `RedisLockStore` real entre instancias si
    // UPSTASH_REDIS_REST_URL/_TOKEN están configuradas (MISMAS variables que
    // core-ratelimit — una sola credencial activa ambas), `InMemoryLockStore` si no
    // — degradación EXPLÍCITA (serializa dentro de una instancia, no entre
    // instancias de Fluid Compute), documentada en
    // `apps/api/src/integrations-status.ts` (integración "redis-conversation-lock"),
    // nunca un fail-open silencioso. El EXCLUDE USING gist de `citas.appointments`
    // (Fase 1 §0.7) sigue como defensa en profundidad DISTINTA — evita que 2 citas
    // con horario traslapado lleguen a coexistir — pero no es sustituto de este lock:
    // sin él, 2 mensajes casi-simultáneos del mismo cliente en 2 instancias distintas
    // SÍ pueden disparar 2 llamadas al LLM en paralelo (costo doble, respuesta
    // duplicada) aunque el traslape de horario nunca ocurra (el cliente solo está
    // platicando, cancelando, o preguntando disponibilidad).
    citasTurnHandler: llmGateway
      ? conBitacoraDeTurno(buildRealCitasTurnHandler(engine, llmGateway), { deps: depsBitacora, agente: CITAS_WHATSAPP_AGENT_ROLE, vertical: "citas" })
      : notProductionReady<CitasWhatsAppTurnHandler>("citasTurnHandler (falta configurar OPENROUTER_API_KEY)"),
    citasConversationGuard: createDefaultConversationGuard(),
    // Hallazgo de auditoría (ALTO, "El puerto de Google Calendar sigue
    // notProductionReady (muerto)") -- ver buildRealGoogleCalendarPortResolver más
    // arriba para el detalle completo: el resolver ya NO está ligado a un repo
    // permanentemente `notProductionReady` -- cada invocación abre su propia
    // sesión de sistema real (mismo patrón que `citasTurnHandler`). Sin
    // `GOOGLE_CLIENT_ID/SECRET/OAUTH_REDIRECT_BASE_URL` configuradas (estado real
    // de este entorno, ver env.ts) sigue devolviendo `null` de inmediato -- "sin
    // conectar" honesto, nunca un error. El intercambio de código SÍ es real y no
    // depende de citasRepo (solo llama a Google).
    citasGoogleCalendarPortResolver: buildRealGoogleCalendarPortResolver(engine, env.googleOAuth),
    // Fase 6 §2 (seguimiento) — el resolver que las rutas de citas usan hoy (ver
    // buildRealCalendarSyncPortResolver arriba): cubre Google + Cal.com + CalDAV,
    // cualquiera que el proveedor tenga conectado.
    citasCalendarSyncPortResolver: buildRealCalendarSyncPortResolver(engine, env.googleOAuth),
    // Fase 6 §2 (seguimiento) — ver el comentario de estos dos campos en deps.ts:
    // construcción real, sin credenciales de plataforma que resolver (son del
    // TENANT, ya vienen en `cfg`).
    citasCalComPortFactory: (cfg) => new RealCalComPort(cfg),
    citasCalDavPortFactory: (cfg) => new RealCalDavPort(cfg),
    citasGoogleTokenExchange: exchangeGoogleAuthorizationCode,
    // Hallazgo de auditoría (ALTO, SSRF) — DNS real (sin resolver inyectado), ver
    // @atiende/domain-citas::crearValidadorUrlCaldav.
    citasCaldavUrlValidator: crearValidadorUrlCaldav(),
    licitacionesRepo: (db) => new PostgresLicitacionesRepository(db),
    // L-04 -- sala de guerra + junta de aclaraciones (migracion 029; degrada a "no disponible aun" si falta).
    licitacionesSalaGuerraRepo: (db) => new PostgresSalaGuerraRepository(db),
    licitacionesWhatsAppRepo: (db) => new PostgresWhatsAppRepository(db),
    // L-08 -- KYC negativo 69-B (migracion 031; degrada a "no disponible aun" si falta).
    licitacionesKycRepo: (db) => new PostgresKyc69bRepository(db),
    licitacionesAvisosRepo: (db) => new PostgresAvisosSistemaRepository(db),
    // L-22 -- dias inhabiles por organizacion/convocatoria (migracion 032; sin ella los plazos usan los oficiales).
    licitacionesDiasInhabilesRepo: (db) => new PostgresDiasInhabilesRepository(db),
    // L-27 -- garantias, hitos, convenios y plazos de post-adjudicacion (migracion 035; degrada a "no disponible aun" si falta).
    licitacionesPostAdjudicacionRepo: (db) => new PostgresPostAdjudicacionRepository(db),
    despachosRepo: (db) => new PostgresDespachosRepository(db),
    // Adaptador real (ya NO `notProductionReady`) -- corrige la regresión real de
    // la Ronda 12 documentada en `packages/domain-despachos/migrations/
    // 008_despachos_audit_log.sql`: `cierre-mensual.ts`/`migracion-catalogo.ts`
    // llamaban a este puerto DESPUÉS de que su escritura de negocio (completar
    // tarea/cerrar un período fiscal/decidir un mapeo) ya había hecho commit, así
    // que el stub que SIEMPRE lanzaba tumbaba esos 5 endpoints con un 500 sobre un
    // cambio que ya había quedado persistido. `ProductionDespachosAuditSink`
    // (`./despachos-audit-sink.ts`) escribe a `despachos.audit_log` desde la
    // sesión de SISTEMA (mismo patrón que `coreRepo` arriba) y nunca lanza (ver
    // cabecera de ese archivo) -- ese 500-después-del-commit ya no puede ocurrir
    // por este puerto.
    despachosAuditSink: new ProductionDespachosAuditSink(engine),
    rentasRepo: (db) => new PostgresRentasRepository(db),
    // Fase 5 -- ambos son código real de producción, no un stub: un feed iCal de
    // canal es una URL pública sin credenciales, así que a diferencia de
    // `citasGoogleCalendarPortResolver` (bloqueado en producción hasta tener
    // GOOGLE_CLIENT_ID/SECRET), este puerto funciona hoy sin ninguna credencial de
    // plataforma pendiente.
    rentasCalendarSyncRepo: (db) => new PostgresRentasCalendarSyncRepository(db),
    rentasReportesRepo: (db) => new PostgresRentasReportesRepository(db),
    // Rn-29: las instrucciones de acceso se cifran en la app con RENTAS_ACCESS_KEY (sin llave: 503 explicito, nunca texto plano).
    rentasAccesoRepo: (db) => {
      const { cipher, error } = cifradorAccesoDeEntorno(env);
      return new PostgresRentasAccesoRepository(db, cipher, error);
    },
    rentasCatalogoRepo: (db) => new PostgresRentasCatalogoRepository(db),
    rentasIcalFeedPort: new RealIcalFeedPort(),
    // Fase 7 -- mismo criterio que rentasRepo/rentasCalendarSyncRepo: sesión RLS
    // por-request real, ningún stub (ver migrations/009_rentas_mensajeria_schema.sql).
    rentasMensajeriaRepo: (db) => new PostgresRentasMensajeriaRepository(db),
    // Hallazgo de auditoría (severidad CRÍTICA, "la mensajería de rentas es un
    // simulador que nunca toca un canal real") -- `CanalMensajeriaPartnerPendiente`
    // es un esqueleto HONESTO (mismo criterio que `hotelesCfdiPort` justo arriba):
    // sin credencial real de partner de Airbnb/Vrbo/Booking.com (ninguna está
    // configurada en este entorno), `enviarMensajeAprobado` SIEMPRE lanza en vez de
    // fingir un envío -- la ruta (`mensajeria-borradores.ts`) responde 503 explícito.
    rentasCanalMensajeria: (canal) => new CanalMensajeriaPartnerPendiente(canal),
    // Los 5 métodos de solo lectura del portal SÍ quedan reales aquí (sesión RLS
    // por-request, igual que el resto). Los otros 3 (credenciales/invitaciones)
    // requieren una sesión de `service_role` que este monorepo no aprovisiona
    // todavía -- fallan explícito en vez de golpear Postgres real sin el privilegio
    // correcto (ver production/rentas-owner-portal-repository.ts para el detalle
    // completo, incluida la confirmación de que `engine.admin` NO es service_role).
    rentasOwnerPortalRepo: (db) => new ProductionRentasOwnerPortalRepository(db),
    // Fase 11 -- onboarding self-serve del tenant, puerto ENTERO bloqueado (ver
    // production/rentas-onboarding-repository.ts para el detalle completo del gap y
    // su solución real conocida).
    rentasOnboardingRepo: createProductionRentasOnboardingRepo(),
    // Fase 10b -- "romper cristal" (ver packages/domain-rentas/migrations/
    // 018_break_glass_wiring.sql). Las 3 fábricas reciben la sesión RLS por-request
    // (`c.get("db")`, abierta como el superadmin real por
    // routes/superadmin-break-glass.ts) -- nunca `engine.admin`/sistema; la
    // autorización real vive dentro de las funciones `security definer` que cada
    // adaptador invoca.
    rentasBreakGlassSessionRepo: (db) => new PostgresBreakGlassSessionRepository(db),
    rentasBreakGlassAuditRepo: (db) => new PostgresBreakGlassAuditRepository(db),
    rentasBreakGlassDataRepo: (db) => new PostgresBreakGlassRentasDataRepository(db),
    // Bloque C -- impersonación de superadmin con bitácora (ver
    // packages/db/migrations/0020_superadmin_impersonacion.sql). Misma fábrica
    // por-request que las 3 de arriba: la sesión SIEMPRE debe abrirse como el
    // superadmin real (`engine.withAppSession({ userId: callerId }, ...)`, ver
    // routes/superadmin-impersonacion.ts) -- las funciones `security definer`
    // exigen `auth.uid() = p_caller_id`.
    impersonationRepo: (db) => new PostgresImpersonationRepository(db),
    // Sink persistente de `requireAdminAccess` (audit-on-denial de TODA
    // `/superadmin/*`, ver ./authz-audit-sink.ts y
    // packages/db/migrations/0021_superadmin_authz_audit_log.sql) -- sesión de
    // SISTEMA propia por escritura (mismo patrón que `despachosAuditSink`/
    // `hotelesFraudeAuditSink`), cae a un `InMemoryAuditSink` interno mientras
    // la migración 0021 no esté aplicada contra Supabase real.
    authzAuditSink: new PersistentAuthzAuditSink(engine),
    // Lectura paginada -- MISMA fábrica por-request que `impersonationRepo` de
    // arriba: `core.list_authz_audit_log_for_superadmin` exige
    // `auth.uid() = p_caller_id`.
    authzAuditRepo: (db) => new PostgresAuthzAuditRepository(db),
    // MFA TOTP del superadmin, interruptores de plataforma y gestion de
    // organizaciones (packages/db/migrations/0025_superadmin_mfa_switches_orgs.sql):
    // fabricas por-request/por-sesion (el llamador elige sesion de SISTEMA o del
    // caller segun el metodo, ver packages/db/src/superadmin-seguridad-repository.ts).
    mfaRepo: (db) => new PostgresMfaRepository(db),
    platformSwitchRepo: (db) => new PostgresPlatformSwitchRepository(db),
    orgAdminRepo: (db) => new PostgresOrgAdminRepository(db),
    costosPlanesRepo: (db) => new PostgresCostosPlanesRepository(db),
    cfoRepo: (db) => new PostgresCfoRepository(db),
    pylRepo: (db) => new PostgresPylRepository(db),
    cfoZoneRepo: (db) => new PostgresCfoZoneRepository(db),
    consolaRepo: (db) => new PostgresConsolaRepository(db),
    orgFichaRepo: (db) => new PostgresOrgFichaRepository(db),
    onboardingProgresoRepo: (db) => new PostgresOnboardingProgresoRepository(db),
    orgEquipoRepo: (db) => new PostgresOrgEquipoRepository(db),
    altaPropiedadRepo: (db) => new PostgresAltaPropiedadRepository(db),
    registroAutoservicioRepo: (db) => new PostgresRegistroAutoservicioRepository(db),
    loginChoferRepo: (db) => new PostgresLoginChoferRepository(db),
    fichasAgenteRepo: (db) => new PostgresFichasAgenteRepository(db),
    agentRunRepo: depsBitacora.agentRunRepo,
    modeloPrincipalDeRol: (role) => resolveRoleRoute(role, modelosLlm).models[0]?.model ?? null,
    rutaLlmDeRol: (role) => resolveRoleRoute(role, modelosLlm),
    contratosRepo: (db) => new PostgresContratosRepository(db),
    privacidadPlataformaRepo: (db) => new PostgresPlataformaPrivacidadRepository(db),
    platformSwitchGuard,
    // Alertas salientes (PL-04): solo envia por los canales cuyas variables esten configuradas.
    alertas: crearDespachadorAlertas(configAlertasDesdeEnv(process.env, env.resend)),
    llmGateway,
    // Control de gasto de API de LLM (back office de plataforma) — sesión de
    // sistema igual que `coreRepo`, ver ./llm-usage-repository.ts.
    llmUsageRepo: new ProductionLlmUsageRepository(engine),
    // Salud operativa (back office de plataforma) — mismo criterio EXACTO
    // que `llmUsageRepo` de arriba, ver ./salud-repository.ts.
    saludRepo: new ProductionSaludRepository(engine),
    resumenDiarioRepo: new ProductionResumenDiarioRepository(engine),
    // Acciones sugeridas con confirmación + automatizaciones (back office de
    // plataforma) — mismo criterio EXACTO que `saludRepo`/`resumenDiarioRepo`
    // de arriba, ver ./superadmin-acciones-repository.ts.
    accionesRepo: new ProductionSuperadminAccionesRepository(engine),
    resumenDiarioLlmGateway,
    superadminCopiloto: buildProductionSuperadminCopiloto(superadminCopilotoLlmGateway),
    whatsAppDispatcher,
    // Turno asincrono del webhook de WhatsApp de restaurantes: organizaciones con cerebro v2 (lectura con SAVEPOINT; sin la 190 = apagada) o todas con
    // `WHATSAPP_TURNO_ASINCRONO`. El webhook acusa a Meta tras la fase A y corre el turno con `waitUntil` (60 s de vida; ver vercel.json).
    turnoAsincrono: async (db, organizationId) => turnoAsincronoDeEntorno() || (await leerCerebroV2(db, organizationId)),
    // «Escribiendo» + leido al tomar un turno asincrono; sin token de Meta no hay (el webhook lo omite).
    // Con credenciales por organizacion (0090) se usa el token del numero remitente; si no tiene, el de plataforma.
    ...(clienteMetaPlataforma || whatsappMeta
      ? {
          escribiendoWhatsApp: async (a: { readonly phoneNumberId: string; readonly messageId: string }) => {
            const token = whatsappMeta ? ((await whatsappMeta.resolutor.credencialDeNumero(a.phoneNumberId).catch(() => null))?.accessToken ?? null) : null;
            const cliente = token ? crearClienteMeta(token) : clienteMetaPlataforma;
            if (cliente) await cliente.marcarLeidoYEscribiendo(a);
          },
        }
      : {}),
    saludMeta,
    notasDeVoz,
    ...(notasDeVozConToken ? { notasDeVozConToken } : {}),
    ...(whatsappMeta ? { whatsappMeta } : {}),
    // Suscripción SaaS propia de Atiende (auditoría de 22 rubros, hallazgo P1
    // #6) -- mismo criterio EXACTO que `hotelesPaymentsPort` arriba: real en
    // cuanto `STRIPE_SECRET_KEY` esté configurada, `undefined` (503 honesto en
    // la ruta, ver `routes/billing.ts`) mientras no lo esté. Comparte la MISMA
    // cuenta de Stripe que `hotelesPaymentsPort` (un solo `STRIPE_SECRET_KEY`,
    // ver el comentario de cabecera de `hoteles-payments-port.ts`) -- dos
    // productos distintos de la misma cuenta, nunca dos integraciones
    // separadas.
    saasBillingStripeClient: env.stripe.secretKey ? new StripeSaasBillingCheckoutPort(fetch, { secretKey: env.stripe.secretKey }) : undefined,
    saasBillingPortalClient: env.stripe.secretKey ? new StripeSaasBillingCheckoutPort(fetch, { secretKey: env.stripe.secretKey }) : undefined,
    saasBillingCustomerLookup: env.stripe.secretKey ? new StripeSaasBillingCustomerLookup(fetch, { secretKey: env.stripe.secretKey }) : undefined,
    saasBillingWebhookSecret: env.stripe.webhookSecret,
  };
  return cached;
}
