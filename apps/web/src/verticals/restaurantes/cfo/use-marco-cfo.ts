// Dos medidas del marco de Estadísticas: si la barra de filtros ya va pegada arriba y si la tira de pestañas tiene más hacia algún lado.
import { useEffect, useRef, useState, type RefObject } from "react";

/** ¿La barra `sticky` ya llegó a su tope? Entonces lleva fondo y borde; en su lugar no. */
export function usePegada(): [(nodo: HTMLDivElement | null) => void, boolean] {
  const [nodo, setNodo] = useState<HTMLDivElement | null>(null);
  const [pegada, setPegada] = useState(false);
  useEffect(() => {
    if (!nodo) return undefined;
    const medir = () => setPegada(window.scrollY > 0 && nodo.getBoundingClientRect().top <= (Number.parseFloat(getComputedStyle(nodo).top) || 0) + 0.5);
    medir();
    window.addEventListener("scroll", medir, { passive: true });
    window.addEventListener("resize", medir);
    return () => {
      window.removeEventListener("scroll", medir);
      window.removeEventListener("resize", medir);
    };
  }, [nodo]);
  return [setNodo, pegada];
}

/** Hacia dónde sigue una tira que se desplaza (`data-mas` la desvanece ahí). Al cambiar `clave` la pestaña activa vuelve a la vista. */
export function useTiraConMas(clave: string): [RefObject<HTMLElement>, "izq" | "der" | "ambos" | undefined] {
  const ref = useRef<HTMLElement>(null);
  const [mas, setMas] = useState<"izq" | "der" | "ambos" | undefined>();
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const medir = () => {
      const izq = el.scrollLeft > 4;
      const der = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
      setMas(izq && der ? "ambos" : izq ? "izq" : der ? "der" : undefined);
    };
    const activa = el.querySelector<HTMLElement>("[aria-current=page]");
    if (activa) {
      const inicio = activa.offsetLeft - el.offsetLeft;
      if (inicio < el.scrollLeft || inicio + activa.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.max(0, inicio - 40);
    }
    medir();
    el.addEventListener("scroll", medir, { passive: true });
    window.addEventListener("resize", medir);
    return () => {
      el.removeEventListener("scroll", medir);
      window.removeEventListener("resize", medir);
    };
  }, [clave]);
  return [ref, mas];
}

const ANGOSTO = "(max-width: 860px)";
/** El corte del marco (barra inferior en vez de riel). */
export function useAngosto(): boolean {
  const [angosto, setAngosto] = useState(() => typeof window.matchMedia === "function" && window.matchMedia(ANGOSTO).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const m = window.matchMedia(ANGOSTO);
    const medir = () => setAngosto(m.matches);
    medir();
    m.addEventListener("change", medir);
    return () => m.removeEventListener("change", medir);
  }, []);
  return angosto;
}
