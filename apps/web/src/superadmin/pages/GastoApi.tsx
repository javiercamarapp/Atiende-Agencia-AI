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
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle, CeldaConBarra, EstadoCargando, EstadoError, FormDialog, Input, Label, PageContainer, Rejilla, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, formatMoney, useT, conPct } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { BarraPartes } from "@atiende/ui/plan/BarraPartes";
import { CampoFecha } from "@atiende/ui/plan/CampoFecha";
import { textoBoton } from "../../lib/textos-comunes.ts";
import { mensajeAviso } from "../lib/avisos.ts";
import { BarraProgreso } from "../../components/BarraProgreso.tsx";
import { ContextoCambio, type CambioValor } from "../components/ContextoCambio.tsx";
import { LineaDatos } from "../components/CifraConsola.tsx";
import { TablaConsola } from "../components/TablaConsola.tsx";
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

type Vista = "hoy" | "cuenta" | "modelo" | "rol" | "util";

function hoyIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function hace30DiasIso(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 29);
  return d.toISOString().slice(0, 10);
}

function BarraTope({ pct, alerta }: { readonly pct: number; readonly alerta: boolean }) {
  const t = useT(superadminCostos);
  const tono = pct >= 100 ? "danger" : alerta ? "warning" : "primary";
  return (
    <div className="flex min-w-[120px] flex-col gap-1">
      <BarraProgreso valor={pct} tono={tono} aria-label={t("superadmin.costos.gasto.usoTope")} />
      <span className="text-xs text-muted-foreground">{t("superadmin.costos.gasto.delTope", { pct: conPct(pct.toFixed(1)) })}</span>
    </div>
  );
}

/** Mismos límites que los campos (mínimo US$1; aviso de 1 a 100 %, vacío = 80), dichos en la pantalla y no por el navegador. */
export function revisarTope(tope: string, aviso: string): string | null {
  const monto = Number(tope);
  if (!tope.trim() || !Number.isFinite(monto) || monto < 1) return mensajeAviso("topeMinimo");
  const pct = Number(aviso || 80);
  return Number.isFinite(pct) && pct >= 1 && pct <= 100 ? null : mensajeAviso("avisoRango");
}

export function SuperAdminGastoApiPage({ apiBaseUrl, token, incrustada = false, grafica, alertas, hoy, utilidad }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de Consumo de IA: sin h1 propio (el titulo lo pone la pagina contenedora). */ readonly incrustada?: boolean; /** Línea de costo por día: va junto al tope, y se ve aunque esta carga falle. */ readonly grafica?: ReactNode; /** Lo que hay que revisar: bajo el tope. */ readonly alertas?: ReactNode; /** Gasto de hoy por agente. */ readonly hoy?: ReactNode; /** Qué tan útiles fueron las respuestas. */ readonly utilidad?: ReactNode }) {
  const t = useT(superadminCostos);
  const [from, setFrom] = useState(hace30DiasIso());
  const [to, setTo] = useState(hoyIso());
  const [elegida, setVer] = useState<Vista | null>(null);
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
      setError(mensajeAviso("gastoIa"));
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
      setFormError(err instanceof Error ? err.message : mensajeAviso("tope"));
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
      setFormError(err instanceof Error ? err.message : mensajeAviso("topePlataforma"));
    } finally {
      setGuardando(false);
    }
  }

  if (!resumen || !organizaciones || !desglose) {
    return (
      <PageContainer padding="none" className="[&>*]:min-w-0">
        {grafica}
        {alertas}
        {hoy}
        {error ? <EstadoError mensaje={error} onReintentar={() => void cargar()} /> : <EstadoCargando />}
      </PageContainer>
    );
  }

  const pctPlataforma = resumen.platformBudget.monthlyCapMicroUsd > 0 ? (resumen.platformBudget.spendThisMonthMicroUsd / resumen.platformBudget.monthlyCapMicroUsd) * 100 : 0;
  const { spendThisMonthMicroUsd: gastado, monthlyCapMicroUsd: capital, alertThresholdPct: umbral } = resumen.platformBudget;
  const alertaPlataformaActiva = pctPlataforma >= resumen.platformBudget.alertThresholdPct;

  const { usage } = resumen;
  const tokens = (entrada: number, salida: number) => `${fmtEntero(entrada)} / ${fmtEntero(salida)}`;

  const vistas: readonly Vista[] = [...(hoy ? (["hoy"] as const) : []), "cuenta", "modelo", "rol", ...(utilidad ? (["util"] as const) : [])];
  const ver = elegida && vistas.includes(elegida) ? elegida : vistas[0]!;
  // «Hoy» y «Utilidad» traen su propio periodo; las fechas solo mandan en las demás.
  const conPeriodo = ver !== "hoy" && ver !== "util";

  const cambiosTope = (topeHoy: number, avisoHoy: number, topeNuevo: string, avisoNuevo: string): readonly CambioValor[] => [
    { id: "tope", etiqueta: t("superadmin.costos.gasto.topeMonto"), antes: usd(topeHoy), despues: Number(topeNuevo) >= 1 ? usd(Number(topeNuevo) * 1_000_000) : null },
    { id: "aviso", etiqueta: t("superadmin.costos.gasto.avisarAl"), antes: conPct(avisoHoy), despues: revisarTope("1", avisoNuevo) === null ? conPct(Number(avisoNuevo || 80)) : null },
  ];

  const gastoMayor = Math.max(0, ...organizaciones.map((o) => o.costMicroUsd));
  const editarTope = (o: OrganizacionGasto) => (
    <Button variant="outline" size="sm" aria-label={`${t("superadmin.costos.gasto.editarTope")}: ${o.organizationName}`} onClick={() => abrirEdicion(o)}>
      {t("superadmin.costos.gasto.editar")}
    </Button>
  );
  const colsCuentas: readonly DataTableColumna<OrganizacionGasto>[] = [
    { id: "cuenta", encabezado: t("superadmin.costos.cuenta"), principal: true, celda: (o) => <span className="font-medium text-foreground">{o.organizationName}</span> },
    { id: "gasto", encabezado: t("superadmin.costos.col.gasto"), alinear: "right", celda: (o) => <CeldaConBarra valor={o.costMicroUsd} max={gastoMayor} texto={usd(o.costMicroUsd)} /> },
    { id: "llamadas", encabezado: t("superadmin.costos.col.llamadas"), alinear: "right", celda: (o) => fmtEntero(o.callCount) },
    { id: "uso", encabezado: t("superadmin.costos.col.topeUsado"), celda: (o) => <BarraTope pct={o.pctTopeUsado} alerta={o.pctTopeUsado >= o.alertThresholdPct} /> },
    { id: "tope", encabezado: t("superadmin.costos.col.topeMensual"), alinear: "right", celda: (o) => usd(o.monthlyCapMicroUsd) },
    {
      id: "acciones",
      encabezado: "",
      etiqueta: "",
      alinear: "right",
      celda: editarTope,
    },
  ];
  const colsModelo: readonly DataTableColumna<DesgloseFila>[] = [
    { id: "modelo", encabezado: t("superadmin.costos.col.modelo"), principal: true, celda: (d) => <span className="font-medium text-foreground">{d.model}</span> },
    { id: "proveedor", encabezado: t("superadmin.costos.col.proveedor"), celda: (d) => d.providerId },
    { id: "tokens", encabezado: t("superadmin.costos.col.tokens"), alinear: "right", celda: (d) => tokens(d.tokensIn, d.tokensOut) },
    { id: "llamadas", encabezado: t("superadmin.costos.col.llamadas"), alinear: "right", celda: (d) => fmtEntero(d.callCount) },
    { id: "costo", encabezado: t("superadmin.costos.col.gasto"), alinear: "right", celda: (d) => <span className="font-medium text-foreground">{usd(d.costMicroUsd)}</span> },
  ];

  // El tope se compara con lo gastado EN EL MES (platformBudget), no con el gasto del periodo que se elige abajo.
  const tope = (
    <Card>
      <CardHeader>
        <CardTitle>{t("superadmin.costos.gasto.topeGlobal")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <p className="text-2xl font-semibold tabular-nums text-foreground" data-testid="tope-plataforma">
          {t("superadmin.costos.gasto.topeGlobalDe", { gasto: usd(resumen.platformBudget.spendThisMonthMicroUsd), tope: usd(resumen.platformBudget.monthlyCapMicroUsd) })}
        </p>
        {gastado <= capital && capital > 0 ? (
          <BarraPartes
            total={capital}
            partes={[
              { id: "gastado", etiqueta: t("superadmin.costos.gasto.gastado"), valor: gastado, tono: alertaPlataformaActiva ? "aviso" : "acento" },
              { id: "disponible", etiqueta: t("superadmin.costos.gasto.disponible"), valor: capital - gastado, tono: "contorno" },
            ]}
            marca={{ valor: (capital * umbral) / 100, etiqueta: t("superadmin.costos.gasto.marcaAviso", { pct: umbral }) }}
            texto={t("superadmin.costos.gasto.barra", { gasto: usd(gastado), tope: usd(capital), pct: umbral })}
            formato={usd}
          />
        ) : (
          // Pasado el tope ya no hay «disponible» que dibujar: la barra queda llena.
          <BarraProgreso valor={pctPlataforma} tono="danger" aria-label={t("superadmin.costos.gasto.usoTope")} />
        )}
        {alertaPlataformaActiva && (
          <StatusBadge tone="danger" className="justify-self-start">
            {t("superadmin.costos.gasto.alerta")}
          </StatusBadge>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{t("superadmin.costos.gasto.delTope", { pct: conPct(pctPlataforma.toFixed(1)) })}</span>
          <Button variant="outline" size="sm" onClick={abrirEdicionPlataforma}>
            {t("superadmin.costos.gasto.editarTope")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      {grafica ? (
        <Rejilla cols="g12">
          {tope}
          {grafica}
        </Rejilla>
      ) : (
        tope
      )}
      {alertas}

      <Tabs value={ver} onValueChange={(v) => setVer(v as Vista)} className="grid min-w-0 gap-3">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 max-w-full">
            {incrustada ? <h2 className="sec-t">{t("superadmin.costos.gasto.verPor")}</h2> : <h1 className="text-2xl font-semibold text-foreground">{t("superadmin.costos.gasto.periodo")}</h1>}
            <TabsList variante="linea" aria-label={t("superadmin.costos.gasto.verPor")}>
              {vistas.map((v) => (
                <TabsTrigger key={v} value={v}>
                  {t(`superadmin.costos.gasto.ver.${v}`)}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {conPeriodo ? (
            <CampoFecha rango id="gasto-fechas" className="w-full sm:w-64" etiqueta={t("superadmin.costos.gasto.fechas")} valor={{ desde: from, hasta: to }} max={hoyIso()} alCambiar={(r) => { setFrom(r.desde); setTo(r.hasta); }} />
          ) : null}
        </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

        <div className={conPeriodo ? undefined : "hidden"}>
      <LineaDatos
        aria={t("superadmin.costos.gasto.cifras")}
        datos={[
          { id: "gasto", etiqueta: t("superadmin.costos.gasto.kpi.gasto"), valor: usd(usage.costMicroUsd) },
          { id: "llamadas", etiqueta: t("superadmin.costos.gasto.kpi.llamadas"), valor: fmtEntero(usage.callCount) },
          { id: "tokens", etiqueta: t("superadmin.costos.gasto.kpi.tokens"), valor: fmtEntero(usage.tokensIn + usage.tokensOut), nota: t("superadmin.costos.gasto.kpi.tokensNota", { entrada: fmtEntero(usage.tokensIn), salida: fmtEntero(usage.tokensOut) }) },
          { id: "respaldo", etiqueta: t("superadmin.costos.gasto.kpi.respaldo"), valor: fmtEntero(usage.fallbackCallCount) },
        ]}
      />
        </div>

        {/* Las vistas quedan montadas: cambiar de una a otra no vuelve a pedir nada ni pierde lo escrito. */}
        {hoy ? <TabsContent forceMount value="hoy" className="data-[state=inactive]:hidden">{hoy}</TabsContent> : null}
        <TabsContent forceMount value="cuenta" className="data-[state=inactive]:hidden">
      <Card>
        <CardHeader>
          <CardTitle>{t("superadmin.costos.gasto.porCuenta")}</CardTitle>
        </CardHeader>
        <CardContent>
          <TablaConsola telefono={(o) => ({ titulo: o.organizationName, marca: o.pctTopeUsado >= o.alertThresholdPct ? <StatusBadge tone={o.pctTopeUsado >= 100 ? "danger" : "warning"}>{t("superadmin.costos.gasto.alerta")}</StatusBadge> : null, sub: `${usd(o.costMicroUsd)} · ${t("superadmin.costos.gasto.delTope", { pct: conPct(o.pctTopeUsado.toFixed(1)) })} (${usd(o.monthlyCapMicroUsd)})`, fin: editarTope(o) })} etiqueta={t("superadmin.costos.gasto.porCuenta")} columnas={colsCuentas} filas={organizaciones} obtenerId={(o) => o.organizationId} paginacion={paginacionSi(organizaciones, 15)} vacio={{ mensaje: t("superadmin.costos.sinCuentas") }} />
        </CardContent>
      </Card>
        </TabsContent>
        <TabsContent forceMount value="modelo" className="data-[state=inactive]:hidden">
          <Card>
            <CardHeader>
              <CardTitle>{t("superadmin.costos.gasto.porModelo")}</CardTitle>
            </CardHeader>
            <CardContent>
            <TablaConsola
              telefono={(d) => ({ titulo: d.model, sub: `${d.providerId} · ${t("superadmin.costos.gasto.kpi.llamadas")}: ${fmtEntero(d.callCount)} · ${t("superadmin.costos.gasto.kpi.tokens")}: ${tokens(d.tokensIn, d.tokensOut)}`, fin: usd(d.costMicroUsd) })}
              etiqueta={t("superadmin.costos.gasto.porModelo")}
              columnas={colsModelo}
              filas={desglose}
              obtenerId={(d) => `${d.vertical}|${d.providerId}|${d.model}`}
              paginacion={paginacionSi(desglose, 15)}
              vacio={{ mensaje: t("superadmin.costos.gasto.sinLlamadas") }}
            />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent forceMount value="rol" className="grid gap-3 data-[state=inactive]:hidden">
          <GastoApiPorRol apiBaseUrl={apiBaseUrl} token={token} from={from} to={to} organizaciones={organizaciones} />
        </TabsContent>
        {utilidad ? <TabsContent forceMount value="util" className="data-[state=inactive]:hidden">{utilidad}</TabsContent> : null}
      </Tabs>

      <FormDialog
        open={editando !== null}
        onOpenChange={(open) => {
          if (!open) setEditando(null);
        }}
        titulo={t("superadmin.costos.gasto.editarTope")}
        contexto={editando ? <ContextoCambio cuenta={editando.organizationName} cambios={cambiosTope(editando.monthlyCapMicroUsd, editando.alertThresholdPct, editandoTope, editandoAlerta)} /> : undefined}
        anchoClase="max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setEditando(null)} disabled={guardando}>
              {textoBoton.cancelar()}
            </Button>
            <Button type="submit" form="form-tope-organizacion" disabled={guardando}>
              {guardando ? textoBoton.guardando() : mensajeAviso("guardarTope")}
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
        contexto={<ContextoCambio cambios={cambiosTope(capital, umbral, topePlataforma, alertaPlataforma)} />}
        anchoClase="max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setEditandoPlataforma(false)} disabled={guardando}>
              {textoBoton.cancelar()}
            </Button>
            <Button type="submit" form="form-tope-plataforma" disabled={guardando}>
              {guardando ? textoBoton.guardando() : mensajeAviso("guardarTope")}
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
