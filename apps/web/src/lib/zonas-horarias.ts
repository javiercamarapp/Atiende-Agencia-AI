import type { restaurantesConfiguracion } from "@atiende/ui/i18n/restaurantes/configuracion";

/** Zonas horarias de México con la clave de su nombre (catálogo `restaurantesConfiguracion`). */
export const ZONAS_HORARIAS_MX = [
  ["America/Mexico_City", "restaurantes.configuracion.tz.mexicoCity"],
  ["America/Merida", "restaurantes.configuracion.tz.merida"],
  ["America/Cancun", "restaurantes.configuracion.tz.cancun"],
  ["America/Tijuana", "restaurantes.configuracion.tz.tijuana"],
  ["America/Chihuahua", "restaurantes.configuracion.tz.chihuahua"],
  ["America/Hermosillo", "restaurantes.configuracion.tz.hermosillo"],
  ["America/Mazatlan", "restaurantes.configuracion.tz.mazatlan"],
] as const satisfies readonly (readonly [string, keyof typeof restaurantesConfiguracion])[];
