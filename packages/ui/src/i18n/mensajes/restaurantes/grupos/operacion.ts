/** Restaurantes, grupo «operacion»: Comandas, conversaciones, callbacks, avisos, historial, operacion del dia y repartidor. Un PR por grupo edita SOLO este archivo (y su par en en/), sin chocar con los demas. */
import type { restaurantesOperacion } from "../operacion.ts";
import type { restaurantesCaptura } from "../captura.ts";
import type { restaurantesViajes } from "../viajes.ts";
import type { restaurantesAgregados } from "../agregados.ts";
import type { restaurantesChofer } from "../chofer.ts";
import type { restaurantesAccesoChofer } from "../accesoChofer.ts";
import type { restaurantesPublicas } from "../publicas.ts";
import type { restaurantesEnVivo } from "../enVivo.ts";
import type { restaurantesReportesOps } from "../reportesOps.ts";
import type { restaurantesReparto } from "../reparto.ts";
import type { restaurantesSeguimiento } from "../seguimiento.ts";

export interface ModulosRestaurantesOperacion {
  readonly restaurantesOperacion: typeof restaurantesOperacion;
  readonly restaurantesCaptura: typeof restaurantesCaptura;
  readonly restaurantesViajes: typeof restaurantesViajes;
  readonly restaurantesAgregados: typeof restaurantesAgregados;
  readonly restaurantesChofer: typeof restaurantesChofer;
  readonly restaurantesAccesoChofer: typeof restaurantesAccesoChofer;
  readonly restaurantesPublicas: typeof restaurantesPublicas;
  readonly restaurantesEnVivo: typeof restaurantesEnVivo;
  readonly restaurantesReportesOps: typeof restaurantesReportesOps;
  readonly restaurantesReparto: typeof restaurantesReparto;
  readonly restaurantesSeguimiento: typeof restaurantesSeguimiento;
}
