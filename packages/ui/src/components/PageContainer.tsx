import * as React from "react";
import { cn } from "../lib/utils";

export interface PageContainerProps extends React.HTMLAttributes<HTMLElement> {
  /** El `<main>` lo pone el marco; "main" solo fuera de el. @default "div" */
  readonly as?: "div" | "section" | "main";
  /** Relleno propio, solo para paginas fuera del marco. @default "none" */
  readonly padding?: "none" | "default";
  /** @deprecated Sin efecto: el ancho lo pone el marco. */
  readonly size?: "sm" | "md" | "lg" | "xl";
}

/** Columna de la pagina con 16 px entre bloques. Dentro del marco no lleva relleno. */
export const PageContainer = React.forwardRef<HTMLElement, PageContainerProps>(({ as = "div", size: _size, padding = "none", className, ...props }, ref) => {
  const Tag = as as React.ElementType;
  return <Tag ref={ref} className={cn("sk-pag", padding === "default" && "p-4 md:p-6", className)} {...props} />;
});
PageContainer.displayName = "PageContainer";
