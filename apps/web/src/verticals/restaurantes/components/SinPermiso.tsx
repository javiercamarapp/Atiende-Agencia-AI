// La pantalla de «no tienes permiso» del panel, siempre con salida: un botón al Inicio de esa cuenta. El permiso lo decide el servidor.
import { Link, useInRouterContext, useParams } from "react-router-dom";
import { Button, useT } from "@atiende/ui";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { SinAcceso, type SinAccesoProps } from "@atiende/ui/plan/SinAcceso";

function IrAlInicio() {
  const t = useT(restaurantesComun);
  const { orgSlug } = useParams();
  if (!orgSlug) return null;
  return (
    <Button asChild variant="outline" className="max-[860px]:h-11">
      <Link to={`/restaurantes/${orgSlug}`}>{t("restaurantes.comun.irInicio")}</Link>
    </Button>
  );
}

export function SinPermiso(props: Omit<SinAccesoProps, "accion">) {
  const conRutas = useInRouterContext();
  return <SinAcceso {...props} accion={conRutas ? <IrAlInicio /> : undefined} />;
}
