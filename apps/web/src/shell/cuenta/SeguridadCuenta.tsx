// Tarjetas de "Seguridad de la cuenta":
// correo, contrasena, Google y sesiones activas. El servidor es SIEMPRE la autoridad (tokens de un solo uso,
// expiracion, revocacion de refresh tokens, contrasena actual para desvincular Google); esto solo conduce el
// flujo y, con la base sin migrar (`available: false`), lo dice honestamente en vez de fingir que funciona.
// Medidas de Likida: tarjeta `p-4`, titulo `text-ui font-medium`, texto de apoyo `text-eyebrow` muted, botones `xs`.
import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Button, Callout, Card, EstadoCargando, FormField, Input, Plegado, StatusBadge, traductorActivo, useConfirm, useT } from "@atiende/ui";
import { cuenta as textos } from "@atiende/ui/i18n/cuenta";
import { clienteCuenta, describirDispositivo, validarNuevaContrasena } from "./cuenta-client.ts";
import type { CuentaEstado, SesionesEstado, VerticalCuenta } from "./cuenta-client.ts";
import { solicitarRestablecerContrasena } from "./cuenta-client.ts";
import { fechaHoraEsMx } from "../../lib/formato-fecha.ts";

export interface CuentaCardProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly vertical: VerticalCuenta;
  /** Aviso o error general de la pantalla (emergente). */
  readonly onAviso: (mensaje: string | null) => void;
  readonly onError: (mensaje: string | null) => void;
}

function mensaje(err: unknown): string {
  return err instanceof Error ? err.message : traductorActivo(textos)("cuenta.error");
}

export function CorreoCard({ apiBaseUrl, token, vertical, estado, onAviso, onError }: CuentaCardProps & { readonly estado: CuentaEstado }) {
  const t = useT(textos);
  const cuenta = useMemo(() => clienteCuenta(vertical), [vertical]);
  const [ocupado, setOcupado] = useState(false);
  if (!estado.available) {
    return null; // sin estado de la cuenta no se sabe si esta verificado: no se ofrece nada que no se pueda cumplir
  }

  async function enviar() {
    setOcupado(true);
    onError(null);
    onAviso(null);
    try {
      const r = await cuenta.enviarVerificacionCorreo(fetch, apiBaseUrl, token);
      if (r.alreadyVerified) onAviso(t("cuenta.correo.yaVerificado"));
      else if (r.sent) onAviso(t("cuenta.correo.enviado", { correo: estado.email }));
      else onError(t("cuenta.correo.noEnviado"));
    } catch (err) {
      onError(mensaje(err));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Card className="p-[18px]">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="sec-t">{t("cuenta.correo.titulo")}</h2>
        <StatusBadge tone={estado.emailVerified ? "success" : "neutral"}>{t(estado.emailVerified ? "cuenta.correo.verificado" : "cuenta.correo.sinVerificar")}</StatusBadge>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{estado.email}</p>
      {!estado.emailVerified && (
        <div className="mt-2.5 flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">{t("cuenta.correo.confirma")}</p>
          <Button size="xs" variant="outline" className="self-start" onClick={() => void enviar()} loading={ocupado}>
            {t("cuenta.correo.enviar")}
          </Button>
        </div>
      )}
    </Card>
  );
}

/** Sus avisos van junto al formulario: con la tarjeta a la vista, un mensaje en otra parte de la pagina parece que el boton no hizo nada. */
export function ContrasenaCard({ apiBaseUrl, token, vertical, estado }: Omit<CuentaCardProps, "onAviso" | "onError"> & { readonly estado: CuentaEstado }) {
  const t = useT(textos);
  const cuenta = useMemo(() => clienteCuenta(vertical), [vertical]);
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [confirmacion, setConfirmacion] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ readonly tono: "success" | "danger"; readonly texto: string } | null>(null);
  const onError = (texto: string) => setAviso({ tono: "danger", texto });

  async function cambiar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ocupado) return;
    setAviso(null);
    const invalida = actual.length === 0 ? t("cuenta.pass.faltaActual") : validarNuevaContrasena(nueva, confirmacion, actual);
    if (invalida) {
      onError(invalida);
      return;
    }
    setOcupado(true);
    try {
      await cuenta.cambiarContrasena(fetch, apiBaseUrl, token, actual, nueva);
      setActual("");
      setNueva("");
      setConfirmacion("");
      setAviso({ tono: "success", texto: t("cuenta.pass.lista") });
    } catch (err) {
      onError(mensaje(err));
    } finally {
      setOcupado(false);
    }
  }

  async function olvide() {
    setOcupado(true);
    setAviso(null);
    try {
      await solicitarRestablecerContrasena(fetch, apiBaseUrl, estado.email, vertical);
      setAviso({ tono: "success", texto: t("cuenta.pass.enlace", { correo: estado.email }) });
    } catch (err) {
      onError(mensaje(err));
    } finally {
      setOcupado(false);
    }
  }

  // Cuenta sin contrasena (entra con Google o enlace por correo): el servidor no tiene nada que cambiar.
  if (estado.available && !estado.hasPassword) {
    return (
      <Card className="p-[18px]">
        <h2 className="sec-t">{t("cuenta.pass.titulo")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t(estado.google.configured || estado.google.identities.length > 0 ? "cuenta.pass.sinPassGoogle" : "cuenta.pass.sinPass")}</p>
      </Card>
    );
  }

  return (
    <Card className="px-[18px] py-1">
      <Plegado titulo={t("cuenta.pass.titulo")}>
      <p className="m-0 text-xs text-muted-foreground">{t("cuenta.pass.nota")}</p>
      <form onSubmit={(e) => void cambiar(e)} className="mt-2.5 flex flex-col gap-3 pb-2" noValidate>
        <FormField label={t("cuenta.pass.actual")}>
          <Input id="cuenta-pass-actual" type="password" autoComplete="current-password" value={actual} onChange={(e) => setActual(e.target.value)} />
        </FormField>
        <FormField label={t("cuenta.pass.nueva")}>
          <Input id="cuenta-pass-nueva" type="password" autoComplete="new-password" value={nueva} onChange={(e) => setNueva(e.target.value)} />
        </FormField>
        <FormField label={t("cuenta.pass.repite")}>
          <Input id="cuenta-pass-confirmar" type="password" autoComplete="new-password" value={confirmacion} onChange={(e) => setConfirmacion(e.target.value)} />
        </FormField>
        {aviso && <Callout tone={aviso.tono}>{aviso.texto}</Callout>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="xs" loading={ocupado}>
            {t("cuenta.pass.cambiar")}
          </Button>
          {estado.available && (
            <Button type="button" size="xs" variant="ghost" onClick={() => void olvide()} disabled={ocupado}>
              {t("cuenta.pass.olvide")}
            </Button>
          )}
        </div>
      </form>
      </Plegado>
    </Card>
  );
}

export function GoogleCard({
  apiBaseUrl,
  token,
  vertical,
  orgSlug,
  estado,
  onAviso,
  onError,
  onCambio,
}: CuentaCardProps & { readonly orgSlug: string; readonly estado: CuentaEstado; readonly onCambio: () => Promise<void> }) {
  const t = useT(textos);
  const cuenta = useMemo(() => clienteCuenta(vertical), [vertical]);
  const [ocupado, setOcupado] = useState(false);
  const [quitando, setQuitando] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [vinculando, setVinculando] = useState(false);
  const { configured, available, identities } = estado.google;

  async function vincular(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ocupado) return;
    if (password.length === 0) {
      onError(t("cuenta.google.faltaPassVincular"));
      return;
    }
    setOcupado(true);
    onError(null);
    onAviso(null);
    try {
      const url = await cuenta.iniciarVinculoGoogle(fetch, apiBaseUrl, token, orgSlug, password);
      window.location.href = url;
    } catch (err) {
      onError(mensaje(err));
      setOcupado(false);
    }
  }

  async function quitar(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    if (ocupado) return;
    if (estado.hasPassword && password.length === 0) {
      onError(t("cuenta.google.faltaPass"));
      return;
    }
    setOcupado(true);
    onError(null);
    try {
      await cuenta.desvincularGoogle(fetch, apiBaseUrl, token, id, password);
      setPassword("");
      setQuitando(null);
      onAviso(t("cuenta.google.quitada"));
      await onCambio();
    } catch (err) {
      onError(mensaje(err));
    } finally {
      setOcupado(false);
    }
  }

  // Sin Google en el servidor y sin nada vinculado no hay nada que ofrecer: no se menciona (igual que en el acceso).
  if (!configured && identities.length === 0) return null;

  return (
    <Card className="p-[18px]">
      <h2 className="sec-t">{t("cuenta.google.titulo")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{t("cuenta.google.nota")}</p>
      <div className="mt-2.5 flex flex-col gap-3">
        {estado.available && available && identities.length === 0 && <p className="text-xs text-muted-foreground">{t("cuenta.google.ninguna")}</p>}
        {identities.map((g) => (
          <div key={g.id} className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-ui font-medium text-foreground">{g.email}</p>
                <p className="text-xs text-muted-foreground">{t("cuenta.google.desde", { fecha: fechaHoraEsMx(g.linkedAt) })}</p>
              </div>
              {quitando !== g.id && (
                <Button size="xs" variant="outline" onClick={() => {
                  setVinculando(false);
                  setPassword("");
                  setQuitando(g.id);
                }} disabled={ocupado}>
                  {t("cuenta.google.quitar")}
                </Button>
              )}
            </div>
            {quitando === g.id && (
              <form onSubmit={(e) => void quitar(e, g.id)} className="flex flex-col gap-2" noValidate>
                {estado.hasPassword && (
                  <FormField label={t("cuenta.google.tuPass")}>
                    <Input id="cuenta-google-pass" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                  </FormField>
                )}
                <div className="flex gap-2">
                  <Button type="submit" size="xs" variant="destructive" loading={ocupado}>
                    {t("cuenta.google.quitarConfirmar")}
                  </Button>
                  <Button type="button" size="xs" variant="ghost" onClick={() => setQuitando(null)} disabled={ocupado}>
                    {t("cuenta.cancelar")}
                  </Button>
                </div>
              </form>
            )}
          </div>
        ))}
        {estado.available && available && (
          <>
            {vinculando ? (
              <form onSubmit={(e) => void vincular(e)} className="flex flex-col gap-2" noValidate>
                <FormField label={t("cuenta.google.tuPass")}>
                  <Input id="cuenta-google-vincular-pass" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </FormField>
                <div className="flex gap-2">
                  <Button type="submit" size="xs" loading={ocupado}>
                    {t(ocupado ? "cuenta.google.abriendo" : "cuenta.google.continuar")}
                  </Button>
                  <Button type="button" size="xs" variant="ghost" onClick={() => setVinculando(false)} disabled={ocupado}>
                    {t("cuenta.cancelar")}
                  </Button>
                </div>
              </form>
            ) : (
              <Button
                size="xs"
                variant="outline"
                className="self-start"
                onClick={() => {
                  setQuitando(null);
                  setPassword("");
                  setVinculando(true);
                }}
                disabled={ocupado || !configured || !estado.hasPassword}
              >
                {t("cuenta.google.vincular")}
              </Button>
            )}
            {configured && !estado.hasPassword && <p className="text-xs text-muted-foreground">{t("cuenta.google.sinPass")}</p>}
            {!configured && <p className="text-xs text-muted-foreground">{t("cuenta.google.apagado")}</p>}
          </>
        )}
      </div>
    </Card>
  );
}

export function SesionesCard({
  apiBaseUrl,
  token,
  vertical,
  sesiones,
  onAviso,
  onError,
  onCambio,
}: CuentaCardProps & { readonly sesiones: SesionesEstado | null; readonly onCambio: () => Promise<void> }) {
  const t = useT(textos);
  const cuenta = useMemo(() => clienteCuenta(vertical), [vertical]);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const { confirmar, dialogo } = useConfirm();

  async function ejecutar(clave: string, fn: () => Promise<void>, exito: string, confirmacion: { readonly titulo: string; readonly descripcion: string; readonly confirmar: string }) {
    // Cerrar sesiones es destructivo (el dispositivo pierde el acceso): Cancelar / cerrar el diálogo NO ejecuta nada.
    if (!(await confirmar({ ...confirmacion, tono: "danger" }))) return;
    setOcupado(clave);
    onError(null);
    onAviso(null);
    try {
      await fn();
      onAviso(exito);
      await onCambio();
    } catch (err) {
      onError(mensaje(err));
    } finally {
      setOcupado(null);
    }
  }

  if (!sesiones) return <EstadoCargando variante="tarjeta" etiqueta={t("cuenta.ses.cargando")} />;
  const otras = sesiones.sessions.filter((s) => !s.current);

  return (
    <Card className="p-[18px]">
      <h2 className="sec-t">{t("cuenta.ses.titulo")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{t("cuenta.ses.nota")}</p>
      <div className="mt-2.5 flex flex-col gap-3">
        {sesiones.available ? (
          <>
            {sesiones.sessions.length === 0 && <p className="text-xs text-muted-foreground">{t("cuenta.ses.ninguna")}</p>}
            <ul className="filas">
              {sesiones.sessions.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <p className="flex items-center gap-2 text-ui font-medium text-foreground">
                      {describirDispositivo(s.userAgent)}
                      {s.current && <StatusBadge tone="info">{t("cuenta.ses.este")}</StatusBadge>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t("cuenta.ses.fechas", { inicio: fechaHoraEsMx(s.startedAt), actividad: fechaHoraEsMx(s.issuedAt) })}
                    </p>
                  </div>
                  {!s.current && (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        void ejecutar(s.id, () => cuenta.cerrarSesion(fetch, apiBaseUrl, token, s.id), t("cuenta.ses.cerrada"), {
                          titulo: t("cuenta.ses.cerrarDe", { dispositivo: describirDispositivo(s.userAgent) }),
                          descripcion: t("cuenta.ses.cerrarNota"),
                          confirmar: t("cuenta.ses.cerrar"),
                        })
                      }
                      disabled={ocupado !== null}
                    >
                      {t(ocupado === s.id ? "cuenta.ses.cerrando" : "cuenta.ses.cerrar")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              onClick={() =>
                void ejecutar("todas", () => cuenta.cerrarOtrasSesiones(fetch, apiBaseUrl, token), t("cuenta.ses.todasListo"), {
                  titulo: t("cuenta.ses.todasTitulo"),
                  descripcion: t("cuenta.ses.todasNota", { count: otras.length }),
                  confirmar: t("cuenta.ses.todas"),
                })
              }
              disabled={ocupado !== null || otras.length === 0}
            >
              {t(ocupado === "todas" ? "cuenta.ses.cerrando" : "cuenta.ses.todas")}
            </Button>
          </>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">{t("cuenta.ses.sinLista")}</p>
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              onClick={() =>
                void ejecutar("todas", () => cuenta.cerrarOtrasSesionesPorCorte(fetch, apiBaseUrl, token), t("cuenta.ses.misListo"), {
                  titulo: t("cuenta.ses.mis"),
                  descripcion: t("cuenta.ses.misNota"),
                  confirmar: t("cuenta.ses.mis"),
                })
              }
              disabled={ocupado !== null}
            >
              {t(ocupado === "todas" ? "cuenta.ses.cerrando" : "cuenta.ses.mis")}
            </Button>
          </>
        )}
        {dialogo}
      </div>
    </Card>
  );
}
