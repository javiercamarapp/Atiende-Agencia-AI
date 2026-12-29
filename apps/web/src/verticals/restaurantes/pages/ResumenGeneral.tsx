// «Todo el grupo» de restaurantes (/restaurantes/:orgSlug/general): TODAS las sucursales de la organizacion en una vista: H1 con la frase de
// las cifras clave, una linea de contexto (fuentes y fecha), tira de KPI, sucursales por venta con su barra, «Requiere tu atencion» y
// «Pregúntale a tus datos».
//
// Datos: SOLO la vista `/admin/cfo/resumen` (dueño/admin, accion `cfo.ver`). No hay endpoint nuevo: el CFO ya fija el alcance desde la
// membresia verificada (toda la organizacion o las sucursales del admin acotado), incluye las sucursales de «solo venta local» con su
// venta importada de SoftRestaurant y declara sus fuentes. Sin modelo de IA: todo es determinista. «Pregúntale a tus datos» abre el
// Copiloto de restaurantes, cuyo alcance de datos ya es el de la membresia (todas las sucursales para el dueño), nunca la sucursal activa.
import { CircleX } from "lucide-react";
import { Banknote, MessageCircle, Receipt, ShoppingBag } from "@atiende/ui/iconos";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button, Card, CifraKpi, DataTable, EstadoCargando, EstadoError, EstadoVacio, FilaKpi, Input, LogoNegocio, PageContainer, PageHeader, RadioSegmentado, Rejilla, Semaforo, Tarjeta, cn, useT, conPct } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { BarraConMarca } from "@atiende/ui/plan/BarraConMarca";
import { general } from "@atiende/ui/i18n/general";
import type { ResumenVista } from "@atiende/domain-restaurantes/cfo";
import { SinPermiso } from "../components/SinPermiso.tsx";
import { nombreTitular } from "../cfo/formato.ts";
import { CfoNoDisponibleError, CfoSinAccesoError, fetchResumen, type ContextoCfo } from "../cfo/cfo-client.ts";
import { enlaceDeAccion } from "../cfo/contexto.ts";
import { ATAJOS_RANGO, atajoActivo, escribirFiltros, hoyLocal, leerFiltros, rangoElegido, type FiltrosCfo } from "../cfo/filtros-url.ts";
import { PAGINAS_CFO } from "../cfo/paginas.ts";
import { TablaODosLineas } from "../cfo/piezas-b.tsx";
import { puedeEn } from "../lib/permisos.ts";
import { ATAJOS_RESUMEN_GENERAL, armarAtencion, armarComparativo, armarEstadoDatos, sucursalLider, porVenta, variacionDe, type AtajoResumenGeneral, type FilaComparativo } from "../lib/resumen-general.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

type Carga = { readonly fase: "cargando" } | { readonly fase: "listo"; readonly d: ResumenVista } | { readonly fase: "sin_acceso" } | { readonly fase: "no_disponible" } | { readonly fase: "error" };

const MONTO = "font-semibold text-foreground";
const PESTANAS_CFO: ReadonlySet<string> = new Set(PAGINAS_CFO.map((p) => p.slug));
const ETIQUETA_ATAJO = { "7d": "general.periodo.7d", "30d": "general.periodo.30d", mes: "general.periodo.mes", "12m": "general.periodo.12m" } as const;

/** Envuelve en <strong> los valores de las variables (la frase de Rovaq lleva las cifras en negritas) sin perder la traduccion. */
function conNegritas(texto: string, valores: readonly string[]): ReactNode[] {
  const marcados = valores.filter((v) => v.length > 0);
  if (marcados.length === 0) return [texto];
  const re = new RegExp(`(${marcados.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  return texto.split(re).map((p, i) => (marcados.includes(p) ? <strong key={i}>{p}</strong> : p));
}

export interface ResumenGeneralPageProps extends RestaurantesShellContext {
  /** Inyectable en pruebas. */
  readonly fetchImpl?: typeof fetch;
  readonly hoy?: string;
}

export function ResumenGeneralPage(props: ResumenGeneralPageProps) {
  const t = useT(general);
  if (!puedeEn(props.role, "cfo.ver")) {
    return (
      <PageContainer>
        <PageHeader titulo={t("general.titulo")} />
        <SinPermiso titulo={t("general.sinAcceso.titulo")} mensaje={t("general.sinAcceso.mensaje")} />
      </PageContainer>
    );
  }
  return <ResumenGeneralConAcceso {...props} />;
}

function ResumenGeneralConAcceso({ apiBaseUrl, token, propertyId, orgSlug, capacidades, sucursales, fetchImpl, hoy: hoyProp }: ResumenGeneralPageProps) {
  const t = useT(general);
  const f = useFormatos();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const hoy = hoyProp ?? hoyLocal();
  // Siempre toda la organizacion (las sucursales que permite la membresia): el filtro de sucursal del CFO no aplica aqui.
  const filtros: FiltrosCfo = { ...leerFiltros(sp, hoy), sucursales: null, vista: "total" };
  // Sin rango en el enlace, el de omision puede moverse al ultimo periodo con datos (lo decide y lo dice el servidor); el elegido nunca.
  const elegido = rangoElegido(sp);
  const base = `/restaurantes/${encodeURIComponent(orgSlug)}`;
  const api = useMemo<ContextoCfo>(() => ({ fetchImpl: fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a)), apiBaseUrl, token, propertyId }), [fetchImpl, apiBaseUrl, token, propertyId]);
  const [carga, setCarga] = useState<Carga>({ fase: "cargando" });
  const [intento, setIntento] = useState(0);
  const [pregunta, setPregunta] = useState("");

  useEffect(() => {
    let vigente = true;
    setCarga({ fase: "cargando" });
    fetchResumen(api, filtros, "impacto", !elegido).then(
      (d) => vigente && setCarga({ fase: "listo", d }),
      (e: unknown) => {
        if (!vigente) return;
        if (e instanceof CfoSinAccesoError) setCarga({ fase: "sin_acceso" });
        else if (e instanceof CfoNoDisponibleError) setCarga({ fase: "no_disponible" });
        else setCarga({ fase: "error" });
      },
    );
    return () => {
      vigente = false;
    };
    // `filtros` se deriva de la URL en cada render: la carga depende solo del rango y de la API.
  }, [api, filtros.desde, filtros.hasta, filtros.comparar, elegido, intento]);

  const elegirAtajo = (id: string) => {
    const r = ATAJOS_RANGO.find((a) => a.id === id)?.rango(hoy);
    if (r) setSp(escribirFiltros(new URLSearchParams(sp), { ...filtros, ...r }), { replace: true });
  };
  const preguntar = (texto: string) => {
    const q = texto.trim();
    if (q) navigate(`${base}/copiloto?q=${encodeURIComponent(q.slice(0, 500))}`, { state: { enviar: true } });
  };
  const alEnviar = (e: FormEvent) => {
    e.preventDefault();
    preguntar(pregunta);
  };

  const dinero = (centavos: number | null) => (centavos === null ? null : f.moneda(centavos / 100, { decimales: 0 }));
  const fecha = (dia: string, estilo: "diaMes" | "media") => f.fecha(`${dia}T12:00:00`, estilo);
  const textoRango = (r: { readonly desde: string; readonly hasta: string }) => (r.desde === r.hasta ? fecha(r.hasta, "media") : `${fecha(r.desde, r.desde.slice(0, 4) === r.hasta.slice(0, 4) ? "diaMes" : "media")} – ${fecha(r.hasta, "media")}`);

  if (carga.fase === "cargando") return <PageContainer><EstadoCargando etiqueta={t("general.cargando")} /></PageContainer>;
  if (carga.fase === "sin_acceso") return <PageContainer><SinPermiso titulo={t("general.sinAcceso.titulo")} mensaje={t("general.sinAcceso.mensaje")} nivel={1} /></PageContainer>;
  if (carga.fase === "no_disponible") return <PageContainer><EstadoVacio imagen="fachada" titulo={t("general.noDisponible.titulo")} mensaje={t("general.noDisponible.mensaje")} /></PageContainer>;
  if (carga.fase === "error") return <PageContainer><EstadoError titulo={t("general.error.titulo")} mensaje={t("general.error.mensaje")} onReintentar={() => setIntento((n) => n + 1)} /></PageContainer>;

  const { d } = carga;
  // Lo que se ve es lo que respondio el servidor: puede ser otro periodo que el de omision.
  const visto = d.periodoPedido ? { desde: d.periodo.desde, hasta: d.periodo.hasta } : filtros;
  const rango = textoRango(visto);
  const atajo = atajoActivo(visto.desde, visto.hasta, hoy);
  const avisoUltima = d.sinVentasNuevas ? t(capacidades?.whatsapp === false ? "general.ultimaVenta.conectar" : "general.ultimaVenta", { fecha: fecha(d.sinVentasNuevas.ultimaVenta, "media") }) : null;
  const comparativo = armarComparativo(d);
  const estado = armarEstadoDatos(d);
  const atencion = armarAtencion(d.hallazgos);
  const lider = sucursalLider(comparativo);
  const n = comparativo.filas.length;
  const totalTexto = dinero(d.titular.cifra.valor);
  const liderPct = lider?.participacion != null ? f.porcentaje(lider.participacion, 1) : null;
  const fraseVentas = totalTexto ? t("general.frase.ventas", { count: n, total: totalTexto, rango }) : t("general.frase.sinVentas", { rango });
  const fraseTop = lider && liderPct && n > 1 ? ` ${t("general.frase.top", { sucursal: lider.nombre, pct: liderPct })}` : "";
  const kpi = (id: string) => d.kpis.total.kpis.find((k) => k.id === id);
  const k = (id: string) => kpi(id)?.valor.valor ?? null;
  const cifra = (etiqueta: string, valor: string | null, id: string, icono: typeof Banknote) => {
    const v = valor === null ? undefined : variacionDe(kpi(id));
    return <CifraKpi icono={icono} etiqueta={etiqueta} valor={valor ?? "—"} delta={v ?? null} sub={valor === null ? t("general.kpi.sinDato") : v ? t("general.kpi.vsAnterior") : v === null ? t("general.kpi.sinComparable") : undefined} />;
  };
  const ordenadas = porVenta(comparativo.filas);
  const nombreDe = (fila: FilaComparativo) => (fila.activa ? fila.nombre : `${fila.nombre} (${t("general.fila.inactiva")})`);
  const logoDe = (fila: FilaComparativo) => <LogoNegocio nombre={fila.nombre} logoUrl={sucursales?.find((s) => s.propertyId === fila.propertyId)?.logoUrl ?? null} />;
  // «Entrar» a la sucursal: sus estadísticas del mismo periodo.
  const enlaceDe = (fila: FilaComparativo) => `${base}/cfo/resumen?${escribirFiltros(new URLSearchParams(), { ...filtros, ...visto, sucursales: [fila.propertyId] }).toString()}`;
  const ventaDe = (fila: FilaComparativo) => (comparativo.origen === "softrestaurant" ? fila.ventasNegocio : fila.ventas);

  const escala = Math.max(0, ...comparativo.filas.flatMap((x) => [ventaDe(x) ?? 0, x.antes ?? 0]));
  const hayAntes = comparativo.filas.some((x) => x.antes !== null && x.antes > 0);

  return (
    <PageContainer padding="none" data-testid="resumen-general">
      <PageHeader
        titulo={t("general.titulo")}
        descripcion={<span data-testid="resumen-general-frase">{conNegritas(`${fraseVentas}${fraseTop}`, [totalTexto ?? "", rango, lider && fraseTop ? lider.nombre : "", fraseTop && liderPct ? liderPct : ""])}</span>}
        acciones={
          <RadioSegmentado<string>
            name="resumen-general-periodo"
            label={t("general.periodo.etiqueta")}
            value={atajo}
            onChange={elegirAtajo}
                        opciones={[
              ...ATAJOS_RESUMEN_GENERAL.map((id: AtajoResumenGeneral) => ({ id, rotulo: t(ETIQUETA_ATAJO[id]) })),
              ...(ATAJOS_RESUMEN_GENERAL.includes(atajo as AtajoResumenGeneral) ? [] : [{ id: atajo, rotulo: t("general.periodo.otro") }]),
            ]}
          />
        }
      />

        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground" data-testid="resumen-general-datos" aria-label={t("general.datos.etiqueta")}>
          {(d.periodoPedido || avisoUltima) && (
            <span data-testid="resumen-general-ultima-venta">
              {[d.periodoPedido ? t("general.periodoPedido", { pedido: textoRango(d.periodoPedido), rango }) : null, avisoUltima].filter(Boolean).join(" ")}
            </span>
          )}
          <span>
            {t("general.datos.linea", { con: estado.conDatos, total: estado.total, fecha: estado.hasta ? fecha(estado.hasta, "media") : t("general.datos.sinFecha") })}
            {estado.sinCargar.length > 0 && `; ${t("general.datos.sinCargar", { lista: f.lista(estado.sinCargar) })}`}.
          </span>
          <Link className="toque inline-block font-medium text-primary underline-offset-2 hover:underline" to={`${base}/cfo/resumen`}>{t("general.datos.verCfo")}</Link>
        </p>

        <section aria-label={t("general.kpis.etiqueta")}>
          <FilaKpi>
            {cifra(nombreTitular(d.titular), totalTexto, d.titular.origen === "softrestaurant" ? "ventas_negocio_sr" : "ventas_netas", Banknote)}
            {d.titular.origen === "softrestaurant"
              ? cifra(t(comparativo.conOtrasVentas ? "general.kpi.ventas" : "general.kpi.ventasAgente"), dinero(k("ventas_netas")), "ventas_netas", MessageCircle)
              : cifra(t("general.kpi.cancelacion"), k("cancelacion_pct") === null ? null : conPct(k("cancelacion_pct")!), "cancelacion_pct", CircleX)}
            {cifra(t("general.kpi.pedidos"), k("pedidos") === null ? null : f.numero(k("pedidos") as number), "pedidos", ShoppingBag)}
            {cifra(t("general.kpi.ticket"), dinero(k("ticket")), "ticket", Receipt)}
          </FilaKpi>
        </section>

        <Tarjeta variante="flush" titulo={t("general.comparativo.titulo")}>
          <p className="px-[18px] pb-2 text-xs text-muted-foreground">{t("general.comparativo.descripcion")}{hayAntes ? <span className="hidden lg:inline"> {t("general.comparativo.marca")}.</span> : null}</p>
          <div className="max-lg:px-[18px] max-lg:pb-2">
          <TablaODosLineas
            barra
            aria={t("general.comparativo.titulo")}
            filas={ordenadas.map((fila) => ({
              id: fila.propertyId,
              etiqueta: nombreDe(fila),
              icono: logoDe(fila),
              sub: [
                fila.participacion === null ? "" : f.porcentaje(fila.participacion, 1),
                fila.pedidos === null ? "" : t("general.fila.pedidos", { n: f.numero(fila.pedidos) }),
                fila.ticket === null ? "" : `${t("general.col.ticket")} ${dinero(fila.ticket)}`,
                fila.variacion ? `${fila.variacion.pct > 0 ? "↑ " : fila.variacion.pct < 0 ? "↓ " : ""}${conPct(Math.abs(fila.variacion.pct))}` : "",
              ].filter(Boolean).join(" · "),
              valor: fila.participacion,
              texto: dinero(ventaDe(fila)) ?? "—",
              ariaLabel: t("general.fila.ver", { nombre: nombreDe(fila) }),
              onClick: () => navigate(enlaceDe(fila)),
            }))}
            tabla={
          <DataTable<FilaComparativo>
            etiqueta={t("general.comparativo.titulo")}
            filas={ordenadas}
            obtenerId={(fila) => fila.propertyId}
            paginacion={false}
            vista="tabla"
            atributosFila={(fila) => ({ "data-sucursal": fila.nombre })}
            columnas={[
              { id: "sucursal", encabezado: t("general.col.sucursal"), principal: true, className: "w-64", celda: (fila) => <Link to={enlaceDe(fila)} className="toque flex items-center gap-2.5 font-medium text-foreground hover:underline" title={t("general.fila.ver", { nombre: nombreDe(fila) })}>{logoDe(fila)}<span className="min-w-0">{nombreDe(fila)}</span></Link> },
              { id: "barra", encabezado: "", className: "w-1/3", celda: (fila) => <BarraConMarca valor={ventaDe(fila)} max={escala} antes={fila.antes} resaltada={fila === lider} textoAntes={fila.antes === null ? undefined : t("general.fila.antes", { monto: dinero(fila.antes) ?? "—" })} /> },
              { id: "variacion", encabezado: t("general.col.variacion"), alinear: "right", className: "tabular-nums", celda: (fila) => <Delta v={fila.variacion} /> },
              { id: "participacion", encabezado: t("general.col.participacion"), alinear: "right", className: "tabular-nums", celda: (fila) => (fila.participacion === null ? "—" : f.porcentaje(fila.participacion, 1)) },
              { id: "pedidos", encabezado: t("general.col.pedidos"), alinear: "right", className: "tabular-nums", celda: (fila) => (fila.pedidos === null ? "—" : f.numero(fila.pedidos)) },
              { id: "ticket", encabezado: t("general.col.ticket"), alinear: "right", className: "tabular-nums", celda: (fila) => dinero(fila.ticket) ?? "—" },
              // La venta que manda (la de la barra y la participación) va al final, en negritas.
              { id: "agente", encabezado: t("general.col.ventasAgente"), alinear: "right", className: cn("whitespace-nowrap tabular-nums", !comparativo.conOtrasVentas && !comparativo.conVentasNegocio && MONTO), celda: (fila) => dinero(fila.ventasAgente) ?? "—" },
              ...(comparativo.conOtrasVentas ? [{ id: "ventas", encabezado: t("general.col.ventas"), alinear: "right" as const, className: cn("whitespace-nowrap tabular-nums", !comparativo.conVentasNegocio && MONTO), celda: (fila: FilaComparativo) => dinero(fila.ventas) ?? "—" }] : []),
              ...(comparativo.conVentasNegocio ? [{ id: "negocio", encabezado: t("general.col.ventasNegocio"), alinear: "right" as const, className: cn("whitespace-nowrap tabular-nums", MONTO), celda: (fila: FilaComparativo) => dinero(fila.ventasNegocio) ?? "—" }] : []),
            ]}
          />
            }
          />
          </div>
        </Tarjeta>

        <Rejilla cols="g21">
          <Card className="p-[18px]" data-testid="resumen-general-atencion">
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <h2 className="sec-t">
                {t("general.atencion.titulo")} <span className="font-normal text-muted-foreground">({atencion.total})</span>
              </h2>
              {atencion.total > atencion.avisos.length && <Link className="toque text-xs font-medium text-primary hover:underline" to={`${base}/cfo/resumen`}>{t("general.atencion.verTodo")}</Link>}
            </div>
            {atencion.avisos.length === 0 ? (
              <p className="text-ui text-muted-foreground">{avisoUltima ?? t("general.atencion.vacio")}</p>
            ) : (
              <ul className="divide-y divide-border">
                {atencion.avisos.map((a) => {
                  const href = enlaceDeAccion(a.ruta, base, filtros, PESTANAS_CFO);
                  const cuerpo = (
                    <>
                      <span className="min-w-0 flex-1">
                        <span className="block text-ui font-medium text-foreground">{a.titulo}</span>
                        <span className="block text-xs text-muted-foreground">{a.nota}</span>
                        {a.urgente && <Semaforo estado="rojo" texto={t("general.atencion.urgente")} className="mt-0.5" />}
                      </span>
                      <span className="shrink-0 text-ui font-semibold tabular-nums">{a.cifra}</span>
                    </>
                  );
                  return (
                    <li key={a.id} data-testid="resumen-general-aviso" data-urgente={a.urgente ? "1" : "0"}>
                      {href ? (
                        <Link to={href} className="flex min-w-0 items-start gap-2.5 py-2 hover:bg-muted/40">{cuerpo}</Link>
                      ) : (
                        <div className="flex min-w-0 items-start gap-2.5 py-2">{cuerpo}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card className="p-[18px]" data-testid="resumen-general-preguntar">
            <h2 className="sec-t">{t("general.preguntar.titulo")}</h2>
            <p className="mb-2 text-xs text-muted-foreground">{t("general.preguntar.descripcion", { count: n })}</p>
            <form onSubmit={alEnviar} className="flex min-w-0 flex-wrap gap-2">
              <Input aria-label={t("general.preguntar.campo")} placeholder={t("general.preguntar.placeholder")} value={pregunta} maxLength={500} onChange={(e) => setPregunta(e.target.value)} className="min-w-40 flex-1" />
              <Button type="submit" variant="outline" disabled={pregunta.trim().length === 0}>{t("general.preguntar.enviar")}</Button>
            </form>
          </Card>
        </Rejilla>
    </PageContainer>
  );
}

function Delta({ v }: { readonly v: FilaComparativo["variacion"] }) {
  if (!v) return <>—</>;
  const tono = v.pct === 0 ? "neutro" : v.bueno ? "bueno" : "malo";
  return (
    <span className={cn("delta", tono === "bueno" ? "text-success" : tono === "malo" ? "text-destructive" : "text-muted-foreground")} data-tono={tono}>
      {v.pct > 0 ? "↑ " : v.pct < 0 ? "↓ " : ""}
      {conPct(Math.abs(v.pct))}
    </span>
  );
}
