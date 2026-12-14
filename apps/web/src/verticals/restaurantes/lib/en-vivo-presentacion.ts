// Presentacion de En vivo (rediseño estilo Skipper, 14-dic-2026): funciones puras para textos de estado, antiguedad del GPS y montos.
// Dato ausente = null -> «sin dato» (lo decide quien pinta), nunca un 0 inventado.
import { formatMoney, traductorActivo, type Clave } from "@atiende/ui";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";

const ESTADOS = new Set(["pending", "por_aprobar", "preparando", "listo_para_recoger", "en_camino", "problema", "entregado", "completado", "cancelado"]);

const t = traductorActivo(restaurantesEnVivo);

/** Etiqueta del estado de un pedido; un estado que esta version no conoce se muestra tal cual (no se esconde). */
export function etiquetaEstado(estado: string): string {
  return ESTADOS.has(estado) ? t(`restaurantes.enVivo.estado.${estado}` as Clave) : estado;
}

/** «40 s» / «3 min» / «2 h»: antiguedad de un dato en segundos. */
export function textoAntiguedad(segundos: number): string {
  const s = Math.max(0, Math.round(segundos));
  if (s < 60) return t("restaurantes.enVivo.segundos", { n: s });
  const min = Math.round(s / 60);
  if (min < 60) return t("restaurantes.enVivo.minutos", { n: min });
  return `${Math.floor(min / 60)} h`;
}

/** Centavos -> «$3,450» (sin decimales: cifras de un vistazo). */
export function textoCentavos(centavos: number): string {
  return "$" + formatMoney(centavos / 100, 0);
}

/** Minutos -> «21 min»; null = sin dato. */
export function textoMinutos(minutos: number | null): string | null {
  return minutos === null ? null : t("restaurantes.enVivo.minutos", { n: Math.round(minutos) });
}
