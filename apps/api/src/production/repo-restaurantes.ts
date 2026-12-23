// Repositorio de restaurantes de produccion: el de Postgres y, con GOOGLE_MAPS_API_KEY, los km reales de la ruta para cobrar el envio.
// Sin la llave el envio se cobra con la estimacion por calles (`FACTOR_CALLES`).
import { crearMedidorRutaGoogle, PostgresRestaurantesRepository } from "@atiende/domain-restaurantes";

type Sesion = ConstructorParameters<typeof PostgresRestaurantesRepository>[0];

export function nuevoRepoRestaurantes(db: Sesion): PostgresRestaurantesRepository {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) return new PostgresRestaurantesRepository(db);
  return new PostgresRestaurantesRepository(db, {
    medirRutaKm: crearMedidorRutaGoogle({ apiKey, alFallar: (motivo) => console.warn(`[envio] Google Routes no midió la ruta (${motivo}); se usa la estimación`) }),
  });
}
