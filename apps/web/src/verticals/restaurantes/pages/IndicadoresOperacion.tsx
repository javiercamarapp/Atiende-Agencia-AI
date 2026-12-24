// Indicadores de operacion (`/reportes/operacion`, owner y admin): % cancelados (y cuantos por falta de producto), % entregas con queja, % entregas
// tarde, tiempo de preparacion y catalogo agotado, contra el periodo anterior de igual duracion y las metas de la cuenta. Sin denominador: «sin dato».
// Las metas las edita solo el dueno (PUT kpis/operacion/metas, con bitacora). API: lib/reportes-ops-client.ts.
import { useEffect, useState } from "react";
import { ChefHat, Clock, Lock, MessageSquareWarning, PackageX, Target, XCircle } from "lucide-react";
import { BarrasH, ChartCard, Button, CargandoLogo, EstadoError, EstadoVacio, FormDialog, FormField, Input, PageContainer, PageHeader, StatCard, notify, useT } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesReportesOps } from "@atiende/ui/i18n/restaurantes/reportesOps";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import {
  fetchIndicadoresOperacion, guardarMetasOperacion, leerMeta, restarDias, type IndicadorOperacion, type IndicadoresOperacion, type MetasOperacion,
} from "../lib/reportes-ops-client.ts";

const GESTION = new Set(["owner", "admin"]);
const PERIODOS = [7, 30, 90] as const;
type Periodo = (typeof PERIODOS)[number];

const ICONO = { cancelacion: XCircle, queja: MessageSquareWarning, demora: Clock } as const;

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
        <div role="group" aria-label={t("restaurantes.reportesOps.ind.periodo")} className="flex flex-wrap items-center gap-2">
          {PERIODOS.map((p) => (
            <Button key={p} size="sm" variant={p === periodo ? "default" : "outline"} aria-pressed={p === periodo} onClick={() => setPeriodo(p)}>
              {t(`restaurantes.reportesOps.ind.periodo.${p}`)}
            </Button>
          ))}
          {datos ? (
            <span className="text-xs text-muted-foreground">
              {t("restaurantes.reportesOps.ind.rango", { desde: f.fecha(`${datos.periodo.desde}T12:00:00`, "diaMes"), hasta: f.fecha(`${datos.periodo.hasta}T12:00:00`, "diaMes") })}
            </span>
          ) : null}
        </div>
      ) : null}
      {gestion && estado.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.reportesOps.ind.titulo")} /> : null}
      {gestion && estado.fase === "error" ? <EstadoError titulo={t("restaurantes.reportesOps.ind.error")} mensaje={estado.mensaje} onReintentar={() => setVuelta((n) => n + 1)} /> : null}
      {gestion && estado.fase === "ok" && !estado.datos.disponible ? <EstadoVacio titulo={t("restaurantes.reportesOps.noDisponible")} mensaje={estado.datos.motivo} /> : null}
      {datos ? (
        <div className="kpis k3" data-testid="indicadores-operacion">
          {datos.indicadores.map((i) => (
            <TarjetaIndicador key={i.clave} indicador={i} pct={pct} />
          ))}
          <StatCard
            icon={PackageX}
            label={t("restaurantes.reportesOps.ind.sinProducto")}
            value={f.numero(datos.canceladosSinProducto)}
            nota={t("restaurantes.reportesOps.ind.sinProducto.nota", { n: f.numero(datos.indicadores[0]?.numerador ?? 0) })}
          />
          <StatCard
            icon={ChefHat}
            label={t("restaurantes.reportesOps.ind.preparacion")}
            value={datos.preparacion.minutos === null ? "" : t("restaurantes.reportesOps.ind.preparacion.valor", { n: f.numero(datos.preparacion.minutos, { maximumFractionDigits: 1 }) })}
            sinDato={datos.preparacion.minutos === null ? t("restaurantes.reportesOps.ind.preparacion.sinDato") : undefined}
            nota={t("restaurantes.reportesOps.ind.preparacion.nota", { n: f.numero(datos.preparacion.muestras) })}
          />
          <StatCard
            icon={PackageX}
            label={t("restaurantes.reportesOps.ind.agotados")}
            value={f.numero(datos.productos.agotados)}
            nota={t("restaurantes.reportesOps.ind.agotados.nota", { hoy: f.numero(datos.productos.agotadosHoy), disponibles: f.numero(datos.productos.disponibles) })}
          />
        </div>
      ) : null}
      {datos && datos.indicadores.some((i) => i.valor !== null) ? (
        <ChartCard titulo={t("restaurantes.reportesOps.ind.grafica")}>
          <div className="grid g3">
            {datos.indicadores
              .filter((i) => i.valor !== null)
              .map((i) => (
                <div key={i.clave} className="min-w-0">
                  <h4 className="mb-2 text-ui font-semibold text-foreground">{t(`restaurantes.reportesOps.ind.${i.clave}`)}</h4>
                  <BarrasH
                    formato={pct}
                    filas={[
                      { etiqueta: t("restaurantes.reportesOps.ind.grafica.actual"), valor: i.valor ?? 0 },
                      ...(i.anterior === null ? [] : [{ etiqueta: t("restaurantes.reportesOps.ind.grafica.anterior"), valor: i.anterior }]),
                      ...(i.meta === null ? [] : [{ etiqueta: t("restaurantes.reportesOps.ind.grafica.meta"), valor: i.meta / 100 }]),
                    ]}
                  />
                </div>
              ))}
          </div>
        </ChartCard>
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

function TarjetaIndicador({ indicador, pct }: { readonly indicador: IndicadorOperacion; readonly pct: (v: number) => string }) {
  const t = useT(restaurantesReportesOps);
  const { clave, valor, numerador, denominador, anterior, meta, cumpleMeta } = indicador;
  const lineaAnterior = anterior === null ? t("restaurantes.reportesOps.ind.anteriorSinDato") : t("restaurantes.reportesOps.ind.anterior", { valor: pct(anterior) });
  const lineaMeta =
    meta === null
      ? t("restaurantes.reportesOps.ind.sinMeta")
      : `${t("restaurantes.reportesOps.ind.meta", { meta: pct(meta / 100) })}${cumpleMeta === null ? "" : ` · ${t(cumpleMeta ? "restaurantes.reportesOps.ind.cumple" : "restaurantes.reportesOps.ind.noCumple")}`}`;
  return (
    <div data-testid={`indicador-${clave}`} data-cumple={cumpleMeta === null ? "sin-dato" : String(cumpleMeta)}>
      <StatCard
        icon={ICONO[clave]}
        label={t(`restaurantes.reportesOps.ind.${clave}`)}
        value={valor === null ? "" : pct(valor)}
        sinDato={valor === null ? t(`restaurantes.reportesOps.ind.sinDato.${clave}`) : undefined}
        nota={`${valor === null ? "" : `${t("restaurantes.reportesOps.ind.detalle", { n: numerador, d: denominador })} · `}${lineaAnterior} · ${lineaMeta}`}
      />
    </div>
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
