// Cuenta de staff de la API simulada (PL-21): "olvide mi contrasena", canje de los enlaces del correo, estado de la
// cuenta, sesiones activas y cambio de contrasena. Replica el contrato de apps/api/src/routes/auth-account.ts,
// auth-cuenta.ts: el restablecimiento responde SIEMPRE el mismo 200 (anti-enumeracion) y los enlaces canjeables son
// de un solo uso. Tokens de prueba conocidos: ver TOKEN_RESTABLECER / TOKEN_VERIFICAR.
import { fallo } from "../respuestas.ts";
import type { Peticion, Ruta } from "../tipos.ts";

export const TOKEN_RESTABLECER = "token-restablecer-e2e";
export const TOKEN_VERIFICAR = "token-verificar-e2e";
export const CONTRASENA_ACTUAL = "clave-actual-e2e-123";
const VERTICALES = ["restaurantes"];
const ENLACE_INVALIDO = "El enlace es inválido, ya se usó o expiró. Pide uno nuevo desde «Olvidé mi contraseña».";

interface SesionSim {
  id: string;
  startedAt: string;
  issuedAt: string;
  expiresAt: string;
  userAgent: string;
  current: boolean;
}

function sesionesIniciales(): SesionSim[] {
  return [
    { id: "00000000-0000-4000-8000-000000000001", startedAt: "2026-10-01T10:00:00Z", issuedAt: "2026-10-01T10:30:00Z", expiresAt: "2026-11-01T10:00:00Z", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/124.0 Safari/537.36", current: true },
    { id: "00000000-0000-4000-8000-000000000002", startedAt: "2026-09-30T09:00:00Z", issuedAt: "2026-09-30T09:30:00Z", expiresAt: "2026-10-30T09:00:00Z", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1", current: false },
  ];
}

function cuerpoDe(p: Peticion): Record<string, unknown> {
  return (p.cuerpo ?? {}) as Record<string, unknown>;
}

function sesionNueva(p: Peticion): { token: string; refreshToken: string } {
  const auth = typeof p.cabeceras.authorization === "string" ? p.cabeceras.authorization : "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  return { token, refreshToken: token.replace(/^mock\./, "mockr.") };
}

const SECRETO_2FA = "SIMULADO".repeat(4).slice(0, 32).replace(/[^A-Z2-7]/g, "A");
const CODIGO_MALO = "El código es incorrecto o ya se usó.";
const codigos2fa = (letra: string) => Array.from({ length: 8 }, (_, i) => `${letra.repeat(4)}${i + 2}-${letra.repeat(4)}${i + 2}`);
const dosPasos = (p: Peticion) => p.estado.obtener("cuenta.dosPasos", () => ({ activa: false, restantes: 0 }));

export const rutasCuenta: readonly Ruta[] = [
  {
    metodo: "POST",
    patron: "/auth/password-reset/solicitar",
    publica: true,
    manejador: (p) => {
      const c = cuerpoDe(p);
      if (typeof c.email !== "string" || !c.email.includes("@")) return fallo(400, "email inválido");
      if (typeof c.vertical !== "string" || !VERTICALES.includes(c.vertical)) return fallo(400, "vertical inválida o ausente.");
      return { ok: true }; // el mismo 200 exista o no la cuenta
    },
  },
  {
    metodo: "POST",
    patron: "/auth/password-reset/confirmar",
    publica: true,
    manejador: (p) => {
      const c = cuerpoDe(p);
      if (typeof c.newPassword !== "string" || c.newPassword.length < 8) return fallo(400, "newPassword: mínimo 8 caracteres.");
      return c.token === TOKEN_RESTABLECER ? { ok: true } : fallo(400, ENLACE_INVALIDO);
    },
  },
  {
    metodo: "POST",
    patron: "/auth/email-verification/confirmar",
    publica: true,
    manejador: (p) => (cuerpoDe(p).token === TOKEN_VERIFICAR ? { ok: true } : fallo(400, ENLACE_INVALIDO)),
  },
  {
    metodo: "GET",
    patron: "/auth/account/estado",
    manejador: (p) => ({ email: p.persona!.email, emailVerified: true, hasPassword: true, google: { configured: false, available: true, identities: [] } }),
  },
  {
    metodo: "POST",
    patron: "/auth/sessions/listar",
    manejador: (p) => ({ available: true, sessions: p.estado.obtener("cuenta.sesiones", sesionesIniciales) }),
  },
  {
    metodo: "POST",
    patron: "/auth/sessions/cerrar",
    manejador: (p) => {
      const id = String(cuerpoDe(p).sessionId ?? "");
      const lista = p.estado.obtener("cuenta.sesiones", sesionesIniciales);
      if (!lista.some((s) => s.id === id && !s.current)) return fallo(404, "Esa sesión ya no existe.");
      p.estado.guardar("cuenta.sesiones", lista.filter((s) => s.id !== id));
      return { ok: true };
    },
  },
  {
    metodo: "POST",
    patron: "/auth/sessions/cerrar-todas",
    manejador: (p) => {
      p.estado.guardar("cuenta.sesiones", p.estado.obtener("cuenta.sesiones", sesionesIniciales).filter((s) => s.current));
      return sesionNueva(p);
    },
  },
  {
    metodo: "POST",
    patron: "/auth/change-password",
    manejador: (p) => (cuerpoDe(p).currentPassword === CONTRASENA_ACTUAL ? sesionNueva(p) : fallo(422, "La contraseña actual no es correcta.")),
  },
  // Verificación en dos pasos (apps/api/src/routes/auth-2fa.ts). Códigos fijos: `123456` es el bueno.
  { metodo: "GET", patron: "/auth/2fa/status", manejador: (p) => { const e = dosPasos(p); return { available: true, enabled: e.activa, pending: false, lockedUntil: null, backupCodesRemaining: e.restantes }; } },
  { metodo: "POST", patron: "/auth/2fa/setup", manejador: (p) => (cuerpoDe(p).password !== CONTRASENA_ACTUAL ? fallo(422, "La contraseña actual no es correcta.") : dosPasos(p).activa ? fallo(409, "Ya tienes la verificación en dos pasos activa.") : { secret: SECRETO_2FA, otpauthUrl: `otpauth://totp/Atiende:${encodeURIComponent(p.persona!.email)}?secret=${SECRETO_2FA}&issuer=Atiende&algorithm=SHA1&digits=6&period=30` }) },
  { metodo: "POST", patron: "/auth/2fa/confirm", manejador: (p) => { if (cuerpoDe(p).code !== "123456") return fallo(422, CODIGO_MALO); Object.assign(dosPasos(p), { activa: true, restantes: 8 }); return { enabled: true, backupCodes: codigos2fa("A") }; } },
  { metodo: "POST", patron: "/auth/2fa/backup-codes", manejador: (p) => { if (cuerpoDe(p).code !== "123456") return fallo(422, CODIGO_MALO); dosPasos(p).restantes = 8; return { backupCodes: codigos2fa("B") }; } },
  { metodo: "POST", patron: "/auth/2fa/disable", manejador: (p) => { const c = cuerpoDe(p); if (c.password !== CONTRASENA_ACTUAL) return fallo(422, "La contraseña actual no es correcta."); if (c.code !== "123456") return fallo(422, CODIGO_MALO); Object.assign(dosPasos(p), { activa: false, restantes: 0 }); return { enabled: false }; } },
];
