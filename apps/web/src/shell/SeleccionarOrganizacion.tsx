// Pantalla para elegir entre 2 o más negocios después del login. El login pasa `{ session, vertical }` por `location.state`; sin eso
// (recarga, dirección directa) se lee la sesión guardada en el navegador. Sin sesión ofrece volver a entrar.
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button, useT } from "@atiende/ui";
import { cuenta } from "@atiende/ui/i18n/cuenta";
import { MarcoPublico } from "../components/MarcoPublico.tsx";
import { clearSession, decideOrganizacionSeleccionadaPath, logout, readPersistedSession } from "../lib/auth-client.ts";
import type { LoginSession } from "../lib/auth-client.ts";
import { etiquetaRol } from "../lib/roles.ts";
import { SinOrganizacionPage } from "./SinOrganizacion.tsx";

interface SeleccionarOrganizacionState {
  readonly session?: LoginSession;
  readonly vertical?: string;
}

export function SeleccionarOrganizacionPage({ apiBaseUrl }: { readonly apiBaseUrl: string }) {
  const t = useT(cuenta);
  const location = useLocation();
  const navigate = useNavigate();
  const state = (location.state ?? null) as SeleccionarOrganizacionState | null;
  const [guardada] = useState(() => readPersistedSession(window.localStorage));
  const session = state?.session ?? guardada;
  const vertical = state?.vertical ?? "restaurantes";

  if (!session) {
    return (
      <MarcoPublico titulo={t("cuenta.elegir.sinSesion")}>
        <p className="text-sm text-muted-foreground">{t("cuenta.elegir.sinSesionNota")}</p>
        <Button asChild>
          <Link to="/restaurantes/login">{t("cuenta.enlace.irALogin")}</Link>
        </Button>
      </MarcoPublico>
    );
  }

  function usarOtroCorreo(abierta: LoginSession) {
    const vigente = readPersistedSession(window.localStorage) ?? abierta;
    clearSession(window.localStorage);
    void logout(fetch, apiBaseUrl, vigente.refreshToken);
    navigate("/restaurantes/login", { replace: true });
  }

  const organizaciones = session.organizations.filter((o) => o.vertical === vertical);
  if (organizaciones.length === 0) return <SinOrganizacionPage />;

  return (
    <MarcoPublico titulo={t("cuenta.elegir.titulo")} descripcion={t("cuenta.elegir.nota")}>
      <div className="flex flex-col gap-2">
        {organizaciones.map((org) => (
          <Button
            key={org.id}
            type="button"
            variant="outline"
            onClick={() => navigate(decideOrganizacionSeleccionadaPath(vertical, org))}
            className="h-auto flex-col items-start gap-0 px-4 py-3 text-left"
          >
            <span className="font-semibold">{org.nombre}</span>
            <span className="text-sm font-normal text-muted-foreground">{etiquetaRol(org.rol, t)}</span>
          </Button>
        ))}
      </div>
      <p className="m-0 text-sm text-muted-foreground">
        {t("cuenta.elegir.sesionDe")} <strong className="break-all text-foreground">{session.email}</strong>
      </p>
      <Button type="button" variant="ghost" onClick={() => usarOtroCorreo(session)}>
        {t("cuenta.elegir.otroCorreo")}
      </Button>
    </MarcoPublico>
  );
}
