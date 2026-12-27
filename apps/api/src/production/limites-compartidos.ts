// Topes de entrada compartidos entre instancias cuando no hay Redis (UPSTASH_REDIS_REST_*): los contadores viven en core.intento_acceso (migracion 0122).
// Nunca rechaza: si la base no responde a tiempo o no tiene la migracion, el limitador sigue con la memoria de la instancia, igual que antes.
import { createHash } from "node:crypto";
import { usarAlmacenCompartido } from "@atiende/core-ratelimit";
import type { ConteoCompartido } from "@atiende/core-ratelimit";
import type { TenancyEngine } from "@atiende/core-tenancy";

const ESPERA_MS = 1_200;
/** Tras un fallo (base sin migrar o saturada) se deja de intentar un rato: una entrada no debe esperar de mas en cada peticion. */
const PAUSA_MS = 60_000;

/** Ni correos ni IP llegan a la base: solo su huella. */
const huella = (llave: string): string => createHash("sha256").update(llave).digest("hex");

export function registrarLimitesCompartidos(engine: TenancyEngine, env: NodeJS.ProcessEnv = process.env, ahora: () => number = Date.now): void {
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) return usarAlmacenCompartido(null);
  let pausadoHasta = 0;

  async function intentar<T>(fn: () => Promise<T>): Promise<T | null> {
    if (ahora() < pausadoHasta) return null;
    let reloj: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([fn(), new Promise<never>((_, rechazar) => (reloj = setTimeout(() => rechazar(new Error("tiempo agotado")), ESPERA_MS)))]);
    } catch (err) {
      pausadoHasta = ahora() + PAUSA_MS;
      console.error(JSON.stringify({ level: "warn", evento: "limites_compartidos_no_disponibles", message: err instanceof Error ? err.message : String(err) }));
      return null;
    } finally {
      clearTimeout(reloj);
    }
  }

  usarAlmacenCompartido({
    contar: (llave, ventanaMs, { sumar, renovar }) =>
      intentar(() =>
        engine.withAppSession({ userId: null }, async (db): Promise<ConteoCompartido> => {
          const { rows } = await db.query<{ n: number; ms_desde_ultimo: string | number }>("select n, ms_desde_ultimo from core.intento_acceso_contar($1, $2, $3, $4);", [huella(llave), ventanaMs, sumar, renovar]);
          return { n: Number(rows[0]?.n ?? 0), msDesdeUltimo: Number(rows[0]?.ms_desde_ultimo ?? 0) };
        }),
      ),
    borrar: async (llave) => {
      await intentar(() => engine.withAppSession({ userId: null }, (db) => db.query("select core.intento_acceso_borrar($1);", [huella(llave)])));
    },
  });
}
