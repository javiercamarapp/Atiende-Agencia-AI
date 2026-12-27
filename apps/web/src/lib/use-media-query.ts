// `true` mientras la ventana cumpla la consulta. Sin matchMedia (pruebas) da `false`: el diseño de escritorio.
import { useEffect, useState } from "react";

export function useMediaQuery(consulta: string): boolean {
  const leer = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(consulta).matches;
  const [cumple, setCumple] = useState(leer);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(consulta);
    const alCambiar = () => setCumple(mq.matches);
    alCambiar();
    mq.addEventListener("change", alCambiar);
    return () => mq.removeEventListener("change", alCambiar);
  }, [consulta]);
  return cumple;
}
