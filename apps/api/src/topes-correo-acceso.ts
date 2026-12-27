// Topes comunes de los correos que cualquiera puede pedir sin sesion (enlace de acceso, restablecer contrasena, registro).
import type { Context } from "hono";
import { rateLimit } from "@atiende/core-ratelimit";
import { Errors } from "./errors.ts";
import { requestActor } from "./http-security.ts";

const VENTANA_MS = 15 * 60_000;
/** Holgado para un local entero detras del mismo wifi. */
const MAX_POR_IP = 30;
const MAX_POR_DESTINATARIO = 5;

/** Peticiones por IP, sin importar el correo que pidan: 429 igual exista o no la cuenta. */
export async function limitarCorreosPorIp(c: Context): Promise<void> {
  if (await rateLimit(`auth:correo-acceso-ip:${requestActor(c.req.raw)}`, MAX_POR_IP, VENTANA_MS, { category: "auth:password-reset" })) return;
  throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");
}

/**
 * ¿Todavia se le puede mandar otro correo de este tipo a esa direccion? Cuenta por destinatario, desde cualquier IP. Con el tope agotado se responde lo
 * de siempre y no se manda nada: los enlaces ya enviados siguen sirviendo.
 */
export async function destinatarioConCupo(tipo: "enlace" | "restablecer" | "registro", correo: string): Promise<boolean> {
  return rateLimit(`auth:correo-acceso:${tipo}:${correo}`, MAX_POR_DESTINATARIO, VENTANA_MS, { category: "auth:password-reset" });
}
