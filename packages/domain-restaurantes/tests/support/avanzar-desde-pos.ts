// Las tres fases del avance desde el POS (leer, preguntar, aplicar) en una llamada, para probarlas juntas en memoria. Produccion las corre por separado en
// `autopiloto-tick.ts`: leer y aplicar en sesiones propias, y preguntar al POS sin ninguna abierta.
import { aplicarAvancesPos, consultarEstadosPos, type AutopilotoServicioDeps } from "../../src/autopiloto/servicio.ts";
import type { SoftRestaurantPort, SucursalPos } from "../../src/softrestaurant/types.ts";

export async function avanzarDesdePos(deps: AutopilotoServicioDeps, port: SoftRestaurantPort, sucursal: (propertyId: string) => SucursalPos | null): Promise<number> {
  const comandas = await deps.auto.comandasParaAvance(50);
  if (!comandas.disponible) return 0;
  return aplicarAvancesPos(deps, (await consultarEstadosPos(comandas.valor, port, sucursal)).estados);
}
