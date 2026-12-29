// CFO-08 · pestaña Clientes: matriz de regreso 30/60/90 al frente, base activa / dormida / perdida, quién pidió, cuánto vale y cada cuánto vuelve, y
// plegados el ticket y el horario por tipo de cliente. Lleva la nota «el total no es la suma». Sin nombres, teléfonos ni direcciones:
// el drill-down lleva a pedidos con alias. Cifras `null` = «—».
import { useMemo, useState } from "react";
import { UserCheck, UserMinus, UserX } from "lucide-react";
import { Settings2 } from "@atiende/ui/iconos";
import type { ClientesColumna, ClientesVista, CohorteApi } from "@atiende/domain-restaurantes/cfo";
import { Button, CeldaConBarra, ChartCard, CifraKpi, cn, DataTable, EstadoVacio, etiquetasTraducidas, horaReloj, PageContainer, Pila, Plegado, Rejilla, Selector, TablaDatosGrafica, Tarjeta, useEntradaUnica, useT } from "@atiende/ui";
import { CienPuntos } from "@atiende/ui/plan/CienPuntos";
import { MapaDiaHora } from "@atiende/ui/plan/MapaDiaHora";
import { restaurantesCfoClientes } from "@atiende/ui/i18n/restaurantes/cfoClientes";
import type { CeldaHeatmapUi } from "@atiende/ui";
import { AjustesCfoDialogo } from "./AjustesCfoDialogo.tsx";
import { fetchClientes } from "./cfo-client.ts";
import type { CfoPaginaProps } from "./contexto.ts";
import { SIN_DATO, entero, pesos, porcentaje, textoCifra } from "./formato.ts";
import { AvisosCfo, CargaCfoVista, ChipDeCifra } from "./piezas.tsx";
import { BarrasCfo, BotonPedidos, DIAS_CORTOS, RenglonesCfo, claveCarga, diaCorto, mesCorto } from "./piezas-b.tsx";
import { useCargaCfo } from "./use-carga-cfo.ts";

type Segmento = "nuevo" | "recurrente" | "frecuente";
const ETIQUETA_SEGMENTO: Readonly<Record<Segmento, string>> = etiquetasTraducidas<Segmento>(["nuevo", "recurrente", "frecuente"], (s) => `restaurantes.cfoClientes.seg.${s}` as const, restaurantesCfoClientes);

const pct = (parte: number, total: number): number | null => (total > 0 ? Math.round((parte / total) * 1000) / 10 : null);

/** El renglón del conjunto; con una sola sucursal ese renglón es el total (un cliente no se cuenta dos veces). Con varias y sin conjunto: null. */
function totalDe(d: ClientesVista): ClientesColumna | null {
  if (d.total) return d.total;
  return d.porSucursal.length === 1 ? d.porSucursal[0]! : null;
}

function altasSemanales(d: ClientesVista): ReadonlyArray<{ readonly semana: string; readonly altas: number }> | null {
  const conjunto = d.altas.porSemana.filter((a) => a.propertyId === null);
  if (conjunto.length > 0) return conjunto;
  if (d.porSucursal.length === 1) return d.altas.porSemana.filter((a) => a.propertyId === d.porSucursal[0]!.propertyId);
  return null;
}

function cohortesDelAlcance(d: ClientesVista): CohorteApi[] {
  const conjunto = d.cohortes.filter((c) => c.propertyId === null);
  if (conjunto.length > 0) return conjunto;
  return d.porSucursal.length === 1 ? d.cohortes.filter((c) => c.propertyId === d.porSucursal[0]!.propertyId) : [];
}

/** Quién pidió en el periodo, con la definición de «frecuente» y su ajuste a la mano. */
function QuienPidio({ d, total, leyenda, onAjustes }: { readonly d: ClientesVista; readonly total: ClientesColumna; readonly leyenda: string; readonly onAjustes: () => void }) {
  const t = useT(restaurantesCfoClientes);
  const r = total.resumen;
  const base = r.clientesConPedido;
  const nota = (n: number) => (pct(n, base) === null ? t("restaurantes.cfoClientes.sinClientesConPedido") : t("restaurantes.cfoClientes.pctClientesConPedido", { pct: porcentaje(pct(n, base)) }));
  const semanas = altasSemanales(d);
  const fila = (id: string, etiqueta: string, n: number, sub: string) => ({ id, etiqueta, valor: n, texto: entero(n), sub });
  return (
    <ChartCard titulo={t("restaurantes.cfoClientes.quienPidio")} tamano="S">
      <div data-testid="clientes-resumen">
        <RenglonesCfo
          aria={t("restaurantes.cfoClientes.quienPidio")}
          filas={[
            fila("todos", t("restaurantes.cfoClientes.conPedidoPeriodo"), base, t("restaurantes.cfoClientes.unicosConjunto")),
            fila("nuevos", ETIQUETA_SEGMENTO.nuevo, r.nuevos, nota(r.nuevos)),
            fila("recurrentes", ETIQUETA_SEGMENTO.recurrente, r.recurrentes, nota(r.recurrentes)),
            fila("frecuentes", ETIQUETA_SEGMENTO.frecuente, total.segmentos.frecuentes, total.segmentos.frecuentesPct.valor === null ? t("restaurantes.cfoClientes.sinClasificados") : t("restaurantes.cfoClientes.pctBase", { pct: textoCifra(total.segmentos.frecuentesPct, "pct") })),
            // Una sola semana no es una gráfica: es un renglón más.
            ...(semanas?.length === 1 ? [fila("semana", t("restaurantes.cfoClientes.altasSemana", { semana: diaCorto(semanas[0]!.semana) }), semanas[0]!.altas, t("restaurantes.cfoClientes.altasSub"))] : []),
          ]}
        />
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground" data-testid="clientes-leyenda-frecuente">
        <span>{leyenda}</span>
        <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={onAjustes}>
          <Settings2 className="size-3.5" aria-hidden="true" />
          {t("restaurantes.cfoClientes.editarAjustes")}
        </Button>
      </p>
    </ChartCard>
  );
}

function Altas({ d }: { readonly d: ClientesVista }) {
  const t = useT(restaurantesCfoClientes);
  const filas = altasSemanales(d);
  if (filas?.length === 1) return null;
  return (
    <ChartCard titulo={t("restaurantes.cfoClientes.altas")} subtitulo={t("restaurantes.cfoClientes.altasSub")} tamano="S">
      {filas === null ? (
        <p role="status" className="py-6 text-center text-xs text-faint">
          {t("restaurantes.cfoClientes.altasVarias")}
        </p>
      ) : (
        <BarrasCfo datos={filas.map((a) => ({ etiqueta: diaCorto(a.semana), valor: a.altas }))} hi={filas.reduce((m, a, i) => (a.altas > filas[m]!.altas ? i : m), 0)} formato={entero} sinDatos={t("restaurantes.cfoClientes.sinAltas")} />
      )}
      {filas !== null && <TablaDatosGrafica titulo={t("restaurantes.cfoClientes.altas")} encabezados={[t("restaurantes.cfoClientes.col.semanaDel"), t("restaurantes.cfoClientes.col.clientesNuevos")]} filas={filas.map((a) => [diaCorto(a.semana), entero(a.altas)])} />}
    </ChartCard>
  );
}

/** Activos, dormidos y perdidos en una tira: suman la base completa. */
function Base({ total }: { readonly total: ClientesColumna }) {
  const t = useT(restaurantesCfoClientes);
  const s = total.segmentos;
  const suma = s.activos + s.dormidos + s.perdidos;
  const filas = [
    { id: "activos", etiqueta: t("restaurantes.cfoClientes.activos"), n: s.activos },
    { id: "dormidos", etiqueta: t("restaurantes.cfoClientes.dormidos"), n: s.dormidos },
    { id: "perdidos", etiqueta: t("restaurantes.cfoClientes.perdidos"), n: s.perdidos },
  ];
  return (
    <section aria-label={t("restaurantes.cfoClientes.base")}>
      <div className="kpis k3" data-testid="clientes-base">
        {filas.map((f) => (
          <CifraKpi key={f.id} icono={f.id === "perdidos" ? UserX : f.id === "activos" ? UserCheck : UserMinus} etiqueta={f.etiqueta} valor={entero(f.n)} sub={suma > 0 ? t("restaurantes.cfoClientes.deLaBase", { pct: porcentaje(pct(f.n, suma)), n: entero(suma) }) : t("restaurantes.cfoClientes.sinBase")} />
        ))}
      </div>
    </section>
  );
}

type VentanaRecompra = "recompra30" | "recompra60" | "recompra90";

const PLAZOS = [["recompra30", "restaurantes.cfoClientes.a30"], ["recompra60", "restaurantes.cfoClientes.a60"], ["recompra90", "restaurantes.cfoClientes.a90"]] as const;

/** Celda de recompra: el número en tinta y su barra de 4 px; en gris si la ventana aún no se cumple. */
function CeldaCohorte({ c, ventana }: { readonly c: CohorteApi; readonly ventana: VentanaRecompra }) {
  const t = useT(restaurantesCfoClientes);
  const v = c[ventana];
  const valor = v.pct.valor;
  return (
    <div className="text-right tabular-nums" data-testid="cohorte-celda" data-valor={valor ?? ""}>
      {valor === null ? (
        <span className="whitespace-normal text-xs text-muted-foreground">{t("restaurantes.cfoClientes.aunNoObservable")}</span>
      ) : (
        <>
          <CeldaConBarra valor={valor} max={100} texto={porcentaje(valor)} />
          <span className="block text-xs text-muted-foreground">{t("restaurantes.cfoClientes.deObservables", { con: entero(v.con), observables: entero(v.observables) })}</span>
        </>
      )}
    </div>
  );
}

function Cohortes({ d }: { readonly d: ClientesVista }) {
  const t = useT(restaurantesCfoClientes);
  const cs = cohortesDelAlcance(d);
  const acum = (ventana: VentanaRecompra) => {
    // Solo los meses cuya ventana ya se cumplió: los demás aportan recompras pero 0 al divisor e inflaban el total.
    const cumplidos = cs.filter((c) => c[ventana].observables > 0);
    const con = cumplidos.reduce((s, c) => s + c[ventana].con, 0);
    const obs = cumplidos.reduce((s, c) => s + c[ventana].observables, 0);
    return { con, obs, pct: pct(con, obs) };
  };
  const p30 = acum("recompra30");
  const titular = p30.pct === null ? "" : t("restaurantes.cfoClientes.deCada100", { n: Math.round(p30.pct) });
  const { animar } = useEntradaUnica("cfo.clientes.puntos");
  const ventana = (id: VentanaRecompra, encabezado: string) => ({ id, encabezado, alinear: "right" as const, celda: (c: CohorteApi) => <CeldaCohorte c={c} ventana={id} /> });
  return (
    <ChartCard titulo={t("restaurantes.cfoClientes.cohortes")} subtitulo={t("restaurantes.cfoClientes.cohortesSub")} tamano="M">
      {p30.pct !== null && (
        <div className="mb-5 flex flex-wrap items-center gap-x-8 gap-y-4">
          <CienPuntos n={Math.round(p30.pct)} texto={titular} animar={animar} />
          <p className="min-w-0 flex-1 basis-64 text-[15px] font-semibold leading-snug tracking-[-.3px] text-foreground" data-testid="recompra-titular">
            {titular}
          </p>
        </div>
      )}
      <div data-testid="cohortes-tabla">
        {/* En el teléfono, un renglón por mes con sus tres plazos en celdas; en escritorio, la tabla. */}
        <ul className="m-0 list-none p-0 lg:hidden" aria-label={t("restaurantes.cfoClientes.cohortesTabla")}>
          {cs.map((c) => (
            <li key={c.mesCohorte} data-testid="cohorte-mes" className="border-b border-border py-2.5 last:border-0">
              <p className="mb-1.5 flex items-baseline justify-between gap-3 text-ui">
                <span className="font-semibold text-foreground">{mesCorto(c.mesCohorte)}</span>
                <span className="text-xs text-muted-foreground">{t("restaurantes.cfoClientes.nClientes", { n: entero(c.clientes) })}</span>
              </p>
              <dl className="m-0 grid grid-cols-3 gap-2">
                {PLAZOS.map(([v, clave]) => (
                  <div key={v} className="rounded-field bg-canvas px-2.5 py-1.5">
                    <dt className="text-xs text-muted-foreground">{t(clave)}</dt>
                    <dd className={cn("m-0 tabular-nums", c[v].pct.valor === null ? "text-xs text-muted-foreground" : "text-ui font-semibold text-foreground")}>{c[v].pct.valor === null ? t("restaurantes.cfoClientes.aunNoObservable") : porcentaje(c[v].pct.valor)}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
        <div className="hidden lg:block">
          <DataTable<CohorteApi>
          etiqueta={t("restaurantes.cfoClientes.cohortesTabla")}
          filas={cs}
          obtenerId={(c) => c.mesCohorte}
          paginacion={false}
          vista="tabla"
          vacio={{ mensaje: t("restaurantes.cfoClientes.sinCohortes") }}
          columnas={[
            { id: "mes", encabezado: t("restaurantes.cfoClientes.col.mesPrimer"), principal: true, celda: (c) => mesCorto(c.mesCohorte) },
            { id: "clientes", encabezado: t("restaurantes.cfoClientes.col.clientes"), alinear: "right", className: "tabular-nums", celda: (c) => entero(c.clientes) },
            ventana("recompra30", t("restaurantes.cfoClientes.a30")),
            ventana("recompra60", t("restaurantes.cfoClientes.a60")),
            ventana("recompra90", t("restaurantes.cfoClientes.a90")),
          ]}
        />
        </div>
      </div>
      {cs.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="recompra-acumulada">
          {t("restaurantes.cfoClientes.recompraAcumulada", { p30: porcentaje(acum("recompra30").pct), p60: porcentaje(acum("recompra60").pct), p90: porcentaje(acum("recompra90").pct) })}
        </p>
      )}
    </ChartCard>
  );
}

function CuantoVale({ total }: { readonly total: ClientesColumna }) {
  const t = useT(restaurantesCfoClientes);
  const r = total.resumen;
  const w = total.winBack;
  const diasEntre = total.diasEntrePedidosMediana.valor;
  return (
    <ChartCard titulo={t("restaurantes.cfoClientes.cuantoVale")} tamano="S">
      <div data-testid="clientes-valor">
        <RenglonesCfo
          aria={t("restaurantes.cfoClientes.cuantoVale")}
          filas={[
            { id: "dias", etiqueta: t("restaurantes.cfoClientes.diasEntre"), sub: t("restaurantes.cfoClientes.diasEntreNota"), valor: diasEntre, texto: diasEntre === null ? SIN_DATO : t("restaurantes.cfoClientes.nDias", { n: entero(diasEntre) }) },
            { id: "valor", etiqueta: t("restaurantes.cfoClientes.valorVida"), sub: t(total.valorDeVida.valor === null ? "restaurantes.cfoClientes.valorVidaSinDato" : "restaurantes.cfoClientes.valorVidaNota"), valor: total.valorDeVida.valor, texto: textoCifra(total.valorDeVida, "centavos") },
            { id: "pedidos", etiqueta: t("restaurantes.cfoClientes.pedidosCliente"), sub: t("restaurantes.cfoClientes.pedidosClienteNota"), valor: r.pedidosPorCliente12mPromedio, texto: r.pedidosPorCliente12mPromedio === null ? SIN_DATO : String(r.pedidosPorCliente12mPromedio) },
            { id: "concentracion", etiqueta: t("restaurantes.cfoClientes.concentracion"), sub: total.concentracion.valor === null ? t("restaurantes.cfoClientes.concentracionSinVentas") : t("restaurantes.cfoClientes.concentracionNota", { pct: porcentaje(total.concentracion.valor) }), valor: total.concentracion.valor, texto: textoCifra(total.concentracion, "pct") },
            { id: "churn", etiqueta: t("restaurantes.cfoClientes.churn"), sub: t(total.churn.valor === null ? "restaurantes.cfoClientes.churnSinDato" : "restaurantes.cfoClientes.churnNota"), valor: total.churn.valor, texto: textoCifra(total.churn, "pct") },
            { id: "recuperados", etiqueta: t("restaurantes.cfoClientes.recuperados"), sub: t("restaurantes.cfoClientes.recuperadosDeCampana", { n: entero(w.recuperadosPorCampana) }), valor: w.recuperados, texto: entero(w.recuperados) },
          ]}
        />
      </div>
    </ChartCard>
  );
}

function PorSegmento({ d }: { readonly d: ClientesVista }) {
  const t = useT(restaurantesCfoClientes);
  const segmentos: Segmento[] = ["nuevo", "recurrente", "frecuente"];
  const [elegido, setElegido] = useState<Segmento>("frecuente");
  const porSegmento = segmentos.map((s) => {
    const filas = d.segmentoHora.filter((x) => x.segmento === s);
    const pedidos = filas.reduce((a, x) => a + x.pedidos, 0);
    const neta = filas.reduce((a, x) => a + x.netaCentavos, 0);
    return { segmento: s, pedidos, neta, ticket: pedidos > 0 ? Math.round(neta / pedidos) : null };
  });
  const celdas: CeldaHeatmapUi[] = d.segmentoHora.filter((x) => x.segmento === elegido).map((x) => ({ fila: x.dow - 1, columna: x.hora, valor: x.pedidos }));
  const totalPedidos = porSegmento.reduce((a, x) => a + x.pedidos, 0);
  return (
    <Tarjeta variante="flush" etiqueta={t("restaurantes.cfoClientes.ticketSegmento")}>
      <Plegado titulo={t("restaurantes.cfoClientes.ticketSegmento")}>
        <DataTable<(typeof porSegmento)[number]>
          etiqueta={t("restaurantes.cfoClientes.ticketSegmentoTabla")}
          filas={porSegmento}
          obtenerId={(f) => f.segmento}
          paginacion={false}
          vista="tabla"
          vacio={{ mensaje: t("restaurantes.cfoClientes.sinPedidosIdentificados") }}
          columnas={[
            { id: "segmento", encabezado: t("restaurantes.cfoClientes.col.segmento"), principal: true, celda: (f) => ETIQUETA_SEGMENTO[f.segmento] },
            { id: "pedidos", encabezado: t("restaurantes.cfoClientes.col.pedidos"), alinear: "right", className: "tabular-nums", celda: (f) => entero(f.pedidos) },
            { id: "part", encabezado: t("restaurantes.cfoClientes.col.pctPedidos"), alinear: "right", className: "tabular-nums", celda: (f) => porcentaje(pct(f.pedidos, totalPedidos)) },
            { id: "ticket", encabezado: t("restaurantes.cfoClientes.col.ticket"), alinear: "right", className: "tabular-nums", celda: (f) => pesos(f.ticket) },
          ]}
        />
      </Plegado>
      <Plegado titulo={t("restaurantes.cfoClientes.horario")}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">{t("restaurantes.cfoClientes.horarioSub")}</p>
          <div className="w-36 shrink-0">
            <Selector size="sm" aria-label={t("restaurantes.cfoClientes.segmento")} value={elegido} onChange={(e) => setElegido(e.target.value as Segmento)} data-testid="segmento-horario">
              {segmentos.map((s) => (
                <option key={s} value={s}>
                  {ETIQUETA_SEGMENTO[s]}
                </option>
              ))}
            </Selector>
          </div>
        </div>
        <MapaDiaHora celdas={celdas.flatMap((c) => (c.valor === null ? [] : [{ dia: c.fila, hora: c.columna, valor: c.valor }]))} formato={entero} metrica={t("restaurantes.cfoClientes.metricaPedidos")} sinDatos={t("restaurantes.cfoClientes.sinPedidosSegmento")} />
        <TablaDatosGrafica
          titulo={t("restaurantes.cfoClientes.pedidosDe", { segmento: ETIQUETA_SEGMENTO[elegido].toLowerCase() })}
          encabezados={[t("restaurantes.cfoClientes.col.dia"), t("restaurantes.cfoClientes.col.hora"), t("restaurantes.cfoClientes.col.pedidos")]}
          filas={[...celdas].filter((c) => c.valor !== null).sort((a, b) => a.fila - b.fila || a.columna - b.columna).map((c) => [DIAS_CORTOS[c.fila] ?? String(c.fila + 1), horaReloj(c.columna), entero(c.valor)])}
        />
      </Plegado>
    </Tarjeta>
  );
}

function PorSucursal({ d }: { readonly d: ClientesVista }) {
  type Fila = ClientesVista["porSucursal"][number];
  const t = useT(restaurantesCfoClientes);
  return (
    <ChartCard titulo={t("restaurantes.cfoClientes.porSucursal")} subtitulo={t("restaurantes.cfoClientes.porSucursalSub")} tamano="S">
      <DataTable<Fila>
        etiqueta={t("restaurantes.cfoClientes.porSucursal")}
        filas={d.porSucursal}
        obtenerId={(f) => f.propertyId}
        paginacion={false}
        vista="tabla"
        vacio={{ mensaje: t("restaurantes.cfoClientes.sinSucursales") }}
        columnas={[
          { id: "n", encabezado: t("restaurantes.cfoClientes.col.sucursal"), principal: true, celda: (f) => f.nombre },
          { id: "c", encabezado: t("restaurantes.cfoClientes.col.conPedido"), alinear: "right", className: "tabular-nums", celda: (f) => entero(f.resumen.clientesConPedido) },
          { id: "nu", encabezado: ETIQUETA_SEGMENTO.nuevo, alinear: "right", className: "tabular-nums", celda: (f) => entero(f.resumen.nuevos) },
          { id: "re", encabezado: ETIQUETA_SEGMENTO.recurrente, alinear: "right", className: "tabular-nums", celda: (f) => entero(f.resumen.recurrentes) },
          { id: "fr", encabezado: ETIQUETA_SEGMENTO.frecuente, alinear: "right", className: "tabular-nums", celda: (f) => `${entero(f.segmentos.frecuentes)} (${textoCifra(f.segmentos.frecuentesPct, "pct")})` },
          { id: "ac", encabezado: t("restaurantes.cfoClientes.activos"), alinear: "right", className: "tabular-nums", celda: (f) => entero(f.segmentos.activos) },
          { id: "do", encabezado: t("restaurantes.cfoClientes.dormidos"), alinear: "right", className: "tabular-nums", celda: (f) => entero(f.segmentos.dormidos) },
          { id: "pe", encabezado: t("restaurantes.cfoClientes.perdidos"), alinear: "right", className: "tabular-nums", celda: (f) => entero(f.segmentos.perdidos) },
          { id: "ch", encabezado: t("restaurantes.cfoClientes.col.churn"), alinear: "right", className: "tabular-nums", celda: (f) => textoCifra(f.churn, "pct") },
          { id: "co", encabezado: t("restaurantes.cfoClientes.concentracion"), alinear: "right", className: "tabular-nums", celda: (f) => textoCifra(f.concentracion, "pct") },
          { id: "vv", encabezado: t("restaurantes.cfoClientes.col.valorVida"), alinear: "right", className: "tabular-nums", celda: (f) => <span className="inline-flex items-center justify-end gap-1">{textoCifra(f.valorDeVida, "centavos")}<ChipDeCifra cifra={f.valorDeVida} /></span> },
        ]}
      />
    </ChartCard>
  );
}

function Contenido({ d, props, onAjustes }: { readonly d: ClientesVista; readonly props: CfoPaginaProps; readonly onAjustes: () => void }) {
  const t = useT(restaurantesCfoClientes);
  const total = useMemo(() => totalDe(d), [d]);
  const leyenda = d.definiciones["frecuente"] ?? t("restaurantes.cfoClientes.frecuenteDefault");
  const varias = d.porSucursal.length > 1;
  return (
    <>
      <AvisosCfo vista={d} />
      <p className="text-xs text-muted-foreground" data-testid="clientes-aviso-mostrador">
        {t("restaurantes.cfoClientes.avisoMostrador")}
      </p>
      {total === null ? (
        <EstadoVacio imagen="clientes" titulo={t("restaurantes.cfoClientes.sinDatos")} mensaje={t("restaurantes.cfoClientes.sinDatosMensaje")} />
      ) : (
        <>
          <Cohortes d={d} />
          <Base total={total} />
          {/* Los once datos de apoyo, a un toque. */}
          <Tarjeta variante="flush" etiqueta={t("restaurantes.cfoClientes.masDatos")}>
            <Plegado titulo={t("restaurantes.cfoClientes.masDatos")}>
              <Rejilla cols="g2">
                <Pila>
                  <QuienPidio d={d} total={total} leyenda={leyenda} onAjustes={onAjustes} />
                  <Altas d={d} />
                </Pila>
                <CuantoVale total={total} />
              </Rejilla>
            </Plegado>
          </Tarjeta>
          {varias && (
            <p className="text-xs text-muted-foreground" data-testid="clientes-multisucursal">
              {d.multiSucursal.clientes === null
                ? t("restaurantes.cfoClientes.multiSinDato")
                : t("restaurantes.cfoClientes.multiNoSuma", {
                    texto: d.multiSucursal.texto ?? t("restaurantes.cfoClientes.multiClientes", { n: entero(d.multiSucursal.clientes) }),
                    suma: entero(d.multiSucursal.sumaPorSucursal),
                    total: entero(total.resumen.clientesConPedido),
                  })}
            </p>
          )}
          <PorSegmento d={d} />
          <div className="flex flex-wrap items-center gap-2" data-testid="clientes-drill">
            <BotonPedidos etiqueta={t("restaurantes.cfoClientes.verPedidosAlias")} onClick={() => props.abrirPedidos({})} />
            <span className="text-xs text-muted-foreground">{t("restaurantes.cfoClientes.aliasNota")}</span>
          </div>
          {props.filtros.vista === "sucursal" && <PorSucursal d={d} />}
        </>
      )}
      {d.pedidosSinCliente > 0 && <p className="text-xs text-muted-foreground">{t("restaurantes.cfoClientes.sinCliente", { n: entero(d.pedidosSinCliente) })}</p>}
    </>
  );
}

export function CfoClientes(props: CfoPaginaProps) {
  const { api, filtros } = props;
  const { carga, recargando, recargar } = useCargaCfo(() => fetchClientes(api, filtros), [claveCarga(filtros), api.propertyId, api.token]);
  const [ajustes, setAjustes] = useState(false);
  const t = useT(restaurantesCfoClientes);
  return (
    <PageContainer padding="none" aria-busy={recargando} data-testid="cfo-clientes">
      <CargaCfoVista carga={carga} onReintentar={recargar} etiqueta={t("restaurantes.cfoClientes.cargando")}>

        {(d) => <Contenido d={d} props={props} onAjustes={() => setAjustes(true)} />}
      </CargaCfoVista>
      <AjustesCfoDialogo abierto={ajustes} onCerrar={() => setAjustes(false)} api={api} onGuardado={recargar} />
    </PageContainer>
  );
}
