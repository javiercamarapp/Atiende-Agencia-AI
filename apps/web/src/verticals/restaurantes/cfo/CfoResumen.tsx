// CFO-07 · pestaña Resumen: cuatro cifras (ventas al frente), «Lo más importante» en lista (lo urgente arriba, luego por dinero en juego), resumen narrado con las
// cifras resaltadas y el resto de indicadores plegado. Vista «Por sucursal»: las mismas cifras en una tabla KPI × sucursal. Una cifra `null` es «—», nunca 0.
import { CircleX } from "lucide-react";
import { Banknote, ChartColumn, Receipt, ShoppingBag } from "@atiende/ui/iconos";
import { Fragment, useState, type ReactNode } from "react";
import type { CriterioOrden, KpiTarjeta, ResumenVista } from "@atiende/domain-restaurantes/cfo";
import { Button, CifraTexto, DataTable, EstadoVacio, PageContainer, Plegado, RadioSegmentado, Semaforo, Tarjeta, cn, traductorActivo, useT } from "@atiende/ui";
import { restaurantesCfo } from "@atiende/ui/i18n/restaurantes/cfo";
import { restaurantesCfoResumen } from "@atiende/ui/i18n/restaurantes/cfoResumen";
import type { Clave } from "@atiende/ui";
import { fetchResumen } from "./cfo-client.ts";
import { enlaceDeAccion, type CfoPaginaProps } from "./contexto.ts";
import { etiquetaFecha } from "./filtros-url.ts";
import { HallazgoTarjeta } from "./HallazgoTarjeta.tsx";
import { SIN_DATO, nombreTitular, pesos, textoCifra, textoValor, textoVariacion, tonoVariacion } from "./formato.ts";
import { AvisosCfo, CargaCfoVista, ChipDeCifra } from "./piezas.tsx";
import { diaCorto } from "./piezas-b.tsx";
import { useCargaCfo } from "./use-carga-cfo.ts";

const CLASE_TONO = { bueno: "text-success", malo: "text-destructive", neutro: "text-muted-foreground" } as const;

/**
 * El resumen narrado cita cada cifra con una marca `[ref]` (la guarda de números del dominio). Aquí la marca no se muestra: la cifra que la
 * precede se resalta en negritas y la marca desaparece. Una marca cuyo valor no está pegado antes se descarta.
 */
export function resaltarNarrativa(texto: string, referencias: Readonly<Record<string, string>>): Array<string | { readonly cifra: string; readonly ref: string }> {
  const partes: Array<string | { readonly cifra: string; readonly ref: string }> = [];
  let cursor = 0;
  for (const m of texto.matchAll(/\s?\[([a-z0-9_]+)\]/g)) {
    const inicio = m.index ?? 0;
    const previo = texto.slice(cursor, inicio);
    const ref = m[1] ?? "";
    const valor = referencias[ref];
    if (valor && previo.endsWith(valor)) {
      if (previo.length > valor.length) partes.push(previo.slice(0, previo.length - valor.length));
      partes.push({ cifra: valor, ref });
    } else if (previo) {
      partes.push(previo);
    }
    cursor = inicio + m[0].length;
  }
  if (cursor < texto.length) partes.push(texto.slice(cursor));
  return partes;
}

const tr = traductorActivo(restaurantesCfo);
/** Los indicadores, en el idioma del panel; uno que la pantalla no conozca usa la etiqueta del servicio. */
const NOMBRE_KPI: Readonly<Record<string, Clave>> = Object.fromEntries(
  (["ventas_netas", "pedidos", "ticket", "mix_domicilio", "descuento_pct", "cancelacion_pct", "entrega_p90", "costo_pedido_agente", "ventas_negocio_sr", "clientes_activos", "tasa_cierre_agente"] as const).map((k) => [k, `restaurantes.cfo.kpi.${k}` as const]),
);
const etiquetaKpi = (k: KpiTarjeta): string => (NOMBRE_KPI[k.id] ? tr(NOMBRE_KPI[k.id]!) : k.etiqueta);
/** Hallazgos a la vista; el resto se abre con un botón. Los de urgencia alta se ven todos y después caben por lo menos tres. */
const HALLAZGOS_VISIBLES = 5;
const DESPUES_DE_ALTAS = 3;
/** Lo urgente va arriba sea cual sea el orden elegido; dentro de cada grupo manda el orden del servicio. */
const altasPrimero = (hs: ResumenVista["hallazgos"]) => [...hs.filter((h) => h.urgencia === "alta"), ...hs.filter((h) => h.urgencia !== "alta")];

/** Las cuatro cifras de arriba; las demás van plegadas en «Más indicadores». */
const PRINCIPALES: readonly string[] = ["ventas_netas", "pedidos", "ticket", "cancelacion_pct"];

function PieKpi({ k }: { readonly k: KpiTarjeta }) {
  const tono = tonoVariacion(k.variacion, k.mejorSi);
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      {/* La variación del margen se calcula en Estado de resultados: aquí no viene, y decir «sin comparación» lo contradecía. */}
      {k.id === "margen_contribucion" && k.variacion.valor === null ? null : (
        <span className={cn("delta", CLASE_TONO[tono])} data-tono={tono} data-testid="kpi-variacion">
          {textoVariacion(k.variacion)}
        </span>
      )}
      {(k.semaforo === "ambar" || k.semaforo === "rojo") && <Semaforo estado={k.semaforo} />}
      <ChipDeCifra cifra={k.valor} />
    </span>
  );
}

function ValorKpi({ k, className }: { readonly k: KpiTarjeta; readonly className: string }) {
  const t = useT(restaurantesCfoResumen);
  const sinDato = k.valor.valor === null;
  return (
    <p className={cn(className, "min-w-0 truncate", sinDato && "sd text-faint")} aria-label={sinDato ? t("restaurantes.cfoResumen.sinDato", { etiqueta: etiquetaKpi(k) }) : undefined} title={sinDato ? undefined : textoCifra(k.valor, k.tipo)}>
      <CifraTexto texto={textoCifra(k.valor, k.tipo)} />
    </p>
  );
}

/** Placa de cada cifra; la que no esté aquí lleva la gráfica. */
const ICONO_KPI: Readonly<Record<string, typeof Banknote>> = { ventas_netas: Banknote, pedidos: ShoppingBag, ticket: Receipt, cancelacion_pct: CircleX };

/** `titular`: la cifra principal, con el filo; su pie dice de dónde salen las ventas y, si esa cifra es otra (SoftRestaurant), también la escribe. */
function KpiCard({ k, titular }: { readonly k: KpiTarjeta; readonly titular?: ResumenVista["titular"] }) {
  const Icono = ICONO_KPI[k.id] ?? ChartColumn;
  const distinta = titular !== undefined && titular.cifra.valor !== k.valor.valor;
  return (
    <div data-testid="kpi-cfo" data-kpi={k.id} className={cn("kpi", titular && "acc")}>
      <span className="kpi-c">
        <span className="kpi-l min-w-0">{etiquetaKpi(k)}</span>
        <span className="placa placa-s" aria-hidden="true">
          <Icono />
        </span>
      </span>
      <ValorKpi k={k} className="kpi-v" />
      <PieKpi k={k} />
      {titular && (
        <span className="kpi-s" data-testid="cfo-titular">
          {nombreTitular(titular)}
          {distinta && (
            <>
              : <strong className="font-semibold tabular-nums">{pesos(titular.cifra.valor)}</strong> <ChipDeCifra cifra={titular.cifra} mostrarMedido={titular.origen === "softrestaurant"} />
            </>
          )}
        </span>
      )}
    </div>
  );
}

function MasIndicadores({ kpis, children }: { readonly kpis: readonly KpiTarjeta[]; readonly children: ReactNode }) {
  const t = useT(restaurantesCfoResumen);
  return (
    <Tarjeta variante="flush" etiqueta={t("restaurantes.cfoResumen.masIndicadores")}>
      <Plegado titulo={t("restaurantes.cfoResumen.masIndicadores")} cuenta={kpis.length}>
        <div className="grid gap-x-10 sm:grid-cols-2">
          {kpis.map((k) => (
            <div key={k.id} data-testid="kpi-cfo" data-kpi={k.id} className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 border-b border-line2 py-2">
              <span className="text-ui text-muted-foreground">{etiquetaKpi(k)}</span>
              <span className="flex flex-wrap items-center gap-x-3">
                <PieKpi k={k} />
                <ValorKpi k={k} className="text-ui font-semibold tabular-nums text-foreground" />
              </span>
            </div>
          ))}
        </div>
        <div className="space-y-1 pt-3 empty:hidden">{children}</div>
      </Plegado>
    </Tarjeta>
  );
}

function KpiPorSucursal({ d }: { readonly d: ResumenVista }) {
  const t = useT(restaurantesCfo, restaurantesCfoResumen);
  type Fila = { readonly id: string; readonly etiqueta: string };
  const filas: Fila[] = d.kpis.total.kpis.map((k) => ({ id: k.id, etiqueta: etiquetaKpi(k) }));
  const celda = (kpis: readonly KpiTarjeta[], id: string) => {
    const k = kpis.find((x) => x.id === id);
    return k ? textoCifra(k.valor, k.tipo) : SIN_DATO;
  };
  return (
    <DataTable<Fila>
      etiqueta={t("restaurantes.cfoResumen.porSucursal")}
      filas={filas}
      obtenerId={(f) => f.id}
      paginacion={false}
      vista="tabla"
      atributosFila={(f) => ({ "data-kpi": f.id })}
      columnas={[
        { id: "kpi", encabezado: t("restaurantes.cfoResumen.indicador"), principal: true, celda: (f) => f.etiqueta },
        ...d.kpis.porSucursal.map((s) => ({ id: s.propertyId, encabezado: s.nombre, alinear: "right" as const, className: "tabular-nums", celda: (f: Fila) => celda(s.kpis, f.id) })),
        { id: "total", encabezado: t("restaurantes.cfo.filtros.total"), alinear: "right" as const, className: "tabular-nums font-medium", celda: (f: Fila) => celda(d.kpis.total.kpis, f.id) },
      ]}
    />
  );
}

const principales = (d: ResumenVista): KpiTarjeta[] => PRINCIPALES.flatMap((id) => d.kpis.total.kpis.find((k) => k.id === id) ?? []);

function NotasKpi({ d }: { readonly d: ResumenVista }) {
  const t = useT(restaurantesCfoResumen);
  return (
    <>
      {d.kpis.noAsignado && (
        <p className="text-xs text-muted-foreground" data-testid="kpi-no-asignado">
          {t("restaurantes.cfoResumen.costoAgente", { monto: textoValor("centavos", d.kpis.noAsignado.costoAgenteCentavos.valor) })}
          {d.kpis.noAsignado.llmTexto.valor === null ? t("restaurantes.cfoResumen.llmSinDato") : ""}.
        </p>
      )}
      {d.multiSucursal.texto && (
        <p className="text-xs text-muted-foreground" data-testid="multi-sucursal">
          {d.multiSucursal.texto}
        </p>
      )}
    </>
  );
}

export function CfoResumen(props: CfoPaginaProps) {
  const { api, filtros, base, pestanasDisponibles } = props;
  const t = useT(restaurantesCfo, restaurantesCfoResumen);
  const [todos, setTodos] = useState(false);
  const [orden, setOrden] = useState<CriterioOrden>("impacto");
  const clave = `${filtros.desde}|${filtros.hasta}|${filtros.sucursales?.join(",") ?? ""}|${filtros.comparar}`;
  const { carga, recargando, recargar } = useCargaCfo(() => fetchResumen(api, filtros, orden), [clave, orden, api.propertyId, api.token]);

  return (
    <PageContainer padding="none" aria-busy={recargando} data-testid="cfo-resumen">
      <CargaCfoVista carga={carga} onReintentar={recargar} etiqueta={t("restaurantes.cfoResumen.cargando")}>
        {(d) => {
          const hallazgos = altasPrimero(d.hallazgos);
          const visibles = Math.max(HALLAZGOS_VISIBLES, d.hallazgos.filter((h) => h.urgencia === "alta").length + DESPUES_DE_ALTAS);
          return (
          <>
            <AvisosCfo vista={d} />
            {d.sinVentasNuevas && (
              <p className="text-xs text-muted-foreground" data-testid="cfo-ultima-venta">
                {t(props.sinWhatsapp ? "restaurantes.cfo.ultimaVenta.conectar" : "restaurantes.cfo.ultimaVenta", { fecha: etiquetaFecha(d.sinVentasNuevas.ultimaVenta) })}
              </p>
            )}

            {props.filtros.vista === "sucursal" ? (
              <section aria-label={t("restaurantes.cfoResumen.indicadores")} className="space-y-1.5">
                <KpiPorSucursal d={d} />
                <NotasKpi d={d} />
              </section>
            ) : (
              <section aria-label={t("restaurantes.cfoResumen.indicadores")}>
                <div className="kpis" data-testid="kpis">
                  {principales(d).map((k) => (
                    <KpiCard key={k.id} k={k} {...(k.id === "ventas_netas" ? { titular: d.titular } : {})} />
                  ))}
                </div>
              </section>
            )}

            {d.hallazgos.length === 0 ? (
              <EstadoVacio imagen="reloj" titulo={t("restaurantes.cfoResumen.nadaUrgente")} mensaje={t("restaurantes.cfoResumen.nadaUrgenteMensaje")} />
            ) : (
              <Tarjeta
                variante="flush"
                titulo={t("restaurantes.cfoResumen.loImportante")}
                accion={
                  <RadioSegmentado<CriterioOrden>
                    name="cfo-orden-hallazgos"
                    label={t("restaurantes.cfoResumen.ordenar")}
                    opciones={[
                      { id: "impacto", rotulo: t("restaurantes.cfoResumen.porImpacto") },
                      { id: "urgencia", rotulo: t("restaurantes.cfoResumen.porUrgencia") },
                    ]}
                    value={orden}
                    onChange={setOrden}
                    className="gap-1"
                  />
                }
              >
                <ul className="border-t border-border" data-testid="hallazgos" data-orden={orden}>
                  {(todos ? hallazgos : hallazgos.slice(0, visibles)).map((h, i) => (
                    <HallazgoTarjeta key={`${i === 0 ? "primero" : "otro"}-${h.id}`} hallazgo={h} destacada={i === 0} enlace={enlaceDeAccion(h.accion.ruta, base, filtros, pestanasDisponibles)} />
                  ))}
                </ul>
                {hallazgos.length > visibles && (
                  <div className="border-t border-border px-[18px] py-2">
                    <Button type="button" variant="ghost" size="sm" aria-expanded={todos} onClick={() => setTodos((v) => !v)} data-testid="hallazgos-todos">
                      {todos ? t("restaurantes.cfoResumen.verMenos") : t("restaurantes.cfoResumen.verTodos", { n: hallazgos.length - visibles })}
                    </Button>
                  </div>
                )}
              </Tarjeta>
            )}

            <Tarjeta titulo={t("restaurantes.cfoResumen.narrado")}>
              <div data-testid="cfo-narrativa">
                {d.narrativa.oraciones.length === 0 ? (
                  <p className="text-ui text-muted-foreground">{d.narrativa.texto || t("restaurantes.cfoResumen.sinNarrativa")}</p>
                ) : (
                  <p className="text-ui leading-relaxed">
                    {d.narrativa.oraciones.map((o, i) => (
                      <Fragment key={i}>
                        {resaltarNarrativa(o.texto, d.narrativa.referencias).map((p, j) => (typeof p === "string" ? <Fragment key={j}>{p.replace(/\d{4}-\d{2}-\d{2}/g, diaCorto)}</Fragment> : <strong key={j} className="font-semibold tabular-nums" data-ref={p.ref}>{p.cifra}</strong>))}{" "}
                      </Fragment>
                    ))}
                  </p>
                )}
              </div>
            </Tarjeta>

            {props.filtros.vista !== "sucursal" && (
              <MasIndicadores kpis={d.kpis.total.kpis.filter((k) => !PRINCIPALES.includes(k.id))}>
                <NotasKpi d={d} />
              </MasIndicadores>
            )}
          </>
          );
        }}
      </CargaCfoVista>
    </PageContainer>
  );
}
