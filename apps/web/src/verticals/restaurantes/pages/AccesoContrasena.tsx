// Entrada con correo y contraseña para las cuentas que ya tienen una (p. ej. la cuenta de prueba de quien revisa la app de Meta, que no recibe el
// enlace del buzón). La entrada normal (/restaurantes/login) sigue sin contraseña y no enlaza aquí. Backend existente: POST /auth/login, con sus
// límites de intentos, bloqueo y segundo factor.
import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button, FormField, Input, useT } from "@atiende/ui";
import { cuenta } from "@atiende/ui/i18n/cuenta";
import { MarcoPublico } from "../../../components/MarcoPublico.tsx";
import { decideLandingPath, login, LoginError, persistSession } from "../../../lib/auth-client.ts";
import type { LoginSession } from "../../../lib/auth-client.ts";
import { SegundoFactorRequerido } from "../../../lib/segundo-factor.ts";
import { SegundoFactorPantalla } from "../../../shell/SegundoFactorPantalla.tsx";
import { useDocumentTitle } from "../../../shell/use-document-title.ts";

export interface AccesoContrasenaProps {
  readonly apiBaseUrl: string;
  readonly onLoggedIn: (session: LoginSession, landingPath: string) => void;
  /** Solo pruebas. */
  readonly fetchImpl?: typeof fetch;
  readonly storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

export function AccesoContrasenaPage({ apiBaseUrl, onLoggedIn, fetchImpl, storage }: AccesoContrasenaProps) {
  const t = useT(cuenta);
  useDocumentTitle(t("cuenta.acceso.titulo"));
  const f = fetchImpl ?? fetch;
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [entrando, setEntrando] = useState(false);
  const [reto, setReto] = useState<string | null>(null);

  function alEntrar(session: LoginSession) {
    persistSession(storage ?? window.localStorage, session);
    onLoggedIn(session, decideLandingPath(session));
  }

  async function entrar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (entrando) return;
    setEntrando(true);
    setError(null);
    try {
      alEntrar(await login(f, apiBaseUrl, correo, clave));
    } catch (err) {
      setClave("");
      if (err instanceof SegundoFactorRequerido) setReto(err.reto);
      else setError(err instanceof LoginError ? err.message : t("cuenta.acceso.sinRed"));
    } finally {
      setEntrando(false);
    }
  }

  if (reto) return <SegundoFactorPantalla apiBaseUrl={apiBaseUrl} reto={reto} fetchImpl={f} onSesion={alEntrar} onReiniciar={() => setReto(null)} />;

  return (
    <MarcoPublico titulo={t("cuenta.acceso.titulo")} descripcion={t("cuenta.acceso.descripcion")}>
      <form onSubmit={(e) => void entrar(e)} className="flex flex-col gap-4" noValidate>
        <FormField label={t("cuenta.correo.titulo")} required>
          <Input type="email" autoComplete="username" value={correo} onChange={(e) => setCorreo(e.target.value)} />
        </FormField>
        <FormField label={t("cuenta.pass.titulo")} error={error ?? undefined} required>
          <Input type="password" autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} />
        </FormField>
        <Button type="submit" loading={entrando} className="w-full">
          {t("cuenta.acceso.entrar")}
        </Button>
        <Button asChild variant="ghost" className="w-full">
          <Link to="/restaurantes/login">{t("cuenta.acceso.sinClave")}</Link>
        </Button>
      </form>
    </MarcoPublico>
  );
}
