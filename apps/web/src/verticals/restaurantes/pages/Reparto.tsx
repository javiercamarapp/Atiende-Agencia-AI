// Reparto (fase 1, sin WhatsApp al grupo): estado del agente de WhatsApp (sin canal = «sin canal conectado», nunca alarma), tiempos promedio a
// asignacion y a salida por pedido, configuracion por organizacion (umbrales, ventana de desempate, datos del mensaje, plazo para pasar el chat a una
// persona) y la lista de repartidores externos. Datos: .../admin/reparto/* (migracion 119). Lee el equipo; cambia solo el dueño o un administrador de
// toda la cuenta (el servidor y la base lo exigen; aqui solo se ocultan los controles).
import { useEffect, useRef, useState } from "react";
import { Activity, Bike, Timer } from "lucide-react";
import { Button, CargandoLogo, DataTable, EstadoError, EstadoVacio, Input, Label, PageContainer, PageHeader, StatusBadge, Switch, notify, useT } from "@atiende/ui";
import { restaurantesReparto } from "@atiende/ui/i18n/restaurantes/reparto";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { hora24EsMx } from "../../../lib/formato-fecha.ts";
import {
  fetchConfigReparto,
  fetchMetricasReparto,
  fetchRepartidoresExternos,
  fetchVigilanciaAgente,
  guardarConfigReparto,
  guardarRepartidorExterno,
  type ConfigReparto,
  type LecturaReparto,
  type MetricasReparto,
  type RepartidorExterno,
  type VigilanciaAgente,
} from "../lib/reparto-client.ts";

const GESTION = new Set(["owner", "admin"]);
const DIAS = 7;

type Carga<T> = { readonly fase: "cargando" } | { readonly fase: "error"; readonly mensaje: string } | { readonly fase: "listo"; readonly lectura: LecturaReparto<T> };

function useLectura<T>(leer: (signal: AbortSignal) => Promise<LecturaReparto<T>>, deps: readonly unknown[]): [Carga<T>, () => void] {
  const [carga, setCarga] = useState<Carga<T>>({ fase: "cargando" });
  const [vuelta, setVuelta] = useState(0);
  // `leer` cambia en cada render: se guarda la ultima en una ref y el efecto depende solo de `deps` y de la vuelta.
  const leerActual = useRef(leer);
  leerActual.current = leer;
  const clave = JSON.stringify(deps);
  useEffect(() => {
    const ctrl = new AbortController();
    setCarga({ fase: "cargando" });
    leerActual.current(ctrl.signal)
      .then((lectura) => !ctrl.signal.aborted && setCarga({ fase: "listo", lectura }))
      .catch((err: unknown) => !ctrl.signal.aborted && setCarga({ fase: "error", mensaje: err instanceof Error ? err.message : String(err) }));
    return () => ctrl.abort();
  }, [clave, vuelta]);
  return [carga, () => setVuelta((n) => n + 1)];
}

/** Tono del indicador del agente (puro: con test). Sin canal no es alarma. */
export function tonoVigilancia(estado: VigilanciaAgente["estado"]): "success" | "warning" | "danger" | "neutral" {
  if (estado === "ok") return "success";
  if (estado === "alerta") return "danger";
  if (estado === "pausada") return "warning";
  return "neutral";
}

function SeccionVigilancia({ carga, reintentar }: { readonly carga: Carga<VigilanciaAgente>; readonly reintentar: () => void }) {
  const t = useT(restaurantesReparto);
  return (
    <section aria-label={t("restaurantes.reparto.vigilancia.titulo")} className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4 shadow-card" data-testid="reparto-vigilancia">
      <h2 className="m-0 flex items-center gap-2 text-sm font-semibold text-foreground">
        <Activity className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {t("restaurantes.reparto.vigilancia.titulo")}
      </h2>
      {carga.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.reparto.vigilancia.titulo")} /> : null}
      {carga.fase === "error" ? <EstadoError titulo={t("restaurantes.reparto.vigilancia.error")} mensaje={carga.mensaje} onReintentar={reintentar} /> : null}
      {carga.fase === "listo" && carga.lectura.estado === "no_disponible" ? <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.reparto.noDisponible")} /> : null}
      {carga.fase === "listo" && carga.lectura.estado === "ok" ? (
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge tone={tonoVigilancia(carga.lectura.datos.estado)} data-testid="reparto-vigilancia-estado">
            {carga.lectura.datos.estado === "alerta"
              ? t("restaurantes.reparto.vigilancia.alerta", { n: carga.lectura.datos.pendientesAtrasados })
              : t(
                  carga.lectura.datos.estado === "sin_canal"
                    ? "restaurantes.reparto.vigilancia.sin_canal"
                    : carga.lectura.datos.estado === "pausada"
                      ? "restaurantes.reparto.vigilancia.pausada"
                      : "restaurantes.reparto.vigilancia.ok",
                )}
          </StatusBadge>
          {carga.lectura.datos.estado === "sin_canal" ? <span className="text-sm text-muted-foreground">{t("restaurantes.reparto.vigilancia.sinCanalDetalle")}</span> : null}
          {carga.lectura.datos.estado !== "sin_canal" && carga.lectura.datos.ultimaRespuestaAt ? (
            <span className="text-sm text-muted-foreground">{t("restaurantes.reparto.vigilancia.ultimaRespuesta", { hora: hora24EsMx(carga.lectura.datos.ultimaRespuestaAt) })}</span>
          ) : null}
          {carga.lectura.datos.ultimoPedidoAt ? <span className="text-sm text-muted-foreground">{t("restaurantes.reparto.vigilancia.ultimoPedido", { hora: hora24EsMx(carga.lectura.datos.ultimoPedidoAt) })}</span> : null}
        </div>
      ) : null}
    </section>
  );
}

function SeccionMetricas({ carga, reintentar }: { readonly carga: Carga<MetricasReparto>; readonly reintentar: () => void }) {
  const t = useT(restaurantesReparto);
  const min = (n: number | null) => (n === null ? t("restaurantes.reparto.metricas.sinDato") : t("restaurantes.reparto.metricas.min", { n }));
  return (
    <section aria-label={t("restaurantes.reparto.metricas.titulo", { dias: DIAS })} className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4 shadow-card" data-testid="reparto-metricas">
      <h2 className="m-0 flex items-center gap-2 text-sm font-semibold text-foreground">
        <Timer className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {t("restaurantes.reparto.metricas.titulo", { dias: DIAS })}
      </h2>
      {carga.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.reparto.metricas.titulo", { dias: DIAS })} /> : null}
      {carga.fase === "error" ? <EstadoError titulo={t("restaurantes.reparto.metricas.error")} mensaje={carga.mensaje} onReintentar={reintentar} /> : null}
      {carga.fase === "listo" && carga.lectura.estado === "no_disponible" ? <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.reparto.noDisponible")} /> : null}
      {carga.fase === "listo" && carga.lectura.estado === "ok" ? (
        <>
          <dl className="m-0 grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-border p-3">
              <dt className="text-xs text-muted-foreground">{t("restaurantes.reparto.metricas.asignacion")}</dt>
              <dd className="m-0 text-lg font-semibold tabular-nums text-foreground" data-testid="reparto-promedio-asignacion">{min(carga.lectura.datos.promedioAsignacionMin)}</dd>
            </div>
            <div className="rounded-xl border border-border p-3">
              <dt className="text-xs text-muted-foreground">{t("restaurantes.reparto.metricas.salida")}</dt>
              <dd className="m-0 text-lg font-semibold tabular-nums text-foreground" data-testid="reparto-promedio-salida">{min(carga.lectura.datos.promedioSalidaMin)}</dd>
            </div>
          </dl>
          <DataTable
            etiqueta={t("restaurantes.reparto.metricas.titulo", { dias: DIAS })}
            filas={carga.lectura.datos.pedidos}
            obtenerId={(p) => p.orderId}
            paginacion={false}
            vista="tabla"
            vacio={{ mensaje: t("restaurantes.reparto.metricas.vacio") }}
            columnas={[
              { id: "pedido", encabezado: t("restaurantes.reparto.metricas.pedido"), principal: true, celda: (p) => <span className="tabular-nums text-foreground">{p.folio === null ? "—" : `#${p.folio}`}</span> },
              { id: "asignacion", encabezado: t("restaurantes.reparto.metricas.columnaAsignacion"), alinear: "right", celda: (p) => <span className="tabular-nums text-foreground">{min(p.asignacionMin)}</span> },
              { id: "salida", encabezado: t("restaurantes.reparto.metricas.columnaSalida"), alinear: "right", celda: (p) => <span className="tabular-nums text-foreground">{min(p.salidaMin)}</span> },
            ]}
          />
        </>
      ) : null}
    </section>
  );
}

const CAMPOS_NUMERICOS: readonly { readonly clave: keyof ConfigReparto; readonly etiqueta: keyof typeof restaurantesReparto; readonly min: number; readonly max: number; readonly nulo?: true }[] = [
  { clave: "desempateSegundos", etiqueta: "restaurantes.reparto.config.desempate", min: 0, max: 600 },
  { clave: "sinRepartidorMin", etiqueta: "restaurantes.reparto.config.sinRepartidor", min: 1, max: 120 },
  { clave: "noSalioMin", etiqueta: "restaurantes.reparto.config.noSalio", min: 5, max: 180 },
  { clave: "agenteSinRespuestaMin", etiqueta: "restaurantes.reparto.config.sinRespuesta", min: 2, max: 120 },
  { clave: "sinPedidosMin", etiqueta: "restaurantes.reparto.config.sinPedidos", min: 15, max: 720 },
  { clave: "escalarTrasMin", etiqueta: "restaurantes.reparto.config.escalarMin", min: 1, max: 240, nulo: true },
  { clave: "escalarTrasIntentos", etiqueta: "restaurantes.reparto.config.escalarIntentos", min: 1, max: 10, nulo: true },
];

/** Texto del campo a numero (puro: con test). Vacio = null solo si el campo lo admite; fuera de rango = undefined (invalido). */
export function numeroDeCampo(texto: string, min: number, max: number, nulo: boolean): number | null | undefined {
  const t = texto.trim();
  if (t === "") return nulo ? null : undefined;
  const n = Number(t);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}

function SeccionConfig({ ctx, gestion, carga, reintentar }: { readonly ctx: RestaurantesShellContext; readonly gestion: boolean; readonly carga: Carga<ConfigReparto>; readonly reintentar: () => void }) {
  const t = useT(restaurantesReparto);
  const [borrador, setBorrador] = useState<Record<string, string>>({});
  const [datosCompletos, setDatosCompletos] = useState(false);
  const [vigilancia, setVigilancia] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const config = carga.fase === "listo" && carga.lectura.estado === "ok" ? carga.lectura.datos : null;

  useEffect(() => {
    if (!config) return;
    setBorrador(Object.fromEntries(CAMPOS_NUMERICOS.map((c) => [c.clave, config[c.clave] === null ? "" : String(config[c.clave])])));
    setDatosCompletos(config.mensajeDatosCompletos);
    setVigilancia(config.vigilanciaActiva);
  }, [config]);

  async function guardar() {
    const valores: Record<string, number | null> = {};
    for (const c of CAMPOS_NUMERICOS) {
      const v = numeroDeCampo(borrador[c.clave] ?? "", c.min, c.max, c.nulo === true);
      if (v === undefined) {
        notify.error(`${t(c.etiqueta)}: ${c.min}–${c.max}`);
        return;
      }
      valores[c.clave] = v;
    }
    setGuardando(true);
    try {
      await guardarConfigReparto(fetch, ctx.apiBaseUrl, ctx.token, ctx.propertyId, { ...(valores as unknown as ConfigReparto), mensajeDatosCompletos: datosCompletos, vigilanciaActiva: vigilancia });
      notify.success(t("restaurantes.reparto.config.guardado"));
      reintentar();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <section aria-label={t("restaurantes.reparto.config.titulo")} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-card" data-testid="reparto-config">
      <h2 className="m-0 text-sm font-semibold text-foreground">{t("restaurantes.reparto.config.titulo")}</h2>
      {carga.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.reparto.config.titulo")} /> : null}
      {carga.fase === "error" ? <EstadoError titulo={t("restaurantes.reparto.config.error")} mensaje={carga.mensaje} onReintentar={reintentar} /> : null}
      {carga.fase === "listo" && carga.lectura.estado === "no_disponible" ? <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.reparto.noDisponible")} /> : null}
      {config ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void guardar();
          }}
        >
          {!gestion ? <p className="m-0 text-sm text-muted-foreground">{t("restaurantes.reparto.config.soloGestion")}</p> : null}
          <label className="flex items-center justify-between gap-3 text-sm text-foreground">
            {t("restaurantes.reparto.config.datosCompletos")}
            <Switch checked={datosCompletos} disabled={!gestion} onCheckedChange={setDatosCompletos} data-testid="reparto-config-datos" />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm text-foreground">
            {t("restaurantes.reparto.config.vigilancia")}
            <Switch checked={vigilancia} disabled={!gestion} onCheckedChange={setVigilancia} />
          </label>
          {/* items-end: una etiqueta de dos renglones no baja su campo respecto al de al lado. */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:items-end">
            {CAMPOS_NUMERICOS.map((c) => (
              <div key={c.clave} className="flex flex-col gap-1">
                <Label htmlFor={`reparto-config-${c.clave}`}>{t(c.etiqueta)}</Label>
                <Input
                  id={`reparto-config-${c.clave}`}
                  inputMode="numeric"
                  value={borrador[c.clave] ?? ""}
                  disabled={!gestion}
                  onChange={(e) => setBorrador((b) => ({ ...b, [c.clave]: e.target.value }))}
                  data-testid={`reparto-config-${c.clave}`}
                />
              </div>
            ))}
          </div>
          {gestion ? (
            <div>
              <Button type="submit" size="sm" disabled={guardando} data-testid="reparto-config-guardar">
                {t("restaurantes.reparto.config.guardar")}
              </Button>
            </div>
          ) : null}
        </form>
      ) : null}
    </section>
  );
}

function SeccionExternos({ ctx, gestion, carga, reintentar }: { readonly ctx: RestaurantesShellContext; readonly gestion: boolean; readonly carga: Carga<readonly RepartidorExterno[]>; readonly reintentar: () => void }) {
  const t = useT(restaurantesReparto);
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [proveedor, setProveedor] = useState("");
  const [guardando, setGuardando] = useState(false);

  async function guardar(r: { readonly id?: string; readonly nombre: string; readonly telefono: string; readonly proveedor: string | null; readonly activo: boolean }) {
    setGuardando(true);
    try {
      await guardarRepartidorExterno(fetch, ctx.apiBaseUrl, ctx.token, ctx.propertyId, r);
      notify.success(t("restaurantes.reparto.externos.guardado"));
      if (!r.id) {
        setNombre("");
        setTelefono("");
        setProveedor("");
      }
      reintentar();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <section aria-label={t("restaurantes.reparto.externos.titulo")} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-card" data-testid="reparto-externos">
      <h2 className="m-0 flex items-center gap-2 text-sm font-semibold text-foreground">
        <Bike className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {t("restaurantes.reparto.externos.titulo")}
      </h2>
      {carga.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.reparto.externos.titulo")} /> : null}
      {carga.fase === "error" ? <EstadoError titulo={t("restaurantes.reparto.externos.error")} mensaje={carga.mensaje} onReintentar={reintentar} /> : null}
      {carga.fase === "listo" && carga.lectura.estado === "no_disponible" ? <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.reparto.noDisponible")} /> : null}
      {carga.fase === "listo" && carga.lectura.estado === "ok" ? (
        carga.lectura.datos.length === 0 ? (
          <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.reparto.externos.vacio")} />
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid="reparto-externos-lista">
            {carga.lectura.datos.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-sm">
                <span className="min-w-0 text-foreground">
                  <span className="font-semibold">{r.nombre}</span>
                  <span className="text-muted-foreground"> · {r.telefono}{r.proveedor ? ` · ${r.proveedor}` : ""}</span>
                </span>
                <span className="flex items-center gap-2">
                  <StatusBadge tone={r.activo ? "success" : "neutral"}>{t(r.activo ? "restaurantes.reparto.externos.activo" : "restaurantes.reparto.externos.inactivo")}</StatusBadge>
                  {gestion ? (
                    <Button type="button" size="sm" variant="outline" disabled={guardando} onClick={() => void guardar({ id: r.id, nombre: r.nombre, telefono: r.telefono, proveedor: r.proveedor, activo: !r.activo })}>
                      {t(r.activo ? "restaurantes.reparto.externos.desactivar" : "restaurantes.reparto.externos.activar")}
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {gestion && carga.fase === "listo" && carga.lectura.estado === "ok" ? (
        <form
          className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void guardar({ nombre, telefono, proveedor: proveedor.trim() || null, activo: true });
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="reparto-externo-nombre">{t("restaurantes.reparto.nombre")}</Label>
            <Input id="reparto-externo-nombre" value={nombre} maxLength={80} required onChange={(e) => setNombre(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="reparto-externo-telefono">{t("restaurantes.reparto.telefonoCampo")}</Label>
            <Input id="reparto-externo-telefono" value={telefono} inputMode="tel" maxLength={20} required onChange={(e) => setTelefono(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="reparto-externo-proveedor">{t("restaurantes.reparto.externos.proveedor")}</Label>
            <Input id="reparto-externo-proveedor" value={proveedor} maxLength={60} onChange={(e) => setProveedor(e.target.value)} />
          </div>
          <Button type="submit" size="sm" disabled={guardando} data-testid="reparto-externo-agregar">
            {t("restaurantes.reparto.externos.agregar")}
          </Button>
        </form>
      ) : null}
    </section>
  );
}

export function RepartoPage(ctx: RestaurantesShellContext) {
  const { apiBaseUrl, token, propertyId, role } = ctx;
  const t = useT(restaurantesReparto);
  const gestion = GESTION.has(role);
  const [vigilancia, reintentarVigilancia] = useLectura((s) => fetchVigilanciaAgente(fetch, apiBaseUrl, token, propertyId, s), [apiBaseUrl, token, propertyId]);
  const [metricas, reintentarMetricas] = useLectura((s) => fetchMetricasReparto(fetch, apiBaseUrl, token, propertyId, DIAS, s), [apiBaseUrl, token, propertyId]);
  const [config, reintentarConfig] = useLectura((s) => fetchConfigReparto(fetch, apiBaseUrl, token, propertyId, s), [apiBaseUrl, token, propertyId]);
  const [externos, reintentarExternos] = useLectura((s) => fetchRepartidoresExternos(fetch, apiBaseUrl, token, propertyId, s), [apiBaseUrl, token, propertyId]);

  return (
    <PageContainer padding="none" className="gap-3">
      <PageHeader titulo={t("restaurantes.reparto.pagina.titulo")} descripcion={t("restaurantes.reparto.pagina.descripcion")} />
      {/* Dos columnas que crecen por su cuenta (no una rejilla de filas iguales): la configuracion es alta y estiraba la vigilancia y la
          lista de repartidores con un hueco vacio debajo. En movil el orden de lectura es el mismo. */}
      <div className="grid grid-cols-1 items-start gap-3 min-[1100px]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <SeccionVigilancia carga={vigilancia} reintentar={reintentarVigilancia} />
          <SeccionMetricas carga={metricas} reintentar={reintentarMetricas} />
          <SeccionExternos ctx={ctx} gestion={gestion} carga={externos} reintentar={reintentarExternos} />
        </div>
        <SeccionConfig ctx={ctx} gestion={gestion} carga={config} reintentar={reintentarConfig} />
      </div>
    </PageContainer>
  );
}
