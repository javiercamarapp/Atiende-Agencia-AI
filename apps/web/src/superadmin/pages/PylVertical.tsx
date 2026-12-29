// P&L por vertical y por cliente (SA-29) con comparativo mes contra mes, movimiento de MRR por
// vertical (SA-05), captura de la infraestructura compartida y exportacion CSV. Backend real:
// GET /superadmin/pyl, GET /superadmin/pyl/export.csv y PUT /superadmin/pyl/infra
// (apps/api/src/routes/superadmin-pyl.ts; formulas en packages/billing/src/pyl.ts).
//
// REGLA DE LA CASA: nunca una cifra inventada. Lo que no tiene fuente (ingreso de una organizacion
// sin plan o sin precio, costo sin tipo de cambio, margen bruto sin infra capturada, movimiento de
// MRR sin foto previa) se muestra como «—» con su razon, jamas como cero.
import { Fragment, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Download, Percent, ChartColumn, Coins, Banknote } from "@atiende/ui/iconos";
import { Button, Callout, Card, CardContent, CardDescription, CardHeader, CardTitle, Cascada, DataTable, EstadoCargando, EstadoError, EstadoVacio, Input, Label, PageContainer, Plegado, Rejilla, formatMoney, useT, conPct } from "@atiende/ui";
import type { DataTableColumna, Traductor } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { CampoMes } from "@atiende/ui/plan/CampoMes";
import { textoBoton } from "../../lib/textos-comunes.ts";
import { mensajeAviso } from "../lib/avisos.ts";
import { CifraConsola } from "../components/CifraConsola.tsx";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { ComoSeCalcula } from "../components/ComoSeCalcula.tsx";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import { mesLegible, paginacionSi } from "../lib/nombres-plataforma.ts";
import { NOMBRE_VERTICAL } from "../lib/organizaciones.ts";
import { fetchConStepUp } from "../lib/stepup.ts";

interface Cogs {
  readonly llm: number;
  readonly voz: number;
  readonly whatsapp: number;
  readonly telefonia: number;
  readonly otros: number;
}
interface Agregado {
  readonly clave: string;
  readonly organizaciones: number;
  readonly organizacionesConIngreso: number;
  readonly organizacionesSinIngreso: number;
  readonly ingresoMxn: number;
  readonly cogs: Cogs | null;
  readonly cogsDirectoMxn: number | null;
  readonly infraMxn: number | null;
  readonly costoSinIngresoMxn: number | null;
  readonly contribucionMxn: number | null;
  readonly contribucionPct: number | null;
  readonly margenBrutoMxn: number | null;
  readonly margenBrutoPct: number | null;
}
interface FilaCliente {
  readonly organizationId: string;
  readonly nombre: string;
  readonly vertical: string;
  readonly ingresoMxn: number | null;
  readonly ingresoRazon: "sin_plan" | "precio_no_configurado" | "sin_foto_del_mes" | null;
  readonly cogs: Cogs | null;
  readonly cogsDirectoMxn: number | null;
  readonly infraMxn: number | null;
  readonly contribucionMxn: number | null;
  readonly contribucionPct: number | null;
  readonly margenBrutoMxn: number | null;
  readonly margenBrutoPct: number | null;
}
interface Variacion {
  readonly actual: number | null;
  readonly previo: number | null;
  readonly deltaMxn: number | null;
  readonly deltaPct: number | null;
}
interface ComparativoAgregado {
  readonly clave: string;
  readonly ingreso: Variacion;
  readonly cogsDirecto: Variacion;
  readonly contribucion: Variacion;
  readonly margenBruto: Variacion;
}
type Infra =
  | { readonly disponible: true; readonly totalMxn: number; readonly sinAsignarMxn: number; readonly conceptos: ReadonlyArray<{ readonly concepto: string; readonly montoMxn: number }> }
  | { readonly disponible: false; readonly razon: "sin_infra_capturada" };
interface Nrr {
  readonly disponible: boolean;
  readonly mrrInicialMxn?: number;
  readonly expansionMxn?: number;
  readonly contraccionMxn?: number;
  readonly churnMxn?: number;
  readonly nuevoMxn?: number;
  readonly nrrPct?: number | null;
  readonly razon?: string;
}
interface Respuesta {
  readonly disponible: boolean;
  readonly mes: string;
  readonly mesPrevio?: string;
  readonly mensaje?: string;
  readonly tipoCambio?: { readonly mxnPorUsd: number; readonly fecha: string | null; readonly fuente: string | null } | null;
  readonly infraCapturaDisponible?: boolean;
  readonly pyl?: { readonly infra: Infra; readonly total: Agregado; readonly porVertical: readonly Agregado[]; readonly porCliente: readonly FilaCliente[] };
  readonly comparativo?: { readonly total: ComparativoAgregado; readonly porVertical: readonly ComparativoAgregado[] };
  readonly movimientoMrr?: { readonly disponible: true; readonly porVertical: ReadonlyArray<{ readonly vertical: string; readonly nrr: Nrr }> } | { readonly disponible: false; readonly razon: string };
  readonly supuestos?: readonly string[];
}

const mxn = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n < 0 ? "−" : ""}$${formatMoney(Math.abs(n))}`);
const pct = (n: number | null | undefined) => (n === null || n === undefined ? "—" : conPct(n.toFixed(1)));
/** Los cinco montos de la cascada, solo si existen y cuadran al peso; si no, no se dibuja (seria una barra que miente). */
export function pasosCascada(x: Pick<Agregado, "ingresoMxn" | "cogsDirectoMxn" | "contribucionMxn" | "infraMxn" | "margenBrutoMxn">): readonly [number, number, number, number, number] | null {
  const { ingresoMxn: ingreso, cogsDirectoMxn: costo, contribucionMxn: contribucion, infraMxn: infra, margenBrutoMxn: bruto } = x;
  if (ingreso === null || costo === null || contribucion === null || infra === null || bruto === null) return null;
  if (Math.abs(ingreso - costo - contribucion) > 1 || Math.abs(contribucion - infra - bruto) > 1) return null;
  return [ingreso, costo, contribucion, infra, bruto];
}

const mesActual = () => new Date().toISOString().slice(0, 7);

function delta(v: Variacion): string {
  if (v.deltaMxn === null) return "—";
  const signo = v.deltaMxn > 0 ? "+" : "";
  return v.deltaPct === null ? `${signo}${mxn(v.deltaMxn)}` : `${signo}${mxn(v.deltaMxn)} (${signo}${conPct(v.deltaPct.toFixed(1))})`;
}

async function request(apiBaseUrl: string, token: string, path: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}) };
  return fetchConStepUp(apiBaseUrl, token, `${apiBaseUrl.replace(/\/$/, "")}${path}`, { ...init, headers });
}

const CATEGORIAS = ["llm", "voz", "whatsapp", "telefonia", "otros"] as const;

interface ConCostos {
  readonly cogs: Cogs | null;
  readonly cogsDirectoMxn: number | null;
  readonly infraMxn: number | null;
  readonly contribucionMxn: number | null;
  readonly contribucionPct: number | null;
  readonly margenBrutoMxn: number | null;
  readonly margenBrutoPct: number | null;
}

/** «IA $80.00 · Voz $12.00»: solo lo que costo algo. */
function desglose(t: Traductor, c: Cogs | null): string {
  if (!c) return "";
  return CATEGORIAS.filter((k) => c[k] > 0)
    .map((k) => `${t(`superadmin.costos.margen.cat.${k}`)} ${mxn(c[k])}`)
    .join(" · ");
}

const columnasCostos = <T extends ConCostos>(t: Traductor): DataTableColumna<T>[] => [
  {
    id: "costo",
    encabezado: t("superadmin.costos.pyl.costo"),
    alinear: "right",
    celda: (f) => (
      <>
        {mxn(f.cogsDirectoMxn)}
        <span className="block text-xs text-muted-foreground">{desglose(t, f.cogs)}</span>
      </>
    ),
  },
  { id: "contrib", encabezado: t("superadmin.costos.pyl.contribucion"), alinear: "right", celda: (f) => (f.contribucionMxn === null ? "—" : `${mxn(f.contribucionMxn)} (${pct(f.contribucionPct)})`) },
  { id: "infra", encabezado: t("superadmin.costos.pyl.servidores"), alinear: "right", celda: (f) => mxn(f.infraMxn) },
  { id: "bruto", encabezado: t("superadmin.costos.pyl.bruto"), alinear: "right", celda: (f) => (f.margenBrutoMxn === null ? "—" : `${mxn(f.margenBrutoMxn)} (${pct(f.margenBrutoPct)})`) },
];

export function SuperAdminPylVerticalPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de Costos y facturación: sin h1 propio (el titulo lo pone la pagina contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminCostos);
  const [mes, setMes] = useState(mesActual());
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [exportando, setExportando] = useState(false);

  const [concepto, setConcepto] = useState("");
  const [montoInfra, setMontoInfra] = useState("");
  const [nota, setNota] = useState("");
  const [infraError, setInfraError] = useState<string | null>(null);
  const [infraEnviando, setInfraEnviando] = useState(false);

  async function cargar() {
    setError(null);
    try {
      const res = await request(apiBaseUrl, token, `/superadmin/pyl?mes=${encodeURIComponent(mes)}`);
      if (!res.ok) throw new Error("fallo");
      setDatos((await res.json()) as Respuesta);
    } catch {
      setError(mensajeAviso("resultados"));
    }
  }

  useEffect(() => {
    setDatos(null);
    setAviso(null);
    void cargar();
  }, [apiBaseUrl, token, mes]);

  async function exportar(nivel: "vertical" | "cliente") {
    setAviso(null);
    setExportando(true);
    try {
      const res = await request(apiBaseUrl, token, `/superadmin/pyl/export.csv?mes=${encodeURIComponent(mes)}&nivel=${nivel}`);
      if (!res.ok) throw new Error("fallo");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `pyl-${nivel}-${mes}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setAviso(mensajeAviso("csv"));
    } finally {
      setExportando(false);
    }
  }

  async function guardarInfra(e: FormEvent) {
    e.preventDefault();
    const valor = Number(montoInfra);
    if (concepto.trim().length < 2) return setInfraError(mensajeAviso("concepto"));
    if (montoInfra.trim() === "" || !Number.isFinite(valor) || valor < 0) return setInfraError(mensajeAviso("monto"));
    setInfraEnviando(true);
    setInfraError(null);
    try {
      const res = await request(apiBaseUrl, token, "/superadmin/pyl/infra", { method: "PUT", body: JSON.stringify({ mes, concepto: concepto.trim(), montoMxn: valor, ...(nota.trim() ? { nota: nota.trim() } : {}) }) });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? mensajeAviso("guardar"));
      }
      setConcepto("");
      setMontoInfra("");
      setNota("");
      setAviso(t("superadmin.costos.pyl.infraGuardada"));
      await cargar();
    } catch (err) {
      setInfraError(err instanceof Error ? err.message : mensajeAviso("guardar"));
    } finally {
      setInfraEnviando(false);
    }
  }

  if (error && !datos) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!datos) return <EstadoCargando />;

  const p = datos.pyl;
  const c = datos.comparativo;
  const pasos = p ? pasosCascada(p.total) : null;
  const sinIngreso = (n: number) => (n === 1 ? t("superadmin.costos.pyl.sinIngresoUna") : t("superadmin.costos.pyl.sinIngreso", { n }));
  const colsGiro: readonly DataTableColumna<Agregado>[] = [
    { id: "giro", encabezado: t("superadmin.costos.pyl.giro"), principal: true, celda: (f) => <span className="font-medium text-foreground">{NOMBRE_VERTICAL[f.clave] ?? f.clave}</span> },
    { id: "cuentas", encabezado: t("superadmin.costos.pyl.clientes"), alinear: "right", celda: (f) => f.organizaciones },
    { id: "ingreso", encabezado: t("superadmin.costos.pyl.ingreso"), alinear: "right", celda: (f) => (f.organizacionesConIngreso === 0 ? "—" : mxn(f.ingresoMxn)) },
    ...columnasCostos<Agregado>(t),
  ];
  const colsCuenta: readonly DataTableColumna<FilaCliente>[] = [
    { id: "cuenta", encabezado: t("superadmin.costos.cuenta"), principal: true, celda: (f) => <span className="font-medium text-foreground">{f.nombre}</span> },
    {
      id: "ingreso",
      encabezado: t("superadmin.costos.pyl.ingreso"),
      alinear: "right",
      celda: (f) => (f.ingresoMxn !== null ? mxn(f.ingresoMxn) : f.ingresoRazon === "sin_plan" ? `— ${t("superadmin.costos.margen.sinPlan")}` : f.ingresoRazon === "precio_no_configurado" ? `— ${t("superadmin.costos.margen.sinPrecio")}` : "—"),
    },
    ...columnasCostos<FilaCliente>(t),
  ];
  const filasComparativo = c
    ? [
        { id: "ingreso", nombre: t("superadmin.costos.pyl.ingreso"), v: c.total.ingreso },
        { id: "costo", nombre: t("superadmin.costos.pyl.costo"), v: c.total.cogsDirecto },
        { id: "contribucion", nombre: t("superadmin.costos.pyl.contribucion"), v: c.total.contribucion },
        { id: "bruto", nombre: t("superadmin.costos.pyl.bruto"), v: c.total.margenBruto },
      ]
    : [];
  const colsComparativo: readonly DataTableColumna<(typeof filasComparativo)[number]>[] = [
    { id: "concepto", encabezado: t("superadmin.costos.pyl.concepto"), principal: true, celda: (f) => <span className="font-medium text-foreground">{f.nombre}</span> },
    { id: "actual", encabezado: t("superadmin.costos.pyl.esteMes"), alinear: "right", celda: (f) => mxn(f.v.actual) },
    { id: "previo", encabezado: t("superadmin.costos.pyl.mesPrevio"), alinear: "right", celda: (f) => mxn(f.v.previo) },
    { id: "cambio", encabezado: t("superadmin.costos.pyl.cambio"), alinear: "right", celda: (f) => delta(f.v) },
  ];
  const mrr = datos.movimientoMrr;
  type FilaMrr = { readonly vertical: string; readonly nrr: Nrr };
  const monto = (id: string, titulo: string, de: (n: Nrr) => number | undefined): DataTableColumna<FilaMrr> => ({ id, encabezado: titulo, alinear: "right", celda: (f) => (f.nrr.disponible ? mxn(de(f.nrr)) : "—") });
  const colsMrr: readonly DataTableColumna<FilaMrr>[] = [
    { id: "giro", encabezado: t("superadmin.costos.pyl.giro"), principal: true, celda: (f) => <span className="font-medium text-foreground">{NOMBRE_VERTICAL[f.vertical] ?? f.vertical}</span> },
    { id: "nrr", encabezado: t("superadmin.costos.pyl.retencion"), alinear: "right", celda: (f) => (f.nrr.disponible ? pct(f.nrr.nrrPct) : "—") },
    monto("nuevo", t("superadmin.costos.pyl.nuevos"), (n) => n.nuevoMxn),
    monto("exp", t("superadmin.costos.pyl.expansion"), (n) => n.expansionMxn),
    monto("con", t("superadmin.costos.pyl.contraccion"), (n) => n.contraccionMxn),
    monto("churn", t("superadmin.costos.pyl.bajas"), (n) => n.churnMxn),
  ];

  const comparativo = (
    <Card className={pasos ? undefined : "xl:col-span-2"}>
      <CardHeader>
        <CardTitle>{t("superadmin.costos.pyl.comparativo", { mes: datos.mesPrevio ? mesLegible(datos.mesPrevio) : "—" })}</CardTitle>
      </CardHeader>
      <CardContent>
        <TablaConsola telefono={(f) => ({ titulo: f.nombre, sub: `${t("superadmin.costos.pyl.mesPrevio")}: ${mxn(f.v.previo)} · ${t("superadmin.costos.pyl.cambio")}: ${delta(f.v)}`, fin: mxn(f.v.actual) })} etiqueta={t("superadmin.costos.pyl.comparativo", { mes: datos.mesPrevio ? mesLegible(datos.mesPrevio) : "—" })} columnas={colsComparativo} filas={filasComparativo} obtenerId={(f) => f.id} paginacion={false} />
      </CardContent>
    </Card>
  );

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina
        incrustada={incrustada}
        titulo={t("superadmin.costos.pyl.titulo")}
        descripcion={t("superadmin.costos.pyl.descripcion")}
        acciones={
          <div className="flex flex-wrap items-center gap-2">
            <CampoMes id="pyl-mes" etiqueta={t("superadmin.costos.mes")} className="w-52" valor={mes} max={mesActual()} alCambiar={setMes} />
            {datos.disponible && (
              <>
                <Button variant="outline" disabled={exportando} onClick={() => void exportar("vertical")}>
                  <Download strokeWidth={1.75} />
                  {t("superadmin.costos.pyl.csvGiro")}
                </Button>
                <Button variant="outline" disabled={exportando} onClick={() => void exportar("cliente")}>
                  <Download strokeWidth={1.75} />
                  {t("superadmin.costos.pyl.csvCuenta")}
                </Button>
              </>
            )}
          </div>
        }
      />

      {aviso && (
        <p role="status" className="text-sm text-muted-foreground">
          {aviso}
        </p>
      )}

      {!datos.disponible || !p || !c ? (
        <EstadoVacio imagen="grafica" titulo={t("superadmin.costos.pyl.noDisponibleTitulo")} mensaje={t("superadmin.costos.pyl.noDisponible")} />
      ) : (
        <>
          {datos.tipoCambio === null && <Callout tone="warning">{t("superadmin.costos.pyl.sinCambio")}</Callout>}
          {pasos ? null : (
            <div className="kpis">
              <CifraConsola icono={Banknote} etiqueta={t("superadmin.costos.pyl.ingreso")} valor={mxn(p.total.ingresoMxn)} nota={p.total.organizacionesSinIngreso > 0 ? sinIngreso(p.total.organizacionesSinIngreso) : t("superadmin.costos.pyl.vsPrevio", { delta: delta(c.total.ingreso) })} />
              <CifraConsola icono={Coins} etiqueta={t("superadmin.costos.pyl.costo")} valor={p.total.cogsDirectoMxn === null ? null : mxn(p.total.cogsDirectoMxn)} nota={t("superadmin.costos.pyl.vsPrevio", { delta: delta(c.total.cogsDirecto) })} sinDato={t("superadmin.costos.pyl.faltaCambio")} />
              <CifraConsola icono={Percent} etiqueta={t("superadmin.costos.pyl.contribucion")} valor={p.total.contribucionPct === null ? null : pct(p.total.contribucionPct)} nota={p.total.contribucionMxn === null ? undefined : mxn(p.total.contribucionMxn)} sinDato={t("superadmin.costos.pyl.faltaCambioIngreso")} />
              <CifraConsola icono={ChartColumn} etiqueta={t("superadmin.costos.pyl.bruto")} valor={p.total.margenBrutoPct === null ? null : pct(p.total.margenBrutoPct)} nota={p.total.margenBrutoMxn === null ? undefined : mxn(p.total.margenBrutoMxn)} sinDato={t(p.infra.disponible ? "superadmin.costos.pyl.faltaCambioIngreso" : "superadmin.costos.pyl.faltaInfra")} />
            </div>
          )}
          <Rejilla cols="g2">
            {pasos ? (
              <Card>
                <CardHeader>
                  <CardTitle>{t("superadmin.costos.pyl.cascada")}</CardTitle>
                  <CardDescription>
                    {[t("superadmin.costos.pyl.cascadaNota", { pct: pct(p.total.margenBrutoPct) }), p.total.organizacionesSinIngreso > 0 ? `${sinIngreso(p.total.organizacionesSinIngreso)}.` : null].filter(Boolean).join(" ")}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Cascada
                    formato={(v) => mxn(v)}
                    pasos={[
                      { etiqueta: t("superadmin.costos.pyl.ingreso"), valor: pasos[0], tipo: "total" },
                      { etiqueta: t("superadmin.costos.pyl.costo"), valor: pasos[1], tipo: "resta" },
                      { etiqueta: t("superadmin.costos.pyl.contribucion"), valor: pasos[2], tipo: "total" },
                      { etiqueta: t("superadmin.costos.pyl.servidores"), valor: pasos[3], tipo: "resta" },
                      { etiqueta: t("superadmin.costos.pyl.bruto"), valor: pasos[4], tipo: "total" },
                    ]}
                  />
                </CardContent>
              </Card>
            ) : null}
            {comparativo}
          </Rejilla>

          <Card>
            <CardHeader>
              <CardTitle>{t("superadmin.costos.pyl.porCuenta")}</CardTitle>
            </CardHeader>
            <CardContent>
              <TablaConsola telefono={(f) => ({ titulo: f.nombre, sub: `${t("superadmin.costos.pyl.ingreso")}: ${mxn(f.ingresoMxn)} · ${t("superadmin.costos.pyl.costo")}: ${mxn(f.cogsDirectoMxn)}`, fin: f.margenBrutoMxn === null ? "—" : `${mxn(f.margenBrutoMxn)} (${pct(f.margenBrutoPct)})` })} etiqueta={t("superadmin.costos.pyl.porCuenta")} columnas={colsCuenta} filas={p.porCliente} obtenerId={(f) => f.organizationId} paginacion={paginacionSi(p.porCliente, 15)} vacio={{ mensaje: t("superadmin.costos.pyl.porCuentaVacio") }} />
              {p.total.costoSinIngresoMxn !== null && p.total.costoSinIngresoMxn > 0 && <p className="mt-2 text-xs text-muted-foreground">{t("superadmin.costos.pyl.fueraMargen", { monto: mxn(p.total.costoSinIngresoMxn) })}</p>}
            </CardContent>
          </Card>

          {/* Con un solo giro (restaurantes) este corte repite las tarjetas de arriba. */}
          {p.porVertical.length > 1 && (
            <Card>
              <CardHeader>
                <CardTitle>{t("superadmin.costos.pyl.porGiro")}</CardTitle>
              </CardHeader>
              <CardContent>
                <DataTable etiqueta={t("superadmin.costos.pyl.porGiro")} columnas={colsGiro} filas={p.porVertical} obtenerId={(f) => f.clave} paginacion={false} />
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>{t("superadmin.costos.pyl.movimiento")}</CardTitle>
            </CardHeader>
            <CardContent>
              {!mrr || !mrr.disponible ? (
                <p role="note" className="text-sm text-muted-foreground">
                  {mrr?.razon === "sin_foto_previa" ? t("superadmin.costos.pyl.movSinPrevio") : mrr?.razon === "sin_foto_del_mes" ? t("superadmin.costos.pyl.movSinMes") : t("superadmin.costos.pyl.sinDatos")}
                </p>
              ) : (
                <DataTable etiqueta={t("superadmin.costos.pyl.movimiento")} filas={mrr.porVertical} obtenerId={(f) => f.vertical} paginacion={false} columnas={colsMrr} />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="py-1.5">
              <Plegado titulo={t("superadmin.costos.pyl.infra")} valor={p.infra.disponible ? mxn(p.infra.totalMxn) : undefined} falta={p.infra.disponible ? undefined : t("superadmin.costos.pyl.infraFalta")} abierto={!p.infra.disponible}>
                <div className="flex flex-col gap-3">
                  <p className="text-ui text-muted-foreground">{t(p.infra.disponible ? "superadmin.costos.pyl.infraNota" : "superadmin.costos.pyl.infraVacio")}</p>
                  {p.infra.disponible && (
                    <dl className="kv max-w-md">
                      {p.infra.conceptos.map((i) => (
                        <Fragment key={i.concepto}>
                          <dt>{i.concepto}</dt>
                          <dd>{mxn(i.montoMxn)}</dd>
                        </Fragment>
                      ))}
                      <dt>{t("superadmin.costos.pyl.infraTotal")}</dt>
                      <dd>{mxn(p.infra.totalMxn)}</dd>
                      {p.infra.sinAsignarMxn > 0 && (
                        <>
                          <dt>{t("superadmin.costos.pyl.infraSinAsignar")}</dt>
                          <dd>{mxn(p.infra.sinAsignarMxn)}</dd>
                        </>
                      )}
                    </dl>
                  )}
                  {datos.infraCapturaDisponible === false ? (
                    <p className="text-sm text-muted-foreground">{t("superadmin.costos.pyl.infraNoDisponible")}</p>
                  ) : (
                    <form onSubmit={(e) => void guardarInfra(e)} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="pyl-concepto">{t("superadmin.costos.pyl.concepto")}</Label>
                        <Input id="pyl-concepto" value={concepto} maxLength={80} onChange={(e) => setConcepto(e.target.value)} placeholder="Vercel" />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="pyl-monto">{t("superadmin.costos.pyl.monto")}</Label>
                        <Input id="pyl-monto" type="number" min="0" step="0.01" value={montoInfra} onChange={(e) => setMontoInfra(e.target.value)} />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="pyl-nota">{t("superadmin.costos.pyl.nota")}</Label>
                        <Input id="pyl-nota" value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} />
                      </div>
                      <Button type="submit" disabled={infraEnviando}>
                        {infraEnviando ? textoBoton.guardando() : textoBoton.guardar()}
                      </Button>
                      {infraError && (
                        <p role="alert" className="text-sm text-destructive sm:col-span-2 lg:col-span-4">
                          {infraError}
                        </p>
                      )}
                    </form>
                  )}
                </div>
              </Plegado>
            </CardContent>
          </Card>

          <ComoSeCalcula supuestos={datos.supuestos ?? []} />
        </>
      )}
    </PageContainer>
  );
}
