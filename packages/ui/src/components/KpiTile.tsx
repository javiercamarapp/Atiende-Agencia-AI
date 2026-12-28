// KPI con sparkline de Likida (`admin/ui/kit.tsx` KpiTile): chip de icono, cifra grande, etiqueta que puede
// envolver a dos lineas y, tras un divisor punteado, la serie real con su tendencia. `valor === null` = no
// medible: pinta "-" y el motivo en `vacio`, NUNCA un 0 con cara de medicion; la serie solo se dibuja si
// la pagina la trae real (nunca un sparkline plano de relleno).
import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { resolverFormato, type FormatoPreset } from "../lib/formato-preset";
import { CargandoLogo } from "./CargandoLogo";
import { CifraTexto } from "./Cifra";
import { SparklineConsola, Tendencia } from "./graficas";
import { useT } from "../i18n/proveedor";
import { datos } from "../i18n/mensajes/datos.ts";

export interface KpiTileProps {
  /** Elemento ya armado (`<Icon className="size-[15px]" strokeWidth={1.75} />`). */
  readonly icono: ReactNode;
  readonly etiqueta: string;
  /** `null` = no medible. */
  readonly valor: number | null;
  readonly formato?: FormatoPreset;
  /** Variacion % contra el periodo previo; `null` = sin historia suficiente. Omitida = sin concepto de tendencia. */
  readonly tendencia?: number | null;
  readonly sparkline?: readonly number[];
  /** Por que no hay serie ("sin historia suficiente"). */
  readonly vacio?: string;
  /** Nota fija de una linea (cita, aclaracion del supuesto): se pinta siempre que se pasa. */
  readonly nota?: string;
  /** Carga en curso: la cifra se sustituye por el logo que respira (linea) sin cambiar el alto de la tarjeta. */
  readonly cargando?: boolean;
  readonly className?: string;
}

export function KpiTile({ icono, etiqueta, valor, formato = "numero", tendencia, sparkline, vacio, nota, cargando = false, className }: KpiTileProps) {
  const t = useT(datos);
  const noMedible = valor === null || !Number.isFinite(valor);
  const texto = noMedible ? "—" : resolverFormato(formato)(valor);
  return (
    <div className={cn("kpi h-full", className)} aria-busy={cargando || undefined}>
      <span className="kpi-c">
        <span className="kpi-l">
          <span className="line-clamp-2 min-w-0">{etiqueta}</span>
        </span>
        <span className="placa placa-s" aria-hidden="true">
          {icono}
        </span>
      </span>
      <div
        data-testid="kpi-tile-valor"
        className={cn("kpi-v", noMedible && "text-faint")}
        title={noMedible || cargando ? undefined : texto}
        aria-label={noMedible ? t("datos.sinDato", { etiqueta }) : undefined}
      >
        {cargando ? <CargandoLogo tamano="linea" etiqueta={t("datos.cargandoEtiqueta", { etiqueta })} /> : noMedible ? texto : <CifraTexto texto={texto} />}
      </div>
      {vacio ? (
        <p className="kpi-s">{vacio}</p>
      ) : sparkline && sparkline.length > 1 ? (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SparklineConsola valores={sparkline} alto={20} />
          </div>
          {tendencia !== undefined && <Tendencia valor={tendencia} />}
        </div>
      ) : null}
      {nota && <p className="kpi-s">{nota}</p>}
    </div>
  );
}
