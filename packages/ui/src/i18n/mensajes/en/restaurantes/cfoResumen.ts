import type { Traduccion } from "../../../tipos.ts";
import type { restaurantesCfoResumen } from "../../restaurantes/cfoResumen.ts";

export const restaurantesCfoResumenEn: Traduccion<typeof restaurantesCfoResumen> = {
  "restaurantes.cfoResumen.sinDato": "{etiqueta}: no data",
  "restaurantes.cfoResumen.porSucursal": "KPIs by branch",
  "restaurantes.cfoResumen.indicador": "KPI",
  "restaurantes.cfoResumen.cargando": "Loading the summary…",
  "restaurantes.cfoResumen.loImportante": "What matters most",
  "restaurantes.cfoResumen.ordenar": "Sort findings",
  "restaurantes.cfoResumen.porImpacto": "By money",
  "restaurantes.cfoResumen.porUrgencia": "By urgency",
  "restaurantes.cfoResumen.nadaUrgente": "Nothing urgent this period",
  "restaurantes.cfoResumen.nadaUrgenteMensaje": "No figure is out of the ordinary.",
  "restaurantes.cfoResumen.narrado": "In a few words",
  "restaurantes.cfoResumen.sinNarrativa": "Not enough data to write the summary.",
  "restaurantes.cfoResumen.indicadores": "KPIs",
  "restaurantes.cfoResumen.costoAgente": "Agent cost shared by the whole organization: {monto}",
  "restaurantes.cfoResumen.llmSinDato": " (part without data)",
  "restaurantes.cfoResumen.verTodos": "Show the other {n}",
  "restaurantes.cfoResumen.verMenos": "Show less",
  "restaurantes.cfoResumen.masIndicadores": "More KPIs",
};
