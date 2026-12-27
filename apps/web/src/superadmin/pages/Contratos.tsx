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
import { Button, Callout, Card, CardContent, CardDescription, CardHeader, CardTitle, DataTable, EstadoCargando, EstadoError, EstadoVacio, FormField, FormDialog, Input, NativeSelect, PageContainer, Rejilla, StatusBadge, Textarea, localeActivo, traductorActivo, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { comun } from "@atiende/ui/i18n/comun";
import { superadminComercial } from "@atiende/ui/i18n/superadmin/comercial";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { CampoFecha } from "@atiende/ui/plan/CampoFecha";
import { CampoMes } from "@atiende/ui/plan/CampoMes";
import { ContextoCambio, type CambioValor } from "../components/ContextoCambio.tsx";
import { TablaConsola } from "../components/TablaConsola.tsx";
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

/** Solicitud pendiente de adelantar el fin de un contrato (migración 0124). */
interface SolicitudFin {
  readonly id: string;
  readonly vigenteHasta: string;
  readonly motivo: string;
  readonly creadoPorCorreo: string | null;
  readonly creadoEnMs: number;
  readonly disponibleEnMs: number;
  readonly requiereSegundaPersona: boolean;
  readonly esSolicitante: boolean;
  readonly pideContrasena: boolean;
}

interface RespuestaVersiones {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly versiones: readonly Version[];
  readonly solicitudes?: readonly SolicitudFin[];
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
    throw new Error(body?.message ?? traductorActivo(superadminComercial)("superadmin.comercial.errSolicitud"));
  }
  return res.json() as Promise<T>;
}

const fechaHora = (ms: number) => new Date(ms).toLocaleString(localeActivo(), { dateStyle: "medium", timeStyle: "short" });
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
  const t = useT(comun, superadminComercial, superadminCostos);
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

  const [aprobando, setAprobando] = useState<SolicitudFin | null>(null);
  const [contrasena, setContrasena] = useState("");
  const [resolviendo, setResolviendo] = useState<string | null>(null);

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
      setError(t("superadmin.comercial.con.errCuentas"));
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
      setError(t("superadmin.comercial.con.errCarga"));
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
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(desde)) return setFormError(t("superadmin.comercial.con.vDesde"));
    if (hasta !== "" && hasta < desde) return setFormError(t("superadmin.comercial.con.vHasta"));
    if (baseC === undefined || porSucC === undefined || excC === undefined) return setFormError(t("superadmin.comercial.con.vMontos"));
    if (instC === undefined || descFijoC === undefined) return setFormError(t("superadmin.comercial.con.vMontos2"));
    if (bp === undefined) return setFormError(t("superadmin.comercial.con.vPct"));
    if (incl === undefined || bols === undefined) return setFormError(t("superadmin.comercial.con.vEnteros"));
    if (motivo.trim().length < 20) return setFormError(t("superadmin.comercial.vMotivo"));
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
        setAviso(t("superadmin.comercial.con.registrado"));
      } else {
        const r = await fetchJson<{ solicitudId?: string }>(apiBaseUrl, token, `/superadmin/contratos/${form.contractId}/enmiendas`, { method: "POST", body: JSON.stringify(cuerpo) });
        setAviso(t(r.solicitudId ? "superadmin.comercial.con.cambioPendiente" : "superadmin.comercial.con.cambiado"));
      }
      setForm(null);
      await cargarContrato();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t("superadmin.comercial.con.errGuardar"));
    } finally {
      setGuardando(false);
    }
  }

  async function resolver(s: SolicitudFin, accion: "aprobar" | "cancelar") {
    setResolviendo(s.id);
    setFormError(null);
    setError(null);
    try {
      await fetchJson(apiBaseUrl, token, `/superadmin/contratos/solicitudes/${s.id}/${accion}`, { method: "POST", body: JSON.stringify(accion === "aprobar" && s.pideContrasena ? { password: contrasena } : {}) });
      setAviso(t(accion === "aprobar" ? "superadmin.comercial.con.finAprobada" : "superadmin.comercial.con.finCancelada"));
      setAprobando(null);
      await cargarContrato();
    } catch (err) {
      const mensaje = err instanceof Error ? err.message : t("superadmin.comercial.con.errGuardar");
      if (accion === "aprobar") setFormError(mensaje);
      else setError(mensaje);
    } finally {
      setContrasena("");
      setResolviendo(null);
    }
  }

  if (error && !orgs) return <EstadoError mensaje={error} onReintentar={() => void cargarOrgs()} />;
  if (!orgs) return <EstadoCargando etiqueta={t("superadmin.comercial.con.cargando")} />;

  const est = estimacion?.estimacion ?? null;
  // Lo acordado hoy: la ultima version de cada contrato de la cuenta (casi siempre una).
  const vigentes = [...ultimas.values()];
  const sinContrato = versiones !== null && versiones.versiones.length === 0;
  const solicitudes = versiones?.solicitudes ?? [];
  const enmendada = form?.contractId ? ultimas.get(form.contractId) : undefined;
  const acorta = enmendada !== undefined && hasta !== "" && (enmendada.vigenteHasta === null || hasta < enmendada.vigenteHasta);
  const vigencia = (v: Version) => `${fechaIsoATexto(v.vigenteDesde)} → ${v.vigenteHasta === null ? t("superadmin.comercial.con.sinFin") : fechaIsoATexto(v.vigenteHasta)}`;
  const descuento = (v: Version) => [v.descuentoBp === 0 && v.descuentoFijoCentavos > 0 ? null : bpATexto(v.descuentoBp), v.descuentoFijoCentavos > 0 ? t("superadmin.comercial.con.descFijo", { monto: centavosAPesos(v.descuentoFijoCentavos) }) : null].filter(Boolean).join(" · ");

  /** Solo lo que cambia frente a la versión vigente; un campo a medio teclear no se compara. */
  const cambios: readonly CambioValor[] = enmendada
    ? (() => {
        const entero = (x: string) => (/^\d{1,9}$/u.test(x.trim()) ? Number(x.trim()) : undefined);
        const vacioCero = (x: string) => (x.trim() === "" ? 0 : pesosACentavos(x));
        const pesos = (c: number | undefined) => (c === undefined ? null : centavosAPesos(c));
        const texto = (n: number | undefined) => (n === undefined ? null : String(n));
        const pct = porcentajeABp(descuentoPct);
        const fin = (f: string | null) => (f === null || f === "" ? t("superadmin.comercial.con.sinFin") : fechaIsoATexto(f));
        const todos: CambioValor[] = [
          { id: "desde", etiqueta: t("superadmin.comercial.con.fDesde"), antes: fechaIsoATexto(enmendada.vigenteDesde), despues: desde ? fechaIsoATexto(desde) : null },
          { id: "hasta", etiqueta: t("superadmin.comercial.con.fHasta"), antes: fin(enmendada.vigenteHasta), despues: fin(hasta) },
          { id: "base", etiqueta: t("superadmin.comercial.mensualidad"), antes: pesos(enmendada.baseCentavos), despues: pesos(pesosACentavos(base)) },
          { id: "sucursal", etiqueta: t("superadmin.comercial.con.fSucursal"), antes: pesos(enmendada.porSucursalCentavos), despues: pesos(pesosACentavos(porSucursal)) },
          { id: "incluidas", etiqueta: t("superadmin.comercial.con.fIncluidas"), antes: String(enmendada.sucursalesIncluidas), despues: texto(entero(incluidas)) },
          { id: "bolsa", etiqueta: t("superadmin.comercial.con.fBolsa"), antes: String(enmendada.bolsaMinutos), despues: texto(entero(bolsa)) },
          { id: "minuto", etiqueta: t("superadmin.comercial.con.fMinuto"), antes: pesos(enmendada.excedenteCentavosMinuto), despues: pesos(pesosACentavos(excedente)) },
          { id: "instalacion", etiqueta: t("superadmin.comercial.con.fInstalacion"), antes: pesos(enmendada.instalacionCentavos), despues: pesos(vacioCero(instalacion)) },
          { id: "pct", etiqueta: t("superadmin.comercial.con.fPct"), antes: bpATexto(enmendada.descuentoBp), despues: pct === undefined ? null : bpATexto(pct) },
          { id: "fijo", etiqueta: t("superadmin.comercial.con.fFijo"), antes: pesos(enmendada.descuentoFijoCentavos), despues: pesos(vacioCero(descuentoFijo)) },
        ];
        return todos.filter((c) => c.despues !== null && c.despues !== c.antes);
      })()
    : [];

  const colsVersiones: readonly DataTableColumna<Version>[] = [
    {
      id: "version",
      encabezado: t("superadmin.comercial.con.version"),
      principal: true,
      celda: (v) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-foreground">v{v.version}</span>
          {ultimas.get(v.contractId)?.id === v.id && <StatusBadge tone="neutral">{t("superadmin.comercial.con.vigente")}</StatusBadge>}
          <span className="block w-full text-xs text-muted-foreground">{`${fechaIsoATexto(v.vigenteDesde)} → ${v.vigenteHasta === null ? t("superadmin.comercial.con.sinFin") : fechaIsoATexto(v.vigenteHasta)}`}</span>
        </span>
      ),
    },
    {
      id: "base",
      encabezado: t("superadmin.costos.contrato.fijo"),
      alinear: "right",
      celda: (v) => (
        <>
          {centavosAPesos(v.baseCentavos)}
          <span className="block text-xs text-muted-foreground">{t("superadmin.comercial.con.sucursalExtra", { monto: centavosAPesos(v.porSucursalCentavos) })}</span>
          <span className="block text-xs text-muted-foreground">{t("superadmin.comercial.con.nIncluidas", { count: v.sucursalesIncluidas })}</span>
        </>
      ),
    },
    {
      id: "voz",
      encabezado: t("superadmin.comercial.con.voz"),
      alinear: "right",
      celda: (v) => (
        <>
          {`${v.bolsaMinutos} min`}
          <span className="block text-xs text-muted-foreground">{t("superadmin.comercial.con.minutoExtra", { monto: centavosAPesos(v.excedenteCentavosMinuto) })}</span>
        </>
      ),
    },
    {
      id: "descuentos",
      encabezado: t("superadmin.comercial.con.descuentos"),
      alinear: "right",
      celda: (v) => (
        <>
          {v.descuentoBp === 0 && v.descuentoFijoCentavos > 0 ? null : bpATexto(v.descuentoBp)}
          {v.descuentoFijoCentavos > 0 && <span className="block">{t("superadmin.comercial.con.descFijo", { monto: centavosAPesos(v.descuentoFijoCentavos) })}</span>}
          <span className="block text-xs text-muted-foreground">{t("superadmin.comercial.con.instalacionDe", { monto: centavosAPesos(v.instalacionCentavos) })}</span>
        </>
      ),
    },
    {
      id: "quien",
      encabezado: t("superadmin.comercial.con.quien"),
      celda: (v) => (
        <span className="block md:min-w-[180px] md:max-w-[260px]">
          <span className="block [overflow-wrap:anywhere]" title={v.creadoPor}>{v.creadoPorCorreo ?? idCorto(v.creadoPor)}</span>
          <span className="block text-xs text-muted-foreground">{fechaHora(v.creadoEnMs)}</span>
          <span className="line-clamp-2 text-xs text-muted-foreground" title={v.motivo}>{v.motivo}</span>
        </span>
      ),
    },
  ];
  const colsSegmentos: readonly DataTableColumna<Segmento>[] = [
    { id: "version", encabezado: t("superadmin.comercial.con.version"), principal: true, celda: (s) => `v${s.version}` },
    { id: "del", encabezado: t("superadmin.comercial.con.del"), celda: (s) => fechaIsoATexto(s.desde) },
    { id: "al", encabezado: t("superadmin.comercial.con.al"), celda: (s) => fechaIsoATexto(s.hasta) },
    { id: "dias", encabezado: t("superadmin.comercial.con.dias"), alinear: "right", celda: (s) => t("superadmin.comercial.con.diasDe", { n: s.dias, total: est?.diasDelMes ?? "—" }) },
    { id: "mensual", encabezado: t("superadmin.comercial.con.mes"), alinear: "right", celda: (s) => centavosAPesos(s.mensualCentavos) },
    { id: "proporcional", encabezado: t("superadmin.comercial.con.toca"), alinear: "right", celda: (s) => centavosAPesos(s.proporcionalCentavos) },
  ];

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina incrustada={incrustada} titulo={t("superadmin.comercial.con.titulo")} descripcion={t("superadmin.costos.contrato.descripcion")} />

      {versiones && !versiones.disponible && (
        <Callout tone="warning" titulo={t("superadmin.costos.contrato.noDisponibleTitulo")}>
          {t("superadmin.costos.contrato.noDisponible")}
        </Callout>
      )}
      {error && (
        <Callout tone="danger" titulo={t("superadmin.comercial.errAccion")}>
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
          <CampoMes className="w-full sm:w-52" etiqueta={t("superadmin.costos.contrato.mes")} valor={mes} alCambiar={setMes} />
          {disponible && org && (
            <Button className="sm:ml-auto" onClick={() => abrir("alta", null)}>
              {t("superadmin.comercial.con.nuevo")}
            </Button>
          )}
        </div>
      )}

      {disponible && org && sinContrato && (
        <EstadoVacio
          imagen="archivo"
          titulo={t("superadmin.costos.contrato.historialVacio")}
          mensaje={t("superadmin.costos.contrato.sinContratoNota")}
        />
      )}

      {solicitudes.map((s) => {
        const enEspera = s.esSolicitante && !s.requiereSegundaPersona && s.disponibleEnMs > Date.now();
        const puedeAprobar = s.esSolicitante ? !s.requiereSegundaPersona && !enEspera : true;
        return (
          <Callout key={s.id} tone="warning" titulo={t("superadmin.comercial.con.finTitulo", { fecha: fechaIsoATexto(s.vigenteHasta) })}>
            <p className="m-0">{t("superadmin.comercial.con.finDe", { quien: s.creadoPorCorreo ?? "—", cuando: fechaHora(s.creadoEnMs), motivo: s.motivo })}</p>
            {s.esSolicitante && (
              <p className="m-0 mt-1">
                {s.requiereSegundaPersona ? t("superadmin.comercial.con.finEsperaOtro") : enEspera ? t("superadmin.comercial.con.finEsperaTiempo", { cuando: fechaHora(s.disponibleEnMs) }) : t("superadmin.comercial.con.finListo")}
              </p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              {puedeAprobar && (
                <Button
                  size="sm"
                  disabled={resolviendo !== null}
                  onClick={() => {
                    setFormError(null);
                    setContrasena("");
                    setAprobando(s);
                  }}
                >
                  {t("superadmin.comercial.con.finAprobar")}
                </Button>
              )}
              <Button variant="outline" size="sm" loading={resolviendo === s.id && aprobando === null} disabled={resolviendo !== null} onClick={() => void resolver(s, "cancelar")}>
                {t("superadmin.comercial.con.finCancelar")}
              </Button>
            </div>
          </Callout>
        );
      })}

      {disponible && org && !sinContrato && (
        <Rejilla cols="g2">
          {vigentes.map((v) => (
            <Card key={v.id}>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                <CardTitle>
                  {t("superadmin.costos.contrato.vigente")} <span className="font-normal text-muted-foreground">v{v.version}</span>
                </CardTitle>
                <Button variant="outline" size="sm" aria-label={`${t("superadmin.comercial.con.cambiar")}: v${v.version}`} onClick={() => abrir("enmienda", v.contractId)}>
                  {t("superadmin.comercial.con.cambiar")}
                </Button>
              </CardHeader>
              <CardContent>
                <dl className="kv" data-testid="contrato-vigente">
                  <dt>{t("superadmin.costos.contrato.fijo")}</dt>
                  <dd>{centavosAPesos(v.baseCentavos)}</dd>
                  <dt>{t("superadmin.comercial.con.fSucursal")}</dt>
                  <dd>{centavosAPesos(v.porSucursalCentavos)}</dd>
                  <dt>{t("superadmin.comercial.con.fIncluidas")}</dt>
                  <dd>{v.sucursalesIncluidas}</dd>
                  <dt>{t("superadmin.comercial.con.fBolsa")}</dt>
                  <dd>{v.bolsaMinutos}</dd>
                  <dt>{t("superadmin.comercial.con.fMinuto")}</dt>
                  <dd>{centavosAPesos(v.excedenteCentavosMinuto)}</dd>
                  <dt>{t("superadmin.comercial.con.fInstalacion")}</dt>
                  <dd>{centavosAPesos(v.instalacionCentavos)}</dd>
                  <dt>{t("superadmin.costos.contrato.descuento")}</dt>
                  <dd>{descuento(v)}</dd>
                  <dt>{t("superadmin.costos.contrato.desde")}</dt>
                  <dd>{vigencia(v)}</dd>
                </dl>
              </CardContent>
            </Card>
          ))}
          <Card>
            <CardHeader>
              <CardTitle>{t("superadmin.costos.contrato.estimado", { mes: mesLegible(mes) })}</CardTitle>
              <CardDescription>{t("superadmin.costos.contrato.estimadoNota")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {estimacion?.inconsistente && (
                <Callout tone="danger" titulo={t("superadmin.comercial.con.inconsistente")}>
                  {estimacion.inconsistente}
                </Callout>
              )}
              {est?.estado === "sin_contrato" && <EstadoVacio compacto titulo={t("superadmin.costos.contrato.sinContratoTitulo")} mensaje={t("superadmin.costos.contrato.sinContrato")} />}
              {est && est.estado === "estimado" && (
                <>
                  <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
                    <Dato etiqueta={t("superadmin.costos.contrato.fijo")} valor={centavosAPesos(est.recurrenteCentavos)} />
                    <Dato etiqueta={t("superadmin.costos.contrato.excedente")} valor={centavosAPesos(est.excedenteCentavos)} nota={est.excedenteCentavos === null ? t("superadmin.costos.contrato.excedenteSin") : undefined} />
                    <Dato etiqueta={t("superadmin.costos.contrato.total")} valor={centavosAPesos(est.totalCentavos)} nota={est.totalCentavos === null ? t("superadmin.costos.contrato.totalSin") : undefined} />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {t("superadmin.costos.contrato.uso", { sucursales: estimacion?.insumos?.sucursalesActivas ?? "—", bolsa: est.bolsaMinutos ?? "—", usados: est.minutosUsados ?? t("superadmin.costos.contrato.sinMedir") })}
                    {est.minutosExcedentes ? ` ${t("superadmin.costos.contrato.usoExtra", { n: est.minutosExcedentes, tarifa: centavosAPesos(est.tarifaExcedenteCentavosMinuto) })}` : ""}
                  </p>
                  {/* Un solo tramo que cubre el mes entero repite la mensualidad: la tabla solo aporta con mes parcial o cambio de condiciones. */}
                  {(est.segmentos.length > 1 || est.segmentos.some((s) => s.dias !== est.diasDelMes)) && <DataTable etiqueta={t("superadmin.comercial.con.diasVersion")} columnas={colsSegmentos} filas={est.segmentos} obtenerId={(s) => String(s.version)} paginacion={false} />}
                </>
              )}
              {est?.estado === "estimado" && <ComoSeCalcula supuestos={est.supuestos} />}
            </CardContent>
          </Card>
        </Rejilla>
      )}

      {disponible && org && !sinContrato && (
        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.costos.contrato.versiones")}</CardTitle>
          </CardHeader>
          <CardContent>
            {!versiones ? (
              <EstadoCargando etiqueta={t("superadmin.comercial.con.cargandoHistorial")} />
            ) : (
              <TablaConsola telefono={(v) => ({ titulo: `v${v.version} · ${centavosAPesos(v.baseCentavos)}`, marca: ultimas.get(v.contractId)?.id === v.id ? <StatusBadge tone="neutral">{t("superadmin.comercial.con.vigente")}</StatusBadge> : null, sub: [vigencia(v), v.creadoPorCorreo ?? idCorto(v.creadoPor), v.motivo].join(" · ") })} etiqueta={t("superadmin.costos.contrato.historial")} columnas={colsVersiones} filas={versiones.versiones} obtenerId={(v) => v.id} paginacion={paginacionSi(versiones.versiones, 10)} vacio={{ mensaje: t("superadmin.costos.contrato.historialVacio") }} />
            )}
          </CardContent>
        </Card>
      )}

      <FormDialog
        open={form !== null}
        onOpenChange={(open) => !open && !guardando && setForm(null)}
        titulo={t(form?.modo === "alta" ? "superadmin.comercial.con.nuevoDe" : "superadmin.comercial.con.cambiarDe", { cuenta: org?.name ?? "" })}
        subtitulo={form?.modo === "alta" ? t("superadmin.comercial.con.subAlta") : t("superadmin.comercial.con.subCambio")}
        contexto={
          enmendada ? (
            <section aria-label={t("superadmin.comercial.con.antesDespues")}>
              <h3 className="mb-2 text-sm font-semibold">{t("superadmin.comercial.con.antesDespues")}</h3>
              {cambios.length > 0 ? <ContextoCambio cambios={cambios} /> : <p className="text-muted-foreground">{t("superadmin.comercial.con.sinCambios")}</p>}
            </section>
          ) : undefined
        }
        anchoClase="max-w-3xl"
        onGuardar={() => void guardar()}
        guardando={guardando}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setForm(null)} disabled={guardando}>
              {t("comun.cancelar")}
            </Button>
            <Button type="submit" loading={guardando}>
              {form?.modo === "alta" ? t("superadmin.comercial.con.registrar") : t("superadmin.comercial.con.guardarVersion")}
            </Button>
          </>
        }
        bloquearCierre={guardando}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label={t("superadmin.comercial.con.fDesde")} required>
            <CampoFecha etiqueta={t("superadmin.comercial.con.fDesde")} valor={desde || null} alCambiar={(d) => setDesde(d ?? "")} />
          </FormField>
          <FormField label={t("superadmin.comercial.con.fHasta")} hint={t(acorta ? "superadmin.comercial.con.fHastaAcorta" : "superadmin.comercial.con.fHastaNota")}>
            <CampoFecha etiqueta={t("superadmin.comercial.con.fHasta")} valor={hasta || null} min={desde || undefined} borrable alCambiar={(d) => setHasta(d ?? "")} />
          </FormField>
          <FormField label={t("superadmin.comercial.mensualidad")} required>
            <Input inputMode="decimal" value={base} onChange={(e) => setBase(e.target.value)} placeholder="5900" />
          </FormField>
          <FormField label={t("superadmin.comercial.con.fSucursal")} required>
            <Input inputMode="decimal" value={porSucursal} onChange={(e) => setPorSucursal(e.target.value)} placeholder="4000" />
          </FormField>
          <FormField label={t("superadmin.comercial.con.fIncluidas")} required>
            <Input inputMode="numeric" value={incluidas} onChange={(e) => setIncluidas(e.target.value)} />
          </FormField>
          <FormField label={t("superadmin.comercial.con.fBolsa")} required>
            <Input inputMode="numeric" value={bolsa} onChange={(e) => setBolsa(e.target.value)} />
          </FormField>
          <FormField label={t("superadmin.comercial.con.fMinuto")} required>
            <Input inputMode="decimal" value={excedente} onChange={(e) => setExcedente(e.target.value)} placeholder="3" />
          </FormField>
          <FormField label={t("superadmin.comercial.con.fInstalacion")} hint={t("superadmin.comercial.con.fInstalacionNota")}>
            <Input inputMode="decimal" value={instalacion} onChange={(e) => setInstalacion(e.target.value)} />
          </FormField>
          <FormField label={t("superadmin.comercial.con.fPct")}>
            <Input inputMode="decimal" value={descuentoPct} onChange={(e) => setDescuentoPct(e.target.value)} />
          </FormField>
          <FormField label={t("superadmin.comercial.con.fFijo")}>
            <Input inputMode="decimal" value={descuentoFijo} onChange={(e) => setDescuentoFijo(e.target.value)} />
          </FormField>
        </div>
        <FormField label={t("superadmin.comercial.fMotivo")} required className="mt-3">
          <Textarea value={motivo} rows={3} maxLength={500} onChange={(e) => setMotivo(e.target.value)} />
        </FormField>
        {formError && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {formError}
          </p>
        )}
      </FormDialog>

      <FormDialog
        open={aprobando !== null}
        onOpenChange={(open) => !open && resolviendo === null && setAprobando(null)}
        titulo={t("superadmin.comercial.con.finConfirmar", { fecha: aprobando ? fechaIsoATexto(aprobando.vigenteHasta) : "" })}
        subtitulo={t("superadmin.comercial.con.finConfirmarNota")}
        onGuardar={() => aprobando && void resolver(aprobando, "aprobar")}
        guardando={resolviendo !== null}
        textoBotonGuardar={t("superadmin.comercial.con.finAprobar")}
        bloquearCierre={resolviendo !== null}
      >
        {aprobando?.pideContrasena && (
          <FormField label={t("superadmin.comercial.con.finContrasena")} required>
            <Input type="password" autoComplete="current-password" value={contrasena} onChange={(e) => setContrasena(e.target.value)} />
          </FormField>
        )}
        {formError && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {formError}
          </p>
        )}
      </FormDialog>
    </PageContainer>
  );
}
