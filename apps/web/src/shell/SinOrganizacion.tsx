// Pantalla para quien inició sesión y todavía no pertenece a ninguna organización: explica qué hacer. Usa el `email` y el
// `vertical` que el login pasa por `location.state`, y un mensaje genérico si no vienen.
import { useLocation } from "react-router-dom";
import { MarcoPublico } from "../components/MarcoPublico.tsx";

interface SinOrganizacionState {
  readonly email?: string;
  readonly vertical?: string;
}

export function SinOrganizacionPage() {
  const location = useLocation();
  const state = (location.state ?? null) as SinOrganizacionState | null;

  return (
    <MarcoPublico titulo="Todavía no perteneces a ninguna organización">
      <p className="text-sm text-muted-foreground">
        {state?.email ? <>Tu cuenta ({state.email}) inició sesión correctamente,</> : <>Tu cuenta inició sesión correctamente,</>} pero ningún administrador te asignó a
        una organización{state?.vertical ? ` de ${state.vertical}` : ""} todavía.
      </p>
      <p className="text-sm text-muted-foreground">Pídele a quien administra tu cuenta que te invite, y vuelve a intentar iniciar sesión.</p>
    </MarcoPublico>
  );
}
