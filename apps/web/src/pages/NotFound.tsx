// 404: cualquier dirección que no exista llega aquí, con un camino de vuelta al inicio.
import { Link, useLocation } from "react-router-dom";
import { AtiendeWordmark, ImagenPase, useT } from "@atiende/ui";
import { restaurantesPublicas } from "@atiende/ui/i18n/restaurantes/publicas";
import "./acceso.css";

export function NotFoundPage() {
  const t = useT(restaurantesPublicas);
  const { pathname } = useLocation();
  return (
    <main className="pub">
      <AtiendeWordmark markClassName="h-7 w-auto" className="[&>span]:text-2xl [&>span]:leading-7" />
      <ImagenPase nombre="ruta" tamano={160} className="[@media(max-height:599px)]:hidden" />
      <div className="text-center">
        <p className="muted sm font-semibold">{t("restaurantes.publicas.noexiste.error")}</p>
        <h1 className="mt-1">{t("restaurantes.publicas.noexiste.titulo")}</h1>
        <p className="muted mt-2 max-w-xl break-words">{t("restaurantes.publicas.noexiste.texto", { ruta: pathname })}</p>
      </div>
      <Link to="/" className="btn btn-p btn-l">
        {t("restaurantes.publicas.irAlInicio")}
      </Link>
    </main>
  );
}
