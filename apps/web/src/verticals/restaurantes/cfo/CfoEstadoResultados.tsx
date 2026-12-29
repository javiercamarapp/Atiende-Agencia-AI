// CFO-07 · pestaña Estado de resultados (P&L operativo): columnas por sucursal, «No asignado», Total y variación contra el comparativo.
// Cada línea lleva su chip de confianza (medido / estimado / capturado / SoftRestaurant). Una línea sin dato dice «Captura pendiente» y ofrece
// «Capturar costos» (solo owner/admin); el EBITDA solo aparece con TODAS las líneas con dato, si no dice «Incompleto: faltan …». Nunca 0 inventado.
import { useMemo, useState, type ReactNode } from "react";
import { SquarePen } from "lucide-react";
import { Settings2, TriangleAlert } from "@atiende/ui/iconos";
import type { Cifra, ColumnaPyl, Confianza, ConceptoCosto, LineaId, LineaPyl, EstadoResultadosVista, Granularidad } from "@atiende/domain-restaurantes/cfo";
import { Button, Cascada, ChartCard, CifraTexto, DataTable, PageContainer, Plegado, Rejilla, Selector, Tarjeta, etiquetasTraducidas, idiomaActivo, traductorActivo, useEntradaUnica, useI18n, useT } from "@atiende/ui";
import type { Clave, PasoCascada } from "@atiende/ui";
import { restaurantesCfoResultados } from "@atiende/ui/i18n/restaurantes/cfoResultados";
import { fetchEstadoResultados } from "./cfo-client.ts";
import { AjustesCfoDialogo } from "./AjustesCfoDialogo.tsx";
import { CapturaCostosDialogo, ORGANIZACION } from "./CapturaCostosDialogo.tsx";
import type { CfoPaginaProps } from "./contexto.ts";
import { ETIQUETA_CONFIANZA, SIN_DATO, etiquetaMes, pesos, nombreTitular, porcentaje, textoVariacion } from "./formato.ts";
import { AvisosCfo, CargaCfoVista, ChipConfianza, ChipDeCifra } from "./piezas.tsx";
import { etiquetaRango } from "./filtros-url.ts";
import { useCargaCfo } from "./use-carga-cfo.ts";
import { puedeEn } from "../lib/permisos.ts";

const tr = traductorActivo(restaurantesCfoResultados);
/** Nombre corto de cada linea en el idioma activo (cada lectura traduce). */
const NOMBRE_LINEA: Readonly<Record<LineaId, string>> = etiquetasTraducidas<LineaId>(
  ["ventas_brutas", "descuentos_promocion", "compensaciones", "ventas_netas", "iva_estimado", "ventas_netas_sin_iva", "costo_ventas", "utilidad_bruta", "costo_agente", "comision_terminal", "nomina", "renta", "servicios", "otros", "ebitda"],
  (id) => `restaurantes.cfoResultados.linea.${id}` as const,
  restaurantesCfoResultados,
);

/** Línea del P&L -> concepto que la alimenta (solo las capturables). */
const CONCEPTO_DE_LINEA: Readonly<Partial<Record<LineaId, ConceptoCosto>>> = {
  costo_ventas: "insumos",
  comision_terminal: "comision_terminal",
  nomina: "nomina",
  renta: "renta",
  servicios: "servicios",
  otros: "otros",
};
const DERIVADAS: ReadonlySet<LineaId> = new Set<LineaId>(["utilidad_bruta", "ebitda"]);
const SUBTOTALES: ReadonlySet<LineaId> = new Set<LineaId>(["ventas_netas", "ventas_netas_sin_iva", "utilidad_bruta", "ebitda"]);

/** El servidor nombra cada línea en español; con la consola en inglés se usa su nombre traducido. */
const nombreLinea = (id: LineaId, delServidor: string | undefined): string => (idiomaActivo() === "en" ? NOMBRE_LINEA[id] : (delServidor ?? NOMBRE_LINEA[id]));

const claveColumna = (c: ColumnaPyl): string => (c.clave === "sucursal" ? (c.propertyId ?? c.nombre) : c.clave);
const lista = (ids: readonly LineaId[]): string => ids.map((i) => NOMBRE_LINEA[i]).join(", ");

type TipoFila = "grupo" | "titular" | "linea" | "margen" | "memo" | "ratio";
type GrupoPyl = "ventas" | "costos" | "resultado" | "razones";
const LINEAS_VENTAS: ReadonlySet<LineaId> = new Set<LineaId>(["ventas_brutas", "descuentos_promocion", "compensaciones", "ventas_netas", "iva_estimado", "ventas_netas_sin_iva"]);
const grupoDe = (f: FilaPyl): GrupoPyl =>
  f.tipo === "memo" || f.tipo === "ratio" ? "razones" : f.tipo === "titular" || (f.lineaId && LINEAS_VENTAS.has(f.lineaId)) ? "ventas" : f.tipo === "margen" || (f.lineaId && DERIVADAS.has(f.lineaId)) ? "resultado" : "costos";
interface FilaPyl {
  readonly id: string;
  readonly tipo: TipoFila;
  readonly etiqueta: string;
  readonly lineaId?: LineaId;
  readonly celda: (c: ColumnaPyl) => ReactNode;
  /** Cifra de la fila en una columna: de aquí sale la marca «Estimado» / «Capturado», que va una sola vez junto al concepto. */
  readonly cifra?: (c: ColumnaPyl) => Cifra | null;
  readonly prorrateo?: (c: ColumnaPyl) => boolean;
  /** Variación del Total contra el comparativo (texto). */
  readonly variacion: string | null;
}

function celdaLinea(c: ColumnaPyl, l: LineaPyl | undefined): ReactNode {
  if (!l) return SIN_DATO;
  if (DERIVADAS.has(l.id)) {
    if (l.id === "ebitda" && c.incompleto.length > 0) return <span className="whitespace-nowrap text-warning" data-testid="ebitda-incompleto" title={tr("restaurantes.cfoResultados.incompletoFaltan", { lista: lista(c.incompleto) })}>{tr("restaurantes.cfoResultados.incompleto")}</span>;
    if (l.cifra.valor === null) return <span className="text-muted-foreground">{l.faltaCaptura ? tr("restaurantes.cfoResultados.incompletoCostoVentas") : SIN_DATO}</span>;
  } else if (l.faltaCaptura) {
    return <span className="whitespace-nowrap text-warning" data-testid="captura-pendiente">{tr("restaurantes.cfoResultados.capturaPendiente")}</span>;
  }
  if (l.cifra.valor === null) return <span title={l.nota ?? undefined}>{SIN_DATO}</span>;
  return (
    <span className="inline-flex items-center justify-end gap-1 whitespace-nowrap" title={l.nota ?? undefined}>
      <span className="tabular-nums">{pesos(l.cifra.valor)}</span>
    </span>
  );
}

/** Marcas de origen de una fila (sin «medido» ni «sin dato»), sin repetir: en cada celda serían ruido. */
function marcasDe(columnas: readonly ColumnaPyl[], cifra: (c: ColumnaPyl) => Cifra | null): Confianza[] {
  const vistas = columnas.map(cifra).filter((x): x is Cifra => x !== null && x.valor !== null && x.confianza !== "medido" && x.confianza !== "sin_dato");
  return [...new Set(vistas.map((x) => x.confianza))];
}

function variacionPct(actual: number | null, base: number | null): string | null {
  if (actual === null || base === null || base === 0) return null;
  return textoVariacion({ tipo: "pct", valor: Math.round(((actual - base) / Math.abs(base)) * 1000) / 10 });
}

/** Lo que queda (margen, utilidad, ganancia): en pérdida un «−3 %» no dice si va mejor o peor, así que se escribe. */
function variacionResultado(actual: number | null, base: number | null): string | null {
  if (actual === null || base === null || base === 0) return null;
  if (actual < 0 && base > 0) return tr("restaurantes.cfoResultados.pasoAPerdida");
  if (actual >= 0 && base < 0) return tr("restaurantes.cfoResultados.salioDePerdida");
  if (actual >= 0) return variacionPct(actual, base);
  const pct = Math.round(((actual - base) / base) * 1000) / 10;
  return pct === 0 ? variacionPct(actual, base) : tr(pct > 0 ? "restaurantes.cfoResultados.perdidaCrecio" : "restaurantes.cfoResultados.perdidaBajo", { pct: porcentaje(Math.abs(pct)) });
}

function construirFilas(d: EstadoResultadosVista, comparativo: EstadoResultadosVista | null): FilaPyl[] {
  const acumulado = d.estadoResultados.acumulado;
  const total = acumulado.columnas.find((c) => c.clave === "total");
  const totalBase = comparativo?.estadoResultados.acumulado.columnas.find((c) => c.clave === "total");
  const filas: FilaPyl[] = [];
  const variacionLinea = (id: LineaId): string | null => total?.lineas.find((l) => l.id === id)?.faltaCaptura ? null : (DERIVADAS.has(id) ? variacionResultado : variacionPct)(total?.lineas.find((l) => l.id === id)?.cifra.valor ?? null, totalBase?.lineas.find((l) => l.id === id)?.cifra.valor ?? null);

  filas.push({
    id: "titular",
    tipo: "titular",
    etiqueta: total ? nombreTitular(total.titular) : tr("restaurantes.cfoResultados.ventas"),
    celda: (c) => (
      <span className="inline-flex flex-col items-end">
        <span className="inline-flex items-center gap-1">
          <span className="tabular-nums">{pesos(c.titular.cifra.valor)}</span>
          <ChipDeCifra cifra={c.titular.cifra} mostrarMedido={c.titular.origen === "softrestaurant"} />
        </span>
        {c.titular.ventasAgenteMemo && c.titular.ventasAgenteMemo.valor !== null ? <span className="text-xs text-muted-foreground">{tr("restaurantes.cfoResultados.delAgente", { monto: pesos(c.titular.ventasAgenteMemo.valor) })}</span> : null}
      </span>
    ),
    variacion: null,
  });
  // Si el titular dice lo mismo que «Ventas netas» en todas las columnas, no se repite.
  const repetido = acumulado.columnas.every((c) => !c.titular.ventasAgenteMemo && c.titular.cifra.valor === (c.lineas.find((l) => l.id === "ventas_netas")?.cifra.valor ?? null));
  if (repetido) filas.pop();
  const ids = (total?.lineas ?? acumulado.columnas[0]?.lineas ?? []).map((l) => l.id);
  for (const id of ids) {
    filas.push({ id, tipo: "linea", lineaId: id, etiqueta: nombreLinea(id, total?.lineas.find((l) => l.id === id)?.etiqueta), cifra: (c) => { const l = c.lineas.find((x) => x.id === id); return l && !l.faltaCaptura ? l.cifra : null; }, prorrateo: (c) => { const l = c.lineas.find((x) => x.id === id); return Boolean(l?.estimadoPorProrrateo) && !l?.faltaCaptura; }, celda: (c) => celdaLinea(c, c.lineas.find((l) => l.id === id)), variacion: variacionLinea(id) });
  }
  filas.push({
    id: "margen",
    tipo: "margen",
    etiqueta: tr("restaurantes.cfoResultados.margenContribucion"),
    cifra: (c) => c.margenContribucion.cifra,
    celda: (c) => (
      <span className="inline-flex flex-wrap items-center justify-end gap-1" title={c.margenContribucion.parcial ? tr("restaurantes.cfoResultados.parcialFaltan", { lista: c.margenContribucion.faltan.join(", ") }) : undefined}>
        <span className="tabular-nums">{pesos(c.margenContribucion.cifra.valor)}</span>
        {c.margenContribucion.parcial && c.margenContribucion.cifra.valor !== null ? <span className="text-xs text-warning">{tr("restaurantes.cfoResultados.parcial")}</span> : null}
      </span>
    ),
    variacion: variacionResultado(total?.margenContribucion.cifra.valor ?? null, totalBase?.margenContribucion.cifra.valor ?? null),
  });
  const memo: Array<[string, (c: ColumnaPyl) => ColumnaPyl["memo"][keyof ColumnaPyl["memo"]]]> = [
    [tr("restaurantes.cfoResultados.memo.cortesias"), (c) => c.memo.cortesias],
    [tr("restaurantes.cfoResultados.memo.cancelaciones"), (c) => c.memo.cancelaciones],
    [tr("restaurantes.cfoResultados.memo.noRecogidos"), (c) => c.memo.noRecogidos],
    [tr("restaurantes.cfoResultados.memo.propinas"), (c) => c.memo.propinasTarjeta],
  ];
  memo.forEach(([etiqueta, f], i) =>
    filas.push({
      id: `memo-${i}`, tipo: "memo", etiqueta, cifra: (c) => { const v = f(c); return typeof v === "number" ? null : v; },
      celda: (c) => {
        const v = f(c);
        return typeof v === "number" || v === null ? SIN_DATO : <span className="inline-flex items-center justify-end gap-1"><span className="tabular-nums">{pesos(v.valor)}</span></span>;
      },
      variacion: null,
    }),
  );
  const ratios: Array<[Clave, (c: ColumnaPyl) => ColumnaPyl["ratios"][keyof ColumnaPyl["ratios"]], "pct" | "pesos"]> = [
    ["restaurantes.cfoResultados.ratio.margenBruto", (c) => c.ratios.margenBrutoPct, "pct"],
    ["restaurantes.cfoResultados.ratio.foodCost", (c) => c.ratios.foodCostPct, "pct"],
    ["restaurantes.cfoResultados.ratio.primeCost", (c) => c.ratios.primeCostPct, "pct"],
    ["restaurantes.cfoResultados.ratio.costoAgente", (c) => c.ratios.costoAgentePct, "pct"],
    ["restaurantes.cfoResultados.margenContribucion", (c) => c.ratios.margenContribucionPct, "pct"],
    ["restaurantes.cfoResultados.ratio.equilibrio", (c) => c.ratios.puntoEquilibrio, "pesos"],
  ];
  ratios.forEach(([clave, f, tipo], i) =>
    filas.push({
      id: `ratio-${i}`, tipo: "ratio", etiqueta: tipo === "pct" ? tr("restaurantes.cfoResultados.razon", { etiqueta: tr(clave) }) : tr(clave), cifra: f,
      celda: (c) => <span className="inline-flex items-center justify-end gap-1"><span className="tabular-nums">{tipo === "pct" ? porcentaje(f(c).valor) : pesos(f(c).valor)}</span></span>,
      variacion: null,
    }),
  );
  return filas;
}

/** Ventas sin IVA → insumos → agente → terminal → margen, con las líneas del Total tal como llegan. */
function pasosMargen(c: ColumnaPyl, capturarNomina: ReactNode): PasoCascada[] {
  const paso = (id: LineaId, clave: Clave, tipo: PasoCascada["tipo"]): PasoCascada => {
    const l = c.lineas.find((x) => x.id === id);
    return { etiqueta: tr(clave), valor: l && !l.faltaCaptura ? l.cifra.valor : null, tipo, ...(l?.faltaCaptura ? { textoSinDato: tr("restaurantes.cfoResultados.capturaPendiente") } : {}) };
  };
  return [
    paso("ventas_netas_sin_iva", "restaurantes.cfoResultados.paso.ventas", "total"),
    paso("costo_ventas", "restaurantes.cfoResultados.paso.insumos", "resta"),
    paso("costo_agente", "restaurantes.cfoResultados.paso.agente", "resta"),
    paso("comision_terminal", "restaurantes.cfoResultados.paso.terminal", "resta"),
    { etiqueta: tr("restaurantes.cfoResultados.margenContribucion"), valor: c.margenContribucion.cifra.valor, tipo: "total" },
    // La nómina no entra en el margen: va después, como el hueco que falta para saber la ganancia. Ya capturada vive en la tabla.
    ...(c.lineas.find((x) => x.id === "nomina")?.faltaCaptura ? [{ etiqueta: tr("restaurantes.cfoResultados.paso.nomina"), valor: null, tipo: "resta" as const, textoSinDato: tr("restaurantes.cfoResultados.faltaCapturar"), hueco: capturarNomina ?? <></> }] : []),
  ];
}

async function cargarConComparativo(props: CfoPaginaProps, granularidad: Granularidad): Promise<{ readonly d: EstadoResultadosVista; readonly comparativo: EstadoResultadosVista | null }> {
  const d = await fetchEstadoResultados(props.api, props.filtros, granularidad);
  const { comparadoDesde, comparadoHasta } = d.periodo;
  if (!comparadoDesde || !comparadoHasta) return { d, comparativo: null };
  try {
    // Mismo estado de resultados sobre el rango comparado (el API devuelve ese rango en `periodo`): la variación se calcula contra lo que el servidor midió.
    return { d, comparativo: await fetchEstadoResultados(props.api, { ...props.filtros, desde: comparadoDesde, hasta: comparadoHasta }, granularidad) };
  } catch {
    return { d, comparativo: null };
  }
}

export function CfoEstadoResultados(props: CfoPaginaProps) {
  const { api, filtros, role, alcance } = props;
  const t = useT(restaurantesCfoResultados);
  const [granularidad, setGranularidad] = useState<Granularidad>("mes");
  const [captura, setCaptura] = useState<{ readonly concepto?: ConceptoCosto; readonly ambito?: string } | null>(null);
  const [ajustes, setAjustes] = useState(false);
  const clave = `${filtros.desde}|${filtros.hasta}|${filtros.sucursales?.join(",") ?? ""}|${filtros.comparar}`;
  const { carga, recargando, recargar } = useCargaCfo(() => cargarConComparativo(props, granularidad), [clave, granularidad, api.propertyId, api.token]);
  const carga0 = carga;
  // Sin la migración de captura (bloques.captura === false) no hay dónde guardar, y mientras carga o si falla no está confirmado: la acción solo aparece con la captura confirmada.
  const capturaDisponible = carga0.estado === "listo" && carga0.datos.d.bloques.captura !== false;
  const puedeCapturar = puedeEn(role, "cfo.capturar") && capturaDisponible;

  return (
    <PageContainer padding="none" aria-busy={recargando} data-testid="cfo-pyl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <label htmlFor="pyl-granularidad" className="text-xs text-muted-foreground">
            {t("restaurantes.cfoResultados.detallePor")}
          </label>
          <Selector id="pyl-granularidad" size="sm" value={granularidad} onChange={(e) => setGranularidad(e.target.value as Granularidad)} wrapperClassName="w-32" data-testid="pyl-granularidad">
            <option value="mes">{t("restaurantes.cfoResultados.mes")}</option>
            <option value="semana">{t("restaurantes.cfoResultados.semana")}</option>
            <option value="dia">{t("restaurantes.cfoResultados.dia")}</option>
          </Selector>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {puedeCapturar && (
            <Button type="button" size="sm" className="gap-1.5" onClick={() => setCaptura({})} data-testid="capturar-costos">
              <SquarePen className="size-3.5" aria-hidden="true" />
              {t("restaurantes.cfoResultados.capturarCostos")}
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setAjustes(true)} data-testid="abrir-ajustes">
            <Settings2 className="size-3.5" aria-hidden="true" />
            {t("restaurantes.cfoResultados.ajustes")}
          </Button>
        </div>
      </div>

      <CargaCfoVista carga={carga} onReintentar={recargar} etiqueta={t("restaurantes.cfoResultados.cargando")}>
        {({ d, comparativo }) => <Contenido d={d} comparativo={comparativo} puedeCapturar={puedeCapturar} porSucursal={filtros.vista === "sucursal"} onCapturar={(c) => setCaptura(c)} />}
      </CargaCfoVista>

      {puedeCapturar && (
        <CapturaCostosDialogo
          abierto={captura !== null}
          onCerrar={() => setCaptura(null)}
          api={api}
          sucursales={alcance.sucursales}
          puedeOrganizacion={alcance.organizacionCompleta}
          mesInicial={`${filtros.hasta.slice(0, 7)}-01`}
          {...(captura?.concepto ? { conceptoInicial: captura.concepto } : {})}
          {...(captura?.ambito ? { ambitoInicial: captura.ambito } : {})}
          onGuardado={recargar}
        />
      )}
      <AjustesCfoDialogo abierto={ajustes} onCerrar={() => setAjustes(false)} api={api} onGuardado={recargar} />
    </PageContainer>
  );
}

/** «Estimado» se marca con un asterisco (la leyenda lo explica); los demás orígenes conservan su etiqueta. */
function Marca({ confianza }: { readonly confianza: Confianza }) {
  if (confianza !== "estimado") return <span className="ml-1.5"><ChipConfianza confianza={confianza} /></span>;
  return (
    <span data-testid="chip-confianza" data-confianza="estimado" className="ml-0.5 font-semibold text-warning" title={ETIQUETA_CONFIANZA.estimado}>
      <span aria-hidden="true">*</span>
      <span className="sr-only">{ETIQUETA_CONFIANZA.estimado}</span>
    </span>
  );
}

function Contenido({ d, comparativo, puedeCapturar, porSucursal, onCapturar }: { readonly d: EstadoResultadosVista; readonly comparativo: EstadoResultadosVista | null; readonly puedeCapturar: boolean; readonly porSucursal: boolean; readonly onCapturar: (c: { concepto: ConceptoCosto; ambito?: string }) => void }) {
  const { t, idioma } = useI18n(restaurantesCfoResultados);
  const er = d.estadoResultados;
  const columnas = er.acumulado.columnas;
  // `idioma` en las dependencias: las etiquetas de las filas se traducen al construirlas.
  const filas = useMemo(() => construirFilas(d, comparativo), [d, comparativo, idioma]);
  const agrupadas = (["ventas", "costos", "resultado"] as const).flatMap((g): FilaPyl[] => {
    const deGrupo = filas.filter((f) => grupoDe(f) === g);
    return deGrupo.length === 0 ? [] : [{ id: `grupo-${g}`, tipo: "grupo", etiqueta: t(`restaurantes.cfoResultados.grupo.${g}`), celda: () => null, variacion: "" }, ...deGrupo];
  });
  const razones = filas.filter((f) => grupoDe(f) === "razones");
  const total = columnas.find((c) => c.clave === "total");
  const sinColumnas = columnas.length === 0;
  // «Total»: solo el conjunto. «Por sucursal»: el conjunto primero y luego cada sucursal.
  const visibles = [...columnas.filter((c) => c.clave === "total"), ...(porSucursal || !total ? columnas.filter((c) => c.clave !== "total") : [])];

  // Dónde falta cada línea capturable (para abrir la captura ya apuntando a la sucursal correcta).
  function primerAmbitoPendiente(id: LineaId): string | undefined {
    const col = columnas.find((c) => c.clave !== "total" && c.lineas.find((l) => l.id === id)?.faltaCaptura);
    if (!col) return undefined;
    return col.clave === "no_asignado" ? ORGANIZACION : (col.propertyId ?? undefined);
  }
  const pendienteEnAlgunaColumna = (id: LineaId): boolean => columnas.some((c) => c.lineas.find((l) => l.id === id)?.faltaCaptura);

  const capturarLinea = (id: LineaId, concepto: ConceptoCosto) => {
    const ambito = primerAmbitoPendiente(id);
    onCapturar({ concepto, ...(ambito ? { ambito } : {}) });
  };
  const margen = total?.margenContribucion.cifra.valor ?? null;
  const { animar } = useEntradaUnica("cfo.resultados.cascada");

  const variacionDisponible = comparativo !== null;
  const periodos = er.periodos.slice(-24);

  return (
    <>
      <AvisosCfo vista={d} />
      {total && (
        <Rejilla cols="g21">
          <Tarjeta titulo={t("restaurantes.cfoResultados.cascadaTitulo")}>
            {margen !== null && (
              <div className="mb-3">
                <p className="text-[15px] font-semibold leading-snug tracking-[-.3px] text-foreground" data-testid="pyl-titular">
                  {t(margen < 0 ? "restaurantes.cfoResultados.titular.perdida" : "restaurantes.cfoResultados.titular.ganancia", { monto: pesos(Math.abs(margen)) })}
                </p>
                <p className="text-xs text-muted-foreground">{t("restaurantes.cfoResultados.titular.nota")}</p>
              </div>
            )}
            <Cascada
              pasos={pasosMargen(
                total,
                puedeCapturar ? (
                  <Button type="button" size="sm" variant="outline" aria-label={t("restaurantes.cfoResultados.capturarCostosDe", { linea: NOMBRE_LINEA.nomina })} data-testid="cascada-capturar-nomina" onClick={() => capturarLinea("nomina", "nomina")}>
                    {t("restaurantes.cfoResultados.capturarCostos")}
                  </Button>
                ) : null,
              )}
              conectores
              lados
              animar={animar}
              formato={pesos} sinDatos={t("restaurantes.cfoResultados.cascadaSinDatos")} />
            {total.margenContribucion.parcial && total.margenContribucion.cifra.valor !== null && (
              <p className="mt-2 text-xs text-warning">{t("restaurantes.cfoResultados.parcialFaltan", { lista: total.margenContribucion.faltan.join(", ") })}</p>
            )}
          </Tarjeta>
          <Tarjeta titulo={t("restaurantes.cfoResultados.linea.ebitda")}>
            {total.incompleto.length > 0 ? (
              <div data-testid="pyl-incompleto" className="space-y-1.5">
                <p className="flex items-center gap-2 font-semibold text-warning">
                  <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
                  {t("restaurantes.cfoResultados.ebitdaIncompleto", { lista: lista(total.incompleto) })}
                </p>
                <p className="text-ui">{t("restaurantes.cfoResultados.ebitdaIncompletoMensaje")}</p>
              </div>
            ) : (
              <p className="kpi-v">
                <CifraTexto texto={pesos(total.lineas.find((l) => l.id === "ebitda")?.cifra.valor)} />
              </p>
            )}
            {total.notas.length > 0 && (
              <ul className="m-0 mt-3 list-none space-y-0.5 border-t border-border p-0 pt-3 text-xs text-muted-foreground">
                {total.notas.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </Tarjeta>
        </Rejilla>
      )}
      <ChartCard titulo={t("restaurantes.cfoResultados.titulo")} subtitulo={`${t("restaurantes.cfoResultados.subtitulo", { rango: etiquetaRango(er.rango.desde, er.rango.hasta) })}${variacionDisponible ? "" : t("restaurantes.cfoResultados.sinComparacion")}`} tamano="S">
        {sinColumnas ? (
          <p role="status" className="py-6 text-center text-xs text-faint">
            {t("restaurantes.cfoResultados.sinSucursales")}
          </p>
        ) : (
          <DataTable<FilaPyl>
            etiqueta={t("restaurantes.cfoResultados.tabla")}
            {...(porSucursal ? {} : { className: "[&_table]:min-w-0" }) /* tres columnas caben en el teléfono: el total siempre a la vista */}
            filas={agrupadas}
            obtenerId={(f) => f.id}
            paginacion={false}
            vista="tabla"
            atributosFila={(f) => ({ "data-linea": f.lineaId ?? f.id, "data-tipo": f.tipo })}
            columnas={[
              {
                id: "concepto",
                encabezado: t("restaurantes.cfoResultados.concepto"),
                principal: true,
                celda: (f) => {
                  if (f.tipo === "grupo") return <span className="text-xs font-semibold text-muted-foreground">{f.etiqueta}</span>;
                  const concepto = f.lineaId ? CONCEPTO_DE_LINEA[f.lineaId] : undefined;
                  const necesita = f.lineaId !== undefined && concepto !== undefined && pendienteEnAlgunaColumna(f.lineaId);
                  return (
                    <span className="inline-flex w-36 flex-wrap whitespace-normal sm:w-auto sm:min-w-48 items-center gap-x-2 gap-y-1">
                      <span className={f.tipo === "margen" || (f.lineaId && SUBTOTALES.has(f.lineaId)) ? "font-semibold" : undefined}>
                        {f.etiqueta}
                        {f.cifra && marcasDe(visibles, f.cifra).map((c) => <Marca key={c} confianza={c} />)}
                      </span>
                      {f.prorrateo !== undefined && visibles.some(f.prorrateo) && <span className="text-xs text-muted-foreground">{t("restaurantes.cfoResultados.prorrateo")}</span>}
                      {necesita && puedeCapturar && f.lineaId && concepto ? (
                        <Button type="button" size="sm" variant="outline" aria-label={t("restaurantes.cfoResultados.capturarCostosDe", { linea: NOMBRE_LINEA[f.lineaId] })} onClick={() => capturarLinea(f.lineaId as LineaId, concepto)}>
                          {t("restaurantes.cfoResultados.capturarCostos")}
                        </Button>
                      ) : null}
                    </span>
                  );
                },
              },
              ...visibles.flatMap((c) => [{
                id: claveColumna(c),
                encabezado: c.clave === "no_asignado" ? t("restaurantes.cfoResultados.noAsignado") : c.nombre,
                alinear: "right" as const,
                className: c.clave === "total" ? "font-semibold" : undefined,
                celda: (f: FilaPyl) => (c.clave === "total" && variacionDisponible && f.variacion ? <><span className="block">{f.celda(c)}</span><span className="block text-xs font-normal text-muted-foreground sm:hidden" aria-hidden="true">{f.variacion}</span></> : f.celda(c)),
              }, ...(variacionDisponible && c.clave === "total" ? [{ id: "variacion", encabezado: t("restaurantes.cfoResultados.variacionTotal"), alinear: "right" as const, className: "hidden tabular-nums sm:table-cell", celda: (f: FilaPyl) => (f.variacion === null ? SIN_DATO : f.variacion) }] : [])]),
            ]}
          />
        )}
        <p className="mt-2 text-xs text-muted-foreground">{t("restaurantes.cfoResultados.leyenda", { sinDato: SIN_DATO })}</p>
      </ChartCard>

      {!sinColumnas && (
        <Tarjeta variante="flush" etiqueta={t("restaurantes.cfoResultados.razones")}>
          <Plegado titulo={t("restaurantes.cfoResultados.razones")} cuenta={razones.length}>
            <DataTable<FilaPyl>
              etiqueta={t("restaurantes.cfoResultados.razones")}
              {...(porSucursal ? {} : { className: "[&_table]:min-w-0" })}
              filas={razones}
              obtenerId={(f) => f.id}
              paginacion={false}
              vista="tabla"
              atributosFila={(f) => ({ "data-linea": f.id, "data-tipo": f.tipo })}
              columnas={[
                {
                  id: "concepto",
                  encabezado: t("restaurantes.cfoResultados.concepto"),
                  principal: true,
                  celda: (f) => (
                    <>
                      {f.etiqueta}{f.cifra && marcasDe(visibles, f.cifra).map((c) => <Marca key={c} confianza={c} />)}
                    </>
                  ),
                },
                ...visibles.map((c) => ({ id: claveColumna(c), encabezado: c.clave === "no_asignado" ? t("restaurantes.cfoResultados.noAsignado") : c.nombre, alinear: "right" as const, celda: (f: FilaPyl) => f.celda(c) })),
              ]}
            />
          </Plegado>
        </Tarjeta>
      )}

      {periodos.length > 1 && total && (
        <ChartCard titulo={t(d.estadoResultados.granularidad === "mes" ? "restaurantes.cfoResultados.totalPorMes" : d.estadoResultados.granularidad === "semana" ? "restaurantes.cfoResultados.totalPorSemana" : "restaurantes.cfoResultados.totalPorDia")} subtitulo={er.periodos.length > 24 ? t("restaurantes.cfoResultados.ultimos24", { n: er.periodos.length }) : undefined} tamano="S">
          <DataTable<{ readonly id: LineaId; readonly etiqueta: string }>
            etiqueta={t("restaurantes.cfoResultados.porPeriodo")}
            filas={(periodos[0]?.columnas.find((c) => c.clave === "total")?.lineas ?? []).map((l) => ({ id: l.id, etiqueta: nombreLinea(l.id, l.etiqueta) }))}
            obtenerId={(f) => f.id}
            paginacion={false}
            vista="tabla"
            columnas={[
              { id: "linea", encabezado: t("restaurantes.cfoResultados.concepto"), principal: true, celda: (f) => f.etiqueta },
              ...periodos.map((p) => ({
                id: p.clave,
                encabezado: /^\d{4}-\d{2}$/.test(p.clave) ? etiquetaMes(p.clave) : p.clave,
                alinear: "right" as const,
                celda: (f: { readonly id: LineaId }) => {
                  const col = p.columnas.find((c) => c.clave === "total");
                  return col ? celdaLinea(col, col.lineas.find((l) => l.id === f.id)) : SIN_DATO;
                },
              })),
            ]}
          />
        </ChartCard>
      )}
    </>
  );
}
