// Rejilla de StatCard del tablero «Turno de hoy». Cada tarjeta con motivo de falta de dato usa el `sinDato` de StatCard («—» + explicacion).
import { StatCard, cn } from "@atiende/ui";
import type { TarjetaTurno } from "../../lib/turno-hoy.ts";

export function TarjetasTurno({ tarjetas }: { readonly tarjetas: readonly TarjetaTurno[] }) {
  return (
    <div className={cn("grid grid-cols-2 gap-3", tarjetas.length !== 4 && "md:grid-cols-3")}>
      {tarjetas.map((t) => (
        <StatCard key={t.clave} label={t.label} value={t.value} {...(t.nota ? { nota: t.nota } : {})} {...(t.sinDato ? { sinDato: t.sinDato } : {})} />
      ))}
    </div>
  );
}
