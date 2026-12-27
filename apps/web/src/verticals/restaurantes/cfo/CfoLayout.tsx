// CFO-07 · marco del apartado CFO (`/restaurantes/:orgSlug/cfo/*`): encabezado, barra de filtros fija (rango, sucursales, comparar, Total / Por
// sucursal, Exportar), pestañas del registro `paginas.ts` y el drill-down a pedidos. El estado de los filtros vive en la URL
// (`?desde&hasta&sucursales&comparar[&vista]`) para que un enlace comparta la vista. Fail-closed: sin `cfo.ver` (o con 403) no se pinta ninguna cifra.
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { SearchX } from "lucide-react";
import type { FiltroPedidosDetalle } from "@atiende/domain-restaurantes/cfo";
import { Callout, EstadoCargando, EstadoVacio, PageContainer, PageHeader, cn, notify, useT } from "@atiende/ui";
import { restaurantesCfo } from "@atiende/ui/i18n/restaurantes/cfo";
import { puedeEn } from "../lib/permisos.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { CfoExportarNoDisponibleError, descargarExportacionCfo, fetchAlcance, guardarArchivo, type ContextoCfo, type FormatoExportacionCfo } from "./cfo-client.ts";
import { aplicarDrill, filtroDeParams, pedidosAbiertos, quitarDrill, type CfoPaginaProps } from "./contexto.ts";
import { escribirFiltros, etiquetaRangoCorto, hoyLocal, leerFiltros, rangoElegido, ultimoPeriodoConDatos, type FiltrosCfo } from "./filtros-url.ts";
import { FiltrosCfoBarra } from "./FiltrosCfo.tsx";
import { PAGINAS_CFO, SLUG_INICIAL_CFO } from "./paginas.ts";
import { PedidosDrill } from "./PedidosDrill.tsx";
import { AvisoNoSustitucion, CargaCfoVista, HuecoAvisosCfo, SinAccesoCfo } from "./piezas.tsx";
import { useCargaCfo } from "./use-carga-cfo.ts";

export type CfoLayoutProps = RestaurantesShellContext & {
  readonly fetchImpl?: typeof fetch;
  /** Solo para pruebas: fija «hoy» (`YYYY-MM-DD`). */
  readonly hoy?: string;
};

export function CfoLayout(props: CfoLayoutProps) {
  // Rol sin `cfo.ver` (o desconocido): ni siquiera se piden datos.
  if (!puedeEn(props.role, "cfo.ver")) return <SinAccesoCfo pantallaCompleta />;
  return <CfoLayoutConAcceso {...props} />;
}

function CfoLayoutConAcceso({ apiBaseUrl, token, propertyId, orgSlug, role, capacidades, fetchImpl, hoy }: CfoLayoutProps) {
  const t = useT(restaurantesCfo);
  const navRef = useRef<HTMLElement>(null);
  const [hueco, setHueco] = useState<HTMLElement | null>(null);
  const [sp, setSp] = useSearchParams();
  const slugActual = (useParams()["*"] ?? "").split("/")[0] || SLUG_INICIAL_CFO;
  const hoyStr = useMemo(() => hoy ?? hoyLocal(), [hoy]);
  const filtros = useMemo(() => leerFiltros(sp, hoyStr), [sp, hoyStr]);
  const base = `/restaurantes/${orgSlug}`;
  const api = useMemo<ContextoCfo>(() => ({ fetchImpl: fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a)), apiBaseUrl, token, propertyId }), [fetchImpl, apiBaseUrl, token, propertyId]);

  const { carga, recargar } = useCargaCfo(() => fetchAlcance(api), [api]);

  // Un enlace sin fechas se completa con el rango por defecto, para que lo que se comparte sea exactamente lo que se ve. Si ese rango quedó después de la última
  // venta (cuenta recién cargada), se abre en el último periodo con datos y se dice; con fechas en el enlace o elegidas en la barra nunca se cambia nada.
  const [pedido, setPedido] = useState<{ readonly desde: string; readonly hasta: string } | null>(null);
  const listo = rangoElegido(sp);
  useEffect(() => {
    if (listo || carga.estado === "cargando") return;
    const dias = carga.estado === "listo" ? [...carga.datos.cobertura.pedidos.map((c) => c.ultimoDia), ...carga.datos.cobertura.softrestaurant.map((c) => c.diaMax)] : [];
    const mover = ultimoPeriodoConDatos(filtros, dias.filter((x): x is string => x !== null).sort().at(-1) ?? null);
    setPedido(mover ? { desde: filtros.desde, hasta: filtros.hasta } : null);
    setSp(escribirFiltros(sp, { ...filtros, ...mover }), { replace: true });
  }, [sp, listo, filtros, setSp, carga]);

  // Filtros EFECTIVOS, calculados UNA vez: la URL manda, pero solo con sucursales que este actor puede ver. Una ajena o borrada se descarta (el API
  // respondería 403 y se leería como «sin acceso»). Todo lo que sale hacia el API (páginas, drill, exportar) y todo lo que se escribe en la URL parte de aquí.
  const alcanceListo = carga.estado === "listo" ? carga.datos : null;
  const { filtrosEf, descartadas, validas } = useMemo(() => {
    if (!alcanceListo || filtros.sucursales === null) return { filtrosEf: filtros, descartadas: false, validas: filtros.sucursales };
    const permitidas = new Set(alcanceListo.sucursales.map((s) => s.propertyId.toLowerCase()));
    const ok = filtros.sucursales.filter((id) => permitidas.has(id));
    const hay = ok.length !== filtros.sucursales.length;
    return { filtrosEf: hay ? { ...filtros, sucursales: ok.length > 0 ? ok : null } : filtros, descartadas: hay, validas: ok };
  }, [alcanceListo, filtros]);

  // Al primer cambio la sucursal ajena sale de la URL (parte de `filtrosEf`), y con ella el aviso.
  const setFiltros = useCallback(
    (cambios: Partial<FiltrosCfo>) => {
      if (cambios.desde !== undefined || cambios.hasta !== undefined) setPedido(null);
      setSp(escribirFiltros(quitarDrill(sp), { ...filtrosEf, ...cambios }));
    },
    [sp, filtrosEf, setSp],
  );
  const abrirPedidos = useCallback((f: FiltroPedidosDetalle) => setSp(aplicarDrill(escribirFiltros(sp, filtrosEf), f)), [sp, filtrosEf, setSp]);

  const pagina = PAGINAS_CFO.find((p) => p.slug === slugActual) ?? null;
  // Con nueve pestañas la barra se desplaza: la activa siempre queda a la vista (también al entrar por un enlace).
  useEffect(() => {
    // Por referencia y no por aria-label: el rotulo cambia con el idioma.
    navRef.current?.querySelector("[aria-current=page]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [slugActual, carga.estado]);
  const disponibles = useMemo(() => new Set(PAGINAS_CFO.map((p) => p.slug)), []);

  const [exportando, setExportando] = useState<FormatoExportacionCfo | null>(null);
  const [exportarOculto, setExportarOculto] = useState(false);
  async function exportar(formato: FormatoExportacionCfo) {
    if (!pagina?.vistaExportacion) return;
    setExportando(formato);
    try {
      guardarArchivo(await descargarExportacionCfo(api, filtrosEf, pagina.vistaExportacion, formato));
      notify.success(t("restaurantes.cfo.exportado", { pagina: pagina.etiqueta, formato: formato === "xlsx" ? "Excel" : "PDF" }));
    } catch (err) {
      if (err instanceof CfoExportarNoDisponibleError) {
        setExportarOculto(true);
        notify.error(t("restaurantes.cfo.exportarNoDisponible"));
      } else {
        notify.error(err instanceof Error ? err.message : t("restaurantes.cfo.exportarError"));
      }
    } finally {
      setExportando(null);
    }
  }

  return (
    <PageContainer padding="none" data-testid="cfo-layout">
      <PageHeader
        titulo={t("restaurantes.cfo.titulo")}
        descripcion={t("restaurantes.cfo.descripcion")}
        meta={carga.estado === "listo" && !carga.datos.alcance.organizacionCompleta ? <span className="text-xs text-muted-foreground">{t("restaurantes.cfo.tusSucursales", { n: carga.datos.sucursales.length })}</span> : undefined}
      />
      <CargaCfoVista carga={carga} onReintentar={recargar} etiqueta={t("restaurantes.cfo.cargando")}>
        {(alcance) => {
          const paginaProps: CfoPaginaProps = { api, role, orgSlug, base, filtros: filtrosEf, alcance, setFiltros, abrirPedidos, pestanasDisponibles: disponibles, sinWhatsapp: capacidades?.whatsapp === false };
          const Pagina = pagina?.componente;
          const tabParams = escribirFiltros(quitarDrill(sp), filtrosEf);
          return (
            <>
              <nav ref={navRef} aria-label={t("restaurantes.cfo.secciones")} className="scrollbar-none -mx-1 overflow-x-auto px-1">
                <ul className="tabs mb-0 min-w-max flex-nowrap sm:min-w-0 sm:flex-wrap">
                  {PAGINAS_CFO.map((p) => {
                    const activa = p.slug === slugActual;
                    return (
                      <li key={p.slug}>
                        <Link
                          to={`${base}/cfo/${p.slug}?${tabParams.toString()}`}
                          aria-current={activa ? "page" : undefined}
                          data-testid={`pestana-${p.slug}`}
                          className={cn("tab", activa && "on")}
                        >
                          {p.etiqueta}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>
              <FiltrosCfoBarra
                filtros={filtrosEf}
                alcance={alcance}
                hoy={hoyStr}
                onCambiar={setFiltros}
                porSucursal={pagina?.porSucursal === true}
                exportar={{ visible: puedeEn(role, "cfo.exportar") && Boolean(pagina?.vistaExportacion) && !exportarOculto, pdf: !pagina?.soloExcel, exportando, onExportar: (f) => void exportar(f) }}
              />
              <p className="hidden min-h-8 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground has-[[data-avisos]]:flex has-[[data-periodo]]:flex" data-testid="cfo-contexto">
                {pedido && (
                  <span data-testid="cfo-periodo-con-datos" data-periodo="">
                    {t("restaurantes.cfo.periodoPedido", { pedido: etiquetaRangoCorto(pedido.desde, pedido.hasta, hoyStr), rango: etiquetaRangoCorto(filtrosEf.desde, filtrosEf.hasta, hoyStr) })}
                  </span>
                )}
                {pedido && <span aria-hidden="true" className="hidden sm:[&:has(+_:not(:empty))]:inline">·</span>}
                <span ref={setHueco} />
              </p>
              {descartadas && (
                <Callout tone="warning" data-testid="cfo-sucursal-descartada">
                  {t("restaurantes.cfo.sucursalDescartada", { lo: t(validas && validas.length > 0 ? "restaurantes.cfo.sucursalDescartadaSolo" : "restaurantes.cfo.sucursalDescartadaTodas") })}
                </Callout>
              )}
              {!listo ? (
                <EstadoCargando className="min-h-[70vh] content-start" etiqueta={t("restaurantes.cfo.cargandoSeccion")} />
              ) : Pagina ? (
                // Al cambiar un filtro las cifras anteriores siguen en pantalla hasta que llegan las nuevas: se atenúan y se dice (la pestaña marca `aria-busy`).
                // Mientras carga guarda el alto de la pantalla: el aviso legal no aparece arriba para luego irse abajo.
                <div className="group/seccion min-w-0 has-[.sk-carga]:min-h-[70vh] [&_.sk-pag[aria-busy=true]]:opacity-50">
                  <p role="status" data-testid="cfo-actualizando" className="mb-2 hidden text-xs font-semibold text-primary group-has-[.sk-pag[aria-busy=true]]/seccion:block">
                    {t("restaurantes.cfo.actualizando")}
                  </p>
                  <Suspense fallback={<EstadoCargando etiqueta={t("restaurantes.cfo.cargandoSeccion")} />}>
                    <HuecoAvisosCfo.Provider value={hueco}>
                      <Pagina {...paginaProps} />
                    </HuecoAvisosCfo.Provider>
                  </Suspense>
                </div>
              ) : (
                <EstadoVacio
                  icon={SearchX}
                  titulo={t("restaurantes.cfo.seccionNoExiste")}
                  mensaje={t("restaurantes.cfo.seccionNoExisteMensaje")}
                  accion={
                    <Link to={`${base}/cfo/${SLUG_INICIAL_CFO}`} className="text-ui font-medium text-primary underline-offset-4 hover:underline">
                      {t("restaurantes.cfo.irResumen")}

                    </Link>
                  }
                />
              )}
              <AvisoNoSustitucion texto={alcance.avisoLegal} />
              <PedidosDrill abierto={pedidosAbiertos(sp)} onCerrar={() => setSp(quitarDrill(sp))} api={api} base={base} filtros={filtrosEf} filtroPedidos={filtroDeParams(sp)} />
            </>
          );
        }}
      </CargaCfoVista>
    </PageContainer>
  );
}
