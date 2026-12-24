// Pantalla para elegir entre 2 o más organizaciones después del login. El login pasa `{ session, vertical }` por
// `location.state`; sin eso (recarga directa) muestra un mensaje en vez de una pantalla en blanco.
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@atiende/ui";
import { MarcoPublico } from "../components/MarcoPublico.tsx";
import { decideOrganizacionSeleccionadaPath } from "../lib/auth-client.ts";
import type { LoginSession } from "../lib/auth-client.ts";

interface SeleccionarOrganizacionState {
  readonly session?: LoginSession;
  readonly vertical?: string;
}

export function SeleccionarOrganizacionPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = (location.state ?? null) as SeleccionarOrganizacionState | null;

  if (!state?.session || !state.vertical) {
    return (
      <MarcoPublico titulo="No pudimos recuperar tu sesión">
        <p className="text-sm text-muted-foreground">No pudimos recuperar tu sesión para mostrarte tus organizaciones. Vuelve a iniciar sesión e inténtalo de nuevo.</p>
      </MarcoPublico>
    );
  }

  const { session, vertical } = state;
  const organizaciones = session.organizations.filter((o) => o.vertical === vertical);

  if (organizaciones.length === 0) {
    return (
      <MarcoPublico titulo="Sin organizaciones">
        <p className="text-sm text-muted-foreground">No encontramos ninguna organización de {vertical} en tu cuenta.</p>
      </MarcoPublico>
    );
  }

  return (
    <MarcoPublico titulo="Elige una organización" descripcion={`Tu cuenta pertenece a más de una organización de ${vertical}.`}>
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
            <span className="text-sm font-normal text-muted-foreground">rol: {org.rol}</span>
          </Button>
        ))}
      </div>
    </MarcoPublico>
  );
}
