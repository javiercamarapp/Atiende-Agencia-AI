// CFO-07 · gráficas nuevas del CFO de restaurantes. Mismo estilo que `graficas.tsx` (kit Likida): plano, monocromo (el dato en
// `--primary`, lo recesivo en `--muted-foreground`), hover por CSS, todo por props y aviso honesto cuando no hay datos.
//
// Reglas:
//  - Nunca se inventa una cifra: `null` = «sin dato» (se dice «—»), jamás un 0. Una celda/barra sin dato NO se dibuja como 0.
//  - Ningún estado depende solo del color (semáforo con texto, negativos con signo y etiqueta, atípicos con marca de texto).
//  - Cada gráfica lleva `aria-label` con la cifra y, si se pasa `datosTabla`, el `<details>` «Ver datos» (`TablaDatosGrafica`).
//  - Los números llegan ya formateados por la página (`formato`); estas piezas no calculan ni redondean dinero.
import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { horaReloj } from "../lib/formato-preset";
import { useT } from "../i18n/proveedor";
import { etiquetasTraducidas } from "../i18n/traductor-activo.ts";
import { graficas } from "../i18n/mensajes/graficas.ts";

const TENUE = "hsl(var(--muted-foreground))";
const TRAZO = "hsl(var(--primary))";

function SinDatos({ texto, className }: { texto?: string; className?: string }) {
  const t = useT(graficas);
  return (
    <p role="status" data-testid="grafica-sin-datos" className={cn("py-6 text-center text-xs text-faint", className)}>
      {texto ?? t("graficas.sinDatos")}
    </p>
  );
}

const SIN_DATO = "—";
const fmtDefecto = (v: number): string => String(v);

// ---- Tabla «Ver datos» ---------------------------------------------------------------------------------------------------------------

export interface TablaDatosGraficaProps {
  readonly titulo: string;
  readonly encabezados: readonly string[];
  /** Celdas ya formateadas; `null` se pinta «—». */
  readonly filas: ReadonlyArray<readonly (string | number | null)[]>;
  readonly etiqueta?: string;
  readonly className?: string;
}

/** `<details>` accesible con los datos de una gráfica en forma de tabla (alternativa textual para lectores de pantalla y para copiar). */
export function TablaDatosGrafica({ titulo, encabezados, filas, etiqueta, className }: TablaDatosGraficaProps) {
  const t = useT(graficas);
  if (filas.length === 0) return null;
  return (
    <details data-testid="tabla-datos-grafica" className={cn("mt-2 text-xs", className)}>
      <summary className="inline-flex min-h-8 cursor-pointer items-center rounded-md px-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{etiqueta ?? t("graficas.verDatos")}</summary>
      <div className="mt-1 max-h-64 overflow-auto rounded-md border border-border">
        <table className="w-full min-w-max border-collapse text-left tabular-nums">
          <caption className="sr-only">{titulo}</caption>
          <thead>
            <tr>
              {encabezados.map((e) => (
                <th key={e} scope="col" className="sticky top-0 border-b border-border bg-canvas px-2 py-1 font-medium text-muted-foreground">
                  {e}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.map((fila, i) => (
              <tr key={`${String(fila[0])}-${i}`} className="border-b border-line2 last:border-0">
                {fila.map((celda, j) =>
                  j === 0 ? (
                    <th key={j} scope="row" className="px-2 py-1 font-normal text-foreground">
                      {celda ?? SIN_DATO}
                    </th>
                  ) : (
                    <td key={j} className="px-2 py-1">
                      {celda ?? SIN_DATO}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// ---- Semáforo -------------------------------------------------------------------------------------------------------------------------

export type EstadoSemaforo = "verde" | "ambar" | "rojo" | "sin_dato";

const SEMAFORO: Readonly<Record<EstadoSemaforo, { readonly punto: string; readonly clase: string }>> = {
  verde: { punto: "bg-success", clase: "text-success" },
  ambar: { punto: "bg-warning", clase: "text-warning" },
  rojo: { punto: "bg-destructive", clase: "text-destructive" },
  sin_dato: { punto: "bg-faint", clase: "text-muted-foreground" },
};

export const TEXTO_SEMAFORO: Readonly<Record<EstadoSemaforo, string>> = etiquetasTraducidas<EstadoSemaforo>(["verde", "ambar", "rojo", "sin_dato"], (e) => `graficas.semaforo.${e}` as const, graficas);

/** Punto + texto: el estado nunca se comunica solo con color. `texto` reemplaza la palabra por defecto («En orden», «Atención», «Crítico»). */
export function Semaforo({ estado, texto, className }: { readonly estado: EstadoSemaforo; readonly texto?: string; readonly className?: string }) {
  const s = SEMAFORO[estado];
  const t = useT(graficas);
  return (
    <span data-testid="semaforo" data-estado={estado} className={cn("inline-flex items-center gap-1.5 text-xs font-medium", s.clase, className)}>
      <span aria-hidden="true" className={cn("inline-block size-2.5 shrink-0 rounded-full", s.punto)} />
      {texto ?? t(`graficas.semaforo.${estado}`)}
    </span>
  );
}

// ---- Heatmap 7 × 24 -------------------------------------------------------------------------------------------------------------------

export interface CeldaHeatmapUi {
  /** 0..filas-1 (para 7 × 24: 0 = lunes). */
  readonly fila: number;
  /** 0..columnas-1 (hora 0..23). */
  readonly columna: number;
  /** `null` = sin dato (celda vacía, distinta de una celda con 0). */
  readonly valor: number | null;
}

export interface HeatmapProps {
  readonly celdas: readonly CeldaHeatmapUi[];
  readonly etiquetasFilas?: readonly string[];
  readonly filas?: number;
  readonly columnas?: number;
  readonly formato?: (v: number) => string;
  /** Nombre de la métrica (para tooltips y aria-label). */
  readonly metrica?: string;
  readonly ariaLabel?: string;
  readonly sinDatos?: string;
}

/** Escala secuencial de un solo tono (opacidad del color primario). Celda sin dato = contorno punteado sin relleno; celda con 0 = tono mínimo. */
export function Heatmap({ celdas, etiquetasFilas: etiquetasFilasProp, filas = 7, columnas = 24, formato = fmtDefecto, metrica: metricaProp, ariaLabel, sinDatos }: HeatmapProps) {
  const t = useT(graficas);
  const etiquetasFilas = etiquetasFilasProp ?? ([0, 1, 2, 3, 4, 5, 6] as const).map((d) => t(`graficas.dia.${d}`));
  const metrica = metricaProp ?? t("graficas.calor.valor");
  const conDato = celdas.filter((c): c is CeldaHeatmapUi & { valor: number } => c.valor !== null && Number.isFinite(c.valor));
  if (conDato.length === 0) return <SinDatos texto={sinDatos} />;
  const max = Math.max(...conDato.map((c) => c.valor), 0);
  const porClave = new Map(conDato.map((c) => [`${c.fila}:${c.columna}`, c.valor] as const));
  // El SVG nunca baja de 56rem (896 px) y su viewBox mide 896: escala >= 1, asi 12 unidades = >= 12 px.
  const IZQ = Math.max(32, Math.ceil(7 * Math.max(...etiquetasFilas.map((e) => e.length))) + 8);
  const TOP = 18;
  const LADO = 34;
  const ALTO = 20;
  const GAP = 2;
  const ancho = IZQ + columnas * (LADO + GAP);
  const alto = TOP + filas * (ALTO + GAP);
  const pico = conDato.reduce((m, c) => (c.valor > m.valor ? c : m), conDato[0]!);
  const etiqueta = ariaLabel ?? t("graficas.calor.aria", { metrica, maximo: formato(pico.valor), dia: etiquetasFilas[pico.fila] ?? t("graficas.calor.dia"), hora: horaReloj(pico.columna) });
  return (
    <div data-testid="heatmap" className="overflow-x-auto" role="group" aria-label={metrica} tabIndex={0}>
      <svg viewBox={`0 0 ${ancho} ${alto}`} role="img" aria-label={etiqueta} className="block h-auto min-w-[56rem] w-full">
        {Array.from({ length: columnas }, (_, c) =>
          c % 3 === 0 ? (
            <text key={`h${c}`} x={IZQ + c * (LADO + GAP) + LADO / 2} y={12} textAnchor="middle" fontSize={12} fill={TENUE}>
              {horaReloj(c)}
            </text>
          ) : null,
        )}
        {Array.from({ length: filas }, (_, f) => (
          <g key={`f${f}`}>
            <text x={IZQ - 6} y={TOP + f * (ALTO + GAP) + ALTO / 2 + 3.5} textAnchor="end" fontSize={12} fill={TENUE}>
              {etiquetasFilas[f] ?? String(f + 1)}
            </text>
            {Array.from({ length: columnas }, (_, c) => {
              const x = IZQ + c * (LADO + GAP);
              const y = TOP + f * (ALTO + GAP);
              const v = porClave.get(`${f}:${c}`);
              if (v === undefined) {
                return (
                  <rect key={c} data-testid="heatmap-celda-vacia" x={x} y={y} width={LADO} height={ALTO} rx={4} fill="var(--track, #edf2fd)">
                    <title>{t("graficas.calor.celdaVacia", { fila: etiquetasFilas[f] ?? String(f + 1), hora: horaReloj(c) })}</title>
                  </rect>
                );
              }
              const intensidad = max > 0 ? 0.12 + 0.88 * (v / max) : 0.12;
              return (
                <rect key={c} data-testid="heatmap-celda" data-valor={v} x={x} y={y} width={LADO} height={ALTO} rx={4} fill={TRAZO} fillOpacity={intensidad}>
                  <title>{`${etiquetasFilas[f] ?? f + 1}, ${horaReloj(c)}: ${formato(v)}`}</title>
                </rect>
              );
            })}
          </g>
        ))}
      </svg>
      <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
        <span aria-hidden="true" className="inline-block h-2 w-16 rounded bg-gradient-to-r from-primary/10 to-primary" />
        {t("graficas.calor.leyenda", { metrica })}
      </p>
    </div>
  );
}

// ---- Cascada (waterfall horizontal) ---------------------------------------------------------------------------------------------------

export interface PasoCascada {
  readonly etiqueta: string;
  /** `resta`: magnitud en positivo. `total`: con su signo (una pérdida llega negativa). `null` = sin dato. */
  readonly valor: number | null;
  /** `total` = barra que parte de 0 (bruta, neta, resultado); `resta` = baja desde el total corriente. */
  readonly tipo: "total" | "resta";
  /** Qué decir cuando no hay dato («falta la nómina»); sin él, «—». */
  readonly textoSinDato?: string;
  /** Un paso sin dato que se puede capturar: hueco punteado y, a su lado, su botón. */
  readonly hueco?: ReactNode;
}

export interface CascadaProps {
  readonly pasos: readonly PasoCascada[];
  readonly formato?: (v: number) => string;
  readonly ariaLabel?: string;
  readonly sinDatos?: string;
  /** Raya fina de un paso al siguiente, desde donde quedó el total corriente. */
  readonly conectores?: boolean;
  /** Con pérdida, escribe «pérdida» y «ganancia» a los lados del cero. */
  readonly lados?: boolean;
  /** Los pasos entran en el orden en que se calculan. La página lo decide con `useEntradaUnica`. */
  readonly animar?: boolean;
}

/**
 * Bruta → descuentos → compensaciones → neta → IVA → sin IVA. Las restas flotan desde el total corriente, con su signo («−»); los totales
 * parten de 0 y pueden quedar del otro lado: la escala incluye los negativos y la línea del cero se ve. El acento va solo en el último
 * total. Un paso sin dato lo dice y no dibuja barra.
 */
export function Cascada({ pasos, formato = fmtDefecto, ariaLabel, sinDatos, conectores = false, lados = false, animar = false }: CascadaProps) {
  const t = useT(graficas);
  const medible = (v: number | null): v is number => v !== null && Number.isFinite(v);
  if (!pasos.some((p) => medible(p.valor))) return <SinDatos texto={sinDatos} />;
  let corriente = 0;
  const filas = pasos.map((p) => {
    if (!medible(p.valor)) return { ...p, tramo: null, queda: null };
    const desde = p.tipo === "total" ? 0 : corriente;
    corriente = p.tipo === "total" ? p.valor : corriente - Math.abs(p.valor);
    return { ...p, tramo: [Math.min(desde, corriente), Math.max(desde, corriente)] as const, queda: corriente };
  });
  const tramos = filas.flatMap((f) => f.tramo ?? []);
  const min = Math.min(0, ...tramos);
  const rango = Math.max(0, ...tramos) - min || 1;
  const pct = (v: number) => ((v - min) / rango) * 100;
  const ultimoTotal = filas.reduce((u, f, i) => (f.tipo === "total" && f.tramo ? i : u), -1);
  const negativo = (p: PasoCascada) => p.tipo === "resta" || (p.valor ?? 0) < 0;
  const cifra = (p: PasoCascada, menos: string) => (medible(p.valor) ? `${negativo(p) ? menos : ""}${formato(Math.abs(p.valor))}` : null);
  const resumen = pasos.map((p) => `${p.etiqueta}: ${cifra(p, t("graficas.menos")) ?? p.textoSinDato ?? t("graficas.sinDato")}`).join("; ");
  return (
    <div className="eje-caja">
      <div data-testid="cascada" role="group" aria-label={ariaLabel ?? t("graficas.cascada.aria", { resumen })} className="eje cascada">
        {lados && min < 0 ? (
          <div aria-hidden="true" className="eje-f !min-h-0" data-testid="cascada-lados">
            <span className="eje-t !h-4 !bg-transparent !shadow-none text-xs text-muted-foreground">
              <span className="absolute whitespace-nowrap pr-2" style={{ right: `${100 - pct(0)}%` }}>{t("graficas.cascada.perdida")}</span>
              <span className="absolute whitespace-nowrap pl-2" style={{ left: `${pct(0)}%` }}>{t("graficas.cascada.ganancia")}</span>
            </span>
          </div>
        ) : null}
        {filas.map((f, i) => (
          <div key={f.etiqueta} data-testid="cascada-paso" data-tipo={f.tipo} className={cn("eje-f", i === ultimoTotal && "on")}>
            <span className="eje-n">{f.etiqueta}</span>
            <span className={cn("eje-v", !f.tramo && "sd")}>{cifra(f, "−") ?? (f.hueco ? <span className="inline-flex flex-wrap items-center justify-end gap-2">{f.textoSinDato ?? SIN_DATO}{f.hueco}</span> : (f.textoSinDato ?? SIN_DATO))}</span>
            <span className="eje-t" aria-hidden="true">
              {f.tramo ? (
                <i
                  data-testid="cascada-barra"
                  className={cn("eje-b", animar && "motion-safe:animate-[ancho_400ms_cubic-bezier(.2,.8,.2,1)_both]", animar && f.tipo === "resta" ? "origin-right" : "origin-left")}
                  data-tono={i === ultimoTotal ? "acento" : f.tipo === "total" ? "suave" : "resta"}
                  style={{ left: `${Math.min(pct(f.tramo[0]), 99.2)}%`, width: `${Math.max(pct(f.tramo[1]) - pct(f.tramo[0]), 0.8)}%`, ...(animar ? { animationDelay: `${i * 60}ms` } : {}) }}
                />
              ) : f.hueco ? (
                <i data-testid="cascada-hueco" className="inset-0 rounded border border-dashed border-input bg-card" />
              ) : null}
              {conectores && f.queda !== null && filas[i + 1]?.tramo ? <i data-testid="cascada-conector" className="top-full hidden h-5 w-px bg-muted-foreground/60 [@container(min-width:480px)]:block" style={{ left: `${pct(f.queda)}%` }} /> : null}
              {min < 0 ? <i data-testid="cascada-cero" className="eje-cero" style={{ left: `${pct(0)}%` }} /> : null}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- Ranking de barras ----------------------------------------------------------------------------------------------------------------

export interface FilaRanking {
  readonly id: string;
  readonly etiqueta: string;
  readonly valor: number | null;
  /** Participación en el total, en %. `null` = no se calcula. */
  readonly participacionPct?: number | null;
  readonly outlier?: boolean;
  /** Posición explícita; si falta, se numera por orden de llegada. */
  readonly posicion?: number;
}

export interface RankingBarrasProps {
  readonly filas: readonly FilaRanking[];
  readonly formato?: (v: number) => string;
  readonly etiquetaOutlier?: string;
  readonly ariaLabel?: string;
  readonly sinDatos?: string;
}

/** HBars con posición, participación y marca de atípico (texto, no solo color). */
export function RankingBarras({ filas, formato = fmtDefecto, etiquetaOutlier, ariaLabel, sinDatos }: RankingBarrasProps) {
  const t = useT(graficas);
  if (filas.length === 0) return <SinDatos texto={sinDatos} />;
  const max = Math.max(...filas.map((f) => (f.valor === null ? 0 : Math.abs(f.valor))), 1);
  const resumen = filas.map((f, i) => `${f.posicion ?? i + 1}. ${f.etiqueta} ${f.valor === null ? t("graficas.sinDato") : formato(f.valor)}`).join("; ");
  return (
    <ol data-testid="ranking-barras" aria-label={ariaLabel ?? t("graficas.ranking.aria", { resumen })} className="space-y-2.5">
      {filas.map((f, i) => (
        <li key={f.id} data-testid="ranking-fila" className="flex items-center gap-3">
          <span className="w-5 shrink-0 text-right text-xs font-semibold tabular-nums text-muted-foreground">{f.posicion ?? i + 1}</span>
          <span className="w-28 shrink-0 truncate text-xs sm:w-44" title={f.etiqueta}>
            {f.etiqueta}
          </span>
          <span className="h-5 flex-1 overflow-hidden rounded-md bg-sunken" aria-hidden="true">
            {f.valor !== null && <span data-testid="ranking-barra" className="block h-full rounded-md bg-primary" style={{ width: `${Math.max(0, (Math.abs(f.valor) / max) * 100)}%` }} />}
          </span>
          <span className="w-20 shrink-0 text-right text-xs font-medium tabular-nums">{f.valor === null ? SIN_DATO : formato(f.valor)}</span>
          <span className="hidden w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground sm:block">{f.participacionPct == null ? "" : `${f.participacionPct} %`}</span>
          {f.outlier ? (
            <span data-testid="ranking-outlier" className="shrink-0 rounded-full border border-warning/30 bg-warning-tint px-1.5 py-0.5 text-xs font-medium text-warning">
              {etiquetaOutlier ?? t("graficas.atipica")}
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

// ---- Barras agrupadas -----------------------------------------------------------------------------------------------------------------

export const MAX_GRUPOS_BARRAS = 8;

export interface SerieBarras {
  readonly id: string;
  readonly etiqueta: string;
}

export interface GrupoBarras {
  readonly etiqueta: string;
  /** serie.id → valor (`null`/ausente = sin dato). */
  readonly valores: Readonly<Record<string, number | null>>;
}

export interface BarrasAgrupadasProps {
  readonly series: readonly SerieBarras[];
  readonly grupos: readonly GrupoBarras[];
  readonly formato?: (v: number) => string;
  readonly ariaLabel?: string;
  readonly sinDatos?: string;
}

/** Sucursal × métrica. Máximo 8 grupos (los demás se avisan, no se amontonan). Cada serie conserva su escala PROPIA solo si se pasa una sola serie; con varias comparten escala. */
export function BarrasAgrupadas({ series, grupos, formato = fmtDefecto, ariaLabel, sinDatos }: BarrasAgrupadasProps) {
  const t = useT(graficas);
  const visibles = grupos.slice(0, MAX_GRUPOS_BARRAS);
  const todos = visibles.flatMap((g) => series.map((s) => g.valores[s.id] ?? null)).filter((v): v is number => v !== null && Number.isFinite(v));
  if (visibles.length === 0 || todos.length === 0) return <SinDatos texto={sinDatos} />;
  const max = Math.max(...todos.map(Math.abs), 1);
  const OPACIDAD = [1, 0.55, 0.3, 0.18];
  const resumen = visibles.map((g) => `${g.etiqueta}: ${series.map((s) => `${s.etiqueta} ${g.valores[s.id] == null ? t("graficas.sinDato") : formato(g.valores[s.id] as number)}`).join(", ")}`).join("; ");
  return (
    <div data-testid="barras-agrupadas" role="group" aria-label={ariaLabel ?? t("graficas.barras.aria", { resumen })}>
      {series.length > 1 && (
        <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {series.map((s, i) => (
            <span key={s.id} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-primary" style={{ opacity: OPACIDAD[i] ?? 0.18 }} />
              {s.etiqueta}
            </span>
          ))}
        </div>
      )}
      <div className="space-y-3">
        {visibles.map((g) => (
          <div key={g.etiqueta} data-testid="barras-grupo" className="flex items-start gap-3">
            <div className="w-28 shrink-0 truncate pt-0.5 text-right text-xs text-muted-foreground sm:w-44" title={g.etiqueta}>
              {g.etiqueta}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              {series.map((s, i) => {
                const v = g.valores[s.id] ?? null;
                return (
                  <div key={s.id} className="flex items-center gap-2">
                    <div className="h-4 flex-1 overflow-hidden rounded-md bg-sunken" aria-hidden="true">
                      {v !== null && <div data-testid="barras-barra" className="h-full rounded-md bg-primary" style={{ width: `${Math.max(0, (Math.abs(v) / max) * 100)}%`, opacity: OPACIDAD[i] ?? 0.18 }} />}
                    </div>
                    <span className="w-24 shrink-0 text-right text-xs font-medium tabular-nums">{v === null ? SIN_DATO : formato(v)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {grupos.length > MAX_GRUPOS_BARRAS && (
        <p data-testid="barras-recortadas" className="mt-2 text-xs text-muted-foreground">
          {t("graficas.barras.recortadas", { n: MAX_GRUPOS_BARRAS, total: grupos.length })}
        </p>
      )}
    </div>
  );
}

/** Contenedor de una gráfica con su tabla «Ver datos»: el patrón que usan todas las pantallas del CFO. */
export function GraficaConDatos({ children, tabla }: { readonly children: ReactNode; readonly tabla?: TablaDatosGraficaProps }) {
  return (
    <div data-testid="grafica-con-datos">
      {children}
      {tabla ? <TablaDatosGrafica {...tabla} /> : null}
    </div>
  );
}
