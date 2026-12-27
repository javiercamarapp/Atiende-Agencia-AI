// Kit de graficas de la consola, portado de Likida (`admin/charts.tsx` y `admin/ui/graficas.tsx`): SVG/CSS
// plano, sin libreria nueva, monocromo (el dato en `--primary`, lo recesivo en `--muted-foreground`), linea
// de 2 px, gridlines hairline, interactividad con `:hover` puro de CSS.
//
// Regla "nunca inventar una cifra": TODAS reciben sus datos por props (la pagina los trae de su endpoint).
// Sin datos no se dibuja una grafica plana de relleno: se pinta un aviso honesto (`sinDatos`). Con una sola
// categoria la dona ocupa el anillo completo; con total 0 dice que no hay nada que repartir.
import { cn } from "../lib/utils";
import { Anillo, Barras, BarrasH, Leyenda, Linea } from "./graficas-dibujo";
import { useT } from "../i18n/proveedor";
import { graficas } from "../i18n/mensajes/graficas.ts";
import type { Traductor } from "../i18n/traducir";
import { conPct, resolverFormato, type FormatoPreset } from "../lib/formato-preset";

export interface PuntoSerie {
  /** Fecha ISO `AAAA-MM-DD` (la etiqueta del eje es `MM-DD`). */
  readonly dia: string;
  readonly valor: number;
}

const TRAZO = "hsl(var(--primary))";

function SinDatos({ texto, className }: { texto?: string; className?: string }) {
  const t = useT(graficas);
  return (
    <p role="status" data-testid="grafica-sin-datos" className={cn("py-6 text-center text-xs text-faint", className)}>
      {texto ?? t("graficas.sinDatos")}
    </p>
  );
}

// ---- SparklineConsola y tendencia ---------------------------------------------------

/**
 * `width="100%"` + viewBox, NUNCA un ancho fijo en px: un ancho fijo dentro de un flex angosto (la tarjeta
 * de KPI) empuja el trazo fuera de la tarjeta. Con menos de 2 puntos no hay serie que trazar y no se pinta.
 */
export function SparklineConsola({ valores, alto = 24 }: { valores: readonly number[]; alto?: number }) {
  const ANCHO_VB = 100;
  if (valores.length < 2) return null;
  const max = Math.max(...valores);
  const min = Math.min(...valores);
  const rango = max - min || 1;
  // Margen a los lados: el punto final salía cortado por la orilla.
  const MARGEN = 4;
  const paso = (ANCHO_VB - 2 * MARGEN) / (valores.length - 1);
  const puntos = valores.map((v, i) => [MARGEN + i * paso, alto - 2 - ((v - min) / rango) * (alto - 4)] as const);
  const d = puntos.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const [ux, uy] = puntos[puntos.length - 1]!;
  return (
    <svg data-testid="sparkline" width="100%" height={alto} viewBox={`0 0 ${ANCHO_VB} ${alto}`} preserveAspectRatio="none" className="block" aria-hidden="true">
      <path d={d} fill="none" stroke={TRAZO} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" opacity={0.5} vectorEffect="non-scaling-stroke" />
      {/* Trazo de longitud cero: punto redondo aunque el SVG se estire. */}
      <path d={`M${ux},${uy}h0`} stroke={TRAZO} strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Variacion porcentual contra los 7 dias previos. `null` = no hay historia suficiente (se dice, no se inventa un 0 %). */
export function Tendencia({ valor }: { valor: number | null }) {
  if (valor === null) return <span className="block truncate text-xs text-muted-foreground">sin historia suficiente</span>;
  const sube = valor >= 0;
  return (
    <span className={cn("block truncate text-xs font-medium", sube ? "text-success" : "text-destructive")} title={`${sube ? "+" : ""}${conPct(valor)} vs los 7 días previos`}>
      <span >
        {sube ? "↑" : "↓"} {conPct(Math.abs(valor))}
      </span>
      <span className="font-normal text-muted-foreground"> · 7d</span>
    </span>
  );
}

// ---- Area -----------------------------------------------------------------------

/** Desde cuantos puntos una serie diaria se agrupa por semana (90 dias = un trimestre). */
export const UMBRAL_AGRUPAR_SEMANA = 90;

/**
 * Suma los valores de una serie diaria en cubetas de 7 dias ancladas al FINAL (la ultima cubeta es una
 * semana completa que termina en el ultimo dia). SUMA, no promedia: la suma de la semana es una cifra real
 * que se puede cruzar; un promedio no aparece en ninguna parte de la base. Cada cubeta lleva su primer dia.
 */
export function agruparPorSemana(datos: readonly PuntoSerie[]): PuntoSerie[] {
  const cubetas: PuntoSerie[] = [];
  for (let fin = datos.length; fin > 0; fin -= 7) {
    const ini = Math.max(0, fin - 7);
    const tanda = datos.slice(ini, fin);
    cubetas.unshift({ dia: tanda[0]!.dia, valor: tanda.reduce((s, d) => s + d.valor, 0) });
  }
  return cubetas;
}

export interface AreaChartSimpleProps {
  readonly datos: readonly PuntoSerie[];
  readonly etiquetaValor: (v: number) => string;
  /** Periodo anterior como linea punteada gris, a la MISMA escala. Solo con la serie real; nunca se sintetiza. */
  readonly comparativa?: readonly PuntoSerie[];
  readonly etiquetaComparativa?: string;
  readonly sinDatos?: string;
}

/** `2026-12-09` se rotula «9/12» (día/mes, como en México); otro texto pasa igual. */
function diaCorto(dia: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(dia);
  return m ? `${Number(m[2])}/${Number(m[1])}` : dia;
}

/** Lo que la grafica dice, en una frase: extremos y maximo con su etiqueta. */
function resumenSerie(t: Traductor, tipo: string, datos: readonly PuntoSerie[], formato: (v: number) => string): string {
  const mayor = datos.reduce((a, b) => (b.valor > a.valor ? b : a));
  const fin = datos[datos.length - 1]!;
  return t("graficas.serie.aria", { tipo, ini: formato(datos[0]!.valor), iniDia: datos[0]!.dia, fin: formato(fin.valor), finDia: fin.dia, max: formato(mayor.valor), maxDia: mayor.dia });
}

/** Una metrica en el tiempo, un solo eje. */
export function AreaChartSimple({ datos: crudos, etiquetaValor, comparativa, etiquetaComparativa, sinDatos }: AreaChartSimpleProps) {
  const t = useT(graficas);
  if (crudos.length === 0 || crudos.every((d) => d.valor === 0)) return <SinDatos texto={sinDatos} />;
  // Por encima del trimestre se agrupa por semana y el rotulo lo DICE. La comparativa, con el mismo criterio.
  const agrupada = crudos.length > UMBRAL_AGRUPAR_SEMANA;
  const datos = agrupada ? agruparPorSemana(crudos) : crudos;
  const comp = comparativa && comparativa.length > 1 ? (agrupada ? agruparPorSemana(comparativa) : comparativa) : undefined;
  return (
    <div data-testid="area-chart">
      {agrupada && (
        <p data-testid="area-agrupada" className="muted sm">
          {t("graficas.serie.semanas", { n: datos.length })}
        </p>
      )}
      <Linea valores={datos.map((d) => d.valor)} etiquetas={datos.map((d) => diaCorto(d.dia))} comparativa={comp?.map((d) => d.valor)} formato={etiquetaValor} alto={200} aria={resumenSerie(t, t("graficas.serie.linea"), datos, etiquetaValor)} />
      {comp ? (
        <p className="leyenda">
          <span><i style={{ background: "var(--serie-1)" }} />{t("graficas.serie.actual")}</span>
          <span><i style={{ background: "var(--serie-2)" }} />{etiquetaComparativa ?? t("graficas.serie.anterior")}</span>
        </p>
      ) : null}
    </div>
  );
}

// ---- Barras ---------------------------------------------------------------------

export interface BarChartSimpleProps {
  readonly datos: readonly PuntoSerie[];
  readonly etiquetaValor?: (v: number) => string;
  readonly alto?: number;
  readonly sinDatos?: string;
  /** Índice de la barra con acento (el mejor día, hoy); las demás van en tono claro. */
  readonly hi?: number;
}

/** Una magnitud por dia. */
export function BarChartSimple({ datos, etiquetaValor = (v) => String(v), alto = 150, sinDatos, hi }: BarChartSimpleProps) {
  const t = useT(graficas);
  if (datos.length === 0 || datos.every((d) => d.valor === 0)) return <SinDatos texto={sinDatos} />;
  return (
    <div data-testid="bar-chart">
      <Barras valores={datos.map((d) => d.valor)} etiquetas={datos.map((d) => diaCorto(d.dia))} formato={etiquetaValor} alto={Math.max(alto, 120)} hi={hi} aria={resumenSerie(t, t("graficas.serie.barras"), datos, etiquetaValor)} />
    </div>
  );
}

// ---- Dona -----------------------------------------------------------------------

export interface DonaSegmento {
  readonly etiqueta: string;
  readonly valor: number;
  readonly color?: string;
}

/** Reparto de un total: anillo con su leyenda al lado. */
/** `formato` = la cantidad en su unidad; sin el, la leyenda y el globo dicen solo el porcentaje (nunca un numero crudo). `nombrarMayor` = dice al centro de quien es el porcentaje. */
export function Dona({ segmentos, formato, sinDatos, nombrarMayor = false }: { segmentos: readonly DonaSegmento[]; formato?: (v: number) => string; sinDatos?: string; nombrarMayor?: boolean }) {
  const total = segmentos.reduce((s, x) => s + x.valor, 0);
  if (segmentos.length === 0 || total <= 0) return <SinDatos texto={sinDatos} />;
  const mayor = segmentos.reduce((a, b) => (b.valor > a.valor ? b : a));
  const texto = formato ?? ((v: number) => conPct(Math.round((v / total) * 100)));
  return (
    <div data-testid="dona" className="row dona-fila min-w-0">
      <Anillo partes={segmentos} centro={conPct(Math.round((mayor.valor / total) * 100))} centroNota={nombrarMayor ? mayor.etiqueta : undefined} aria={`Gráfica de dona. ${segmentos.map((x) => `${x.etiqueta}: ${texto(x.valor)}`).join("; ")}.`} formato={texto} />
      <Leyenda partes={segmentos} formato={texto} />
    </div>
  );
}

// ---- Barras horizontales ----------------------------------------------------------

export interface HBarsProps {
  readonly datos: readonly { readonly etiqueta: string; readonly valor: number }[];
  readonly formato?: FormatoPreset;
  readonly sinDatos?: string;
}

/** Barras horizontales: comparar categorias. */
export function HBars({ datos, formato = "numero", sinDatos }: HBarsProps) {
  if (datos.length === 0) return <SinDatos texto={sinDatos} />;
  return (
    <div data-testid="hbars">
      <BarrasH filas={datos} formato={resolverFormato(formato)} />
    </div>
  );
}
