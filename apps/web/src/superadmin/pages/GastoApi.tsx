// Control de gasto de API de LLM — primera pieza del "cerebro" de backoffice
// pedido por el dueño. Backend real: GET/PUT /superadmin/gasto-api/*
// (apps/api/src/routes/superadmin-llm-usage.ts, ya verificadas contra las
// funciones security definer de core.llm_usage_daily/core.llm_org_budget/
// core.llm_platform_budget). Mismo patrón de sesión/manejo de errores que
// Prospectos.tsx: sin librerías de gráficas nuevas (el repo no tiene
// ninguna) -- barras simples con CSS para el % de tope usado.
//
// Sin credenciales de LLM configuradas en el ambiente, el gateway real nunca
// se construye (ver production/llm-gateway.ts) así que nunca se registra
// ningún uso -- esta pantalla sigue funcionando igual y muestra ceros reales
// (nunca datos inventados, ver los estados vacíos de abajo).
import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, DollarSign, Gauge, Hash } from "lucide-react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, DataTable, EstadoCargando, EstadoError, FormDialog, Input, Label, PageContainer, StatCard, StatusBadge, formatMoney, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { BarraProgreso } from "../../components/BarraProgreso.tsx";
import { fetchJson } from "../lib/fetch-json.ts";
import { fmtEntero } from "../lib/fichas-client.ts";
import { paginacionSi } from "../lib/nombres-plataforma.ts";
import { GastoApiPorRol } from "./GastoApiPorRol.tsx";

interface RangoFechas {
  readonly from: string;
  readonly to: string;
}

interface Resumen {
  readonly range: RangoFechas;
  readonly usage: { readonly tokensIn: number; readonly tokensOut: number; readonly costMicroUsd: number; readonly callCount: number; readonly fallbackCallCount: number };
  readonly platformBudget: { readonly monthlyCapMicroUsd: number; readonly alertThresholdPct: number; readonly spendThisMonthMicroUsd: number };
}

interface OrganizacionGasto {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly organizationSlug: string;
  readonly vertical: string;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly costMicroUsd: number;
  readonly callCount: number;
  readonly monthlyCapMicroUsd: number;
  readonly alertThresholdPct: number;
  readonly spendThisMonthMicroUsd: number;
  readonly pctTopeUsado: number;
}

interface DesgloseFila {
  readonly vertical: string;
  readonly providerId: string;
  readonly model: string;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly costMicroUsd: number;
  readonly callCount: number;
}


function usd(microUsd: number): string {
  return `US$${formatMoney(microUsd / 1_000_000, 2)}`;
}

function hoyIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function hace30DiasIso(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 29);
  return d.toISOString().slice(0, 10);
}

function BarraTope({ pct, alerta }: { readonly pct: number; readonly alerta: boolean }) {
  const tono = pct >= 100 ? "danger" : alerta ? "warning" : "primary";
  return (
    <div className="flex min-w-[120px] flex-col gap-1">
      <BarraProgreso valor={pct} tono={tono} aria-label="Uso del tope" />
      <span className="text-xs text-muted-foreground">{pct.toFixed(1)}% del tope</span>
    </div>
  );
}

/** Mismos límites que los campos (mínimo US$1; aviso de 1 a 100 %, vacío = 80), dichos en la pantalla y no por el navegador. */
export function revisarTope(tope: string, aviso: string): string | null {
  const monto = Number(tope);
  if (!tope.trim() || !Number.isFinite(monto) || monto < 1) return "Escribe un tope de US$1 o más.";
  const pct = Number(aviso || 80);
  return Number.isFinite(pct) && pct >= 1 && pct <= 100 ? null : "El aviso va de 1 a 100 %.";
}

export function SuperAdminGastoApiPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de Consumo de IA: sin h1 propio (el titulo lo pone la pagina contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminCostos);
  const [from, setFrom] = useState(hace30DiasIso());
  const [to, setTo] = useState(hoyIso());
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [organizaciones, setOrganizaciones] = useState<readonly OrganizacionGasto[] | null>(null);
  const [desglose, setDesglose] = useState<readonly DesgloseFila[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [editando, setEditando] = useState<OrganizacionGasto | null>(null);
  const [editandoTope, setEditandoTope] = useState("");
  const [editandoAlerta, setEditandoAlerta] = useState("80");
  const [guardando, setGuardando] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [editandoPlataforma, setEditandoPlataforma] = useState(false);
  const [topePlataforma, setTopePlataforma] = useState("");
  const [alertaPlataforma, setAlertaPlataforma] = useState("80");

  async function cargar() {
    setError(null);
    try {
      const qs = `?from=${from}&to=${to}`;
      const [r, orgs, d] = await Promise.all([
        fetchJson<Resumen>(apiBaseUrl, token, `/superadmin/gasto-api/resumen${qs}`),
        fetchJson<{ organizaciones: OrganizacionGasto[] }>(apiBaseUrl, token, `/superadmin/gasto-api/organizaciones${qs}`),
        fetchJson<{ desglose: DesgloseFila[] }>(apiBaseUrl, token, `/superadmin/gasto-api/desglose${qs}`),
      ]);
      setResumen(r);
      setOrganizaciones(orgs.organizaciones);
      setDesglose(d.desglose);
    } catch {
      setError("No se pudo cargar el gasto de IA.");
    }
  }

  useEffect(() => {
    void cargar();
  }, [apiBaseUrl, token, from, to]);

  function abrirEdicion(org: OrganizacionGasto) {
    setEditando(org);
    setEditandoTope(String(org.monthlyCapMicroUsd / 1_000_000));
    setEditandoAlerta(String(org.alertThresholdPct));
    setFormError(null);
  }

  async function guardarTopeOrganizacion(e: FormEvent) {
    e.preventDefault();
    if (!editando) return;
    const monto = Number(editandoTope);
    const invalido = revisarTope(editandoTope, editandoAlerta);
    if (invalido) return setFormError(invalido);
    setFormError(null);
    setGuardando(true);
    try {
      await fetchJson(apiBaseUrl, token, `/superadmin/gasto-api/organizaciones/${editando.organizationId}/tope`, {
        method: "PUT",
        body: JSON.stringify({ monthlyCapUsd: monto, alertThresholdPct: Number(editandoAlerta || 80) }),
      });
      setEditando(null);
      await cargar();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "No se pudo guardar el tope.");
    } finally {
      setGuardando(false);
    }
  }

  function abrirEdicionPlataforma() {
    if (!resumen) return;
    setTopePlataforma(String(resumen.platformBudget.monthlyCapMicroUsd / 1_000_000));
    setAlertaPlataforma(String(resumen.platformBudget.alertThresholdPct));
    setFormError(null);
    setEditandoPlataforma(true);
  }

  async function guardarTopePlataforma(e: FormEvent) {
    e.preventDefault();
    const monto = Number(topePlataforma);
    const invalido = revisarTope(topePlataforma, alertaPlataforma);
    if (invalido) return setFormError(invalido);
    setFormError(null);
    setGuardando(true);
    try {
      await fetchJson(apiBaseUrl, token, "/superadmin/gasto-api/plataforma/tope", {
        method: "PUT",
        body: JSON.stringify({ monthlyCapUsd: monto, alertThresholdPct: Number(alertaPlataforma || 80) }),
      });
      setEditandoPlataforma(false);
      await cargar();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "No se pudo guardar el tope de plataforma.");
    } finally {
      setGuardando(false);
    }
  }

  if (error && !resumen) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!resumen || !organizaciones || !desglose) return <EstadoCargando etiqueta="Cargando gasto de IA…" />;

  const pctPlataforma = resumen.platformBudget.monthlyCapMicroUsd > 0 ? (resumen.platformBudget.spendThisMonthMicroUsd / resumen.platformBudget.monthlyCapMicroUsd) * 100 : 0;
  const alertaPlataformaActiva = pctPlataforma >= resumen.platformBudget.alertThresholdPct;

  const { usage } = resumen;
  const tokens = (entrada: number, salida: number) => `${fmtEntero(entrada)} / ${fmtEntero(salida)}`;

  const colsCuentas: readonly DataTableColumna<OrganizacionGasto>[] = [
    { id: "cuenta", encabezado: t("superadmin.costos.cuenta"), principal: true, celda: (o) => <span className="font-medium text-foreground">{o.organizationName}</span> },
    { id: "gasto", encabezado: t("superadmin.costos.col.gasto"), alinear: "right", celda: (o) => usd(o.costMicroUsd) },
    { id: "llamadas", encabezado: t("superadmin.costos.col.llamadas"), alinear: "right", celda: (o) => fmtEntero(o.callCount) },
    { id: "uso", encabezado: t("superadmin.costos.col.topeUsado"), celda: (o) => <BarraTope pct={o.pctTopeUsado} alerta={o.pctTopeUsado >= o.alertThresholdPct} /> },
    { id: "tope", encabezado: t("superadmin.costos.col.topeMensual"), alinear: "right", celda: (o) => usd(o.monthlyCapMicroUsd) },
    {
      id: "acciones",
      encabezado: "",
      etiqueta: "",
      alinear: "right",
      celda: (o) => (
        <Button variant="outline" size="sm" aria-label={`${t("superadmin.costos.gasto.editarTope")}: ${o.organizationName}`} onClick={() => abrirEdicion(o)}>
          {t("superadmin.costos.gasto.editar")}
        </Button>
      ),
    },
  ];
  const colsModelo: readonly DataTableColumna<DesgloseFila>[] = [
    { id: "modelo", encabezado: t("superadmin.costos.col.modelo"), principal: true, celda: (d) => <span className="font-medium text-foreground">{d.model}</span> },
    { id: "proveedor", encabezado: t("superadmin.costos.col.proveedor"), celda: (d) => d.providerId },
    { id: "tokens", encabezado: t("superadmin.costos.col.tokens"), alinear: "right", celda: (d) => tokens(d.tokensIn, d.tokensOut) },
    { id: "llamadas", encabezado: t("superadmin.costos.col.llamadas"), alinear: "right", celda: (d) => fmtEntero(d.callCount) },
    { id: "costo", encabezado: t("superadmin.costos.col.gasto"), alinear: "right", celda: (d) => <span className="font-medium text-foreground">{usd(d.costMicroUsd)}</span> },
  ];

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {incrustada ? <h2 className="sec-t">{t("superadmin.costos.gasto.periodo")}</h2> : <h1 className="text-2xl font-semibold text-foreground">{t("superadmin.costos.gasto.periodo")}</h1>}
        <div className="grid w-full grid-cols-2 gap-2 sm:w-auto">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="gasto-from">{t("superadmin.costos.gasto.desde")}</Label>
            <Input id="gasto-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="gasto-to">{t("superadmin.costos.gasto.hasta")}</Label>
            <Input id="gasto-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={t("superadmin.costos.gasto.kpi.gasto")} value={usd(usage.costMicroUsd)} icon={DollarSign} />
        <StatCard label={t("superadmin.costos.gasto.kpi.llamadas")} value={fmtEntero(usage.callCount)} icon={Hash} />
        <StatCard label={t("superadmin.costos.gasto.kpi.tokens")} value={fmtEntero(usage.tokensIn + usage.tokensOut)} nota={t("superadmin.costos.gasto.kpi.tokensNota", { entrada: fmtEntero(usage.tokensIn), salida: fmtEntero(usage.tokensOut) })} icon={Gauge} />
        <StatCard label={t("superadmin.costos.gasto.kpi.respaldo")} value={fmtEntero(usage.fallbackCallCount)} icon={AlertTriangle} />
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <CardTitle>{t("superadmin.costos.gasto.topeGlobal")}</CardTitle>
            <CardDescription>
              {t("superadmin.costos.gasto.topeGlobalDe", { gasto: usd(resumen.platformBudget.spendThisMonthMicroUsd), tope: usd(resumen.platformBudget.monthlyCapMicroUsd) })}
              {alertaPlataformaActiva && (
                <StatusBadge tone="danger" className="ml-2">
                  {t("superadmin.costos.gasto.alerta")}
                </StatusBadge>
              )}
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={abrirEdicionPlataforma}>
            {t("superadmin.costos.gasto.editarTope")}
          </Button>
        </CardHeader>
        <CardContent>
          <BarraTope pct={pctPlataforma} alerta={alertaPlataformaActiva} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("superadmin.costos.gasto.porCuenta")}</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable etiqueta={t("superadmin.costos.gasto.porCuenta")} columnas={colsCuentas} filas={organizaciones} obtenerId={(o) => o.organizationId} paginacion={paginacionSi(organizaciones, 15)} vacio={{ mensaje: t("superadmin.costos.sinCuentas") }} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("superadmin.costos.gasto.porModelo")}</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable etiqueta={t("superadmin.costos.gasto.porModelo")} columnas={colsModelo} filas={desglose} obtenerId={(d) => `${d.vertical}|${d.providerId}|${d.model}`} paginacion={paginacionSi(desglose, 15)} vacio={{ mensaje: t("superadmin.costos.gasto.sinLlamadas") }} />
        </CardContent>
      </Card>

      <GastoApiPorRol apiBaseUrl={apiBaseUrl} token={token} from={from} to={to} organizaciones={organizaciones} />

      <FormDialog
        open={editando !== null}
        onOpenChange={(open) => {
          if (!open) setEditando(null);
        }}
        titulo={t("superadmin.costos.gasto.editarTope")}
        subtitulo={editando ? t("superadmin.costos.gasto.dialogoCuenta", { cuenta: editando.organizationName }) : undefined}
        anchoClase="max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setEditando(null)} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" form="form-tope-organizacion" disabled={guardando}>
              {guardando ? "Guardando…" : "Guardar tope"}
            </Button>
          </>
        }
      >
        <form id="form-tope-organizacion" onSubmit={guardarTopeOrganizacion} className="flex flex-col gap-3" noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tope-organizacion-monto">{t("superadmin.costos.gasto.topeMonto")}</Label>
            <Input id="tope-organizacion-monto" type="number" min="1" step="0.01" value={editandoTope} onChange={(e) => setEditandoTope(e.target.value)} required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tope-organizacion-alerta">{t("superadmin.costos.gasto.avisarAl")}</Label>
            <Input id="tope-organizacion-alerta" type="number" min="1" max="100" value={editandoAlerta} onChange={(e) => setEditandoAlerta(e.target.value)} />
          </div>
          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}
        </form>
      </FormDialog>

      <FormDialog
        open={editandoPlataforma}
        onOpenChange={(open) => setEditandoPlataforma(open)}
        titulo={t("superadmin.costos.gasto.topeGlobal")}
        subtitulo={t("superadmin.costos.gasto.dialogoGlobal")}
        anchoClase="max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setEditandoPlataforma(false)} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" form="form-tope-plataforma" disabled={guardando}>
              {guardando ? "Guardando…" : "Guardar tope"}
            </Button>
          </>
        }
      >
        <form id="form-tope-plataforma" onSubmit={guardarTopePlataforma} className="flex flex-col gap-3" noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tope-plataforma-monto">{t("superadmin.costos.gasto.topeMonto")}</Label>
            <Input id="tope-plataforma-monto" type="number" min="1" step="0.01" value={topePlataforma} onChange={(e) => setTopePlataforma(e.target.value)} required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tope-plataforma-alerta">{t("superadmin.costos.gasto.avisarAl")}</Label>
            <Input id="tope-plataforma-alerta" type="number" min="1" max="100" value={alertaPlataforma} onChange={(e) => setAlertaPlataforma(e.target.value)} />
          </div>
          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}
        </form>
      </FormDialog>
    </PageContainer>
  );
}
