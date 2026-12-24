// 404: cualquier dirección que no exista llega aquí, con un camino de vuelta al inicio.
import { Link, useLocation } from "react-router-dom";
import { AtiendeWordmark } from "@atiende/ui";
import "./acceso.css";

export function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <main className="pub">
      <AtiendeWordmark markClassName="h-7 w-auto" className="[&>span]:text-2xl [&>span]:leading-7" />
      <div className="text-center">
        <p className="muted sm font-semibold">Error 404</p>
        <h1 className="mt-1">No encontramos esta página</h1>
        <p className="muted mt-2 max-w-xl break-all">
          La dirección <span className="font-semibold text-foreground">{pathname}</span> no existe o ya no está disponible.
        </p>
      </div>
      <Link to="/" className="btn btn-p btn-l">
        Ir al inicio
      </Link>
    </main>
  );
}
