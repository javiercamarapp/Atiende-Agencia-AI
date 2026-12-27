// Una fila de «Lo que me llega»: el aviso a la izquierda y un interruptor por canal, siempre en la misma columna.
import type { ReactNode } from "react";
import { cn } from "@atiende/ui";

const COLUMNAS = "grid grid-cols-[minmax(0,1fr)_64px] items-center gap-x-2 px-[18px]";
const CON_CORREO = "grid-cols-[minmax(0,1fr)_64px_64px]";

export function CabezaAvisos({ campana, correo }: { readonly campana: string; readonly correo?: string }) {
  return (
    <div aria-hidden="true" className={cn(COLUMNAS, "py-2 text-center text-xs font-medium text-muted-foreground", correo && CON_CORREO)}>
      <span />
      <span>{campana}</span>
      {correo ? <span>{correo}</span> : null}
    </div>
  );
}

export function FilaAviso({ titulo, ayuda, campana, correo, extra }: { readonly titulo: string; readonly ayuda: string; readonly campana: ReactNode; readonly correo?: ReactNode; readonly extra?: ReactNode }) {
  return (
    <div className={cn(COLUMNAS, "min-h-[52px] border-t border-border py-2.5", correo && CON_CORREO)}>
      <div className="min-w-0">
        <p className="li-t">{titulo}</p>
        <p className="m-0 mt-0.5 text-xs text-muted-foreground">{ayuda}</p>
        {extra}
      </div>
      <span className="grid min-h-11 place-items-center">{campana}</span>
      {correo ? <span className="grid min-h-11 place-items-center">{correo}</span> : null}
    </div>
  );
}

/** Ese aviso no existe por ese canal: raya a la vista y la razón para el lector. */
export function NoLlega({ texto }: { readonly texto: string }) {
  return (
    <span title={texto} className="text-muted-foreground">
      <span aria-hidden="true">–</span>
      <span className="sr-only">{texto}</span>
    </span>
  );
}
