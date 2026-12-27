// Mecanismo COMPARTIDO de refresh-y-reintento ante un access token expirado
// (Hallazgo de auditoría, severidad ALTA, "duplicado en TODAS las verticales":
// "Expiración del JWT (15 min) no se maneja: el panel queda muerto sin refresh ni
// redirección"). `ACCESS_TOKEN_TTL_SECONDS` por defecto es 900s (apps/api/src/env.ts)
// y POST /auth/refresh ya existe (apps/api/src/routes/auth.ts) desde que este JWT
// propio se diseñó, pero hasta esta pieza NINGÚN wrapper fetchJson/sendJson de
// ninguna vertical lo llamaba: cualquier 401 (access token vencido) se reportaba
// igual que cualquier otro error de red, sin intentar recuperarse.
//
// Este módulo NO conoce React ni `location.state` ni ninguna vertical concreta a
// propósito (mismo aislamiento que ya mantiene apps/web/src/lib/auth-client.ts): solo
// sabe pedir `makeRequest(token)`, reconocer un 401, pedir un refresh nuevo a
// `{apiBaseUrl}{ctx.refreshPath ?? "/auth/refresh"}` con el `refreshToken` que le
// entregue el `store` inyectado, y reintentar UNA vez. `refreshPath` es opcional
// (default `/auth/refresh`, el JWT genérico de `@atiende/core-auth` de staff)
// — una identidad no-staff con su propio endpoint de refresh
// (ver `AuthedFetchContext.refreshPath`) pasa el suyo. Quién es "el store" (dónde vive
// la sesión
// persistida: localStorage bajo qué llave) lo decide cada
// verticals/<vertical>/lib/admin-client.ts (o dashboard-client.ts en restaurantes),
// reusando exactamente los mismos persist/read/clear que ya expone su propio
// lib/auth-client.ts — este módulo nunca toca `window`/`localStorage` directo, así
// se puede probar con un store falso en vitest (entorno "node", sin DOM, ver
// vitest.config.ts) exactamente igual que el resto de este repo.
//
// Cómo se entera el Shell de cada vertical de que la sesión ya no se pudo salvar:
// un CustomEvent en `window` (`SESSION_EXPIRED_EVENT`), NUNCA un callback inyectado
// aquí — fetchJson/sendJson de cada admin-client.ts deben conservar EXACTAMENTE su
// firma actual (mismo criterio del hallazgo: "sin romper su firma actual para los
// llamadores"), así que no hay ningún parámetro nuevo por donde un Shell pudiera
// pasarle su `onRequireLogin`. Cada Shell (RestaurantesShell.tsx) se suscribe a
// este evento en un `useEffect` y llama a su `onRequireLogin` ya existente — ver
// comentario en cada Shell.

// Del barril de arranque, no del completo: este archivo entra en el primer chunk (App -> auth-client) y el completo sumaba 76 KB gzip a toda ruta.
import { idiomaActivo } from "@atiende/ui/arranque";

/** Los dos avisos que salen de aquí llegan a la persona: van en el idioma de la consola. */
const aviso = (es: string, en: string): string => (idiomaActivo() === "en" ? en : es);
const sinConexion = (): string => aviso("Sin conexión con Atiende. Revisa tu internet e inténtalo de nuevo.", "Can't reach Atiende. Check your connection and try again.");

/** Forma mínima de una sesión que este módulo sabe refrescar — el shape real
 * (`LoginSession` de apps/web/src/lib/auth-client.ts y de cada
 * verticals/<vertical>/lib/auth-client.ts) siempre trae también `email` y
 * `organizations`, pero este módulo nunca los toca: la respuesta de POST
 * /auth/refresh es la MISMA `issueSession()` que login (ver apps/api/src/routes/
 * auth.ts), así que sustituye la sesión completa, nunca hace merge campo a campo. */
export interface AuthedSession {
  readonly token: string;
  readonly refreshToken: string;
}

/** Cómo leer/guardar/borrar la sesión persistida de UNA vertical concreta —
 * `admin-client.ts` de cada vertical construye esto reusando literalmente sus
 * `persistXSession`/`readPersistedXSession`/`clearXSession` ya existentes (mismo
 * `SessionStorageLike`/`window.localStorage` que ya usa su Shell), no una capa de
 * almacenamiento nueva. */
export interface AuthedSessionStore<S extends AuthedSession> {
  read(): S | null;
  persist(session: S): void;
  clear(): void;
}

export interface AuthedFetchContext<S extends AuthedSession> {
  /** Identifica la vertical dueña de esta sesión en el `detail` del evento
   * `SESSION_EXPIRED_EVENT` — un Shell solo
   * reacciona al session-expired de su propia vertical. */
  readonly vertical: string;
  readonly store: AuthedSessionStore<S>;
  /** Path (relativo a `apiBaseUrl`) del endpoint de refresh de ESTA sesión —
   * `"/auth/refresh"` (el default si se omite) para el staff, con el JWT
   * genérico de `@atiende/core-auth`. Una identidad NO-staff con su
   * propio JWT/secreto pasa aquí su
   * propio path en vez de forzar un endpoint que no existe para ella — opcional y
   * aditivo, ningún caller existente lo pasa hoy, así que su comportamiento no
   * cambia. */
  readonly refreshPath?: string;
}

/** Nombre del evento que dispara este módulo en `window` cuando un refresh falla (o
 * no hay sesión que refrescar) — cada Shell se suscribe con
 * `window.addEventListener(SESSION_EXPIRED_EVENT, ...)` y llama a su
 * `onRequireLogin` ya existente. Exportado como constante (no inline) para que
 * Shell y este módulo nunca puedan desincronizarse en el nombre del string. */
export const SESSION_EXPIRED_EVENT = "atiende:session-expired";

/** Forma mínima de almacenamiento que necesita este módulo — estructuralmente
 * idéntica a `SessionStorageLike` de apps/web/src/lib/auth-client.ts y de cada
 * verticals/<vertical>/lib/auth-client.ts (TypeScript los unifica por forma; no
 * hace falta importar el tipo de ahí, y este archivo tampoco puede nombrar
 * `Storage` de DOM — ver comentario de `defaultBrowserStorage`). */
export interface MinimalStorage {
  setItem(key: string, value: string): void;
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

/** `localStorage` del navegador real cuando existe (`globalThis === window` ahí,
 * ver comentario de `notifySessionExpired` sobre por qué nunca se nombra `window`
 * en este archivo), o `null` en cualquier entorno sin DOM real (el "node" de
 * vitest incluido). Cada `admin-client.ts`/`dashboard-client.ts` de vertical la usa
 * SOLO para construir su `AuthedFetchContext` por defecto (el que usan los
 * callers que nunca pasan uno explícito) — un test que sí quiere ejercitar el
 * mecanismo de refresh pasa su propio store falso en vez de depender de esto. */
export function defaultBrowserStorage(): MinimalStorage | null {
  const target = globalThis as { localStorage?: MinimalStorage };
  return target.localStorage ?? null;
}

export interface SessionExpiredEventDetail {
  readonly vertical: string;
}

/** Lanzado por `withAuthRefresh` cuando el 401 original no se pudo recuperar (sin
 * sesión que refrescar, o el refresh mismo respondió no-ok/reventó de red) —
 * DESPUÉS de limpiar la sesión persistida y disparar `SESSION_EXPIRED_EVENT`. Los
 * `fetchJson`/`sendJson` de cada vertical lo dejan propagar tal cual (no lo
 * reenvuelven en su propio `XAdminError`): el Shell ya está a punto de desmontar
 * este árbol vía `onRequireLogin`, así que el mensaje exacto rara vez llega a
 * pintarse, pero sigue siendo un `Error` real con `.message` legible por si algún
 * caller lo captura antes de que la navegación ocurra. */
export class SessionExpiredError extends Error {
  constructor(message = aviso("Tu sesión expiró. Vuelve a iniciar sesión.", "Your session expired. Sign in again.")) {
    super(message);
    this.name = "SessionExpiredError";
  }
}

/** `globalThis` (nunca el identificador `window`) a propósito: este archivo es un
 * `.ts` plano incluido también por el `tsconfig.json` RAÍZ del monorepo (el
 * include recursivo bajo `apps/*` hacia archivos `.ts`, `"lib": ["ES2023"]`, SIN
 * `"DOM"` — a diferencia de apps/web/tsconfig.json, que sí trae DOM para los
 * `.tsx`), así que el nombre `window`/el tipo `Storage` no existen ahí — el mismo
 * motivo por el que cada
 * `persistXSession`/`readPersistedXSession` de lib/auth-client.ts recibe un
 * `SessionStorageLike` inyectado en vez de tocar `window.localStorage` directo. En
 * un navegador real `globalThis === window`, así que esto dispara el evento real;
 * en el entorno "node" de vitest (ver vitest.config.ts) `globalThis.dispatchEvent`
 * simplemente no existe y la función no hace nada — cubre tanto los tests (que de
 * todas formas siempre inyectan su propio `AuthedFetchContext` de prueba) como
 * cualquier entorno sin DOM, mismo criterio best-effort que `logout()` de
 * apps/web/src/lib/auth-client.ts. */
function notifySessionExpired(vertical: string): void {
  const target = globalThis as { dispatchEvent?: (event: Event) => boolean };
  if (typeof target.dispatchEvent !== "function") return;
  target.dispatchEvent(new CustomEvent<SessionExpiredEventDetail>(SESSION_EXPIRED_EVENT, { detail: { vertical } }));
}

function looksLikeFreshSession(value: unknown): value is AuthedSession {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.token === "string" && candidate.token.length > 0 && typeof candidate.refreshToken === "string" && candidate.refreshToken.length > 0;
}

/** No se pudo renovar AHORA (sin red, servidor caído o demasiadas peticiones): la sesión sigue siendo válida y no se borra. */
export class SessionRefreshUnavailableError extends Error {
  constructor(message = sinConexion()) {
    super(message);
    this.name = "SessionRefreshUnavailableError";
  }
}

type ResultadoRefresh<S> = { readonly tipo: "ok"; readonly sesion: S } | { readonly tipo: "vencida" } | { readonly tipo: "no_disponible" };

/** POST {apiBaseUrl}/auth/refresh. Nunca lanza. Solo un «no» del servidor vence la sesión; una falla de red, un 429 o un 5xx no dicen nada de ella. */
async function tryRefresh<S extends AuthedSession>(fetchImpl: typeof fetch, apiBaseUrl: string, refreshToken: string, refreshPath: string): Promise<ResultadoRefresh<S>> {
  try {
    const res = await fetchImpl(`${apiBaseUrl}${refreshPath}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return { tipo: res.status === 429 || res.status >= 500 ? "no_disponible" : "vencida" };
    const body: unknown = await res.json().catch(() => null);
    return looksLikeFreshSession(body) ? { tipo: "ok", sesion: body as S } : { tipo: "vencida" };
  } catch {
    return { tipo: "no_disponible" };
  }
}

/** Renovaciones en curso por refresh token: varias consultas que vencen a la vez comparten UNA (el servidor limita cuántas acepta). */
const renovando = new Map<string, Promise<ResultadoRefresh<AuthedSession>>>();
/** Access tokens que esta página ya sabe vencidos. Las pantallas conservan el token con que se montaron: sin esto, cada consulta repetía el 401 y renovaba. */
const vencidos = new Set<string>();

/**
 * Ejecuta `peticion(token)`. Si responde 401 renueva la sesión UNA vez y reintenta una sola vez:
 *
 * - Un token que ya se sabe vencido no se vuelve a mandar: se usa el de la sesión persistida.
 * - Si otra consulta (u otra pestaña) ya renovó, se usa ese token sin pedir otra renovación.
 * - Si el servidor rechaza la renovación, o no hay sesión que renovar: limpia la sesión, dispara `SESSION_EXPIRED_EVENT` y lanza `SessionExpiredError`.
 * - Si la renovación no se pudo pedir (red, 429, 5xx): conserva la sesión y lanza `SessionRefreshUnavailableError`; el siguiente intento la renueva.
 *
 * El segundo intento se devuelve sea cual sea su resultado: nunca hay bucle.
 */
export async function withAuthRefresh<S extends AuthedSession>(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  ctx: AuthedFetchContext<S>,
  currentToken: string,
  peticion: (token: string) => Promise<Response>,
): Promise<Response> {
  // Sin red, `fetch` lanza un `TypeError` con el texto del navegador («Failed to fetch», «Load failed»). Sigue siendo un `TypeError` (las colas sin
  // conexión lo reconocen así), pero con palabras que la persona entiende.
  const makeRequest = (token: string): Promise<Response> =>
    peticion(token).catch((err: unknown) => {
      throw err instanceof TypeError ? new TypeError(sinConexion(), { cause: err }) : err;
    });
  const usado = vencidos.has(currentToken) ? (ctx.store.read()?.token ?? currentToken) : currentToken;
  const first = await makeRequest(usado);
  if (first.status !== 401) return first;

  const previous = ctx.store.read();
  if (previous && previous.token !== usado && !vencidos.has(previous.token)) {
    vencidos.add(usado);
    const conElVigente = await makeRequest(previous.token);
    if (conElVigente.status !== 401) return conElVigente;
  }

  const refreshed = previous ? await renovar<S>(fetchImpl, apiBaseUrl, ctx, previous) : ({ tipo: "vencida" } as const);
  if (refreshed.tipo === "no_disponible") throw new SessionRefreshUnavailableError();
  if (refreshed.tipo === "vencida") {
    ctx.store.clear();
    notifySessionExpired(ctx.vertical);
    throw new SessionExpiredError();
  }
  vencidos.add(usado);
  vencidos.add(previous!.token);
  return makeRequest(refreshed.sesion.token);
}

function renovar<S extends AuthedSession>(fetchImpl: typeof fetch, apiBaseUrl: string, ctx: AuthedFetchContext<S>, previa: S): Promise<ResultadoRefresh<S>> {
  const ruta = ctx.refreshPath ?? "/auth/refresh";
  const llave = `${apiBaseUrl}${ruta}|${previa.refreshToken}`;
  const enCurso = renovando.get(llave) as Promise<ResultadoRefresh<S>> | undefined;
  if (enCurso) return enCurso;
  const nueva = tryRefresh<S>(fetchImpl, apiBaseUrl, previa.refreshToken, ruta)
    .then(async (r) => {
      if (r.tipo === "ok") {
        ctx.store.persist(r.sesion);
        return r;
      }
      // Otra pestaña renovó con el mismo refresh token (sirve una sola vez): se usa la sesión que ella guardó, dándole un momento para guardarla.
      for (let i = 0; i < 4; i++) {
        const guardada = ctx.store.read();
        if (guardada && guardada.refreshToken !== previa.refreshToken) return { tipo: "ok", sesion: guardada } as const;
        if (r.tipo === "vencida" || i === 3) break;
        await new Promise((listo) => setTimeout(listo, 250));
      }
      return r;
    })
    .finally(() => renovando.delete(llave));
  renovando.set(llave, nueva);
  return nueva;
}

/** `apiBaseUrl` se deriva del `url` completo que ya arma cada caller
 * (`${apiBaseUrl}/v1/...`, ver App.tsx: `API_BASE_URL` es un único origen sin path) en vez de pedirse como parámetro nuevo — es exactamente lo
 * mismo que ya usa Repartidor.tsx/App.tsx (`import.meta.env.VITE_API_BASE_URL`),
 * solo que reconstruido desde la URL ya resuelta para no romper la firma de
 * `fetchJson(fetchImpl, url, token)`. Si `url` no es una URL absoluta válida (no
 * debería pasar nunca: todo caller de este repo arma `url` a partir de
 * `apiBaseUrl`), `new URL()` lanza — se deja propagar tal cual, un `url` mal
 * formado es un bug del caller, no algo que este helper deba fingir manejar. */
export function apiBaseUrlFromRequestUrl(url: string): string {
  // En produccion el bundle se compila con VITE_API_BASE_URL="" (API en el mismo
  // origen via rewrites de Vercel): `url` llega relativa ("/v1/...") y
  // `new URL(url)` sin base lanzaba "Failed to construct 'URL': Invalid URL",
  // tumbando cada panel. Una URL relativa es mismo origen: base "" para que
  // `${apiBaseUrl}/auth/refresh` (tryRefresh) tambien salga relativa.
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return "";
  return new URL(url).origin;
}

/** Extrae el mensaje de error de una `Response` no-ok cuyo cuerpo trae `{ message }`
 * (forma real de los errores de GET, ver `Errors` de
 * apps/api/src/errors.ts) — nunca inventa un mensaje cuando el servidor ya mandó
 * uno. `fallback` (armado por el caller con la `url`/`status` reales) se usa solo
 * si el cuerpo no es JSON válido o no trae `message`. Cada admin-client.ts solo
 * decide con QUÉ subclase de Error propia lo envuelve. */
export async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { message?: string } | null;
  return body?.message ?? fallback;
}

/** Igual que `readErrorMessage`, pero para las rutas de escritura (POST/PATCH/
 * DELETE) cuyo cuerpo de error puede traer `message` O `error` (algunas rutas
 * viejas de este repo todavía usan `{ error }`, ver comentario de cada
 * admin-client.ts antes de esta consolidación) — mismo orden de fallback
 * (`message` primero) que ya usaban las 6 copias. */
export async function readWriteErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
  return body?.message ?? body?.error ?? fallback;
}
