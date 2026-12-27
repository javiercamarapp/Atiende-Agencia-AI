import { buildDemoAgents } from "../demo-agents/production.ts";
import { nuevoRepoRestaurantes } from "./repo-restaurantes.ts";
import { turnoAsincronoDeEntorno } from "../en-segundo-plano.ts";
// buildProductionDeps — ensambla el `AppDeps` real que consume el handler de Vercel
// (`../../api/index.ts` en la raíz del repo). Ver `not-ready.ts` para el detalle
// completo de qué NO es un adaptador de producción todavía y por qué.
//
// Los repositorios de restaurantes son FÁBRICAS por-request (`(db) => new PostgresXRepository(db)`,
// ver `../deps.ts`): cada `TenantDbSession` real es una transacción abierta y cerrada por una sola
// llamada a `engine.withAppSession(...)`. Por eso el `WhatsAppTurnHandler` es un singleton de proceso
// cuyo `handleInboundMessage` abre su PROPIA sesión de sistema en cada llamada y construye el repo
// real dentro de ese callback. Sin ninguna API key de proveedor LLM, el turn handler es
// `notProductionReady` explícito (fail-closed).
import { createHmac } from "node:crypto";
import { OPCIONES_LOGS, scrubValor } from "@atiende/core-pii";
import type { ObservabilidadTurno, WhatsAppTurnHandler } from "@atiende/domain-restaurantes";
import type { RestaurantesRepository, WhatsAppLlmAgentOptions } from "@atiende/domain-restaurantes";
import { GeminiLiveProvider, contextoPrecargadoDeEntorno, PostgresAgregadosRepository, PostgresMapasRepository, PostgresOperacionPanelRepository, PostgresReportesOpsRepository, PostgresFotosProductoRepository, crearHookAgregados, PostgresAutopilotoRepository, crearHooksAutopilotoTurnoPostgres, evaluarAlertasVozDelSistema, PostgresCierreRepository, PostgresConversacionesRepository, PostgresDemoRepository, PostgresHandoffAgentGate, PostgresPrivacidadRepository, PostgresRepartidorPerfilRepository, PostgresVozKpiRepository, PostgresVozLlamadaRepository, PostgresVozRepository, PostgresWhatsappKpiRepository, createLlmWhatsAppTurnHandler as createRestaurantesLlmWhatsAppTurnHandler, hashTelefonoParaLogs, PostgresAjustesAgenteRepository, leerCerebroV2, temperaturaEfectivaWhatsapp, normalizarBaseMenuPdf, PostgresCobrosRepository, PostgresPropuestasRepository, TurnoPerdidoError } from "@atiende/domain-restaurantes";
import { PostgresCfoRepository as PostgresCfoRestaurantesRepository } from "@atiende/domain-restaurantes/cfo/postgres";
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
  PostgresFichasAgenteRepository,
  PostgresContratosRepository,
  PostgresPlataformaPrivacidadRepository,
  PostgresCostosPlanesRepository,
  PostgresOrgAdminRepository,
  PostgresPlatformSwitchRepository,
  PostgresStaffSecurityRepository,
  conSesionPorTramos,
} from "@atiende/db";
import type { TenancyEngine, TenantDbSession } from "@atiende/core-tenancy";
import { MetaGraphWhatsAppClient, MetaGraphWhatsAppReader, WhatsAppGraphClientPorNumero, WhatsAppOutboundDispatcher } from "@atiende/whatsapp-gateway";
import { crearLectorTokenMetaGraph } from "../salud/salud-meta.ts";
import type { SaludMetaDeps } from "../salud/salud-meta.ts";
import { loadApiEnv } from "../env.ts";
import type { AppDeps } from "../deps.ts";
import { ProductionCoreRepository } from "./core-repository.ts";
import { registrarLimitesCompartidos } from "./limites-compartidos.ts";
import { encolarComandaParaPedido } from "@atiende/domain-restaurantes/softrestaurant";
import { crearPuertoNotasDeVoz } from "../routes/verticals/restaurantes/transcripcion-voz.ts";
import { construirWhatsAppMeta } from "../whatsapp-credenciales/produccion.ts";
import { construirPuertoPlantillas } from "../mensajeria/puerto-plantillas.ts";
import { softRestaurantComandaDeps, unidadesDeLaSesion, type SoftRestaurantDeps } from "../routes/verticals/restaurantes/softrestaurant-wiring.ts";
import { PersistentAuthzAuditSink } from "./authz-audit-sink.ts";
import { ProductionLlmUsageRepository } from "./llm-usage-repository.ts";
import { ProductionSaludRepository } from "./salud-repository.ts";
import { ProductionResumenDiarioRepository } from "./resumen-diario-repository.ts";
import { ProductionSuperadminAccionesRepository } from "./superadmin-acciones-repository.ts";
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
import {
  buildProductionLlmGateway,
  buildResumenDiarioLlmGateway,
  crearAvisoSinSaldo,
  loadLlmModelsConfig,
  RESTAURANTES_WHATSAPP_AGENT_ESCALATED_ROLE,
  RESTAURANTES_WHATSAPP_AGENT_ROLE,
} from "./llm-gateway.ts";

/**
 * `turnHandler` real: cada llamada a
 * `handleInboundMessage` abre su propia `TenantDbSession` de sistema
 * (`userId: null`, mismo criterio que las rutas de webhook que los invocan) y
 * construye el repo real de Postgres DENTRO de ese callback — ver comentario de
 * cabecera de este archivo para por qué no puede ser un repo baked-in de una
 * sola vez.
 */
/** Handler de restaurantes sobre UNA sesion: tambien encola la comanda de SoftRestaurant de los pedidos
 * creados por WhatsApp (mismo helper y mismo cableado que voz/web en public.ts). Produccion no inyecta
 * puerto ni mapeo propios todavia, asi que usa los valores por omision del cableado. El pedido se confirma y la conexion se suelta antes de llamar al POS (`unidadesDeLaSesion`). */
export function buildRestaurantesTurnHandlerForSession(
  db: TenantDbSession,
  gateway: NonNullable<AppDeps["llmGateway"]>,
  softRestaurantDeps: SoftRestaurantDeps = {},
  observabilidad?: ObservabilidadTurno,
  // Turno de voz (voz-turno.ts): repositorio adaptado a la llamada y opciones que pisan las de WhatsApp (modelo de voz, cerebro v2). Ausente = WhatsApp de siempre.
  canal: { readonly repo?: RestaurantesRepository; readonly opciones?: Partial<WhatsAppLlmAgentOptions> } = {},
): WhatsAppTurnHandler {
  const repo = canal.repo ?? nuevoRepoRestaurantes(db);
  return createRestaurantesLlmWhatsAppTurnHandler(repo, gateway, {
    defaultRole: RESTAURANTES_WHATSAPP_AGENT_ROLE,
    escalatedRole: RESTAURANTES_WHATSAPP_AGENT_ESCALATED_ROLE,
    // Cerebro v2: clasificadores del suelto («¿aparte?», alergia semantica) por su rol con escalera ZDR (actividad clasificacion_whatsapp). Solo corren con cerebro_v2.
    clasificadorRole: RESTAURANTES_WHATSAPP_CLASIFICADOR_ROLE,
    encolarComanda: (pedido) => encolarComandaParaPedido({ ...softRestaurantComandaDeps(softRestaurantDeps, db), abrirUnidad: unidadesDeLaSesion(softRestaurantDeps, db, repo) }, pedido),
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

/** El mismo gateway, que suelta la conexion de base del turno antes de cada llamada a un modelo. */
export function soltarAntesDelModelo(gateway: NonNullable<AppDeps["llmGateway"]>, soltar: () => Promise<void>): NonNullable<AppDeps["llmGateway"]> {
  return new Proxy(gateway, {
    get(objetivo, clave) {
      const valor: unknown = Reflect.get(objetivo, clave, objetivo);
      if (typeof valor !== "function") return valor;
      if (clave !== "complete") return valor.bind(objetivo) as unknown;
      return async (...args: Parameters<typeof objetivo.complete>) => {
        await soltar();
        return objetivo.complete(...args);
      };
    },
  });
}

export function buildRealRestaurantesTurnHandler(engine: TenancyEngine, gateway: NonNullable<AppDeps["llmGateway"]>, observabilidad?: ObservabilidadTurno, softRestaurantDeps: SoftRestaurantDeps = {}): WhatsAppTurnHandler {
  return {
    // Ninguna conexion queda tomada mientras el modelo piensa: la sesion se suelta antes de cada llamada y cada herramienta corre en su propio tramo (mismo rol, claims y RLS), que se
    // confirma entero o se revierte entero. Al volver del modelo, el primer tramo comprueba que el turno siga siendo de este proceso; si otro lo tomo, el turno se corta sin escribir.
    handleInboundMessage: (args) =>
      conSesionPorTramos(
        engine,
        { userId: null },
        ({ db, soltar }) => buildRestaurantesTurnHandlerForSession(db, soltarAntesDelModelo(gateway, soltar), softRestaurantDeps, observabilidad).handleInboundMessage(args),
        {
          alReabrir: async (db) => {
            if (args.sigueVigente && !(await args.sigueVigente(nuevoRepoRestaurantes(db)))) throw new TurnoPerdidoError();
          },
        },
      ),
  };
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

  // Supabase se comprueba de fabrica con sus raices publicas; DATABASE_CA_CERT las sustituye. El interruptor de emergencia deja rastro en cada arranque
  // (docs/runbooks/CERTIFICADO-DE-LA-BASE.md).
  const sslCa = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n").trim() || undefined;
  const sslSinVerificar = process.env.DATABASE_TLS_SIN_VERIFICAR === "1";
  if (sslSinVerificar) console.error(JSON.stringify({ level: "error", event: "db_tls_sin_verificar", timestamp: new Date().toISOString() }));
  const engine = openManagedPostgres({ connectionString: databaseUrl, ...(sslCa ? { sslCa } : {}), ...(sslSinVerificar ? { sslSinVerificar } : {}) });
  registrarLimitesCompartidos(engine);

  // Gateway LLM real — `undefined` si NINGÚN proveedor (Anthropic/OpenAI/
  // OpenRouter) tiene API key configurada, ver ./llm-gateway.ts. Se construye UNA
  // sola vez aquí (esta función entera ya está cacheada en `cached` de arriba) y
  // se comparte entre el turn handler de WhatsApp y el resto de consumidores (vía `AppDeps.llmGateway`).
  // Interruptores de plataforma (kill switches): un solo guard con cache de 10 s,
  // compartido por el gateway LLM y por `withHeartbeat` de los crons. Lee en
  // sesion de SISTEMA (core.get_blocked_platform_switches); base sin migrar ->
  // lista vacia (nada bloqueado), nunca un error.
  const platformSwitchGuard = createPlatformSwitchGuard(async () =>
    (await engine.withAppSession({ userId: null }, (db) => new PostgresPlatformSwitchRepository(db).getBlocked())).blocked,
  );
  const gatewayKillSwitch = { blockedBy: (role: string) => platformSwitchGuard.agentBlockedBy(role) };
  // Alertas salientes (PL-04): solo envia por los canales cuyas variables esten configuradas.
  const alertas = crearDespachadorAlertas(configAlertasDesdeEnv(process.env, env.resend));
  const avisoSinSaldo = crearAvisoSinSaldo(engine, alertas);
  const llmGateway = buildProductionLlmGateway(env, engine, gatewayKillSwitch, avisoSinSaldo);

  // Gateway LLM DEDICADO al resumen diario -- SEPARADO del gateway de arriba
  // a propósito (nunca ata la narrativa del resumen a un `organization_id`
  // real, ver el comentario largo de `../resumen-diario/redaccion.ts` y
  // `./llm-gateway.ts::buildResumenDiarioLlmGateway`). Mismo criterio
  // fail-closed: `undefined` sin ningún proveedor configurado.
  const resumenDiarioLlmGateway = buildResumenDiarioLlmGateway(env, gatewayKillSwitch, avisoSinSaldo);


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
    restaurantesRepo: (db) => nuevoRepoRestaurantes(db),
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
    mapasRepo: (db) => new PostgresMapasRepository(db),
    operacionPanelRepo: (db) => new PostgresOperacionPanelRepository(db),
    reportesOpsRepo: (db) => new PostgresReportesOpsRepository(db),
    fotosProductoRepo: (db) => new PostgresFotosProductoRepository(db),
    cobrosRepo: (db) => new PostgresCobrosRepository(db),
    propuestasRepo: (db) => new PostgresPropuestasRepository(db),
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
    ...(llmGateway ? { vozTurno: buildVozTurnoPuertos(engine, llmGateway, buildRestaurantesTurnHandlerForSession, soltarAntesDelModelo) } : {}),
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
    // SISTEMA propia por escritura, cae a un `InMemoryAuditSink` interno mientras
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
    alertas,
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
    plantillasMeta: construirPuertoPlantillas(env),
    // Suscripción SaaS propia de Atiende (auditoría de 22 rubros, hallazgo P1
    // #6) -- real en cuanto `STRIPE_SECRET_KEY` esté configurada, `undefined`
    // (503 honesto en la ruta, ver `routes/billing.ts`) mientras no lo esté.
    saasBillingStripeClient: env.stripe.secretKey ? new StripeSaasBillingCheckoutPort(fetch, { secretKey: env.stripe.secretKey }) : undefined,
    saasBillingPortalClient: env.stripe.secretKey ? new StripeSaasBillingCheckoutPort(fetch, { secretKey: env.stripe.secretKey }) : undefined,
    saasBillingCustomerLookup: env.stripe.secretKey ? new StripeSaasBillingCustomerLookup(fetch, { secretKey: env.stripe.secretKey }) : undefined,
    saasBillingWebhookSecret: env.stripe.webhookSecret,
  };
  return cached;
}
