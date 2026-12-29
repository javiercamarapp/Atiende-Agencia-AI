// Las ejecuciones recientes de un agente, un cuadro por cada una, de la más vieja a la más nueva. La que falló cambia de forma además de color:
// se distingue sin ver el color. El detalle de cada una está en la tabla de abajo.
import { X } from "@atiende/ui/iconos";
import { cn, useT } from "@atiende/ui";
import { superadminAgentes } from "@atiende/ui/i18n/superadmin/agentes";

export const CUADROS_MAXIMOS = 20;
type Estado = "ok" | "parcial" | "fallo";

/** `corridas` viene de la más nueva a la más vieja, como la manda el servidor. */
export function CuadrosCorridas({ corridas }: { readonly corridas: readonly { readonly id: string; readonly estado: Estado }[] }) {
  const t = useT(superadminAgentes);
  if (corridas.length === 0) return <p className="text-xs text-muted-foreground">{t("superadmin.agentes.cuadros.vacio")}</p>;
  const visibles = corridas.slice(0, CUADROS_MAXIMOS).reverse();
  const n = (e: Estado) => visibles.filter((c) => c.estado === e).length;
  const partes = [
    t("superadmin.agentes.cuadros.ok", { count: n("ok") }),
    n("parcial") > 0 ? t("superadmin.agentes.cuadros.parcial", { count: n("parcial") }) : null,
    n("fallo") > 0 ? t("superadmin.agentes.cuadros.fallo", { count: n("fallo") }) : null,
  ].filter(Boolean);
  return (
    <div className="grid gap-1.5">
      <div aria-hidden="true" data-testid="cuadros-corridas" className="flex flex-wrap gap-1">
        {visibles.map((c) =>
          c.estado === "fallo" ? (
            <X key={c.id} data-estado="fallo" strokeWidth={3} className="size-4 rounded-full bg-danger-tint p-0.5 text-destructive" />
          ) : (
            <i key={c.id} data-estado={c.estado} className={cn("size-4 rounded-sm", c.estado === "ok" ? "bg-chart-1" : "border-2 border-warning bg-warning-tint")} />
          ),
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("superadmin.agentes.cuadros.resumen", { n: visibles.length, partes: partes.join(", ") })}</p>
    </div>
  );
}
