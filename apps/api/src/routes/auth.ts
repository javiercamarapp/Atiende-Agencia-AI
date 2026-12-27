// Rutas núcleo de login — NO son de domain-restaurantes (ver diseño Fase 1 §5): el
// JWT propio (@atiende/core-auth) es el mismo mecanismo para TODAS las verticales, así
// que estas rutas viven en apps/api, y restaurantes es simplemente su primer
// consumidor real. Login por email+password contra `core.staff_user` (hash scrypt), JWT HS256 con exp
// corta + refresh.
//
// El Supabase de producción de restaurantes ya fue borrado (sin usuarios reales que
// migrar) — no hace falta preservar magic-link ni OAuth de Google del origen
// (AdminLogin.tsx); se adopta directamente el login email+password.
import { Hono } from "hono";
import type { Context } from "hono";
import { avisarAceptacionInvitacionSuperadmin } from "./superadmin-organizaciones-equipo.ts";
import { authMiddleware, generateInviteToken, hashInviteToken, signAccessToken, signRefreshToken, verifyAccessToken, verifyRefreshToken } from "@atiende/core-auth";
import type { CoreAuthHonoEnv, RefreshTokenClaims } from "@atiende/core-auth";
import type { Vertical } from "@atiende/core-tenancy";
import type { InvitacionPendiente, MembershipRow, StaffUserRow } from "@atiende/db";
import { hashPassword, verifyPassword, StaffInviteCuentaError, StaffInviteInvalidError, StaffInviteYaMiembroError, StaffSecurityUnavailableError } from "@atiende/db";
import { getAccountLoginLockout, getDefaultLoginLockout, rateLimit } from "@atiende/core-ratelimit";
import { corteDeSesiones, refreshVigente, tokenAnteriorAlCorte } from "../corte-sesiones.ts";
import { Errors } from "../errors.ts";
import { readJsonCapped, requestActor } from "../http-security.ts";
import { logEvent } from "../logger.ts";
import { checkSecondFactor, leerSegundoFactor, orUnavailable, requireSecurityRepo, throwForSecondFactor } from "../second-factor.ts";
import type { AppDeps } from "../deps.ts";
import { logosDe, sucursalesPorOrganizacion } from "../sucursales-de-organizacion.ts";
import { enmascararCorreoInvitado, sucursalesDeInvitacion } from "./verticals/restaurantes/admin-staff.ts";

// Hallazgo de auditoría (rubro 2, autenticación y sesión, severidad ALTA: "sin
// rate-limit en /auth/login, /auth/refresh, accept-invite -- un token robado o fuerza
// bruta no encuentran ninguna fricción"). `@atiende/core-ratelimit` ya existía en el
// monorepo con las categorías `auth:login`/`auth:token-issue` YA catalogadas en
// `packages/core-ratelimit/src/endpoint-policy.ts` anticipando exactamente este
// hallazgo -- nunca se había conectado a ninguna ruta real hasta esta pasada (se
// agrega además `auth:accept-invite`, que no existía). Límites deliberadamente
// generosos para un usuario legítimo (nadie inicia sesión/refresca/canjea una
// invitación 10-30 veces en 5 minutos de uso normal) y ajustados para fuerza bruta
// (10 intentos/5min es un candado real contra probar contraseñas, no un techo que un
// atacante alcanza sin darse cuenta). La llave combina IP + el identificador que cada
// endpoint ya tiene disponible ANTES de tocar la base de datos (email/token) --
// `requestActor` (ver `http-security.ts`) para que el límite sea por IP+identidad, no
// solo por IP (un NAT compartido no debe bloquear a todo el edificio) ni solo por
// identidad (un atacante no debe poder rotar de IP para evadirlo sin límite --
// ambos ejes cuentan).
const LOGIN_RATE_LIMIT = { max: 10, windowMs: 5 * 60_000 } as const;
/** Por IP, con cualquier correo: holgado para un local entero que entra desde el mismo wifi. */
const LOGIN_IP_RATE_LIMIT = { max: 100, windowMs: 5 * 60_000 } as const;
const REFRESH_RATE_LIMIT = { max: 30, windowMs: 5 * 60_000 } as const;
const ACCEPT_INVITE_RATE_LIMIT = { max: 10, windowMs: 5 * 60_000 } as const;
/** Tope por IP sola: el token lo pone quien llama, así que una llave que lo incluye no acota el total de intentos. Holgado para un equipo entero
 *  aceptando desde el mismo wifi (abrir la pantalla y aceptar son dos llamadas). */
const INVITE_IP_RATE_LIMIT = { max: 60, windowMs: 5 * 60_000 } as const;
// Hallazgo de auditoría (P2, "tokens de sesión completos en query params de URL")
// — ver el comentario de cabecera de `packages/db/migrations/0008_auth_exchange_
// code.sql`. Límite generoso (mismo orden que REFRESH_RATE_LIMIT): un login
// legítimo canjea el código UNA vez al montar `GoogleCallback.tsx`; React
// StrictMode puede montar el efecto dos veces en desarrollo, y una pestaña
// duplicada/doble clic no debe verse como fuerza bruta.
const SECOND_FACTOR_RATE_LIMIT = { max: 20, windowMs: 5 * 60_000 } as const;
const EXCHANGE_CODE_RATE_LIMIT = { max: 30, windowMs: 5 * 60_000 } as const;
// Vida corta a propósito (segundos, no minutos como `MAGIC_LINK_TTL_MS`): el
// código viaja en la URL del redirect y el frontend lo canjea de inmediato al
// montar -- una ventana de 60s es más que suficiente para ese round-trip
// mientras mantiene mínima la superficie de un código interceptado (ej. en un
// log de acceso) antes de que expire por sí solo.
export const EXCHANGE_CODE_TTL_MS = 60_000;

let decoyHash: Promise<string> | undefined;
/** Hash scrypt fijo (calculado una vez por proceso) para igualar el costo del login de un correo inexistente. */
function decoyPasswordHash(): Promise<string> {
  decoyHash ??= hashPassword("atiende-decoy-password-no-account");
  return decoyHash;
}

interface LoginBody {
  readonly email?: unknown;
  readonly password?: unknown;
}

interface SelectOrgBody {
  readonly organizationId?: unknown;
  /** Refresh token de la sesión que cambia de organización; no se gasta. */
  readonly refreshToken?: unknown;
}

interface AcceptInviteBody {
  readonly token?: unknown;
  readonly fullName?: unknown;
  readonly password?: unknown;
}

function leerTokenInvitacion(body: AcceptInviteBody): string {
  if (typeof body.token !== "string" || body.token.length === 0 || body.token.length > 200) throw Errors.validation("token requerido");
  return body.token;
}

function validateCuentaNueva(body: AcceptInviteBody): { fullName: string; password: string } {
  if (typeof body.fullName !== "string" || body.fullName.trim().length === 0 || body.fullName.length > 200) {
    throw Errors.validation("fullName requerido (máx 200 caracteres)");
  }
  if (typeof body.password !== "string" || body.password.length < 8) throw Errors.validation("password: mínimo 8 caracteres");
  return { fullName: body.fullName.trim(), password: body.password };
}

function validateLoginBody(body: LoginBody): { email: string; password: string } {
  if (typeof body.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) {
    throw Errors.validation("email inválido");
  }
  if (typeof body.password !== "string" || body.password.length === 0) {
    throw Errors.validation("password requerido");
  }
  return { email: body.email.trim().toLowerCase(), password: body.password };
}

/**
 * Registra la sesion recien emitida para poder listarla/cerrarla. BEST-EFFORT por regla de
 * compatibilidad con la base sin migrar: si la migracion 0033 no esta aplicada
 * (`StaffSecurityUnavailableError`) o el registro falla por cualquier motivo, el login/refresh
 * SIGUE emitiendo la sesion (la sesion simplemente no aparece en la lista). Seguro dentro del
 * request porque `registerSession` abre SU PROPIA transaccion (ver staff-security-repository.ts),
 * nunca la compartida: un error de Postgres no deja abortada ninguna otra consulta del request.
 */
async function registrarSesionBestEffort(deps: AppDeps, ctx: IssueSessionContext, staffId: string, refreshToken: string): Promise<void> {
  if (!deps.staffSecurityRepo) return;
  try {
    const claims = await verifyRefreshToken(refreshToken, deps.env.jwtSecret);
    await deps.staffSecurityRepo.registerSession({
      staffId,
      jti: claims.jti,
      expiresAt: new Date(claims.exp * 1000).toISOString(),
      userAgent: ctx.c.req.header("user-agent")?.slice(0, 200) ?? null,
      replacesJti: ctx.replacesJti ?? null,
    });
  } catch (err) {
    logEvent(ctx.c, err instanceof StaffSecurityUnavailableError ? "warn" : "error", "sesion_no_registrada", { message: err instanceof Error ? err.message : String(err) });
  }
}

/** Exportada para que `routes/auth-google.ts` emita EXACTAMENTE la misma forma de
 *  sesión tras un login con Google — nunca un mecanismo paralelo/duplicado (aquí no
 *  aplica el mismo riesgo, así que se prefiere una sola fuente de verdad). */
/**
 * Contexto OPCIONAL para registrar la sesion emitida en `core.staff_session` (lista de "Sesiones
 * activas" de Seguridad de la cuenta, migracion 0033). `replacesJti` = el refresh token que esta
 * emision rota (POST /auth/refresh): su fila se reemplaza y la nueva hereda el inicio de sesion.
 */
export interface IssueSessionContext {
  readonly c: Context;
  readonly replacesJti?: string | null;
  /** Corte de sesiones que tenía la cuenta cuando se comprobó su identidad (ver `corte-sesiones.ts`). Sin él se lee el vigente. */
  readonly corte?: number;
  /** Inicio de sesión del que desciende (rotación). Sin él empieza uno nuevo. */
  readonly familia?: string;
}

/**
 * Registra el inicio de sesion en la bitacora de accesos (`restaurantes.registrar_acceso`, 'sesion.login'). Sesion de aplicacion con la propia
 * persona (auth.uid()) y todo dentro de try/catch: la bitacora NUNCA impide entrar. Solo guarda actor, momento y ruta de entrada.
 */
/** Canal de entrada para la bitacora de accesos: catalogo cerrado (la migracion 098 rechaza cualquier otro valor); nunca la ruta ni texto libre. */
function canalDeInicioSesion(path: string): "correo" | "google" | "enlace" | "celular" | "otro" {
  const p = path.toLowerCase();
  if (p.includes("google") || p.includes("exchange")) return "google";
  if (p.includes("magic") || p.includes("verify")) return "enlace";
  if (p.includes("chofer") || p.includes("whatsapp") || p.includes("celular")) return "celular";
  if (p.includes("login") || p.includes("refresh")) return "correo";
  return "otro";
}

async function registrarInicioSesionBestEffort(deps: AppDeps, ctx: IssueSessionContext, staffId: string, organizationId: string): Promise<void> {
  try {
    await deps.engine.withAppSession({ userId: staffId }, async (db) => {
      await deps.restaurantesRepo(db).registrarAcceso({ organizationId, propertyId: null, actorUserId: staffId, action: "sesion.login", entityId: null, llave: canalDeInicioSesion(ctx.c.req.path) });
    });
  } catch (err) {
    console.error("auth: no se pudo registrar el inicio de sesion en la bitacora de accesos (el login sigue).", err instanceof Error ? err.message : "error");
  }
}

/** Disenos por organizacion (migracion 0060) para el payload de sesion. Best-effort A PROPOSITO: es solo presentacion y un fallo
 *  aqui nunca debe tumbar un login; sin dato, cada organizacion lleva `diseno: null` (diseno actual). */
async function disenosBestEffort(deps: AppDeps, memberships: readonly MembershipRow[]): Promise<ReadonlyMap<string, string>> {
  try {
    return await deps.coreRepo.findDisenoPorOrganizacion(memberships.map((m) => m.organizationId));
  } catch (err) {
    console.error("auth: no se pudo leer el diseno por organizacion (se usa el actual).", err instanceof Error ? err.message : "error");
    return new Map();
  }
}

interface MarcaDeSesion {
  readonly logoUrl: string | null;
  readonly sucursales: number;
}

/** Logo y numero de sucursales a las que la persona tiene acceso, por cuenta. Solo con dos o mas cuentas: es lo que usa la pantalla de elegir negocio. */
async function marcasBestEffort(deps: AppDeps, memberships: readonly MembershipRow[]): Promise<ReadonlyMap<string, MarcaDeSesion>> {
  if (memberships.length < 2) return new Map();
  const leidas = await sucursalesPorOrganizacion(deps, memberships.map((m) => m.organizationId));
  return new Map(
    memberships.flatMap((m) => {
      const todas = leidas.get(m.organizationId);
      if (!todas) return [];
      const suyas = m.propertyIds === null ? todas : todas.filter((s) => m.propertyIds!.includes(s.propertyId));
      return [[m.organizationId, { logoUrl: logosDe(suyas)[0] ?? null, sucursales: suyas.length }] as const];
    }),
  );
}

/** Forma publica de cada organizacion en la sesion (login/refresh/accept-invite y GET /auth/me). `logoUrl` y `sucursales` son opcionales. */
export function organizacionesDeSesion(memberships: readonly MembershipRow[], disenos: ReadonlyMap<string, string>, marcas: ReadonlyMap<string, MarcaDeSesion> = new Map()) {
  return memberships.map((m) => ({
    ...marcas.get(m.organizationId),
    id: m.organizationId,
    slug: m.organizationSlug,
    nombre: m.organizationName,
    vertical: m.vertical,
    rol: m.verticalRole,
    diseno: disenos.get(m.organizationId) ?? null,
  }));
}

export async function issueSession(deps: AppDeps, staffId: string, email: string, fullName: string, ctx?: IssueSessionContext) {
  const memberships = await deps.coreRepo.findMembershipsByUserId(staffId);
  const disenos = await disenosBestEffort(deps, memberships);
  const first = memberships[0];
  // Fase 1: un token corresponde a UNA organización activa. Un staff con memberships en varias organizaciones (ej. dueño de 2
  // restaurantes distintos) elige después vía POST /auth/select-org — aquí se emite
  // sesión para la primera por defecto.
  const token = await signAccessToken(
    {
      sub: staffId,
      org_id: first?.organizationId ?? "",
      vertical: (first?.vertical as Vertical) ?? "restaurantes",
      property_ids: first?.propertyIds ? [...first.propertyIds] : null,
      email,
    },
    deps.env.jwtSecret,
    deps.env.accessTokenTtlSeconds,
  );
  const corte = ctx?.corte ?? corteDeSesiones((await deps.coreRepo.findStaffById(staffId)) ?? {});
  const refreshToken = await signRefreshToken(staffId, deps.env.jwtSecret, deps.env.refreshTokenTtlSeconds, { corte, familia: ctx?.familia });
  if (ctx) await registrarSesionBestEffort(deps, ctx, staffId, refreshToken);
  // Auditoria de INICIOS de sesion del personal de restaurantes (migracion 098): solo un login nuevo, no la rotacion de /auth/refresh.
  if (ctx && !ctx.replacesJti && first?.vertical === "restaurantes") await registrarInicioSesionBestEffort(deps, ctx, staffId, first.organizationId);
  return {
    token,
    refreshToken,
    email,
    // Nombre real del staff (`core.staff_user.full_name`, siempre presente -- lo pide
    // el propio formulario de aceptar invitación) -- se agrega aquí para que el
    // saludo real ("Buenos días, {nombre}") de cada Dashboard tenga algo mejor que el
    // correo, sin depender de una llamada aparte.
    fullName,
    organizations: organizacionesDeSesion(memberships, disenos, await marcasBestEffort(deps, memberships)),
  };
}

/**
 * ÚNICA puerta por la que un inicio de sesión (contraseña, enlace por correo, Google, celular, invitación) obtiene tokens. Si la cuenta tiene un segundo
 * factor activo NO entrega sesión: responde 403 `second_factor_required` con un reto de 5 minutos que se canjea en POST /auth/second-factor.
 *
 * - `segundoFactorActivo` viene en la fila que identificó a la persona (0116). `false` o ausente (base sin migrar, donde nadie puede activarlo): todo
 *   igual que siempre, sin ninguna consulta extra. `true`: desde aquí cualquier fallo (reto que no se pudo crear, migración a medias) es un error,
 *   nunca una sesión.
 * - Lo que ya nace de una sesión (refresh, select-org, cambiar contraseña, cerrar las demás) sigue usando `issueSession`: no vuelve a pedir el código.
 */
export async function sesionOReto(deps: AppDeps, c: Context, staff: StaffUserRow): Promise<Response> {
  if (staff.segundoFactorActivo !== true) return c.json(await issueSession(deps, staff.id, staff.email, staff.fullName, { c, corte: corteDeSesiones(staff) }), 200);
  const repo = requireSecurityRepo(deps);
  const { tokenPlain, tokenHash } = generateInviteToken();
  const venceEn = await orUnavailable(() => repo.crearRetoAcceso(staff.id, tokenHash));
  logEvent(c, "info", "inicio_sesion_pide_segundo_factor", { userId: staff.id });
  return c.json({ code: "second_factor_required", message: "Escribe el código de tu app de autenticación para entrar.", reto: tokenPlain, venceEn }, 403);
}

/**
 * Prueba de que quien pide una sesión nueva todavía tiene una viva: su refresh token, sin gastarlo. El token de acceso solo no alcanza, porque sigue siendo
 * válido unos minutos después de cerrar sesión o de cambiar la contraseña.
 */
export async function exigirSesionViva(deps: AppDeps, userId: string, refreshToken: unknown): Promise<{ readonly staff: StaffUserRow; readonly claims: RefreshTokenClaims }> {
  const claims = typeof refreshToken === "string" ? await verifyRefreshToken(refreshToken, deps.env.jwtSecret).catch(() => null) : null;
  const staff = claims?.sub === userId ? await deps.coreRepo.findStaffById(userId) : null;
  if (!claims || !staff || !refreshVigente(claims, staff) || (await deps.coreRepo.isRefreshTokenRevoked(claims.jti)) || (claims.fam !== undefined && (await deps.coreRepo.isRefreshTokenRevoked(claims.fam)))) {
    throw Errors.unauthorized("Tu sesión venció. Inicia sesión de nuevo.");
  }
  return { staff, claims };
}

export function authRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  app.post("/auth/login", async (c) => {
    const raw = (await c.req.json().catch(() => ({}))) as LoginBody;
    const { email, password } = validateLoginBody(raw);

    // Hallazgo de auditoría (rubro 2, severidad ALTA) — ver comentario de cabecera del
    // archivo. Se evalúa DESPUÉS de validar el formato del email (para que la llave
    // sea estable) pero ANTES de tocar `coreRepo`/scrypt (para que una ráfaga ni
    // siquiera pague el costo de esa consulta/hash).
    const loginAllowed = await rateLimit(`auth:login:${requestActor(c.req.raw, email)}`, LOGIN_RATE_LIMIT.max, LOGIN_RATE_LIMIT.windowMs, {
      category: "auth:login",
    });
    if (!loginAllowed) throw Errors.tooManyRequests("Demasiados intentos de inicio de sesión. Intenta de nuevo en unos minutos.");
    // La llave de arriba es IP+correo: estos dos cierran las otras dos direcciones, una IP que prueba muchos correos y muchas IP contra una cuenta.
    if (!(await rateLimit(`auth:login-ip:${requestActor(c.req.raw)}`, LOGIN_IP_RATE_LIMIT.max, LOGIN_IP_RATE_LIMIT.windowMs, { category: "auth:login" }))) {
      throw Errors.tooManyRequests("Demasiados intentos de inicio de sesión. Intenta de nuevo en unos minutos.");
    }
    const porCuenta = getAccountLoginLockout();
    const cuentaBloqueada = await porCuenta.status(email);
    if (cuentaBloqueada.locked) throw Errors.loginConContrasenaPausado(cuentaBloqueada.retryAfterMs);

    // PL-09: bloqueo temporal con backoff por intentos FALLIDOS, llave IP+correo (la misma que el rate
    // limit). Se consulta ANTES de tocar la base o scrypt, y aplica igual a correos inexistentes: el
    // bloqueo depende solo de la llave, nunca de si la cuenta existe. Un intento hecho mientras la llave
    // esta bloqueada no suma fallos (el bloqueo maximo es acotado, ver `LoginLockout`).
    const lockout = getDefaultLoginLockout();
    const lockKey = requestActor(c.req.raw, email);
    const lockState = await lockout.status(lockKey);
    if (lockState.locked) throw Errors.loginLocked(lockState.retryAfterMs);

    const invalidCredentials = () => Errors.unauthorized("Correo o contraseña incorrectos.");
    const staff = await deps.coreRepo.findStaffByEmail(email);
    // Correo inexistente o cuenta sin contraseña: se verifica contra un hash señuelo para que el costo (scrypt) y por tanto el
    // tiempo de respuesta no delaten si la cuenta existe. El señuelo nunca deja entrar.
    const valid = await verifyPassword(password, staff?.passwordHash ?? (await decoyPasswordHash()));
    if (!staff || staff.passwordHash === null || !valid) {
      await lockout.recordFailure(lockKey);
      await porCuenta.recordFailure(email);
      throw invalidCredentials();
    }
    await lockout.recordSuccess(lockKey);
    await porCuenta.recordSuccess(email);

    if (staff.createdVia === "registro_autoservicio" && !staff.emailVerifiedAt) {
      throw Errors.forbidden("Todavía no confirmas tu correo. Revisa tu bandeja o pide que te reenvíen el enlace de verificación.");
    }

    return sesionOReto(deps, c, staff);
  });

  /** Segundo paso del inicio de sesión: reto + código de la app o de recuperación. Sin sesión todavía; el reto es la prueba del primer paso. */
  app.post("/auth/second-factor", async (c) => {
    const body = await readJsonCapped<{ readonly reto?: unknown; readonly code?: unknown; readonly backupCode?: unknown }>(c.req.raw, 2 * 1024);
    if (typeof body.reto !== "string" || body.reto.length < 20 || body.reto.length > 200) throw Errors.validation("reto requerido");
    const factor = leerSegundoFactor(body);
    const permitido = await rateLimit(`auth:second-factor:${requestActor(c.req.raw)}`, SECOND_FACTOR_RATE_LIMIT.max, SECOND_FACTOR_RATE_LIMIT.windowMs, { category: "auth:login" });
    if (!permitido) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");
    const repo = requireSecurityRepo(deps);
    const hash = hashInviteToken(body.reto);

    // 1) El reto dice de qué cuenta es (nunca el cliente) y gasta un intento antes de mirar el código.
    const staffId = await orUnavailable(() => repo.intentarRetoAcceso(hash));
    if (!staffId) throw Errors.retoAccesoVencido();
    // 2) El código se comprueba contra ESA cuenta: mismo bloqueo por intentos y mismos códigos de un solo uso que /auth/2fa/*.
    const resultado = await orUnavailable(() => checkSecondFactor(deps, staffId, factor));
    if (resultado === "not_enrolled") throw Errors.retoAccesoVencido(); // lo quitó mientras tanto: que entre de nuevo, ya sin código
    if (resultado !== "ok") throwForSecondFactor(resultado, resultado === "locked" ? ((await orUnavailable(() => repo.getTotpStatus(staffId))).lockedUntil ?? undefined) : undefined);
    // 3) Un solo uso: de dos peticiones simultáneas solo una llega a la sesión.
    if ((await orUnavailable(() => repo.consumirRetoAcceso(hash))) !== staffId) throw Errors.retoAccesoVencido();
    const staff = await deps.coreRepo.findStaffById(staffId);
    if (!staff) throw Errors.unauthorized();
    return c.json(await issueSession(deps, staff.id, staff.email, staff.fullName, { c }), 200);
  });

  app.post("/auth/refresh", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { refreshToken?: unknown };
    if (typeof body.refreshToken !== "string" || !body.refreshToken) throw Errors.validation("refreshToken requerido");

    // Hallazgo de auditoría (rubro 2, severidad ALTA) — ver comentario de cabecera del
    // archivo. Sin identidad todavía disponible (el body solo trae el JWT, y no vale
    // la pena verificarlo antes de frenar una ráfaga), la llave es solo IP.
    const refreshAllowed = await rateLimit(`auth:refresh:${requestActor(c.req.raw)}`, REFRESH_RATE_LIMIT.max, REFRESH_RATE_LIMIT.windowMs, {
      category: "auth:token-issue",
    });
    if (!refreshAllowed) throw Errors.tooManyRequests("Demasiados intentos de refresco de sesión. Intenta de nuevo en unos minutos.");

    let claims: RefreshTokenClaims;
    try {
      claims = await verifyRefreshToken(body.refreshToken, deps.env.jwtSecret);
    } catch {
      throw Errors.unauthorized("Refresh token inválido o expirado.");
    }

    const staff = await deps.coreRepo.findStaffById(claims.sub);
    if (!staff) throw Errors.unauthorized();

    // Hallazgo de auditoría (rubro 2, severidad ALTA, "no hay forma de invalidar
    // sesiones activas de un usuario") — ver `packages/db/migrations/0006_revoke_all_
    // sessions.sql`. Un refresh token emitido ANTES del corte que fijó POST
    // /auth/revoke-sessions se rechaza aquí, aunque su `jti` individual nunca haya
    // sido revocado uno por uno (no hay forma de enumerarlos todos).
    if (!refreshVigente(claims, staff)) {
      throw Errors.unauthorized("Refresh token inválido o expirado.");
    }

    // BAJA DE EMPLEADO: NO se rechaza por "cero membresias" de forma global (eso dejaria sin sesion a usuarios legitimos que aun no tienen
    // membresia: registro autoservicio, invitado antes de aceptar, flujos de Google/select-org). La baja corta la reemision
    // por el corte `sessionsRevokedAt` de arriba: restaurantes/admin-staff.ts lo fija al quedar la persona sin membresias.
    // El refresh token PRESENTADO se gasta aquí, en un solo paso: cada uno sirve una vez, y uno ya gastado (por una renovación, por /auth/logout o al
    // cerrar esa sesión) no vuelve a emitir nada.
    const uso = await deps.coreRepo.consumirRefreshToken({ jti: claims.jti, userId: claims.sub, expiresAt: new Date(claims.exp * 1000).toISOString(), familia: claims.fam ?? null });
    // Dos pestañas renovando a la vez: la otra ya tiene la sesión nueva. 429 = «ahora no», la web conserva la sesión y usa la que guardó la otra.
    if (uso === "reciente") throw Errors.tooManyRequests("Tu sesión se está renovando en otra pestaña. Intenta de nuevo.");
    if (uso === "repetido") {
      logEvent(c, "warn", "refresh_token_repetido", { userId: claims.sub });
      throw Errors.unauthorized("Refresh token inválido o expirado.");
    }

    // La sesión nueva lleva el corte leído ANTES de gastar el token: si en medio hubo otro corte, nace sin efecto.
    return c.json(await issueSession(deps, staff.id, staff.email, staff.fullName, { c, replacesJti: claims.jti, corte: corteDeSesiones(staff), familia: claims.fam }), 200);
  });

  // Hallazgo de auditoría (P2, "tokens de sesión completos en query params de
  // URL (Google OAuth y magic-link) -- riesgo de filtración vía Referer/
  // historial/logs") -- ver el comentario de cabecera de
  // `packages/db/migrations/0008_auth_exchange_code.sql`. Reemplaza el
  // contrato anterior de `auth-google.ts`/`auth-magic-link.ts` (JWT real +
  // refreshToken directo en la query string del redirect 302) por el patrón
  // "authorization code": ambos callbacks ahora ponen aquí un código opaco de
  // un solo uso y 60s de vida (`EXCHANGE_CODE_TTL_MS`), y ESTE endpoint es el
  // ÚNICO lugar donde el token/refreshToken reales viajan -- siempre en el BODY
  // de una respuesta JSON, nunca en una URL. `GoogleCallback.tsx` (compartido
  // por las 6 verticales y por magic-link) lo llama de inmediato al montar.
  //
  // Sin `authMiddleware` (todavía no hay sesión -- mismo momento que /auth/
  // login): el código en sí es la credencial de un solo uso, exactamente igual
  // que un `refreshToken` en /auth/refresh o un `token` de magic-link en
  // /verify.
  app.post("/auth/exchange-code", async (c) => {
    const raw = (await c.req.json().catch(() => ({}))) as { code?: unknown };
    if (typeof raw.code !== "string" || raw.code.length === 0) throw Errors.validation("code requerido");

    // Mismo criterio que /auth/refresh -- sin identidad todavía disponible antes
    // de consumir el código, la llave es solo IP.
    const exchangeAllowed = await rateLimit(`auth:exchange-code:${requestActor(c.req.raw)}`, EXCHANGE_CODE_RATE_LIMIT.max, EXCHANGE_CODE_RATE_LIMIT.windowMs, {
      category: "auth:token-issue",
    });
    if (!exchangeAllowed) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");

    // Consumo atómico (`core.consume_auth_exchange_code`, ver la migración) --
    // `null` si el código no existe, ya se usó, o venció; nunca se distingue
    // cuál de los tres casos fue (mismo criterio que magic-link/refresh).
    const staff = await deps.coreRepo.consumeAuthExchangeCode(hashInviteToken(raw.code));
    if (!staff || tokenAnteriorAlCorte(raw.code, staff)) throw Errors.unauthorized("Código de intercambio inválido, ya usado, o expirado.");

    return sesionOReto(deps, c, staff);
  });

  // Hallazgo de auditoría (severidad ALTA, "sin logout explícito en el panel"): hasta esta pieza no había NADA del lado del servidor que ese botón
  // pudiera invalidar de verdad, solo se borraba localStorage. Revoca el
  // refresh token presentado (por su `jti`, ver `core.revoked_refresh_token` en
  // `packages/db/migrations/0003_refresh_token_revocation.sql`) — a partir de este
  // punto ESE refresh token concreto ya no puede reemitir sesión vía /auth/refresh
  // (chequeo justo arriba). El access token ya emitido sigue siendo válido hasta su
  // propio `exp` (900s por defecto, `ACCESS_TOKEN_TTL_SECONDS`) — es JWT stateless
  // por diseño (ver core-auth/src/jwt.ts), el mismo trade-off documentado en el header
  // de la migración.
  //
  // Sin `authMiddleware`: mismo criterio que /auth/refresh — el actor se identifica
  // por el refresh token mismo (su `sub`/`jti`), no por un Bearer access token ya
  // verificado (cerrar sesión debe seguir funcionando aunque el access token ya haya
  // expirado, que es exactamente el caso normal: el usuario deja el navegador abierto
  // horas después del login). Idempotente y sin filtrar información: un refreshToken
  // ya inválido/expirado/inexistente responde 200 igual que uno válido — no hay nada
  // que revocar en ese caso, pero un 401 aquí le confirmaría a quien sea que el token
  // que probó ya no sirve, información que un logout no necesita exponer.
  app.post("/auth/logout", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { refreshToken?: unknown };
    if (typeof body.refreshToken !== "string" || !body.refreshToken) throw Errors.validation("refreshToken requerido");

    // Solo el paso de VERIFICAR se trata como "no hay nada que revocar" (idempotente,
    // ver comentario de cabecera) — un fallo real de `revokeRefreshToken` (ej. la
    // base de datos no responde) SÍ debe propagarse como 500: si no se pudo persistir
    // la revocación, el refresh token sigue siendo válido y logout no puede fingir
    // que "tuvo éxito" sin mentir.
    let claims: Awaited<ReturnType<typeof verifyRefreshToken>> | null = null;
    try {
      claims = await verifyRefreshToken(body.refreshToken, deps.env.jwtSecret);
    } catch {
      // Ya inválido/expirado/con otro secreto — nada que revocar, logout de todas
      // formas "tiene éxito" (ver comentario de cabecera de esta ruta).
    }

    if (claims) {
      await deps.coreRepo.revokeRefreshToken({
        jti: claims.jti,
        userId: claims.sub,
        expiresAt: new Date(claims.exp * 1000).toISOString(),
      });
      // También lo que descienda de ese inicio de sesión: quien cierra puede traer un token que ya se renovó en otra pestaña.
      if (claims.fam) {
        await deps.coreRepo.revokeRefreshToken({ jti: claims.fam, userId: claims.sub, expiresAt: new Date((claims.exp + deps.env.refreshTokenTtlSeconds) * 1000).toISOString() });
      }
    }

    return c.json({ ok: true }, 200);
  });

  app.use("/auth/me", authMiddleware(deps.env));
  app.get("/auth/me", async (c) => {
    const userId = c.get("userId");
    // Ejecutados en paralelo -- son tres lecturas independientes de la misma
    // sesión de staff, ninguna depende del resultado de las otras. `staff` se
    // agrega aquí SOLO por `fullName` -- GoogleCallback.tsx (el único caller real
    // de este endpoint) arma su `LoginSession` desde esta respuesta, y sin esto
    // un login por Google se quedaría sin nombre real para el saludo (a
    // diferencia de login/refresh/accept-invite, que ya lo traen de
    // `issueSession`).
    const [memberships, isPlatformSuperadmin, staff] = await Promise.all([
      deps.coreRepo.findMembershipsByUserId(userId),
      deps.coreRepo.isPlatformSuperadmin(userId),
      deps.coreRepo.findStaffById(userId),
    ]);
    return c.json({
      id: userId,
      email: c.get("userEmail"),
      fullName: staff?.fullName ?? "",
      organizations: organizacionesDeSesion(memberships, await disenosBestEffort(deps, memberships), await marcasBestEffort(deps, memberships)),
      // Back office de plataforma (`apps/web/src/superadmin/**`) -- el puente
      // de login compartido (`shell/GoogleCallback.tsx`) redirige aquí en vez
      // del landing normal de una vertical cuando esto es `true`.
      isPlatformSuperadmin,
    });
  });

  // Hallazgo de auditoría (rubro 2, severidad ALTA, "no hay forma de invalidar
  // sesiones activas de un usuario, ej. tras cambio de contraseña o sospecha de
  // compromiso") — ver `packages/db/migrations/0006_revoke_all_sessions.sql`. Cierra
  // TODOS los refresh tokens del staff autenticado que llama (nunca un id recibido
  // del body — self-service, no un endpoint de administrador sobre OTRO usuario, eso
  // queda fuera de esta pasada). El access token ya emitido de la sesión que llama
  // sigue vivo hasta su propio `exp` (mismo trade-off que logout/rotación arriba, JWT
  // stateless por diseño) — el efecto real es que NINGÚN refresh token emitido antes
  // de esta llamada (de esta sesión o de cualquier otra del mismo usuario, en
  // cualquier dispositivo) vuelve a servir en POST /auth/refresh.
  app.use("/auth/revoke-sessions", authMiddleware(deps.env));
  app.post("/auth/revoke-sessions", async (c) => {
    await deps.coreRepo.revokeAllRefreshTokens(c.get("userId"));
    return c.json({ ok: true }, 200);
  });

  app.use("/auth/select-org", authMiddleware(deps.env));
  app.post("/auth/select-org", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as SelectOrgBody;
    if (typeof body.organizationId !== "string" || !body.organizationId) throw Errors.validation("organizationId requerido");

    // El par nuevo es una sesión más de la cuenta y desciende del mismo inicio de sesión: si ese inicio se corta, también esta.
    const userId = c.get("userId");
    const { staff, claims: vigente } = await exigirSesionViva(deps, userId, body.refreshToken);

    const memberships = await deps.coreRepo.findMembershipsByUserId(userId);
    const membership = memberships.find((m) => m.organizationId === body.organizationId);
    if (!membership) throw Errors.forbidden("No perteneces a esa organización.");

    const token = await signAccessToken(
      {
        sub: c.get("userId"),
        org_id: membership.organizationId,
        vertical: membership.vertical as Vertical,
        property_ids: membership.propertyIds ? [...membership.propertyIds] : null,
        email: c.get("userEmail"),
      },
      deps.env.jwtSecret,
      deps.env.accessTokenTtlSeconds,
    );
    const refreshToken = await signRefreshToken(userId, deps.env.jwtSecret, deps.env.refreshTokenTtlSeconds, { corte: corteDeSesiones(staff), familia: vigente.fam });
    await registrarSesionBestEffort(deps, { c }, userId, refreshToken);
    return c.json({ token, refreshToken }, 200);
  });

  // Fase 10 — lado del INVITADO de "alta y gestión de cuentas de staff" (ver diseño
  // completo en packages/db/migrations/0002_staff_invite_schema.sql). Vive AQUÍ, en
  // las rutas núcleo (no bajo /v1/restaurantes/...), por el MISMO motivo que el resto
  // de este archivo (cabecera): aceptar una invitación es login/registro (todavía sin
  // sesión, JWT propio genérico a las 6 verticales), no una acción de negocio de
  // restaurantes. La ruta de CREAR la invitación (Fase 10, solo
  // owner/admin de un vertical ya autenticado) sí es vertical-específica en esta
  // pasada y vive en `routes/verticals/restaurantes/admin-staff.ts` — ver el
  // comentario de cabecera de ese archivo para la decisión de diseño completa
  // (por qué esta mitad es genérica y esa otra, por ahora, no).
  //
  // El token demuestra que la persona recibió el correo de la invitación, nada más. Alcanza para CREAR la cuenta de ese correo; si la cuenta ya
  // existe, además hay que haber entrado con ella (con su segundo factor, si lo tiene): el token nunca abre sesión de una cuenta existente.
  async function limitarInvitacion(c: Context, token: string): Promise<void> {
    const opciones = { category: "auth:accept-invite" } as const;
    const permitido =
      (await rateLimit(`auth:accept-invite-ip:${requestActor(c.req.raw)}`, INVITE_IP_RATE_LIMIT.max, INVITE_IP_RATE_LIMIT.windowMs, opciones)) &&
      (await rateLimit(`auth:accept-invite:${requestActor(c.req.raw, hashInviteToken(token))}`, ACCEPT_INVITE_RATE_LIMIT.max, ACCEPT_INVITE_RATE_LIMIT.windowMs, opciones));
    if (!permitido) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");
  }

  /** Quién llama, si mandó sesión; `null` sin encabezado. Una sesión inválida o vencida es 401 (la web la renueva y reintenta), nunca "sin sesión". */
  async function sesionOpcional(c: Context): Promise<{ readonly sub: string; readonly iat: number } | null> {
    const header = c.req.header("authorization");
    if (header === undefined) return null;
    if (!header.startsWith("Bearer ")) throw Errors.unauthorized();
    try {
      const { sub, iat = 0 } = await verifyAccessToken(header.slice("Bearer ".length).trim(), deps.env.jwtSecret);
      return { sub, iat };
    } catch {
      throw Errors.unauthorized("Tu sesión venció. Inicia sesión de nuevo.");
    }
  }

  /** Para que la pantalla de aceptar pida lo correcto: crear la cuenta o entrar con la que ya existe. Solo responde a quien trae un token vigente. */
  app.post("/auth/accept-invite/consultar", async (c) => {
    const token = leerTokenInvitacion(await readJsonCapped<AcceptInviteBody>(c.req.raw, 1024));
    await limitarInvitacion(c, token);
    const invitacion = await deps.coreRepo.consultarInvitacionPendiente(hashInviteToken(token));
    if (!invitacion) throw Errors.staffInviteTokenInvalido();
    const { organizationId, propertyIds } = invitacion;
    // `null` = todas las sucursales; lista vacía = no se pudo leer (la pantalla lo omite).
    const sucursales = propertyIds === undefined ? [] : propertyIds === null ? null : await deps.engine.withAppSession({ userId: null }, (db) => sucursalesDeInvitacion(deps.restaurantesRepo(db), organizationId, propertyIds)).catch(() => []);
    return c.json({ cuenta: invitacion.cuentaId === null ? "nueva" : "existente", correo: enmascararCorreoInvitado(invitacion.email), organizacion: invitacion.organizationName, rol: invitacion.verticalRole, sucursales }, 200);
  });

  app.post("/auth/accept-invite", async (c) => {
    const raw = await readJsonCapped<AcceptInviteBody>(c.req.raw, 4 * 1024);
    const token = leerTokenInvitacion(raw);
    await limitarInvitacion(c, token);
    const tokenHash = hashInviteToken(token);
    const llamador = await sesionOpcional(c);

    // Antes de cualquier hash: un token que no existe no cuesta un scrypt.
    const invitacion: InvitacionPendiente | null = await deps.coreRepo.consultarInvitacionPendiente(tokenHash);
    if (!invitacion) throw Errors.staffInviteTokenInvalido();

    const { cuentaId } = invitacion;
    if (cuentaId !== null) {
      if (llamador === null) throw Errors.staffInviteRequiereSesion();
      if (llamador.sub !== cuentaId) throw Errors.staffInviteOtraCuenta(enmascararCorreoInvitado(invitacion.email));
      if (invitacion.yaMiembro) throw Errors.staffInviteYaMiembro();
      // Al aceptar se entrega una sesión nueva: no puede nacer de un token de acceso anterior al último corte de sesiones de la cuenta.
      const cuenta = await deps.coreRepo.findStaffById(cuentaId);
      if (!cuenta || !refreshVigente({ iat: llamador.iat }, cuenta)) throw Errors.unauthorized("Tu sesión venció. Inicia sesión de nuevo.");
    }
    // Con cuenta existente, nombre y contraseña no se usan (la persona conserva los suyos): la función SQL solo exige que no vengan vacíos.
    const { fullName, password } = cuentaId === null ? validateCuentaNueva(raw) : { fullName: "cuenta existente", password: null };
    const passwordHash = password === null ? "sin-uso" : await hashPassword(password);

    let staffId: string;
    try {
      ({ staffId } = await deps.coreRepo.acceptStaffInvite({ tokenHash, fullName, passwordHash, cuentaId }));
    } catch (err) {
      if (err instanceof StaffInviteInvalidError) throw Errors.staffInviteTokenInvalido();
      if (err instanceof StaffInviteCuentaError) throw Errors.staffInviteRequiereSesion();
      if (err instanceof StaffInviteYaMiembroError) throw Errors.staffInviteYaMiembro();
      throw err;
    }

    // Aviso in-app al superadmin si la invitación la creó un superadmin (best-effort, sesión propia; nunca rompe el alta).
    await avisarAceptacionInvitacionSuperadmin(deps, tokenHash);

    const staff = await deps.coreRepo.findStaffById(staffId);
    if (!staff) throw Errors.unauthorized();
    // Cuenta existente: ya venía con sesión propia; se le entrega una al día con la organización nueva (mismo criterio que select-org).
    if (cuentaId !== null) return c.json(await issueSession(deps, staff.id, staff.email, staff.fullName, { c }), 200);
    return sesionOReto(deps, c, staff);
  });

  return app;
}
