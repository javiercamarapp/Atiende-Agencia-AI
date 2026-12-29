// Pagina "Seguridad de la cuenta", montada en `/restaurantes/:orgSlug/seguridad` (mismo patron que Notificaciones y
// Plan y uso). Reune las tarjetas de correo, contrasena, Google y sesiones activas; `extra` permite anteponer otra
// tarjeta. Todo sale de endpoints reales
// (`/auth/account/estado`, `/auth/sessions/*`, `/auth/change-password`, `/auth/google/*`); con la base sin migrar
// las tarjetas lo dicen honestamente.
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ShieldCheck } from "@atiende/ui/iconos";
import { PageContainer, PageHeader, notify, useT, useTituloBarra, idiomaActivo } from "@atiende/ui";
import { cuenta as textos } from "@atiende/ui/i18n/cuenta";
import { mensajeGoogleError } from "../../lib/google-auth.ts";
import { clienteCuenta } from "./cuenta-client.ts";
import type { CuentaEstado, SesionesEstado, VerticalCuenta } from "./cuenta-client.ts";
import { DosPasosCard } from "./DosPasosCard.tsx";
import { ContrasenaCard, CorreoCard, GoogleCard, SesionesCard } from "./SeguridadCuenta.tsx";

// Avisos generales de la pantalla: emergentes, visibles sin importar a qué altura esté la persona. El formulario de contraseña muestra los suyos.
const avisar = (mensaje: string | null) => void (mensaje && notify.success(mensaje));
const avisarError = (mensaje: string | null) => void (mensaje && notify.error(mensaje));

/** Mientras carga el estado de la cuenta: sin `available` ni identidades (las tarjetas no ofrecen nada). */
const CARGANDO: CuentaEstado = { available: false, email: "", emailVerified: true, hasPassword: true, google: { configured: false, available: false, identities: [] } };

export interface SeguridadCuentaPaginaProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly orgSlug: string;
  readonly vertical: VerticalCuenta;
  /** Nombre de la barra superior. `null` deja el del item activo del Sidebar; sin el, «Seguridad de la cuenta». */
  readonly tituloBarra?: string | null;
  /** Tarjetas propias de la vertical, antes de las comunes; reciben los avisos globales de la pantalla. */
  readonly extra?: (avisos: { readonly onAviso: (mensaje: string | null) => void; readonly onError: (mensaje: string | null) => void }) => ReactNode;
}

export function SeguridadCuentaPagina({ apiBaseUrl, token, orgSlug, vertical, tituloBarra, extra }: SeguridadCuentaPaginaProps) {
  const t = useT(textos);
  useTituloBarra(tituloBarra === undefined ? t("cuenta.titulo") : tituloBarra, ShieldCheck);
  const [cuenta, setCuenta] = useState<CuentaEstado | null>(null);
  const [sesiones, setSesiones] = useState<SesionesEstado | null>(null);

  const recargar = useCallback(async () => {
    const cliente = clienteCuenta(vertical);
    const [c, s] = await Promise.all([cliente.fetchCuentaEstado(fetch, apiBaseUrl, token), cliente.fetchSesiones(fetch, apiBaseUrl, token)]);
    setCuenta(c);
    setSesiones(s);
  }, [apiBaseUrl, token, vertical]);

  useEffect(() => {
    let vivo = true;
    const cliente = clienteCuenta(vertical);
    void Promise.all([cliente.fetchCuentaEstado(fetch, apiBaseUrl, token), cliente.fetchSesiones(fetch, apiBaseUrl, token)]).then(([c, s]) => {
      if (!vivo) return;
      setCuenta(c);
      setSesiones(s);
    });
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, vertical]);

  // Regreso del flujo "vincular Google" (`?google_link=ok|<codigo>`): se muestra una vez y se limpia de la URL.
  useEffect(() => {
    const resultado = new URLSearchParams(window.location.search).get("google_link");
    if (!resultado) return;
    if (resultado === "ok") avisar(t("cuenta.googleVinculada"));
    else avisarError(mensajeGoogleError(resultado, idiomaActivo() === "en"));
    window.history.replaceState(null, "", window.location.pathname);
  }, [t]);

  const comunes = { apiBaseUrl, token, vertical, onAviso: avisar, onError: avisarError } as const;
  const estado = cuenta ?? CARGANDO;

  return (
    <PageContainer className="[&>*]:min-w-0">
      <PageHeader titulo={t("cuenta.titulo")} descripcion={t("cuenta.descripcion")} />

      {extra?.({ onAviso: avisar, onError: avisarError })}
      <div className="grid g2 items-start">
        <div className="stack min-w-0">
          <SesionesCard {...comunes} sesiones={sesiones} onCambio={recargar} />
          <GoogleCard {...comunes} orgSlug={orgSlug} estado={estado} onCambio={recargar} />
        </div>
        <div className="stack min-w-0">
          <DosPasosCard {...comunes} estado={estado} onCambio={recargar} />
          <CorreoCard {...comunes} estado={estado} />
          <ContrasenaCard apiBaseUrl={apiBaseUrl} token={token} vertical={vertical} estado={estado} />
        </div>
      </div>
    </PageContainer>
  );
}
