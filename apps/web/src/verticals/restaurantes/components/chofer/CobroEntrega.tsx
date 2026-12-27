// Lo que el repartidor necesita ver sin buscar: cuánto cobrar, cómo, el cambio que debe llevar y cómo llegar. Una transferencia solo dice «no cobres»
// cuando el restaurante ya la verificó; mientras no, dice que pregunte.
import { Navigation } from "lucide-react";
import { StatusBadge, formatMoney, useT } from "@atiende/ui";
import type { Clave, StatusTone } from "@atiende/ui";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";
import { cambioDe } from "../../lib/chofer-entregas.ts";
import type { EstadoTransferencia } from "../../lib/orders-client.ts";

export interface CobroEntregaProps {
  readonly forma: "efectivo" | "tarjeta" | "transferencia" | null;
  readonly total: number;
  readonly pagaCon?: number | null | undefined;
  readonly transferencia?: EstadoTransferencia | null | undefined;
}

const FORMA: Readonly<Record<NonNullable<CobroEntregaProps["forma"]>, { readonly clave: Clave; readonly tono: StatusTone }>> = {
  efectivo: { clave: "restaurantes.chofer.cobro.efectivo", tono: "neutral" },
  tarjeta: { clave: "restaurantes.chofer.cobro.tarjeta", tono: "neutral" },
  transferencia: { clave: "restaurantes.chofer.cobro.transferencia", tono: "neutral" },
};

export function CobroEntrega({ forma, total, pagaCon, transferencia }: CobroEntregaProps) {
  const t = useT(restaurantesChofer);
  const pagado = forma === "transferencia" && transferencia === "verificado";
  const porConfirmar = forma === "transferencia" && !pagado;
  const cambio = forma === "efectivo" ? cambioDe(total, pagaCon ?? null) : null;
  return (
    <div className="sub flex flex-col gap-1" data-testid="cobro-entrega">
      <p className="m-0 text-sm font-semibold text-muted-foreground">{t(pagado ? "restaurantes.chofer.cobro.yaPagado" : porConfirmar ? "restaurantes.chofer.cobro.pregunta" : "restaurantes.chofer.cobro.titulo")}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="font-display text-2xl font-semibold tabular-nums text-foreground">${formatMoney(total)}</b>
        <StatusBadge tone={pagado ? "success" : porConfirmar ? "danger" : forma ? FORMA[forma].tono : "neutral"} dot={false}>
          {t(forma ? FORMA[forma].clave : "restaurantes.chofer.cobro.sinRegistrar")}
        </StatusBadge>
      </div>
      {cambio !== null && pagaCon != null && (
        <p className="m-0 text-base font-semibold tabular-nums text-foreground" data-testid="cobro-cambio">
          {cambio > 0 ? t("restaurantes.chofer.cobro.pagaCon", { paga: formatMoney(pagaCon), cambio: formatMoney(cambio) }) : t("restaurantes.chofer.cobro.exacto")}
        </p>
      )}
      {porConfirmar && <p className="m-0 text-base font-semibold text-destructive">{t(transferencia === "no_llego" ? "restaurantes.chofer.cobro.transferenciaNoLlego" : "restaurantes.chofer.cobro.transferenciaPorVerificar")}</p>}
    </div>
  );
}

export function ComoLlegar({ texto }: { readonly texto: string }) {
  const t = useT(restaurantesChofer);
  return (
    <p className="m-0 flex items-start gap-2 text-base text-foreground" data-testid="como-llegar">
      <Navigation className="mt-1 size-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
      <span className="[overflow-wrap:anywhere]">
        <b>{t("restaurantes.chofer.cobro.comoLlegar")}:</b> {texto}
      </span>
    </p>
  );
}
