// Sesión del back office de plataforma — mismo mecanismo que restaurantes
// (`persistSession`/`readPersistedSession` de `lib/auth-client.ts`, que usa
// `verticals/restaurantes/dashboard-client.ts`), llave de localStorage propia para
// no chocar con la sesión del panel abierta en el mismo navegador.
import type { LoginSession, SessionStorageLike } from "../../lib/auth-client.ts";

export type { LoginSession, SessionStorageLike };

const SESSION_KEY = "atiende.superadmin.session";

export function persistSuperadminSession(storage: SessionStorageLike, session: LoginSession): void {
  storage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function readPersistedSuperadminSession(storage: SessionStorageLike): LoginSession | null {
  const raw = storage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LoginSession;
  } catch {
    storage.removeItem(SESSION_KEY);
    return null;
  }
}

export function clearSuperadminSession(storage: SessionStorageLike): void {
  storage.removeItem(SESSION_KEY);
}

/** Instante (ms) en que vence el token de acceso, leido del `exp` del JWT; `null` si no se puede leer (entonces no se
 *  adelanta nada y manda la respuesta del servidor). Solo lee la carga util: la firma la verifica el API. */
export function venceTokenEnMs(token: string): number | null {
  const partes = token.split(".");
  if (partes.length !== 3) return null;
  try {
    const b64 = partes[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const carga = JSON.parse(atob(b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "="))) as { exp?: unknown };
    return typeof carga.exp === "number" && Number.isFinite(carga.exp) ? carga.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Margen con el que se renueva antes de que venza el token (un minuto). */
export const MARGEN_RENOVACION_MS = 60_000;

/** POST /auth/refresh con el refresh token de la sesion. Devuelve la sesion nueva (conserva nombre y correo si la
 *  respuesta no los trae) o `null` si ya no se puede renovar: el llamador limpia la sesion y manda a iniciar sesion.
 *  Nunca lanza. */
export async function renovarSesionSuperadmin(fetchImpl: typeof fetch, apiBaseUrl: string, sesion: LoginSession, releer: () => LoginSession | null = () => null): Promise<LoginSession | null> {
  /** La sesión que otra pestaña ya renovó: el refresh token sirve una sola vez y las dos vencen en el mismo instante. */
  const deOtraPestana = (): LoginSession | null => {
    const guardada = releer();
    return guardada && guardada.refreshToken !== sesion.refreshToken ? guardada : null;
  };
  const previa = deOtraPestana();
  if (previa) return previa;
  try {
    const res = await fetchImpl(`${apiBaseUrl.replace(/\/$/, "")}/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken: sesion.refreshToken }),
    });
    if (!res.ok) {
      for (let i = 0; i < 4; i++) {
        const guardada = deOtraPestana();
        if (guardada || res.status !== 429 || i === 3) return guardada;
        await new Promise((listo) => setTimeout(listo, 250));
      }
      return null;
    }
    const cuerpo = (await res.json().catch(() => null)) as Partial<LoginSession> | null;
    if (!cuerpo || typeof cuerpo.token !== "string" || !cuerpo.token || typeof cuerpo.refreshToken !== "string" || !cuerpo.refreshToken) return null;
    return {
      ...sesion,
      ...cuerpo,
      token: cuerpo.token,
      refreshToken: cuerpo.refreshToken,
      email: cuerpo.email || sesion.email,
      organizations: cuerpo.organizations ?? sesion.organizations,
    };
  } catch {
    return null;
  }
}
