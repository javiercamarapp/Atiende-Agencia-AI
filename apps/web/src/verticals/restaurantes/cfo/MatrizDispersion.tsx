// CFO-08 · matriz popularidad × ingreso de los platillos: dispersión SVG simple. Eje X = unidades vendidas, eje Y = ingreso; las líneas guía son la
// mediana de cada eje y dividen los cuadrantes Estrella / Caballo / Puzzle / Perro (la misma regla que usa el servicio). SIN margen: el cuadrante
// no usa el costo del platillo hasta que se capture (fase 2); el rótulo lo dice. Cada punto lleva su nombre en `<title>` y en el texto cuando cabe.
import type { PuntoMatriz } from "@atiende/domain-restaurantes/cfo";
import { FotoPlatillo, cn, etiquetasTraducidas, useAnchoMedido, useT } from "@atiende/ui";
import { FichaPunto } from "@atiende/ui/plan/FichaPunto";
import { restaurantesCfoPlatillos } from "@atiende/ui/i18n/restaurantes/cfoPlatillos";

type Cuadrante = PuntoMatriz["cuadrante"];
const CUADRANTES: readonly Cuadrante[] = ["estrella", "popular", "rentable", "revisar"];
/** Etiquetas en el idioma activo (i18n): cada lectura traduce; en espanol, los textos de siempre. */
export const ETIQUETA_CUADRANTE: Readonly<Record<Cuadrante, string>> = etiquetasTraducidas<Cuadrante>(CUADRANTES, (c) => `restaurantes.cfoPlatillos.cuadrante.${c}` as const, restaurantesCfoPlatillos);
const DESCRIPCION: Readonly<Record<Cuadrante, string>> = etiquetasTraducidas<Cuadrante>(CUADRANTES, (c) => `restaurantes.cfoPlatillos.desc.${c}` as const, restaurantesCfoPlatillos);

// viewBox = ancho real medido (1:1): rotulos de 12 px tambien en el movil.
const ANCHO_INICIAL = 520;
const ALTO = 300;
const MARGEN = { izq: 30, der: 16, arr: 16, abajo: 34 } as const;
const TENUE = "hsl(var(--muted-foreground))";
const TRAZO = "hsl(var(--primary))";
const MAX_ETIQUETAS = 10;
/** En el teléfono solo caben los cinco de más ingreso; el resto está en «Ver datos» y al tocar el punto. */
const MAX_ETIQUETAS_ANGOSTO = 5;
const ANCHO_ANGOSTO = 460;
const corto = (nombre: string): string => (nombre.length > 22 ? `${nombre.slice(0, 21)}…` : nombre);

interface Caja { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }
const seTocan = (a: Caja, b: Caja): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

const mediana = (v: readonly number[]): number => {
  const o = [...v].sort((a, b) => a - b);
  if (o.length === 0) return 0;
  const m = Math.floor(o.length / 2);
  return o.length % 2 === 1 ? o[m]! : (o[m - 1]! + o[m]!) / 2;
};

export interface MatrizDispersionProps {
  readonly puntos: readonly PuntoMatriz[];
  readonly formatoIngreso: (centavos: number) => string;
  readonly formatoUnidades: (n: number) => string;
  readonly sinDatos?: string;
  /** El platillo elegido (aquí o en la lista): sus vecinos bajan y su foto sale junto al punto. */
  readonly elegido?: string | null;
  readonly alElegir?: (productoRef: string | null) => void;
  readonly fotoDe?: (productoRef: string) => string | null;
}

export function MatrizDispersion({ puntos, formatoIngreso, formatoUnidades, sinDatos, elegido = null, alElegir, fotoDe }: MatrizDispersionProps) {
  const t = useT(restaurantesCfoPlatillos);
  const [refSvg, ancho] = useAnchoMedido<SVGSVGElement>(ANCHO_INICIAL);
  if (puntos.length === 0) {
    return (
      <p role="status" data-testid="grafica-sin-datos" className="py-6 text-center text-xs text-faint">
        {sinDatos ?? t("restaurantes.cfoPlatillos.sinVentasMatriz")}
      </p>
    );
  }
  const maxX = Math.max(...puntos.map((p) => p.unidades), 1);
  const maxY = Math.max(...puntos.map((p) => p.ingresoCentavos), 1);
  const medX = mediana(puntos.map((p) => p.unidades));
  const medY = mediana(puntos.map((p) => p.ingresoCentavos));
  const w = ancho - MARGEN.izq - MARGEN.der;
  const h = ALTO - MARGEN.arr - MARGEN.abajo;
  // Escala de raíz cuadrada: un platillo que domina las ventas no aplasta a los demás contra el origen (los ejes lo dicen).
  // El mayor queda al 88 % de cada eje, para que su punto y su nombre no pisen la esquina.
  const x = (v: number): number => MARGEN.izq + Math.sqrt(v / maxX) * w * 0.88;
  const y = (v: number): number => MARGEN.arr + h - Math.sqrt(v / maxY) * h * 0.88;
  // Cada nombre busca un lugar libre junto a su punto; si no lo hay, no se encima: se queda en el globo y en «Ver datos».
  const ocupado: Caja[] = [
    ...puntos.map((p) => ({ x0: x(p.unidades) - 6, x1: x(p.unidades) + 6, y0: y(p.ingresoCentavos) - 6, y1: y(p.ingresoCentavos) + 6 })),
    ...CUADRANTES.map((c) => {
      const derecha = c === "estrella" || c === "popular";
      const abajo = c === "popular" || c === "revisar";
      const largo = ETIQUETA_CUADRANTE[c].length * 6.6 + 8;
      const x0 = derecha ? MARGEN.izq + w - largo : MARGEN.izq;
      const y0 = abajo ? MARGEN.arr + h - 18 : MARGEN.arr;
      return { x0, x1: x0 + largo, y0, y1: y0 + 18 };
    }),
  ];
  const rotulos = new Map<string, { readonly x: number; readonly y: number; readonly ancla: "start" | "end" }>();
  for (const p of [...puntos].sort((a, b) => b.ingresoCentavos - a.ingresoCentavos).slice(0, ancho < ANCHO_ANGOSTO ? MAX_ETIQUETAS_ANGOSTO : MAX_ETIQUETAS)) {
    const largo = corto(p.nombre).length * 6.6;
    const cx = x(p.unidades);
    const cy = y(p.ingresoCentavos);
    for (const dy of [4, -9, 17]) {
      const lugar = ([1, -1] as const)
        .map((lado) => ({ x: cx + lado * 10, y: cy + dy, ancla: lado === 1 ? ("start" as const) : ("end" as const), caja: { x0: lado === 1 ? cx + 8 : cx - 10 - largo, x1: lado === 1 ? cx + 10 + largo : cx - 8, y0: cy + dy - 11, y1: cy + dy + 3 } }))
        .find((c) => c.caja.x0 >= MARGEN.izq && c.caja.x1 <= MARGEN.izq + w && c.caja.y0 >= MARGEN.arr && c.caja.y1 <= MARGEN.arr + h && !ocupado.some((o) => seTocan(o, c.caja)) &&
          // Un nombre más cerca de otro punto se leería como el de ese otro.
          puntos.every((q) => q === p || Math.hypot(x(q.unidades) - c.x, y(q.ingresoCentavos) - (c.y - 4)) > Math.hypot(cx - c.x, cy - (c.y - 4))));
      if (lugar) {
        ocupado.push(lugar.caja);
        rotulos.set(p.productoRef, lugar);
        break;
      }
    }
  }
  const sel = elegido === null ? undefined : puntos.find((p) => p.productoRef === elegido);
  const foto = sel ? (fotoDe?.(sel.productoRef) ?? null) : null;
  // La ficha del elegido va del lado con más lugar y no se sale del marco.
  const ficha = sel ? { x: x(sel.unidades), y: Math.min(Math.max(y(sel.ingresoCentavos), MARGEN.arr + 26), MARGEN.arr + h - 26), izq: x(sel.unidades) > ancho / 2 } : null;
  const resumen = (["estrella", "popular", "rentable", "revisar"] as const)
    .map((c) => `${ETIQUETA_CUADRANTE[c]}: ${puntos.filter((p) => p.cuadrante === c).map((p) => p.nombre).join(", ") || t("restaurantes.cfoPlatillos.ninguno")}`)
    .join("; ");
  return (
    <div data-testid="matriz-dispersion" className="min-w-0">
      <div className="relative">
      <svg ref={refSvg} viewBox={`0 0 ${ancho} ${ALTO}`} role={alElegir ? "group" : "img"} aria-label={t("restaurantes.cfoPlatillos.matrizAria", { resumen })} className="block h-auto w-full">
        <rect x={MARGEN.izq} y={MARGEN.arr} width={w} height={h} fill="none" stroke={TENUE} strokeOpacity={0.3} />
        <line x1={x(medX)} x2={x(medX)} y1={MARGEN.arr} y2={MARGEN.arr + h} stroke={TENUE} strokeOpacity={0.5} strokeDasharray="4 3" data-testid="matriz-mediana-x" />
        <line x1={MARGEN.izq} x2={MARGEN.izq + w} y1={y(medY)} y2={y(medY)} stroke={TENUE} strokeOpacity={0.5} strokeDasharray="4 3" data-testid="matriz-mediana-y" />
        <text x={MARGEN.izq + w - 4} y={MARGEN.arr + 12} textAnchor="end" fontSize={12} fill={TENUE}>
          {ETIQUETA_CUADRANTE.estrella}
        </text>
        <text x={MARGEN.izq + w - 4} y={MARGEN.arr + h - 6} textAnchor="end" fontSize={12} fill={TENUE}>
          {ETIQUETA_CUADRANTE.popular}
        </text>
        <text x={MARGEN.izq + 4} y={MARGEN.arr + 12} fontSize={12} fill={TENUE}>
          {ETIQUETA_CUADRANTE.rentable}
        </text>
        <text x={MARGEN.izq + 4} y={MARGEN.arr + h - 6} fontSize={12} fill={TENUE}>
          {ETIQUETA_CUADRANTE.revisar}
        </text>
        <text x={MARGEN.izq + w / 2} y={ALTO - 6} textAnchor="middle" fontSize={12} fill={TENUE}>
          {t("restaurantes.cfoPlatillos.ejeX")}
        </text>
        <text x={12} y={MARGEN.arr + h / 2} textAnchor="middle" fontSize={12} fill={TENUE} transform={`rotate(-90 12 ${MARGEN.arr + h / 2})`}>
          {t("restaurantes.cfoPlatillos.ejeY")}
        </text>
        {puntos.map((p) => {
          const fuerte = p.cuadrante === "estrella";
          const rotulo = rotulos.get(p.productoRef);
          return (
            <g
              key={p.productoRef}
              data-testid="matriz-punto"
              data-cuadrante={p.cuadrante}
              className={cn("motion-safe:transition-opacity motion-safe:duration-[160ms]", sel && sel !== p && "opacity-45", alElegir && "cursor-pointer")}
              onClick={alElegir ? () => alElegir(sel === p ? null : p.productoRef) : undefined}
            >
              {/* Área de toque: el punto mide 12 px. */}
              {alElegir ? <circle cx={x(p.unidades)} cy={y(p.ingresoCentavos)} r={16} fill="transparent" /> : null}
              <circle cx={x(p.unidades)} cy={y(p.ingresoCentavos)} r={sel === p ? 8 : fuerte ? 6 : 5} fill={fuerte || sel === p ? TRAZO : "var(--serie-2)"} stroke="var(--panel)" strokeWidth={1.5}>
                <title>{t("restaurantes.cfoPlatillos.puntoTitulo", { nombre: p.nombre, unidades: formatoUnidades(p.unidades), ingreso: formatoIngreso(p.ingresoCentavos), cuadrante: ETIQUETA_CUADRANTE[p.cuadrante], descripcion: DESCRIPCION[p.cuadrante] })}</title>
              </circle>
              {rotulo && sel !== p && (
                <text x={rotulo.x} y={rotulo.y} textAnchor={rotulo.ancla} fontSize={12} fill={TENUE}>
                  {corto(p.nombre)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {sel && ficha ? (
        <FichaPunto izq={ficha.izq} x={ficha.x} y={ficha.y} ancho={ancho} alto={ALTO}>
          <FotoPlatillo src={foto} nombre={sel.nombre} />
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold text-foreground">{sel.nombre}</span>
            <span className="block whitespace-nowrap text-xs tabular-nums text-muted-foreground">{`${formatoUnidades(sel.unidades)} · ${formatoIngreso(sel.ingresoCentavos)}`}</span>
          </span>
        </FichaPunto>
      ) : null}
      </div>
      <p className="mt-1 text-xs text-muted-foreground" data-testid="matriz-sin-margen">
        {t("restaurantes.cfoPlatillos.matrizNota")}
      </p>
    </div>
  );
}
