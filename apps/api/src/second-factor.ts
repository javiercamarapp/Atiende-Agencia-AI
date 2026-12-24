// Verificacion del segundo factor (TOTP o codigo de respaldo) que usan `routes/auth-2fa.ts` y el inicio de sesion (`routes/auth.ts`).
//
// Cada llamada al repositorio abre SU PROPIA transaccion (ver staff-security-repository.ts),
// por eso: (1) el contador de fallos sobrevive al 4xx que la ruta responde justo despues,
// (2) la migracion pendiente se traduce a `StaffSecurityUnavailableError` sin tocar la
// transaccion del request (`dbSession`).
import {
  decryptStaffTotpSecret,
  hashBackupCode,
  normalizeBackupCode,
  verifyStaffTotp,
} from "@atiende/core-auth";
import { StaffSecurityUnavailableError } from "@atiende/db";
import type { StaffSecurityRepository } from "@atiende/db";
import { Errors } from "./errors.ts";
import type { AppDeps } from "./deps.ts";

export type SecondFactorResult = "ok" | "invalid" | "locked" | "not_enrolled";

export interface SecondFactorInput {
  readonly code?: string;
  readonly backupCode?: string;
}

/** Lee del cuerpo un código de la app o uno de recuperación. */
export function leerSegundoFactor(body: { readonly code?: unknown; readonly backupCode?: unknown }): SecondFactorInput {
  const code = typeof body.code === "string" ? body.code.trim() : undefined;
  const backupCode = typeof body.backupCode === "string" ? body.backupCode.trim() : undefined;
  if (!code && !backupCode) throw Errors.validation("Falta el código de 6 dígitos o un código de respaldo.");
  if (code && code.length > 12) throw Errors.validation("code inválido.");
  if (backupCode && backupCode.length > 24) throw Errors.validation("backupCode inválido.");
  return backupCode ? { backupCode } : { code };
}

/** Repositorio de seguridad o 503: para rutas cuyo UNICO proposito es el 2FA. */
export function requireSecurityRepo(deps: AppDeps): StaffSecurityRepository {
  if (!deps.staffSecurityRepo) throw Errors.twoFactorUnavailable();
  return deps.staffSecurityRepo;
}

/** Traduce "migracion pendiente" a 503 honesto para rutas de 2FA. */
export async function orUnavailable<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StaffSecurityUnavailableError) throw Errors.twoFactorUnavailable();
    throw err;
  }
}

/**
 * Verifica un codigo TOTP o de respaldo de un 2FA YA confirmado. Cuenta el fallo en SQL
 * (5 consecutivos -> 15 min de bloqueo) y exige un paso TOTP estrictamente mayor al ultimo
 * usado (anti-replay atomico en `totp_register_success`).
 */
export async function checkSecondFactor(deps: AppDeps, userId: string, input: SecondFactorInput): Promise<SecondFactorResult> {
  const repo = requireSecurityRepo(deps);
  const secret = await repo.getTotpSecret(userId);
  if (!secret || !secret.confirmed) return "not_enrolled";
  if (secret.lockedUntil) return "locked";

  if (typeof input.backupCode === "string" && input.backupCode.length > 0) {
    const normalized = normalizeBackupCode(input.backupCode);
    if (normalized && (await repo.consumeBackupCode(userId, hashBackupCode(normalized)))) return "ok";
  } else if (typeof input.code === "string") {
    let plain: string | null = null;
    try {
      plain = decryptStaffTotpSecret(secret.secretCiphertext, deps.env.jwtSecret);
    } catch {
      plain = null; // clave rotada o fila corrupta: nunca valida, cuenta como fallo
    }
    const step = plain ? verifyStaffTotp(plain, input.code, Date.now()) : null;
    if (step !== null && (secret.lastUsedStep === null || step > secret.lastUsedStep) && (await repo.registerTotpSuccess(userId, step))) {
      return "ok";
    }
  }

  const lockedUntil = await repo.registerTotpFailure(userId);
  return lockedUntil ? "locked" : "invalid";
}

/** Lanza el ApiError que corresponde a un resultado distinto de "ok". */
export function throwForSecondFactor(result: Exclude<SecondFactorResult, "ok">, lockedUntilHint?: string): never {
  if (result === "not_enrolled") throw Errors.stepUpEnrollmentRequired();
  if (result === "locked") throw Errors.secondFactorLocked(lockedUntilHint ?? "unos minutos");
  throw Errors.secondFactorInvalid();
}
