// Identifica al navegador que pide un codigo de acceso: un valor aleatorio firmado en una galleta HttpOnly. Los intentos y los topes cuentan contra el, asi que
// quien solo sabe el numero de otra persona no gasta sus codigos ni pausa su acceso.
import { createHmac, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { iguales, pseudonimo } from "./codigo.ts";

const GALLETA = "atiende_acceso";
const VALOR_RE = /^([A-Za-z0-9_-]{32})\.([0-9a-f]{64})$/;
const VIGENCIA_SEGUNDOS = 180 * 24 * 60 * 60;

const firma = (llave: Buffer, id: string): string => createHmac("sha256", llave).update(`galleta-dispositivo:${id}`).digest("hex");

/** Huella del dispositivo si trae una galleta firmada por este servidor; null si no trae o no es valida. */
export function dispositivoDe(c: Context, llave: Buffer): string | null {
  const partes = VALOR_RE.exec(getCookie(c, GALLETA) ?? "");
  if (!partes) return null;
  const [, id, mac] = partes as unknown as [string, string, string];
  return iguales(firma(llave, id), mac) ? pseudonimo(llave, "dispositivo", id) : null;
}

/** Reusa el identificador vigente o deja uno nuevo, y renueva la galleta. */
export function asegurarDispositivo(c: Context, llave: Buffer, segura: boolean): string {
  const vigente = dispositivoDe(c, llave) !== null ? (getCookie(c, GALLETA) as string).split(".")[0]! : null;
  const id = vigente ?? randomBytes(24).toString("base64url");
  setCookie(c, GALLETA, `${id}.${firma(llave, id)}`, { path: "/auth/login-telefono", httpOnly: true, sameSite: "Strict", secure: segura, maxAge: VIGENCIA_SEGUNDOS });
  return pseudonimo(llave, "dispositivo", id);
}
