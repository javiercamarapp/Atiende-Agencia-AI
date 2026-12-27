// Graficas inline del Copiloto en SVG propio (sin libreria de graficas). Las elige el CATALOGO (bloque.chart) y los
// datos vienen del bloque que armo el servidor: aqui no hay datos propios. Si el bloque no alcanza para dibujar lo que
// pide (columna inexistente, valores no numericos, una sola observacion en una linea...), `planGrafica` devuelve null y
// el mensaje muestra la tabla en lugar de inventar una grafica. Linea y barras son las MISMAS de Estadisticas (graficas-dibujo).
import type { ReactNode } from "react";
import { Card, CardContent } from "../ui/card";
import { useFormatos } from "../../i18n/useFormatos";
import { Barras as BarrasDibujo, BarrasH, Linea as LineaDibujo } from "../graficas-dibujo";
import { formatoCelda } from "./formato";
import { traductorCopiloto, useIdiomaCopiloto, type TraducirCopiloto } from "./idioma";
import type { Idioma } from "../../lib/idioma";
import type { CopilotoBloque, CopilotoCelda, CopilotoColumna, CopilotoColumnaTipo } from "./tipos";

const ACENTO = "hsl(var(--copiloto-acento, 224 76% 48%))";

export const MAX_BARRAS = 12;
export const MAX_SEGMENTOS_DONA = 6;
export const UMBRAL_SEMANAL = 90;
export const MAX_KPI = 4;
/** Traductor por omision (espanol) de las funciones puras: quien pinta pasa el del idioma activo. */
const ES: TraducirCopiloto = traductorCopiloto("es");

export interface Punto {
  readonly etiqueta: string;
  readonly valor: number;
}

export interface Segmento extends Punto {
  readonly porcentaje: number;
}

export interface ItemKpi {
  readonly etiqueta: string;
  readonly texto: string;
}

export type PlanGrafica =
  | { readonly tipo: "bar"; readonly puntos: readonly Punto[]; readonly horizontal: boolean; readonly omitidos: number; readonly kind: CopilotoColumnaTipo }
  | { readonly tipo: "line"; readonly puntos: readonly Punto[]; readonly agrupadoPorSemana: boolean; readonly kind: CopilotoColumnaTipo }
  | { readonly tipo: "donut"; readonly segmentos: readonly Segmento[]; readonly total: number; readonly agrupados: boolean; readonly kind: CopilotoColumnaTipo }
  | { readonly tipo: "kpi"; readonly items: readonly ItemKpi[] };

function finito(v: CopilotoCelda | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function columna(b: CopilotoBloque, key: string): CopilotoColumna | undefined {
  return b.columns.find((c) => c.key === key);
}

const NUMERICAS: ReadonlySet<CopilotoColumnaTipo> = new Set(["integer", "mxn", "percent", "decimal"]);

/** Puntos (etiqueta, valor) de las filas con valor numerico finito. Una fila sin valor no se dibuja (no se inventa un 0). */
function puntosDe(b: CopilotoBloque, xKey: string, yKey: string): { puntos: Punto[]; crudos: Array<{ x: string; y: number }>; kind: CopilotoColumnaTipo } | null {
  const cx = columna(b, xKey);
  const cy = columna(b, yKey);
  if (!cx || !cy || !NUMERICAS.has(cy.kind)) return null;
  const crudos: Array<{ x: string; y: number }> = [];
  const puntos: Punto[] = [];
  for (const r of b.rows) {
    const y = r[cy.key];
    if (!finito(y)) continue;
    const x = r[cx.key] ?? null;
    crudos.push({ x: typeof x === "string" ? x : String(x ?? ""), y });
    puntos.push({ etiqueta: formatoCelda(cx.kind, x), valor: y });
  }
  return { puntos, crudos, kind: cy.kind };
}

const FECHA = /^(\d{4})-(\d{2})-(\d{2})/;

/** Lunes (yyyy-mm-dd, UTC) de la semana de una fecha yyyy-mm-dd. */
export function lunesDe(fecha: string): string | null {
  const m = FECHA.exec(fecha);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  const dif = (d.getUTCDay() + 6) % 7;
  return new Date(t - dif * 86_400_000).toISOString().slice(0, 10);
}

/** Con mas de 90 puntos y fechas ISO, agrupa por semana: suma las magnitudes aditivas (MXN, enteros) y promedia el resto. */
export function agruparPorSemana(crudos: ReadonlyArray<{ x: string; y: number }>, kind: CopilotoColumnaTipo, t: TraducirCopiloto = ES): Punto[] | null {
  const por = new Map<string, number[]>();
  for (const c of crudos) {
    const lunes = lunesDe(c.x);
    if (!lunes) return null;
    por.set(lunes, [...(por.get(lunes) ?? []), c.y]);
  }
  const aditivo = kind === "mxn" || kind === "integer";
  return [...por.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([lunes, vs]) => {
      const suma = vs.reduce((a, b) => a + b, 0);
      return { etiqueta: t("semana", { f: lunes }), valor: aditivo ? suma : suma / vs.length };
    });
}

/** Decide que dibujar. null = no hay con que: se muestra la tabla. `t` traduce las etiquetas que arma la grafica («Sem.», «Otros»). */
export function planGrafica(b: CopilotoBloque, t: TraducirCopiloto = ES): PlanGrafica | null {
  const chart = b.chart;
  if (!chart || b.rows.length === 0) return null;

  if (chart.kind === "kpi") {
    if (b.rows.length !== 1) return null;
    const fila = b.rows[0]!;
    const items: ItemKpi[] = [];
    for (const c of b.columns) {
      if (!NUMERICAS.has(c.kind)) continue;
      const v = fila[c.key];
      if (!finito(v)) continue;
      items.push({ etiqueta: c.label, texto: formatoCelda(c.kind, v) });
    }
    return items.length > 0 ? { tipo: "kpi", items: items.slice(0, MAX_KPI) } : null;
  }

  const datos = puntosDe(b, chart.x, chart.y);
  if (!datos) return null;
  const { puntos, crudos, kind } = datos;

  if (chart.kind === "bar") {
    if (puntos.length === 0) return null;
    const largo = Math.max(...puntos.map((p) => p.etiqueta.length));
    return { tipo: "bar", puntos: puntos.slice(0, MAX_BARRAS), horizontal: largo > 10, omitidos: Math.max(0, puntos.length - MAX_BARRAS), kind };
  }

  if (chart.kind === "line") {
    let serie: Punto[] = puntos;
    let agrupado = false;
    if (puntos.length > UMBRAL_SEMANAL) {
      const g = agruparPorSemana(crudos, kind, t);
      if (g) {
        serie = g;
        agrupado = true;
      }
    }
    return serie.length >= 2 ? { tipo: "line", puntos: serie, agrupadoPorSemana: agrupado, kind } : null;
  }

  // donut: solo valores positivos (una proporcion negativa o cero no se dibuja); mas de 6 se agrupan en "Otros".
  const positivos = puntos.filter((p) => p.valor > 0);
  if (positivos.length === 0) return null;
  const ordenados = [...positivos].sort((a, c) => c.valor - a.valor);
  let base: Punto[] = ordenados;
  const agrupados = ordenados.length > MAX_SEGMENTOS_DONA;
  if (agrupados) {
    const resto = ordenados.slice(MAX_SEGMENTOS_DONA - 1);
    base = [...ordenados.slice(0, MAX_SEGMENTOS_DONA - 1), { etiqueta: t("otros"), valor: resto.reduce((a, p) => a + p.valor, 0) }];
  }
  const total = base.reduce((a, p) => a + p.valor, 0);
  return { tipo: "donut", segmentos: base.map((p) => ({ ...p, porcentaje: (p.valor / total) * 100 })), total, agrupados, kind };
}

const COMPACTO: Readonly<Record<Idioma, Intl.NumberFormat>> = {
  es: new Intl.NumberFormat("es-MX", { notation: "compact", maximumFractionDigits: 1 }),
  en: new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }),
};

/** Valor corto para ejes, en el formato del idioma («1.5 mil» / «1.5K»). */
export function valorCompacto(kind: CopilotoColumnaTipo, v: number, idioma: Idioma = "es"): string {
  const t = COMPACTO[idioma].format(v);
  if (kind === "mxn") return `$${t}`;
  if (kind === "percent") return `${t} %`;
  return t;
}

function recortar(t: string, max: number): string {
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Resumen para lectores de pantalla: titulo, tipo y valores (todos si son pocos; si no, extremos). */
export function resumenAria(titulo: string, plan: PlanGrafica, t: TraducirCopiloto = ES): string {
  switch (plan.tipo) {
    case "kpi":
      return `${titulo}: ${plan.items.map((i) => `${i.etiqueta} ${i.texto}`).join("; ")}.`;
    case "donut":
      return t("ariaComposicion", { titulo, v: plan.segmentos.map((s) => `${s.etiqueta} ${formatoCelda("percent", Math.round(s.porcentaje * 10) / 10)}`).join("; ") });
    case "bar":
    case "line": {
      const f = (p: Punto) => `${p.etiqueta} ${formatoCelda(plan.kind, p.valor)}`;
      const tipo = t(plan.tipo === "bar" ? "graficaBarras" : plan.agrupadoPorSemana ? "graficaLineaSemana" : "graficaLinea");
      const n = plan.puntos.length;
      if (n <= 8) return t("ariaValores", { titulo, tipo, v: plan.puntos.map(f).join("; ") });
      const max = plan.puntos.reduce((a, p) => (p.valor > a.valor ? p : a));
      const min = plan.puntos.reduce((a, p) => (p.valor < a.valor ? p : a));
      return t("ariaExtremos", { titulo, tipo, n, a: f(plan.puntos[0]!), b: f(plan.puntos[n - 1]!), max: f(max), min: f(min) });
    }
  }
}

/** «2026-09-28» en una etiqueta se escribe como en el resto del panel: «28 sep». */
function useEtiqueta(): (e: string) => string {
  const f = useFormatos();
  return (e) => (/^\d{4}-\d{2}-\d{2}$/.test(e) ? f.fecha(`${e}T12:00:00`, "diaMes") : e);
}

/** Mismos trazos que Estadísticas: columnas de pocas palabras de pie, nombres largos acostados con su dato escrito. */
export function Barras({ plan, etiqueta }: { plan: Extract<PlanGrafica, { tipo: "bar" }>; etiqueta: string }) {
  const nombre = useEtiqueta();
  const { puntos, kind } = plan;
  const formato = (v: number) => formatoCelda(kind, v);
  // Un valor negativo no cabe en una columna que nace en cero: acostada, su dato queda escrito.
  if (plan.horizontal || puntos.some((p) => p.valor < 0)) {
    return (
      <div role="img" aria-label={etiqueta}>
        <BarrasH filas={puntos.map((p) => ({ etiqueta: nombre(p.etiqueta), valor: p.valor }))} formato={formato} />
      </div>
    );
  }
  const max = Math.max(...puntos.map((p) => p.valor));
  return <BarrasDibujo valores={puntos.map((p) => p.valor)} etiquetas={puntos.map((p) => recortar(nombre(p.etiqueta), 12))} textos={puntos.map((p) => `${nombre(p.etiqueta)}: ${formato(p.valor)}`)} hi={puntos.findIndex((p) => p.valor === max)} aria={etiqueta} formato={formato} />;
}

export function Linea({ plan, etiqueta }: { plan: Extract<PlanGrafica, { tipo: "line" }>; etiqueta: string }) {
  const { idioma } = useIdiomaCopiloto();
  const nombre = useEtiqueta();
  const { puntos, kind } = plan;
  const valores = puntos.map((p) => p.valor);
  const alta = valores.indexOf(Math.max(...valores));
  return (
    <LineaDibujo
      valores={valores}
      etiquetas={puntos.map((p) => recortar(nombre(p.etiqueta), 14))}
      textos={puntos.map((p) => `${nombre(p.etiqueta)}: ${formatoCelda(kind, p.valor)}`)}
      rotulos={[{ indice: alta, texto: valorCompacto(kind, valores[alta]!, idioma) }]}
      aria={etiqueta}
      formato={(v) => formatoCelda(kind, v)}
    />
  );
}

const RADIO_EXT = 90;
const RADIO_INT = 66;
const HUECO_GRADOS = 2.4;

function punto(cx: number, cy: number, r: number, grados: number): [number, number] {
  const rad = ((grados - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

/** Trazo de un segmento de anillo entre dos angulos (grados, 0 = arriba, sentido horario). */
export function trazoAnillo(cx: number, cy: number, rExt: number, rInt: number, a0: number, a1: number): string {
  const grande = a1 - a0 > 180 ? 1 : 0;
  const [x0, y0] = punto(cx, cy, rExt, a0);
  const [x1, y1] = punto(cx, cy, rExt, a1);
  const [x2, y2] = punto(cx, cy, rInt, a1);
  const [x3, y3] = punto(cx, cy, rInt, a0);
  const f = (n: number) => n.toFixed(2);
  return `M${f(x0)} ${f(y0)} A${rExt} ${rExt} 0 ${grande} 1 ${f(x1)} ${f(y1)} L${f(x2)} ${f(y2)} A${rInt} ${rInt} 0 ${grande} 0 ${f(x3)} ${f(y3)} Z`;
}

/** Opacidad de cada segmento: de 1 (el mayor) a 0.35 (el menor), como la dona de Likida. */
export function opacidadSegmento(i: number, n: number): number {
  return n <= 1 ? 1 : 1 - (i * 0.65) / (n - 1);
}

export function Dona({ plan, etiqueta }: { plan: Extract<PlanGrafica, { tipo: "donut" }>; etiqueta: string }) {
  const { idioma } = useIdiomaCopiloto();
  const { segmentos, kind, total } = plan;
  const n = segmentos.length;
  let acumulado = 0;
  const arcos = segmentos.map((s, i) => {
    const grados = (s.valor / total) * 360;
    const ini = acumulado;
    acumulado += grados;
    if (n === 1) return { i, d: `${trazoAnillo(96, 96, RADIO_EXT, RADIO_INT, 0, 179.99)} ${trazoAnillo(96, 96, RADIO_EXT, RADIO_INT, 180, 359.99)}` };
    const hueco = Math.min(HUECO_GRADOS, grados / 2);
    return { i, d: trazoAnillo(96, 96, RADIO_EXT, RADIO_INT, ini + hueco / 2, ini + grados - hueco / 2) };
  });
  const aditivo = kind === "mxn" || kind === "integer";
  return (
    <div className="flex items-center gap-4 flex-wrap">
      <svg viewBox="0 0 192 192" role="img" aria-label={etiqueta} className="w-[140px] h-[140px] shrink-0 copiloto-grafica-entra">
        {arcos.map((a) => (
          <path key={a.i} d={a.d} fill={ACENTO} fillOpacity={opacidadSegmento(a.i, n)}>
            <title>{`${segmentos[a.i]!.etiqueta}: ${formatoCelda(kind, segmentos[a.i]!.valor)}`}</title>
          </path>
        ))}
        {aditivo ? (
          <text x={96} y={101} textAnchor="middle" style={{ fontSize: 14, fontWeight: 600, fill: "hsl(var(--foreground))" }}>
            {valorCompacto(kind, total, idioma)}
          </text>
        ) : null}
      </svg>
      <ul className="space-y-1.5 text-sm min-w-[140px] flex-1" aria-hidden="true">
        {segmentos.map((s, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: ACENTO, opacity: opacidadSegmento(i, n) }} />
            <span className="truncate flex-1">{s.etiqueta}</span>
            <span className="tabular-nums text-muted-foreground text-xs">{formatoCelda("percent", Math.round(s.porcentaje * 10) / 10)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Mini serie de 64x16 para una celda de tabla. Con menos de 2 valores finitos no dibuja nada (no hay tendencia que mostrar). */
export function Sparkline({ valores, etiqueta }: { valores: readonly number[]; etiqueta: string }) {
  const { t } = useIdiomaCopiloto();
  const v = valores.filter((n) => Number.isFinite(n));
  if (v.length < 2) return <span className="text-muted-foreground" aria-label={t("sparkSinDatos", { e: etiqueta })}>—</span>;
  const min = Math.min(...v);
  const max = Math.max(...v);
  const y = (n: number) => (max === min ? 8 : 15 - ((n - min) / (max - min)) * 14);
  const d = v.map((n, i) => `${i === 0 ? "M" : "L"}${((i / (v.length - 1)) * 62 + 1).toFixed(1)} ${y(n).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 64 16" width={64} height={16} role="img" aria-label={t("sparkAria", { e: etiqueta, n: v.length, a: formatoCelda("decimal", v[0]!), b: formatoCelda("decimal", v[v.length - 1]!) })} className="inline-block align-middle">
      <path d={d} fill="none" stroke={ACENTO} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function Kpi({ items }: { items: readonly ItemKpi[] }) {
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3" data-testid="copiloto-kpi">
      {items.map((it, i) => (
        <div key={i} className="min-w-0">
          <dt className=" text-xs text-muted-foreground truncate">{it.etiqueta}</dt>
          <dd className="font-display text-[22px] font-semibold tabular-nums leading-tight mt-0.5 break-words">{it.texto}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Bloque con grafica: tarjeta con el titulo, la grafica elegida por el catalogo y "Ver como tabla" (los mismos datos
 * como tabla, para accesibilidad). Devuelve null si el bloque no se puede dibujar: el llamador muestra la tabla.
 */
export function GraficaBloque({ bloque, tabla, fuente }: { bloque: CopilotoBloque; tabla: ReactNode; /** De dónde sale: va bajo el dibujo y antes de «Ver como tabla». */ fuente?: ReactNode }) {
  const { t } = useIdiomaCopiloto();
  const plan = planGrafica(bloque, t);
  if (!plan) return null;
  const etiqueta = resumenAria(bloque.title, plan, t);
  return (
    <Card>
      <CardContent className="pt-4">
        <p className=" text-xs text-muted-foreground mb-2">{bloque.title}</p>
        <div data-testid="copiloto-grafica" data-tipo={plan.tipo}>
          {plan.tipo === "bar" ? <Barras plan={plan} etiqueta={etiqueta} /> : null}
          {plan.tipo === "line" ? <Linea plan={plan} etiqueta={etiqueta} /> : null}
          {plan.tipo === "donut" ? <Dona plan={plan} etiqueta={etiqueta} /> : null}
          {plan.tipo === "kpi" ? <Kpi items={plan.items} /> : null}
        </div>
        {plan.tipo === "line" && plan.agrupadoPorSemana ? <p className="text-xs text-muted-foreground mt-2">{t("notaSemanal", { n: UMBRAL_SEMANAL })}</p> : null}
        {plan.tipo === "bar" && plan.omitidos > 0 ? <p className="text-xs text-muted-foreground mt-2">{t("notaBarras", { n: MAX_BARRAS })}</p> : null}
        {plan.tipo === "donut" && plan.agrupados ? <p className="text-xs text-muted-foreground mt-2">{t("notaDona")}</p> : null}
        {fuente ? <div className="mt-3">{fuente}</div> : null}
        <details className="mt-1 group">
          <summary className="flex min-h-11 w-fit cursor-pointer select-none items-center text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">{t("verComoTabla")}</summary>
          <div className="mt-2">{tabla}</div>
        </details>
      </CardContent>
    </Card>
  );
}
