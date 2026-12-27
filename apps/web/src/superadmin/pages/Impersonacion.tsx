// Impersonación de superadmin con bitácora -- Bloque C, conecta
// packages/core-authz/src/impersonation/* (construido pero sin ninguna ruta
// desde el 11-sep) a una sesión real verificada en Postgres. Backend real:
// apps/api/src/routes/superadmin-impersonacion.ts. Mismo patrón de
// sesión/manejo de errores/modal que BreakGlass.tsx (el mismo modelo de
// seguridad que esta pantalla copia).
import { useEffect, useState, type FormEvent } from "react";
import { LogIn, LogOut } from "lucide-react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EstadoCargando, EstadoError, FormDialog, Input, Label, NativeSelect, PageContainer, Plegado, StatusBadge, Textarea, localeActivo, traductorActivo, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { comun } from "@atiende/ui/i18n/comun";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";
import { superadminEntradas } from "@atiende/ui/i18n/superadmin/entradas";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { anunciarEntradaCuenta } from "../lib/entrada-cuenta.ts";
import { fetchConStepUp } from "../lib/stepup.ts";

export interface ImpersonacionSesion {
  readonly id: string;
  readonly organizationId: string;
  readonly reason: string;
  readonly actorEmail: string | null;
  readonly startedAtMs: number;
  readonly expiresAtMs: number;
  readonly activa: boolean;
  readonly remainingMs: number;
}

interface BitacoraEntry {
  readonly id: string;
  readonly sessionId: string;
  readonly eventType: "start" | "end";
  readonly organizationId: string;
  readonly actorEmail: string | null;
  readonly reason: string | null;
  readonly occurredAtMs: number;
  readonly seq: number;
  readonly hash: string;
}

function fechaHoraEsMx(ms: number): string {
  return new Date(ms).toLocaleString(localeActivo(), { dateStyle: "medium", timeStyle: "short" });
}

const minutosRestantes = (remainingMs: number): number => Math.max(0, Math.floor(remainingMs / 60_000));

// Fuera de React (error de red): sigue al idioma activo.
const tr = traductorActivo(superadminComun);

export async function fetchImpersonacionJson<T>(apiBaseUrl: string, token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetchConStepUp(apiBaseUrl, token, `${apiBaseUrl.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? tr("superadmin.comun.error.solicitud"));
  }
  return res.json() as Promise<T>;
}

export interface ImpersonacionPageProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  /** Cuentas ya cargadas por la pagina contenedora: dan nombre a cada fila y la lista para elegir. Sin ellas se pide el identificador. */
  readonly cuentas?: readonly { readonly id: string; readonly nombre: string }[];
  /** Dentro de Cuentas: sin h1 propio (el titulo lo pone la pagina contenedora). */
  readonly incrustada?: boolean;
}

export function SuperAdminImpersonacionPage({ apiBaseUrl, token, cuentas = [], incrustada = false }: ImpersonacionPageProps) {
  const t = useT(comun, superadminComun, superadminEntradas);
  const [sesiones, setSesiones] = useState<readonly ImpersonacionSesion[] | null>(null);
  const [bitacora, setBitacora] = useState<readonly BitacoraEntry[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  const [abriendo, setAbriendo] = useState(false);
  const [orgId, setOrgId] = useState("");
  const [motivo, setMotivo] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const [terminando, setTerminando] = useState<string | null>(null);

  async function cargar() {
    setError(null);
    setCargando(true);
    try {
      const [s, b] = await Promise.all([
        fetchImpersonacionJson<{ available: boolean; sessions: ImpersonacionSesion[] }>(apiBaseUrl, token, "/superadmin/impersonacion/sesiones"),
        fetchImpersonacionJson<{ available: boolean; entries: BitacoraEntry[] }>(apiBaseUrl, token, "/superadmin/impersonacion/bitacora"),
      ]);
      setAvailable(s.available && b.available);
      setSesiones(s.sessions);
      setBitacora(b.entries);
    } catch {
      setError(t("superadmin.entradas.error.cargar"));
    } finally {
      setCargando(false);
    }
  }

  useEffect(() => {
    void cargar();
  }, [apiBaseUrl, token]);

  function abrirModal() {
    setOrgId("");
    setMotivo("");
    setFormError(null);
    setAbriendo(true);
  }

  async function iniciarImpersonacion(e: FormEvent) {
    e.preventDefault();
    if (!orgId.trim()) {
      setFormError(t("superadmin.entradas.error.cuenta"));
      return;
    }
    if (motivo.trim().length < 20) {
      setFormError(t("superadmin.entradas.error.motivo"));
      return;
    }
    setFormError(null);
    setGuardando(true);
    try {
      await fetchImpersonacionJson(apiBaseUrl, token, "/superadmin/impersonacion/sesiones", {
        method: "POST",
        body: JSON.stringify({ organizationId: orgId.trim(), reason: motivo }),
      });
      setAbriendo(false);
      anunciarEntradaCuenta();
      await cargar();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t("superadmin.entradas.error.entrar"));
    } finally {
      setGuardando(false);
    }
  }

  async function terminarSesion(sesion: ImpersonacionSesion) {
    setTerminando(sesion.id);
    try {
      await fetchImpersonacionJson(apiBaseUrl, token, `/superadmin/impersonacion/sesiones/${sesion.id}/terminar`, { method: "POST" });
      anunciarEntradaCuenta();
      await cargar();
    } catch {
      setError(t("superadmin.entradas.error.terminar"));
    } finally {
      setTerminando(null);
    }
  }

  if (error && !sesiones) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!sesiones || !bitacora) return <EstadoCargando etiqueta={t("superadmin.entradas.cargando")} />;

  const activas = sesiones.filter((s) => s.activa);

  const nombreCuenta = (id: string) => cuentas.find((c) => c.id === id)?.nombre ?? id;
  const terminar = (s: ImpersonacionSesion) => (
    <Button variant="outline" size="sm" className="shrink-0 gap-1.5" onClick={() => void terminarSesion(s)} disabled={terminando === s.id}>
      <LogOut className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
      {terminando === s.id ? t("superadmin.entradas.terminando") : t("superadmin.entradas.terminar")}
    </Button>
  );
  const cerradas = sesiones.filter((s) => !s.activa);
  const columnasSesion: readonly DataTableColumna<ImpersonacionSesion>[] = [
    { id: "cuenta", encabezado: t("superadmin.comun.col.organizacion"), principal: true, valorOrden: (s) => nombreCuenta(s.organizationId), celda: (s) => <span className="font-medium text-foreground">{nombreCuenta(s.organizationId)}</span> },
    { id: "quien", encabezado: t("superadmin.entradas.col.quien"), valorOrden: (s) => s.actorEmail, celda: (s) => <span className="break-all text-muted-foreground">{s.actorEmail ?? "—"}</span> },
    { id: "motivo", encabezado: t("superadmin.comun.col.motivo"), celda: (s) => <span className="text-muted-foreground">{s.reason}</span> },
    { id: "inicio", encabezado: t("superadmin.entradas.col.inicio"), valorOrden: (s) => s.startedAtMs, celda: (s) => <span className="whitespace-nowrap text-muted-foreground">{fechaHoraEsMx(s.startedAtMs)}</span> },
    {
      id: "estado",
      encabezado: t("superadmin.comun.col.estado"),
      celda: () => <StatusBadge tone="neutral">{t("superadmin.entradas.cerrada")}</StatusBadge>,
    },
  ];
  const columnasBitacora: readonly DataTableColumna<BitacoraEntry>[] = [
    { id: "cuenta", encabezado: t("superadmin.comun.col.organizacion"), principal: true, celda: (e) => <span className="font-medium text-foreground">{nombreCuenta(e.organizationId)}</span> },
    { id: "movimiento", encabezado: t("superadmin.entradas.col.movimiento"), celda: (e) => <StatusBadge tone="neutral">{t(e.eventType === "start" ? "superadmin.entradas.evento.inicio" : "superadmin.entradas.evento.fin")}</StatusBadge> },
    { id: "quien", encabezado: t("superadmin.entradas.col.quien"), celda: (e) => <span className="break-all text-muted-foreground">{e.actorEmail ?? "—"}</span> },
    { id: "motivo", encabezado: t("superadmin.comun.col.motivo"), celda: (e) => <span className="text-muted-foreground">{e.reason ?? "—"}</span> },
    { id: "cuando", encabezado: t("superadmin.entradas.col.cuando"), valorOrden: (e) => e.occurredAtMs, celda: (e) => <span className="whitespace-nowrap text-muted-foreground">{fechaHoraEsMx(e.occurredAtMs)}</span> },
    { id: "seq", encabezado: "#", alinear: "right", valorOrden: (e) => e.seq, celda: (e) => <span className="text-muted-foreground">{e.seq}</span> },
  ];

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <div className="flex flex-col items-start justify-between gap-3 md:flex-row md:items-center">
        <div className="min-w-0">
          {!incrustada && <h1 className="text-2xl font-semibold text-foreground">{t("superadmin.entradas.titulo")}</h1>}
          <p className="text-ui text-muted-foreground">{t("superadmin.entradas.descripcion")}</p>
        </div>
        <Button className="shrink-0 gap-1.5" onClick={abrirModal}>
          <LogIn className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          {t("superadmin.entradas.entrar")}
        </Button>
      </div>

      {!available && (
        <p role="alert" className="text-sm text-muted-foreground">
          {t("superadmin.entradas.noDisponible")}
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {/* Una entrada abierta es lo que pide una mano: va primero, con cuánto le queda y cómo cerrarla. */}
      {activas.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.entradas.abierta")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="lista" aria-label={t("superadmin.entradas.abierta")}>
              {activas.map((s) => (
                <li key={s.id} className="li flex-wrap">
                  <div className="sp basis-56">
                    <p className="li-t flex flex-wrap items-center gap-x-2 gap-y-1">
                      {nombreCuenta(s.organizationId)}
                      <StatusBadge tone="warning">{t("superadmin.entradas.restantes", { min: minutosRestantes(s.remainingMs) })}</StatusBadge>
                    </p>
                    <p className="li-s break-words">{[s.actorEmail, s.reason].filter(Boolean).join(" · ")}</p>
                  </div>
                  {terminar(s)}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("superadmin.entradas.sesiones")}</CardTitle>
          <CardDescription>{t("superadmin.entradas.cuenta", { activas: activas.length, total: sesiones.length, eventos: bitacora.length })}</CardDescription>
        </CardHeader>
        <CardContent>
          <TablaConsola
            telefono={(s) => ({ titulo: nombreCuenta(s.organizationId), sub: `${fechaHoraEsMx(s.startedAtMs)} · ${s.actorEmail ?? "—"} · ${s.reason}` })}
            etiqueta={t("superadmin.entradas.sesiones")}
            columnas={columnasSesion}
            filas={cerradas}
            obtenerId={(s) => s.id}
            paginacion={cerradas.length > 10 ? { tamano: 10 } : false}
            vacio={{ mensaje: t(activas.length > 0 ? "superadmin.entradas.sesiones.sinCerradas" : "superadmin.entradas.sesiones.vacio") }}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="py-1.5">
          <Plegado titulo={t("superadmin.entradas.registro")} cuenta={bitacora.length}>
            <TablaConsola
              telefono={(e) => ({ titulo: nombreCuenta(e.organizationId), marca: <StatusBadge tone="neutral">{t(e.eventType === "start" ? "superadmin.entradas.evento.inicio" : "superadmin.entradas.evento.fin")}</StatusBadge>, sub: [fechaHoraEsMx(e.occurredAtMs), e.actorEmail, e.reason].filter(Boolean).join(" · "), fin: `#${e.seq}` })}
              etiqueta={t("superadmin.entradas.registro")}
              columnas={columnasBitacora}
              filas={bitacora}
              obtenerId={(e) => e.id}
              paginacion={bitacora.length > 10 ? { tamano: 10 } : false}
              vacio={{ mensaje: t("superadmin.entradas.registro.vacio") }}
            />
          </Plegado>
        </CardContent>
      </Card>

      <FormDialog
        open={abriendo}
        onOpenChange={(open) => setAbriendo(open)}
        titulo={t("superadmin.entradas.entrar")}
        subtitulo={t("superadmin.entradas.form.subtitulo")}
        anchoClase="max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setAbriendo(false)} disabled={guardando}>
              {t("comun.cancelar")}
            </Button>
            <Button type="submit" form="form-iniciar-impersonacion" disabled={guardando}>
              {guardando ? t("superadmin.entradas.entrando") : t("superadmin.comun.entrar")}
            </Button>
          </>
        }
      >
        <form id="form-iniciar-impersonacion" onSubmit={iniciarImpersonacion} className="flex flex-col gap-3" noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="impersonacion-org-id">{cuentas.length > 0 ? t("superadmin.comun.col.organizacion") : t("superadmin.entradas.form.id")}</Label>
            {cuentas.length > 0 ? (
              <NativeSelect id="impersonacion-org-id" value={orgId} onChange={(e) => setOrgId(e.target.value)} required>
                <option value="">{t("superadmin.entradas.form.elige")}</option>
                {cuentas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <Input id="impersonacion-org-id" value={orgId} onChange={(e) => setOrgId(e.target.value)} required />
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="impersonacion-motivo">{t("superadmin.comun.motivoEtiqueta", { n: 20 })}</Label>
            <Textarea id="impersonacion-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={4} placeholder={t("superadmin.entradas.form.placeholder")} required />
          </div>
          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}
        </form>
      </FormDialog>

      {cargando && <p className="text-xs text-muted-foreground">{t("superadmin.entradas.actualizando")}</p>}
    </PageContainer>
  );
}
