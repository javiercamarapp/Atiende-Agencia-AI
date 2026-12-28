// Reparto (fase 1, sin WhatsApp al grupo): estado del agente de WhatsApp (sin canal = «sin canal conectado», nunca alarma), tiempos promedio a
// asignacion y a salida por pedido, configuracion por organizacion (umbrales, ventana de desempate, datos del mensaje, plazo para pasar el chat a una
// persona) y la lista de repartidores externos. Datos: .../admin/reparto/* (migracion 119). Lee el equipo; cambia solo el dueño o un administrador de
// toda la cuenta (el servidor y la base lo exigen; aqui solo se ocultan los controles).
import { useEffect, useRef, useState } from "react";
import { Activity, AlertTriangle } from "lucide-react";
import { Button, CargandoLogo, EstadoError, EstadoVacio, FilasEje, Input, Label, PageContainer, PageHeader, Plegado, StatusBadge, Switch, cn, notify, useT } from "@atiende/ui";
import { restaurantesReparto } from "@atiende/ui/i18n/restaurantes/reparto";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { horaEsMx } from "../../../lib/formato-fecha.ts";
import { telefonoLegible } from "../components/pedidos/formato.ts";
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
/** Los más lentos salen de entrada; los demás, con «Ver todos». */
const PEDIDOS_A_LA_VISTA = 8;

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

/** Una línea mientras el agente contesta; tarjeta roja solo cuando hay mensajes sin respuesta. */
function SeccionVigilancia({ carga, reintentar }: { readonly carga: Carga<VigilanciaAgente>; readonly reintentar: () => void }) {
  const t = useT(restaurantesReparto);
  if (carga.fase === "cargando") return null;
  if (carga.fase === "error") return <EstadoError compacto titulo={t("restaurantes.reparto.vigilancia.error")} mensaje={carga.mensaje} onReintentar={reintentar} />;
  if (carga.lectura.estado === "no_disponible") return null; // los tiempos ya dicen que Reparto no está activo
  const d = carga.lectura.datos;
  const alerta = d.estado === "alerta";
  const Icono = alerta ? AlertTriangle : Activity;
  const detalle = [
    d.estado === "sin_canal" ? t("restaurantes.reparto.vigilancia.sinCanalDetalle") : d.ultimaRespuestaAt ? t("restaurantes.reparto.vigilancia.ultimaRespuesta", { hora: horaEsMx(d.ultimaRespuestaAt) }) : null,
    d.ultimoPedidoAt ? t("restaurantes.reparto.vigilancia.ultimoPedido", { hora: horaEsMx(d.ultimoPedidoAt) }) : null,
  ].filter(Boolean);
  return (
    <section
      aria-label={t("restaurantes.reparto.vigilancia.titulo")}
      role={alerta ? "alert" : undefined}
      className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-ui", alerta ? "rounded-full bg-destructive-tint px-4 py-2.5 text-destructive max-sm:rounded-2xl" : "px-1 text-muted-foreground")}
      data-testid="reparto-vigilancia"
    >
      <Icono className="size-4 shrink-0" aria-hidden="true" />
      <b className="font-semibold">{t("restaurantes.reparto.vigilancia.titulo")}:</b>
      <span data-testid="reparto-vigilancia-estado" data-tono={tonoVigilancia(d.estado)}>
        {alerta
          ? t("restaurantes.reparto.vigilancia.alerta", { n: d.pendientesAtrasados })
          : t(d.estado === "sin_canal" ? "restaurantes.reparto.vigilancia.sin_canal" : d.estado === "pausada" ? "restaurantes.reparto.vigilancia.pausada" : "restaurantes.reparto.vigilancia.ok")}
      </span>
      {detalle.length > 0 ? (
        <span className="max-sm:basis-full">
          <span className="max-sm:hidden">· </span>
          {detalle.join(" · ")}
        </span>
      ) : null}
    </section>
  );
}

type PedidoReparto = MetricasReparto["pedidos"][number];

/** Lo que se sabe que tardó un pedido: solo para ordenar, nunca se enseña como total. */
const conocido = (p: PedidoReparto): number => (p.asignacionMin ?? 0) + (p.salidaMin ?? 0);

/** Tope del eje en minutos: el siguiente múltiplo de 10 (mínimo 10) para que los cortes sean redondos (puro: con test). */
export function topeDeMinutos(pedidos: readonly PedidoReparto[]): number {
  return Math.max(10, Math.ceil(Math.max(0, ...pedidos.map(conocido)) / 10) * 10);
}

/** Dos tramos seguidos: asignar y, desde ahí, salir. Sin el primero no se sabe dónde empieza el segundo, así que no se dibuja: solo se escribe (puro: con test). */
export function tramosDePedido(p: PedidoReparto): readonly { readonly desde: number; readonly hasta: number; readonly tono: "acento" | "suave" }[] {
  if (p.asignacionMin === null) return [];
  const asignar = { desde: 0, hasta: p.asignacionMin, tono: "suave" as const };
  return p.salidaMin === null ? [asignar] : [asignar, { desde: p.asignacionMin, hasta: p.asignacionMin + p.salidaMin, tono: "acento" as const }];
}

function SeccionMetricas({ carga, reintentar }: { readonly carga: Carga<MetricasReparto>; readonly reintentar: () => void }) {
  const t = useT(restaurantesReparto);
  const [todos, setTodos] = useState(false);
  const min = (n: number | null) => (n === null ? t("restaurantes.reparto.metricas.sinDato") : t("restaurantes.reparto.metricas.min", { n }));
  const titulo = t("restaurantes.reparto.metricas.titulo", { dias: DIAS });
  if (carga.fase === "listo" && carga.lectura.estado === "ok" && carga.lectura.datos.pedidos.length === 0) {
    return (
      <section aria-label={titulo} className="card" data-testid="reparto-metricas">
        <EstadoVacio imagen="ruta" titulo={titulo} mensaje={t("restaurantes.reparto.metricas.vacio")} />
      </section>
    );
  }
  const datos = carga.fase === "listo" && carga.lectura.estado === "ok" ? carga.lectura.datos : null;
  const lentos = datos ? [...datos.pedidos].sort((a, b) => conocido(b) - conocido(a)) : [];
  const vistos = todos ? lentos : lentos.slice(0, PEDIDOS_A_LA_VISTA);
  const tope = topeDeMinutos(lentos);
  return (
    <section aria-label={titulo} className="flex flex-col gap-4 card p-[18px]" data-testid="reparto-metricas">
      <h2 className="sec-t">{titulo}</h2>
      {carga.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={titulo} /> : null}
      {carga.fase === "error" ? <EstadoError titulo={t("restaurantes.reparto.metricas.error")} mensaje={carga.mensaje} onReintentar={reintentar} /> : null}
      {carga.fase === "listo" && carga.lectura.estado === "no_disponible" ? <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.reparto.noDisponible")} /> : null}
      {datos ? (
        <>
          {/* Las dos cifras son también la clave de color de los tramos. No se suman: cada promedio sale de sus propios pedidos. */}
          <dl className="m-0 flex flex-wrap gap-x-10 gap-y-3">
            <div>
              <dt className="flex items-center gap-2 text-xs text-muted-foreground">
                <i className="inline-block size-2.5 rounded-[3px] bg-[var(--serie-2)]" aria-hidden="true" />
                {t("restaurantes.reparto.metricas.asignacion")}
              </dt>
              <dd className="m-0 text-2xl font-semibold tabular-nums text-foreground" data-testid="reparto-promedio-asignacion">{min(datos.promedioAsignacionMin)}</dd>
            </div>
            <div>
              <dt className="flex items-center gap-2 text-xs text-muted-foreground">
                <i className="inline-block size-2.5 rounded-[3px] bg-[var(--serie-1)]" aria-hidden="true" />
                {t("restaurantes.reparto.metricas.salida")}
              </dt>
              <dd className="m-0 text-2xl font-semibold tabular-nums text-foreground" data-testid="reparto-promedio-salida">{min(datos.promedioSalidaMin)}</dd>
            </div>
          </dl>
          <FilasEje
            aria={t("restaurantes.reparto.metricas.lentos")}
            min={0}
            max={tope}
            cortes={[0, tope / 2, tope].map((v) => ({ valor: v, texto: t("restaurantes.reparto.metricas.min", { n: v }) }))}
            filas={vistos.map((p) => ({
              id: p.orderId,
              etiqueta: p.folio === null ? t("restaurantes.reparto.metricas.sinFolio") : `#${p.folio}`,
              texto: `${min(p.asignacionMin)} · ${min(p.salidaMin)}`,
              tramos: tramosDePedido(p),
            }))}
          />
          {lentos.length > PEDIDOS_A_LA_VISTA ? (
            <Button type="button" variant="outline" size="sm" className="self-start" aria-expanded={todos} onClick={() => setTodos((v) => !v)}>
              {todos ? t("restaurantes.reparto.metricas.verMenos") : t("restaurantes.reparto.metricas.verTodos", { n: lentos.length })}
            </Button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

const CAMPOS_NUMERICOS: readonly { readonly clave: keyof ConfigReparto; readonly etiqueta: keyof typeof restaurantesReparto; readonly min: number; readonly max: number; readonly nulo?: true; readonly vacio?: keyof typeof restaurantesReparto }[] = [
  { clave: "desempateSegundos", etiqueta: "restaurantes.reparto.config.desempate", min: 0, max: 600 },
  { clave: "sinRepartidorMin", etiqueta: "restaurantes.reparto.config.sinRepartidor", min: 1, max: 120 },
  { clave: "noSalioMin", etiqueta: "restaurantes.reparto.config.noSalio", min: 5, max: 180 },
  { clave: "agenteSinRespuestaMin", etiqueta: "restaurantes.reparto.config.sinRespuesta", min: 2, max: 120 },
  { clave: "sinPedidosMin", etiqueta: "restaurantes.reparto.config.sinPedidos", min: 15, max: 720 },
  { clave: "escalarTrasMin", etiqueta: "restaurantes.reparto.config.escalarMin", min: 1, max: 240, nulo: true, vacio: "restaurantes.reparto.config.vacioMin" },
  { clave: "escalarTrasIntentos", etiqueta: "restaurantes.reparto.config.escalarIntentos", min: 1, max: 10, nulo: true, vacio: "restaurantes.reparto.config.vacioIntentos" },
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
    <section aria-label={t("restaurantes.reparto.config.titulo")} className="card flush" data-testid="reparto-config">
      <Plegado titulo={t("restaurantes.reparto.config.titulo")}>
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
            {CAMPOS_NUMERICOS.map((c) => (
              <div key={c.clave} className="flex flex-col gap-1">
                <Label htmlFor={`reparto-config-${c.clave}`}>{t(c.etiqueta)}</Label>
                <Input
                  id={`reparto-config-${c.clave}`}
                  inputMode="numeric"
                  placeholder={c.vacio ? t(c.vacio) : undefined}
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
              <Button type="submit" disabled={guardando} data-testid="reparto-config-guardar">
                {t("restaurantes.reparto.config.guardar")}
              </Button>
            </div>
          ) : null}
        </form>
      ) : null}
      </Plegado>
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
    <section aria-label={t("restaurantes.reparto.externos.titulo")} className="flex flex-col gap-3 card p-[18px]" data-testid="reparto-externos">
      <h2 className="sec-t">{t("restaurantes.reparto.externos.titulo")}</h2>
      {carga.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.reparto.externos.titulo")} /> : null}
      {carga.fase === "error" ? <EstadoError titulo={t("restaurantes.reparto.externos.error")} mensaje={carga.mensaje} onReintentar={reintentar} /> : null}
      {carga.fase === "listo" && carga.lectura.estado === "no_disponible" ? <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.reparto.noDisponible")} /> : null}
      {carga.fase === "listo" && carga.lectura.estado === "ok" ? (
        carga.lectura.datos.length === 0 ? (
          <EstadoVacio imagen="moto" titulo={t("restaurantes.reparto.externos.titulo")} mensaje={t("restaurantes.reparto.externos.vacio")} />
        ) : (
          <ul className="m-0 flex list-none flex-col p-0" data-testid="reparto-externos-lista">
            {carga.lectura.datos.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 sub text-sm">
                <span className="min-w-0 text-foreground">
                  <span className="font-semibold">{r.nombre}</span>
                  <span className="text-muted-foreground"> · {telefonoLegible(r.telefono)}{r.proveedor ? ` · ${r.proveedor}` : ""}</span>
                </span>
                <span className="flex items-center gap-2">
                  <StatusBadge tone="neutral" dot={false}>{t(r.activo ? "restaurantes.reparto.externos.activo" : "restaurantes.reparto.externos.inactivo")}</StatusBadge>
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
        <Plegado titulo={t("restaurantes.reparto.externos.agregar")}>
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
          <Button type="submit" variant="outline" disabled={guardando} data-testid="reparto-externo-agregar">
            {t("restaurantes.reparto.externos.agregar")}
          </Button>
        </form>
        </Plegado>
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
      <SeccionVigilancia carga={vigilancia} reintentar={reintentarVigilancia} />
      <SeccionMetricas carga={metricas} reintentar={reintentarMetricas} />
      <SeccionExternos ctx={ctx} gestion={gestion} carga={externos} reintentar={reintentarExternos} />
      <SeccionConfig ctx={ctx} gestion={gestion} carga={config} reintentar={reintentarConfig} />
    </PageContainer>
  );
}
