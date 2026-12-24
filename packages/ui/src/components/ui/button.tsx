import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../../lib/utils";
import { IconoDeCarga } from "../CargandoDelegado";

/** Botones en pildora del diseño: primario azul, secundario azul claro, fantasma y peligro. `outline`, `secondary` y `default` conservan su nombre. */
const buttonVariants = cva("btn", {
  variants: {
    variant: {
      default: "btn-p",
      solid: "btn-p",
      destructive: "btn-solido-bad",
      danger: "btn-bad",
      "danger-outline": "btn-bad",
      outline: "btn-s",
      secondary: "btn-s",
      ghost: "btn-g",
      link: "btn-link",
    },
    size: {
      default: "",
      md: "",
      sm: "btn-sm",
      xs: "btn-sm",
      lg: "btn-l",
      icon: "btn-c",
      "icon-sm": "btn-sm btn-c",
      "icon-xs": "btn-sm btn-c",
    },
  },
  defaultVariants: { variant: "default", size: "default" },
});

/** Texto unificado del estado de guardado (reemplaza los "Guardando..." escritos a mano en cada pantalla). */
export const TEXTO_GUARDANDO = "Guardando...";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** Renderiza el hijo (p. ej. <Link>) con los estilos del botón. `loading`, `iconLeft` e `iconRight` no aplican. */
  asChild?: boolean;
  /**
   * Operación en curso: muestra un spinner en lugar de `iconLeft`, marca
   * `aria-busy` y bloquea el botón (un doble clic no duplica el envío). El
   * texto se conserva para que el ancho no salte y el lector de pantalla lo siga leyendo.
   */
  loading?: boolean;
  /**
   * Texto que reemplaza a `children` mientras `loading` es true. `true` usa el
   * texto unificado "Guardando..." (TEXTO_GUARDANDO). Sin esta prop el texto se conserva.
   */
  loadingText?: React.ReactNode;
  iconLeft?: React.ReactNode;
  iconRight?: React.ReactNode;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, loadingText, iconLeft, iconRight, disabled, children, ...props }, ref) => {
    const classes = cn(buttonVariants({ variant, size }), className);
    if (asChild) {
      return (
        <Slot className={classes} ref={ref} aria-disabled={disabled || undefined} tabIndex={disabled ? -1 : undefined} {...props}>
          {children}
        </Slot>
      );
    }
    return (
      <button
        className={classes}
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        data-loading={loading ? "" : undefined}
        {...props}
      >
        <IconoDeCarga cargando={!!loading} reposo={iconLeft} />
        {loading && loadingText !== undefined && loadingText !== false ? (loadingText === true ? TEXTO_GUARDANDO : loadingText) : children}
        {iconRight}
      </button>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
