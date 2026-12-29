// Tarjeta de un agregado por validar: si ya está en cocina, qué quiere agregar (con su foto), cómo cambia el total y los dos botones; lo que ya tenía, después.
// Presentacional: no hace red. Botones >= 56 dp (h-14), desactivados mientras se procesa. El color del cronometro nunca es la unica senal (icono + texto).
import { Button, Card, CardContent, FotoPlatillo, StatusBadge, cn, formatMoney, useT } from "@atiende/ui";
import { restaurantesAgregados } from "@atiende/ui/i18n/restaurantes/agregados";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import type { StatusTone } from "@atiende/ui";
import type { TarjetaAgregado as TarjetaAgregadoDato } from "@atiende/domain-restaurantes/operacion";
import { PhoneCall } from "lucide-react";
import { AlertTriangle, ArrowRight, Clock, MessageCircle, Store } from "@atiende/ui/iconos";
import { horaEsMx } from "../../../../lib/formato-fecha.ts";
import { ETIQUETA_ESTADO, ETIQUETA_ESTADO_PEDIDO, ETIQUETA_MOTIVO, SLA_VENCIMIENTO_SEG, TEXTO_NIVEL, colorCronometro, enlaceLlamar, enlaceWhatsapp, nivelDeSegundos, textoCronometro } from "../../lib/agregados-presentacion.ts";

const TONO_COLOR: Readonly<Record<ReturnType<typeof colorCronometro>, StatusTone>> = { verde: "neutral", ambar: "neutral", rojo: "warning" };
const ICONO_COLOR = { verde: Clock, ambar: Clock, rojo: AlertTriangle } as const;
const TONO_ESTADO: Readonly<Record<TarjetaAgregadoDato["estado"], StatusTone>> = { pendiente: "warning", aceptado: "success", rechazado: "danger", vencido: "danger", cancelado_por_cliente: "neutral", no_aplicable: "neutral" };

export interface TarjetaAgregadoProps {
  readonly tarjeta: TarjetaAgregadoDato;
  /** Segundos de espera ya ajustados al reloj de este telefono. */
  readonly segundos: number;
  readonly ocupado: boolean;
  /** Fotos del catálogo por id de producto. */
  readonly fotos?: Readonly<Record<string, string>>;
  /** El servidor ya confirmó la decisión: lo aceptado baja hacia su pedido y la tarjeta se va. */
  readonly saliendo?: "aceptar" | "rechazar" | undefined;
  readonly alAceptar: (t: TarjetaAgregadoDato) => void;
  readonly alRechazar: (t: TarjetaAgregadoDato) => void;
}

export function TarjetaAgregado({ tarjeta: t, segundos, ocupado, fotos = {}, saliendo, alAceptar, alRechazar }: TarjetaAgregadoProps) {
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
    <Card data-testid={`tarjeta-agregado-${t.id}`} data-estado={t.estado} data-color={abierta ? color : undefined} className={cn("sube relative overflow-hidden", saliendo && "opacity-0 motion-safe:transition-opacity motion-safe:duration-[250ms]")}>
      {abierta ? (
        // Lo que queda de los 20 min antes de que venza. El texto del cronómetro dice lo mismo.
        <span aria-hidden="true" data-testid="plazo-agregado" className="absolute inset-x-0 top-0 h-1 bg-muted">
          <PlazoRestante fraccion={1 - segundos / SLA_VENCIMIENTO_SEG} tarde={nivel !== "en_tiempo"} />
        </span>
      ) : null}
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
            <StatusBadge tone={vencida ? "danger" : TONO_COLOR[color]} dot={false} data-testid="cronometro" data-nivel={nivel} >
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

        {abierta && t.pedido.yaEnCocina && (
          <p role="note" className="rounded-xl bg-warning-tint px-3 py-2 text-ui text-warning">
            {tr("restaurantes.agregados.tarjeta.yaEnCocina")}
          </p>
        )}

        <section aria-label={tr("restaurantes.agregados.tarjeta.quiereAgregar")} className={cn("space-y-2", saliendo === "aceptar" && "translate-y-3 motion-safe:transition-transform motion-safe:duration-[250ms]")}>
          <ul className="space-y-2">
            {t.agregado.renglones.map((r, i) => (
              <li key={`${r.nombre}-${i}`} className="flex items-center gap-3 text-foreground">
                <FotoPlatillo src={(r.productoId && fotos[r.productoId]) || null} tamano={56} nombre={r.nombre} />
                <span className="min-w-0 flex-1 text-base font-semibold leading-snug">
                  +{r.cantidad} {r.nombre}
                </span>
                <span className="text-ui tabular-nums text-muted-foreground">${formatMoney(r.subtotal)}</span>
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

        {vencida ? (
          <p role="status" data-testid="agregado-vencido" className="rounded-xl bg-destructive-tint px-3 py-2 text-ui font-medium text-destructive">
            {tr("restaurantes.agregados.tarjeta.vencida")}
          </p>
        ) : abierta ? (
          <div className="grid grid-cols-2 gap-2">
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

        <section aria-label={tr("restaurantes.agregados.tarjeta.pedidoOriginal")} className="space-y-1 border-t border-border pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-muted-foreground">{tr("restaurantes.agregados.tarjeta.pedidoOriginal")}</h4>
            <StatusBadge tone="neutral" dot={false} className="text-sm">
              {ETIQUETA_ESTADO_PEDIDO[t.pedido.estado] ?? t.pedido.estado} · {horaEsMx(t.pedido.creadoEn)}
            </StatusBadge>
          </div>
          <p className="text-ui text-muted-foreground">{t.pedido.renglones.map((r) => `${r.cantidad}× ${r.nombre}`).join(", ") || tr("restaurantes.agregados.tarjeta.sinRenglones")}</p>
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
      </CardContent>
    </Card>
  );
}

/** Ancho en porcentaje sin `style`: en `apps/web` los estilos en línea no se usan. */
function PlazoRestante({ fraccion, tarde }: { readonly fraccion: number; readonly tarde: boolean }) {
  return (
    <svg viewBox="0 0 100 1" preserveAspectRatio="none" className="block h-full w-full">
      <rect width={Math.max(0, Math.min(1, fraccion)) * 100} height={1} className={tarde ? "fill-warning" : "fill-chart-2"} />
    </svg>
  );
}
