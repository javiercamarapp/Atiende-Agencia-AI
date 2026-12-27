// Vive aparte del boton para que el marco (VerticalShellConectado) lo use sin traer el panel de la conversacion a toda pantalla.
import { useEffect, useState } from "react";
import type { ChatDatosConexion } from "./PanelChateaConTusDatos.tsx";

/**
 * Disponibilidad REAL del asistente: solo es `true` cuando el servidor lo confirma para la sucursal activa
 * (`chat.clave`). Sin `chat`, o si la consulta falla, es `false`. Lo comparten el boton de la barra y la
 * pildora "Pregúntale a tus datos" del pie del Sidebar.
 */
export function useChatDatosDisponible(chat: ChatDatosConexion | undefined): boolean {
  const [disponible, setDisponible] = useState(false);
  useEffect(() => {
    if (!chat) {
      setDisponible(false);
      return;
    }
    let vigente = true;
    void chat.disponible().then((ok) => {
      if (vigente) setDisponible(ok);
    });
    return () => {
      vigente = false;
    };
    // `chat` se recrea en cada render del shell; la disponibilidad depende solo de la sucursal activa.
  }, [chat?.clave]);
  return disponible;
}
