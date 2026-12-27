// Historial de transiciones de un pedido (A-03): quien lo movio (equipo, agente, POS o sistema), de que estado a cual, cuando y con que motivo.
// Lee `order_status_events` (append-only, una fila por transicion). Base sin migrar: estado honesto, sin lista.
import { useEffect, useState } from "react";
import { Button, EstadoCargando, EstadoError, EstadoVacio, FormDialog, useT } from "@atiende/ui";
import { restaurantesAutopiloto } from "@atiende/ui/i18n/restaurantes/autopiloto";
import { MOTIVO_CANCELACION_ETIQUETAS, etiquetaActor, fetchHistorialPedido } from "../lib/autopiloto-client.ts";
import type { EventoEstado, MotivoCancelacion } from "../lib/autopiloto-client.ts";
import { fechaHoraEsMx } from "../../../lib/formato-fecha.ts";
import { ORDER_STATUS_LABELS } from "../lib/orders-client.ts";

export function HistorialPedidoDialogo({
  orderId,
  titulo,
  onClose,
  apiBaseUrl,
  token,
  propertyId,
}: {
  /** `null` = cerrado. */
  readonly orderId: string | null;
  readonly titulo: string;
  readonly onClose: () => void;
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
}) {
  const t = useT(restaurantesAutopiloto);
  const [datos, setDatos] = useState<{ readonly disponible: boolean; readonly eventos: readonly EventoEstado[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    if (!orderId) return;
    let cancelado = false;
    setDatos(null);
    setError(null);
    fetchHistorialPedido(fetch, apiBaseUrl, token, propertyId, orderId)
      .then((r) => !cancelado && setDatos(r))
      .catch((err) => !cancelado && setError(err instanceof Error ? err.message : t("restaurantes.autopiloto.historial.error")));
    return () => {
      cancelado = true;
    };
  }, [orderId, apiBaseUrl, token, propertyId, intento]);

  return (
    <FormDialog
      open={orderId !== null}
      onOpenChange={(o) => !o && onClose()}
      titulo={t("restaurantes.autopiloto.historial.titulo")}
      subtitulo={titulo}
      anchoClase="max-w-2xl"
      footer={
        <Button type="button" variant="outline" onClick={onClose}>
          {t("restaurantes.autopiloto.historial.cerrar")}
        </Button>
      }
    >
      {error ? (
        <EstadoError mensaje={error} onReintentar={() => setIntento((n) => n + 1)} />
      ) : datos === null ? (
        <EstadoCargando etiqueta={t("restaurantes.autopiloto.historial.cargando")} />
      ) : !datos.disponible ? (
        <EstadoVacio mensaje={t("restaurantes.autopiloto.historial.noDisponible")} />
      ) : datos.eventos.length === 0 ? (
        <EstadoVacio mensaje={t("restaurantes.autopiloto.historial.vacio")} />
      ) : (
        <ol className="m-0 grid list-none gap-2 p-0" data-testid="historial-pedido">
          {datos.eventos.map((e, i) => (
            <li key={`${e.at}-${i}`} className="text-sm text-foreground">
              <span className="font-medium">
                {e.desde ? `${ORDER_STATUS_LABELS[e.desde]} → ` : t("restaurantes.autopiloto.historial.creadoComo")}

                {ORDER_STATUS_LABELS[e.hacia]}
              </span>
              <span className="block text-xs text-muted-foreground">
                {etiquetaActor(e.actor)} · {fechaHoraEsMx(e.at)}
                {e.motivo ? ` · ${MOTIVO_CANCELACION_ETIQUETAS[e.motivo as MotivoCancelacion] ?? e.motivo.replace(/_/g, " ")}` : ""}
              </span>
            </li>
          ))}
        </ol>
      )}
    </FormDialog>
  );
}
