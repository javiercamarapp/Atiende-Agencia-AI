// Entrar al panel de un restaurante con la sesión de la consola de plataforma, sin volver a iniciar sesión.
//
// Solo sirve para las cuentas a las que la persona YA pertenece: `POST /auth/select-org` lo comprueba en el servidor (membresía real) y
// emite un par de tokens NUEVO, con lo que cerrar sesión en un panel no cierra la otra. No amplía ningún permiso: es la misma sesión que
// daría entrar por /restaurantes/login. Las cuentas ajenas siguen pidiendo motivo y código (impersonación con bitácora).
import { persistSession } from "./auth-client.ts";
import type { LoginSession, OrganizationSummary, SessionStorageLike } from "./auth-client.ts";
import { MARGEN_RENOVACION_MS, persistSuperadminSession, readPersistedSuperadminSession, renovarSesionSuperadmin, venceTokenEnMs } from "../superadmin/lib/auth-client.ts";

/** Sesión de plataforma vigente (la renueva si está por vencer) o `null`. */
async function sesionDePlataforma(fetchImpl: typeof fetch, apiBaseUrl: string, storage: SessionStorageLike): Promise<LoginSession | null> {
  const s = readPersistedSuperadminSession(storage);
  if (!s) return null;
  const vence = venceTokenEnMs(s.token);
  if (vence === null || vence - Date.now() > MARGEN_RENOVACION_MS) return s;
  const nueva = await renovarSesionSuperadmin(fetchImpl, apiBaseUrl, s, () => readPersistedSuperadminSession(storage));
  if (nueva) persistSuperadminSession(storage, nueva);
  return nueva;
}

/** La cuenta de restaurante a la que la sesión de plataforma pertenece, por id o por slug. */
export function cuentaPropia(storage: SessionStorageLike, clave: string): OrganizationSummary | null {
  return readPersistedSuperadminSession(storage)?.organizations?.find((o) => o.vertical === "restaurantes" && (o.id === clave || o.slug === clave)) ?? null;
}

/** Deja lista la sesión del panel de `clave` (id o slug). `null` = no pertenece o el servidor no la dio: sigue el camino de siempre. Nunca lanza. */
export async function entrarAlPanel(fetchImpl: typeof fetch, apiBaseUrl: string, storage: SessionStorageLike, clave: string): Promise<LoginSession | null> {
  const org = cuentaPropia(storage, clave);
  if (!org) return null;
  try {
    const base = await sesionDePlataforma(fetchImpl, apiBaseUrl, storage);
    if (!base) return null;
    const res = await fetchImpl(`${apiBaseUrl.replace(/\/$/, "")}/auth/select-org`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${base.token}` },
      body: JSON.stringify({ organizationId: org.id, refreshToken: base.refreshToken }),
    });
    if (!res.ok) return null;
    const cuerpo = (await res.json().catch(() => null)) as { token?: unknown; refreshToken?: unknown } | null;
    if (typeof cuerpo?.token !== "string" || typeof cuerpo.refreshToken !== "string") return null;
    const sesion: LoginSession = { ...base, token: cuerpo.token, refreshToken: cuerpo.refreshToken };
    persistSession(storage, sesion);
    return sesion;
  } catch {
    return null;
  }
}
