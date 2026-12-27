// CFO-08 · pestaña Patrones: estacionalidad semanal y mensual, días pico, colonias (k ≥ 5: lo demás es «(otras)»), canal × hora y días entre pedidos.
// Privacidad: las colonias con menos de 5 pedidos o 5 clientes ya llegan agrupadas en «(otras)»; la pantalla las agrupa de nuevo si alguna llegara chica.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { ColoniaApi, PatronesVista } from "@atiende/domain-restaurantes/cfo";
import { Button, CeldaConBarra, ChartCard, DataTable, EstadoVacio, Heatmap, PageContainer, Plegado, StatusBadge, TablaDatosGrafica, Tarjeta, useT } from "@atiende/ui";
import { restaurantesCfo } from "@atiende/ui/i18n/restaurantes/cfo";
import { restaurantesCfoPatrones } from "@atiende/ui/i18n/restaurantes/cfoPatrones";
import type { CeldaHeatmapUi } from "@atiende/ui";
import { fetchPatrones } from "./cfo-client.ts";
import { enlaceDeAccion, type CfoPaginaProps } from "./contexto.ts";
import { SIN_DATO, entero, etiquetaMes, etiquetaSource, minutos, pesos, pesosExactos, textoCifra } from "./formato.ts";
import { AvisosCfo, CargaCfoVista } from "./piezas.tsx";
import { BarrasCfo, DIAS_CORTOS, TablaODosLineas, claveCarga, mesCorto } from "./piezas-b.tsx";
import { useCargaCfo } from "./use-carga-cfo.ts";

export const K_COLONIAS = 5;
export const NOMBRE_OTRAS = "(otras)";
const UMBRAL_PICO = 1.2;

/** Agrupa en «(otras)» (por sucursal) toda colonia con menos de k pedidos. Defensa en profundidad: la base ya lo hace. */
export function agruparColoniasChicas(colonias: readonly ColoniaApi[], k = K_COLONIAS): ColoniaApi[] {
  const grandes: ColoniaApi[] = [];
  const otras = new Map<string, ColoniaApi>();
  for (const c of colonias) {
    if (c.colonia !== NOMBRE_OTRAS && c.pedidos >= k) {
      grandes.push(c);
      continue;
    }
    const a = otras.get(c.propertyId);
    const pedidos = (a?.pedidos ?? 0) + c.pedidos;
    const neta = (a?.netaCentavos ?? 0) + c.netaCentavos;
    // El tiempo de entrega de lo agrupado es el promedio ponderado por pedidos (si alguna parte no lo trae, no se inventa).
    const prev = a?.entregaPromedioMin.valor;
    const entrega = c.entregaPromedioMin.valor;
    const valorEntrega = a === undefined ? entrega : prev != null && entrega != null ? Math.round(((prev * a.pedidos + entrega * c.pedidos) / pedidos) * 10) / 10 : null;
    otras.set(c.propertyId, {
      propertyId: c.propertyId, colonia: NOMBRE_OTRAS, pedidos, netaCentavos: neta,
      ticket: { valor: pedidos > 0 ? Math.round(neta / pedidos) : null, confianza: "medido", fuente: "cfo_colonias" },
      entregaPromedioMin: { valor: valorEntrega, confianza: valorEntrega === null ? "sin_dato" : "medido", fuente: "cfo_colonias" },
      sucursalCercanaId: null, distanciaKm: null,
    });
  }
  return [...grandes, ...otras.values()];
}

const CLAVE_DIA = ["restaurantes.cfo.dia.1", "restaurantes.cfo.dia.2", "restaurantes.cfo.dia.3", "restaurantes.cfo.dia.4", "restaurantes.cfo.dia.5", "restaurantes.cfo.dia.6", "restaurantes.cfo.dia.7"] as const;

function Semanal({ d }: { readonly d: PatronesVista }) {
  const td = useT(restaurantesCfo);
  // El servidor manda el dia en español; la pantalla lo dice en su idioma.
  const nombre = (dow: number, respaldo: string): string => {
    const clave = CLAVE_DIA[dow - 1];
    const dia = clave ? td(clave) : respaldo;
    return dia.charAt(0).toUpperCase() + dia.slice(1);
  };
  const filas = d.estacionalidadSemanal.map((f) => ({ ...f, etiqueta: nombre(f.dow, f.etiqueta) }));
  const conDato = filas.filter((f) => f.promedioDiaCentavos !== null);
  const media = conDato.length > 0 ? conDato.reduce((s, f) => s + (f.promedioDiaCentavos ?? 0), 0) / conDato.length : 0;
  const picos = conDato.filter((f) => media > 0 && (f.promedioDiaCentavos ?? 0) >= media * UMBRAL_PICO);
  const t = useT(restaurantesCfoPatrones);
  const mayor = filas.reduce((m, f, i) => ((f.promedioDiaCentavos ?? 0) > (filas[m]?.promedioDiaCentavos ?? 0) ? i : m), 0);
  const fuerte = filas[mayor];
  return (
    <ChartCard titulo={t("restaurantes.cfoPatrones.semanal")} subtitulo={t("restaurantes.cfoPatrones.semanalSub")} tamano="M">
      {fuerte && (fuerte.promedioDiaCentavos ?? 0) > 0 && (
        <p className="mb-3 text-xl font-semibold leading-snug tracking-[-.4px] text-foreground" data-testid="dia-fuerte">
          {t("restaurantes.cfoPatrones.diaFuerte", { dia: fuerte.etiqueta, monto: pesos(fuerte.promedioDiaCentavos) })}
        </p>
      )}
      <BarrasCfo hi={mayor} datos={filas.map((f) => ({ etiqueta: DIAS_CORTOS[f.dow - 1] ?? f.etiqueta, valor: f.promedioDiaCentavos }))} formato={pesos} sinDatos={t("restaurantes.cfoPatrones.sinVentas")} />
      {picos.length > 0 && (
        <p className="mt-2 text-xs" data-testid="dias-pico">
          <span className="font-medium">{t("restaurantes.cfoPatrones.diasPico")}</span>
          {t("restaurantes.cfoPatrones.diasPicoNota", { dias: picos.map((p) => p.etiqueta).join(", "), pct: Math.round((UMBRAL_PICO - 1) * 100) })}
        </p>
      )}
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoPatrones.semanal")}
        encabezados={[t("restaurantes.cfoPatrones.col.dia"), t("restaurantes.cfoPatrones.col.pedidos"), t("restaurantes.cfoPatrones.col.neta"), t("restaurantes.cfoPatrones.col.promedioDia")]}
        filas={filas.map((f) => [f.etiqueta, entero(f.pedidos), pesosExactos(f.netaCentavos), pesosExactos(f.promedioDiaCentavos)])}
      />
    </ChartCard>
  );
}

function Mensual({ d }: { readonly d: PatronesVista }) {
  const filas = d.estacionalidadMensual;
  const t = useT(restaurantesCfoPatrones);
  // Un solo mes no se compara con nada: es el mismo total del periodo.
  if (filas.length < 2) return null;
  return (
    <ChartCard titulo={t("restaurantes.cfoPatrones.mensual")} subtitulo={t("restaurantes.cfoPatrones.mensualSub")} tamano="M">
      <BarrasCfo hi={filas.reduce((a, m, i) => (m.netaCentavos > filas[a]!.netaCentavos ? i : a), 0)} datos={filas.map((m) => ({ etiqueta: mesCorto(m.mes), valor: m.netaCentavos }))} formato={pesos} sinDatos={t("restaurantes.cfoPatrones.sinVentas")} />
      <TablaDatosGrafica titulo={t("restaurantes.cfoPatrones.mensual")} encabezados={[t("restaurantes.cfoPatrones.col.mes"), t("restaurantes.cfoPatrones.col.diasPeriodo"), t("restaurantes.cfoPatrones.col.pedidos"), t("restaurantes.cfoPatrones.col.neta")]} filas={filas.map((m) => [etiquetaMes(m.mes), entero(m.dias), entero(m.pedidos), pesosExactos(m.netaCentavos)])} />
    </ChartCard>
  );
}

function Colonias({ d }: { readonly d: PatronesVista }) {
  const t = useT(restaurantesCfoPatrones);
  // «(otras)» es un marcador de los datos: se pinta en el idioma activo.
  const mostrar = (colonia: string): string => (colonia === NOMBRE_OTRAS ? t("restaurantes.cfoPatrones.otras") : colonia);
  const nombres = new Map(d.sucursales.map((s) => [s.propertyId, s.nombre]));
  const filas = useMemo(() => agruparColoniasChicas(d.colonias).sort((a, b) => b.pedidos - a.pedidos || (a.colonia < b.colonia ? -1 : 1)), [d.colonias]);
  const { porColonia, otras, totalPedidos, max } = useMemo(() => {
    const m = new Map<string, { pedidos: number; sucursales: number }>();
    for (const c of filas) {
      const a = m.get(c.colonia);
      m.set(c.colonia, { pedidos: (a?.pedidos ?? 0) + c.pedidos, sucursales: (a?.sucursales ?? 0) + 1 });
    }
    return { porColonia: m, otras: m.get(NOMBRE_OTRAS)?.pedidos ?? 0, totalPedidos: filas.reduce((s, c) => s + c.pedidos, 0), max: Math.max(...filas.map((c) => c.pedidos), 0) };
  }, [filas]);
  const mayor = filas[0];
  const [todas, setTodas] = useState(false);
  const cercana = (f: ColoniaApi) => `${nombres.get(f.sucursalCercanaId ?? "") ?? t("restaurantes.cfoPatrones.otraSucursal")}${f.distanciaKm === null ? "" : ` · ${f.distanciaKm.toFixed(1)} km`}`;
  return (
    <ChartCard titulo={t("restaurantes.cfoPatrones.colonias")} subtitulo={t("restaurantes.cfoPatrones.coloniasSub")} tamano="L">
      {filas.length === 0 ? (
        <p role="status" className="py-6 text-center text-xs text-faint">
          {t("restaurantes.cfoPatrones.sinColonias")}
        </p>
      ) : (
        <>
          {otras > 0 && (
            <p className="mb-1 text-xs text-muted-foreground" data-testid="colonias-otras">
              {t("restaurantes.cfoPatrones.otrasJunta", { otras: t("restaurantes.cfoPatrones.otras"), n: entero(otras), pct: totalPedidos > 0 ? t("restaurantes.cfoPatrones.pct", { n: Math.round((otras / totalPedidos) * 100) }) : SIN_DATO })}
            </p>
          )}
          <div>
            <TablaODosLineas
              barra
              aria={t("restaurantes.cfoPatrones.coloniasTabla")}
              filas={(todas ? filas : filas.slice(0, 8)).map((f) => ({
                id: `${f.propertyId}-${f.colonia}`,
                etiqueta: mostrar(f.colonia),
                sub: [nombres.get(f.propertyId) ?? SIN_DATO, textoCifra(f.ticket, "centavos"), minutos(f.entregaPromedioMin.valor), f.sucursalCercanaId !== null && f.sucursalCercanaId !== f.propertyId ? `${t("restaurantes.cfoPatrones.masCerca")}: ${cercana(f)}` : ""].filter(Boolean).join(" · "),
                valor: f.pedidos,
                texto: entero(f.pedidos),
              }))}
              pie={filas.length > 8 ? <Button type="button" variant="ghost" size="sm" aria-expanded={todas} onClick={() => setTodas((v) => !v)}>{todas ? t("restaurantes.cfoPatrones.verMenos") : t("restaurantes.cfoPatrones.verTodas", { n: filas.length })}</Button> : undefined}
              tabla={<DataTable<ColoniaApi>
              etiqueta={t("restaurantes.cfoPatrones.coloniasTabla")}
              filas={filas}
              obtenerId={(f) => `${f.propertyId}-${f.colonia}`}
              paginacion={{ tamano: 10 }}
              vista="tabla"
              atributosFila={(f) => ({ "data-colonia": f.colonia })}
              columnas={[
                { id: "c", encabezado: t("restaurantes.cfoPatrones.col.colonia"), principal: true, celda: (f) => {
                  const c = porColonia.get(f.colonia);
                  return (
                    <>
                      {mostrar(f.colonia)}
                      {c && c.sucursales > 1 && <span className="block text-xs font-normal text-muted-foreground">{t("restaurantes.cfoPatrones.entreTodas", { n: entero(c.pedidos) })}</span>}
                    </>
                  );
                } },
                { id: "s", encabezado: t("restaurantes.cfoPatrones.col.sucursal"), celda: (f) => nombres.get(f.propertyId) ?? SIN_DATO },
                { id: "p", encabezado: t("restaurantes.cfoPatrones.col.pedidos"), alinear: "right", className: "tabular-nums", celda: (f) => <CeldaConBarra valor={f.pedidos} max={max} texto={entero(f.pedidos)} resaltada={f === mayor} /> },
                { id: "t", encabezado: t("restaurantes.cfoPatrones.col.ticket"), alinear: "right", className: "tabular-nums", celda: (f) => textoCifra(f.ticket, "centavos") },
                { id: "e", encabezado: t("restaurantes.cfoPatrones.col.entregaProm"), alinear: "right", className: "tabular-nums", celda: (f) => minutos(f.entregaPromedioMin.valor) },
                {
                  id: "d",
                  encabezado: t("restaurantes.cfoPatrones.col.despacho"),
                  celda: (f) =>
                    f.sucursalCercanaId === null ? (
                      SIN_DATO
                    ) : f.sucursalCercanaId === f.propertyId ? (
                      <span className="text-muted-foreground">{cercana(f)}</span>
                    ) : (
                      <>
                        {cercana(f)} <StatusBadge tone="warning">{t("restaurantes.cfoPatrones.masCerca")}</StatusBadge>
                      </>
                    ),
                },
              ]}
            />}
            />
          </div>
        </>
      )}
      <p className="mt-2 text-xs text-muted-foreground" data-testid="colonias-privacidad">
        {t("restaurantes.cfoPatrones.privacidad", { k: K_COLONIAS, otras: t("restaurantes.cfoPatrones.otras") })}
      </p>
    </ChartCard>
  );
}

function CanalPorHora({ d }: { readonly d: PatronesVista }) {
  const fuentes = [...new Set(d.canalPorHora.map((c) => c.source))].sort();
  const celdas: CeldaHeatmapUi[] = d.canalPorHora.map((c) => ({ fila: fuentes.indexOf(c.source), columna: c.hora, valor: c.pedidos }));
  const t = useT(restaurantesCfoPatrones);
  return (
    <Tarjeta variante="flush" etiqueta={t("restaurantes.cfoPatrones.canalHora")}>
      <Plegado titulo={t("restaurantes.cfoPatrones.canalHora")}>
      <p className="mb-2 text-xs text-muted-foreground">{t("restaurantes.cfoPatrones.canalHoraSub")}</p>
      <Heatmap celdas={celdas} filas={Math.max(1, fuentes.length)} etiquetasFilas={fuentes.map(etiquetaSource)} formato={entero} metrica="pedidos" sinDatos={t("restaurantes.cfoPatrones.sinCanal")} />
      <TablaDatosGrafica
        titulo={t("restaurantes.cfoPatrones.canalHoraTabla")}
        encabezados={[t("restaurantes.cfoPatrones.col.canal"), t("restaurantes.cfoPatrones.col.hora"), t("restaurantes.cfoPatrones.col.pedidos"), t("restaurantes.cfoPatrones.col.neta")]}
        filas={[...d.canalPorHora].sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : a.hora - b.hora)).map((c) => [etiquetaSource(c.source), t("restaurantes.cfoPatrones.hora", { hora: c.hora }), entero(c.pedidos), pesosExactos(c.netaCentavos)])}
      />
      </Plegado>
    </Tarjeta>
  );
}

export function CfoPatrones(props: CfoPaginaProps) {
  const { api, filtros } = props;
  const t = useT(restaurantesCfoPatrones);
  const { carga, recargando, recargar } = useCargaCfo(() => fetchPatrones(api, filtros), [claveCarga(filtros), api.propertyId, api.token]);
  const promos = enlaceDeAccion("/cfo/platillos", props.base, filtros, props.pestanasDisponibles);
  return (
    <PageContainer padding="none" aria-busy={recargando} data-testid="cfo-patrones">
      <CargaCfoVista carga={carga} onReintentar={recargar} etiqueta={t("restaurantes.cfoPatrones.cargando")}>
        {(d) =>
          d.estacionalidadSemanal.every((f) => f.pedidos === 0) && d.colonias.length === 0 && d.canalPorHora.length === 0 ? (
            <>
              <AvisosCfo vista={d} />
              <EstadoVacio imagen="calendario" titulo={t("restaurantes.cfoPatrones.sinPatrones")} mensaje={t("restaurantes.cfoPatrones.sinPatronesMensaje")} />
            </>
          ) : (
            <>
              <AvisosCfo vista={d} />
              <Semanal d={d} />
              <Mensual d={d} />
              <p className="text-ui text-muted-foreground" data-testid="patrones-frecuencia">
                {d.diasEntrePedidos.valor === null ? t("restaurantes.cfoPatrones.diasEntreSinDato") : t("restaurantes.cfoPatrones.vuelveAntes", { n: entero(d.diasEntrePedidos.valor) })}
              </p>
              {promos && (
                <p className="text-xs text-muted-foreground" data-testid="patrones-promos">
                  {t("restaurantes.cfoPatrones.picoPromo")}{" "}
                  <Link to={promos} className="font-medium text-primary underline-offset-4 hover:underline">
                    {t("restaurantes.cfoPatrones.revisaPromos")}
                  </Link>
                  .
                </p>
              )}
              <Colonias d={d} />
              <CanalPorHora d={d} />
            </>
          )
        }
      </CargaCfoVista>
    </PageContainer>
  );
}
