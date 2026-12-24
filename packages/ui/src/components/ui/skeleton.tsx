import { cn } from "../../lib/utils";

/** Barra gris azulada donde irá un texto; el conjunto respira (`sk-carga`). */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden="true" className={cn("rounded-full bg-border", className)} {...props} />;
}

export { Skeleton };
