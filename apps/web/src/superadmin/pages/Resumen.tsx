// Resumen diario automático -- segunda pieza del "cerebro" de backoffice del
// superadmin, después de Salud operativa (ver Salud.tsx, mismo patrón: sin
// librerías de gráficas/fecha nuevas). Backend real: GET/POST
// /superadmin/resumen[...] (apps/api/src/routes/superadmin-resumen.ts),
// agregador determinista en apps/api/src/resumen-diario/motor.ts (los
// NÚMEROS y ALERTAS son siempre deterministas -- un LLM, si se usó, solo
// redactó la narrativa a partir de esos números ya calculados).
import { useEffect, useState } from "react";
import { Mail, RefreshCw, Sparkles } from "lucide-react";
import { Button, Card, CardContent, CardHeader, CardTitle, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, Rejilla, StatusBadge, formatMoney, localeActivo, statusTone, traductorActivo, useT } from "@atiende/ui";
import type { Clave, DataTableColumna } from "@atiende/ui";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";
import { superadminResumen } from "@atiende/ui/i18n/superadmin/resumen";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { SEVERIDAD_ALERTA_TONES } from "../lib/status-tones.ts";

// Helpers fuera de React: traducen al idioma activo (la pagina, que usa `useT`, se repinta al cambiarlo).
const tr = traductorActivo(superadminComun, superadminResumen);

type GeneradoPor = "llm" | "determinista";
type SeveridadAlerta = "critica" | "alta" | "media";

interface Alerta {
  readonly severidad: SeveridadAlerta;
  readonly titulo: string;
  readonly detalle: string;
  readonly href: string;
}

interface DiarioAgregados {
  readonly fecha: string;
  readonly zonaHoraria: string;
  readonly salud: { readonly alertas: readonly Alerta[]; readonly crons: { total: number; ok: number } | null; readonly colas: { muertos: number; pendientes: number } | null };
  readonly gastoLlm: { readonly costoHoyMicroUsd: number | null; readonly pctTopePlataforma: number | null };
  readonly facturacion: { readonly altas: number; readonly bajas: number; readonly morososNuevos: number; readonly activasTotal: number } | null;
  readonly prospectos: { readonly altas: number; readonly cambiosEstado: number; readonly sinMovimiento: number; readonly umbralSinMovimientoDias: number } | null;
  readonly organizacionesStaff: { readonly organizacionesNuevas: number; readonly nombresOrganizacionesNuevas: readonly string[]; readonly staffNuevos: number } | null;
  readonly mensajeria: readonly { readonly queueName: string; readonly enviados: number | null; readonly fallidosHoy: number; readonly muertosHoy: number }[] | null;
  readonly breakGlassAbiertos: number | null;
  readonly deltas: Record<string, number | null> | null;
}

interface Resumen {
  readonly fecha: string;
  readonly agregados: DiarioAgregados;
  readonly narrativa: string;
  readonly generadoPor: GeneradoPor;
  readonly costoLlmMicroUsd: number | null;
  readonly modeloLlm: string | null;
  readonly proveedorLlm: string | null;
  readonly creadoEn: string;
  readonly actualizadoEn: string;
  readonly correoEnviadoEn: string | null;
}

async function fetchJson<T>(apiBaseUrl: string, token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${apiBaseUrl.replace(/\/$/, "")}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init?.headers ?? {}) } });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? tr("superadmin.comun.error.solicitud"));
  }
  return res.json() as Promise<T>;
}

const FECHA_HORA = { dateStyle: "medium", timeStyle: "short" } as const;

function moneda(microUsd: number | null): string {
  if (microUsd === null) return tr("superadmin.comun.noDisponible");
  return `US$${formatMoney(microUsd / 1_000_000, 2)}`;
}

function porcentaje(p: number | null): string {
  return p === null ? tr("superadmin.comun.noDisponible") : `${p.toFixed(1)} %`;
}

function fechaLegible(iso: string): string {
  return new Date(`${iso}T12:00:00.000Z`).toLocaleDateString(localeActivo(), { day: "numeric", month: "long", year: "numeric", timeZone: "America/Mexico_City" });
}

function delta(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  if (n === 0) return tr("superadmin.resumen.delta.sinCambio");
  return tr("superadmin.resumen.delta.vsAyer", { n: n > 0 ? `+${n}` : String(n) });
}

/** Severidad de una alerta (enum del servidor): etiqueta traducida; una desconocida se pinta tal cual. */
const SEVERIDADES: readonly SeveridadAlerta[] = ["critica", "alta", "media"];
function etiquetaSeveridad(s: string): string {
  return (SEVERIDADES as readonly string[]).includes(s) ? tr(`superadmin.resumen.severidad.${s}` as Clave) : s;
}

/** Cómo amaneció, con palabra: en gris si no hay alertas; ámbar o rojo según la más grave. */
function EstadoDelDia({ alertas }: { readonly alertas: readonly Alerta[] }) {
  const t = useT(superadminResumen);
  if (alertas.length === 0) return <StatusBadge tone="neutral">{t("superadmin.resumen.sinAlertas")}</StatusBadge>;
  return <StatusBadge tone={alertas.some((a) => a.severidad === "critica") ? "danger" : "warning"}>{t("superadmin.resumen.nAlertas", { count: alertas.length, n: alertas.length })}</StatusBadge>;
}

function BadgeGeneradoPor({ generadoPor }: { readonly generadoPor: GeneradoPor }) {
  const t = useT(superadminResumen);
  return generadoPor === "llm" ? (
    <StatusBadge tone="neutral" dot={false} className="gap-1">
      <Sparkles className="size-3" strokeWidth={2} aria-hidden="true" /> {t("superadmin.resumen.generadoLlm")}
    </StatusBadge>
  ) : (
    <StatusBadge tone="neutral" dot={false}>{t("superadmin.resumen.plantilla")}</StatusBadge>
  );
}

/** Una cifra del margen: lo que se midió, contra ayer y su detalle. Sin medición dice «No disponible», nunca 0. */
function CifraMargen({ etiqueta, valor, contraAyer, detalle }: { readonly etiqueta: string; readonly valor: string | null; readonly contraAyer?: string; readonly detalle?: string }) {
  const t = useT(superadminComun);
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-border py-2.5 first:border-0 first:pt-0 last:pb-0">
      <dt className="min-w-0 text-ui text-muted-foreground">
        {etiqueta}
        {valor !== null && detalle ? <span className="block text-xs">{detalle}</span> : null}
      </dt>
      <dd className="shrink-0 text-right">
        {valor === null ? <span className="text-ui text-muted-foreground">{t("superadmin.comun.noDisponible")}</span> : <span className="text-base font-semibold tabular-nums text-foreground">{valor}</span>}
        {valor !== null && contraAyer ? <span className="block text-xs text-muted-foreground">{contraAyer}</span> : null}
      </dd>
    </div>
  );
}

function TarjetaResumen({ resumen }: { readonly resumen: Resumen }) {
  const t = useT(superadminComun, superadminResumen);
  const a = resumen.agregados;
  const d = a.deltas;
  const altas = a.organizacionesStaff;
  return (
    <Rejilla cols="g21">
      <Card>
        <CardContent className="grid gap-5 pt-[18px]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="sec-t">{fechaLegible(resumen.fecha)}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("superadmin.resumen.actualizado", { fecha: new Date(resumen.actualizadoEn).toLocaleString(localeActivo(), FECHA_HORA) })}</p>
            </div>
            <EstadoDelDia alertas={a.salud.alertas} />
          </div>

          <p className="max-w-[72ch] whitespace-pre-line text-base leading-relaxed text-foreground">{resumen.narrativa}</p>

          {a.salud.alertas.length > 0 && (
            <section>
              <h3 className="text-xs font-medium text-muted-foreground">{t("superadmin.resumen.alertasOperativa")}</h3>
              <ul className="lista">
                {a.salud.alertas.map((al, i) => (
                  <li key={`${al.titulo}-${i}`} className="li items-start">
                    <StatusBadge tone={statusTone(SEVERIDAD_ALERTA_TONES, al.severidad)} className="shrink-0">{etiquetaSeveridad(al.severidad)}</StatusBadge>
                    <div className="sp">
                      <p className="li-t">{al.titulo}</p>
                      <p className="li-s">{al.detalle}</p>
                    </div>
                    <Button asChild variant="outline" size="sm" className="shrink-0">
                      <a href={al.href} aria-label={`${t("superadmin.resumen.ver")}: ${al.titulo}`}>
                        {t("superadmin.resumen.ver")}
                      </a>
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <BadgeGeneradoPor generadoPor={resumen.generadoPor} />
            <StatusBadge tone="neutral" dot={false} className="gap-1">
              <Mail className="size-3" strokeWidth={1.75} aria-hidden="true" /> {t(resumen.correoEnviadoEn ? "superadmin.resumen.correoEnviado" : "superadmin.resumen.sinCorreo")}
            </StatusBadge>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("superadmin.resumen.cifras")}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl>
            <CifraMargen etiqueta={t("superadmin.resumen.kpi.alertas")} valor={String(a.salud.alertas.length)} contraAyer={delta(d?.alertasSalud)} />
            <CifraMargen
              etiqueta={t("superadmin.resumen.kpi.gastoLlm")}
              valor={a.gastoLlm.costoHoyMicroUsd === null ? null : moneda(a.gastoLlm.costoHoyMicroUsd)}
              detalle={a.gastoLlm.pctTopePlataforma === null ? undefined : t("superadmin.resumen.kpi.delTope", { pct: porcentaje(a.gastoLlm.pctTopePlataforma) })}
            />
            <CifraMargen
              etiqueta={t("superadmin.resumen.kpi.altasFacturacion")}
              valor={a.facturacion === null ? null : String(a.facturacion.altas)}
              contraAyer={delta(d?.facturacionAltas)}
              detalle={a.facturacion === null ? undefined : t("superadmin.resumen.kpi.morosos", { n: String(a.facturacion.morososNuevos) })}
            />
            <CifraMargen
              etiqueta={t("superadmin.resumen.kpi.prospectos")}
              valor={a.prospectos === null ? null : String(a.prospectos.altas)}
              contraAyer={delta(d?.prospectosAltas)}
              detalle={a.prospectos === null ? undefined : t("superadmin.resumen.kpi.sinMovimiento", { n: String(a.prospectos.sinMovimiento), dias: String(a.prospectos.umbralSinMovimientoDias) })}
            />
            <CifraMargen
              etiqueta={t("superadmin.resumen.kpi.organizaciones")}
              valor={altas === null ? null : String(altas.organizacionesNuevas)}
              contraAyer={delta(d?.organizacionesNuevas)}
              detalle={altas === null ? undefined : [t("superadmin.resumen.kpi.staffNuevos", { n: String(altas.staffNuevos) }), altas.nombresOrganizacionesNuevas.join(", ")].filter(Boolean).join(" · ")}
            />
            <CifraMargen etiqueta={t("superadmin.resumen.kpi.breakGlass")} valor={a.breakGlassAbiertos === null ? null : String(a.breakGlassAbiertos)} />
          </dl>
        </CardContent>
      </Card>
    </Rejilla>
  );
}

// Contrato API<->web (hallazgo de auditoría del 19-sep, rubro A): la base
// Supabase real todavía NO tiene aplicada la migración del resumen diario --
// `GET /superadmin/resumen`/`GET /superadmin/resumen/:fecha`
// (`apps/api/src/routes/superadmin-resumen.ts`) responden 200 con
// `disponible: false` en ese caso, NUNCA una lista vacía real (que esta
// página ya distinguía como "aún no hay resúmenes") ni un error. `disponible`
// puede faltar en la respuesta (contrato previo a este fix, o un backend
// viejo) -- `?? true` trata su ausencia como "sí disponible", nunca como "no
// disponible" por accidente.
export function SuperAdminResumenPage({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const t = useT(superadminComun, superadminResumen);
  const [resumenes, setResumenes] = useState<readonly Resumen[] | null>(null);
  const [disponible, setDisponible] = useState(true);
  const [seleccionado, setSeleccionado] = useState<Resumen | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [generando, setGenerando] = useState(false);

  async function cargar() {
    setError(null);
    setCargando(true);
    try {
      const r = await fetchJson<{ disponible?: boolean; resumenes: Resumen[] }>(apiBaseUrl, token, "/superadmin/resumen?limit=30");
      setDisponible(r.disponible ?? true);
      setResumenes(r.resumenes);
      setSeleccionado((actual) => actual ?? r.resumenes[0] ?? null);
    } catch {
      setError(t("superadmin.resumen.error.historial"));
    } finally {
      setCargando(false);
    }
  }

  useEffect(() => {
    void cargar();
  }, [apiBaseUrl, token]);

  async function generarAhora() {
    setError(null);
    setGenerando(true);
    try {
      await fetchJson(apiBaseUrl, token, "/superadmin/resumen/generar", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      setSeleccionado(null);
      await cargar();
    } catch {
      setError(t("superadmin.resumen.error.generar"));
    } finally {
      setGenerando(false);
    }
  }

  if (error && !resumenes) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!resumenes) return <EstadoCargando etiqueta={t("superadmin.resumen.cargando")} />;

  const columnas: readonly DataTableColumna<Resumen>[] = [
    { id: "fecha", encabezado: t("superadmin.resumen.col.fecha"), principal: true, valorOrden: (r) => r.fecha, celda: (r) => <span className={seleccionado?.fecha === r.fecha ? "font-semibold text-primary" : "font-medium text-foreground"}>{fechaLegible(r.fecha)}</span> },
    { id: "alertas", encabezado: t("superadmin.resumen.col.alertas"), alinear: "right", valorOrden: (r) => r.agregados.salud.alertas.length, celda: (r) => <span className={r.agregados.salud.alertas.length > 0 ? "font-medium text-destructive" : "text-muted-foreground"}>{r.agregados.salud.alertas.length}</span> },
    { id: "texto", encabezado: t("superadmin.resumen.col.generadoPor"), celda: (r) => <BadgeGeneradoPor generadoPor={r.generadoPor} /> },
    { id: "correo", encabezado: t("superadmin.resumen.col.correo"), celda: (r) => <span className="text-muted-foreground">{r.correoEnviadoEn ? t("superadmin.resumen.enviado") : t("superadmin.resumen.noEnviado")}</span> },
    { id: "actualizado", encabezado: t("superadmin.resumen.col.actualizado"), valorOrden: (r) => r.actualizadoEn, celda: (r) => <span className="text-muted-foreground">{new Date(r.actualizadoEn).toLocaleString(localeActivo(), FECHA_HORA)}</span> },
  ];

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <PageHeader
        titulo={t("superadmin.resumen.titulo")}
        descripcion={t("superadmin.resumen.subtitulo")}
        atras={{ to: "/superadmin", etiqueta: t("superadmin.resumen.volver") }}
        acciones={
          <Button
            type="button"
            onClick={() => void generarAhora()}
            disabled={generando || !disponible}
            title={!disponible ? t("superadmin.resumen.noDisponible") : undefined}
            className="gap-2"
          >
            <RefreshCw className={`size-4 ${generando ? "motion-safe:animate-spin" : ""}`} strokeWidth={1.75} aria-hidden="true" />
            {generando ? t("superadmin.resumen.generando") : t("superadmin.resumen.generar")}
          </Button>
        }
      />

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {!disponible ? (
        <EstadoVacio imagen="grafica" mensaje={t("superadmin.resumen.noDisponible")} />
      ) : resumenes.length === 0 ? (
        <EstadoVacio imagen="grafica" titulo={t("superadmin.resumen.vacioTitulo")} mensaje={t("superadmin.resumen.vacio")} />
      ) : (
        <>
          {seleccionado && <TarjetaResumen resumen={seleccionado} />}

          <Card>
            <CardHeader>
              <CardTitle>{t("superadmin.resumen.historial", { n: resumenes.length })}</CardTitle>
            </CardHeader>
            <CardContent>
              <TablaConsola
                telefono={(r) => ({
                  titulo: fechaLegible(r.fecha),
                  marca: r.agregados.salud.alertas.length > 0 ? <EstadoDelDia alertas={r.agregados.salud.alertas} /> : null,
                  sub: `${t(r.generadoPor === "llm" ? "superadmin.resumen.generadoLlm" : "superadmin.resumen.plantilla")} · ${t(r.correoEnviadoEn ? "superadmin.resumen.correoEnviado" : "superadmin.resumen.sinCorreo")}`,
                })}
                etiqueta={t("superadmin.resumen.historial", { n: resumenes.length })}
                columnas={columnas}
                filas={resumenes}
                obtenerId={(r) => r.fecha}
                onFilaClick={setSeleccionado}
                paginacion={resumenes.length > 10 ? { tamano: 10 } : false}
              />
            </CardContent>
          </Card>
        </>
      )}

      {cargando && <p className="text-xs text-muted-foreground">{t("superadmin.resumen.actualizando")}</p>}
    </PageContainer>
  );
}
