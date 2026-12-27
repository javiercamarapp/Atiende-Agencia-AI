// Corte de sesiones de una cuenta (`core.staff_user.sessions_revoked_at`): lo fijan el cambio y el restablecimiento de contrasena, «cerrar todas» y la baja.
// Todo lo que abre una sesion (refresh token, enlace por correo, codigo de intercambio, enlace para restablecer) lleva escrito el corte que tenia la cuenta
// al emitirse; si despues hubo otro corte, ya no vale. El dato va dentro de lo que se firma o se hashea: cambiarlo invalida el token.
import { generateInviteToken, hashInviteToken } from "@atiende/core-auth";

interface CuentaConCorte {
  readonly id: string;
  readonly sessionsRevokedAt?: string | null;
}

/** Corte vigente en milisegundos; 0 = nunca se han cortado las sesiones. */
export function corteDeSesiones(cuenta: Pick<CuentaConCorte, "sessionsRevokedAt">): number {
  const ms = cuenta.sessionsRevokedAt ? new Date(cuenta.sessionsRevokedAt).getTime() : 0;
  return Number.isFinite(ms) ? ms : 0;
}

/** ¿Sigue vigente un refresh token de esta cuenta? (la firma, la caducidad y la revocacion individual se comprueban aparte). */
export function refreshVigente(claims: { readonly iat: number; readonly corte?: number }, cuenta: Pick<CuentaConCorte, "sessionsRevokedAt">): boolean {
  const corte = corteDeSesiones(cuenta);
  return claims.corte !== undefined ? claims.corte === corte : claims.iat * 1000 >= corte;
}

/** Aleatorio (43) + corte en base 36 (9) + cuenta en hexadecimal (32). Todo cabe en una URL sin escapar. */
const TOKEN_DE_CUENTA_RE = /^[A-Za-z0-9_-]{43}([0-9a-z]{9})([0-9a-f]{32})$/;

function sello(cuenta: CuentaConCorte): string {
  return corteDeSesiones(cuenta).toString(36).padStart(9, "0") + cuenta.id.replaceAll("-", "").toLowerCase();
}

/** Token de un solo uso atado al corte de la cuenta. Solo se guarda su hash. */
export function generarTokenDeCuenta(cuenta: CuentaConCorte): { readonly tokenPlain: string; readonly tokenHash: string } {
  const tokenPlain = generateInviteToken().tokenPlain + sello(cuenta);
  return { tokenPlain, tokenHash: hashInviteToken(tokenPlain) };
}

/** Cuenta escrita en el token, o `null` si es de los emitidos antes de llevar corte (caducan solos en minutos). */
export function cuentaDelToken(tokenPlain: string): string | null {
  const hex = TOKEN_DE_CUENTA_RE.exec(tokenPlain)?.[2];
  return hex ? hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5") : null;
}

/** ¿Hubo un corte de sesiones despues de emitir este token? */
export function tokenAnteriorAlCorte(tokenPlain: string, cuenta: CuentaConCorte): boolean {
  const m = TOKEN_DE_CUENTA_RE.exec(tokenPlain);
  return m !== null && `${m[1]}${m[2]}` !== sello(cuenta);
}
