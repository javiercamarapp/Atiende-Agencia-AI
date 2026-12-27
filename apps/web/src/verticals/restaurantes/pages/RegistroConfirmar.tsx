// /restaurantes/registro/confirmar#token=...: el enlace del correo de registro. El token viaja en el fragmento (nunca llega al servidor
// ni a los escaneres de enlaces) y se canjea SOLO con el clic del dueño (POST), asi un escaner que abre el enlace no consume el registro.
// Al confirmar, el servidor crea la organizacion y devuelve un codigo de intercambio de 60 s; la pantalla lo pasa al mismo puente de
// sesion que magic link y Google (/restaurantes/auth/google/callback?code=...).
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, Callout, useT } from "@atiende/ui";
import { restaurantesPublicas } from "@atiende/ui/i18n/restaurantes/publicas";
import { MarcoPublico } from "../../../components/MarcoPublico.tsx";
import { marcarEntradaPedida } from "../../../lib/auth-client.ts";
import { confirmarRegistro, RegistroError, tokenDelFragmento } from "../lib/registro-client.ts";

export interface RestaurantesRegistroConfirmarPageProps {
  readonly apiBaseUrl: string;
  readonly fetchImpl?: typeof fetch;
  /** Fragmento de la URL (inyectable en pruebas). */
  readonly hash?: string;
}

export function RestaurantesRegistroConfirmarPage({ apiBaseUrl, fetchImpl = fetch, hash }: RestaurantesRegistroConfirmarPageProps) {
  const t = useT(restaurantesPublicas);
  const navigate = useNavigate();
  const token = tokenDelFragmento(hash ?? (typeof window !== "undefined" ? window.location.hash : ""));
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : t("restaurantes.publicas.reg.confIncompleto"));

  async function crear() {
    if (!token) return;
    setEnviando(true);
    setError(null);
    try {
      const { code } = await confirmarRegistro(fetchImpl, apiBaseUrl, token);
      marcarEntradaPedida(window.localStorage); // la persona acaba de confirmar aquí con un clic
      navigate(`/restaurantes/auth/google/callback?code=${encodeURIComponent(code)}`, { replace: true });
    } catch (err) {
      setError(err instanceof RegistroError ? err.message : t("restaurantes.publicas.errorInesperado"));
      setEnviando(false);
    }
  }

  const volver = t("restaurantes.publicas.reg.confVolver");

  return (
    <MarcoPublico titulo={t("restaurantes.publicas.reg.confTitulo")} descripcion={token && !error ? t("restaurantes.publicas.reg.confNota") : undefined}>
          {error ? (
            <Callout tone="danger" role="alert">
              {error}
            </Callout>
          ) : null}
          {token ? (
            <>
              <Button type="button" onClick={() => void crear()} disabled={enviando} className="w-full">
                {t(enviando ? "restaurantes.publicas.reg.confCreando" : "restaurantes.publicas.reg.confCrear")}
              </Button>
              <Link to="/restaurantes/registro" className="text-center text-sm text-primary">
                {volver}
              </Link>
            </>
          ) : (
            <Button asChild className="w-full">
              <Link to="/restaurantes/registro">{volver}</Link>
            </Button>
          )}
    </MarcoPublico>
  );
}
