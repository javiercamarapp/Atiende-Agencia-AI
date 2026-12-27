// Sucursales activas de una o varias cuentas, con el logo de cada una: para reconocer una cuenta por su cara (elegir negocio, Cuentas de la consola).
// Lectura de sistema: quien llama ya comprobó que la persona pertenece a esas cuentas o es superadministradora. Best-effort: una cuenta que no se
// pudo leer no aparece en el mapa y la pantalla usa el nombre y las iniciales; nunca se cuenta 0 por no haber podido leer.
import type { BranchSummary } from "@atiende/domain-restaurantes";
import type { AppDeps } from "./deps.ts";

/** Más allá de esto la consola lista las cuentas sin logos en vez de encadenar cientos de lecturas. */
const MAX_CUENTAS = 100;

export async function sucursalesPorOrganizacion(deps: AppDeps, organizationIds: readonly string[]): Promise<ReadonlyMap<string, readonly BranchSummary[]>> {
  const mapa = new Map<string, readonly BranchSummary[]>();
  if (organizationIds.length === 0) return mapa;
  try {
    await deps.engine.withAppSession({ userId: null }, async (db) => {
      const repo = deps.restaurantesRepo(db);
      for (const id of organizationIds.slice(0, MAX_CUENTAS)) mapa.set(id, await repo.listBranchesForOrganization(id));
    });
  } catch (err) {
    console.error("sucursales-de-organizacion: lectura incompleta (se sigue sin logos):", err instanceof Error ? err.name : typeof err);
  }
  return mapa;
}

/** Los logos distintos de unas sucursales, en su orden. */
export const logosDe = (sucursales: readonly BranchSummary[]): readonly string[] => [...new Set(sucursales.flatMap((s) => (s.logoUrl ? [s.logoUrl] : [])))];
