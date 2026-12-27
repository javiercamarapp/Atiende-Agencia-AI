// Botón «Iniciar llamada» del Agente de voz (ver globo-llamada.css): abre la vista previa de llamada. En escritorio flota abajo a la derecha; en tableta y
// teléfono va al final de la página, porque flotando tapaba las tarjetas. Se oculta mientras la vista previa está abierta (`display: none` en el original).
import { createPortal } from "react-dom";
import { useT } from "@atiende/ui";
import { restaurantesAgenteVoz } from "@atiende/ui/i18n/restaurantes/agenteVoz";
import { useEscritorio } from "../components/operacion/useEscritorio.ts";
import "./globo-llamada.css";

export function GloboLlamada({ onAbrir }: { readonly onAbrir: () => void }) {
  const t = useT(restaurantesAgenteVoz);
  const flota = useEscritorio();
  const boton = (
    <button type="button" className={flota ? "globo-llamada" : "globo-llamada globo-llamada--en-sitio"} data-testid="globo-llamada" aria-label={t("restaurantes.agenteVoz.globo.etiqueta")} onClick={onAbrir}>
      <span className="globo-llamada__orbe" aria-hidden="true" />
      <span>{t("restaurantes.agenteVoz.globo.texto")}</span>
    </button>
  );
  return flota ? createPortal(boton, document.body) : boton;
}
