import { Link } from "react-router-dom";
import { RanuraAvisosPagina } from "./AvisoPagina";
import { EstadoVacio } from "./EstadoVacio";
import { Button } from "./ui/button";
import { shell } from "../i18n/mensajes/shell.ts";
import { useT } from "../i18n/proveedor";

export interface VerticalNoEncontradoProps {
  /** Ruta del panel a la que vuelve el enlace (la landing de la vertical). */
  readonly volverA: string;
  readonly volverEtiqueta?: string;
}

/** 404 dentro del shell: la navegacion sigue disponible y hay un enlace de regreso al panel. */
export function VerticalNoEncontrado({ volverA, volverEtiqueta }: VerticalNoEncontradoProps) {
  const t = useT(shell);
  return (
    <>
    {/* Encabezado suelto y no `PageHeader`: esta pantalla va en la primera carga y aquel arrastra el globo emergente (24 KB). */}
    <header className="ph">
      <div>
        <h1>{t("shell.noEncontrada.titulo")}</h1>
      </div>
    </header>
    <RanuraAvisosPagina />
    <EstadoVacio
      imagen="ruta"
      titulo={t("shell.noEncontrada.titulo")}
      mensaje={t("shell.noEncontrada.mensaje")}
      accion={
        <Button asChild>
          <Link to={volverA}>{volverEtiqueta ?? t("shell.volverAlPanel")}</Link>
        </Button>
      }
    />
    </>
  );
}
