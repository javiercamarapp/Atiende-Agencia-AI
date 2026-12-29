// CFO-07 · pestaña Ventas: tendencia con comparativa, canales, heatmap hora × día, cascada bruta → neta sin IVA, forma de pago, propinas y
// cancelaciones. Cada pieza lleva su drill-down a la lista de pedidos (sin PII) y su tabla «Ver datos». Cifras `null` = «—», nunca 0.
import { Globe } from "lucide-react";
import { Phone } from "@atiende/ui/iconos";
import { LogoServicio } from "../../../components/LogoServicio.tsx";
import type { CascadaVentas, CompararCfo, FiltroPedidosDetalle, VentasColumna, VentasVista } from "@atiende/domain-restaurantes/cfo";
import {
  BarrasAgrupadas,
  Callout,
  Cascada,
  ChartCard,
  DataTable,
  Linea,
  PageContainer,
  Plegado,
  Rejilla,
  TablaDatosGrafica,
  Tarjeta,
  traductorActivo,
  useT,
  horaReloj,
} from "@atiende/ui";
import { MapaDiaHora } from "@atiende/ui/plan/MapaDiaHora";
import { restaurantesCfo } from "@atiende/ui/i18n/restaurantes/cfo";
import { restaurantesCfoVentas } from "@atiende/ui/i18n/restaurantes/cfoVentas";
import type { Clave, PasoCascada } from "@atiende/ui";
import { fetchVentas } from "./cfo-client.ts";
import { esLaAbierta, type CfoPaginaProps } from "./contexto.ts";
import { granularidadAuto } from "./filtros-url.ts";
import { ETIQUETA_CONFIANZA, SIN_DATO, entero, etiquetaCanal, etiquetaFormaPago, etiquetaSource, nombreTitular, pesos, pesosExactos, porcentaje, textoCifra } from "./formato.ts";
import { AvisosCfo, CargaCfoVista, ChipDeCifra } from "./piezas.tsx";
import { BotonPedidos, RenglonesCfo, DIAS_CORTOS, diaCorto, mesCorto } from "./piezas-b.tsx";
import { useCargaCfo } from "./use-carga-cfo.ts";

const tr = traductorActivo(restaurantesCfoVentas);

export function pasosCascada(c: CascadaVentas): PasoCascada[] {
  return [
    { etiqueta: tr("restaurantes.cfoVentas.bruta"), valor: c.brutaCentavos.valor, tipo: "total" },
    { etiqueta: tr("restaurantes.cfoVentas.descPromo"), valor: c.descuentoPromocionCentavos.valor, tipo: "resta" },
    { etiqueta: tr("restaurantes.cfoVentas.compensaciones"), valor: c.compensacionesCentavos.valor, tipo: "resta" },
    { etiqueta: tr("restaurantes.cfoVentas.netaConIva"), valor: c.netaCentavos.valor, tipo: "total" },
    { etiqueta: tr("restaurantes.cfoVentas.ivaEstimado"), valor: c.ivaEstimadoCentavos.valor, tipo: "resta" },
    { etiqueta: tr("restaurantes.cfoVentas.netaSinIva"), valor: c.netaSinIvaCentavos.valor, tipo: "total" },
  ];
}

/** `de`: el filtro de la lista de pedidos abierta al lado. */
interface PiezaVentas {
  readonly d: VentasVista;
  readonly abrir: (f: FiltroPedidosDetalle) => void;
  readonly de?: FiltroPedidosDetalle | null | undefined;
}

const CONTRA = { periodo_anterior: "restaurantes.cfoVentas.contra.periodo_anterior", anio_anterior: "restaurantes.cfoVentas.contra.anio_anterior", mismo_dia_semana_4: "restaurantes.cfoVentas.contra.mismo_dia_semana_4" } as const satisfies Record<CompararCfo, Clave>;

/** Diferencia de lo que se ve escrito (pesos enteros): restar los centavos daría un peso distinto al de las dos cifras en pantalla. */
const restar = (a: number, b: number): number => (Math.round(a / 100) - Math.round(b / 100)) * 100;
/** «+$1,200», «−$1,200»: con su signo, o «$0». */
const conSigno = (c: number): string => (c === 0 ? pesos(0) : `${c > 0 ? "+" : "−"}${pesos(Math.abs(c))}`);

function Tendencia({ d, abrir, comparar }: { readonly d: VentasVista; readonly abrir: (f: FiltroPedidosDetalle) => void; readonly comparar: CompararCfo }) {
  const t = useT(restaurantesCfoVentas);
  const serie = d.ventas.total.serie;
  const comparativa = d.serieComparativo && d.serieComparativo.length > 1 ? d.serieComparativo.map((p) => p.netaCentavos) : undefined;
  const rotulo = (p: (typeof serie)[number]): string => (/^\d{4}-\d{2}$/.test(p.clave) ? mesCorto(p.clave) : diaCorto(p.desde));
  const mayor = serie.reduce((m, p, i) => (p.netaCentavos > (serie[m]?.netaCentavos ?? 0) ? i : m), 0);
  const suma = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
  const textos = serie.map((p) => `${rotulo(p)}: ${pesos(p.netaCentavos)}`);
  const dif = comparativa ? restar(suma(serie.map((p) => p.netaCentavos)), suma(comparativa)) : null;
  const detalle = serie.map((p, i) => {
    const antes = comparativa?.[i];
    return {
      titulo: rotulo(p),
      filas: [
        { etiqueta: t("restaurantes.cfoVentas.actual"), texto: pesos(p.netaCentavos), tono: "acento" as const },
        ...(antes === undefined ? [] : [{ etiqueta: t("restaurantes.cfoVentas.comparado"), texto: pesos(antes), tono: "medio" as const }, { etiqueta: t("restaurantes.cfoVentas.diferencia"), texto: conSigno(restar(p.netaCentavos, antes)) }]),
      ],
    };
  });
  return (
    <ChartCard titulo={t("restaurantes.cfoVentas.tendencia")} subtitulo={t(comparativa ? "restaurantes.cfoVentas.conComparativa" : "restaurantes.cfoVentas.sinComparativa")} tamano="L" accion={<BotonPedidos etiqueta={t("restaurantes.cfoVentas.verPedidos")} ariaLabel={t("restaurantes.cfoVentas.verPedidosPeriodo")} onClick={() => abrir({ es_venta: true })} />}>
      {serie.length === 0 || serie.every((p) => p.netaCentavos === 0) ? (
        <p role="status" data-testid="grafica-sin-datos" className="py-6 text-center text-xs text-faint">{t("restaurantes.cfoVentas.sinVentas")}</p>
      ) : serie.length === 1 ? (
        <div data-testid="area-chart">
          <p className="kpi-v">{pesos(serie[0]!.netaCentavos)}</p>
          <p className="kpi-s">{rotulo(serie[0]!)}</p>
        </div>
      ) : (
        <div data-testid="area-chart">
          {dif !== null && (
            <p className="mb-2 text-[15px] font-semibold leading-snug tracking-[-.3px] text-foreground" data-testid="ventas-diferencia">
              {t(dif > 0 ? "restaurantes.cfoVentas.masQue" : dif < 0 ? "restaurantes.cfoVentas.menosQue" : "restaurantes.cfoVentas.igualQue", { monto: pesos(Math.abs(dif)), contra: t(CONTRA[comparar]) })}
            </p>
          )}
          <Linea detalle={detalle} valores={serie.map((p) => p.netaCentavos)} etiquetas={serie.map(rotulo)} textos={textos} {...(comparativa ? { comparativa } : {})} rotulos={[{ indice: mayor, texto: textos[mayor]! }]} alto={200} aria={`${t("restaurantes.cfoVentas.tendencia")}. ${textos.join("; ")}.`} />
          {comparativa ? (
            <p className="leyenda">
              <span><i className="bg-primary" />{t("restaurantes.cfoVentas.actual")}: <b className="font-semibold tabular-nums text-foreground">{pesos(suma(serie.map((p) => p.netaCentavos)))}</b></span>
              <span><i className="bg-primary/50" />{t("restaurantes.cfoVentas.comparado")}: <b className="font-semibold tabular-nums text-foreground">{pesos(suma(comparativa))}</b></span>
            </p>
          ) : null}
        </div>
      )}
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoVentas.porPeriodo")}
        encabezados={[t("restaurantes.cfoVentas.col.periodo"), t("restaurantes.cfoVentas.col.pedidos"), t("restaurantes.cfoVentas.bruta"), t("restaurantes.cfoVentas.col.neta"), t("restaurantes.cfoVentas.col.ticket")]}
        filas={serie.map((p) => [rotulo(p), entero(p.pedidos), pesosExactos(p.brutaCentavos), pesosExactos(p.netaCentavos), pesosExactos(p.ticketCentavos)])}
      />
    </ChartCard>
  );
}

function Canales({ d, abrir, de }: PiezaVentas) {
  const t = useT(restaurantesCfoVentas);
  const nombre = (c: (typeof d.porCanal)[number]) => `${etiquetaCanal(c.canal)} · ${etiquetaSource(c.source)}`;
  return (
    <ChartCard titulo={t("restaurantes.cfoVentas.canalOrigen")} subtitulo={t("restaurantes.cfoVentas.canalOrigenSub")} tamano="M">
      <RenglonesCfo
        barra
        aria={t("restaurantes.cfoVentas.canalOrigen")}
        sinDatos={t("restaurantes.cfoVentas.sinVentasCanal")}
        filas={d.porCanal.map((c) => ({ c, filtro: { es_venta: true, canal: c.canal, source: c.source === "importado" ? "whatsapp" : c.source } as const })).map(({ c, filtro }) => ({
          id: `${c.canal}-${c.source}`,
          etiqueta: nombre(c),
          icono: c.source === "whatsapp" ? <LogoServicio nombre="WhatsApp" /> : <span className="placa" aria-hidden="true">{c.source === "voice" ? <Phone /> : <Globe />}</span>,
          sub: t("restaurantes.cfoVentas.parteDeVentas", { pct: porcentaje(c.mixVentasPct) }),
          valor: c.netaCentavos,
          texto: pesos(c.netaCentavos),
          ariaLabel: t("restaurantes.cfoVentas.verPedidosDe", { etiqueta: nombre(c) }),
          onClick: () => abrir(filtro),
          abierto: esLaAbierta(de, filtro),
        }))}
      />
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoVentas.canalOrigen")}
        encabezados={[t("restaurantes.cfoVentas.col.canalOrigen"), t("restaurantes.cfoVentas.col.pedidos"), t("restaurantes.cfoVentas.col.neta"), t("restaurantes.cfoVentas.col.pctPedidos"), t("restaurantes.cfoVentas.col.pctVentas")]}
        filas={d.porCanal.map((c) => [nombre(c), entero(c.pedidos), pesosExactos(c.netaCentavos), porcentaje(c.mixPedidosPct), porcentaje(c.mixVentasPct)])}
      />
    </ChartCard>
  );
}

const CLAVE_DIA = ["restaurantes.cfo.dia.1", "restaurantes.cfo.dia.2", "restaurantes.cfo.dia.3", "restaurantes.cfo.dia.4", "restaurantes.cfo.dia.5", "restaurantes.cfo.dia.6", "restaurantes.cfo.dia.7"] as const satisfies readonly Clave[];

function MapaCalor({ d, abrir, de }: PiezaVentas) {
  const t = useT(restaurantesCfo, restaurantesCfoVentas);
  const elegida = de?.dow_negocio !== undefined && de.hora_local !== undefined ? { dia: de.dow_negocio - 1, hora: de.hora_local } : null;
  const pico = d.heatmap.reduce<(typeof d.heatmap)[number] | null>((m, c) => (m === null || c.netaCentavos > m.netaCentavos ? c : m), null);
  return (
    <ChartCard
      titulo={t("restaurantes.cfoVentas.diaHora")}
      subtitulo={[pico ? t("restaurantes.cfoVentas.pico", { dia: t(CLAVE_DIA[pico.dow - 1]!), hora: horaReloj(pico.hora), monto: pesos(pico.netaCentavos) }) : "", t("restaurantes.cfoVentas.diaHoraSub")].filter(Boolean).join(" ")}
      tamano="M"
      accion={pico ? <BotonPedidos etiqueta={t("restaurantes.cfoVentas.verHoraPico")} ariaLabel={t("restaurantes.cfoVentas.verHoraPicoAria", { dia: String(DIAS_CORTOS[pico.dow - 1]), hora: horaReloj(pico.hora) })} onClick={() => abrir({ es_venta: true, dow_negocio: pico.dow, hora_local: pico.hora })} /> : undefined}
    >
      <MapaDiaHora
        celdas={d.heatmap.map((c) => ({ dia: c.dow - 1, hora: c.hora, valor: c.netaCentavos }))}
        formato={pesos}
        metrica={t("restaurantes.cfoVentas.metricaVentas")}
        sinDatos={t("restaurantes.cfoVentas.sinVentasHora")}
        elegida={elegida}
        alElegir={(c) => abrir({ es_venta: true, dow_negocio: c.dia + 1, hora_local: c.hora })}
      />
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoVentas.diaHora")}
        encabezados={[t("restaurantes.cfoVentas.col.dia"), t("restaurantes.cfoVentas.col.hora"), t("restaurantes.cfoVentas.col.pedidos"), t("restaurantes.cfoVentas.col.neta")]}
        filas={[...d.heatmap].sort((a, b) => a.dow - b.dow || a.hora - b.hora).map((c) => [DIAS_CORTOS[c.dow - 1] ?? String(c.dow), horaReloj(c.hora), entero(c.pedidos), pesosExactos(c.netaCentavos)])}
      />
    </ChartCard>
  );
}

function CascadaCard({ d, abrir }: { readonly d: VentasVista; readonly abrir: (f: FiltroPedidosDetalle) => void }) {
  const t = useT(restaurantesCfoVentas);
  const c = d.ventas.total.cascada;
  const pasos = pasosCascada(c);
  const noMedidas = ([[t("restaurantes.cfoVentas.descuentos"), c.descuentoPromocionCentavos], [t("restaurantes.cfoVentas.compensaciones"), c.compensacionesCentavos], [t("restaurantes.cfoVentas.ivaEstimado"), c.ivaEstimadoCentavos], [t("restaurantes.cfoVentas.ventasSinIva"), c.netaSinIvaCentavos]] as const).filter(([, x]) => x.confianza !== "medido");
  return (
    <Tarjeta variante="flush" etiqueta={t("restaurantes.cfoVentas.cascadaTitulo")}>
    <Plegado titulo={t("restaurantes.cfoVentas.cascadaTitulo")} abierto={c.descuadreCentavos !== 0}>
      <div className="-mt-1 mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{t("restaurantes.cfoVentas.cascadaSub")}</p>
        <div className="flex flex-wrap">
          <BotonPedidos etiqueta={t("restaurantes.cfoVentas.conDescuento")} ariaLabel={t("restaurantes.cfoVentas.conDescuentoAria")} onClick={() => abrir({ con_descuento: true })} />
          <BotonPedidos etiqueta={t("restaurantes.cfoVentas.compensaciones")} ariaLabel={t("restaurantes.cfoVentas.compensacionesAria")} onClick={() => abrir({ es_compensacion: true })} />
        </div>
      </div>
      {c.descuadreCentavos !== 0 && (
        <Callout tone="danger" titulo={t("restaurantes.cfoVentas.noCuadra")} className="mb-2" data-testid="cascada-descuadre">
          {t("restaurantes.cfoVentas.noCuadraMensaje", { monto: pesosExactos(c.descuadreCentavos) })}
        </Callout>
      )}
      <Cascada pasos={pasos} formato={pesos} sinDatos={t("restaurantes.cfoVentas.sinVentas")} />
      {noMedidas.length > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {t("restaurantes.cfoVentas.confianzaDerivadas")}
          {noMedidas.map(([nombre, x]) => (
            <span key={nombre} className="inline-flex items-center gap-1" data-testid="cascada-confianza">
              {nombre}:
              <ChipDeCifra cifra={x} />
            </span>
          ))}
        </p>
      )}
      {pasos.some((p) => p.valor !== null) && (
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoVentas.cascada")}
        encabezados={[t("restaurantes.cfoVentas.col.concepto"), t("restaurantes.cfoVentas.col.monto"), t("restaurantes.cfoVentas.col.confianza")]}
        filas={[
          [t("restaurantes.cfoVentas.bruta"), pesosExactos(c.brutaCentavos.valor), ETIQUETA_CONFIANZA[c.brutaCentavos.confianza]],
          [t("restaurantes.cfoVentas.descPromo"), pesosExactos(c.descuentoPromocionCentavos.valor), ETIQUETA_CONFIANZA[c.descuentoPromocionCentavos.confianza]],
          [t("restaurantes.cfoVentas.compensaciones"), pesosExactos(c.compensacionesCentavos.valor), ETIQUETA_CONFIANZA[c.compensacionesCentavos.confianza]],
          [t("restaurantes.cfoVentas.netaConIva"), pesosExactos(c.netaCentavos.valor), ETIQUETA_CONFIANZA[c.netaCentavos.confianza]],
          [t("restaurantes.cfoVentas.ivaEstimado"), pesosExactos(c.ivaEstimadoCentavos.valor), ETIQUETA_CONFIANZA[c.ivaEstimadoCentavos.confianza]],
          [t("restaurantes.cfoVentas.netaSinIva"), pesosExactos(c.netaSinIvaCentavos.valor), ETIQUETA_CONFIANZA[c.netaSinIvaCentavos.confianza]],
        ]}
      />
      )}
    </Plegado>
    </Tarjeta>
  );
}

function FormaPago({ d, abrir, de }: PiezaVentas) {
  const t = useT(restaurantesCfoVentas);
  const filas = d.formaPago;
  return (
    <ChartCard titulo={t("restaurantes.cfoVentas.formaPago")} subtitulo={t("restaurantes.cfoVentas.formaPagoSub")} tamano="M">
      <RenglonesCfo
        barra
        aria={t("restaurantes.cfoVentas.formaPago")}
        sinDatos={t("restaurantes.cfoVentas.sinVentas")}
        filas={filas.map((f) => ({
          id: f.formaPago,
          etiqueta: etiquetaFormaPago(f.formaPago),
          sub: t("restaurantes.cfoVentas.nPedidos", { n: entero(f.pedidos) }),
          valor: f.netaCentavos,
          texto: pesos(f.netaCentavos),
          ...(f.formaPago === "sin_dato" ? {} : { ariaLabel: t("restaurantes.cfoVentas.pagadosCon", { forma: etiquetaFormaPago(f.formaPago).toLowerCase() }), onClick: () => abrir({ es_venta: true, payment_method: f.formaPago }), abierto: esLaAbierta(de, { es_venta: true, payment_method: f.formaPago }) }),
        }))}
      />
      <TablaDatosGrafica titulo={t("restaurantes.cfoVentas.formaPago")} encabezados={[t("restaurantes.cfoVentas.formaPago"), t("restaurantes.cfoVentas.col.pedidos"), t("restaurantes.cfoVentas.col.neta")]} filas={filas.map((f) => [etiquetaFormaPago(f.formaPago), entero(f.pedidos), pesosExactos(f.netaCentavos)])} />
    </ChartCard>
  );
}

function PropinasYCancelaciones({ d, abrir, de }: PiezaVentas) {
  const t = useT(restaurantesCfoVentas);
  const p = d.propinas;
  const c = d.cancelaciones;
  return (
    <ChartCard titulo={t("restaurantes.cfoVentas.noCobrado")} subtitulo={t("restaurantes.cfoVentas.noCobradoSub")} tamano="M">
      <div data-testid="ventas-estadisticas">
        <RenglonesCfo
          aria={t("restaurantes.cfoVentas.noCobrado")}
          filas={[
            { id: "cancelados", etiqueta: t("restaurantes.cfoVentas.cancelados"), sub: c.cancelacionPct.valor === null && c.cancelados === 0 ? t("restaurantes.cfoVentas.sinCancelaciones") : t("restaurantes.cfoVentas.canceladosNota", { monto: pesosExactos(c.canceladosCentavos), pct: textoCifra(c.cancelacionPct, "pct") }), valor: c.cancelados, texto: entero(c.cancelados), ariaLabel: t("restaurantes.cfoVentas.verCancelados"), onClick: () => abrir({ status: "cancelado" }), abierto: esLaAbierta(de, { status: "cancelado" }) },
            { id: "no-recogidos", etiqueta: t("restaurantes.cfoVentas.noRecogidos"), sub: pesosExactos(c.noRecogidosCentavos), valor: c.noRecogidos, texto: entero(c.noRecogidos), ariaLabel: t("restaurantes.cfoVentas.verNoRecogidos"), onClick: () => abrir({ status: "no_recogido" }), abierto: esLaAbierta(de, { status: "no_recogido" }) },
            { id: "propinas", etiqueta: t("restaurantes.cfoVentas.propinas"), sub: t(p.tarjetaCentavos.valor === null ? "restaurantes.cfoVentas.sinPropinas" : "restaurantes.cfoVentas.notaPropina"), valor: p.tarjetaCentavos.valor, texto: pesos(p.tarjetaCentavos.valor) },
          ]}
        />
      </div>
    </ChartCard>
  );
}

function PorSucursal({ d }: { readonly d: VentasVista }) {
  const t = useT(restaurantesCfo, restaurantesCfoVentas);
  const cols = d.ventas.porSucursal;
  type Fila = { readonly id: string; readonly etiqueta: string; readonly valor: (c: VentasColumna) => string };
  const filas: Fila[] = [
    { id: "pedidos", etiqueta: t("restaurantes.cfoVentas.col.pedidos"), valor: (c) => entero(c.sumas.pedidos) },
    { id: "bruta", etiqueta: t("restaurantes.cfoVentas.bruta"), valor: (c) => pesos(c.cascada.brutaCentavos.valor) },
    { id: "desc", etiqueta: t("restaurantes.cfoVentas.descPromo"), valor: (c) => pesos(c.cascada.descuentoPromocionCentavos.valor) },
    { id: "comp", etiqueta: t("restaurantes.cfoVentas.compensaciones"), valor: (c) => pesos(c.cascada.compensacionesCentavos.valor) },
    { id: "neta", etiqueta: t("restaurantes.cfoVentas.netaConIva"), valor: (c) => pesos(c.cascada.netaCentavos.valor) },
    { id: "iva", etiqueta: t("restaurantes.cfoVentas.ivaEstimado"), valor: (c) => pesos(c.cascada.ivaEstimadoCentavos.valor) },
    { id: "sin_iva", etiqueta: t("restaurantes.cfoVentas.netaSinIva"), valor: (c) => pesos(c.cascada.netaSinIvaCentavos.valor) },
    { id: "canc", etiqueta: t("restaurantes.cfoVentas.cancelacion"), valor: (c) => textoCifra(c.cancelacionPct, "pct") },
    { id: "cortesias", etiqueta: t("restaurantes.cfoVentas.cortesias"), valor: (c) => pesos(c.cortesias.valor) },
  ];
  return (
    <>
      <ChartCard titulo={t("restaurantes.cfoVentas.porSucursal")} subtitulo={t("restaurantes.cfoVentas.porSucursalSub")} tamano="M">
        <BarrasAgrupadas
          series={[
            { id: "neta", etiqueta: t("restaurantes.cfoVentas.col.neta") },
            { id: "bruta", etiqueta: t("restaurantes.cfoVentas.bruta") },
          ]}
          grupos={cols.map((s) => ({ etiqueta: s.nombre, valores: { neta: s.cascada.netaCentavos.valor, bruta: s.cascada.brutaCentavos.valor } }))}
          formato={pesos}
          sinDatos={t("restaurantes.cfoVentas.sinVentasSucursal")}
        />
      </ChartCard>
      <ChartCard titulo={t("restaurantes.cfoVentas.cascadaSucursal")} tamano="S">
        <DataTable<Fila>
          etiqueta={t("restaurantes.cfoVentas.cascadaSucursalTabla")}
          filas={filas}
          obtenerId={(f) => f.id}
          paginacion={false}
          vista="tabla"
          columnas={[
            { id: "concepto", encabezado: t("restaurantes.cfoVentas.col.concepto"), principal: true, celda: (f) => f.etiqueta },
            ...cols.map((s) => ({ id: s.propertyId, encabezado: s.nombre, alinear: "right" as const, className: "tabular-nums", celda: (f: Fila) => f.valor(s) })),
            { id: "total", encabezado: t("restaurantes.cfo.filtros.total"), alinear: "right" as const, className: "tabular-nums font-medium", celda: (f: Fila) => f.valor(d.ventas.total) },
          ]}
        />
        <p className="mt-2 text-xs text-muted-foreground">{t("restaurantes.cfoVentas.sinDatoNoCero", { sinDato: SIN_DATO })}</p>
      </ChartCard>
    </>
  );
}

export function CfoVentas(props: CfoPaginaProps) {
  const { api, filtros, abrirPedidos } = props;
  const t = useT(restaurantesCfoVentas);
  const clave = `${filtros.desde}|${filtros.hasta}|${filtros.sucursales?.join(",") ?? ""}|${filtros.comparar}`;
  const { carga, recargando, recargar } = useCargaCfo(() => fetchVentas(api, filtros, granularidadAuto(filtros)), [clave, api.propertyId, api.token]);
  return (
    <PageContainer padding="none" aria-busy={recargando} data-testid="cfo-ventas">
      <CargaCfoVista carga={carga} onReintentar={recargar} etiqueta={t("restaurantes.cfoVentas.cargando")}>
        {(d) => (
          <>
            <AvisosCfo vista={d} />
            {/* Si el titular es la misma suma que ya está en la gráfica, no se dice dos veces. */}
            {d.titular.cifra.valor !== d.ventas.total.serie.reduce((a, p) => a + p.netaCentavos, 0) && <p className="text-xs text-muted-foreground" data-testid="ventas-titular">
              {nombreTitular(d.titular)}: <strong className="font-semibold text-foreground tabular-nums">{pesos(d.titular.cifra.valor)}</strong> <ChipDeCifra cifra={d.titular.cifra} mostrarMedido={d.titular.origen === "softrestaurant"} />
            </p>}
            <Tendencia d={d} abrir={abrirPedidos} comparar={filtros.comparar} />
            {props.filtros.vista === "sucursal" && <PorSucursal d={d} />}
            <Rejilla cols="g3">
              <Canales d={d} abrir={abrirPedidos} de={props.pedidosDe} />
              <FormaPago d={d} abrir={abrirPedidos} de={props.pedidosDe} />
              <PropinasYCancelaciones d={d} abrir={abrirPedidos} de={props.pedidosDe} />
            </Rejilla>
            <MapaCalor d={d} abrir={abrirPedidos} de={props.pedidosDe} />
            <CascadaCard d={d} abrir={abrirPedidos} />
            {props.filtros.vista === "sucursal" && <p className="text-xs text-muted-foreground">{t("restaurantes.cfoVentas.sumanTodas")}</p>}
          </>
        )}
      </CargaCfoVista>
    </PageContainer>
  );
}
