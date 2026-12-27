// Adaptador Postgres de la cola de propuestas (migracion 117). Mismo patron que cobros: savepoint por operacion, base sin la 117 -> null,
// 42501 -> sin_acceso, 22023 -> invalido, 55000 (ya decidida, vencida o nivel C) -> no_pendiente.
import { isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { PropuestaRechazadaError } from "./tipos.ts";
import type { DecisionPropuesta, EstadoPropuesta, Propuesta, PropuestasRepository, ResultadoDecision } from "./tipos.ts";

function codigo(err: unknown): string | undefined {
  return err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : undefined;
}

function traducir(err: unknown): never {
  const c = codigo(err);
  if (c === "42501") throw new PropuestaRechazadaError("sin_acceso", "No tienes acceso a esa propuesta.");
  if (c === "55000") {
    const msg = err instanceof Error && /dos pasos/.test(err.message) ? "Esta propuesta mueve dinero y exige verificación en dos pasos." : "La propuesta ya no está pendiente.";
    throw new PropuestaRechazadaError("no_pendiente", msg);
  }
  if (c === "22023" || c === "22P02") throw new PropuestaRechazadaError("invalido", "Datos inválidos.");
  throw err;
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const objeto = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function filaAPropuesta(r: Record<string, unknown>): Propuesta {
  return {
    id: String(r.id),
    propertyId: r.property_id === null || r.property_id === undefined ? null : String(r.property_id),
    tipo: r.tipo as Propuesta["tipo"],
    nivel: r.nivel as Propuesta["nivel"],
    estado: r.estado as Propuesta["estado"],
    titulo: String(r.titulo),
    payload: objeto(r.payload),
    evidencia: objeto(r.evidencia),
    resultado: r.resultado === null || r.resultado === undefined ? null : objeto(r.resultado),
    propuestaAt: iso(r.propuesta_at),
    venceAt: iso(r.vence_at),
    decididaAt: r.decidida_at === null || r.decidida_at === undefined ? null : iso(r.decidida_at),
    motivo: r.motivo === null || r.motivo === undefined ? null : String(r.motivo),
    ...(r.tipo === "agotado" && r.imagen_url !== undefined ? { imagenUrl: r.imagen_url === null ? null : String(r.imagen_url) } : {}),
  };
}

export class PostgresPropuestasRepository implements PropuestasRepository {
  constructor(private readonly db: TenantDbSession) {}

  private async degradable<T>(nombre: string, fn: () => Promise<T>): Promise<T | null> {
    try {
      return await runWithSavepointFallback<T | null>({
        session: this.db,
        savepointName: `sp_propuestas_${nombre}`,
        primary: fn,
        isRecoverable: isMigrationPendingError,
        fallback: async () => null,
      });
    } catch (err) {
      return traducir(err);
    }
  }

  async listar(organizationId: string, estados: readonly EstadoPropuesta[], limite: number): Promise<readonly Propuesta[] | null> {
    return this.degradable("listar", async () => {
      // Una pendiente cuyo plazo ya paso se muestra como vencida aunque el tick aun no la marque (nada se ejecuta).
      const { rows } = await this.db.query<Record<string, unknown>>(
        `select id, property_id, tipo, nivel,
                case when estado = 'pendiente' and vence_at <= now() then 'vencida' else estado end as estado,
                titulo, payload, evidencia, resultado, propuesta_at, vence_at, decidida_at, motivo,
                case when tipo = 'agotado' then (select p.image_url from restaurantes.products p where p.id::text = agente_propuesta.payload->>'product_id' and p.organization_id = agente_propuesta.organization_id) end as imagen_url
           from restaurantes.agente_propuesta
          where organization_id = $1
            and (case when estado = 'pendiente' and vence_at <= now() then 'vencida' else estado end) = any ($2::text[])
          order by (estado = 'pendiente') desc, propuesta_at desc
          limit $3;`,
        [organizationId, estados, limite],
      );
      return rows.map(filaAPropuesta);
    });
  }

  async decidir(organizationId: string, id: string, decision: DecisionPropuesta, motivo: string | null): Promise<ResultadoDecision | null> {
    return this.degradable("decidir", async () => {
      const { rows } = await this.db.query<Record<string, unknown>>(`select id, estado, resultado from restaurantes.agente_propuesta_decidir($1, $2, $3, $4);`, [
        organizationId,
        id,
        decision,
        motivo,
      ]);
      const r = rows[0]!;
      return { id: String(r.id), estado: r.estado as EstadoPropuesta, resultado: r.resultado === null ? null : objeto(r.resultado) };
    });
  }
}
