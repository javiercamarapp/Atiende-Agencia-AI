// Los próximos 30 días, un cuadro por día: lleno, el día que renueva una cuenta. Debajo, cuál y cuándo.
import { cn, useT } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";

const DIAS = 30;
const DIA_MS = 86_400_000;

export interface Renovacion {
  readonly id: string;
  readonly nombre: string;
  /** Instante de la renovación. */
  readonly cuando: string;
}

const alInicioDelDia = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());

/** Las que caen de hoy a 30 días, con a cuántos días está cada una, de la más cercana a la más lejana. */
export function renovacionesProximas(todas: readonly Renovacion[], ahora: Date): readonly (Renovacion & { readonly dia: number })[] {
  return todas
    .map((r) => ({ ...r, dia: Math.round((alInicioDelDia(new Date(r.cuando)) - alInicioDelDia(ahora)) / DIA_MS) }))
    .filter((r) => r.dia >= 0 && r.dia <= DIAS)
    .sort((a, b) => a.dia - b.dia);
}

export function Renovaciones30Dias({ renovaciones, ahora, fecha }: { readonly renovaciones: readonly Renovacion[]; readonly ahora: Date; readonly fecha: (iso: string) => string }) {
  const t = useT(superadminCostos);
  const lista = renovacionesProximas(renovaciones, ahora);
  if (lista.length === 0) return <p className="text-sm text-muted-foreground">{t("superadmin.costos.fact.renovaciones30Vacio")}</p>;
  const dias = new Set(lista.map((r) => r.dia));
  return (
    <div className="grid gap-3">
      <div aria-hidden="true" data-testid="renovaciones-30">
        <div className="grid grid-cols-[repeat(31,minmax(0,1fr))] gap-0.5">
          {Array.from({ length: DIAS + 1 }, (_, d) => (
            <i key={d} data-renueva={dias.has(d) || undefined} className={cn("h-3 rounded-sm", dias.has(d) ? "bg-chart-1" : "bg-chart-6")} />
          ))}
        </div>
        <div className="mt-1 flex justify-between text-xs text-muted-foreground">
          <span>{t("superadmin.costos.fact.hoy")}</span>
          <span>{fecha(new Date(ahora.getTime() + DIAS * DIA_MS).toISOString())}</span>
        </div>
      </div>
      <ul className="lista" aria-label={t("superadmin.costos.fact.renovaciones")}>
        {lista.map((r) => (
          <li key={r.id} className="li">
            <span className="sp li-t">{r.nombre}</span>
            <span className="text-sm text-muted-foreground">
              {fecha(r.cuando)} · {r.dia === 0 ? t("superadmin.costos.fact.hoy").toLowerCase() : t("superadmin.costos.fact.enDias", { count: r.dia })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
