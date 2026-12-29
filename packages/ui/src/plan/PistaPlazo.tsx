// Un plazo dibujado: cuánto se ha ido y, si ya venció, lo que se pasó sale a la derecha en rojo. El texto lo escribe la página; aquí no se cuentan días.
import { CircleAlert } from "../iconos.ts";
import { cn } from "../lib/utils";

type Momento = Date | string | number;
export interface PistaPlazoProps {
  readonly inicio: Momento;
  readonly vence: Momento;
  readonly ahora: Momento;
  /** «Faltan 6 días» o «Venció hace 3 días»: siempre a la vista. */
  readonly texto: string;
}

/** Ancho del plazo cuando ya venció; el resto es para lo que se pasó, a la misma escala hasta donde alcanza. */
const PLAZO_VENCIDO = 75;

/** `null` si las fechas no forman un plazo: entonces solo va el texto. */
export function medirPlazo(inicio: Momento, vence: Momento, ahora: Momento): { readonly plazo: number; readonly ido: number; readonly pasado: number } | null {
  const [a, b, c] = [inicio, vence, ahora].map((m) => new Date(m).getTime()) as [number, number, number];
  if (![a, b, c].every(Number.isFinite) || b <= a) return null;
  const parte = (c - a) / (b - a);
  if (parte <= 1) return { plazo: 100, ido: Math.max(0, parte) * 100, pasado: 0 };
  return { plazo: PLAZO_VENCIDO, ido: PLAZO_VENCIDO, pasado: Math.min(100 - PLAZO_VENCIDO, (parte - 1) * PLAZO_VENCIDO) };
}

export function PistaPlazo({ inicio, vence, ahora, texto }: PistaPlazoProps) {
  const m = medirPlazo(inicio, vence, ahora);
  const vencido = m !== null && m.pasado > 0;
  return (
    <div className="grid min-w-0 gap-1.5" data-testid="pista-plazo" data-vencido={vencido || undefined}>
      {m ? (
        <div aria-hidden="true" className="relative h-2">
          <span className={cn("absolute inset-y-0 left-0 bg-chart-6", vencido ? "rounded-l-full" : "rounded-full")} style={{ width: `${m.plazo}%` }} />
          <span className={cn("absolute inset-y-0 left-0", vencido ? "rounded-l-full bg-chart-4" : "rounded-full bg-chart-1")} style={{ width: `${m.ido}%` }} />
          {vencido ? <span data-testid="plazo-pasado" className="absolute inset-y-0 rounded-r-full bg-destructive" style={{ left: `calc(${m.plazo}% + 2px)`, width: `max(4px, calc(${m.pasado}% - 2px))` }} /> : null}
          <i className="absolute -inset-y-1 w-0.5 -translate-x-full bg-foreground" style={{ left: `${m.plazo}%` }} />
        </div>
      ) : null}
      <span className={cn("flex items-center gap-1 text-xs", vencido ? "font-semibold text-destructive" : "text-muted-foreground")}>
        {vencido ? <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" /> : null}
        {texto}
      </span>
    </div>
  );
}
