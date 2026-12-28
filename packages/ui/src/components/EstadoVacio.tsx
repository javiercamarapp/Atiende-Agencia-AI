import { createContext, useContext } from "react";
import type { ComponentType } from "react";
import { Info } from "lucide-react";

import { cn } from "../lib/utils";
import { useT } from "../i18n/proveedor";
import { comun } from "../i18n/mensajes/comun.ts";
import { ImagenPase, type NombreImagenPase } from "./ImagenPase";

type IconType = ComponentType<{ className?: string; strokeWidth?: number | string }>;

/** Variante por defecto de EstadoVacio en un subarbol: restaurantes la pone en "centrado" (el del repo suelto); el resto queda en "fila" (Likida). */
const VarianteEstadoVacioContext = createContext<"centrado" | "fila">("fila");
export const VarianteEstadoVacioProvider = VarianteEstadoVacioContext.Provider;

/**
 * Estado vacio: `variante="fila"` es el de Likida (kit.tsx; spec UNI-3c 6.5):
 * tarjeta p-4 con chip de icono de 36 px (canvas + hairline, icono de 17 px en el
 * color de marca) y el texto a la derecha. Patron "nunca inventar una cifra":
 * se muestra cuando no hay dato real, en vez de simular un cero o dejar la
 * pantalla en blanco. REQ-UX-002.
 */
export function EstadoVacio({
  icon: Icon = Info,
  titulo: tituloProp,
  mensaje,
  accion,
  compacto = false,
  imagen,
  variante: varianteProp,
  tituloNivel1 = false,
  className,
}: {
  icon?: IconType;
  titulo?: string;
  mensaje: string;
  accion?: React.ReactNode;
  /** Relleno p-3 en lugar de p-4, para vacíos dentro de una tarjeta o tabla. */
  compacto?: boolean;
  /** Render de «El pase» para una página sin nada: ocupa el lugar del ícono y quita el borde. Con `compacto` se ignora; en una lista filtrada no va. */
  imagen?: NombreImagenPase;
  /**
   * "centrado" (el del repo suelto; es el valor por defecto dentro de restaurantes via VarianteEstadoVacioProvider): icono grande tenue centrado, texto debajo, `py-10`.
   * "fila": chip de icono a la izquierda y texto a la derecha, para vacios dentro de una lista o celda.
   */
  variante?: "centrado" | "fila";
  /** El titulo es el nivel 1 de la pantalla (p. ej. el 404 dentro del shell): el encabezado del shell cede su nombre de ruta. */
  tituloNivel1?: boolean;
  className?: string;
}) {
  const t = useT(comun);
  const titulo = tituloProp ?? t("comun.sinDatos");
  const porDefecto = useContext(VarianteEstadoVacioContext);
  const variante = varianteProp ?? porDefecto;
  const conImagen = imagen !== undefined && !compacto;
  const nivel = tituloNivel1 ? ({ role: "heading", "aria-level": 1 } as const) : {};
  return (
    <div role="status" className={cn("vacio-box", conImagen && "vacio-pase", compacto && "py-5", variante === "fila" && "sm:py-6", className)}>
      {conImagen ? <ImagenPase nombre={imagen} /> : <span className="placa placa-l" aria-hidden="true"><Icon /></span>}
      <p {...nivel} className="font-semibold text-foreground">{titulo}</p>
      <p className="max-w-md text-ui">{mensaje}</p>
      {accion ? <div className="mt-2">{accion}</div> : null}
    </div>
  );
}
