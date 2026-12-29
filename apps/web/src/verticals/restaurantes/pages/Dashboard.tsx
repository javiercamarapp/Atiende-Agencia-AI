// Inicio de restaurantes (/restaurantes/:orgSlug): saludo, cuatro cifras del momento, pedidos en curso, ventas del periodo, canales,
// pendientes y agentes. Composición del Inicio de Likida.
//
// TODO número sale de un endpoint real: /admin/mapas/{resumen,en-vivo} para el momento y /admin/kpis/* para el periodo. Sin dato =
// «sin dato»; el delta solo existe con periodo comparable. Lo complementario (zona, voz, bandeja) es "best effort": si falla, su
// bloque lo dice y el resto no se afecta. El repartidor no tiene Inicio: el marco ya lo manda a /repartidor.
import { LogoServicio } from "../../../components/LogoServicio.tsx";
import { type KeyboardEvent as TeclaReact, type PointerEvent as PunteroReact, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { Bike, HandHelping, Landmark, Mic, PackageCheck, Timer } from "lucide-react";
import { ClipboardList, Clock, MapPin, Package, Settings2, Users } from "@atiende/ui/iconos";
import {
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
  Lista,
  notify,
  PageContainer,
  PageHeader,
  Pila,
  RadioSegmentado,
  Rejilla,
  StatusBadge,
  Tarjeta,
  useI18n,
  conPct,
} from "@atiende/ui";
import { restaurantesResumen } from "@atiende/ui/i18n/restaurantes/resumen";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { fetchDashboardData, formatInt, formatMoney, PERIOD_OPTIONS, periodoConDatos } from "../dashboard-client.ts";
import type { DashboardData, SalesTrendPoint, StatsPeriod } from "../dashboard-client.ts";
import { fetchProducts } from "../lib/catalog-client.ts";
import { fetchResumenConfig, guardarResumenConfig, horasAhorradas } from "../lib/resumen-config-client.ts";
import type { ResumenConfigVista } from "../lib/resumen-config-client.ts";
import { fetchBranchTimezone } from "../lib/config-client.ts";
import { fetchBandeja } from "../lib/conversaciones-client.ts";
import { fetchIniciosDePedidos, fetchTransferenciasPorVerificar } from "../lib/orders-client.ts";
import { useEsperaPanel } from "../lib/use-espera-panel.ts";
import { fetchVozKpi } from "../lib/voz-kpi-client.ts";
import type { VozKpi } from "../lib/voz-kpi-client.ts";
import { actividadMasReciente, comparacionEnganosa, cuandoEnZona, deltaDe, fechaLarga, saludoEnZona } from "../lib/resumen-formato.ts";
import { etiquetaFecha, hoyLocal } from "../cfo/filtros-url.ts";
import { textoCentavos, textoMinutos } from "../lib/en-vivo-presentacion.ts";
import { fetchEnVivo, fetchResumenMapas } from "../mapas-client.ts";
import { useLecturaViva } from "../components/envivo/useLecturaViva.ts";
import { PaseEnCurso, type IniciosDePedido } from "../components/pedidos/PaseEnCurso.tsx";
import type { EnVivo, Lectura } from "../mapas-client.ts";
import { primerNombreOCorreo } from "../../../lib/greeting.ts";
import { cargaPerezosa } from "../../../lib/carga-perezosa.tsx";
import { puedeEn } from "../lib/permisos.ts";
import { InicioOperativo } from "./InicioOperativo.tsx";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const RestaurantesFijadosCopiloto = cargaPerezosa(() => import("../components/FijadosCopiloto.tsx"), "RestaurantesFijadosCopiloto");
const PrimerosPasos = cargaPerezosa(() => import("../components/sucursales/PrimerosPasos.tsx"), "PrimerosPasos");

/** Datos complementarios (best effort): cada campo `null` = no disponible, el bloque se pinta sin metrica. */
interface Extras {
  readonly zona: string | null;
  readonly voz: VozKpi | null;
  /** Transferencias que nadie ha revisado (últimos 7 días). */
  readonly transferencias: number | null;
  readonly ultimaWhatsapp: string | null;
  readonly ultimaVoz: string | null;
}

const EXTRAS_VACIOS: Extras = {
  zona: null,
  voz: null,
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
  const [tz, voz, wa, vz, tr] = await Promise.allSettled([
    fetchBranchTimezone(fetch, apiBaseUrl, token, propertyId),
    usa.voz ? fetchVozKpi(fetch, apiBaseUrl, token, propertyId) : null,
    fetchBandeja(fetch, apiBaseUrl, token, propertyId, { canal: "whatsapp" }),
    usa.voz ? fetchBandeja(fetch, apiBaseUrl, token, propertyId, { canal: "voz" }) : null,
    usa.transferencias ? fetchTransferenciasPorVerificar(fetch, apiBaseUrl, token, propertyId) : null,
  ]);
  const bandeja = (
    r: PromiseSettledResult<Awaited<ReturnType<typeof fetchBandeja>> | null>,
  ) =>
    r.status === "fulfilled" && r.value && r.value.disponible !== false ? r.value : null;
  const bWa = bandeja(wa);
  const bVz = bandeja(vz);
  return {
    zona: tz.status === "fulfilled" ? tz.value.zonaHoraria : null,
    voz: voz.status === "fulfilled" ? voz.value : null,
    transferencias: tr.status === "fulfilled" && Array.isArray(tr.value?.orders) ? tr.value.orders.length : null,
    ultimaWhatsapp: bWa ? actividadMasReciente(bWa.items) : null,
    ultimaVoz: bVz ? actividadMasReciente(bVz.items) : null,
  };
}

const SONDEO_MS = 20_000;
const FILAS_EN_CURSO = 6;
/** En el teléfono las cuatro cifras son una sola tarjeta de dos por dos, sin cuatro marcos. */
const CIFRAS_JUNTAS = "max-[1180px]:order-4 max-[700px]:overflow-hidden max-[700px]:rounded-card max-[700px]:border max-[700px]:border-border max-[700px]:bg-card max-[700px]:shadow-card max-[700px]:!gap-0 max-[700px]:[&>.kpi]:!rounded-none max-[700px]:[&>.kpi]:!border-0 max-[700px]:[&>.kpi]:!shadow-none max-[700px]:[&>.kpi]:!px-3.5";

interface EnCurso {
  readonly vivo: EnVivo;
  readonly inicios: IniciosDePedido;
}

/** El repartidor no tiene Inicio (el marco ya lo manda a su panel): aquí se repite, y sin pedir ningún dato. */
export function RestaurantesDashboardPage(ctx: RestaurantesShellContext) {
  if (ctx.role === "repartidor") return <Navigate to={`/restaurantes/${ctx.orgSlug}/repartidor`} replace />;
  // El personal (encargado o cajero) opera pedidos y no ve ventas: su Inicio es otro tablero y no toca ninguna ruta de ventas.
  if (!puedeEn(ctx.role, "ventas.ver")) return <InicioOperativo {...ctx} />;
  return ctx.sucursalInactiva ? <PrimerosPasos {...ctx} /> : <Inicio {...ctx} />;
}

function Inicio({ apiBaseUrl, token, propertyId, orgSlug, staffFullName, staffEmail, nombreSucursal, capacidades, sucursales, espera: esperaDelMarco }: RestaurantesShellContext) {
  const { t } = useI18n(restaurantesResumen, restaurantesEnVivo);
  const variasSucursales = (sucursales?.length ?? 0) > 1;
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
  /** Columna de la gráfica que se está viendo: la cifra grande dice la suya. `null` = el total. */
  const [elegido, setElegido] = useState<number | null>(null);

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
        setElegido(null);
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
  // El mapa en vivo no dice si un pedido era programado (cuenta desde que entró a cocina, no desde que se capturó): se busca una vez por pedido nuevo.
  const inicios = useRef<Map<string, string | null>>(new Map());
  const { estado: enCurso } = useLecturaViva<EnCurso>(
    async (s): Promise<Lectura<EnCurso>> => {
      const l = await fetchEnVivo(fetch, apiBaseUrl, token, propertyId, s);
      if (l.estado !== "ok") return l;
      if (l.datos.pedidos.some((p) => !inicios.current.has(p.id))) {
        // Si no se pudo leer, el renglón sale con su texto y sin riel; se vuelve a intentar en la siguiente consulta.
        const leidos = await fetchIniciosDePedidos(fetch, apiBaseUrl, token, propertyId).catch(() => null);
        if (leidos) for (const p of l.datos.pedidos) inicios.current.set(p.id, leidos.get(p.id) ?? inicios.current.get(p.id) ?? null);
      }
      return { estado: "ok", datos: { vivo: l.datos, inicios: new Map(inicios.current) } };
    },
    `en-curso:${propertyId}`,
    SONDEO_MS,
  );
  const esperaPropia = useEsperaPanel(esperaDelMarco ? null : { apiBaseUrl, token, propertyId, conCola: false });
  const { conversaciones } = esperaDelMarco ?? esperaPropia;
  const porTomar = conversaciones.fase === "ok" ? conversaciones.datos.total : null;

  const base = `/restaurantes/${orgSlug}`;

  const nombre = primerNombreOCorreo(staffFullName, staffEmail);
  const encabezado = (
    <PageHeader
      titulo={`${saludoEnZona(new Date(), extras.zona)}, ${nombre}`}
      descripcion={[fechaLarga(extras.zona), nombreSucursal].filter(Boolean).join(" · ")}
      acciones={
        // En el teléfono «En vivo» ya está en la barra de abajo.
        <Button asChild className="max-[860px]:hidden">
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
  const tramo = elegido === null ? null : (trend[elegido] ?? null);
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
  const metaPedidos = resumenCfg?.config.metaPedidosIaPct ?? null;
  const minutos = resumenCfg?.config.minutosPorConversacion ?? null;
  const horas = horasAhorradas(channels.whatsappConversations.total, minutos);
  const delta = historico || comparacionEnganosa(capacidades?.whatsapp, sales.ultimaVenta, hoyLocal()) ? null : deltaDe(sales.revenueChangePct);
  const ultimaWa = extras.ultimaWhatsapp ? cuandoEnZona(extras.ultimaWhatsapp, extras.zona) : null;
  const ultimaVz = extras.ultimaVoz ? cuandoEnZona(extras.ultimaVoz, extras.zona) : null;
  // Primero el que más lleva: es el que puede ir tarde.
  const pedidos = enCurso.fase === "ok" ? [...enCurso.datos.vivo.pedidos].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)) : [];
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
    ...(porTomar
      ? [{ id: "toma", icono: HandHelping, titulo: t("restaurantes.resumen.tomaHumanaEsperan", { count: porTomar, n: formatInt(porTomar) }), sub: t(capacidades?.voz === false ? "restaurantes.resumen.atencion.tomaHumanaDetalleWa" : "restaurantes.resumen.atencion.tomaHumanaDetalle"), to: `${base}/conversaciones` }]
      : []),
    ...(extras.transferencias
      ? [{ id: "transferencias", icono: Landmark, titulo: t("restaurantes.resumen.atencion.transferencia", { count: extras.transferencias, n: formatInt(extras.transferencias) }), sub: t("restaurantes.resumen.atencion.transferenciaDetalle"), to: `${base}/pedidos?filtro=transferencia` }]
      : []),
    ...(r && r.pedidosConProblema > 0
      ? [{ id: "problema", icono: Package, titulo: t("restaurantes.resumen.atencion.problema", { count: r.pedidosConProblema, n: formatInt(r.pedidosConProblema) }), sub: t("restaurantes.resumen.atencion.problemaDetalle"), to: `${base}/en-vivo?filtro=problema` }]
      : []),
  ];
  /** «Nada pendiente» solo con todo leído: una lectura que falló no es «nada». Lo que la cuenta no tiene (no disponible) no cuenta. */
  const leyendoPendientes = conversaciones.fase === "cargando" || ahora.fase === "cargando" || extras === EXTRAS_VACIOS;
  const sabePendientes = conversaciones.fase !== "error" && ahora.fase !== "error" && (!conTransferencias || extras.transferencias !== null);

  return (
    <PageContainer>
      {encabezado}
      {/* En una columna (teléfono y tableta) las dos pilas se deshacen y el orden lo da lo que urge: pendientes, pedidos en curso, ventas y cifras. */}
      <Rejilla cols="g21">
        <Pila className="max-[1180px]:contents">
          <FilaKpi className={CIFRAS_JUNTAS}>
            <CifraKpi icono={ClipboardList} etiqueta={t("restaurantes.enVivo.cifra.pendientes")} valor={cifra(r?.pedidosPendientes)} sub={notaVivo ?? t("restaurantes.resumen.ahora.porSalir")} to={`${base}/pedidos`} />
            <CifraKpi
              icono={Bike}
              etiqueta={t("restaurantes.enVivo.cifra.enCamino")}
              valor={cifra(r?.pedidosEnCamino)}
              sub={notaVivo ?? (r ? t("restaurantes.resumen.ahora.repartidores", { count: r.repartidoresEnRuta.length, n: formatInt(r.repartidoresEnRuta.length) }) : undefined)}
              to={`${base}/en-vivo?filtro=en_camino`}
            />
            <CifraKpi icono={PackageCheck} etiqueta={t("restaurantes.enVivo.cifra.entregadas")} valor={cifra(r?.entregadosHoy)} sub={notaVivo ?? (r?.ventaEntregadaHoyCentavos !== undefined ? t("restaurantes.resumen.ahora.venta", { monto: textoCentavos(r.ventaEntregadaHoyCentavos) }) : undefined)} to={`${base}/historial`} />
            <CifraKpi
              icono={Timer}
              etiqueta={t("restaurantes.enVivo.cifra.tiempoEntrega")}
              valor={r ? textoMinutos(r.tiempoPromedioEntregaMin) : null}
              sub={notaVivo ?? (r && r.tiempoPromedioEntregaMuestra > 0 ? t("restaurantes.resumen.ahora.muestra", { count: r.tiempoPromedioEntregaMuestra, n: formatInt(r.tiempoPromedioEntregaMuestra) }) : t("restaurantes.resumen.ahora.sinEntregas"))}
            />
          </FilaKpi>

          <Tarjeta
            className="max-[1180px]:order-2"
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
              <>
                <PaseEnCurso pedidos={pedidos} inicios={enCurso.datos.inicios} max={FILAS_EN_CURSO} enlace={(id) => `${base}/en-vivo?pedido=${encodeURIComponent(id)}`} />
                {pedidos.length > FILAS_EN_CURSO ? (
                  <p className="m-0 border-t border-border p-2 text-center">
                    <Button asChild variant="ghost" size="sm">
                      <Link to={`${base}/en-vivo`}>{t("restaurantes.resumen.pase.verTodos", { n: formatInt(pedidos.length) })}</Link>
                    </Button>
                  </p>
                ) : null}
              </>
            )}
          </Tarjeta>

          <Tarjeta className="max-[1180px]:order-1" titulo={t("restaurantes.resumen.atencion.titulo")} accion={pendientes.length > 0 ? <StatusBadge tone="warning">{t("restaurantes.resumen.atencion.n", { count: pendientes.length, n: formatInt(pendientes.length) })}</StatusBadge> : null}>
            {pendientes.length > 0 ? (
              <Lista etiqueta={t("restaurantes.resumen.atencion.titulo")}>
                {pendientes.map((p) => (
                  <FilaLista key={p.id} to={p.to} icono={p.icono} titulo={p.titulo} sub={p.sub} />
                ))}
              </Lista>
            ) : (
              <p className="muted">{t(leyendoPendientes ? "restaurantes.resumen.cargandoCorto" : sabePendientes ? "restaurantes.resumen.atencion.nada" : "restaurantes.resumen.atencion.sinDato")}</p>
            )}
          </Tarjeta>

          <Tarjeta className="max-[1180px]:order-6" titulo={t("restaurantes.resumen.operacion")}>
            <Lista etiqueta={t("restaurantes.resumen.operacion")}>
              <FilaLista to={`${base}/productos`} icono={Package} titulo={t("restaurantes.resumen.productos")} fin={<b className="num">{productos === undefined ? "…" : productos === null ? "—" : formatInt(productos)}</b>} />
              <FilaLista to={`${base}/clientes`} icono={Users} titulo={t("restaurantes.resumen.clientes")} sub={customers.recurringCustomerPct === null ? undefined : t("restaurantes.resumen.recurrentes", { pct: customers.recurringCustomerPct.toFixed(0) })} fin={<b className="num">{formatInt(customers.totalCustomers)}</b>} />
            </Lista>
          </Tarjeta>
          <div className="max-[1180px]:order-7">
            <Suspense fallback={null}>
              <RestaurantesFijadosCopiloto apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} orgSlug={orgSlug} />
            </Suspense>
          </div>
        </Pila>

        <Pila className="max-[1180px]:contents">
          <Tarjeta variante="dark" className="max-[1180px]:order-3" titulo={t("restaurantes.resumen.ventasNetas")} accion={<InfoCalculo datos={infoVentas} />}>
            <div aria-busy={loading || undefined}>
              <b className="kpi-v cifra-g">
                <CifraTexto texto={formatMoney(tramo ? tramo.revenue : sales.revenue)} animar={tramo === null} />
              </b>
              <p className="muted text-sm" data-testid="ventas-de">
                {tramo ? (
                  t("restaurantes.resumen.tramoDe", { count: tramo.orders, etiqueta: tramo.label, n: formatInt(tramo.orders) })
                ) : (
                  <>
                    {delta ? (
                      <span className="delta">
                        {delta.pct > 0 ? "↑ " : delta.pct < 0 ? "↓ " : ""}
                        {conPct(Math.abs(delta.pct))}{" · "}
                      </span>
                    ) : null}
                    {sales.periodLabel}
                    {/* Las ventas suman todo lo que esta persona puede ver, no solo la sucursal de arriba. */}
                    {variasSucursales ? ` · ${t("restaurantes.resumen.deTodas")}` : null}
                  </>
                )}
              </p>
              {avisoVentas.length > 0 && (
                <p className="sm" data-testid="aviso-ultima-venta">
                  {avisoVentas.join(" ")}
                </p>
              )}
              <div className="mt-2">
                <RadioSegmentado name="resumen-periodo" label={t("restaurantes.resumen.periodo")} opciones={PERIOD_OPTIONS.map((o) => ({ id: o.id, rotulo: <span title={o.label}>{t(`restaurantes.resumen.periodoCorto.${o.id}`)}</span> }))} value={period} onChange={(p) => { eligio.current = true; setPeriodoVacio(null); setPeriod(p); }} className="mb-3 max-[480px]:[&_label]:px-2" />
              </div>
              {error !== null ? (
                <p role="alert" className="sm">
                  {t("restaurantes.resumen.errorKpis")}{" "}
                  <button type="button" className="underline" onClick={() => void cargar(period)}>
                    {t("restaurantes.resumen.reintentar")}
                  </button>
                </p>
              ) : trend.length > 0 ? (
                <ColumnasDeVentas trend={trend} clave={periodoVisto} elegido={elegido} onElegir={setElegido} />
              ) : (
                <p className="muted sm">{t("restaurantes.resumen.sinDatosPeriodo")}</p>
              )}
              <div className="mt-3 flex flex-wrap gap-6">
                <span className="dato">
                  <span className="muted">{t("restaurantes.resumen.ordenesSerie")}</span>
                  <b>{formatInt(sales.orders)}</b>
                </span>
                <span className="dato">
                  <span className="muted">{t("restaurantes.resumen.kpi.promedio")}</span>
                  <b>{formatMoney(sales.averageOrder)}</b>
                </span>
              </div>
            </div>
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
            {channels.totalOrders > 0 ? (
              // Su periodo es el de los canales, que puede no ser el de las ventas.
              <p className="mb-1" data-testid="agentes-tomaron">
                <b className="block">{t("restaurantes.resumen.agentes.tomaron", { count: channels.totalOrders, n: formatInt(pedidosIa), total: formatInt(channels.totalOrders) })}</b>
                <span className="muted sm">
                  {channels.aiAdoptionPct === null ? "" : `${conPct(channels.aiAdoptionPct.toFixed(0))} · `}
                  {t("restaurantes.resumen.agentes.detalle", { monto: formatMoney(channels.voice.revenue + channels.whatsapp.revenue), periodo: channels.periodo.etiqueta })}
                  {variasSucursales ? ` · ${t("restaurantes.resumen.deTodas")}` : null}
                  {metaPedidos === null ? "" : t("restaurantes.resumen.kpi.tuMeta", { meta: metaPedidos })}
                </span>
              </p>
            ) : (
              <p className="muted">{t("restaurantes.resumen.sinCanales")}</p>
            )}
            {otros > 0 || importados > 0 ? (
              <p className="muted sm mb-1">
                {[
                  otros > 0 ? t("restaurantes.resumen.agentes.otros", { count: otros, n: formatInt(otros) }) : null,
                  importados > 0 ? t("restaurantes.resumen.agentes.importados", { count: importados, n: formatInt(importados) }) : null,
                ].filter(Boolean).join(" · ")}
              </p>
            ) : null}
            <Lista etiqueta={t("restaurantes.resumen.tusAgentes")}>
              <FilaLista
                to={`${base}/agente-whatsapp`}
                logo={<LogoServicio nombre="WhatsApp" />}
                titulo={t("restaurantes.resumen.agenteWhatsapp")}
                sub={ultimaWa ? t("restaurantes.resumen.ultimaConversacion", { cuando: ultimaWa }) : t("restaurantes.resumen.sinConversaciones")}
                fin={<VentaDeAgente pedidos={channels.whatsapp.orders} venta={channels.whatsapp.revenue} />}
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
                fin={<VentaDeAgente pedidos={channels.voice.orders} venta={channels.voice.revenue} />}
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

/** Las columnas de ventas: pasar, tocar o moverse con las flechas elige una; al salir vuelve el total. */
function ColumnasDeVentas({ trend, clave, elegido, onElegir }: { readonly trend: readonly SalesTrendPoint[]; readonly clave: string; readonly elegido: number | null; readonly onElegir: (i: number | null) => void }) {
  const { t } = useI18n(restaurantesResumen);
  const textos = trend.map((p) => t("restaurantes.resumen.globoVentas", { count: p.orders, etiqueta: p.label, monto: formatMoney(p.revenue), n: formatInt(p.orders) }));
  const ultimo = trend.length - 1;
  const alMover = (e: PunteroReact<HTMLDivElement>) => {
    const m = e.currentTarget.getBoundingClientRect();
    if (m.width > 0) onElegir(Math.max(0, Math.min(ultimo, Math.floor(((e.clientX - m.left) / m.width) * trend.length))));
  };
  const alTeclear = (e: TeclaReact) => {
    const i = elegido ?? ultimo;
    const destino = e.key === "ArrowLeft" || e.key === "ArrowDown" ? i - 1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? i + 1 : e.key === "Home" ? 0 : e.key === "End" ? ultimo : null;
    if (e.key === "Escape") onElegir(null);
    else if (destino !== null) {
      e.preventDefault();
      onElegir(Math.max(0, Math.min(ultimo, destino)));
    }
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={t("restaurantes.resumen.ventasSerie")}
      aria-valuemin={1}
      aria-valuemax={trend.length}
      aria-valuenow={(elegido ?? ultimo) + 1}
      aria-valuetext={textos[elegido ?? ultimo]}
      className="cursor-pointer touch-pan-y rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
      data-testid="columnas-ventas"
      onPointerMove={alMover}
      onPointerDown={alMover}
      // Con el dedo la columna se queda elegida hasta tocar en otra parte.
      onPointerLeave={(e) => e.pointerType === "mouse" && onElegir(null)}
      onBlur={() => onElegir(null)}
      onKeyDown={alTeclear}
    >
      <Barras key={`${clave}-${trend.length}`} valores={trend.map((p) => p.revenue)} etiquetas={trend.map((p) => p.label)} hi={elegido ?? ultimo} formato={formatMoney} textos={textos} />
    </div>
  );
}

/** Lo que trajo un agente: pedidos y, debajo, su venta. */
function VentaDeAgente({ pedidos, venta }: { readonly pedidos: number; readonly venta: number }) {
  const { t } = useI18n(restaurantesResumen);
  return (
    <span className="whitespace-nowrap text-right">
      <b className="sm block">{t("restaurantes.resumen.nOrdenes", { count: pedidos, n: formatInt(pedidos) })}</b>
      <span className="muted sm">{formatMoney(venta)}</span>
    </span>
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
      anchoClase="max-w-lg"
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
