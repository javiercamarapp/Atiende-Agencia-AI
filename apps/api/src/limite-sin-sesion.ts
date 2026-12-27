// El contador de topes de uso es un servicio externo (Redis) o, sin el, otra sesion de base: consultarlo con la conexion del request tomada la retiene
// mientras contesta, y son pocas para todas las cuentas. En una ruta con `dbSession` el tope se pide por aqui: primero devuelve la conexion y despues cuenta.
//
// La identidad no cambia: cada tramo se reabre con los mismos claims (rol, `auth.uid()` y RLS se aplican de nuevo; ver sesion-por-tramos.ts de @atiende/db).
// Lo leido o escrito antes queda confirmado, asi que se llama ANTES de escribir nada.
import type { Context } from "hono";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { rateLimit } from "@atiende/core-ratelimit";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { soltarSesionDelTodo } from "@atiende/db";
import type { DataChatRateLimiter } from "@atiende/agent-core/data-chat";

/** Lanza si la conexion sigue tomada: falta montar la ruta con `dbSession(motorPorTramos(...))`, o hay un savepoint a la mitad. */
export async function soltarParaContar(db: TenantDbSession | undefined): Promise<void> {
  if (db && !(await soltarSesionDelTodo(db))) throw new Error("tope de uso: la sesion de base sigue tomada (monta la ruta con motorPorTramos y cuenta antes de abrir un savepoint)");
}

/** `rateLimit` para una ruta con sesion de base: mismos topes, misma llave, sin retener la conexion. */
export async function rateLimitSinSesion(c: Context<CoreAuthHonoEnv>, ...args: Parameters<typeof rateLimit>): Promise<boolean> {
  await soltarParaContar(c.get("db"));
  return rateLimit(...args);
}

/** El limitador del Copiloto, que antes de contar devuelve la conexion de `db`. */
export function limitadorSinSesion(db: TenantDbSession, limitador: DataChatRateLimiter): DataChatRateLimiter {
  return {
    allow: async (...args) => {
      await soltarParaContar(db);
      return limitador.allow(...args);
    },
  };
}
