// Lanzador "Pregúntale a tus datos" (boton). YA NO se monta en los encabezados (orden del dueno); la entrada vigente es la pildora
// "Pregúntale a tus datos" del pie del Sidebar (VerticalShellConectado). Se conserva para paginas que quieran
// un lanzador propio. Sin `chat` dice "Pronto" con aviso honesto (nunca una conversacion
// simulada); con `chat` consulta al servidor si el asistente esta activo; con `href` es un enlace a la pagina del Copiloto.
import { useState } from "react";
import { Link } from "react-router-dom";
import { MessageCircle } from "@atiende/ui/iconos";
import { Button } from "@atiende/ui";
import { useChatDatosDisponible } from "./chat-datos-disponible.ts";
import { PanelChateaConTusDatos } from "./PanelChateaConTusDatos.tsx";
import type { ChatDatosConexion } from "./PanelChateaConTusDatos.tsx";

export function BotonChatDatos({ className, nombreNegocio, chat, href }: { className?: string; nombreNegocio?: string; chat?: ChatDatosConexion; href?: string }) {
  const [abierto, setAbierto] = useState(false);
  const disponible = useChatDatosDisponible(chat);

  if (href && disponible) {
    return (
      <Button asChild variant="outline" size="sm" className={`h-8 rounded-full text-sm shrink-0 ${className ?? ""}`}>
        <Link to={href}>
          <MessageCircle className="w-3.5 h-3.5" />
          Pregúntale a tus datos
        </Link>
      </Button>
    );
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setAbierto(true)}
        className={`h-8 rounded-full text-sm shrink-0 ${className ?? ""}`}
      >
        <MessageCircle className="w-3.5 h-3.5" />
        Pregúntale a tus datos
        {disponible ? null : <span className=" text-xs text-muted-foreground">Pronto</span>}
      </Button>
      {abierto && <PanelChateaConTusDatos onClose={() => setAbierto(false)} nombreNegocio={nombreNegocio} chat={disponible ? chat : undefined} />}
    </>
  );
}
