// Una entrega que aún no toca, en un renglón: número, colonia y cobro. Solo una está abierta a la vez para que el repartidor lea la dirección a la que va,
// no cuatro tarjetas completas. Al tocarla se abre y la otra se cierra; ninguna acción se pierde.
import { useEffect, useState } from "react";
import { ChevronDown } from "@atiende/ui/iconos";
import { Card, StatusBadge, formatMoney, useT } from "@atiende/ui";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";
import type { CobroEntregaProps } from "./CobroEntrega.tsx";

/** Cuál va abierta: la que eligió la persona y, mientras no elija o esa ya se cerró, la primera. No cambia sola porque llegue otro pedido. */
export function useEntregaAbierta(ids: readonly string[]): readonly [string | null, (id: string) => void] {
  const [abierta, setAbierta] = useState<string | null>(null);
  const primera = ids[0] ?? null;
  const vigente = abierta !== null && ids.includes(abierta);
  useEffect(() => {
    if (!vigente) setAbierta(primera);
  }, [vigente, primera]);
  return [vigente ? abierta : primera, setAbierta];
}

export interface FilaEntregaProps {
  /** Número del pedido; en un servidor anterior que no lo manda, el nombre del cliente. */
  readonly numero: string;
  /** Colonia o, si no viene, la dirección. */
  readonly lugar: string | null;
  readonly total: number;
  readonly forma: CobroEntregaProps["forma"];
  /** Transferencia que el restaurante aún no confirma: es lo único que va en rojo. */
  readonly porConfirmar: boolean;
  readonly estado?: string | undefined;
  readonly nuevo: boolean;
  readonly onAbrir: () => void;
}

export function FilaEntrega({ numero, lugar, total, forma, porConfirmar, estado, nuevo, onAbrir }: FilaEntregaProps) {
  const t = useT(restaurantesChofer);
  return (
    <Card>
      <article aria-label={t("restaurantes.chofer.tarjeta.aria", { numero })}>
        <button type="button" aria-expanded={false} className="flex min-h-16 w-full items-center gap-3 px-[18px] py-3 text-left" onClick={onAbrir} data-testid={`entrega-cerrada-${numero}`}>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate text-lg font-semibold tabular-nums text-foreground">{/^\d+$/.test(numero) ? `#${numero}` : numero}</span>
                {nuevo ? <StatusBadge tone="info">{t("restaurantes.chofer.nuevo.insignia")}</StatusBadge> : null}
                {estado ? <span className="truncate text-sm text-muted-foreground">{estado}</span> : null}
              </span>
              <span className="shrink-0 text-lg font-semibold tabular-nums text-foreground">${formatMoney(total)}</span>
            </span>
            <span className="block truncate text-base text-foreground">{lugar || t("restaurantes.chofer.tarjeta.sinDireccion")}</span>
            <span className={porConfirmar ? "block text-sm font-semibold text-destructive" : "block text-sm text-muted-foreground"}>
              {t(porConfirmar ? "restaurantes.chofer.cobro.pregunta" : forma ? (`restaurantes.chofer.cobro.${forma}` as const) : "restaurantes.chofer.cobro.sinRegistrar")}
            </span>
          </span>
          <ChevronDown className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </article>
    </Card>
  );
}
