// Alta autoservicio -- WhatsApp Embedded Signup por sucursal: el dueño conecta SU numero de WhatsApp Business desde el panel, sin que
// la plataforma lo de de alta a mano en su WABA. Detras de configuracion: sin `WHATSAPP_EMBEDDED_SIGNUP=true` y las credenciales de la
// app de Meta (ver docs/CREDENCIALES.md) responde «no disponible aún» con la lista de lo que falta.
//
//   GET  /v1/restaurantes/:propertyId/admin/config/sucursales/:branchId/whatsapp/embedded-signup
//        -> { disponible, numeroDeCuenta, faltantes[], appId, configId, graphApiVersion } (appId y configId son publicos: los usa el SDK de Facebook).
//   POST mismo path, body { code, wabaId, phoneNumberId | null, appDelCelular } (lo que devuelve el flujo de Meta en el navegador)
//        -> canjea el code, comprueba que el numero es de ese WABA, da acceso al usuario de sistema de la plataforma, suscribe la app
//           a los webhooks, registra el numero con un PIN nuevo de 6 digitos y guarda el ruteo (restaurantes.whatsapp_branch_channel,
//           el mismo que ya usa el webhook). Devuelve el PIN UNA vez para que el dueño lo guarde (nunca se registra ni se guarda).
//           Un numero que se sigue usando en la app del celular (coexistencia) no se registra con PIN: `pin` llega null.
//   GET|POST /v1/restaurantes/:propertyId/admin/config/whatsapp/embedded-signup
//        -> lo mismo para la cuenta que usa UN numero para todas sus sucursales (restaurantes.whatsapp_channel_config).
//   GET  /v1/restaurantes/:propertyId/admin/config/whatsapp/plantillas -> avance de los mensajes que Meta debe aprobar.
//
// Al terminar bien, los mensajes del catalogo se mandan solos a revision (mensajeria/alta-plantillas.ts); si algo de eso falla, el numero queda conectado igual.
//
// Seguridad: owner/admin (STAFF_INVITE_ROLES) de la sucursal dentro de su alcance; el token del negocio vive solo en memoria durante la
// llamada (MetaEmbeddedSignupClient), nunca se guarda ni se registra; todo mensaje de error de Meta va redactado. Tope 10 intentos por
// hora por organizacion. Bitacora `configuracion.whatsapp_embedded_signup`.
import { randomInt } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import { authMiddleware, assertVerticalRole, dbSession, requirePropertyMembership } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { rateLimit } from "@atiende/core-ratelimit";
import { RestaurantesConfigUnavailableError, STAFF_INVITE_ROLES, WhatsappNumberInUseError } from "@atiende/domain-restaurantes";
import type { RestaurantesRepository } from "@atiende/domain-restaurantes";
import { EmbeddedSignupError, MetaEmbeddedSignupClient } from "@atiende/whatsapp-gateway";
import { Errors } from "../../../errors.ts";
import { readJsonCapped } from "../../../http-security.ts";
import { logEvent } from "../../../logger.ts";
import type { AppDeps } from "../../../deps.ts";
import type { ApiEnv } from "../../../env.ts";
import { waitUntilDeVercel } from "../../../en-segundo-plano.ts";
import { altaTrasConectar, avancePlantillas } from "../../../mensajeria/alta-plantillas.ts";
import { assertAdminGeneral, resolveEffectivePropertyIds } from "./admin-scope.ts";

export const EMBEDDED_SIGNUP_INTENTOS_POR_HORA = 10;

/** Variables de entorno que faltan para habilitar Embedded Signup (solo NOMBRES, nunca valores). Vacio = disponible. */
export function faltantesEmbeddedSignup(env: ApiEnv): string[] {
  const faltan: string[] = [];
  if (env.whatsappEmbeddedSignup !== true) faltan.push("WHATSAPP_EMBEDDED_SIGNUP");
  if (!env.metaAppId) faltan.push("META_APP_ID");
  if (!env.whatsappEsConfigId) faltan.push("WHATSAPP_ES_CONFIG_ID");
  if (!env.whatsappSystemUserId) faltan.push("WHATSAPP_SYSTEM_USER_ID");
  if (!env.whatsappAccessToken) faltan.push("WHATSAPP_ACCESS_TOKEN");
  if (!env.whatsappAppSecret) faltan.push("WHATSAPP_APP_SECRET");
  return faltan;
}

export const MENSAJE_NUMERO_DE_CUENTA =
  "Esta cuenta usa un solo número de WhatsApp para todas sus sucursales. Regístralo en Configuración → WhatsApp; no se conecta por sucursal.";

/**
 * Un número que ya tiene credencial de Meta registrada a nombre de otra organización no se puede escribir a mano en esta: el número decide a quién
 * pertenecen los mensajes. Sin credenciales por organización configuradas no hay con qué comparar y decide la base (unicidad entre organizaciones).
 */
export async function assertNumeroNoEsDeOtraCuenta(deps: AppDeps, organizationId: string, phoneNumberId: string): Promise<void> {
  const credencial = deps.whatsappMeta ? await deps.whatsappMeta.resolutor.credencialDeNumero(phoneNumberId) : null;
  if (credencial && credencial.organizationId !== organizationId) throw Errors.conflict("Ese número ya está conectado a otra organización.");
}

/** El alta con Meta guarda el número en UNA sucursal: en una cuenta que ya tiene número propio, o que reúne varias marcas, todos los chats entrarían como esa sucursal. */
export async function usaNumeroDeCuenta(repo: RestaurantesRepository, organizationId: string): Promise<boolean> {
  if ((await repo.getWhatsappChannelConfig(organizationId)).phoneNumberId) return true;
  const config = await repo.findWhatsAppAgentConfig(organizationId, null);
  if (!config || config.perfil === "taqueria_pm") return false;
  return (await repo.listBranchesForOrganization(organizationId)).length > 1;
}

export const MENSAJE_NUMERO_POR_SUCURSAL = "En esta cuenta cada sucursal conecta su propio número desde sus reglas; no hay un número para toda la cuenta.";

const MENSAJE_PASO: Record<EmbeddedSignupError["paso"], string> = {
  canje: "Meta no aceptó la autorización (el código venció o ya se usó). Vuelve a conectar el número.",
  numeros: "No encontramos el número elegido en la cuenta de WhatsApp Business que autorizaste. Vuelve a conectar y elige el número.",
  asignar_usuario: "No pudimos obtener acceso a tu cuenta de WhatsApp Business. Revisa que aceptaste todos los permisos.",
  suscribir: "No pudimos suscribir tu número a los mensajes. Intenta de nuevo en unos minutos.",
  registrar: "Meta no permitió registrar el número. Si lo usas en la app WhatsApp Business del celular, vuelve a conectar y elige la opción de seguir usando la app; si lo tiene otro proveedor, desconéctalo primero ahí.",
};

export function restaurantesWhatsappEmbeddedSignupRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  const path = "/v1/restaurantes/:propertyId/admin/config/sucursales/:branchId/whatsapp/embedded-signup";
  const pathCuenta = "/v1/restaurantes/:propertyId/admin/config/whatsapp/embedded-signup";
  const pathPlantillas = "/v1/restaurantes/:propertyId/admin/config/whatsapp/plantillas";
  for (const p of [path, pathCuenta, pathPlantillas]) app.use(p, authMiddleware(deps.env), dbSession(deps.engine), requirePropertyMembership("propertyId"));

  const configuracion = (disponible: boolean, faltantes: readonly string[]) => ({
    disponible,
    faltantes,
    appId: disponible ? deps.env.metaAppId : null,
    configId: disponible ? deps.env.whatsappEsConfigId : null,
    graphApiVersion: deps.env.whatsappGraphApiVersion ?? "v21.0",
  });

  async function resolveBranch(c: Context<CoreAuthHonoEnv>) {
    const organizationId = c.get("organizationId");
    const branchId = c.req.param("branchId") ?? "";
    const scope = await resolveEffectivePropertyIds(deps, c, organizationId, null);
    if (scope !== null && !scope.includes(branchId)) throw Errors.forbidden("No tienes acceso a esta sucursal.");
    const repo = deps.restaurantesRepo(c.get("db"));
    const branch = await repo.findBranchById(organizationId, branchId);
    if (!branch) throw Errors.notFound("Sucursal no encontrada.");
    return { organizationId, branch, repo };
  }

  app.get(path, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const { organizationId, repo } = await resolveBranch(c);
    const numeroDeCuenta = await usaNumeroDeCuenta(repo, organizationId);
    const faltantes = faltantesEmbeddedSignup(deps.env);
    return c.json({ ...configuracion(faltantes.length === 0 && !numeroDeCuenta, faltantes), numeroDeCuenta });
  });

  /** Flujo comun: valida lo que mando el navegador, conecta con Meta, guarda el ruteo (`guardar`) y manda los mensajes a revision. */
  async function conectar(c: Context<CoreAuthHonoEnv>, a: { readonly organizationId: string; readonly branchId: string | null; readonly anterior: () => Promise<string | null>; readonly guardar: (phoneNumberId: string) => Promise<unknown> }) {
    const { organizationId } = a;
    const faltantes = faltantesEmbeddedSignup(deps.env);
    if (faltantes.length > 0) throw Errors.serviceUnavailable(`Conectar tu número con Meta no está disponible aún: requiere configurar ${faltantes.join(", ")}.`);
    const raw = await readJsonCapped<{ code?: unknown; wabaId?: unknown; phoneNumberId?: unknown; appDelCelular?: unknown }>(c.req.raw, 4 * 1024);
    if (typeof raw.code !== "string" || !/^[A-Za-z0-9_\-.#]{10,2048}$/.test(raw.code)) throw Errors.validation("Autorización de Meta inválida.");
    if (typeof raw.wabaId !== "string" || !/^\d{5,32}$/.test(raw.wabaId)) throw Errors.validation("wabaId inválido.");
    // En coexistencia Meta puede devolver solo la cuenta: null = el servidor averigua el numero.
    const phoneNumberId = raw.phoneNumberId === null || raw.phoneNumberId === undefined ? null : raw.phoneNumberId;
    if (phoneNumberId !== null && (typeof phoneNumberId !== "string" || !/^\d{5,32}$/.test(phoneNumberId))) throw Errors.validation("phoneNumberId inválido.");
    if (!(await rateLimit(`restaurantes:whatsapp-es:${organizationId}`, EMBEDDED_SIGNUP_INTENTOS_POR_HORA, 60 * 60_000, { category: "auth:token-issue" }))) {
      throw Errors.tooManyRequests("Demasiados intentos de conexión. Intenta de nuevo en una hora.");
    }

    const cliente = new MetaEmbeddedSignupClient({
      appId: deps.env.metaAppId as string,
      appSecret: deps.env.whatsappAppSecret as string,
      ...(deps.env.whatsappGraphApiVersion ? { apiVersion: deps.env.whatsappGraphApiVersion } : {}),
    });
    const pin = String(randomInt(0, 1_000_000)).padStart(6, "0");
    let conexion;
    try {
      conexion = await cliente.conectar({ code: raw.code, wabaId: raw.wabaId, phoneNumberId, appDelCelular: raw.appDelCelular === true, systemUserId: deps.env.whatsappSystemUserId as string, pin });
    } catch (err) {
      if (err instanceof EmbeddedSignupError) {
        // El mensaje ya viene redactado (sin tokens ni secretos); el `code` nunca se registra.
        logEvent(c, "warn", "restaurantes_whatsapp_es_fallo", { organizationId, branchId: a.branchId, paso: err.paso, httpStatus: err.httpStatus ?? null, graphCode: err.graphCode ?? null, detalle: err.message });
        throw Errors.conflict(MENSAJE_PASO[err.paso]);
      }
      throw err;
    }

    const antes = await a.anterior();
    try {
      await a.guardar(conexion.phoneNumberId);
    } catch (err) {
      if (err instanceof WhatsappNumberInUseError) throw Errors.conflict(err.message);
      if (err instanceof RestaurantesConfigUnavailableError) throw Errors.serviceUnavailable(err.message);
      throw err;
    }
    logEvent(c, "info", "restaurantes_whatsapp_es_conectado", { actorUserId: c.get("userId"), organizationId, branchId: a.branchId, coexistencia: conexion.coexistencia });
    await deps.restaurantesRepo(c.get("db")).registrarAuditoria({
      organizationId,
      actorUserId: c.get("userId"),
      action: "configuracion.whatsapp_embedded_signup",
      entityType: "configuracion",
      entityId: a.branchId,
      campo: "phoneNumberId",
      antes,
      despues: `${conexion.phoneNumberId} (WABA ${conexion.wabaId})`,
    });
    const mensajes = await altaTrasConectar(deps, { organizationId, wabaId: conexion.wabaId, coexistencia: conexion.coexistencia }, async (tarea) => {
      // En Vercel sigue despues de responder; fuera de el (local, pruebas) se espera.
      const sostener = waitUntilDeVercel();
      if (sostener) sostener(tarea);
      else await tarea;
    });
    return c.json({ phoneNumberId: conexion.phoneNumberId, numero: conexion.displayPhoneNumber, nombreVerificado: conexion.verifiedName, coexistencia: conexion.coexistencia, pin: conexion.coexistencia ? null : pin, mensajes }, 201);
  }

  app.post(path, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const { organizationId, branch, repo } = await resolveBranch(c);
    if (await usaNumeroDeCuenta(repo, organizationId)) throw Errors.conflict(MENSAJE_NUMERO_DE_CUENTA);
    return conectar(c, {
      organizationId,
      branchId: branch.propertyId,
      anterior: async () => (await repo.listWhatsappBranchChannels(organizationId)).find((n) => n.propertyId === branch.propertyId)?.phoneNumberId ?? null,
      guardar: (numero) => repo.upsertWhatsappBranchChannel(organizationId, branch.propertyId, numero),
    });
  });

  // ---- Un solo numero para toda la cuenta ----
  app.get(pathCuenta, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    const numeroPorSucursal = !(await usaNumeroDeCuenta(deps.restaurantesRepo(c.get("db")), c.get("organizationId")));
    const faltantes = faltantesEmbeddedSignup(deps.env);
    return c.json({ ...configuracion(faltantes.length === 0 && !numeroPorSucursal, faltantes), numeroPorSucursal });
  });

  app.post(pathCuenta, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    await assertAdminGeneral(deps, c);
    const organizationId = c.get("organizationId");
    const repo = deps.restaurantesRepo(c.get("db"));
    if (!(await usaNumeroDeCuenta(repo, organizationId))) throw Errors.conflict(MENSAJE_NUMERO_POR_SUCURSAL);
    return conectar(c, {
      organizationId,
      branchId: null,
      anterior: async () => (await repo.getWhatsappChannelConfig(organizationId)).phoneNumberId,
      guardar: (numero) => repo.upsertWhatsappChannelConfig(organizationId, numero),
    });
  });

  app.get(pathPlantillas, async (c) => {
    assertVerticalRole(c, STAFF_INVITE_ROLES);
    return c.json(await avancePlantillas(deps, c.get("organizationId")));
  });

  return app;
}
