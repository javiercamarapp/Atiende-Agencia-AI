// «De cada 100, vuelven 73»: cien puntos y 73 pintados. La frase va al lado y la escribe la página; aquí no se redondea nada.
import { cn } from "../lib/utils";

export interface CienPuntosProps {
  /** Entero de 0 a 100. Otro valor no se dibuja. */
  readonly n: number;
  /** Lo que oye el lector en vez de cien puntos. */
  readonly texto: string;
  /** Aparecen en onda. La página lo decide con `useEntradaUnica`. */
  readonly animar?: boolean;
}

export function CienPuntos({ n, texto, animar = false }: CienPuntosProps) {
  if (!Number.isInteger(n) || n < 0 || n > 100) return null;
  return (
    <div role="img" aria-label={texto} data-testid="cien-puntos" className="grid w-fit shrink-0 grid-cols-[repeat(10,10px)] gap-1.5 sm:grid-cols-[repeat(20,10px)]">
      {Array.from({ length: 100 }, (_, i) => (
        <i
          key={i}
          data-pintado={i < n || undefined}
          className={cn("size-2.5 rounded-full", i < n ? "bg-chart-1" : "bg-chart-6", animar && "motion-safe:animate-[fadein_260ms_ease-out_both]")}
          style={animar ? { animationDelay: `${Math.round(i * 2.4)}ms` } : undefined}
        />
      ))}
    </div>
  );
}
