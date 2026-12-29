// Un mes («diciembre de 2026») en el idioma del panel: el campo del navegador lo escribe en el del equipo.
import { useState } from "react";
import { CalendarDays } from "../iconos.ts";

import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { campoBase } from "../components/ui/field-styles";
import { aDia, hoyLocal } from "../lib/calendario";
import { cn } from "../lib/utils";
import { useT } from "../i18n/proveedor";
import { useFormatos } from "../i18n/useFormatos";
import { datos } from "../i18n/mensajes/datos.ts";
import type { CampoCalendario } from "./CampoFecha";
import { PanelMeses } from "./PanelMeses";

/** `valor`, `min` y `max` son «aaaa-mm». */
export interface CampoMesProps extends CampoCalendario {
  readonly valor: string | null;
  readonly alCambiar: (mes: string) => void;
}

export function CampoMes({ valor, alCambiar, min, max, etiqueta, className, deshabilitado, "aria-required": _obligatorio, ...campo }: CampoMesProps) {
  const t = useT(datos);
  const f = useFormatos();
  const [abierto, setAbierto] = useState(false);
  const dia = aDia(valor);
  const texto = dia ? f.fecha(dia, "mesAnio", "UTC") : t("datos.fecha.eligeMes");
  return (
    <Popover open={abierto} onOpenChange={setAbierto}>
      <PopoverTrigger asChild>
        <button type="button" {...campo} disabled={deshabilitado} aria-label={`${etiqueta}: ${texto}`} data-valor={valor ?? ""} className={cn(campoBase, "flex h-[var(--h-ctl)] items-center gap-2 text-left", className)}>
          <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className={cn("min-w-0 flex-1 truncate first-letter:uppercase", !dia && "text-muted-foreground")}>{texto}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={etiqueta} className="w-[17rem]">
        <PanelMeses
          mes={dia ? valor! : hoyLocal().slice(0, 7)}
          elegido={valor}
          min={min}
          max={max}
          alElegir={(m) => {
            alCambiar(m);
            setAbierto(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
