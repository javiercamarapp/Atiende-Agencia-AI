// Indicadores de operacion (`/reportes/operacion`, owner y admin): % cancelados (y cuantos por falta de producto), % entregas con queja, % entregas
// tarde, tiempo de preparacion y catalogo agotado, contra el periodo anterior de igual duracion y las metas de la cuenta. Sin denominador: «sin dato».
// Las metas las edita solo el dueno (PUT kpis/operacion/metas, con bitacora). API: lib/reportes-ops-client.ts.
import { useEffect, useState } from "react";
import { Lock, Target, TriangleAlert } from "lucide-react";
import { Button, CargandoLogo, Chips, EstadoError, EstadoVacio, FilasEje, FormDialog, FormField, Input, PageContainer, PageHeader, Rejilla, Tarjeta, notify, useT } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesReportesOps } from "@atiende/ui/i18n/restaurantes/reportesOps";
import { RenglonesCfo } from "../cfo/piezas-b.tsx";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import {
  fetchIndicadoresOperacion, guardarMetasOperacion, leerMeta, restarDias, type IndicadorOperacion, type IndicadoresOperacion, type MetasOperacion,
} from "../lib/reportes-ops-client.ts";

const GESTION = new Set(["owner", "admin"]);
const PERIODOS = [7, 30, 90] as const;
type Periodo = (typeof PERIODOS)[number];

type Estado = { readonly fase: "cargando" } | { readonly fase: "error"; readonly mensaje: string } | { readonly fase: "ok"; readonly datos: IndicadoresOperacion };

function hoyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export interface IndicadoresOperacionPageProps extends RestaurantesShellContext {
  readonly fetchImpl?: typeof fetch;
}

export function IndicadoresOperacionPage({ apiBaseUrl, token, propertyId, role, fetchImpl = fetch }: IndicadoresOperacionPageProps) {
  const t = useT(restaurantesReportesOps);
  const f = useFormatos();
  const gestion = GESTION.has(role);
  const [periodo, setPeriodo] = useState<Periodo>(7);
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [vuelta, setVuelta] = useState(0);
  const [editando, setEditando] = useState(false);

  useEffect(() => {
    if (!gestion) return undefined;
    let vivo = true;
    setEstado({ fase: "cargando" });
    const hasta = hoyLocal();
    fetchIndicadoresOperacion(fetchImpl, apiBaseUrl, token, propertyId, { desde: restarDias(hasta, periodo - 1), hasta })
      .then((datos) => vivo && setEstado({ fase: "ok", datos }))
      .catch((err: unknown) => vivo && setEstado({ fase: "error", mensaje: err instanceof Error ? err.message : String(err) }));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, gestion, periodo, vuelta, fetchImpl]);

  const pct = (v: number) => f.porcentaje(v, 1);
  const datos = estado.fase === "ok" && estado.datos.disponible ? estado.datos : null;

  return (
    <PageContainer padding="none" className="gap-3">
      <PageHeader
        titulo={t("restaurantes.reportesOps.ind.titulo")}
        descripcion={t("restaurantes.reportesOps.ind.descripcion")}
        acciones={
          datos?.puedeEditarMetas ? (
            <Button variant="outline" onClick={() => setEditando(true)}>
              <Target aria-hidden="true" className="size-4" />
              {t("restaurantes.reportesOps.metas.editar")}
            </Button>
          ) : null
        }
      />
      {!gestion ? <EstadoVacio icon={Lock} titulo={t("restaurantes.reportesOps.sinAcceso")} mensaje={t("restaurantes.reportesOps.ind.soloGestion")} /> : null}
      {gestion ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Chips<string>
            etiqueta={t("restaurantes.reportesOps.ind.periodo")}
            valor={String(periodo)}
            onCambia={(v) => setPeriodo(Number(v) as Periodo)}
            items={PERIODOS.map((p) => ({ id: String(p), texto: t(`restaurantes.reportesOps.ind.periodo.${p}`) }))}
          />
          {datos ? (
            <span className="text-xs text-muted-foreground">
              {t("restaurantes.reportesOps.ind.rango", { desde: f.fecha(`${datos.periodo.desde}T12:00:00`, "diaMes"), hasta: f.fecha(`${datos.periodo.hasta}T12:00:00`, "diaMes") })}
            </span>
          ) : null}
        </div>
      ) : null}
      {gestion && estado.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.reportesOps.ind.titulo")} /> : null}
      {gestion && estado.fase === "error" ? <EstadoError titulo={t("restaurantes.reportesOps.ind.error")} mensaje={estado.mensaje} onReintentar={() => setVuelta((n) => n + 1)} /> : null}
      {gestion && estado.fase === "ok" && !estado.datos.disponible ? <EstadoVacio imagen="grafica" titulo={t("restaurantes.reportesOps.noDisponible")} mensaje={estado.datos.motivo} /> : null}
      {datos ? (
        <Rejilla cols="g21" className="items-start">
          <Tarjeta titulo={t("restaurantes.reportesOps.ind.contraMeta")}>
            <div data-testid="indicadores-operacion">
              <EjeIndicadores indicadores={datos.indicadores} pct={pct} />
              <ul className="m-0 mt-3 list-none border-t border-border p-0">
                {datos.indicadores.map((i) => (
                  <DetalleIndicador key={i.clave} indicador={i} pct={pct} onMeta={datos.puedeEditarMetas ? () => setEditando(true) : null} />
                ))}
              </ul>
            </div>
          </Tarjeta>
          <Tarjeta titulo={t("restaurantes.reportesOps.ind.otros")}>
            <RenglonesCfo
              aria={t("restaurantes.reportesOps.ind.otros")}
              filas={[
                { id: "sin-producto", etiqueta: t("restaurantes.reportesOps.ind.sinProducto"), sub: t("restaurantes.reportesOps.ind.sinProducto.nota", { n: f.numero(datos.indicadores[0]?.numerador ?? 0) }), valor: datos.canceladosSinProducto, texto: f.numero(datos.canceladosSinProducto) },
                {
                  id: "preparacion",
                  etiqueta: t("restaurantes.reportesOps.ind.preparacion"),
                  sub: datos.preparacion.minutos === null ? t("restaurantes.reportesOps.ind.preparacion.sinDato") : t("restaurantes.reportesOps.ind.preparacion.nota", { n: f.numero(datos.preparacion.muestras) }),
                  valor: datos.preparacion.minutos,
                  texto: datos.preparacion.minutos === null ? "—" : t("restaurantes.reportesOps.ind.preparacion.valor", { n: f.numero(datos.preparacion.minutos, { maximumFractionDigits: 1 }) }),
                },
                { id: "agotados", etiqueta: t("restaurantes.reportesOps.ind.agotados"), sub: t("restaurantes.reportesOps.ind.agotados.nota", { hoy: f.numero(datos.productos.agotadosHoy), disponibles: f.numero(datos.productos.disponibles) }), valor: datos.productos.agotados, texto: f.numero(datos.productos.agotados) },
              ]}
            />
          </Tarjeta>
        </Rejilla>
      ) : null}
      {datos && editando ? (
        <DialogoMetas
          metas={datos.metas}
          onCerrar={() => setEditando(false)}
          onGuardar={async (metas) => {
            await guardarMetasOperacion(fetchImpl, apiBaseUrl, token, propertyId, metas);
            notify.success(t("restaurantes.reportesOps.metas.guardadas"));
            setEditando(false);
            setVuelta((n) => n + 1);
          }}
        />
      ) : null}
    </PageContainer>
  );
}

/** Los tres sobre el mismo eje: barra de hoy, marca de la meta y marca tenue de antes. `meta` llega en porcentaje y `valor` en fraccion: se convierte aqui, una vez. */
function EjeIndicadores({ indicadores, pct }: { readonly indicadores: readonly IndicadorOperacion[]; readonly pct: (v: number) => string }) {
  const t = useT(restaurantesReportesOps);
  const filas = indicadores.map((i) => ({ ...i, metaFraccion: i.meta === null ? null : i.meta / 100 }));
  const tope = Math.max(...filas.flatMap((i) => [i.valor ?? 0, i.anterior ?? 0, i.metaFraccion ?? 0]), 0.05);
  const max = Math.min(1, Math.ceil((tope * 1.1) / 0.05) * 0.05);
  // El acento va en la que mas se pasa de su meta; si ninguna se pasa, no hay acento.
  const peor = filas.filter((i) => i.cumpleMeta === false).reduce<(typeof filas)[number] | null>((m, i) => (m === null || i.valor! - i.metaFraccion! > m.valor! - m.metaFraccion! ? i : m), null);
  return (
    <FilasEje
      aria={t("restaurantes.reportesOps.ind.contraMeta")}
      min={0}
      max={max}
      cortes={[0, max / 2, max].map((v) => ({ valor: v, texto: pct(v) }))}
      filas={filas.map((i) => ({
        id: i.clave,
        etiqueta: t(`restaurantes.reportesOps.ind.${i.clave}`),
        texto: i.valor === null ? t("restaurantes.reportesOps.ind.sinDatoCorto") : pct(i.valor),
        resaltada: i === peor,
        tramos: i.valor === null ? [] : [{ desde: 0, hasta: i.valor, tono: i === peor ? ("acento" as const) : ("suave" as const) }],
        marcas: i.valor === null ? [] : [
          ...(i.anterior === null ? [] : [{ valor: i.anterior, tipo: "antes" as const, etiqueta: `${t("restaurantes.reportesOps.ind.antes", { valor: pct(i.anterior) })}` }]),
          ...(i.metaFraccion === null ? [] : [{ valor: i.metaFraccion, tipo: "meta" as const, etiqueta: t("restaurantes.reportesOps.ind.meta", { meta: pct(i.metaFraccion) }) }]),
        ],
      }))}
    />
  );
}

function DetalleIndicador({ indicador, pct, onMeta }: { readonly indicador: IndicadorOperacion; readonly pct: (v: number) => string; readonly onMeta: (() => void) | null }) {
  const t = useT(restaurantesReportesOps);
  const { clave, valor, numerador, denominador, anterior, meta, cumpleMeta } = indicador;
  const partes = [
    valor === null ? t(`restaurantes.reportesOps.ind.sinDato.${clave}`) : t("restaurantes.reportesOps.ind.detalle", { n: numerador, d: denominador }),
    valor !== null && anterior !== null ? t("restaurantes.reportesOps.ind.antes", { valor: pct(anterior) }) : "",
  ].filter(Boolean);
  return (
    <li data-testid={`indicador-${clave}`} data-cumple={cumpleMeta === null ? "sin-dato" : String(cumpleMeta)} className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border py-2 text-ui last:border-0">
      <span className="min-w-0">
        <span className="font-semibold text-foreground">{t(`restaurantes.reportesOps.ind.${clave}`)}</span>
        <span className="block text-xs text-muted-foreground">{partes.join(" · ")}</span>
      </span>
      {meta === null ? (
        onMeta ? (
          <Button type="button" variant="outline" size="sm" onClick={onMeta} aria-label={t("restaurantes.reportesOps.metas.ponerDe", { indicador: t(`restaurantes.reportesOps.ind.${clave}`) })}>
            {t("restaurantes.reportesOps.metas.poner")}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">{t("restaurantes.reportesOps.ind.sinMeta")}</span>
        )
      ) : cumpleMeta === false ? (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
          {t("restaurantes.reportesOps.ind.noCumple", { meta: pct(meta / 100) })}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">{t(cumpleMeta === null ? "restaurantes.reportesOps.ind.meta" : "restaurantes.reportesOps.ind.cumple", { meta: pct(meta / 100) })}</span>
      )}
    </li>
  );
}

const CAMPOS_META = [
  ["metaCancelacionPct", "restaurantes.reportesOps.metas.cancelacion"],
  ["metaQuejaPct", "restaurantes.reportesOps.metas.queja"],
  ["metaDemoraPct", "restaurantes.reportesOps.metas.demora"],
] as const;

function DialogoMetas({ metas, onCerrar, onGuardar }: { readonly metas: MetasOperacion | null; readonly onCerrar: () => void; readonly onGuardar: (m: MetasOperacion) => Promise<void> }) {
  const t = useT(restaurantesReportesOps);
  const [textos, setTextos] = useState<Record<(typeof CAMPOS_META)[number][0], string>>({
    metaCancelacionPct: metas?.metaCancelacionPct?.toString() ?? "",
    metaQuejaPct: metas?.metaQuejaPct?.toString() ?? "",
    metaDemoraPct: metas?.metaDemoraPct?.toString() ?? "",
  });
  const [guardando, setGuardando] = useState(false);
  const leidos = Object.fromEntries(CAMPOS_META.map(([campo]) => [campo, leerMeta(textos[campo])])) as Record<(typeof CAMPOS_META)[number][0], number | null | undefined>;
  const invalido = Object.values(leidos).some((v) => v === undefined);

  const guardar = async () => {
    if (invalido) return;
    setGuardando(true);
    try {
      await onGuardar(leidos as unknown as MetasOperacion);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.reportesOps.metas.error"));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(abierto) => (abierto ? undefined : onCerrar())}
      titulo={t("restaurantes.reportesOps.metas.titulo")}
      subtitulo={t("restaurantes.reportesOps.metas.subtitulo")}
      onGuardar={() => void guardar()}
      guardando={guardando}
      guardarDeshabilitado={invalido}
      textoBotonGuardar={t("restaurantes.reportesOps.metas.guardar")}
      anchoClase="max-w-2xl"
    >
      <div className="flex flex-col gap-3">
        {CAMPOS_META.map(([campo, etiqueta]) => (
          <FormField key={campo} label={t(etiqueta)} error={leidos[campo] === undefined ? t("restaurantes.reportesOps.metas.invalida") : undefined}>
            <Input inputMode="decimal" value={textos[campo]} onChange={(e) => setTextos((prev) => ({ ...prev, [campo]: e.target.value }))} />
          </FormField>
        ))}
      </div>
    </FormDialog>
  );
}
