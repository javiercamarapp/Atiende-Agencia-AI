// Cliente web de la cuenta de staff: estado de la cuenta, verificacion de correo, cambio y restablecimiento de
// contrasena, sesiones activas y vinculos de Google. Rutas del servidor: apps/api/src/routes/auth-cuenta.ts,
// auth-account.ts y auth-google.ts (el JWT propio es el unico mecanismo de sesion).
//
// La sesion persistida vive en `atiende.<vertical>.session` (la misma llave que usa lib/auth-client.ts): de ahi
// salen el refresh ante un 401 y el reemplazo de la sesion cuando el servidor emite una nueva (cambio de
// contrasena / "cerrar las demas"). Por eso las llamadas autenticadas se obtienen de `clienteCuenta(vertical)`.
//
// COMPATIBILIDAD con la base sin migrar: `fetchCuentaEstado`/`fetchSesiones` NUNCA lanzan por un backend sin la
// migracion 0033 ni por un fallo de red (devuelven "no disponible"): la pantalla sigue mostrando lo que SI
// funciona (cambio de contrasena, verificacion, cerrar sesiones por corte). `fetchImpl` se inyecta (nunca
// `globalThis.fetch` directo) para probar la logica real de red sin DOM.
import { traductorActivo } from "@atiende/ui";
import { cuenta as textos } from "@atiende/ui/i18n/cuenta";
import { apiBaseUrlFromRequestUrl, defaultBrowserStorage, readErrorMessage, readWriteErrorMessage, withAuthRefresh } from "../../lib/authed-fetch.ts";
import type { AuthedFetchContext } from "../../lib/authed-fetch.ts";
import type { LoginSession } from "../../lib/auth-client.ts";
import type { SegundoFactor } from "../../lib/segundo-factor.ts";

const t = traductorActivo(textos);

export const VERTICALES_CUENTA = ["restaurantes"] as const;
export type VerticalCuenta = (typeof VERTICALES_CUENTA)[number];

export function esVerticalCuenta(valor: string): valor is VerticalCuenta {
  return (VERTICALES_CUENTA as readonly string[]).includes(valor);
}

export class CuentaError extends Error {}
/** 429 del servidor: la UI muestra su propio aviso (traducido) de esperar antes de reintentar. */
export class DemasiadosIntentosError extends CuentaError {}

export interface GoogleIdentity {
  readonly id: string;
  readonly email: string;
  readonly linkedAt: string;
}

export interface CuentaEstado {
  /** `false` = la base todavia no tiene la migracion 0033 (o no se pudo consultar). */
  readonly available: boolean;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly hasPassword: boolean;
  readonly google: { readonly configured: boolean; readonly available: boolean; readonly identities: readonly GoogleIdentity[] };
}

export const CUENTA_NO_DISPONIBLE: CuentaEstado = {
  available: false,
  email: "",
  emailVerified: true, // ante la duda NO se ofrece "verificar": no se finge un estado que no se conoce
  hasPassword: false,
  google: { configured: false, available: false, identities: [] },
};

export interface SesionActiva {
  readonly id: string;
  readonly startedAt: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly userAgent: string | null;
  readonly current: boolean;
}

export interface SesionesEstado {
  readonly available: boolean;
  readonly sessions: readonly SesionActiva[];
}

export const SESIONES_NO_DISPONIBLES: SesionesEstado = { available: false, sessions: [] };

/** Verificación en dos pasos (rutas `/auth/2fa/*`, apps/api/src/routes/auth-2fa.ts). */
export interface DosPasosEstado {
  readonly available: boolean;
  readonly enabled: boolean;
  readonly lockedUntil: string | null;
  readonly backupCodesRemaining: number;
}
export function validarNuevaContrasena(nueva: string, confirmacion: string, actual?: string): string | null {
  if (nueva.length < 8) return t("cuenta.pass.corta");
  if (nueva.length > 200) return t("cuenta.pass.larga");
  if (nueva !== confirmacion) return t("cuenta.pass.distintas");
  if (actual !== undefined && nueva === actual) return t("cuenta.pass.igual");
  return null;
}

/** Llave de localStorage de la sesion de `vertical` (la misma que usa el auth-client de cada vertical). */
export function claveSesion(vertical: VerticalCuenta): string {
  return `atiende.${vertical}.session`;
}

function contextoAuth(vertical: VerticalCuenta): AuthedFetchContext<LoginSession> {
  const storage = defaultBrowserStorage();
  const clave = claveSesion(vertical);
  return {
    vertical,
    store: {
      read: () => {
        const raw = storage?.getItem(clave);
        if (!raw) return null;
        try {
          return JSON.parse(raw) as LoginSession;
        } catch {
          storage?.removeItem(clave);
          return null;
        }
      },
      persist: (session) => storage?.setItem(clave, JSON.stringify(session)),
      clear: () => storage?.removeItem(clave),
    },
  };
}

// --- Publico (sin sesion): el canje del enlace del correo es SIEMPRE un POST ---------------------------------

/** "Olvide mi contrasena": el servidor responde SIEMPRE el mismo 200 (exista o no el correo). */
export async function solicitarRestablecerContrasena(fetchImpl: typeof fetch, apiBaseUrl: string, email: string, vertical: VerticalCuenta): Promise<void> {
  const res = await fetchImpl(`${apiBaseUrl}/auth/password-reset/solicitar`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: email.trim(), vertical }),
  });
  if (!res.ok) throw new CuentaError(await readWriteErrorMessage(res, "No se pudo solicitar el enlace. Intenta de nuevo en unos minutos."));
}

export async function confirmarRestablecerContrasena(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, newPassword: string): Promise<void> {
  const res = await fetchImpl(`${apiBaseUrl}/auth/password-reset/confirmar`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, newPassword }),
  });
  if (!res.ok) throw new CuentaError(await readWriteErrorMessage(res, "No se pudo restablecer la contraseña."));
}

export async function confirmarVerificacionCorreo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string): Promise<void> {
  const res = await fetchImpl(`${apiBaseUrl}/auth/email-verification/confirmar`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (!res.ok) throw new CuentaError(await readWriteErrorMessage(res, "No se pudo verificar el correo."));
}

// --- Autenticado: la sesion vive en la llave de la vertical ---------------------------------------------------

export function clienteCuenta(vertical: VerticalCuenta) {
  const ctx = contextoAuth(vertical);

  async function leer<T>(fetchImpl: typeof fetch, url: string, token: string): Promise<T> {
    const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), ctx, token, (t) => fetchImpl(url, { headers: { authorization: `Bearer ${t}` } }));
    if (!res.ok) throw new CuentaError(await readErrorMessage(res, `No se pudo cargar ${url} (${res.status}).`));
    return (await res.json()) as T;
  }

  /** `payload` como función se arma en cada intento: tras renovar la sesión, el refresh token guardado ya es otro. */
  async function enviar<T>(fetchImpl: typeof fetch, url: string, token: string, payload: unknown = {}): Promise<T> {
    const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), ctx, token, (t) =>
      fetchImpl(url, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify(typeof payload === "function" ? (payload as () => unknown)() : payload) }),
    );
    if (!res.ok) throw new CuentaError(await readWriteErrorMessage(res, `No se pudo completar la operación (${res.status}).`));
    return (await res.json()) as T;
  }

  /** Como `enviar`, pero un 429 sale como `DemasiadosIntentosError` (la pantalla lo explica en claro, sin la fecha cruda del servidor). */
  async function enviarDosPasos<T>(fetchImpl: typeof fetch, url: string, token: string, payload: unknown): Promise<T> {
    const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), ctx, token, (t) =>
      fetchImpl(url, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify(payload) }),
    );
    if (res.status === 429) throw new DemasiadosIntentosError("");
    if (!res.ok) throw new CuentaError(await readWriteErrorMessage(res, ""));
    return (await res.json()) as T;
  }

  /** Refresh token del dispositivo actual (para marcar "Este dispositivo"); `null` si no hay sesion persistida. */
  function currentRefreshToken(): string | null {
    return ctx.store.read()?.refreshToken ?? null;
  }

  /** Guarda en el navegador la sesion NUEVA que el servidor emite al cortar las demas / cambiar la contrasena. */
  function persistirSesionNueva(nueva: { token: string; refreshToken: string }): void {
    const actual = ctx.store.read();
    if (!actual) return;
    ctx.store.persist({ ...actual, token: nueva.token, refreshToken: nueva.refreshToken });
  }

  return {
    vertical,
    currentRefreshToken,

    async fetchCuentaEstado(fetchImpl: typeof fetch, apiBaseUrl: string, token: string): Promise<CuentaEstado> {
      try {
        const s = await leer<Omit<CuentaEstado, "available">>(fetchImpl, `${apiBaseUrl}/auth/account/estado`, token);
        return {
          available: true,
          email: s.email,
          emailVerified: s.emailVerified === true,
          hasPassword: s.hasPassword === true,
          google: { configured: s.google?.configured === true, available: s.google?.available === true, identities: s.google?.identities ?? [] },
        };
      } catch {
        return CUENTA_NO_DISPONIBLE;
      }
    },

    async fetchSesiones(fetchImpl: typeof fetch, apiBaseUrl: string, token: string): Promise<SesionesEstado> {
      try {
        const refreshToken = currentRefreshToken();
        const s = await enviar<SesionesEstado>(fetchImpl, `${apiBaseUrl}/auth/sessions/listar`, token, refreshToken ? { refreshToken } : {});
        return { available: s.available === true, sessions: s.sessions ?? [] };
      } catch {
        return SESIONES_NO_DISPONIBLES;
      }
    },

    async cerrarSesion(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, sessionId: string): Promise<void> {
      await enviar<{ ok: boolean }>(fetchImpl, `${apiBaseUrl}/auth/sessions/cerrar`, token, { sessionId });
    },

    /** Corta todas las demas sesiones; el servidor devuelve una sesion nueva para ESTE dispositivo. */
    async cerrarOtrasSesiones(fetchImpl: typeof fetch, apiBaseUrl: string, token: string): Promise<void> {
      persistirSesionNueva(await enviar<{ token: string; refreshToken: string }>(fetchImpl, `${apiBaseUrl}/auth/sessions/cerrar-todas`, token, () => ({ refreshToken: currentRefreshToken() })));
    },

    /** Camino de respaldo si la lista de dispositivos no esta disponible: corte por fecha de las sesiones previas. */
    async cerrarOtrasSesionesPorCorte(fetchImpl: typeof fetch, apiBaseUrl: string, token: string): Promise<void> {
      const url = `${apiBaseUrl}/auth/revoke-sessions`;
      const res = await withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(url), ctx, token, (t) =>
        fetchImpl(url, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: "{}" }),
      );
      if (!res.ok) throw new CuentaError(`No se pudieron cerrar las sesiones (${res.status}).`);
    },

    async cambiarContrasena(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, currentPassword: string, newPassword: string): Promise<void> {
      persistirSesionNueva(await enviar<{ token: string; refreshToken: string }>(fetchImpl, `${apiBaseUrl}/auth/change-password`, token, { currentPassword, newPassword }));
    },

    /** Reenvia el correo de verificacion; `sent: false` = el servidor no pudo enviarlo (Resend sin configurar o rechazo). */
    async enviarVerificacionCorreo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string): Promise<{ alreadyVerified: boolean; sent: boolean }> {
      const r = await enviar<{ alreadyVerified?: boolean; sent?: boolean }>(fetchImpl, `${apiBaseUrl}/auth/email-verification/enviar`, token, { vertical });
      return { alreadyVerified: r.alreadyVerified === true, sent: r.sent === true };
    },

    /** Devuelve la URL de Google a la que hay que navegar para vincular la cuenta. */
    async iniciarVinculoGoogle(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, orgSlug: string, password: string): Promise<string> {
      const r = await enviar<{ url: string }>(fetchImpl, `${apiBaseUrl}/auth/google/vincular/iniciar`, token, { orgSlug, vertical, password });
      return r.url;
    },

    async desvincularGoogle(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, identityId: string, password: string): Promise<void> {
      await enviar<{ ok: boolean }>(fetchImpl, `${apiBaseUrl}/auth/google/desvincular`, token, { identityId, password });
    },

    /** Lanza si no se pudo leer: la tarjeta ofrece reintentar en vez de decir «sin activar». */
    async fetchDosPasos(fetchImpl: typeof fetch, apiBaseUrl: string, token: string): Promise<DosPasosEstado> {
      const s = await leer<Partial<DosPasosEstado>>(fetchImpl, `${apiBaseUrl}/auth/2fa/status`, token);
      return { available: s.available === true, enabled: s.enabled === true, lockedUntil: s.lockedUntil ?? null, backupCodesRemaining: s.backupCodesRemaining ?? 0 };
    },

    /** Empieza el alta: el secreto llega UNA vez y no queda activo hasta confirmar un código. */
    iniciarDosPasos: (fetchImpl: typeof fetch, apiBaseUrl: string, token: string, password: string) => enviarDosPasos<{ secret: string; otpauthUrl: string }>(fetchImpl, `${apiBaseUrl}/auth/2fa/setup`, token, { password }),

    /** Activa; devuelve los códigos de recuperación (única vez). */
    confirmarDosPasos: async (fetchImpl: typeof fetch, apiBaseUrl: string, token: string, code: string) =>
      (await enviarDosPasos<{ backupCodes: readonly string[] }>(fetchImpl, `${apiBaseUrl}/auth/2fa/confirm`, token, { code })).backupCodes,

    renovarCodigos: async (fetchImpl: typeof fetch, apiBaseUrl: string, token: string, factor: SegundoFactor) =>
      (await enviarDosPasos<{ backupCodes: readonly string[] }>(fetchImpl, `${apiBaseUrl}/auth/2fa/backup-codes`, token, factor)).backupCodes,

    async quitarDosPasos(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, password: string, factor: SegundoFactor): Promise<void> {
      await enviarDosPasos<unknown>(fetchImpl, `${apiBaseUrl}/auth/2fa/disable`, token, { password, ...factor });
    },
  };
}

export type ClienteCuenta = ReturnType<typeof clienteCuenta>;

/** Texto corto para una sesion a partir de su User-Agent ("Chrome en macOS"). Solo cosmetico. */
export function describirDispositivo(userAgent: string | null): string {
  if (!userAgent) return t("cuenta.dispositivoDesconocido");
  const ua = userAgent;
  const navegador = /Edg\//u.test(ua) ? "Edge" : /OPR\/|Opera/u.test(ua) ? "Opera" : /Firefox\//u.test(ua) ? "Firefox" : /Chrome\/|CriOS\//u.test(ua) ? "Chrome" : /Safari\//u.test(ua) ? "Safari" : null;
  const sistema = /iPhone|iPad|iPod/u.test(ua) ? "iOS" : /Android/u.test(ua) ? "Android" : /Windows/u.test(ua) ? "Windows" : /Mac OS X|Macintosh/u.test(ua) ? "macOS" : /Linux/u.test(ua) ? "Linux" : null;
  if (navegador && sistema) return t("cuenta.dispositivo", { navegador, sistema });
  return navegador ?? sistema ?? t("cuenta.dispositivoDesconocido");
}
