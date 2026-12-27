// Automatizaciones con aprobacion humana (N8, migracion 117): el sistema PROPONE, una persona aprueba o rechaza, y queda en la bitacora.
// Regla del dueño: nada que escriba a clientes o mueva dinero se ejecuta sin confirmacion humana; aprobar un aviso de retraso no lo envia
// (WhatsApp aun no esta conectado a este flujo) y el resultado lo dice (`envio: "no_disponible"`).

export const TIPOS_PROPUESTA = ["agotado", "promocion_borrador", "aviso_retraso", "fecha_especial", "diferencia_conciliacion"] as const;
export type TipoPropuesta = (typeof TIPOS_PROPUESTA)[number];
/** Tipos que el staff de la sucursal ve y decide (el resto es de owner/admin). */
export const TIPOS_OPERATIVOS: readonly TipoPropuesta[] = ["agotado", "aviso_retraso"];
export const ESTADOS_PROPUESTA = ["pendiente", "aprobada", "rechazada", "vencida", "aplicada"] as const;
export type EstadoPropuesta = (typeof ESTADOS_PROPUESTA)[number];
export type NivelPropuesta = "A" | "B" | "C";
export type DecisionPropuesta = "aprobar" | "rechazar";

export interface Propuesta {
  readonly id: string;
  readonly propertyId: string | null;
  readonly tipo: TipoPropuesta;
  readonly nivel: NivelPropuesta;
  readonly estado: EstadoPropuesta;
  readonly titulo: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly evidencia: Readonly<Record<string, unknown>>;
  readonly resultado: Readonly<Record<string, unknown>> | null;
  readonly propuestaAt: string;
  readonly venceAt: string;
  readonly decididaAt: string | null;
  readonly motivo: string | null;
  /** Foto del producto de un agotado, por su id y dentro de la organización. `null` = no tiene; ausente = no aplica o un API anterior. */
  readonly imagenUrl?: string | null;
}

export interface ResultadoDecision {
  readonly id: string;
  readonly estado: EstadoPropuesta;
  readonly resultado: Readonly<Record<string, unknown>> | null;
}

export interface PropuestaDetectada {
  readonly propuestaId: string;
  readonly organizationId: string;
  readonly propertyId: string | null;
  readonly tipo: TipoPropuesta;
  readonly nivel: NivelPropuesta;
}

export class PropuestaRechazadaError extends Error {
  constructor(
    readonly motivo: "sin_acceso" | "invalido" | "no_pendiente",
    message: string,
  ) {
    super(message);
    this.name = "PropuestaRechazadaError";
  }
}

export interface PropuestasRepository {
  /** Lo que el actor puede ver (RLS de la 117). `null` = base sin la 117. */
  listar(organizationId: string, estados: readonly EstadoPropuesta[], limite: number): Promise<readonly Propuesta[] | null>;
  /** `null` = base sin la 117 (el API responde 503). */
  decidir(organizationId: string, id: string, decision: DecisionPropuesta, motivo: string | null): Promise<ResultadoDecision | null>;
}
