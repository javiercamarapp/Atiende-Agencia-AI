// Contrato por cliente (SA-43): condiciones comerciales de cada organizacion (base mensual, por sucursal,
// bolsa de minutos de voz, excedente, instalacion, descuentos, vigencia), historial inmutable de versiones con
// quien las cambio y facturacion ESTIMADA del mes. Backend real: apps/api/src/routes/superadmin-contratos.ts
// (ver docs/SUPERADMIN_CONTRATOS.md). Dar de alta o cambiar condiciones pide tu codigo MFA (step-up).
//
// La estimacion es un calculo: NO cobra, NO emite factura y NO envia nada a nadie. Todo dinero es MXN en
// centavos enteros (nunca flotantes); si falta el contrato o los minutos medidos se dice «no disponible» y por
// que, jamas un cero inventado.
//
// Presentacion (DS v2): PageContainer/PageHeader, Card por bloque, StatCard, StatusBadge, Callout y
// FormDialog/FormField para el formulario.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Callout, Card, CardContent, CardDescription, CardHeader, CardTitle, DataTable, EstadoCargando, EstadoError, EstadoVacio, FormField, FormDialog, Input, NativeSelect, PageContainer, StatusBadge, Textarea, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { ComoSeCalcula } from "../components/ComoSeCalcula.tsx";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import { idCorto, mesLegible, paginacionSi } from "../lib/nombres-plataforma.ts";
import { fetchConStepUp } from "../lib/stepup.ts";
import { bpAEditable, bpATexto, centavosAEditable, centavosAPesos, fechaIsoATexto, mesActual, pesosACentavos, porcentajeABp } from "../lib/contratos.ts";

interface Organizacion {
  readonly id: string;
  readonly name: string;
  readonly vertical: string;
  readonly status: string;
}

interface Version {
  readonly id: string;
  readonly contractId: string;
  readonly organizationId: string;
  readonly version: number;
  readonly vigenteDesde: string;
  readonly vigenteHasta: string | null;
  readonly baseCentavos: number;
  readonly porSucursalCentavos: number;
  readonly sucursalesIncluidas: number;
  readonly bolsaMinutos: number;
  readonly excedenteCentavosMinuto: number;
  readonly instalacionCentavos: number;
  readonly descuentoBp: number;
  readonly descuentoFijoCentavos: number;
  readonly motivo: string;
  readonly creadoPor: string;
  readonly creadoPorCorreo: string | null;
  readonly creadoEnMs: number;
}

interface Segmento {
  readonly version: number;
  readonly desde: string;
  readonly hasta: string;
  readonly dias: number;
  readonly sucursalesExtra: number;
  readonly mensualCentavos: number;
  readonly proporcionalCentavos: number;
}

interface Estimacion {
  readonly estado: "estimado" | "sin_contrato";
  readonly diasDelMes: number;
  readonly segmentos: readonly Segmento[];
  readonly recurrenteCentavos: number | null;
  readonly bolsaMinutos: number | null;
  readonly minutosUsados: number | null;
  readonly minutosExcedentes: number | null;
  readonly tarifaExcedenteCentavosMinuto: number | null;
  readonly excedenteCentavos: number | null;
  readonly totalCentavos: number | null;
  readonly razonTotal: string | null;
  readonly supuestos: readonly string[];
}

interface RespuestaEstimacion {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly estimacion: Estimacion | null;
  readonly inconsistente?: string;
  readonly insumos?: { readonly sucursalesActivas: number; readonly minutosVoz: number | null; readonly eventosVoz: number };
}

interface RespuestaVersiones {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly versiones: readonly Version[];
}

interface Formulario {
  readonly modo: "alta" | "enmienda";
  readonly contractId: string | null;
}

async function fetchJson<T>(apiBaseUrl: string, token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetchConStepUp(apiBaseUrl, token, `${apiBaseUrl.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? "No se pudo completar la solicitud.");
  }
  return res.json() as Promise<T>;
}

const fechaHora = (ms: number) => new Date(ms).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" });
const MESES_VALIDOS = /^\d{4}-(0[1-9]|1[0-2])$/u;

function Dato({ etiqueta, valor, nota }: { readonly etiqueta: string; readonly valor: string; readonly nota?: string }) {
  return (
    <div className="dato">
      <span>{etiqueta}</span>
      <b>{valor}</b>
      {nota && <span>{nota}</span>}
    </div>
  );
}

export function SuperAdminContratosPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de Costos y facturación: sin h1 propio (el titulo lo pone la pagina contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminCostos);
  const [orgs, setOrgs] = useState<readonly Organizacion[] | null>(null);
  const [orgId, setOrgId] = useState("");
  const [mes, setMes] = useState(mesActual());
  const [versiones, setVersiones] = useState<RespuestaVersiones | null>(null);
  const [estimacion, setEstimacion] = useState<RespuestaEstimacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [form, setForm] = useState<Formulario | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [base, setBase] = useState("");
  const [porSucursal, setPorSucursal] = useState("");
  const [incluidas, setIncluidas] = useState("0");
  const [bolsa, setBolsa] = useState("0");
  const [excedente, setExcedente] = useState("");
  const [instalacion, setInstalacion] = useState("");
  const [descuentoPct, setDescuentoPct] = useState("");
  const [descuentoFijo, setDescuentoFijo] = useState("");
  const [motivo, setMotivo] = useState("");

  const cargarOrgs = useCallback(async () => {
    setError(null);
    try {
      const r = await fetchJson<{ organizations: Organizacion[] }>(apiBaseUrl, token, "/superadmin/organizations");
      setOrgs(r.organizations);
      setOrgId((actual) => actual || r.organizations[0]?.id || "");
    } catch {
      setError("No se pudieron cargar las organizaciones.");
    }
  }, [apiBaseUrl, token]);

  const cargarContrato = useCallback(async () => {
    if (!orgId) return;
    setError(null);
    try {
      const v = await fetchJson<RespuestaVersiones>(apiBaseUrl, token, `/superadmin/contratos?organizationId=${encodeURIComponent(orgId)}`);
      setVersiones(v);
      if (v.disponible && MESES_VALIDOS.test(mes)) {
        setEstimacion(await fetchJson<RespuestaEstimacion>(apiBaseUrl, token, `/superadmin/contratos/estimacion?organizationId=${encodeURIComponent(orgId)}&mes=${mes}`));
      } else {
        setEstimacion(null);
      }
    } catch {
      setError("No se pudo cargar el contrato de esta organización.");
    }
  }, [apiBaseUrl, token, orgId, mes]);

  useEffect(() => {
    void cargarOrgs();
  }, [cargarOrgs]);

  useEffect(() => {
    void cargarContrato();
  }, [cargarContrato]);

  const org = useMemo(() => orgs?.find((o) => o.id === orgId) ?? null, [orgs, orgId]);
  const disponible = versiones?.disponible ?? true;

  // La version vigente de cada contrato (la mas reciente) es la que se enmienda.
  const ultimas = useMemo(() => {
    const m = new Map<string, Version>();
    for (const v of versiones?.versiones ?? []) {
      const actual = m.get(v.contractId);
      if (!actual || v.version > actual.version) m.set(v.contractId, v);
    }
    return m;
  }, [versiones]);

  function abrir(modo: Formulario["modo"], contractId: string | null) {
    const base0 = contractId ? ultimas.get(contractId) : undefined;
    setForm({ modo, contractId });
    setFormError(null);
    setDesde("");
    setHasta(base0?.vigenteHasta ?? "");
    setBase(base0 ? centavosAEditable(base0.baseCentavos) : "");
    setPorSucursal(base0 ? centavosAEditable(base0.porSucursalCentavos) : "");
    setIncluidas(String(base0?.sucursalesIncluidas ?? 0));
    setBolsa(String(base0?.bolsaMinutos ?? 0));
    setExcedente(base0 ? centavosAEditable(base0.excedenteCentavosMinuto) : "");
    setInstalacion(base0 ? centavosAEditable(base0.instalacionCentavos) : "");
    setDescuentoPct(base0 ? bpAEditable(base0.descuentoBp) : "");
    setDescuentoFijo(base0 ? centavosAEditable(base0.descuentoFijoCentavos) : "");
    setMotivo("");
  }

  async function guardar() {
    if (!form || !orgId) return;
    const entero = (t: string) => (/^\d{1,9}$/u.test(t.trim()) ? Number(t.trim()) : undefined);
    const baseC = pesosACentavos(base);
    const porSucC = pesosACentavos(porSucursal);
    const excC = pesosACentavos(excedente);
    const instC = instalacion.trim() === "" ? 0 : pesosACentavos(instalacion);
    const descFijoC = descuentoFijo.trim() === "" ? 0 : pesosACentavos(descuentoFijo);
    const bp = porcentajeABp(descuentoPct);
    const incl = entero(incluidas);
    const bols = entero(bolsa);
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(desde)) return setFormError("Indica desde cuándo rige (fecha completa).");
    if (hasta !== "" && hasta < desde) return setFormError("El fin de la vigencia no puede ser anterior al inicio.");
    if (baseC === undefined || porSucC === undefined || excC === undefined) return setFormError("Mensualidad, sucursal adicional y minuto extra son montos en MXN (hasta 2 decimales).");
    if (instC === undefined || descFijoC === undefined) return setFormError("Instalación y descuento fijo son montos en MXN (hasta 2 decimales).");
    if (bp === undefined) return setFormError("El descuento porcentual va de 0 a 100 (hasta 2 decimales).");
    if (incl === undefined || bols === undefined) return setFormError("Sucursales y minutos incluidos son enteros mayores o iguales a 0.");
    if (motivo.trim().length < 20) return setFormError("El motivo debe tener al menos 20 caracteres.");
    setGuardando(true);
    setFormError(null);
    const cuerpo = {
      vigenteDesde: desde,
      vigenteHasta: hasta === "" ? null : hasta,
      baseCentavos: baseC,
      porSucursalCentavos: porSucC,
      sucursalesIncluidas: incl,
      bolsaMinutos: bols,
      excedenteCentavosMinuto: excC,
      instalacionCentavos: instC,
      descuentoBp: bp,
      descuentoFijoCentavos: descFijoC,
      motivo: motivo.trim(),
    };
    try {
      if (form.modo === "alta") {
        await fetchJson(apiBaseUrl, token, "/superadmin/contratos", { method: "POST", body: JSON.stringify({ organizationId: orgId, ...cuerpo }) });
        setAviso("Contrato registrado.");
      } else {
        await fetchJson(apiBaseUrl, token, `/superadmin/contratos/${form.contractId}/enmiendas`, { method: "POST", body: JSON.stringify(cuerpo) });
        setAviso("Cambio guardado como versión nueva.");
      }
      setForm(null);
      await cargarContrato();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "No se pudo guardar el contrato.");
    } finally {
      setGuardando(false);
    }
  }

  if (error && !orgs) return <EstadoError mensaje={error} onReintentar={() => void cargarOrgs()} />;
  if (!orgs) return <EstadoCargando etiqueta="Cargando contratos…" />;

  const est = estimacion?.estimacion ?? null;

  const colsVersiones: readonly DataTableColumna<Version>[] = [
    {
      id: "version",
      encabezado: "Versión",
      principal: true,
      celda: (v) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-foreground">v{v.version}</span>
          {ultimas.get(v.contractId)?.id === v.id && <StatusBadge tone="success">Vigente</StatusBadge>}
        </span>
      ),
    },
    { id: "vigencia", encabezado: "Vigencia", celda: (v) => `${fechaIsoATexto(v.vigenteDesde)} → ${fechaIsoATexto(v.vigenteHasta)}` },
    { id: "base", encabezado: t("superadmin.costos.contrato.fijo"), alinear: "right", celda: (v) => centavosAPesos(v.baseCentavos) },
    {
      id: "sucursal",
      encabezado: "Por sucursal extra",
      alinear: "right",
      celda: (v) => (
        <>
          {centavosAPesos(v.porSucursalCentavos)}
          <span className="block text-xs text-muted-foreground">{v.sucursalesIncluidas} {v.sucursalesIncluidas === 1 ? "incluida" : "incluidas"}</span>
        </>
      ),
    },
    {
      id: "voz",
      encabezado: "Minutos de voz",
      alinear: "right",
      celda: (v) => (
        <>
          {v.bolsaMinutos} min
          <span className="block text-xs text-muted-foreground">extra {centavosAPesos(v.excedenteCentavosMinuto)}/min</span>
        </>
      ),
    },
    {
      id: "descuentos",
      encabezado: "Descuentos",
      alinear: "right",
      celda: (v) => (
        <>
          {v.descuentoBp === 0 && v.descuentoFijoCentavos > 0 ? null : bpATexto(v.descuentoBp)}
          {v.descuentoFijoCentavos > 0 && <span className="block">− {centavosAPesos(v.descuentoFijoCentavos)} fijo</span>}
        </>
      ),
    },
    { id: "instalacion", encabezado: "Instalación", alinear: "right", celda: (v) => centavosAPesos(v.instalacionCentavos) },
    {
      id: "quien",
      encabezado: "Quién y por qué",
      celda: (v) => (
        <span className="block md:max-w-[260px]">
          <span className="block break-words" title={v.creadoPor}>{v.creadoPorCorreo ?? idCorto(v.creadoPor)}</span>
          <span className="block text-xs text-muted-foreground">{fechaHora(v.creadoEnMs)}</span>
          <span className="line-clamp-2 text-xs text-muted-foreground" title={v.motivo}>{v.motivo}</span>
        </span>
      ),
    },
    {
      id: "acciones",
      encabezado: "",
      etiqueta: "",
      alinear: "right",
      celda: (v) =>
        ultimas.get(v.contractId)?.id === v.id ? (
          <Button variant="outline" size="sm" onClick={() => abrir("enmienda", v.contractId)}>
            Cambiar
          </Button>
        ) : null,
    },
  ];
  const colsSegmentos: readonly DataTableColumna<Segmento>[] = [
    { id: "version", encabezado: "Versión", principal: true, celda: (s) => `v${s.version}` },
    { id: "del", encabezado: "Del", celda: (s) => fechaIsoATexto(s.desde) },
    { id: "al", encabezado: "Al", celda: (s) => fechaIsoATexto(s.hasta) },
    { id: "dias", encabezado: "Días", alinear: "right", celda: (s) => `${s.dias} de ${est?.diasDelMes ?? "—"}` },
    { id: "mensual", encabezado: "Mes completo", alinear: "right", celda: (s) => centavosAPesos(s.mensualCentavos) },
    { id: "proporcional", encabezado: "Le toca", alinear: "right", celda: (s) => centavosAPesos(s.proporcionalCentavos) },
  ];

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina incrustada={incrustada} titulo="Contratos por cuenta" descripcion={t("superadmin.costos.contrato.descripcion")} />

      {versiones && !versiones.disponible && (
        <Callout tone="warning" titulo={t("superadmin.costos.contrato.noDisponibleTitulo")}>
          {t("superadmin.costos.contrato.noDisponible")}
        </Callout>
      )}
      {error && (
        <Callout tone="danger" titulo="No se pudo completar la acción">
          {error}
        </Callout>
      )}
      {aviso && (
        <Callout tone="success" onDismiss={() => setAviso(null)}>
          {aviso}
        </Callout>
      )}

      {orgs.length === 0 ? (
        <EstadoVacio mensaje={t("superadmin.costos.sinCuentas")} />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect wrapperClassName="w-full sm:w-72" aria-label={t("superadmin.costos.cuenta")} value={orgId} onChange={(e) => setOrgId(e.target.value)}>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </NativeSelect>
          <Input type="month" className="w-auto" aria-label={t("superadmin.costos.contrato.mes")} value={mes} onChange={(e) => setMes(e.target.value)} />
          {disponible && org && (
            <Button className="sm:ml-auto" onClick={() => abrir("alta", null)}>
              Nuevo contrato
            </Button>
          )}
        </div>
      )}

      {disponible && org && (
        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.costos.contrato.estimado", { mes: mesLegible(mes) })}</CardTitle>
            <CardDescription>{t("superadmin.costos.contrato.estimadoNota")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {estimacion?.inconsistente && (
              <Callout tone="danger" titulo="Contrato inconsistente">
                {estimacion.inconsistente}
              </Callout>
            )}
            {est?.estado === "sin_contrato" && <EstadoVacio compacto titulo={t("superadmin.costos.contrato.sinContratoTitulo")} mensaje={t("superadmin.costos.contrato.sinContrato")} />}
            {est && est.estado === "estimado" && (
              <>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Dato etiqueta={t("superadmin.costos.contrato.fijo")} valor={centavosAPesos(est.recurrenteCentavos)} />
                  <Dato etiqueta={t("superadmin.costos.contrato.excedente")} valor={centavosAPesos(est.excedenteCentavos)} nota={est.excedenteCentavos === null ? t("superadmin.costos.contrato.excedenteSin") : undefined} />
                  <Dato etiqueta={t("superadmin.costos.contrato.total")} valor={centavosAPesos(est.totalCentavos)} nota={est.totalCentavos === null ? t("superadmin.costos.contrato.totalSin") : undefined} />
                </div>
                <p className="text-sm text-muted-foreground">
                  {t("superadmin.costos.contrato.uso", { sucursales: estimacion?.insumos?.sucursalesActivas ?? "—", bolsa: est.bolsaMinutos ?? "—", usados: est.minutosUsados ?? t("superadmin.costos.contrato.sinMedir") })}
                  {est.minutosExcedentes ? ` ${t("superadmin.costos.contrato.usoExtra", { n: est.minutosExcedentes, tarifa: centavosAPesos(est.tarifaExcedenteCentavosMinuto) })}` : ""}
                </p>
                {/* Un solo tramo que cubre el mes entero repite la mensualidad: la tabla solo aporta con mes parcial o cambio de condiciones. */}
                {(est.segmentos.length > 1 || est.segmentos.some((s) => s.dias !== est.diasDelMes)) && <DataTable etiqueta="Días de cada versión" columnas={colsSegmentos} filas={est.segmentos} obtenerId={(s) => String(s.version)} paginacion={false} />}
              </>
            )}
            {est?.estado === "estimado" && <ComoSeCalcula supuestos={est.supuestos} />}
          </CardContent>
        </Card>
      )}

      {disponible && org && (
        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.costos.contrato.historial")}</CardTitle>
          </CardHeader>
          <CardContent>
            {!versiones ? (
              <EstadoCargando etiqueta="Cargando el historial…" />
            ) : (
              <DataTable etiqueta={t("superadmin.costos.contrato.historial")} columnas={colsVersiones} filas={versiones.versiones} obtenerId={(v) => v.id} paginacion={paginacionSi(versiones.versiones, 10)} vacio={{ mensaje: t("superadmin.costos.contrato.historialVacio") }} />
            )}
          </CardContent>
        </Card>
      )}

      <FormDialog
        open={form !== null}
        onOpenChange={(open) => !open && !guardando && setForm(null)}
        titulo={form?.modo === "alta" ? `Nuevo contrato — ${org?.name ?? ""}` : `Cambiar condiciones — ${org?.name ?? ""}`}
        subtitulo={form?.modo === "alta" ? "Registra lo pactado con el cliente. Moneda: MXN." : "Se crea una versión nueva; la anterior queda intacta. No puede empezar antes del mes en curso."}
        anchoClase="max-w-2xl"
        onGuardar={() => void guardar()}
        guardando={guardando}
        textoBotonGuardar={form?.modo === "alta" ? "Registrar contrato" : "Guardar versión nueva"}
        bloquearCierre={guardando}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Vigente desde" required>
            <Input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
          </FormField>
          <FormField label="Vigente hasta (opcional)" hint="Vacío = sin fecha de fin.">
            <Input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
          </FormField>
          <FormField label="Mensualidad (MXN)" required>
            <Input inputMode="decimal" value={base} onChange={(e) => setBase(e.target.value)} placeholder="5900" />
          </FormField>
          <FormField label="Por sucursal adicional (MXN)" required>
            <Input inputMode="decimal" value={porSucursal} onChange={(e) => setPorSucursal(e.target.value)} placeholder="4000" />
          </FormField>
          <FormField label="Sucursales incluidas" required>
            <Input inputMode="numeric" value={incluidas} onChange={(e) => setIncluidas(e.target.value)} />
          </FormField>
          <FormField label="Minutos de voz incluidos al mes" required>
            <Input inputMode="numeric" value={bolsa} onChange={(e) => setBolsa(e.target.value)} />
          </FormField>
          <FormField label="Minuto extra (MXN)" required>
            <Input inputMode="decimal" value={excedente} onChange={(e) => setExcedente(e.target.value)} placeholder="3" />
          </FormField>
          <FormField label="Instalación (MXN)" hint="Se cobra aparte; no entra en el cálculo del mes.">
            <Input inputMode="decimal" value={instalacion} onChange={(e) => setInstalacion(e.target.value)} />
          </FormField>
          <FormField label="Descuento porcentual (%)">
            <Input inputMode="decimal" value={descuentoPct} onChange={(e) => setDescuentoPct(e.target.value)} />
          </FormField>
          <FormField label="Descuento fijo mensual (MXN)">
            <Input inputMode="decimal" value={descuentoFijo} onChange={(e) => setDescuentoFijo(e.target.value)} />
          </FormField>
        </div>
        <FormField label="Motivo (obligatorio, mínimo 20 caracteres)" required className="mt-3">
          <Textarea value={motivo} rows={3} maxLength={500} onChange={(e) => setMotivo(e.target.value)} />
        </FormField>
        {formError && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {formError}
          </p>
        )}
      </FormDialog>
    </PageContainer>
  );
}
