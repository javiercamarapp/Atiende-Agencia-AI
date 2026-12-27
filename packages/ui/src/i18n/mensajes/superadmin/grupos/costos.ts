/** Superadmin, grupo «costos»: Consumo de IA, facturacion, costos y margen, resultados, contratos y planes. Un PR por grupo edita SOLO este archivo (y su par en en/), sin chocar con los demas. */
import type { superadminComercial } from "../comercial.ts";
import type { superadminCostos } from "../costos.ts";

export interface ModulosSuperadminCostos {
  readonly superadminComercial: typeof superadminComercial;
  readonly superadminCostos: typeof superadminCostos;
}
