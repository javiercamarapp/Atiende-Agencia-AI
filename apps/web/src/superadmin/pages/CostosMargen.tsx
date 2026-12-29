// Costo por evento por organizacion, margen y alertas de tope (SA-02, estilo CFO:
// costo, ingreso, margen, riesgo). Backend real: GET /superadmin/costos/resumen y
// afines (apps/api/src/routes/superadmin-costos.ts, ver docs/SUPERADMIN_COSTOS_PLANES.md).
//
// REGLA DE LA CASA: nunca una cifra inventada. Sin tipo de cambio el costo en MXN y el
// margen se muestran como "—" con su razon; sin plan o con plan sin precio, el ingreso
// se muestra como "—" con su razon. El costo en USD siempre se muestra.
import { Banknote, Coins, Percent, TriangleAlert } from "@atiende/ui/iconos";
import { useEffect, useState, type FormEvent } from "react";
import { Button, Callout, Card, CardContent, CardHeader, CardTitle, DataTable, EstadoCargando, EstadoError, FormDialog, Input, Label, PageContainer, StatusBadge, formatMoney, statusTone, useT, conPct } from "@atiende/ui";
import type { DataTableColumna, Traductor } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { BarraPartes, type TonoParte } from "@atiende/ui/plan/BarraPartes";
import { CampoFecha } from "@atiende/ui/plan/CampoFecha";
import { CampoMes } from "@atiende/ui/plan/CampoMes";
import { textoBoton } from "../../lib/textos-comunes.ts";
import { mensajeAviso } from "../lib/avisos.ts";
import { fechaHoraEsMx, formatFechaSolo } from "../../lib/formato-fecha.ts";
import { CifraConsola } from "../components/CifraConsola.tsx";
import { ContextoCambio } from "../components/ContextoCambio.tsx";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { ComoSeCalcula } from "../components/ComoSeCalcula.tsx";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import { paginacionSi } from "../lib/nombres-plataforma.ts";
import { RIESGO_MARGEN_TONES } from "../lib/status-tones.ts";
import { BarraProgreso } from "../../components/BarraProgreso.tsx";
import { fetchConStepUp } from "../lib/stepup.ts";

type Riesgo = "alto" | "medio" | "bajo" | "desconocido";

interface Alerta {
  readonly codigo: string;
  readonly severidad: "alta" | "media" | "info";
  readonly mensaje: string;
}

interface Consumo {
  readonly metrica: string;
  readonly limite: number;
  readonly accion: string;
  readonly uso: number | null;
  readonly pct: number | null;
  readonly estado: "ok" | "aviso" | "excedido" | "sin_dato";
  readonly aplicadoPorSistema: boolean;
}

interface Fila {
  readonly organizationId: string;
  readonly nombre: string;
  readonly slug: string;
  readonly vertical: string;
  readonly planId: string | null;
  readonly planNombre: string | null;
  readonly costoMicroUsd: { readonly llm: number; readonly voz: number; readonly whatsapp: number; readonly telefonia: number; readonly otros: number; readonly total: number };
  readonly costoUsd: number;
  readonly costoMxn: number | null;
  readonly costoMxnPorCategoria?: Readonly<Record<Categoria, number>> | null;
  readonly eventosTotal: number;
  readonly eventosEstimados: number;
  readonly ingresoMxn: number | null;
  readonly ingresoRazon: "sin_plan" | "precio_no_configurado" | null;
  readonly margenMxn: number | null;
  readonly margenPct: number | null;
  readonly llmUsoPct: number;
  readonly consumo: readonly Consumo[];
  readonly alertas: readonly Alerta[];
  readonly riesgo: Riesgo;
}

interface Resumen {
  readonly organizaciones: number;
  readonly costoUsd: number;
  readonly costoMxn: number | null;
  readonly ingresoMxn: number;
  readonly organizacionesSinIngreso: number;
  readonly margenMxn: number | null;
  readonly margenPct: number | null;
  readonly enRiesgoAlto: number;
  readonly enRiesgoMedio: number;
}

interface Respuesta {
  readonly disponible: boolean;
  readonly mes: string;
  readonly mensaje?: string;
  readonly tipoCambio: { readonly fecha: string; readonly mxnPorUsd: number; readonly fuente: string } | null;
  readonly umbralMargenPct: number;
  readonly resumen: Resumen | null;
  readonly organizaciones: readonly Fila[];
  readonly supuestos: readonly string[];
}

interface Evento {
  readonly id: string;
  readonly ocurrioEnMs: number;
  readonly categoria: string;
  readonly proveedor: string;
  readonly unidad: string;
  readonly cantidad: number;
  readonly costoMicroUsd: number;
  readonly costoEstimado: boolean;
}

const ETIQUETA_METRICA: Record<string, string> = {
  llm_costo_micro_usd_mes: "Gasto de IA",
  minutos_voz_mes: "Minutos de voz",
  mensajes_mes: "Mensajes",
  sucursales: "Sucursales",
  asientos: "Asientos",
};

const mxn = (n: number | null) => (n === null ? "—" : `$${formatMoney(n)}`);
const pesosPorDolar = (n: number) => `$${n}`;
const usd = (micro: number) => `US$${formatMoney(micro / 1_000_000)}`;

function mesActual(): string {
  return new Date().toISOString().slice(0, 7);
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

type Categoria = (typeof CATEGORIAS)[number];
const CATEGORIAS = ["llm", "voz", "whatsapp", "telefonia", "otros"] as const;

const TONO_CATEGORIA: Readonly<Record<Categoria, TonoParte>> = { llm: "acento", voz: "medio", whatsapp: "suave", telefonia: "medio", otros: "suave" };

/** Lo que paga la cuenta con sus costos dentro. Si cuesta más de lo que paga, la barra es el costo y la raya marca lo que paga. */
function BarraIngreso({ fila }: { readonly fila: Fila }) {
  const t = useT(superadminCostos);
  const { costoMxnPorCategoria: por, costoMxn, ingresoMxn, margenMxn } = fila;
  if (!por || costoMxn === null || ingresoMxn === null || margenMxn === null || ingresoMxn <= 0) return null;
  const costos = CATEGORIAS.map((k) => ({ id: k as string, etiqueta: t(`superadmin.costos.margen.cat.${k}`), valor: por[k], tono: TONO_CATEGORIA[k] }));
  const pierde = margenMxn < 0;
  return (
    <BarraPartes
      total={pierde ? costoMxn : ingresoMxn}
      partes={pierde ? costos : [...costos, { id: "queda", etiqueta: t("superadmin.costos.margen.queda"), valor: margenMxn, tono: "contorno" }]}
      marca={pierde ? { valor: ingresoMxn, etiqueta: t("superadmin.costos.margen.paga", { monto: mxn(ingresoMxn) }) } : undefined}
      texto={t("superadmin.costos.margen.barra", { cuenta: fila.nombre, paga: mxn(ingresoMxn), cuesta: mxn(costoMxn), queda: mxn(margenMxn) })}
      formato={mxn}
    />
  );
}

/** «IA US$9.80 · Voz US$0.90»: solo lo que costo algo. */
function desglose(t: Traductor, c: Fila["costoMicroUsd"]): string {
  return CATEGORIAS.filter((k) => c[k] > 0)
    .map((k) => `${t(`superadmin.costos.margen.cat.${k}`)} ${usd(c[k])}`)
    .join(" · ");
}

function categoriaLegible(t: Traductor, categoria: string): string {
  const k = CATEGORIAS.find((x) => x === categoria);
  return k ? t(`superadmin.costos.margen.cat.${k}`) : categoria;
}

export function SuperAdminCostosMargenPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de Costos y facturación: sin h1 propio (el titulo lo pone la pagina contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminCostos);
  const [mes, setMes] = useState(mesActual());
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const [fxAbierto, setFxAbierto] = useState(false);
  const [fxFecha, setFxFecha] = useState(new Date().toISOString().slice(0, 10));
  const [fxValor, setFxValor] = useState("");
  const [fxFuente, setFxFuente] = useState("");
  const [fxError, setFxError] = useState<string | null>(null);
  const [fxEnviando, setFxEnviando] = useState(false);

  const [detalle, setDetalle] = useState<Fila | null>(null);
  const [eventos, setEventos] = useState<readonly Evento[] | null>(null);
  const [eventosError, setEventosError] = useState<string | null>(null);

  async function cargar() {
    setError(null);
    try {
      setDatos(await fetchJson<Respuesta>(apiBaseUrl, token, `/superadmin/costos/resumen?mes=${encodeURIComponent(mes)}`));
    } catch {
      setError(mensajeAviso("costos"));
    }
  }

  useEffect(() => {
    setDatos(null);
    void cargar();
  }, [apiBaseUrl, token, mes]);

  async function abrirDetalle(f: Fila) {
    setDetalle(f);
    setEventos(null);
    setEventosError(null);
    try {
      const r = await fetchJson<{ eventos: Evento[] }>(apiBaseUrl, token, `/superadmin/costos/organizaciones/${f.organizationId}/eventos?limit=100`);
      setEventos(r.eventos);
    } catch {
      setEventosError(mensajeAviso("eventos"));
    }
  }

  async function guardarFx(e: FormEvent) {
    e.preventDefault();
    const valor = Number(fxValor);
    if (!Number.isFinite(valor) || valor <= 0 || valor >= 1000) {
      setFxError(mensajeAviso("tipoCambio"));
      return;
    }
    if (fxFuente.trim().length < 3) {
      setFxError(mensajeAviso("fuente"));
      return;
    }
    setFxEnviando(true);
    setFxError(null);
    try {
      await fetchJson(apiBaseUrl, token, "/superadmin/costos/tipo-cambio", { method: "PUT", body: JSON.stringify({ fecha: fxFecha, mxnPorUsd: valor, fuente: fxFuente.trim() }) });
      setFxAbierto(false);
      setAviso(t("superadmin.costos.margen.guardado"));
      await cargar();
    } catch (err) {
      setFxError(err instanceof Error ? err.message : mensajeAviso("guardar"));
    } finally {
      setFxEnviando(false);
    }
  }

  if (error && !datos) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!datos) return <EstadoCargando />;

  const r = datos.resumen;
  const sinCalcular = t("superadmin.costos.sinCalcular");
  // Sin margen no hay riesgo que afirmar: el servidor manda «bajo» cuando no encontro alertas, y eso no es «sano».
  const sinMargen = datos.organizaciones.filter((f) => f.margenPct === null).length;
  const conRiesgo = r ? r.enRiesgoAlto + r.enRiesgoMedio : 0;
  const riesgo = (f: Fila) =>
    f.margenPct === null && f.riesgo !== "alto" && f.riesgo !== "medio" ? (
      <span className="text-muted-foreground">{sinCalcular}</span>
    ) : (
      <StatusBadge tone={statusTone(RIESGO_MARGEN_TONES, f.riesgo)}>{t(`superadmin.costos.margen.riesgo.${f.riesgo}`)}</StatusBadge>
    );
  const costo = (f: Fila) => (f.costoMxn === null ? usd(f.costoMicroUsd.total) : `${mxn(f.costoMxn)} (${usd(f.costoMicroUsd.total)})`);
  const margen = (f: Fila) => (f.margenPct === null ? sinCalcular : `${conPct(f.margenPct.toFixed(1))} (${mxn(f.margenMxn)})`);
  const verDetalle = (f: Fila) => (
    <Button variant="outline" size="sm" onClick={() => void abrirDetalle(f)}>
      {t("superadmin.costos.detalle")}
    </Button>
  );
  // Sin tipo de cambio no hay margen de nadie: el aviso de arriba lo dice una vez y las columnas de margen no salen.
  const conCambio = datos.tipoCambio !== null;
  const ingreso = (f: Fila) => (f.ingresoMxn !== null ? mxn(f.ingresoMxn) : <span className="text-muted-foreground">— {t(f.ingresoRazon === "sin_plan" ? "superadmin.costos.margen.sinPlan" : "superadmin.costos.margen.sinPrecio")}</span>);
  const alertas = (f: Fila) =>
    f.alertas.map((a) => (
      <span key={a.codigo + a.mensaje} className="mt-1 block text-xs text-muted-foreground">
        {a.mensaje}
      </span>
    ));
  const enRiesgo = (f: Fila) => f.riesgo === "alto" || f.riesgo === "medio";
  const columnas: readonly DataTableColumna<Fila>[] = [
    {
      id: "cuenta",
      encabezado: t("superadmin.costos.cuenta"),
      principal: true,
      celda: (f) => (
        <>
          <span className="font-medium text-foreground">{f.nombre}</span>
          <span className="block text-xs text-muted-foreground">{f.planNombre ?? t("superadmin.costos.margen.sinPlan")}</span>
          {!conCambio && enRiesgo(f) ? <span className="mt-1 block">{riesgo(f)}</span> : null}
          {!conCambio ? alertas(f) : null}
        </>
      ),
    },
    {
      id: "costo",
      encabezado: t("superadmin.costos.margen.col.costo"),
      celda: (f) => (
        <>
          {costo(f)}
          <span className="block text-xs text-muted-foreground">{desglose(t, f.costoMicroUsd)}</span>
          {f.eventosEstimados > 0 && <span className="block text-xs text-muted-foreground">{t("superadmin.costos.margen.estimados", { n: f.eventosEstimados, total: f.eventosTotal })}</span>}
        </>
      ),
    },
    {
      id: "ingreso",
      encabezado: t(conCambio ? "superadmin.costos.margen.col.ingresoCostos" : "superadmin.costos.margen.col.ingreso"),
      ...(conCambio ? { className: "min-w-[300px]" } : { alinear: "right" as const }),
      celda: (f) => (
        <>
          {ingreso(f)}
          {conCambio ? <BarraIngreso fila={f} /> : null}
        </>
      ),
    },
    ...(conCambio
      ? ([
          { id: "margen", encabezado: t("superadmin.costos.margen.col.margen"), alinear: "right", celda: (f) => <span className={f.margenPct === null ? "text-muted-foreground" : undefined}>{margen(f)}</span> },
          {
            id: "riesgo",
            encabezado: t("superadmin.costos.margen.col.riesgo"),
            celda: (f) => (
              <>
                {riesgo(f)}
                {alertas(f)}
              </>
            ),
          },
        ] satisfies readonly DataTableColumna<Fila>[])
      : []),
    {
      id: "acciones",
      encabezado: "",
      etiqueta: "",
      alinear: "right",
      celda: verDetalle,
    },
  ];
  const colsEventos: readonly DataTableColumna<Evento>[] = [
    { id: "fecha", encabezado: t("superadmin.costos.margen.col.fecha"), principal: true, className: "whitespace-nowrap", celda: (ev) => fechaHoraEsMx(new Date(ev.ocurrioEnMs)) },
    { id: "concepto", encabezado: t("superadmin.costos.margen.col.concepto"), celda: (ev) => `${categoriaLegible(t, ev.categoria)} · ${ev.proveedor}` },
    { id: "cantidad", encabezado: t("superadmin.costos.margen.col.cantidad"), alinear: "right", celda: (ev) => `${ev.cantidad} ${ev.unidad}` },
    { id: "costo", encabezado: t("superadmin.costos.margen.col.costo"), alinear: "right", celda: (ev) => `${usd(ev.costoMicroUsd)}${ev.costoEstimado ? " (estimado)" : ""}` },
  ];

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina
        incrustada={incrustada}
        titulo={t("superadmin.costos.margen.titulo")}
        descripcion={t("superadmin.costos.margen.descripcion")}
        acciones={
          <div className="flex flex-wrap items-center gap-2">
            <CampoMes id="costos-mes" etiqueta={t("superadmin.costos.mes")} className="w-52" valor={mes} max={mesActual()} alCambiar={setMes} />
            {datos.disponible && datos.tipoCambio !== null && (
              <Button variant="outline" onClick={() => setFxAbierto(true)}>
                {t("superadmin.costos.margen.capturar")}
              </Button>
            )}
          </div>
        }
      />

      {!datos.disponible && <Callout tone="warning">{t("superadmin.costos.margen.noDisponible")}</Callout>}
      {aviso && (
        <Callout tone="success" onDismiss={() => setAviso(null)}>
          {aviso}
        </Callout>
      )}

      {datos.disponible && r && (
        <>
          {datos.tipoCambio === null && (
            <Callout
              tone="warning"
              titulo={t("superadmin.costos.margen.sinCambioTitulo")}
              accion={
                <Button size="sm" onClick={() => setFxAbierto(true)}>
                  {t("superadmin.costos.margen.capturar")}
                </Button>
              }
            >
              {t("superadmin.costos.margen.sinCambio")}
            </Callout>
          )}
          <div className={!conCambio && conRiesgo === 0 ? "grid grid-cols-2 gap-3" : "kpis"}>
            {conCambio ? <CifraConsola icono={Percent} etiqueta={t("superadmin.costos.margen.kpi.margen")} valor={r.margenPct === null ? null : conPct(r.margenPct.toFixed(1))} nota={r.margenMxn === null ? undefined : mxn(r.margenMxn)} sinDato={`${sinCalcular}. ${t("superadmin.costos.margen.kpi.margenSin")}`} /> : null}
            <CifraConsola
              icono={Banknote} etiqueta={t("superadmin.costos.margen.kpi.ingreso")}
              valor={mxn(r.ingresoMxn)}
              nota={r.organizacionesSinIngreso === 1 ? t("superadmin.costos.margen.kpi.ingresoSinUna") : r.organizacionesSinIngreso > 1 ? t("superadmin.costos.margen.kpi.ingresoSin", { n: r.organizacionesSinIngreso }) : t("superadmin.costos.margen.kpi.ingresoNota")}
            />
            <CifraConsola icono={Coins} etiqueta={t("superadmin.costos.margen.kpi.costo")} valor={r.costoMxn === null ? `US$${formatMoney(r.costoUsd)}` : mxn(r.costoMxn)} nota={r.costoMxn === null ? t("superadmin.costos.margen.kpi.costoNota") : `US$${formatMoney(r.costoUsd)}`} />
            {conCambio || conRiesgo > 0 ? <CifraConsola
              icono={TriangleAlert} etiqueta={t("superadmin.costos.margen.kpi.riesgo")}
              valor={conRiesgo === 0 && sinMargen > 0 ? null : String(conRiesgo)}
              nota={[t("superadmin.costos.margen.kpi.riesgoNota", { alto: r.enRiesgoAlto, medio: r.enRiesgoMedio, umbral: datos.umbralMargenPct }), sinMargen > 0 ? t("superadmin.costos.margen.kpi.riesgoSin", { n: sinMargen, total: datos.organizaciones.length }) : null].filter(Boolean).join(". ")}
              sinDato={`${sinCalcular}. ${t("superadmin.costos.margen.kpi.riesgoSin", { n: sinMargen, total: datos.organizaciones.length })}`}
            /> : null}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{t(conCambio ? "superadmin.costos.margen.porCuenta" : "superadmin.costos.margen.soloCosto")}</CardTitle>
            </CardHeader>
            <CardContent>
              <TablaConsola telefono={(f) => ({ titulo: f.nombre, marca: f.riesgo === "alto" || f.riesgo === "medio" ? riesgo(f) : null, sub: <>{`${t("superadmin.costos.margen.col.costo")}: ${costo(f)}`}{conCambio ? ` · ${t("superadmin.costos.margen.col.margen")}: ${margen(f)}` : <>{" · "}{t("superadmin.costos.margen.col.ingreso")}: {ingreso(f)}</>}{conCambio ? <span className="mt-1.5 block"><BarraIngreso fila={f} /></span> : null}{f.alertas.map((a) => <span key={a.codigo + a.mensaje} className="block">{a.mensaje}</span>)}</>, fin: verDetalle(f) })} etiqueta={t("superadmin.costos.margen.porCuenta")} columnas={columnas} filas={datos.organizaciones} obtenerId={(f) => f.organizationId} paginacion={paginacionSi(datos.organizaciones, 20)} vacio={{ mensaje: t("superadmin.costos.sinCuentas") }} />
            </CardContent>
          </Card>

          <ComoSeCalcula supuestos={datos.supuestos} />
        </>
      )}

      <FormDialog
        open={fxAbierto}
        onOpenChange={setFxAbierto}
        titulo={t("superadmin.costos.margen.fxTitulo")}
        contexto={
          <ContextoCambio
            cambios={[{ id: "fx", etiqueta: t("superadmin.costos.margen.fxValor"), antes: datos.tipoCambio ? `${pesosPorDolar(datos.tipoCambio.mxnPorUsd)} · ${formatFechaSolo(datos.tipoCambio.fecha)}` : null, despues: Number(fxValor) > 0 ? `${pesosPorDolar(Number(fxValor))} · ${formatFechaSolo(fxFecha)}` : null }]}
          />
        }
        subtitulo={t("superadmin.costos.margen.fxNota")}
        anchoClase="max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setFxAbierto(false)} disabled={fxEnviando}>
              {textoBoton.cancelar()}
            </Button>
            <Button type="submit" form="form-fx" disabled={fxEnviando}>
              {fxEnviando ? textoBoton.guardando() : t("superadmin.costos.margen.fxGuardar")}
            </Button>
          </>
        }
      >
        <form id="form-fx" onSubmit={guardarFx} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="fx-fecha">{t("superadmin.costos.margen.fxFecha")}</Label>
            <CampoFecha id="fx-fecha" etiqueta={t("superadmin.costos.margen.fxFecha")} valor={fxFecha} alCambiar={(d) => d && setFxFecha(d)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="fx-valor">{t("superadmin.costos.margen.fxValor")}</Label>
            <Input id="fx-valor" inputMode="decimal" value={fxValor} onChange={(e) => setFxValor(e.target.value)} placeholder="18.25" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="fx-fuente">{t("superadmin.costos.margen.fxFuente")}</Label>
            <Input id="fx-fuente" value={fxFuente} onChange={(e) => setFxFuente(e.target.value)} placeholder="Banxico FIX" />
          </div>
          {fxError && (
            <p role="alert" className="text-sm text-destructive">
              {fxError}
            </p>
          )}
        </form>
      </FormDialog>

      <FormDialog
        open={detalle !== null}
        onOpenChange={(open) => !open && setDetalle(null)}
        titulo={detalle?.nombre ?? ""}
        subtitulo={t("superadmin.costos.margen.detalleNota")}
        anchoClase="max-w-2xl"
        footer={
          <Button type="button" variant="outline" onClick={() => setDetalle(null)}>
            {textoBoton.cerrar()}
          </Button>
        }
      >
        {detalle && (
          <div className="flex flex-col gap-4">
            <div>
              <h3 className="mb-1 text-sm font-medium">{t("superadmin.costos.margen.topeIa")}</h3>
              <p className="text-sm text-muted-foreground">{t("superadmin.costos.margen.topeIaUso", { pct: detalle.llmUsoPct.toFixed(0) })}</p>
              <BarraProgreso className="mt-1.5" valor={detalle.llmUsoPct} tono={detalle.llmUsoPct >= 100 ? "danger" : "primary"} aria-label={t("superadmin.costos.margen.topeIa")} />
            </div>
            <div>
              <h3 className="mb-1 text-sm font-medium">{t("superadmin.costos.margen.limites")}</h3>
              {detalle.consumo.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("superadmin.costos.margen.limitesVacio")}</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {detalle.consumo.map((c) => (
                    <li key={c.metrica} className="flex flex-wrap items-center justify-between gap-x-3">
                      <span>{ETIQUETA_METRICA[c.metrica] ?? c.metrica}</span>
                      <span className="text-muted-foreground">
                        {c.uso === null ? "sin dato" : `${c.uso} / ${c.limite}${c.pct === null ? "" : ` (${conPct(c.pct.toFixed(0))})`}`} · {t(c.aplicadoPorSistema ? "superadmin.costos.margen.cortar" : "superadmin.costos.margen.avisar")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="mb-1 text-sm font-medium">{t("superadmin.costos.margen.cargos")}</h3>
              {eventosError ? (
                <p role="alert" className="text-sm text-destructive">
                  {eventosError}
                </p>
              ) : eventos === null ? (
                <p className="text-sm text-muted-foreground">Cargando…</p>
              ) : eventos.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("superadmin.costos.margen.cargosVacio")}</p>
              ) : (
                <DataTable etiqueta={t("superadmin.costos.margen.cargos")} columnas={colsEventos} filas={eventos} obtenerId={(ev) => ev.id} paginacion={paginacionSi(eventos, 10)} />
              )}
            </div>
          </div>
        )}
      </FormDialog>
    </PageContainer>
  );
}
