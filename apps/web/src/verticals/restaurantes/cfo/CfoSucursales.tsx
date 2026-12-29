// CFO-07 · pestaña Sucursales: tabla por lugar en ventas (barra bajo el monto) con las mismas métricas por sucursal (+ «No asignado» solo con organización completa y
// fila «Total»), atípicos marcados con texto, mini tendencias y selección múltiple que filtra la tabla. «—» = sin dato, nunca 0.
import { useMemo, useState } from "react";
import { Columns3 } from "lucide-react";
import { Store, TriangleAlert } from "@atiende/ui/iconos";
import type { Cifra, FilaSucursalApi, OutlierApi, SucursalesVista } from "@atiende/domain-restaurantes/cfo";
import { AvisoFila, Button, CeldaConBarra, Checkbox, DataTable, EstadoVacio, LogoNegocio, PageContainer, Popover, PopoverContent, PopoverTrigger, SparklineConsola, Tarjeta, cn, etiquetasTraducidas, traductorActivo, useI18n, useT } from "@atiende/ui";
import { restaurantesCfoSucursales } from "@atiende/ui/i18n/restaurantes/cfoSucursales";
import { fetchSucursales } from "./cfo-client.ts";
import type { CfoPaginaProps } from "./contexto.ts";
import { SIN_DATO, entero, minutos, pesos, porcentaje, textoCifra } from "./formato.ts";
import { AvisosCfo, CargaCfoVista, ChipDeCifra } from "./piezas.tsx";
import { TablaODosLineas } from "./piezas-b.tsx";
import { useCargaCfo } from "./use-carga-cfo.ts";

type MetricaOutlier = OutlierApi["metrica"];
const tr = traductorActivo(restaurantesCfoSucursales);
const ETIQUETA_METRICA: Readonly<Record<MetricaOutlier, string>> = etiquetasTraducidas<MetricaOutlier>(["netaCentavos", "ticket", "cancelacionPct", "descuentoPct"], (m) => `restaurantes.cfoSucursales.metrica.${m}` as const, restaurantesCfoSucursales);

interface FilaTabla {
  readonly id: string;
  readonly tipo: "sucursal" | "total";
  readonly nombre: string;
  /** Lugar por ventas que manda el servidor; `null` = sin lugar (Total). */
  readonly posicion: number | null;
  readonly pedidos: number | null;
  readonly netaCentavos: number | null;
  readonly participacion: Cifra | null;
  readonly ticket: Cifra | null;
  readonly descuento: Cifra | null;
  readonly cancelacion: Cifra | null;
  readonly entregaProm: Cifra | null;
  readonly entregaP90: Cifra | null;
  readonly costoPedido: Cifra | null;
  readonly tendencia: readonly number[];
  readonly atipicas: ReadonlySet<MetricaOutlier>;
}

function filasDe(d: SucursalesVista): FilaTabla[] {
  const atipicasDe = (id: string): ReadonlySet<MetricaOutlier> => new Set(d.outliers.filter((o) => o.propertyId === id).map((o) => o.metrica));
  const posicionDe = new Map(d.ranking.map((r) => [r.propertyId, r.posicion]));
  const filas: FilaTabla[] = d.tabla.map((s: FilaSucursalApi) => ({
    id: s.propertyId, tipo: "sucursal", nombre: s.nombre, posicion: posicionDe.get(s.propertyId) ?? null, pedidos: s.pedidos, netaCentavos: s.netaCentavos, participacion: s.participacionPct, ticket: s.ticket, descuento: s.descuentoPct,
    cancelacion: s.cancelacionPct, entregaProm: s.entregaPromedioMin, entregaP90: s.entregaP90Min, costoPedido: s.costoPorPedidoAgente, tendencia: s.miniTendencia, atipicas: atipicasDe(s.propertyId),
  }));
  filas.sort((a, b) => (a.posicion ?? Infinity) - (b.posicion ?? Infinity));
  filas.push({
    id: "total", tipo: "total", nombre: tr("restaurantes.cfoSucursales.total"), posicion: null, pedidos: d.total.pedidos, netaCentavos: d.total.netaCentavos, participacion: null, ticket: d.total.ticket, descuento: d.total.descuentoPct, cancelacion: d.total.cancelacionPct,
    entregaProm: d.total.entregaPromedioMin, entregaP90: d.total.entregaP90Min, costoPedido: d.total.costoPorPedidoAgente, tendencia: [], atipicas: new Set(),
  });
  return filas;
}

function Atipica({ visible }: { readonly visible: boolean }) {
  const t = useT(restaurantesCfoSucursales);
  return visible ? (
    <span data-testid="celda-atipica" className="mt-0.5 block w-fit rounded-full border border-warning/30 bg-warning-tint px-1.5 text-xs font-medium text-warning ml-auto">
      {t("restaurantes.cfoSucursales.atipica")}
    </span>
  ) : null;
}

export function CfoSucursales(props: CfoPaginaProps) {
  const { api, filtros } = props;
  const t = useT(restaurantesCfoSucursales);
  const clave = `${filtros.desde}|${filtros.hasta}|${filtros.sucursales?.join(",") ?? ""}|${filtros.comparar}`;
  const { carga, recargando, recargar } = useCargaCfo(() => fetchSucursales(api, filtros), [clave, api.propertyId, api.token]);
  // Ocultas = ids que la persona quitó de la tabla (por defecto se ven todas). Solo filtra la vista; el Total siempre es el del alcance.
  const [ocultas, setOcultas] = useState<ReadonlySet<string>>(new Set());
  const alternar = (id: string) =>
    setOcultas((prev) => {
      const sig = new Set(prev);
      if (sig.has(id)) sig.delete(id);
      else sig.add(id);
      return sig;
    });

  return (
    <PageContainer padding="none" aria-busy={recargando} data-testid="cfo-sucursales">
      <CargaCfoVista carga={carga} onReintentar={recargar} etiqueta={t("restaurantes.cfoSucursales.cargando")}>
        {(d) => <Contenido d={d} logoDe={props.logoDe} ocultas={ocultas} onAlternar={alternar} />}
      </CargaCfoVista>
    </PageContainer>
  );
}

function Contenido({ d, logoDe, ocultas, onAlternar }: { readonly d: SucursalesVista; readonly logoDe?: CfoPaginaProps["logoDe"]; readonly ocultas: ReadonlySet<string>; readonly onAlternar: (id: string) => void }) {
  const { t, idioma } = useI18n(restaurantesCfoSucursales);
  // `idioma` en las dependencias: el nombre de la fila «Total» se traduce al construirla.
  const todas = useMemo(() => filasDe(d), [d, idioma]);
  const visibles = todas.filter((f) => f.tipo !== "sucursal" || !ocultas.has(f.id));
  if (d.tabla.length === 0) {
    return (
      <>
        <AvisosCfo vista={d} />
        <EstadoVacio icon={Store} imagen="fachada" titulo={t("restaurantes.cfoSucursales.sinSucursales")} mensaje={t("restaurantes.cfoSucursales.sinSucursalesMensaje")} />
      </>
    );
  }
  const logo = (f: FilaTabla) => <LogoNegocio nombre={f.nombre} logoUrl={logoDe?.(f.id) ?? null} />;
  const max = Math.max(...d.tabla.map((s) => s.netaCentavos), 0);
  return (
    <>
      <AvisosCfo vista={d} />
      {d.outliers.length > 0 && (
        // En el teléfono cada sucursal ya lo dice en su renglón.
        <div className="max-lg:hidden">
        <AvisoFila icono={TriangleAlert} data-testid="cfo-outliers">
          <span className="font-semibold">{t("restaurantes.cfoSucursales.fueraDeLoNormal")}: </span>
          <span className="font-normal">{d.outliers.map((o) => t("restaurantes.cfoSucursales.outlier", { nombre: o.nombre, metrica: ETIQUETA_METRICA[o.metrica].toLowerCase(), valor: valorMetrica(o.metrica, o.valor), mediana: valorMetrica(o.metrica, o.mediana) })).join(" · ")}</span>
        </AvisoFila>
        </div>
      )}

      <Tarjeta
        variante="flush"
        titulo={t("restaurantes.cfoSucursales.ranking")}
        accion={
          <Popover>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="gap-1.5" data-testid="sucursales-visibles">
                <Columns3 className="size-3.5" aria-hidden="true" />
                {ocultas.size > 0 ? t("restaurantes.cfoSucursales.visiblesDe", { n: d.tabla.filter((s) => !ocultas.has(s.propertyId)).length, total: d.tabla.length }) : t("restaurantes.cfoSucursales.visibles")}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72" aria-label={t("restaurantes.cfoSucursales.visibles")}>
              <fieldset className="space-y-2">
                <legend className="mb-1 text-xs font-medium text-muted-foreground">{t("restaurantes.cfoSucursales.mostrar")}</legend>
                {d.tabla.map((s) => (
                  <Checkbox key={s.propertyId} label={s.nombre} checked={!ocultas.has(s.propertyId)} onChange={() => onAlternar(s.propertyId)} data-testid={`mostrar-${s.propertyId}`} />
                ))}
              </fieldset>
            </PopoverContent>
          </Popover>
        }
      >
        <div data-testid="cfo-tabla-sucursales">
        <div className="max-lg:px-[18px]">
        <TablaODosLineas
          barra
          aria={t("restaurantes.cfoSucursales.ladoALado")}
          filas={visibles.filter((f) => f.tipo === "sucursal").map((f) => ({
            id: f.id,
            etiqueta: f.nombre,
            icono: logo(f),
            sub: [
              t("restaurantes.cfoSucursales.renglon.pedidos", { n: entero(f.pedidos) }),
              f.ticket?.valor != null ? t("restaurantes.cfoSucursales.renglon.ticket", { monto: textoCifra(f.ticket, "centavos") }) : "",
              f.participacion?.valor != null ? textoCifra(f.participacion, "pct") : "",
            ].filter(Boolean).join(" · "),
            ...(f.atipicas.size > 0 ? { aviso: d.outliers.filter((o) => o.propertyId === f.id).map((o) => t("restaurantes.cfoSucursales.renglon.atipica", { metrica: ETIQUETA_METRICA[o.metrica], valor: valorMetrica(o.metrica, o.valor), mediana: valorMetrica(o.metrica, o.mediana) })).join(" · ") } : {}),
            valor: f.netaCentavos,
            texto: pesos(f.netaCentavos),
          }))}
          pie={<p className="flex justify-between border-t border-border py-3 text-ui font-semibold text-foreground" data-testid="sucursales-total"><span>{t("restaurantes.cfoSucursales.total")} · {t("restaurantes.cfoSucursales.renglon.pedidos", { n: entero(d.total.pedidos) })}</span><span className="tabular-nums">{pesos(d.total.netaCentavos)}</span></p>}
          tabla={
        <DataTable<FilaTabla>
          etiqueta={t("restaurantes.cfoSucursales.ladoALado")}
          filas={visibles}
          obtenerId={(f) => f.id}
          paginacion={false}
          vista="tabla"
          atributosFila={(f) => ({ "data-fila": f.id, "data-tipo": f.tipo })}
          vacio={{ titulo: t("restaurantes.cfoSucursales.sinVisibles"), mensaje: t("restaurantes.cfoSucursales.sinVisiblesMensaje") }}
          columnas={[
            { id: "nombre", encabezado: t("restaurantes.cfoSucursales.col.sucursal"), principal: true, celda: (f) => <span className={cn("flex items-center gap-2", f.tipo === "total" && "font-semibold")}>{f.posicion !== null ? <span className="w-4 shrink-0 text-xs font-semibold tabular-nums text-muted-foreground">{f.posicion}</span> : null}{f.tipo === "sucursal" ? logo(f) : null}<span>{f.nombre}</span></span> },
            { id: "pedidos", encabezado: t("restaurantes.cfoSucursales.col.pedidos"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (f) => entero(f.pedidos) },
            { id: "neta", encabezado: t("restaurantes.cfoSucursales.col.neta"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (f) => <>{f.tipo === "total" ? pesos(f.netaCentavos) : <CeldaConBarra valor={f.netaCentavos} max={max} texto={pesos(f.netaCentavos)} resaltada={f.posicion === 1} />}<Atipica visible={f.atipicas.has("netaCentavos")} /></> },
            { id: "part", encabezado: t("restaurantes.cfoSucursales.col.participacion"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (f) => (f.participacion ? textoCifra(f.participacion, "pct") : SIN_DATO) },
            { id: "ticket", encabezado: t("restaurantes.cfoSucursales.col.ticket"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (f) => <>{f.ticket ? textoCifra(f.ticket, "centavos") : SIN_DATO}<Atipica visible={f.atipicas.has("ticket")} /></> },
            { id: "desc", encabezado: t("restaurantes.cfoSucursales.col.descuento"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (f) => <>{f.descuento ? textoCifra(f.descuento, "pct") : SIN_DATO}<Atipica visible={f.atipicas.has("descuentoPct")} /></> },
            { id: "canc", encabezado: t("restaurantes.cfoSucursales.col.cancelacion"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (f) => <>{f.cancelacion ? textoCifra(f.cancelacion, "pct") : SIN_DATO}<Atipica visible={f.atipicas.has("cancelacionPct")} /></> },
            { id: "entrega", encabezado: t("restaurantes.cfoSucursales.col.entregaProm"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (f) => (f.entregaProm ? minutos(f.entregaProm.valor) : SIN_DATO) },
            { id: "p90", encabezado: t("restaurantes.cfoSucursales.col.entregaP90"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (f) => (f.entregaP90 && f.entregaProm?.valor != null ? minutos(f.entregaP90.valor) : SIN_DATO) },
            {
              id: "costo",
              encabezado: t("restaurantes.cfoSucursales.col.costoAgente"),
              alinear: "right",
              className: "whitespace-nowrap tabular-nums",
              celda: (f) => (f.costoPedido ? <span className="inline-flex items-center justify-end gap-1">{textoCifra(f.costoPedido, "centavos")}<ChipDeCifra cifra={f.costoPedido} /></span> : SIN_DATO),
            },
            {
              id: "tendencia",
              encabezado: t("restaurantes.cfoSucursales.col.tendencia"),
              ocultarEnTarjeta: true,
              celda: (f) =>
                f.tendencia.length > 1 ? (
                  <span className="block w-20" role="img" aria-label={t("restaurantes.cfoSucursales.tendenciaAria", { nombre: f.nombre, n: f.tendencia.length })}>
                    <SparklineConsola valores={f.tendencia} />
                  </span>
                ) : (
                  SIN_DATO
                ),
            },
          ]}
        />
          }
        />
        </div>
        <p className="px-[18px] py-3 text-xs text-muted-foreground" data-testid="leyenda-total">
          {t("restaurantes.cfoSucursales.totalSuma")}
          {d.noAsignado ? ` ${t("restaurantes.cfoSucursales.noAsignado", { monto: textoCifra(d.noAsignado.costoAgenteCentavos, "centavos") })}` : ""}
          {ocultas.size > 0 ? t("restaurantes.cfoSucursales.ocultas") : ""}
        </p>
        </div>
      </Tarjeta>
    </>
  );
}

function valorMetrica(m: MetricaOutlier, v: number): string {
  return m === "cancelacionPct" || m === "descuentoPct" ? porcentaje(v) : pesos(v);
}
