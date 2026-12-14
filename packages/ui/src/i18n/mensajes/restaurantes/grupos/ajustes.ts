/** Restaurantes, grupo «ajustes»: Configuracion, login, demo y vista previa. Un PR por grupo edita SOLO este archivo (y su par en en/), sin chocar con los demas. */
import type { restaurantesConfiguracion } from "../configuracion.ts";
import type { restaurantesPreview } from "../preview.ts";

export interface ModulosRestaurantesAjustes {
  readonly restaurantesConfiguracion: typeof restaurantesConfiguracion;
  readonly restaurantesPreview: typeof restaurantesPreview;
}
