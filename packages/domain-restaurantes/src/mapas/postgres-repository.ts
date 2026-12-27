// Adaptador Postgres de mapas y rastreo (migracion 112). Toda llamada corre dentro de la transaccion UNICA del request (`withAppSession`): un error
// de Postgres la deja abortada, por eso cada operacion usa `runWithSavepointFallback`. Base SIN la 112 (42883/42P01/42703): las lecturas responden
// `disponible: false`, el ping `no_disponible` y el destino no se guarda. 42501 (sin acceso) y 22023/23514 (entrada invalida) se traducen a
// `MapasRechazadoError`; cualquier otro error se repropaga. La autoridad de permisos son las funciones definer y la RLS de la 112.
import { isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { MapasRechazadoError } from "./tipos.ts";
import type {
  CargaCocina, CeldaCalor, ConsultaCalor, Destino, LecturaMapas, LineaTiempoPedido, MapasRepository, OperacionEnVivo, ResultadoBusqueda, ResultadoUbicacion, ResumenEnVivo,
  UbicacionNueva, EstadoSeguimiento, ParadaRepartidor, PedidoDemostracion, ResultadoCrearSeguimiento, SeguimientoCrudo,
} from "./tipos.ts";
import { DEMO_PHONE_PREFIX_VOLUME, DEMO_PHONE_PREFIX_WIDGET } from "../demo/types.ts";

const NO_DISPONIBLE = { disponible: false, valor: null } as const;

function codigo(err: unknown): string | undefined {
  return err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : undefined;
}

/** Claves snake_case -> camelCase en profundidad (los valores no se tocan: `cliente_ubicacion` sigue igual). */
export function camelizar(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(camelizar);
  if (valor && typeof valor === "object" && !(valor instanceof Date)) {
    return Object.fromEntries(Object.entries(valor as Record<string, unknown>).map(([k, v]) => [k.replace(/_([a-z0-9])/g, (_, l: string) => l.toUpperCase()), camelizar(v)]));
  }
  return valor;
}

function traducirRechazo(err: unknown): never {
  const c = codigo(err);
  if (c === "42501") throw new MapasRechazadoError("sin_acceso", "Sin acceso a esa sucursal, pedido u organización.");
  if (c === "P0002") throw new MapasRechazadoError("no_encontrado", "Pedido no encontrado.");
  if (c === "22023" || c === "23514" || c === "22P02") throw new MapasRechazadoError("invalido", "Datos inválidos.");
  throw err;
}

function advertirNoDisponible(err: unknown): void {
  console.warn("mapas: migracion pendiente, se responde no disponible", { code: codigo(err) ?? "desconocido" });
}

interface FilaDestino {
  readonly destino_lat: number | null;
  readonly destino_lng: number | null;
  readonly destino_fuente: Destino["fuente"] | null;
}

function destinoDe(r: FilaDestino): Destino | null {
  return r.destino_fuente === null || r.destino_lat === null || r.destino_lng === null ? null : { lat: Number(r.destino_lat), lng: Number(r.destino_lng), fuente: r.destino_fuente };
}

export class PostgresMapasRepository implements MapasRepository {
  constructor(private readonly db: TenantDbSession) {}

  private async degradable<T>(nombre: string, noDisponible: T, fn: () => Promise<T>): Promise<T> {
    try {
      return await runWithSavepointFallback<T>({
        session: this.db,
        savepointName: `sp_mapas_${nombre}`,
        primary: fn,
        isRecoverable: isMigrationPendingError,
        fallback: async (err) => {
          advertirNoDisponible(err);
          return noDisponible;
        },
      });
    } catch (err) {
      return traducirRechazo(err);
    }
  }

  async fijarDestino(organizationId: string, orderId: string, destino: Destino): Promise<"fijado" | "sin_cambio" | "no_disponible"> {
    return this.degradable<"fijado" | "sin_cambio" | "no_disponible">("destino", "no_disponible", async () => {
      const { rows } = await this.db.query<{ fijado: boolean }>(
        `select restaurantes.pedido_destino_fijar($1, $2, $3, $4, $5) as fijado;`,
        [organizationId, orderId, destino.lat, destino.lng, destino.fuente],
      );
      return rows[0]?.fijado ? "fijado" : "sin_cambio";
    });
  }

  async mapsUrlGuardado(organizationId: string, customerId: string, address: string | null): Promise<string | null> {
    return this.degradable<string | null>("maps_url_guardado", null, async () => {
      const { rows } = await this.db.query<{ url: string | null }>(`select restaurantes.pedido_destino_maps_url_guardado($1, $2, $3) as url;`, [organizationId, customerId, address]);
      return rows[0]?.url ?? null;
    });
  }

  async registrarUbicacion(u: UbicacionNueva): Promise<ResultadoUbicacion> {
    return this.degradable<ResultadoUbicacion>("ubicacion", "no_disponible", async () => {
      const { rows } = await this.db.query<{ r: string }>(
        `select restaurantes.repartidor_ubicacion_registrar($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz) as r;`,
        [u.organizationId, u.propertyId, u.orderId, u.lat, u.lng, u.precisionM, u.rumbo, u.velocidadMps, u.recordedAt],
      );
      return rows[0]?.r === "muy_frecuente" ? "muy_frecuente" : "registrada";
    });
  }

  async operacionEnVivo(organizationId: string, propertyId: string): Promise<LecturaMapas<OperacionEnVivo>> {
    return this.degradable<LecturaMapas<OperacionEnVivo>>("en_vivo", NO_DISPONIBLE, async () => {
      const { rows } = await this.db.query<{ v: unknown }>(`select restaurantes.mapas_operacion_en_vivo($1, $2) as v;`, [organizationId, propertyId]);
      return { disponible: true, valor: camelizar(rows[0]?.v) as OperacionEnVivo };
    });
  }

  async resumenEnVivo(organizationId: string, propertyIds: readonly string[] | null): Promise<LecturaMapas<ResumenEnVivo>> {
    return this.degradable<LecturaMapas<ResumenEnVivo>>("resumen", NO_DISPONIBLE, async () => {
      const { rows } = await this.db.query<{ v: unknown }>(`select restaurantes.mapas_resumen_en_vivo($1, $2::uuid[]) as v;`, [organizationId, propertyIds]);
      const valor = camelizar(rows[0]?.v) as ResumenEnVivo & { tiempoPromedioEntregaMin: number | string | null; tiempoPromedioTotalMin: number | string | null };
      return {
        disponible: true,
        valor: {
          ...valor,
          tiempoPromedioEntregaMin: valor.tiempoPromedioEntregaMin === null ? null : Number(valor.tiempoPromedioEntregaMin),
          tiempoPromedioTotalMin: valor.tiempoPromedioTotalMin === null ? null : Number(valor.tiempoPromedioTotalMin),
        },
      };
    });
  }

  async lineaTiempo(organizationId: string, orderId: string): Promise<LecturaMapas<LineaTiempoPedido | null>> {
    return this.degradable<LecturaMapas<LineaTiempoPedido | null>>("linea_tiempo", NO_DISPONIBLE, async () => {
      const { rows } = await this.db.query<{ v: unknown }>(`select restaurantes.mapas_linea_tiempo_pedido($1, $2) as v;`, [organizationId, orderId]);
      const v = rows[0]?.v;
      return { disponible: true, valor: v === null || v === undefined ? null : (camelizar(v) as LineaTiempoPedido) };
    });
  }

  async calorEntregas(organizationId: string, consulta: ConsultaCalor): Promise<LecturaMapas<readonly CeldaCalor[]>> {
    return this.degradable<LecturaMapas<readonly CeldaCalor[]>>("calor", NO_DISPONIBLE, async () => {
      const { rows } = await this.db.query<{ lat: number | string; lng: number | string; entregas: number | string; aproximadas: number | string }>(
        `select lat, lng, entregas, aproximadas from restaurantes.mapas_calor_entregas($1, $2::timestamptz, $3::timestamptz, $4, $5::uuid[]);`,
        [organizationId, consulta.desde, consulta.hasta, consulta.decimales, consulta.propertyIds],
      );
      return {
        disponible: true,
        valor: rows.map((r) => ({ lat: Number(r.lat), lng: Number(r.lng), entregas: Number(r.entregas), aproximadas: Number(r.aproximadas) })),
      };
    });
  }

  async cargaCocina(organizationId: string, propertyId: string): Promise<LecturaMapas<CargaCocina>> {
    return this.degradable<LecturaMapas<CargaCocina>>("carga_cocina", NO_DISPONIBLE, async () => {
      const { rows } = await this.db.query<{ v: unknown }>(`select restaurantes.mapas_carga_cocina($1, $2) as v;`, [organizationId, propertyId]);
      const v = camelizar(rows[0]?.v) as { abiertos: number | string; capacidadP90: number | string | null; muestras: number | string; horaLocal: number | string; generadoAt: string };
      return {
        disponible: true,
        valor: {
          abiertos: Number(v.abiertos),
          capacidadP90: v.capacidadP90 === null ? null : Number(v.capacidadP90),
          muestras: Number(v.muestras),
          horaLocal: Number(v.horaLocal),
          generadoAt: v.generadoAt,
        },
      };
    });
  }

  async buscar(organizationId: string, q: string, limite: number): Promise<LecturaMapas<ResultadoBusqueda>> {
    return this.degradable<LecturaMapas<ResultadoBusqueda>>("buscar", NO_DISPONIBLE, async () => {
      const { rows } = await this.db.query<{ v: unknown }>(`select restaurantes.mapas_buscar($1, $2, $3) as v;`, [organizationId, q, limite]);
      return { disponible: true, valor: camelizar(rows[0]?.v) as ResultadoBusqueda };
    });
  }

  async purgarUbicaciones(limite: number): Promise<number | null> {
    return this.degradable<number | null>("purga", null, async () => {
      const { rows } = await this.db.query<{ n: number | string }>(`select restaurantes.repartidor_ubicacion_purgar($1) as n;`, [limite]);
      return Number(rows[0]?.n ?? 0);
    });
  }

  async paradasRepartidor(organizationId: string, repartidorId: string): Promise<LecturaMapas<readonly ParadaRepartidor[]>> {
    return this.degradable<LecturaMapas<readonly ParadaRepartidor[]>>("paradas", NO_DISPONIBLE, async () => {
      const { rows } = await this.db.query<FilaDestino & { id: string; suc_lat: number | null; suc_lng: number | null }>(
        `select o.id, o.destino_lat, o.destino_lng, o.destino_fuente, bd.lat as suc_lat, bd.lng as suc_lng
           from restaurantes.orders o left join restaurantes.branch_detail bd on bd.property_id = o.property_id
          where o.organization_id = $1::uuid and o.assigned_repartidor_id = $2::uuid and o.status in ('preparando', 'listo_para_recoger', 'en_camino')
            and coalesce(o.canal, 'domicilio') = 'domicilio'
          order by o.created_at, o.id limit 30;`,
        [organizationId, repartidorId],
      );
      return {
        disponible: true,
        valor: rows.map((r) => ({ orderId: r.id, destino: destinoDe(r), sucursal: r.suc_lat === null || r.suc_lng === null ? null : { lat: Number(r.suc_lat), lng: Number(r.suc_lng) } })),
      };
    });
  }

  async pedidosDeDemostracion(organizationId: string, propertyId: string, limite: number): Promise<readonly PedidoDemostracion[]> {
    return this.degradable<readonly PedidoDemostracion[]>("demostracion", [], async () => {
      const { rows } = await this.db.query<FilaDestino & { id: string; order_number: number | string | null; customer_name: string }>(
        `select o.id, o.order_number, o.customer_name, o.destino_lat, o.destino_lng, o.destino_fuente
           from restaurantes.orders o join restaurantes.demo_organization d on d.organization_id = o.organization_id
          where o.organization_id = $1::uuid and o.property_id = $2::uuid and coalesce(o.canal, 'domicilio') = 'domicilio'
            and left(right(regexp_replace(o.customer_phone, '[^0-9]', '', 'g'), 10), 4) = any ($4::text[])
          order by o.created_at desc, o.id limit $3;`,
        [organizationId, propertyId, limite, [DEMO_PHONE_PREFIX_VOLUME, DEMO_PHONE_PREFIX_WIDGET]],
      );
      return rows.map((r) => ({ id: r.id, numero: r.order_number === null ? null : Number(r.order_number), cliente: r.customer_name, destino: destinoDe(r) }));
    });
  }

  async crearSeguimiento(organizationId: string, orderId: string, huella: string): Promise<LecturaMapas<ResultadoCrearSeguimiento>> {
    return this.jsonb<ResultadoCrearSeguimiento>("seguimiento_crear", `select restaurantes.seguimiento_crear($1, $2, $3) as v;`, [organizationId, orderId, huella]);
  }

  async estadoSeguimiento(organizationId: string, orderId: string): Promise<LecturaMapas<EstadoSeguimiento>> {
    return this.jsonb<EstadoSeguimiento>("seguimiento_estado", `select restaurantes.seguimiento_estado($1, $2) as v;`, [organizationId, orderId]);
  }

  async revocarSeguimiento(organizationId: string, orderId: string): Promise<LecturaMapas<number>> {
    return this.jsonb<number>("seguimiento_revocar", `select restaurantes.seguimiento_revocar($1, $2) as v;`, [organizationId, orderId]);
  }

  async seguimientoPublico(huella: string): Promise<LecturaMapas<SeguimientoCrudo | null>> {
    return this.jsonb<SeguimientoCrudo | null>("seguimiento_publico", `select restaurantes.seguimiento_publico($1) as v;`, [huella]);
  }

  private jsonb<T>(nombre: string, sql: string, valores: unknown[]): Promise<LecturaMapas<T>> {
    return this.degradable<LecturaMapas<T>>(nombre, NO_DISPONIBLE, async () => {
      const { rows } = await this.db.query<{ v: unknown }>(sql, valores);
      return { disponible: true, valor: camelizar(rows[0]?.v ?? null) as T };
    });
  }
}
