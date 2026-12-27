// Ata el flujo de Google al navegador que lo inicio: un valor aleatorio en una cookie HttpOnly y su huella dentro del `state` firmado. El callback solo sigue
// si la cookie de ESTE navegador corresponde.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";

const COOKIE = "atiende_oauth";
const VALOR_RE = /^[A-Za-z0-9_-]{43}$/;

const huella = (valor: string): string => createHash("sha256").update(valor).digest("base64url");

/** Deja la cookie y devuelve la huella para el `state`. Reusa la vigente: dos pestanas pueden iniciar el flujo a la vez. */
export function atarNavegador(c: Context, redirectBaseUrl: string): string {
  const previo = getCookie(c, COOKIE);
  const valor = previo && VALOR_RE.test(previo) ? previo : randomBytes(32).toString("base64url");
  setCookie(c, COOKIE, valor, { path: "/auth/google", httpOnly: true, sameSite: "Lax", secure: redirectBaseUrl.startsWith("https:"), maxAge: 15 * 60 });
  return huella(valor);
}

export function esElMismoNavegador(c: Context, esperada: string | undefined): boolean {
  const valor = getCookie(c, COOKIE);
  if (!esperada || !valor || !VALOR_RE.test(valor)) return false;
  const a = Buffer.from(huella(valor));
  const b = Buffer.from(esperada);
  return a.length === b.length && timingSafeEqual(a, b);
}
