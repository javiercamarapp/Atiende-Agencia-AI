import type { ReactNode } from "react";
import { CargandoLogo } from "./CargandoLogo";
import { Skeleton } from "./ui/skeleton";
import { useCargaRetenida } from "../lib/carga-coordinador";
import { cn } from "../lib/utils";
import { useT } from "../i18n/proveedor";
import { comun } from "../i18n/mensajes/comun.ts";

/** Indicador en línea de una acción en curso (botones, confirmaciones, toasts). Decorativo: el control ya anuncia `aria-busy`. */
export function IconoDeCarga({ cargando, reposo = null }: { cargando: boolean; reposo?: ReactNode; className?: string; strokeWidth?: number }) {
  const retenida = useCargaRetenida(cargando, "linea");
  return retenida ? <CargandoLogo tamano="linea" decorativo /> : <>{reposo}</>;
}

/** Región que carga: barras que respiran donde irá el contenido, con su etiqueta para el lector de pantalla. */
export function RegionCargando({ etiqueta: etiquetaProp, className, lineas = 3, children }: { etiqueta?: string; className?: string; lineas?: number; children?: ReactNode }) {
  const t = useT(comun);
  const etiqueta = etiquetaProp ?? t("comun.cargando");
  return (
    <div role="status" aria-busy="true" aria-label={etiqueta} data-carga="" className={cn("sk-carga grid content-center gap-3", className)}>
      <span className="sr">{etiqueta}</span>
      {children ?? Array.from({ length: lineas }).map((_, i) => <Skeleton key={i} className={cn("h-2.5", i === lineas - 1 ? "w-3/5" : "w-full")} />)}
    </div>
  );
}
