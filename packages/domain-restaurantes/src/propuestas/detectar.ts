// Unidad del tick /internal/restaurantes/promover-programados (sin cron nuevo): corre los detectores de la 117 en la sesion de SISTEMA y avisa
// en la campana de cada propuesta NUEVA (dedupe por id de propuesta). Base sin la 117: `disponible: false`, sin error. Nunca ejecuta nada:
// solo propone; decide una persona en Automatizaciones.
import { emitirNotificacion, isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { TIPOS_OPERATIVOS } from "./tipos.ts";
import type { PropuestaDetectada } from "./tipos.ts";

export interface ResultadoDeteccion {
  readonly disponible: boolean;
  readonly nuevas: number;
  readonly avisos: { readonly emitidas: number; readonly sinNuevas: number; readonly errores: number };
}

export async function detectarPropuestas(session: TenantDbSession, now: Date = new Date()): Promise<ResultadoDeteccion> {
  const lectura = await runWithSavepointFallback<{ readonly disponible: boolean; readonly filas: readonly PropuestaDetectada[] }>({
    session,
    savepointName: "sp_propuestas_detectar",
    primary: async () => {
      const { rows } = await session.query<Record<string, unknown>>(
        `select propuesta_id, organization_id, property_id, tipo, nivel from restaurantes.agente_propuestas_detectar($1::timestamptz);`,
        [now.toISOString()],
      );
      return {
        disponible: true,
        filas: rows.map((r) => ({
          propuestaId: String(r.propuesta_id),
          organizationId: String(r.organization_id),
          propertyId: r.property_id === null ? null : String(r.property_id),
          tipo: r.tipo as PropuestaDetectada["tipo"],
          nivel: r.nivel as PropuestaDetectada["nivel"],
        })),
      };
    },
    isRecoverable: (err) => isMigrationPendingError(err),
    fallback: async () => ({ disponible: false, filas: [] }),
  });
  let emitidas = 0;
  let sinNuevas = 0;
  let errores = 0;
  for (const p of lectura.filas) {
    // Sin PII: el aviso no lleva texto de la propuesta, solo enlaza a Automatizaciones. Las operativas tambien le llegan al staff.
    const r = await emitirNotificacion(session, {
      evento: TIPOS_OPERATIVOS.includes(p.tipo) ? "restaurantes.automatizacion.propuesta_operativa" : "restaurantes.automatizacion.propuesta_nueva",
      organizationId: p.organizationId,
      propertyId: p.propertyId,
      clave: p.propuestaId,
      parametros: {},
      entidadTipo: "agente_propuesta",
      entidadId: p.propuestaId,
    });
    if (r.estado === "emitida") emitidas += 1;
    else if (r.estado === "sin_nuevas" || r.estado === "no_disponible") sinNuevas += 1;
    else errores += 1;
  }
  return { disponible: lectura.disponible, nuevas: lectura.filas.length, avisos: { emitidas, sinNuevas, errores } };
}
