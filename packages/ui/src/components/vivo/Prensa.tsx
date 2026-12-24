import { useEffect } from "react";

/** Respuesta de todos los `.btn` al presionar: se hunden 260 ms y, con movimiento permitido, sueltan 7 partículas. */
export function Prensa() {
  useEffect(() => {
    const quieto = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? true;
    const alPresionar = (e: PointerEvent) => {
      const b = (e.target as Element | null)?.closest?.<HTMLElement>(".btn:not(.btn-link)");
      if (!b || (b as HTMLButtonElement).disabled) return;
      b.classList.add("press");
      window.setTimeout(() => b.classList.remove("press"), 260);
      if (quieto) return;
      for (let i = 0; i < 7; i += 1) {
        const p = document.createElement("i");
        p.className = "pt";
        const a = (Math.PI * 2 * i) / 7 + Math.random() * 0.5;
        const d = 18 + Math.random() * 16;
        p.style.setProperty("--dx", `${Math.cos(a) * d}px`);
        p.style.setProperty("--dy", `${Math.sin(a) * d}px`);
        b.appendChild(p);
        window.setTimeout(() => p.remove(), 650);
      }
    };
    document.addEventListener("pointerdown", alPresionar, true);
    return () => document.removeEventListener("pointerdown", alPresionar, true);
  }, []);
  return null;
}
