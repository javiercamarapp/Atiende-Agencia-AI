// Lógica de login sin React — separada de Login.tsx a propósito para poder probarla
// con vitest en entorno "node" (sin DOM/testing-library, que este repo no tiene
// instalado todavía) mientras el componente solo la conecta a inputs/estado real.
// Llama a POST /auth/login de @atiende/core-auth (ver apps/api/src/routes/auth.ts) —
// JWT propio, reemplaza el magic-link/OAuth de Google de AdminLogin.tsx del origen
// (decisión ya tomada en el diseño Fase 1 §5: el Supabase de producción de
// restaurantes ya fue borrado, no hay usuarios reales de ese flujo que preservar).

import { lanzarSiPideSegundoFactor } from "./segundo-factor.ts";

export interface OrganizationSummary {
  readonly id: string;
  readonly slug: string;
  readonly nombre: string;
  readonly vertical: string;
  readonly rol: string;
  /** Diseno del panel de esta organizacion (`core.organization.diseno`, migraciones 0060/0076). Informativo: el web pinta el
   *  diseno nuevo para todas las organizaciones y ya no lo lee (unico interruptor: `VITE_DISENO_LEGADO=1` en el build). */
  readonly diseno?: string | null;
  /** Para reconocer el negocio al elegirlo. Solo vienen con dos o más cuentas y si se pudieron leer. */
  readonly logoUrl?: string | null;
  readonly sucursales?: number;
}

export interface LoginSession {
  readonly token: string;
  readonly refreshToken: string;
  readonly email: string;
  /** `core.staff_user.full_name` real -- opcional a propósito: una sesión vieja
   *  persistida en localStorage ANTES de este campo se sigue leyendo bien (nunca
   *  falla el parseo, ver `readPersistedSession`) pero simplemente no lo trae.
   *  Cualquier saludo debe caer a `email` cuando esté ausente/vacío (ver
   *  `apps/web/src/lib/greeting.ts`). */
  readonly fullName?: string;
  readonly organizations: readonly OrganizationSummary[];
}

export class LoginError extends Error {}

/** Entrada de `POST /auth/accept-invite` (ver `apps/api/src/routes/auth.ts`) para una cuenta nueva. Vive junto a `login` porque el servidor
 * devuelve exactamente la misma forma de sesión. */
export interface AcceptInviteInput {
  readonly token: string;
  readonly fullName: string;
  readonly password: string;
}

export function validateAcceptInviteForm(input: AcceptInviteInput): string | null {
  if (!input.token.trim()) return "Falta el código de invitación: abre el enlace del correo.";
  if (!input.fullName.trim()) return "Escribe tu nombre completo.";
  if (input.password.length < 8) return "La contraseña debe tener al menos 8 caracteres.";
  return null;
}

/** El correo invitado ya tiene cuenta y falta entrar con ella (`sin_sesion`), se entró con otra (`otra_cuenta`) o ya es del equipo (`ya_miembro`). */
export type MotivoInvitacion = "sin_sesion" | "otra_cuenta" | "ya_miembro";
export class InvitacionNoAceptadaError extends LoginError {
  constructor(
    readonly motivo: MotivoInvitacion,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

const MOTIVO_POR_CODIGO: Readonly<Record<string, MotivoInvitacion>> = {
  staff_invite_requiere_sesion: "sin_sesion",
  staff_invite_otra_cuenta: "otra_cuenta",
  staff_invite_ya_miembro: "ya_miembro",
};

async function errorDeInvitacion(res: Response): Promise<LoginError> {
  const body = (await res.json().catch(() => null)) as { code?: string; message?: string } | null;
  const mensaje = body?.message ?? "No se pudo aceptar la invitación. Intenta de nuevo en unos minutos.";
  const motivo = res.status === 401 ? "sin_sesion" : MOTIVO_POR_CODIGO[body?.code ?? ""];
  return motivo ? new InvitacionNoAceptadaError(motivo, mensaje) : new LoginError(mensaje);
}

function pedirInvitacion(fetchImpl: typeof fetch, apiBaseUrl: string, ruta: string, cuerpo: object, tokenSesion?: string): Promise<Response> {
  return fetchImpl(`${apiBaseUrl}/auth/accept-invite${ruta}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(tokenSesion ? { authorization: `Bearer ${tokenSesion}` } : {}) },
    body: JSON.stringify(cuerpo),
  });
}

export interface InvitacionConsultada {
  readonly cuenta: "nueva" | "existente";
  /** Enmascarado. */
  readonly correo: string;
  readonly organizacion: string;
  /** Rol en el restaurante. Ausente en un servidor anterior: la pantalla no lo dice. */
  readonly rol?: string;
  /** Nombres; `null` = todas; vacía o ausente = no se sabe. */
  readonly sucursales?: readonly string[] | null;
}

/** Qué hay detrás de un token vigente: si hay que crear la cuenta o entrar con la que ya existe. */
export async function consultarInvitacion(fetchImpl: typeof fetch, apiBaseUrl: string, token: string): Promise<InvitacionConsultada> {
  const res = await pedirInvitacion(fetchImpl, apiBaseUrl, "/consultar", { token: token.trim() });
  if (!res.ok) throw await errorDeInvitacion(res);
  return (await res.json()) as InvitacionConsultada;
}

/** `fetchImpl` inyectado (nunca `globalThis.fetch` directo) — mismo criterio que
 * `login` de arriba, para poder probar la lógica real de red con vitest sin DOM. */
export async function acceptInvite(fetchImpl: typeof fetch, apiBaseUrl: string, input: AcceptInviteInput): Promise<LoginSession> {
  const validationError = validateAcceptInviteForm(input);
  if (validationError) throw new LoginError(validationError);

  const res = await pedirInvitacion(fetchImpl, apiBaseUrl, "", { token: input.token.trim(), fullName: input.fullName.trim(), password: input.password });
  await lanzarSiPideSegundoFactor(res);
  if (!res.ok) throw await errorDeInvitacion(res);
  return (await res.json()) as LoginSession;
}

/** Acepta con la cuenta que ya tiene sesión abierta. El token de acceso dura minutos: si venció se renueva una vez; si tampoco se puede, `sin_sesion`.
 * Renovar gasta el refresh token anterior: `alRenovar` recibe la sesión nueva para guardarla aunque la invitación no se acepte. */
export async function aceptarInvitacionConSesion(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, sesion: LoginSession, alRenovar: (s: LoginSession) => void): Promise<LoginSession> {
  const cuerpo = { token: token.trim() };
  let res = await pedirInvitacion(fetchImpl, apiBaseUrl, "", cuerpo, sesion.token);
  if (res.status === 401) {
    const renovada = await fetchImpl(`${apiBaseUrl}/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: sesion.refreshToken }) });
    if (renovada.ok) {
      const nueva = (await renovada.json()) as LoginSession;
      alRenovar(nueva);
      res = await pedirInvitacion(fetchImpl, apiBaseUrl, "", cuerpo, nueva.token);
    }
  }
  if (!res.ok) throw await errorDeInvitacion(res);
  return (await res.json()) as LoginSession;
}

export function validateLoginForm(email: string, password: string): string | null {
  if (!email.trim()) return "Escribe tu correo.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Ese correo no parece válido.";
  if (!password) return "Escribe tu contraseña.";
  return null;
}

/** `fetchImpl` inyectado (nunca `globalThis.fetch` directo) — permite probar la
 * lógica real de red sin levantar un servidor ni depender de jsdom. */
export async function login(fetchImpl: typeof fetch, apiBaseUrl: string, email: string, password: string): Promise<LoginSession> {
  const validationError = validateLoginForm(email, password);
  if (validationError) throw new LoginError(validationError);

  const res = await fetchImpl(`${apiBaseUrl}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
  });

  if (res.status === 401) throw new LoginError("Correo o contraseña incorrectos.");
  await lanzarSiPideSegundoFactor(res);
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new LoginError(body?.message ?? "No puedes iniciar sesión todavía.");
  }
  if (!res.ok) throw new LoginError("No se pudo iniciar sesión. Intenta de nuevo en unos minutos.");

  return (await res.json()) as LoginSession;
}

/** Revoca el refresh token en el servidor. Best-effort a propósito: si la red falla, el logout local debe funcionar igual, así
 * que quien llama SIEMPRE ejecuta `clearSession` después. */
export async function logout(fetchImpl: typeof fetch, apiBaseUrl: string, refreshToken: string): Promise<void> {
  try {
    await fetchImpl(`${apiBaseUrl}/auth/logout`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    // Sin red, API caída, lo que sea — el logout LOCAL (borrar la sesión del
    // navegador) no depende de que este POST haya llegado, ver comentario de arriba.
  }
}

/** A dónde navegar tras un login exitoso: 0 organizaciones (staff sin asignar), 1 (entra directo) o 2+ (selector). El
 * repartidor va a su propio panel, porque el resumen de gestión le responde 403. */
export function decideLandingPath(session: LoginSession): string {
  // La sesión trae TODAS las membresías: se filtra por vertical ANTES de contar, igual que `shell/SeleccionarOrganizacion.tsx`.
  const deRestaurantes = session.organizations.filter((o) => o.vertical === "restaurantes");
  if (deRestaurantes.length === 0) return "/sin-organizacion";
  if (deRestaurantes.length === 1) {
    const org = deRestaurantes[0]!;
    if (org.rol === "repartidor") return `/restaurantes/${org.slug}/repartidor`;
    return `/restaurantes/${org.slug}`;
  }
  return "/seleccionar-organizacion";
}

/** Misma lógica que `decideLandingPath`, pero sin asumir "restaurantes" en el caso
 * de 1 sola organización: la usa `shell/AceptarInvitacion.tsx` (Fase 14, aceptar
 * invitación), donde SÍ se conoce el `vertical` real de la organización que trajo la
 * sesión (la invitación lo fijó), así que se usa ese en vez del hardcode que
 * `decideLandingPath` todavía tiene para el flujo de login.
 *
 * Vive aquí (junto a `decideLandingPath`, no en el componente) por el mismo motivo
 * que el resto de este archivo: poder probarla con vitest en entorno "node" sin
 * arrastrar JSX/react-router-dom al typecheck de un `.ts` de test (`tsc` con el
 * tsconfig raíz, que no trae `--jsx`, no puede resolver un import directo de un
 * `.tsx` — ver `apps/web/tsconfig.json` vs. `tsconfig.json` raíz).
 *
 * Hallazgo de auditoría (severidad ALTA, "2 puntos de entrada restantes con el bug
 * de landing-path para repartidor/staff invitado"): esta función copiaba el caso de
 * 1-sola-organización de `decideLandingPath` pero se dejó el chequeo de `org.rol` en
 * el camino — un repartidor (o cualquier rol no-gestor) que aceptaba su invitación
 * aterrizaba en el Dashboard de KPIs (protegido por MANAGER_ROLES) y recibía 403 sin
 * ningún enlace a su panel real en `/restaurantes/:slug/repartidor` (ver
 * Repartidor.tsx) — exactamente el mismo síntoma que `decideLandingPath` ya resuelve
 * para el flujo de login. Se generaliza igual: por ahora repartidor es un rol
 * exclusivo de restaurantes, pero el chequeo es por `org.rol`, no por vertical, para
 * no tener que tocar esta función el día que otra vertical sume su propio rol de
 * "solo panel operativo, sin dashboard de gestión". */
export function decideLandingPathForInvite(session: LoginSession): string {
  if (session.organizations.length === 0) return "/sin-organizacion";
  if (session.organizations.length === 1) {
    const org = session.organizations[0]!;
    if (org.rol === "repartidor") return `/${org.vertical}/${org.slug}/repartidor`;
    return `/${org.vertical}/${org.slug}`;
  }
  return "/seleccionar-organizacion";
}

/** A dónde navegar al elegir una organización de la lista en
 * `shell/SeleccionarOrganizacion.tsx` — mismo criterio de rol que
 * `decideLandingPath`/`decideLandingPathForInvite` de arriba, y vive aquí por el
 * mismo motivo (ver el comentario de `decideLandingPathForInvite`): probarla con
 * vitest sin arrastrar JSX al typecheck de un `.ts` de test.
 *
 * Hallazgo de auditoría (severidad ALTA, "2 puntos de entrada restantes con el bug
 * de landing-path para repartidor/staff invitado"): `SeleccionarOrganizacionPage`
 * navegaba siempre a `/<vertical>/<slug>` (el Dashboard de KPIs) sin importar el rol
 * de la organización elegida — un repartidor con 2+ organizaciones de restaurantes
 * que escogía aquí terminaba igual en un 403 (MANAGER_ROLES), en vez de en su panel
 * real `/restaurantes/:slug/repartidor` (ver Repartidor.tsx). */
export function decideOrganizacionSeleccionadaPath(vertical: string, org: OrganizationSummary): string {
  if (org.rol === "repartidor") return `/${vertical}/${org.slug}/repartidor`;
  return `/${vertical}/${org.slug}`;
}

export interface SessionStorageLike {
  setItem(key: string, value: string): void;
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

// El negocio que se abrió la última vez en este equipo, por id: un dato de comodidad, sin nombre ni correo. Uno que ya no está en la sesión se ignora.
const ULTIMO_NEGOCIO_KEY = "atiende.negocio.ultimo";

export function recordarNegocio(storage: SessionStorageLike, id: string): void {
  try {
    storage.setItem(ULTIMO_NEGOCIO_KEY, id);
  } catch {
    // Sin espacio o en modo privado: solo se pierde el orden sugerido.
  }
}

/** Los negocios con el último usado al frente; `ultimo` es su id, o `null` si no hay ninguno que recordar. */
export function ordenarPorUltimoUsado(storage: SessionStorageLike, organizaciones: readonly OrganizationSummary[]): { readonly organizaciones: readonly OrganizationSummary[]; readonly ultimo: string | null } {
  const id = storage.getItem(ULTIMO_NEGOCIO_KEY);
  const ultimo = organizaciones.find((o) => o.id === id);
  return ultimo ? { organizaciones: [ultimo, ...organizaciones.filter((o) => o !== ultimo)], ultimo: ultimo.id } : { organizaciones, ultimo: null };
}

// Invitación a medias: la persona se fue a iniciar sesión (Google o el enlace del correo, que puede abrirse en otra pestaña) y debe volver a ella.
const INVITACION_KEY = "atiende.invitacion.pendiente";
/** Más que los 15 minutos del enlace de acceso; menos que lo que alguien tarda en olvidar que la dejó abierta. */
const INVITACION_VIGENCIA_MS = 60 * 60_000;

export function guardarInvitacionPendiente(storage: SessionStorageLike, token: string, ahora = Date.now()): void {
  storage.setItem(INVITACION_KEY, JSON.stringify({ token, hasta: ahora + INVITACION_VIGENCIA_MS }));
}

export function leerInvitacionPendiente(storage: SessionStorageLike, ahora = Date.now()): string | null {
  try {
    const v = JSON.parse(storage.getItem(INVITACION_KEY) ?? "null") as { token?: unknown; hasta?: unknown } | null;
    if (typeof v?.token === "string" && typeof v.hasta === "number" && v.hasta > ahora) return v.token;
  } catch {
    // Valor ilegible: se descarta abajo.
  }
  storage.removeItem(INVITACION_KEY);
  return null;
}

export function olvidarInvitacionPendiente(storage: SessionStorageLike): void {
  storage.removeItem(INVITACION_KEY);
}

const ENTRADA_KEY = "atiende.entrada.pedida";
/** Lo que tarda como mucho en volver quien pidió entrar aquí: el enlace por correo vale 15 minutos y el registro con Google, algo más. */
const ENTRADA_VIGENCIA_MS = 60 * 60_000;

/** Se llama al pedir entrar DESDE este navegador (Google, enlace por correo, registro). El enlace de regreso no demuestra por sí solo quién lo pidió. */
export function marcarEntradaPedida(storage: SessionStorageLike, ahora = Date.now()): void {
  storage.setItem(ENTRADA_KEY, String(ahora + ENTRADA_VIGENCIA_MS));
}

/** `true` si el regreso corresponde a algo que se pidió aquí. Sin la marca (otro dispositivo, enlace ajeno) la pantalla dice qué cuenta abre y pregunta. */
export function entradaPedidaAqui(storage: SessionStorageLike, ahora = Date.now()): boolean {
  const hasta = Number(storage.getItem(ENTRADA_KEY) ?? 0);
  return hasta > ahora && hasta <= ahora + ENTRADA_VIGENCIA_MS;
}

export function olvidarEntradaPedida(storage: SessionStorageLike): void {
  storage.removeItem(ENTRADA_KEY);
}

/** A dónde ir después de iniciar sesión: de vuelta a la invitación que quedó a medias o, si no hay, a `destino`. */
export function rutaTrasEntrar(storage: SessionStorageLike, destino: string): string {
  return leerInvitacionPendiente(storage) ? "/aceptar-invitacion" : destino;
}

const SESSION_KEY = "atiende.restaurantes.session";

export function persistSession(storage: SessionStorageLike, session: LoginSession): void {
  storage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function readPersistedSession(storage: SessionStorageLike): LoginSession | null {
  const raw = storage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LoginSession;
  } catch {
    storage.removeItem(SESSION_KEY);
    return null;
  }
}

export function clearSession(storage: SessionStorageLike): void {
  storage.removeItem(SESSION_KEY);
}
