// El mensaje como lo leerá el cliente, dentro de un teléfono. Solo pinta el texto que se le da, tal cual está escrito: no completa ni inventa respuestas.
import type { ReactNode } from "react";
import { AtiendeMark } from "../components/AtiendeLogo";
import { cn } from "../lib/utils";

export interface VistaMensajeProps {
  /** Quién escribe: el agente o el negocio. */
  readonly nombre: string;
  readonly detalle?: string;
  /** Vacío o `null`: no hay globo, solo `sinTexto`. */
  readonly texto: string | null;
  readonly sinTexto?: string;
  readonly aria: string;
  readonly pie?: ReactNode;
  readonly className?: string;
}

export function VistaMensaje({ nombre, detalle, texto, sinTexto, aria, pie, className }: VistaMensajeProps) {
  return (
    <figure aria-label={aria} data-testid="vista-mensaje" className={cn("m-0 w-full max-w-[300px]", className)}>
      <div className="overflow-hidden rounded-[28px] border-[6px] border-foreground bg-card shadow-sm">
        <div className="flex items-center gap-2.5 border-b border-border px-3 py-2.5">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft [&_svg]:h-3.5 [&_svg]:w-auto">
            <AtiendeMark />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-foreground">{nombre}</span>
            {detalle ? <span className="block truncate text-xs text-muted-foreground">{detalle}</span> : null}
          </span>
        </div>
        <div className="flex min-h-40 flex-col justify-end gap-2 bg-background px-3 py-4">
          {texto?.trim() ? (
            <p data-testid="vista-mensaje-texto" className="m-0 w-fit max-w-[92%] whitespace-pre-wrap break-words rounded-2xl rounded-bl-md border border-border bg-card px-3 py-2 text-sm text-foreground">
              {texto}
            </p>
          ) : sinTexto ? (
            <p className="m-0 text-center text-xs text-muted-foreground">{sinTexto}</p>
          ) : null}
        </div>
      </div>
      {pie ? <figcaption className="mt-3 flex flex-col items-stretch gap-2 text-xs text-muted-foreground">{pie}</figcaption> : null}
    </figure>
  );
}
