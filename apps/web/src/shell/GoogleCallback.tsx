// Página compartida de retorno del acceso (Google o enlace por correo; no se nombra ninguno porque aquí no se sabe cuál fue) — el backend real
// (`apps/api/src/routes/auth-google.ts`) redirige aquí (`/${vertical}/auth/google/
// callback?code=...`) tras un login exitoso. Mismo puente para magic-link
// (`apps/api/src/routes/auth-magic-link.ts::GET /auth/magic-link/verify` redirige
// exactamente aquí también, ver su propio comentario de cabecera). La ruta conserva
// el segmento `:vertical`; solo `restaurantes` tiene sesión que persistir.
//
// Hallazgo de auditoría (P2, "tokens de sesión completos en query params de URL --
// riesgo de filtración vía Referer/historial/logs") — ver el comentario de cabecera
// de `packages/db/migrations/0008_auth_exchange_code.sql`. Hasta esta pieza, el
// backend ponía el `token`/`refreshToken` REALES directamente en esta URL; ahora
// pone un `code` opaco de un solo uso (60s de vida) que esta página canjea de
// inmediato, al montar, vía `POST /auth/exchange-code` — el token/refreshToken
// reales solo viajan en el BODY de esa respuesta JSON, nunca en una URL.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button, Callout, EstadoCargando, useT } from "@atiende/ui";
import { cuenta } from "@atiende/ui/i18n/cuenta";
import { MarcoPublico } from "../components/MarcoPublico.tsx";
import type { LoginSession } from "../lib/auth-client.ts";
import { decideLandingPath, logout, persistSession, readPersistedSession, rutaTrasEntrar } from "../lib/auth-client.ts";
import { SegundoFactorRequerido, lanzarSiPideSegundoFactor } from "../lib/segundo-factor.ts";
import { SegundoFactorPantalla } from "./SegundoFactorPantalla.tsx";
import { persistSuperadminSession, readPersistedSuperadminSession } from "../superadmin/lib/auth-client.ts";

const POR_VERTICAL: Record<string, { decide: (s: LoginSession) => string; persist: (storage: Storage, s: LoginSession) => void }> = {
  restaurantes: { decide: decideLandingPath, persist: persistSession },
};

export function GoogleCallbackPage({ apiBaseUrl }: { readonly apiBaseUrl: string }) {
  const { vertical } = useParams<{ vertical: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const t = useT(cuenta);
  const [error, setError] = useState<string | null>(null);
  /** La cuenta tiene la verificación en dos pasos activa: falta el código. */
  const [reto, setReto] = useState<string | null>(null);
  /** Ya hay otra cuenta abierta en este navegador: la persona decide si la cambia. */
  const [cambio, setCambio] = useState<{ readonly actual: string; readonly session: LoginSession; readonly superadmin: boolean } | null>(null);
  // Evita un doble canje si React StrictMode monta el efecto dos veces en
  // desarrollo -- el `code` de la URL es de un solo uso REAL (el backend lo
  // invalida en el primer canje, ver `core.consume_auth_exchange_code`); un
  // segundo intento con el mismo código fallaría honestamente, así que esto
  // también evita ese error espurio además de no navegar dos veces.
  const yaProcesado = useRef(false);

  useEffect(() => {
    if (yaProcesado.current) return;
    yaProcesado.current = true;

    const config = vertical ? POR_VERTICAL[vertical] : undefined;
    if (!config) {
      setError(t("cuenta.entrada.direccion"));
      return;
    }

    const code = searchParams.get("code");
    if (!code) {
      setError(t("cuenta.entrada.sinCodigo"));
      return;
    }

    void (async () => {
      try {
        // Canjea el código opaco de un solo uso por la sesión real -- ver el
        // comentario de cabecera del archivo. El token/refreshToken reales
        // NUNCA viajan en la URL, solo en el body de esta respuesta.
        const exchangeRes = await fetch(`${apiBaseUrl.replace(/\/$/, "")}/auth/exchange-code`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code }),
        });
        await lanzarSiPideSegundoFactor(exchangeRes);
        if (!exchangeRes.ok) throw new Error("no se pudo canjear el código de la sesión");
        await completar((await exchangeRes.json()) as { token: string; refreshToken: string });
      } catch (err) {
        if (err instanceof SegundoFactorRequerido) setReto(err.reto);
        else setError(t("cuenta.entrada.error"));
      }
    })();
    // `completar` solo lee props estables de esta misma pagina.
  }, [apiBaseUrl, navigate, searchParams, t, vertical]);

  /** Con tokens en la mano: quien es y a donde va. */
  async function completar({ token, refreshToken }: { readonly token: string; readonly refreshToken: string }) {
    const config = vertical ? POR_VERTICAL[vertical] : undefined;
    const res = await fetch(`${apiBaseUrl.replace(/\/$/, "")}/auth/me`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok || !config) throw new Error("no se pudo resolver la sesión");
    const body = (await res.json()) as { email: string; fullName?: string; organizations: LoginSession["organizations"]; isPlatformSuperadmin?: boolean };
    const session: LoginSession = { token, refreshToken, email: body.email, fullName: body.fullName ?? "", organizations: body.organizations };
    // El enlace no demuestra que ESTA persona haya pedido entrar: si ya hay otra cuenta abierta, cambiarla lo decide ella.
    const abierta = (body.isPlatformSuperadmin ? readPersistedSuperadminSession(window.localStorage) : readPersistedSession(window.localStorage))?.email;
    if (abierta && abierta.toLowerCase() !== session.email.toLowerCase()) {
      setCambio({ actual: abierta, session, superadmin: body.isPlatformSuperadmin === true });
      return;
    }
    abrir(session, body.isPlatformSuperadmin === true);
  }

  function abrir(session: LoginSession, superadmin: boolean) {
    const config = POR_VERTICAL[vertical ?? ""]!;
    // Back office de plataforma — sin importar por dónde entró (Google/magic link no distinguen), un superadmin
    // real SIEMPRE aterriza en /superadmin, nunca en el landing normal de esa vertical.
    if (superadmin) {
      persistSuperadminSession(window.localStorage, session);
      navigate(rutaTrasEntrar(window.localStorage, "/superadmin"), { replace: true });
      return;
    }
    config.persist(window.localStorage, session);
    // El selector de cuentas y «sin acceso» leen la sesión de aquí.
    navigate(rutaTrasEntrar(window.localStorage, config.decide(session)), { replace: true, state: { session, vertical, email: session.email } });
  }

  if (reto && !error)
    return (
      <SegundoFactorPantalla
        apiBaseUrl={apiBaseUrl}
        reto={reto}
        onSesion={(session) => completar(session).catch(() => setError(t("cuenta.entrada.error")))}
        onReiniciar={() => navigate(`/${vertical ?? ""}/login`, { replace: true })}
      />
    );

  if (cambio && !error)
    return (
      <MarcoPublico titulo={t("cuenta.entrada.otraTitulo")}>
        <Callout tone="warning">{t("cuenta.entrada.otraTexto", { actual: cambio.actual, nueva: cambio.session.email })}</Callout>
        <Button
          onClick={() => {
            // La que no se abre tampoco se queda viva en el servidor.
            void logout(fetch, apiBaseUrl.replace(/\/$/, ""), cambio.session.refreshToken).catch(() => undefined);
            navigate("/", { replace: true });
          }}
        >
          {t("cuenta.entrada.otraQuedar")}
        </Button>
        <Button variant="outline" onClick={() => abrir(cambio.session, cambio.superadmin)}>
          {t("cuenta.entrada.otraSeguir", { nueva: cambio.session.email })}
        </Button>
      </MarcoPublico>
    );

  if (error) {
    return (
      <MarcoPublico titulo={t("cuenta.entrada.errorTitulo")}>
        <Callout tone="danger">{error}</Callout>
        <Button asChild>
          <Link to="/restaurantes/login" replace>
            {t("cuenta.enlace.irALogin")}
          </Link>
        </Button>
      </MarcoPublico>
    );
  }

  return (
    <MarcoPublico titulo={t("cuenta.entrada.titulo")}>
      <EstadoCargando etiqueta={t("cuenta.entrada.cargando")} />
    </MarcoPublico>
  );
}
