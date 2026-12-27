// CFO-08 · pestaña Platillos: más y menos vendidos (unidades o ingreso), mix por categoría, ranking por sucursal, matriz popularidad × ingreso, canasta
// (pares con soporte y lift), ticket por número de productos, efecto de promociones (estimado) y agotados de hoy con su venta en riesgo.
// Sin margen por platillo hasta capturar su costo (fase 2). Cifras `null` = «—».
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { PackageX } from "lucide-react";
import { agotadoAhora } from "@atiende/domain-restaurantes/cfo";
import type { ProductosVista, PuntoMatriz, RankingProductoApi } from "@atiende/domain-restaurantes/cfo";
import { AvisoFila, ChartCard, DataTable, EstadoVacio, FotoPlatillo, PageContainer, Plegado, RadioSegmentado, Rejilla, TablaDatosGrafica, Tarjeta, useT } from "@atiende/ui";
import { restaurantesCfoPlatillos } from "@atiende/ui/i18n/restaurantes/cfoPlatillos";
import { fetchProductos } from "./cfo-client.ts";
import type { CfoPaginaProps } from "./contexto.ts";
import { SIN_DATO, entero, pesos, pesosExactos, porcentaje, textoCifra } from "./formato.ts";
import { MatrizDispersion, ETIQUETA_CUADRANTE } from "./MatrizDispersion.tsx";
import { AvisosCfo, CargaCfoVista, ChipDeCifra } from "./piezas.tsx";
import { BarrasCfo, BotonPedidos, RenglonesCfo, claveCarga, diaCorto } from "./piezas-b.tsx";
import { useCargaCfo } from "./use-carga-cfo.ts";
import { fetchFotosCatalogo } from "../lib/fotos-platillo.ts";

type Metrica = "unidades" | "ingreso";
/** Fotos reales por platillo. Vacío = nadie ha subido ninguna: la lista va sin cuadros, que no dirían nada. */
const FotosPlatillos = createContext<Readonly<Record<string, string>>>({});
/** El platillo elegido: lo mismo se resalta en la lista y en la matriz. */
const Elegido = createContext<{ readonly ref: string | null; readonly elegir: (ref: string | null) => void }>({ ref: null, elegir: () => undefined });
const fotoEn = (fotos: Readonly<Record<string, string>>, ref: string): string | null => fotos[ref] ?? fotos[ref.toLowerCase()] ?? null;
const TOPE = 10;

/** Rankings completos a partir de la matriz (todos los platillos con venta), por unidades o por ingreso. */
export function rankingsDe(matriz: readonly PuntoMatriz[], metrica: Metrica): { readonly top: RankingProductoApi[]; readonly bottom: RankingProductoApi[] } {
  const total = matriz.reduce((s, p) => s + p.ingresoCentavos, 0);
  const valor = (p: PuntoMatriz): number => (metrica === "unidades" ? p.unidades : p.ingresoCentavos);
  const desempate = (a: PuntoMatriz, b: PuntoMatriz): number => (a.productoRef < b.productoRef ? -1 : a.productoRef > b.productoRef ? 1 : 0);
  const fila = (p: PuntoMatriz): RankingProductoApi => ({
    productoRef: p.productoRef, nombre: p.nombre, categoria: "", unidades: p.unidades, ingresoCentavos: p.ingresoCentavos, pedidos: 0,
    participacionIngresoPct: total > 0 ? Math.round((p.ingresoCentavos / total) * 1000) / 10 : null,
  });
  const orden = [...matriz].filter((p) => p.unidades > 0).sort((a, b) => valor(b) - valor(a) || desempate(a, b));
  return { top: orden.slice(0, TOPE).map(fila), bottom: [...orden].reverse().slice(0, TOPE).map(fila) };
}

function ListaRanking({ etiqueta, filas, metrica, elegible = false }: { readonly elegible?: boolean; readonly etiqueta: string; readonly filas: readonly RankingProductoApi[]; readonly metrica: Metrica }) {
  const t = useT(restaurantesCfoPlatillos);
  const fotos = useContext(FotosPlatillos);
  const conFotos = Object.keys(fotos).length > 0;
  const elegido = useContext(Elegido);
  const unidades = (f: RankingProductoApi) => t("restaurantes.cfoPlatillos.nUnidades", { n: entero(f.unidades) });
  return (
    <RenglonesCfo
      barra
      aria={etiqueta}
      sinDatos={t("restaurantes.cfoPlatillos.sinVentasPlatillos")}
      filas={filas.map((f) => ({
        id: f.productoRef,
        etiqueta: f.nombre,
        ...(conFotos ? { icono: <FotoPlatillo src={fotoEn(fotos, f.productoRef)} nombre={f.nombre} categoria={f.categoria} /> } : {}),
        sub: [metrica === "unidades" ? pesos(f.ingresoCentavos) : unidades(f), f.participacionIngresoPct === null ? "" : t("restaurantes.cfoPlatillos.delIngreso", { pct: porcentaje(f.participacionIngresoPct) })].filter(Boolean).join(" · "),
        valor: metrica === "unidades" ? f.unidades : f.ingresoCentavos,
        texto: metrica === "unidades" ? entero(f.unidades) : pesos(f.ingresoCentavos),
        ...(elegible
          ? {
              ariaLabel: t("restaurantes.cfoPlatillos.verEnMatriz", { nombre: f.nombre }),
              sinFlecha: true,
              abierto: elegido.ref === f.productoRef,
              onClick: () => elegido.elegir(elegido.ref === f.productoRef ? null : f.productoRef),
            }
          : {}),
      }))}
    />
  );
}

function Rankings({ d }: { readonly d: ProductosVista }) {
  const t = useT(restaurantesCfoPlatillos);
  const [metrica, setMetrica] = useState<Metrica>("unidades");
  const { top, bottom } = useMemo(() => rankingsDe(d.matriz, metrica), [d.matriz, metrica]);
  const unaLista = d.matriz.length <= TOPE;
  return (
    <ChartCard
      titulo={t(unaLista ? "restaurantes.cfoPlatillos.loVendido" : "restaurantes.cfoPlatillos.masVendidos")}
      subtitulo={t("restaurantes.cfoPlatillos.masMenosSub", { metrica: t(metrica === "unidades" ? "restaurantes.cfoPlatillos.metricaUnidades" : "restaurantes.cfoPlatillos.metricaIngreso") })}
      tamano="M"
      accion={
        <RadioSegmentado<Metrica>
          name="cfo-platillos-metrica"
          label={t("restaurantes.cfoPlatillos.ordenarPor")}
          opciones={[
            { id: "unidades", rotulo: t("restaurantes.cfoPlatillos.col.unidades") },
            { id: "ingreso", rotulo: t("restaurantes.cfoPlatillos.col.ingreso") },
          ]}
          value={metrica}
          onChange={setMetrica}
          className="gap-1"
        />
      }
    >
      <div data-testid="ranking-top">
        <ListaRanking etiqueta={t("restaurantes.cfoPlatillos.masVendidosTabla")} filas={top} metrica={metrica} elegible />
      </div>
      {/* Con pocos platillos las dos listas serían la misma al revés: se muestra una sola. */}
      {!unaLista && (
        <div data-testid="ranking-bottom" className="border-t border-border">
          <Plegado titulo={t("restaurantes.cfoPlatillos.menosVendidos")}>
            <ListaRanking etiqueta={t("restaurantes.cfoPlatillos.menosVendidosTabla")} filas={bottom} metrica={metrica} elegible />
          </Plegado>
        </div>
      )}
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoPlatillos.porUnidadesIngreso")}
        encabezados={[t("restaurantes.cfoPlatillos.col.platillo"), t("restaurantes.cfoPlatillos.col.unidades"), t("restaurantes.cfoPlatillos.col.ingreso")]}
        filas={[...d.matriz].sort((a, b) => b.unidades - a.unidades).map((p) => [p.nombre, entero(p.unidades), pesosExactos(p.ingresoCentavos)])}
      />
    </ChartCard>
  );
}

function Categorias({ d }: { readonly d: ProductosVista }) {
  const t = useT(restaurantesCfoPlatillos);
  return (
    <ChartCard titulo={t("restaurantes.cfoPlatillos.mixCategoria")} subtitulo={t("restaurantes.cfoPlatillos.mixCategoriaSub")} tamano="M">
      <RenglonesCfo
        barra
        aria={t("restaurantes.cfoPlatillos.mixCategoria")}
        sinDatos={t("restaurantes.cfoPlatillos.sinVentasCategoria")}
        filas={d.mixCategoria.map((c) => ({ id: c.categoria, etiqueta: c.categoria, sub: [t("restaurantes.cfoPlatillos.nUnidades", { n: entero(c.unidades) }), c.participacionPct === null ? "" : t("restaurantes.cfoPlatillos.delIngreso", { pct: porcentaje(c.participacionPct) })].filter(Boolean).join(" · "), valor: c.ingresoCentavos, texto: pesos(c.ingresoCentavos) }))}
      />
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoPlatillos.mixCategoria")}
        encabezados={[t("restaurantes.cfoPlatillos.col.categoria"), t("restaurantes.cfoPlatillos.col.unidades"), t("restaurantes.cfoPlatillos.col.ingreso"), t("restaurantes.cfoPlatillos.col.pctIngreso")]}
        filas={d.mixCategoria.map((c) => [c.categoria, entero(c.unidades), pesosExactos(c.ingresoCentavos), porcentaje(c.participacionPct)])}
      />
    </ChartCard>
  );
}

function PorSucursal({ d }: { readonly d: ProductosVista }) {
  const t = useT(restaurantesCfoPlatillos);
  return (
    <ChartCard titulo={t("restaurantes.cfoPlatillos.rankingSucursal")} subtitulo={t("restaurantes.cfoPlatillos.rankingSucursalSub")} tamano="S">
      <div className="grid gap-x-8 gap-y-4 md:grid-cols-2" data-testid="platillos-por-sucursal">
        {d.ranking.porSucursal.map((s) => (
          <div key={s.propertyId}>
            <h4 className="mb-1 text-xs font-semibold text-muted-foreground">{s.nombre}</h4>
            <ListaRanking etiqueta={t("restaurantes.cfoPlatillos.masVendidosDe", { sucursal: s.nombre })} filas={s.masVendidos.slice(0, 5)} metrica="unidades" />
          </div>
        ))}
        {d.ranking.porSucursal.length === 0 && <p className="text-xs text-faint">{t("restaurantes.cfoPlatillos.sinSucursales")}</p>}
      </div>
    </ChartCard>
  );
}

function Matriz({ d }: { readonly d: ProductosVista }) {
  const t = useT(restaurantesCfoPlatillos);
  const elegido = useContext(Elegido);
  const fotos = useContext(FotosPlatillos);
  const cuenta = (c: PuntoMatriz["cuadrante"]) => d.matriz.filter((p) => p.cuadrante === c).length;
  return (
    <ChartCard titulo={t("restaurantes.cfoPlatillos.matriz")} subtitulo={t("restaurantes.cfoPlatillos.matrizSub")} tamano="L">
      <MatrizDispersion puntos={d.matriz} formatoIngreso={pesos} formatoUnidades={entero} elegido={elegido.ref} alElegir={elegido.elegir} fotoDe={(ref) => fotoEn(fotos, ref)} />
      <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground" data-testid="matriz-conteo">
        {(["estrella", "popular", "rentable", "revisar"] as const).map((c) => (
          <span key={c}>
            {ETIQUETA_CUADRANTE[c]}: {entero(cuenta(c))}
          </span>
        ))}
      </p>
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoPlatillos.matrizTabla")}
        encabezados={[t("restaurantes.cfoPlatillos.col.platillo"), t("restaurantes.cfoPlatillos.col.unidades"), t("restaurantes.cfoPlatillos.col.ingreso"), t("restaurantes.cfoPlatillos.col.cuadrante")]}
        filas={d.matriz.map((p) => [p.nombre, entero(p.unidades), pesosExactos(p.ingresoCentavos), ETIQUETA_CUADRANTE[p.cuadrante]])}
      />
    </ChartCard>
  );
}

function Canasta({ d }: { readonly d: ProductosVista }) {
  const t = useT(restaurantesCfoPlatillos);
  const nombreSucursal = new Map(d.sucursales.map((s) => [s.propertyId, s.nombre]));
  // Un par interesa solo si se pide más de lo esperado: «Veces lo esperado», ya redondeado a un decimal, pasa de 1.0.
  const pares = d.canasta.filter((p) => p.lift !== null && Math.round(p.lift * 10) / 10 > 1).sort((a, b) => b.pedidosJuntos - a.pedidosJuntos).slice(0, 10);
  return (
    <Plegado titulo={t("restaurantes.cfoPlatillos.canasta")} cuenta={pares.length} abierto={pares.length > 0}>
      {pares.length === 0 ? (
        <p className="text-ui text-muted-foreground" data-testid="canasta-sin-pares">{t(d.canasta.length === 0 ? "restaurantes.cfoPlatillos.sinPares" : "restaurantes.cfoPlatillos.sinParesUtiles")}</p>
      ) : (
        <>
        <p className="mb-1 text-xs text-muted-foreground">{t("restaurantes.cfoPlatillos.canastaSub")}</p>
        <DataTable<(typeof pares)[number]>
          etiqueta={t("restaurantes.cfoPlatillos.paresTabla")}
          filas={pares}
          obtenerId={(f) => `${f.propertyId}-${f.productoA}-${f.productoB}`}
          paginacion={false}
          vista="tabla"
          columnas={[
            { id: "par", encabezado: t("restaurantes.cfoPlatillos.col.par"), principal: true, celda: (f) => `${f.nombreA} + ${f.nombreB}` },
            { id: "suc", encabezado: t("restaurantes.cfoPlatillos.col.sucursal"), celda: (f) => nombreSucursal.get(f.propertyId) ?? SIN_DATO },
            { id: "j", encabezado: t("restaurantes.cfoPlatillos.col.juntos"), alinear: "right", className: "tabular-nums", celda: (f) => entero(f.pedidosJuntos) },
            { id: "s", encabezado: t("restaurantes.cfoPlatillos.col.soporte"), alinear: "right", className: "tabular-nums", celda: (f) => porcentaje(f.soportePct) },
            { id: "l", encabezado: t("restaurantes.cfoPlatillos.col.lift"), alinear: "right", className: "tabular-nums", celda: (f) => (f.lift === null ? SIN_DATO : f.lift.toFixed(1)) },
          ]}
        />
        <p className="mt-2 text-xs text-muted-foreground">{t("restaurantes.cfoPlatillos.canastaNota")}</p>
        </>
      )}
    </Plegado>
  );
}

function TicketPorPlatillos({ d }: { readonly d: ProductosVista }) {
  const t = useT(restaurantesCfoPlatillos);
  return (
      <ChartCard titulo={t("restaurantes.cfoPlatillos.ticketProductos")} subtitulo={t("restaurantes.cfoPlatillos.ticketProductosSub")} tamano="M">
        <BarrasCfo alto={240} hi={d.ticketPorNumeroProductos.reduce((m, x, i) => ((x.ticketCentavos ?? 0) > (d.ticketPorNumeroProductos[m]?.ticketCentavos ?? 0) ? i : m), 0)} datos={d.ticketPorNumeroProductos.map((x) => ({ etiqueta: x.nProductos >= 5 ? t("restaurantes.cfoPlatillos.cincoOMas") : x.nProductos === 1 ? t("restaurantes.cfoPlatillos.unPlatillo") : t("restaurantes.cfoPlatillos.nPlatillos", { n: x.nProductos }), valor: x.ticketCentavos }))} formato={pesos} sinDatos={t("restaurantes.cfoPlatillos.sinPedidos")} />
        <TablaDatosGrafica
          titulo={t("restaurantes.cfoPlatillos.ticketProductos")}
          encabezados={[t("restaurantes.cfoPlatillos.col.productosDistintos"), t("restaurantes.cfoPlatillos.col.pedidos"), t("restaurantes.cfoPlatillos.col.ticket")]}
          filas={d.ticketPorNumeroProductos.map((x) => [x.nProductos >= 5 ? t("restaurantes.cfoPlatillos.cincoOMas") : x.nProductos, entero(x.pedidos), pesosExactos(x.ticketCentavos)])}
        />
      </ChartCard>
  );
}

function Promociones({ d }: { readonly d: ProductosVista }) {
  const t = useT(restaurantesCfoPlatillos);
  const sinComparar = d.efectoPromocion.length > 0 && d.efectoPromocion.every((f) => f.efecto.valor === null);
  return (
    <Plegado titulo={t("restaurantes.cfoPlatillos.promos")}>
      <p className="mb-1 text-xs text-muted-foreground">{t("restaurantes.cfoPlatillos.promosSub")}</p>
      {sinComparar ? <p className="text-ui text-muted-foreground" data-testid="promos-sin-comparar">{t("restaurantes.cfoPlatillos.promosSinComparar")}</p> : <>
      <DataTable<(typeof d.efectoPromocion)[number]>
        etiqueta={t("restaurantes.cfoPlatillos.promosTabla")}
        filas={d.efectoPromocion}
        obtenerId={(f) => f.productoRef}
        paginacion={false}
        vista="tabla"
        vacio={{ mensaje: t("restaurantes.cfoPlatillos.sinPromos") }}
        columnas={[
          { id: "n", encabezado: t("restaurantes.cfoPlatillos.col.platillo"), principal: true, celda: (f) => f.nombre },
          {
            id: "e",
            encabezado: t("restaurantes.cfoPlatillos.col.efecto"),
            alinear: "right",
            className: "tabular-nums",
            celda: (f) => (
              <span className="inline-flex items-center justify-end gap-1">
                {f.efecto.valor === null ? SIN_DATO : `${f.efecto.valor > 0 ? "+" : f.efecto.valor < 0 ? "−" : ""}${porcentaje(Math.abs(f.efecto.valor))}`}
                <ChipDeCifra cifra={f.efecto} />
              </span>
            ),
          },
        ]}
      />
      <p className="mt-2 text-xs text-muted-foreground">{t("restaurantes.cfoPlatillos.promosNota")}</p>
      </>}
    </Plegado>
  );
}

const agotadosHoy = (d: ProductosVista) => {
  const ahora = Date.now();
  return d.agotados.filter((a) => agotadoAhora(a, ahora));
};

/** Lo agotado va primero: qué es y cuánto se deja de vender al día (estimado). */
function AvisoAgotados({ d }: { readonly d: ProductosVista }) {
  const t = useT(restaurantesCfoPlatillos);
  const hoy = agotadosHoy(d);
  if (hoy.length === 0) return null;
  const riesgo = hoy.reduce((s, a) => s + (a.ventaEnRiesgoPorDia.valor ?? 0), 0);
  const conDato = hoy.some((a) => a.ventaEnRiesgoPorDia.valor !== null);
  const nombres = [...new Set(hoy.map((a) => a.nombre))];
  const lista = nombres.length > 3 ? `${nombres.slice(0, 3).join(", ")}…` : nombres.join(", ");
  return (
    <AvisoFila icono={PackageX} data-testid="aviso-agotados">
      {t(hoy.length === 1 ? "restaurantes.cfoPlatillos.avisoAgotadoUno" : "restaurantes.cfoPlatillos.avisoAgotados", { n: entero(hoy.length), lista })}
      {conDato && <span className="font-normal"> {t("restaurantes.cfoPlatillos.avisoRiesgo", { monto: pesos(riesgo) })}</span>}
    </AvisoFila>
  );
}

function Agotados({ d, abrir }: { readonly d: ProductosVista; readonly abrir: CfoPaginaProps["abrirPedidos"] }) {
  const t = useT(restaurantesCfoPlatillos);
  const nombreSucursal = new Map(d.sucursales.map((s) => [s.propertyId, s.nombre]));
  const hoy = agotadosHoy(d);
  const fotos = useContext(FotosPlatillos);
  return (
    <Plegado titulo={t("restaurantes.cfoPlatillos.agotados")} cuenta={hoy.length} abierto={hoy.length > 0}>
      <p className="mb-1 text-xs text-muted-foreground">{t("restaurantes.cfoPlatillos.agotadosSub")}</p>
      {hoy.length === 0 ? (
        <p className="text-ui text-muted-foreground">{t("restaurantes.cfoPlatillos.nadaAgotado")}. {t("restaurantes.cfoPlatillos.nadaAgotadoMensaje")}</p>
      ) : (
        <>
          <DataTable<(typeof hoy)[number]>
            etiqueta={t("restaurantes.cfoPlatillos.agotadosTabla")}
            filas={hoy}
            obtenerId={(f) => `${f.propertyId}-${f.productId}`}
            paginacion={false}
            vista="tabla"
            columnas={[
              { id: "n", encabezado: t("restaurantes.cfoPlatillos.col.platillo"), principal: true, celda: (f) => <span className="flex items-center gap-3"><FotoPlatillo src={fotoEn(fotos, f.productId)} nombre={f.nombre} tamano={56} /><span>{f.nombre}</span></span> },
              { id: "s", encabezado: t("restaurantes.cfoPlatillos.col.sucursal"), celda: (f) => nombreSucursal.get(f.propertyId) ?? SIN_DATO },
              { id: "h", encabezado: t("restaurantes.cfoPlatillos.col.vuelve"), celda: (f) => (f.agotadoHasta === null ? t("restaurantes.cfoPlatillos.sinFechaRegreso") : diaCorto(f.agotadoHasta)) },
              { id: "r", encabezado: t("restaurantes.cfoPlatillos.col.lugar"), alinear: "right", className: "tabular-nums", celda: (f) => (f.rankingUnidades === null ? SIN_DATO : `#${f.rankingUnidades}`) },
              { id: "v", encabezado: t("restaurantes.cfoPlatillos.col.riesgoDia"), alinear: "right", className: "tabular-nums", celda: (f) => <span className="inline-flex items-center justify-end gap-1">{textoCifra(f.ventaEnRiesgoPorDia, "centavos")}<ChipDeCifra cifra={f.ventaEnRiesgoPorDia} /></span> },
            ]}
          />
        </>
      )}
      <div className="mt-2">
        <BotonPedidos etiqueta={t("restaurantes.cfoPlatillos.verPedidosPeriodo")} onClick={() => abrir({})} />
      </div>
    </Plegado>
  );
}

export function CfoPlatillos(props: CfoPaginaProps) {
  const { api, filtros } = props;
  const t = useT(restaurantesCfoPlatillos);
  const { carga, recargando, recargar } = useCargaCfo(() => fetchProductos(api, filtros), [claveCarga(filtros), api.propertyId, api.token]);
  const [fotos, setFotos] = useState<Readonly<Record<string, string>>>({});
  useEffect(() => {
    let vivo = true;
    void fetchFotosCatalogo(api.fetchImpl, api.apiBaseUrl, api.token, api.propertyId).then((f) => vivo && setFotos(f.fotos));
    return () => {
      vivo = false;
    };
  }, [api]);
  const [ref, elegir] = useState<string | null>(null);
  const elegido = useMemo(() => ({ ref, elegir }), [ref]);
  return (
    <Elegido.Provider value={elegido}>
    <FotosPlatillos.Provider value={fotos}>
    <PageContainer padding="none" aria-busy={recargando} data-testid="cfo-platillos">
      <CargaCfoVista carga={carga} onReintentar={recargar} etiqueta={t("restaurantes.cfoPlatillos.cargando")}>
        {(d) =>
          d.matriz.length === 0 && d.agotados.length === 0 ? (
            <>
              <AvisosCfo vista={d} />
              <EstadoVacio imagen="carta" titulo={t("restaurantes.cfoPlatillos.sinVentasTitulo")} mensaje={t("restaurantes.cfoPlatillos.sinVentasMensaje")} />
            </>
          ) : (
            <>
              <AvisosCfo vista={d} />
              <AvisoAgotados d={d} />
              <Rejilla cols="g21">
                <Matriz d={d} />
                <Rankings d={d} />
              </Rejilla>
              <Rejilla cols="g2">
                <Categorias d={d} />
                <TicketPorPlatillos d={d} />
              </Rejilla>
              {props.filtros.vista === "sucursal" && <PorSucursal d={d} />}
              <Tarjeta variante="flush" etiqueta={t("restaurantes.cfoPlatillos.masDetalle")}>
                <Agotados d={d} abrir={props.abrirPedidos} />
                <Canasta d={d} />
                <Promociones d={d} />
              </Tarjeta>
              <p className="text-xs text-muted-foreground" data-testid="platillos-sin-margen">
                {t("restaurantes.cfoPlatillos.sinMargen")}
              </p>
            </>
          )
        }
      </CargaCfoVista>
    </PageContainer>
    </FotosPlatillos.Provider>
    </Elegido.Provider>
  );
}
