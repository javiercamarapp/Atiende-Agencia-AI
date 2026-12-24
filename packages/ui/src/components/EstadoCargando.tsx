import { AtiendeMark } from "./AtiendeLogo";
import { RegionCargando } from "./CargandoDelegado";
import { Skeleton } from "./ui/skeleton";
import { cn } from "../lib/utils";
import { useT } from "../i18n/proveedor";
import { comun } from "../i18n/mensajes/comun.ts";

export type EstadoCargandoVariante = "bloque" | "pantalla" | "tabla" | "tarjeta";

/**
 * Pantalla de carga: las formas reales con barras que respiran donde irá cada texto. `tarjeta` = tarjeta con renglones, `tabla` =
 * cabecera y `filas`, `bloque` = renglones sueltos y `pantalla` = el logo (arranque de la sesión).
 */
export function EstadoCargando({ lineas = 3, etiqueta: etiquetaProp, variante = "bloque", filas = 5, className }: {
  lineas?: number;
  etiqueta?: string;
  variante?: EstadoCargandoVariante;
  /** Solo `tabla`. */
  filas?: number;
  className?: string;
}) {
  const t = useT(comun);
  const etiqueta = etiquetaProp ?? t("comun.cargando");
  if (variante === "pantalla")
    return (
      <RegionCargando etiqueta={etiqueta} className={cn("min-h-[60vh] justify-items-center", className)}>
        <AtiendeMark animado variante="tinta" className="h-10 w-auto" />
      </RegionCargando>
    );
  if (variante === "tabla")
    return (
      <RegionCargando etiqueta={etiqueta} className={cn("gap-0", className)}>
        {Array.from({ length: filas + 1 }).map((_, i) => (
          <div key={i} className="grid h-10 grid-cols-[2fr_1fr_1fr_1fr] items-center gap-5 border-b border-border px-3 last:border-0">
            {[0, 1, 2, 3].map((j) => (
              <Skeleton key={j} className={cn(i === 0 ? "h-2" : "h-2.5", j === 0 ? "w-4/5" : "w-3/5")} />
            ))}
          </div>
        ))}
      </RegionCargando>
    );
  if (variante === "tarjeta") return <RegionCargando etiqueta={etiqueta} lineas={Math.max(lineas, 4)} className={cn("card min-h-40 p-[18px]", className)} />;
  return <RegionCargando etiqueta={etiqueta} lineas={lineas} className={className} />;
}
