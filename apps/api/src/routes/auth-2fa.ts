// Segundo factor TOTP del staff (L-01): alta, confirmacion, estado, regenerar codigos de
// respaldo y desactivacion (el JWT propio es el unico mecanismo de sesion), igual que `routes/auth.ts`.
//
// Todas autenticadas (`authMiddleware`) y SIN `dbSession`: cada metodo de
// `StaffSecurityRepository` abre su propia transaccion (ver `second-factor.ts`).
//
// Respuestas de error: 422 (codigo incorrecto), 429 (bloqueo), 503
// (migracion pendiente) -- nunca 401, que el cliente interpreta como sesion vencida.
import { Hono } from "hono";
import {
  authMiddleware,
  buildOtpAuthUrl,
  encryptStaffTotpSecret,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  decryptStaffTotpSecret,
  verifyStaffTotp,
} from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { StaffSecurityUnavailableError, TotpAlreadyEnrolledError, TotpNoPendingEnrollmentError, TotpNotEnrolledError, verifyPassword } from "@atiende/db";
import { rateLimit } from "@atiende/core-ratelimit";
import { avisarCambioDeCuenta } from "../correo-cuenta.ts";
import { Errors } from "../errors.ts";
import { readJsonCapped, requestActor } from "../http-security.ts";
import { exigirContrasenaActual } from "../reautenticacion.ts";
import { checkSecondFactor, leerSegundoFactor, orUnavailable, requireSecurityRepo, throwForSecondFactor } from "../second-factor.ts";
import type { AppDeps } from "../deps.ts";

const ISSUER = "Atiende";
const TWO_FACTOR_RATE_LIMIT = { max: 12, windowMs: 5 * 60_000 } as const;

interface CodeBody {
  readonly code?: unknown;
  readonly backupCode?: unknown;
  readonly password?: unknown;
  readonly scope?: unknown;
}

export function auth2faRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();
  app.use("/auth/2fa/*", authMiddleware(deps.env));

  async function throttle(c: { req: { raw: Request }; get: (k: "userId") => string }): Promise<void> {
    const ok = await rateLimit(`auth:2fa:${requestActor(c.req.raw, c.get("userId"))}`, TWO_FACTOR_RATE_LIMIT.max, TWO_FACTOR_RATE_LIMIT.windowMs, { category: "auth:login" });
    if (!ok) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");
  }

  /** El inicio de sesion solo puede pedir el codigo con la 0116 (la fila de la cuenta trae `segundoFactorActivo`). Sin ella no se ofrece activarlo:
   *  un factor que no protege la entrada seria una promesa falsa. */
  const protegeLaEntrada = async (userId: string) => (await deps.coreRepo.findStaffById(userId))?.segundoFactorActivo !== undefined;

  /** Estado. `available: false` = la base todavia no tiene la migracion (la UI lo dice honestamente). */
  app.get("/auth/2fa/status", async (c) => {
    if (!deps.staffSecurityRepo) return c.json({ available: false, enabled: false, pending: false, lockedUntil: null, backupCodesRemaining: 0 });
    try {
      const status = await deps.staffSecurityRepo.getTotpStatus(c.get("userId"));
      return c.json({ available: await protegeLaEntrada(c.get("userId")), enabled: status.enrolled, pending: status.pending, lockedUntil: status.lockedUntil, backupCodesRemaining: status.backupCodesRemaining });
    } catch (err) {
      if (err instanceof StaffSecurityUnavailableError) return c.json({ available: false, enabled: false, pending: false, lockedUntil: null, backupCodesRemaining: 0 });
      throw err;
    }
  });

  /** Inicia el alta: devuelve el secreto UNA vez (para el QR o la clave manual). No activa nada. */
  app.post("/auth/2fa/setup", async (c) => {
    const repo = requireSecurityRepo(deps);
    await throttle(c);
    if (!(await protegeLaEntrada(c.get("userId")))) throw Errors.twoFactorUnavailable();
    // Quien activa el factor decide quién puede volver a entrar: una sesión abierta no basta.
    await exigirContrasenaActual(deps, c, (await readJsonCapped<CodeBody>(c.req.raw, 2 * 1024)).password);
    const secret = generateTotpSecret();
    try {
      await orUnavailable(() => repo.beginTotpEnrollment(c.get("userId"), encryptStaffTotpSecret(secret, deps.env.jwtSecret)));
    } catch (err) {
      if (err instanceof TotpAlreadyEnrolledError) throw Errors.conflict("Ya tienes la verificación en dos pasos activa. Desactívala primero para reconfigurarla.");
      throw err;
    }
    return c.json({ secret, otpauthUrl: buildOtpAuthUrl({ issuer: ISSUER, accountEmail: c.get("userEmail"), secretBase32: secret }) }, 201);
  });

  /** Confirma el alta con el primer codigo; devuelve los codigos de respaldo UNA vez. */
  app.post("/auth/2fa/confirm", async (c) => {
    const repo = requireSecurityRepo(deps);
    const body = await readJsonCapped<CodeBody>(c.req.raw, 2 * 1024);
    if (typeof body.code !== "string" || !/^\d{6}$/u.test(body.code.trim())) throw Errors.validation("Escribe el código de 6 dígitos de tu app de autenticación.");
    await throttle(c);
    const userId = c.get("userId");
    const row = await orUnavailable(() => repo.getTotpSecret(userId));
    if (!row || row.confirmed) throw Errors.conflict("No hay un alta pendiente. Inicia la configuración de nuevo.");
    if (row.lockedUntil) throw Errors.secondFactorLocked(row.lockedUntil);

    let step: number | null = null;
    try {
      step = verifyStaffTotp(decryptStaffTotpSecret(row.secretCiphertext, deps.env.jwtSecret), body.code.trim(), Date.now());
    } catch {
      step = null;
    }
    if (step === null) {
      const locked = await orUnavailable(() => repo.registerTotpFailure(userId));
      if (locked) throw Errors.secondFactorLocked(locked);
      throw Errors.secondFactorInvalid();
    }
    const backupCodes = generateBackupCodes();
    try {
      await orUnavailable(() => repo.confirmTotpEnrollment(userId, step as number, backupCodes.map((code) => hashBackupCode(code))));
    } catch (err) {
      if (err instanceof TotpNoPendingEnrollmentError) throw Errors.conflict("No hay un alta pendiente. Inicia la configuración de nuevo.");
      throw err;
    }
    await avisarCambioDeCuenta(deps, c, { cambio: "dos_pasos_activada", userId });
    return c.json({ enabled: true, backupCodes }, 200);
  });

  /** Regenera los codigos de respaldo (los anteriores dejan de servir). Exige un segundo factor vigente. */
  app.post("/auth/2fa/backup-codes", async (c) => {
    const repo = requireSecurityRepo(deps);
    const body = await readJsonCapped<CodeBody>(c.req.raw, 2 * 1024);
    const input = leerSegundoFactor(body);
    await throttle(c);
    const userId = c.get("userId");
    const result = await orUnavailable(() => checkSecondFactor(deps, userId, input));
    if (result !== "ok") {
      const status = result === "locked" ? await orUnavailable(() => repo.getTotpStatus(userId)) : null;
      throwForSecondFactor(result, status?.lockedUntil ?? undefined);
    }
    const backupCodes = generateBackupCodes();
    try {
      await orUnavailable(() => repo.replaceBackupCodes(userId, backupCodes.map((code) => hashBackupCode(code))));
    } catch (err) {
      if (err instanceof TotpNotEnrolledError) throw Errors.stepUpEnrollmentRequired();
      throw err;
    }
    return c.json({ backupCodes }, 200);
  });

  /** Desactiva el 2FA: exige la contrasena actual Y un segundo factor vigente. */
  app.post("/auth/2fa/disable", async (c) => {
    const repo = requireSecurityRepo(deps);
    const body = await readJsonCapped<CodeBody>(c.req.raw, 2 * 1024);
    if (typeof body.password !== "string" || body.password.length === 0) throw Errors.validation("password requerido.");
    const input = leerSegundoFactor(body);
    await throttle(c);
    const userId = c.get("userId");
    const staff = await deps.coreRepo.findStaffById(userId);
    if (!staff || !(await verifyPassword(body.password, staff.passwordHash))) throw Errors.currentPasswordInvalid();
    const result = await orUnavailable(() => checkSecondFactor(deps, userId, input));
    if (result !== "ok") {
      const status = result === "locked" ? await orUnavailable(() => repo.getTotpStatus(userId)) : null;
      throwForSecondFactor(result, status?.lockedUntil ?? undefined);
    }
    await orUnavailable(() => repo.disableTotp(userId));
    await avisarCambioDeCuenta(deps, c, { cambio: "dos_pasos_desactivada", userId });
    return c.json({ enabled: false }, 200);
  });

  return app;
}
