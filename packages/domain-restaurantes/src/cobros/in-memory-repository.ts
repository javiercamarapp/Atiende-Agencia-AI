// Doble en memoria de CobrosRepository para pruebas de rutas. NO reproduce los permisos de la base (eso lo prueba
// scripts/verify-cobros-propuestas contra Postgres real): guarda lo que recibe, devuelve lo sembrado y simula la base sin la 117 o un rechazo.
import type { CobrosRechazadoError, CobrosRepository, LecturaCobros, LecturaCobrosSql, LoteImportado, LoteLiquidacion, NuevaLiquidacion } from "./tipos.ts";

export class InMemoryCobrosRepository implements CobrosRepository {
  /** false = base sin la 117. */
  disponible = true;
  rechazoSiguiente: CobrosRechazadoError | null = null;
  lectura: LecturaCobrosSql = { sucursales: [], metodos: [], cierres: [], softrestaurant: [], plataformas: [], lotesImportados: 0 };
  readonly lotes: LoteLiquidacion[] = [];
  readonly importaciones: NuevaLiquidacion[] = [];
  readonly consultas: { organizationId: string; propertyIds: readonly string[] | null; desde: string; hasta: string }[] = [];

  private revisar(): void {
    const r = this.rechazoSiguiente;
    if (r) {
      this.rechazoSiguiente = null;
      throw r;
    }
  }

  async leer(organizationId: string, propertyIds: readonly string[] | null, desde: string, hasta: string): Promise<LecturaCobros<LecturaCobrosSql>> {
    this.consultas.push({ organizationId, propertyIds, desde, hasta });
    this.revisar();
    return this.disponible ? { disponible: true, valor: this.lectura } : { disponible: false, valor: null };
  }

  async listarLotes(_organizationId: string, propertyIds: readonly string[] | null, limite: number): Promise<LecturaCobros<readonly LoteLiquidacion[]>> {
    this.revisar();
    if (!this.disponible) return { disponible: false, valor: null };
    return { disponible: true, valor: this.lotes.filter((l) => propertyIds === null || propertyIds.includes(l.propertyId)).slice(0, limite) };
  }

  async importar(e: NuevaLiquidacion): Promise<LoteImportado | null> {
    this.revisar();
    if (!this.disponible) return null;
    const previo = this.importaciones.findIndex((i) => i.organizationId === e.organizationId && i.huella === e.huella);
    const fechas = e.renglones.map((r) => r.fecha).sort();
    const neto = e.renglones.reduce((s, r) => s + r.neto_centavos, 0);
    if (previo < 0) this.importaciones.push(e);
    return {
      loteId: `lote-${previo < 0 ? this.importaciones.length : previo + 1}`,
      creado: previo < 0,
      filas: e.renglones.length,
      periodoDesde: fechas[0]!,
      periodoHasta: fechas[fechas.length - 1]!,
      netoCentavos: neto,
    };
  }
}
