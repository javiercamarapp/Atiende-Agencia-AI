// Aceptar invitación (`POST /auth/accept-invite`): el invitado pega su código y fija su contraseña. Es pública, fuera del panel;
// navega según el `vertical` que trae la sesión aceptada.
import { useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, FormField, Input } from "@atiende/ui";
import { MarcoPublico } from "../components/MarcoPublico.tsx";
import { acceptInvite, decideLandingPathForInvite, LoginError, persistSession } from "../lib/auth-client.ts";
import type { LoginSession } from "../lib/auth-client.ts";
import { SegundoFactorRequerido } from "../lib/segundo-factor.ts";
import { SegundoFactorPantalla } from "./SegundoFactorPantalla.tsx";

export interface AceptarInvitacionPageProps {
  readonly apiBaseUrl: string;
  readonly onAccepted: (session: LoginSession, landingPath: string) => void;
}

export function AceptarInvitacionPage({ apiBaseUrl, onAccepted }: AceptarInvitacionPageProps) {
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState(searchParams.get("token") ?? "");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reto, setReto] = useState<string | null>(null);

  function entrar(session: LoginSession) {
    persistSession(window.localStorage, session);
    onAccepted(session, decideLandingPathForInvite(session));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setSubmitting(true);
    try {
      const session = await acceptInvite(fetch, apiBaseUrl, { token, fullName, password });
      // Mismo storage genérico ("atiende.restaurantes.session") que ya usa
      // RestaurantesLoginPage — es el único consumidor real hoy (ver comentario de
      // cabecera). Cuando otra vertical exponga crear invitaciones, este mismo
      // `persistSession` seguirá sirviendo (la llave vive en lib/auth-client.ts, no
      // aquí), y decideLandingPathForInvite ya navega por `org.vertical` real.
      entrar(session);
    } catch (err) {
      // La invitación quedó aceptada, pero la cuenta ya existía y tiene la verificación en dos pasos.
      if (err instanceof SegundoFactorRequerido) return setReto(err.reto);
      setError(err instanceof LoginError ? err.message : "Ocurrió un error inesperado. Intenta de nuevo.");
    } finally {
      setSubmitting(false);
    }
  }

  if (reto) return <SegundoFactorPantalla apiBaseUrl={apiBaseUrl} reto={reto} onSesion={entrar} onReiniciar={() => window.location.assign("/restaurantes/login")} />;

  return (
    <MarcoPublico titulo="Aceptar invitación" descripcion="Pega el código que te compartieron y elige tu contraseña.">
      <form onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
        <FormField label="Código de invitación" required>
          <Input type="text" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} className="font-mono" />
        </FormField>
        <FormField label="Nombre completo" required>
          <Input type="text" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </FormField>
        <FormField label="Contraseña (mínimo 8 caracteres)" required>
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} />
        </FormField>
        <FormField label="Confirma tu contraseña" required>
          <Input type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} minLength={8} />
        </FormField>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Aceptando…" : "Aceptar y entrar"}
        </Button>
      </form>
    </MarcoPublico>
  );
}
