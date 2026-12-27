// Pantalla para quien inició sesión y todavía no tiene acceso a ningún negocio: explica qué hacer y deja entrar con otra cuenta. Usa el
// `email` que el login pasa por `location.state`, y si no viene, el de la sesión guardada.
import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button, useT } from "@atiende/ui";
import { cuenta } from "@atiende/ui/i18n/cuenta";
import { MarcoPublico } from "../components/MarcoPublico.tsx";
import { clearSession, readPersistedSession } from "../lib/auth-client.ts";

interface SinOrganizacionState {
  readonly email?: string;
}

export function SinOrganizacionPage() {
  const t = useT(cuenta);
  const location = useLocation();
  const navigate = useNavigate();
  const [guardada] = useState(() => readPersistedSession(window.localStorage));
  const correo = ((location.state ?? null) as SinOrganizacionState | null)?.email ?? guardada?.email;

  return (
    <MarcoPublico imagen="equipo" titulo={t("cuenta.sinOrg.titulo")}>
      <p className="text-sm text-muted-foreground">{correo ? t("cuenta.sinOrg.notaCorreo", { correo }) : t("cuenta.sinOrg.nota")}</p>
      <Button
        type="button"
        onClick={() => {
          clearSession(window.localStorage);
          navigate("/restaurantes/login", { replace: true });
        }}
      >
        {t("cuenta.sinOrg.otra")}
      </Button>
    </MarcoPublico>
  );
}
