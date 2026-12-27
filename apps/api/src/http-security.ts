// Port de restaurantes/supabase/functions/_shared/http-security.ts a Hono/Node — el
// contrato Fetch API `Request` es el mismo estándar web que usaba el origen en Deno,
// así que la lógica porta casi literal; solo `Deno.env.get(...)` se reemplaza por
// parámetros explícitos (ApiEnv, ya cargado por apps/api/src/env.ts) en vez de leer
// variables de entorno globales dentro de esta lógica.
import { isIP } from "node:net";
import { Errors } from "./errors.ts";

export function originAllowed(origin: string | null, allowed: readonly string[]): boolean {
  return origin === null || allowed.includes(origin);
}

export function constantTimeEqual(actual: string | null | undefined, expected: string | undefined): boolean {
  if (!actual || !expected) return false;
  const encoder = new TextEncoder();
  const actualBytes = encoder.encode(actual);
  const expectedBytes = encoder.encode(expected);
  const length = Math.max(actualBytes.length, expectedBytes.length);
  let difference = actualBytes.length ^ expectedBytes.length;
  for (let index = 0; index < length; index += 1) {
    difference |= (actualBytes[index] ?? 0) ^ (expectedBytes[index] ?? 0);
  }
  return difference === 0;
}

export function secretMatches(req: Request, header: string, expected: string): boolean {
  return constantTimeEqual(req.headers.get(header), expected);
}

/**
 * Gate de rutas internas de scheduler que ahora aceptan DOS formas de probar el
 * mismo secreto compartido (`expected`, el mismo valor que `ApiEnv.internalSecret`):
 *
 *   1. `x-atiende-internal-secret: <secreto>` — invocación manual/curl/tests, el
 *      mecanismo que ya existía (ver `secretMatches` de arriba).
 *   2. `Authorization: Bearer <secreto>` — Vercel Cron Jobs NO permiten configurar
 *      headers custom en `vercel.json` (solo `path`/`schedule`); lo único que Vercel
 *      agrega automáticamente a la request GET que dispara es
 *      `Authorization: Bearer $CRON_SECRET` cuando esa env var existe en el proyecto
 *      (ver https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs).
 *      Por eso el operador debe configurar `CRON_SECRET` en Vercel con EL MISMO
 *      valor que `INTERNAL_SECRET` — nunca se introduce un segundo secreto en
 *      código, solo se acepta la forma en que el scheduler externo puede mandarlo.
 *
 * Ninguna de las dos formas se vuelve obligatoria: un curl manual sigue funcionando
 * exactamente igual que antes con el header custom, sin tocar `Authorization`.
 *
 * Usada por todas las rutas internas de cron (email-dispatch, whatsapp-dispatch, ...):
 * mismo problema, mismo secreto compartido, una sola función.
 */
export function internalOrCronSecretMatches(req: Request, expected: string): boolean {
  if (secretMatches(req, "x-atiende-internal-secret", expected)) return true;
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return false;
  return constantTimeEqual(auth.slice("Bearer ".length), expected);
}

/**
 * Hallazgo de revisión real (ronda r5, bloqueante 1 del PR #167): esta función
 * confiaba PRIMERO en `cf-connecting-ip` asumiendo un proxy Cloudflare delante
 * de Vercel -- verificado contra el código real, NO es el caso (`vercel.json`
 * no tiene ninguna evidencia de Cloudflare, el despliegue es Vercel directo).
 * Un header que el propio cliente puede escribir libremente y que Vercel deja
 * pasar intacto hasta el handler NO es una fuente de identidad para un
 * rate-limit evaluado ANTES de cualquier prueba de identidad (ver
 * `routes/billing.ts`, límite pre-firma de Stripe): cualquiera sin
 * credenciales podía (a) evadir el límite rotando `cf-connecting-ip` en cada
 * request, o (b) escribir la IP de un tercero legítimo para agotarle su
 * propio cupo (denegación de servicio dirigida).
 *
 * Fuente por defecto: el ÚLTIMO salto de `X-Forwarded-For` -- es el único que
 * un caller sin acceso a la red de Vercel no puede fabricar (Vercel APPENDA la
 * IP real del cliente al final de la cadena que reenvía al handler, sin
 * importar qué haya escrito el cliente antes; ver
 * https://vercel.com/docs/edge-network/headers#x-forwarded-for), con
 * `X-Real-IP` (también inyectado por Vercel, nunca por el cliente) como
 * respaldo. `cf-connecting-ip` NUNCA se usa por defecto -- solo si un
 * operador declara explícitamente, vía `TRUSTED_PROXY_IP_HEADER`, qué proxy
 * confiable está de verdad delante de Vercel (p. ej. si en el futuro se pone
 * Cloudflare enfrente de este despliegue); la sola PRESENCIA del header nunca
 * lo activa.
 */
const TRUSTED_PROXY_IP_HEADER = process.env.TRUSTED_PROXY_IP_HEADER?.trim().toLowerCase() || null;

/** Una red IPv6 domestica o movil entrega un /64 entero al mismo cliente: el tope se cuenta por ese prefijo, no por cada una de sus direcciones. IPv4 (y la
 *  IPv4 escrita como `::ffff:a.b.c.d`) se usa completa. */
export function ipParaTope(ip: string): string {
  const limpia = ip.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0]!;
  const mapeada = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(limpia);
  if (mapeada) return mapeada[1]!;
  if (isIP(limpia) !== 6) return ip;
  const [izquierda = "", derecha] = limpia.split("::");
  const grupos = izquierda === "" ? [] : izquierda.split(":");
  if (derecha !== undefined) {
    // Una IPv4 embebida al final ocupa dos grupos.
    const cola = derecha === "" ? [] : derecha.split(":");
    const ancho = cola.length + (cola.at(-1)?.includes(".") ? 1 : 0);
    while (grupos.length + ancho < 8) grupos.push("0");
    grupos.push(...cola);
  }
  return `${grupos.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export function requestActor(req: Request, secondary = ""): string {
  const trustedProxyIp = TRUSTED_PROXY_IP_HEADER ? req.headers.get(TRUSTED_PROXY_IP_HEADER)?.trim() : undefined;
  const forwarded = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  return `${ipParaTope(trustedProxyIp || forwarded || realIp || "unknown")}:${secondary.slice(0, 128)}`;
}

/** Lee el body crudo (texto) con un límite explícito de bytes — mismo candado que
 * `readJsonCapped` (content-length declarado Y tamaño real, por si el header
 * miente), reutilizado también por rutas que reciben texto plano en vez de JSON
 * (p. ej. un CSV o un XML crudo). */
export async function readTextCapped(req: Request, maxBytes: number): Promise<string> {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (!Number.isFinite(length) || length < 0 || length > maxBytes) {
    throw Errors.payloadTooLarge();
  }
  const raw = await req.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    throw Errors.payloadTooLarge();
  }
  return raw;
}

/** Lee y parsea JSON con un límite explícito de bytes — port literal de readJson. */
export async function readJsonCapped<T = unknown>(req: Request, maxBytes = 64 * 1024): Promise<T> {
  const raw = await readTextCapped(req, maxBytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw Errors.validation("JSON inválido");
  }
  // `null` es JSON valido pero cualquier handler que lea una propiedad del cuerpo lanzaria TypeError
  // (500, y el proveedor reintenta). Un cuerpo `null` nunca es una entrada valida de ninguna ruta.
  if (parsed === null) throw Errors.validation("El cuerpo JSON no puede ser null");
  return parsed as T;
}
