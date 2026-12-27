// Bitácora de denegaciones de acceso a /superadmin/* -- sink persistente,
// pendiente declarado del PR #162 (ver packages/db/migrations/
// 0021_superadmin_authz_audit_log.sql). Solo lectura (a diferencia de
// BreakGlass.tsx/Impersonacion.tsx, esta pantalla no abre/cierra nada -- el
// intento denegado ya ocurrió, aquí solo se audita). Backend real:
// GET /superadmin/authz-auditoria en apps/api/src/routes/superadmin.ts.
import { useEffect, useState } from "react";
import { Button, Callout, Card, CardContent, CardDescription, CardHeader, CardTitle, EstadoCargando, EstadoError, EstadoVacio, ListaPorDia, PageContainer, useT } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import { superadminSeguridad } from "@atiende/ui/i18n/superadmin/seguridad";
import { useNombresCuentas } from "../lib/entrada-cuenta.ts";
import { agruparSeguidos, diaDeMs, horaDe, tituloDia } from "../lib/dia-bitacora.ts";
import { idCorto, nombrePersona } from "../lib/nombres-plataforma.ts";

export interface AuthzAuditLogEntry {
  readonly id: string;
  readonly actorUserId: string | null;
  readonly actorIp: string | null;
  readonly organizationId: string | null;
  readonly action: string;
  readonly route: string;
  readonly method: string;
  readonly decision: "allowed" | "denied";
  readonly reason: string | null;
  readonly metadata: Record<string, unknown>;
  readonly occurredAtMs: number;
}

const PAGE_SIZE = 50;

const PREFIJO_MOTIVO = "superadmin.seguridad.deneg.motivo.";
/** El motivo en claro; uno sin texto propio se muestra tal cual. */
function textoMotivo(t: Traductor, motivo: string | null): string {
  if (motivo === null) return "—";
  const clave = `${PREFIJO_MOTIVO}${motivo}`;
  return Object.hasOwn(superadminSeguridad, clave) ? t(clave as Extract<keyof typeof superadminSeguridad, `${typeof PREFIJO_MOTIVO}${string}`>) : motivo;
}

async function fetchJson<T>(apiBaseUrl: string, token: string, path: string): Promise<T> {
  const res = await fetch(`${apiBaseUrl.replace(/\/$/, "")}${path}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? "No se pudo completar la solicitud.");
  }
  return res.json() as Promise<T>;
}

export function SuperAdminAuthzAuditoriaPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminSeguridad);
  const [entradas, setEntradas] = useState<readonly AuthzAuditLogEntry[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cargandoMas, setCargandoMas] = useState(false);
  const nombres = useNombresCuentas(apiBaseUrl, token, entradas?.some((e) => e.organizationId !== null) ?? false);

  async function cargarPagina(offset: number, acumular: boolean) {
    if (acumular) setCargandoMas(true);
    setError(null);
    try {
      const r = await fetchJson<{ available: boolean; entries: AuthzAuditLogEntry[]; hasMore: boolean }>(
        apiBaseUrl,
        token,
        `/superadmin/authz-auditoria?limit=${PAGE_SIZE}&offset=${offset}`,
      );
      setAvailable(r.available);
      setHasMore(r.hasMore);
      setEntradas((prev) => (acumular ? [...(prev ?? []), ...r.entries] : r.entries));
    } catch {
      // Mensaje genérico fijo (nunca el `err.message` crudo) -- mismo criterio
      // que Impersonacion.tsx/BreakGlass.tsx: si es la carga INICIAL, `entradas`
      // se queda en `null` para que el `EstadoError` de pantalla completa (con
      // botón "reintentar") sea lo que se muestre, en vez de mezclar un error
      // de red con una tabla ya renderizada.
      setError(acumular ? "No se pudo cargar la siguiente página de la bitácora de denegaciones." : "No se pudo cargar la bitácora de denegaciones.");
    } finally {
      if (acumular) setCargandoMas(false);
    }
  }

  // Primera carga -- mismo patrón que Impersonacion.tsx/BreakGlass.tsx
  // (useEffect con [apiBaseUrl, token], nunca la función `cargarPagina` en
  // las dependencias).
  useEffect(() => {
    void cargarPagina(0, false);
  }, [apiBaseUrl, token]);

  async function cargarMas() {
    if (!entradas) return;
    await cargarPagina(entradas.length, true);
  }

  if (error && !entradas) return <EstadoError mensaje={error} onReintentar={() => void cargarPagina(0, false)} />;
  if (!entradas) return <EstadoCargando etiqueta="Cargando bitácora de denegaciones…" />;

  // Los intentos SEGUIDOS del mismo dia, la misma direccion y el mismo motivo son un solo renglon con su cuenta y su detalle.
  const grupos = agruparSeguidos(entradas, (e) => `${diaDeMs(e.occurredAtMs)}|${e.actorIp ?? "—"}|${e.reason ?? "—"}`);
  const cuentaDe = (e: AuthzAuditLogEntry) => (e.organizationId ? (nombres.get(e.organizationId) ?? idCorto(e.organizationId)) : null);
  const detalle = (e: AuthzAuditLogEntry) => (
    <span className="min-w-0 break-words text-xs text-muted-foreground">
      <span title={e.actorUserId ?? undefined}>{nombrePersona(t, e.actorUserId, token)}</span>
      {" · "}
      <span className="break-all" title={`${e.method} ${e.route}`}>{e.route}</span>
      {cuentaDe(e) ? <span title={e.organizationId ?? undefined}>{` · ${cuentaDe(e)}`}</span> : null}
    </span>
  );
  const fila = (g: readonly AuthzAuditLogEntry[]) => {
    const e = g[0]!;
    return (
      <div className="flex items-start justify-between gap-3 text-ui">
        <div className="min-w-0">
          <p className="font-semibold text-foreground">
            {textoMotivo(t, e.reason)}
            <span className="font-normal text-muted-foreground">{` · ${e.actorIp ?? "—"}`}</span>
          </p>
          {g.length === 1 ? (
            detalle(e)
          ) : (
            <details className="text-xs text-muted-foreground">
              <summary className="w-fit cursor-pointer py-1 font-medium text-foreground">{t("superadmin.seguridad.deneg.intentos", { n: g.length })}</summary>
              <ul className="mt-1 grid gap-1.5">
                {g.map((x) => (
                  <li key={x.id} className="flex flex-wrap gap-x-2">
                    <span className="tabular-nums">{horaDe(x.occurredAtMs)}</span>
                    {detalle(x)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <span className="shrink-0 tabular-nums text-muted-foreground">{horaDe(e.occurredAtMs)}</span>
      </div>
    );
  };

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      {!incrustada && <h1 className="text-2xl font-semibold text-foreground">{t("superadmin.seguridad.deneg.titulo")}</h1>}

      {!available && <Callout tone="warning">{t("superadmin.seguridad.deneg.noDisponible")}</Callout>}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("superadmin.seguridad.deneg.titulo")}</CardTitle>
          <CardDescription>{t("superadmin.seguridad.deneg.descripcion")}</CardDescription>
        </CardHeader>
        <CardContent>
          {entradas.length === 0 ? (
            <EstadoVacio imagen="seguridad" titulo={t("superadmin.seguridad.deneg.vacioTitulo")} mensaje={t("superadmin.seguridad.deneg.vacio")} />
          ) : (
            <ListaPorDia aria={t("superadmin.seguridad.deneg.titulo")} filas={grupos} idDe={(g) => g[0]!.id} diaDe={(g) => diaDeMs(g[0]!.occurredAtMs)} tituloDia={tituloDia} fila={fila} />
          )}
          {hasMore && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">{t("superadmin.seguridad.deneg.mostrando", { n: entradas.length })}</p>
              <Button variant="outline" size="sm" onClick={() => void cargarMas()} disabled={cargandoMas}>
                {t(cargandoMas ? "superadmin.seguridad.deneg.cargando" : "superadmin.seguridad.deneg.cargarMas")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </PageContainer>
  );
}
