// Las gráficas del diseño (port de `ui-proto/graficas` de Likida): SVG sin librería, una paleta azul, y la entrada animada que pone la
// hoja de estilos con `.anim` (barras que crecen en cascada, línea que se traza, dona que barre). Al pasar el cursor o el dedo sale el
// globo con el dato exacto. Quien llama nunca pasa una serie vacía: pinta `EstadoVacio`.
import * as React from "react";
import { cn } from "../lib/utils";
import { conPct } from "../lib/formato-preset";

const f1 = (n: number) => n.toFixed(1);
const entero = (v: number) => new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 }).format(v);
type Formato = (v: number) => string;

type FormaGlobo = "barras" | "linea" | "dona" | "filas";

/** Globo con el dato bajo el cursor: lee los `<title>` del dibujo, que son también la descripción accesible de cada marca. */
export function Globo({ forma, children, className }: { forma: FormaGlobo; children: React.ReactNode; className?: string }) {
  const caja = React.useRef<HTMLDivElement>(null);
  const [g, setG] = React.useState<{ x: number; y: number; ancho: number; texto: string; franja: readonly [number, number] | null } | null>(null);
  const mover = (e: React.PointerEvent) => {
    const c = caja.current;
    if (!c) return;
    const m = c.getBoundingClientRect();
    const x = e.clientX - m.left;
    const y = e.clientY - m.top;
    const base = { x, y: Math.max(y, 34), ancho: m.width };
    if (forma === "filas") {
      const fila = [...c.querySelectorAll<HTMLElement>("[data-globo]")].find((f) => {
        const r = f.getBoundingClientRect();
        return e.clientY >= r.top && e.clientY <= r.bottom;
      });
      setG(fila ? { ...base, texto: fila.dataset.globo ?? "", franja: null } : null);
      return;
    }
    const titulos = c.querySelectorAll("title");
    const n = titulos.length;
    if (n === 0 || m.width === 0) return;
    if (forma === "dona") {
      const dx = x - m.width / 2;
      const dy = y - m.height / 2;
      const r = Math.hypot(dx, dy) / (m.width / 2);
      if (r < 0.52 || r > 1.02) {
        setG(null);
        return;
      }
      const pct = (((Math.atan2(dy, dx) * 180) / Math.PI + 450) % 360) / 3.6;
      const arcos = [...c.querySelectorAll<SVGCircleElement>(".arc")];
      const i = arcos.findIndex((a) => {
        const ini = -Number(a.getAttribute("stroke-dashoffset") ?? 0);
        return pct >= ini && pct <= ini + Number((a.getAttribute("stroke-dasharray") ?? "0").split(" ")[0]);
      });
      setG(i >= 0 ? { ...base, texto: titulos[i]!.textContent ?? "", franja: null } : null);
      return;
    }
    const i = Math.max(0, Math.min(n - 1, forma === "linea" ? Math.round((x / m.width) * (n - 1)) : Math.floor((x / m.width) * n)));
    setG({ ...base, texto: titulos[i]!.textContent ?? "", franja: forma === "barras" ? [(i / n) * 100, 100 / n] : null });
  };
  const soltar = () => setG(null);
  return (
    <div className={cn("globo-caja", forma === "dona" && "dona", className)} ref={caja}>
      {children}
      <span className="globo-capa" aria-hidden="true" onPointerMove={mover} onPointerDown={mover} onPointerLeave={soltar} onPointerCancel={soltar}>
        {g?.franja ? <i className="globo-franja" style={{ left: `${g.franja[0]}%`, width: `${g.franja[1]}%` }} /> : null}
      </span>
      {g ? (
        <span className="globo" aria-hidden="true" style={{ top: g.y, ...(g.x > g.ancho / 2 ? { right: g.ancho - g.x + 12 } : { left: g.x + 12 }) }}>
          {g.texto}
        </span>
      ) : null}
    </div>
  );
}

interface PropsSerie {
  readonly valores: readonly number[];
  readonly etiquetas?: readonly string[];
  readonly alto?: number;
  readonly aria?: string;
  readonly formato?: Formato;
  /** Texto completo del globo de cada punto, cuando «etiqueta: valor» no basta. */
  readonly textos?: readonly string[];
}

/** Ancho real del contenedor: el dibujo va 1:1 y los rótulos siempre miden 12 px. */
function useAncho(inicial: number): [React.RefObject<HTMLDivElement>, number] {
  const ref = React.useRef<HTMLDivElement>(null);
  const [w, setW] = React.useState(inicial);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const medir = () => {
      const n = Math.round(el.clientWidth);
      if (n > 0) setW(n);
    };
    medir();
    if (typeof ResizeObserver === "undefined") return undefined;
    const o = new ResizeObserver(medir);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, w];
}

/** Cada cuántos puntos cabe un rótulo sin encimarse, contando desde el último (que siempre lo lleva). */
function pasoRotulos(etiquetas: readonly string[], n: number, ancho: number): number {
  const px = Math.max(0, ...etiquetas.map((e) => e.length)) * 6.8 + 12;
  return Math.max(1, Math.ceil((n * px) / Math.max(ancho, 1)));
}

/** Barras verticales. `hi` resalta una (hoy, la mejor hora…); sin `hi` todas van en azul de marca. */
export function Barras({ valores, etiquetas = [], alto = 160, aria, formato = entero, textos, hi }: PropsSerie & { readonly hi?: number }) {
  const [ref, ancho] = useAncho(520);
  const mx = Math.max(...valores, 1);
  const n = Math.max(valores.length, 1);
  const bw = ancho / n;
  const grosor = Math.min(bw * 0.68, 62);
  const paso = pasoRotulos(etiquetas, n, ancho);
  const ancla = hi ?? valores.length - 1;
  // Un rótulo de la orilla solo se pega a ella si centrado se saldría del dibujo (12 px de letra ≈ 6.4 por carácter).
  const ancla1 = (i: number): "start" | "end" | "middle" => ((etiquetas[i] ?? "").length * 6.4 <= bw || (i !== 0 && i !== valores.length - 1) ? "middle" : i === 0 ? "start" : "end");
  return (
    <div ref={ref} className="min-w-0">
      <Globo forma="barras">
        <svg className="chart" style={{ height: alto, maxHeight: "none" }} viewBox={`0 0 ${ancho} ${alto}`} role={aria ? "img" : undefined} aria-label={aria} aria-hidden={aria ? undefined : true}>
          <line className="grid" x1={0} x2={ancho} y1={alto - 20} y2={alto - 20} />
          {valores.map((v, i) => {
            const bh = Math.max((Math.max(v, 0) / mx) * (alto - 30), v > 0 ? 3 : 1);
            return (
              <g key={i}>
                <rect className={hi === undefined || hi === i ? "bar hi" : "bar"} style={{ ["--i" as string]: i }} x={f1(i * bw + (bw - grosor) / 2)} y={f1(alto - 20 - bh)} width={f1(grosor)} height={f1(bh)} rx={Math.min(6, grosor / 3)}>
                  <title>{textos?.[i] ?? `${etiquetas[i] ?? ""}: ${formato(v)}`}</title>
                </rect>
                {(ancla - i) % paso === 0 ? (
                  <text className="axis" x={f1(ancla1(i) === "start" ? 0 : ancla1(i) === "end" ? valores.length * bw : i * bw + bw / 2)} y={alto - 4} textAnchor={ancla1(i)}>
                    {etiquetas[i] ?? ""}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      </Globo>
    </div>
  );
}

/** Un punto de la línea con su dato escrito (el más alto, un corte). */
export interface RotuloLinea {
  readonly indice: number;
  readonly texto: string;
}

/** Lo que se lee al parar en un punto: su día y un renglón por serie, ya escritos. */
export interface DetallePunto {
  readonly titulo: string;
  readonly filas: readonly { readonly etiqueta: string; readonly texto: string; readonly tono?: "acento" | "medio" }[];
}

/** Recorre los puntos con el puntero, el dedo o las flechas: raya vertical en el punto y su detalle fijo al lado. */
function Recorrido({ detalle, puntos, ancho, alto, aria, children }: { readonly detalle: readonly DetallePunto[]; readonly puntos: readonly (readonly [number, number])[]; readonly ancho: number; readonly alto: number; readonly aria?: string | undefined; readonly children: React.ReactNode }) {
  const [i, setI] = React.useState<number | null>(null);
  const caja = React.useRef<HTMLDivElement>(null);
  const n = puntos.length;
  const cual = (e: React.PointerEvent) => {
    const m = caja.current?.getBoundingClientRect();
    if (!m || m.width === 0) return;
    const x = ((e.clientX - m.left) / m.width) * ancho;
    setI(puntos.reduce((mejor, q, k) => (Math.abs(q[0] - x) < Math.abs(puntos[mejor]![0] - x) ? k : mejor), 0));
  };
  const teclas = (e: React.KeyboardEvent) => {
    const ir = { ArrowLeft: (i ?? n) - 1, ArrowRight: (i ?? -1) + 1, Home: 0, End: n - 1 }[e.key];
    if (e.key === "Escape" && i !== null) return setI(null);
    if (ir === undefined) return;
    e.preventDefault();
    setI(Math.max(0, Math.min(n - 1, ir)));
  };
  const punto = i === null ? undefined : puntos[i];
  const d = i === null ? undefined : detalle[i];
  return (
    <div
      ref={caja}
      className="relative rounded-field focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      role="group"
      aria-label={aria}
      tabIndex={0}
      data-testid="linea-recorrido"
      style={{ touchAction: "pan-y", cursor: "crosshair" }}
      onKeyDown={teclas}
      onBlur={() => setI(null)}
      onPointerMove={cual}
      onPointerDown={cual}
      onPointerLeave={() => setI(null)}
      onPointerCancel={() => setI(null)}
    >
      {children}
      {punto && d ? (
        <>
          <i aria-hidden="true" data-testid="linea-raya" className="pointer-events-none absolute top-0 w-px bg-foreground/50" style={{ left: punto[0], height: alto - 22 }} />
          <i aria-hidden="true" className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-chart-1" style={{ left: punto[0], top: punto[1] }} />
          <div
            data-testid="linea-detalle"
            aria-hidden="true"
            className="pointer-events-none absolute top-0 z-[5] min-w-40 rounded-field border border-border bg-card px-3 py-2 shadow-elevated"
            style={punto[0] > ancho / 2 ? { right: ancho - punto[0] + 10 } : { left: punto[0] + 10 }}
          >
            <p className="m-0 mb-1 text-xs font-semibold text-foreground">{d.titulo}</p>
            {d.filas.map((f) => (
              <p key={f.etiqueta} className="m-0 flex items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground">
                <i className={cn("size-2 shrink-0 rounded-full", f.tono === "acento" ? "bg-chart-1" : f.tono === "medio" ? "bg-chart-2" : "bg-transparent")} />
                {f.etiqueta}
                <b className="ml-auto pl-3 font-semibold tabular-nums text-foreground">{f.texto}</b>
              </p>
            ))}
          </div>
        </>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {d ? `${d.titulo}. ${d.filas.map((f) => `${f.etiqueta}: ${f.texto}`).join("; ")}.` : ""}
      </span>
    </div>
  );
}

/** Línea con área; `comparativa` va punteada a la misma escala y `rotulos` escribe el dato sobre el dibujo (máximo 2). Con `detalle`, cada punto se recorre. */
export function Linea({ valores, etiquetas = [], alto = 170, aria, formato = entero, textos, comparativa, rotulos = [], detalle }: PropsSerie & { readonly comparativa?: readonly number[]; readonly rotulos?: readonly RotuloLinea[]; readonly detalle?: readonly DetallePunto[] }) {
  const [ref, ancho] = useAncho(520);
  const p = 18;
  const base = alto - 22;
  const techo = rotulos.length > 0 ? 34 : 16;
  const mx = Math.max(...valores, ...(comparativa ?? []), 1);
  const mn = Math.min(...valores, 0);
  const punto = (v: number, i: number, n: number) => [p + (i * (ancho - 2 * p)) / Math.max(n - 1, 1), base - ((v - mn) / (mx - mn || 1)) * (base - techo)] as const;
  const trazo = (pts: readonly (readonly [number, number])[]) => pts.map((q, i) => `${i ? "L" : "M"}${f1(q[0])} ${f1(q[1])}`).join("");
  const pts = valores.map((v, i) => punto(v, i, valores.length));
  const d = trazo(pts);
  const paso = pasoRotulos(etiquetas, pts.length, ancho - 2 * p);
  const ultimo = pts[pts.length - 1];
  const escritos = rotulos
    .filter((r) => pts[r.indice] !== undefined)
    .slice(0, 2)
    .map((r) => {
      const [x, y] = pts[r.indice]!;
      const medio = r.texto.length * 3.5;
      const ancla = x - medio < 0 ? ("start" as const) : x + medio > ancho ? ("end" as const) : ("middle" as const);
      const ini = ancla === "start" ? x : ancla === "end" ? x - medio * 2 : x - medio;
      return { ...r, x, y, ancla, ini, fin: ini + medio * 2, ty: y - 10 };
    });
  const [ra, rb] = escritos;
  // Dos rótulos que se tocan: el del punto más bajo baja un renglón.
  if (ra && rb && ra.ini < rb.fin + 6 && rb.ini < ra.fin + 6 && Math.abs(ra.ty - rb.ty) < 16) {
    const [alta, baja] = ra.y <= rb.y ? [ra, rb] : [rb, ra];
    baja.ty = Math.min(Math.max(baja.y, alta.y) + 20, base - 4);
  }
  // Con `detalle` el nombre lo lleva el recorrido: el dibujo no se anuncia dos veces.
  const nombre = detalle ? undefined : aria;
  const dibujo = (
    <svg className="chart" style={{ height: alto, maxHeight: "none" }} viewBox={`0 0 ${ancho} ${alto}`} role={nombre ? "img" : undefined} aria-label={nombre} aria-hidden={nombre ? undefined : true}>
      <line className="grid" x1={p} x2={ancho - p} y1={base} y2={base} />
      <line className="grid" x1={p} x2={ancho - p} y1={f1((base + techo) / 2)} y2={f1((base + techo) / 2)} strokeDasharray="3 5" />
      {ultimo ? <path d={`${d} L${f1(ultimo[0])} ${base} L${f1(pts[0]![0])} ${base}Z`} className="area" fillOpacity={0.5} /> : null}
      {comparativa && comparativa.length > 1 ? <path d={trazo(comparativa.map((v, i) => punto(v, i, comparativa.length)))} className="ln2" /> : null}
      <path d={d} className="ln" pathLength={1} />
      {pts.map((q, i) => (
        <circle key={i} className="dot" cx={f1(q[0])} cy={f1(q[1])} r={pts.length > 16 ? 0 : 3.4}>
          <title>{textos?.[i] ?? `${etiquetas[i] ?? ""}: ${formato(valores[i]!)}`}</title>
        </circle>
      ))}
      {pts.map((q, i) =>
        (pts.length - 1 - i) % paso === 0 ? (
          <text key={i} className="axis" x={f1(q[0])} y={alto - 4} textAnchor={i === pts.length - 1 && pts.length > 1 ? "end" : i === 0 ? "start" : "middle"}>
            {etiquetas[i] ?? ""}
          </text>
        ) : null,
      )}
      {escritos.map((r) => (
        <g key={r.indice} data-testid="linea-rotulo">
          <circle className="dot" cx={f1(r.x)} cy={f1(r.y)} r={4} />
          <text className="rotulo" x={f1(r.x)} y={f1(r.ty)} textAnchor={r.ancla}>
            {r.texto}
          </text>
        </g>
      ))}
    </svg>
  );
  return (
    <div ref={ref} className="min-w-0">
      {detalle && detalle.length === pts.length ? (
        <Recorrido detalle={detalle} puntos={pts} ancho={ancho} alto={alto} aria={aria}>
          {dibujo}
        </Recorrido>
      ) : (
        <Globo forma="linea">{dibujo}</Globo>
      )}
    </div>
  );
}

export interface ParteDona {
  readonly etiqueta: string;
  readonly valor: number;
  /** Color propio (variable del sistema) cuando la parte ya tiene uno en otra pieza; sin el, el tono de la serie. */
  readonly color?: string;
}
const ARCO = ["a0", "a1", "a2", "a3", "a4", "a5"] as const;
const TONO = ["var(--serie-1)", "var(--serie-2)", "var(--serie-4)", "var(--serie-3)", "var(--serie-5)", "var(--serie-6)"] as const;

/** Anillo con una cifra al centro y, si hace falta, de que es (`centroNota`). */
export function Anillo({ partes, centro, centroNota, lado = 124, aria, formato = entero }: { readonly partes: readonly ParteDona[]; readonly centro?: string; readonly centroNota?: string; readonly lado?: number; readonly aria?: string; readonly formato?: Formato }) {
  const r = lado / 2 - 12;
  const tot = partes.reduce((a, x) => a + x.valor, 0) || 1;
  let inicio = 0;
  return (
    <Globo forma="dona">
      <svg className="donut" viewBox={`0 0 ${lado} ${lado}`} width={lado} height={lado} role={aria ? "img" : undefined} aria-label={aria} aria-hidden={aria ? undefined : true}>
        <g transform={`rotate(-90 ${lado / 2} ${lado / 2})`}>
          {partes.map((x, i) => {
            const largo = (x.valor / tot) * 100;
            const desde = inicio;
            inicio += largo;
            const visible = partes.length === 1 ? 100 : Math.max(largo - 0.8, 0.2);
            return (
              <circle key={x.etiqueta} className={cn("arc", ARCO[i % 6])} style={x.color ? { stroke: x.color } : undefined} cx={lado / 2} cy={lado / 2} r={r} pathLength={100} strokeDasharray={`${visible.toFixed(2)} ${(100 - visible).toFixed(2)}`} strokeDashoffset={(-desde).toFixed(2)}>
                <title>{`${x.etiqueta}: ${formato(x.valor)} (${conPct(Math.round(largo))})`}</title>
              </circle>
            );
          })}
        </g>
        <text className="donut-n" x="50%" y={centroNota ? "44%" : "50%"} textAnchor="middle" dominantBaseline="central">
          {centro ?? ""}
        </text>
        {centroNota ? (
          <text className="donut-s" x="50%" y="61%" textAnchor="middle" dominantBaseline="central">
            {centroNota}
          </text>
        ) : null}
      </svg>
    </Globo>
  );
}

/** Leyenda del anillo: cuadro del tono, nombre y valor. */
export function Leyenda({ partes, formato = entero }: { readonly partes: readonly ParteDona[]; readonly formato?: Formato }) {
  return (
    <div className="leyenda">
      {partes.map((x, i) => (
        <span key={x.etiqueta}>
          <i style={{ background: x.color ?? TONO[i % 6] }} />
          {x.etiqueta} · {formato(x.valor)}
        </span>
      ))}
    </div>
  );
}

/** Barras horizontales que se dibujan de izquierda a derecha. */
export function BarrasH({ filas, formato = entero }: { readonly filas: readonly { readonly etiqueta: string; readonly valor: number; readonly nota?: string }[]; readonly formato?: Formato }) {
  const mx = Math.max(...filas.map((r) => r.valor), 1);
  return (
    <Globo forma="filas">
      <div className="hbars">
        {filas.map((r, i) => (
          <div className="hb" key={r.etiqueta} data-globo={`${r.etiqueta}: ${formato(r.valor)}${r.nota ? ` · ${r.nota}` : ""}`}>
            <span className="truncate" title={r.etiqueta}>{r.etiqueta}</span>
            <span className="hb-t">
              <i style={{ ["--i" as string]: i, width: `${((Math.max(r.valor, 0) / mx) * 100).toFixed(1)}%` }} />
            </span>
            <span className="hb-v">{formato(r.valor)}</span>
          </div>
        ))}
      </div>
    </Globo>
  );
}

/** Avance 0-100 contra una meta. */
export function Progreso({ valor, etiqueta }: { readonly valor: number; readonly etiqueta?: string }) {
  const v = Math.max(0, Math.min(100, valor));
  return (
    <div className="prog ink" role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={etiqueta}>
      <i style={{ width: `${v}%` }} />
    </div>
  );
}

export interface PanelPeriodo {
  readonly clave: string;
  readonly nombre: string;
  readonly contenido: React.ReactNode;
}

/** Botones que cambian de gráfica (Días · Semanas · Meses) sin volver a pedir la página. */
export function Periodos({ paneles, inicial, etiqueta }: { readonly paneles: readonly PanelPeriodo[]; readonly inicial?: string; readonly etiqueta: string }) {
  const [clave, setClave] = React.useState(inicial ?? paneles[0]?.clave);
  const activo = paneles.find((p) => p.clave === clave) ?? paneles[0];
  if (!activo) return null;
  return (
    <>
      {paneles.length > 1 ? (
        <div className="periodos" role="group" aria-label={etiqueta}>
          {paneles.map((p) => (
            <button key={p.clave} type="button" className={p.clave === activo.clave ? "on" : undefined} aria-pressed={p.clave === activo.clave} onClick={() => setClave(p.clave)}>
              {p.nombre}
            </button>
          ))}
        </div>
      ) : null}
      <div key={activo.clave}>{activo.contenido}</div>
    </>
  );
}
