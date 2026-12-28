// Barra apilada «por canal» con etiquetas y conteos (el color nunca es la unica señal: cada tramo lleva su texto). Tonos de serie: verde y ambar son de
// estados, y un canal no es bueno ni malo.
import { ConLogo } from "../../../../components/LogoServicio.tsx";
import { Card, CardContent, useT } from "@atiende/ui";
import { restaurantesOperacion } from "@atiende/ui/i18n/restaurantes/operacion";
import type { CanalTurno } from "../../lib/turno-hoy.ts";

const TRAMOS = ["bg-[var(--serie-1)]", "bg-[var(--serie-2)]", "bg-[var(--serie-4)]", "bg-[var(--serie-3)]", "bg-[var(--serie-5)]"] as const;
const RELLENOS = ["fill-[var(--serie-1)]", "fill-[var(--serie-2)]", "fill-[var(--serie-4)]", "fill-[var(--serie-3)]", "fill-[var(--serie-5)]"] as const;

export function BarraCanales({ canales }: { readonly canales: readonly CanalTurno[] }) {
  const t = useT(restaurantesOperacion);
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <h2 className="sec-t">{t("restaurantes.operacion.turno.porCanal")}</h2>
        {canales.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">{t("restaurantes.operacion.turno.porCanalVacio")}</p>

        ) : (
          <>
            {/* SVG con porcentajes como atributos (el guard prohibe `style` en linea): cada tramo empieza donde termina el anterior. */}
            <div className="h-3 w-full overflow-hidden rounded-full bg-canvas">
              <svg role="img" aria-label={canales.map((c) => `${c.etiqueta} ${c.total}`).join(", ")} width="100%" height="100%" preserveAspectRatio="none">
                {canales.map((c, i) => (
                  <rect key={c.canal} x={`${canales.slice(0, i).reduce((s, x) => s + x.porcentaje, 0)}%`} y="0" width={`${c.porcentaje}%`} height="100%" className={RELLENOS[i % RELLENOS.length]} />
                ))}
              </svg>
            </div>
            <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-sm text-foreground">
              {canales.map((c, i) => (
                <li key={c.canal} className="flex items-center gap-1.5">
                  <span aria-hidden="true" className={`size-2 rounded-full ${TRAMOS[i % TRAMOS.length]}`} />
                  <ConLogo nombre={c.etiqueta} /> <span className="tabular-nums text-muted-foreground">{c.total} ({c.porcentaje}%)</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
