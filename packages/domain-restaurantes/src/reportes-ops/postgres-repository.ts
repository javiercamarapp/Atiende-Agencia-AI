// Adaptador Postgres de Indicadores de operacion, Solicitudes y Disponibilidad (migracion 116). Corre dentro de la transaccion UNICA del request: cada
// operacion usa `runWithSavepointFallback`. Base SIN la 116 (42883/42P01/42703): `disponible: false`. 42501 -> sin acceso; 22023/23514/22P02 -> invalido.
import { isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { ReportesOpsRechazadoError } from "./tipos.ts";
import type {
  ConteosOperacion, EstadoSolicitud, FiltroSolicitudesOps, LecturaReportesOps, MatrizCatalogo, MetasOperacion, ReportesOpsRepository, Solicitud, TipoSolicitud,
} from "./tipos.ts";

const NO_DISPONIBLE = { disponible: false, valor: null } as const;

function codigo(err: unknown): string | undefined {
  return err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : undefined;
}

function traducirRechazo(err: unknown): never {
  const c = codigo(err);
  if (c === "42501") throw new ReportesOpsRechazadoError("sin_acceso", "Sin acceso a esa organización o sucursal.");
  if (c === "22023" || c === "23514" || c === "22P02") throw new ReportesOpsRechazadoError("invalido", "Datos inválidos.");
  throw err;
}

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numONull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const fecha = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

interface FilaSolicitud {
  id: string; tipo: string; accion: string; estado: string; origen: string; actor_nombre: string | null; property_id: string | null;
  sucursal: string | null; detalle: string | null; creada_at: Date | string;
}

export class PostgresReportesOpsRepository implements ReportesOpsRepository {
  constructor(private readonly db: TenantDbSession) {}

  private async degradable<T>(nombre: string, fn: () => Promise<LecturaReportesOps<T>>): Promise<LecturaReportesOps<T>> {
    try {
      return await runWithSavepointFallback<LecturaReportesOps<T>>({
        session: this.db,
        savepointName: `sp_reportes_ops_${nombre}`,
        primary: fn,
        isRecoverable: isMigrationPendingError,
        fallback: async (err) => {
          console.warn("reportes-ops: migracion 116 pendiente, se responde no disponible", { code: codigo(err) ?? "desconocido" });
          return NO_DISPONIBLE;
        },
      });
    } catch (err) {
      return traducirRechazo(err);
    }
  }

  indicadores(organizationId: string, propertyIds: readonly string[] | null, desde: string, hasta: string): Promise<LecturaReportesOps<ConteosOperacion>> {
    return this.degradable("indicadores", async () => {
      const { rows } = await this.db.query<{ r: Record<string, unknown> }>(
        "select restaurantes.ops_indicadores($1::uuid, $2::uuid[], $3::date, $4::date) as r",
        [organizationId, propertyIds === null ? null : [...propertyIds], desde, hasta],
      );
      const r = rows[0]?.r ?? {};
      return {
        disponible: true,
        valor: {
          pedidos: num(r.pedidos),
          cancelados: num(r.cancelados),
          canceladosSinProducto: num(r.cancelados_sin_producto),
          entregados: num(r.entregados),
          entregadosConQueja: num(r.entregados_con_queja),
          entregadosConPromesa: num(r.entregados_con_promesa),
          entregadosTarde: num(r.entregados_tarde),
          preparacionMuestras: num(r.preparacion_muestras),
          preparacionMinPromedio: numONull(r.preparacion_min_promedio),
          productosDisponibles: num(r.productos_disponibles),
          productosAgotados: num(r.productos_agotados),
          productosAgotadosHoy: num(r.productos_agotados_hoy),
          zonaHoraria: typeof r.zona_horaria === "string" ? r.zona_horaria : "America/Mexico_City",
        },
      };
    });
  }

  leerMetas(organizationId: string): Promise<LecturaReportesOps<MetasOperacion>> {
    return this.degradable("metas_leer", async () => {
      const { rows } = await this.db.query<{ c: unknown; q: unknown; d: unknown }>(
        "select meta_cancelacion_pct as c, meta_queja_pct as q, meta_demora_pct as d from restaurantes.resumen_settings where organization_id = $1",
        [organizationId],
      );
      const f = rows[0];
      return { disponible: true, valor: { metaCancelacionPct: numONull(f?.c), metaQuejaPct: numONull(f?.q), metaDemoraPct: numONull(f?.d) } };
    });
  }

  guardarMetas(organizationId: string, actorUserId: string, metas: MetasOperacion): Promise<LecturaReportesOps<MetasOperacion>> {
    return this.degradable("metas_guardar", async () => {
      const { rows } = await this.db.query<{ c: unknown; q: unknown; d: unknown }>(
        `insert into restaurantes.resumen_settings (organization_id, meta_cancelacion_pct, meta_queja_pct, meta_demora_pct, updated_by, updated_at)
         values ($1, $2, $3, $4, $5, now())
         on conflict (organization_id) do update set meta_cancelacion_pct = excluded.meta_cancelacion_pct, meta_queja_pct = excluded.meta_queja_pct,
           meta_demora_pct = excluded.meta_demora_pct, updated_by = excluded.updated_by, updated_at = excluded.updated_at
         returning meta_cancelacion_pct as c, meta_queja_pct as q, meta_demora_pct as d`,
        [organizationId, metas.metaCancelacionPct, metas.metaQuejaPct, metas.metaDemoraPct, actorUserId],
      );
      const f = rows[0];
      if (!f) throw Object.assign(new Error("sin permiso para guardar las metas"), { code: "42501" });
      return { disponible: true, valor: { metaCancelacionPct: numONull(f.c), metaQuejaPct: numONull(f.q), metaDemoraPct: numONull(f.d) } };
    });
  }

  solicitudes(organizationId: string, filtro: FiltroSolicitudesOps): Promise<LecturaReportesOps<readonly Solicitud[]>> {
    return this.degradable("solicitudes", async () => {
      const { rows } = await this.db.query<FilaSolicitud>(
        `select id, tipo, accion, estado, origen, actor_nombre, property_id, sucursal, detalle, creada_at
         from restaurantes.ops_solicitudes($1::uuid, $2::text, $3::date, $4::date, $5::integer)`,
        [organizationId, filtro.tipo, filtro.desde, filtro.hasta, filtro.limite],
      );
      return {
        disponible: true,
        valor: rows.map((f) => ({
          id: f.id,
          tipo: f.tipo as TipoSolicitud,
          accion: f.accion,
          estado: f.estado as EstadoSolicitud,
          origen: f.origen === "sistema" ? "sistema" : "staff",
          actorNombre: f.actor_nombre,
          propertyId: f.property_id,
          sucursal: f.sucursal,
          detalle: f.detalle,
          creadaAt: f.creada_at instanceof Date ? f.creada_at.toISOString() : new Date(f.creada_at).toISOString(),
        })),
      };
    });
  }

  matriz(organizationId: string): Promise<LecturaReportesOps<MatrizCatalogo>> {
    return this.degradable("matriz", async () => {
      const { rows } = await this.db.query<{ m: Record<string, unknown> }>("select restaurantes.ops_catalogo_matriz($1::uuid) as m", [organizationId]);
      const m = rows[0]?.m ?? {};
      const lista = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
      return {
        disponible: true,
        valor: {
          sucursales: lista(m.sucursales).map((s) => ({ id: String(s.id), nombre: String(s.nombre) })),
          productos: lista(m.productos).map((p) => ({
            id: String(p.id), nombre: String(p.nombre), categoria: typeof p.categoria === "string" ? p.categoria : null, precioBase: num(p.precio_base),
          })),
          celdas: lista(m.celdas).map((c) => ({
            productoId: String(c.producto_id), sucursalId: String(c.sucursal_id), precio: num(c.precio), disponible: c.disponible === true,
            agotadoHasta: fecha(c.agotado_hasta),
          })),
        },
      };
    });
  }
}
