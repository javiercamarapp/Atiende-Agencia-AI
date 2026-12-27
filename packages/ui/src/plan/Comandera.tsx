// La carga de la cocina como se ve en la cocina: ranuras y comandas colgadas. Con más de diez lugares, una barra continua. Decorativa: el texto lo pone quien la usa.
import { cn } from "../lib/utils";

export interface ComanderaProps {
  readonly abiertos: number;
  readonly capacidad: number;
  /** Sobre el riel oscuro o sobre tarjeta. */
  readonly fondo?: "oscuro" | "claro";
  readonly className?: string;
}

const MAX_RANURAS = 10;
export type NivelCocina = "normal" | "casi" | "llena";
/** Desde 85 % casi llena; al 100 %, llena. */
export function nivelCocina(abiertos: number, capacidad: number): NivelCocina {
  const f = capacidad > 0 ? abiertos / capacidad : 0;
  return f >= 1 ? "llena" : f >= 0.85 ? "casi" : "normal";
}

export function Comandera({ abiertos, capacidad, fondo = "claro", className }: ComanderaProps) {
  if (!(capacidad > 0)) return null;
  const nivel = nivelCocina(abiertos, capacidad);
  const oscuro = fondo === "oscuro";
  // Sobre oscuro el ámbar de tinta no se ve: va el tinte claro, y la palabra acompaña siempre.
  const lleno = nivel === "normal" ? (oscuro ? "fill-white" : "fill-chart-1") : oscuro ? "fill-warning-tint" : "fill-warning";
  const vacio = oscuro ? "fill-white/20" : "fill-chart-6";
  const barra = oscuro ? "fill-white/60" : "fill-chart-2";
  const n = Math.max(0, abiertos);
  const paso = 40 / capacidad;
  const ancho = Math.min(paso - 1.5, 8);
  return (
    <svg viewBox="0 0 44 36" width={44} height={36} aria-hidden="true" data-testid="comandera" data-nivel={nivel} className={cn("block shrink-0", className)}>
      <rect x={1} y={2} width={42} height={3.5} rx={1.75} className={barra} />
      {capacidad > MAX_RANURAS ? (
        <>
          <rect x={2} y={14} width={40} height={12} rx={4} className={vacio} />
          <rect x={2} y={14} width={Math.max(n > 0 ? 4 : 0, Math.min(1, n / capacidad) * 40)} height={12} rx={4} className={lleno} />
        </>
      ) : (
        Array.from({ length: capacidad }, (_, i) => (
          <rect key={i} data-llena={i < n || undefined} x={2 + i * paso + (paso - ancho) / 2} y={8} width={ancho} height={i < n ? 25 : 10} rx={1.5} className={i < n ? lleno : vacio} />
        ))
      )}
    </svg>
  );
}
