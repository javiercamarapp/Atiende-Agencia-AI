// Qué falta capturar de un mes para completar el estado de resultados, con la misma regla del servidor
// (`estado-resultados.ts`): insumos o su porcentaje, nómina, renta, servicios y otros gastos; lo capturado para toda la organización ya cubre a la sucursal.
// La comisión de terminal no cuenta: sin captura se calcula con el porcentaje de los ajustes. Puro, con test.
import type { ConceptoCosto, CostoVista } from "@atiende/domain-restaurantes/cfo";

type Costo = CostoVista["costos"][number];

export const RENGLONES_COSTO: readonly { readonly id: ConceptoCosto; readonly cubren: readonly ConceptoCosto[] }[] = [
  { id: "insumos", cubren: ["insumos", "food_cost_objetivo_pct"] },
  { id: "nomina", cubren: ["nomina"] },
  { id: "renta", cubren: ["renta"] },
  { id: "servicios", cubren: ["servicios"] },
  { id: "otros", cubren: ["otros", "marketing", "mantenimiento"] },
];

export interface RenglonCosto {
  readonly propertyId: string;
  readonly concepto: ConceptoCosto;
  /** Lo capturado que lo cubre; vacío = falta. */
  readonly costos: readonly Costo[];
  /** Capturado para toda la organización, no para esta sucursal. */
  readonly deOrganizacion: boolean;
}

export function renglonesDeCostos(costos: readonly Costo[], mes: string, sucursales: readonly { readonly propertyId: string }[]): readonly RenglonCosto[] {
  const delMes = costos.filter((c) => c.mes.slice(0, 7) === mes && (c.montoCentavos !== null || c.pct !== null));
  return sucursales.flatMap((s) =>
    RENGLONES_COSTO.map(({ id, cubren }) => {
      const propios = delMes.filter((c) => c.propertyId === s.propertyId && cubren.includes(c.concepto));
      const deOrg = propios.length > 0 ? [] : delMes.filter((c) => c.propertyId === null && cubren.includes(c.concepto));
      return { propertyId: s.propertyId, concepto: id, costos: propios.length > 0 ? propios : deOrg, deOrganizacion: deOrg.length > 0 };
    }),
  );
}

/** El siguiente por capturar: el mismo concepto en la sucursal que sigue; si ya está en todas, lo primero que falte. */
export function siguienteFaltante(renglones: readonly RenglonCosto[], actual: { readonly propertyId: string | null; readonly concepto: ConceptoCosto }): RenglonCosto | null {
  const faltan = renglones.filter((r) => r.costos.length === 0);
  const grupo = RENGLONES_COSTO.find((x) => x.cubren.includes(actual.concepto))?.id;
  const orden = [...new Set(renglones.map((r) => r.propertyId))];
  const desde = actual.propertyId === null ? -1 : orden.indexOf(actual.propertyId);
  const mismos = faltan.filter((r) => r.concepto === grupo);
  return mismos.find((r) => orden.indexOf(r.propertyId) > desde) ?? mismos[0] ?? faltan[0] ?? null;
}
