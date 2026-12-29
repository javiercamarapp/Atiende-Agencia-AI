// Vista «Órdenes programadas» (R-11 + UNI-R1): pedidos que el cliente dejo para una hora futura, a pantalla completa y sin mapa, como el repo
// suelto. Siguen fuera de cocina hasta que se promueven solos a «Recibido» ANTICIPACION_PROMOCION_MIN antes de su hora (la promocion la hace el
// servidor al consultar; aqui, ademas, la fila sale de la vista en cuanto llega su hora de promocion, igual que el original). Desde aqui el
// staff puede ADELANTAR el pedido a cocina o CANCELARLO (la cancelacion pide motivo en Pedidos.tsx).
import { CalendarClock, ChefHat } from "lucide-react";
import { Ellipsis, X } from "@atiende/ui/iconos";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EstadoVacio, ListaPorDia, useT } from "@atiende/ui";
import { restaurantesAutopiloto } from "@atiende/ui/i18n/restaurantes/autopiloto";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesPedidos } from "@atiende/ui/i18n/restaurantes/pedidos";
import { FotoPedido } from "../components/pedidos/FotoPedido.tsx";
import { diaDePedido, montoFila, resumenProductos, tituloDia } from "../components/pedidos/formato.ts";
import { horaEsMx } from "../../../lib/formato-fecha.ts";
import { faltaPara } from "../lib/sondeo-pedidos.ts";
import { idCortoPedido } from "../lib/orders-client.ts";
import type { OrderSummary } from "../lib/orders-client.ts";

/** Minutos antes de la hora en que el servidor lo promueve a cocina (espejo de ANTICIPACION_PROMOCION_MIN del dominio). */
export const ANTICIPACION_PROMOCION_MIN = 30;

/** `true` mientras el pedido sigue esperando su hora (aun no le toca entrar a cocina). */
export function sigueProgramado(order: Pick<OrderSummary, "programadoPara">, ahoraMs: number): boolean {
  if (!order.programadoPara) return true;
  const objetivo = Date.parse(order.programadoPara) - ANTICIPACION_PROMOCION_MIN * 60_000;
  return Number.isNaN(objetivo) || ahoraMs < objetivo;
}

export function ProgramadosPanel({
  orders,
  disponible,
  ahoraMs,
  fotos,
  changingId,
  onAbrir,
  onAdelantar,
  onCancelar,
}: {
  readonly orders: readonly OrderSummary[];
  /** `false` = la base aun no tiene la migracion de pedidos programados. */
  readonly disponible: boolean;
  readonly ahoraMs: number;
  readonly fotos: Readonly<Record<string, string>>;
  readonly changingId: string | null;
  readonly onAbrir: (order: OrderSummary) => void;
  readonly onAdelantar: (order: OrderSummary) => void;
  /** Ausente = el perfil de la persona no cancela: el menú no se ofrece. */
  readonly onCancelar: ((order: OrderSummary) => void) | undefined;
}) {
  const t = useT(restaurantesComun, restaurantesPedidos, restaurantesAutopiloto);
  const visibles = orders
    .filter((o) => sigueProgramado(o, ahoraMs))
    .slice()
    .sort((a, b) => Date.parse(a.programadoPara ?? "") - Date.parse(b.programadoPara ?? ""));
  return (
    <div className="card overflow-hidden" data-testid="programados-lista">
      <div className="flex items-center gap-2 px-[18px] py-3">
        <CalendarClock className="h-4 w-4 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <p className=" text-xs text-muted-foreground">{t("restaurantes.autopiloto.prog.promueven", { min: ANTICIPACION_PROMOCION_MIN })}</p>
      </div>

      {!disponible ? (
        <div className="py-16 text-center" role="status">
          <CalendarClock className="mx-auto mb-3 h-10 w-10 text-muted-foreground/30" strokeWidth={1.5} aria-hidden="true" />
          <p className="text-ui text-muted-foreground">{t("restaurantes.autopiloto.prog.noDisponible")}</p>
        </div>
      ) : visibles.length === 0 ? (
        <EstadoVacio imagen="calendario" titulo={t("restaurantes.autopiloto.prog.vacio")} mensaje={t("restaurantes.autopiloto.prog.vacioAyuda")} />
      ) : (
        <div className="border-t border-border px-[18px] max-[700px]:px-3.5">
          <ListaPorDia
            aria={t("restaurantes.pedidos.vista.programadas")}
            filas={visibles}
            idDe={(o) => o.id}
            diaDe={(o) => (o.programadoPara ? diaDePedido(o.programadoPara) : "")}
            tituloDia={(dia) => (dia ? tituloDia(dia) : t("restaurantes.autopiloto.prog.sinHora"))}
            fila={(o) => {
              const entra = o.programadoPara ? horaEsMx(new Date(Date.parse(o.programadoPara) - ANTICIPACION_PROMOCION_MIN * 60_000)) : null;
              const productos = resumenProductos(o.items);
              return (
                // La fila entera abre el pedido con un <button> real; las acciones quedan FUERA de él (no se anidan controles).
                <div data-testid={`programado-${o.id}`} className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
                  <button type="button" onClick={() => onAbrir(o)} className="flex min-w-0 flex-1 basis-72 cursor-pointer items-center gap-3.5 rounded-lg text-left min-[701px]:gap-4" aria-label={t("restaurantes.pedidos.fila.abrir", { cliente: o.customerName })} data-testid={`programado-abrir-${o.id}`}>
                    {/* Lo primero es cuándo entra a cocina: es lo que organiza el turno. */}
                    <span className="block w-[92px] shrink-0">
                      <span className="block whitespace-nowrap font-display text-xl font-semibold leading-6 tabular-nums text-foreground">{entra ?? "—"}</span>
                      <span className="block text-xs leading-4 text-muted-foreground">{t("restaurantes.autopiloto.prog.entraEtiqueta")}</span>
                    </span>
                    <FotoPedido items={o.items} canal={o.canal} fotos={fotos} />
                    <span className="block min-w-0 flex-1 pl-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate text-ui font-semibold text-foreground">{o.customerName}</span>
                        <span className="shrink-0 text-ui font-semibold tabular-nums text-foreground">{montoFila(o.total)}</span>
                      </span>
                      {productos ? <span className="block truncate text-ui text-foreground">{productos}</span> : null}
                      <span className="block text-xs text-muted-foreground">
                        {o.programadoPara ? (
                          <span className="font-semibold text-foreground" data-testid={`programado-para-${o.id}`}>
                            {t("restaurantes.autopiloto.prog.para", { hora: horaEsMx(o.programadoPara) })}
                          </span>
                        ) : null}
                        {[
                          "",
                          o.programadoPara ? faltaPara(o.programadoPara, ahoraMs) : null,
                          o.orderNumber != null ? `${t("restaurantes.pedidos.fila.venta")} ${String(o.orderNumber).padStart(4, "0")}` : t("restaurantes.pedidos.fila.pedido", { id: idCortoPedido(o.id) }),
                          o.canal ? t(o.canal === "recoger" ? "restaurantes.canal.recoger" : "restaurantes.canal.domicilio") : null,
                          o.branch,
                        ]
                          .filter((x) => x !== null)
                          .join(" · ")}
                      </span>
                      {o.customerAddress ? <span className="block truncate text-xs text-muted-foreground">{o.customerAddress}</span> : null}
                    </span>
                  </button>
                  <span className="flex items-center gap-1.5 max-[700px]:w-full">
                    <Button type="button" size="sm" variant="outline" loading={changingId === o.id} disabled={changingId === o.id} onClick={() => onAdelantar(o)} iconLeft={<ChefHat aria-hidden="true" />}>
                      {t("restaurantes.autopiloto.prog.enviarCocina")}
                    </Button>
                    {onCancelar ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" size="icon-sm" variant="outline" aria-label={t("restaurantes.pedidos.fila.mas", { cliente: o.customerName })}>
                          <Ellipsis aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem disabled={changingId === o.id} className="text-destructive" onSelect={() => onCancelar(o)}>
                          <X aria-hidden="true" />
                          {t("restaurantes.pedidos.fila.cancelarPedido")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                    ) : null}
                  </span>
                </div>
              );
            }}
          />
        </div>
      )}
    </div>
  );
}
