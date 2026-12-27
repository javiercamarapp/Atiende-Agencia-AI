// Tarjeta grande de una entrega del chofer (PLAN-PANEL-OPERADOR §5.4 boceto E). Solo pinta y avisa: la logica (red, cola, confirmaciones) vive
// en `MisEntregas.tsx`. Botones de 56 dp (`h-14`), el telefono NUNCA aparece (el boton «Llamar» lo pide al servidor, auditado), y todo boton queda
// desactivado en cuanto hay una accion en curso sobre ESTE pedido (un solo toque, sin dobles envios).
import { Card, CardContent, StatusBadge, Button, useT } from "@atiende/ui";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";
import type { EntregaChofer } from "@atiende/domain-restaurantes/operacion";
import { Check, MapPin, Navigation, Phone, Undo2 } from "lucide-react";
import { CobroEntrega, ComoLlegar } from "./CobroEntrega.tsx";
import { minutosEnCamino, segundosParaDeshacer, TONO_SEMAFORO, urlNavegar } from "../../lib/chofer-entregas.ts";

export type AccionEnCurso = "salir" | "entregar" | "deshacer" | "problema" | "llamar";

export interface TarjetaEntregaProps {
  readonly entrega: EntregaChofer;
  readonly ahoraMs: number;
  /** Accion que ya se disparo sobre este pedido (desactiva todos sus botones). */
  readonly enCurso: AccionEnCurso | null;
  /** «Entregado» guardado en el celular por falta de senal, aun sin enviar al servidor. */
  readonly pendienteDeEnvio: boolean;
  /** Acaba de llegar y el repartidor todavía no toca «Entendido». */
  readonly nuevo?: boolean;
  readonly onSalir: (e: EntregaChofer) => void;
  readonly onEntregar: (e: EntregaChofer) => void;
  readonly onProblema: (e: EntregaChofer) => void;
  readonly onLlamar: (e: EntregaChofer) => void;
  readonly onDeshacer: (e: EntregaChofer) => void;
}

export function TarjetaEntrega({ entrega: e, ahoraMs, enCurso, pendienteDeEnvio, nuevo = false, onSalir, onEntregar, onProblema, onLlamar, onDeshacer }: TarjetaEntregaProps) {
  const t = useT(restaurantesChofer);
  const ocupado = enCurso !== null;
  const numero = String(e.numero);
  const activa = e.estado === "en_camino";
  const mapa = urlNavegar(e.direccion);
  const minutos = minutosEnCamino(e, ahoraMs);
  const segundos = e.estado === "entregado" ? segundosParaDeshacer(e.puedeDeshacerHasta, ahoraMs) : null;
  const direccion = [e.direccion.texto, e.direccion.colonia].filter((p): p is string => Boolean(p)).join(", ");

  return (
    <Card>
      <CardContent>
        <article aria-label={t("restaurantes.chofer.tarjeta.aria", { numero })} className="flex flex-col gap-3">
          {/* Primero a dónde va: es lo que se lee con el casco puesto. El nombre se necesita hasta la puerta. */}
          <p className="m-0 flex items-start gap-1.5 text-lg font-semibold leading-snug text-foreground">
            <MapPin className="mt-1 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
            <span className="[overflow-wrap:anywhere]">{direccion || t("restaurantes.chofer.tarjeta.sinDireccion")}</span>
          </p>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-base font-medium text-foreground">
              #{e.numero} · {e.clienteNombre}
            </h2>
            {nuevo && <StatusBadge tone="info">{t("restaurantes.chofer.nuevo.insignia")}</StatusBadge>}
            {activa && <StatusBadge tone={TONO_SEMAFORO[e.semaforo]}>{t("restaurantes.chofer.tarjeta.minutos", { min: minutos })}</StatusBadge>}
            {e.estado === "por_salir" && <StatusBadge tone="info">{t("restaurantes.chofer.tarjeta.porSalir")}</StatusBadge>}
            {e.estado === "entregado" && <StatusBadge tone="success">{pendienteDeEnvio ? t("restaurantes.chofer.tarjeta.porEnviar") : t("restaurantes.chofer.tarjeta.entregado")}</StatusBadge>}
            {e.estado === "problema" && <StatusBadge tone="danger">{t("restaurantes.chofer.tarjeta.problema")}</StatusBadge>}
          </header>

          {e.indicaciones && <ComoLlegar texto={e.indicaciones} />}

          <CobroEntrega forma={e.pago.forma} total={e.total} pagaCon={e.pago.pagaCon} transferencia={e.pago.transferencia} />
          <p className="m-0 text-sm text-muted-foreground">
            {t("restaurantes.chofer.tarjeta.piezas", { count: e.totalPiezas })} · {e.resumenItems}
          </p>

          {e.estado === "por_salir" && (
            <Button type="button" className="h-14 w-full text-base" disabled={ocupado} loading={enCurso === "salir"} aria-label={t("restaurantes.chofer.tarjeta.yaSaliAria", { numero })} onClick={() => onSalir(e)}>
              <Navigation />
              {t("restaurantes.chofer.tarjeta.yaSali")}
            </Button>
          )}
          {activa && (
            <>
              <div className="grid grid-cols-2 gap-3">
                {mapa && !ocupado ? (
                  <Button asChild variant="outline" className="h-14 w-full">
                    <a href={mapa} target="_blank" rel="noreferrer" aria-label={t("restaurantes.chofer.tarjeta.navegarAria", { numero })}>
                      <Navigation />
                      {t("restaurantes.chofer.tarjeta.navegar")}
                    </a>
                  </Button>
                ) : (
                  <Button type="button" variant="outline" className="h-14 w-full" disabled>
                    <Navigation />
                    {mapa ? t("restaurantes.chofer.tarjeta.navegar") : t("restaurantes.chofer.tarjeta.sinMapa")}
                  </Button>
                )}
                <Button type="button" variant="outline" className="h-14 w-full" disabled={ocupado} loading={enCurso === "llamar"} aria-label={t("restaurantes.chofer.tarjeta.llamarAria", { numero })} onClick={() => onLlamar(e)}>
                  <Phone />
                  {t("restaurantes.chofer.llamar")}
                </Button>
              </div>
              <Button type="button" className="h-14 w-full text-base" disabled={ocupado} loading={enCurso === "entregar"} aria-label={t("restaurantes.chofer.tarjeta.entregadoAria", { numero })} onClick={() => onEntregar(e)}>
                <Check />
                {t("restaurantes.chofer.tarjeta.entregado")}
              </Button>
              <Button type="button" variant="ghost" className="h-11 w-full text-destructive" disabled={ocupado} aria-label={t("restaurantes.chofer.tarjeta.noPudeAria", { numero })} onClick={() => onProblema(e)}>
                {t("restaurantes.chofer.tarjeta.noPude")}
              </Button>
            </>
          )}

          {e.estado === "entregado" && segundos !== null && segundos > 0 && (
            <Button type="button" variant="outline" className="h-14 w-full" disabled={ocupado} loading={enCurso === "deshacer"} aria-label={t("restaurantes.chofer.tarjeta.deshacerAria", { numero })} onClick={() => onDeshacer(e)}>
              <Undo2 />
              {t("restaurantes.chofer.tarjeta.deshacer", { s: segundos })}
            </Button>
          )}
        </article>
      </CardContent>
    </Card>
  );
}
