// Inicio de restaurantes (/restaurantes/:orgSlug): saludo, cuatro cifras del momento, pedidos en curso, ventas del periodo, canales,
// pendientes y agentes. Composición del Inicio de Likida.
//
// TODO número sale de un endpoint real: /admin/mapas/{resumen,en-vivo} para el momento y /admin/kpis/* para el periodo. Sin dato =
// «sin dato»; el delta solo existe con periodo comparable. Lo complementario (zona, voz, bandeja) es "best effort": si falla, su
// bloque lo dice y el resto no se afecta. El repartidor no tiene Inicio: el marco ya lo manda a /repartidor.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { Clock, HandHelping, Landmark, MapPin, MessageCircle, Mic, Package, Settings2, Sparkles, Users } from "lucide-react";
import {
  Anillo,
  Barras,
  Button,
  CifraKpi,
  CifraTexto,
  EstadoCargando,
  EstadoError,
  EstadoVacio,
  FilaKpi,
  FilaLista,
  FormDialog,
  FormField,
  InfoCalculo,
  Input,
  Leyenda,
  Linea,
  Lista,
  notify,
  PageContainer,
  PageHeader,
  Pila,
  RadioSegmentado,
  Rejilla,
  StatusBadge,
  statusTone,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tarjeta,
  useI18n,
} from "@atiende/ui";
import { restaurantesResumen } from "@atiende/ui/i18n/restaurantes/resumen";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { fetchDashboardData, formatInt, formatMoney, PERIOD_OPTIONS, periodoConDatos } from "../dashboard-client.ts";
import type { DashboardData, StatsPeriod } from "../dashboard-client.ts";
import { fetchProducts } from "../lib/catalog-client.ts";
import { fetchResumenConfig, guardarResumenConfig, horasAhorradas } from "../lib/resumen-config-client.ts";
import type { ResumenConfigVista } from "../lib/resumen-config-client.ts";
import { fetchBranchTimezone } from "../lib/config-client.ts";
import { fetchBandeja } from "../lib/conversaciones-client.ts";
import { fetchTransferenciasPorVerificar } from "../lib/orders-client.ts";
import { fetchVozKpi } from "../lib/voz-kpi-client.ts";
import type { VozKpi } from "../lib/voz-kpi-client.ts";
import { actividadMasReciente, comparacionEnganosa, cuandoEnZona, deltaDe, fechaLarga, saludoEnZona } from "../lib/resumen-formato.ts";
import { etiquetaFecha, hoyLocal } from "../cfo/filtros-url.ts";
import { etiquetaEstado, textoAntiguedad, textoCentavos, textoMinutos } from "../lib/en-vivo-presentacion.ts";
import { fetchEnVivo, fetchResumenMapas } from "../mapas-client.ts";
import { useLecturaViva } from "../components/envivo/useLecturaViva.ts";
import { ORDER_STATUS_TONES } from "../lib/status-tones.ts";
import { primerNombreOCorreo } from "../../../lib/greeting.ts";
import { cargaPerezosa } from "../../../lib/carga-perezosa.tsx";
import { puedeEn } from "../lib/permisos.ts";
import { RestaurantesFijadosCopiloto } from "./Copiloto.tsx";
import { InicioOperativo } from "./InicioOperativo.tsx";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const PrimerosPasos = cargaPerezosa(() => import("../components/sucursales/PrimerosPasos.tsx"), "PrimerosPasos");

/** Datos complementarios (best effort): cada campo `null` = no disponible, el bloque se pinta sin metrica. */
interface Extras {
  readonly zona: string | null;
  readonly voz: VozKpi | null;
  readonly pendientes: number | null;
  /** Transferencias que nadie ha revisado (últimos 7 días). */
  readonly transferencias: number | null;
  readonly ultimaWhatsapp: string | null;
  readonly ultimaVoz: string | null;
}

const EXTRAS_VACIOS: Extras = {
  zona: null,
  voz: null,
  pendientes: null,
  transferencias: null,
  ultimaWhatsapp: null,
  ultimaVoz: null,
};

async function cargarExtras(
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  usa: { readonly voz: boolean; readonly transferencias: boolean },
): Promise<Extras> {
  const [tz, voz, pend, wa, vz, tr] = await Promise.allSettled([
    fetchBranchTimezone(fetch, apiBaseUrl, token, propertyId),
    usa.voz ? fetchVozKpi(fetch, apiBaseUrl, token, propertyId) : null,
    fetchBandeja(fetch, apiBaseUrl, token, propertyId, { estado: "pendiente" }),
    fetchBandeja(fetch, apiBaseUrl, token, propertyId, { canal: "whatsapp" }),
    usa.voz ? fetchBandeja(fetch, apiBaseUrl, token, propertyId, { canal: "voz" }) : null,
    usa.transferencias ? fetchTransferenciasPorVerificar(fetch, apiBaseUrl, token, propertyId) : null,
  ]);
  const bandeja = (
    r: PromiseSettledResult<Awaited<ReturnType<typeof fetchBandeja>> | null>,
  ) =>
    r.status === "fulfilled" && r.value && r.value.disponible !== false ? r.value : null;
  const bPend = bandeja(pend);
  const bWa = bandeja(wa);
  const bVz = bandeja(vz);
  return {
    zona: tz.status === "fulfilled" ? tz.value.zonaHoraria : null,
    voz: voz.status === "fulfilled" ? voz.value : null,
    pendientes: bPend ? bPend.total : null,
    transferencias: tr.status === "fulfilled" && Array.isArray(tr.value?.orders) ? tr.value.orders.length : null,
    ultimaWhatsapp: bWa ? actividadMasReciente(bWa.items) : null,
    ultimaVoz: bVz ? actividadMasReciente(bVz.items) : null,
  };
}

const SONDEO_MS = 20_000;
const FILAS_EN_CURSO = 6;

const canalTexto = (canal: string): string => (canal === "recoger" ? "restaurantes.resumen.canal.recoger" : "restaurantes.resumen.canal.domicilio");

/** El repartidor no tiene Inicio (el marco ya lo manda a su panel): aquí se repite, y sin pedir ningún dato. */
export function RestaurantesDashboardPage(ctx: RestaurantesShellContext) {
  if (ctx.role === "repartidor") return <Navigate to={`/restaurantes/${ctx.orgSlug}/repartidor`} replace />;
  // El personal (encargado o cajero) opera pedidos y no ve ventas: su Inicio es otro tablero y no toca ninguna ruta de ventas.
  if (!puedeEn(ctx.role, "ventas.ver")) return <InicioOperativo {...ctx} />;
  return ctx.sucursalInactiva ? <PrimerosPasos {...ctx} /> : <Inicio {...ctx} />;
}

function Inicio({ apiBaseUrl, token, propertyId, orgSlug, staffFullName, staffEmail, nombreSucursal, capacidades }: RestaurantesShellContext) {
  const { t } = useI18n(restaurantesResumen, restaurantesEnVivo);
  /** Solo si la cuenta tiene el agente de voz encendido; sin esa señal (servidor anterior), lo que diga `voz`. */
  const vozEncendida = capacidades?.vozActiva ?? capacidades?.voz === true;
  const conTransferencias = capacidades?.transferencias !== false;
  const [period, setPeriod] = useState<StatsPeriod>("30");
  /** El periodo por omision estaba vacio y se abrio en otro. En cuanto la persona elige, manda ella. */
  const [periodoVacio, setPeriodoVacio] = useState<StatsPeriod | null>(null);
  const eligio = useRef(false);
  /** Las cifras viajan con su periodo: los rotulos nombran lo que se ve, no lo que se acaba de pedir. */
  const [visto, setVisto] = useState<{ readonly periodo: StatsPeriod; readonly datos: DashboardData } | null>(null);
  /** Numero de la ultima carga pedida: una respuesta atrasada de otro periodo o sucursal se descarta. */
  const ultimaCarga = useRef(0);
  const [extras, setExtras] = useState<Extras>(EXTRAS_VACIOS);
  /** `undefined` = cargando, `null` = no se pudo leer. */
  const [resumenCfg, setResumenCfg] = useState<ResumenConfigVista | null | undefined>(undefined);
  const [productos, setProductos] = useState<number | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [configAbierta, setConfigAbierta] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(
    async (p: StatsPeriod) => {
      const carga = ++ultimaCarga.current;
      const vigente = () => carga === ultimaCarga.current;
      setLoading(true);
      setError(null);
      try {
        const d = await fetchDashboardData(fetch, apiBaseUrl, token, propertyId, p);
        if (!vigente()) return;
        if (d.sales.orders === 0 && d.sales.ultimaVenta && !eligio.current) {
          const conDatos = periodoConDatos(d.sales.ultimaVenta, hoyLocal());
          if (conDatos !== p) {
            eligio.current = true;
            setPeriodoVacio(p);
            setPeriod(conDatos);
            return;
          }
        }
        setVisto({ periodo: p, datos: d });
      } catch (err) {
        if (vigente()) setError(err instanceof Error ? err.message : t("restaurantes.resumen.errorKpis"));
      } finally {
        if (vigente()) setLoading(false);
      }
    },
    [apiBaseUrl, token, propertyId],
  );
  useEffect(() => {
    void cargar(period);
  }, [cargar, period]);

  // Lo que no cambia con el periodo se lee una vez por sucursal; cada lectura falla por separado.
  const cargarCfg = useCallback(async () => {
    setResumenCfg(undefined);
    try {
      setResumenCfg(await fetchResumenConfig(fetch, apiBaseUrl, token, propertyId));
    } catch {
      setResumenCfg(null);
    }
  }, [apiBaseUrl, token, propertyId]);
  useEffect(() => {
    let vivo = true;
    void cargarCfg();
    void cargarExtras(apiBaseUrl, token, propertyId, { voz: vozEncendida, transferencias: conTransferencias }).then((e) => vivo && setExtras(e));
    fetchProducts(fetch, apiBaseUrl, token, propertyId)
      .then((p) => vivo && setProductos(p.length))
      .catch(() => vivo && setProductos(null));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, cargarCfg, vozEncendida, conTransferencias]);

  const { estado: ahora } = useLecturaViva((s) => fetchResumenMapas(fetch, apiBaseUrl, token, propertyId, "sucursal", s), `resumen:${propertyId}`, SONDEO_MS);
  const { estado: enCurso } = useLecturaViva((s) => fetchEnVivo(fetch, apiBaseUrl, token, propertyId, s), `en-curso:${propertyId}`, SONDEO_MS);

  const base = `/restaurantes/${orgSlug}`;

  const nombre = primerNombreOCorreo(staffFullName, staffEmail);
  const encabezado = (
    <PageHeader
      titulo={`${saludoEnZona(new Date(), extras.zona)}, ${nombre}`}
      descripcion={[fechaLarga(extras.zona), nombreSucursal].filter(Boolean).join(" · ")}
      acciones={
        <Button asChild>
          <Link to={`${base}/en-vivo`}>
            <MapPin aria-hidden="true" />
            {t("restaurantes.resumen.verEnVivo")}
          </Link>
        </Button>
      }
    />
  );
  if (visto === null) {
    return (
      <PageContainer>
        {encabezado}
        {error !== null ? <EstadoError mensaje={error} onReintentar={() => void cargar(period)} /> : <EstadoCargando variante="tarjeta" etiqueta={t("restaurantes.resumen.cargando")} />}
      </PageContainer>
    );
  }

  const { sales, channels, customers, trend } = visto.datos;
  const periodoVisto = visto.periodo;
  // Con ventas por llamada en el periodo se muestran aunque hoy el agente de voz este apagado: son dinero real.
  const conVoz = vozEncendida || channels.voice.orders > 0;
  const importados = channels.importados?.orders ?? 0;
  const nombrePeriodo = (p: StatsPeriod) => (PERIOD_OPTIONS.find((o) => o.id === p)?.label ?? p).toLowerCase();
  // Sin numero conectado las ventas nuevas no pueden entrar: se dice hasta cuando hay y que falta, en vez de dejar un cero sin explicacion.
  const avisoVentas = [
    periodoVacio !== null ? t("restaurantes.resumen.periodoConDatos", { pedido: nombrePeriodo(periodoVacio), mostrado: nombrePeriodo(periodoVisto) }) : null,
    sales.ultimaVenta && (capacidades?.whatsapp === false || sales.orders === 0)
      ? t(capacidades?.whatsapp === false ? "restaurantes.resumen.ultimaVenta.conectar" : "restaurantes.resumen.ultimaVenta", { fecha: etiquetaFecha(sales.ultimaVenta) })
      : null,
  ].filter((x): x is string => x !== null);
  const historico = periodoVisto === "historico";
  const etiquetaPeriodo = PERIOD_OPTIONS.find((o) => o.id === periodoVisto)?.label ?? periodoVisto;
  const r = ahora.fase === "ok" ? ahora.datos : null;
  const cifra = (v: number | undefined): string | null => (v === undefined ? null : formatInt(v));
  const notaVivo = ahora.fase === "cargando" ? t("restaurantes.resumen.cargandoCorto") : ahora.fase === "ok" ? undefined : t("restaurantes.resumen.sinLecturaVivo");

  const pedidosIa = channels.voice.orders + channels.whatsapp.orders;
  const otros = Math.max(0, channels.totalOrders - pedidosIa - importados);
  const canales = [
    { etiqueta: t("restaurantes.resumen.whatsapp"), valor: channels.whatsapp.orders },
    { etiqueta: t("restaurantes.resumen.voz"), valor: channels.voice.orders },
    { etiqueta: t("restaurantes.resumen.importados"), valor: importados },
    { etiqueta: t("restaurantes.resumen.otrosCanales"), valor: otros },
  ].filter((c) => c.valor > 0);
  const metaPedidos = resumenCfg?.config.metaPedidosIaPct ?? null;
  const minutos = resumenCfg?.config.minutosPorConversacion ?? null;
  const horas = horasAhorradas(channels.whatsappConversations.total, minutos);
  const delta = historico || comparacionEnganosa(capacidades?.whatsapp, sales.ultimaVenta, hoyLocal()) ? null : deltaDe(sales.revenueChangePct);
  const ultimaWa = extras.ultimaWhatsapp ? cuandoEnZona(extras.ultimaWhatsapp, extras.zona) : null;
  const ultimaVz = extras.ultimaVoz ? cuandoEnZona(extras.ultimaVoz, extras.zona) : null;
  const pedidos = enCurso.fase === "ok" ? enCurso.datos.pedidos : [];
  const infoVentas = {
    titulo: t("restaurantes.resumen.ventasNetas"),
    como: t("restaurantes.resumen.info.ordenesComo"),
    fuente: t("restaurantes.resumen.info.fuentePedidos"),
    periodo: etiquetaPeriodo,
    alcance: t("restaurantes.resumen.info.alcance"),
    queNoSabemos: [t("restaurantes.resumen.info.fueraDeAtiende")],
    clase: "observado" as const,
  };

  const pendientes = [
    ...(extras.pendientes
      ? [{ id: "toma", icono: HandHelping, titulo: t("restaurantes.resumen.tomaHumanaEsperan", { count: extras.pendientes, n: formatInt(extras.pendientes) }), sub: t(capacidades?.voz === false ? "restaurantes.resumen.atencion.tomaHumanaDetalleWa" : "restaurantes.resumen.atencion.tomaHumanaDetalle"), to: `${base}/conversaciones` }]
      : []),
    ...(extras.transferencias
      ? [{ id: "transferencias", icono: Landmark, titulo: t("restaurantes.resumen.atencion.transferencia", { count: extras.transferencias, n: formatInt(extras.transferencias) }), sub: t("restaurantes.resumen.atencion.transferenciaDetalle"), to: `${base}/pedidos?filtro=transferencia` }]
      : []),
    ...(r && r.pedidosConProblema > 0
      ? [{ id: "problema", icono: Package, titulo: t("restaurantes.resumen.atencion.problema", { count: r.pedidosConProblema, n: formatInt(r.pedidosConProblema) }), sub: t("restaurantes.resumen.atencion.problemaDetalle"), to: `${base}/en-vivo?filtro=problema` }]
      : []),
  ];
  const sabePendientes = extras.pendientes !== null || extras.transferencias !== null || r !== null;

  return (
    <PageContainer>
      {encabezado}
      {/* En una columna (teléfono y tableta) las dos pilas se deshacen y el orden lo da lo que urge: momento, pendientes, ventas, órdenes en curso. */}
      <Rejilla cols="g21">
        <Pila className="max-[1180px]:contents">
          <FilaKpi>
            <CifraKpi etiqueta={t("restaurantes.enVivo.cifra.pendientes")} valor={cifra(r?.pedidosPendientes)} sub={notaVivo ?? t("restaurantes.resumen.ahora.porSalir")} to={`${base}/pedidos`} />
            <CifraKpi
              etiqueta={t("restaurantes.enVivo.cifra.enCamino")}
              valor={cifra(r?.pedidosEnCamino)}
              sub={notaVivo ?? (r ? t("restaurantes.resumen.ahora.repartidores", { count: r.repartidoresEnRuta.length, n: formatInt(r.repartidoresEnRuta.length) }) : undefined)}
              to={`${base}/en-vivo?filtro=en_camino`}
            />
            <CifraKpi etiqueta={t("restaurantes.enVivo.cifra.entregadas")} valor={cifra(r?.entregadosHoy)} sub={notaVivo ?? (r?.ventaEntregadaHoyCentavos !== undefined ? t("restaurantes.resumen.ahora.venta", { monto: textoCentavos(r.ventaEntregadaHoyCentavos) }) : undefined)} to={`${base}/historial`} />
            <CifraKpi
              etiqueta={t("restaurantes.enVivo.cifra.tiempoEntrega")}
              valor={r ? textoMinutos(r.tiempoPromedioEntregaMin) : null}
              sub={notaVivo ?? (r && r.tiempoPromedioEntregaMuestra > 0 ? t("restaurantes.resumen.ahora.muestra", { count: r.tiempoPromedioEntregaMuestra, n: formatInt(r.tiempoPromedioEntregaMuestra) }) : t("restaurantes.resumen.ahora.sinEntregas"))}
            />
          </FilaKpi>

          <Tarjeta
            className="max-[1180px]:order-3"
            titulo={t("restaurantes.resumen.enCurso")}
            accion={
              <Button asChild variant="ghost" size="sm">
                <Link to={`${base}/pedidos`}>{t("restaurantes.resumen.verPedidos")}</Link>
              </Button>
            }
            variante="flush"
          >
            {enCurso.fase === "cargando" ? (
              <div className="p-[18px]">
                <EstadoCargando variante="tabla" etiqueta={t("restaurantes.resumen.cargandoCorto")} />
              </div>
            ) : enCurso.fase !== "ok" ? (
              <EstadoVacio icon={Package} titulo={t("restaurantes.resumen.sinLecturaVivo")} mensaje={t("restaurantes.resumen.sinLecturaVivoMensaje")} />
            ) : pedidos.length === 0 ? (
              <EstadoVacio icon={Package} titulo={t("restaurantes.resumen.sinEnCurso")} mensaje={t("restaurantes.resumen.sinEnCursoMensaje")} />
            ) : (
              <Table aria-label={t("restaurantes.resumen.enCurso")} className="max-[700px]:min-w-0">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t("restaurantes.resumen.col.pedido")}</TableHead>
                    <TableHead scope="col">{t("restaurantes.resumen.col.cliente")}</TableHead>
                    <TableHead scope="col" className="max-[700px]:hidden">{t("restaurantes.resumen.col.entrega")}</TableHead>
                    <TableHead scope="col" className="max-[700px]:hidden">{t("restaurantes.resumen.col.repartidor")}</TableHead>
                    <TableHead scope="col" className="num">{t("restaurantes.resumen.col.hace")}</TableHead>
                    <TableHead scope="col">{t("restaurantes.resumen.col.estado")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pedidos.slice(0, FILAS_EN_CURSO).map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="strong">
                        <Link to={`${base}/en-vivo?pedido=${encodeURIComponent(p.id)}`} className="hover:underline">
                          #{p.numero}
                        </Link>
                      </TableCell>
                      <TableCell>{p.cliente ?? "—"}</TableCell>
                      <TableCell className="max-[700px]:hidden">{t(canalTexto(p.canal) as "restaurantes.resumen.canal.recoger")}</TableCell>
                      <TableCell className="max-[700px]:hidden">{p.repartidor?.nombre ?? <span className="muted">—</span>}</TableCell>
                      <TableCell className="num">{textoAntiguedad((Date.now() - Date.parse(p.createdAt)) / 1000)}</TableCell>
                      <TableCell>
                        <StatusBadge tone={statusTone(ORDER_STATUS_TONES, p.estado as keyof typeof ORDER_STATUS_TONES)}>{etiquetaEstado(p.estado)}</StatusBadge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Tarjeta>

          <Rejilla cols="g2" className="items-stretch max-[1180px]:order-4">
            <Tarjeta titulo={t("restaurantes.resumen.ordenesSerie")} accion={<span className="muted sm">{etiquetaPeriodo}</span>}>
              {trend.length > 1 ? (
                <Linea alto={130} valores={trend.map((p) => p.orders)} etiquetas={trend.map((p) => p.label)} aria={t("restaurantes.resumen.ordenesSerie")} />
              ) : (
                <EstadoVacio compacto titulo={t("restaurantes.resumen.sinDatosPeriodo")} mensaje={t("restaurantes.resumen.sinSerie")} />
              )}
              <div className="mt-3 flex flex-wrap gap-6">
                <span className="dato">
                  <span>{t("restaurantes.resumen.kpi.ordenes")}</span>
                  <b>{formatInt(sales.orders)}</b>
                </span>
                <span className="dato">
                  <span>{t("restaurantes.resumen.kpi.promedio")}</span>
                  <b>{formatMoney(sales.averageOrder)}</b>
                </span>
              </div>
            </Tarjeta>
            <Tarjeta titulo={t("restaurantes.resumen.porCanal")} accion={<span className="muted sm">{channels.periodo.etiqueta}</span>}>
              {canales.length > 0 ? (
                <>
                <div className="row dona-fila">
                  <Anillo partes={canales} centro={channels.aiAdoptionPct === null ? "" : `${channels.aiAdoptionPct.toFixed(0)}%`} aria={t("restaurantes.resumen.porCanal")} />
                  <div className="min-w-0">
                    <b className="block">{t("restaurantes.resumen.porAgentes")}</b>
                    <span className="muted sm">
                      {t("restaurantes.resumen.ingresosAgentes", { monto: formatMoney(channels.voice.revenue + channels.whatsapp.revenue) })}
                      {metaPedidos === null ? "" : t("restaurantes.resumen.kpi.tuMeta", { meta: metaPedidos })}
                    </span>
                    <Leyenda partes={canales} />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-6">
                  <span className="dato">
                    <span>{t("restaurantes.resumen.ventasWhatsapp")}</span>
                    <b>{formatMoney(channels.whatsapp.revenue)}</b>
                  </span>
                  {conVoz && (
                  <span className="dato">
                    <span>{t("restaurantes.resumen.ventasVoz")}</span>
                    <b>{formatMoney(channels.voice.revenue)}</b>
                  </span>
                  )}
                </div>
                </>
              ) : (
                <EstadoVacio compacto titulo={t("restaurantes.resumen.sinDatosPeriodo")} mensaje={t("restaurantes.resumen.sinCanales")} />
              )}
            </Tarjeta>
          </Rejilla>
          <Tarjeta className="max-[1180px]:order-6" titulo={t("restaurantes.resumen.operacion")}>
            <Lista etiqueta={t("restaurantes.resumen.operacion")}>
              <FilaLista to={`${base}/productos`} icono={Package} titulo={t("restaurantes.resumen.productos")} fin={<b className="num">{productos === undefined ? "…" : productos === null ? "—" : formatInt(productos)}</b>} />
              <FilaLista to={`${base}/clientes`} icono={Users} titulo={t("restaurantes.resumen.clientes")} sub={customers.recurringCustomerPct === null ? undefined : t("restaurantes.resumen.recurrentes", { pct: customers.recurringCustomerPct.toFixed(0) })} fin={<b className="num">{formatInt(customers.totalCustomers)}</b>} />
              <FilaLista to={`${base}/copiloto`} icono={Sparkles} titulo={t("restaurantes.resumen.preguntale")} sub={t("restaurantes.resumen.preguntaleSub")} />
            </Lista>
          </Tarjeta>
          <div className="max-[1180px]:order-7">
            <RestaurantesFijadosCopiloto apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} orgSlug={orgSlug} />
          </div>
        </Pila>

        <Pila className="max-[1180px]:contents">
          <Tarjeta variante="dark" className="max-[1180px]:order-2" titulo={t("restaurantes.resumen.ventasNetas")} accion={<InfoCalculo datos={infoVentas} />}>
            <div aria-busy={loading || undefined}>
              <b className="kpi-v cifra-g">
                <CifraTexto texto={formatMoney(sales.revenue)} />
              </b>
              <p className="muted sm">
                {delta ? (
                  <span className="delta">
                    {delta.pct > 0 ? "↑ " : delta.pct < 0 ? "↓ " : ""}
                    {Math.abs(delta.pct)}%{" · "}
                  </span>
                ) : null}
                {sales.periodLabel}
              </p>
              {avisoVentas.length > 0 && (
                <p className="sm" data-testid="aviso-ultima-venta">
                  {avisoVentas.join(" ")}
                </p>
              )}
              <RadioSegmentado name="resumen-periodo" label={t("restaurantes.resumen.periodo")} opciones={PERIOD_OPTIONS.map((o) => ({ id: o.id, rotulo: <span title={o.label}>{t(`restaurantes.resumen.periodoCorto.${o.id}`)}</span> }))} value={period} onChange={(p) => { eligio.current = true; setPeriodoVacio(null); setPeriod(p); }} className="mb-3 max-[480px]:[&_label]:px-2" />
              {error !== null ? (
                <p role="alert" className="sm">
                  {t("restaurantes.resumen.errorKpis")}{" "}
                  <button type="button" className="underline" onClick={() => void cargar(period)}>
                    {t("restaurantes.resumen.reintentar")}
                  </button>
                </p>
              ) : trend.length > 0 ? (
                <Barras
                  key={`${periodoVisto}-${trend.length}`}
                  valores={trend.map((p) => p.revenue)}
                  etiquetas={trend.map((p) => p.label)}
                  hi={trend.length - 1}
                  formato={formatMoney}
                  textos={trend.map((p) => t("restaurantes.resumen.globoVentas", { count: p.orders, etiqueta: p.label, monto: formatMoney(p.revenue), n: formatInt(p.orders) }))}
                  aria={t("restaurantes.resumen.ventasSerie")}
                />
              ) : (
                <p className="muted sm">{t("restaurantes.resumen.sinDatosPeriodo")}</p>
              )}
            </div>
          </Tarjeta>

          <Tarjeta className="max-[1180px]:order-1" titulo={t("restaurantes.resumen.atencion.titulo")} accion={pendientes.length > 0 ? <StatusBadge tone="warning">{t("restaurantes.resumen.atencion.n", { count: pendientes.length, n: formatInt(pendientes.length) })}</StatusBadge> : null}>
            {pendientes.length > 0 ? (
              <Lista etiqueta={t("restaurantes.resumen.atencion.titulo")}>
                {pendientes.map((p) => (
                  <FilaLista key={p.id} to={p.to} icono={p.icono} titulo={p.titulo} sub={p.sub} />
                ))}
              </Lista>
            ) : (
              <p className="muted">{t(sabePendientes ? "restaurantes.resumen.atencion.nada" : "restaurantes.resumen.atencion.sinDato")}</p>
            )}
          </Tarjeta>

          <Tarjeta
            className="max-[1180px]:order-5"
            titulo={t("restaurantes.resumen.tusAgentes")}
            accion={
              resumenCfg != null ? (
                <Button variant="ghost" size="sm" onClick={() => setConfigAbierta(true)} iconLeft={<Settings2 aria-hidden="true" />}>
                  {t("restaurantes.resumen.configurar")}
                </Button>
              ) : null
            }
          >
            <Lista etiqueta={t("restaurantes.resumen.tusAgentes")}>
              <FilaLista
                to={`${base}/agente-whatsapp`}
                icono={MessageCircle}
                titulo={t("restaurantes.resumen.agenteWhatsapp")}
                sub={ultimaWa ? t("restaurantes.resumen.ultimaConversacion", { cuando: ultimaWa }) : t("restaurantes.resumen.sinConversaciones")}
                fin={<b className="sm whitespace-nowrap">{t("restaurantes.resumen.nOrdenes", { count: channels.whatsapp.orders, n: formatInt(channels.whatsapp.orders) })}</b>}
              />
              {conVoz && (
              <FilaLista
                to={`${base}/agente-voz`}
                icono={Mic}
                titulo={t("restaurantes.resumen.agenteVoz")}
                sub={
                  extras.voz
                    ? t("restaurantes.resumen.vozNota", {
                        hoy: t("restaurantes.resumen.llamadas", { count: extras.voz.diaDeHoy.llamadas, n: formatInt(extras.voz.diaDeHoy.llamadas) }),
                        mes: t("restaurantes.resumen.llamadas", { count: extras.voz.mes.llamadas, n: formatInt(extras.voz.mes.llamadas) }),
                      })
                    : ultimaVz
                      ? t("restaurantes.resumen.ultimaLlamada", { cuando: ultimaVz })
                      : t("restaurantes.resumen.vozSinDato")
                }
                fin={<b className="sm whitespace-nowrap">{t("restaurantes.resumen.nOrdenes", { count: channels.voice.orders, n: formatInt(channels.voice.orders) })}</b>}
              />
              )}
              <FilaLista
                icono={Clock}
                titulo={t("restaurantes.resumen.horas")}
                sub={
                  resumenCfg === undefined
                    ? t("restaurantes.resumen.cargandoConfig")
                    : resumenCfg === null
                      ? t("restaurantes.resumen.errorConfig")
                      : minutos === null
                        ? t("restaurantes.resumen.configuralo")
                        : t("restaurantes.resumen.horasNotaCorta", { n: formatInt(channels.whatsappConversations.total), min: minutos })
                }
                fin={
                  resumenCfg === null ? (
                    <Button variant="outline" size="sm" onClick={() => void cargarCfg()}>
                      {t("restaurantes.resumen.reintentar")}
                    </Button>
                  ) : horas === null ? null : (
                    <b className="num">{t("restaurantes.resumen.horasValor", { h: horas.toFixed(1) })}</b>
                  )
                }
              />
            </Lista>
          </Tarjeta>
        </Pila>
      </Rejilla>
      {resumenCfg != null && (
        <ConfigResumenDialogo
          abierto={configAbierta}
          onCerrar={() => setConfigAbierta(false)}
          vista={resumenCfg}
          onGuardar={async (config) => {
            const nueva = await guardarResumenConfig(fetch, apiBaseUrl, token, propertyId, config);
            setResumenCfg(nueva);
            notify.success(t("restaurantes.resumen.configGuardada"));
          }}
        />
      )}
    </PageContainer>
  );
}

/** Dialogo de «Horas y metas» (owner/admin). Vacio = quitar el valor. Los rangos vienen del servidor; si la base no tiene la migracion avisa y no guarda. */
function ConfigResumenDialogo({
  abierto,
  onCerrar,
  vista,
  onGuardar,
}: {
  readonly abierto: boolean;
  readonly onCerrar: () => void;
  readonly vista: ResumenConfigVista;
  readonly onGuardar: (config: { minutosPorConversacion: number | null; metaPedidosIaPct: number | null; metaIngresosIaPct: number | null }) => Promise<void>;
}) {
  const { t } = useI18n(restaurantesResumen);
  const [minutos, setMinutos] = useState("");
  const [metaPedidos, setMetaPedidos] = useState("");
  const [metaIngresos, setMetaIngresos] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errores, setErrores] = useState<{ readonly minutos?: string; readonly metaPedidos?: string; readonly metaIngresos?: string }>({});
  useEffect(() => {
    if (!abierto) return;
    setMinutos(vista.config.minutosPorConversacion?.toString() ?? "");
    setMetaPedidos(vista.config.metaPedidosIaPct?.toString() ?? "");
    setMetaIngresos(vista.config.metaIngresosIaPct?.toString() ?? "");
    setError(null);
    setErrores({});
  }, [abierto, vista]);

  const leer = (texto: string, min: number, max: number): number | null | "error" => {
    const limpio = texto.trim();
    if (limpio === "") return null;
    const n = Number(limpio);
    return Number.isInteger(n) && n >= min && n <= max ? n : "error";
  };

  async function guardar() {
    setError(null);
    const { minutos: rm, meta } = vista.rangos;
    const m = leer(minutos, rm.min, rm.max);
    const mp = leer(metaPedidos, meta.min, meta.max);
    const mi = leer(metaIngresos, meta.min, meta.max);
    setErrores({
      ...(m === "error" ? { minutos: t("restaurantes.resumen.config.enteroEntre", { campo: t("restaurantes.resumen.config.minutosCampo"), min: rm.min, max: rm.max }) } : {}),
      ...(mp === "error" ? { metaPedidos: t("restaurantes.resumen.config.enteroEntre", { campo: t("restaurantes.resumen.config.metaPedidosCampo"), min: meta.min, max: meta.max }) } : {}),
      ...(mi === "error" ? { metaIngresos: t("restaurantes.resumen.config.enteroEntre", { campo: t("restaurantes.resumen.config.metaIngresosCampo"), min: meta.min, max: meta.max }) } : {}),
    });
    if (m === "error" || mp === "error" || mi === "error") return;
    setGuardando(true);
    try {
      await onGuardar({ minutosPorConversacion: m, metaPedidosIaPct: mp, metaIngresosIaPct: mi });
      onCerrar();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.resumen.config.errorGuardar"));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <FormDialog
      open={abierto}
      onOpenChange={(o) => { if (!o) onCerrar(); }}
      titulo={t("restaurantes.resumen.config.titulo")}
      subtitulo={t("restaurantes.resumen.formula")}
      anchoClase="max-w-3xl"
      onGuardar={() => void guardar()}
      guardando={guardando}
      guardarDeshabilitado={!vista.disponible}
    >
      <div className="grid gap-4">
        {!vista.disponible && <p className="text-ui text-muted-foreground">{t("restaurantes.resumen.config.noDisponible")}</p>}
        <FormField label={t("restaurantes.resumen.config.minutos")} error={errores.minutos}>
          <Input id="resumen-minutos" inputMode="numeric" value={minutos} onChange={(e) => setMinutos(e.target.value)} placeholder={t("restaurantes.resumen.config.rango", { min: vista.rangos.minutos.min, max: vista.rangos.minutos.max })} />
        </FormField>
        <FormField label={t("restaurantes.resumen.config.metaPedidos")} error={errores.metaPedidos}>
          <Input id="resumen-meta-pedidos" inputMode="numeric" value={metaPedidos} onChange={(e) => setMetaPedidos(e.target.value)} placeholder={t("restaurantes.resumen.config.rango", { min: vista.rangos.meta.min, max: vista.rangos.meta.max })} />
        </FormField>
        <FormField label={t("restaurantes.resumen.config.metaIngresos")} error={errores.metaIngresos}>
          <Input id="resumen-meta-ingresos" inputMode="numeric" value={metaIngresos} onChange={(e) => setMetaIngresos(e.target.value)} placeholder={t("restaurantes.resumen.config.rango", { min: vista.rangos.meta.min, max: vista.rangos.meta.max })} />
        </FormField>
        {error !== null && <p role="alert" className="text-ui text-destructive">{error}</p>}
      </div>
    </FormDialog>
  );
}
