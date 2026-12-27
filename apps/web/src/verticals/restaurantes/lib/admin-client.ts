// Helpers compartidos por el resto de lib/*.ts del panel de back-office de
// restaurantes (Fase 5) — mismo criterio que dashboard-client.ts (Fase 3): `fetchImpl` inyectado (nunca
// `globalThis.fetch` directo, para poder probar la lógica de red real con vitest en
// entorno "node" sin depender de jsdom) y helpers genéricos que nunca inventan un
// mensaje de error cuando el servidor ya mandó uno real.
//
// Hallazgo de auditoría (severidad ALTA, "duplicado en TODAS las verticales":
// "Expiración del JWT (15 min) no se maneja: el panel queda muerto sin refresh ni
// redirección"): `fetchJson`/`sendJson` envuelven cada llamada con
// `withAuthRefresh` (../../../lib/authed-fetch.ts) — un 401 dispara UN intento de
// POST /auth/refresh con el refreshToken persistido bajo
// "atiende.restaurantes.session" (mismo lib/auth-client.ts genérico que ya usa
// RestaurantesShell.tsx) y reintenta la request original una sola vez con el
// token nuevo. Firma SIN CAMBIOS: branches-client.ts/catalog-client.ts/
// customers-client.ts/orders-client.ts siguen llamándolos exactamente igual.
import { idiomaActivo } from "@atiende/ui";
import { apiBaseUrlFromRequestUrl, defaultBrowserStorage, withAuthRefresh, SessionExpiredError, readErrorMessage, readWriteErrorMessage } from "../../../lib/authed-fetch.ts";
import type { AuthedFetchContext } from "../../../lib/authed-fetch.ts";
import { clearSession, persistSession, readPersistedSession } from "../../../lib/auth-client.ts";
import type { LoginSession } from "../../../lib/auth-client.ts";

export { SessionExpiredError };

export class RestaurantesAdminError extends Error {}

export function defaultAuthCtx(): AuthedFetchContext<LoginSession> {
  const storage = defaultBrowserStorage();
  return {
    vertical: "restaurantes",
    store: {
      read: () => (storage ? readPersistedSession(storage) : null),
      persist: (session) => {
        if (storage) persistSession(storage, session);
      },
      clear: () => {
        if (storage) clearSession(storage);
      },
    },
  };
}

/** Lo que se dice cuando el servidor no mandó su propio mensaje: sin la dirección de la API, que a la persona no le sirve. */
function textoFalla(accion: "cargar" | "guardar", status: number): string {
  if (idiomaActivo() === "en") return accion === "cargar" ? `Couldn't load the information (error ${status}). Try again.` : `Couldn't save the change (error ${status}). Try again.`;
  // i18n-ignorar: el inglés está en la línea de arriba; aquí no se carga el catálogo de la vertical.
  return accion === "cargar" ? `No se pudo cargar la información (error ${status}). Inténtalo de nuevo.` : `No se pudo guardar el cambio (error ${status}). Inténtalo de nuevo.`;
}

export async function fetchJson<T>(fetchImpl: typeof fetch, url: string, token: string, authCtx: AuthedFetchContext<LoginSession> = defaultAuthCtx()): Promise<T> {
  const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), authCtx, token, (t) => fetchImpl(url, { headers: { authorization: `Bearer ${t}` } }));
  if (!res.ok) {
    throw new RestaurantesAdminError(await readErrorMessage(res, textoFalla("cargar", res.status)));
  }
  return (await res.json()) as T;
}

export async function sendJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  token: string,
  method: "POST" | "PATCH" | "PUT",
  payload: unknown = {},
  authCtx: AuthedFetchContext<LoginSession> = defaultAuthCtx(),
): Promise<T> {
  const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), authCtx, token, (t) =>
    fetchImpl(url, {
      method,
      headers: { authorization: `Bearer ${t}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
  if (!res.ok) {
    throw new RestaurantesAdminError(await readWriteErrorMessage(res, textoFalla("guardar", res.status)));
  }
  return (await res.json()) as T;
}

/** Fase 14 — primer DELETE real del panel de restaurantes (revocar una invitación de
 * staff pendiente, ver staff-client.ts::revokeStaffInvite). Sin cuerpo -- ninguna ruta
 * DELETE de este vertical lo lee.
 * Envuelto con `withAuthRefresh` igual que fetchJson/sendJson de arriba, por el mismo
 * hallazgo de auditoría de la cabecera de este archivo. */
export async function deleteJson<T>(fetchImpl: typeof fetch, url: string, token: string, authCtx: AuthedFetchContext<LoginSession> = defaultAuthCtx()): Promise<T> {
  const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), authCtx, token, (t) => fetchImpl(url, { method: "DELETE", headers: { authorization: `Bearer ${t}` } }));
  if (!res.ok) {
    throw new RestaurantesAdminError(await readWriteErrorMessage(res, textoFalla("guardar", res.status)));
  }
  return (await res.json()) as T;
}
