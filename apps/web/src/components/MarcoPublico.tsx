// Marco de las pantallas públicas con una sola tarjeta: invitación, elegir organización, regreso de Google, enlaces de la cuenta y registro.
import type { ReactNode } from "react";
import { AtiendeWordmark } from "@atiende/ui";
import "../pages/acceso.css";

export interface MarcoPublicoProps {
  readonly titulo: string;
  readonly descripcion?: string;
  readonly children?: ReactNode;
  /** Tarjeta de formulario (420 px) o de seleccion (520 px). @default "form" */
  readonly ancho?: "form" | "lista";
}

export function MarcoPublico({ titulo, descripcion, children, ancho = "form" }: MarcoPublicoProps) {
  return (
    <main className="pub">
      <div className={`flex w-full flex-col gap-5 ${ancho === "lista" ? "max-w-[520px]" : "max-w-[420px]"}`}>
        <header className="flex justify-center">
          <AtiendeWordmark markClassName="h-6 w-auto" className="[&>span]:text-xl [&>span]:leading-6" />
        </header>
        <section className="flex flex-col gap-4 card p-6">
          <div>
            <h1 className="!text-left !text-[22px]">{titulo}</h1>
            {descripcion && <p className="mt-1 text-ui text-muted-foreground">{descripcion}</p>}
          </div>
          {children}
        </section>
      </div>
    </main>
  );
}
