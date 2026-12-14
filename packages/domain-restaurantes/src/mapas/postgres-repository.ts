// Adaptador Postgres de mapas y rastreo (migracion 112). Toda llamada corre dentro de la transaccion UNICA del request (`withAppSession`): un error
// de Postgres la deja abortada, por eso cada operacion usa `runWithSavepointFallback`. Base SIN la 112 (42883/42P01/42703): las lecturas responden
// `disponible: false`, el ping `no_disponible` y el destino no se guarda. 42501 (sin acceso) y 22023/23514 (entrada invalida) se traducen a
// `MapasRechazadoError`; cualquier otro error se repropaga. La autoridad de permisos son las funciones definer y la RLS de la 112.
import { isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { MapasRechazadoError } from "./tipos.ts";
import type {
  CargaCocina, CeldaCalor, ConsultaCalor, Destino, LecturaMapas, LineaTiempoPedido, MapasRepository, OperacionEnVivo, ResultadoBusqueda, ResultadoUbicacion, ResumenEnVivo,
  UbicacionNueva,
} from "./tipos.ts";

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
  if (c === "22023" || c === "23514" || c === "22P02") throw new MapasRechazadoError("invalido", "Datos inválidos.");
  throw err;
}

function advertirNoDisponible(err: unknown): void {
  console.warn("mapas: migracion 112 pendiente, se responde no disponible", { code: codigo(err) ?? "desconocido" });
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
}
