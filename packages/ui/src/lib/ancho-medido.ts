// Ancho real de un elemento (ResizeObserver) para dibujar SVG a escala 1:1. Las graficas con viewBox fijo se encogen en el movil y su
// texto queda en 6-9 px (sistema-visual R17: ningun texto visible < 11 px); usando el ancho medido como viewBox, el texto mide lo que
// dice su clase. Sin ResizeObserver (jsdom, navegador viejo) o antes de medir, devuelve `inicial`. Mide entero para no re-renderizar
// por fracciones de pixel.
import * as React from "react";

export function useAnchoMedido<T extends Element>(inicial: number, minimo = 240): readonly [React.RefCallback<T>, number] {
  const [ancho, setAncho] = React.useState(inicial);
  const observador = React.useRef<ResizeObserver | null>(null);
  const ref = React.useCallback(
    (nodo: T | null) => {
      observador.current?.disconnect();
      observador.current = null;
      if (!nodo || typeof ResizeObserver === "undefined") return;
      const medir = (w: number) => {
        if (w > 0) setAncho(Math.max(minimo, Math.round(w)));
      };
      medir(nodo.getBoundingClientRect().width);
      observador.current = new ResizeObserver((entradas) => medir(entradas[0]?.contentRect.width ?? 0));
      observador.current.observe(nodo);
    },
    [minimo],
  );
  return [ref, ancho] as const;
}
