// Particulas al pulsar (rediseño estilo Skipper, 14-dic-2026; spec sistema-visual.md §d.4): UNA capa por shell y UN listener delegado
// de pointerdown (pasivo) sobre `[data-particulas]` (riel, grupos de la barra, chips). Temas: chispas (por omision, parrilla), vapor y
// confeti (`data-tema-particulas` en el boton). 380 ms, tope de 40 vivas; sin movimiento permitido no se crea nada. Nunca en
// controles de formulario ni destructivos (no llevan el atributo).
import * as React from "react";

type Tema = "chispas" | "vapor" | "confeti";
const TOPE_VIVAS = 40;
const VIDA_MS = 420;
const PULSADO_MS = 360;
const COLORES: Record<Tema, readonly string[]> = {
  chispas: ["--vertical-restaurantes", "--highlight"],
  vapor: ["--primary-soft-hover"],
  confeti: ["--action", "--chart-2", "--vertical-restaurantes"],
};

function sinMovimiento(): boolean {
  return typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

export function CapaParticulas() {
  const capa = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const alPulsar = (e: PointerEvent) => {
      const objetivo = (e.target as Element | null)?.closest?.("[data-particulas]");
      const nodo = capa.current;
      if (!objetivo || !nodo || sinMovimiento()) return;
      objetivo.setAttribute("data-pulsado", "");
      setTimeout(() => objetivo.removeAttribute("data-pulsado"), PULSADO_MS);
      const tema = (objetivo.getAttribute("data-tema-particulas") as Tema | null) ?? "chispas";
      const n = tema === "vapor" ? 5 : tema === "confeti" ? 10 : 8;
      if (nodo.childElementCount + n > TOPE_VIVAS) return;
      for (let i = 0; i < n; i++) {
        const p = document.createElement("span");
        const angulo = tema === "confeti" ? Math.random() * Math.PI * 2 : -Math.PI / 2 + (Math.random() - 0.5) * (tema === "vapor" ? 0.6 : 1.2);
        const distancia = tema === "vapor" ? 24 + Math.random() * 16 : tema === "confeti" ? 18 + Math.random() * 34 : 20 + Math.random() * 26;
        const tam = tema === "vapor" ? 6 + Math.random() * 4 : tema === "confeti" ? 3 + Math.random() * 3 : 2 + Math.random();
        const colores = COLORES[tema];
        p.className = "ds3-particula";
        p.dataset.tema = tema;
        if (tema === "confeti" && i % 3 === 1) p.dataset.forma = "cuadro";
        p.style.left = `${e.clientX}px`;
        p.style.top = `${e.clientY}px`;
        p.style.setProperty("--tam", `${tam.toFixed(1)}px`);
        p.style.setProperty("--dx", `${(Math.cos(angulo) * distancia).toFixed(1)}px`);
        p.style.setProperty("--dy", `${(Math.sin(angulo) * distancia).toFixed(1)}px`);
        p.style.setProperty("--giro", `${Math.round(Math.random() * 360)}deg`);
        p.style.setProperty("--color-particula", `var(${colores[i % colores.length]})`);
        nodo.appendChild(p);
        setTimeout(() => p.remove(), VIDA_MS);
      }
    };
    document.addEventListener("pointerdown", alPulsar, { passive: true });
    return () => document.removeEventListener("pointerdown", alPulsar);
  }, []);
  return <div ref={capa} aria-hidden="true" className="ds3-capa-particulas" />;
}
