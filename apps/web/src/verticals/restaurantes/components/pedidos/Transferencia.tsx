// Pago por transferencia de un pedido: insignia con su estado real y las dos decisiones del equipo («Verificada» y «No llegó»), siempre con confirmación.
// Backend: POST .../admin/orders/:orderId/pago-transferencia/{verificar,no-llego} (roles de gestión, alcance por sucursal y bitácora).
import { useState } from "react";
import type { ReactElement } from "react";
import { Landmark } from "lucide-react";
import { Check, X } from "@atiende/ui/iconos";
import { Button, StatusBadge, formatMoney, notify, useConfirm, useT } from "@atiende/ui";
import type { StatusTone } from "@atiende/ui";
import { restaurantesPedidos } from "@atiende/ui/i18n/restaurantes/pedidos";
import { etiquetaFolio, revisarTransferencia } from "../../lib/orders-client.ts";
import type { EstadoTransferencia, OrderSummary } from "../../lib/orders-client.ts";

const TONO: Readonly<Record<EstadoTransferencia, StatusTone>> = { pendiente: "warning", por_verificar: "warning", verificado: "success", no_llego: "danger" };

/** ¿Alguien del equipo tiene que revisar la cuenta? */
export function transferenciaPorRevisar(o: Pick<OrderSummary, "pagoTransferenciaEstado">): boolean {
  return o.pagoTransferenciaEstado === "pendiente" || o.pagoTransferenciaEstado === "por_verificar";
}

export function InsigniaTransferencia({ order }: { readonly order: Pick<OrderSummary, "id" | "pagoTransferenciaEstado"> }) {
  const t = useT(restaurantesPedidos);
  const estado = order.pagoTransferenciaEstado;
  if (!estado) return null;
  return (
    <StatusBadge tone={TONO[estado]} data-testid={`transferencia-${order.id}`}>
      {t(`restaurantes.pedidos.transferencia.estado.${estado}`)}
    </StatusBadge>
  );
}

export type DecisionTransferencia = "verificado" | "no_llego";

/** Confirma, guarda y avisa. `ocupado` = id del pedido que se está guardando; `dialogo` se monta una vez. */
export function useRevisarTransferencia(conexion: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string }, onGuardado: (order: OrderSummary, estado: DecisionTransferencia) => void): {
  readonly ocupado: string | null;
  readonly revisar: (order: OrderSummary, estado: DecisionTransferencia) => Promise<void>;
  readonly dialogo: ReactElement;
} {
  const t = useT(restaurantesPedidos);
  const { confirmar, dialogo } = useConfirm();
  const [ocupado, setOcupado] = useState<string | null>(null);
  async function revisar(order: OrderSummary, estado: DecisionTransferencia): Promise<void> {
    const folio = etiquetaFolio(order);
    const ok = await confirmar({
      titulo: t(`restaurantes.pedidos.transferencia.confirmar.${estado}.titulo`, { total: formatMoney(order.total) }),
      descripcion: t(`restaurantes.pedidos.transferencia.confirmar.${estado}.descripcion`, { folio, cliente: order.customerName }),
      confirmar: t(`restaurantes.pedidos.transferencia.confirmar.${estado}.boton`),
      ...(estado === "no_llego" ? { tono: "danger" as const } : {}),
    });
    if (!ok) return;
    setOcupado(order.id);
    try {
      await revisarTransferencia(fetch, conexion.apiBaseUrl, conexion.token, conexion.propertyId, order.id, estado);
      notify.success(t(`restaurantes.pedidos.transferencia.exito.${estado}`, { folio }));
      onGuardado(order, estado);
    } catch (err) {
      notify.error(err instanceof Error && err.message ? err.message : t("restaurantes.pedidos.transferencia.error"));
    } finally {
      setOcupado(null);
    }
  }
  return { ocupado, revisar, dialogo };
}

/** Los dos botones. En «Verificada» solo queda corregir; en «No llegó» solo queda verificar cuando por fin llegue. */
export function BotonesTransferencia({ order, ocupado, onRevisar, grandes = false }: { readonly order: OrderSummary; readonly ocupado: boolean; readonly onRevisar: (order: OrderSummary, estado: DecisionTransferencia) => void; readonly grandes?: boolean }) {
  const t = useT(restaurantesPedidos);
  const estado = order.pagoTransferenciaEstado;
  if (!estado) return null;
  const tamano = grandes ? { className: "max-[700px]:h-12 max-[700px]:flex-1" } : { size: "sm" as const };
  if (estado === "verificado") {
    return (
      <Button type="button" variant="ghost" {...tamano} disabled={ocupado} loading={ocupado} onClick={() => onRevisar(order, "no_llego")}>
        {t("restaurantes.pedidos.transferencia.corregir")}
      </Button>
    );
  }
  return (
    <>
      <Button type="button" {...tamano} disabled={ocupado} loading={ocupado} onClick={() => onRevisar(order, "verificado")} iconLeft={<Check aria-hidden="true" />}>
        {t("restaurantes.pedidos.transferencia.verificada")}
      </Button>
      {estado !== "no_llego" && (
        <Button type="button" variant="danger-outline" {...tamano} disabled={ocupado} onClick={() => onRevisar(order, "no_llego")} iconLeft={<X aria-hidden="true" />}>
          {t("restaurantes.pedidos.transferencia.noLlego")}
        </Button>
      )}
    </>
  );
}

/** Recuadro del detalle: qué pasa con la transferencia y qué hacer. */
export function RecuadroTransferencia({ order, ocupado, onRevisar }: { readonly order: OrderSummary; readonly ocupado: boolean; readonly onRevisar: (order: OrderSummary, estado: DecisionTransferencia) => void }) {
  const t = useT(restaurantesPedidos);
  const estado = order.pagoTransferenciaEstado;
  if (!estado) return null;
  return (
    <div className="sub flex flex-wrap items-center gap-3" data-testid="detalle-transferencia">
      <Landmark className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
      <div className="min-w-0 flex-1 basis-60">
        <InsigniaTransferencia order={order} />
        <p className="m-0 mt-1 text-ui text-foreground">{t(`restaurantes.pedidos.transferencia.aviso.${estado}`)}</p>
      </div>
      <div className="flex flex-wrap gap-2 max-[700px]:w-full">
        <BotonesTransferencia order={order} ocupado={ocupado} onRevisar={onRevisar} grandes />
      </div>
    </div>
  );
}
