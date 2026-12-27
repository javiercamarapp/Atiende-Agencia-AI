// Paginas PUBLICAS de los enlaces de correo de la cuenta (PL-21):
//  - `/<vertical>/restablecer-contrasena?token=...`  (enlace de "olvide mi contrasena")
//  - `/<vertical>/verificar-correo?token=...`        (enlace de verificacion de correo)
// El canje es SIEMPRE un POST desde aqui (un escaner de correo que abre el enlace con GET no lo consume) y el
// servidor decide: los tokens son de un solo uso, vencen y no se distingue "ya usado" de "vencido" (mismo
// mensaje). El token se guarda en memoria y se quita de la URL al montar, para que no quede en el historial ni
// viaje en un `Referer`. Marco visual: `MarcoPublico` (lienzo gris tenue + tarjeta, medidas de Likida).
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button, Callout, EstadoCargando, FormField, Input, useT } from "@atiende/ui";
import { cuenta } from "@atiende/ui/i18n/cuenta";
import { MarcoPublico } from "../../components/MarcoPublico.tsx";
import { confirmarRestablecerContrasena, confirmarVerificacionCorreo, validarNuevaContrasena } from "./cuenta-client.ts";
import type { VerticalCuenta } from "./cuenta-client.ts";

export interface CuentaEnlacesProps {
  readonly apiBaseUrl: string;
  readonly vertical: VerticalCuenta;
}

/** Lee `?token=` una sola vez y lo quita de la barra de direcciones. */
function useTokenDeLaUrl(): string {
  const [token] = useState(() => new URLSearchParams(window.location.search).get("token") ?? "");
  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  return token;
}

/** Un enlace vencido se explica con un paso que si existe: el acceso no usa contraseña, los enlaces se piden en Seguridad de la cuenta. */
function mensajeDeEnlace(err: unknown, vencido: string, respaldo: string): string {
  const mensaje = err instanceof Error ? err.message : "";
  return /enlace/iu.test(mensaje) ? vencido : mensaje || respaldo;
}

function IrAIniciarSesion({ vertical }: { readonly vertical: VerticalCuenta }) {
  const t = useT(cuenta);
  return (
    <Button asChild>
      <Link to={`/${vertical}/login`}>{t("cuenta.enlace.irALogin")}</Link>
    </Button>
  );
}

export function RestablecerContrasenaPage({ apiBaseUrl, vertical }: CuentaEnlacesProps) {
  const t = useT(cuenta);
  const token = useTokenDeLaUrl();
  const [nueva, setNueva] = useState("");
  const [confirmacion, setConfirmacion] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const vencido = error === t("cuenta.enlace.vencido");
  const [listo, setListo] = useState(false);

  async function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ocupado) return;
    const invalida = validarNuevaContrasena(nueva, confirmacion);
    if (invalida) {
      setError(invalida);
      return;
    }
    setOcupado(true);
    setError(null);
    try {
      await confirmarRestablecerContrasena(fetch, apiBaseUrl, token, nueva);
      setListo(true);
    } catch (err) {
      setError(mensajeDeEnlace(err, t("cuenta.enlace.vencido"), t("cuenta.enlace.errorPass")));
    } finally {
      setOcupado(false);
    }
  }

  if (!token) {
    return (
      <MarcoPublico titulo={t("cuenta.enlace.incompleto")}>
        <Callout tone="warning">{t("cuenta.enlace.incompletoNota")}</Callout>
        <IrAIniciarSesion vertical={vertical} />
      </MarcoPublico>
    );
  }

  if (listo) {
    return (
      <MarcoPublico titulo={t("cuenta.enlace.passLista")}>
        <p role="status" className="text-sm text-foreground">
          {t("cuenta.enlace.passListaNota")}
        </p>
        <IrAIniciarSesion vertical={vertical} />
      </MarcoPublico>
    );
  }

  return (
    <MarcoPublico titulo={t("cuenta.enlace.elige")} descripcion={t("cuenta.enlace.eligeNota")}>
      <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-3" noValidate>
        {error && <Callout tone={vencido ? "warning" : "danger"}>{error}</Callout>}
        {vencido ? <IrAIniciarSesion vertical={vertical} /> : null}
        <FormField label={t("cuenta.pass.nueva")} required>
          <Input id="restablecer-nueva" type="password" autoComplete="new-password" value={nueva} onChange={(e) => setNueva(e.target.value)} />
        </FormField>
        <FormField label={t("cuenta.pass.repite")} required>
          <Input id="restablecer-confirmar" type="password" autoComplete="new-password" value={confirmacion} onChange={(e) => setConfirmacion(e.target.value)} />
        </FormField>
        <Button type="submit" variant={vencido ? "outline" : "default"} loading={ocupado}>
          {t("cuenta.enlace.guardar")}
        </Button>
      </form>
    </MarcoPublico>
  );
}

export function VerificarCorreoPage({ apiBaseUrl, vertical }: CuentaEnlacesProps) {
  const t = useT(cuenta);
  const token = useTokenDeLaUrl();
  const [estado, setEstado] = useState<"cargando" | "ok" | "error">(token ? "cargando" : "error");
  const [error, setError] = useState<string | null>(token ? null : t("cuenta.enlace.verSinCodigo"));
  // React StrictMode monta el efecto dos veces en desarrollo: el token es de un solo uso, un segundo canje
  // fallaria espuriamente.
  const yaCanjeado = useRef(false);

  useEffect(() => {
    if (!token || yaCanjeado.current) return;
    yaCanjeado.current = true;
    confirmarVerificacionCorreo(fetch, apiBaseUrl, token)
      .then(() => setEstado("ok"))
      .catch((err: unknown) => {
        setError(mensajeDeEnlace(err, t("cuenta.enlace.vencido"), t("cuenta.enlace.verError")));
        setEstado("error");
      });
  }, [apiBaseUrl, token, t]);

  return (
    <MarcoPublico titulo={t("cuenta.enlace.verTitulo")}>
      {estado === "cargando" && <EstadoCargando etiqueta={t("cuenta.enlace.verCargando")} />}
      {estado === "ok" && (
        <p role="status" className="text-sm text-foreground">
          {t("cuenta.enlace.verListo")}
        </p>
      )}
      {estado === "error" && <Callout tone="warning">{error ?? t("cuenta.enlace.verError")}</Callout>}
      <IrAIniciarSesion vertical={vertical} />
    </MarcoPublico>
  );
}
