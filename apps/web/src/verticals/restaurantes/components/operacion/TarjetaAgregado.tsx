// Tarjeta de un agregado por validar (panel movil del operador): pedido original + lo que el cliente quiere agregar + cronometro con color + Aceptar / Rechazar.
// Presentacional: no hace red. Botones >= 56 dp (h-14), desactivados mientras se procesa. El color del cronometro nunca es la unica senal (icono + texto).
import { Button, Card, CardContent, StatusBadge, cn, formatMoney, useT } from "@atiende/ui";
import { restaurantesAgregados } from "@atiende/ui/i18n/restaurantes/agregados";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import type { StatusTone } from "@atiende/ui";
import type { TarjetaAgregado as TarjetaAgregadoDato } from "@atiende/domain-restaurantes/operacion";
import { AlertTriangle, ArrowRight, Clock, MessageCircle, PhoneCall, Store } from "lucide-react";
import { horaEsMx } from "../../../../lib/formato-fecha.ts";
import { ETIQUETA_ESTADO, ETIQUETA_ESTADO_PEDIDO, ETIQUETA_MOTIVO, TEXTO_NIVEL, colorCronometro, enlaceLlamar, enlaceWhatsapp, nivelDeSegundos, textoCronometro } from "../../lib/agregados-presentacion.ts";

const TONO_COLOR: Readonly<Record<ReturnType<typeof colorCronometro>, StatusTone>> = { verde: "neutral", ambar: "warning", rojo: "danger" };
const ICONO_COLOR = { verde: Clock, ambar: Clock, rojo: AlertTriangle } as const;
const TONO_ESTADO: Readonly<Record<TarjetaAgregadoDato["estado"], StatusTone>> = { pendiente: "warning", aceptado: "success", rechazado: "danger", vencido: "danger", cancelado_por_cliente: "neutral", no_aplicable: "neutral" };

export interface TarjetaAgregadoProps {
  readonly tarjeta: TarjetaAgregadoDato;
  /** Segundos de espera ya ajustados al reloj de este telefono. */
  readonly segundos: number;
  readonly ocupado: boolean;
  readonly alAceptar: (t: TarjetaAgregadoDato) => void;
  readonly alRechazar: (t: TarjetaAgregadoDato) => void;
}

export function TarjetaAgregado({ tarjeta: t, segundos, ocupado, alAceptar, alRechazar }: TarjetaAgregadoProps) {
  const tr = useT(restaurantesComun, restaurantesAgregados);
  const abierta = t.estado === "pendiente";
  // Pasados 20 min la solicitud YA es terminal aunque el tick de 5 min no la haya cerrado en la base (el servidor tambien la cerraria al intentar decidir): no se puede aceptar ni rechazar.
  const vencida = abierta && (t.estadoEfectivo === "vencido" || nivelDeSegundos(segundos) === "vencido");
  const color = colorCronometro(segundos);
  const nivel = nivelDeSegundos(segundos);
  const Icono = ICONO_COLOR[color];
  const llamar = enlaceLlamar(t.cliente.telefono);
  const whatsapp = enlaceWhatsapp(t.cliente.telefono);
  const folio = t.pedido.numero !== null ? `#${t.pedido.numero}` : "";
  return (
    <Card data-testid={`tarjeta-agregado-${t.id}`} data-estado={t.estado} data-color={abierta ? color : undefined} className="sube">
      <CardContent className="space-y-3 p-[18px]">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[17px] font-semibold tracking-[-.4px] text-foreground">{tr("restaurantes.agregados.tarjeta.pedido", { folio })}</h3>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Store className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{t.sucursal ?? tr("restaurantes.agregados.tarjeta.sucursal")}</span>
              <span aria-hidden="true">·</span>
              <span>{t.canal === "llamada" ? tr("restaurantes.agregados.tarjeta.llamada") : tr("restaurantes.fuente.whatsapp")}</span>
            </p>
          </div>
          {abierta ? (
            <StatusBadge tone={TONO_COLOR[color]} dot={false} data-testid="cronometro" data-nivel={nivel} >
              <Icono className="size-4" aria-hidden="true" />
              <span>{textoCronometro(segundos)}</span>
            </StatusBadge>
          ) : (
            <StatusBadge tone={TONO_ESTADO[t.estado]} dot={false} className="text-sm">
              {ETIQUETA_ESTADO[t.estado]}
            </StatusBadge>
          )}
        </div>

        {abierta && nivel !== "en_tiempo" && (
          <p role="status" className={cn("text-sm font-medium", nivel === "vencido" ? "text-destructive" : "text-warning")}>
            {TEXTO_NIVEL[nivel]}
          </p>
        )}

        <section aria-label={tr("restaurantes.agregados.tarjeta.quiereAgregar")} className="space-y-1 rounded-2xl bg-secondary p-3.5">
          <h4 className="text-sm font-semibold text-primary">{tr("restaurantes.agregados.tarjeta.quiereAgregar")}</h4>
          <ul className="space-y-0.5">
            {t.agregado.renglones.map((r, i) => (
              <li key={`${r.nombre}-${i}`} className="flex items-baseline justify-between gap-2 text-ui text-foreground">
                <span>
                  {r.cantidad}× {r.nombre}
                </span>
                <span className="tabular-nums">${formatMoney(r.subtotal)}</span>
              </li>
            ))}
          </ul>
          {t.agregado.nota && <p className="text-sm text-muted-foreground">{tr("restaurantes.agregados.tarjeta.notaCliente", { nota: t.agregado.nota })}</p>}
          <p className="flex flex-wrap items-center gap-x-2 pt-1 text-xl font-semibold tabular-nums text-foreground" data-testid="cambio-total">
            <span className="sr-only">{tr("restaurantes.agregados.tarjeta.cambio", { antes: `$${formatMoney(t.agregado.nuevoTotal - t.agregado.total)}`, ahora: `$${formatMoney(t.agregado.nuevoTotal)}` })}</span>
            <span aria-hidden="true" className="font-normal text-muted-foreground">${formatMoney(t.agregado.nuevoTotal - t.agregado.total)}</span>
            <ArrowRight className="size-5 text-muted-foreground" aria-hidden="true" />
            <span aria-hidden="true">${formatMoney(t.agregado.nuevoTotal)}</span>
          </p>
        </section>

        <section aria-label={tr("restaurantes.agregados.tarjeta.pedidoOriginal")} className="space-y-1 border-t border-border pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-muted-foreground">{tr("restaurantes.agregados.tarjeta.pedidoOriginal")}</h4>
            <StatusBadge tone="neutral" dot={false} className="text-sm">
              {ETIQUETA_ESTADO_PEDIDO[t.pedido.estado] ?? t.pedido.estado} · {horaEsMx(t.pedido.creadoEn)}
            </StatusBadge>
          </div>
          <p className="text-ui text-foreground">{t.pedido.renglones.map((r) => `${r.cantidad}× ${r.nombre}`).join(", ") || tr("restaurantes.agregados.tarjeta.sinRenglones")}</p>
          {abierta && t.pedido.yaEnCocina && (
            <p role="note" className="rounded-xl bg-warning-tint px-3 py-2 text-ui text-warning">
              {tr("restaurantes.agregados.tarjeta.yaEnCocina")}
            </p>
          )}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-ui font-medium text-foreground">{t.cliente.nombre}</p>
          {abierta && (llamar || whatsapp) && (
            <div className="flex gap-2">
              {llamar && (
                <Button asChild variant="outline" size="sm">
                  <a href={llamar} aria-label={tr("restaurantes.agregados.tarjeta.llamarA", { nombre: t.cliente.nombre })}>
                    <PhoneCall className="size-4" aria-hidden="true" />
                    {tr("restaurantes.agregados.tarjeta.llamar")}
                  </a>
                </Button>
              )}
              {whatsapp && (
                <Button asChild variant="outline" size="sm">
                  <a href={whatsapp} target="_blank" rel="noopener noreferrer" aria-label={tr("restaurantes.agregados.tarjeta.whatsappA", { nombre: t.cliente.nombre })}>
                    <MessageCircle className="size-4" aria-hidden="true" />
                    {tr("restaurantes.fuente.whatsapp")}
                  </a>
                </Button>
              )}
            </div>
          )}
        </div>

        {vencida ? (
          <p role="status" data-testid="agregado-vencido" className="rounded-xl bg-destructive-tint px-3 py-2 text-ui font-medium text-destructive">
            {tr("restaurantes.agregados.tarjeta.vencida")}
          </p>
        ) : abierta ? (
          <div className="grid grid-cols-2 gap-2 bg-card max-[860px]:sticky max-[860px]:bottom-[84px] max-[860px]:z-10 max-[860px]:py-2">
            <Button type="button" variant="outline" className="h-14" disabled={ocupado} aria-label={tr("restaurantes.agregados.tarjeta.rechazarAria", { folio })} onClick={() => alRechazar(t)}>
              {tr("restaurantes.agregados.tarjeta.rechazar")}
            </Button>
            <Button type="button" className="h-14" loading={ocupado} disabled={ocupado} aria-label={tr("restaurantes.agregados.tarjeta.aceptarAria", { folio })} onClick={() => alAceptar(t)}>
              {tr("restaurantes.agregados.tarjeta.aceptar")}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground" data-testid="resolucion">
            {ETIQUETA_ESTADO[t.estado]}
            {t.motivoRechazo ? `: ${ETIQUETA_MOTIVO[t.motivoRechazo]}${t.notaRechazo ? ` (${t.notaRechazo})` : ""}` : ""}
            {t.resueltoPor ? ` · ${t.resueltoPor}` : ""}
            {t.resueltoEn ? ` · ${horaEsMx(t.resueltoEn)}` : ""}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
