import { idiomaActivo } from "../i18n/activo.ts";
import { crearFormatos } from "../i18n/formato.ts";

/**
 * Formatea la parte NUMÉRICA de un monto con separador de miles; quien llama antepone "$" o agrega "MXN". Nunca calcula ni
 * redondea: el monto ya viene calculado del backend.
 */
// i18n (P2-4 de la revision #744/#748): delega en `crearFormatos(idiomaActivo())`, el mismo formateador de `useFormatos()`, para que
// haya UN solo formato canonico. En espanol da exactamente lo de siempre (es-MX); en ingles, en-US (mismos separadores).
export function formatMoney(amount: number, decimals: 0 | 2 = 2): string {
  return crearFormatos(idiomaActivo()).numero(amount, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
