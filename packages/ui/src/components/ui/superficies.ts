/*
 * Recetas UNICAS de las superficies flotantes (Dialog, AlertDialog, FormDialog,
 * Sheet, Popover, Select, Dropdown, Toast, Tooltip). Un solo lugar para el radio,
 * el borde, la sombra, el relleno y la animacion: cambiar aqui cambia la familia
 * completa. El repo suelto usa Radix + tailwindcss-animate (fade + zoom 95 + slide);
 * aqui la entrada del modal es escala + fade (`modal-in`) y en < md una hoja
 * inferior (`sheet-up`), todo apagado por prefers-reduced-motion (index.css).
 */

/** Un solo ancho de modal, 520 px como en Likida; `xl` (640) solo para lo que lleva tabla. */
export const TAMANOS_MODAL = {
  sm: "max-w-[min(520px,calc(100vw-32px))]",
  md: "max-w-[min(520px,calc(100vw-32px))]",
  lg: "max-w-[min(520px,calc(100vw-32px))]",
  xl: "max-w-[min(640px,calc(100vw-32px))]",
} as const;
export type TamanoModal = keyof typeof TAMANOS_MODAL;

/** Velo azul al 40 % con desenfoque de 2 px. */
export const OVERLAY_MODAL =
  "velo fixed inset-0 z-50 data-[state=closed]:animate-overlay-out";

/** Caja del modal en escritorio (centrada) y hoja inferior en movil. */
export const CAJA_MODAL =
  "fixed inset-0 z-50 m-auto grid h-fit max-h-[92dvh] w-full gap-4 overflow-y-auto capa capa-modal p-[18px] data-[state=closed]:animate-modal-out";
/** En telefono es la misma ventana centrada, a 16 px de cada orilla. */
export const CAJA_MODAL_MOVIL = "max-md:w-[calc(100vw-32px)]";

/** Boton de cierre: 44 px tactil en movil, 32 px en escritorio. */
export const BOTON_CIERRE_MODAL =
  "absolute right-2 top-2 flex size-11 items-center justify-center rounded-full text-foreground-2 transition-[color,background-color] duration-fast ease-brand hover:bg-canvas hover:text-foreground disabled:pointer-events-none md:size-8";

/** Ventana flotante ligera (Popover, menu, lista, tooltip): hairline, bg-popover, sombra elevada. */
export const SUPERFICIE_FLOTANTE = "menu-flota";

/** Chip circular con icono de la cabecera del modal. */
export const CHIP_ICONO_MODAL: Record<"default" | "danger" | "success" | "warning", string> = {
  default: "bg-primary/10 text-primary",
  danger: "bg-destructive-tint text-destructive",
  success: "bg-success-tint text-success",
  warning: "bg-warning-tint text-warning",
};
