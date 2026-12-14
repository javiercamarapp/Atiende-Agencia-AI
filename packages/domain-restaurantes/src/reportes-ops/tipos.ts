// Indicadores de operacion, Solicitudes y Disponibilidad por sucursal (migracion 116). Contratos del puerto; la autoridad de permisos son las funciones
// definer de la 116 (alcance por rol y sucursal) y la RLS de resumen_settings (096) para las metas.

/** Lectura degradable: base sin la 116 -> `disponible: false` (la pantalla dice «no disponible aún», nunca inventa un cero). */
export type LecturaReportesOps<T> = { readonly disponible: true; readonly valor: T } | { readonly disponible: false; readonly valor: null };

/** Conteos crudos de un periodo (fechas locales de la organizacion, ambas incluidas) y el catalogo de hoy. */
export interface ConteosOperacion {
  readonly pedidos: number;
  readonly cancelados: number;
  readonly canceladosSinProducto: number;
  readonly entregados: number;
  readonly entregadosConQueja: number;
  readonly entregadosConPromesa: number;
  readonly entregadosTarde: number;
  readonly preparacionMuestras: number;
  readonly preparacionMinPromedio: number | null;
  readonly productosDisponibles: number;
  readonly productosAgotados: number;
  readonly productosAgotadosHoy: number;
  readonly zonaHoraria: string;
}

/** Metas de la organizacion en puntos porcentuales (0-100, un decimal). `null` = sin meta. */
export interface MetasOperacion {
  readonly metaCancelacionPct: number | null;
  readonly metaQuejaPct: number | null;
  readonly metaDemoraPct: number | null;
}

export const TIPOS_SOLICITUD = ["importacion_clientes", "importacion_softrestaurant", "importacion_menu", "cierre", "exportacion"] as const;
export type TipoSolicitud = (typeof TIPOS_SOLICITUD)[number];
export type EstadoSolicitud = "completada" | "con_rechazos" | "aplicada" | "reemplazada";

export interface Solicitud {
  readonly id: string;
  readonly tipo: TipoSolicitud;
  readonly accion: string;
  readonly estado: EstadoSolicitud;
  readonly origen: "staff" | "sistema";
  /** Nombre de quien la hizo (solo si es miembro de la organizacion); `null` en las automaticas. */
  readonly actorNombre: string | null;
  readonly propertyId: string | null;
  readonly sucursal: string | null;
  readonly detalle: string | null;
  readonly creadaAt: string;
}

export interface FiltroSolicitudesOps {
  readonly tipo: TipoSolicitud | null;
  readonly desde: string | null;
  readonly hasta: string | null;
  readonly limite: number;
}

export interface CeldaMatriz {
  readonly productoId: string;
  readonly sucursalId: string;
  readonly precio: number;
  readonly disponible: boolean;
  readonly agotadoHasta: string | null;
}

export interface MatrizCatalogo {
  readonly sucursales: readonly { readonly id: string; readonly nombre: string }[];
  readonly productos: readonly { readonly id: string; readonly nombre: string; readonly categoria: string | null; readonly precioBase: number }[];
  readonly celdas: readonly CeldaMatriz[];
}

/** La base rechazo la lectura: sin acceso (42501) o entrada invalida (22023/23514). */
export class ReportesOpsRechazadoError extends Error {
  constructor(readonly motivo: "sin_acceso" | "invalido", mensaje: string) {
    super(mensaje);
    this.name = "ReportesOpsRechazadoError";
  }
}

export interface ReportesOpsRepository {
  /** `propertyIds` null = todas las que el usuario ve. */
  indicadores(organizationId: string, propertyIds: readonly string[] | null, desde: string, hasta: string): Promise<LecturaReportesOps<ConteosOperacion>>;
  leerMetas(organizationId: string): Promise<LecturaReportesOps<MetasOperacion>>;
  guardarMetas(organizationId: string, actorUserId: string, metas: MetasOperacion): Promise<LecturaReportesOps<MetasOperacion>>;
  solicitudes(organizationId: string, filtro: FiltroSolicitudesOps): Promise<LecturaReportesOps<readonly Solicitud[]>>;
  matriz(organizationId: string): Promise<LecturaReportesOps<MatrizCatalogo>>;
}
