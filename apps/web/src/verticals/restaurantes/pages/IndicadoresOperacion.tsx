// Indicadores de operacion (`/reportes/operacion`, owner y admin): % cancelados (y cuantos por falta de producto), % entregas con queja, % entregas
// tarde, tiempo de preparacion y catalogo agotado, contra el periodo anterior de igual duracion y las metas de la cuenta. Sin denominador: «sin dato».
// Las metas las edita solo el dueno (PUT kpis/operacion/metas, con bitacora). API: lib/reportes-ops-client.ts.
import { useEffect, useState } from "react";
import { Target, TriangleAlert } from "lucide-react";
import { Button, CargandoLogo, Chips, EstadoError, EstadoVacio, FormDialog, FormField, Input, PageContainer, PageHeader, Rejilla, Tarjeta, notify, useT } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { AvanceMeta } from "@atiende/ui/plan/AvanceMeta";
import { restaurantesReportesOps } from "@atiende/ui/i18n/restaurantes/reportesOps";
import { SinPermiso } from "../components/SinPermiso.tsx";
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
      {!gestion ? <SinPermiso titulo={t("restaurantes.reportesOps.sinAcceso")} mensaje={t("restaurantes.reportesOps.ind.soloGestion")} /> : null}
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
              <ul className="m-0 list-none p-0">
                {datos.indicadores.map((i) => (
                  <RenglonIndicador key={i.clave} indicador={i} max={techo(datos.indicadores)} pct={pct} onMeta={datos.puedeEditarMetas ? () => setEditando(true) : null} />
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

/** Escala común de los tres: lo mayor entre hoy, antes y la meta, con aire. `meta` llega en porcentaje y `valor` en fracción. */
function techo(indicadores: readonly IndicadorOperacion[]): number {
  const tope = Math.max(...indicadores.flatMap((i) => [i.valor ?? 0, i.anterior ?? 0, i.meta === null ? 0 : i.meta / 100]), 0.05);
  return Math.min(1, Math.ceil((tope * 1.1) / 0.05) * 0.05);
}

/** Un renglón por indicador: cuántos de cuántos, la barra con la meta escrita sobre su marca y a qué distancia quedó. */
function RenglonIndicador({ indicador, max, pct, onMeta }: { readonly indicador: IndicadorOperacion; readonly max: number; readonly pct: (v: number) => string; readonly onMeta: (() => void) | null }) {
  const t = useT(restaurantesReportesOps);
  const f = useFormatos();
  const { clave, valor, numerador, denominador, anterior, meta, cumpleMeta } = indicador;
  const nombre = t(`restaurantes.reportesOps.ind.${clave}`);
  const metaFraccion = meta === null ? null : meta / 100;
  // Puntos contra la meta, con la misma precisión que se escribe el porcentaje (un decimal).
  const puntos = valor === null || meta === null ? null : Math.abs(Math.round((valor * 100 - meta) * 10) / 10);
  const distancia =
    puntos === null ? null : puntos === 0 ? t("restaurantes.reportesOps.ind.enMeta") : t(cumpleMeta === false ? "restaurantes.reportesOps.ind.puntosArriba" : "restaurantes.reportesOps.ind.puntosAbajo", { count: puntos, n: f.numero(puntos, { maximumFractionDigits: 1 }) });
  return (
    <li data-testid={`indicador-${clave}`} data-cumple={cumpleMeta === null ? "sin-dato" : String(cumpleMeta)} className="grid gap-x-6 gap-y-2 border-b border-border py-3.5 text-ui first:pt-0 last:border-0 last:pb-0 md:grid-cols-[11rem_minmax(0,1fr)_13rem] md:items-end">
      <span className="min-w-0">
        <span className="block font-semibold text-foreground">{nombre}</span>
        <span className="block text-xs text-muted-foreground">
          {[valor === null ? t(`restaurantes.reportesOps.ind.sinDato.${clave}`) : t("restaurantes.reportesOps.ind.detalle", { n: numerador, d: denominador }), valor !== null && anterior !== null ? t("restaurantes.reportesOps.ind.antes", { valor: pct(anterior) }) : ""].filter(Boolean).join(" · ")}
        </span>
      </span>
      <AvanceMeta
        valor={valor}
        max={max}
        meta={metaFraccion === null ? null : { valor: metaFraccion, texto: t("restaurantes.reportesOps.ind.meta", { meta: pct(metaFraccion) }) }}
        antes={valor === null || anterior === null ? null : { valor: anterior, texto: t("restaurantes.reportesOps.ind.antes", { valor: pct(anterior) }) }}
      />
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 md:justify-end md:text-right">
        <b className="font-semibold tabular-nums text-foreground">{valor === null ? t("restaurantes.reportesOps.ind.sinDatoCorto") : pct(valor)}</b>
        {meta === null ? (
          onMeta ? (
            <Button type="button" variant="outline" size="sm" onClick={onMeta} aria-label={t("restaurantes.reportesOps.metas.ponerDe", { indicador: nombre })}>
              {t("restaurantes.reportesOps.metas.poner")}
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">{t("restaurantes.reportesOps.ind.sinMeta")}</span>
          )
        ) : distancia === null ? (
          <span className="sr-only">{t("restaurantes.reportesOps.ind.meta", { meta: pct(metaFraccion!) })}</span>
        ) : cumpleMeta === false ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
            {distancia}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">{distancia}</span>
        )}
      </span>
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
