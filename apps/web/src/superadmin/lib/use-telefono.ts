// Por debajo de 861 px, donde el dock sustituye a la barra. Sin matchMedia (pruebas) asume escritorio.
import { useEffect, useState } from "react";

const CONSULTA = "(max-width: 860px)";
const leer = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(CONSULTA).matches;

export function useTelefono(): boolean {
  const [v, setV] = useState(leer);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(CONSULTA);
    const alCambiar = () => setV(mq.matches);
    mq.addEventListener("change", alCambiar);
    return () => mq.removeEventListener("change", alCambiar);
  }, []);
  return v;
}
