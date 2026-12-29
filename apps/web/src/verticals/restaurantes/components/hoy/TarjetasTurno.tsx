// Rejilla de StatCard del tablero «Turno de hoy». Cada tarjeta con motivo de falta de dato usa el `sinDato` de StatCard («—» + explicacion).
import { CircleX, Timer } from "lucide-react";
import { Banknote, ClipboardList, Receipt, Truck } from "@atiende/ui/iconos";
import { StatCard, cn } from "@atiende/ui";
import type { TarjetaTurno } from "../../lib/turno-hoy.ts";

const ICONO: Readonly<Record<TarjetaTurno["clave"], typeof Banknote>> = { pedidos: ClipboardList, ventas: Banknote, ticket: Receipt, puntuales: Timer, entrega: Truck, cancelados: CircleX };

export function TarjetasTurno({ tarjetas }: { readonly tarjetas: readonly TarjetaTurno[] }) {
  return (
    <div className={cn("grid grid-cols-2 gap-4", tarjetas.length !== 4 && "md:grid-cols-3")}>
      {tarjetas.map((t) => (
        <StatCard key={t.clave} icon={ICONO[t.clave]} label={t.label} value={t.value} {...(t.nota ? { nota: t.nota } : {})} {...(t.sinDato ? { sinDato: t.sinDato } : {})} />
      ))}
    </div>
  );
}
