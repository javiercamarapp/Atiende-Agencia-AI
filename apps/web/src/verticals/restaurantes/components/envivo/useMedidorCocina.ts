// Medidor de carga de cocina del riel (rediseño estilo Skipper, migracion 114): pedidos abiertos ahora contra el p90 historico de la sucursal en
// esta hora. Solo con dato real: sin la 114, sin historial suficiente (capacidad null), con error o para roles sin lectura, no se dibuja.
import type { MedidorRiel } from "@atiende/ui";
import { traductorActivo } from "@atiende/ui";
import { nivelCocina, type NivelCocina } from "@atiende/ui/plan/Comandera";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { fetchCargaCocina, type CargaCocina } from "../../mapas-client.ts";
import { useLecturaViva } from "./useLecturaViva.ts";

export const CAPACIDAD_MINIMA = 3;

export const SONDEO_CARGA_MS = 60_000;
const t = traductorActivo(restaurantesEnVivo);
const AVISO: Readonly<Record<NivelCocina, () => string | null>> = { normal: () => null, casi: () => t("restaurantes.enVivo.cocina.casi"), llena: () => t("restaurantes.enVivo.cocina.llena") };

/** null = no se dibuja (capacidad desconocida o cero). */
export function medidorDeCarga(carga: CargaCocina, to: string): MedidorRiel | null {
  if (carga.capacidadP90 === null) return null;
  // Con uno o dos pedidos de historial a esta hora la medida no dice nada («3 de 1 · Llena»): no se dibuja.
  const capacidad = Math.round(carga.capacidadP90);
  if (capacidad < CAPACIDAD_MINIMA) return null;
  return {
    abiertos: carga.abiertos,
    capacidad,
    titulo: t("restaurantes.enVivo.cocina.titulo"),
    texto: t("restaurantes.enVivo.cocina.ocupacion", { abiertos: carga.abiertos, capacidad }),
    aviso: AVISO[nivelCocina(carga.abiertos, capacidad)](),
    etiqueta: t("restaurantes.enVivo.medidor", { abiertos: carga.abiertos, capacidad }),
    to,
  };
}

export interface ConexionMedidor {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly to: string;
}

/** `conexion` null = apagado (sesion sin resolver o rol sin acceso): no consulta nada. */
export function useMedidorCocina(conexion: ConexionMedidor | null): MedidorRiel | null {
  const { estado } = useLecturaViva(
    (senal) => (conexion ? fetchCargaCocina(fetch, conexion.apiBaseUrl, conexion.token, conexion.propertyId, senal) : Promise.resolve({ estado: "no_disponible" as const, motivo: "apagado" })),
    conexion ? conexion.propertyId : "apagado",
    SONDEO_CARGA_MS,
  );
  if (!conexion || estado.fase !== "ok") return null;
  return medidorDeCarga(estado.datos, conexion.to);
}
