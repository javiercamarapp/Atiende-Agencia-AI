import * as React from "react";

import { cn } from "../../lib/utils";

/** `flush` = tabla o lista a sangre · `soft` = fondo azul claro · `dark` = tarjeta azul destacada (una por pantalla) · `bare` = sin marco · `interactive` = bloque clicable · `highlight` = filete superior. */
export type CardVariante = "default" | "flush" | "soft" | "dark" | "bare" | "interactive" | "highlight";
export type CardTono = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
const CLASE_VARIANTE: Record<CardVariante, string> = {
  default: "",
  flush: "flush overflow-hidden",
  soft: "soft",
  dark: "dark",
  bare: "border-transparent bg-transparent shadow-none",
  interactive: "card-interactive",
  highlight: "border-t-[3px] border-t-primary",
};
export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variante?: CardVariante;
  /** @deprecated El filete siempre es azul de marca. */
  tono?: CardTono;
}

const Card = React.forwardRef<HTMLDivElement, CardProps>(({ className, variante = "default", tono: _tono, ...props }, ref) => (
  <div ref={ref} data-variante={variante === "default" ? undefined : variante} className={cn("card", CLASE_VARIANTE[variante], className)} {...props} />
));
Card.displayName = "Card";

const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("flex flex-col gap-0.5 px-[18px] pb-0 pt-3.5", className)} {...props} />
));
CardHeader.displayName = "CardHeader";

const CardTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(({ className, ...props }, ref) => (
  <h2 ref={ref} className={cn("text-base font-semibold text-foreground", className)} {...props} />
));
CardTitle.displayName = "CardTitle";

const CardDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(({ className, ...props }, ref) => (
  <p ref={ref} className={cn("text-xs text-muted-foreground", className)} {...props} />
));
CardDescription.displayName = "CardDescription";

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("px-[18px] pb-[18px] pt-3.5", className)} {...props} />
));
CardContent.displayName = "CardContent";

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("flex items-center gap-2 border-t border-border px-[18px] py-3", className)} {...props} />
));
CardFooter.displayName = "CardFooter";

/** Tarjeta de seccion con relleno incluido. `relleno="none"` para tablas a sangre. */
const Panel = React.forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement> & { as?: "div" | "section" | "article"; relleno?: "none" | "sm" | "md" }>(
  ({ className, as: Tag = "div", relleno = "md", ...props }, ref) => (
    <Tag
      ref={ref as React.Ref<HTMLDivElement>}
      className={cn("card", relleno === "md" && "space-y-3 p-[18px]", relleno === "sm" && "space-y-2 p-3.5", className)}
      {...props}
    />
  ),
);
Panel.displayName = "Panel";

export { Panel, Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent };
