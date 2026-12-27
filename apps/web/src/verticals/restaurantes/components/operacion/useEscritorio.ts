// ¿Cabe la versión de escritorio de las pantallas de operación? (cola en columnas, comanda al lado, dos columnas de viajes). Mismo corte que las rejillas del
// panel: por debajo de 1181 px todo va en una columna. Se decide en código, no solo en CSS, para no pintar dos veces la misma acción.
import { useCallback, useSyncExternalStore } from "react";

const hayMedia = () => typeof window !== "undefined" && typeof window.matchMedia === "function";

function useConsulta(consulta: string): boolean {
  const suscribir = useCallback(
    (avisar: () => void) => {
      if (!hayMedia()) return () => undefined;
      const mq = window.matchMedia(consulta);
      mq.addEventListener("change", avisar);
      return () => mq.removeEventListener("change", avisar);
    },
    [consulta],
  );
  return useSyncExternalStore(suscribir, () => hayMedia() && window.matchMedia(consulta).matches, () => false);
}

export const useEscritorio = (): boolean => useConsulta("(min-width: 1181px)");
/** El corte del marco: por debajo hay barra inferior y el mapa de Pedidos se abre a mano. */
export const useAngosto = (): boolean => useConsulta("(max-width: 860px)");
/** Donde una tabla no cabe y va en renglones de dos líneas. */
export const useTelefono = (): boolean => useConsulta("(max-width: 700px)");
