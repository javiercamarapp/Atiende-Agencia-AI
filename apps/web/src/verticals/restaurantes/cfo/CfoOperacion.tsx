// CFO-08 · pestaña Operación y agente: tiempos de entrega por sucursal y hora (p90 del conjunto, no suma), repartidores, embudo del agente (WhatsApp y voz),
// escalaciones por hora y costo del agente (IA de texto «No asignado», voz, telefonía y Meta «no medido»). Cifras `null` = «—».
import type { CostoAgenteApi, EmbudoAgenteApi, EntregasSucursalApi, OperacionVista } from "@atiende/domain-restaurantes/cfo";
import type { FilaRepartidor } from "@atiende/domain-restaurantes/cfo";
import { ChartCard, CifraTexto, DataTable, EstadoVacio, FilasEje, Heatmap, PageContainer, Plegado, Rejilla, TablaDatosGrafica, Tarjeta, useEntradaUnica, useT, horaReloj } from "@atiende/ui";
import { restaurantesCfoOperacion } from "@atiende/ui/i18n/restaurantes/cfoOperacion";
import { BarraPartes, partesCuadran, type ParteBarra } from "@atiende/ui/plan/BarraPartes";
import { horasDeNegocio } from "@atiende/ui/plan/MapaDiaHora";
import type { CeldaHeatmapUi } from "@atiende/ui";
import { fetchOperacion } from "./cfo-client.ts";
import type { CfoPaginaProps } from "./contexto.ts";
import { SIN_DATO, entero, minutos, pesosExactos, porcentaje, textoCifra } from "./formato.ts";
import { AvisosCfo, CargaCfoVista, ChipDeCifra } from "./piezas.tsx";
import { BarrasCfo, BotonPedidos, RenglonesCfo, claveCarga } from "./piezas-b.tsx";
import { useCargaCfo } from "./use-carga-cfo.ts";

/** Techo del eje, al siguiente múltiplo de 20 min. */
const techoEje = (min: number): number => Math.max(20, Math.ceil(min / 20) * 20);

function Entregas({ d, abrir }: { readonly d: OperacionVista; readonly abrir: CfoPaginaProps["abrirPedidos"] }) {
  const t = useT(restaurantesCfoOperacion);
  // Sin entregas no hay tramo, aunque el servicio mande una mediana.
  const medible = (f: EntregasSucursalApi) => f.entregados > 0 && f.p50Min.valor !== null && f.p90Min.valor !== null;
  const nombre = (f: EntregasSucursalApi) => (f.conjunto ? t("restaurantes.cfoOperacion.conjunto") : (f.nombre ?? SIN_DATO));
  const peor = d.entregas.filter((f) => !f.conjunto && medible(f) && f.tardePct.valor !== null).reduce<EntregasSucursalApi | null>((m, f) => (m === null || f.tardePct.valor! > m.tardePct.valor! ? f : m), null);
  const max = techoEje(Math.max(0, ...d.entregas.filter(medible).map((f) => f.p90Min.valor!)));
  return (
    <ChartCard titulo={t("restaurantes.cfoOperacion.entregas")} subtitulo={t("restaurantes.cfoOperacion.tramoSub")} tamano="M" accion={<BotonPedidos etiqueta={t("restaurantes.cfoOperacion.verTardias")} onClick={() => abrir({ entrega_tarde: true })} />}>
      {peor && (peor.tardePct.valor ?? 0) > 0 && (
        <p className="mb-3 text-[15px] font-semibold leading-snug tracking-[-.3px] text-foreground" data-testid="entregas-titular">
          {t("restaurantes.cfoOperacion.peorSucursal", { nombre: nombre(peor), pct: textoCifra(peor.tardePct, "pct") })}
        </p>
      )}
      {d.entregas.length === 0 ? (
        <p role="status" data-testid="grafica-sin-datos" className="py-6 text-center text-xs text-faint">
          {t("restaurantes.cfoOperacion.sinEntregas")}
        </p>
      ) : (
        <FilasEje
          aria={t("restaurantes.cfoOperacion.entregas")}
          min={0}
          max={max}
          cortes={Array.from({ length: max / 20 + 1 }, (_, i) => ({ valor: i * 20, texto: i === 0 ? "0" : minutos(i * 20) }))}
          filas={d.entregas.map((f) => ({
            id: f.propertyId ?? "conjunto",
            etiqueta: nombre(f),
            texto: medible(f) ? t("restaurantes.cfoOperacion.tramoTexto", { p50: entero(Math.round(f.p50Min.valor!)), p90: textoCifra(f.p90Min, "minutos"), tarde: textoCifra(f.tardePct, "pct") }) : t(f.entregados > 0 ? "restaurantes.cfoOperacion.sinTiempos" : "restaurantes.cfoOperacion.sinEntregasCorto"),
            resaltada: f === peor,
            tramos: medible(f) ? [{ desde: f.p50Min.valor!, hasta: f.p90Min.valor!, tono: f === peor ? ("acento" as const) : ("suave" as const) }] : [],
          }))}
        />
      )}
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoOperacion.entregas")}
        encabezados={[t("restaurantes.cfoOperacion.col.sucursal"), t("restaurantes.cfoOperacion.col.entregas"), t("restaurantes.cfoOperacion.col.promedio"), t("restaurantes.cfoOperacion.col.mediana"), t("restaurantes.cfoOperacion.col.p90"), t("restaurantes.cfoOperacion.col.sobrePromesa")]}
        filas={d.entregas.map((f) => [nombre(f), entero(f.entregados), textoCifra(f.promedioMin, "minutos"), f.conjunto || f.entregados > 0 ? textoCifra(f.p50Min, "minutos") : SIN_DATO, f.conjunto || f.entregados > 0 ? textoCifra(f.p90Min, "minutos") : SIN_DATO, textoCifra(f.tardePct, "pct")])}
      />
    </ChartCard>
  );
}

function PorHora({ d }: { readonly d: OperacionVista }) {
  // En orden de día de negocio, como el mapa de ventas: la madrugada va al final, con el cierre.
  const conEntregas = d.entregasPorHora.filter((h) => h.entregados > 0);
  const orden = horasDeNegocio(new Set(conEntregas.map((h) => h.hora)));
  const filas = [...conEntregas].sort((a, b) => orden.indexOf(a.hora) - orden.indexOf(b.hora));
  const t = useT(restaurantesCfoOperacion);
  const peor = filas.reduce<(typeof filas)[number] | null>((m, h) => (h.tardePct !== null && h.tardePct > (m?.tardePct ?? 0) ? h : m), null);
  return (
    <ChartCard titulo={t("restaurantes.cfoOperacion.porHora")} subtitulo={peor ? t("restaurantes.cfoOperacion.peorHora", { hora: horaReloj(peor.hora), pct: porcentaje(peor.tardePct) }) : t("restaurantes.cfoOperacion.porHoraSub")} tamano="M">
      <BarrasCfo hi={filas.reduce((m, h, i) => ((h.tardePct ?? 0) > (filas[m]?.tardePct ?? 0) ? i : m), 0)} datos={filas.map((h) => ({ etiqueta: horaReloj(h.hora), valor: h.tardePct }))} formato={porcentaje} sinDatos={t("restaurantes.cfoOperacion.sinEntregasPeriodo")} />
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoOperacion.entregasHora")}
        encabezados={[t("restaurantes.cfoOperacion.col.hora"), t("restaurantes.cfoOperacion.col.entregas"), t("restaurantes.cfoOperacion.col.promedio"), t("restaurantes.cfoOperacion.col.sobrePromesa")]}
        filas={filas.map((h) => [horaReloj(h.hora), entero(h.entregados), minutos(h.promedioMin), porcentaje(h.tardePct)])}
      />
    </ChartCard>
  );
}

function Repartidores({ d }: { readonly d: OperacionVista }) {
  const nombres = new Map(d.sucursales.map((s) => [s.propertyId, s.nombre]));
  const t = useT(restaurantesCfoOperacion);
  return (
    <Plegado titulo={t("restaurantes.cfoOperacion.repartidores")} cuenta={d.repartidores.length}>
      <p className="mb-1 text-xs text-muted-foreground">{t("restaurantes.cfoOperacion.repartidoresSub")}</p>
      <DataTable<FilaRepartidor>
        etiqueta={t("restaurantes.cfoOperacion.repartidores")}
        filas={d.repartidores}
        obtenerId={(f) => f.repartidorId}
        paginacion={{ tamano: 10 }}
        vista="tabla"
        vacio={{ mensaje: t("restaurantes.cfoOperacion.sinRepartidores") }}
        columnas={[
          { id: "n", encabezado: t("restaurantes.cfoOperacion.col.repartidor"), principal: true, celda: (f) => f.nombre },
          { id: "s", encabezado: t("restaurantes.cfoOperacion.col.sucursal"), celda: (f) => nombres.get(f.propertyId) ?? SIN_DATO },
          { id: "e", encabezado: t("restaurantes.cfoOperacion.col.entregas"), alinear: "right", className: "tabular-nums", celda: (f) => entero(f.entregas) },
          { id: "t", encabezado: t("restaurantes.cfoOperacion.col.tiempoProm"), alinear: "right", className: "tabular-nums", celda: (f) => (f.entregas > 0 ? minutos(Math.round((f.minSuma / f.entregas) * 10) / 10) : SIN_DATO) },
          { id: "ta", encabezado: t("restaurantes.cfoOperacion.col.tarde"), alinear: "right", className: "tabular-nums", celda: (f) => (f.entregas > 0 ? `${entero(f.tarde)} (${porcentaje(Math.round((f.tarde / f.entregas) * 1000) / 10)})` : SIN_DATO) },
          { id: "i", encabezado: t("restaurantes.cfoOperacion.col.incidencias"), alinear: "right", className: "tabular-nums", celda: (f) => entero(f.incidencias) },
        ]}
      />
    </Plegado>
  );
}

/** Un canal: cuántas terminaron en pedido y la barra de todas, partida en lo que pasó. Si las partes no suman, queda escrito. */
function CanalAgente({ titulo, tasa, total, partes, respaldo, nota, animar }: { readonly titulo: string; readonly tasa: string; readonly total: number; readonly partes: readonly ParteBarra[]; readonly respaldo?: string; readonly nota?: string | undefined; readonly animar: boolean }) {
  return (
    <div>
      <p className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="text-[15px] font-semibold leading-snug tracking-[-.3px] text-foreground">{titulo}</span>
        <b className="text-ui font-semibold tabular-nums text-foreground">{tasa}</b>
      </p>
      {partesCuadran(total, partes) ? <BarraPartes total={total} partes={partes} texto={`${titulo}. ${partes.map((p) => `${p.etiqueta}: ${entero(p.valor)}`).join("; ")}`} animar={animar} /> : total > 0 && respaldo ? <p className="text-ui text-muted-foreground">{respaldo}</p> : null}
      {nota ? <p className="mt-1.5 text-xs text-muted-foreground">{nota}</p> : null}
    </div>
  );
}

function Embudo({ d }: { readonly d: OperacionVista }) {
  const e: EmbudoAgenteApi = d.embudo.total;
  const { whatsapp: wa, voz } = e;
  const { animar } = useEntradaUnica("cfo.operacion.embudo");
  const t = useT(restaurantesCfoOperacion);
  return (
    <ChartCard titulo={t("restaurantes.cfoOperacion.embudo")} subtitulo={t("restaurantes.cfoOperacion.embudoSub")} tamano="M">
      <div data-testid="embudo-agente" className="grid gap-6">
        <CanalAgente
          titulo={wa.conversaciones === 0 ? t("restaurantes.cfoOperacion.waTitulo", { n: entero(0) }) : t("restaurantes.cfoOperacion.waTitular", { con: entero(wa.conPedido), n: entero(wa.conversaciones) })}
          tasa={textoCifra(wa.tasaCierre, "pct")}
          total={wa.conversaciones}
          // Pasar a una persona y terminar en pedido pueden ser la misma conversación: el servidor no las separa, así que no es un tramo.
          partes={[
            { id: "pedido", etiqueta: t("restaurantes.cfoOperacion.parte.pedido"), valor: wa.conPedido, tono: "acento" },
            { id: "sin", etiqueta: t("restaurantes.cfoOperacion.parte.sinPedido"), valor: wa.conversaciones - wa.conPedido, tono: "contorno" },
          ]}
          nota={wa.conversaciones === 0 ? t("restaurantes.cfoOperacion.sinConversaciones") : t("restaurantes.cfoOperacion.waPersona", { n: entero(wa.conHandoff) })}
          animar={animar}
        />
        <CanalAgente
          titulo={voz.llamadas === 0 ? t("restaurantes.cfoOperacion.vozTitulo", { n: entero(0) }) : t("restaurantes.cfoOperacion.vozTitular", { con: entero(voz.pedidoCreado), n: entero(voz.llamadas) })}
          tasa={textoCifra(voz.tasaCierre, "pct")}
          total={voz.llamadas}
          partes={[
            { id: "pedido", etiqueta: t("restaurantes.cfoOperacion.parte.pedido"), valor: voz.pedidoCreado, tono: "acento" },
            { id: "persona", etiqueta: t("restaurantes.cfoOperacion.parte.persona"), valor: voz.escalado, tono: "medio" },
            { id: "colgo", etiqueta: t("restaurantes.cfoOperacion.parte.colgo"), valor: voz.abandonado, tono: "contorno" },
          ]}
          respaldo={t("restaurantes.cfoOperacion.vozNota", { pedido: entero(voz.pedidoCreado), escalado: entero(voz.escalado), abandonado: entero(voz.abandonado) })}
          nota={voz.llamadas === 0 ? t("restaurantes.cfoOperacion.sinLlamadas") : undefined}
          animar={animar}
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {t("restaurantes.cfoOperacion.cierreAgente")}<strong className="font-semibold text-foreground">{textoCifra(e.tasaCierreAgente, "pct")}</strong> <ChipDeCifra cifra={e.tasaCierreAgente} />
      </p>
      {d.embudo.porSucursal.length > 1 && (
        <div className="mt-2 border-t border-border">
          <Plegado titulo={t("restaurantes.cfoOperacion.embudoSucursal")}>
          <DataTable<(typeof d.embudo.porSucursal)[number]>
            etiqueta={t("restaurantes.cfoOperacion.embudoSucursal")}
            filas={d.embudo.porSucursal}
            obtenerId={(f) => f.propertyId}
            paginacion={false}
            vista="tabla"
            columnas={[
              { id: "n", encabezado: t("restaurantes.cfoOperacion.col.sucursal"), principal: true, celda: (f) => f.nombre },
              { id: "wc", encabezado: t("restaurantes.cfoOperacion.col.waConv"), alinear: "right", className: "tabular-nums", celda: (f) => entero(f.whatsapp.conversaciones) },
              { id: "wt", encabezado: t("restaurantes.cfoOperacion.col.waCierre"), alinear: "right", className: "tabular-nums", celda: (f) => textoCifra(f.whatsapp.tasaCierre, "pct") },
              { id: "vl", encabezado: t("restaurantes.cfoOperacion.col.vozLlamadas"), alinear: "right", className: "tabular-nums", celda: (f) => entero(f.voz.llamadas) },
              { id: "vt", encabezado: t("restaurantes.cfoOperacion.col.vozCierre"), alinear: "right", className: "tabular-nums", celda: (f) => textoCifra(f.voz.tasaCierre, "pct") },
            ]}
          />
          </Plegado>
        </div>
      )}
    </ChartCard>
  );
}

function Escalaciones({ d }: { readonly d: OperacionVista }) {
  const celdas: CeldaHeatmapUi[] = d.escalacionesPorHora.map((h) => ({ fila: 0, columna: h.hora, valor: h.handoffs }));
  const t = useT(restaurantesCfoOperacion);
  return (
    <Plegado titulo={t("restaurantes.cfoOperacion.escalaciones")}>
      <p className="mb-2 text-xs text-muted-foreground">{t("restaurantes.cfoOperacion.escalacionesSub")}</p>
      <Heatmap celdas={celdas} filas={1} etiquetasFilas={[""]} formato={entero} metrica="conversaciones" sinDatos={t("restaurantes.cfoOperacion.sinEscalaciones")} />
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoOperacion.escalaciones")}
        encabezados={[t("restaurantes.cfoOperacion.col.hora"), t("restaurantes.cfoOperacion.col.conversaciones"), t("restaurantes.cfoOperacion.escalacionesFila"), t("restaurantes.cfoOperacion.col.pctEscalado")]}
        filas={d.escalacionesPorHora.map((h) => [horaReloj(h.hora), entero(h.conversaciones), entero(h.handoffs), porcentaje(h.handoffPct)])}
      />
    </Plegado>
  );
}

function Costo({ d }: { readonly d: OperacionVista }) {
  const c: CostoAgenteApi = d.costoAgente.total;
  // Solo con la organización completa: es un costo que no se asigna a una sucursal y un admin acotado no lo ve.
  const llm = d.costoAgente.noAsignado?.llmTexto ?? null;
  const metaNoMedida = c.meta.valor === null;
  const t = useT(restaurantesCfoOperacion);
  return (
    <ChartCard titulo={t("restaurantes.cfoOperacion.costo")} subtitulo={t("restaurantes.cfoOperacion.costoSub")} tamano="M">
      <div data-testid="costo-agente">
        <dl className="mb-2 grid grid-cols-2 gap-4">
          {([
            [t("restaurantes.cfoOperacion.costoTotal"), c.total.valor, t(c.completo ? "restaurantes.cfoOperacion.completo" : "restaurantes.cfoOperacion.parcial")],
            [t("restaurantes.cfoOperacion.costoPedido"), c.porPedido.valor, t(c.porPedido.valor === null ? "restaurantes.cfoOperacion.sinPedidosAgente" : "restaurantes.cfoOperacion.costoPedidoNota")],
          ] as const).map(([etiqueta, valor, nota]) => (
            <div key={etiqueta}>
              <dt className="kpi-l">{etiqueta}</dt>
              <dd className="m-0">
                <span className="kpi-v">{valor === null ? SIN_DATO : <CifraTexto texto={pesosExactos(valor)} />}</span>
                <span className="kpi-s block">{nota}</span>
              </dd>
            </div>
          ))}
        </dl>
        <RenglonesCfo
          aria={t("restaurantes.cfoOperacion.costo")}
          filas={[
            { id: "voz", etiqueta: t("restaurantes.cfoOperacion.voz"), sub: t(c.voz.valor === null ? "restaurantes.cfoOperacion.sinLlamadas" : "restaurantes.cfoOperacion.vozCostoNota"), valor: c.voz.valor, texto: pesosExactos(c.voz.valor) },
            { id: "telefonia", etiqueta: t("restaurantes.cfoOperacion.telefonia"), sub: t(c.telefonia.valor === null ? "restaurantes.cfoOperacion.sinLlamadas" : "restaurantes.cfoOperacion.telefoniaNota"), valor: c.telefonia.valor, texto: pesosExactos(c.telefonia.valor) },
            ...(d.alcance.organizacionCompleta ? [{ id: "ia", etiqueta: t("restaurantes.cfoOperacion.iaTexto"), sub: t(llm === null ? "restaurantes.cfoOperacion.sinIaTexto" : "restaurantes.cfoOperacion.iaTextoNota"), valor: llm?.valor ?? null, texto: pesosExactos(llm?.valor) }] : []),
            { id: "meta", etiqueta: t("restaurantes.cfoOperacion.meta"), sub: t(metaNoMedida ? "restaurantes.cfoOperacion.metaNoMedido" : "restaurantes.cfoOperacion.metaNota"), valor: c.meta.valor, texto: metaNoMedida ? t("restaurantes.cfoOperacion.noMedido") : pesosExactos(c.meta.valor) },
          ]}
        />
      </div>
    </ChartCard>
  );
}

export function CfoOperacion(props: CfoPaginaProps) {
  const { api, filtros } = props;
  const t = useT(restaurantesCfoOperacion);
  const { carga, recargando, recargar } = useCargaCfo(() => fetchOperacion(api, filtros), [claveCarga(filtros), api.propertyId, api.token]);
  return (
    <PageContainer padding="none" aria-busy={recargando} data-testid="cfo-operacion">
      <CargaCfoVista carga={carga} onReintentar={recargar} etiqueta={t("restaurantes.cfoOperacion.cargando")}>
        {(d) =>
          d.entregas.every((e) => e.entregados === 0) && d.embudo.total.whatsapp.conversaciones === 0 && d.embudo.total.voz.llamadas === 0 ? (
            <>
              <AvisosCfo vista={d} />
              <EstadoVacio imagen="grafica" titulo={t("restaurantes.cfoOperacion.sinOperacion")} mensaje={t("restaurantes.cfoOperacion.sinOperacionMensaje")} />
            </>
          ) : (
            <>
              <AvisosCfo vista={d} />
              <Entregas d={d} abrir={props.abrirPedidos} />
              <Embudo d={d} />
              <Rejilla cols="g2">
                <PorHora d={d} />
                <Costo d={d} />
              </Rejilla>
              <Tarjeta variante="flush" etiqueta={t("restaurantes.cfoOperacion.masDetalle")}>
                <Repartidores d={d} />
                <Escalaciones d={d} />
              </Tarjeta>
            </>
          )
        }
      </CargaCfoVista>
    </PageContainer>
  );
}
