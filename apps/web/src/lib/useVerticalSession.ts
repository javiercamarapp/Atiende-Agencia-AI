// Sesion unificada de un panel de vertical (PR-4 del plan de diseno-ux, 4.5).
//
// Antes cada *Shell.tsx repetia el mismo bloque: leer la sesion persistida,
// escuchar SESSION_EXPIRED_EVENT, cargar las sucursales, resolver la sucursal
// activa (persistida por organizacion), derivar organizacion y rol, y hacer
// logout. Aqui vive UNA vez; cada vertical solo aporta un `adaptador` con sus
// funciones propias (llave de sesion, endpoint de sucursales, persistencia de la
// sucursal elegida).
//
// El rol que devuelve es COSMETICO (ocultar controles): la autorizacion real es
// siempre del servidor.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SESSION_EXPIRED_EVENT } from "./authed-fetch.ts";
import type { SessionExpiredEventDetail } from "./authed-fetch.ts";
import type { LoginSession, SessionStorageLike } from "./auth-client.ts";

export interface VerticalBranch {
  readonly propertyId: string;
  readonly name: string;
}

export interface VerticalSessionAdapter<B extends VerticalBranch = VerticalBranch> {
  /** Identificador de la vertical: filtra SESSION_EXPIRED_EVENT de otras verticales abiertas. */
  readonly vertical: string;
  readonly readSession: (storage: SessionStorageLike) => LoginSession | null;
  readonly clearSession: (storage: SessionStorageLike) => void;
  readonly logout: (fetchImpl: typeof fetch, apiBaseUrl: string, refreshToken: string) => Promise<void>;
  readonly fetchBranches: (fetchImpl: typeof fetch, apiBaseUrl: string, token: string, orgSlug: string) => Promise<readonly B[]>;
  readonly readPropertyId: (storage: SessionStorageLike, orgSlug: string) => string | null;
  readonly persistPropertyId: (storage: SessionStorageLike, orgSlug: string, propertyId: string) => void;
  readonly resolveActivePropertyId: (branches: readonly B[], selected: string | null) => string | null;
  /** Sin sesión guardada al abrir la página: intenta obtenerla de la consola de plataforma (cuentas propias). `null` = a iniciar sesión. */
  readonly recuperarSesion?: (fetchImpl: typeof fetch, apiBaseUrl: string, storage: SessionStorageLike, orgSlug: string) => Promise<LoginSession | null>;
}

export interface UseVerticalSessionOptions<B extends VerticalBranch> {
  readonly adapter: VerticalSessionAdapter<B>;
  readonly apiBaseUrl: string;
  readonly orgSlug: string;
  /** `"vencida"`: la persona tenía sesión y caducó (el acceso lo dice); sin motivo, nunca entró o cerró sesión. */
  readonly onRequireLogin: (motivo?: "vencida") => void;
  /** Rol cuando la organizacion no aparece en la sesion. @default "staff" */
  readonly defaultRole?: string;
  /** Pantalla actual. Al cambiar se releen la sesión guardada y las sucursales SIN quitar lo que se ve: el marco sigue montado entre pantallas. */
  readonly ruta?: string;
}

/** `resolviendo`: leyendo la sesion persistida · `sin-sesion`: no hay sesion (ya se disparo onRequireLogin) · `cargando`: cargando sucursales ·
 * `sin-acceso`: la URL nombra una organizacion que no esta entre las de la sesion (no se pide nada de ella al servidor). */
export type VerticalSessionFase = "resolviendo" | "sin-sesion" | "sin-acceso" | "cargando" | "error" | "vacio" | "listo";

export interface VerticalSessionBase {
  readonly fase: VerticalSessionFase;
  /** Mensaje del fallo de carga de sucursales (solo con fase "error"). */
  readonly error: string | null;
  /** Vuelve a intentar la carga de sucursales tras un error. */
  readonly reintentar: () => void;
  readonly logout: () => Promise<void>;
  readonly loggingOut: boolean;
}

export interface VerticalSessionListo<B extends VerticalBranch> extends VerticalSessionBase {
  readonly fase: "listo";
  readonly session: LoginSession;
  readonly branches: readonly B[];
  readonly activeBranch: B;
  readonly propertyId: string;
  readonly selectBranch: (propertyId: string) => void;
  readonly orgId: string;
  readonly role: string;
  /** True si el rol de la sesion esta entre los permitidos (solo cosmetico; el servidor es la autoridad). */
  readonly hasRole: (allowed: Iterable<string>) => boolean;
}

type FasePendiente = Exclude<VerticalSessionFase, "listo" | "sin-acceso">;

/** La URL nombra una organizacion ajena: hay sesion (para mandar a la propia) pero ningun dato de la ajena. */
export interface VerticalSessionSinAcceso extends VerticalSessionBase {
  readonly fase: "sin-acceso";
  readonly session: LoginSession;
}

/** Una variante por fase (union discriminada real): al descartar cada `fase`, TypeScript estrecha hasta `VerticalSessionListo`. */
export type VerticalSessionPendiente = {
  [F in FasePendiente]: VerticalSessionBase & { readonly fase: F; readonly session: LoginSession | null };
}[FasePendiente];

export type VerticalSession<B extends VerticalBranch = VerticalBranch> = VerticalSessionListo<B> | VerticalSessionSinAcceso | VerticalSessionPendiente;

export function useVerticalSession<B extends VerticalBranch>({ adapter, apiBaseUrl, orgSlug, onRequireLogin, defaultRole = "staff", ruta }: UseVerticalSessionOptions<B>): VerticalSession<B> {
  const [session, setSession] = useState<LoginSession | null | undefined>(undefined);
  const [branches, setBranches] = useState<readonly B[] | null>(null);
  /** Lo último que devolvió el servidor (null = nada todavía). */
  const cargadas = useRef<readonly B[] | null>(null);
  // `null` hasta que el staff elige: se inicializa con la sucursal persistida de ESTA organizacion para que
  // sobreviva a una recarga y a un cambio de cuenta (cada cuenta monta su propio marco).
  const [selectedPropertyId, setSelectedPropertyId] = useState<string | null>(() => adapter.readPropertyId(window.localStorage, orgSlug));
  const [error, setError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [intento, setIntento] = useState(0);
  // Guarda sincrona: dos llamadas en el mismo tick (doble clic) verian ambas `loggingOut === false` en el closure.
  const cerrandoSesion = useRef(false);

  useEffect(() => {
    const s = adapter.readSession(window.localStorage);
    if (s || !adapter.recuperarSesion) {
      setSession(s);
      if (!s) onRequireLogin();
      return undefined;
    }
    let vivo = true;
    void adapter.recuperarSesion(fetch, apiBaseUrl, window.localStorage, orgSlug).then((recuperada) => {
      if (!vivo) return;
      setSession(recuperada);
      if (!recuperada) onRequireLogin();
    });
    return () => {
      vivo = false;
    };
    // Al abrir y en cada pantalla (el token pudo renovarse, o la sesión cerrarse en otra pestaña). Cerrar sesión no la vuelve a pedir.
  }, [adapter, ruta]);

  // fetchJson/sendJson de cada admin-client intentan un refresh ante un 401; si tambien falla disparan
  // SESSION_EXPIRED_EVENT en `window` (no son componentes React). Se filtra por vertical para no reaccionar
  // a la expiracion de otra vertical abierta en otra pestana.
  useEffect(() => {
    function handleSessionExpired(event: Event) {
      const detail = (event as CustomEvent<SessionExpiredEventDetail>).detail;
      if (detail?.vertical !== adapter.vertical) return;
      adapter.clearSession(window.localStorage);
      setSession(null);
      onRequireLogin("vencida");
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
  }, [adapter, onRequireLogin]);

  // Separacion de cuentas (defensa en profundidad; el servidor es la autoridad): con la lista de organizaciones de la sesion a la
  // mano, una URL de otra organizacion no dispara ninguna lectura de ella. Sesiones viejas sin lista se dejan al servidor.
  const ajena = Boolean(session && session.organizations.length > 0 && !session.organizations.some((o) => o.slug === orgSlug));

  useEffect(() => {
    if (!session || ajena) return;
    let cancelado = false;
    setError(null);
    (async () => {
      try {
        const list = await adapter.fetchBranches(fetch, apiBaseUrl, session.token, orgSlug);
        if (cancelado) return;
        // Misma lista = misma referencia: releerla al cambiar de pantalla no repinta ni vuelve a consultar lo que depende de ella.
        if (JSON.stringify(list) !== JSON.stringify(cargadas.current)) {
          cargadas.current = list;
          setBranches(list);
        }
      } catch (err) {
        // Con las sucursales a la vista, un fallo al releerlas no tira la pantalla: cada lectura de la página avisa lo suyo.
        if (!cancelado && cargadas.current === null) setError(err instanceof Error ? err.message : "No se pudieron cargar las sucursales.");
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [adapter, session, apiBaseUrl, orgSlug, intento, ajena]);

  const logout = useCallback(async () => {
    if (!session || cerrandoSesion.current) return;
    cerrandoSesion.current = true;
    setLoggingOut(true);
    // Logout limpio: la llamada real a /auth/logout es best-effort (red caida, token ya vencido): si falla, la
    // sesion local se limpia igual y se redirige al login; el error no se propaga (nadie lo atiende en un onClick).
    try {
      // La guardada: el refresh token cambia en cada renovación y el del estado puede ser uno ya gastado.
      await adapter.logout(fetch, apiBaseUrl, (adapter.readSession(window.localStorage) ?? session).refreshToken);
    } catch {
      // ignorado a proposito, ver arriba
    } finally {
      adapter.clearSession(window.localStorage);
      setSession(null);
      cerrandoSesion.current = false;
      setLoggingOut(false);
      onRequireLogin();
    }
  }, [adapter, apiBaseUrl, onRequireLogin, session]);

  const reintentar = useCallback(() => {
    setError(null);
    cargadas.current = null;
    setBranches(null);
    setIntento((n) => n + 1);
  }, []);

  const selectBranch = useCallback(
    (propertyId: string) => {
      setSelectedPropertyId(propertyId);
      adapter.persistPropertyId(window.localStorage, orgSlug, propertyId);
    },
    [adapter, orgSlug],
  );

  const org = useMemo(() => session?.organizations.find((o) => o.slug === orgSlug), [session, orgSlug]);
  const base = { error, reintentar, logout, loggingOut };

  if (session === undefined) return { ...base, fase: "resolviendo", session: null };
  if (!session) return { ...base, fase: "sin-sesion", session: null };
  if (ajena) return { ...base, fase: "sin-acceso", session };
  if (error) return { ...base, fase: "error", session };
  if (!branches) return { ...base, fase: "cargando", session };
  if (branches.length === 0) return { ...base, fase: "vacio", session };

  const propertyId = adapter.resolveActivePropertyId(branches, selectedPropertyId)!;
  const activeBranch = branches.find((b) => b.propertyId === propertyId)!;
  const role = org?.rol ?? defaultRole;
  return {
    ...base,
    fase: "listo",
    session,
    branches,
    activeBranch,
    propertyId,
    selectBranch,
    orgId: org?.id ?? "",
    role,
    hasRole: (allowed) => new Set(allowed).has(role),
  };
}
