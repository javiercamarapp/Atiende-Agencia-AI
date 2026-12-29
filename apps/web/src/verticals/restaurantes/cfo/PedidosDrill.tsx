// CFO-07 · drill-down a la lista de pedidos que respalda una cifra (`GET .../admin/cfo/pedidos`). Lista paginada por cursor, SIN PII
// (el cliente aparece como alias de 8 caracteres) y con enlace a cada pedido en Historial (historial de transiciones + pantalla de Historial).
// Se abre con `?pedidos=1&…` (el estado vive en la URL, así que el enlace de una tarjeta de «Lo más importante» llega directo aquí).
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { History } from "lucide-react";
import { ChevronDown } from "@atiende/ui/iconos";
import type { FiltroPedidosDetalle, FilaPedidoDetalle } from "@atiende/domain-restaurantes/cfo";
import { Button, EstadoCargando, EstadoError, EstadoVacio, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, StatusBadge, cn, statusTone, useT, horaReloj } from "@atiende/ui";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesCfo } from "@atiende/ui/i18n/restaurantes/cfo";
import { HistorialPedidoDialogo } from "../components/HistorialPedidoDialogo.tsx";
import { ORDER_STATUS_LABELS } from "../lib/orders-client.ts";
import type { OrderStatus } from "../lib/orders-client.ts";
import { ORDER_STATUS_TONES } from "../lib/status-tones.ts";
import { fetchPedidos, type ContextoCfo } from "./cfo-client.ts";
import { describirFiltro } from "./contexto.ts";
import { etiquetaCanal, etiquetaFormaPago, etiquetaSource, entero, minutos, pesosExactos, SIN_DATO } from "./formato.ts";
import { diaCorto } from "./piezas-b.tsx";
import { useAngosto } from "./use-marco-cfo.ts";
import { etiquetaRango, type FiltrosCfo } from "./filtros-url.ts";
import { mensajeSinAccesoCfo, CfoNoDisponibleError, CfoSinAccesoError } from "./cfo-client.ts";


export interface PedidosDrillProps {
  readonly abierto: boolean;
  readonly onCerrar: () => void;
  readonly api: ContextoCfo;
  readonly base: string;
  readonly filtros: FiltrosCfo;
  readonly filtroPedidos: FiltroPedidosDetalle;
}

interface Estado {
  readonly filas: readonly FilaPedidoDetalle[];
  readonly cursor: string | null;
  readonly cargando: boolean;
  readonly error: string | null;
  readonly avisos: readonly string[];
}

const VACIO: Estado = { filas: [], cursor: null, cargando: false, error: null, avisos: [] };

/** Dos líneas por pedido; lo demás, al abrirlo. */
function RenglonPedido({ p, onHistorial }: { readonly p: FilaPedidoDetalle; readonly onHistorial: () => void }) {
  const t = useT(restaurantesComun, restaurantesCfo);
  const id = useId();
  const [abierto, setAbierto] = useState(false);
  const datos: ReadonlyArray<readonly [string, string]> = [
    [t("restaurantes.cfo.pedidos.col.pago"), p.paymentMethod ? etiquetaFormaPago(p.paymentMethod) : SIN_DATO],
    [t("restaurantes.cfo.pedidos.col.bruta"), pesosExactos(p.brutaCentavos)],
    [t("restaurantes.cfo.pedidos.col.desc"), pesosExactos(p.descCentavos)],
    [t("restaurantes.cfo.pedidos.col.entrega"), minutos(p.entregadoMin)],
    [t("restaurantes.cfo.pedidos.col.cliente"), p.clienteAlias ?? SIN_DATO],
  ];
  return (
    <li data-pedido={p.orderId} className="border-b border-border last:border-0">
      <button type="button" aria-expanded={abierto} aria-controls={id} onClick={() => setAbierto((v) => !v)} className="flex min-h-14 w-full items-center gap-3 py-2 text-left">
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate text-ui font-semibold text-foreground">
              #{p.orderNumber} <span className="font-normal text-muted-foreground">{`${diaCorto(p.diaNegocio)}, ${horaReloj(p.horaLocal)}`}</span>
            </span>
            <b className="shrink-0 text-ui font-semibold tabular-nums text-foreground">{pesosExactos(p.netaCentavos)}</b>
          </span>
          <span className="mt-0.5 flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="truncate">{`${etiquetaCanal(p.canal)} · ${etiquetaSource(p.source)}`}</span>
            <StatusBadge tone={statusTone(ORDER_STATUS_TONES, p.status)}>{ORDER_STATUS_LABELS[p.status as OrderStatus] ?? p.status}</StatusBadge>
          </span>
        </span>
        <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-fast", abierto && "rotate-180")} />
      </button>
      <div id={id} hidden={!abierto} className="pb-3">
        <dl className="m-0 grid grid-cols-3 gap-x-4 gap-y-2">
          {datos.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="m-0 truncate text-ui tabular-nums text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
        <Button type="button" size="sm" variant="outline" className="mt-2.5 gap-1.5" onClick={onHistorial} aria-label={t("restaurantes.cfo.pedidos.verHistorial", { n: String(p.orderNumber) })}>
          <History className="size-3.5" aria-hidden="true" />
          {t("restaurantes.cfo.pedidos.historial")}
        </Button>
      </div>
    </li>
  );
}

export function PedidosDrill({ abierto, onCerrar, api, base, filtros, filtroPedidos }: PedidosDrillProps) {
  const t = useT(restaurantesComun, restaurantesCfo);
  const angosto = useAngosto();
  const [estado, setEstado] = useState<Estado>(VACIO);
  const [historial, setHistorial] = useState<FilaPedidoDetalle | null>(null);
  // Contador de petición: una respuesta de una petición anterior (otro filtro, o «Cargar más» de una lista que ya cambió) se descarta.
  const peticion = useRef(0);
  const claveFiltro = JSON.stringify(filtroPedidos);
  const claveFiltros = `${filtros.desde}|${filtros.hasta}|${filtros.sucursales?.join(",") ?? ""}|${filtros.comparar}`;

  const cargar = useCallback(
    async (cursor: string | null, reiniciar: boolean) => {
      const mia = ++peticion.current;
      setEstado((e) => ({ ...(reiniciar ? VACIO : e), cargando: true, error: null }));
      try {
        const v = await fetchPedidos(api, filtros, { filtro: filtroPedidos, cursor });
        if (mia !== peticion.current) return;
        setEstado((e) => ({ filas: reiniciar ? v.pedidos : [...e.filas, ...v.pedidos], cursor: v.cursor, cargando: false, error: null, avisos: v.avisos }));
      } catch (err) {
        const mensaje = err instanceof CfoSinAccesoError ? mensajeSinAccesoCfo() : err instanceof CfoNoDisponibleError ? t("restaurantes.cfo.pedidos.noDisponible") : err instanceof Error ? err.message : t("restaurantes.cfo.pedidos.error");
        if (mia !== peticion.current) return;
        setEstado((e) => ({ ...e, cargando: false, error: mensaje }));
      }
    },
    // `filtros` y `filtroPedidos` se resumen en sus claves: el objeto cambia de identidad en cada render de la página.
    [api.apiBaseUrl, api.propertyId, api.token, api.fetchImpl, claveFiltros, claveFiltro],
  );

  useEffect(() => {
    if (abierto) void cargar(null, true);
  }, [abierto, cargar]);

  const chips = describirFiltro(filtroPedidos);
  return (
    <>
      {/* En escritorio va al lado y sin velo: la pantalla de atrás sigue a la vista y se puede tocar otra marca. */}
      <Sheet open={abierto} modal={angosto} onOpenChange={(o) => !o && onCerrar()}>
        <SheetContent
          side={angosto ? "bottom" : "right"}
          className={cn("flex flex-col overflow-hidden", angosto ? "max-h-[88dvh]" : "w-[30rem] sm:max-w-none")}
          onInteractOutside={(e) => !angosto && e.preventDefault()}
          data-testid="pedidos-drill"
        >
          <SheetHeader>
            <SheetTitle className="text-base">{t("restaurantes.cfo.pedidos.titulo")}</SheetTitle>
            <SheetDescription className="text-xs">
              {/* «8 p.m.» ya trae su punto. */}
              {`${etiquetaRango(filtros.desde, filtros.hasta)}${chips.length > 0 ? ` · ${chips.join(" · ")}` : t("restaurantes.cfo.pedidos.todos")}${t("restaurantes.cfo.pedidos.sinPii")}`.replaceAll("..", ".")}
            </SheetDescription>
          </SheetHeader>
          {estado.error ? (
            <EstadoError mensaje={estado.error} onReintentar={() => void cargar(null, true)} />
          ) : (
            <>
              {estado.avisos.length > 0 && (
                <ul className="m-0 list-none space-y-0.5 p-0 text-xs text-muted-foreground">
                  {estado.avisos.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              )}
              <div className="-mx-4 min-h-0 flex-1 overflow-y-auto border-y border-border px-4">
                {estado.cargando && estado.filas.length === 0 ? (
                  <EstadoCargando etiqueta={t("restaurantes.cfo.pedidos.tabla")} />
                ) : estado.filas.length === 0 ? (
                  <EstadoVacio compacto titulo={t("restaurantes.cfo.pedidos.vacioTitulo")} mensaje={t("restaurantes.cfo.pedidos.vacio")} />
                ) : (
                  <ul className="m-0 list-none p-0" aria-label={t("restaurantes.cfo.pedidos.tabla")}>
                    {estado.filas.map((p) => (
                      <RenglonPedido key={p.orderId} p={p} onHistorial={() => setHistorial(p)} />
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground" data-testid="pedidos-conteo">
                  {t("restaurantes.cfo.pedidos.cargados", { n: entero(estado.filas.length) })}
                  {estado.cursor ? t("restaurantes.cfo.pedidos.hayMas") : ""}
                </p>
                <div className="flex items-center gap-2">
                  <Button asChild variant="ghost" size="sm">
                    <Link to={`${base}/historial`}>{t("restaurantes.cfo.pedidos.abrirHistorial")}</Link>
                  </Button>
                  {estado.cursor && (
                    <Button type="button" variant="outline" size="sm" loading={estado.cargando} disabled={estado.cargando} onClick={() => void cargar(estado.cursor, false)}>
                      {t("restaurantes.cfo.pedidos.cargarMas")}
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
      <HistorialPedidoDialogo
        orderId={historial?.orderId ?? null}
        titulo={historial ? t("restaurantes.cfo.pedidos.historialTitulo", { n: String(historial.orderNumber) }) : ""}

        onClose={() => setHistorial(null)}
        apiBaseUrl={api.apiBaseUrl}
        token={api.token}
        propertyId={historial?.propertyId ?? api.propertyId}
      />
    </>
  );
}
