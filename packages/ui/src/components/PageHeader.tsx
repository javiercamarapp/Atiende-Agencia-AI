import * as React from "react";
import { ArrowLeft, ChevronRight, Info } from "lucide-react";
import { Link } from "react-router-dom";

import { cn } from "../lib/utils";
import { useT } from "../i18n/proveedor";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { comun } from "../i18n/mensajes/comun.ts";
import { shell } from "../i18n/mensajes/shell.ts";
import { RanuraAvisosPagina } from "./AvisoPagina";
import { PestanasNav, PestanasNavContext } from "./navegacion/pestanas";

/** Grupo del menu de la pantalla activa (lo provee `VerticalShell`). */
export const GrupoNavContext = React.createContext<string | null>(null);

export interface PageHeaderMiga {
  readonly etiqueta: string;
  /** Ruta de react-router. La ultima miga (pagina actual) no lleva `to`. */
  readonly to?: string;
}

export interface PageHeaderAtras {
  /** @default "Volver" */
  readonly etiqueta?: string;
  readonly to: string;
}

export interface PageHeaderProps {
  /** El unico `<h1>` de la pantalla. */
  readonly titulo: React.ReactNode;
  /** Una frase con lo que pasa hoy en la pantalla. */
  readonly descripcion?: React.ReactNode;
  /** Botones de la pantalla, a la derecha del titulo. */
  readonly acciones?: React.ReactNode;
  readonly migas?: readonly PageHeaderMiga[];
  readonly atras?: PageHeaderAtras;
  /** Metadatos bajo el titulo (estado, fecha, id...). */
  readonly meta?: React.ReactNode;
  /** @deprecated El titulo va solo, sin antetitulo. Se acepta para no romper llamadas. */
  readonly eyebrow?: React.ReactNode;
  /** «¿Cómo leer esto?»: viñetas para pantallas con cifras derivadas. */
  readonly guia?: readonly React.ReactNode[];
  /** `false`: no pintar aqui las pestañas del menu (fichas de detalle). */
  readonly pestanas?: boolean;
  /** `false`: la pagina pinta sus propias pestanas y pone `RanuraAvisosPagina` debajo de ellas. */
  readonly avisos?: boolean;
  readonly className?: string;
}

/** Encabezado de pagina: titulo de 34 px, una frase, acciones a la derecha y debajo las pestañas de la tarea. */
export function PageHeader({ titulo, descripcion, acciones, migas, atras, meta, guia, pestanas = true, avisos = true, className }: PageHeaderProps) {
  const t = useT(comun, shell);
  const items = React.useContext(PestanasNavContext);
  return (
    <>
      <header className={cn("ph", className)}>
        <div>
          {migas && migas.length > 0 ? (
            <nav aria-label={t("comun.migas")}>
              <ol className="ph-migas">
                {migas.map((m, i) => {
                  const ultima = i === migas.length - 1;
                  return (
                    <li key={`${i}-${m.etiqueta}`} className="flex items-center gap-1.5">
                      {m.to && !ultima ? <Link to={m.to}>{m.etiqueta}</Link> : <span aria-current={ultima ? "page" : undefined}>{m.etiqueta}</span>}
                      {!ultima && <ChevronRight aria-hidden="true" className="size-3.5" />}
                    </li>
                  );
                })}
              </ol>
            </nav>
          ) : null}
          {atras ? (
            <Link to={atras.to} className="ph-migas w-fit hover:underline">
              <ArrowLeft aria-hidden="true" className="size-4" />
              {atras.etiqueta ?? t("comun.volver")}
            </Link>
          ) : null}
          <h1>{titulo}</h1>
          {descripcion !== undefined && descripcion !== null ? <p className="ph-s">{descripcion}</p> : null}
          {guia && guia.length > 0 ? (
            <Popover>
              <PopoverTrigger className="ph-meta hover:underline">
                <Info aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                {t("comun.comoLeerEsto")}
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[340px]">
                <ul className="grid list-disc gap-1.5 pl-4 text-ui">
                  {guia.map((punto, i) => (
                    <li key={i}>{punto}</li>
                  ))}
                </ul>
              </PopoverContent>
            </Popover>
          ) : null}
          {meta !== undefined ? <div className="ph-meta">{meta}</div> : null}
        </div>
        {acciones !== undefined && acciones !== null ? <div className="ph-a">{acciones}</div> : null}
      </header>
      {pestanas ? <PestanasNav items={items} etiqueta={t("shell.nav.secciones")} /> : null}
      {avisos ? <RanuraAvisosPagina /> : null}
    </>
  );
}
