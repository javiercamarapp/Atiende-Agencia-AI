import { TriangleAlert } from "../iconos.ts";
import { Button } from "./ui/button";
import { useT } from "../i18n/proveedor";
import { datos } from "../i18n/mensajes/datos.ts";

export interface BarraGuardarProps {
  readonly sucio: boolean;
  readonly guardando: boolean;
  readonly textoGuardar: string;
  readonly onGuardar: () => void;
  readonly textoDescartar?: string;
  readonly onDescartar?: () => void;
  readonly error?: string | null;
}

/** Barra pegada abajo que solo existe mientras hay algo que guardar. Va al final del formulario; en teléfono queda sobre el menú inferior. */
export function BarraGuardar({ sucio, guardando, textoGuardar, onGuardar, textoDescartar, onDescartar, error }: BarraGuardarProps) {
  const t = useT(datos);
  if (!sucio && !guardando && !error) return null;
  return (
    <div className="barra-guardar" data-testid="barra-guardar">
      {error ? (
        <p role="alert" className="barra-guardar-e">
          <TriangleAlert aria-hidden="true" />
          {error}
        </p>
      ) : (
        <p role="status">{t("datos.cambiosSinGuardar")}</p>
      )}
      <div className="barra-guardar-a">
        {textoDescartar && onDescartar ? (
          <Button type="button" variant="outline" disabled={guardando || !sucio} onClick={onDescartar}>
            {textoDescartar}
          </Button>
        ) : null}
        <Button type="button" loading={guardando} disabled={!sucio && !error} onClick={onGuardar}>
          {textoGuardar}
        </Button>
      </div>
    </div>
  );
}
