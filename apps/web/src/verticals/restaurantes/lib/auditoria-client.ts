// Cliente de la bitácora de auditoría del staff, sobre `:propertyId` (ver apps/api/src/routes/verticals/restaurantes/auditoria.ts).
import { etiquetasTraducidas } from "@atiende/ui";
import { restaurantesAuditoria } from "@atiende/ui/i18n/restaurantes/auditoria";
import { fetchJson } from "./admin-client.ts";

export type AuditLogEntityType = "producto" | "promocion" | "pedido" | "repartidor" | "staff" | "configuracion" | "exportacion" | "acceso";

export const AUDIT_LOG_ENTITY_TYPES: readonly AuditLogEntityType[] = ["producto", "promocion", "pedido", "repartidor", "staff", "configuracion", "exportacion", "acceso"];

/** Etiqueta legible por humano de cada tipo -- usada por el filtro de la pantalla. Traduce en cada lectura al idioma activo. */
export const AUDIT_LOG_ENTITY_TYPE_LABELS: Readonly<Record<AuditLogEntityType, string>> = etiquetasTraducidas<AuditLogEntityType>(
  AUDIT_LOG_ENTITY_TYPES,
  (tipo) => `restaurantes.auditoria.tipo.${tipo}` as const,
  restaurantesAuditoria,
);

/** Quién lo hizo. `plataforma` = equipo de Atiende (sin nombre); `anterior` = ya no está en el equipo. */
export interface AuditLogActor {
  readonly nombre: string | null;
  /** Enmascarado por el servidor. */
  readonly correo: string | null;
  readonly relacion: "equipo" | "anterior" | "plataforma";
}

export interface AuditLogEntry {
  readonly id: string;
  readonly actorUserId: string;
  /** null = el servidor no pudo resolver a la persona. */
  readonly actor?: AuditLogActor | null;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly campo: string | null;
  readonly antes: string | null;
  readonly despues: string | null;
  readonly creadoEn: string;
}

export interface AuditLogPagina {
  /** `false` cuando la migración de la bitácora todavía no se aplicó a esta base --
   *  la pantalla debe mostrar "no disponible aún", nunca confundirlo con una
   *  bitácora real pero vacía. */
  readonly disponible: boolean;
  readonly total: number;
  readonly nextOffset: number | null;
  readonly items: readonly AuditLogEntry[];
}

export interface AuditLogFiltro {
  readonly tipo?: AuditLogEntityType | null;
  /** `YYYY-MM-DD`, inclusive. */
  readonly desde?: string | null;
  /** `YYYY-MM-DD`, inclusive. */
  readonly hasta?: string | null;
  readonly limit?: number;
  readonly offset?: number;
}

export async function fetchAuditoria(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, filtro: AuditLogFiltro = {}): Promise<AuditLogPagina> {
  const params = new URLSearchParams();
  if (filtro.tipo) params.set("tipo", filtro.tipo);
  if (filtro.desde) params.set("desde", filtro.desde);
  if (filtro.hasta) params.set("hasta", filtro.hasta);
  if (filtro.limit !== undefined) params.set("limit", String(filtro.limit));
  if (filtro.offset !== undefined) params.set("offset", String(filtro.offset));
  const query = params.toString();
  return fetchJson<AuditLogPagina>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/auditoria${query ? `?${query}` : ""}`, token);
}
