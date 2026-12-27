// Marco de las pantallas públicas con una sola tarjeta: invitación, elegir organización, regreso de Google, enlaces de la cuenta y registro.
import type { ReactNode } from "react";
import { AtiendeWordmark, ImagenPase, cn } from "@atiende/ui";
import type { NombreImagenPase } from "@atiende/ui";
import "../pages/acceso.css";

export interface MarcoPublicoProps {
  readonly titulo: string;
  readonly descripcion?: string;
  readonly children?: ReactNode;
  /** Tarjeta de formulario (420 px) o de seleccion (520 px). @default "form" */
  readonly ancho?: "form" | "lista";
  /** Render sobre el título. Con menos de 700 px de alto se oculta: el formulario manda. */
  readonly imagen?: NombreImagenPase;
  /** Segunda columna, solo desde 1024 px; por debajo no se pinta y la tarjeta queda igual. */
  readonly lateral?: ReactNode;
}

export function MarcoPublico({ titulo, descripcion, children, ancho = "form", imagen, lateral }: MarcoPublicoProps) {
  const columna = (
    <div className={cn("flex w-full flex-col gap-5", ancho === "lista" ? "max-w-[520px]" : "max-w-[420px]")}>
      <header className="flex justify-center">
        <AtiendeWordmark markClassName="h-6 w-auto" className="[&>span]:text-xl [&>span]:leading-6" />
      </header>
      <section className="flex flex-col gap-4 card p-6">
        <div>
          {imagen ? <ImagenPase nombre={imagen} tamano={96} className="mb-2 [@media(max-height:699px)]:hidden" /> : null}
          <h1 className="!text-left !text-[22px]">{titulo}</h1>
          {descripcion && <p className="mt-1 text-ui text-muted-foreground">{descripcion}</p>}
        </div>
        {children}
      </section>
    </div>
  );
  return (
    <main className="pub">
      {lateral ? (
        <div className="flex w-full max-w-[1040px] items-center justify-center gap-16">
          {columna}
          <aside className="hidden w-full max-w-[400px] lg:block">{lateral}</aside>
        </div>
      ) : (
        columna
      )}
    </main>
  );
}
