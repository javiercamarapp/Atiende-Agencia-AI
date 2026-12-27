// Aceptar invitación (`POST /auth/accept-invite`). Con el token del correo se consulta primero qué hay detrás: si el correo no tiene cuenta, la persona
// pone su nombre y su contraseña; si ya la tiene, acepta con esa cuenta (y si no hay sesión, entra y regresa aquí). Es pública, fuera del panel.
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, Callout, EstadoCargando, FormField, Input, useT } from "@atiende/ui";
import type { NombreImagenPase } from "@atiende/ui";
import { cuenta } from "@atiende/ui/i18n/cuenta";
import { MarcoPublico } from "../components/MarcoPublico.tsx";
import {
  acceptInvite,
  aceptarInvitacionConSesion,
  clearSession,
  consultarInvitacion,
  decideLandingPath,
  decideLandingPathForInvite,
  guardarInvitacionPendiente,
  InvitacionNoAceptadaError,
  leerInvitacionPendiente,
  LoginError,
  logout,
  olvidarInvitacionPendiente,
  persistSession,
  readPersistedSession,
} from "../lib/auth-client.ts";
import type { InvitacionConsultada, LoginSession } from "../lib/auth-client.ts";
import { etiquetaRol } from "../lib/roles.ts";
import { SegundoFactorRequerido } from "../lib/segundo-factor.ts";
import { SegundoFactorPantalla } from "./SegundoFactorPantalla.tsx";
import { clearSuperadminSession, persistSuperadminSession, readPersistedSuperadminSession } from "../superadmin/lib/auth-client.ts";

const LOGIN = "/restaurantes/login";

const ROLES_INVITADOS = ["owner", "admin", "staff", "repartidor"] as const;
type RolInvitado = (typeof ROLES_INVITADOS)[number];
const IMAGEN_ROL: Readonly<Record<RolInvitado, NombreImagenPase>> = { owner: "equipo", admin: "equipo", staff: "comanda", repartidor: "moto" };
const rolDe = (i: InvitacionConsultada): RolInvitado | undefined => ROLES_INVITADOS.find((r) => r === i.rol);

/** A qué se está diciendo que sí: rol, sucursal y qué se podrá hacer. */
function DetalleInvitacion({ invitacion }: { readonly invitacion: InvitacionConsultada }) {
  const t = useT(cuenta);
  const rol = rolDe(invitacion);
  if (!rol) return null;
  const sucursales = invitacion.sucursales === null ? t("cuenta.invitacion.todas") : (invitacion.sucursales ?? []).join(", ");
  return (
    <div data-testid="detalle-invitacion" className="grid gap-1 rounded-lg bg-sunken p-4 text-ui">
      <p className="m-0 font-semibold text-foreground">{[etiquetaRol(rol, t), sucursales].filter(Boolean).join(" · ")}</p>
      <p className="m-0 text-muted-foreground">{t(`cuenta.invitacion.puede.${rol}`)}</p>
    </div>
  );
}

export interface AceptarInvitacionPageProps {
  readonly apiBaseUrl: string;
  readonly onAccepted: (session: LoginSession, landingPath: string) => void;
}

/** La sesión abierta en este navegador: la del panel o, para el equipo de la plataforma, la de su consola. */
const sesionAbierta = (): LoginSession | null => readPersistedSession(window.localStorage) ?? readPersistedSuperadminSession(window.localStorage);

export function AceptarInvitacionPage({ apiBaseUrl, onAccepted }: AceptarInvitacionPageProps) {
  const t = useT(cuenta);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState(() => searchParams.get("token") ?? leerInvitacionPendiente(window.localStorage) ?? "");
  const [invitacion, setInvitacion] = useState<InvitacionConsultada | null>(null);
  const [consultando, setConsultando] = useState(token !== "");
  const [sesion, setSesion] = useState<LoginSession | null>(sesionAbierta);
  const [yaMiembro, setYaMiembro] = useState(false);
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reto, setReto] = useState<string | null>(null);

  const consultar = useCallback(
    async (codigo: string) => {
      setConsultando(true);
      setError(null);
      try {
        setInvitacion(await consultarInvitacion(fetch, apiBaseUrl, codigo));
      } catch (err) {
        if (err instanceof LoginError) olvidarInvitacionPendiente(window.localStorage);
        setError(err instanceof LoginError ? err.message : t("cuenta.invitacion.error"));
      } finally {
        setConsultando(false);
      }
    },
    [apiBaseUrl, t],
  );

  // Solo al abrir: si el código se escribe a mano, se consulta con el botón.
  useEffect(() => {
    if (token) void consultar(token);
  }, []);

  function entrar(session: LoginSession) {
    olvidarInvitacionPendiente(window.localStorage);
    persistSession(window.localStorage, session);
    onAccepted(session, decideLandingPathForInvite(session));
  }

  /** Se va a iniciar sesión y la invitación lo espera: el enlace de acceso puede abrirse en otra pestaña. */
  function irAEntrar() {
    if (sesion) void logout(fetch, apiBaseUrl, sesion.refreshToken);
    guardarInvitacionPendiente(window.localStorage, token);
    clearSession(window.localStorage);
    clearSuperadminSession(window.localStorage);
    navigate(LOGIN);
  }

  function guardarRenovada(nueva: LoginSession) {
    if (readPersistedSession(window.localStorage)) persistSession(window.localStorage, nueva);
    else persistSuperadminSession(window.localStorage, nueva);
    setSesion(nueva);
  }

  async function enviar(aceptar: () => Promise<LoginSession>) {
    setSubmitting(true);
    setError(null);
    try {
      entrar(await aceptar());
    } catch (err) {
      if (err instanceof SegundoFactorRequerido) return setReto(err.reto);
      if (err instanceof InvitacionNoAceptadaError) {
        if (err.motivo === "ya_miembro") {
          olvidarInvitacionPendiente(window.localStorage);
          setYaMiembro(true);
        } else {
          // La cuenta existe y hace falta su sesión: se muestra ese paso en vez del formulario.
          if (err.motivo === "sin_sesion") setSesion(null);
          setInvitacion((i) => i && { ...i, cuenta: "existente" });
        }
      }
      setError(err instanceof LoginError ? err.message : t("cuenta.invitacion.error"));
    } finally {
      setSubmitting(false);
    }
  }

  function crearCuenta(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirmPassword) return setError(t("cuenta.invitacion.noCoinciden"));
    void enviar(() => acceptInvite(fetch, apiBaseUrl, { token, fullName, password }));
  }

  if (reto) return <SegundoFactorPantalla apiBaseUrl={apiBaseUrl} reto={reto} onSesion={entrar} onReiniciar={() => navigate(LOGIN)} />;

  const aviso = error && (
    <Callout tone={yaMiembro ? "info" : "danger"} role="alert">
      {error}
    </Callout>
  );

  if (consultando)
    return (
      <MarcoPublico imagen="equipo" titulo={t("cuenta.invitacion.titulo")}>
        <EstadoCargando etiqueta={t("cuenta.invitacion.cargando")} />
      </MarcoPublico>
    );

  if (!invitacion)
    return (
      <MarcoPublico imagen="equipo" titulo={t("cuenta.invitacion.titulo")} descripcion={t("cuenta.invitacion.sinCodigo")}>
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (token.trim()) void consultar(token);
          }}
        >
          <FormField label={t("cuenta.invitacion.codigo")} required>
            <Input type="text" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} className="font-mono" />
          </FormField>
          {aviso}
          <Button type="submit" disabled={!token.trim()}>
            {t("cuenta.invitacion.continuar")}
          </Button>
        </form>
      </MarcoPublico>
    );

  if (invitacion.cuenta === "existente")
    return (
      <MarcoPublico
        imagen={IMAGEN_ROL[rolDe(invitacion) ?? "owner"]}
        titulo={t("cuenta.invitacion.unirte", { negocio: invitacion.organizacion })}
        descripcion={t(sesion ? "cuenta.invitacion.conSesion" : "cuenta.invitacion.sinSesion", { correo: invitacion.correo, sesion: sesion?.email ?? "" })}
      >
        <DetalleInvitacion invitacion={invitacion} />
        {aviso}
        {yaMiembro && sesion ? (
          <Button type="button" onClick={() => navigate(decideLandingPath(sesion))}>
            {t("cuenta.invitacion.irAlPanel")}
          </Button>
        ) : (
          <>
            {sesion && (
              <Button type="button" loading={submitting} onClick={() => void enviar(() => aceptarInvitacionConSesion(fetch, apiBaseUrl, token, sesion, guardarRenovada))}>
                {t("cuenta.invitacion.aceptar")}
              </Button>
            )}
            <Button type="button" variant={sesion ? "outline" : "default"} disabled={submitting} onClick={irAEntrar}>
              {t(sesion ? "cuenta.invitacion.otraCuenta" : "cuenta.invitacion.entrar")}
            </Button>
          </>
        )}
      </MarcoPublico>
    );

  return (
    <MarcoPublico imagen={IMAGEN_ROL[rolDe(invitacion) ?? "owner"]} titulo={t("cuenta.invitacion.unirte", { negocio: invitacion.organizacion })} descripcion={t("cuenta.invitacion.nueva", { correo: invitacion.correo })}>
      <DetalleInvitacion invitacion={invitacion} />
      <form onSubmit={crearCuenta} className="flex flex-col gap-3" noValidate>
        <FormField label={t("cuenta.invitacion.nombre")} required>
          <Input type="text" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </FormField>
        <FormField label={t("cuenta.invitacion.pass")} required>
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} />
        </FormField>
        <FormField label={t("cuenta.invitacion.repite")} required>
          <Input type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} minLength={8} />
        </FormField>
        {aviso}
        <Button type="submit" loading={submitting}>
          {t("cuenta.invitacion.crear")}
        </Button>
      </form>
    </MarcoPublico>
  );
}
