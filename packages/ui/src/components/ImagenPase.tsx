import { cn } from "../lib/utils";

/** Renders de «El pase» (`apps/web/public/images/pase`). Van donde falta contenido; nunca en una tabla, junto a dinero ni como si fueran un platillo. */
export const IMAGENES_PASE = [
  "moto", "comanda", "bolsa", "campana", "carta", "mesa", "terminal", "conversacion", "fachada", "calendario", "comal",
  "empaque", "clientes", "promocion", "caja", "seguridad", "llamada", "equipo", "grafica", "ruta", "reloj", "archivo",
  "cocina", "candado-abierto",
] as const;
export type NombreImagenPase = (typeof IMAGENES_PASE)[number];

/** Decorativa: el texto de al lado ya dice lo que pasa. Solo a 320 px se pide el archivo grande. */
export function ImagenPase({ nombre, tamano = 120, className }: { readonly nombre: NombreImagenPase; readonly tamano?: 96 | 120 | 160 | 320; readonly className?: string }) {
  return (
    <img
      src={`/images/pase/${tamano === 320 ? "g/" : ""}${nombre}.webp`}
      width={tamano}
      height={tamano}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      data-testid="imagen-pase"
      className={cn("img-pase", className)}
    />
  );
}
