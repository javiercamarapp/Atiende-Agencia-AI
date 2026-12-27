// Volver a probar la identidad antes de un cambio que da o quita formas de entrar a la cuenta (segundo factor, Google): una sesion abierta no basta.
import type { Context } from "hono";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { rateLimit } from "@atiende/core-ratelimit";
import { verifyPassword } from "@atiende/db";
import type { StaffUserRow } from "@atiende/db";
import type { AppDeps } from "./deps.ts";
import { Errors } from "./errors.ts";

/** Por cuenta y no por IP: quien prueba contraseñas con una sesión abierta no estrena intentos al cambiar de red. */
const INTENTOS = { max: 10, windowMs: 5 * 60_000 } as const;

/** Exige la contrasena actual. Una cuenta sin contrasena primero crea una por correo («Olvide mi contrasena»): ese correo es su prueba. */
export async function exigirContrasenaActual(deps: AppDeps, c: Context<CoreAuthHonoEnv>, password: unknown): Promise<StaffUserRow> {
  const userId = c.get("userId");
  const permitido = await rateLimit(`auth:reautenticar:${userId}`, INTENTOS.max, INTENTOS.windowMs, { category: "auth:login" });
  if (!permitido) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");
  const staff = await deps.coreRepo.findStaffById(userId);
  if (!staff) throw Errors.unauthorized();
  if (staff.passwordHash === null) throw Errors.conflict("Tu cuenta todavía no tiene contraseña. Créala desde «Olvidé mi contraseña» en la pantalla de entrada y vuelve a intentarlo.");
  if (typeof password !== "string" || password.length === 0) throw Errors.validation("Escribe tu contraseña actual para continuar.");
  if (!(await verifyPassword(password, staff.passwordHash))) throw Errors.currentPasswordInvalid();
  return staff;
}
