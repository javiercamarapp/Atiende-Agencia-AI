// Repositorio de restaurantes de produccion: el de Postgres y, con GOOGLE_MAPS_API_KEY, los km reales de la ruta para cobrar el envio.
// Sin la llave el envio se cobra con la estimacion por calles (`FACTOR_CALLES`).
//
// Cada medicion es una llamada de PAGO con la unica llave de la plataforma: hay un tope por dia (`GOOGLE_ROUTES_MAX_DIA`, 1,000 por omision, compartido entre
// instancias con el mismo limitador que el resto). Al llegar al tope, o si no se puede contar, no se mide y se usa la estimacion: nadie se queda sin cotizar.
import { rateLimit } from "@atiende/core-ratelimit";
import { crearMedidorRutaGoogle, PostgresRestaurantesRepository } from "@atiende/domain-restaurantes";
import type { MedirRutaKm } from "@atiende/domain-restaurantes";

type Sesion = ConstructorParameters<typeof PostgresRestaurantesRepository>[0];

export const RUTAS_POR_DIA_POR_OMISION = 1_000;

export function topeDeRutasPorDia(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.GOOGLE_ROUTES_MAX_DIA);
  return Number.isInteger(n) && n > 0 ? n : RUTAS_POR_DIA_POR_OMISION;
}

export function conTopeDiario(medir: MedirRutaKm, maximo: number, permitir: (llave: string, maximo: number, ventanaMs: number) => Promise<boolean>, alTope: () => void = () => undefined): MedirRutaKm {
  return async (origen, destino) => {
    if (await permitir("mapas:rutas:plataforma", maximo, 24 * 60 * 60_000).catch(() => false)) return medir(origen, destino);
    alTope();
    return null;
  };
}

export function nuevoRepoRestaurantes(db: Sesion): PostgresRestaurantesRepository {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) return new PostgresRestaurantesRepository(db);
  const medir = crearMedidorRutaGoogle({ apiKey, alFallar: (motivo) => console.warn(`[envio] Google Routes no midió la ruta (${motivo}); se usa la estimación`) });
  return new PostgresRestaurantesRepository(db, {
    medirRutaKm: conTopeDiario(medir, topeDeRutasPorDia(), (llave, maximo, ventanaMs) => rateLimit(llave, maximo, ventanaMs, { category: "mapas:rutas" }), () => console.warn("[envio] tope diario de mediciones de ruta alcanzado; se usa la estimación")),
  });
}
