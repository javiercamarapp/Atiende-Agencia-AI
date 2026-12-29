// Cierre del día y resumen semanal (R-42): ventas, canales, cancelaciones y tiempos de entrega por sucursal, congelados por fecha de
// negocio (día local de la sucursal). Solo owner/admin. Todo es agregado: sin teléfonos, nombres ni direcciones. Los periodos ya
// terminados que aún no tienen cierre se ofrecen con un botón REAL que llama al API (idempotente: repetirlo devuelve el mismo cierre).
// Un cierre generado no se recalcula: se rotula con su hora de generación. Sin dato = "—" con su razón (nunca 0 inventado).
import { LogoServicio } from "../../../components/LogoServicio.tsx";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Globe } from "lucide-react";
import { Banknote, Check, Phone, UserRound } from "@atiende/ui/iconos";
import { AvisoFila, BarChartSimple, Button, ChartCard, CifraTexto, DataTable, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, Pila, Popover, PopoverContent, PopoverTrigger, RadioSegmentado, Rejilla, Tarjeta, cn, formatMoney, notify, useT } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import { restaurantesCierres } from "@atiende/ui/i18n/restaurantes/cierres";
import { SinPermiso } from "../components/SinPermiso.tsx";
import { fetchCierres, generarCierre } from "../lib/cierres-client.ts";
import type { CierreFila, CierreTipo, CierresLista } from "../lib/cierres-client.ts";
import { fetchOperacionHoy } from "../lib/hoy-client.ts";
import { RenglonesCfo } from "../cfo/piezas-b.tsx";
import { desdeError } from "../voz/carga.ts";
import type { Carga } from "../voz/carga.ts";
import { formatoDia, formatoMxn, formatoPct } from "../voz/formato-kpi.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const ROLES_CIERRES: ReadonlySet<string> = new Set(["owner", "admin"]);

function etiquetaCanal(canal: CierreFila["porCanal"][number]["canal"], t: Traductor): string {
  return canal === "whatsapp" ? "WhatsApp" : t(`restaurantes.cierres.canal.${canal}` as const);
}

function formatoMin(min: number | null): string {
  return min === null ? "—" : `${min} min`;
}

/** "2026-03-02" + "2026-03-08" -> "2 mar al 8 mar"; un día -> "10 mar". */
function etiquetaPeriodo(c: Pick<CierreFila, "fechaInicio" | "fechaFin">, t: Traductor): string {
  return c.fechaInicio === c.fechaFin ? formatoDia(c.fechaInicio) : t("restaurantes.cierres.periodo", { inicio: formatoDia(c.fechaInicio), fin: formatoDia(c.fechaFin) });
}

export function CierresPage({ apiBaseUrl, token, propertyId, orgSlug, role, fetchImpl }: RestaurantesShellContext & { readonly fetchImpl?: typeof fetch }) {
  const t = useT(restaurantesCierres);
  const puedeVer = ROLES_CIERRES.has(role);
  const [tipo, setTipo] = useState<CierreTipo>("dia");
  const [datos, setDatos] = useState<Carga<CierresLista>>({ estado: "cargando" });
  const [version, setVersion] = useState(0);
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const [generando, setGenerando] = useState<string | null>(null);
  const reintentar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!puedeVer) return;
    let cancelado = false;
    setDatos({ estado: "cargando" });
    (async () => {
      try {
        const lista = await fetchCierres(fetchImpl ?? fetch, apiBaseUrl, token, propertyId, tipo);
        if (!cancelado) setDatos({ estado: "listo", datos: lista });
      } catch (err) {
        if (!cancelado) setDatos(desdeError(err, t("restaurantes.cierres.error.cargar")));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, tipo, version, fetchImpl, puedeVer]);

  // El efectivo que todavía traen los choferes se recibe antes de cerrar. Si no se puede leer, no se dice nada: el cierre no depende de esto.
  const [porEntregar, setPorEntregar] = useState<{ readonly total: number; readonly choferes: number } | null>(null);
  useEffect(() => {
    if (!puedeVer) return;
    let cancelado = false;
    setPorEntregar(null);
    fetchOperacionHoy(fetchImpl ?? fetch, apiBaseUrl, token, propertyId, "dia").then(
      ({ efectivoPorChofer: e }) => {
        const con = e.choferes.filter((c) => c.efectivoPorEntregar > 0);
        if (!cancelado && e.disponible && con.length > 0) setPorEntregar({ total: con.reduce((x, c) => x + c.efectivoPorEntregar, 0), choferes: con.length });
      },
      () => undefined,
    );
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, version, fetchImpl, puedeVer]);

  async function generar(fecha: string) {
    setGenerando(fecha);
    try {
      const r = await generarCierre(fetchImpl ?? fetch, apiBaseUrl, token, propertyId, tipo, fecha);
      notify.success(t(r.estado === "creado" ? "restaurantes.cierres.exito.creado" : "restaurantes.cierres.exito.existia", { periodo: etiquetaPeriodo(r.cierre, t) }));
      setSeleccion(r.cierre.id);
      reintentar();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.cierres.error.generar"));
    } finally {
      setGenerando(null);
    }
  }

  return (
    <PageContainer padding="none">
      <PageHeader
        titulo={t("restaurantes.cierres.titulo")}
        descripcion={t("restaurantes.cierres.descripcion")}
        acciones={
          puedeVer ? (
            <RadioSegmentado<CierreTipo>
              name="tipo-cierre"
              label={t("restaurantes.cierres.tipo.aria")}
              value={tipo}
              onChange={(v) => {
                setSeleccion(null);
                setTipo(v);
              }}
              opciones={[
                { id: "dia", rotulo: t("restaurantes.cierres.tipo.porDia") },
                { id: "semana", rotulo: t("restaurantes.cierres.tipo.porSemana") },
              ]}
            />
          ) : undefined
        }
      />

      {porEntregar && tipo === "dia" ? (
        <AvisoFila
          icono={Banknote}
          data-testid="cierre-efectivo"
          accion={
            <Button asChild size="sm" variant="outline">
              <Link to={`/restaurantes/${orgSlug}/operacion/turno`}>{t("restaurantes.cierres.efectivo.ver")}</Link>
            </Button>
          }
        >
          {t("restaurantes.cierres.efectivo", { count: porEntregar.choferes, total: formatMoney(porEntregar.total) })}
        </AvisoFila>
      ) : null}

      {!puedeVer ? (
        <SinPermiso titulo={t("restaurantes.cierres.sinAcceso")} mensaje={t("restaurantes.cierres.soloRoles.inicio")} />
      ) : datos.estado === "cargando" ? (
        <EstadoCargando etiqueta={t("restaurantes.cierres.cargando")} />
      ) : datos.estado === "no_disponible" ? (
        <EstadoVacio
          imagen="calendario"
          titulo={t("restaurantes.cierres.noDisponible.titulo")}
          mensaje={t("restaurantes.cierres.noDisponible.mensaje")}
        />
      ) : datos.estado === "error" ? (
        <EstadoError mensaje={datos.mensaje} onReintentar={reintentar} />
      ) : (
        <Contenido lista={datos.datos} seleccion={seleccion} onSeleccion={setSeleccion} generando={generando} onGenerar={generar} />
      )}
    </PageContainer>
  );
}

function Contenido({
  lista,
  seleccion,
  onSeleccion,
  generando,
  onGenerar,
}: {
  readonly lista: CierresLista;
  readonly seleccion: string | null;
  readonly onSeleccion: (id: string) => void;
  readonly generando: string | null;
  readonly onGenerar: (fecha: string) => void;
}) {
  const t = useT(restaurantesCierres);
  const actual = lista.cierres.find((c) => c.id === seleccion) ?? lista.cierres[0] ?? null;
  const esDia = lista.tipo === "dia";
  const cronologico = [...lista.cierres].reverse();
  const tituloDefiniciones = t("restaurantes.cierres.definiciones.titulo");
  return (
    <div className="stack" data-testid="cierres">
      {lista.pendientes.length > 0 ? (
        <Tarjeta>
          <div data-testid="cierres-pendientes" className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-ui font-semibold text-foreground">{esDia ? t("restaurantes.cierres.pendientes.dia") : t("restaurantes.cierres.pendientes.semana")}</p>
            <div className="flex flex-wrap gap-1.5">
              {/* El más reciente (viene primero) es el que toca. */}
              {lista.pendientes.map((f, i) => (
                <Button key={f} type="button" size="sm" variant={i === 0 ? "default" : "outline"} loading={generando === f} disabled={generando !== null} onClick={() => onGenerar(f)} data-fecha={f}>
                  {t(esDia ? "restaurantes.cierres.generar.dia" : "restaurantes.cierres.generar.semana", { fecha: formatoDia(f) })}
                </Button>
              ))}
            </div>
          </div>
        </Tarjeta>
      ) : null}

      {actual === null ? (
        <EstadoVacio
          imagen="calendario"
          titulo={esDia ? t("restaurantes.cierres.vacio.dia") : t("restaurantes.cierres.vacio.semana")}
          mensaje={lista.pendientes.length > 0 ? t("restaurantes.cierres.vacio.conPendientes") : t("restaurantes.cierres.vacio.sinPendientes")}
        />
      ) : (
        <Rejilla cols="g21">
          <Detalle cierre={actual} esDia={esDia} />
          <Pila>
            <Tarjeta variante="flush" titulo={esDia ? t("restaurantes.cierres.anteriores.dia") : t("restaurantes.cierres.anteriores.semana")}>
              <ul className="m-0 list-none border-t border-border p-0" aria-label={esDia ? t("restaurantes.cierres.tabla.dia") : t("restaurantes.cierres.tabla.semana")}>
                {lista.cierres.map((c) => {
                  const elegido = c.id === actual.id;
                  return (
                    <li key={c.id} data-cierre={c.fechaInicio} className="border-b border-border last:border-0">
                      <button type="button" aria-pressed={elegido} onClick={() => onSeleccion(c.id)} aria-label={t("restaurantes.cierres.ver.aria", { periodo: etiquetaPeriodo(c, t) })} className={cn("flex min-h-12 w-full items-center justify-between gap-3 px-[18px] py-2 text-left text-ui transition-colors duration-fast hover:bg-canvas", elegido && "bg-primary/5")}>
                        <span className="min-w-0">
                          <span className={cn("block text-foreground", elegido && "font-semibold")}>{etiquetaPeriodo(c, t)}</span>
                          <span className="block text-xs text-muted-foreground">{t("restaurantes.cierres.fila", { pedidos: String(c.pedidos), cancelados: String(c.cancelados) })}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2 font-semibold tabular-nums text-foreground">
                          {formatoMxn(c.ventasCentavos)}
                          <Check className={cn("size-4 text-primary", !elegido && "invisible")} aria-hidden="true" />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Tarjeta>
            <PorCanal cierre={actual} />
            {lista.cierres.length > 1 ? (
              <ChartCard titulo={t("restaurantes.cierres.grafica.ventas")} tamano="M">
                <BarChartSimple hi={cronologico.findIndex((c) => c.id === actual.id)} datos={cronologico.map((c) => ({ dia: c.fechaInicio, valor: c.ventasCentavos }))} etiquetaValor={formatoMxn} />
              </ChartCard>
            ) : null}
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              {t("restaurantes.cierres.zona", { zona: lista.zonaHoraria, hoy: formatoDia(lista.hoy) })}
              <Popover>
                <PopoverTrigger asChild>
                  <Button type="button" variant="link" size="sm" className="h-auto min-h-8 p-0 text-xs max-[860px]:min-h-11">
                    {tituloDefiniciones}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80 text-ui" aria-label={tituloDefiniciones} data-testid="notas-definiciones">
                  {t("restaurantes.cierres.definiciones")}
                </PopoverContent>
              </Popover>
            </p>
          </Pila>
        </Rejilla>
      )}
    </div>
  );
}

function Detalle({ cierre, esDia }: { readonly cierre: CierreFila; readonly esDia: boolean }) {
  const t = useT(restaurantesCierres);
  const comp = cierre.comparativo;
  const notaComp = esDia ? t("restaurantes.cierres.comp.dia") : t("restaurantes.cierres.comp.semana");
  const tiempos = cierre.tiempos;
  const variacion = (pct: number | null | undefined) => (pct === null || pct === undefined ? null : `${pct > 0 ? "↑ " : pct < 0 ? "↓ " : ""}${formatoPct(Math.abs(pct))} ${notaComp}`);
  return (
    <div className="stack min-w-0" data-testid="cierre-detalle" data-cierre-id={cierre.id}>
      <Tarjeta variante="dark" etiqueta={t("restaurantes.cierres.col.ventas")}>
        <p className="text-xs font-semibold">
          {t(esDia ? "restaurantes.cierres.detalle.dia" : "restaurantes.cierres.detalle.semana", {
            periodo: etiquetaPeriodo(cierre, t),
            quien: cierre.generadoPor === "sistema" ? t("restaurantes.cierres.generado.sistema") : t("restaurantes.cierres.generado.equipo"),
          })}
        </p>
        <p className="mt-2 text-[34px] font-semibold leading-tight tracking-[-1px] tabular-nums text-white">
          <CifraTexto texto={formatoMxn(cierre.ventasCentavos)} />
        </p>
        <p className="text-xs">
          {[variacion(comp?.variacionVentasPct), comp ? t("restaurantes.cierres.comparativo", { periodo: etiquetaPeriodo(comp, t), count: comp.pedidos, n: String(comp.pedidos), ventas: formatoMxn(comp.ventasCentavos) }) : null].filter(Boolean).join(" · ")}
        </p>
        <p className="mt-1 text-xs">{t("restaurantes.cierres.kpi.ventasNota")}</p>
      </Tarjeta>

      <Tarjeta titulo={t("restaurantes.cierres.hoja")}>
        <RenglonesCfo
          aria={t("restaurantes.cierres.hoja")}
          filas={[
            { id: "pedidos", etiqueta: t("restaurantes.cierres.col.pedidos"), sub: [variacion(comp?.variacionPedidosPct), cierre.conProblema > 0 ? t("restaurantes.cierres.kpi.conProblema", { n: String(cierre.conProblema) }) : null].filter(Boolean).join(" · "), valor: cierre.pedidos, texto: String(cierre.pedidos) },
            { id: "ticket", etiqueta: t("restaurantes.cierres.kpi.ticket"), sub: cierre.ticketPromedioCentavos === null ? t("restaurantes.cierres.kpi.sinPedidos") : t("restaurantes.cierres.kpi.ticketNota"), valor: cierre.ticketPromedioCentavos, texto: formatoMxn(cierre.ticketPromedioCentavos) },
            { id: "cancelaciones", etiqueta: t("restaurantes.cierres.kpi.cancelaciones"), sub: cierre.cancelacionPct === null ? t("restaurantes.cierres.kpi.sinCancelaciones") : t("restaurantes.cierres.kpi.cancelacionesNota", { pct: formatoPct(cierre.cancelacionPct), monto: formatoMxn(cierre.canceladosCentavos), n: String(cierre.noRecogidos) }), valor: cierre.cancelados, texto: String(cierre.cancelados) },
            { id: "entrega", etiqueta: t("restaurantes.cierres.kpi.tiempo"), sub: tiempos.entregados === 0 ? t("restaurantes.cierres.kpi.sinEntregas") : t("restaurantes.cierres.kpi.tiempoNota", { mediana: formatoMin(tiempos.medianaMin), p90: formatoMin(tiempos.p90Min), n: String(tiempos.entregados) }), valor: tiempos.promedioMin, texto: formatoMin(tiempos.entregados === 0 ? null : tiempos.promedioMin) },
          ]}
        />
      </Tarjeta>

      {cierre.porDia ? (
        <Tarjeta variante="flush" titulo={t("restaurantes.cierres.porDia")}>
          <DataTable<NonNullable<CierreFila["porDia"]>[number]>
            etiqueta={t("restaurantes.cierres.porDia.aria")}
            filas={[...cierre.porDia]}
            obtenerId={(d) => d.fecha}
            atributosFila={(d) => ({ "data-dia": d.fecha })}
            vacio={{ titulo: t("restaurantes.cierres.porDia.vacio"), mensaje: t("restaurantes.cierres.sinDatos") }}
            paginacion={false}
            vista="tabla"
            className="[&_table]:min-w-0"
            columnas={[
              { id: "dia", encabezado: t("restaurantes.cierres.col.dia"), principal: true, celda: (d) => formatoDia(d.fecha) },
              { id: "pedidos", encabezado: t("restaurantes.cierres.col.pedidos"), alinear: "right", className: "tabular-nums", celda: (d) => d.pedidos },
              { id: "ventas", encabezado: t("restaurantes.cierres.col.ventas"), alinear: "right", className: "tabular-nums", celda: (d) => formatoMxn(d.ventasCentavos) },
            ]}
          />
        </Tarjeta>
      ) : null}
    </div>
  );
}

function PorCanal({ cierre }: { readonly cierre: CierreFila }) {
  const t = useT(restaurantesCierres);
  const canales = cierre.porCanal.filter((c) => c.canal !== "web" || c.pedidos > 0 || c.cancelados > 0 || c.ventasCentavos > 0);
  return (
    <Tarjeta titulo={t("restaurantes.cierres.porCanalVentas")}>
      <RenglonesCfo
        barra
        aria={t("restaurantes.cierres.porCanal.aria")}
        sinDatos={t("restaurantes.cierres.kpi.sinPedidos")}
        filas={canales.map((c) => ({ id: c.canal, icono: c.canal === "whatsapp" ? <LogoServicio nombre="WhatsApp" /> : <span className="placa" aria-hidden="true">{c.canal === "voice" ? <Phone /> : c.canal === "admin" ? <UserRound /> : <Globe />}</span>, etiqueta: etiquetaCanal(c.canal, t), sub: t("restaurantes.cierres.fila", { pedidos: String(c.pedidos), cancelados: String(c.cancelados) }), valor: c.ventasCentavos, texto: formatoMxn(c.ventasCentavos) }))}
      />
    </Tarjeta>
  );
}
