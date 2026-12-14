// Cobros y conciliacion (N4, migracion 117): tipos compartidos por el repositorio, el API y la web. Solo sumas en centavos: ningun dato
// personal de clientes (ni de Atiende ni de las plataformas).

export const PLATAFORMAS = ["uber_eats", "rappi", "didi"] as const;
export type Plataforma = (typeof PLATAFORMAS)[number];

/** Campos que la base acepta por renglon de liquidacion (lista cerrada en `plataforma_liquidacion_importar`). */
export const CAMPOS_LIQUIDACION = ["fecha", "pedidoExterno", "bruto", "comision", "ajustes", "neto"] as const;
export type CampoLiquidacion = (typeof CAMPOS_LIQUIDACION)[number];
/** Mapeo columna-del-CSV -> campo. `fecha`, `bruto` y (`neto` o `comision`) son obligatorios. */
export type MapeoLiquidacion = Partial<Record<CampoLiquidacion, string>>;

/** Renglon ya normalizado, con la forma exacta que recibe la funcion SQL. */
export interface RenglonLiquidacionSql {
  readonly pedido_externo?: string;
  readonly fecha: string;
  readonly bruto_centavos: number;
  readonly comision_centavos: number;
  readonly ajustes_centavos: number;
  readonly neto_centavos: number;
}

export interface ErrorRenglon {
  readonly renglon: number;
  readonly campo: string;
  readonly motivo: string;
}

export const MAX_RENGLONES_LIQUIDACION = 20000;

export interface LoteImportado {
  readonly loteId: string;
  readonly creado: boolean;
  readonly filas: number;
  readonly periodoDesde: string;
  readonly periodoHasta: string;
  readonly netoCentavos: number;
}

export interface LoteLiquidacion {
  readonly id: string;
  readonly propertyId: string;
  readonly plataforma: Plataforma;
  readonly archivoNombre: string;
  readonly periodoDesde: string;
  readonly periodoHasta: string;
  readonly filas: number;
  readonly brutoCentavos: number;
  readonly comisionCentavos: number;
  readonly ajustesCentavos: number;
  readonly netoCentavos: number;
  readonly importadoAt: string;
}

export interface NuevaLiquidacion {
  readonly organizationId: string;
  readonly propertyId: string;
  readonly plataforma: Plataforma;
  readonly archivoNombre: string;
  readonly huella: string;
  readonly renglones: readonly RenglonLiquidacionSql[];
}

/** Lectura cruda de `restaurantes.cobros_leer` (ya en camelCase). */
export interface LecturaCobrosSql {
  readonly sucursales: readonly string[];
  readonly metodos: readonly { dia: string; propertyId: string; metodo: string; source: string; pedidos: number; cobradoCentavos: number; propinaCentavos: number }[];
  readonly cierres: readonly { dia: string; propertyId: string; ventasCentavos: number | null; pedidos: number | null }[];
  readonly softrestaurant: readonly { dia: string; propertyId: string; formaPago: string | null; tickets: number; netaCentavos: number }[];
  readonly plataformas: readonly {
    dia: string;
    propertyId: string;
    plataforma: Plataforma;
    filas: number;
    brutoCentavos: number;
    comisionCentavos: number;
    ajustesCentavos: number;
    netoCentavos: number;
  }[];
  readonly lotesImportados: number;
}

export type LecturaCobros<T> = { readonly disponible: true; readonly valor: T } | { readonly disponible: false; readonly valor: null };

export class CobrosRechazadoError extends Error {
  constructor(
    readonly motivo: "sin_acceso" | "invalido",
    message: string,
  ) {
    super(message);
    this.name = "CobrosRechazadoError";
  }
}

export interface CobrosRepository {
  /** Sumas del rango (`propertyIds` null = todas las del alcance del actor; la base valida cada una). */
  leer(organizationId: string, propertyIds: readonly string[] | null, desde: string, hasta: string): Promise<LecturaCobros<LecturaCobrosSql>>;
  /** Lotes importados (RLS: solo owner/admin con alcance), mas recientes primero. */
  listarLotes(organizationId: string, propertyIds: readonly string[] | null, limite: number): Promise<LecturaCobros<readonly LoteLiquidacion[]>>;
  /** Alta atomica del lote. `null` = base sin la 117 (el API responde 503). */
  importar(entrada: NuevaLiquidacion): Promise<LoteImportado | null>;
}
