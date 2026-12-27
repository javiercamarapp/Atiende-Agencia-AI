// Gestion de la cuenta de staff (L-02, paridad de auth): cambio de contrasena, "olvide mi
// contrasena" (solicitar + confirmar) y verificacion de correo (enviar + confirmar). Mismas
// rutas para las 6 verticales (el JWT propio es el unico mecanismo de sesion).
//
// Principios:
//  - Anti-enumeracion: solicitar un reset responde SIEMPRE el mismo 200, exista o no el
//    correo, este configurado o no Resend, o este o no aplicada la migracion (mismo criterio
//    que `auth-magic-link.ts`).
//  - Tokens de un solo uso, solo se persiste su hash (`core.password_reset_token`,
//    `core.email_verification_token`); el correo lleva el token en el ENLACE del frontend
//    (`/<vertical>/restablecer-contrasena?token=`), y el canje es un POST (un escaner de correo
//    que abre el enlace con GET no lo consume).
//  - Cambiar o restablecer la contrasena corta TODAS las sesiones previas
//    (`sessions_revoked_at`, ver la migracion); el cambio autenticado devuelve una sesion
//    nueva para que el dispositivo actual siga dentro.
//  - Un reset NO desactiva el segundo factor (quien roba el correo no se salta el 2FA).
import { Hono, type Context } from "hono";
import { authMiddleware, generateInviteToken, hashInviteToken } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { correoRestablecerContrasena, correoVerificacion } from "@atiende/core-email";
import { hashPassword, StaffSecurityUnavailableError, verifyPassword } from "@atiende/db";
import type { StaffSecurityRepository } from "@atiende/db";
import { rateLimit } from "@atiende/core-ratelimit";
import { avisarCambioDeCuenta } from "../correo-cuenta.ts";
import { cuentaDelToken, generarTokenDeCuenta, tokenAnteriorAlCorte } from "../corte-sesiones.ts";
import { Errors } from "../errors.ts";
import { readJsonCapped, requestActor } from "../http-security.ts";
import { logEvent } from "../logger.ts";
import { destinatarioConCupo, limitarCorreosPorIp } from "../topes-correo-acceso.ts";
import { trasResponder } from "../tras-responder.ts";
import { issueSession } from "./auth.ts";
import type { AppDeps } from "../deps.ts";

const RESET_TTL_MS = 60 * 60_000;
const SOLICITAR_RATE_LIMIT = { max: 5, windowMs: 5 * 60_000 } as const;
const CANJE_RATE_LIMIT = { max: 10, windowMs: 5 * 60_000 } as const;
const CANJE_IP_RATE_LIMIT = { max: 30, windowMs: 5 * 60_000 } as const;
const REENVIO_PUBLICO_RATE_LIMIT = { porIp: 10, porCorreo: 3, windowMs: 15 * 60_000 } as const;
const VERTICALS = ["restaurantes"] as const;
export type Vertical = (typeof VERTICALS)[number];
const NOMBRE_VERTICAL: Record<Vertical, string> = {
  restaurantes: "atiende restaurantes",
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Estas rutas NO son del segundo factor: con la migracion pendiente responden un 503 neutral (no el
// mensaje de "verificacion en dos pasos" de `second-factor.ts`, que confundiria al usuario).
function noDisponible() {
  return Errors.serviceUnavailable("Esta función todavía no está disponible en este ambiente (migración pendiente).");
}
function securityRepo(deps: AppDeps): StaffSecurityRepository {
  if (!deps.staffSecurityRepo) throw noDisponible();
  return deps.staffSecurityRepo;
}
async function orNoDisponible<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StaffSecurityUnavailableError) throw noDisponible();
    throw err;
  }
}

const enlaceDeReestablecerInvalido = () => Errors.validation("El enlace es inválido, ya se usó o expiró. Pide uno nuevo desde «Olvidé mi contraseña».");

function parseVertical(v: unknown): Vertical {
  if (typeof v !== "string" || !(VERTICALS as readonly string[]).includes(v)) throw Errors.validation("vertical inválida o ausente.");
  return v as Vertical;
}

function parseNewPassword(v: unknown, field: string): string {
  if (typeof v !== "string" || v.length < 8) throw Errors.validation(`${field}: mínimo 8 caracteres.`);
  if (v.length > 200) throw Errors.validation(`${field}: máximo 200 caracteres.`);
  return v;
}

/** Resend por fetch directo (sin SDK, mismo criterio que magic-link). Nunca lanza; `true` solo si Resend acepto el envio. */
async function enviarCorreo(
  deps: AppDeps,
  c: Context<CoreAuthHonoEnv>,
  evento: string,
  msg: { to: string; subject: string; html: string; text: string },
): Promise<boolean> {
  if (!deps.env.resend.apiKey) {
    logEvent(c, "warn", `${evento}_resend_no_configurado`);
    return false;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${deps.env.resend.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: deps.env.resend.from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }),
    });
    if (!res.ok) {
      logEvent(c, "error", `${evento}_resend_fallo`, { status: res.status, body: (await res.text().catch(() => "")).slice(0, 300) });
      return false;
    }
    return true;
  } catch (err) {
    logEvent(c, "error", `${evento}_resend_error_red`, { message: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

function enlace(deps: AppDeps, vertical: Vertical, ruta: string, token: string): string {
  const url = new URL(`/${vertical}/${ruta}`, deps.env.appBaseUrl);
  url.searchParams.set("token", token);
  return url.toString();
}

/**
 * Correo de verificacion de la cuenta (enlace `/<vertical>/verificar-correo?token=`, canje en POST /auth/email-verification/confirmar).
 * Compartido por el reenvio autenticado, el reenvio publico y el registro autoservicio.
 */
export function correoVerificacionCuenta(deps: AppDeps, vertical: Vertical, email: string, tokenPlain: string): { to: string; subject: string; html: string; text: string } {
  const url = enlace(deps, vertical, "verificar-correo", tokenPlain);
  const correo = correoVerificacion({ nombre: NOMBRE_VERTICAL[vertical], para: email, url, vigenciaMs: VERIFICACION_CORREO_TTL_MS });
  return { to: email, subject: correo.asunto, html: correo.html, text: correo.texto };
}

/** Vigencia del enlace de verificacion de correo. */
export const VERIFICACION_CORREO_TTL_MS = 24 * 60 * 60_000;

export function authAccountRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  /** Cambio de contrasena autenticado: exige la actual; corta las demas sesiones y devuelve una nueva. */
  app.use("/auth/change-password", authMiddleware(deps.env));
  app.post("/auth/change-password", async (c) => {
    const repo = securityRepo(deps);
    const body = await readJsonCapped<{ currentPassword?: unknown; newPassword?: unknown }>(c.req.raw, 4 * 1024);
    if (typeof body.currentPassword !== "string" || body.currentPassword.length === 0) throw Errors.validation("currentPassword requerido.");
    const newPassword = parseNewPassword(body.newPassword, "newPassword");
    if (newPassword === body.currentPassword) throw Errors.validation("La contraseña nueva debe ser distinta de la actual.");

    const userId = c.get("userId");
    const allowed = await rateLimit(`auth:change-password:${requestActor(c.req.raw, userId)}`, CANJE_RATE_LIMIT.max, CANJE_RATE_LIMIT.windowMs, { category: "auth:login" });
    if (!allowed) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");

    const staff = await deps.coreRepo.findStaffById(userId);
    if (!staff || !(await verifyPassword(body.currentPassword, staff.passwordHash))) throw Errors.currentPasswordInvalid();
    const newHash = await hashPassword(newPassword);
    await orNoDisponible(() => repo.changePassword(userId, newHash));
    await avisarCambioDeCuenta(deps, c, { cambio: "contrasena", userId });
    return c.json(await issueSession(deps, staff.id, staff.email, staff.fullName, { c }), 200);
  });

  /** "Olvide mi contrasena": SIEMPRE el mismo 200 generico (anti-enumeracion). */
  app.post("/auth/password-reset/solicitar", async (c) => {
    const body = await readJsonCapped<{ email?: unknown; vertical?: unknown }>(c.req.raw, 2 * 1024);
    if (typeof body.email !== "string" || !EMAIL_RE.test(body.email.trim())) throw Errors.validation("email inválido");
    const email = body.email.trim().toLowerCase();
    const vertical = parseVertical(body.vertical);
    const allowed = await rateLimit(`auth:password-reset:${requestActor(c.req.raw, email)}`, SOLICITAR_RATE_LIMIT.max, SOLICITAR_RATE_LIMIT.windowMs, { category: "auth:password-reset" });
    if (!allowed) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");

    await limitarCorreosPorIp(c);

    // Buscar la cuenta, escribir el enlace y mandar el correo ocurre fuera de la respuesta: su duración diría si la cuenta existe.
    await trasResponder(async () => {
      const staff = await deps.coreRepo.findStaffByEmail(email);
      if (!staff || !deps.staffSecurityRepo) return;
      // Tope por destinatario ANTES de crear el enlace: uno nuevo deja sin efecto al anterior, que es el que la persona tiene en su correo.
      if (!(await destinatarioConCupo("restablecer", email))) return logEvent(c, "warn", "password_reset_tope_destinatario");
      try {
        const { tokenPlain, tokenHash } = generarTokenDeCuenta(staff);
        await deps.staffSecurityRepo.createPasswordResetToken({ staffId: staff.id, tokenHash, expiresAt: new Date(Date.now() + RESET_TTL_MS).toISOString() });
        const url = enlace(deps, vertical, "restablecer-contrasena", tokenPlain);
        const correo = correoRestablecerContrasena({
          nombre: NOMBRE_VERTICAL[vertical],
          para: staff.email,
          url,
          vigenciaMs: RESET_TTL_MS,
          solicitud: { fecha: new Date(), userAgent: c.req.header("user-agent") },
        });
        await enviarCorreo(deps, c, "password_reset", { to: staff.email, subject: correo.asunto, html: correo.html, text: correo.texto });
      } catch (err) {
        // Migración pendiente o fallo transitorio: igual el 200 genérico (nunca se revela cuál fue).
        logEvent(c, err instanceof StaffSecurityUnavailableError ? "warn" : "error", "password_reset_no_emitido", { message: err instanceof Error ? err.message : String(err) });
      }
    }, deps.enSegundoPlano);
    return c.json({ ok: true }, 200);
  });

  /** Canje del enlace: fija la contrasena nueva, corta todas las sesiones. No inicia sesion. */
  app.post("/auth/password-reset/confirmar", async (c) => {
    const repo = securityRepo(deps);
    const body = await readJsonCapped<{ token?: unknown; newPassword?: unknown }>(c.req.raw, 4 * 1024);
    if (typeof body.token !== "string" || body.token.length === 0 || body.token.length > 200) throw Errors.validation("token requerido");
    const newPassword = parseNewPassword(body.newPassword, "newPassword");
    // Primero por IP sola: el token lo pone quien llama y cada canje cuesta un scrypt.
    const allowed =
      (await rateLimit(`auth:password-reset-confirm-ip:${requestActor(c.req.raw)}`, CANJE_IP_RATE_LIMIT.max, CANJE_IP_RATE_LIMIT.windowMs, { category: "auth:token-issue" })) &&
      (await rateLimit(`auth:password-reset-confirm:${requestActor(c.req.raw, body.token)}`, CANJE_RATE_LIMIT.max, CANJE_RATE_LIMIT.windowMs, { category: "auth:token-issue" }));
    if (!allowed) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");

    // Un enlace pedido antes de cambiar la contraseña (o de cerrar todas las sesiones) ya no vale: pisaría la contraseña nueva.
    const cuentaId = cuentaDelToken(body.token);
    if (cuentaId !== null) {
      const cuenta = await deps.coreRepo.findStaffById(cuentaId);
      if (!cuenta || tokenAnteriorAlCorte(body.token, cuenta)) throw enlaceDeReestablecerInvalido();
    }
    const passwordHash = await hashPassword(newPassword);
    const staffId = await orNoDisponible(() => repo.consumePasswordResetToken(hashInviteToken(body.token as string), passwordHash));
    if (!staffId) throw enlaceDeReestablecerInvalido();
    await avisarCambioDeCuenta(deps, c, { cambio: "contrasena", userId: staffId });
    return c.json({ ok: true }, 200);
  });

  /** Reenvia el correo de verificacion al propio usuario autenticado. */
  app.use("/auth/email-verification/enviar", authMiddleware(deps.env));
  app.post("/auth/email-verification/enviar", async (c) => {
    const repo = securityRepo(deps);
    const body = await readJsonCapped<{ vertical?: unknown }>(c.req.raw, 1024);
    const vertical = parseVertical(body.vertical ?? c.get("vertical"));
    const userId = c.get("userId");
    const allowed = await rateLimit(`auth:email-verification:${requestActor(c.req.raw, userId)}`, SOLICITAR_RATE_LIMIT.max, SOLICITAR_RATE_LIMIT.windowMs, { category: "auth:password-reset" });
    if (!allowed) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");
    const staff = await deps.coreRepo.findStaffById(userId);
    if (!staff) throw Errors.unauthorized();
    if (staff.emailVerifiedAt) return c.json({ ok: true, alreadyVerified: true }, 200);

    const { tokenPlain, tokenHash } = generateInviteToken();
    await orNoDisponible(() => repo.createEmailVerificationToken({ staffId: staff.id, tokenHash, expiresAt: new Date(Date.now() + VERIFICACION_CORREO_TTL_MS).toISOString() }));
    const enviado = await enviarCorreo(deps, c, "email_verification", correoVerificacionCuenta(deps, vertical, staff.email, tokenPlain));
    // `sent` es honesto: sin Resend configurado (o si Resend lo rechaza) el token quedo creado pero NO
    // llego ningun correo; la UI no debe decir "enviado". (A diferencia de "olvide mi contrasena", este
    // endpoint es autenticado: no hay enumeracion que proteger.)
    return c.json({ ok: true, alreadyVerified: false, sent: enviado }, 200);
  });

  /**
   * Reenvio PUBLICO (sin sesion) del correo de verificacion -- onboarding P0: una cuenta recien registrada no puede iniciar sesion
   * con contrasena hasta verificar su correo, asi que el reenvio autenticado de arriba le era inalcanzable. Anti-enumeracion: responde
   * SIEMPRE el mismo 200 generico (exista o no el correo, este o no verificado, haya o no Resend o migracion). Tope por IP y por correo.
   */
  app.post("/auth/email-verification/reenviar", async (c) => {
    const body = await readJsonCapped<{ email?: unknown; vertical?: unknown }>(c.req.raw, 2 * 1024);
    if (typeof body.email !== "string" || !EMAIL_RE.test(body.email.trim()) || body.email.length > 254) throw Errors.validation("email inválido");
    const email = body.email.trim().toLowerCase();
    const vertical = parseVertical(body.vertical);
    const porIp = await rateLimit(`auth:email-verification-publico:${requestActor(c.req.raw, "ip")}`, REENVIO_PUBLICO_RATE_LIMIT.porIp, REENVIO_PUBLICO_RATE_LIMIT.windowMs, { category: "auth:password-reset" });
    const porCorreo = porIp && (await rateLimit(`auth:email-verification-publico-correo:${email}`, REENVIO_PUBLICO_RATE_LIMIT.porCorreo, REENVIO_PUBLICO_RATE_LIMIT.windowMs, { category: "auth:password-reset" }));
    if (!porIp || !porCorreo) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");

    await trasResponder(async () => {
      const staff = await deps.coreRepo.findStaffByEmail(email);
      if (!staff || staff.emailVerifiedAt || !deps.staffSecurityRepo) return;
      try {
        const { tokenPlain, tokenHash } = generateInviteToken();
        await deps.staffSecurityRepo.createEmailVerificationToken({ staffId: staff.id, tokenHash, expiresAt: new Date(Date.now() + VERIFICACION_CORREO_TTL_MS).toISOString() });
        await enviarCorreo(deps, c, "email_verification_publico", correoVerificacionCuenta(deps, vertical, staff.email, tokenPlain));
      } catch (err) {
        logEvent(c, err instanceof StaffSecurityUnavailableError ? "warn" : "error", "email_verification_publico_no_emitido", { message: err instanceof Error ? err.message : String(err) });
      }
    }, deps.enSegundoPlano);
    return c.json({ ok: true }, 200);
  });

  /** Canje del enlace de verificacion (POST, para que un escaner de correo no lo consuma). */
  app.post("/auth/email-verification/confirmar", async (c) => {
    const repo = securityRepo(deps);
    const body = await readJsonCapped<{ token?: unknown }>(c.req.raw, 1024);
    if (typeof body.token !== "string" || body.token.length === 0 || body.token.length > 200) throw Errors.validation("token requerido");
    const allowed = await rateLimit(`auth:email-verification-confirm:${requestActor(c.req.raw, body.token)}`, CANJE_RATE_LIMIT.max, CANJE_RATE_LIMIT.windowMs, { category: "auth:token-issue" });
    if (!allowed) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");
    const staffId = await orNoDisponible(() => repo.consumeEmailVerificationToken(hashInviteToken(body.token as string)));
    if (!staffId) throw Errors.validation("El enlace es inválido, ya se usó o expiró. Pide uno nuevo desde Seguridad de tu cuenta.");
    return c.json({ ok: true }, 200);
  });

  return app;
}
