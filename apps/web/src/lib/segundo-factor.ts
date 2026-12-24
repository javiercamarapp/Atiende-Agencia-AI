// Segundo paso del inicio de sesión. Cuando la cuenta tiene la verificación en dos pasos activa, cualquier entrada (enlace, Google, contraseña, celular,
// invitación) responde 403 `second_factor_required` con un reto de 5 minutos; se canjea aquí con el código de la app o uno de recuperación.
// El reto vive solo en memoria: recargar la página obliga a empezar de nuevo.
import type { LoginSession } from "./auth-client.ts";
import { readErrorMessage } from "./authed-fetch.ts";

/** Un código de la app (6 dígitos) o uno de recuperación. */
export type SegundoFactor = { readonly code: string } | { readonly backupCode: string };

/** Reconoce lo que escribió la persona; `null` = no tiene forma de código. */
export function leerSegundoFactor(texto: string): SegundoFactor | null {
  const limpio = texto.replace(/\s+/gu, "");
  if (/^\d{6}$/u.test(limpio)) return { code: limpio };
  return /^[A-Za-z0-9]{5}-?[A-Za-z0-9]{5}$/u.test(limpio) ? { backupCode: limpio } : null;
}

/** El servidor reconoció a la persona pero pide su segundo factor: no hay sesión todavía. */
export class SegundoFactorRequerido extends Error {
  constructor(readonly reto: string) {
    super("second_factor_required");
    this.name = "SegundoFactorRequerido";
  }
}

/** Si la respuesta de una entrada es el reto, lo lanza; si no, no hace nada (y deja el cuerpo sin leer para quien llama). */
export async function lanzarSiPideSegundoFactor(res: Response): Promise<void> {
  if (res.status !== 403) return;
  const cuerpo = (await res
    .clone()
    .json()
    .catch(() => null)) as { code?: unknown; reto?: unknown } | null;
  if (cuerpo?.code === "second_factor_required" && typeof cuerpo.reto === "string") throw new SegundoFactorRequerido(cuerpo.reto);
}

export type ResultadoSegundoFactor =
  | { readonly tipo: "ok"; readonly session: LoginSession }
  /** `vencido`: el reto ya no sirve, hay que volver a iniciar sesión. `bloqueado`: demasiados fallos. `incorrecto`: puede reintentar. */
  | { readonly tipo: "incorrecto" }
  | { readonly tipo: "vencido" }
  | { readonly tipo: "bloqueado" }
  | { readonly tipo: "error"; readonly mensaje: string };

export async function canjearReto(fetchImpl: typeof fetch, apiBaseUrl: string, reto: string, factor: SegundoFactor): Promise<ResultadoSegundoFactor> {
  try {
    const res = await fetchImpl(`${apiBaseUrl.replace(/\/$/, "")}/auth/second-factor`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reto, ...factor }) });
    if (res.ok) return { tipo: "ok", session: (await res.json()) as LoginSession };
    if (res.status === 422) return { tipo: "incorrecto" };
    if (res.status === 410) return { tipo: "vencido" };
    if (res.status === 429) return { tipo: "bloqueado" };
    return { tipo: "error", mensaje: await readErrorMessage(res, "") };
  } catch {
    return { tipo: "error", mensaje: "" };
  }
}
