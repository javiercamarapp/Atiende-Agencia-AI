// Pestañas de pantallas hermanas (esqueleto por tareas de Rappi: «Productos › Catálogo · Disponibilidad»). El menú muestra UN destino
// por tarea y sus pantallas viven aquí, debajo del título. Las rutas no cambian: cada pestaña es un enlace.
import * as React from "react";
import { Link, useLocation } from "react-router-dom";
import { cn } from "../../lib/utils";
import type { PestanaNav } from "./tipos";

/** Pestañas del destino activo; las provee `VerticalShell` y las pinta `PageHeader` (o el encabezado de respaldo del marco). */
export const PestanasNavContext = React.createContext<readonly PestanaNav[]>([]);

/** La pestaña activa es la de ruta más larga que contiene a la actual. */
export function pestanaActiva(items: readonly PestanaNav[], pathname: string): string | null {
  let mejor: string | null = null;
  for (const p of items) if ((pathname === p.to || pathname.startsWith(`${p.to}/`)) && (mejor === null || p.to.length > mejor.length)) mejor = p.to;
  return mejor;
}

/** Sin hermanas (o fuera del panel) no pinta nada ni exige un enrutador. */
export function PestanasNav(props: { items: readonly PestanaNav[]; etiqueta: string }) {
  return props.items.length < 2 ? null : <Pestanas {...props} />;
}

function Pestanas({ items, etiqueta }: { items: readonly PestanaNav[]; etiqueta: string }) {
  const { pathname } = useLocation();
  const activa = pestanaActiva(items, pathname);
  const ref = React.useRef<HTMLElement>(null);
  const [mas, setMas] = React.useState<"izq" | "der" | "ambos" | undefined>();
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const medir = () => {
      const izq = el.scrollLeft > 4;
      const der = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
      setMas(izq && der ? "ambos" : izq ? "izq" : der ? "der" : undefined);
    };
    const on = el.querySelector<HTMLElement>("[aria-current]");
    if (on && on.offsetLeft + on.offsetWidth > el.clientWidth) el.scrollLeft = on.offsetLeft - 40;
    medir();
    el.addEventListener("scroll", medir, { passive: true });
    window.addEventListener("resize", medir);
    return () => {
      el.removeEventListener("scroll", medir);
      window.removeEventListener("resize", medir);
    };
  }, [activa, items.length]);
  return (
    <nav ref={ref} className="tabs" aria-label={etiqueta} data-mas={mas}>
      {items.map((p) => (
        <Link key={p.to} to={p.to} className={cn("tab", activa === p.to && "on")} aria-current={activa === p.to ? "page" : undefined}>
          {p.label}
          {typeof p.count === "number" && p.count > 0 ? <em>{p.count}</em> : null}
        </Link>
      ))}
    </nav>
  );
}
