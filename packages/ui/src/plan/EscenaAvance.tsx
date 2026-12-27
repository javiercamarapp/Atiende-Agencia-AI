// El restaurante se va encendiendo: una base apagada y una capa por paso hecho, todas del mismo encuadre. Es decorativa (el «1 de 3 listos» de al lado
// es el dato). Lo que ya estaba hecho al abrir sale puesto; lo que se completa aquí entra en 400 ms. Si la base no carga, sale `respaldo`.
import { useState, type ReactNode } from "react";
import { cn } from "../lib/utils";

/** De abajo hacia arriba. */
export const CAPAS_AVANCE = ["horario", "menu", "direccion", "whatsapp", "entregas"] as const;
export type CapaAvance = (typeof CAPAS_AVANCE)[number];
export interface EscenaAvanceProps {
  /** Los pasos hechos; `null` mientras se leen (sale la base sola y no cuenta como «al abrir»). */
  readonly hechas: readonly CapaAvance[] | null;
  readonly respaldo?: ReactNode;
  readonly className?: string;
}

export function EscenaAvance({ hechas, respaldo = null, className }: EscenaAvanceProps) {
  const [alAbrir, setAlAbrir] = useState(hechas);
  const [falla, setFalla] = useState(false);
  if (alAbrir === null && hechas !== null) setAlAbrir(hechas);
  if (falla) return <>{respaldo}</>;
  const capa = "absolute inset-0 size-full object-contain";
  return (
    <div aria-hidden="true" data-testid="escena-avance" className={cn("relative aspect-video w-full", className)}>
      <img src="/images/pasos/base.webp" width={1280} height={720} alt="" decoding="async" draggable={false} className={capa} onError={() => setFalla(true)} />
      {CAPAS_AVANCE.filter((c) => hechas?.includes(c)).map((c) => (
        <img
          key={c}
          src={`/images/pasos/${c}.webp`}
          width={1280}
          height={720}
          alt=""
          decoding="async"
          draggable={false}
          data-capa={c}
          className={cn(capa, alAbrir !== null && !alAbrir.includes(c) && "motion-safe:animate-[fadein_400ms_cubic-bezier(.2,.8,.2,1)_both]")}
          onError={(e) => {
            e.currentTarget.style.visibility = "hidden";
          }}
        />
      ))}
    </div>
  );
}
