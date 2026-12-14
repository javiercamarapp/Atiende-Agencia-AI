// Doble en memoria de ReportesOpsRepository (solo tests y API simulada). Registra lo que recibe; `noDisponible` simula la base sin la 116 y
// `rechazoSiguiente` un rechazo de la base (42501/22023).
import type {
  ConteosOperacion, FiltroSolicitudesOps, LecturaReportesOps, MatrizCatalogo, MetasOperacion, ReportesOpsRechazadoError, ReportesOpsRepository, Solicitud,
} from "./tipos.ts";

export const CONTEOS_VACIOS: ConteosOperacion = {
  pedidos: 0, cancelados: 0, canceladosSinProducto: 0, entregados: 0, entregadosConQueja: 0, entregadosConPromesa: 0, entregadosTarde: 0,
  preparacionMuestras: 0, preparacionMinPromedio: null, productosDisponibles: 0, productosAgotados: 0, productosAgotadosHoy: 0, zonaHoraria: "America/Mexico_City",
};

export interface LlamadaIndicadores {
  readonly organizationId: string;
  readonly propertyIds: readonly string[] | null;
  readonly desde: string;
  readonly hasta: string;
}

export class InMemoryReportesOpsRepository implements ReportesOpsRepository {
  noDisponible = false;
  rechazoSiguiente: ReportesOpsRechazadoError | null = null;
  /** Conteos por fecha `desde` del periodo pedido; sin entrada, CONTEOS_VACIOS. */
  conteosPorDesde = new Map<string, ConteosOperacion>();
  metas = new Map<string, MetasOperacion>();
  solicitudesPorOrg = new Map<string, Solicitud[]>();
  matrizPorOrg = new Map<string, MatrizCatalogo>();
  readonly llamadasIndicadores: LlamadaIndicadores[] = [];
  readonly llamadasSolicitudes: (FiltroSolicitudesOps & { organizationId: string })[] = [];
  readonly guardados: { organizationId: string; actorUserId: string; metas: MetasOperacion }[] = [];

  private async leer<T>(fn: () => T): Promise<LecturaReportesOps<T>> {
    if (this.rechazoSiguiente) {
      const err = this.rechazoSiguiente;
      this.rechazoSiguiente = null;
      throw err;
    }
    if (this.noDisponible) return { disponible: false, valor: null };
    return { disponible: true, valor: fn() };
  }

  indicadores(organizationId: string, propertyIds: readonly string[] | null, desde: string, hasta: string): Promise<LecturaReportesOps<ConteosOperacion>> {
    this.llamadasIndicadores.push({ organizationId, propertyIds, desde, hasta });
    return this.leer(() => this.conteosPorDesde.get(desde) ?? CONTEOS_VACIOS);
  }

  leerMetas(organizationId: string): Promise<LecturaReportesOps<MetasOperacion>> {
    return this.leer(() => this.metas.get(organizationId) ?? { metaCancelacionPct: null, metaQuejaPct: null, metaDemoraPct: null });
  }

  guardarMetas(organizationId: string, actorUserId: string, metas: MetasOperacion): Promise<LecturaReportesOps<MetasOperacion>> {
    return this.leer(() => {
      this.metas.set(organizationId, metas);
      this.guardados.push({ organizationId, actorUserId, metas });
      return metas;
    });
  }

  solicitudes(organizationId: string, filtro: FiltroSolicitudesOps): Promise<LecturaReportesOps<readonly Solicitud[]>> {
    this.llamadasSolicitudes.push({ organizationId, ...filtro });
    return this.leer(() => (this.solicitudesPorOrg.get(organizationId) ?? []).filter((s) => filtro.tipo === null || s.tipo === filtro.tipo).slice(0, filtro.limite));
  }

  matriz(organizationId: string): Promise<LecturaReportesOps<MatrizCatalogo>> {
    return this.leer(() => this.matrizPorOrg.get(organizationId) ?? { sucursales: [], productos: [], celdas: [] });
  }
}
