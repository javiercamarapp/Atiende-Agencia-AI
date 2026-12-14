// Adaptador Postgres de cobros y liquidaciones (migracion 117). Corre dentro de la transaccion UNICA del request: cada operacion va en
// `runWithSavepointFallback`. Base SIN la 117 (42883/42P01/42703): lecturas `disponible: false`, importacion `null` (el API responde 503).
// 42501 -> `CobrosRechazadoError("sin_acceso")`; 22023/23514/22P02 -> "invalido"; cualquier otro error se repropaga. La autoridad de permisos
// son las funciones definer y la RLS de la 117.
import { isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { camelizar } from "../mapas/postgres-repository.ts";
import { CobrosRechazadoError } from "./tipos.ts";
import type { CobrosRepository, LecturaCobros, LecturaCobrosSql, LoteImportado, LoteLiquidacion, NuevaLiquidacion } from "./tipos.ts";

function codigo(err: unknown): string | undefined {
  return err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : undefined;
}

function traducir(err: unknown): never {
  const c = codigo(err);
  if (c === "42501") throw new CobrosRechazadoError("sin_acceso", "Sin acceso a esa organización o sucursal.");
  if (c === "22023" || c === "23514" || c === "22P02") {
    const msg = err instanceof Error ? err.message.replace(/^[a-z_]+: /, "") : "Datos inválidos.";
    throw new CobrosRechazadoError("invalido", msg.slice(0, 300));
  }
  throw err;
}

const fecha = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v));

export class PostgresCobrosRepository implements CobrosRepository {
  constructor(private readonly db: TenantDbSession) {}

  private async degradable<T>(nombre: string, noDisponible: T, fn: () => Promise<T>): Promise<T> {
    try {
      return await runWithSavepointFallback<T>({
        session: this.db,
        savepointName: `sp_cobros_${nombre}`,
        primary: fn,
        isRecoverable: isMigrationPendingError,
        fallback: async () => noDisponible,
      });
    } catch (err) {
      return traducir(err);
    }
  }

  async leer(organizationId: string, propertyIds: readonly string[] | null, desde: string, hasta: string): Promise<LecturaCobros<LecturaCobrosSql>> {
    return this.degradable<LecturaCobros<LecturaCobrosSql>>("leer", { disponible: false, valor: null }, async () => {
      const { rows } = await this.db.query<{ v: unknown }>(`select restaurantes.cobros_leer($1, $2::uuid[], $3::date, $4::date) as v;`, [
        organizationId,
        propertyIds,
        desde,
        hasta,
      ]);
      return { disponible: true, valor: camelizar(rows[0]?.v) as LecturaCobrosSql };
    });
  }

  async listarLotes(organizationId: string, propertyIds: readonly string[] | null, limite: number): Promise<LecturaCobros<readonly LoteLiquidacion[]>> {
    return this.degradable<LecturaCobros<readonly LoteLiquidacion[]>>("lotes", { disponible: false, valor: null }, async () => {
      const { rows } = await this.db.query<Record<string, unknown>>(
        `select id, property_id, plataforma, archivo_nombre, periodo_desde, periodo_hasta, filas, bruto_centavos, comision_centavos, ajustes_centavos,
                neto_centavos, importado_at
           from restaurantes.plataforma_liquidacion_lote
          where organization_id = $1 and ($2::uuid[] is null or property_id = any ($2::uuid[]))
          order by importado_at desc
          limit $3;`,
        [organizationId, propertyIds, limite],
      );
      return {
        disponible: true,
        valor: rows.map((r) => ({
          id: String(r.id),
          propertyId: String(r.property_id),
          plataforma: r.plataforma as LoteLiquidacion["plataforma"],
          archivoNombre: String(r.archivo_nombre),
          periodoDesde: fecha(r.periodo_desde),
          periodoHasta: fecha(r.periodo_hasta),
          filas: Number(r.filas),
          brutoCentavos: Number(r.bruto_centavos),
          comisionCentavos: Number(r.comision_centavos),
          ajustesCentavos: Number(r.ajustes_centavos),
          netoCentavos: Number(r.neto_centavos),
          importadoAt: r.importado_at instanceof Date ? r.importado_at.toISOString() : String(r.importado_at),
        })),
      };
    });
  }

  async importar(e: NuevaLiquidacion): Promise<LoteImportado | null> {
    return this.degradable<LoteImportado | null>("importar", null, async () => {
      const { rows } = await this.db.query<Record<string, unknown>>(
        `select lote_id, creado, filas, periodo_desde, periodo_hasta, neto_centavos
           from restaurantes.plataforma_liquidacion_importar($1, $2, $3, $4, $5, $6::jsonb);`,
        [e.organizationId, e.propertyId, e.plataforma, e.archivoNombre, e.huella, JSON.stringify(e.renglones)],
      );
      const r = rows[0]!;
      return {
        loteId: String(r.lote_id),
        creado: Boolean(r.creado),
        filas: Number(r.filas),
        periodoDesde: fecha(r.periodo_desde),
        periodoHasta: fecha(r.periodo_hasta),
        netoCentavos: Number(r.neto_centavos),
      };
    });
  }
}
