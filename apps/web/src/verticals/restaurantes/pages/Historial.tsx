// Historial de órdenes (Fase 5) — mismo endpoint de listado que Pedidos.tsx (ver
// comentario de cabecera de admin-orders.ts), con filtro de fecha y paginación por
// cursor en vez de por-estado-operativo.
//
// Presentación real desde esta ronda: la `<table>` hecha a mano con `style={{...}}`
// pasa a `Table`/`TableHeader`/`TableBody`/`TableRow`/`TableHead`/`TableCell` de
// `@atiende/ui`, los filtros a `Input`/`Label`/`Selector` y "Cargar más" a
// `Button`. El estado de cada orden se pinta con `StatusBadge` (tono por estado).
// La lógica de carga/paginación de abajo es la MISMA: solo cambia el JSX.
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
  EstadoError,
  EstadoVacio,
  Input,
  ListaPorDia,
  cn,
  Selector,
  PageContainer,
  PageHeader,
  Sheet,
  SheetContent,
  SheetTitle,
  StatusBadge,
  statusTone,
  useConfirm,
  useT,
} from "@atiende/ui";
import type { Clave, DataTableColumna } from "@atiende/ui";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesHistorial } from "@atiende/ui/i18n/restaurantes/historial";
import { CampoFecha } from "@atiende/ui/plan/CampoFecha";
import { AlertTriangle, CalendarDays, ChevronDown, Search, Store } from "@atiende/ui/iconos";
import { etiquetaFolio, fetchOrders, ORDER_STATUS_LABELS, updateOrderStatus } from "../lib/orders-client.ts";
import { fetchRepartidores, type RepartidorMember } from "../lib/staff-client.ts";
import type { OrderStatus, OrderSummary } from "../lib/orders-client.ts";
import { ORDER_STATUS_TONES } from "../lib/status-tones.ts";
import { usePedidoAbierto } from "../lib/use-pedido-abierto.ts";
import { BotonExportar } from "../components/BotonExportar.tsx";
import { urlExportarHistorial } from "../lib/exportar-client.ts";
import { fetchAdminBranches } from "../lib/branches-client.ts";
import type { BranchDetail } from "../lib/branches-client.ts";
import { horaEsMx, hoyFechaSolo, medianocheLocalUTC, sumarDiasFechaSolo } from "../../../lib/formato-fecha.ts";
import { PedidoDetalle } from "../components/pedidos/PedidoDetalle.tsx";
import { HistorialPedidoDialogo } from "../components/HistorialPedidoDialogo.tsx";
import { useAngosto, useTelefono } from "../components/operacion/useEscritorio.ts";
import { FotoPedido } from "../components/pedidos/FotoPedido.tsx";
import { useFotosCatalogo } from "../lib/use-fotos-catalogo.ts";
import { diaDePedido, montoFila, resumenProductos, telefonoLegible, tituloDia } from "../components/pedidos/formato.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

/** Periodos rapidos (chip «Periodo» del original): fijan «Desde» y vacian «Hasta»; editar las fechas a mano pasa a «Personalizado». */
const PERIODOS: ReadonlyArray<{ readonly id: string; readonly clave: Clave; readonly dias: number | null }> = [
  { id: "todo", clave: "restaurantes.historial.periodo.todo", dias: null },
  { id: "hoy", clave: "restaurantes.historial.periodo.hoy", dias: 0 },
  { id: "7", clave: "restaurantes.historial.periodo.7", dias: 7 },
  { id: "30", clave: "restaurantes.historial.periodo.30", dias: 30 },
  { id: "90", clave: "restaurantes.historial.periodo.90", dias: 90 },
];
const BUSQUEDA_MIN = 2;

/** Lo que terminó bien va en gris: en un historial casi todo está completado y el color queda para lo que no. */
const tonoDe = (s: OrderStatus) => (s === "completado" ? "neutral" : statusTone(ORDER_STATUS_TONES, s));

const ALL_STATUSES: readonly OrderStatus[] = ["pending", "preparando", "listo_para_recoger", "en_camino", "entregado", "no_recogido", "cancelado", "completado", "problema"];

export function HistorialPage({ apiBaseUrl, token, propertyId, role, operador }: RestaurantesShellContext) {
  const t = useT(restaurantesComun, restaurantesHistorial);
  const enTelefono = useTelefono();
  const angosto = useAngosto();
  const fotos = useFotosCatalogo(apiBaseUrl, token, propertyId);
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "">("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [periodo, setPeriodo] = useState("todo");
  const [sucursal, setSucursal] = useState("");
  const [sucursales, setSucursales] = useState<readonly BranchDetail[] | null>(null);
  const [soloIncidencias, setSoloIncidencias] = useState(false);
  const [busquedaTexto, setBusquedaTexto] = useState("");
  // La busqueda se manda con una pausa de 350 ms y solo con 2+ caracteres (el API ignora lo mas corto; aqui ni se pregunta).
  const [busqueda, setBusqueda] = useState("");
  const [orders, setOrders] = useState<readonly OrderSummary[]>([]);
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Acciones sobre un pedido entregado (cerrar / registrar incidencia): su error no se mezcla con el de la lista.
  const [accionError, setAccionError] = useState<string | null>(null);
  const [accionId, setAccionId] = useState<string | null>(null);
  // Clic en una fila = detalle del pedido a pagina completa (como el original); «Volver» regresa a la lista con los mismos filtros.
  const { detalleId, abrir: abrirPedido, cambiar: cambiarPedido, cerrar: cerrarDetalle } = usePedidoAbierto();
  const [historialDe, setHistorialDe] = useState<OrderSummary | null>(null);
  // El nombre de quien entregó solo se pide al abrir un detalle; si falla, el detalle se queda sin nombre, como siempre.
  const [repartidores, setRepartidores] = useState<readonly RepartidorMember[] | null>(null);
  const hayDetalle = Boolean(detalleId);
  useEffect(() => {
    if (!hayDetalle) return;
    let vivo = true;
    fetchRepartidores(fetch, apiBaseUrl, token, propertyId).then((r) => vivo && setRepartidores(r)).catch(() => vivo && setRepartidores(null));
    return () => {
      vivo = false;
    };
  }, [hayDetalle, apiBaseUrl, token, propertyId]);
  const { pedirTexto, dialogo } = useConfirm();
  // Generacion de la carga vigente (QA-restaurantes-R1-botones-06/07): cambiar un filtro la incrementa y una respuesta de una
  // generacion anterior (mas lenta) se descarta en vez de pisar el filtro actual, igual que Auditoria.tsx.
  const generacionRef = useRef(0);

  useEffect(() => {
    const pausa = setTimeout(() => setBusqueda(busquedaTexto.trim().length >= BUSQUEDA_MIN ? busquedaTexto.trim() : ""), 350);
    return () => clearTimeout(pausa);
  }, [busquedaTexto]);

  // Chip de sucursal: solo si el staff puede leer la lista de sucursales; si falla, el chip no se pinta (sin error ruidoso).
  useEffect(() => {
    let vivo = true;
    void fetchAdminBranches(fetch, apiBaseUrl, token, propertyId).then(
      (b) => { if (vivo) setSucursales(b); },
      () => { if (vivo) setSucursales(null); },
    );
    return () => { vivo = false; };
  }, [apiBaseUrl, token, propertyId]);

  function elegirPeriodo(id: string) {
    setPeriodo(id);
    if (id === "custom") return; // abre «Desde» y «Hasta» con lo que ya estaba filtrado
    const p = PERIODOS.find((x) => x.id === id);
    if (!p || p.dias === null) { setDateFrom(""); setDateTo(""); return; }
    setDateFrom(p.dias === 0 ? hoyFechaSolo() : sumarDiasFechaSolo(hoyFechaSolo(), -p.dias));
    setDateTo("");
  }

  async function load(reset: boolean) {
    const generacion = generacionRef.current;
    setLoading(true);
    setError(null);
    // Filtro nuevo: las filas del filtro anterior no se quedan visibles si la carga nueva falla.
    if (reset) {
      setOrders([]);
      setNextCursor(null);
      setCursor(undefined);
    }
    try {
      // Bug real (revisión de PR #164, "no bloqueante" #2, punto 4 del encargo original):
      // `new Date(dateFrom).toISOString()` sobre "YYYY-MM-DD" de estos campos de
      // fecha daba la medianoche UTC de ese día -- 18:00 CDMX del día ANTERIOR
      // (UTC-6). El servidor filtra `created_at >= dateFrom`/`created_at < dateTo`
      // (postgres-repository.ts) contra el día de calendario del NEGOCIO: "hasta el 15"
      // debía incluir TODO el 15 local y en cambio excluía el día completo. `dateTo` usa
      // la medianoche del día SIGUIENTE como límite exclusivo (`medianocheLocalUTC` es un
      // instante concreto, no puede ser "inclusive" para un rango de timestamps reales).
      const page = await fetchOrders(fetch, apiBaseUrl, token, propertyId, {
        status: statusFilter || undefined,
        dateFrom: dateFrom ? medianocheLocalUTC(dateFrom).toISOString() : undefined,
        dateTo: dateTo ? medianocheLocalUTC(sumarDiasFechaSolo(dateTo, 1)).toISOString() : undefined,
        branchId: sucursal || undefined,
        q: busqueda || undefined,
        incidencias: soloIncidencias || undefined,
        limit: 20,
        cursor: reset ? undefined : cursor,
      });
      if (generacion !== generacionRef.current) return;
      setOrders((prev) => (reset ? page.orders : [...prev, ...page.orders]));
      setNextCursor(page.nextCursor);
      setCursor(page.nextCursor ?? undefined);
    } catch (err) {
      if (generacion === generacionRef.current) setError(err instanceof Error ? err.message : t("restaurantes.historial.errorCargar"));
    } finally {
      if (generacion === generacionRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    generacionRef.current += 1;
    void load(true);
  }, [apiBaseUrl, token, propertyId, statusFilter, dateFrom, dateTo, sucursal, busqueda, soloIncidencias]);

  // QA-restaurantes-R1-viaje-11: un pedido entregado sale de Pedidos (solo lista los operativos); aqui se cierra
  // administrativamente (Completado) o se registra una queja posterior a la entrega (Incidencia, con nota). El servidor
  // re-valida la transicion (order-lifecycle.ts).
  async function cerrarPedido(o: OrderSummary) {
    setAccionId(o.id);
    setAccionError(null);
    try {
      await updateOrderStatus(fetch, apiBaseUrl, token, propertyId, o.id, "completado");
      generacionRef.current += 1;
      await load(true);
    } catch (err) {
      setAccionError(err instanceof Error ? err.message : t("restaurantes.historial.errorCerrar"));
    } finally {
      setAccionId(null);
    }
  }

  async function registrarIncidencia(o: OrderSummary) {
    const nota = await pedirTexto({
      titulo: t("restaurantes.historial.incidencia.titulo", { cliente: o.customerName }),
      descripcion: t("restaurantes.historial.incidencia.descripcion"),
      tono: "danger",
      confirmar: t("restaurantes.historial.incidencia.confirmar"),
      cancelar: t("restaurantes.volver"),
      campo: { etiqueta: t("restaurantes.historial.incidencia.nota"), placeholder: t("restaurantes.historial.incidencia.ejemplo"), multilinea: true, maxLength: 2000 },
    });
    if (nota === null) return; // Volver, Escape o cerrar: no se llama al API
    setAccionId(o.id);
    setAccionError(null);
    try {
      await updateOrderStatus(fetch, apiBaseUrl, token, propertyId, o.id, "problema", { incidentNote: nota.trim() });
      generacionRef.current += 1;
      await load(true);
    } catch (err) {
      setAccionError(err instanceof Error ? err.message : t("restaurantes.historial.errorIncidencia"));
    } finally {
      setAccionId(null);
    }
  }

  const detalle = detalleId ? (
      <>
        <PedidoDetalle
          apiBaseUrl={apiBaseUrl}
          token={token}
          propertyId={propertyId}
          orderId={detalleId}
          repartidores={repartidores}
          onVolver={cerrarDetalle}
          onSelect={cambiarPedido}
          onHistorial={setHistorialDe}
        />
        <HistorialPedidoDialogo
          orderId={historialDe?.id ?? null}
          titulo={historialDe ? `${historialDe.customerName} · ${etiquetaFolio(historialDe)}` : ""}
          onClose={() => setHistorialDe(null)}
          apiBaseUrl={apiBaseUrl}
          token={token}
          propertyId={propertyId}
        />
      </>
  ) : null;
  // En pantallas angostas el detalle es la página; en escritorio se abre a un lado y la lista y la búsqueda se quedan.
  if (detalle && angosto) return <PageContainer padding="none">{detalle}</PageContainer>;

  const porDia = [...orders.reduce((m, o) => {
    const dia = diaDePedido(o.createdAt);
    return m.set(dia, [...(m.get(dia) ?? []), o]);
  }, new Map<string, OrderSummary[]>())];
  // Cerrar o reabrir un entregado mueve el efectivo por rendir: el cajero no lo hace (misma regla del servidor).
  const conAcciones = (o: OrderSummary): boolean => o.status === "entregado" && operador?.despachar !== false;
  const acciones = (o: OrderSummary) => (
    <span className="inline-flex flex-wrap gap-1.5 min-[701px]:justify-end">
      <Button type="button" size="sm" variant="outline" loading={accionId === o.id} onClick={() => void cerrarPedido(o)}>
        {t("restaurantes.historial.cerrar")}
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={accionId === o.id} onClick={() => void registrarIncidencia(o)}>
        {t("restaurantes.historial.incidencia.confirmar")}
      </Button>
    </span>
  );
  const columnas: readonly DataTableColumna<OrderSummary>[] = [
    { id: "fecha", encabezado: t("restaurantes.historial.col.hora"), className: "w-[92px] whitespace-nowrap tabular-nums text-muted-foreground", celda: (o) => horaEsMx(o.createdAt) },
    {
      id: "cliente",
      encabezado: t("restaurantes.historial.col.cliente"),
      principal: true,
      celda: (o) => (
        <span className="flex min-w-0 items-center gap-4">
          <FotoPedido items={o.items} canal={o.canal} fotos={fotos} />
          <span className="block min-w-0">
            <span className="block truncate font-medium text-foreground">{o.customerName}</span>
            {o.items.length > 0 ? <span className="block truncate text-ui font-normal text-foreground" title={resumenProductos(o.items)}>{resumenProductos(o.items)}</span> : null}
            {o.customerPhone ? <span className="block text-xs font-normal tabular-nums text-muted-foreground">{telefonoLegible(o.customerPhone)}</span> : null}
            {/* En tableta el folio y la sucursal bajan aquí: sus columnas le quitaban el nombre al cliente. */}
            <span className="block truncate text-xs font-normal text-muted-foreground min-[1181px]:hidden">{[etiquetaFolio(o), o.branch].filter(Boolean).join(" · ")}</span>
          </span>
        </span>
      ),
    },
    { id: "pedido", encabezado: t("restaurantes.historial.col.pedido"), className: "w-[130px] whitespace-nowrap text-xs text-muted-foreground max-[1180px]:hidden", celda: (o) => etiquetaFolio(o) },
    { id: "sucursal", encabezado: t("restaurantes.historial.col.sucursal"), className: "max-[1180px]:hidden", celda: (o) => o.branch ?? "—" },
    { id: "total", encabezado: t("restaurantes.historial.col.monto"), alinear: "right", className: "w-[110px] font-semibold tabular-nums", celda: (o) => montoFila(o.total) },
    { id: "estado", encabezado: t("restaurantes.historial.col.estado"), className: "w-[170px]", celda: (o) => <StatusBadge tone={tonoDe(o.status)}>{ORDER_STATUS_LABELS[o.status]}</StatusBadge> },
    // Solo un pedido entregado admite acciones: sin ninguno en la lista, la columna no se pinta vacía.
    ...(!orders.some(conAcciones) ? [] : [{ id: "acciones", encabezado: t("restaurantes.historial.col.acciones"), alinear: "right" as const, className: "w-[330px]", celda: (o: OrderSummary) => (conAcciones(o) ? acciones(o) : null) }]),
  ];

  return (
    <PageContainer padding="none">
      <PageHeader
        titulo={t("restaurantes.historial.titulo")}
        acciones={
          // R-17: exporta con los filtros vigentes (mismos limites de fecha que la tabla). Solo owner/admin.
          <BotonExportar
            role={role}
            token={token}
            urlPara={(formato) =>
              urlExportarHistorial(apiBaseUrl, propertyId, formato, {
                status: statusFilter || undefined,
                branchId: sucursal || undefined,
                q: busqueda || undefined,
                incidencias: soloIncidencias || undefined,
                dateFrom: dateFrom ? medianocheLocalUTC(dateFrom).toISOString() : undefined,
                dateTo: dateTo ? medianocheLocalUTC(sumarDiasFechaSolo(dateTo, 1)).toISOString() : undefined,
              })
            }
          />
        }
      />

      {/* Filtros en una sola linea de pildoras (Rovaq): periodo, sucursal, incidencias / no entregados, busqueda, estado y fechas. */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("restaurantes.historial.filtros")}>
        {/* En el teléfono, en una línea que se desliza. */}
        <div className="flex flex-wrap items-center gap-2 [scrollbar-width:none] max-[1100px]:w-full max-[1100px]:flex-nowrap max-[1100px]:overflow-x-auto max-[1100px]:pr-6 max-[1100px]:[mask-image:linear-gradient(90deg,#000_calc(100%-24px),transparent)] max-[1100px]:p-0.5 max-[1100px]:[&>*]:shrink-0">
          <span className="relative inline-flex items-center">
            <CalendarDays className="pointer-events-none absolute left-3 z-10 size-3.5 text-muted-foreground" aria-hidden="true" />
            <Selector aria-label={t("restaurantes.historial.periodo")} value={periodo} onChange={(e) => elegirPeriodo(e.target.value)} wrapperClassName="w-auto" className="rounded-full pl-9">
              {PERIODOS.map((p) => (
                <option key={p.id} value={p.id}>{t(p.clave)}</option>
              ))}
              <option value="custom">{t("restaurantes.historial.periodo.elegir")}</option>
            </Selector>
          </span>
          {periodo === "custom" ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="text-xs text-muted-foreground">{t("restaurantes.historial.desde")}</span>
                <CampoFecha id="restaurantes-historial-desde" etiqueta={t("restaurantes.historial.desde")} valor={dateFrom || null} max={dateTo || undefined} borrable alCambiar={(dia) => { setDateFrom(dia ?? ""); setPeriodo("custom"); }} className="w-auto rounded-full" />
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="text-xs text-muted-foreground">{t("restaurantes.historial.hasta")}</span>
                <CampoFecha id="restaurantes-historial-hasta" etiqueta={t("restaurantes.historial.hasta")} valor={dateTo || null} min={dateFrom || undefined} borrable alCambiar={(dia) => { setDateTo(dia ?? ""); setPeriodo("custom"); }} className="w-auto rounded-full" />
              </span>
            </>
          ) : null}
          {sucursales && sucursales.length > 1 && (
            <span className="relative inline-flex items-center">
              <Store className="pointer-events-none absolute left-3 z-10 size-3.5 text-muted-foreground" aria-hidden="true" />
              <Selector aria-label={t("restaurantes.historial.sucursal")} value={sucursal} onChange={(e) => setSucursal(e.target.value)} wrapperClassName="w-auto" className="rounded-full pl-9">
                <option value="">{t("restaurantes.historial.todasSucursales")}</option>
                {sucursales.map((b) => (
                  <option key={b.propertyId} value={b.propertyId}>{b.name}</option>
                ))}
              </Selector>
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={soloIncidencias}
            onClick={() => setSoloIncidencias((v) => !v)}
            className={cn("rounded-full", soloIncidencias && "border-primary bg-primary/10 text-primary")}
            iconLeft={<AlertTriangle />}
          >
            {t("restaurantes.historial.incidencias")}
          </Button>
          <Selector
            id="restaurantes-historial-estado"
            aria-label={t("restaurantes.historial.estado")}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as OrderStatus | "")}
            wrapperClassName="w-auto"
            className="rounded-full"
          >
            <option value="">{t("restaurantes.historial.todosEstados")}</option>
            {ALL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {ORDER_STATUS_LABELS[s]}
              </option>
            ))}
          </Selector>
        </div>
        <span className="relative inline-flex items-center max-[1100px]:-order-1 max-[1100px]:w-full min-[1101px]:ml-auto">
          <Search className="pointer-events-none absolute left-3 size-3.5 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            aria-label={t("restaurantes.historial.buscarAria")}
            placeholder={t("restaurantes.historial.buscar")}
            value={busquedaTexto}
            maxLength={60}
            onChange={(e) => setBusquedaTexto(e.target.value)}
            className="w-full rounded-full pl-9 min-[1101px]:w-64"
          />
        </span>
      </div>

      {error && <EstadoError mensaje={error} onReintentar={() => { generacionRef.current += 1; void load(true); }} />}
      {accionError && <EstadoError titulo={t("restaurantes.historial.errorAccion")} mensaje={accionError} compacto onReintentar={() => setAccionError(null)} />}

      {!(error && orders.length === 0) && (
        <Card className="flush">
          <CardHeader className="pb-2">
            <CardTitle className="sr-only">{t("restaurantes.historial.ordenes")}</CardTitle>
            <p className="text-xs tabular-nums text-muted-foreground" data-testid="historial-conteo">
              {loading && orders.length === 0 ? "\u00a0" : orders.length === 0 ? t("restaurantes.historial.ceroPedidos") : t(nextCursor ? "restaurantes.historial.hayMas" : "restaurantes.historial.mostrando", { n: orders.length })}
            </p>
          </CardHeader>
          <CardContent className="p-0">
            {loading && orders.length === 0 ? (
              <DataTable<OrderSummary> etiqueta={t("restaurantes.historial.tabla")} filas={[]} obtenerId={(o) => o.id} estado="loading" columnas={[]} />
            ) : orders.length === 0 ? (
              <EstadoVacio imagen="archivo" titulo={t("restaurantes.historial.vacioTitulo")} mensaje={t("restaurantes.historial.vacioMensaje")} />
            ) : enTelefono ? (
              <ListaPorDia
                aria={t("restaurantes.historial.tabla")}
                filas={orders}
                idDe={(o) => o.id}
                diaDe={(o) => diaDePedido(o.createdAt)}
                tituloDia={tituloDia}
                fila={(o) => (
                  <div className="w-full">
                    <button type="button" className="flex w-full items-center gap-4 text-left" onClick={() => abrirPedido(o.id)}>
                      <FotoPedido items={o.items} canal={o.canal} fotos={fotos} />
                      <span className="block min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate font-medium text-foreground">{o.customerName}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-foreground">{montoFila(o.total)}</span>
                      </span>
                      {o.items.length > 0 ? <span className="block truncate text-ui text-foreground">{resumenProductos(o.items)}</span> : null}
                      <span className="mt-1 flex items-center justify-between gap-3">
                        <span className="min-w-0 truncate text-xs tabular-nums text-muted-foreground">{[etiquetaFolio(o), horaEsMx(o.createdAt)].filter(Boolean).join(" · ")}</span>
                        <StatusBadge tone={tonoDe(o.status)}>{ORDER_STATUS_LABELS[o.status]}</StatusBadge>
                      </span>
                      </span>
                    </button>
                    {conAcciones(o) ? <div className="mt-2">{acciones(o)}</div> : null}
                  </div>
                )}
              />
            ) : (
              // Una tabla por día con las mismas columnas y anchos: solo la primera enseña el encabezado; en las demás queda sin alto, para que fije los anchos.
              porDia.map(([dia, suyos], i) => (
                <section key={dia} aria-labelledby={`historial-${dia}`}>
                  <h3 id={`historial-${dia}`} className={cn("px-[18px] pb-1 text-ui font-semibold text-foreground", i > 0 && "border-t border-border pt-4")}>
                    {tituloDia(dia)}
                  </h3>
                  <DataTable<OrderSummary>
                    etiqueta={`${t("restaurantes.historial.tabla")}, ${tituloDia(dia)}`}
                    filas={suyos}
                    obtenerId={(o) => o.id}
                    paginacion={false}
                    vista="tabla"
                    className={cn("[&_.tbl]:table-fixed", i > 0 && "[&_th]:!border-0 [&_th]:!py-0 [&_th]:!leading-[0] [&_th]:!text-transparent")}
                    onFilaClick={(o) => abrirPedido(o.id)}
                    columnas={columnas}
                  />
                </section>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {nextCursor && (
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => void load(false)} loading={loading}>
          <ChevronDown />
          {t("restaurantes.historial.cargarMas")}

        </Button>
      )}

      <Sheet open={detalle !== null} onOpenChange={(v) => !v && cerrarDetalle()}>
        <SheetContent aria-describedby={undefined} hideCloseButton className="w-[min(960px,78vw)] overflow-y-auto bg-background p-6 sm:max-w-none">
          <SheetTitle className="sr-only">{t("restaurantes.historial.detalle")}</SheetTitle>
          {detalle}
        </SheetContent>
      </Sheet>
      {dialogo}
    </PageContainer>
  );
}
