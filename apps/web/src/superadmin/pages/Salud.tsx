// Salud operativa — primera pieza del "cerebro" de backoffice del
// superadmin: el dueño hoy no tiene forma de saber si los 17 crons de
// vercel.json corrieron, si una cola de mensajería está atascada/con
// mensajes muertos. Backend
// real: GET /superadmin/salud[/crons|/colas]
// (apps/api/src/routes/superadmin-salud.ts), motor DETERMINISTA en
// apps/api/src/salud/motor.ts (nunca un LLM opinando). Mismo patrón que
// GastoApi.tsx/Facturacion.tsx: sin librerías de gráficas/fecha nuevas.
import { useEffect, useState } from "react";
import { Clock, Inbox, Send } from "lucide-react";
import { Button, Callout, Card, CardContent, CardHeader, CardTitle, DataTable, EstadoCargando, EstadoError, PageContainer, StatCard, StatusBadge, statusTone, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { superadminOperacion } from "@atiende/ui/i18n/superadmin/operacion";
import { MensajesSinEntregar } from "../components/MensajesSinEntregar.tsx";
import { fmtEntero } from "../lib/fichas-client.ts";
import { nombreCanal, nombreTarea, textoAlerta } from "../lib/nombres-plataforma.ts";
import { CRON_ESTADO_TONES, SEVERIDAD_ALERTA_TONES } from "../lib/status-tones.ts";

type SeveridadAlerta = "critica" | "alta" | "media";

interface Alerta {
  readonly severidad: SeveridadAlerta;
  readonly titulo: string;
  readonly detalle: string;
  readonly href: string;
}

type EstadoCron = "ok" | "vencido" | "sin_latido" | "error";

interface CronHeartbeat {
  readonly cronName: string;
  readonly lastStartedAt: string | null;
  readonly lastFinishedAt: string | null;
  readonly lastStatus: "ok" | "error" | null;
  readonly lastError: string | null;
  readonly lastDurationMs: number | null;
  readonly consecutiveFailures: number;
}

interface CronConEstado {
  readonly cronName: string;
  readonly estado: EstadoCron;
  readonly heartbeat: CronHeartbeat | null;
}

interface Cola {
  readonly queueName: string;
  readonly pendingCount: number;
  readonly processingCount: number;
  readonly sentCount: number;
  readonly failedCount: number;
  readonly deadCount: number;
  readonly oldestPendingSeconds: number | null;
  readonly lastSentAt: string | null;
}

interface Resumen {
  readonly alertas: readonly Alerta[];
  readonly resumen: {
    readonly crons: { total: number; ok: number; vencido: number; sinLatido: number; error: number } | null;
    readonly colas: { total: number; muertos: number; pendientes: number } | null;
  };
}

function tiempoRelativo(iso: string | null): string {
  if (!iso) return "nunca";
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 0) return "hace un momento";
  const minutos = Math.floor(ms / 60_000);
  if (minutos < 1) return "hace segundos";
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `hace ${horas} h`;
  const dias = Math.floor(horas / 24);
  return `hace ${dias} d`;
}

function duracion(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

async function fetchJson<T>(apiBaseUrl: string, token: string, path: string): Promise<T> {
  const res = await fetch(`${apiBaseUrl.replace(/\/$/, "")}${path}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? "No se pudo completar la solicitud.");
  }
  return res.json() as Promise<T>;
}

/** Las alertas de tareas y mensajes apuntan a su tabla en esta misma pantalla; la de gasto, a Consumo de IA. */
function destinoAlerta(href: string): string {
  if (href === "/superadmin/salud/crons") return "#salud-tareas";
  if (href === "/superadmin/salud/colas") return "#salud-mensajes";
  if (href === "/superadmin/consumo-ia") return "/superadmin/costos-facturacion?tab=consumo";
  return href;
}

export function SuperAdminSaludPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminOperacion);
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [crons, setCrons] = useState<readonly CronConEstado[] | null>(null);
  const [colas, setColas] = useState<readonly Cola[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function cargar() {
    setError(null);
    try {
      const [r, c, q] = await Promise.all([
        fetchJson<Resumen>(apiBaseUrl, token, "/superadmin/salud"),
        fetchJson<{ crons: CronConEstado[] }>(apiBaseUrl, token, "/superadmin/salud/crons"),
        fetchJson<{ colas: Cola[] }>(apiBaseUrl, token, "/superadmin/salud/colas"),
      ]);
      setResumen(r);
      setCrons(c.crons);
      setColas(q.colas);
    } catch {
      setError("No se pudo cargar la salud operativa.");
    }
  }

  useEffect(() => {
    void cargar();
  }, [apiBaseUrl, token]);

  if (error && !resumen) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!resumen || !crons || !colas) return <EstadoCargando etiqueta="Cargando salud operativa…" />;

  const sinCorrer = crons.length > 0 && crons.every((c) => c.estado === "sin_latido");
  const tareas = resumen.resumen.crons;
  const mensajes = resumen.resumen.colas;
  const sinLectura = t("superadmin.operacion.salud.kpi.sinLectura");

  const colsTareas: readonly DataTableColumna<CronConEstado>[] = [
    { id: "tarea", encabezado: t("superadmin.operacion.salud.col.tarea"), principal: true, celda: (c) => <span className="font-medium text-foreground" title={c.cronName}>{nombreTarea(t, c.cronName)}</span> },
    { id: "estado", encabezado: t("superadmin.operacion.salud.col.estado"), celda: (c) => <StatusBadge tone={statusTone(CRON_ESTADO_TONES, c.estado)}>{t(`superadmin.operacion.salud.estado.${c.estado}`)}</StatusBadge> },
    { id: "ultima", encabezado: t("superadmin.operacion.salud.col.ultima"), celda: (c) => tiempoRelativo(c.heartbeat?.lastFinishedAt ?? null) },
    { id: "duracion", encabezado: t("superadmin.operacion.salud.col.duracion"), alinear: "right", celda: (c) => duracion(c.heartbeat?.lastDurationMs ?? null) },
    { id: "fallos", encabezado: t("superadmin.operacion.salud.col.fallos"), alinear: "right", celda: (c) => <span className={c.heartbeat && c.heartbeat.consecutiveFailures > 0 ? "font-medium text-destructive" : undefined}>{c.heartbeat?.consecutiveFailures ?? "—"}</span> },
    { id: "error", encabezado: t("superadmin.operacion.salud.col.error"), celda: (c) => <span className="line-clamp-2 max-w-[320px] text-xs text-muted-foreground" title={c.heartbeat?.lastError ?? undefined}>{c.heartbeat?.lastError ?? "—"}</span> },
  ];
  const colsMensajes: readonly DataTableColumna<Cola>[] = [
    { id: "canal", encabezado: t("superadmin.operacion.salud.col.canal"), principal: true, celda: (q) => <span className="font-medium text-foreground" title={q.queueName}>{nombreCanal(t, q.queueName)}</span> },
    { id: "espera", encabezado: t("superadmin.operacion.salud.col.espera"), alinear: "right", celda: (q) => fmtEntero(q.pendingCount) },
    { id: "enviando", encabezado: t("superadmin.operacion.salud.col.enviando"), alinear: "right", celda: (q) => fmtEntero(q.processingCount) },
    { id: "enviados", encabezado: t("superadmin.operacion.salud.col.enviados"), alinear: "right", celda: (q) => fmtEntero(q.sentCount) },
    { id: "fallidos", encabezado: t("superadmin.operacion.salud.col.fallidos"), alinear: "right", celda: (q) => fmtEntero(q.failedCount) },
    { id: "muertos", encabezado: t("superadmin.operacion.salud.col.muertos"), alinear: "right", celda: (q) => <span className={q.deadCount > 0 ? "font-medium text-destructive" : undefined}>{fmtEntero(q.deadCount)}</span> },
    { id: "viejo", encabezado: t("superadmin.operacion.salud.col.masViejo"), alinear: "right", celda: (q) => (q.oldestPendingSeconds === null ? "—" : `${Math.max(1, Math.round(q.oldestPendingSeconds / 60))} min`) },
    { id: "ultimo", encabezado: t("superadmin.operacion.salud.col.ultimo"), alinear: "right", celda: (q) => (q.lastSentAt ? tiempoRelativo(q.lastSentAt) : "—") },
  ];

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      {!incrustada && <h1 className="text-2xl font-semibold text-foreground">{t("superadmin.operacion.salud.titulo")}</h1>}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {resumen.alertas.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.operacion.salud.atencion")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="lista">
              {resumen.alertas.map((a, i) => {
                const { titulo, detalle } = textoAlerta(t, a);
                return (
                  <li key={`${a.titulo}-${i}`} className="li">
                    <StatusBadge tone={statusTone(SEVERIDAD_ALERTA_TONES, a.severidad)} className="shrink-0">{t(`superadmin.operacion.alerta.${a.severidad}`)}</StatusBadge>
                    <div className="sp" title={a.titulo}>
                      <p className="li-t">{titulo}</p>
                      <p className="li-s">{detalle}</p>
                    </div>
                    <Button asChild variant="outline" size="sm">
                      <a href={destinoAlerta(a.href)}>{t("superadmin.operacion.salud.ver")}</a>
                    </Button>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      ) : sinCorrer ? (
        <Callout tone="info" titulo={t("superadmin.operacion.salud.sinCorrerTitulo")}>
          {t("superadmin.operacion.salud.sinCorrer")}
        </Callout>
      ) : (
        <Callout tone="success" titulo={t("superadmin.operacion.salud.todoBien")}>
          {t("superadmin.operacion.salud.sinAlertas")}
        </Callout>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard
          icon={Clock}
          label={t("superadmin.operacion.salud.kpi.tareas")}
          value={tareas ? t("superadmin.operacion.salud.kpi.tareasValor", { ok: tareas.ok, total: tareas.total }) : "—"}
          sinDato={tareas ? undefined : sinLectura}
          nota={tareas ? t("superadmin.operacion.salud.kpi.tareasNota", { error: tareas.error, vencido: tareas.vencido, sin: tareas.sinLatido }) : undefined}
        />
        <StatCard icon={Send} label={t("superadmin.operacion.salud.kpi.pendientes")} value={mensajes ? fmtEntero(mensajes.pendientes) : "—"} sinDato={mensajes ? undefined : sinLectura} />
        <StatCard
          icon={Inbox}
          label={t("superadmin.operacion.salud.kpi.muertos")}
          value={mensajes ? fmtEntero(mensajes.muertos) : "—"}
          sinDato={mensajes ? undefined : sinLectura}
          nota={mensajes ? t(mensajes.muertos > 0 ? "superadmin.operacion.salud.kpi.muertosNota" : "superadmin.operacion.salud.kpi.muertosCero") : undefined}
        />
      </div>

      <Card id="salud-tareas" className="scroll-mt-24">
        <CardHeader>
          <CardTitle>{t("superadmin.operacion.salud.tareas")}</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable etiqueta={t("superadmin.operacion.salud.tareas")} columnas={colsTareas} filas={crons} obtenerId={(c) => c.cronName} paginacion={false} vacio={{ mensaje: t("superadmin.operacion.salud.tareasVacio") }} />
        </CardContent>
      </Card>

      <Card id="salud-mensajes" className="scroll-mt-24">
        <CardHeader>
          <CardTitle>{t("superadmin.operacion.salud.mensajes")}</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable etiqueta={t("superadmin.operacion.salud.mensajes")} columnas={colsMensajes} filas={colas} obtenerId={(q) => q.queueName} paginacion={false} vacio={{ mensaje: t("superadmin.operacion.salud.mensajesVacio") }} />
          <p className="mt-3 text-xs text-muted-foreground">{t("superadmin.operacion.salud.meta")}</p>
        </CardContent>
      </Card>

      {mensajes !== null && mensajes.muertos > 0 && <MensajesSinEntregar apiBaseUrl={apiBaseUrl} token={token} onReintentado={() => void cargar()} />}
    </PageContainer>
  );
}
