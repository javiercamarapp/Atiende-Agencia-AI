// Pantalla para elegir entre 2 o más negocios después del login. El login pasa `{ session, vertical }` por `location.state`; sin eso
// (recarga, dirección directa) se lee la sesión guardada en el navegador. Sin sesión ofrece volver a entrar.
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ChevronRight } from "@atiende/ui/iconos";
import { Button, LogoNegocio, useT } from "@atiende/ui";
import { cuenta } from "@atiende/ui/i18n/cuenta";
import { MarcoPublico } from "../components/MarcoPublico.tsx";
import { clearSession, decideOrganizacionSeleccionadaPath, logout, ordenarPorUltimoUsado, readPersistedSession, recordarNegocio } from "../lib/auth-client.ts";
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

  const { organizaciones, ultimo } = ordenarPorUltimoUsado(window.localStorage, session.organizations.filter((o) => o.vertical === vertical));
  if (organizaciones.length === 0) return <SinOrganizacionPage />;

  return (
    <MarcoPublico ancho="lista" titulo={t("cuenta.elegir.titulo")} descripcion={t("cuenta.elegir.nota")}>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {organizaciones.map((org) => (
          <li key={org.id}>
            <button
              type="button"
              data-ultimo={org.id === ultimo || undefined}
              onClick={() => {
                recordarNegocio(window.localStorage, org.id);
                navigate(decideOrganizacionSeleccionadaPath(vertical, org));
              }}
              className="flex min-h-[72px] w-full items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-left transition-colors duration-fast hover:bg-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[ultimo]:border-2 data-[ultimo]:border-primary"
            >
              <LogoNegocio nombre={org.nombre} logoUrl={org.logoUrl} tamano={44} />
              <span className="min-w-0 flex-1">
                <span className="block break-words font-semibold text-foreground">{org.nombre}</span>
                <span className="block text-sm text-muted-foreground">
                  {[etiquetaRol(org.rol, t), org.sucursales ? t("cuenta.elegir.sucursales", { count: org.sucursales }) : null].filter(Boolean).join(" · ")}
                </span>
                {org.id === ultimo ? <span className="block text-xs font-medium text-primary">{t("cuenta.elegir.ultimo")}</span> : null}
              </span>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            </button>
          </li>
        ))}
      </ul>
      <p className="m-0 text-sm text-muted-foreground">
        {t("cuenta.elegir.sesionDe")} <strong className="break-all text-foreground">{session.email}</strong>
      </p>
      <Button type="button" variant="ghost" onClick={() => usarOtroCorreo(session)}>
        {t("cuenta.elegir.otroCorreo")}
      </Button>
    </MarcoPublico>
  );
}
