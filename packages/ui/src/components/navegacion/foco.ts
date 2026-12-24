import type * as React from "react";

/** Mueve el foco entre los enlaces de un contenedor con flechas arriba/abajo (Inicio/Fin a los extremos). */
export function moverFocoConFlechas(e: React.KeyboardEvent<HTMLElement>, selector = "a[href]"): void {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const enlaces = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(selector));
  if (enlaces.length === 0) return;
  e.preventDefault();
  const i = enlaces.indexOf(document.activeElement as HTMLElement);
  const siguiente = e.key === "Home" ? 0 : e.key === "End" ? enlaces.length - 1 : e.key === "ArrowDown" ? Math.min(enlaces.length - 1, i + 1) : Math.max(0, i - 1);
  enlaces[siguiente]?.focus();
}
