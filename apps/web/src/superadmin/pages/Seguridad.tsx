// Seguridad del superadmin: MFA TOTP (estado, enrolar, activar), restablecer el factor
// de OTRO superadmin y bitacora de seguridad (mfa / interruptores / organizaciones).
// Backend real: apps/api/src/routes/superadmin-mfa.ts (ver docs/SUPERADMIN_MFA.md).
// Sin QR: no hay libreria de QR en este repo y no se agrega una dependencia nueva solo
// para esto -- se muestra el secreto para captura manual y el enlace otpauth:// (que las
// apps autenticadoras de escritorio y los gestores de contrasenas abren directo).
import { LogosServicio } from "../../components/LogoServicio.tsx";
import { useEffect, useState, type FormEvent } from "react";
import { Button, Callout, Card, CardContent, CardDescription, CardHeader, CardTitle, EstadoCargando, EstadoError, FormDialog, Input, Label, ListaPorDia, NativeSelect, PageContainer, StatusBadge, Textarea, cn, localeActivo, useT } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";
import { superadminSeguridad } from "@atiende/ui/i18n/superadmin/seguridad";
import { textoBoton } from "../../lib/textos-comunes.ts";
import { mensajeAviso } from "../lib/avisos.ts";
import { diaDeMs, horaDe, tituloDia } from "../lib/dia-bitacora.ts";
import { idEnSesion, nombrePersona } from "../lib/nombres-plataforma.ts";
import { fetchConStepUp, verificarMfa } from "../lib/stepup.ts";

interface MfaEstado {
  readonly disponible: boolean;
  readonly obligatoria: boolean;
  readonly inscrito: boolean;
  readonly pendiente: boolean;
  readonly bloqueadoHastaMs: number | null;
}

interface EventoSeguridad {
  readonly id: string;
  readonly seq: number;
  readonly area: "mfa" | "switch" | "org";
  readonly evento: string;
  readonly actorUserId: string | null;
  /** Quién fue: lo resuelve el servidor; null contra una base sin esa función (se muestra el identificador corto). */
  readonly actor?: { readonly nombre: string | null; readonly correo: string | null } | null;
  readonly targetUserId: string | null;
  readonly organizationId: string | null;
  readonly ocurrioEnMs: number;
}

const OTRA_PERSONA = "otra";
const POR_PAGINA = 15;

const PREFIJO_EVENTO = "superadmin.seguridad.evento.";
/** El evento en claro; uno nuevo sin texto propio se muestra con su clave. */
function textoEvento(t: Traductor, evento: string): string {
  const clave = `${PREFIJO_EVENTO}${evento}`;
  return Object.hasOwn(superadminSeguridad, clave) ? t(clave as Extract<keyof typeof superadminSeguridad, `${typeof PREFIJO_EVENTO}${string}`>) : evento;
}

async function fetchJson<T>(apiBaseUrl: string, token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetchConStepUp(apiBaseUrl, token, `${apiBaseUrl.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? mensajeAviso("solicitud"));
  }
  return res.json() as Promise<T>;
}

const fechaHora = (ms: number) => new Date(ms).toLocaleString(localeActivo(), { dateStyle: "medium", timeStyle: "short" });

export function SuperAdminSeguridadPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminComun, superadminSeguridad);
  const [estado, setEstado] = useState<MfaEstado | null>(null);
  const [eventos, setEventos] = useState<readonly EventoSeguridad[]>([]);
  const [paginas, setPaginas] = useState(1);
  const [error, setError] = useState<string | null>(null);

  const [enrolamiento, setEnrolamiento] = useState<{ secreto: string; otpauthUri: string } | null>(null);
  const [codigo, setCodigo] = useState("");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [pidePassword, setPidePassword] = useState(false);
  const [password, setPassword] = useState("");
  const [passwordMsg, setPasswordMsg] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState(false);

  const [usuarioId, setUsuarioId] = useState("");
  const [otroId, setOtroId] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [resetAbierto, setResetAbierto] = useState(false);
  const [restableciendo, setRestableciendo] = useState(false);

  async function cargar() {
    setError(null);
    try {
      const [e, b] = await Promise.all([
        fetchJson<MfaEstado>(apiBaseUrl, token, "/superadmin/mfa/estado"),
        fetchJson<{ disponible: boolean; eventos: EventoSeguridad[] }>(apiBaseUrl, token, "/superadmin/seguridad/bitacora?limit=50"),
      ]);
      setEstado(e);
      setEventos(b.eventos);
    } catch {
      setError(mensajeAviso("seguridad"));
    }
  }

  useEffect(() => {
    void cargar();
  }, [apiBaseUrl, token]);

  async function enrolar(e: FormEvent) {
    e.preventDefault();
    setMensaje(null);
    if (password === "") {
      setPasswordMsg(t("superadmin.seguridad.passFalta"));
      return;
    }
    setPasswordMsg(null);
    setTrabajando(true);
    try {
      const r = await fetchJson<{ secreto: string; otpauthUri: string }>(apiBaseUrl, token, "/superadmin/mfa/enrolar", { method: "POST", body: JSON.stringify({ password }) });
      setPidePassword(false);
      setPassword("");
      setEnrolamiento(r);
      setCodigo("");
    } catch (err) {
      setPasswordMsg(err instanceof Error ? err.message : t("superadmin.seguridad.errorActivar"));
    } finally {
      setTrabajando(false);
    }
  }

  async function activar(e: FormEvent) {
    e.preventDefault();
    setMensaje(null);
    const limpio = codigo.replace(/\s+/gu, "");
    if (!/^\d{6}$/u.test(limpio)) {
      setMensaje(mensajeAviso("codigo6"));
      return;
    }
    setTrabajando(true);
    try {
      const r = await verificarMfa(apiBaseUrl, token, limpio);
      if (!r.ok) {
        setMensaje(r.message ?? mensajeAviso("codigoMal"));
        return;
      }
      setEnrolamiento(null);
      setCodigo("");
      setMensaje(r.activado ? t("superadmin.seguridad.listaActivada") : t("superadmin.seguridad.listaCorrecta"));
      await cargar();
    } finally {
      setTrabajando(false);
    }
  }

  async function restablecer(e: FormEvent) {
    e.preventDefault();
    setResetMsg(null);
    if (!usuarioId.trim() || motivo.trim().length < 20) {
      setResetMsg(t("superadmin.seguridad.otraFalta"));
      return;
    }
    setRestableciendo(true);
    try {
      await fetchJson(apiBaseUrl, token, "/superadmin/mfa/reset", { method: "POST", body: JSON.stringify({ usuarioId: usuarioId.trim(), motivo }) });
      setResetAbierto(false);
      setMensaje(t("superadmin.seguridad.otraLista"));
      setUsuarioId("");
      setMotivo("");
      await cargar();
    } catch (err) {
      setResetMsg(err instanceof Error ? err.message : t("superadmin.seguridad.otraError"));
    } finally {
      setRestableciendo(false);
    }
  }

  if (error && !estado) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!estado) return <EstadoCargando />;

  // Las personas que ya salen en la bitácora (menos quien está en sesión: no sirve para la cuenta propia). El identificador solo se
  // escribe a mano para quien nunca ha aparecido.
  const personas = [...new Map(eventos.flatMap((ev) => (ev.actorUserId ? [[ev.actorUserId, ev.actor?.nombre ?? ev.actor?.correo ?? null] as const] : []))).entries()]
    .filter(([id]) => id !== idEnSesion(token))
    .map(([id, nombre]) => ({ id, nombre: nombrePersona(t, id, token, nombre) }));
  const escribirId = otroId || personas.length === 0;

  const visibles = eventos.slice(0, POR_PAGINA * paginas);

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      {!incrustada && <h1 className="text-2xl font-semibold text-foreground">Seguridad</h1>}

      {!estado.disponible && <Callout tone="warning">{t("superadmin.seguridad.noDisponible")}</Callout>}

      <Card>
        <CardHeader className={cn("flex flex-row flex-wrap items-center justify-between gap-3", !enrolamiento && !mensaje && "pb-[18px]")}>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>{t("superadmin.seguridad.tuya")}</CardTitle>
              {estado.inscrito ? <StatusBadge tone="neutral">{t("superadmin.seguridad.activa")}</StatusBadge> : <StatusBadge tone={estado.pendiente ? "warning" : "neutral"}>{t(estado.pendiente ? "superadmin.seguridad.pendiente" : "superadmin.seguridad.inactiva")}</StatusBadge>}
              {estado.obligatoria && <StatusBadge tone="neutral">{t("superadmin.seguridad.obligatoria")}</StatusBadge>}
              {estado.bloqueadoHastaMs && <StatusBadge tone="danger">{t("superadmin.seguridad.bloqueada", { fecha: fechaHora(estado.bloqueadoHastaMs) })}</StatusBadge>}
            </div>
            <CardDescription>{t("superadmin.seguridad.descripcion")}</CardDescription>
          </div>
          {estado.disponible && (
            <div className="flex flex-wrap gap-2">
              {!estado.inscrito && !enrolamiento && (
                <Button size="sm" onClick={() => {
                    setPasswordMsg(null);
                    setPassword("");
                    setPidePassword(true);
                  }}
                  disabled={trabajando}
                >
                  {t(estado.pendiente ? "superadmin.seguridad.reiniciar" : "superadmin.seguridad.activar")}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setResetMsg(null);
                  setUsuarioId("");
                  setOtroId(false);
                  setResetAbierto(true);
                }}
              >
                {t("superadmin.seguridad.otra")}
              </Button>
            </div>
          )}
        </CardHeader>
        {(enrolamiento || mensaje) && (
          <CardContent className="flex flex-col gap-3">
            {enrolamiento && (
              <form onSubmit={activar} className="grid items-end gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
                <p className="text-sm text-muted-foreground md:col-span-3">{t("superadmin.seguridad.pasos")}</p>
                <div className="md:col-span-3">
                  <LogosServicio nombres={["Google Authenticator", "1Password"]} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="mfa-secreto">{t("superadmin.seguridad.clave")}</Label>
                  <Input id="mfa-secreto" readOnly value={enrolamiento.secreto} className="font-mono" onFocus={(e) => e.currentTarget.select()} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="mfa-codigo">{t("superadmin.seguridad.codigo")}</Label>
                  <Input id="mfa-codigo" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="123456" />
                </div>
                <Button type="submit" disabled={trabajando}>
                  {t(trabajando ? "superadmin.seguridad.verificando" : "superadmin.seguridad.confirmar")}
                </Button>
                <a href={enrolamiento.otpauthUri} className="w-fit text-sm text-primary hover:underline md:col-span-3">
                  {t("superadmin.seguridad.abrirApp")}
                </a>
              </form>
            )}
            {mensaje && (
              <p role="status" className="text-sm text-muted-foreground">
                {mensaje}
              </p>
            )}
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("superadmin.seguridad.bitacora")}</CardTitle>
        </CardHeader>
        <CardContent>
          {eventos.length === 0 ? (
            <p className="text-ui text-muted-foreground">{t("superadmin.seguridad.bitacoraVacia")}</p>
          ) : (
            <ListaPorDia
              aria={t("superadmin.seguridad.bitacora")}
              filas={visibles}
              idDe={(ev) => ev.id}
              diaDe={(ev) => diaDeMs(ev.ocurrioEnMs)}
              tituloDia={tituloDia}
              fila={(ev) => (
                <div className="flex items-baseline justify-between gap-3 text-ui">
                  <span className="min-w-0">
                    <span className="font-semibold text-foreground">{textoEvento(t, ev.evento)}</span>
                    <span className="block text-xs text-muted-foreground" title={ev.actorUserId ?? undefined}>
                      {ev.actorUserId ? nombrePersona(t, ev.actorUserId, token, ev.actor?.nombre ?? ev.actor?.correo) : "—"}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{horaDe(ev.ocurrioEnMs)}</span>
                </div>
              )}
            />
          )}
          {visibles.length < eventos.length && (
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setPaginas((n) => n + 1)}>
              {t("superadmin.comun.verMas", { n: Math.min(POR_PAGINA, eventos.length - visibles.length) })}
            </Button>
          )}
        </CardContent>
      </Card>

      <FormDialog
        open={pidePassword}
        onOpenChange={(open) => !open && !trabajando && setPidePassword(false)}
        titulo={t("superadmin.seguridad.passTitulo")}
        subtitulo={t("superadmin.seguridad.passNota")}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setPidePassword(false)} disabled={trabajando}>
              {t("superadmin.seguridad.passCancelar")}
            </Button>
            <Button type="submit" form="form-mfa-password" disabled={trabajando}>
              {t("superadmin.seguridad.passContinuar")}
            </Button>
          </>
        }
      >
        <form id="form-mfa-password" onSubmit={(e) => void enrolar(e)} className="flex flex-col gap-1.5" noValidate>
          <Label htmlFor="mfa-password">{t("superadmin.seguridad.pass")}</Label>
          <Input id="mfa-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {passwordMsg && (
            <p role="alert" className="text-sm text-destructive">
              {passwordMsg}
            </p>
          )}
        </form>
      </FormDialog>

      <FormDialog
        open={resetAbierto}
        onOpenChange={(open) => !open && !restableciendo && setResetAbierto(false)}
        titulo={t("superadmin.seguridad.otra")}
        subtitulo={t("superadmin.seguridad.otraNota")}
        anchoClase="max-w-2xl"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setResetAbierto(false)} disabled={restableciendo}>
              {textoBoton.cancelar()}
            </Button>
            <Button type="submit" form="form-mfa-reset" variant="danger" disabled={restableciendo}>
              {t(restableciendo ? "superadmin.seguridad.otraGuardando" : "superadmin.seguridad.otraBoton")}
            </Button>
          </>
        }
      >
        <form id="form-mfa-reset" onSubmit={restablecer} className="flex flex-col gap-3">
          {personas.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mfa-reset-persona">{t("superadmin.seguridad.otraPersona")}</Label>
              <NativeSelect
                id="mfa-reset-persona"
                value={otroId ? OTRA_PERSONA : usuarioId}
                onChange={(e) => {
                  setOtroId(e.target.value === OTRA_PERSONA);
                  setUsuarioId(e.target.value === OTRA_PERSONA ? "" : e.target.value);
                }}
              >
                <option value="">{t("superadmin.seguridad.otraElige")}</option>
                {personas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
                <option value={OTRA_PERSONA}>{t("superadmin.seguridad.otraNoEsta")}</option>
              </NativeSelect>
            </div>
          )}
          {escribirId && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mfa-reset-usuario">{t("superadmin.seguridad.otraId")}</Label>
              <Input id="mfa-reset-usuario" value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)} autoComplete="off" aria-describedby="mfa-reset-usuario-nota" />
              <p id="mfa-reset-usuario-nota" className="text-xs text-muted-foreground">{t("superadmin.seguridad.otraIdNota")}</p>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mfa-reset-motivo">{t("superadmin.seguridad.otraMotivo")}</Label>
            <Textarea id="mfa-reset-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} />
          </div>
          {resetMsg && (
            <p role="alert" className="text-sm text-destructive">
              {resetMsg}
            </p>
          )}
        </form>
      </FormDialog>
    </PageContainer>
  );
}
