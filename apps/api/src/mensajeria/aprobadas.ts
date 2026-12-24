// Que plantillas puede usar HOY una organizacion: las que registro como aprobadas en su catalogo (core.whatsapp_plantilla) mas las declaradas para toda la
// plataforma (WHATSAPP_APPROVED_TEMPLATES). Es la misma regla con la que el despachador decide si un mensaje sale como plantilla.
import type { TenantDbSession } from "@atiende/core-tenancy";
import type { AppDeps } from "../deps.ts";
import { crearCatalogoPlantillas } from "./catalogo-plantillas.ts";

/**
 * Subconjunto de `nombres` aprobado para la organizacion. El catalogo solo se lee en sesion de SISTEMA: sin `dbSistema` se abre una propia (rutas con sesion de
 * staff). Si el catalogo no se puede leer (base sin migrar o fallo) decide solo la lista de la plataforma: nunca lanza ni da por aprobada una plantilla.
 */
export async function plantillasAprobadas(deps: Pick<AppDeps, "engine" | "env">, organizationId: string, nombres: readonly string[], dbSistema?: TenantDbSession): Promise<ReadonlySet<string>> {
  const globales = new Set(deps.env.whatsappApprovedTemplates ?? []);
  const aprobadas = new Set(nombres.filter((n) => globales.has(n)));
  const pendientes = nombres.filter((n) => !globales.has(n));
  if (pendientes.length === 0) return aprobadas;
  const leer = async (db: TenantDbSession): Promise<void> => {
    const catalogo = crearCatalogoPlantillas(db);
    for (const n of pendientes) if (await catalogo.estaAprobada(organizationId, n)) aprobadas.add(n);
  };
  try {
    await (dbSistema ? leer(dbSistema) : deps.engine.withAppSession({ userId: null }, leer));
  } catch (err) {
    // Sin datos del cliente: solo el SQLSTATE.
    console.error("plantillas-aprobadas: no se pudo leer el catalogo de la organizacion (decide la lista de la plataforma)", (err as { code?: unknown })?.code ?? null);
  }
  return aprobadas;
}
